"""Lesson scripts: what the world says when the player does something expected.

Jean, 2026-11-09: "make this as deterministic as possible, prewrite scripts and
conversations, only make things up when we go off script."

A script is one JSON file kept with the world (LESSON_SCRIPT, default
~/vessel-log/notes/writer-mud/school-world/script.json). Widget actions that
the script covers are answered from the file, in order, with no assistant in
the loop. Anything it does not cover goes to the assistant as before, and the
assistant adds the answer to the file so it plays back next time.

    {"acts":  {"talk:dean": {"steps": [{"beats": [...], "when": ["frontier:south"], "set": ["x"]}],
                              "repeat": [...beats]}},
     "typed": [{"match": "^help$", "beats": [...]}]}

A beat is the body of a narrate call: text, style, speaker, optionally panels
and atlas. `steps` run once each, in order; a step waits while its `when`
flags are not all set. After the steps (or while one waits) `repeat` plays,
and an act with nothing to say is answered with silence. Flags are set by the
actions themselves ("talk:dean", "frontier:south", "entered:carfax") and by a
step's `set`. State is per session and survives a restart.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from pathlib import Path

log = logging.getLogger("vessel-writer.lessonscript")

KINDS = ("talk", "enter", "frontier", "entered")
SILENT = ("entered",)       # arrivals are logged but never need an answer
SCRIPT = Path(os.environ.get("LESSON_SCRIPT")
              or Path.home() / "vessel-log/notes/writer-mud/school-world/script.json")
STATE = Path(os.environ.get("LESSON_SCRIPT_STATE")
             or Path(__file__).resolve().parent.parent.parent / "state/lessonscript.json")

_lock = threading.Lock()
_script: dict = {}
_mtime = 0.0


def _load() -> dict:
    global _script, _mtime
    try:
        mtime = SCRIPT.stat().st_mtime
    except OSError:
        return {}
    if mtime != _mtime:
        try:
            _script = json.loads(SCRIPT.read_text())
            _mtime = mtime
        except (OSError, ValueError) as exc:
            log.warning("lesson script unreadable, keeping the last good copy (%s)", exc)
    return _script


def _read_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {}


def _write_state(state: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    os.replace(tmp, STATE)


def action_key(value) -> tuple[str, str] | None:
    """('talk', 'dean') for {"talk": "dean", "at": [x, y]}; None for anything else."""
    if not isinstance(value, dict):
        return None
    for kind in KINDS:
        ident = value.get(kind)
        if isinstance(ident, str) and ident:
            return kind, ident
    return None


def on_action(session: str, value) -> list[dict] | None:
    """The beats to play for a widget action, [] if it deserves silence, or None
    if the script does not cover it and the assistant should answer."""
    pair = action_key(value)
    if pair is None:
        return None
    kind, ident = pair
    key = f"{kind}:{ident}"
    with _lock:
        script = _load()
        state = _read_state()
        mine = state.setdefault(session, {"flags": [], "used": {}})
        flags = set(mine["flags"])
        act = (script.get("acts") or {}).get(key)
        beats: list[dict] | None = None
        if act is not None:
            beats = _play(act, key, mine, flags)
        elif kind in SILENT:
            beats = []
        flags.add(key)
        mine["flags"] = sorted(flags)
        _write_state(state)
    return beats


def _play(act: dict, key: str, mine: dict, flags: set) -> list[dict]:
    steps = act.get("steps") or []
    used = mine["used"].get(key, 0)
    if used < len(steps) and set(steps[used].get("when") or []) <= flags:
        step = steps[used]
        mine["used"][key] = used + 1
        flags.update(step.get("set") or [])
        return list(step.get("beats") or [])
    return list(act.get("repeat") or [])


def on_typed(text: str) -> list[dict] | None:
    """The beats for a line the player typed, or None if no pattern matches."""
    for rule in _load().get("typed") or []:
        try:
            if re.search(rule["match"], text.strip(), re.IGNORECASE):
                return list(rule.get("beats") or [])
        except (KeyError, re.error) as exc:
            log.warning("lesson script: bad typed rule (%s)", exc)
    return None
