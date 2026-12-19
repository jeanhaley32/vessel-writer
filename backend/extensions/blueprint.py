"""```blueprint figures: a floor plan written as text, drawn as an architectural sheet, and the same source
exported as CAD (DXF) and as level data (JSON, the ASCII map rows).

POST /api/blueprint/render {source, theme} answers {svg, cached, version}, with the statuses of
/api/typst/render: 400 for a body or theme it cannot use, 413 for a source over the cap, 422 for a plan that
does not parse (detail names the line) or does not draw, 503 when the renderer is missing or busy, 504 when
the drawing ran past its time.
POST /api/blueprint/export {source, format} answers the file: "dxf", "json", "map" (the ASCII rows) or "gd"
(the rows as a GDScript const).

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

import hashlib
import json
import math
import os
import re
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
CAPS = {"room": 200, "label": 200, "patrol": 32, "point": 200, "sight": 16, "cover": 400, "dim": 100, "at": 200, "key": 60}
SIGHT_RANGE = 40        # metres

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
    cover: list = field(default_factory=list)       # (x0, y0, x1, y1), inclusive tiles
    dimlines: list = field(default_factory=list)    # ((x, y), (x, y), offset)
    ats: list = field(default_factory=list)         # (x, y, kind, label)

    @property
    def width(self) -> int:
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
            plan.title = _text(n, raw.split(None, 1)[1:], "title", "title Halcyon Block")
        elif word == "subtitle":
            plan.subtitle = _text(n, raw.split(None, 1)[1:], "subtitle", "subtitle Bleedthrough, level 1")
        elif word in FIELDS:
            plan.fields[word] = _text(n, _strip_comment(raw).split(None, 1)[1:], word, f"{word} ...")
        elif word == "north":
            plan.north = _angle(n, rest[0] if rest else "", "north")
        elif word == "walls":
            w = (rest[0] if rest else "").lower()
            plan.wall = 1.0 if w == "full" else 0.3 if w == "thin" else _number(n, w, "walls (full, thin or a thickness in metres)", 0.1, 1)
        elif word == "dims":
            plan.dims = (rest[0] if rest else "on").lower() != "off"
        elif word in ("wall", "zone", "door", "fixture", "mark"):
            _legend(n, word, rest, plan)
        elif word in ("room", "label", "patrol", "sight", "cover", "dim", "at"):
            later.append((n, word, rest))
        else:
            raise PlanError(n, f'"{word}" is not something a blueprint knows. Lines start with: title, subtitle, '
                               f"map, wall, zone, door, fixture, mark, room, label, patrol, sight, cover, dim, at, "
                               f"walls, north, dims, {', '.join(FIELDS)}")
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
    for n, word, rest in later:
        _annotation(n, word, rest, plan)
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
        plan.cover.append((min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])))
    elif word == "dim":
        _cap(n, plan.dimlines, "dim")
        if len(rest) < 2:
            raise PlanError(n, f"dim needs two points on the grid lines, like: {EXAMPLES['dim']}")
        a, b = _point(n, rest[0], plan, tile=False), _point(n, rest[1], plan, tile=False)
        if a == b:
            raise PlanError(n, "a dimension needs two different points")
        off = _number(n, rest[2], "the offset", -10, 10) if len(rest) > 2 else 1.0
        plan.dimlines.append((a, b, off))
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
    neighbours are in; a wall, door or outside tile is in none."""
    W, H = plan.width, plan.height
    zone = [[plan.char(x, y) if plan.kind(x, y) == "zone" else None for x in range(W)] for y in range(H)]
    todo = [(x, y) for y in range(H) for x in range(W) if plan.kind(x, y) in ("mark", "fixture")]
    for _ in range(W + H):
        changed = False
        for x, y in todo:
            if zone[y][x] is not None:
                continue
            for ring in (N4, N8):
                seen = [zone[y + dy][x + dx] for dx, dy in ring if 0 <= x + dx < W and 0 <= y + dy < H and zone[y + dy][x + dx]]
                if seen:
                    zone[y][x] = max(sorted(set(seen)), key=seen.count)
                    changed = True
                    break
        if not changed:
            break
    for x, y in todo:
        if zone[y][x] is None:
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
    covered = set()
    for x0, y0, x1, y1 in plan.cover:
        for cy in range(y0, y1 + 1):
            for cx in range(x0, x1 + 1):
                covered.add((cx, cy))
                out.rect("GAME-COVER", "cover", cx + 0.14, cy + 0.14, cx + 0.86, cy + 0.86)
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
            if plan.kind(x, y) == "mark":
                k = plan.keys[plan.char(x, y)]
                shape, c = MARKS[k.mark]
                out.add("mark", "GAME-MARK", "mark", x=x + 0.5, y=y + 0.5, shape=shape, c=c, n=number(k.mark, k.label))
    for x, y, kind, label in plan.ats:
        shape, c = MARKS[kind]
        out.add("mark", "GAME-MARK", "mark", x=x + 0.5, y=y + 0.5, shape=shape, c=c, n=number(kind, label))

    # dimensions: the whole map along the top and down the left, then the author's
    if plan.dims:
        _dimension(out, (0, 0), (W, 0), 1.5)
        _dimension(out, (0, H), (0, 0), 1.5)
    for a, b, off in plan.dimlines:
        _dimension(out, a, b, off)

    # the key: what is on the map, in the order the legend lines gave it
    for k in zone_keys:
        legend.append({"kind": "zone", "label": k.label, "c": colours[k.char], "pat": k.pattern,
                       "area": sum(1 for y in range(H) for x in range(W) if zone[y][x] == k.char)})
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


def _layer_name(label: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "-", label.upper()).strip("-")[:24] or "ZONE"


# --- export ---------------------------------------------------------------------------------------
DXF_COLOURS = {"WALL": 7, "DOOR": 4, "FIXTURE": 8, "GRID": 9, "TEXT": 7, "DIMS": 3, "GAME-MARK": 2,
               "GAME-PATROL": 1, "GAME-SIGHT": 1, "GAME-COVER": 8}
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
    }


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
    drawing = draw(parse(source))
    files = {"main.typ": MAIN, "blueprint.typ": LIB, "plan.json": json.dumps(drawing, ensure_ascii=False)}
    try:
        svg = tf.compile_files(files, theme, explain=_explain)
    except FigureError as exc:
        if exc.status == 422:
            tf._errors[key] = exc.message
        raise
    tf.cache_put(key, svg)
    return svg, False


def export(source: str, fmt: str) -> tuple[str, str, str]:
    """(text, media type, file name) of a blueprint in one export format. Raises FigureError."""
    if fmt not in EXPORTS:
        raise FigureError(400, f"format is one of {', '.join(EXPORTS)}")
    check_source(source)
    plan = parse(source)
    media, ext, write = EXPORTS[fmt]
    name = re.sub(r"[^a-z0-9]+", "-", plan.title.lower()).strip("-")[:60] or "blueprint"
    return write(plan), media, f"{name}.{ext}"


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
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)
    return {"svg": svg, "cached": cached, "version": tf.VERSION}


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
