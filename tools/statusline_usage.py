#!/usr/bin/env python3
"""Claude Code status line that also keeps WRITER_USAGE_FILE, so the writer's bottom bar can show what is left of the plan.

In the settings.json of the Claude Code the assistant runs in:
    "statusLine": {"type": "command", "command": "python3 /path/to/tools/statusline_usage.py /path/to/usage.json", "refreshInterval": 300}

Claude Code hands its status line the plan's usage (rate_limits, for claude.ai subscribers, after the first answer of a
session), so this reads no credentials and calls nothing. refreshInterval keeps the file from looking old while the
session is idle; the figures are those of its last answer.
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


def main() -> None:
    path = os.path.expanduser(sys.argv[1])
    try:
        kept = windows(json.load(sys.stdin))
    except ValueError:
        kept = {}
    if kept:
        beside = f"{path}.{os.getpid()}"
        with open(beside, "w") as f:
            json.dump({**kept, "at": time.time()}, f)
        os.replace(beside, path)
    print(", ".join(f"{name} {round(100 - w['used'])}% left" for name, w in kept.items()))


if __name__ == "__main__":
    main()
