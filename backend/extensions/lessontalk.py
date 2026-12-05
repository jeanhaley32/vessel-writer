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
    "portrait": the file name of the person's picture in the world's portraits/ folder, served by /api/lessons/portrait
                (otherwise their sprite is drawn); lesson_thing writes both

A thing with no "actions" gets them from what it is: a person can be talked to and looked at, a sign or a book read.
"""
from __future__ import annotations

import base64
import copy
import hashlib
import json
import re

try:
    import re._constants as _sre
    import re._parser as _sre_parse
except ImportError:                                     # before Python 3.11
    import sre_constants as _sre
    import sre_parse as _sre_parse

THREAD_LINES = 120
THREADS = 40
THREAD_BYTES = 256 * 1024       # all of a lesson's threads together, as /state sends them
HISTORY_LINES = 8
HISTORY_CHARS = 400


def restore(saved) -> dict[str, list[dict]]:
    """The threads as kept in the session layout; anything unreadable is left out."""
    if not isinstance(saved, dict):
        return {}
    return {k: [ln for ln in v if isinstance(ln, dict)] for k, v in saved.items() if isinstance(k, str) and isinstance(v, list)}


def _size(line: dict) -> int:
    return len(json.dumps(line, ensure_ascii=False))


def add(threads: dict, who: str, line: dict) -> None:
    """Append a line to a person's thread. A thread keeps its newest THREAD_LINES; a new thread past THREADS pushes out
    the one spoken in longest ago; past THREAD_BYTES in all, the oldest lines anywhere go first."""
    if who not in threads and len(threads) >= THREADS:
        oldest = min(threads, key=lambda k: threads[k][-1].get("seq", 0) if threads[k] else 0)
        del threads[oldest]
    lines = threads.setdefault(who, [])
    lines.append(line)
    del lines[:-THREAD_LINES]
    total = sum(_size(ln) for v in threads.values() for ln in v)
    while total > THREAD_BYTES:
        k = min((k for k in threads if threads[k]), key=lambda k: threads[k][0].get("seq", 0))
        total -= _size(threads[k].pop(0))
        if not threads[k] and k != who:
            del threads[k]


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


# A sign, a board or a statue the world lists as an npc: the same test the map uses to draw it as a thing (objectLike in
# lesson-widgets/widgets/explorer.html), on its name.
OBJECT_NAME = re.compile(r"^(?:(?:a|an|the)\s+)?(?:[a-z]+\s+){0,2}(?:sign|signpost|plaque|notice|noticeboard|board|statue|well|fountain)"
                         r"(?:\s*$|\s+(?:set|leaning|standing|mounted|on|in|by|at|beside)\b|,)", re.I)


def person(world, ident: str) -> dict | None:
    """The world's person with this id. A thing's own actions decide; without them it is an npc that is not a thing to read
    (no text, no read, no art of its own, not named like a sign or a board)."""
    t = thing(world, ident)
    if t is None or t.get("kind") != "npc":
        return None
    acts = t.get("actions")
    if isinstance(acts, list):
        return t if "talk" in acts else None
    if isinstance(t.get("text"), str) or t.get("read") or t.get("look") or OBJECT_NAME.search(str(t.get("name") or "")):
        return None
    return t


def name(t: dict | None, fallback: str = "") -> str:
    return str((t or {}).get("name") or fallback)[:60]


def lower_article(text: str) -> str:
    """'The signpost' as it reads mid-sentence: 'the signpost'."""
    return re.sub(r"^(The|A|An) ", lambda m: m.group(1).lower() + " ", text)


# --- authoring: the assistant writes what a person says and what a thing reads, so it plays back without it next time ---
#
# A person, in the shape POST /api/lessons/person takes and returns (every field but id is optional; a field given replaces
# or adds, one left out is kept). The whole shape, with an example, is in docs/lessons-people.md:
#
#     {"id": "pell", "greeting": "...", "lines": [{"match": "library|books", "say": "...", "repeat": true}],
#      "topics": [{"id": "hours", "label": "...", "say": "...", "topics": [...]}], "persona": {"voice": "..."},
#      "remove": {"lines": ["library|books"], "topics": ["hours"]}}
#
# In the script a greeting is the person's talk act's "repeat", a line is a typed rule with "to", and a topic is a choice of
# their talk act. A thing, as POST /api/lessons/thing takes it: {"id": "signpost", "text": "...", "actions": [...], ...}.

IDENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,39}")
VERBS = ("talk", "read", "look", "use")
PERSONA_KEYS = ("voice", "vocabulary", "interests", "habits", "never")
SAY_CAP, LABEL_CAP, MATCH_CAP, TEXT_CAP, NOTE_CAP = 2000, 80, 200, 4000, 200
SAY_MAX, PERSONA_LINES_MAX, PERSONA_CAP = 6, 8, 600
LINES_MAX, TOPICS_MAX, TOPIC_NODES_MAX, DEPTH_MAX = 60, 12, 40, 4
PORTRAIT_CAP = 60 * 1024
PORTRAIT = re.compile(r"data:image/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)")
PORTRAIT_FILE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,39}-[0-9a-f]{10}\.(png|jpg|webp|gif)")
MAGIC = {"png": (b"\x89PNG\r\n\x1a\n",), "jpeg": (b"\xff\xd8\xff",), "gif": (b"GIF87a", b"GIF89a"), "webp": (b"RIFF",)}


class Invalid(ValueError):
    pass


def _flags(value, where: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 12 or not all(isinstance(f, str) and 0 < len(f) <= 80 for f in value):
        raise Invalid(f"{where} must be a list of at most 12 flag names, like [\"talk:pell\"]")
    return value


def _say(value, where: str, speaker: str) -> list[dict]:
    lines = [value] if isinstance(value, str) else value
    if not isinstance(lines, list) or not lines or not all(isinstance(x, str) and x.strip() for x in lines):
        raise Invalid(f"{where}.say must be a line, or a list of lines, of what they say")
    if len(lines) > SAY_MAX:
        raise Invalid(f"{where}.say has {len(lines)} lines; at most {SAY_MAX}")
    if any(len(x) > SAY_CAP for x in lines):
        raise Invalid(f"{where}.say: a line is at most {SAY_CAP} characters")
    return [{"text": x, "speaker": speaker, "style": "dialogue"} for x in lines]


def _unsay(beats) -> str | list[str]:
    texts = [b.get("text", "") for b in beats or [] if isinstance(b, dict)]
    return texts[0] if len(texts) == 1 else texts


def _repeats(items) -> list:
    """Every repeat (*, +, ?, {m,n}) in a parsed pattern, with its bounds and its own parsed body."""
    out = []
    for op, av in items:
        if op in (_sre.MAX_REPEAT, _sre.MIN_REPEAT, getattr(_sre, "POSSESSIVE_REPEAT", None)):
            out.append((av[0], av[1], av[2]))
            out.extend(_repeats(av[2]))
        elif op == _sre.SUBPATTERN:
            out.extend(_repeats(av[-1]))
        elif op == _sre.BRANCH:
            for alt in av[1]:
                out.extend(_repeats(alt))
        elif op in (_sre.ASSERT, _sre.ASSERT_NOT):
            out.extend(_repeats(av[1]))
        elif op == getattr(_sre, "ATOMIC_GROUP", None):
            out.extend(_repeats(av))
        elif op == _sre.GROUPREF_EXISTS:
            for part in av[1:]:
                if part is not None:
                    out.extend(_repeats(part))
    return out


def _has(items, ops) -> bool:
    for op, av in items:
        if op in ops:
            return True
        if op == _sre.SUBPATTERN and _has(av[-1], ops):
            return True
        if op in (_sre.MAX_REPEAT, _sre.MIN_REPEAT, getattr(_sre, "POSSESSIVE_REPEAT", None)) and _has(av[2], ops):
            return True
        if op == _sre.BRANCH and any(_has(alt, ops) for alt in av[1]):
            return True
        if op in (_sre.ASSERT, _sre.ASSERT_NOT) and _has(av[1], ops):
            return True
    return False


def check_pattern(m, where: str) -> str:
    """A pattern the player's lines are matched against, refused when it could take long on a long line (a repeat of a
    group that itself repeats or branches, more than one open-ended repeat, a back-reference) or when it matches an
    empty line, and so every line. Matching a 2000-character line then stays in the milliseconds."""
    if not isinstance(m, str) or not 0 < len(m) <= MATCH_CAP:
        raise Invalid(f"{where} is a pattern of the words that bring this answer, 1-{MATCH_CAP} characters")
    try:
        compiled = re.compile(m, re.IGNORECASE)
        parsed = _sre_parse.parse(m, re.IGNORECASE)
    except (re.error, RecursionError) as exc:
        raise Invalid(f"{where} is not a valid pattern ({exc})") from None
    reps = _repeats(list(parsed))
    repeat_ops = {_sre.MAX_REPEAT, _sre.MIN_REPEAT} | ({_sre.POSSESSIVE_REPEAT} if hasattr(_sre, "POSSESSIVE_REPEAT") else set())
    for lo, hi, body in reps:
        if hi > 1 and _has(list(body), repeat_ops | {_sre.BRANCH}):
            raise Invalid(f"{where} repeats a group that itself repeats or has alternatives, like (\\w+\\s?)+; "
                          "that can take seconds on a long line. Name the words instead, like \\bkeys?\\b|\\blocked\\b")
    open_ended = sum(1 for lo, hi, body in reps if hi > 20)
    if open_ended > 1:
        raise Invalid(f"{where} has {open_ended} open-ended repeats (*, + or {{n,}}); use at most one, like \\bdean\\b.*\\bkeys?\\b")
    if _has(list(parsed), {_sre.GROUPREF, _sre.GROUPREF_EXISTS}):
        raise Invalid(f"{where} uses a back-reference; match the words themselves instead")
    if compiled.search(""):
        raise Invalid(f"{where} matches an empty line, so it would answer everything; name a word, like library|books")
    return m


def _topic(t, where: str, speaker: str, depth: int, count: list) -> dict:
    if not isinstance(t, dict):
        raise Invalid(f"{where} must be an object: {{id, label, say, topics?}}")
    count[0] += 1
    if count[0] > TOPIC_NODES_MAX:
        raise Invalid(f"a person's topics hold at most {TOPIC_NODES_MAX} lines in all; {where} is one too many")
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
        out["choices"] = _topics(t["topics"], f"{where}.topics", speaker, depth + 1, count)
    return out


def _topics(value, where: str, speaker: str, depth: int = 1, count: list | None = None) -> list[dict]:
    if not isinstance(value, list) or len(value) > TOPICS_MAX:
        raise Invalid(f"{where} must be a list of at most {TOPICS_MAX} topics")
    count = [0] if count is None else count
    out = [_topic(t, f"{where}[{i}]", speaker, depth, count) for i, t in enumerate(value)]
    if len({t["id"] for t in out}) != len(out):
        raise Invalid(f"{where}: each topic needs its own id")
    return out


def _nodes(choices) -> int:
    return sum(1 + _nodes(c.get("choices")) for c in choices or [] if isinstance(c, dict))


def _untopic(c: dict) -> dict:
    out = {"id": c.get("id"), "label": c.get("label"), "say": _unsay(c.get("beats"))}
    out.update({k: c[k] for k in ("set", "needs", "unless") if c.get(k)})
    if c.get("choices"):
        out["topics"] = [_untopic(x) for x in c["choices"] if isinstance(x, dict)]
    return out


def _rev(beats: list[dict]) -> str:
    return hashlib.sha256(json.dumps([b["text"] for b in beats], ensure_ascii=False).encode()).hexdigest()[:8]


def _line(r, where: str, speaker: str) -> dict:
    if not isinstance(r, dict):
        raise Invalid(f"{where} must be an object: {{match, say, repeat?, when?, unless?, set?}}")
    out = {"match": check_pattern(r.get("match"), f"{where}.match"), "beats": _say(r.get("say"), where, speaker)}
    if r.get("repeat"):
        out["repeat"] = True
    for k in ("when", "unless", "set"):
        if r.get(k):
            out[k] = _flags(r[k], f"{where}.{k}")
    out["rev"] = _rev(out["beats"])          # a line rewritten with new words is new to a player who heard the old ones
    return out


def _line_key(r: dict) -> tuple:
    return r.get("match"), tuple(r.get("when") or ()), tuple(r.get("unless") or ())


def edit_person(script: dict, who: str, speaker: str, body: dict) -> dict:
    """The script with a person's lines changed as `body` says (see above). Raises Invalid with what is wrong; changes nothing then.
    A line replaces the one with the same match, when and unless; remove.lines takes out every line with that match."""
    script = copy.deepcopy(script)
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
    mine = lambda r: isinstance(r, dict) and r.get("to") == who
    if gone_lines:
        typed = [r for r in typed if not (mine(r) and r.get("match") in gone_lines)]
    if "lines" in body:
        if not isinstance(body["lines"], list):
            raise Invalid("lines must be a list of {match, say, repeat?}")
        for i, r in enumerate(body["lines"]):
            rule = {**_line(r, f"lines[{i}]", speaker), "to": who}
            typed = [x for x in typed if not (mine(x) and _line_key(x) == _line_key(rule))] + [rule]
        if sum(1 for r in typed if mine(r)) > LINES_MAX:
            raise Invalid(f"a person keeps at most {LINES_MAX} lines")
    choices = [c for c in act.get("choices") or [] if isinstance(c, dict) and c.get("id") not in gone_topics]
    if "topics" in body:
        for t in _topics(body["topics"], "topics", speaker):
            choices = [c for c in choices if c.get("id") != t["id"]] + [t]
        if len(choices) > TOPICS_MAX:
            raise Invalid(f"a person offers at most {TOPICS_MAX} topics")
        if _nodes(choices) > TOPIC_NODES_MAX:
            raise Invalid(f"a person's topics hold at most {TOPIC_NODES_MAX} lines in all; these would make {_nodes(choices)}")
    if choices:
        act["choices"] = choices
    else:
        act.pop("choices", None)
    if "persona" in body:
        personas[who] = _persona(body["persona"])
    if act:
        acts[key] = act
    else:
        acts.pop(key, None)
    script.update(acts=acts, typed=typed, personas=personas)
    return script


def _persona(p) -> dict:
    if not isinstance(p, dict) or not set(p) <= set(PERSONA_KEYS) | {"lines"}:
        raise Invalid(f"persona is an object of short texts: {', '.join(PERSONA_KEYS)}, and lines (sample lines)")
    for k, v in p.items():
        if k != "lines" and not (isinstance(v, str) and len(v) <= PERSONA_CAP):
            raise Invalid(f"persona.{k} is a text of at most {PERSONA_CAP} characters")
    lines = p.get("lines", [])
    if not isinstance(lines, list) or len(lines) > PERSONA_LINES_MAX or not all(isinstance(x, str) and len(x) <= 300 for x in lines):
        raise Invalid(f"persona.lines is a list of at most {PERSONA_LINES_MAX} sample lines of 300 characters")
    return p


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


def portrait_file(ident: str, uri) -> tuple[str, bytes]:
    """A portrait sent as a data:image URI, as the file it is kept in: (name, bytes). The name carries a hash of the
    picture, so a new one is never served from a cache of the old."""
    m = PORTRAIT.fullmatch(uri) if isinstance(uri, str) else None
    if m is None:
        raise Invalid("portrait is a data:image/png (or jpeg, webp, gif) base64 URI")
    try:
        data = base64.b64decode(m.group(2), validate=True)
    except ValueError:
        raise Invalid("portrait is not valid base64") from None
    if len(data) > PORTRAIT_CAP:
        raise Invalid(f"portrait is {len(data)} bytes, {len(data) - PORTRAIT_CAP} over the cap of {PORTRAIT_CAP} for a portrait")
    kind = m.group(1)
    if not data.startswith(MAGIC[kind]) or (kind == "webp" and data[8:12] != b"WEBP"):
        raise Invalid(f"portrait says it is {kind} but is not")
    ext = "jpg" if kind == "jpeg" else kind
    return f"{ident}-{hashlib.sha256(data).hexdigest()[:10]}.{ext}", data


def edit_thing(world: dict, ident: str, body: dict) -> dict:
    """The world with one thing's text, actions, note or portrait (a file name from portrait_file) changed; null removes
    one. Raises Invalid when the thing is not there or a field is wrong. Placing things is the map editor's work."""
    if ident not in {t.get("id") for t in things(world)}:
        raise Invalid(f"there is no thing {ident!r} in this world")
    unknown = set(body) - set(THING_FIELDS) - {"id", "version"}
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
        elif k == "portrait" and not (isinstance(v, str) and PORTRAIT_FILE.fullmatch(v)):
            raise Invalid("portrait is a data:image URI")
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
