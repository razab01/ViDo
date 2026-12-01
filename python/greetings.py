"""Adaptive greeting replies backed by the shared greeting.json catalog.

The catalog holds several responses per conversational intent. Selection is
deterministic but not repetitive: already-used replies lose priority, the last
two replies are penalised, and the user's next turn nudges a reply's score up
or down. Python and the browser use the same file and the same selection idea.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple


DATA_FILE = Path(__file__).resolve().parent.parent / "greeting.json"
_LOCK = threading.RLock()
_DATA_CACHE: Optional[dict] = None


@dataclass
class _State:
    scores: Dict[str, float] = field(default_factory=dict)
    uses: Dict[str, int] = field(default_factory=dict)
    recent: List[str] = field(default_factory=list)


_STATE = _State()


def _data() -> dict:
    """Load the catalog once, but reload it if the file changes."""

    global _DATA_CACHE
    with _LOCK:
        if _DATA_CACHE is None:
            _DATA_CACHE = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        return _DATA_CACHE


def _all_choices() -> List[dict]:
    intents = _data().get("intents", {})
    return [
        choice
        for group in intents.values()
        for choice in group.get("responses", [])
        if str(choice.get("text") or "").strip()
    ]


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _learning() -> dict:
    defaults = {
        "reward": 0.25,
        "penalty": 0.35,
        "minScore": 0.35,
        "maxScore": 3.0,
        "recentPenalty": 0.08,
    }
    defaults.update(_data().get("learning", {}))
    return defaults


def responses(intent: str) -> Tuple[dict, ...]:
    """Return the configured responses for one intent."""

    group = _data().get("intents", {}).get(intent, {})
    return tuple(
        choice for choice in group.get("responses", []) if str(choice.get("text") or "").strip()
    )


def texts(intent: str) -> Tuple[str, ...]:
    """Return just the reply strings, useful for tests and UI hints."""

    return tuple(str(choice["text"]) for choice in responses(intent))


def next_reply(intent: str) -> str:
    """Choose the next reply for an intent, avoiding immediate repetition."""

    choices = responses(intent)
    if not choices:
        return ""
    config = _learning()
    low = float(config["minScore"])
    high = float(config["maxScore"])
    recent_penalty = float(config["recentPenalty"])

    with _LOCK:
        recent = tuple(_STATE.recent[-2:])
        best: Optional[Tuple[float, str, str]] = None
        for choice in choices:
            response_id = str(choice.get("id") or choice["text"])
            score = _clamp(float(_STATE.scores.get(response_id, 1.0)), low, high)
            weight = float(choice.get("weight") or 1.0)
            novelty = recent_penalty if response_id in recent else 1.0
            pressure = 1.0 / (1.0 + int(_STATE.uses.get(response_id, 0)))
            value = weight * score * novelty * pressure
            if best is None or value > best[0] + 1e-9:
                best = (value, response_id, str(choice["text"]))

        if best is None:
            return ""
        response_id = best[1]
        _STATE.uses[response_id] = int(_STATE.uses.get(response_id, 0)) + 1
        _STATE.recent = (_STATE.recent + [response_id])[-3:]
        return best[2]


def find_response_id(text: str) -> Optional[str]:
    """Map a previously shown reply back to its catalog id."""

    value = str(text or "").strip()
    for choice in _all_choices():
        if str(choice.get("text") or "").strip() == value:
            return str(choice.get("id") or value)
    return None


def greeting_score(response_id: str) -> float:
    """Current learned score for one response, mainly for tests and tuning."""

    with _LOCK:
        return _clamp(
            float(_STATE.scores.get(response_id, 1.0)),
            float(_learning()["minScore"]),
            float(_learning()["maxScore"]),
        )


def adjust_score(response_id: str, positive: bool) -> Optional[float]:
    """Nudge one reply's score after an implicit or explicit signal."""

    known = {str(choice.get("id")) for choice in _all_choices()}
    if response_id not in known:
        return None
    config = _learning()
    delta = float(config["reward"] if positive else -config["penalty"])
    with _LOCK:
        updated = _clamp(
            float(_STATE.scores.get(response_id, 1.0)) + delta,
            float(config["minScore"]),
            float(config["maxScore"]),
        )
        _STATE.scores[response_id] = updated
        return updated


def reset_greetings() -> None:
    """Reset adaptive state; used by tests and by an explicit user request."""

    global _STATE, _DATA_CACHE
    with _LOCK:
        _STATE = _State()
        _DATA_CACHE = None


__all__ = [
    "adjust_score",
    "find_response_id",
    "greeting_score",
    "next_reply",
    "reset_greetings",
    "responses",
    "texts",
]
