"""Run one Graph RAG question from python/question.txt.

Usage: python python/ask_question.py [path/to/question.txt]
"""

from __future__ import annotations

import sys
from pathlib import Path

import graph_rag


DEFAULT_QUESTION_FILE = Path(__file__).with_name("question.txt")


def load_question(path: str | None = None) -> str:
    """Return the first non-empty, non-comment line of a question file."""

    target = Path(path) if path else DEFAULT_QUESTION_FILE
    for line in target.read_text(encoding="utf-8").splitlines():
        candidate = line.strip()
        if candidate and not candidate.startswith("#"):
            return candidate
    return ""


def main(argv: list[str] | None = None) -> None:
    args = list(sys.argv[1:] if argv is None else argv)
    path = args[0] if args else None
    question = load_question(path)
    if not question:
        print("Add a question to question.txt first.")
        return
    print(graph_rag.answer(question, [], []))


if __name__ == "__main__":
    main()
