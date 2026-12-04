"""Lesson scripts: what the world says when the player does something expected.

Jean, 2026-11-09: "make this as deterministic as possible, prewrite scripts and
conversations, only make things up when we go off script."

A script is one JSON file kept with the world (LESSON_SCRIPT, default
~/vessel-log/notes/writer-mud/school-world/script.json). Widget actions that
the script covers are answered from the file, in order, with no assistant in
the loop. Anything it does not cover goes to the assistant as before, and the
assistant adds the answer to the file so it plays back next time.

    {"quests": [{"id": "gates", "title": "...", "giver": "Pell", "text": "...", "given": "talk:bedel", "needs": ["frontier:u_sys"]}],
     "log":    {"frontier:u_sys": "You reached the Systems gate."},
     "acts":  {"talk:dean": {"steps": [{"beats": [...], "when": ["frontier:south"], "set": ["x"]}],
                              "repeat": [...beats]}},
     "typed": [{"match": "^help$", "beats": [...], "repeat": true}]}

A typed rule answers once per lesson unless it has "repeat": true.

A beat is the body of a narrate call: text, style, speaker, optionally panels
and atlas. `steps` run once each, in order; a step waits while its `when`
flags are not all set. After the steps (or while one waits) `repeat` plays,
and an act with nothing to say is answered with silence. Flags are set by the
actions themselves ("talk:dean", "frontier:south", "entered:carfax") and by a
step's `set`. State is per session and survives a restart. A quest shows once its `given` flag is
set and is done when all its `needs` flags are; `log` gives the logbook line for a flag,
written the first time that flag is set.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

log = logging.getLogger("vessel-writer.lessonscript")

KINDS = ("talk", "enter", "frontier", "entered", "stairs", "room")
SILENT = ("entered", "stairs")       # arrivals are logged but never need an answer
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


def script() -> dict:
    """The script as last loaded; {} when there is none."""
    with _lock:
        return _load()


def flags(session: str) -> set[str]:
    with _lock:
        return set((_read_state().get(session) or {}).get("flags") or [])


def bump(session: str, key: str) -> int:
    """Count one more try under `key` for this session and return the new total."""
    with _lock:
        state = _read_state()
        used = state.setdefault(session, {"flags": [], "used": {}})["used"]
        used[key] = used.get(key, 0) + 1
        _write_state(state)
        return used[key]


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


def persona(ident: str) -> str:
    """The persona brief for a character, if the script has one: how they talk, what they care about, what they never say.
    The assistant is told it with every unscripted line for that character, so each one keeps their own voice."""
    with _lock:
        entry = (_load().get("personas") or {}).get(ident)
    if isinstance(entry, str):
        return entry
    if not isinstance(entry, dict):
        return ""
    parts = [f"{k}: {entry[k]}" for k in ("voice", "vocabulary", "interests", "habits", "never") if entry.get(k)]
    if entry.get("lines"):
        parts.append("sample lines: " + " / ".join(entry["lines"]))
    return "; ".join(parts)


def on_action(session: str, value) -> list[dict] | None:
    """The beats to play for a widget action, [] if it deserves silence, or None
    if the script does not cover it and the assistant should answer."""
    pair = action_key(value)
    if pair is None:
        return None
    kind, ident = pair
    key = f"{kind}:{ident}"
    if kind == "room":          # where the player stands now; it is not progress, so it leaves no flag and no log line
        with _lock:
            state = _read_state()
            state.setdefault(session, {"flags": [], "used": {}})["where"] = "" if ident == "-" else ident    # "-": outside any room
            _write_state(state)
        return []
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
        if kind == "entered":
            mine["where"] = ident
        _record(mine, flags, session)
        _write_state(state)
    return beats


listener = None     # called with (session, new flags, all flags) when progress is made; must not block or call back in


def _record(mine: dict, flags: set, session: str = "") -> None:
    """Store the flags, and put each new one in the logbook with the time it first happened."""
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    fresh = sorted(flags - set(mine["flags"]))
    mine.setdefault("log", []).extend({"t": stamp, "flag": f} for f in fresh)
    mine["flags"] = sorted(flags)
    if fresh and listener is not None:
        listener(session, fresh, flags)


def set_flag(session: str, flag: str) -> None:
    """Mark something done that no widget action can show, such as an answer given in the side chat."""
    with _lock:
        state = _read_state()
        mine = state.setdefault(session, {"flags": [], "used": {}})
        if flag.startswith("entered:"):
            mine["where"] = flag[len("entered:"):]
        _record(mine, set(mine["flags"]) | {flag}, session)
        _write_state(state)


def quest_panels(session: str) -> list[dict]:
    """The Quests and Log panels for this session's progress. Quests appear when
    someone gives them (their `given` flag), so the page shows nothing he has not been asked."""
    with _lock:
        script, mine = _load(), _read_state().get(session) or {}
    flags = set(mine.get("flags") or [])
    quests = []
    for q in script.get("quests") or []:
        if q.get("given") not in flags:
            continue
        needs = q.get("needs") or []
        have = sum(1 for n in needs if n in flags)
        done = have == len(needs)
        progress = "done" if done else (f"{have} of {len(needs)}" if len(needs) > 1 else "open")
        quests.append({"id": q["id"], "label": q["title"], "icon": "✓" if done else ("◐" if have else "○"),
                       "sub": f'{q.get("giver", "")} · {progress}. {q.get("text", "")}'.strip(),
                       "_done": done})
    quests.sort(key=lambda i: i["_done"])
    for i in quests:
        del i["_done"]
    texts = script.get("log") or {}
    zone = ZoneInfo("Europe/London")
    entries = [{"id": f"l{n}", "label": texts[e["flag"]], "icon": "·",
                "sub": (datetime.fromisoformat(e["t"]).astimezone(zone).strftime("%a %d %b, %H:%M")
                        if e["t"] else "earlier")}
               for n, e in enumerate(mine.get("log") or []) if e["flag"] in texts]
    ops = []
    if quests:
        ops.append({"op": "set", "id": "quests", "tab": "Quests", "title": "Quest log", "widget": "list",
                    "order": 1, "data": quests})
    if entries:
        ops.append({"op": "set", "id": "logbook", "tab": "Log", "title": "Logbook", "widget": "list",
                    "order": 2, "data": entries[::-1]})
    return ops


def _play(act: dict, key: str, mine: dict, flags: set) -> list[dict]:
    steps = act.get("steps") or []
    used = mine["used"].get(key, 0)
    if used < len(steps) and set(steps[used].get("when") or []) <= flags:
        step = steps[used]
        mine["used"][key] = used + 1
        flags.update(step.get("set") or [])
        return list(step.get("beats") or [])
    return list(act.get("repeat") or [])


def on_typed(session: str, text: str) -> list[dict] | None:
    """The beats for a line the player typed, or None if no pattern matches. A rule answers
    once per lesson unless it says "repeat": true, so the same reply never comes back
    twice for different lines; the second match goes to the assistant instead."""
    text = " ".join(text.split())       # a line typed over several rows matches like one
    with _lock:
        state = _read_state()
        mine = state.setdefault(session, {"flags": [], "used": {}})
        for rule in _load().get("typed") or []:
            try:
                if not re.search(rule["match"], text, re.IGNORECASE):
                    continue
            except (KeyError, re.error) as exc:
                log.warning("lesson script: bad typed rule (%s)", exc)
                continue
            have = set(mine["flags"])        # "when" and "unless" are flags; "room" is where the player last entered
            if not set(rule.get("when") or []) <= have or set(rule.get("unless") or []) & have:
                continue
            if rule.get("room") and mine.get("where") != rule["room"]:
                continue
            scope = "".join(f"|{part}={rule[part]}" for part in ("room", "when", "unless") if rule.get(part))
            key = f"typed:{rule['match']}{scope}"     # a scoped rule is used up on its own, apart from a rule with the same pattern
            if mine["used"].get(key) and not rule.get("repeat"):
                continue
            mine["used"][key] = mine["used"].get(key, 0) + 1
            if rule.get("set"):                          # a rule can open the next question, as a step's "set" does
                _record(mine, set(mine["flags"]) | set(rule["set"]), session)
            _write_state(state)
            return list(rule.get("beats") or [])
    return None
