#!/usr/bin/env python3
"""merge_stamps: join the per-group stamp lists into one catalogue and one table of stamp sizes.

    python3 merge_stamps.py --in DIR_OF_GROUP_JSON --catalogue catalogue.json [--stamps stamps.json] [--index stamps-index.json]

Each group file is {"group", "new_stamps": [{stamp,name,w,h,solid,desc}], "rooms": [{room, name, feel, stamps: [...]}]}.
Writes the catalogue ({"rooms": [...]} with sizes taken from the table), updates stamps.json (id -> [w, h, solid]) with the new
ids, and, when asked, a stamp index (id -> name, size, solid, rooms that use it, description) for the art pass.
A stamp used by a room but defined nowhere gets a 1 x 1 solid entry and is reported. A new stamp that two groups define
differently keeps the first definition and is reported.
"""
import argparse
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


ALIASES = {"fixture-coat-rail": "furniture-coat-rail", "fixture-lamp-street": "street-lamp"}      # near misses of the shared vocabulary


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--in", dest="src", required=True)
    ap.add_argument("--catalogue", required=True)
    ap.add_argument("--stamps", default=str(HERE / "stamps.json"))
    ap.add_argument("--index")
    a = ap.parse_args()
    table = json.loads(pathlib.Path(a.stamps).read_text())
    defs = {k: {"name": k.replace("-", " "), "w": v[0], "h": v[1], "solid": bool(v[2]), "desc": ""} for k, v in table.items()}
    rooms, problems, users = [], [], {}
    for path in sorted(pathlib.Path(a.src).glob("*.json")):
        g = json.loads(path.read_text())
        for s in g.get("new_stamps", []):
            sid = s["stamp"]
            if sid in defs and (defs[sid]["w"], defs[sid]["h"]) != (s["w"], s["h"]) and defs[sid]["desc"]:
                problems.append(f"{sid}: defined twice with different sizes ({path.name}); kept the first")
                continue
            if sid not in defs or not defs[sid]["desc"]:
                defs[sid] = {"name": s.get("name", sid), "w": int(s["w"]), "h": int(s["h"]), "solid": bool(s.get("solid", True)), "desc": s.get("desc", "")}
        world = "mit" if str(g.get("group", path.stem)).startswith("mit") else "institute"
        for r in g.get("rooms", []):
            r["world"] = world                      # room ids repeat across worlds (both have a "lobby"), so the world is part of the key
            rooms.append(r)
    for r in rooms:
        for e in r.get("stamps", []):
            sid = ALIASES.get(e.get("stamp"), e.get("stamp"))
            e["stamp"] = sid
            if sid not in defs:
                problems.append(f"{r['room']}: {sid} is not defined anywhere; made it 1 x 1 solid")
                defs[sid] = {"name": sid.replace("-", " "), "w": 1, "h": 1, "solid": True, "desc": ""}
            d = defs[sid]
            if (e.get("w"), e.get("h")) != (d["w"], d["h"]):
                e["w"], e["h"] = d["w"], d["h"]
            e["solid"] = d["solid"]
            users.setdefault(sid, set()).add(r["room"])
    pathlib.Path(a.catalogue).write_text(json.dumps({"rooms": rooms}, indent=1, ensure_ascii=False) + "\n")
    pathlib.Path(a.stamps).write_text(json.dumps({k: [v["w"], v["h"], 1 if v["solid"] else 0] for k, v in sorted(defs.items())}, separators=(",", ":"), sort_keys=True) + "\n")
    if a.index:
        pathlib.Path(a.index).write_text(json.dumps({k: {**v, "rooms": sorted(users.get(k, []))} for k, v in sorted(defs.items())}, indent=1, ensure_ascii=False) + "\n")
    used = [k for k in defs if k in users]
    entries = sum(len(r.get("stamps", [])) for r in rooms)
    print(f"{len(rooms)} rooms, {entries} placements, {len(used)} stamps in use of {len(defs)} defined")
    for p in problems:
        print("PROBLEM:", p)


if __name__ == "__main__":
    sys.exit(main())
