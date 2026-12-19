"""```blueprint figures: a floor plan written as text, drawn as an architectural sheet, and the same source
exported as CAD (DXF) and as level data (JSON, the ASCII map rows).

POST /api/blueprint/render {source, theme} answers {svg, cached, version, motion}, with the statuses of
/api/typst/render: 400 for a body or theme it cannot use, 413 for a source over the cap, 422 for a plan that
does not parse (detail names the line) or does not draw, 503 when the renderer is missing or busy, 504 when
the drawing ran past its time.
POST /api/blueprint/export {source, format} answers the file: "dxf", "json", "map" (the ASCII rows) or "gd"
(the rows as a GDScript const). motion is null, or, when the plan has actors, the timeline the page plays over
the drawing (motion(), below): actors walking their routes with sight cones that sweep and are cut by walls,
doors opening and closing, and the moments a guard sees the player. It is data; the SVG stays static.

The source is a small declarative language (docs/blueprint-figures.md), not a program: no expressions, no
loops, no imports. It is parsed here, in plain Python with a cap on every count, into a plan (tiles, walls,
doors, rooms, marks, routes). The plan becomes one display list, geometry in metres with each item on a named
layer, and that list is both
  - drawn: written as plan.json beside a fixed Typst program (typst/blueprint.typ) and compiled through
    typst_figures' sandbox, limits, SVG cleaner and cache. The author's text reaches Typst only as JSON read
    with json(), never as Typst source, so it cannot run anything there; and
  - exported: written as DXF R12 (layers, lines, polylines, arcs, text), which any CAD program opens.
The decision and the alternatives are in docs/adr/0001-blueprint-figures.md.
"""
from __future__ import annotations

import functools
import hashlib
import json
import math
import os
import re
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel

from . import registry
from . import typst_figures as tf
from .typst_figures import FigureError

LIB = (tf.HERE / "blueprint.typ").read_text()
MAIN = '#import "blueprint.typ": sheet\n#sheet(json("plan.json"))\n'
MAX_SOURCE = int(os.environ.get("WRITER_BLUEPRINT_MAX_SOURCE", 20 * 1024))   # bytes of source
MAX_SIDE = 120          # tiles, either way
MAX_TEXT = 80           # characters in a label
CAPS = {"room": 200, "label": 200, "patrol": 32, "point": 200, "sight": 16, "cover": 400, "dim": 100, "at": 200, "key": 60,
        "actor": 16, "event": 100}
SIGHT_RANGE = 40        # metres

# What one blueprint may cost. The parse, the geometry and the timeline run here in Python, outside typst's
# sandbox, so they have their own limits: a wall clock for the whole of it (a 504 past it), a few at a time
# (a 503 when busy), and caps on the work and the output that say what was too much (a 422).
WORK_SECONDS = float(os.environ.get("WRITER_BLUEPRINT_TIMEOUT", 3))
PARALLEL = int(os.environ.get("WRITER_BLUEPRINT_PARALLEL", 2))
MAX_PAIRS = 16                  # guard-and-player pairs watched (a guard or camera, times each player)
SEEN_BUDGET = 1_500_000         # ray steps spent deciding who sees whom
MAX_KEYS = 20000                # keyframes in one plan, every actor together
MAX_MOTION = 1024 * 1024        # bytes of motion sent to the page
MAX_PLAN_JSON = 2 * 1024 * 1024  # bytes of plan.json handed to typst
MAX_COVER = 2000                # cover tiles in one plan, however many cover lines name them
MAX_EXPORT = 4 * 1024 * 1024    # bytes of one download

_compiler_digest = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
_lib_digest = hashlib.sha256((MAIN + LIB).encode()).hexdigest()

ZONE_PATTERNS = ("plain", "hatch", "back", "cross", "dots")
DOOR_KINDS = ("swing", "double", "slide", "open")
LOCKS = ("keycard", "pin", "locked")
LOCK_TAGS = {"keycard": "KEY", "pin": "PIN", "locked": "LOCK"}
# mark kind -> (symbol, theme colour 1-6)
MARKS = {"spawn": ("circle", 3), "exit": ("square", 3), "objective": ("diamond", 4), "item": ("circle", 2),
         "npc": ("circle", 5), "terminal": ("square", 2), "guard": ("disc", 6), "patrol": ("ring", 6),
         "camera": ("triangle", 6)}
ZONE_COLOURS = (1, 5, 2, 4, 3, 6)
COMPASS = {"n": 0, "ne": 45, "e": 90, "se": 135, "s": 180, "sw": 225, "w": 270, "nw": 315, "north": 0, "east": 90,
           "south": 180, "west": 270, "up": 0, "right": 90, "down": 180, "left": 270}
FIELDS = ("drawn", "date", "rev", "sheet", "scale")


class PlanError(FigureError):
    def __init__(self, line: int, message: str):
        super().__init__(422, f"line {line}: {message}" if line else message)


_work = threading.local()       # the deadline of the blueprint being worked out on this thread
_work_slots = threading.BoundedSemaphore(PARALLEL)


@contextmanager
def _limits():
    """Hold a slot and start the clock for one parse, drawing or timeline. Nested uses share the outer one."""
    if getattr(_work, "end", None) is not None:
        yield
        return
    if not _work_slots.acquire(timeout=WORK_SECONDS):
        raise FigureError(503, "the blueprint renderer is busy, try again in a moment")
    _work.end, _work.ticks = time.monotonic() + WORK_SECONDS, 0
    try:
        yield
    finally:
        _work.end = None
        _work_slots.release()


def _tick() -> None:
    """Called from every loop whose length the source decides: past the deadline, stop with a 504. Looks at
    the clock once in 256 calls, so it is cheap enough for inner loops. Outside _limits() it does nothing."""
    end = getattr(_work, "end", None)
    if end is None:
        return
    _work.ticks += 1
    if not _work.ticks & 255 and time.monotonic() > end:
        raise FigureError(504, f"the blueprint took longer than {WORK_SECONDS:g} seconds to work out and was stopped")


@dataclass
class Key:
    char: str
    kind: str                   # wall | zone | fixture | door | mark
    label: str
    line: int
    pattern: str = "plain"      # zone
    colour: int = 0             # zone
    door: str = "swing"         # door
    lock: str = ""              # door
    mark: str = ""              # mark
    solid: bool = False         # mark


@dataclass
class Plan:
    title: str = "Blueprint"
    subtitle: str = ""
    fields: dict = field(default_factory=dict)
    north: float = 0.0
    wall: float = 1.0                       # wall thickness in metres; 1 is the whole tile
    dims: bool = True
    rows: list = field(default_factory=list)
    map_line: int = 0
    keys: dict = field(default_factory=dict)
    rooms: list = field(default_factory=list)       # (x, y, name, line)
    labels: list = field(default_factory=list)      # (x, y, text)
    patrols: list = field(default_factory=list)     # ([(x, y)], loop, name)
    sights: list = field(default_factory=list)      # (x, y, compass degrees, range, fov)
    cover: list = field(default_factory=list)       # (x0, y0, x1, y1), inclusive tiles, as written
    cover_tiles: set = field(default_factory=set)   # every tile those name, once (MAX_COVER at most)
    dimlines: list = field(default_factory=list)    # ((x, y), (x, y), offset)
    ats: list = field(default_factory=list)         # (x, y, kind, label)
    actors: list = field(default_factory=list)      # Actor
    events: list = field(default_factory=list)      # (t, "door", [tiles], open, line) | (t, "actor", name, (steps, loop), line)
    period: float = 0.0                             # seconds the scene loops over; 0 works it out

    @functools.cached_property
    def width(self) -> int:
        """The longest row; parse pads every row to it once the map is read."""
        return max((len(r) for r in self.rows), default=0)

    @property
    def height(self) -> int:
        return len(self.rows)

    def char(self, x: int, y: int) -> str:
        if 0 <= y < len(self.rows) and 0 <= x < len(self.rows[y]):
            return self.rows[y][x]
        return " "

    def kind(self, x: int, y: int) -> str:
        c = self.char(x, y)
        return "outside" if c == " " else self.keys[c].kind


# --- the source -----------------------------------------------------------------------------------
NUMBER = r"-?\d+(?:\.\d+)?"
POINT = re.compile(rf"^\(?({NUMBER}),({NUMBER})\)?$")


def _text(line: int, words: list[str], what: str, example: str) -> str:
    text = " ".join(words).strip()
    if not text:
        raise PlanError(line, f"{what} needs a label, like: {example}")
    if len(text) > MAX_TEXT:
        raise PlanError(line, f"the label is over {MAX_TEXT} characters")
    return text


def _point(line: int, word: str, plan: Plan | None = None, tile: bool = True) -> tuple:
    m = POINT.match(word)
    if not m:
        raise PlanError(line, f'"{word}" is not a point; write x,y (like 3,4)')
    x, y = float(m.group(1)), float(m.group(2))
    if tile:
        if x != int(x) or y != int(y):
            raise PlanError(line, f"{word} is not a tile; tiles are whole numbers")
        x, y = int(x), int(y)
        if plan is not None and not (0 <= x < plan.width and 0 <= y < plan.height):
            raise PlanError(line, f"{x},{y} is off the map, which is {plan.width} wide and {plan.height} tall (0,0 is the top left)")
    elif plan is not None and not (-5 <= x <= plan.width + 5 and -5 <= y <= plan.height + 5):
        raise PlanError(line, f"{word} is too far off the map")
    return x, y


def _number(line: int, word: str, what: str, lo: float, hi: float) -> float:
    try:
        v = float(word)
    except ValueError:
        raise PlanError(line, f'{what} is a number, got "{word}"')
    if not lo <= v <= hi or math.isnan(v):
        raise PlanError(line, f"{what} is between {lo:g} and {hi:g}, got {word}")
    return v


def _angle(line: int, word: str, what: str) -> float:
    w = word.lower()
    if w in COMPASS:
        return float(COMPASS[w])
    return _number(line, w.rstrip("°"), what, -360, 360) % 360


def _cap(line: int, items: list, name: str) -> None:
    if len(items) >= CAPS[name]:
        raise PlanError(line, f"at most {CAPS[name]} {name} lines in one blueprint")


def _strip_comment(raw: str) -> str:
    m = re.search(r"(^|\s)//", raw)
    return raw[:m.start()] if m else raw


def _legend(line: int, word: str, rest: list[str], plan: Plan) -> None:
    if not rest or len(rest[0]) != 1:
        raise PlanError(line, f"{word} needs one map character first, like: {EXAMPLES[word]}")
    char, words = rest[0], rest[1:]
    if char in plan.keys and plan.keys[char].line:
        raise PlanError(line, f'"{char}" is already given a meaning on line {plan.keys[char].line}')
    if len(plan.keys) >= CAPS["key"]:
        raise PlanError(line, f"at most {CAPS['key']} map characters")
    key = Key(char, "zone" if word == "zone" else word, "", line)
    if word == "wall":
        key.label = " ".join(words) or "Wall"
    elif word == "zone":
        took = set()        # each option once, so a label may start with a word that is also an option
        while words and words[0].lower() not in took and (words[0].lower() in ZONE_PATTERNS or re.fullmatch(r"[1-6]", words[0])):
            w = words.pop(0).lower()
            if w.isdigit():
                key.colour, took = int(w), took | {str(n) for n in range(1, 7)}
            else:
                key.pattern, took = w, took | set(ZONE_PATTERNS)
        key.label = _text(line, words, "a zone", EXAMPLES["zone"])
    elif word == "door":
        took = set()
        while words and words[0].lower() in DOOR_KINDS + LOCKS and words[0].lower() not in took:
            w = words.pop(0).lower()
            if w in LOCKS:
                key.lock, took = w, took | set(LOCKS)
            else:
                key.door, took = w, took | set(DOOR_KINDS)
        key.label = _text(line, words, "a door", EXAMPLES["door"])
    elif word == "fixture":
        key.label = _text(line, words, "a fixture", EXAMPLES["fixture"])
    elif word == "mark":
        if not words or words[0].lower() not in MARKS:
            raise PlanError(line, f"a mark is one of {', '.join(MARKS)}, like: {EXAMPLES['mark']}")
        key.mark = words.pop(0).lower()
        if words and words[0].lower() == "solid":
            key.solid = True
            words.pop(0)
        key.label = _text(line, words, "a mark", EXAMPLES["mark"])
    plan.keys[char] = key


EXAMPLES = {
    "wall": "wall #", "zone": "zone , hatch 6 Restricted floor", "door": "door K slide keycard Keycard door",
    "fixture": "fixture = Security desk", "mark": "mark g guard Desk guard", "room": "room 4,2 Vault",
    "label": "label 20,18 Alley", "patrol": "patrol 11,1 26,1 26,4 11,4 loop", "sight": "sight 21,8 west 8 90",
    "cover": "cover 12,3 13,3", "dim": "dim 0,10 30,10 1", "at": "at 15,19 exit Manhole",
    "actor": "actor guard1 guard speed 1.4 route 11,1 26,1 wait 3 26,4 11,4 loop", "event": "event 12 door K open",
}


def parse(source: str) -> Plan:
    """The plan a source describes. Raises PlanError (a 422 naming the line)."""
    plan = Plan()
    plan.keys = {"#": Key("#", "wall", "Wall", 0), ".": Key(".", "zone", "Floor", 0)}
    later = []                  # lines that need the map: they are read once it is known
    in_map, rows = False, []
    lines = source.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for n, raw in enumerate(lines, 1):
        if in_map:
            if raw.strip().lower() == "end" or not raw.strip():
                in_map = False
                continue
            if "\t" in raw:
                raise PlanError(n, "a map row has a tab in it; use spaces for outside tiles")
            rows.append((n, raw.rstrip()))
            continue
        text = _strip_comment(raw).strip()
        if not text:
            continue
        text = re.sub(r"(?<=\d)\s*,\s*(?=-?\d)", ",", text)     # "3, 4" is the point 3,4
        word, *rest = text.split()
        word = word.lower()
        if word == "map":
            if plan.map_line:
                raise PlanError(n, f"there is already a map, on line {plan.map_line}")
            plan.map_line, in_map = n, True
        elif word in ("title", "blueprint"):
            plan.title = _text(n, _strip_comment(raw).split(None, 1)[1:], "title", "title Halcyon Block")
        elif word == "subtitle":
            plan.subtitle = _text(n, _strip_comment(raw).split(None, 1)[1:], "subtitle", "subtitle Bleedthrough, level 1")
        elif word in FIELDS:
            plan.fields[word] = _text(n, _strip_comment(raw).split(None, 1)[1:], word, f"{word} ...")
        elif word == "north":
            plan.north = _angle(n, rest[0] if rest else "", "north")
        elif word == "walls":
            w = (rest[0] if rest else "").lower()
            plan.wall = 1.0 if w == "full" else 0.3 if w == "thin" else _number(n, w, "walls (full, thin or a thickness in metres)", 0.1, 1)
        elif word == "dims":
            plan.dims = (rest[0] if rest else "on").lower() != "off"
        elif word == "timeline":
            plan.period = _number(n, (rest[0] if rest else "").rstrip("s"), "timeline (seconds)", 1, MAX_PERIOD)
        elif word in ("wall", "zone", "door", "fixture", "mark"):
            _legend(n, word, rest, plan)
        elif word in ("room", "label", "patrol", "sight", "cover", "dim", "at", "actor", "event"):
            later.append((n, word, rest))
        else:
            raise PlanError(n, f'"{word}" is not something a blueprint knows. Lines start with: title, subtitle, '
                               f"map, wall, zone, door, fixture, mark, room, label, patrol, sight, cover, dim, at, "
                               f"actor, event, timeline, walls, north, dims, {', '.join(FIELDS)}")
    if not plan.map_line:
        raise PlanError(0, "a blueprint needs a map: a line saying map, the rows of tiles, then a line saying end")
    if not rows:
        raise PlanError(plan.map_line, "the map has no rows")
    indent = min(len(r) - len(r.lstrip(" ")) for _, r in rows)
    plan.rows = [r[indent:] for _, r in rows]
    if plan.width > MAX_SIDE or plan.height > MAX_SIDE:
        raise PlanError(plan.map_line, f"the map is {plan.width} by {plan.height}; at most {MAX_SIDE} either way")
    unknown = {}
    for (n, _), row in zip(rows, plan.rows):
        for x, c in enumerate(row):
            if c != " " and c not in plan.keys and c not in unknown:
                unknown[c] = (n, x, len(unknown))
    if unknown:
        c, (n, x, _) = min(unknown.items(), key=lambda kv: kv[1][2])
        others = "".join(sorted(set(unknown) - {c}))
        more = f' (and also {", ".join(repr(o) for o in others)})' if others else ""
        raise PlanError(n, f'the map uses "{c}" at {x},{n - plan.map_line - 1}{more}, and no line says what it is. '
                           f"Add one, like: mark {c} item Label, or zone {c} Label")
    plan.rows = [r.ljust(plan.width) for r in plan.rows]
    for n, word, rest in sorted(later, key=lambda line: line[1] != "actor"):     # actors first, so an event may name any
        _annotation(n, word, rest, plan)
    watchers = [a for a in plan.actors if a.kind in ("guard", "camera") and a.fov > 0]
    players = [a for a in plan.actors if a.kind == "player"]
    if len(watchers) * len(players) > MAX_PAIRS:
        raise PlanError(max(a.line for a in watchers + players),
                        f"{len(watchers)} guards and cameras watching {len(players)} players is {len(watchers) * len(players)} "
                        f"pairs to work out; at most {MAX_PAIRS} (say 16 guards and 1 player, or 4 and 4)")
    return plan


def _annotation(n: int, word: str, rest: list[str], plan: Plan) -> None:
    if not rest:
        raise PlanError(n, f"{word} needs a point first, like: {EXAMPLES[word]}")
    if word == "room":
        _cap(n, plan.rooms, "room")
        x, y = _point(n, rest[0], plan)
        if plan.kind(x, y) not in ("zone", "mark", "fixture"):
            raise PlanError(n, f"{x},{y} is a {plan.kind(x, y)} tile, not floor; put the room's label on its floor")
        plan.rooms.append((x, y, _text(n, rest[1:], "a room", EXAMPLES["room"]), n))
    elif word == "label":
        _cap(n, plan.labels, "label")
        x, y = _point(n, rest[0], plan)
        plan.labels.append((x, y, _text(n, rest[1:], "a label", EXAMPLES["label"])))
    elif word == "patrol":
        _cap(n, plan.patrols, "patrol")
        loop = rest[-1].lower() == "loop"
        words = rest[:-1] if loop else rest
        name = ""
        if words and not POINT.match(words[0]):
            name, words = words[0], words[1:]
        if len(words) < 2:
            raise PlanError(n, f"a patrol needs at least two points, like: {EXAMPLES['patrol']}")
        if len(words) > CAPS["point"]:
            raise PlanError(n, f"at most {CAPS['point']} points in a patrol")
        plan.patrols.append(([_point(n, w, plan) for w in words], loop, name))
    elif word == "sight":
        _cap(n, plan.sights, "sight")
        if len(rest) < 3:
            raise PlanError(n, f"sight needs a point, a direction and a range, like: {EXAMPLES['sight']}")
        x, y = _point(n, rest[0], plan)
        fov = _number(n, rest[3], "the field of view", 1, 360) if len(rest) > 3 else 90.0
        plan.sights.append((x, y, _angle(n, rest[1], "the direction"), _number(n, rest[2], "the range", 0.5, SIGHT_RANGE), fov))
    elif word == "cover":
        _cap(n, plan.cover, "cover")
        a = _point(n, rest[0], plan)
        b = _point(n, rest[1], plan) if len(rest) > 1 else a
        x0, y0, x1, y1 = min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])
        area = (x1 - x0 + 1) * (y1 - y0 + 1)
        if area > MAX_COVER:            # refused before a tile of it is listed
            raise PlanError(n, f"this cover is {area} tiles; a blueprint has at most {MAX_COVER} tiles of cover in all")
        if (x0, y0, x1, y1) not in plan.cover:      # the same block again counts as a line and lists nothing
            for y in range(y0, y1 + 1):
                for x in range(x0, x1 + 1):
                    _tick()
                    plan.cover_tiles.add((x, y))
            if len(plan.cover_tiles) > MAX_COVER:
                raise PlanError(n, f"the cover lines so far name {len(plan.cover_tiles)} tiles; at most {MAX_COVER} in all")
        plan.cover.append((x0, y0, x1, y1))
    elif word == "dim":
        _cap(n, plan.dimlines, "dim")
        if len(rest) < 2:
            raise PlanError(n, f"dim needs two points on the grid lines, like: {EXAMPLES['dim']}")
        a, b = _point(n, rest[0], plan, tile=False), _point(n, rest[1], plan, tile=False)
        if a == b:
            raise PlanError(n, "a dimension needs two different points")
        off = _number(n, rest[2], "the offset", -10, 10) if len(rest) > 2 else 1.0
        plan.dimlines.append((a, b, off))
    elif word == "actor":
        _actor(n, rest, plan)
    elif word == "event":
        _event(n, rest, plan)
    elif word == "at":
        _cap(n, plan.ats, "at")
        x, y = _point(n, rest[0], plan)
        if len(rest) < 2 or rest[1].lower() not in MARKS:
            raise PlanError(n, f"at needs a point and a mark kind ({', '.join(MARKS)}), like: {EXAMPLES['at']}")
        plan.ats.append((x, y, rest[1].lower(), _text(n, rest[2:], "a mark", EXAMPLES["at"])))


# --- the plan, worked out -------------------------------------------------------------------------
N4 = ((0, -1), (1, 0), (0, 1), (-1, 0))
N8 = N4 + ((1, -1), (1, 1), (-1, 1), (-1, -1))


def zones(plan: Plan) -> list[list[str | None]]:
    """The zone character of every floor-like tile. A mark or fixture stands in the zone most of its
    neighbours are in; a wall, door or outside tile is in none. Worked out in rings outward from the zoned
    floor, each tile once, so a map made all of marks costs no more than any other."""
    W, H = plan.width, plan.height
    zone = [[plan.char(x, y) if plan.kind(x, y) == "zone" else None for x in range(W)] for y in range(H)]
    todo = {(x, y) for y in range(H) for x in range(W) if plan.kind(x, y) in ("mark", "fixture")}

    def near(x, y):
        return [(x + dx, y + dy) for dx, dy in N8 if (x + dx, y + dy) in todo]

    ring = {(x, y) for x, y in todo if any(0 <= x + dx < W and 0 <= y + dy < H and zone[y + dy][x + dx] for dx, dy in N8)}
    while ring:
        decided = {}
        for x, y in sorted(ring):
            _tick()
            for around in (N4, N8):
                seen = [zone[y + dy][x + dx] for dx, dy in around if 0 <= x + dx < W and 0 <= y + dy < H and zone[y + dy][x + dx]]
                if seen:
                    decided[(x, y)] = max(sorted(set(seen)), key=seen.count)
                    break
        for (x, y), z in decided.items():
            zone[y][x] = z
        todo -= set(decided)
        ring = {t for x, y in decided for t in near(x, y)}
    for x, y in todo:
        zone[y][x] = ""
    return zone


def regions(plan: Plan, zone) -> tuple[list[list[int]], list[int]]:
    """Each floor tile's region (4-connected tiles of one zone; walls and doors divide them) and each
    region's area in tiles."""
    W, H = plan.width, plan.height
    rid = [[-1] * W for _ in range(H)]
    areas = []
    for sy in range(H):
        for sx in range(W):
            if zone[sy][sx] is None or rid[sy][sx] >= 0:
                continue
            r, stack = len(areas), [(sx, sy)]
            rid[sy][sx] = r
            count = 0
            while stack:
                _tick()
                x, y = stack.pop()
                count += 1
                for dx, dy in N4:
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < W and 0 <= ny < H and rid[ny][nx] < 0 and zone[ny][nx] == zone[sy][sx]:
                        rid[ny][nx] = r
                        stack.append((nx, ny))
            areas.append(count)
    return rid, areas


class Items:
    """The display list: geometry in metres (x right, y down, tile x,y covers x..x+1, y..y+1), each item
    on a layer (what DXF groups it by) with a style (how the sheet draws it)."""
    def __init__(self):
        self.items: list[dict] = []

    @staticmethod
    def _p(p) -> list:
        return [round(p[0], 3), round(p[1], 3)]

    def add(self, kind: str, layer: str, style: str, **data) -> None:
        self.items.append({"k": kind, "l": layer, "s": style, **data})

    def rect(self, layer, style, x0, y0, x1, y1, **data):
        if x1 - x0 > 1e-6 and y1 - y0 > 1e-6:
            self.add("rect", layer, style, x=round(x0, 3), y=round(y0, 3), w=round(x1 - x0, 3), h=round(y1 - y0, 3), **data)

    def seg(self, layer, style, a, b):
        if math.dist(a, b) > 1e-6:
            self.add("seg", layer, style, a=self._p(a), b=self._p(b))

    def poly(self, layer, style, pts, closed=False, **data):
        self.add("poly", layer, style, p=[self._p(p) for p in pts], z=closed, **data)

    def text(self, layer, style, x, y, text, **data):
        self.add("text", layer, style, x=round(x, 3), y=round(y, 3), t=text, **data)


def _coord(k: int, a: float) -> float:
    """The position of sub-grid line k: each tile is cut in three bands, a, 1 - 2a and a wide."""
    return k // 3 + (0.0, a, 1 - a)[k % 3]


def walls(plan: Plan, out: Items) -> None:
    """Wall tiles as a filled body with a merged outline. A wall is plan.wall thick, centred in its tiles,
    and runs on into the next wall or door tile, so thin walls meet at clean joints and stop at door jambs."""
    W, H = plan.width, plan.height
    a = max(0.0, (1 - plan.wall) / 2)
    wall = lambda x, y: plan.kind(x, y) == "wall"
    joins = lambda x, y: plan.kind(x, y) in ("wall", "door")
    filled = set()
    for y in range(H):
        for x in range(W):
            _tick()
            if not wall(x, y):
                continue
            n, e, s, w = (joins(x + dx, y + dy) for dx, dy in N4)
            cells = {(1, 1)} | {c for c, on in (((1, 0), n), ((2, 1), e), ((1, 2), s), ((0, 1), w)) if on}
            for (i, j), (p, q, dx, dy) in (((0, 0), (n, w, -1, -1)), ((2, 0), (n, e, 1, -1)), ((2, 2), (s, e, 1, 1)), ((0, 2), (s, w, -1, 1))):
                if p and q and wall(x + dx, y + dy):
                    cells.add((i, j))
            filled |= {(3 * x + i, 3 * y + j) for i, j in cells}
    # the body: runs along each band of the sub-grid, then runs of equal width stacked
    runs: dict = {}
    for gy in range(3 * H):
        gx = 0
        while gx < 3 * W:
            _tick()
            if (gx, gy) not in filled:
                gx += 1
                continue
            start = gx
            while (gx, gy) in filled:
                gx += 1
            x0, x1, y0, y1 = _coord(start, a), _coord(gx, a), _coord(gy, a), _coord(gy + 1, a)
            if x1 - x0 < 1e-9 or y1 - y0 < 1e-9:
                continue
            prev = runs.get((x0, x1))
            if prev and abs(prev[3] - y0) < 1e-9:
                prev[3] = y1
            else:
                if prev:
                    out.rect("WALL", "wall", *prev)
                runs[(x0, x1)] = [x0, y0, x1, y1]
    for r in runs.values():
        out.rect("WALL", "wall", *r)
    # the outline: every side of a filled cell that faces an empty one, joined along each line
    lines: dict = {}
    for gx, gy in filled:
        _tick()
        for dx, dy in N4:
            if (gx + dx, gy + dy) in filled:
                continue
            if dy:
                k = gy + (dy > 0)
                lines.setdefault(("h", k), []).append(gx)
            else:
                k = gx + (dx > 0)
                lines.setdefault(("v", k), []).append(gy)
    for (o, k), cells in sorted(lines.items()):
        cells = sorted(set(cells))
        i = 0
        while i < len(cells):
            j = i
            while j + 1 < len(cells) and cells[j + 1] == cells[j] + 1:
                j += 1
            lo, hi, at = _coord(cells[i], a), _coord(cells[j] + 1, a), _coord(k, a)
            if hi - lo > 1e-9:
                out.seg("WALL", "wall-edge", (lo, at) if o == "h" else (at, lo), (hi, at) if o == "h" else (at, hi))
            i = j + 1


def _runs(plan: Plan, test) -> list[tuple]:
    """Rectangles (x0, y0, x1, y1) covering the tiles where test(x, y) gives the same truthy value: runs
    along each row, stacked when the row below has the same run."""
    open_: dict = {}
    done = []
    for y in range(plan.height + 1):
        row = {}
        x = 0
        while y < plan.height and x < plan.width:
            _tick()
            v = test(x, y)
            if not v:
                x += 1
                continue
            s = x
            while x < plan.width and test(x, y) == v:
                x += 1
            row[(s, x, v)] = True
        for k in list(open_):
            if k not in row:
                done.append(open_.pop(k))
        for (s, e, v) in row:
            if (s, e, v) in open_:
                open_[(s, e, v)][3] = y + 1
            else:
                open_[(s, e, v)] = [s, y, e, y + 1, v]
    return [tuple(r) for r in done]


def doors(plan: Plan, rid, areas, out: Items) -> None:
    a = max(0.0, (1 - plan.wall) / 2)
    walled = lambda x, y: plan.kind(x, y) in ("wall", "door")
    for y in range(plan.height):
        for x in range(plan.width):
            _tick()
            if plan.kind(x, y) != "door":
                continue
            key = plan.keys[plan.char(x, y)]
            horizontal = walled(x - 1, y) and walled(x + 1, y)
            vertical = walled(x, y - 1) and walled(x, y + 1)
            if vertical and not horizontal:
                A, C = (0, 1), (1, 0)
            else:
                A, C = (1, 0), (0, 1)

            def P(u, v):
                return (x + A[0] * u + C[0] * v, y + A[1] * u + C[1] * v)

            def side(s):
                tx, ty = x + C[0] * s, y + C[1] * s
                return areas[rid[ty][tx]] if 0 <= tx < plan.width and 0 <= ty < plan.height and rid[ty][tx] >= 0 else None

            before, after = side(-1), side(1)
            s = -1 if (after is None and before is not None) or (before is not None and after is not None and before < after) else 1
            face = 1 - a if s > 0 else a
            if key.door == "swing":
                _leaf(out, P, 0, 1, face, s)
            elif key.door == "double":
                _leaf(out, P, 0, 0.5, face, s)
                _leaf(out, P, 1, -0.5, face, s)
            elif key.door == "slide":
                t = min(0.1, plan.wall * 0.4)
                pocket = 1 if walled(x + A[0], y + A[1]) else -1
                out.poly("DOOR", "door-leaf", [P(0, .5 - t / 2), P(1, .5 - t / 2), P(1, .5 + t / 2), P(0, .5 + t / 2)], True)
                shift = 0.85 * pocket
                out.poly("DOOR", "door-ghost", [P(shift, .5 - t / 2), P(1 + shift, .5 - t / 2), P(1 + shift, .5 + t / 2), P(shift, .5 + t / 2)], True)
                out.seg("DOOR", "door-track", P(min(0, shift) - 0.05, 0.5), P(max(1, 1 + shift) + 0.05, 0.5))
            if key.lock:
                other = a if s > 0 else 1 - a
                tx, ty = P(0.5, other - s * 0.42)
                out.text("DOOR", "lock", tx, ty, LOCK_TAGS[key.lock])


def _leaf(out: Items, P, hinge: float, length: float, face: float, s: int) -> None:
    """A door leaf drawn open, square to the wall, and the arc its end sweeps back to the jamb."""
    r = abs(length)
    centre = P(hinge, face)
    out.seg("DOOR", "door-leaf", centre, P(hinge, face + s * r))
    arc = [P(hinge + length * math.sin(math.radians(t)), face + s * r * math.cos(math.radians(t))) for t in range(0, 91, 6)]
    out.poly("DOOR", "door-arc", arc, arc=[round(centre[0], 3), round(centre[1], 3), r])


def _blocked(plan: Plan, cover: set):
    """What hides the player: walls, closed doors (a sliding or locked door is drawn shut) and cover. A desk
    or a solid mark stops walking, not seeing, as in the game's clear_line."""
    def blocked(x, y):
        if not (0 <= x < plan.width and 0 <= y < plan.height):
            return True
        k = plan.kind(x, y)
        if k == "wall" or (x, y) in cover:
            return True
        if k == "door":
            key = plan.keys[plan.char(x, y)]
            return key.door == "slide" or bool(key.lock)
        return False
    return blocked


def _cast(ox: float, oy: float, dx: float, dy: float, reach: float, blocked) -> float:
    """How far a ray from (ox, oy) along the unit (dx, dy) goes before a blocked tile, up to reach. Steps
    tile by tile (Amanatides and Woo), so the cost is the tiles crossed."""
    tx, ty = math.floor(ox), math.floor(oy)
    sx, sy = (1 if dx > 0 else -1), (1 if dy > 0 else -1)
    nx = ((tx + (dx > 0)) - ox) / dx if dx else math.inf
    ny = ((ty + (dy > 0)) - oy) / dy if dy else math.inf
    ddx, ddy = (abs(1 / dx) if dx else math.inf), (abs(1 / dy) if dy else math.inf)
    for _ in range(int(2 * reach) + 4):
        if nx < ny:
            t, nx, tx = nx, nx + ddx, tx + sx
        else:
            t, ny, ty = ny, ny + ddy, ty + sy
        if t >= reach:
            return reach
        if blocked(tx, ty):
            return t
    return reach


def sight(plan: Plan, x: int, y: int, facing: float, reach: float, fov: float, blocked) -> list:
    """The part of a cone of vision that walls do not hide, as a polygon from the eye."""
    ox, oy = x + 0.5, y + 0.5
    n = max(12, min(180, int(fov / 1.5)))
    pts = [] if fov >= 360 else [(ox, oy)]
    for i in range(n + 1):
        _tick()
        t = math.radians(facing - fov / 2 + fov * i / n)
        dx, dy = math.sin(t), -math.cos(t)
        d = _cast(ox, oy, dx, dy, reach, lambda tx, ty: (tx, ty) != (x, y) and blocked(tx, ty))
        pts.append((ox + dx * d, oy + dy * d))
    return pts


def _dimension(out: Items, a, b, off: float, layer="DIMS") -> None:
    """A dimension line offset off metres from a to b (to the left of a -> b), with extension lines,
    architectural ticks and the length."""
    d = ((b[0] - a[0]) / math.dist(a, b), (b[1] - a[1]) / math.dist(a, b))
    nrm = (d[1], -d[0])
    sign = 1 if off >= 0 else -1
    at = lambda p, k: (p[0] + nrm[0] * k, p[1] + nrm[1] * k)
    for p in (a, b):
        out.seg(layer, "dim", at(p, 0.15 * sign), at(p, off + 0.25 * sign))
        q = at(p, off)
        out.seg(layer, "dim-tick", (q[0] - (d[0] - nrm[0]) * 0.18, q[1] - (d[1] - nrm[1]) * 0.18),
                (q[0] + (d[0] - nrm[0]) * 0.18, q[1] + (d[1] - nrm[1]) * 0.18))
    out.seg(layer, "dim", at(a, off), at(b, off))
    angle = math.degrees(math.atan2(d[1], d[0]))
    if angle > 90 or angle <= -90:
        angle -= 180 if angle > 0 else -180
    mid = at(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), off + 0.28 * sign)
    length = math.dist(a, b)
    out.text(layer, "dim-text", mid[0], mid[1], f"{length:g} m" if length == int(length) else f"{length:.2f} m", r=round(angle, 2))


# --- actions: actors, events and the timeline --------------------------------------------------------
# An actor walks a route at a speed, waits, turns, and (a guard or a camera) sees through a cone. The whole
# scene is a loop of plan.period seconds. timeline() turns it into keyframes, (t, x, y, heading) with straight
# lines between them, so the same source always gives the same motion, and the page only interpolates. It
# also works out, by sampling, when a guard's cone holds the player with nothing in between: the design
# question a moving plan answers.
ACTOR_KINDS = {     # kind -> (speed m/s, field of view, reach m, colour, symbol)
    "guard": (1.4, 90.0, 8.0, 6, "disc"), "camera": (0.0, 60.0, 10.0, 6, "triangle"),
    "player": (2.0, 0.0, 0.0, 3, "circle"), "npc": (1.0, 0.0, 0.0, 5, "circle"),
}
TURN_RATE = 270.0       # degrees a second
MAX_PERIOD = 600.0      # seconds
SAMPLE = 0.1            # seconds between looks when working out who sees whom
MAX_SAMPLES = 3000      # looks in one scene: past 300 s they are further apart


@dataclass
class Actor:
    name: str
    kind: str
    line: int
    speed: float
    fov: float
    reach: float
    start: float = 0.0
    steps: list = field(default_factory=list)      # ("go", (x, y)) | ("wait", s) | ("turn", degrees)
    loop: bool = False


def _steps(n: int, words: list[str], plan: Plan) -> tuple[list, bool]:
    """route tokens: points, "wait S", "turn DIR", and "loop" at the end."""
    loop = bool(words) and words[-1].lower() == "loop"
    words = words[:-1] if loop else words
    steps, i = [], 0
    while i < len(words):
        w = words[i].lower()
        if w in ("wait", "turn"):
            if i + 1 >= len(words):
                raise PlanError(n, f"{w} needs a value after it, like: wait 3, turn w")
            steps.append(("wait", _number(n, words[i + 1], "a wait", 0, MAX_PERIOD)) if w == "wait" else ("turn", _angle(n, words[i + 1], "a turn")))
            i += 2
            continue
        steps.append(("go", _point(n, words[i], plan)))
        i += 1
    if not any(s[0] == "go" for s in steps):
        raise PlanError(n, "a route needs at least one point")
    if len(steps) > CAPS["point"]:
        raise PlanError(n, f"at most {CAPS['point']} steps in a route")
    return steps, loop


def _actor(n: int, rest: list[str], plan: Plan) -> None:
    if len(plan.actors) >= CAPS["actor"]:
        raise PlanError(n, f"at most {CAPS['actor']} actors in one blueprint")
    if not rest or POINT.match(rest[0]) or rest[0].lower() in ("route", "path", "speed", "fov", "range", "start"):
        raise PlanError(n, f"an actor needs a name first, like: {EXAMPLES['actor']}")
    name, words = rest[0], rest[1:]
    if not re.fullmatch(r"[\w-]{1,24}", name):
        raise PlanError(n, "an actor's name is one word, letters, digits, - or _")
    if any(a.name == name for a in plan.actors):
        raise PlanError(n, f'there is already an actor called "{name}"')
    if words and words[0].lower() in ACTOR_KINDS:
        kind = words.pop(0).lower()
    else:       # unsaid, the name decides: "player", "player2" and "camera" are what they say; anyone else is a guard
        kind = next((k for k in ACTOR_KINDS if name.lower().startswith(k)), "guard")
    speed, fov, reach, _, _ = ACTOR_KINDS[kind]
    a = Actor(name, kind, n, speed, fov, reach)
    while words and words[0].lower() not in ("route", "path"):
        opt = words.pop(0).lower()
        if not words:
            raise PlanError(n, f"{opt} needs a value, like: {EXAMPLES['actor']}")
        v = words.pop(0)
        if opt == "speed":
            a.speed = _number(n, v, "speed (m/s)", 0.1, 12)
        elif opt == "fov":
            a.fov = _number(n, v, "the field of view", 1, 360)
        elif opt == "range":
            a.reach = _number(n, v, "the range", 0.5, SIGHT_RANGE)
        elif opt == "start":
            a.start = _number(n, v, "the start", 0, MAX_PERIOD)
        else:
            raise PlanError(n, f'"{opt}" is not an actor option; they are speed, fov, range, start, then route')
    if not words:
        raise PlanError(n, f"an actor needs a route, like: {EXAMPLES['actor']}")
    a.steps, a.loop = _steps(n, words[1:], plan)
    _legs(n, name, a.steps, a.loop, plan)
    if kind == "camera" and any(s[0] == "go" for s in a.steps[1:]) and len({s[1] for s in a.steps if s[0] == "go"}) > 1:
        raise PlanError(n, "a camera stays on one point; give it turns and waits")
    plan.actors.append(a)


def _event(n: int, rest: list[str], plan: Plan) -> None:
    if len(plan.events) >= CAPS["event"]:
        raise PlanError(n, f"at most {CAPS['event']} events in one blueprint")
    if len(rest) < 3:
        raise PlanError(n, f"an event is a time and what happens, like: {EXAMPLES['event']}")
    t = _number(n, rest[0].rstrip("s"), "the time (seconds)", 0, MAX_PERIOD)
    what = rest[1].lower()
    if what == "door":
        if len(rest) < 4 or rest[3].lower() not in ("open", "close"):
            raise PlanError(n, "a door event is: event 12 door K open (or close); K is the door's map character or x,y")
        tiles = _door_tiles(n, rest[2], plan)
        plan.events.append((t, "door", tiles, rest[3].lower() == "open", n))
    else:
        if not any(a.name == rest[1] for a in plan.actors):
            raise PlanError(n, f'"{rest[1]}" is not an actor (or say door); the actors are: '
                               f"{', '.join(a.name for a in plan.actors) or 'none'}")
        if rest[2].lower() not in ("route", "path"):
            raise PlanError(n, "an actor event gives a new route: event 12 guard2 route 22,8 26,7")
        steps, loop = _steps(n, rest[3:], plan)
        _legs(n, rest[1], steps, loop, plan)
        plan.events.append((t, "actor", rest[1], (steps, loop), n))


def _legs(n: int, name: str, steps: list, loop: bool, plan: Plan) -> None:
    """Refuse a route with a leg through a wall, naming the tile (the walk checks again from wherever an
    event finds the actor)."""
    points = [v for k, v in steps if k == "go"]
    for a, b in zip(points, points[1:] + (points[:1] if loop else [])):
        wall = _through_wall(plan, a, b)
        if wall:
            raise PlanError(n, f"{name}'s route from {a[0]},{a[1]} to {b[0]},{b[1]} goes through the wall at {wall[0]},{wall[1]}")


def _door_tiles(n: int, word: str, plan: Plan) -> list:
    if POINT.match(word):
        x, y = _point(n, word, plan)
        if plan.kind(x, y) != "door":
            raise PlanError(n, f"{x},{y} is not a door")
        return [(x, y)]
    if len(word) == 1 and word in plan.keys and plan.keys[word].kind == "door":
        found = plan.__dict__.setdefault("_door_tiles", {})       # each door's tiles found once, however many events
        if word not in found:
            found[word] = [(x, y) for y, row in enumerate(plan.rows) for x, c in enumerate(row) if c == word]
        if found[word]:
            return found[word]
    raise PlanError(n, f'"{word}" is not a door on the map; name it by its character or its x,y')


def _compass(dx: float, dy: float) -> float:
    return math.degrees(math.atan2(dx, -dy)) % 360


def _turn(h0: float, h1: float) -> float:
    return abs((h1 - h0 + 540) % 360 - 180)


def _through_wall(plan: Plan, a, b):
    """The first wall tile on the straight walk from tile a's centre to tile b's, or None. Steps tile by
    tile along the line, as the sight rays do."""
    ox, oy = a[0] + .5, a[1] + .5
    dx, dy = b[0] - a[0], b[1] - a[1]
    d = math.hypot(dx, dy)
    if d < 1e-9:
        return None
    W, H = plan.width, plan.height
    walls = plan.__dict__.get("_walls")
    if walls is None:               # the walls as one flat grid, made once per plan
        walls = plan.__dict__["_walls"] = bytes(1 if plan.kind(x, y) == "wall" else 0 for y in range(H) for x in range(W))
    dx, dy = dx / d, dy / d
    tx, ty = a
    sx, sy = (1 if dx > 0 else -1), (1 if dy > 0 else -1)
    nx = ((tx + (dx > 0)) - ox) / dx if dx else math.inf
    ny = ((ty + (dy > 0)) - oy) / dy if dy else math.inf
    ddx, ddy = (abs(1 / dx) if dx else math.inf), (abs(1 / dy) if dy else math.inf)
    while True:
        _tick()
        if nx < ny:
            t, nx, tx = nx, nx + ddx, tx + sx
        else:
            t, ny, ty = ny, ny + ddy, ty + sy
        if t >= d - 1e-9:
            return None
        if 0 <= tx < W and 0 <= ty < H and walls[ty * W + tx]:
            return tx, ty


def _walk(actor: Actor, plan: Plan, steps, loop, t: float, pos, heading, until: float, line: int,
          room: list, face: float | None = None, pad: float = 0.0) -> list:
    """Keyframes for steps from (t, pos, heading), the steps run once, or again and again up to until when
    loop. pos is a tile centre or anywhere (an event's actor may be between tiles). room is [keyframes left
    in the plan's budget], shared by every walk. With face, each round of a loop ends back at the first
    point facing that way and then stands pad seconds, so every round is the same length."""
    keys = [(t, pos[0], pos[1], heading)]
    first_go = next(s[1] for s in steps if s[0] == "go")

    def add(key):
        keys.append(key)
        room[0] -= 1
        if room[0] < 0:
            raise PlanError(line, f"the actors' timelines have over {MAX_KEYS} moves between them; make the loops "
                                  f"longer (fewer, longer waits) or the timeline shorter")
        _tick()

    def go(target):
        nonlocal t, pos, heading
        tx, ty = target[0] + .5, target[1] + .5
        d = math.dist(pos, (tx, ty))
        if d < 1e-9:
            return
        if actor.speed <= 0:
            raise PlanError(line, f"{actor.name} is a {actor.kind}, which does not move; give it one point, turns and waits")
        h = _compass(tx - pos[0], ty - pos[1])
        if _turn(heading, h) > 0.5:
            t += _turn(heading, h) / TURN_RATE
            add((t, pos[0], pos[1], h))
        heading, t, pos = h, t + d / actor.speed, (tx, ty)
        add((t, tx, ty, h))

    def turn(to):
        nonlocal t, heading
        if _turn(heading, to) > 0.5:
            t += _turn(heading, to) / TURN_RATE
            heading = to
            add((t, pos[0], pos[1], heading))

    prev = (math.floor(pos[0]), math.floor(pos[1]))
    while True:
        round_start = t
        for kind, value in steps:
            if kind == "go":
                wall = _through_wall(plan, prev, value)
                if wall:
                    raise PlanError(line, f"{actor.name}'s route from {prev[0]},{prev[1]} to {value[0]},{value[1]} "
                                          f"goes through the wall at {wall[0]},{wall[1]}")
                go(value)
                prev = value
            elif kind == "wait":
                t += value
                add((t, pos[0], pos[1], heading))
            else:
                turn(value)
        if not loop:
            break
        if (math.floor(pos[0]), math.floor(pos[1])) != first_go:
            go(first_go)
        prev = first_go
        if face is not None:
            turn(face)
            if pad > 1e-9:
                t += pad
                add((t, pos[0], pos[1], heading))
        if t - round_start < 1e-6 or t >= until:
            break               # a loop that takes no time is standing still
    return keys


def _cut(keys: list, t: float) -> tuple[list, tuple, float]:
    """keys up to time t, and where and facing which way the actor is then."""
    x, y, h = position(keys, t)
    kept = [k for k in keys if k[0] < t]
    return kept + [(t, x, y, h)], (x, y), h


def position(keys: list, t: float) -> tuple[float, float, float]:
    """(x, y, heading) at time t: straight lines between keyframes, the heading turning the short way;
    before the first keyframe the actor is at it, after the last it stays."""
    if t <= keys[0][0]:
        return keys[0][1:]
    if t >= keys[-1][0]:
        return keys[-1][1:]
    lo, hi = 0, len(keys) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if keys[mid][0] <= t:
            lo = mid
        else:
            hi = mid
    return _between(keys[lo], keys[hi], t)


def _between(k0, k1, t: float) -> tuple[float, float, float]:
    t0, x0, y0, h0 = k0
    t1, x1, y1, h1 = k1
    f = (t - t0) / (t1 - t0) if t1 > t0 else 1.0
    dh = (h1 - h0 + 540) % 360 - 180
    return x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, (h0 + dh * f) % 360


def _sampled(keys: list, n: int, step: float = SAMPLE):
    """position(keys, i * step) for i in 0..n, walking the keyframes once instead of searching each time."""
    j, last = 0, len(keys) - 1
    for i in range(n + 1):
        t = i * step
        if t <= keys[0][0]:
            yield keys[0][1:]
            continue
        while j < last and keys[j + 1][0] <= t:
            j += 1
        yield keys[j][1:] if j == last else _between(keys[j], keys[j + 1], t)


def door_states(plan: Plan) -> dict:
    """Each door tile: (closed at the start, [(t, open), ...] in time order)."""
    out = {}
    for y in range(plan.height):
        for x in range(plan.width):
            if plan.kind(x, y) == "door":
                key = plan.keys[plan.char(x, y)]
                out[(x, y)] = (key.door == "slide" or bool(key.lock), [])
    for t, kind, what, value, _ in sorted(plan.events, key=lambda e: (e[0], e[4])):
        if kind == "door":
            for tile in what:
                out[tile][1].append((t, value))
    return out


def is_open(state, t: float) -> bool:
    closed, changes = state
    open_ = not closed
    for when, value in changes:
        if when <= t:
            open_ = value
    return open_


LOOP_STRETCH = 1.05         # a loop may stand up to 5% longer at its first point (plus LOOP_SLACK s) to line up
LOOP_SLACK = 0.25


def _period(plan: Plan, ends: list, cycles: dict) -> tuple[float, dict, bool]:
    """The scene's length, the pause each loop that runs to the end takes at its first point, and whether
    every such loop comes round exactly as the scene does (seamless). cycles: name -> (start, round time).
    Unsaid, the length is the shortest one, from what the routes need up to MAX_PERIOD, at which every loop
    fits a whole number of rounds when each may stand a little longer at its start. Said, it is kept, and
    the loops are fitted to it if they can be."""
    def fit(P):
        pads = {}
        for name, (start, c) in cycles.items():
            k = math.floor((P - start) / c + 1e-9)
            if k < 1 or (P - start) / k > c * LOOP_STRETCH + LOOP_SLACK:
                return None
            pads[name] = (P - start) / k - c
        return pads

    if plan.period:
        pads = fit(plan.period)
        return plan.period, pads or {}, pads is not None
    least = math.ceil(max(4.0, max(ends)) * 10 - 1e-6) / 10
    if cycles:
        for i in range(int(round(least * 10)), int(MAX_PERIOD * 10) + 1):
            _tick()
            pads = fit(i / 10)
            if pads is not None:
                return i / 10, pads, True
        return min(least, MAX_PERIOD), {}, False
    return min(least, MAX_PERIOD), {}, True


def timeline(plan: Plan) -> dict | None:
    """The plan's motion: the loop's length, every actor's keyframes over it, the doors over time, when a
    guard or camera sees the player, and whether the loops line up at the wrap. None when the plan has no
    actors."""
    if not plan.actors:
        return None
    room = [MAX_KEYS]
    ends = [e[0] + 2 for e in plan.events]
    cycles = {}
    rerouted = {e[2] for e in plan.events if e[1] == "actor"}
    for a in plan.actors:
        first = next(s[1] for s in a.steps if s[0] == "go")
        start = (first[0] + .5, first[1] + .5)
        h0 = _initial_heading(a, start)
        once = _walk(a, plan, a.steps, False, a.start, start, h0, 0, a.line, [MAX_KEYS])
        ends.append(once[-1][0] + (0 if a.loop else 1))
        if a.loop:
            # once round, back to the start and facing the way it set off is the loop's length
            back = _walk(a, plan, a.steps, True, a.start, start, h0, 0, a.line, [MAX_KEYS], face=h0)
            ends.append(back[-1][0])
            if back[-1][0] - a.start > 1e-6 and a.name not in rerouted:
                cycles[a.name] = (a.start, back[-1][0] - a.start)
    period, pads, seamless = _period(plan, ends, cycles)
    for t, kind, what, value, line in plan.events:
        if t >= period:
            raise PlanError(line, f"this event is at {t:g} s, after the timeline ends at {period:g} s; "
                                  f"make the timeline longer or the event earlier")
    actors = {}
    for a in plan.actors:
        first = next(s[1] for s in a.steps if s[0] == "go")
        start = (first[0] + .5, first[1] + .5)
        h0 = _initial_heading(a, start)
        actors[a.name] = _walk(a, plan, a.steps, a.loop, a.start, start, h0, period, a.line, room,
                               face=h0 if a.loop else None, pad=pads.get(a.name, 0.0))
    for t, kind, name, value, line in sorted(plan.events, key=lambda e: (e[0], e[4])):
        if kind != "actor":
            continue
        a = next(x for x in plan.actors if x.name == name)
        kept, pos, h = _cut(actors[name], t)
        steps, loop = value
        actors[name] = kept[:-1] + _walk(a, plan, steps, loop, t, pos, h, period, line, room)
    doors = door_states(plan)
    return {"period": period, "actors": actors, "doors": doors, "seamless": seamless,
            "seen": seen(plan, actors, doors, period)}


def _initial_heading(a: Actor, start) -> float:
    for kind, value in a.steps:
        if kind == "turn":
            return value
        if kind == "go" and (value[0] + .5, value[1] + .5) != start:
            return _compass(value[0] + .5 - start[0], value[1] + .5 - start[1])
    return 0.0


def _sight_grids(plan: Plan, doors: dict, cover: set) -> list:
    """What blocks sight, as one flat grid per stretch of time in which no door changes:
    [(from t, bytearray of width * height, 1 = blocked)]. Walls and cover always block; a door blocks
    while it is shut. Built from the door events in order, each a copy of the last with its tiles set."""
    W = plan.width
    base = bytearray(W * plan.height)
    for y in range(plan.height):
        row = plan.rows[y]
        for x in range(W):
            if plan.keys.get(row[x], None) is not None and plan.keys[row[x]].kind == "wall":
                base[y * W + x] = 1
    for x, y in cover:
        base[y * W + x] = 1
    for (x, y), state in doors.items():
        if state[0]:
            base[y * W + x] = 1
    grids = [(0.0, base)]
    events = sorted((e for e in plan.events if e[1] == "door"), key=lambda e: (e[0], e[4]))
    for t, _, tiles, opened, _ in events:
        _tick()
        if grids[-1][0] != t:
            grids.append((t, bytearray(grids[-1][1])))
        g = grids[-1][1]
        for x, y in tiles:
            g[y * W + x] = 0 if opened and (x, y) not in cover else 1
    return grids


def seen(plan: Plan, actors: dict, doors: dict, period: float) -> list:
    """The intervals in which a guard's or camera's cone holds a player with no wall, cover or closed door
    between them, looked at every SAMPLE seconds (MAX_SAMPLES looks at most, so further apart past 300 s):
    [{"by", "who", "from", "to"}]. Bounded three ways: at most
    MAX_PAIRS guard-player pairs (checked when the plan is read), at most SEEN_BUDGET ray steps in all, and
    the deadline. A pair where neither has moved and no door has changed since the last look is not cast again."""
    watchers = [a for a in plan.actors if a.kind in ("guard", "camera") and a.fov > 0]
    players = [a for a in plan.actors if a.kind == "player"]
    if not watchers or not players:
        return []
    cover = plan.cover_tiles
    grids = _sight_grids(plan, doors, cover)
    step = max(SAMPLE, period / MAX_SAMPLES)
    n = int(round(period / step))
    where = {a.name: list(_sampled(actors[a.name], n, step)) for a in watchers + players}
    W, H = plan.width, plan.height
    budget = [SEEN_BUDGET]
    out = []
    pairs = [(w, p) for w in watchers for p in players]
    runs = {(w.name, p.name): None for w, p in pairs}
    last = {}
    gi = 0
    for i in range(n + 1):
        _tick()
        t = i * step
        while gi + 1 < len(grids) and grids[gi + 1][0] <= t + 1e-9:
            gi += 1
        grid = grids[gi][1]
        for w, p in pairs:
            wx, wy, h = where[w.name][i]
            px, py, _ = where[p.name][i]
            state = (wx, wy, h, px, py, gi)
            prev = last.get((w.name, p.name))
            if prev and prev[0] == state:
                visible = prev[1]
            else:
                visible = _sees(wx, wy, h, px, py, w.fov, w.reach, grid, W, H, budget)
                last[(w.name, p.name)] = (state, visible)
            key = (w.name, p.name)
            if visible:
                runs[key] = runs[key] or [t, t]
                runs[key][1] = t
            elif runs[key]:
                out.append({"by": w.name, "who": p.name, "from": round(runs[key][0], 2), "to": round(runs[key][1], 2)})
                runs[key] = None
    for (wn, pn), run in runs.items():
        if run:
            out.append({"by": wn, "who": pn, "from": round(run[0], 2), "to": round(run[1], 2)})
    return sorted(out, key=lambda s: (s["from"], s["by"], s["who"]))


def _sees(wx, wy, h, px, py, fov, reach, grid, W, H, budget) -> bool:
    """Does an eye at (wx, wy) facing h see (px, py)? In range, in the cone, and no blocked tile on the
    straight line (the eye's own tile aside). The ray is stepped tile by tile as in _cast, on a flat grid."""
    dx, dy = px - wx, py - wy
    d = math.hypot(dx, dy)
    if d < 1e-6:
        return True
    if d > reach or _turn(h, _compass(dx, dy)) > fov / 2:
        return False
    dx, dy = dx / d, dy / d
    tx, ty = math.floor(wx), math.floor(wy)
    sx, sy = (1 if dx > 0 else -1), (1 if dy > 0 else -1)
    nx = ((tx + (dx > 0)) - wx) / dx if dx else math.inf
    ny = ((ty + (dy > 0)) - wy) / dy if dy else math.inf
    ddx, ddy = (abs(1 / dx) if dx else math.inf), (abs(1 / dy) if dy else math.inf)
    steps, clear = 0, True
    while True:
        steps += 1
        if nx < ny:
            t, nx, tx = nx, nx + ddx, tx + sx
        else:
            t, ny, ty = ny, ny + ddy, ty + sy
        if t >= d - 1e-9:
            break
        if not (0 <= tx < W and 0 <= ty < H) or grid[ty * W + tx]:
            clear = False
            break
    budget[0] -= steps
    if budget[0] < 0:
        raise FigureError(422, f"working out who sees whom took more than {SEEN_BUDGET:,} ray steps; "
                               f"use fewer guards or players, shorter ranges or a shorter timeline")
    return clear


def sees(plan: Plan, wkeys, w: Actor, pkeys, t: float, doors: dict, cover: set) -> bool:
    """Whether w, on its keyframes, sees the player on theirs at time t (one look; seen() makes many)."""
    wx, wy, h = position(wkeys, t)
    px, py, _ = position(pkeys, t)
    grids = _sight_grids(plan, doors, set(cover))
    grid = [g for start, g in grids if start <= t + 1e-9][-1]
    return _sees(wx, wy, h, px, py, w.fov, w.reach, grid, plan.width, plan.height, [SEEN_BUDGET])


def draw(plan: Plan) -> dict:
    """The display list and the sheet's furniture for a plan: what plan.json holds."""
    W, H = plan.width, plan.height
    zone = zones(plan)
    rid, areas = regions(plan, zone)
    out = Items()
    used = {c for row in plan.rows for c in row if c != " "}
    zone_keys = [k for k in plan.keys.values() if k.kind == "zone" and k.char in used]
    colours = {}
    for i, k in enumerate(zone_keys):
        colours[k.char] = k.colour or ZONE_COLOURS[i % len(ZONE_COLOURS)]

    # zones, then the grid over them
    for x0, y0, x1, y1, z in _runs(plan, lambda x, y: zone[y][x] or None):
        out.rect(f"ZONE-{_layer_name(plan.keys[z].label)}", "zone", x0, y0, x1, y1, c=colours[z], pat=plan.keys[z].pattern)
    major = 5 if max(W, H) <= 60 else 10
    for x in range(W + 1):
        out.seg("GRID", "grid-major" if x % major == 0 else "grid", (x, 0), (x, H))
    for y in range(H + 1):
        out.seg("GRID", "grid-major" if y % major == 0 else "grid", (0, y), (W, y))
    every = 1 if max(W, H) <= 40 else 5
    for x in range(0, W, every):
        out.text("GRID", "grid-label", x + 0.5, -0.55, str(x))
    for y in range(0, H, every):
        out.text("GRID", "grid-label", -0.55, y + 0.5, str(y))

    # fixtures, walls, doors
    fixture = lambda x, y: plan.char(x, y) if plan.kind(x, y) == "fixture" else None
    for x0, y0, x1, y1, c in _runs(plan, fixture):
        out.rect("FIXTURE", "fixture", x0 + 0.1, y0 + 0.1, x1 - 0.1, y1 - 0.1)
        out.text("FIXTURE", "fixture-label", (x0 + x1) / 2, (y0 + y1) / 2, plan.keys[c].label.upper(), fit=round(x1 - x0 - 0.3, 3))
    walls(plan, out)
    doors(plan, rid, areas, out)

    # rooms and notes
    for x, y, name, _ in plan.rooms:
        out.text("TEXT", "room", x + 0.5, y + 0.5, name.upper(), sub=f"{areas[rid[y][x]]} m²")
    for x, y, text in plan.labels:
        out.text("TEXT", "note", x + 0.5, y + 0.5, text)

    # the game layer: cover, sight, routes, marks
    covered = plan.cover_tiles
    for x0, y0, x1, y1, _ in _runs(plan, lambda x, y: (x, y) in covered):     # a block of cover is one box
        out.rect("GAME-COVER", "cover", x0 + 0.14, y0 + 0.14, x1 - 0.14, y1 - 0.14)
    blocked = _blocked(plan, covered)
    for x, y, facing, reach, fov in plan.sights:
        out.poly("GAME-SIGHT", "sight", sight(plan, x, y, facing, reach, fov, blocked), True)
    for pts, loop, _ in plan.patrols:
        centres = [(x + 0.5, y + 0.5) for x, y in pts]
        out.poly("GAME-PATROL", "patrol", centres + (centres[:1] if loop else []), False)
        legs = list(zip(centres, centres[1:] + (centres[:1] if loop else [])))
        for p, q in legs:
            length = math.dist(p, q)
            if length < 1e-6:
                continue
            d = ((q[0] - p[0]) / length, (q[1] - p[1]) / length)
            m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
            out.poly("GAME-PATROL", "patrol-arrow", [(m[0] + d[0] * .28, m[1] + d[1] * .28),
                                                     (m[0] - d[0] * .16 - d[1] * .2, m[1] - d[1] * .16 + d[0] * .2),
                                                     (m[0] - d[0] * .16 + d[1] * .2, m[1] - d[1] * .16 - d[0] * .2)], True)

    legend = []
    numbers: dict = {}

    def number(kind, label):
        if kind == "patrol":
            return ""
        return numbers.setdefault((kind, label), len(numbers) + 1)

    marks = [k for k in plan.keys.values() if k.kind == "mark" and k.char in used]
    for k in marks:
        number(k.mark, k.label)
    for _, _, kind, label in plan.ats:
        number(kind, label)
    for y in range(H):
        for x in range(W):
            _tick()
            if plan.kind(x, y) == "mark":
                k = plan.keys[plan.char(x, y)]
                shape, c = MARKS[k.mark]
                out.add("mark", "GAME-MARK", "mark", x=x + 0.5, y=y + 0.5, shape=shape, c=c, n=number(k.mark, k.label))
    for x, y, kind, label in plan.ats:
        shape, c = MARKS[kind]
        out.add("mark", "GAME-MARK", "mark", x=x + 0.5, y=y + 0.5, shape=shape, c=c, n=number(kind, label))

    # actors: each one's route (and any route an event gives it later), and where it starts
    for a in plan.actors:
        _, _, _, c, shape = ACTOR_KINDS[a.kind]
        routes = [(a.steps, a.loop, "route")] + [(v[0], v[1], "route-later") for t, k, name, v, _ in plan.events if k == "actor" and name == a.name]
        for steps, loop, style in routes:
            centres = [(p[0] + 0.5, p[1] + 0.5) for k, p in steps if k == "go"]
            if len(centres) >= 2:       # a later route starts wherever the actor is then, so only its own legs are drawn
                _route(out, "GAME-ACTOR", style, centres, loop, c=c)
        x, y = next(p for k, p in a.steps if k == "go")
        out.add("mark", "GAME-ACTOR", "mark", x=x + 0.5, y=y + 0.5, shape=shape, c=c, n=number("actor", a.name))

    # dimensions: the whole map along the top and down the left, then the author's
    if plan.dims:
        _dimension(out, (0, 0), (W, 0), 1.5)
        _dimension(out, (0, H), (0, 0), 1.5)
    for a, b, off in plan.dimlines:
        _dimension(out, a, b, off)

    # the key: what is on the map, in the order the legend lines gave it
    area = {}
    for row in zone:
        for z in row:
            area[z] = area.get(z, 0) + 1
    for k in zone_keys:
        legend.append({"kind": "zone", "label": k.label, "c": colours[k.char], "pat": k.pattern, "area": area.get(k.char, 0)})
    if any(plan.kind(x, y) == "wall" for y in range(H) for x in range(W)):
        thick = "full tile" if plan.wall >= 1 else f"{plan.wall:g} m"
        legend.append({"kind": "wall", "label": f"{plan.keys['#'].label if '#' in used else 'Wall'} ({thick})"})
    for k in plan.keys.values():
        if k.kind == "door" and k.char in used:
            legend.append({"kind": "door", "door": k.door, "lock": LOCK_TAGS.get(k.lock, ""), "label": k.label})
    for k in plan.keys.values():
        if k.kind == "fixture" and k.char in used:
            legend.append({"kind": "fixture", "label": k.label})
    seen = set()
    for kind, label in [(k.mark, k.label) for k in marks] + [(a[2], a[3]) for a in plan.ats]:
        if (kind, label) in seen:
            continue
        seen.add((kind, label))
        shape, c = MARKS[kind]
        legend.append({"kind": "mark", "shape": shape, "c": c, "n": number(kind, label), "label": label})
    if plan.cover:
        legend.append({"kind": "cover", "label": "Cover"})
    for pts, loop, name in plan.patrols:
        legend.append({"kind": "patrol", "label": f"Patrol{' ' + name if name else ''} ({'loop' if loop else 'there and back'})"})
    if plan.sights:
        legend.append({"kind": "sight", "label": "Sight cone (walls block it)"})
    for a in plan.actors:
        _, _, _, c, shape = ACTOR_KINDS[a.kind]
        moves = f"{a.speed:g} m/s" if a.kind != "camera" else "fixed"
        sees = f", sees {a.fov:g}° to {a.reach:g} m" if a.kind in ("guard", "camera") else ""
        legend.append({"kind": "mark", "shape": shape, "c": c, "n": number("actor", a.name),
                       "label": f"{a.name}: {a.kind}, {moves}{sees}{', loops' if a.loop else ''}"})
    for t, k, what, value, _ in sorted(plan.events, key=lambda e: (e[0], e[4])):
        if k == "door":
            name = plan.keys[plan.char(*what[0])].label
            legend.append({"kind": "event", "label": f"{t:g} s: {name} {'opens' if value else 'closes'}"})
        else:
            legend.append({"kind": "event", "label": f"{t:g} s: {what} takes a new route"})

    # how much room the drawing needs beyond the map
    pts = [(0, 0), (W, H), (-2.6 if plan.dims else -1.2, -2.6 if plan.dims else -1.2), (W + 0.6, H + 0.6)]
    for it in out.items:
        if it["k"] == "seg":
            pts += [it["a"], it["b"]]
        elif it["k"] == "poly":
            pts += it["p"]
        elif it["k"] in ("text", "mark"):
            pts += [(it["x"] - 0.6, it["y"] - 0.6), (it["x"] + 0.6, it["y"] + 0.6)]
    x0, y0 = min(p[0] for p in pts) - 0.3, min(p[1] for p in pts) - 0.3
    x1, y1 = max(p[0] for p in pts) + 0.3, max(p[1] for p in pts) + 0.3
    fields = [("GRID", "1 tile = 1 m"), ("SIZE", f"{W} × {H} m")]
    fields += [(name.upper(), plan.fields[name]) for name in FIELDS if name in plan.fields]
    return {
        "title": plan.title, "subtitle": plan.subtitle, "fields": [list(f) for f in fields],
        "north": plan.north, "width": W, "height": H, "wall": plan.wall,
        "view": [round(v, 3) for v in (x0, y0, x1, y1)],
        "unit": round(max(9.0, min(22.0, 560 / (x1 - x0))), 3),
        "items": out.items, "legend": legend,
    }


def _route(out: Items, layer: str, style: str, centres: list, loop: bool, **data) -> None:
    """A route through tile centres, with an arrow halfway along each leg."""
    out.poly(layer, style, centres + (centres[:1] if loop else []), False, **data)
    for p, q in zip(centres, centres[1:] + (centres[:1] if loop else [])):
        length = math.dist(p, q)
        if length < 1e-6:
            continue
        d = ((q[0] - p[0]) / length, (q[1] - p[1]) / length)
        m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
        out.poly(layer, style + "-arrow", [(m[0] + d[0] * .28, m[1] + d[1] * .28),
                                           (m[0] - d[0] * .16 - d[1] * .2, m[1] - d[1] * .16 + d[0] * .2),
                                           (m[0] - d[0] * .16 + d[1] * .2, m[1] - d[1] * .16 - d[0] * .2)], True, **data)


def _layer_name(label: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "-", label.upper()).strip("-")[:24] or "ZONE"


# --- export ---------------------------------------------------------------------------------------
DXF_COLOURS = {"WALL": 7, "DOOR": 4, "FIXTURE": 8, "GRID": 9, "TEXT": 7, "DIMS": 3, "GAME-MARK": 2,
               "GAME-PATROL": 1, "GAME-SIGHT": 1, "GAME-COVER": 8, "GAME-ACTOR": 6}
DXF_TEXT = {"room": 0.45, "note": 0.3, "grid-label": 0.28, "dim-text": 0.3, "lock": 0.22, "fixture-label": 0.25}


def _dxf_text(s: str) -> str:
    s = re.sub(r"[\x00-\x1f\x7f]", " ", s)
    return "".join(c if ord(c) < 128 else f"\\U+{ord(c):04X}" for c in s)


def dxf(plan: Plan) -> str:
    """The plan as DXF R12 in metres, one layer per kind of thing. y is flipped so the drawing sits the
    right way up in CAD (DXF's y points up). Zones are closed outlines: R12 has no hatch entity."""
    drawing = draw(plan)
    H = plan.height
    out: list[str] = []
    put = lambda *pairs: out.extend(str(v) for pair in pairs for v in pair)
    fy = lambda y: round(H - y, 4)
    layers = sorted({it["l"] for it in drawing["items"]} | {"TITLE"})
    put((999, "vessel-writer blueprint; units: metres; 1 tile = 1 m"))
    put((0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1009"),
        (9, "$EXTMIN"), (10, 0.0), (20, 0.0), (30, 0.0), (9, "$EXTMAX"), (10, float(plan.width)), (20, float(H)), (30, 0.0),
        (0, "ENDSEC"))
    put((0, "SECTION"), (2, "TABLES"), (0, "TABLE"), (2, "LTYPE"), (70, 2),
        (0, "LTYPE"), (2, "CONTINUOUS"), (70, 0), (3, "Solid line"), (72, 65), (73, 0), (40, 0.0),
        (0, "LTYPE"), (2, "DASHED"), (70, 0), (3, "__ __ __"), (72, 65), (73, 2), (40, 0.75), (49, 0.5), (49, -0.25),
        (0, "ENDTAB"), (0, "TABLE"), (2, "LAYER"), (70, len(layers)))
    for name in layers:
        ltype = "DASHED" if name in ("GAME-PATROL", "GAME-SIGHT") else "CONTINUOUS"
        put((0, "LAYER"), (2, name), (70, 0), (62, DXF_COLOURS.get(name, 5)), (6, ltype))
    put((0, "ENDTAB"), (0, "ENDSEC"), (0, "SECTION"), (2, "ENTITIES"))

    def polyline(layer, pts, closed):
        put((0, "POLYLINE"), (8, layer), (66, 1), (10, 0.0), (20, 0.0), (30, 0.0), (70, 1 if closed else 0))
        for x, y in pts:
            put((0, "VERTEX"), (8, layer), (10, round(x, 4)), (20, fy(y)), (30, 0.0))
        put((0, "SEQEND"), (8, layer))

    def text(layer, x, y, s, height, rot=0.0):
        put((0, "TEXT"), (8, layer), (10, round(x, 4)), (20, fy(y)), (30, 0.0), (40, height), (1, _dxf_text(s)),
            (50, round(-rot, 3)), (72, 1), (73, 2), (11, round(x, 4)), (21, fy(y)), (31, 0.0))

    for it in drawing["items"]:
        _tick()
        layer, k = it["l"], it["k"]
        if k == "rect":
            x, y, w, h = it["x"], it["y"], it["w"], it["h"]
            polyline(layer, [(x, y), (x + w, y), (x + w, y + h), (x, y + h)], True)
        elif k == "seg":
            (ax, ay), (bx, by) = it["a"], it["b"]
            put((0, "LINE"), (8, layer), (10, ax), (20, fy(ay)), (30, 0.0), (11, bx), (21, fy(by)), (31, 0.0))
        elif k == "poly" and "arc" in it:
            cx, cy, r = it["arc"]
            p0, pm, p1 = it["p"][0], it["p"][len(it["p"]) // 2], it["p"][-1]
            ang = lambda p: math.degrees(math.atan2(fy(p[1]) - fy(cy), p[0] - cx)) % 360
            a0, am, a1 = ang(p0), ang(pm), ang(p1)
            if (am - a0) % 360 > (a1 - a0) % 360:       # the sweep runs clockwise: DXF arcs go counter-clockwise
                a0, a1 = a1, a0
            put((0, "ARC"), (8, layer), (10, cx), (20, fy(cy)), (30, 0.0), (40, r), (50, round(a0, 3)), (51, round(a1, 3)))
        elif k == "poly":
            polyline(layer, it["p"], it["z"])
        elif k == "text":
            text(layer, it["x"], it["y"], it["t"], DXF_TEXT.get(it["s"], 0.3), it.get("r", 0.0))
            if it.get("sub"):
                text(layer, it["x"], it["y"] + 0.55, it["sub"], 0.3)
        elif k == "mark":
            put((0, "CIRCLE"), (8, layer), (10, it["x"]), (20, fy(it["y"])), (30, 0.0), (40, 0.18 if it["shape"] == "ring" else 0.36))
            if it["n"] != "":
                text(layer, it["x"], it["y"], str(it["n"]), 0.3)
    text("TITLE", 0, -3.2, plan.title.upper(), 0.9)
    put((0, "ENDSEC"), (0, "EOF"))
    return "\n".join(out) + "\n"


def level(plan: Plan) -> dict:
    """The plan as level data: the rows, what each character means, and everything worked out from them."""
    zone = zones(plan)
    rid, areas = regions(plan, zone)
    legend = {}
    for c, k in plan.keys.items():
        if any(c in r for r in plan.rows):
            entry = {"kind": k.kind, "label": k.label}
            if k.kind == "zone":
                entry["pattern"] = k.pattern
            if k.kind == "door":
                entry.update(door=k.door, lock=k.lock or None)
            if k.kind == "mark":
                entry.update(mark=k.mark, solid=k.solid)
            legend[c] = entry
    tiles = lambda kind: [{"x": x, "y": y, "char": plan.char(x, y)} for y in range(plan.height) for x in range(plan.width) if plan.kind(x, y) == kind]
    return {
        "title": plan.title, "width": plan.width, "height": plan.height, "tile_m": 1,
        "rows": plan.rows, "legend": legend,
        "doors": tiles("door"), "marks": tiles("mark") + [{"x": x, "y": y, "mark": k, "label": l} for x, y, k, l in plan.ats],
        "rooms": [{"name": name, "x": x, "y": y, "zone": zone[y][x], "area_m2": areas[rid[y][x]]} for x, y, name, _ in plan.rooms],
        "patrols": [{"name": name or None, "loop": loop, "points": [list(p) for p in pts]} for pts, loop, name in plan.patrols],
        "sight": [{"x": x, "y": y, "facing": f, "range": r, "fov": v} for x, y, f, r, v in plan.sights],
        "cover": [{"x0": a, "y0": b, "x1": c, "y1": d} for a, b, c, d in plan.cover],
        "actors": [{"name": a.name, "kind": a.kind, "speed": a.speed, "fov": a.fov, "range": a.reach, "start": a.start,
                    "loop": a.loop, "steps": [[k, list(v) if k == "go" else v] for k, v in a.steps]} for a in plan.actors],
        "events": [{"t": t, "door": _door_name(plan, what), "open": value} if k == "door"
                   else {"t": t, "actor": what, "steps": [[sk, list(sv) if sk == "go" else sv] for sk, sv in value[0]], "loop": value[1]}
                   for t, k, what, value, _ in sorted(plan.events, key=lambda e: (e[0], e[4]))],
        "timeline": _timeline_json(plan),
    }


def _door_name(plan: Plan, tiles: list):
    """A door event's door as written: its map character when it moves every tile of that door, else x,y."""
    if len(tiles) > 1 or plan.__dict__.get("_door_tiles", {}).get(plan.char(*tiles[0])) == tiles:
        return plan.char(*tiles[0])
    return list(tiles[0])


def _timeline_json(plan: Plan) -> dict | None:
    tl = timeline(plan)
    if tl is None:
        return None
    return {"period": tl["period"], "seamless": tl["seamless"], "seen": tl["seen"],
            "keys": {name: [[round(v, 3) for v in k] for k in keys] for name, keys in tl["actors"].items()}}


def gdscript(plan: Plan) -> str:
    rows = "".join(f"\t{json.dumps(r)},\n" for r in plan.rows)
    return f"## {plan.title}: from a vessel-writer blueprint. One tile is one metre.\nconst MAP := [\n{rows}]\n"


EXPORTS = {
    "dxf": ("application/dxf", "dxf", dxf),
    "json": ("application/json", "json", lambda p: json.dumps(level(p), indent=1, ensure_ascii=False) + "\n"),
    "map": ("text/plain; charset=utf-8", "txt", lambda p: "\n".join(r.rstrip() for r in p.rows) + "\n"),
    "gd": ("text/plain; charset=utf-8", "gd", gdscript),
}


# --- drawing it -----------------------------------------------------------------------------------
def check_source(source: str) -> None:
    if len(source.encode()) > MAX_SOURCE:
        raise FigureError(413, f"the blueprint's source is over the {MAX_SOURCE // 1024} KB limit")
    if not source.strip():
        raise FigureError(422, "the blueprint is empty")


def cache_key(source: str, theme: str, lib: str = _lib_digest, compiler: str = _compiler_digest) -> str:
    colours = json.dumps(tf._inputs(theme), sort_keys=True)
    parts = ["blueprint", source, colours, tf.VERSION, tf._lock_digest, lib, compiler, tf.SANITIZER]
    return "bp-" + hashlib.sha256("\0".join(parts).encode()).hexdigest()


def _explain(stderr: str) -> str:
    return "the blueprint parsed but could not be drawn: " + tf._explain(stderr)


def render(source: str, theme: str) -> tuple[str, bool]:
    """(svg, whether it came from the cache). Raises FigureError."""
    check_source(source)
    key = cache_key(source, theme)
    svg = tf.cache_get(key)
    if svg is not None:
        return svg, True
    if key in tf._errors:
        raise FigureError(422, tf._errors[key])
    with _limits():
        data = json.dumps(draw(parse(source)), ensure_ascii=False)
    if len(data.encode()) > MAX_PLAN_JSON:
        raise FigureError(422, f"the drawing has too many parts ({len(data.encode()) // 1024} KB of plan; at most "
                               f"{MAX_PLAN_JSON // 1024} KB): use fewer marks, fixtures or labels")
    files = {"main.typ": MAIN, "blueprint.typ": LIB, "plan.json": data}
    try:
        svg = tf.compile_files(files, theme, explain=_explain)
    except FigureError as exc:
        if exc.status == 422:
            tf._errors[key] = exc.message
            while len(tf._errors) > tf.ERROR_ENTRIES:
                tf._errors.popitem(last=False)
        raise
    tf.cache_put(key, svg)
    return svg, False


# Where the plan sits on the sheet, in the SVG's units (pt): blueprint.typ's page margin (6pt), then the
# insets of the outer frame (3pt) and the inner frame (9pt). The page puts the moving layer here.
SHEET_ORIGIN = 6 + 3 + 9


def motion(source: str, theme: str) -> dict | None:
    """What the page needs to play a blueprint's actors over its drawing, or None when it has none: the loop's
    length, each actor's keyframes, the doors over time, the tiles that block sight, when the player is seen,
    where the plan is on the sheet and the theme's colours. Cached beside the drawing. Raises FigureError."""
    check_source(source)
    key = cache_key(source, theme) + "-motion"
    hit = tf.cache_get(key)         # the cache stores text; this entry is JSON
    if hit is not None:
        return json.loads(hit)
    with _limits():
        plan = parse(source)
        tl = timeline(plan)
        drawing = draw(plan) if tl else None
        if tl is None:
            out = None
        else:
            inputs = tf._inputs(theme)
            cover = plan.cover_tiles
            lists, index, doors_out = [], {}, []
            for (x, y), (closed, changes) in sorted(tl["doors"].items()):
                ch = tuple((t, v) for t, v in changes)
                if ch not in index:
                    index[ch] = len(lists)
                    lists.append([[t, v] for t, v in ch])
                doors_out.append({"x": x, "y": y, "closed": closed, "c": index[ch]})
            out = {
                "period": tl["period"], "unit": drawing["unit"], "view": drawing["view"][:2], "origin": [SHEET_ORIGIN, SHEET_ORIGIN],
                "colours": {**{str(i): inputs[f"dia-{i}"][:7] for i in range(1, 7)}, "paper": inputs["paper"][:7], "ink": inputs["ink"][:7]},
                "grid": ["".join("#" if plan.kind(x, y) == "wall" or (x, y) in cover else "." for x in range(plan.width)) for y in range(plan.height)],
                # each distinct list of door changes once; a door names its list by index (a door event moves every
                # tile of that door at once, so a map of many door tiles shares a few lists)
                "changes": lists, "doors": doors_out,
                "actors": [{"name": a.name, "kind": a.kind, "c": ACTOR_KINDS[a.kind][3],
                            "fov": a.fov if a.kind in ("guard", "camera") else 0, "range": a.reach,
                            "keys": [[round(v, 3) for v in k] for k in tl["actors"][a.name]]} for a in plan.actors],
                "seen": tl["seen"], "seamless": tl["seamless"],
            }
    text = json.dumps(out)
    if len(text) > MAX_MOTION:
        raise FigureError(422, f"the plan's motion is too large to send ({len(text) // 1024} KB; at most {MAX_MOTION // 1024} KB): "
                               f"use fewer actors, longer waits or a shorter timeline")
    tf.cache_put(key, text)
    return out


def export(source: str, fmt: str) -> tuple[str, str, str]:
    """(text, media type, file name) of a blueprint in one export format. Raises FigureError."""
    if fmt not in EXPORTS:
        raise FigureError(400, f"format is one of {', '.join(EXPORTS)}")
    check_source(source)
    media, ext, write = EXPORTS[fmt]
    # cached like the drawing (the json export works out the whole timeline), and looked up before anything
    # is parsed; the entry is the file's name, a newline, then the file
    key = "bpx-" + hashlib.sha256("\0".join(["export", fmt, source, _lib_digest, _compiler_digest]).encode()).hexdigest()
    hit = tf.cache_get(key)
    if hit is not None:
        name, _, text = hit.partition("\n")
        return text, media, name
    with _limits():                 # one deadline for the parse and the writing
        plan = parse(source)
        text = write(plan)
    if len(text.encode()) > MAX_EXPORT:
        raise FigureError(422, f"the {fmt.upper()} file would be {len(text.encode()) // 1024} KB; at most "
                               f"{MAX_EXPORT // 1024 // 1024} MB")
    name = (re.sub(r"[^a-z0-9]+", "-", plan.title.lower()).strip("-")[:60] or "blueprint") + "." + ext
    tf.cache_put(key, name + "\n" + text)
    return text, media, name


# --- the endpoints --------------------------------------------------------------------------------
router = APIRouter()


class RenderBody(BaseModel):
    source: str
    theme: str = "light"


class ExportBody(BaseModel):
    source: str
    format: str = "dxf"


async def _body(request: Request, model):
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the blueprint's source is over the {MAX_SOURCE // 1024} KB limit")
    raw = await request.body()
    if len(raw) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the blueprint's source is over the {MAX_SOURCE // 1024} KB limit")
    try:
        return model(**json.loads(raw))
    except (ValueError, TypeError):
        raise HTTPException(400, 'send JSON like {"source": "...", "theme": "light"}')


@router.post("/api/blueprint/render")
async def render_route(request: Request):
    body = await _body(request, RenderBody)
    try:
        svg, cached = await run_in_threadpool(render, body.source, body.theme)
        moving = await run_in_threadpool(motion, body.source, body.theme)
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)
    return {"svg": svg, "cached": cached, "version": tf.VERSION, "motion": moving}


@router.post("/api/blueprint/export")
async def export_route(request: Request):
    body = await _body(request, ExportBody)
    try:
        text, media, name = await run_in_threadpool(export, body.source, body.format)
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)
    return Response(text, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"',
                                                     "Cache-Control": "no-store"})


registry.route(router)
