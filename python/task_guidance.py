"""Task status and completion guidance for Converse.

This module reads the workspace tasks the client sends with a chat turn. It is
deterministic: the workspace owns the real task records, this layer only reads
them. Completion guidance may consult the shared concept graph and an online
lookup, but both are evidence only. If either is unavailable, the answer still
stands on the task's own description, checkpoints and flowchart steps.

Visible replies never expose engine names, source badges, local paths or
metadata. The internet check is internal enrichment, not a citation in chat.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Dict, List, Optional, Sequence, Tuple

import procedural_answers
import query_planner
import wikipedia

# A booking instruction is a write request, never a task-status read.
_BOOKING_START = re.compile(
    r"^\s*(?:(?:please\s+)?(?:book|schedule|create|add|set\s*up|remind\s+me)\b)",
    re.I,
)
_TASK_NOUN = re.compile(
    r"\b(?:task|tasks|to-?do|todos?|checklist|errand|errands|deadline|deadlines)\b",
    re.I,
)
_REFERENCE = re.compile(r"\b(?:it|this|that|my|mine|last|previous|current)\b", re.I)
_STATUS = re.compile(
    r"\b(?:update|updates|status|progress|state|due|deadline|when|completed|"
    r"complete|finished|done|overdue|upcoming|today|show|list|which|what|"
    r"tell(?:\s+me)?|about|have|all|any|give)\b",
    re.I,
)
_HELP = re.compile(
    r"\b(?:how|steps?|guide|complete|finish|get\s+done|work\s+on|next|help|tutorial)\b",
    re.I,
)
_BADGE_START = re.compile(
    r"^\s*(?:Wikipedia|arXiv|Source|Engine|Local|Python)\s*:\s*",
    re.I,
)
_SOURCE_NAME = re.compile(r"\b(?:Wikipedia|arXiv)\b", re.I)
_URL = re.compile(r"https?://\S+")
_WHITESPACE = re.compile(r"\s+")

# A person can state a place as a whole conversational turn, with filler words
# but no task question. Recognise it so "suppose if i am germant then" is read as
# a location update instead of a philosophy question about "I am".
_LOCATION_ONLY = re.compile(
    r"^(?:(?:suppose|what\s+if|if)\s+)?(?:if\s+)?(?:i\s+am|i'm)"
    r"(?:\s+in|\s+from)?\s+(?:the\s+)?[A-Za-z][\w.'-]*(?:\s+then)?[.!?]*$",
    re.I,
)

# A support check can stop once one result is clearly about the task and the
# stated place. The remaining variants only add network latency to chat.
_STRONG_GUIDANCE_SCORE = 8.0

_STOP_WORDS = {
    "about", "active", "all", "an", "and", "any", "are", "book", "can",
    "checklist", "complete", "completed", "deadline", "deadlines", "do",
    "does", "done", "due", "errand", "errands", "finish", "finished", "for",
    "from", "get", "give", "help", "how", "is", "it", "latest", "list",
    "me", "my", "next", "of", "on", "or", "overdue", "progress", "show",
    "state", "status", "steps", "task", "tasks", "tell", "that", "the",
    "this", "to", "today", "todo", "todos", "update", "updates", "upcoming",
    "was", "what", "when", "which", "who", "with", "work", "working", "you",
}


def _clean_text(value: Any) -> str:
    return _WHITESPACE.sub(" ", str(value or "")).strip()


def _tokens(text: Any) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z0-9]+", str(text or "").lower())
        if len(token) > 2 and token not in _STOP_WORDS
    }


def location_statement_answer(question: str) -> Optional[str]:
    """Acknowledge a standalone location statement without guessing a topic."""

    text = _clean_text(question)
    if not _LOCATION_ONLY.fullmatch(text):
        return None
    location = wikipedia.detect_location(text) or wikipedia.resolve_location(text)
    if not location:
        return None
    return (
        f"Got it — I’ll use {location} when I check the rules that apply there. "
        "Tell me which task you want help with."
    )


def wants_guidance(question: str, tasks: Sequence[dict]) -> bool:
    """Return True only for task reads, not for creating or booking tasks."""

    text = _clean_text(question)
    if not text or not tasks or _BOOKING_START.match(text):
        return False
    mentions_task = (
        bool(_TASK_NOUN.search(text))
        or bool(_REFERENCE.search(text))
        or select_task(text, tasks) is not None
    )
    return mentions_task and bool(_STATUS.search(text) or _HELP.search(text))


def normalise_tasks(tasks: Optional[Sequence[dict]]) -> List[dict]:
    """Keep only task fields the answer engine is allowed to read."""

    result: List[dict] = []
    for raw in list(tasks or []):
        if not isinstance(raw, dict):
            continue
        task = {
            "id": _clean_text(raw.get("id")),
            "title": _clean_text(raw.get("title")),
            "description": _clean_text(raw.get("description")),
            "startDate": _clean_text(raw.get("startDate")),
            "dueDate": _clean_text(raw.get("dueDate")),
            "dueTime": _clean_text(raw.get("dueTime")),
            "priority": _clean_text(raw.get("priority")),
            "state": _clean_text(raw.get("state")) or "active",
            "category": _clean_text(raw.get("category")),
            "completedAt": _clean_text(raw.get("completedAt")),
            "isArchived": bool(raw.get("isArchived")),
        }
        notes = raw.get("checkpointNotes")
        if isinstance(notes, list):
            task["checkpointNotes"] = [_clean_text(note) for note in notes if _clean_text(note)][:8]
        steps = raw.get("steps")
        if isinstance(steps, list):
            task["steps"] = [_clean_text(step) for step in steps if _clean_text(step)][:10]
        if task["title"]:
            result.append(task)
    return result


def select_task(question: str, tasks: Sequence[dict]) -> Optional[dict]:
    """Resolve the task named in a question without guessing from generic words."""

    query_tokens = _tokens(question)
    lower_question = str(question or "").lower()
    best: Optional[Tuple[int, dict]] = None
    for task in tasks:
        title = _clean_text(task.get("title"))
        title_tokens = _tokens(title)
        if not title_tokens:
            continue
        overlap = query_tokens & title_tokens
        score = len(overlap) * 12
        if title.lower() in lower_question:
            score += 100
        score += min(3, len(query_tokens & _tokens(task.get("description"))))
        if score > 0 and (best is None or score > best[0]):
            best = (score, task)
    if best and (best[0] >= 12 or best[1]["title"].lower() in lower_question):
        return best[1]

    visible = [task for task in tasks if not task.get("isArchived")]
    if len(visible) == 1 and _REFERENCE.search(str(question or "")):
        return visible[0]
    return None


def _date_label(task: dict) -> str:
    due = _clean_text(task.get("dueDate"))
    if not due:
        return ""
    time = _clean_text(task.get("dueTime"))
    return f" due {due}{f' at {time}' if time else ''}"


def _task_summary(task: dict) -> str:
    title = _clean_text(task.get("title"))
    state = "complete" if task.get("state") == "completed" else "active"
    return f"“{title}” ({state}{_date_label(task)})"


def _task_state_label(task: dict) -> str:
    if task.get("isArchived"):
        return "archived, complete" if task.get("state") == "completed" else "archived"
    return "complete" if task.get("state") == "completed" else "active"


def _task_line(task: dict, index: int) -> str:
    """One readable, indexed line in a task list."""

    title = _clean_text(task.get("title"))
    details = [f"{_task_state_label(task)}{_date_label(task)}"]
    priority = _clean_text(task.get("priority"))
    category = _clean_text(task.get("category"))
    if priority:
        details.append(f"priority {priority}")
    if category:
        details.append(f"category {category}")
    return f"{index}. “{title}” — {'; '.join(details)}."


def _numbered_tasks(tasks: Sequence[dict]) -> str:
    """Number every task; a long list is still clearer than a truncated one."""

    return "\n".join(_task_line(task, index) for index, task in enumerate(tasks, 1))


def _due_date(task: dict, reference_date: date) -> Optional[date]:
    value = _clean_text(task.get("dueDate"))
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def status_answer(
    question: str,
    tasks: Sequence[dict],
    reference_date: Optional[date] = None,
) -> str:
    """Answer status and progress reads from the workspace task records."""

    today = reference_date or date.today()
    visible = [task for task in tasks if _clean_text(task.get("title"))]
    archived = [task for task in visible if task.get("isArchived")]
    unarchived = [task for task in visible if not task.get("isArchived")]
    active = [task for task in unarchived if task.get("state") != "completed"]
    completed = [task for task in unarchived if task.get("state") == "completed"]
    lower = str(question or "").lower()
    selected = select_task(question, visible)

    if selected:
        parts = [f"“{_clean_text(selected.get('title'))}” is {_task_state_label(selected)}."]
        if selected.get("dueDate"):
            due_time = _clean_text(selected.get("dueTime"))
            time_part = f" at {due_time}" if due_time else ""
            parts.append(f"Due {_clean_text(selected.get('dueDate'))}{time_part}.")
        if selected.get("priority"):
            parts.append(f"Priority: {_clean_text(selected.get('priority'))}.")
        if selected.get("category"):
            parts.append(f"Category: {_clean_text(selected.get('category'))}.")
        notes = [note for note in list(selected.get("checkpointNotes") or []) if note]
        if notes:
            parts.append(f"Latest update: {notes[-1]}.")
        if selected.get("completedAt"):
            parts.append(f"Completed on {_clean_text(selected.get('completedAt'))}.")
        return " ".join(parts)

    if re.search(r"\b(?:how many|count|number)\b", lower):
        archived_part = (
            f" and {len(archived)} archived {'task' if len(archived) == 1 else 'tasks'}"
            if archived
            else ""
        )
        return (
            f"You have {len(active)} active "
            f"{'task' if len(active) == 1 else 'tasks'}, {len(completed)} completed "
            f"{'task' if len(completed) == 1 else 'tasks'}{archived_part}."
        )

    if re.search(r"\b(?:archived|archive)\b", lower):
        if not archived:
            return "No tasks are archived."
        return f"Archived:\n{_numbered_tasks(archived)}"

    if re.search(r"\b(?:completed|finished|done)\b", lower):
        if not completed:
            return "No tasks are marked complete yet."
        return f"Completed:\n{_numbered_tasks(completed)}"

    if re.search(r"\b(?:overdue|late)\b", lower):
        overdue = [
            task for task in active
            if (due := _due_date(task, today)) is not None and due < today
        ]
        if not overdue:
            return "No active tasks are overdue."
        return f"Overdue:\n{_numbered_tasks(overdue)}"

    if re.search(r"\btoday\b", lower):
        due_today = [
            task for task in active
            if _clean_text(task.get("dueDate")) == today.isoformat()
        ]
        if not due_today:
            return "No active tasks are due today."
        return f"Due today:\n{_numbered_tasks(due_today)}"

    if re.search(r"\bupcoming\b", lower):
        upcoming = [
            task for task in active
            if (due := _due_date(task, today)) is not None and due >= today
        ]
        if not upcoming:
            return "No active tasks have a future due date."
        return f"Upcoming:\n{_numbered_tasks(upcoming)}"

    if not visible:
        return "You do not have any tasks to update yet."

    if re.search(r"\ball\b", lower):
        return (
            f"All {len(visible)} {'task' if len(visible) == 1 else 'tasks'}:\n"
            f"{_numbered_tasks(visible)}"
        )

    if not active:
        plural = "task is" if len(completed) == 1 else "tasks are"
        archived_part = f" {len(archived)} archived." if archived else ""
        return f"All {len(completed)} {plural} complete:\n{_numbered_tasks(completed)}{archived_part}"

    extra_parts = []
    if completed:
        extra_parts.append(f"{len(completed)} completed")
    if archived:
        extra_parts.append(f"{len(archived)} archived")
    extra = f" You also have {' and '.join(extra_parts)}." if extra_parts else ""
    return (
        f"You have {len(active)} active "
        f"{'task' if len(active) == 1 else 'tasks'}:\n{_numbered_tasks(active)}{extra}"
    )


def _clean_context(value: Any) -> str:
    text = _BADGE_START.sub("", _clean_text(value))
    text = _SOURCE_NAME.sub("", text)
    text = _URL.sub("", text)
    text = _WHITESPACE.sub(" ", text).strip(" ,;:-")
    if not text:
        return ""
    # Keep only complete sentences. A chopped sentence looks like fabricated
    # guidance, especially when an encyclopedia extract is only loosely related.
    kept: List[str] = []
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        sentence = sentence.strip()
        if not sentence or len(sentence) > 520:
            continue
        candidate = " ".join([*kept, sentence])
        if len(candidate) > 520:
            break
        kept.append(sentence)
    return " ".join(kept)


def _content_tokens(value: Any) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z0-9]+", str(value or "").lower())
        if len(token) >= 4 and token not in _STOP_WORDS
    }


# An encyclopedia article is useful only when it describes a rule, process or
# document. A film, song or biography with the same title must not become the
# "how to finish" guidance for a personal task.
_PROCEDURAL_EVIDENCE = re.compile(
    r"\b(?:agenda|apply|application|approve|authority|checklist|communicat(?:e|ed|es|ing|ion|ions)|"
    r"complete|deadline|decide|decision|decisions|document|file|form|guideline|inspection|"
    r"issue[sd]?|law|licen[cs]e|management|minutes|objective|objectives|office|"
    r"outcome|outcomes|permit|policy|prepar(?:e|ed|ation)|present(?:s|ed|ation)?|procedure|"
    r"process|registr(?:ation|ed)?|register|renew(?:al|ed)?|require(?:d|s|ment|ments)?|"
    r"review(?:s|ed)?|rule|rules|schedule|shareholder|shareholders|specification|specifications|"
    r"stakeholder|stakeholders|step|steps|submit|verify)\b",
    re.I,
)


# Same-name pages about television, film, music, rides or hardware are not
# procedures. Their titles share task words, but their opening lines identify
# them as artifacts, so they must never become "how to finish" guidance.
_NON_TASK_TITLE = re.compile(
    r"\((?:film|tv|television|episode|song|album|novel|series|"
    r"microarchitecture|coaster|roller coaster)\)",
    re.I,
)
_NON_TASK_OPENING = re.compile(
    r"\b(?:is|was)\b[^.]{0,200}\b(?:film|television series|tv series|sitcom|"
    r"episode|roller coaster|coaster|microarchitecture|cpu|gpu|processor|"
    r"song|album|novel)\b",
    re.I,
)


def _is_non_task_article(title: str, extract: str) -> bool:
    return bool(_NON_TASK_TITLE.search(title) or _NON_TASK_OPENING.search(extract[:320]))


# Evidence is turned into short, actionable steps instead of being pasted into
# chat. Each step is unlocked by wording found in the selected articles, so the
# advice stays tied to retrieved material rather than invented from memory.
_EVIDENCE_STEP_RULES = (
    (
        re.compile(r"\b(?:require(?:d|ments?)?|rules?|laws?|policy|procedures?)\b", re.I),
        "Check the requirements that apply before you begin.",
    ),
    (
        re.compile(r"\b(?:document|form|proof|inspection|permit|licen[cs]e)\b", re.I),
        "Gather the forms, proof and documents you need.",
    ),
    (
        re.compile(r"\bagenda\b", re.I),
        "Set an agenda with the items you need to cover, in order.",
    ),
    (
        re.compile(r"\b(?:communicat\w*|shareholders?|stakeholders?|investors?)\b", re.I),
        "Confirm what you need to communicate and the questions to be ready for.",
    ),
    (
        re.compile(r"\b(?:prepar\w*|present\w*)\b", re.I),
        "Prepare the material you will present or share.",
    ),
    (
        re.compile(r"\breview\w*\b", re.I),
        "Review the draft and fix anything missing before you finish.",
    ),
    (
        re.compile(r"\bsubmit\b", re.I),
        "Submit the completed material to the right office or person.",
    ),
    (
        re.compile(r"\b(?:decision|decisions|outcome|outcomes|minutes|follow[- ]?up)\b", re.I),
        "Record the decisions, follow-ups and next actions before you close.",
    ),
)


def _context_tokens(task: dict) -> set[str]:
    return _content_tokens(
        " ".join(
            [
                _clean_text(task.get("title")),
                _clean_text(task.get("description")),
                " ".join(_clean_text(step) for step in list(task.get("steps") or [])),
            ]
        )
    )


def _relevant_context(
    text: str,
    topic: str,
    task: dict,
    source_title: str = "",
    support_terms: Optional[set[str]] = None,
) -> bool:
    """Keep evidence only when it clearly belongs to this task."""

    haystack = f"{source_title} {text}".lower()
    if _is_non_task_article(source_title, text):
        return False
    if not _PROCEDURAL_EVIDENCE.search(haystack):
        return False
    # A title match alone is not enough: "Morning Walk" the film must not
    # become guidance for a "Morning walk" errand. Require real task words in
    # the article body and a process/rule cue, allowing simple plurals.
    tokens = support_terms if support_terms is not None else _context_tokens(task)
    overlap = {
        token
        for token in tokens
        if re.search(rf"\b{re.escape(token)}(?:s|es)?\b", haystack)
    }
    return len(overlap) >= 2


def _location_compatible(location: Optional[str], text: str) -> bool:
    """Never show another country's facts after the person states their own."""

    if not location:
        return True
    if wikipedia.location_matches(location, text):
        return True
    for other in wikipedia.LOCATION_ALIASES:
        if other != location and wikipedia.location_matches(other, text):
            return False
    return True


def _topic_from_task(task: dict) -> str:
    title = _clean_text(task.get("title"))
    cleaned = re.sub(
        r"\b(?:task|to-?do|todo|reminder|complete|finish)\b",
        " ",
        title,
        flags=re.I,
    )
    cleaned = re.sub(r"[^A-Za-z0-9\s-]", " ", cleaned)
    tokens = [token for token in cleaned.split() if len(token) > 2]
    return " ".join(tokens[:6]).strip() or title


def _search_topics_for_task(topic: str, location: Optional[str]) -> List[str]:
    """Build a few distinct Graph RAG lookups from one task.

    The task title alone can land on a same-named film or company. The shared
    planner keeps the title, meaningful multi-word combinations and a
    procedure- or place-shaped rewrite, so the best-of-N selector can compare
    several current candidates before choosing the most useful one.
    """

    cleaned = _clean_text(topic)
    if not cleaned:
        return []
    return list(query_planner.task_variants(cleaned, location, limit=6))


def _is_strong_guidance(
    evidence: Any,
    topic: str,
    location: Optional[str],
) -> bool:
    """Decide when one more lookup cannot improve a visible guidance reply.

    A high relevance score alone is not enough: a generic article such as
    "A tax return is a form..." can look relevant but omit the local procedure.
    Stop early only when the result is tied to the stated place, or is the task
    topic itself with several procedural signals.
    """

    title = _clean_text(getattr(evidence, "title", None))
    extract = _clean_context(getattr(evidence, "extract", None))
    haystack = f"{title} {extract}".lower()
    procedure_hits = len(_PROCEDURAL_EVIDENCE.findall(haystack))
    placed = bool(location and wikipedia.location_matches(location, haystack))
    phrase = topic.lower().strip()
    specific = bool(phrase and phrase in haystack)
    return (placed and procedure_hits >= 2) or (specific and procedure_hits >= 3)


def _score_evidence(
    evidence: Any,
    task: dict,
    topic: str,
    location: Optional[str],
    question: str = "",
    lookup_topic: str = "",
) -> Optional[Tuple[float, str]]:
    """Score one candidate against the task, place and procedural value."""

    supported = bool(getattr(evidence, "supported", False))
    raw_extract = _clean_context(getattr(evidence, "extract", None))
    if not supported or not raw_extract:
        return None
    title = _clean_text(getattr(evidence, "title", None))
    support_terms = _context_tokens(task) | _content_tokens(
        " ".join([topic, lookup_topic, _clean_text(task.get("title"))])
    )
    if not _relevant_context(raw_extract, topic, task, title, support_terms):
        return None
    if not _location_compatible(location, f"{title} {raw_extract}"):
        return None

    # Reframed evidence is what the person sees. Score that text so a long
    # encyclopedia lead cannot win on words the visible reply will not contain.
    synthesised = wikipedia.synthesize_extract(
        question or topic,
        lookup_topic or title or topic,
        raw_extract,
        focus=sorted(support_terms),
        mode="procedure",
    ).strip()
    text = synthesised or raw_extract
    haystack = f"{title} {text}".lower()
    overlap = sum(
        1
        for token in support_terms
        if re.search(rf"\b{re.escape(token)}(?:s|es)?\b", haystack)
    )
    # The words before a generic head noun ("investor" in "Investor meeting")
    # tell two tasks apart. Reward evidence that keeps that modifier instead of
    # letting a broad "Meeting" article win on its own.
    title_words = [
        word
        for word in re.findall(
            r"[A-Za-z0-9]+", _clean_text(task.get("title")).lower()
        )
        if len(word) >= 4 and word not in _STOP_WORDS
    ]
    modifiers = set(title_words[:-1])
    modifier_hits = sum(
        1
        for token in modifiers
        if re.search(rf"\b{re.escape(token)}(?:s|es)?\b", haystack)
    )
    procedural = min(len(_PROCEDURAL_EVIDENCE.findall(haystack)), 4)
    exact = 4 if topic and topic.lower() in haystack else 0
    specific = 2 if lookup_topic and lookup_topic.lower() in haystack else 0
    placed = 6 if location and wikipedia.location_matches(location, haystack) else 0
    score = (
        overlap * 3 + modifier_hits * 4 + procedural * 2 + exact + specific
        + placed + len(text) / 1000
    )
    return score, text


def _steps_from_task(task: dict, include_fallback: bool = True) -> List[str]:
    steps: List[str] = []

    def add(value: Any, skip_when_covered: bool = False) -> None:
        text = _clean_text(value).rstrip(" .;:")
        if not text or text.lower() in {item.lower() for item in steps}:
            return
        if skip_when_covered:
            incoming = _content_tokens(text)
            if incoming and any(
                _content_tokens(item) and _content_tokens(item).issubset(incoming)
                for item in steps
            ):
                # A description sentence that only restates a flowchart step
                # would make the guidance look repetitive.
                return
        steps.append(text)

    for step in list(task.get("steps") or []):
        add(step)
    description = _clean_text(task.get("description"))
    if description:
        for sentence in re.split(r"(?<=[.!?;])\s+", description):
            add(sentence, skip_when_covered=True)
    if not steps and include_fallback:
        title = _clean_text(task.get("title")) or "this task"
        add(f"Clarify what {title} needs")
        add(f"Work through the main items for {title}")
        add(f"Check the result against the deadline and mark {title} complete")
    return steps[:5]


def _steps_from_evidence(candidates: Sequence[Tuple[float, str]]) -> List[str]:
    """Turn retrieved guidance into short steps, strongest evidence first."""

    corpus = " ".join(text for _, text in candidates[:3]).lower()
    steps: List[str] = []
    for pattern, step in _EVIDENCE_STEP_RULES:
        if pattern.search(corpus) and step not in steps:
            steps.append(step)
    return steps[:4]


def completion_answer(question: str, task: dict, location: Optional[str] = None) -> str:
    """Give practical next steps grounded in current location-aware evidence."""

    title = _clean_text(task.get("title"))
    was_completed = task.get("state") == "completed"

    explicit_steps = _steps_from_task(task, include_fallback=False)
    notes = [note for note in list(task.get("checkpointNotes") or []) if note]
    resolved_location = wikipedia.detect_location(question) or wikipedia.resolve_location(location)

    # Completion help is dynamic by design. The workspace supplies the task and
    # its checklist, but the rule/procedure wording always comes from a current
    # multi-search retrieval. Local concept cards never answer a "how do I
    # finish this" question, especially once the person has named a location.
    topic = _topic_from_task(task)

    # A local procedural guide is the cleanest source for short how-to tasks.
    # The user's own checklist always wins, and location-specific questions
    # still use the current evidence path below.
    if not explicit_steps:
        local_guide = procedural_answers.guide_for_topic(title) or (
            procedural_answers.guide_for_topic(topic) if topic else None
        )
        if local_guide and (not resolved_location or local_guide.get("locationNeutral", True)):
            reply = procedural_answers.format_guide(local_guide, title_override=title)
            if was_completed:
                reply = f"“{title}” is already marked complete. For reference:\n{reply}"
            if notes:
                reply += f" You have already noted: {notes[-1]}."
            return reply

    evidence_text = ""
    candidates: List[Tuple[float, str]] = []
    if topic:
        seen: set[Tuple[str, str]] = set()
        lookup_question = f"{question} {topic} {' '.join(explicit_steps)}".strip()
        for lookup_topic in _search_topics_for_task(topic, resolved_location):
            try:
                evidence = wikipedia.evidence(
                    lookup_topic,
                    lookup_question,
                    topic=lookup_topic,
                    location=resolved_location,
                )
            except Exception:
                continue
            scored = _score_evidence(
                evidence,
                task,
                topic,
                resolved_location,
                question=lookup_question,
                lookup_topic=lookup_topic,
            )
            if not scored:
                continue
            score, candidate = scored
            key = (candidate.lower(), _clean_text(getattr(evidence, "title", None)).lower())
            if key in seen:
                continue
            seen.add(key)
            candidates.append((score, candidate))
            # A result tied to the stated place, or to the exact task with a
            # real procedure, cannot be improved by the remaining variants.
            # Stop here so a visible reply is not held up by extra lookups.
            if score >= _STRONG_GUIDANCE_SCORE and _is_strong_guidance(
                evidence, topic, resolved_location
            ):
                break
        if candidates:
            evidence_text = max(candidates, key=lambda item: item[0])[1]

    # Prefer the user's own checklist. When they only gave a short task title,
    # turn the retrieved evidence into steps instead of repeating the generic
    # "clarify / work through / check" fallback.
    steps = explicit_steps or _steps_from_evidence(candidates) or _steps_from_task(
        task, include_fallback=False
    )
    if not steps:
        completed_note = " It is already marked complete." if was_completed else ""
        return (
            f"I don’t have a specific guide for “{title}” yet.{completed_note} "
            "Add a description or checklist to the task and I can use those details, "
            "or tell me what the task involves."
        )
    checklist = " ".join(
        f"{index}) {_clean_text(step).rstrip(' .;:')}."
        for index, step in enumerate(steps, 1)
    )

    if evidence_text:
        reframed = evidence_text.rstrip(".")
        reframed = reframed[0].lower() + reframed[1:] if reframed[:1].isupper() else reframed
        if resolved_location:
            opening = f"For {resolved_location}, “{title}”: {reframed}."
        else:
            opening = f"For “{title}”, {reframed}."
        parts = [opening]
        if checklist:
            label = "Your task checklist:" if explicit_steps else "Here's the plan:"
            parts.append(f"{label} {checklist}")
        if notes:
            parts.append(f"You have already noted: {notes[-1]}.")
        if was_completed:
            parts.insert(0, f"“{title}” is already marked complete. For reference:")
        return " ".join(parts)

    parts = [f"To finish “{title}”:"]
    if checklist:
        parts.append(checklist)
    if notes:
        parts.append(f"You have already noted: {notes[-1]}.")
    if was_completed:
        parts.insert(0, f"“{title}” is already marked complete. For reference:")
    return " ".join(parts)


def answer(
    question: str,
    tasks: Optional[Sequence[dict]] = None,
    reference_date: Optional[date] = None,
    location: Optional[str] = None,
) -> Optional[str]:
    """Return a task-grounded Converse reply, or None when this layer declines."""

    normalised = normalise_tasks(tasks)
    if not wants_guidance(question, normalised):
        return None

    selected = select_task(question, normalised)
    if _HELP.search(str(question or "")):
        if selected:
            return completion_answer(question, selected, location)
        return "Tell me which task you want to complete, and I’ll lay out the steps."
    return status_answer(question, normalised, reference_date)


__all__ = [
    "answer",
    "completion_answer",
    "location_statement_answer",
    "normalise_tasks",
    "select_task",
    "status_answer",
    "wants_guidance",
]
