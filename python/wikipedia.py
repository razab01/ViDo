"""Wikipedia fallback for ViDo's Python answer engine.

Local world facts and the dataset graph answer first. When neither can answer,
this module searches Wikipedia and uses Hugging Face's fast tokenizer to choose
the page that best matches the question. The extract is returned as the answer,
so general-knowledge questions no longer fall through to "not enough data".
"""

from __future__ import annotations

import difflib
import json
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

API = "https://en.wikipedia.org/w/api.php"
USER_AGENT = "ViDo/1.0 (local answer engine; contact: local-user)"
TIMEOUT = 4
MODEL = "sentence-transformers/all-MiniLM-L6-v2"
CACHE: Dict[str, str] = {}
# Disambiguation stubs such as "President of Spain may refer to:" are not
# answers. They are filtered out before ranking so chat replies stay useful.
DISAMBIGUATION = re.compile(r"\b(?:may refer to|could refer to|disambiguation|redirects here)\b", re.I)
FILLER_PREFIX = re.compile(
    r"^(?:ok(?:ay)?|so|and|now|well|yeah|yes|but|please|also|hi|hello|hey|greetings|"
    r"good\s+(?:morning|afternoon|evening))\b[\s,!.]*",
    re.I,
)
# A source framing is an instruction about evidence, not part of the question.
# Strip it so concept routing answers the real question while the evidence
# callback still checks that source internally and never becomes a chat badge.
SOURCE_PREFIX = re.compile(
    r"^(?:according\s+to\s+wikipedia|as\s+per\s+wikipedia|"
    r"wikipedia\s+says(?:\s+that)?)\b[\s,:\-]*",
    re.I,
)
# Procedural wording is an instruction, not a Wikipedia article title. Without
# this guard, "how to create a new database" can match a book such as "How to
# Create a Mind" instead of answering the actual question.
PROCEDURAL_QUESTION = re.compile(
    r"^(?:how\s+to|how\s+do\s+i|how\s+can\s+i|steps?\s+to|guide\s+to|tutorial\s+on)\b",
    re.I,
)
COMMON_TYPOS = (
    (re.compile(r"\boart\b", re.I), "part"),
    (re.compile(r"\bthus\b", re.I), "this"),
    (re.compile(r"\bschur\s+components?\b", re.I), "schur complement"),
)
# A few common terms have a disambiguation page with the exact title. Prefer
# the article that matches the meaning people usually ask about.
TOPIC_ALIASES = {"blue chip": "Blue chip (stock market)"}

# When a person states where they live ("I am from India", "how do I do this in
# India"), evidence must be chosen for that place. Without this, a general task
# such as vehicle registration can silently resolve to a US state page.
LOCATION_ALIASES: Dict[str, Tuple[str, ...]] = {
    "India": ("india", "indian"),
    "United States": ("united states", "u.s.a.", "usa", "u.s.", "us", "america", "american"),
    "United Kingdom": ("united kingdom", "u.k.", "uk", "britain", "british", "england"),
    "Canada": ("canada", "canadian"),
    "Australia": ("australia", "australian"),
    "Germany": ("germany", "german"),
    "France": ("france", "french"),
    "Spain": ("spain", "spanish"),
    "Japan": ("japan", "japanese"),
    "China": ("china", "chinese"),
    "Brazil": ("brazil", "brazilian"),
    "Pakistan": ("pakistan", "pakistani"),
    "Bangladesh": ("bangladesh", "bangladeshi"),
    "Nepal": ("nepal", "nepali"),
    "Sri Lanka": ("sri lanka", "sri lankan"),
    "Singapore": ("singapore", "singaporean"),
    "South Africa": ("south africa", "south african"),
    "Nigeria": ("nigeria", "nigerian"),
}

# Evidence checks are internal. They never become part of the chat answer.
EVIDENCE_STOP_WORDS = {
    "about", "an", "and", "are", "as", "at", "describe", "explain", "for", "how",
    "is", "it", "me", "of", "on", "tell", "that", "the", "this", "to", "what",
    "when", "where", "which", "who", "why", "with", "was", "were",
}

# Answer text is synthesised from relevant sentences. A leading encyclopedia
# line is deliberately reframed rather than pasted into chat as the answer.
BADGE_PREFIX = re.compile(
    r"^\s*(?:Wikipedia|Wikipedia:|Source|Engine|Local|Python)\s*[:\-]\s*", re.I
)
SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+")
SENTENCE_CUE = re.compile(
    r"\b(?:is|are|means|refers|involves|requires|defined|process|method|"
    r"system|rule|rules|step|steps|form|document|authority)\b",
    re.I,
)
# "From then..." and "In the sense..." need the sentence before them to make
# sense, so they are poor leads for a standalone chat reply.
CONTEXT_DEPENDENT = re.compile(
    r"^(?:from then|in the sense|the term|this|that|these|those|such|also|however)\b",
    re.I,
)
_IMPERATIVE_GERUNDS = {
    "add": "adding", "apply": "applying", "attach": "attaching", "book": "booking",
    "check": "checking", "close": "closing", "collect": "collecting", "complete": "completing",
    "confirm": "confirming", "ensure": "ensuring", "file": "filing", "finish": "finishing",
    "follow": "following", "gather": "gathering", "keep": "keeping", "make": "making",
    "mark": "marking", "prepare": "preparing", "record": "recording", "register": "registering",
    "renew": "renewing", "review": "reviewing", "send": "sending", "set": "setting",
    "start": "starting", "submit": "submitting", "use": "using", "verify": "verifying",
    "write": "writing",
}

_TOKENIZER = None
_TOKENIZER_TRIED = False
_JSON_CACHE: Dict[str, dict] = {}
_LAST_REQUEST_AT = 0.0
MIN_REQUEST_INTERVAL = 0.4
# A support check only needs enough evidence to trust the answer. Stop early
# once a candidate is clearly about the topic so chat replies stay responsive.
STRONG_EVIDENCE_SCORE = 5.0


@dataclass(frozen=True)
class Evidence:
    """Metadata for a Wikipedia support check, kept out of answer text."""

    topic: str
    title: Optional[str]
    extract: Optional[str]
    overlap: Tuple[str, ...]
    supported: bool


def strip_leading_fillers(question: str) -> str:
    """Remove conversational lead-ins and fix common typos before routing."""
    value = str(question or "").strip()
    while True:
        updated = FILLER_PREFIX.sub("", value).lstrip()
        updated = SOURCE_PREFIX.sub("", updated).lstrip()
        if updated == value:
            break
        value = updated
    for pattern, replacement in COMMON_TYPOS:
        value = pattern.sub(replacement, value)
    return value


def _normalize_title(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(text or "").lower())).strip()


def _is_exact_title(title: str, topic: str) -> bool:
    """Reject near matches such as "Strategy&" for the topic "strategy"."""

    topic_key = _normalize_title(topic)
    if not topic_key:
        return False
    raw = re.sub(r"\s+", " ", str(title or "").lower()).strip(" .,!?:;")
    if raw == topic_key:
        return True
    # A parenthetical or branded suffix normalises away, but it is not the
    # plain concept the person asked about.
    return _normalize_title(title) == topic_key and not re.search(
        r"[^\w\s]", str(title or "")
    )


def _alias_pattern(alias: str) -> str:
    """Match a place name without also matching it inside a longer word."""

    return rf"(?<!\w){re.escape(alias)}(?!\w)"


# People do not always say "from" or "in" in a complete sentence. These cues
# cover "suppose if i am germany then" as well as the ordinary wording.
_LOCATION_CUES = tuple(
    sorted(
        (
            r"suppose\s+(?:if\s+)?i\s+am(?:\s+in)?",
            r"what\s+if\s+i\s+am(?:\s+in)?",
            r"if\s+i\s+am(?:\s+in)?",
            r"i\s+am(?:\s+in)?",
            r"i'm(?:\s+in)?",
            r"based\s+in",
            r"living\s+in",
            r"located\s+in",
            r"here\s+in",
            r"from",
            r"in",
        ),
        key=len,
        reverse=True,
    )
)
_LOCATION_CUE_PATTERN: Optional[str] = None
_LOCATION_WORD_INDEX: Optional[Dict[str, str]] = None


def _location_cue_pattern() -> str:
    """One pattern shared by exact aliases and conservative typo repair."""

    global _LOCATION_CUE_PATTERN
    if _LOCATION_CUE_PATTERN is None:
        _LOCATION_CUE_PATTERN = (
            "(?:" + "|".join(f"(?:{cue})" for cue in _LOCATION_CUES) + ")"
        )
    return _LOCATION_CUE_PATTERN


def _location_word_index() -> Dict[str, str]:
    """Single words mapped back to a known place, for conservative typo repair."""

    global _LOCATION_WORD_INDEX
    if _LOCATION_WORD_INDEX is None:
        index: Dict[str, str] = {}
        for location, aliases in LOCATION_ALIASES.items():
            for alias in aliases:
                for word in re.findall(r"[a-z]+", alias):
                    if len(word) >= 4:
                        index.setdefault(word, location)
        _LOCATION_WORD_INDEX = index
    return _LOCATION_WORD_INDEX


def _fuzzy_location(token: str) -> Optional[str]:
    """Repair a close typo such as 'germant' without guessing short words."""

    value = str(token or "").strip(" .,!?'\"-").lower()
    if len(value) < 4:
        return None
    index = _location_word_index()
    if value in index:
        return index[value]
    match = difflib.get_close_matches(value, list(index), n=1, cutoff=0.82)
    return index[match[0]] if match else None


def _cue_place_tokens(text: str) -> List[str]:
    cues = _location_cue_pattern()
    return [
        match.group("place").strip(" .,!?'\"-")
        for match in re.finditer(
            rf"{cues}\s+(?:the\s+)?(?P<place>[A-Za-z][\w.'-]*)", text
        )
    ]


def detect_location(question: str) -> Optional[str]:
    """Return an explicitly stated location, never a guess from the task topic."""

    text = str(question or "").lower()
    cues = _location_cue_pattern()
    for location, aliases in LOCATION_ALIASES.items():
        for alias in sorted(aliases, key=len, reverse=True):
            if re.search(rf"{cues}\s+(?:the\s+)?{_alias_pattern(alias)}", text):
                return location
            # A location stated on its own at the start is still explicit.
            if re.search(rf"^\s*(?:for\s+)?{_alias_pattern(alias)}", text):
                return location
    for token in _cue_place_tokens(text):
        location = _fuzzy_location(token)
        if location:
            return location
    return None


def resolve_location(value: Optional[str]) -> Optional[str]:
    """Canonicalise a location remembered from earlier chat, typos included."""

    text = str(value or "").strip()
    if not text:
        return None
    location = detect_location(text)
    if location:
        return location
    lowered = text.lower()
    if lowered in LOCATION_ALIASES:
        return lowered
    for canonical, aliases in LOCATION_ALIASES.items():
        if any(re.search(_alias_pattern(alias), lowered) for alias in aliases):
            return canonical
    for token in re.findall(r"[A-Za-z][\w.'-]*", text):
        found = _fuzzy_location(token)
        if found:
            return found
    return None


def location_matches(location: Optional[str], text: str) -> bool:
    """Whether a candidate article is actually about the stated location."""

    if not location:
        return True
    lowered = str(text or "").lower()
    aliases = LOCATION_ALIASES.get(location, (str(location or "").lower(),))
    for alias in sorted(aliases, key=len, reverse=True):
        if re.search(_alias_pattern(alias), lowered):
            return True
    return False


def _conflicting_location(location: Optional[str], text: str) -> bool:
    """True when an article clearly belongs to a different stated place."""

    if not location or location_matches(location, text):
        return False
    return any(
        other != location and location_matches(other, text)
        for other in LOCATION_ALIASES
    )


def _hf_tokens(text: str) -> List[str]:
    """Tokenize with the MiniLM Hugging Face tokenizer, with a regex fallback."""
    global _TOKENIZER, _TOKENIZER_TRIED
    if not _TOKENIZER_TRIED:
        _TOKENIZER_TRIED = True
        try:
            from tokenizers import Tokenizer

            _TOKENIZER = Tokenizer.from_pretrained(MODEL)
        except Exception:
            _TOKENIZER = None

    if _TOKENIZER is not None:
        try:
            return [
                token.lower()
                for token in _TOKENIZER.encode(str(text or "")).tokens
                if token and not token.startswith("[")
            ]
        except Exception:
            pass
    return [word.lower() for word in re.findall(r"[a-z0-9]+", str(text or "").lower())]


def topic_phrase(question: str) -> str:
    """Strip question wording so 'ok so what is Nash equilibrium' becomes 'Nash equilibrium'."""
    topic = re.sub(r"\?+\s*$", "", strip_leading_fillers(question))
    topic = re.sub(
        r"^(?:tell me about|explain|describe|summari[sz]e|what about|about)\s+",
        "",
        topic,
        flags=re.I,
    )
    topic = re.sub(
        r"^(?:what|which|who|when|where|why|how)\s+"
        r"(?:is|are|was|were|do|does|did|can|could|should|would)\s+",
        "",
        topic,
        flags=re.I,
    )
    topic = re.sub(r"^(?:is|are|what's|what is)\s+", "", topic, flags=re.I)
    topic = re.sub(r"^(?:a|an|the)\s+", "", topic, flags=re.I)
    return topic.strip(" .,")


def _get_json(params: Dict[str, str]) -> Optional[dict]:
    """Fetch Wikipedia JSON with light throttling and 429 retry/backoff."""
    global _LAST_REQUEST_AT
    url = API + "?" + urllib.parse.urlencode(params)
    if url in _JSON_CACHE:
        return _JSON_CACHE[url]

    for attempt in range(2):
        wait = MIN_REQUEST_INTERVAL - (time.monotonic() - _LAST_REQUEST_AT)
        if wait > 0:
            time.sleep(wait)
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                payload = json.load(response)
            _LAST_REQUEST_AT = time.monotonic()
            _JSON_CACHE[url] = payload
            return payload
        except urllib.error.HTTPError as exc:
            _LAST_REQUEST_AT = time.monotonic()
            if exc.code == 429 and attempt == 0:
                try:
                    delay = min(20, max(1, int(exc.headers.get("Retry-After", "2"))))
                except (TypeError, ValueError):
                    delay = 2
                time.sleep(delay)
                continue
            return None
        except Exception:
            _LAST_REQUEST_AT = time.monotonic()
            return None
    return None


def _search(topic: str, limit: int = 10) -> List[dict]:
    payload = _get_json(
        {
            "action": "query",
            "list": "search",
            "srsearch": topic,
            "srnamespace": "0",
            "srlimit": str(limit),
            "format": "json",
        }
    )
    if not payload:
        return []
    titles = [str(item.get("title") or "") for item in payload.get("query", {}).get("search", [])]
    titles = [title for title in titles if title][:limit]
    # Search results are not stable: a first cold query can omit the exact
    # article and let an incidental page such as "Decapitation" win. Ask the
    # extracts endpoint for the requested title too, so an exact concept page is
    # always available to the best-of-N scorer.
    wanted = str(topic or "").strip()
    if wanted and len(wanted.split()) <= 8:
        seen = {title.casefold() for title in titles}
        if wanted.casefold() not in seen:
            titles.append(wanted)
    if not titles:
        return []

    payload = _get_json(
        {
            "action": "query",
            "prop": "extracts",
            "exintro": "1",
            "explaintext": "1",
            "exsentences": "4",
            "redirects": "1",
            "titles": "|".join(titles),
            "format": "json",
        }
    )
    if not payload:
        return []
    candidates: List[dict] = []
    by_title = {title.casefold(): index for index, title in enumerate(titles)}
    for page in payload.get("query", {}).get("pages", {}).values():
        extract = re.sub(r"\s+", " ", str(page.get("extract") or "")).strip()
        title = str(page.get("title") or "")
        if (
            extract
            and not DISAMBIGUATION.search(extract)
            and not DISAMBIGUATION.search(title)
            and len(extract) >= 60
        ):
            candidates.append(
                {
                    "title": title,
                    "extract": extract,
                    "rank": by_title.get(title.casefold(), len(titles)),
                }
            )
    return candidates


def _key_tokens(text: str) -> set[str]:
    """Content tokens used to judge whether a sentence is worth saying."""

    return {
        token for token in _hf_tokens(text)
        if len(token) > 2 and token not in EVIDENCE_STOP_WORDS
    }


def _best_candidate(
    question: str,
    topic: str,
    candidates: Sequence[dict],
    location: Optional[str] = None,
    search_topic: Optional[str] = None,
    focus: Sequence[str] = (),
    strict: bool = False,
) -> Optional[Tuple[float, dict]]:
    """Rank every search result and return the strongest one, not the first."""

    topic_key = _normalize_title(topic)
    preferred_key = _normalize_title(TOPIC_ALIASES.get(topic_key, ""))
    query_tokens = _key_tokens(question) | _key_tokens(topic)
    if search_topic:
        query_tokens |= _key_tokens(search_topic)
    focus_tokens = _key_tokens(" ".join(str(value) for value in focus))
    if not query_tokens and not focus_tokens:
        return None
    location = location or detect_location(question)

    best: Optional[Tuple[float, dict]] = None
    best_score = float("-inf")
    for candidate in candidates:
        title = str(candidate.get("title") or "")
        extract = str(candidate.get("extract") or "")
        lowered = title.lower()
        title_key = _normalize_title(title)
        title_tokens = set(_hf_tokens(title))
        body_tokens = set(_hf_tokens(extract[:1500]))

        exact = _is_exact_title(title, topic)
        preferred = bool(preferred_key) and title_key == preferred_key
        if strict and not (exact or preferred):
            continue

        score = 4 * len(query_tokens & title_tokens) + len(query_tokens & body_tokens)
        score += 2 * len(focus_tokens & title_tokens) + len(focus_tokens & body_tokens)
        score += max(0, 10 - int(candidate.get("rank", 10))) * 2
        if location:
            # A stated place is a hard constraint when an article clearly
            # belongs somewhere else; otherwise it is only a ranking signal.
            location_text = f"{title} {extract[:500]}"
            if _conflicting_location(location, location_text):
                continue
            score += 18 if location_matches(location, location_text) else 0

        parenthetical = bool(topic_key) and lowered.startswith(topic_key + " (")
        if exact:
            # An exact article must beat an incidental page whose body happens
            # to mention the word, even after body-length normalisation.
            score += 500
        elif preferred:
            score += 600
        elif parenthetical:
            score += 100
        elif topic_key and title_key.endswith(" " + topic_key):
            score += 8

        # A page that defines the topic in its opening text is better than a
        # company or film that merely contains the same words.
        if topic_key and re.search(rf"\b{re.escape(topic_key)}\b", _normalize_title(extract[:180])):
            score += 10
        if not (exact or preferred or parenthetical):
            if topic_key and title_key.startswith(topic_key + " "):
                score -= 10
            if re.search(r"\b(?:film|album|company|stamps)\b", title_key) or re.search(
                r"\b(?:started as|was an American|released in|released on)\b",
                extract[:300],
                re.I,
            ):
                score -= 8

        score /= math.sqrt(len(body_tokens) + 1)
        if score > best_score:
            best_score = score
            best = (score, candidate)
    return best


def _sentence_score(sentence: str, query_tokens: set[str], focus_tokens: set[str]) -> float:
    tokens = _key_tokens(sentence)
    score = 2.0 * len(query_tokens & tokens) + 3.0 * len(focus_tokens & tokens)
    if SENTENCE_CUE.search(sentence):
        score += 2.0
    if CONTEXT_DEPENDENT.match(sentence):
        score -= 4.0
    if re.search(r"\b(?:may also be called|also known as|also functions)\b", sentence, re.I):
        # An alias or "also functions" aside is weaker than the definition that
        # explains what the concept is and what it is used for.
        score -= 5.0
    if len(sentence) > 320:
        score -= 2.0
    return score


def _reframe_sentence(sentence: str, prefix: str = "The key point is that ") -> str:
    """Turn an encyclopedia sentence into a short conversational clause."""

    value = BADGE_PREFIX.sub("", sentence).strip()
    value = re.sub(r"^(?:A|An|The)\s+", "", value).strip()
    if not value:
        return ""
    first = re.match(r"([A-Za-z]+)\b", value)
    if first and first.group(1).lower() in _IMPERATIVE_GERUNDS:
        verb = first.group(1)
        gerund = _IMPERATIVE_GERUNDS[verb.lower()]
        value = gerund + value[len(verb):]
        action_prefix = "Start by " if prefix.startswith("The key point") else "Then "
        return action_prefix + value
    value = value[0].lower() + value[1:]
    return prefix + value


def _synthesize_extract(
    question: str,
    topic: str,
    extract: str,
    focus: Sequence[str] = (),
    mode: str = "concept",
    path_titles: Sequence[str] = (),
) -> str:
    """Build a grounded reply from relevant sentences, never a pasted lead."""

    clean = BADGE_PREFIX.sub("", re.sub(r"\s+", " ", extract)).strip()
    sentences = [item.strip() for item in SENTENCE_SPLIT.split(clean) if item.strip()]
    if not sentences:
        return ""

    query_tokens = _key_tokens(question) | _key_tokens(topic)
    focus_tokens = _key_tokens(" ".join(str(value) for value in focus))
    ranked = sorted(
        range(len(sentences)),
        key=lambda index: (-_sentence_score(sentences[index], query_tokens, focus_tokens), index),
    )

    if len(sentences) >= 3:
        # Concept answers prefer a sentence beyond the encyclopedia opening so
        # the reply does not read like a pasted lead. Procedure answers instead
        # keep the strongest defining sentence: for "agenda", the useful line is
        # the one that says what belongs in it and in what order. Both are
        # reframed before they are shown.
        if mode == "procedure":
            lead = next(
                (
                    index
                    for index in ranked
                    if not CONTEXT_DEPENDENT.match(sentences[index])
                ),
                ranked[0],
            )
        else:
            lead = next(
                (
                    index
                    for index in ranked
                    if index >= 2 and not CONTEXT_DEPENDENT.match(sentences[index])
                ),
                ranked[0],
            )
        support = next((index for index in ranked if index != lead), None)
        chosen = [lead] + ([support] if support is not None else [])
    else:
        chosen = ranked[:2]

    parts: List[str] = []
    prefixes = ("The key point is that ", "It also explains that ")
    for position, index in enumerate(chosen):
        sentence = sentences[index]
        parts.append(_reframe_sentence(sentence, prefixes[min(position, len(prefixes) - 1)]))

    prefix = ""
    if len(path_titles) >= 2 and mode in {"relate", "compare", "mechanism"}:
        route = " → ".join(str(title) for title in path_titles[:4])
        prefix = f"The connection runs through {route}. "

    return _trim(f"{prefix}{' '.join(part for part in parts if part)}".strip())


def synthesize_extract(
    question: str,
    topic: str,
    extract: str,
    focus: Sequence[str] = (),
    mode: str = "procedure",
    path_titles: Sequence[str] = (),
) -> str:
    """Public, badge-free reframing used by task guidance and answer routes."""

    return _synthesize_extract(
        question,
        topic,
        extract,
        focus=focus,
        mode=mode,
        path_titles=path_titles,
    )


def _best_extract(
    question: str,
    topic: str,
    candidates: Sequence[dict],
    location: Optional[str] = None,
    search_topic: Optional[str] = None,
    focus: Sequence[str] = (),
    mode: str = "concept",
    path_titles: Sequence[str] = (),
    strict: bool = False,
) -> Optional[str]:
    """Pick the best candidate and return a synthesised, badge-free answer."""

    best = _best_candidate(
        question,
        topic,
        candidates,
        location=location,
        search_topic=search_topic,
        focus=focus,
        strict=strict,
    )
    if not best:
        return None
    return _synthesize_extract(
        question,
        topic,
        str(best[1].get("extract") or ""),
        focus=focus,
        mode=mode,
        path_titles=path_titles,
    )


def _trim(text: str) -> str:
    if len(text) <= 700:
        return text
    cut = text.rfind(". ", 0, 700)
    if cut > 200:
        return text[: cut + 1]
    return text[:700].rstrip() + "…"


def _search_plan(
    question: str,
    topic: str,
    location: Optional[str] = None,
    limit: int = 6,
    use_graph: bool = True,
):
    """Resolve multi-search phrases and the concept path behind a question."""

    from query_planner import plan as build_plan

    return build_plan(
        question,
        topic=topic,
        location=location,
        limit=limit,
        use_graph=use_graph,
    )


def _search_topics(
    question: str, topic: str, location: Optional[str] = None, plan=None
) -> List[str]:
    """Return several focused searches, including multi-word combinations."""

    if plan is None:
        plan = _search_plan(question, topic, location)
    return list(plan.searches)


def _evidence_for_topic(
    question: str,
    topic: str,
    location: Optional[str] = None,
    plan=None,
    strict: bool = False,
    synthesize: bool = True,
    use_graph: bool = True,
    stop_on_exact: bool = False,
    stop_on_strong: bool = False,
    limit: int = 6,
) -> Tuple[Optional[str], Optional[str]]:
    """Best-of-N across every search instead of taking the first successful hit."""

    if plan is None:
        plan = _search_plan(
            question, topic, location, limit=limit, use_graph=use_graph
        )
    location = plan.resolved_location or location or detect_location(question)
    topic_key = _normalize_title(topic)
    preferred_key = _normalize_title(TOPIC_ALIASES.get(topic_key, ""))

    best: Optional[Tuple[float, dict]] = None
    for candidate_topic in _search_topics(question, topic, location, plan=plan):
        candidates = _search(candidate_topic)
        # Only location-specific searches need a location filter. A generic
        # article such as "Financial management" still answers the question
        # when the person has remembered a location from earlier chat.
        if location and location.lower() in candidate_topic.lower():
            candidates = [
                item
                for item in candidates
                if location_matches(
                    location, f"{item.get('title') or ''} {(item.get('extract') or '')[:500]}"
                )
            ]
        scored = _best_candidate(
            question,
            topic,
            candidates,
            location=location,
            search_topic=candidate_topic,
            focus=plan.focus,
            strict=strict,
        )
        if scored and (best is None or scored[0] > best[0]):
            best = scored
            # An exact article is decisive; further searches would only add
            # latency and risk replacing the topic with a parenthetical page.
            if stop_on_exact:
                found_title = scored[1].get("title")
                found_key = _normalize_title(found_title)
                if (
                    _is_exact_title(found_title, topic)
                    or (preferred_key and found_key == preferred_key)
                ):
                    break
            # Support checks are internal. Once one result is clearly about the
            # topic, extra searches only slow the visible reply down.
            if stop_on_strong and scored[0] >= STRONG_EVIDENCE_SCORE:
                break

    if not best:
        return None, None

    candidate = best[1]
    title = str(candidate.get("title") or "") or None
    extract = str(candidate.get("extract") or "")
    if synthesize:
        extract = _synthesize_extract(
            question,
            topic,
            extract,
            focus=plan.focus,
            mode=plan.mode,
            path_titles=plan.path_titles,
        )
    return title, extract or None


def answer(question: str, location: Optional[str] = None) -> Optional[str]:
    """Return a clean encyclopedia-backed answer when local routing declined."""
    if PROCEDURAL_QUESTION.search(strip_leading_fillers(question)):
        return None
    topic = topic_phrase(question)
    if len(topic) < 3 or len(topic.split()) > 8:
        return None
    plan = _search_plan(question, topic, location, limit=5)
    key = f"{question.lower()}|{topic.lower()}|{plan.resolved_location or ''}"
    if key not in CACHE:
        _, extract = _evidence_for_topic(
            question, topic, plan.resolved_location, plan=plan, stop_on_exact=True
        )
        CACHE[key] = extract or ""
    return CACHE[key] or None


def concept_answer(question: str, location: Optional[str] = None) -> Optional[str]:
    """Answer a definition from an exact current article, synthesised in chat.

    This is deliberately stricter than ``answer()``. A short question such as
    "mode" has several meanings, so a loosely related article must not replace
    a curated answer. An exact article title ("Strategy", "Financial
    management", "Coordination") is strong enough to lead the reply.
    """

    if PROCEDURAL_QUESTION.search(strip_leading_fillers(question)):
        return None
    topic = topic_phrase(question)
    if len(topic) < 3 or len(topic.split()) > 8:
        return None
    plan = _search_plan(question, topic, location, limit=2)
    key = f"concept|{question.lower()}|{topic.lower()}|{plan.resolved_location or ''}"
    if key in CACHE:
        return CACHE[key] or None

    # A remembered location belongs to rules and completion guidance, not to a
    # plain definition. Keep the exact article available even when one of the
    # generated searches is location-flavoured.
    _, extract = _evidence_for_topic(
        question,
        topic,
        None,
        plan=plan,
        strict=True,
        stop_on_exact=True,
    )
    CACHE[key] = extract or ""
    return CACHE[key] or None


def evidence(
    question: str,
    answer_text: Optional[str] = None,
    topic: Optional[str] = None,
    location: Optional[str] = None,
) -> Evidence:
    """Check Wikipedia support for a locally answered question.

    This is used by the evaluation sweep and by optional callbacks in the answer
    router. It returns metadata only; callers decide whether to display anything.
    """
    subject = str(topic or topic_phrase(question)).strip()
    if len(subject) < 3 or len(subject.split()) > 8:
        return Evidence(subject, None, None, (), False)

    title, extract = _evidence_for_topic(
        question,
        subject,
        location,
        synthesize=False,
        use_graph=False,
        stop_on_strong=True,
        limit=2,
    )
    if not extract:
        return Evidence(subject, title, None, (), False)

    source = f"{subject} {answer_text or ''}".lower()
    support = f"{title or ''} {extract[:1200]}".lower()
    source_tokens = {
        token for token in re.findall(r"[a-z0-9]+", source)
        if token not in EVIDENCE_STOP_WORDS
    }
    support_tokens = set(re.findall(r"[a-z0-9]+", support))
    overlap = tuple(sorted(source_tokens & support_tokens))
    return Evidence(subject, title, extract, overlap, bool(overlap))


__all__ = [
    "Evidence",
    "answer",
    "concept_answer",
    "detect_location",
    "evidence",
    "location_matches",
    "resolve_location",
    "strip_leading_fillers",
    "synthesize_extract",
    "topic_phrase",
]
