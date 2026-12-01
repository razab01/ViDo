"""Question planning for multi-search Graph RAG.

One chat question is turned into several focused searches. The planner keeps
the full phrase, adds multi-word combinations, rewrites procedural and located
questions, and borrows node names from the concept graph so a search can follow
a relationship path instead of betting everything on the first Wikipedia hit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import List, Optional, Sequence, Tuple


QUESTION_STOP = frozenset({
    "about", "across", "after", "also", "an", "and", "are", "as", "at", "be",
    "because", "been", "before", "being", "between", "both", "but", "by", "can",
    "cause", "causes", "compare", "compared", "could", "describe", "different",
    "difference", "differences", "do", "does", "done", "explain", "find", "for",
    "from", "get", "give", "given", "how", "in", "into", "is", "it", "its", "know",
    "like", "link", "linked", "look", "looking", "me", "mean", "means", "more",
    "most", "of", "on", "or", "other", "our", "please", "relate", "related",
    "relation", "relationship", "same", "search", "should", "show", "some",
    "such", "tell", "than", "that", "the", "their", "them", "then", "there",
    "these", "they", "this", "those", "through", "to", "understand", "use",
    "used", "using", "versus", "want", "was", "way", "we", "were", "what",
    "when", "where", "which", "who", "why", "will", "with", "work", "works",
    "would", "you", "your",
})

TASK_ACTION_WORDS = frozenset({
    "apply", "application", "book", "booking", "complete", "completed", "create",
    "finish", "file", "filing", "form", "schedule", "setup", "set", "submit",
    "submission", "task", "todo", "complete", "renew", "renewal", "todo",
})

PROCEDURAL_CUE = re.compile(
    r"\b(?:how|why|steps?|process|procedure|requirements?|checklist|"
    r"causes?|works?|apply|renew|submit|register|registration)\b",
    re.I,
)

ROLE_CUE = re.compile(
    r"\b(president|prime\s+minister|king|queen|chancellor)\s+of\s+([a-z][\w\s-]+)",
    re.I,
)

# Task titles are personal shorthand ("Investor meeting", "Renew passport").
# They rarely match an encyclopedia article, so the planner adds a few
# domain-aware rewrites before falling back to generic word windows. These are
# search queries only; none of this wording is shown in a chat reply.
TASK_SEARCH_ALIASES = {
    "investor": ("investor relations", "business meeting", "shareholder meeting", "investor presentation"),
    "meeting": ("meeting agenda", "agenda", "meeting management", "business meeting"),
    "presentation": ("business presentation", "presentation skills"),
    "report": ("business report", "report writing"),
    "interview": ("job interview", "interview preparation"),
    "registration": ("registration process", "vehicle registration"),
    "renewal": ("renewal process", "registration renewal"),
    "permit": ("permit application", "license application"),
    "license": ("licence application", "permit application"),
    "claim": ("insurance claim", "claims process"),
    "tax": ("tax return", "income tax"),
    "budget": ("budgeting", "financial planning"),
    "purchase": ("procurement", "purchasing"),
    "travel": ("travel planning", "trip planning"),
    "event": ("event planning", "event management"),
}

# Commonsense head nouns benefit from a context rewrite even when the title
# has no modifier ("Meeting", "Presentation"). Keep the list short so generic
# personal tasks do not get unrelated business results.
TASK_HEAD_REWRITES = frozenset({
    "meeting", "presentation", "report", "event", "interview", "budget",
    "claim", "permit", "license", "licence", "registration", "renewal",
})
_TASK_GENERIC_SEARCH_WORDS = frozenset({
    "agenda", "management", "process", "relations", "requirements", "checklist",
    "presentation",
})


@dataclass(frozen=True)
class SearchPlan:
    """A question, its concept path and the searches that should back it."""

    question: str
    topic: str
    searches: Tuple[str, ...]
    path_titles: Tuple[str, ...]
    path_nodes: Tuple[str, ...]
    focus: Tuple[str, ...]
    mode: str
    resolved_location: Optional[str] = None


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(text or "").lower())).strip()


def _dedupe(values: Sequence[str]) -> Tuple[str, ...]:
    seen: set[str] = set()
    result: List[str] = []
    for value in values:
        text = re.sub(r"\s+", " ", str(value or "")).strip(" ,;:-")
        key = text.lower()
        if text and key not in seen:
            seen.add(key)
            result.append(text)
    return tuple(result)


def _words(text: str, drop_stop_words: bool = True) -> List[str]:
    words = re.findall(r"[A-Za-z0-9]+", str(text or ""))
    if drop_stop_words:
        words = [word for word in words if len(word) >= 3 and word.lower() not in QUESTION_STOP]
    return words


def _windows(words: Sequence[str], sizes: Sequence[int] = (5, 4, 3, 2)) -> List[str]:
    """Longest multi-word combinations first, so context is not lost."""

    result: List[str] = []
    for size in sizes:
        for index in range(0, max(0, len(words) - size + 1)):
            phrase = " ".join(words[index:index + size])
            if _normalise(phrase) not in {_normalise(item) for item in result}:
                result.append(phrase)
        if len(result) >= 8:
            break
    return result


def _graph_path(question: str):
    """Resolve the concept path without making this module import-order sensitive."""

    try:
        import concept_graph

        return concept_graph.question_path(question)
    except Exception:
        return None


def _wikipedia_helpers():
    """Import lazily: subject cards already borrow Wikipedia's filler stripper."""

    from wikipedia import detect_location, resolve_location, topic_phrase, TOPIC_ALIASES

    return detect_location, resolve_location, topic_phrase, TOPIC_ALIASES


def plan(
    question: str,
    topic: Optional[str] = None,
    location: Optional[str] = None,
    limit: int = 6,
    use_graph: bool = True,
) -> SearchPlan:
    """Build the ordered searches and concept focus for one question."""

    text = str(question or "").strip()
    detect, resolve, topic_of, aliases = _wikipedia_helpers()
    resolved_location = resolve(location) if location else detect(text)
    resolved_topic = str(topic or topic_of(text)).strip()
    path = _graph_path(text) if use_graph else None

    path_titles = tuple(getattr(path, "titles", ()) or ())
    path_nodes = tuple(getattr(path, "nodes", ()) or ())
    mode = str(getattr(path, "mode", "concept") or "concept")
    focus = list(getattr(path, "focus", ()) or ())
    focus.extend(word for word in _words(resolved_topic))

    topic_words = _words(resolved_topic)
    searches: List[str] = [resolved_topic] if resolved_topic else []

    preferred = aliases.get(_normalise(resolved_topic), "")
    if preferred:
        searches.append(preferred)

    if resolved_location:
        core_words = [
            word for word in topic_words
            if word.lower() not in TASK_ACTION_WORDS
        ]
        core = " ".join(core_words) or resolved_topic
        searches.extend(
            [
                f"{core} in {resolved_location}",
                f"{core} rules in {resolved_location}",
                f"{resolved_topic} in {resolved_location}",
            ]
        )

    # Adjacent graph nodes become relationship searches ("A B"), so an answer
    # can find evidence about the link instead of only about one endpoint.
    for left, right in zip(path_titles, path_titles[1:]):
        searches.append(f"{left} {right}")

    # Multi-word combinations are the main upgrade: a phrase such as
    # "entropy relate to information" also searches "entropy information",
    # and a long task title keeps its meaningful 2-5 word windows.
    searches.extend(_windows(topic_words))

    if focus:
        focus_words: List[str] = []
        seen_words: set[str] = set()
        for word in _words(" ".join(str(value) for value in focus)):
            if word.lower() not in seen_words:
                seen_words.add(word.lower())
                focus_words.append(word)
        searches.extend(_windows(focus_words, sizes=(3, 2))[:3])

    if PROCEDURAL_CUE.search(text):
        searches.extend(
            [f"{resolved_topic} process", f"{resolved_topic} requirements"]
        )

    role = ROLE_CUE.search(text.lower())
    if role:
        role_name, country = role.group(1).strip(), role.group(2).strip(" .,")
        if role_name == "president":
            searches.append(f"head of state of {country}")
        elif role_name in {"prime minister", "chancellor"}:
            searches.append(f"head of government of {country}")
        else:
            searches.append(f"head of state of {country}")

    return SearchPlan(
        question=text,
        topic=resolved_topic,
        searches=_dedupe(searches)[: max(1, limit)],
        path_titles=path_titles,
        path_nodes=path_nodes,
        focus=_dedupe(str(value) for value in focus),
        mode=mode,
        resolved_location=resolved_location,
    )


def _task_rewrites(cleaned: str, words: Sequence[str]) -> List[str]:
    """Add concept-shaped searches for a personal task title.

    A task title is not expected to be an article title. "Investor meeting"
    should still reach meeting and investor-relations evidence, so familiar
    words are rewritten to their wider concept before generic word windows.
    """

    lowered = cleaned.lower()
    head = words[-1].lower() if words else ""
    rewrites: List[str] = []
    for key, aliases in TASK_SEARCH_ALIASES.items():
        if not re.search(rf"\b{re.escape(key)}\b", lowered):
            continue
        for alias in aliases:
            rewrites.append(alias)
            if (
                head
                and head != key
                and alias.lower() not in _TASK_GENERIC_SEARCH_WORDS
                and alias.lower().split()[-1] not in _TASK_GENERIC_SEARCH_WORDS
                and re.search(rf"\b{re.escape(head)}\b", alias.lower()) is None
            ):
                rewrites.append(f"{alias} {head}")
    if head in TASK_HEAD_REWRITES:
        rewrites.extend([f"business {head}", f"{head} agenda", f"{head} management"])
    if len(words) > 1:
        rewrites.append(head)
    return rewrites


def task_variants(topic: str, location: Optional[str] = None, limit: int = 6) -> Tuple[str, ...]:
    """Build several distinct Graph RAG searches from one personal task.

    The selector keeps the task title, adds concept aliases and head-noun
    rewrites, then falls back to multi-word windows, procedural suffixes and
    any concept-graph path. Only the strongest procedural evidence is shown.
    """

    cleaned = re.sub(r"\s+", " ", str(topic or "")).strip()
    if not cleaned:
        return ()
    words = [word for word in _words(cleaned, drop_stop_words=False) if len(word) >= 3]
    variants: List[str] = [cleaned]
    variants.extend(_task_rewrites(cleaned, words))

    if location:
        core_words = [
            word for word in words
            if word.lower() not in TASK_ACTION_WORDS
        ]
        core = " ".join(core_words) or cleaned
        variants.extend(
            [f"{core} in {location}", f"{core} rules in {location}"]
        )

    variants.extend(_windows(words))
    variants.extend(
        [
            f"{cleaned} process",
            f"{cleaned} requirements",
            f"{cleaned} checklist",
        ]
    )
    path = _graph_path(f"how to complete {cleaned}")
    variants.extend(str(title) for title in getattr(path, "titles", ()) or ())
    return _dedupe(variants)[: max(1, limit)]


__all__ = ["SearchPlan", "plan", "task_variants"]
