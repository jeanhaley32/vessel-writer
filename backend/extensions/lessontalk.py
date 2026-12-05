"""One-to-one conversations: a thread per person, per lesson, and the world's things they are held with.

Jean, 2026-12-04: "a separate conversation window per person so that I can ask them questions directly and have a one
on one conversation like a video game would have."

Clicking a person on the map opens their window. What the player says there is answered from the script first
(lessonscript.greet and on_typed with `to`) and by the assistant, speaking as that person, when nothing matches; the
answer comes back through narrate with "to" set, so it lands in their thread and not the story. A thread is kept in the
session's layout, beside the atlas, so it survives a reload and a restart:

    {"pell": [{"seq": 41, "from": "you", "text": "When does the library close?"},
              {"seq": 42, "from": "them", "speaker": "Mr. Pell", "style": "dialogue", "text": "At six.",
               "choices": [{"id": "talk:pell/hours", "label": "And on Sundays?"}]}]}

People and objects are the world's things (world.json). Beyond what the map already reads, a thing may carry:

    "text":     what it says when read (shown on a card; the act {read: id} sets the flag read:<id>)
    "actions":  the verbs offered on right-click or long-press: talk, read, look, use; take is kept for inventory
    "portrait": a data:image URI shown in the person's window (otherwise their sprite is drawn)

A thing with no "actions" gets them from what it is: a person can be talked to and looked at, a sign or a book read.
"""
from __future__ import annotations

import copy
import re

THREAD_LINES = 120
THREADS = 80
HISTORY_LINES = 8
HISTORY_CHARS = 400


def restore(saved) -> dict[str, list[dict]]:
    """The threads as kept in the session layout; anything unreadable is left out."""
    if not isinstance(saved, dict):
        return {}
    return {k: [ln for ln in v if isinstance(ln, dict)] for k, v in saved.items() if isinstance(k, str) and isinstance(v, list)}


def add(threads: dict, who: str, line: dict) -> None:
    """Append a line to a person's thread, keeping the newest THREAD_LINES; a new thread past THREADS pushes out the
    one spoken in longest ago."""
    if who not in threads and len(threads) >= THREADS:
        oldest = min(threads, key=lambda k: threads[k][-1].get("seq", 0) if threads[k] else 0)
        del threads[oldest]
    lines = threads.setdefault(who, [])
    lines.append(line)
    del lines[:-THREAD_LINES]


def recent(threads: dict, who: str, you: str, them: str, skip_last: bool = True) -> list[dict]:
    """The last few lines of a thread, as the assistant is shown them: who said it and what, clipped."""
    lines = threads.get(who) or []
    if skip_last:
        lines = lines[:-1]
    return [{"who": you if ln.get("from") == "you" else ln.get("speaker") or them,
             "text": str(ln.get("text", ""))[:HISTORY_CHARS]} for ln in lines[-HISTORY_LINES:]]


def things(world) -> list[dict]:
    if not isinstance(world, dict):
        return []
    floors = world.get("floors") or [world]
    return [t for f in floors if isinstance(f, dict) for t in f.get("things") or [] if isinstance(t, dict)]


def thing(world, ident: str) -> dict | None:
    return next((t for t in things(world) if t.get("id") == ident), None)


def person(world, ident: str) -> dict | None:
    """The world's person with this id: a thing the player can bump to talk to, unless its own actions leave talk out."""
    t = thing(world, ident)
    if t is None or t.get("kind") != "npc":
        return None
    acts = t.get("actions")
    return t if not isinstance(acts, list) or "talk" in acts else None


def name(t: dict | None, fallback: str = "") -> str:
    return str((t or {}).get("name") or fallback)[:60]


def lower_article(text: str) -> str:
    """'The signpost' as it reads mid-sentence: 'the signpost'."""
    return re.sub(r"^(The|A|An) ", lambda m: m.group(1).lower() + " ", text)


# --- authoring: the assistant writes what a person says and what a thing reads, so it plays back without it next time ---
#
# A person, in the shape POST /api/lessons/person takes and returns (every field but id is optional; a field given replaces
# or adds, one left out is kept):
#
#     {"id": "pell",
#      "greeting": "Morning. Mind the step.",
#      "lines":  [{"match": "library|books", "say": "Six o'clock, and not a minute after.", "repeat": true}],
#      "topics": [{"id": "hours", "label": "When do you close?", "say": "At six.",
#                  "topics": [{"id": "sunday", "label": "And on Sundays?", "say": "Closed. Even I rest."}]}],
#      "persona": {"voice": "dry, unhurried", "never": "never hurries"},
#      "remove": {"lines": ["library|books"], "topics": ["hours"]}}
#
# "say" is one line or a list of them, spoken by the person. In the script a greeting is their talk act's "repeat", a line is a
# typed rule with "to", and a topic is a choice of their talk act (a topic's own topics are offered after it is picked).
# A thing, as POST /api/lessons/thing takes it: {"id": "signpost", "text": "...", "actions": ["read", "look"], "note": "..."}.

IDENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,39}")
VERBS = ("talk", "read", "look", "use")
PERSONA_KEYS = ("voice", "vocabulary", "interests", "habits", "never")
SAY_CAP, LABEL_CAP, MATCH_CAP, TEXT_CAP, NOTE_CAP = 2000, 80, 200, 4000, 200
LINES_MAX, TOPICS_MAX, DEPTH_MAX, PORTRAIT_CAP = 60, 12, 4, 60 * 1024
PORTRAIT = re.compile(r"data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+")


class Invalid(ValueError):
    pass


def _flags(value, where: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(f, str) and 0 < len(f) <= 80 for f in value):
        raise Invalid(f"{where} must be a list of flag names, like [\"talk:pell\"]")
    return value


def _say(value, where: str, speaker: str) -> list[dict]:
    lines = [value] if isinstance(value, str) else value
    if not isinstance(lines, list) or not lines or not all(isinstance(x, str) and x.strip() for x in lines):
        raise Invalid(f"{where}.say must be a line, or a list of lines, of what they say")
    if any(len(x) > SAY_CAP for x in lines):
        raise Invalid(f"{where}.say: a line is at most {SAY_CAP} characters")
    return [{"text": x, "speaker": speaker, "style": "dialogue"} for x in lines]


def _unsay(beats) -> str | list[str]:
    texts = [b.get("text", "") for b in beats or [] if isinstance(b, dict)]
    return texts[0] if len(texts) == 1 else texts


def _topic(t, where: str, speaker: str, depth: int = 1) -> dict:
    if not isinstance(t, dict):
        raise Invalid(f"{where} must be an object: {{id, label, say, topics?}}")
    if not isinstance(t.get("id"), str) or not IDENT.fullmatch(t["id"]):
        raise Invalid(f"{where}.id must be 1-40 letters, digits, - or _")
    if not isinstance(t.get("label"), str) or not 0 < len(t["label"]) <= LABEL_CAP:
        raise Invalid(f"{where}.label is what the player asks, 1-{LABEL_CAP} characters")
    out = {"id": t["id"], "label": t["label"], "beats": _say(t.get("say"), where, speaker)}
    for k in ("set", "needs", "unless"):
        if t.get(k):
            out[k] = _flags(t[k], f"{where}.{k}")
    if t.get("topics"):
        if depth >= DEPTH_MAX:
            raise Invalid(f"{where}: topics go at most {DEPTH_MAX} deep")
        out["choices"] = _topics(t["topics"], f"{where}.topics", speaker, depth + 1)
    return out


def _topics(value, where: str, speaker: str, depth: int = 1) -> list[dict]:
    if not isinstance(value, list) or len(value) > TOPICS_MAX:
        raise Invalid(f"{where} must be a list of at most {TOPICS_MAX} topics")
    out = [_topic(t, f"{where}[{i}]", speaker, depth) for i, t in enumerate(value)]
    if len({t["id"] for t in out}) != len(out):
        raise Invalid(f"{where}: each topic needs its own id")
    return out


def _untopic(c: dict) -> dict:
    out = {"id": c.get("id"), "label": c.get("label"), "say": _unsay(c.get("beats"))}
    out.update({k: c[k] for k in ("set", "needs", "unless") if c.get(k)})
    if c.get("choices"):
        out["topics"] = [_untopic(x) for x in c["choices"] if isinstance(x, dict)]
    return out


def _line(r, where: str, speaker: str) -> dict:
    if not isinstance(r, dict):
        raise Invalid(f"{where} must be an object: {{match, say, repeat?}}")
    m = r.get("match")
    if not isinstance(m, str) or not 0 < len(m) <= MATCH_CAP:
        raise Invalid(f"{where}.match is a pattern of the words that bring this answer, 1-{MATCH_CAP} characters")
    try:
        re.compile(m)
    except re.error as exc:
        raise Invalid(f"{where}.match is not a valid pattern ({exc})") from None
    out = {"match": m, "beats": _say(r.get("say"), where, speaker)}
    if r.get("repeat"):
        out["repeat"] = True
    for k in ("when", "unless", "set"):
        if r.get(k):
            out[k] = _flags(r[k], f"{where}.{k}")
    return out


def edit_person(script: dict, who: str, speaker: str, body: dict) -> dict:
    """The script with a person's lines changed as `body` says (see above). Raises Invalid with what is wrong; changes nothing then."""
    script = dict(script)
    acts = dict(script.get("acts") or {})
    key = f"talk:{who}"
    act = dict(acts.get(key) or {})
    typed = list(script.get("typed") or [])
    personas = dict(script.get("personas") or {})
    remove = body.get("remove") or {}
    if not isinstance(remove, dict):
        raise Invalid("remove is {lines: [match, ...], topics: [id, ...]}")
    gone_lines, gone_topics = remove.get("lines") or [], remove.get("topics") or []
    if not isinstance(gone_lines, list) or not isinstance(gone_topics, list):
        raise Invalid("remove.lines is a list of patterns and remove.topics a list of topic ids")
    if "greeting" in body:
        if body["greeting"] in (None, "", []):
            act.pop("repeat", None)
        else:
            act["repeat"] = _say(body["greeting"], "greeting", speaker)
    if gone_lines:
        typed = [r for r in typed if not (isinstance(r, dict) and r.get("to") == who and r.get("match") in gone_lines)]
    if "lines" in body:
        if not isinstance(body["lines"], list):
            raise Invalid("lines must be a list of {match, say, repeat?}")
        for i, r in enumerate(body["lines"]):
            rule = {**_line(r, f"lines[{i}]", speaker), "to": who}
            typed = [x for x in typed if not (isinstance(x, dict) and x.get("to") == who and x.get("match") == rule["match"])] + [rule]
        if sum(1 for r in typed if isinstance(r, dict) and r.get("to") == who) > LINES_MAX:
            raise Invalid(f"a person keeps at most {LINES_MAX} lines")
    choices = [c for c in act.get("choices") or [] if isinstance(c, dict) and c.get("id") not in gone_topics]
    if "topics" in body:
        for t in _topics(body["topics"], "topics", speaker):
            choices = [c for c in choices if c.get("id") != t["id"]] + [t]
        if len(choices) > TOPICS_MAX:
            raise Invalid(f"a person offers at most {TOPICS_MAX} topics")
    if choices:
        act["choices"] = choices
    else:
        act.pop("choices", None)
    if "persona" in body:
        p = body["persona"]
        if not isinstance(p, dict) or not set(p) <= set(PERSONA_KEYS) | {"lines"} or not all(
                isinstance(v, str) and len(v) <= 600 for k, v in p.items() if k != "lines"):
            raise Invalid(f"persona is an object of short texts: {', '.join(PERSONA_KEYS)}, and lines (sample lines)")
        if "lines" in p and (not isinstance(p["lines"], list) or not all(isinstance(x, str) and len(x) <= 300 for x in p["lines"])):
            raise Invalid("persona.lines is a list of sample lines")
        personas[who] = p
    if act:
        acts[key] = act
    else:
        acts.pop(key, None)
    script.update(acts=acts, typed=typed, personas=personas)
    return script


def person_view(script: dict, who: str, name_: str) -> dict:
    """What the script holds for a person, in the shape edit_person takes, so it can be read, changed and sent back."""
    act = (script.get("acts") or {}).get(f"talk:{who}") or {}
    out = {"id": who, "name": name_}
    if act.get("repeat"):
        out["greeting"] = _unsay(act["repeat"])
    lines = []
    for r in script.get("typed") or []:
        if isinstance(r, dict) and r.get("to") == who:
            ln = {"match": r.get("match"), "say": _unsay(r.get("beats"))}
            ln.update({k: r[k] for k in ("repeat", "when", "unless", "set") if r.get(k)})
            lines.append(ln)
    out["lines"] = lines
    out["topics"] = [_untopic(c) for c in act.get("choices") or [] if isinstance(c, dict)]
    if act.get("steps"):
        out["steps"] = len(act["steps"])            # the story's own steps: read-only here, written in the script file
    persona = (script.get("personas") or {}).get(who)
    if persona:
        out["persona"] = persona
    return out


THING_FIELDS = ("text", "actions", "note", "portrait")


def edit_thing(world: dict, ident: str, body: dict) -> dict:
    """The world with one thing's text, actions, note or portrait changed (null removes one). Raises Invalid when the thing
    is not there or a field is wrong. Placing things is the map editor's work; this only says what they are."""
    if ident not in {t.get("id") for t in things(world)}:
        raise Invalid(f"there is no thing {ident!r} in this world")
    unknown = set(body) - set(THING_FIELDS) - {"id"}
    if unknown:
        raise Invalid(f"a thing takes {', '.join(THING_FIELDS)}; not {', '.join(sorted(unknown))}")
    change = {}
    for k in THING_FIELDS:
        if k not in body:
            continue
        v = body[k]
        if v is None:
            change[k] = None
        elif k == "text" and not (isinstance(v, str) and 0 < len(v) <= TEXT_CAP):
            raise Invalid(f"text is what it says when read, 1-{TEXT_CAP} characters")
        elif k == "note" and not (isinstance(v, str) and len(v) <= NOTE_CAP):
            raise Invalid(f"note is one line, at most {NOTE_CAP} characters")
        elif k == "actions" and not (isinstance(v, list) and v and all(x in VERBS for x in v) and len(set(v)) == len(v)):
            raise Invalid(f"actions is a list of verbs from {', '.join(VERBS)}")
        elif k == "portrait" and not (isinstance(v, str) and len(v) <= PORTRAIT_CAP and PORTRAIT.fullmatch(v)):
            raise Invalid(f"portrait is a data:image/png (or jpeg, webp, gif) base64 URI of at most {PORTRAIT_CAP // 1024} KB")
        else:
            change[k] = v
    world = copy.deepcopy(world)
    for t in things(world):
        if t.get("id") == ident:
            for k, v in change.items():
                if v is None:
                    t.pop(k, None)
                else:
                    t[k] = v
    return world


def thing_view(t: dict) -> dict:
    return {k: t[k] for k in ("id", "kind", "name", "alias", "note", "text", "actions", "portrait") if k in t}
