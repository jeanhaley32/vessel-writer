"""The quest and sidequest tracker: the Quests panel's data, and where each quest's next objective is on the map.

A drop-in for lessonscript.quest_panels (same signature, same list of panel ops). See QUESTS_FORMAT.md
for the script's side. The Log panel op is lessonscript's own and is passed through unchanged.
"""
from __future__ import annotations

import zlib

from . import lessonscript, lessonworld

HTML_CAP = 384 * 1024        # lessons.HTML_CAP; the page refuses more
KINDS = ("main", "side")

_html_cache: tuple[tuple, str] | None = None


def widget_html() -> str:
    """_base.html + quests.html, joined the way lw.py build() joins them. Re-read when either file changes."""
    global _html_cache
    base = lessonworld.WIDGETS / "widgets" / "_base.html"
    body = lessonworld.WIDGETS / "widgets" / "quests.html"
    stamp = (base.stat().st_mtime_ns, body.stat().st_mtime_ns)
    if _html_cache is None or _html_cache[0] != stamp:
        html = base.read_text() + body.read_text()
        if len(html.encode()) > HTML_CAP:
            raise ValueError("the quests widget is over the page's limit")
        _html_cache = (stamp, html)
    return _html_cache[1]


def _nonce(session: str) -> int:
    """Stable for a session, different for the next one, so the widget resets only when a lesson starts."""
    return zlib.crc32(session.encode()) or 1


def _at(raw):
    """A step's place, kept only if it is one of the two shapes the map understands."""
    if not isinstance(raw, dict):
        return None
    if isinstance(raw.get("npc"), str) and raw["npc"]:
        return {"npc": raw["npc"]}
    if isinstance(raw.get("room"), str) and raw["room"]:
        return {"floor": raw["floor"], "room": raw["room"]} if isinstance(raw.get("floor"), str) and raw["floor"] else {"room": raw["room"]}
    return None


def _steps(q: dict, texts: dict) -> list[dict]:
    """The quest's objectives: its `steps`, else its `needs` worded from the log."""
    if q.get("steps"):
        return [{"flag": s["flag"], "text": s.get("text") or texts.get(s["flag"]) or s["flag"], "at": _at(s.get("at"))}
                for s in q["steps"] if isinstance(s, dict) and isinstance(s.get("flag"), str)]
    return [{"flag": n, "text": texts.get(n) or n, "at": None} for n in q.get("needs") or []]


def _in_order(steps: list[dict], flags: set, times: dict, given_at: str) -> list[dict]:
    """A quest is played from its start, in order: the tracker shows the steps done so far and the current one, never the
    ones after it. The script itself refuses to set a step's flag before the step before it (lessonscript.out_of_order),
    so a later part cannot be done early."""
    out = []
    for s in steps:
        done = s["flag"] in flags
        out.append({"text": s["text"], "done": done, "at": s["at"]})
        if not done:
            break
    return out


def quests(script: dict, flags: set, times: dict | None = None) -> list[dict]:
    """Every quest the player has been given, as the widget wants it. Open ones keep the script's order. A quest with
    "order": "any" (its parts are meant to be done in any order) shows every step and counts each on its own; every other
    quest is sequential (see _in_order) and shows only the steps reached so far."""
    texts = script.get("log") or {}
    times = times or {}
    out = []
    for q in script.get("quests") or []:
        if not isinstance(q, dict) or not q.get("id") or q.get("given") not in flags:
            continue
        steps = _steps(q, texts)
        if q.get("order") == "any":
            objectives = [{"text": s["text"], "done": s["flag"] in flags, "at": s["at"]} for s in steps]
        else:
            objectives = _in_order(steps, flags, times, times.get(q.get("given"), ""))
        have = sum(1 for o in objectives if o["done"])
        nxt = next((o for o in objectives if not o["done"]), None)
        out.append({"id": q["id"], "title": q.get("title") or q["id"], "giver": q.get("giver", ""),
                    "kind": q.get("kind") if q.get("kind") in KINDS else "main",
                    "status": "done" if nxt is None and have == len(steps) else "open",
                    "progress": f"{have} of {len(steps)}", "objectives": objectives,
                    "next": {"text": nxt["text"], "at": nxt["at"]} if nxt else None,
                    "text": q.get("text", "")})
    return out


def quest_panels(session: str) -> list[dict]:
    """The Quests panel as an html widget, and lessonscript's own Log panel. Same signature and return as lessonscript.quest_panels."""
    script, flags = lessonscript.script(), lessonscript.flags(session)
    ops = [op for op in lessonscript.quest_panels(session) if op["id"] != "quests"]     # the Log, as it was
    given = quests(script, flags, lessonscript.flag_times(session))
    def pick(kind):
        return [{k: v for k, v in q.items() if k != "kind"} for q in given if q["kind"] == kind]
    if given or script.get("quests"):                 # the tab is there from the start when the script has quests to give, showing its empty state
        ops.insert(0, {"op": "set", "id": "quests", "tab": "Quests", "title": "Quests", "widget": "html", "order": 1,
                       "html": widget_html(), "data": {"nonce": _nonce(session), "main": pick("main"), "side": pick("side")}})
    return ops


# --- the map ---

def _floors(world: dict) -> list[dict]:
    """The floors of a world file, the way world.py floor_defs reads them (the one-floor shape is floor "ground")."""
    if world.get("floors"):
        return world["floors"]
    return [{"id": "ground", "rooms": world.get("rooms", []), "things": world.get("things", [])}]


def _locate(world: dict, at: dict) -> tuple[str, int, int] | None:
    """(floor id, x, y) for a step's place. A room is its middle (outer box, so the walls count; it is a marker, not a path);
    a person is their tile."""
    for floor in _floors(world):
        fid = floor.get("id", "ground")
        if at.get("floor") not in (None, fid):
            continue
        if "room" in at:
            room = next((r for r in floor.get("rooms", []) if r.get("id") == at["room"]), None)
            if room:
                return fid, room["x"] + room["w"] // 2, room["y"] + room["h"] // 2
        elif "npc" in at:
            thing = next((t for t in floor.get("things", []) if t.get("id") == at["npc"]), None)
            if thing:
                return fid, thing["x"], thing["y"]
    return None


def marks_for(session: str, world: dict) -> list[dict]:
    """One marker per open quest's next objective: {floor, x, y, label, kind, quest}. A quest whose next step has no
    place, or a place the world does not have, gets none."""
    marks = []
    for q in quests(lessonscript.script(), lessonscript.flags(session), lessonscript.flag_times(session)):
        at = (q["next"] or {}).get("at")
        spot = _locate(world, at) if at else None
        if spot:
            marks.append({"floor": spot[0], "x": spot[1], "y": spot[2], "label": q["title"], "kind": q["kind"], "quest": q["id"]})
    return marks


def mark_ops(panels: dict, session: str, focus: str | None = None) -> list[dict]:
    """A patch for the campus panel putting `marks` (and `focus`, when given or already set) into its data; [] when it is
    already right or there is no campus panel or world file. Call it from _refresh_quests, after the quests op."""
    pid = lessonworld.panel_id()
    panel = panels.get(pid)
    if not panel or not isinstance(panel.get("data"), dict):
        return []
    try:
        world = lessonworld.read()
    except (OSError, ValueError):
        return []
    data = dict(panel["data"])
    marks = marks_for(session, world)
    wanted = focus if focus is not None else data.get("focus")
    if wanted not in {m["quest"] for m in marks}:
        wanted = None
    if data.get("marks") == marks and data.get("focus") == wanted:
        return []
    data["marks"] = marks
    if wanted:
        data["focus"] = wanted
    else:
        data.pop("focus", None)
    return [{"op": "patch", "id": pid, "data": data}]
