"""Offline DPO routing policy for Converse task wording.

This module is deliberately separate from the ML Lab's fixed ten-model
registry. It is a small server-side preference-tuned router/reranker: it learns
which structured action a reworded request should take, then the existing
deterministic booking/task parsers remain authoritative.

It never runs numeric inference in the browser and needs no network access.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import re
import threading
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

LABELS: Tuple[str, ...] = ("create_task", "book_plan", "answer")
FEATURE_DIMENSION = 512
DEFAULT_BETA = 0.1
DEFAULT_LEARNING_RATE = 0.12
DEFAULT_SFT_WEIGHT = 0.5
DEFAULT_EPOCHS = 90

_POLICY_LOCK = threading.RLock()
_ACTIVE_POLICY: Optional["ConverseDPOPolicy"] = None

_TYPOS: Tuple[Tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(pattern, re.I), replacement)
    for pattern, replacement in (
        (r"\b(?:scedul\w*|schedul|schedue|schedual|shedule|shedul|schdule|scheule)\b", "schedule"),
        (r"\b(?:bok|buok|bookk|boook)\b", "book"),
        (r"\b(?:crate|creat|creaet)\b", "create"),
        (r"\b(?:tomm?orow|tomorow|tomorrowr|2moro|2morow)\b", "tomorrow"),
        (r"\b(?:todya|todai|tooday)\b", "today"),
        (r"\b(?:taskt|taskk|taks)\b", "task"),
        (r"\b(?:todot|todoos|toodos)\b", "todo"),
        (r"\b(?:remider|remindr)\b", "reminder"),
    )
)

_CANONICAL_RULES: Tuple[Tuple[re.Pattern[str], str], ...] = tuple(
    (re.compile(pattern, re.I), replacement)
    for pattern, replacement in (
        (r"^\s*(?:hey|hi|hello|yo|howdy|ok|okay|so|well|thanks|thank\s+you)\b[\s,.:-]*", ""),
        (r"^(?:can|could|would)\s+you\s+(?:please\s+)?", ""),
        (r"^(?:i\s+)?(?:wanna|want|wanted|would\s+like|need)\s+to\s+", ""),
        (r"^(?:i\s+)?(?:will|am\s+going\s+to)\s+", ""),
        (r"^please\s+", ""),
        (r"^(?:i\s+)?need\s+to\s+", "create a task for "),
        (r"^(?:remind|remember)\s+me\s+to\s+", "create a task for "),
        (r"^don'?t\s+let\s+me\s+forget\s+to\s+", "create a task for "),
        (r"^set\s+(?:me\s+)?a\s+reminder\s+to\s+", "create a task for "),
        (r"^make\s+a\s+note\s+to\s+", "create a task for "),
        (r"^note\s+to\s+self\s*(?:to)?\s*", "create a task for "),
        (r"^jot\s+down\s+(?:a\s+)?(?:note\s+)?(?:to\s+|for\s+)?", "create a task for "),
        (r"^keep\s+(?:a\s+)?(?:note|reminder)\s+to\s+", "create a task for "),
        (r"^put\s+(.+?)\s+on\s+my\s+(?:list|todo|to-?do|tasks?)\b(.*)$", r"create a task for \1\2"),
        (r"^add\s+(.+?)\s+to\s+my\s+(?:list|todo|to-?do|tasks?)\b(.*)$", r"create a task for \1\2"),
    )
)

_CREATE_WORDS = (
    "create", "book", "schedule", "add", "save", "make", "set", "remind",
    "reminder", "remember", "jot", "note", "forget", "generate", "put", "draft",
)
_TASK_WORDS = ("task", "tasks", "todo", "todos", "reminder", "reminders", "item", "items")
_PLAN_WORDS = ("plan", "plans", "schedule", "itinerary", "agenda", "checklist", "list", "handbook")
_DOCUMENT_WORDS = ("document", "file", "attachment", "uploaded", "attached", "handbook", "it")
_QUESTION_WORDS = ("what", "why", "how", "who", "when", "where", "which", "explain", "tell", "show")
_STEMS = {
    "tasks": "task",
    "todos": "todo",
    "reminders": "reminder",
    "plans": "plan",
    "items": "item",
    "scheduling": "schedule",
    "scheduled": "schedule",
    "reminding": "remind",
    "reminded": "remind",
    "creating": "create",
    "created": "create",
    "adding": "add",
    "added": "add",
    "documents": "document",
    "files": "file",
    "attachments": "attachment",
}


@dataclass(frozen=True)
class PreferencePair:
    """One offline preference triple for a Converse request."""

    prompt: str
    chosen: str
    rejected: str
    has_documents: bool = False

    def __post_init__(self) -> None:
        for field in ("chosen", "rejected"):
            if str(getattr(self, field)) not in LABELS:
                raise ValueError(f"{field} must be one of {', '.join(LABELS)}")


DEFAULT_PAIRS: Tuple[PreferencePair, ...] = (
    PreferencePair("book a task for tomorrow at 9am", "create_task", "answer"),
    PreferencePair("book a task for morning walk tomorrow at 4am", "create_task", "answer"),
    PreferencePair("create a task to review payroll tomorrow", "create_task", "answer"),
    PreferencePair("remind me to call Riya tomorrow at 5", "create_task", "answer"),
    PreferencePair("remember to buy milk tomorrow", "create_task", "answer"),
    PreferencePair("don't let me forget to call mom on Sunday", "create_task", "answer"),
    PreferencePair("set a reminder to pay the bill on Friday", "create_task", "answer"),
    PreferencePair("schedule a reminder for team sync next Monday at 9", "create_task", "answer"),
    PreferencePair("add morning walk to my list tomorrow at 6am", "create_task", "answer"),
    PreferencePair("put dentist appointment on my todo for Monday at 10", "create_task", "answer"),
    PreferencePair("jot down to review payroll tomorrow", "create_task", "answer"),
    PreferencePair("note to self submit the report by 2026-12-01", "create_task", "answer"),
    PreferencePair("make a task to water the plants tonight", "create_task", "answer"),
    PreferencePair("draft a todo for passport renewal next week", "create_task", "answer"),
    PreferencePair("book the tasks in my attachment", "book_plan", "answer", True),
    PreferencePair("schedule these tasks from the document", "book_plan", "answer", True),
    PreferencePair("turn this list into tasks", "book_plan", "answer", True),
    PreferencePair("create tasks from the uploaded plan", "book_plan", "answer", True),
    PreferencePair("book this plan", "book_plan", "answer", True),
    PreferencePair("add all items from the handbook", "book_plan", "answer", True),
    PreferencePair("what is integration", "answer", "create_task"),
    PreferencePair("show my tasks", "answer", "create_task"),
    PreferencePair("who is president of Spain", "answer", "create_task"),
    PreferencePair("explain the attached document", "answer", "book_plan", True),
)


def _clean_text(raw: str) -> str:
    value = str(raw or "").replace("’", "'").replace("“", '"').replace("”", '"')
    for pattern, replacement in _TYPOS:
        value = pattern.sub(replacement, value)
    return re.sub(r"\s+", " ", value).strip()


def canonical_prompt(raw: str, action: str = "create_task") -> str:
    """Return a parser-friendly wording without changing the user's details."""
    value = _clean_text(raw)
    if action != "create_task":
        return value
    matched = False
    for _ in range(3):
        changed = value
        for pattern, replacement in _CANONICAL_RULES:
            updated = pattern.sub(replacement, changed).strip()
            if updated != changed:
                changed = updated
                if replacement:
                    matched = True
        if changed == value:
            break
        value = changed
    if matched and not re.search(r"\b(?:create|book|schedule|add|make|set)\b", value, re.I):
        value = f"create a task for {value}" if value else value
    return re.sub(r"\s+", " ", value).strip()


def _feature_index(name: str) -> int:
    digest = hashlib.blake2b(name.encode("utf-8"), digest_size=4).digest()
    return int.from_bytes(digest, "big") % FEATURE_DIMENSION


def _has_any(tokens: Sequence[str], words: Sequence[str]) -> bool:
    wanted = set(words)
    return any(token in wanted for token in tokens)


def features(raw: str, has_documents: bool = False) -> Dict[int, float]:
    """Stable hashed features: words, char n-grams, and routing buckets."""
    canonical = canonical_prompt(raw, "create_task")
    value = canonical.lower()
    tokens = [_STEMS.get(token, token) for token in re.findall(r"[a-z0-9]+", value)]

    result: Dict[int, float] = {0: 1.0}
    for token in tokens:
        result[_feature_index(f"w:{token}")] = result.get(_feature_index(f"w:{token}"), 0.0) + 1.0
    for left, right in zip(tokens, tokens[1:]):
        key = _feature_index(f"b:{left}_{right}")
        result[key] = result.get(key, 0.0) + 0.7
    compact = re.sub(r"[^a-z0-9]+", "", value)
    for size in (3, 4):
        for start in range(max(0, len(compact) - size + 1)):
            key = _feature_index(f"c:{compact[start:start + size]}")
            result[key] = result.get(key, 0.0) + 0.2

    buckets = (
        "bias:converse",
        "verb:create" if _has_any(tokens, _CREATE_WORDS) else "verb:none",
        "noun:task" if _has_any(tokens, _TASK_WORDS) else "noun:notask",
        "noun:plan" if _has_any(tokens, _PLAN_WORDS) else "noun:noplan",
        "source:document" if has_documents or _has_any(tokens, _DOCUMENT_WORDS) else "source:none",
        "shape:question" if tokens and tokens[0] in _QUESTION_WORDS else "shape:statement",
        "shape:date" if re.search(r"\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b", value) else "shape:nodate",
        "shape:time" if re.search(r"\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm)|morning|evening|tonight)\b", value) else "shape:notime",
    )
    for bucket in buckets:
        result[_feature_index(bucket)] = result.get(_feature_index(bucket), 0.0) + 1.2

    norm = math.sqrt(sum(value * value for value in result.values())) or 1.0
    return {index: value / norm for index, value in result.items()}


def _log_softmax(logits: Sequence[float]) -> List[float]:
    peak = max(logits)
    shifted = [value - peak for value in logits]
    total = sum(math.exp(value) for value in shifted)
    return [value - math.log(total) for value in shifted]


def _softmax(logits: Sequence[float]) -> List[float]:
    return [math.exp(value) for value in _log_softmax(logits)]


class ConverseDPOPolicy:
    """Small linear softmax policy trained with the DPO objective."""

    def __init__(self, weights: Optional[Sequence[Sequence[float]]] = None) -> None:
        if weights is None:
            weights = [[0.0] * FEATURE_DIMENSION for _ in LABELS]
        if len(weights) != len(LABELS) or any(len(row) != FEATURE_DIMENSION for row in weights):
            raise ValueError("Invalid Converse DPO weights.")
        self.weights: List[List[float]] = [list(row) for row in weights]

    def logits(self, feature_vector: Mapping[int, float]) -> List[float]:
        return [
            sum(self.weights[label][index] * value for index, value in feature_vector.items())
            for label in range(len(LABELS))
        ]

    def infer(self, message: str, has_documents: bool = False) -> Dict[str, Any]:
        vector = features(message, has_documents)
        logits = self.logits(vector)
        probabilities = _softmax(logits)
        best = max(range(len(LABELS)), key=lambda index: probabilities[index])
        scores = {label: round(probabilities[index], 6) for index, label in enumerate(LABELS)}
        return {
            "action": LABELS[best],
            "confidence": round(probabilities[best], 6),
            "scores": scores,
            "canonicalPrompt": canonical_prompt(message, LABELS[best]),
            "source": "dpo",
        }

    def train(
        self,
        pairs: Iterable[PreferencePair],
        epochs: int = DEFAULT_EPOCHS,
        learning_rate: float = DEFAULT_LEARNING_RATE,
        beta: float = DEFAULT_BETA,
        sft_weight: float = DEFAULT_SFT_WEIGHT,
        seed: int = 7,
    ) -> Dict[str, Any]:
        """Minimise the DPO loss with a small chosen-answer NLL term."""
        examples = list(pairs)
        if not examples:
            raise ValueError("At least one preference pair is required.")
        epochs = max(1, min(500, int(epochs)))
        learning_rate = max(1e-5, min(1.0, float(learning_rate)))
        beta = max(1e-3, min(1.0, float(beta)))
        sft_weight = max(0.0, min(2.0, float(sft_weight)))

        reference = [list(row) for row in self.weights]
        prepared = [
            (
                features(pair.prompt, pair.has_documents),
                LABELS.index(pair.chosen),
                LABELS.index(pair.rejected),
            )
            for pair in examples
        ]

        ordered = list(range(len(prepared)))
        rng = random_from_seed(seed)
        final_loss = 0.0
        for _ in range(epochs):
            for position in range(len(ordered) - 1, 0, -1):
                swap = int(rng.next() * (position + 1))
                ordered[position], ordered[swap] = ordered[swap], ordered[position]
            for index in ordered:
                vector, chosen, rejected = prepared[index]
                policy_logits = self.logits(vector)
                policy_logs = _log_softmax(policy_logits)

                reference_logits = [
                    sum(reference[label][feature] * value for feature, value in vector.items())
                    for label in range(len(LABELS))
                ]
                reference_logs = _log_softmax(reference_logits)

                margin = beta * (
                    (policy_logs[chosen] - policy_logs[rejected])
                    - (reference_logs[chosen] - reference_logs[rejected])
                )
                margin = max(-30.0, min(30.0, margin))
                sigmoid = 1.0 / (1.0 + math.exp(-margin))
                final_loss = -math.log(sigmoid + 1e-12)
                scale = beta * (sigmoid - 1.0)

                for label in range(len(LABELS)):
                    probability = math.exp(policy_logs[label])
                    dpo_delta = scale * (
                        (1.0 if label == chosen else 0.0) - probability
                    ) - scale * (
                        (1.0 if label == rejected else 0.0) - probability
                    )
                    sft_delta = sft_weight * (
                        probability - (1.0 if label == chosen else 0.0)
                    )
                    delta = dpo_delta + sft_delta
                    if abs(delta) < 1e-12:
                        continue
                    row = self.weights[label]
                    for feature, value in vector.items():
                        row[feature] -= learning_rate * delta * value

        correct = 0
        for vector, chosen, _ in prepared:
            logits = self.logits(vector)
            if max(range(len(LABELS)), key=lambda index: logits[index]) == chosen:
                correct += 1
        return {
            "pairs": len(examples),
            "epochs": epochs,
            "beta": beta,
            "learningRate": learning_rate,
            "sftWeight": sft_weight,
            "loss": round(final_loss, 6),
            "preferenceAccuracy": round(correct / len(examples), 6),
        }

    def state_dict(self) -> Dict[str, Any]:
        return {
            "version": 1,
            "labels": list(LABELS),
            "dimension": FEATURE_DIMENSION,
            "weights": [list(row) for row in self.weights],
        }

    @classmethod
    def from_state(cls, state: Mapping[str, Any]) -> "ConverseDPOPolicy":
        if state.get("labels") != list(LABELS) or state.get("dimension") != FEATURE_DIMENSION:
            raise ValueError("Unsupported Converse DPO state.")
        return cls(state.get("weights"))


def random_from_seed(seed: int) -> Any:
    """Small deterministic RNG kept local so training never needs numpy."""
    class _Rng:
        def __init__(self, value: int) -> None:
            self.state = value & 0xFFFFFFFF or 1

        def next(self) -> float:
            self.state = (1664525 * self.state + 1013904223) & 0xFFFFFFFF
            return self.state / 0x100000000

    return _Rng(seed)


def set_active_policy(policy: ConverseDPOPolicy) -> None:
    with _POLICY_LOCK:
        globals()["_ACTIVE_POLICY"] = policy


def get_policy() -> ConverseDPOPolicy:
    """Return the cached policy, training a built-in offline baseline once."""
    global _ACTIVE_POLICY
    with _POLICY_LOCK:
        if _ACTIVE_POLICY is not None:
            return _ACTIVE_POLICY

        state_path = os.environ.get("VIDO_DPO_STATE_PATH", "").strip()
        if state_path and os.path.exists(state_path):
            try:
                with open(state_path, "r", encoding="utf-8") as handle:
                    _ACTIVE_POLICY = ConverseDPOPolicy.from_state(json.load(handle))
                return _ACTIVE_POLICY
            except (OSError, ValueError, TypeError):
                pass

        policy = ConverseDPOPolicy()
        policy.train(DEFAULT_PAIRS)
        _ACTIVE_POLICY = policy
        return _ACTIVE_POLICY


def infer(message: str, has_documents: bool = False) -> Dict[str, Any]:
    return get_policy().infer(message, has_documents)


def train(
    pairs: Iterable[PreferencePair],
    epochs: int = DEFAULT_EPOCHS,
    learning_rate: float = DEFAULT_LEARNING_RATE,
    beta: float = DEFAULT_BETA,
    sft_weight: float = DEFAULT_SFT_WEIGHT,
    persist: bool = False,
) -> Dict[str, Any]:
    """Train and activate a new policy. Optional persistence stays on disk."""
    with _POLICY_LOCK:
        policy = copy.deepcopy(get_policy())
        metrics = policy.train(pairs, epochs, learning_rate, beta, sft_weight)
        globals()["_ACTIVE_POLICY"] = policy
        if persist:
            state_path = os.environ.get("VIDO_DPO_STATE_PATH", "").strip()
            if state_path:
                with open(state_path, "w", encoding="utf-8") as handle:
                    json.dump(policy.state_dict(), handle)
        return metrics
