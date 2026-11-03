"""The lesson's atlas: the places the player has found, where he is, and
where he is heading.

The assistant changes it with ops; the page draws the map, the Here tab and
the exits above the player's line from it. Everything here is pure: stage() checks a
batch of ops against a copy and returns the new atlas, or refuses with what is
wrong, so a refused batch changes nothing.
"""
from __future__ import annotations

import copy
import json

from fastapi import HTTPException

from .lessontext import ident, text

PLACES = 200
EXITS = 12
THINGS = 12
ACTIONS = 8
SPAN = 50
ATLAS_CAP = 96 * 1024
KINDS = ("", "person", "danger", "clue")


def empty() -> dict:
    return {"places": {}, "here": None, "goal": None}


def restore(saved) -> dict:
    """The atlas as kept in the session layout; anything unreadable starts empty."""
    if not isinstance(saved, dict) or not isinstance(saved.get("places"), dict):
        return empty()
    atlas = {"places": saved["places"], "here": saved.get("here"), "goal": saved.get("goal")}
    for key in ("here", "goal"):
        if atlas[key] not in atlas["places"]:
            atlas[key] = None
    return atlas


def out(atlas: dict) -> dict:
    """The atlas as the page and the record see it: places as a list, in the order found."""
    return {"places": list(atlas["places"].values()), "here": atlas["here"], "goal": atlas["goal"]}


def stage(atlas: dict, body: dict) -> dict:
    staged = copy.deepcopy(atlas)
    places = staged["places"]
    for pid in body.get("remove") or []:
        pid = ident(pid, "removed place")
        if pid not in places:
            raise HTTPException(400, f"there is no place {pid} to remove")
        del places[pid]
        for key in ("here", "goal"):
            if staged[key] == pid:
                staged[key] = None
    ops = body.get("places") or []
    if not isinstance(ops, list):
        raise HTTPException(400, "places must be a list of places")
    for op in ops:
        if not isinstance(op, dict):
            raise HTTPException(400, "each place must be an object")
        pid = ident(op.get("id"), "place id")
        place = places.get(pid) or {"id": pid, "name": pid, "x": 0, "y": 0, "visited": False}
        places[pid] = _place(place, op)
    if len(places) > PLACES:
        raise HTTPException(400, f"an atlas holds at most {PLACES} places")
    if "here" in body:
        here = ident(body["here"], "here")
        if here not in places:
            raise HTTPException(400, f"here: there is no place {here}; add it first")
        staged["here"] = here
        places[here]["visited"] = True
        places[here].pop("seen", None)
    if "goal" in body:
        goal = body["goal"]
        if goal in (None, ""):
            staged["goal"] = None
        else:
            goal = ident(goal, "goal")
            if goal not in places:
                raise HTTPException(400, f"goal: there is no place {goal}; add it first")
            staged["goal"] = goal
    if len(json.dumps(out(staged))) > ATLAS_CAP:
        raise HTTPException(400, f"the atlas is over {ATLAS_CAP // 1024} KB; trim descriptions or things")
    return staged


def _place(place: dict, op: dict) -> dict:
    pid = place["id"]
    place = dict(place)
    if "name" in op:
        place["name"] = text(op["name"], f"place {pid} name", 40, required=True)
    for axis in ("x", "y"):
        if axis in op:
            v = op[axis]
            if not isinstance(v, int) or isinstance(v, bool) or not -SPAN <= v <= SPAN:
                raise HTTPException(400, f"place {pid}: {axis} must be a whole number within ±{SPAN}")
            place[axis] = v
    if "desc" in op:
        place["desc"] = text(op["desc"], f"place {pid} desc", 800)
    if "seen" in op and not place.get("visited"):
        place["seen"] = bool(op["seen"])
    if "exits" in op:
        place["exits"] = [_exit(pid, e) for e in _list(op["exits"], f"place {pid} exits", EXITS)]
    if "things" in op:
        place["things"] = [_thing(pid, t) for t in _list(op["things"], f"place {pid} things", THINGS)]
    if "actions" in op:
        place["actions"] = [text(a, f"place {pid} action", 60, required=True)
                            for a in _list(op["actions"], f"place {pid} actions", ACTIONS)]
    return place


def _list(value, field: str, cap: int) -> list:
    if not isinstance(value, list) or len(value) > cap:
        raise HTTPException(400, f"{field} must be a list of at most {cap}")
    return value


def _exit(pid: str, e) -> dict:
    if not isinstance(e, dict):
        raise HTTPException(400, f"place {pid}: each exit must be {{to, label?, by?}}")
    out = {"to": ident(e.get("to"), f"place {pid} exit to")}
    if e.get("label"):
        out["label"] = text(e["label"], f"place {pid} exit label", 40)
    if e.get("by"):
        if e["by"] not in ("land", "sea"):
            raise HTTPException(400, f"place {pid}: exit by must be land or sea")
        out["by"] = e["by"]
    if e.get("hidden"):
        out["hidden"] = True
    return out


def _thing(pid: str, t) -> dict:
    if not isinstance(t, dict):
        raise HTTPException(400, f"place {pid}: each thing must be {{label, note?, kind?, ref?}}")
    out = {"label": text(t.get("label"), f"place {pid} thing label", 40, required=True)}
    if t.get("id"):
        out["id"] = ident(t["id"], f"place {pid} thing id")
    if t.get("note"):
        out["note"] = text(t["note"], f"place {pid} thing note", 200)
    kind = t.get("kind") or ""
    if kind not in KINDS:
        raise HTTPException(400, f"place {pid}: thing kind must be person, danger, clue or empty")
    if kind:
        out["kind"] = kind
    ref = t.get("ref")
    if ref:
        if not isinstance(ref, dict):
            raise HTTPException(400, f"place {pid}: ref must be {{panel, item?}}")
        out["ref"] = {"panel": ident(ref.get("panel"), "ref panel")}
        if ref.get("item"):
            out["ref"]["item"] = text(ref["item"], "ref item", 60)
    return out
