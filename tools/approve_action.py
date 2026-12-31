#!/usr/bin/env python3
"""Approves an action, on the machine the writer runs on (docs/actions.md). There is no route for this, on purpose.

    approve_action.py                     what waits
    approve_action.py lab/check           shows it, or what changed since it was approved, and the word to approve it with
    approve_action.py lab/check 3f9a21c4  approves it, if it is still that one

WRITER_ACTIONS_DIR and WRITER_STATE_DIR (or WRITER_ACTIONS_APPROVED) must be the writer's own.
"""
import difflib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
import actions  # noqa: E402


def main(args: list[str]) -> int:
    if not args:
        for action in actions.everything():
            print(f"{action['state']:9} {action['id']}  {action.get('hash', '')[:8]}  {action.get('why') or action['title']}")
        return 0
    if len(args) == 2:
        try:
            print(f"approved {args[0]} {actions.approve(*args)[:8]}")
            return 0
        except actions.Wrong as exc:
            print(exc, file=sys.stderr)
            return 1
    action = actions.look(args[0])
    if action["state"] == "broken":
        print(action["why"], file=sys.stderr)
        return 1
    for name, text in action["files"].items():
        old = action.get("before", {}).get(name)
        print(f"---- {name}" if old is None else f"---- {name}, what changed")
        print(text if old is None else "\n".join(difflib.unified_diff(old.splitlines(), text.splitlines(), "approved", "now", lineterm="")) or "(nothing)")
    print(f"{args[0]} is {action['state']}. To approve it: approve_action.py {args[0]} {action['hash'][:8]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
