"""A student's request for a new lesson: written down, rate limited, never lost.

"request: a lesson on dictionaries" is appended to a file the assistant reads
and is also handed to the assistant as a message. The file is capped, and each
session may ask a few times a day, so a request line cannot be used to fill the
disk or flood the assistant.

Config: SCHOOL_REQUESTS_FILE (default requests.jsonl beside the script).
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from . import lessonscript

PER_DAY = 5
FILE_CAP = 256 * 1024
TEXT_CAP = 500
COMMAND = re.compile(r"^request\b[:\s-]*(.*)$", re.IGNORECASE | re.DOTALL)


def parse(text: str) -> str | None:
    """The requested topic, "" for a bare "request", None for any other line."""
    match = COMMAND.match(text.strip())
    return None if match is None else " ".join(match.group(1).split())[:TEXT_CAP]


def _file() -> Path:
    return Path(os.environ.get("SCHOOL_REQUESTS_FILE") or lessonscript.SCRIPT.parent / "requests.jsonl")


def record(session: str, topic: str) -> str:
    """"ok", "empty" for a bare request, "limit" past today's quota, "full" when the file is at its cap."""
    if not topic:
        return "empty"
    now = datetime.now(timezone.utc)
    if lessonscript.bump(session, f"request:{now:%Y-%m-%d}") > PER_DAY:
        return "limit"
    path = _file()
    if path.exists() and path.stat().st_size > FILE_CAP:
        return "full"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as out:
        out.write(json.dumps({"at": now.isoformat(timespec="seconds"), "session": session, "topic": topic}) + "\n")
    return "ok"
