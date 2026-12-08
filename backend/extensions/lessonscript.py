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
     "typed": [{"match": "^help$", "beats": [...], "repeat": true},
               {"match": "library", "to": "pell", "beats": [{"text": "...", "speaker": "Mr. Pell", "style": "dialogue"}]}]}

A typed rule answers once per lesson unless it has "repeat": true ("rev", which lesson_person sets from the text, makes a
rewritten line count as new). A rule with "to" answers only a line said to that
person in their conversation window, and is tried there before the rules without one; those answer in a window too.

"voice" (a string) is the world's top-level prompt: how every character speaks, whoever they are. "personas" maps a
character's id to what makes them different (voice, vocabulary, interests, habits, never, lines). The assistant is
given both with every unscripted line, the world's first.

A beat is the body of a narrate call: text, style, speaker, optionally panels
and atlas. `steps` run once each, in order; a step waits while its `when`
flags are not all set. After the steps (or while one waits) `repeat` plays,
and an act with nothing to say is answered with silence. Flags are set by the
actions themselves ("talk:dean", "frontier:south", "entered:carfax", "read:signpost") and by a
step's `set`. State is per session and survives a restart. A quest shows once its `given` flag is
set and is done when all its `needs` flags are; `log` gives the logbook line for a flag,
written the first time that flag is set.

A beat may also carry "ask": a question id, or a list of them (a set, asked in order). Playing it opens the question for the
player; see lessonquestions and docs/lessons-questions.md. The session's open questions live in the same state file.
"""
from __future__ import annotations

import contextlib
import fcntl
import json
import logging
import os
import re
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import NamedTuple
from zoneinfo import ZoneInfo

try:
    from . import lessonmatch, lessonquestions, lessonstubs
except ImportError:                                   # loaded as a lone file, as the tests do
    import importlib.util as _ilu
    for _name in ("lessonstubs", "lessonmatch", "lessonquestions"):
        _spec = _ilu.spec_from_file_location(_name, Path(__file__).with_name(f"{_name}.py"))
        globals()[_name] = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(globals()[_name])

log = logging.getLogger("vessel-writer.lessonscript")

KINDS = ("talk", "choose", "enter", "frontier", "entered", "stairs", "room", "read")
SILENT = ("entered", "stairs", "read")       # arrivals are logged but never need an answer; a read thing showed its own text
SCRIPT = Path(os.environ.get("LESSON_SCRIPT")
              or Path.home() / "vessel-log/notes/writer-mud/school-world/script.json")
STATE = Path(os.environ.get("LESSON_SCRIPT_STATE")
             or Path(__file__).resolve().parent.parent.parent / "state/lessonscript.json")

DEFAULT_SCRIPT = SCRIPT

_lock = threading.Lock()
_script: dict = {}
_mtime = 0.0


def use(world_dir) -> None:
    """Point the script (and, through lessonworld, the map) at another world's folder; None goes back to the default."""
    global SCRIPT, _script, _mtime
    new = DEFAULT_SCRIPT if world_dir is None else Path(world_dir) / "script.json"
    with _lock:
        if new != SCRIPT:
            SCRIPT, _script, _mtime = new, {}, 0.0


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
        else:
            _script["_dir"] = str(SCRIPT.parent)                                               # where the seed scripts live
            _script["_questions"] = lessonquestions.clean(_script)                              # the ones that can be asked; a bad one is logged here
            lessonmatch.forget()                                                                # a pattern that was slow may be fixed now
            threading.Thread(target=lessonstubs.sync, args=(_script,), daemon=True).start()     # the Laptop's stub commands and seeds follow the script
    return _script


def script() -> dict:
    """The script as last loaded; {} when there is none."""
    with _lock:
        return _load()


BACKUPS_KEPT = 30
_edit_lock = threading.Lock()       # one author at a time, held across reading, changing and writing the script


class Stale(Exception):
    """The script changed since the version the author read."""


def raw() -> dict:
    """The script file as written, without what loading adds; {} when there is none yet."""
    try:
        return json.loads(SCRIPT.read_text())
    except FileNotFoundError:
        return {}


def version() -> str:
    try:
        return str(SCRIPT.stat().st_mtime_ns)
    except OSError:
        return ""


@contextlib.contextmanager
def file_lock(path: Path):
    """Hold an exclusive lock on a file beside `path` (.<name>.lock) for its read, change and write. Instances that share a
    world folder are separate processes; this keeps one from writing over another's change."""
    lock = path.with_name(f".{path.name}.lock")
    with open(lock, "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def edit(change, expect: str | None = None) -> dict:
    """Read the script, change it with change(script) -> script, and write it, under one lock, so authors writing at the
    same time all land. With expect, refuse (Stale) if the file is no longer that version. If change raises, nothing is
    written. Returns the script as written."""
    with _edit_lock, file_lock(SCRIPT):
        if expect and expect != version():
            raise Stale(SCRIPT.name)
        new = change(raw())
        _save(new)
        return new


def _save(new: dict) -> None:
    """Write the script atomically, keeping the previous file as a numbered backup beside it, and load it fresh."""
    global _mtime
    if SCRIPT.exists():
        backups = SCRIPT.with_name(SCRIPT.name + ".bak")
        backups.mkdir(exist_ok=True)
        (backups / f"{datetime.now():%Y%m%d-%H%M%S-%f}.json").write_bytes(SCRIPT.read_bytes())
        for old in sorted(backups.iterdir())[:-BACKUPS_KEPT]:
            old.unlink()
    fd, tmp = tempfile.mkstemp(dir=SCRIPT.parent, prefix=f".{SCRIPT.name}.", suffix=".tmp")
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps(new, indent=1, ensure_ascii=False) + "\n")
    os.replace(tmp, SCRIPT)
    with _lock:
        _mtime = 0.0


def save(new: dict) -> None:
    edit(lambda _: new)


def topics(session: str, ident: str) -> list[dict]:
    """A person's own topics (their talk act's choices) open to the player now, as buttons: [{id, label}]."""
    key = f"talk:{ident}"
    with _lock:
        act = (_load().get("acts") or {}).get(key) or {}
        mine = _read_state().get(session) or {}
    if not act.get("choices"):
        return []
    flags = set(mine.get("flags") or []) | lessonstubs.flags()
    return _dress([{"choices": act["choices"]}], key, None, flags)[0].get("choices") or []


def flags(session: str) -> set[str]:
    """The session's flags, plus whatever the Laptop's stub commands have set (see lessonstubs)."""
    with _lock:
        mine = set((_read_state().get(session) or {}).get("flags") or [])
    return mine | lessonstubs.flags()


def flag_times(session: str) -> dict[str, str]:
    """When each flag was first set in this session (ISO time, from the logbook). Stub flags have no time and are absent."""
    with _lock:
        log = (_read_state().get(session) or {}).get("log") or []
    out: dict[str, str] = {}
    for e in log:
        if isinstance(e, dict) and e.get("flag") and e["flag"] not in out:
            out[e["flag"]] = e.get("t") or ""
    return out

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
        script = _load()
    entry = (script.get("personas") or {}).get(ident)
    house = script.get("voice")
    house = house.strip() if isinstance(house, str) else ""
    if isinstance(entry, str):
        own = entry
    elif isinstance(entry, dict):
        parts = [f"{k}: {entry[k]}" for k in ("voice", "vocabulary", "interests", "habits", "never") if entry.get(k)]
        if entry.get("lines"):
            parts.append("sample lines: " + " / ".join(entry["lines"]))
        own = "; ".join(parts)
    else:
        own = ""
    if not house:
        return own
    # The script's "voice" holds for everyone in the world and is given first, so what makes one character
    # different is read as a variation on it and never as a reason to break it.
    return f"For every character in this world: {house}" + (f" For this character: {own}" if own else "")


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
        flags = set(mine["flags"]) | lessonstubs.flags()           # what the Laptop's stubs have set counts too
        act = (script.get("acts") or {}).get(key)
        beats: list[dict] | None = None
        if kind == "choose":
            beats = _choose(script, ident, flags)
            if beats is None:
                return []           # a stale or unknown choice (the script changed under the page): nothing to say
            key = "chose:" + ident
        elif act is not None:
            played = _play(act, key, mine, flags)
            if act.get("choices") and played and not any(b.get("choices") for b in played):
                played = played[:-1] + [{**played[-1], "choices": act["choices"]}]     # the person's own topics ride on whatever they just said
            beats = _dress(played, key, ident if act.get("ask") and kind == "talk" else None, flags)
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
    if fresh:
        threading.Thread(target=lessonstubs.release, args=(list(flags),), daemon=True).start()   # a started episode's folder comes out of the vault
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
    flags = set(mine.get("flags") or []) | lessonstubs.flags()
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
    if used < len(steps) and set(steps[used].get("when") or []) <= flags and not out_of_order(_load(), steps[used].get("set"), flags):
        step = steps[used]
        mine["used"][key] = used + 1
        flags.update(step.get("set") or [])
        return list(step.get("beats") or [])
    return list(act.get("repeat") or [])


def _prereqs(script: dict) -> dict[str, set[str]]:
    """For every step flag of a sequential quest (one without "order": "any"): the flags that must be set before it, the
    quest's "given" flag and the step before it."""
    out: dict[str, set[str]] = {}
    for q in script.get("quests") or []:
        if not isinstance(q, dict) or q.get("order") == "any":
            continue
        prev = q.get("given")
        for st in q.get("steps") or []:
            f = st.get("flag") if isinstance(st, dict) else None
            if not isinstance(f, str):
                continue
            need = {x for x in (prev,) if isinstance(x, str)}
            out.setdefault(f, set()).update(need)
            prev = f
    return out


def out_of_order(script: dict, sets, flags: set) -> bool:
    """True when something would set a quest step's flag before the quest is given or the step before it is done."""
    pre, have = _prereqs(script), set(flags) | set(sets or [])       # a quest given and its first step done in one go is in order
    for f in sets or []:
        if f in pre and f not in flags and not pre[f] <= have:
            return True
    return False

def _open_to(node: dict, flags: set) -> bool:
    return set(node.get("needs") or []) <= flags and not set(node.get("unless") or []) & flags


def _dress(beats: list[dict], base: str, ask: str | None, flags: set) -> list[dict]:
    """Beats as the page gets them: a beat's "choices" become buttons whose ids carry the path to them (talk:ramon/sam),
    only the choices whose needs are met and whose unless are not; the last beat carries "ask" (who can be asked
    anything) when the talk act says "ask": true."""
    out = []
    declared = _load().get("questions")
    for b in beats:
        b, asked = lessonquestions.split(b, declared)       # a question a beat asks must not be taken for the person "ask" names
        if asked:
            b["questions"] = asked
        if isinstance(b.get("choices"), list):
            b["choices"] = [{"id": f"{base}/{c['id']}", "label": str(c.get("label") or c["id"])[:80]}
                            for c in b["choices"] if isinstance(c, dict) and c.get("id") and _open_to(c, flags)
                            and not out_of_order(_load(), c.get("set"), flags)]
            if not b["choices"]:
                del b["choices"]
        out.append(b)
    if ask and out:
        out[-1] = {**out[-1], "ask": ask}
    return out


def _choose(script: dict, path: str, flags: set) -> list[dict] | None:
    """The beats of a chosen line in a dialogue tree. path is talk:<id>/<choice>/<choice>...; each choice lives in the
    "choices" of a beat of its parent (the act's steps and repeat for the first). Its "set" flags are set; its own
    "choices" (or those in its beats) are offered next. None when the path does not resolve or is not open."""
    parts = path.split("/")
    act = (script.get("acts") or {}).get(parts[0])
    if not isinstance(act, dict) or len(parts) < 2:
        return None
    pool = [b for st in (act.get("steps") or []) for b in (st.get("beats") or [])] + list(act.get("repeat") or [])
    if act.get("choices"):
        pool.append({"choices": act["choices"]})
    node = None
    for seg in parts[1:]:
        node = next((c for b in pool if isinstance(b, dict) for c in (b.get("choices") or [])
                     if isinstance(c, dict) and c.get("id") == seg), None)
        if node is None or not _open_to(node, flags) or out_of_order(script, node.get("set"), flags):
            return None
        pool = list(node.get("beats") or [])
        if node.get("choices"):
            pool = pool + [{"choices": node["choices"]}]
    flags.update(node.get("set") or [])
    beats = list(node.get("beats") or [{"text": "\u2026", "style": "narration"}])
    if node.get("choices"):                                  # the next layer rides on the last beat
        beats[-1] = {**beats[-1], "choices": node["choices"]}
    who = parts[0].split(":", 1)[1] if parts[0].startswith("talk:") else None
    return _dress(beats, path, who if act.get("ask") else None, flags)


def greet(session: str, ident: str, first: bool) -> list[dict] | None:
    """What a person says when the player opens their conversation window: their talk act, played as a bump plays it, when
    a step of it is ready or this is the first time; None when there is no act or nothing new to say."""
    key = f"talk:{ident}"
    with _lock:
        script = _load()
        act = (script.get("acts") or {}).get(key)
        if not isinstance(act, dict):
            return None
        mine = _read_state().get(session) or {}
        flags = set(mine.get("flags") or []) | lessonstubs.flags()
        steps = act.get("steps") or []
        used = (mine.get("used") or {}).get(key, 0)
        ready = (used < len(steps) and set(steps[used].get("when") or []) <= flags
                 and not out_of_order(script, steps[used].get("set"), flags))
    return on_action(session, {"talk": ident}) if ready or first else None


def choice_label(path: str) -> str | None:
    """The label of the dialogue line a choose path names (talk:<id>/<choice>/...), or None when it names none."""
    parts = path.split("/")
    with _lock:
        act = (_load().get("acts") or {}).get(parts[0])
    if not isinstance(act, dict) or len(parts) < 2:
        return None
    pool = [b for st in (act.get("steps") or []) for b in (st.get("beats") or [])] + list(act.get("repeat") or [])
    pool.append({"choices": act.get("choices") or []})
    node = None
    for seg in parts[1:]:
        node = next((c for b in pool if isinstance(b, dict) for c in (b.get("choices") or [])
                     if isinstance(c, dict) and c.get("id") == seg), None)
        if node is None:
            return None
        pool = list(node.get("beats") or []) + [{"choices": node.get("choices") or []}]
    return str(node.get("label") or node.get("id"))[:80]


def on_typed(session: str, text: str, to: str | None = None) -> list[dict] | None:
    """The beats for a line the player typed, or None if no pattern matches. A rule answers
    once per lesson unless it says "repeat": true, so the same reply never comes back
    twice for different lines; the second match goes to the assistant instead. `to` is the
    person whose window the line was said in: their own rules are tried first, others' never.
    Patterns are matched by lessonmatch: on the line's first few hundred characters, with a time limit. lessons.py does
    the same in three parts (typed_open, lessonmatch.search in a worker thread, typed_take) so the wait holds up nothing."""
    rules = typed_open(session, text, to)
    return typed_take(session, rules, lessonmatch.search([r["match"] for r, _ in rules], squash(text)))


def squash(text: str) -> str:
    return " ".join(text.split())       # a line typed over several rows matches like one


_TITLES = {"mr", "mrs", "ms", "miss", "dr", "prof", "the", "a", "an", "of"}


def _name_words(name) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9']+", str(name or "").lower()) if w not in _TITLES}


def fits_window(rule: dict, ident: str, name: str | None) -> bool:
    """Whether a rule with no "to" may answer inside one person's conversation window. It may when that person speaks one of
    its beats, or when nobody speaks in it and it belongs to a place or a step in progress ("room", "when"): an exercise
    going on around the conversation. A passer-by or the narrator answering in someone's window reads as that person
    turning into somebody else, so such a rule is left out there and the line goes to the assistant, who answers as them."""
    speakers = [b.get("speaker") for b in rule.get("beats") or [] if isinstance(b, dict) and b.get("speaker")]
    if not speakers:
        return bool(rule.get("room") or rule.get("when"))
    mine = _name_words(name) | {ident.lower()}
    return any(_name_words(sp) & mine for sp in speakers)


def _gate_holds(rule: dict, mine: dict, have: set) -> bool:
    """Whether a typed rule's "when", "unless", "room" and quest order let it answer now; `have` is the flags set."""
    if not set(rule.get("when") or []) <= have or set(rule.get("unless") or []) & have:
        return False
    if out_of_order(_load(), rule.get("set"), have):    # a quest's later step typed early is not its turn yet
        return False
    return not rule.get("room") or mine.get("where") == rule["room"]


def typed_open(session: str, text: str, to: str | None = None, to_name: str | None = None) -> list[tuple[dict, str]]:
    """The typed rules that could answer this line now, in the order they are tried, each with its use key. With `to_name`
    (the name of the person whose window the line was said in), rules without "to" are kept only if they fit that window."""
    with _lock:
        mine = _read_state().get(session) or {"flags": [], "used": {}}
        rules = [r for r in _load().get("typed") or [] if isinstance(r, dict) and r.get("to") in (None, to)]
        have = set(mine.get("flags") or []) | lessonstubs.flags()        # "when" and "unless" are flags; "room" is where the player last entered
        out = []
        for rule in sorted(rules, key=lambda r: r.get("to") is None):
            if not isinstance(rule.get("match"), str):
                log.warning("lesson script: a typed rule has no match")
                continue
            if to and to_name is not None and rule.get("to") is None and not fits_window(rule, to, to_name):
                continue
            if not _gate_holds(rule, mine, have):
                continue
            scope = "".join(f"|{part}={rule[part]}" for part in ("room", "when", "unless", "to", "rev") if rule.get(part))
            key = f"typed:{rule['match']}{scope}"     # a scoped rule is used up on its own, apart from a rule with the same pattern
            if (mine.get("used") or {}).get(key) and not rule.get("repeat"):
                continue
            out.append((rule, key))
        return out


def typed_take(session: str, rules: list[tuple[dict, str]], found: dict) -> list[dict] | None:
    """The first of typed_open's rules whose pattern was found, used up and its flags set; None if none was. Each rule's
    gate is checked again here, as another line may have changed the state while this one was being matched."""
    with _lock:
        state = _read_state()
        mine = state.setdefault(session, {"flags": [], "used": {}})
        mine.setdefault("used", {})
        have = set(mine.get("flags") or []) | lessonstubs.flags()
        for rule, key in rules:
            if found.get(rule["match"]) is None:
                log.warning("lesson script: bad typed rule %r", rule["match"])
            if not found.get(rule["match"]):
                continue
            if mine["used"].get(key) and not rule.get("repeat"):
                continue                                 # another line used it up while this one was being matched
            if not _gate_holds(rule, mine, have):
                continue
            mine["used"][key] = mine["used"].get(key, 0) + 1
            if rule.get("set"):                          # a rule can open the next question, as a step's "set" does
                _record(mine, set(mine["flags"]) | set(rule["set"]), session)
            _write_state(state)
            return list(rule.get("beats") or [])
    return None


# --- questions: a beat opens one, the page answers it, lessonquestions marks it ---
#
# A session's questions are state["<session>"]["questions"]: "slots" maps a place (a person's id, or "" for the story) to the
# entries asked there, the first being the one the player sees, and "asked" holds what each opened question has used.
# An entry is {"set": [ids], "pos": n}: a set asked in order, and where it has got to; "origin" names the question a similar
# one stands in for at that position. A question's "result" is None while unanswered, else {"correct": bool, "explained": bool}.

class _Found(NamedTuple):
    state: dict
    mine: dict
    book: dict
    place: str
    entry: dict
    q: dict
    rec: dict


class Marked(NamedTuple):
    reply: dict         # what the page is told
    event: dict         # what the session's record keeps
    said: str           # the answer as the player gave it, in a line
    why: str            # what the script says about a wrong option picked
    then: list          # beats to play after a pass
    place: str          # where the question was asked: a person's id, or "" for the story


class Explained(NamedTuple):
    card: dict
    event: dict
    working: str        # the walk-through, for the person's thread
    place: str


def _book(mine: dict) -> dict:
    return mine.setdefault("questions", {"slots": {}, "asked": {}})


def _current(entry: dict) -> str:
    return entry["set"][entry["pos"]]


def _start(book: dict, qid: str) -> None:
    book["asked"][qid] = {"opened": time.time(), "tries": 0, "hints": 0, "result": None}


def _finished(book: dict, entry: dict) -> bool:
    rec = book["asked"].get(_current(entry))
    return bool(rec and rec["result"] is not None)


def _passed(book: dict, qid: str) -> bool:
    result = (book["asked"].get(qid) or {}).get("result")
    return bool(result and result["correct"])


def _done(book: dict, qid: str) -> bool:
    """Passed or explained: not a question to offer again as a similar one."""
    return (book["asked"].get(qid) or {}).get("result") is not None


def _explained(rec: dict) -> bool:
    return rec["result"] is not None and not rec["result"]["correct"]


def _queued(book: dict) -> set[str]:
    return {i for slot in book["slots"].values() for entry in slot for i in entry["set"][entry["pos"]:]}


def _close_head(book: dict, slot: list) -> None:
    """Take the card the player has finished with off the place, and show the one waiting behind it."""
    slot.pop(0)
    if slot:
        _start(book, _current(slot[0]))


def _askable(script: dict, book: dict, flags: set, qid: str, first: bool = True) -> bool:
    """Whether a beat may open this question. Only the first of a set is checked against the quest's order now: the others
    are checked when their turn comes, since passing the ones before them is what puts a quest's steps in order."""
    q = (script.get("_questions") or {}).get(qid)
    if q is None:
        log.warning("lesson script: a beat asks question %r, which is missing or not valid", qid)
        return False
    if _passed(book, qid) or qid in _queued(book):
        return False
    if first and out_of_order(script, q["set"], flags):       # passing it would set a quest step's flag before its turn
        log.warning("lesson script: question %r is not opened, its flags are out of order", qid)
        return False
    return True


def _prune(script: dict, book: dict) -> bool:
    """Finish the entries whose current question is no longer a valid question of the script (it was removed or broken since
    it opened), so they do not hold their place for the session. True if any place changed. Nothing is pruned while the script
    has not loaded (the file was unreadable and there is no good copy yet): that is not a script that asks nothing."""
    if "_questions" not in script:
        return False
    valid = script["_questions"]
    changed = False
    for slot in book["slots"].values():
        while slot and _current(slot[0]) not in valid:
            slot.pop(0)
            changed = True
            if slot and _current(slot[0]) in valid:
                _start(book, _current(slot[0]))
    return changed


def _open(script: dict, mine: dict, book: dict, ids: list[str]) -> list[str]:
    """Put the questions of a beat in their place: the first of a set is the one asked, the rest follow as each is passed. One
    for a place that has a finished card replaces it, and one for a place with a card still to answer waits behind it. Returns
    the ids put in place."""
    flags = set(mine["flags"]) | lessonstubs.flags()
    asked: list[str] = []
    for qid in dict.fromkeys(ids):
        if _askable(script, book, flags, qid, first=not asked):
            asked.append(qid)
    if not asked:
        return []
    slot = book["slots"].setdefault(script["_questions"][asked[0]]["by"], [])
    if slot and _finished(book, slot[0]):
        _close_head(book, slot)
    slot.append({"set": asked, "pos": 0})
    if len(slot) == 1:
        _start(book, asked[0])
    return asked


def open_questions(session: str, ids: list[str]) -> bool:
    """Open the question a beat asks, or the first of a set (the rest follow as each is passed). One for a place that has a
    finished card replaces it, and one for a place with a card still to answer waits behind it. A question that is bad, passed
    or already open is left alone. True if the cards the player sees changed."""
    with _lock:
        script = _load()
        state = _read_state()
        mine = state.setdefault(session, {"flags": [], "used": {}})
        book = _book(mine)
        changed = _prune(script, book)
        opened = bool(_open(script, mine, book, ids))
        if changed or opened:
            _write_state(state)
        return changed or opened


def _similar_pool(script: dict, f: _Found) -> list[str]:
    """The similar questions of the one this place started from that have not been passed, explained or opened yet."""
    valid = script.get("_questions") or {}
    origin = valid.get(f.entry.get("origin") or "") or f.q
    taken = _queued(f.book)
    return [i for i in origin["similar"] if i in valid and i not in taken and not _done(f.book, i)]


def _card(session: str, script: dict, f: _Found) -> dict:
    similar = _explained(f.rec) and bool(_similar_pool(script, f))
    return lessonquestions.card(session, _current(f.entry), f.q, f.rec, f.place, f.entry["pos"] + 1, len(f.entry["set"]), similar)


def cards(session: str) -> list[dict]:
    """The cards the player has open now, the story's first: what the page shows. Never holds an answer before it is resolved."""
    with _lock:
        script = _load()
        state = _read_state()
        book = (state.get(session) or {}).get("questions") or {}
        if book and _prune(script, book):
            _write_state(state)
    valid = script.get("_questions") or {}
    out = []
    for place in sorted(book.get("slots") or {}):
        slot = book["slots"][place]
        qid = _current(slot[0]) if slot else None
        if qid in valid and qid in book["asked"]:
            f = _Found({}, {}, book, place, slot[0], valid[qid], book["asked"][qid])
            out.append(_card(session, script, f))
    return out


def _open_questions(session: str) -> list[dict]:
    """The session's questions that are open and not yet resolved, and the later questions of a set in progress."""
    with _lock:
        valid = _load().get("_questions") or {}
        book = (_read_state().get(session) or {}).get("questions") or {}
    out = []
    for slot in (book.get("slots") or {}).values():
        for entry in slot:
            for qid in entry["set"][entry["pos"]:]:
                rec = book["asked"].get(qid)
                if qid in valid and (rec is None or rec["result"] is None):
                    out.append(valid[qid])
    return out


def open_guard(session: str) -> list[str]:
    """What no fast reply may say now: the answers of the session's questions that are open and not yet resolved, and of the
    later questions of a set in progress."""
    return [term for q in _open_questions(session) for term in lessonquestions.guard_terms(q)]


def open_asks(session: str) -> list[str]:
    """What the open questions ask, for a fast reply's router to tell a player's line about them from ordinary talk."""
    return [q["ask"] for q in _open_questions(session) if q.get("ask")]


def _find(session: str, qid: str) -> _Found:
    """The question the player has open as `qid`, with the state it lives in (the caller holds the lock and writes it back)."""
    script = _load()
    state = _read_state()
    mine = state.setdefault(session, {"flags": [], "used": {}})
    book = _book(mine)
    if _prune(script, book):
        _write_state(state)
    q = (script.get("_questions") or {}).get(qid)
    for place, slot in book["slots"].items():
        if q and slot and _current(slot[0]) == qid and qid in book["asked"]:
            return _Found(state, mine, book, place, slot[0], q, book["asked"][qid])
    raise lessonquestions.Refused(404, "that question is not open")


def _next_in_set(script: dict, book: dict, entry: dict, flags: set) -> str | None:
    """Move a set on to its next question that can still be asked, and start it; None at the end. A question whose flags
    would still come before their turn in a quest is skipped."""
    valid = script.get("_questions") or {}
    for pos in range(entry["pos"] + 1, len(entry["set"])):
        qid = entry["set"][pos]
        if qid not in valid or _passed(book, qid):
            continue
        if out_of_order(script, valid[qid]["set"], flags):
            log.warning("lesson script: question %r is skipped in its set, its flags are out of order", qid)
            continue
        entry["pos"] = pos
        entry.pop("origin", None)
        _start(book, qid)
        return qid
    return None


def answer(session: str, qid: str, given) -> Marked:
    """Mark an answer to an open question. A right one is recorded, sets the question's flags like any other flag (and those
    of the question a similar one stands in for) and opens the next question of its set; a wrong one is counted, and
    costs nothing else: tries are unlimited. Raises lessonquestions.Refused when the question is not open, is finished, or
    the answer is not in a form it takes."""
    with _lock:
        f = _find(session, qid)
        if f.rec["result"] is not None:
            raise lessonquestions.Refused(409, "that question is finished")
        verdict = lessonquestions.judge(f.q, given)
        if not verdict.correct:
            f.rec["tries"] += 1
        f.rec["why"] = verdict.why
        event = {"question": qid, "answer": given, "correct": verdict.correct, "tries_used": f.rec["tries"],
                 "hints_used": f.rec["hints"], "seconds": round(time.time() - f.rec["opened"], 1)}
        following, origin, later = None, {}, []
        if verdict.correct:
            f.rec["result"] = {"correct": True, "explained": False}
            origin = _pass_origin(_load(), f)
            _record(f.mine, set(f.mine["flags"]) | set(f.q["set"]) | set(origin.get("set") or []), session)
            following = _next_in_set(_load(), f.book, f.entry, set(f.mine["flags"]) | lessonstubs.flags())
            if following is None:
                later = f.entry.pop("later", [])       # what the questions moved on from in this set would have asked
        _write_state(f.state)
    reply = {"correct": verdict.correct, "tries_used": f.rec["tries"], "can_explain": lessonquestions.can_explain(f.q, f.rec),
             "why": verdict.why, "result": lessonquestions.result(f.q, f.rec), "next": following}
    then = (origin.get("then") or []) + f.q["then"] if verdict.correct else []
    if later:
        then = [{"ask": later}] + then
    return Marked(reply, event, lessonquestions.said(given), verdict.why, then, f.place)


def _pass_origin(script: dict, f: _Found) -> dict:
    """Passing a similar question counts as passing the one it stands in for: that one is marked passed, and returned, so its
    flags are set and its "then" beats play. {} when this question stands in for none."""
    origin = f.entry.get("origin")
    if not origin:
        return {}
    f.book["asked"].setdefault(origin, {"opened": time.time(), "tries": 0, "hints": 0})["result"] = {"correct": True, "explained": False}
    return (script.get("_questions") or {}).get(origin) or {}


def hint(session: str, qid: str) -> dict:
    """Reveal the next hint of an unresolved question, at no cost, and return its card."""
    with _lock:
        f = _find(session, qid)
        if f.rec["result"] is not None or f.rec["hints"] >= len(f.q["hints"]):
            raise lessonquestions.Refused(409, "there is no hint to give for that")
        f.rec["hints"] += 1
        _write_state(f.state)
        return _card(session, _load(), f)


def explain(session: str, qid: str) -> Explained:
    """Resolve a question as explained, not passed, once enough wrong tries are in: its card then shows the working and the
    right answer. No flags are set."""
    with _lock:
        f = _find(session, qid)
        if f.rec["result"] is not None:
            raise lessonquestions.Refused(409, "that question is finished")
        if not lessonquestions.can_explain(f.q, f.rec):
            raise lessonquestions.Refused(409, "have a few more tries first")
        f.rec["result"] = {"correct": False, "explained": True}
        event = {"question": qid, "answer": None, "correct": False, "explained": True, "tries_used": f.rec["tries"],
                 "hints_used": f.rec["hints"], "seconds": round(time.time() - f.rec["opened"], 1)}
        _write_state(f.state)
        return Explained(_card(session, _load(), f), event, f.q["working"], f.place)


def _find_explained(session: str, qid: str) -> _Found:
    f = _find(session, qid)
    if not _explained(f.rec):
        raise lessonquestions.Refused(409, "only a question that was explained can be moved on from")
    return f


def similar(session: str, qid: str) -> dict:
    """Put the next unused similar question where an explained one stood, in the same place and position of its set, and
    return its card. Passing it also sets the flags of the question it stands in for."""
    with _lock:
        script = _load()
        f = _find_explained(session, qid)
        pool = _similar_pool(script, f)
        if not pool:
            raise lessonquestions.Refused(409, "there is no similar question left to try")
        f.entry["origin"] = f.entry.get("origin") or qid
        f.entry["set"][f.entry["pos"]] = pool[0]
        _start(f.book, pool[0])
        _write_state(f.state)
        return _card(session, script, f._replace(q=script["_questions"][pool[0]], rec=f.book["asked"][pool[0]]))


def _chained(script: dict, f: _Found) -> list[str]:
    """The questions the "then" beats of this one, and of the one a similar one stood in for, ask: what passing would have
    opened next."""
    valid = script.get("_questions") or {}
    ids: list[str] = []
    for q in (f.q, valid.get(f.entry.get("origin") or "")):
        for beat in (q or {}).get("then") or []:
            ids += lessonquestions.split(beat, script.get("questions"))[1]
    return list(dict.fromkeys(ids))


def skip(session: str, qid: str) -> str | None:
    """Move on from an explained question: close its card and open the next question of its set, which is returned. What its
    "then" beats would have asked is kept until the set ends, then opens in order (with what other moved-on questions of the
    set would have asked), so a lesson chained through them goes on; the first of them is returned when the set ends here,
    None when there is none. No flags are set and no text is played."""
    with _lock:
        script = _load()
        f = _find_explained(session, qid)
        flags = set(f.mine["flags"]) | lessonstubs.flags()
        f.entry["later"] = list(dict.fromkeys(f.entry.get("later", []) + _chained(script, f)))
        following = _next_in_set(script, f.book, f.entry, flags)
        if following is None:
            following = _open_later(script, f)
        _write_state(f.state)
        return following


def _open_later(script: dict, f: _Found) -> str | None:
    """Close the card a set ended on and open the questions that moved-on ones of the set would have asked, the first of
    which is returned."""
    later = f.entry.get("later", [])
    _close_head(f.book, f.book["slots"][f.place])
    return next(iter(_open(script, f.mine, f.book, later)), None)


def close(session: str, qid: str) -> None:
    """Put away a finished card, so the one waiting behind it (if any) shows."""
    with _lock:
        f = _find(session, qid)
        if f.rec["result"] is None:
            raise lessonquestions.Refused(409, "answer that question first")
        _open_later(_load(), f)
        _write_state(f.state)
