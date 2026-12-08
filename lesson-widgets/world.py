#!/usr/bin/env python3
"""world: author and grow the tile world the `explorer` widget walks.

The world lives in one JSON file (default ~/vessel-log/notes/writer-mud/school-world/world.json).
Rooms are placed from templates; the compiler draws walls, floors and furniture into the tile
grid and hands the widget its data. Every command edits the file; `push` shows it to the player.

  world.py init
  world.py room lobby --tpl lobby --at 10,8 --size 21x9 --name "The lobby" --desc "..." [--notify]
  world.py door 20,8                              cut a door through a wall
  world.py npc dean --at 20,12 --ch H --name "Dean Holloway" --note "keeps the ledger"
  world.py gate c101 --at 5,6 --name "101 Reliability Arithmetic"   course door: stepping on it reports {enter}
  world.py frontier west --at 10,12 --name "A door nobody has opened"   a ? tile; stepping on it reports {frontier}
  world.py open west [--ch +]                     the room behind a frontier now exists: frontier becomes a plain door
  world.py rm npc dean | rm room lobby | rm thing id
  world.py meet dean                               this person now shows by name (the widget also learns it when the player bumps them)
  world.py pos 20,10                               where the player stands when the widget resets
  world.py show                                    print the grid
  world.py push [--panel campus] [--reset] [--reinstall] [--title Campus]

Templates: classroom, lobby, corridor, courtyard, library, lab, office, hall, empty; outdoors: street, river, meadow, quad (use --flat for
open ground with no walls). `legend CH NAME [--solid] [--opaque] [--cls t-water]` adds a tile type. Size is the outer box
including walls (so interior is two smaller each way); neighbouring rooms may share a wall by overlapping one tile.
"""
import argparse
import contextlib
import fcntl
import json
import os
import pathlib
import sys
import tempfile
import time
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_FILE = pathlib.Path.home() / "vessel-log/notes/writer-mud/school-world/world.json"
URL = os.environ.get("LESSON_URL", "http://127.0.0.1:8791")     # LESSON_TOKEN_FILE names a bearer token, for a writer that needs one


def load(path):
    if not path.exists():
        sys.exit(f"{path} does not exist; run `world.py init`")
    return json.loads(path.read_text())


@contextlib.contextmanager
def file_lock(path):
    """Hold the lock the server takes around world.json (lessonscript.file_lock: .<name>.lock beside the file) for a
    command's whole read, change and write, so it cannot overwrite a save made in between."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_name(f".{path.name}.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def write(path, w):
    """Write the world to a temp file in the same folder, fsync it and rename it over `path`, so a reader never sees half a
    file and a failed write leaves the old one whole. The caller holds file_lock(path)."""
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(w, indent=1, ensure_ascii=False) + "\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        pathlib.Path(tmp).unlink(missing_ok=True)
        raise


def save(path, w):
    """write() for a caller that does not already hold the lock."""
    with file_lock(path):
        write(path, w)


def decorate(tpl, iw, ih):
    """Tiles inside a room's interior, as {(ix, iy): char}, plus the floor char."""
    d, floor = {}, "."
    if tpl == "classroom":
        for ix in range(1, iw - 1):
            d[(ix, 0)] = "]"
        for iy in (ih - 2,):
            for ix in list(range(1, 3)) + list(range(iw - 3, iw - 1)):
                d[(ix, iy)] = "="
    elif tpl == "lobby":
        floor = ":"
        cx = iw // 2
        for ix in range(cx - 2, cx + 3):
            d[(ix, 2)] = "o"
    elif tpl == "library":
        for iy in range(1, ih - 1, 2):
            for ix in range(1, iw - 1):
                if ix % 4:
                    d[(ix, iy)] = "]"
    elif tpl == "lab":
        for iy in range(1, ih - 1, 2):
            for ix in range(1, iw - 1, 3):
                d[(ix, iy)] = "o"
    elif tpl == "office":
        for ix in range(iw - 4, iw - 1):
            d[(ix, 0)] = "="
        d[(1, 0)] = "]"
    elif tpl == "courtyard":
        floor = ","
        for ix, iy in ((0, 0), (iw - 1, 0), (0, ih - 1), (iw - 1, ih - 1)):
            d[(ix, iy)] = "T"
        cx, cy = iw // 2, ih // 2
        for ix in range(cx - 1, cx + 2):
            d[(ix, cy)] = "~"
    elif tpl == "hall":
        floor = ":"
    elif tpl == "market":
        for iy in (2, 3, ih - 5, ih - 4):
            for ix in range(2, iw - 2):
                if ix % 7 not in (0, 6):
                    d[(ix, iy)] = "o"
    elif tpl == "street":
        floor = "'"
    elif tpl == "river":
        floor = "~"
    elif tpl in ("meadow", "quad"):
        floor = ","
        if tpl == "quad":
            for ix, iy in ((0, 0), (iw - 1, 0), (0, ih - 1), (iw - 1, ih - 1)):
                d[(ix, iy)] = "T"
    elif tpl in ("corridor", "empty"):
        pass
    else:
        sys.exit(f"unknown template {tpl!r}")
    return d, floor


def floor_defs(w):
    """The floors of a world: its `floors` list, or the one-floor shape (rooms, doors, things, paint at the top) as one floor."""
    if w.get("floors"):
        return w["floors"]
    return [{"id": "ground", "name": "Ground", "rooms": w.get("rooms", []), "doors": w.get("doors", []),
             "things": w.get("things", []), "paint": w.get("paint", []), "decor": w.get("decor", [])}]


def compile_floor(f, player, here):
    """One floor as the widget wants it: the tile rows, the rooms' interiors, the things. `here` says the player starts on it."""
    rooms = f.get("rooms", [])
    W = max([r["x"] + r["w"] for r in rooms] + [player["x"] + 2 if here else 0]) + 1
    H = max([r["y"] + r["h"] for r in rooms] + [player["y"] + 2 if here else 0]) + 1
    g = [[" "] * W for _ in range(H)]
    flat = lambda r: bool(r.get("flat"))
    for r in [q for q in rooms if flat(q)] + [q for q in rooms if not flat(q)]:
        walled = r.get("walls", True) and not flat(r)
        pad = 0 if flat(r) else 1
        iw, ih = r["w"] - 2 * pad, r["h"] - 2 * pad
        deco, floor = decorate(r["tpl"], iw, ih)
        floor = r.get("floor", floor)
        bands = r.get("bands") or ""                  # a street laid in strips, e.g. "srlrs": sidewalk, lane, centre-line lane, lane, sidewalk
        vertical = r.get("band_dir") == "v" or (r.get("band_dir") is None and r["h"] > r["w"])
        wallch = r.get("wallch", "#")                 # "B" for a brick house
        for y in range(r["y"], r["y"] + r["h"]):
            for x in range(r["x"], r["x"] + r["w"]):
                edge = x in (r["x"], r["x"] + r["w"] - 1) or y in (r["y"], r["y"] + r["h"] - 1)
                if edge and not flat(r):
                    if walled:
                        g[y][x] = wallch
                elif bands:
                    i = (x - r["x"]) if vertical else (y - r["y"])
                    ch = bands[min(i, len(bands) - 1)]
                    g[y][x] = "L" if vertical and ch == "l" else ch
                else:
                    g[y][x] = deco.get((x - r["x"] - pad, y - r["y"] - pad), floor)
    for p in f.get("paint", []):
        if 0 <= p["y"] < H and 0 <= p["x"] < W:
            g[p["y"]][p["x"]] = p["ch"]
    for d in f.get("doors", []):
        if 0 <= d["y"] < H and 0 <= d["x"] < W:
            g[d["y"]][d["x"]] = d.get("ch", "+")
    things = []
    for t in f.get("things", []):
        if t["kind"] in ("frontier", "door") and 0 <= t["y"] < H and 0 <= t["x"] < W:
            g[t["y"]][t["x"]] = "+"
        if t["kind"] == "stairs":
            t = {**t, "ch": t.get("ch", "^")}
            if 0 <= t["y"] < H and 0 <= t["x"] < W and not t.get("look"):      # a stairs thing with its own look keeps the tile under it
                g[t["y"]][t["x"]] = "^"
        things.append(t)
    def box(r):
        pad = 0 if flat(r) else 1
        return {"id": r["id"], "name": r["name"], "x": r["x"] + pad, "y": r["y"] + pad, "w": r["w"] - 2 * pad, "h": r["h"] - 2 * pad,
                "desc": r.get("desc", ""), **({"notify": True} if r.get("notify") else {})}
    area = lambda b: b["w"] * b["h"]
    # the widget takes the first box that holds a tile, so a hall inside its yard has to come before it
    rooms_out = sorted((box(r) for r in rooms if not flat(r)), key=area) + sorted((box(r) for r in rooms if flat(r)), key=area)
    out = {"id": f.get("id", "ground"), "name": f.get("name", ""), "map": ["".join(row) for row in g],
           "rooms": rooms_out, "things": things}
    stamps, decor = compile_decor(f.get("decor", []), {r["id"]: r for r in rooms_out})
    if decor:
        out["stamps"], out["decor"] = stamps, decor
    return out


def compile_decor(entries, rooms_by_id):
    """Stamps as the widget wants them: a table of stamp ids and rows of [index, x, y, flip]. An entry is placed either on the
    map ({"stamp", "x", "y"}) or inside a room ({"stamp", "room", "dx", "dy"}, counted from the room's inside top-left corner)."""
    ids, rows = [], []
    for e in entries:
        if not isinstance(e, dict) or not e.get("stamp"):
            continue
        if "room" in e:
            r = rooms_by_id.get(e["room"])
            if r is None:
                continue
            x, y = r["x"] + int(e.get("dx", 0)), r["y"] + int(e.get("dy", 0))
        else:
            x, y = int(e.get("x", 0)), int(e.get("y", 0))
        if e["stamp"] not in ids:
            ids.append(e["stamp"])
        rows.append([ids.index(e["stamp"]), x, y] + ([1 if e.get("f") else 0, 1] if e.get("pin") else ([1] if e.get("f") else [])))     # a fifth value 1 marks a pinned stamp
    return ids, rows


def compile_world(w):
    floors = floor_defs(w)
    start = (w.get("player") or {}).get("floor") or floors[0].get("id", "ground")
    compiled = [compile_floor(f, w["player"], f.get("id", "ground") == start) for f in floors]
    out = {"nonce": w.get("nonce", 1), "name": w.get("name", "Jean"), "glyph": w.get("glyph", "@"),
           "hud": w.get("hud", ""), "player": {"x": w["player"]["x"], "y": w["player"]["y"]}, "met": w.get("met", [])}
    if w.get("floors"):
        out["floors"], out["floor"] = compiled, start
    else:
        out.update(map=compiled[0]["map"], rooms=compiled[0]["rooms"], things=compiled[0]["things"])
        for k in ("stamps", "decor"):
            if k in compiled[0]:
                out[k] = compiled[0][k]
    if w.get("legend"):
        out["legend"] = w["legend"]
    if w.get("theme"):
        out["theme"] = w["theme"]            # "modern" swaps the pixel kit's stone and ivy for concrete, glass and steel
    return out


MAX_SIZE = 120
FLOOR_ID = __import__("re").compile(r"[a-z0-9][a-z0-9_-]{0,23}")
THING_KINDS = ("npc", "door", "item", "frontier", "stairs", "portal")


def validate(w):
    """Problems that would break the widget, as plain sentences; an empty list means the world is sound."""
    problems = []
    if not isinstance(w.get("player"), dict) or not all(isinstance(w["player"].get(k), int) for k in ("x", "y")):
        return ["the player start needs whole-number x and y"]
    if not all(0 <= w["player"][k] < MAX_SIZE for k in ("x", "y")):
        return [f"the player start must be inside the {MAX_SIZE} by {MAX_SIZE} grid"]
    floors = floor_defs(w)
    ids = [f.get("id") for f in floors]
    if not floors or any(not isinstance(i, str) or not FLOOR_ID.fullmatch(i) for i in ids) or len(set(ids)) != len(ids):
        return ["each floor needs its own id of lowercase letters, digits, dashes and underscores"]
    if (w["player"].get("floor") or ids[0]) not in ids:
        problems.append("the player starts on a floor that does not exist")
    seen_ids, room_ids = {}, set()
    for f in floors:
        for r in f.get("rooms", []):
            if r.get("id") in room_ids:
                problems.append(f"room id {r.get('id')!r} is used twice")
            room_ids.add(r.get("id"))
            if not all(isinstance(r.get(k), int) for k in ("x", "y", "w", "h")) or r["w"] < 3 or r["h"] < 3 and not r.get("flat"):
                problems.append(f"room {r.get('id')!r} needs a position and a size of at least 3 by 3")
            elif r["x"] < 0 or r["y"] < 0 or r["x"] + r["w"] > MAX_SIZE or r["y"] + r["h"] > MAX_SIZE:
                problems.append(f"room {r['id']!r} is outside the {MAX_SIZE} by {MAX_SIZE} grid")
            try:
                decorate(r.get("tpl", "empty"), max(r.get("w", 3) - 2, 1), max(r.get("h", 3) - 2, 1))
            except SystemExit as exc:
                problems.append(str(exc))
        for t in f.get("things", []):
            if t.get("kind") not in THING_KINDS:
                problems.append(f"thing {t.get('id')!r} has an unknown kind")
            if t.get("id") in seen_ids:
                problems.append(f"thing id {t.get('id')!r} is used twice")
            seen_ids[t.get("id")] = f["id"]
            if not all(isinstance(t.get(k), int) and 0 <= t[k] < MAX_SIZE for k in ("x", "y")):
                problems.append(f"thing {t.get('id')!r} needs a position inside the grid")
        for p in f.get("paint", []):
            if not isinstance(p.get("ch"), str) or len(p["ch"]) != 1:
                problems.append("paint tiles need one character each")
                break
    for f in floors:
        for t in f.get("things", []):
            if t.get("kind") in ("stairs", "portal"):
                to = t.get("to") or {}
                if (to.get("floor") not in ids or not all(isinstance(to.get(k), int) for k in ("x", "y"))
                        or not all(0 <= to[k] < MAX_SIZE for k in ("x", "y"))):
                    problems.append(f"stairs {t.get('id')!r} must lead to a floor and a position that exist")
    return problems[:20]


def target(w, floor=None, thing=None):
    """The dict whose rooms, doors, things and paint a command edits: the world itself in the one-floor shape, else the floor named
    with --floor, else (for a thing or room that already exists) the floor that holds it, else the first floor."""
    if not w.get("floors"):
        return w
    fl = w["floors"]
    if floor:
        return next((f for f in fl if f.get("id") == floor), None) or sys.exit(f"no floor {floor!r}")
    if thing:
        for f in fl:
            if any(q.get("id") == thing for q in f.get("things", []) + f.get("rooms", [])):
                return f
    return fl[0]


def call(path, body=None):
    headers = {"Content-Type": "application/json"}
    token_file = pathlib.Path(os.path.expanduser(os.environ.get("LESSON_TOKEN_FILE", "")))
    if os.environ.get("LESSON_TOKEN_FILE") and token_file.is_file():       # a writer with no token needs none
        headers["Authorization"] = "Bearer " + token_file.read_text().strip()
    req = urllib.request.Request(URL + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


def xy(s):
    x, y = s.split(",")
    return int(x), int(y)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--file", type=pathlib.Path, default=DEFAULT_FILE)
    ap.add_argument("--floor", help="which floor of a multi-floor world the room, door, npc, gate, frontier, open and rm commands edit (default: the floor that holds the id, else the first)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    r = sub.add_parser("room"); r.add_argument("id"); r.add_argument("--tpl", default="empty")
    r.add_argument("--at", required=True); r.add_argument("--size", required=True)
    r.add_argument("--name"); r.add_argument("--desc", default=""); r.add_argument("--notify", action="store_true")
    r.add_argument("--open", action="store_true", help="no walls (a courtyard or yard)")
    r.add_argument("--flat", action="store_true", help="outdoor area: the whole rectangle is floor, no walls (a street, a meadow, a river)")
    r.add_argument("--floor", help="floor character, overriding the template")
    lg = sub.add_parser("legend"); lg.add_argument("ch"); lg.add_argument("name"); lg.add_argument("--solid", action="store_true")
    lg.add_argument("--opaque", action="store_true"); lg.add_argument("--cls", default="t-floor")
    s = sub.add_parser("door"); s.add_argument("at"); s.add_argument("--ch", default="+")
    n = sub.add_parser("npc"); n.add_argument("id"); n.add_argument("--at", required=True); n.add_argument("--ch", required=True)
    n.add_argument("--name", required=True); n.add_argument("--note", default=""); n.add_argument("--alias", default="")
    g = sub.add_parser("gate"); g.add_argument("id"); g.add_argument("--at", required=True); g.add_argument("--name", required=True)
    g.add_argument("--note", default=""); g.add_argument("--ch", default="+")
    f = sub.add_parser("frontier"); f.add_argument("id"); f.add_argument("--at", required=True); f.add_argument("--name", required=True)
    o = sub.add_parser("open"); o.add_argument("id"); o.add_argument("--ch", default="+")
    rm = sub.add_parser("rm"); rm.add_argument("kind", choices=["room", "npc", "thing", "door"]); rm.add_argument("id")
    p = sub.add_parser("pos"); p.add_argument("at")
    m = sub.add_parser("meet"); m.add_argument("id")
    h = sub.add_parser("hud"); h.add_argument("text")
    sub.add_parser("show")
    ps = sub.add_parser("push"); ps.add_argument("--panel", default="campus"); ps.add_argument("--title", default="Campus")
    ps.add_argument("--tab", default="Campus"); ps.add_argument("--reset", action="store_true"); ps.add_argument("--reinstall", action="store_true", help="send the widget html again (after editing explorer.html); the player's place is lost"); ps.add_argument("--order", type=int, default=0)
    a = ap.parse_args()
    with contextlib.nullcontext() if a.cmd == "show" else file_lock(a.file):
        run(a)


def run(a):
    if a.cmd == "init":
        if a.file.exists():
            sys.exit(f"{a.file} exists; edit it with the other commands")
        write(a.file, {"name": "Jean", "glyph": "@", "hud": "", "nonce": 1, "player": {"x": 1, "y": 1}, "rooms": [], "doors": [], "things": [], "paint": []})
        print(f"wrote {a.file}")
        return
    w = load(a.file)
    if a.cmd == "room":
        x, y = xy(a.at); ww, hh = (int(v) for v in a.size.split("x"))
        tf = target(w, a.floor, a.id)
        tf["rooms"] = [q for q in tf["rooms"] if q["id"] != a.id]
        tf["rooms"].append({"id": a.id, "tpl": a.tpl, "x": x, "y": y, "w": ww, "h": hh, "name": a.name or a.id, "desc": a.desc,
                           **({"notify": True} if a.notify else {}), **({"walls": False} if a.open else {}),
                           **({"flat": True} if a.flat else {}), **({"floor": a.floor} if a.floor else {})})
    elif a.cmd == "legend":
        w.setdefault("legend", {})[a.ch] = {"name": a.name, "cls": a.cls, **({"solid": True} if a.solid else {}), **({"opaque": True} if a.opaque else {})}
    elif a.cmd == "door":
        tf = target(w, a.floor)
        x, y = xy(a.at); tf["doors"] = [d for d in tf["doors"] if (d["x"], d["y"]) != (x, y)] + [{"x": x, "y": y, "ch": a.ch}]
    elif a.cmd in ("npc", "gate", "frontier"):
        x, y = xy(a.at); kind = {"npc": "npc", "gate": "door", "frontier": "frontier"}[a.cmd]
        t = {"id": a.id, "kind": kind, "x": x, "y": y, "name": a.name}
        if a.cmd == "npc":
            t["ch"] = a.ch
            if a.alias:
                t["alias"] = a.alias
        if a.cmd == "frontier":
            t["ch"] = "?"
        if a.cmd == "gate":
            t["ch"] = a.ch
        if getattr(a, "note", ""):
            t["note"] = a.note
        tf = target(w, a.floor, a.id)
        tf["things"] = [q for q in tf["things"] if q["id"] != a.id] + [t]
    elif a.cmd == "open":
        tf = target(w, a.floor, a.id)
        t = next((q for q in tf["things"] if q["id"] == a.id and q["kind"] == "frontier"), None)
        if not t:
            sys.exit(f"no frontier {a.id}")
        tf["things"] = [q for q in tf["things"] if q["id"] != a.id]
        tf["doors"] = [d for d in tf["doors"] if (d["x"], d["y"]) != (t["x"], t["y"])] + [{"x": t["x"], "y": t["y"], "ch": a.ch}]
    elif a.cmd == "rm":
        key = {"room": "rooms", "npc": "things", "thing": "things", "door": "doors"}[a.kind]
        tf = target(w, a.floor, None if a.kind == "door" else a.id)
        if a.kind == "door":
            x, y = xy(a.id); tf["doors"] = [d for d in tf["doors"] if (d["x"], d["y"]) != (x, y)]
        else:
            tf[key] = [q for q in tf[key] if q["id"] != a.id]
    elif a.cmd == "meet":
        w["met"] = sorted(set(w.get("met", [])) | {a.id})
    elif a.cmd == "pos":
        x, y = xy(a.at); w["player"] = {"x": x, "y": y}
    elif a.cmd == "hud":
        w["hud"] = a.text
    elif a.cmd == "show":
        data = compile_world(w)
        for f in data.get("floors") or [data]:
            if data.get("floors"):
                print(f"--- floor {f['id']} ({f.get('name', '')})")
            marks = {(t["x"], t["y"]): t.get("ch", "&") for t in f["things"]}
            if f.get("id", data.get("floor")) == data.get("floor", f.get("id")):
                marks[(data["player"]["x"], data["player"]["y"])] = "@"
            for y, row in enumerate(f["map"]):
                print("".join(marks.get((x, y), c) for x, c in enumerate(row)).rstrip())
            print(f"\n{len(f['map'][0])}x{len(f['map'])} tiles, {len(f['rooms'])} rooms, {len(f['things'])} things")
        problems = validate(w)
        for q in problems:
            print("PROBLEM:", q)
        return
    elif a.cmd == "push":
        if a.reset:
            w["nonce"] = int(time.time() * 1000)
        data = compile_world(w)
        raw = json.dumps(data, ensure_ascii=False)
        if len(raw.encode()) > 150000:
            sys.exit(f"world is {len(raw.encode())} bytes, too big for one panel")
        have = {q["id"] for q in call("/api/lessons/state")["panels"]}
        if a.panel in have and not a.reinstall:
            print(call("/api/lessons/panels", {"ops": [{"op": "patch", "id": a.panel, "data": data}]}))
        else:
            sys.path.insert(0, str(HERE))
            import lw
            op = {"op": "set", "id": a.panel, "tab": a.tab, "title": a.title, "widget": "html", "order": a.order,
                  "html": lw.build("explorer"), "data": data}
            print(call("/api/lessons/narrate", {"panels": [op]}))
        write(a.file, w)
        return
    write(a.file, w)
    print("ok")


if __name__ == "__main__":
    main()
