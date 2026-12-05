#!/usr/bin/env python3
"""decor: place each room's stamps (furniture, fixtures, small details) on a world file.

    python3 decor.py --file world.json --catalogue catalogue.json [--rooms lobby,courtyard] [--seed 1] [--write]

The catalogue lists, per room id, the stamps that belong there with a placement rule:
  {"rooms": [{"room": "lobby", "stamps": [{"stamp": "furniture-bench", "placement": "north-wall", "count": 2}, ...]}]}
Sizes and whether a stamp blocks walking come from stamps.json (id -> [width, height, solid]).

The result goes into the world's "decor" list as {"room", "stamp", "dx", "dy"} entries (counted from the room's inside top-left
corner), replacing what was there for the rooms you named. Placement is deterministic for a seed, and it keeps every room
walkable: doors and stairs keep a clear apron, nothing lands on a person or a thing, a stamp that would cut the room in two is
refused, and the blocking stamps stay under 30 percent of an indoor room and 15 percent of an outdoor one.
Without --write it only reports.
"""
import argparse
import collections
import hashlib
import json
import pathlib
import random
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import world as W  # noqa: E402

OUTDOOR = {"quad", "meadow", "street", "river", "courtyard", "market"}
PLACEABLE = set('.,:"\'s')            # floor, grass, garden, carpet, cobbles: not walls, water, doors, stairs or furniture already in the template
APRON = 1                          # tiles kept clear around a door, stairs or frontier


def load(path):
    return json.loads(pathlib.Path(path).read_text())


def stamp_table():
    return json.loads((HERE / "stamps.json").read_text())


class Room:
    def __init__(self, floor_map, box, tpl, blocked_tiles, apron_tiles):
        self.box, self.tpl = box, tpl
        self.x0, self.y0, self.w, self.h = box["x"], box["y"], box["w"], box["h"]
        self.map = floor_map
        self.taken = set(blocked_tiles)
        self.apron = set(apron_tiles)
        self.placed = []                       # (stamp, x, y, w, h, solid)
        self.solid = set()
        self.area_budget = int(self.w * self.h * (0.15 if tpl in OUTDOOR else 0.30))
        self.used = 0

    def tiles(self):
        return [(x, y) for y in range(self.y0, self.y0 + self.h) for x in range(self.x0, self.x0 + self.w)]

    def char(self, x, y):
        row = self.map[y] if 0 <= y < len(self.map) else ""
        return row[x] if 0 <= x < len(row) else " "

    def walkable(self, x, y):
        return self.char(x, y) in PLACEABLE or self.char(x, y) in "+^"

    def can_stand(self, x, y, solid_extra=()):
        return self.walkable(x, y) and (x, y) not in self.solid and (x, y) not in solid_extra

    def fits(self, x, y, w, h):
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if not (self.x0 <= xx < self.x0 + self.w and self.y0 <= yy < self.y0 + self.h):
                    return False
                if self.char(xx, yy) not in PLACEABLE or (xx, yy) in self.taken or (xx, yy) in self.solid:
                    return False
        return True

    def clear_of_apron(self, x, y, w, h, solid):
        if not solid:
            return True
        return not any((xx, yy) in self.apron for yy in range(y, y + h) for xx in range(x, x + w))

    def connected(self, extra):
        """Every walkable tile of the room is still reachable from every other once `extra` tiles are blocked."""
        free = [(x, y) for (x, y) in self.tiles() if self.can_stand(x, y, extra) and self.char(x, y) in PLACEABLE]
        if not free:
            return True
        fs = set(free)
        seen, q = {free[0]}, collections.deque([free[0]])
        while q:
            cx, cy = q.popleft()
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                n = (cx + dx, cy + dy)
                if n in fs and n not in seen:
                    seen.add(n)
                    q.append(n)
        return len(seen) == len(fs)


def candidates(room, rule, w, h, rng):
    x0, y0, rw, rh = room.x0, room.y0, room.w, room.h
    xs, ys = range(x0, x0 + rw - w + 1), range(y0, y0 + rh - h + 1)
    allp = [(x, y) for y in ys for x in xs]
    cx, cy = x0 + rw / 2, y0 + rh / 2
    if rule == "north-wall":
        out = [(x, y0) for x in xs]
    elif rule == "south-wall":
        out = [(x, y0 + rh - h) for x in xs]
    elif rule == "west-wall":
        out = [(x0, y) for y in ys]
    elif rule == "east-wall":
        out = [(x0 + rw - w, y) for y in ys]
    elif rule == "corner-nw":
        out = [(x0, y0)]
    elif rule == "corner-ne":
        out = [(x0 + rw - w, y0)]
    elif rule == "corner-sw":
        out = [(x0, y0 + rh - h)]
    elif rule == "corner-se":
        out = [(x0 + rw - w, y0 + rh - h)]
    elif rule == "centre":
        out = sorted(allp, key=lambda p: abs(p[0] + w / 2 - cx) + abs(p[1] + h / 2 - cy))[:12]
    elif rule == "row-centre":
        out = [(x, int(cy - h / 2)) for x in xs]
    elif rule == "near-door":
        out = [p for p in allp if any(abs(p[0] - ax) + abs(p[1] - ay) <= 3 for ax, ay in room.apron)]
    elif rule == "edge":
        out = [p for p in allp if p[0] in (x0, x0 + rw - w) or p[1] in (y0, y0 + rh - h)]
    else:                                                   # scattered, free
        out = list(allp)
    rng.shuffle(out)
    return out


def place_room(room, entries, table, rng):
    report = []
    for e in entries:
        sid = e.get("stamp")
        if sid not in table:
            report.append(f"  skipped {sid}: not in stamps.json")
            continue
        w, h, solid = table[sid]
        for _ in range(int(e.get("count", 1))):
            cands = candidates(room, e.get("placement", "free"), w, h, rng)
            # spread repeats along their wall: prefer the candidate farthest from the stamps already placed
            if room.placed:
                cands.sort(key=lambda p: -min([abs(p[0] - q[1]) + abs(p[1] - q[2]) for q in room.placed] or [0]))
            done = False
            for (x, y) in cands:
                if not room.fits(x, y, w, h) or not room.clear_of_apron(x, y, w, h, solid):
                    continue
                area = w * h if solid else 0
                if room.used + area > room.area_budget:
                    continue
                foot = {(xx, yy) for yy in range(y, y + h) for xx in range(x, x + w)}
                if solid and not room.connected(foot):
                    continue
                room.placed.append((sid, x, y, w, h, solid))
                if solid:
                    room.solid |= foot
                    room.used += area
                done = True
                break
            if not done:
                report.append(f"  no room for {sid} ({e.get('placement', 'free')})")
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--file", required=True)
    ap.add_argument("--catalogue", required=True)
    ap.add_argument("--world", help="mit or institute: which worlds' rooms in the catalogue to use (room ids repeat across worlds)")
    ap.add_argument("--rooms", default="all")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--write", action="store_true")
    a = ap.parse_args()
    w = load(a.file)
    cat = {r["room"]: r for r in load(a.catalogue).get("rooms", []) if not a.world or r.get("world") == a.world}
    table = stamp_table()
    wanted = None if a.rooms == "all" else set(a.rooms.split(","))
    total = 0
    floors = W.floor_defs(w)
    for f in floors:
        compiled = W.compile_floor(f, w["player"], True)
        tpl_of = {r["id"]: r.get("tpl", "") for r in f.get("rooms", [])}
        thing_tiles = {(t["x"], t["y"]) for t in f.get("things", [])}
        if (w["player"].get("floor") or "") in ("", f.get("id")):
            thing_tiles.add((w["player"]["x"], w["player"]["y"]))
        door_tiles = {(d["x"], d["y"]) for d in f.get("doors", [])} | {(t["x"], t["y"]) for t in f.get("things", []) if t["kind"] in ("door", "frontier", "stairs")}
        for y, row in enumerate(compiled["map"]):
            for x, c in enumerate(row):
                if c in "+^":
                    door_tiles.add((x, y))
        apron = {(x + dx, y + dy) for (x, y) in door_tiles for dx in range(-APRON, APRON + 1) for dy in range(-APRON, APRON + 1)}
        keep = [d for d in f.get("decor", []) if not (d.get("room") in cat and (wanted is None or d["room"] in wanted))]
        added = []
        for box in compiled["rooms"]:
            rid = box["id"]
            if rid not in cat or (wanted is not None and rid not in wanted):
                continue
            seed = int(hashlib.sha1(f"{a.seed}:{rid}".encode()).hexdigest()[:8], 16)
            room = Room(compiled["map"], box, tpl_of.get(rid, ""), thing_tiles, apron)
            report = place_room(room, cat[rid].get("stamps", []), table, random.Random(seed))
            for sid, x, y, *_ in room.placed:
                added.append({"room": rid, "stamp": sid, "dx": x - box["x"], "dy": y - box["y"]})
            total += len(room.placed)
            print(f"{rid}: {len(room.placed)} placed, {room.used}/{room.area_budget} tiles blocked")
            for line in report:
                print(line)
        f["decor"] = keep + added
    print(f"{total} stamps placed")
    if not w.get("floors"):
        w["decor"] = floors[0]["decor"]            # the one-floor shape keeps its decor at the top
    if a.write:
        pathlib.Path(a.file).write_text(json.dumps(w, indent=2, ensure_ascii=False) + "\n")
        print("wrote", a.file)


if __name__ == "__main__":
    main()
