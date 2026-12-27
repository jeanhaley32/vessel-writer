#!/usr/bin/env python3
"""Claude Code status line that also keeps WRITER_USAGE_FILE, so the writer's bottom bar can show what is left of the
plan and of the session's context.

In the settings.json of the Claude Code the assistant runs in:
    "statusLine": {"type": "command", "command": "python3 /path/to/tools/statusline_usage.py /path/to/usage.json", "refreshInterval": 300}

Claude Code hands its status line the plan's usage (rate_limits, for claude.ai subscribers, after the first answer of a
session), so this reads no credentials and calls nothing. refreshInterval keeps the file from looking old while the
session is idle; the figures are those of its last answer. The context (context_window) comes for every kind of login. It
is empty in a new session and just after a compaction, and then it is not known, which is not the same as none left.
"""
import json
import os
import sys
import time
from datetime import datetime, timezone


def windows(given: dict) -> dict:
    kept = {}
    for name, key in (("session", "five_hour"), ("week", "seven_day")):
        window = (given.get("rate_limits") or {}).get(key) or {}
        used, resets = window.get("used_percentage"), window.get("resets_at")
        if isinstance(used, (int, float)):
            kept[name] = {"used": used, "resets_at": datetime.fromtimestamp(resets, timezone.utc).isoformat() if resets else None}
    return kept


def context(given: dict) -> dict | None:
    used = (given.get("context_window") or {}).get("used_percentage")
    return {"used": used, "at": time.time()} if isinstance(used, (int, float)) else None


def last(path: str) -> dict:
    try:
        with open(path) as f:
            kept = json.load(f)
    except (OSError, ValueError):
        return {}
    return kept if isinstance(kept, dict) else {}


def main() -> None:
    path = os.path.expanduser(sys.argv[1])
    try:
        given = json.load(sys.stdin)
    except ValueError:
        return
    plan, room, before = windows(given), context(given), last(path)
    # What this call does not say about the plan stays as it was, with its own time; what it does not say about the
    # context is forgotten, because the last figure was another session's, or from before a compaction.
    now = {**plan, "at": time.time()} if plan else {k: v for k, v in before.items() if k != "context"}
    if room:
        now["context"] = room
    if now != before:
        beside = f"{path}.{os.getpid()}"
        with open(beside, "w") as f:
            json.dump(now, f)
        os.replace(beside, path)
    print(", ".join(f"{name} {round(100 - w['used'])}% left" for name, w in (*plan.items(), *([("context", room)] if room else []))))


if __name__ == "__main__":
    main()
