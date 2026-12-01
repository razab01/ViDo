"""Deterministic procedural how-to answers without a generative model.

The curated guides in ``data/procedural_guides.json`` are a small local
knowledge base. A light keyword scorer chooses the best matching guide and a
template renders it, so replies stay grounded and never invent steps.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

_GUIDE_PATH = Path(__file__).resolve().parents[1] / "data" / "procedural_guides.json"
_WHITESPACE = re.compile(r"\s+")
_WORD = re.compile(r"[a-z0-9]+")
_PROCEDURAL = re.compile(
    r"\b(?:how|steps?|guide|recipe|make|bake|cook|prepare|fix|change|clean|"
    r"write|draft|send|brew|set\s*up|start|do)\b",
    re.I,
)
_STOP_WORDS = {
    "about", "after", "again", "all", "also", "an", "and", "any", "are",
    "can", "could", "do", "does", "for", "from", "get", "give", "have",
    "help", "how", "i", "in", "is", "it", "me", "my", "of", "on", "or",
    "please", "should", "some", "that", "the", "this", "to", "task",
    "tasks", "tell", "then", "there", "these", "they", "this", "up",
    "use", "want", "was", "what", "when", "where", "which", "who", "with",
    "would", "you", "your",
}


def _clean(value: Any) -> str:
    return _WHITESPACE.sub(" ", str(value or "")).strip()


def _tokens(text: Any) -> set[str]:
    return {
        token
        for token in _WORD.findall(str(text or "").lower())
        if len(token) > 2 and token not in _STOP_WORDS
    }


def _load_guides() -> List[dict]:
    try:
        raw = json.loads(_GUIDE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [
        item for item in raw
        if isinstance(item, dict) and _clean(item.get("title")) and item.get("steps")
    ]


GUIDES: List[dict] = _load_guides()


def wants_procedural_answer(question: str) -> bool:
    """Return True when the question actually asks for a how-to answer."""

    text = _clean(question)
    return bool(text and _PROCEDURAL.search(text))


def _score_guide(question: str, guide: dict) -> float:
    question_tokens = _tokens(question)
    if not question_tokens:
        return 0.0

    title = _clean(guide.get("title"))
    aliases = [_clean(value) for value in list(guide.get("aliases") or []) if _clean(value)]
    keywords = [_clean(value) for value in list(guide.get("keywords") or []) if _clean(value)]

    alias_tokens = _tokens(" ".join(aliases))
    title_tokens = _tokens(title)
    keyword_tokens = _tokens(" ".join(keywords))

    score = 8.0 * len(question_tokens & alias_tokens)
    score += 5.0 * len(question_tokens & title_tokens)
    score += 3.0 * len(question_tokens & keyword_tokens)

    lower_question = _clean(question).lower()
    for phrase in [*aliases, title]:
        if phrase and phrase.lower() in lower_question:
            score += 25.0

    if _PROCEDURAL.search(question):
        score += 2.0
    return score


def best_guide(question: str, min_score: float = 14.0) -> Optional[Tuple[float, dict]]:
    """Return the strongest local guide for a question, if one is reliable."""

    best: Optional[Tuple[float, dict]] = None
    for guide in GUIDES:
        score = _score_guide(question, guide)
        if score >= min_score and (best is None or score > best[0]):
            best = (score, guide)
    return best


def guide_for_topic(topic: str) -> Optional[dict]:
    """Resolve a workspace task title such as 'Bake a birthday cake'."""

    match = best_guide(topic, min_score=16.0)
    return match[1] if match else None


def _action_title(value: Any) -> str:
    text = _clean(value)
    text = re.sub(
        r"^\s*(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:how\s+to|how\s+do\s+i)\s+",
        "",
        text,
        flags=re.I,
    ).strip(" .")
    if not text:
        return ""
    return text[0].lower() + text[1:] if text[:1].isupper() else text


def format_guide(guide: dict, title_override: Optional[str] = None) -> str:
    """Render a guide as a short, badge-free, numbered answer."""

    title = _action_title(title_override or guide.get("title"))
    summary = _clean(guide.get("summary")).rstrip(" .")
    parts = [f"To {title}: {summary}." if summary else f"To {title}:"]

    materials = [
        _clean(value).rstrip(" .")
        for value in list(guide.get("materials") or [])
        if _clean(value)
    ]
    if materials:
        parts.append("You'll need: " + "; ".join(materials) + ".")

    steps = [
        _clean(value).rstrip(" .")
        for value in list(guide.get("steps") or [])
        if _clean(value)
    ]
    if steps:
        parts.append("Steps:\n" + "\n".join(f"{index}. {step}." for index, step in enumerate(steps, 1)))

    tip = _clean(guide.get("tip")).rstrip(" .")
    if tip:
        parts.append(f"Tip: {tip}.")
    sources = [
        source for source in list(guide.get("sources") or [])
        if isinstance(source, dict) and _clean(source.get("title")) and _clean(source.get("url"))
    ]
    if sources:
        parts.append(
            "Sources:\n" + "\n".join(
                f"- {_clean(source.get('title'))} — {_clean(source.get('url'))}"
                for source in sources
            )
        )
    return "\n".join(parts)


def answer(question: str) -> Optional[str]:
    """Answer a how-to question from the local guide set."""

    if not wants_procedural_answer(question):
        return None
    match = best_guide(question)
    if not match:
        return None
    return format_guide(match[1])


__all__ = [
    "answer",
    "best_guide",
    "format_guide",
    "guide_for_topic",
    "wants_procedural_answer",
]
