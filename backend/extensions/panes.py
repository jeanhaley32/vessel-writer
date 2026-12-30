"""The owner's panes and tabs (static/next/splits.js), for the assistant: what is where, and moving it about.

Nothing is kept here: asked, each page on show says what it has (/api/panes), so the answer is what is on the screen then. A
change (/api/panes/do) follows the rules of show.py: a page acts on it only while the owner is in its chat and has Follow on.
With Follow off the layout is still told, but not where in a document the owner is or what is selected.
"""
from __future__ import annotations

import asyncio
import uuid

from fastapi import APIRouter, HTTPException

import school
import siteconfig

from . import comments, registry, show

router = APIRouter()
ASK_S, DO_S = 1.5, 10
DOING = ("open", "move", "close", "use")
SIDES = ("left", "right", "top", "bottom", "middle")
PAGES_MAX, SAID_MAX = 16, 64 * 1024

_asked: dict[str, tuple[int, dict, asyncio.Event]] = {}      # a question's id -> how many pages, page -> what it said, news


async def _ask(event: dict, wait: float, enough) -> dict:
    ident = event["id"] = uuid.uuid4().hex[:12]
    pages, said, news = comments.listeners(), {}, asyncio.Event()
    _asked[ident] = (pages, said, news)
    try:
        comments._publish(event)
        clock = asyncio.get_running_loop().time
        end = clock() + wait
        while pages and not enough(said) and len(said) < pages and clock() < end:
            news.clear()
            try:
                await asyncio.wait_for(news.wait(), max(0.01, end - clock()))
            except asyncio.TimeoutError:
                break
    finally:
        del _asked[ident]
    return said


@router.post("/api/panes/answer")
async def answer(body: dict):
    """A page's: {id, page, ...what it says}."""
    ident, page = body.get("id"), body.get("page")
    if not isinstance(ident, str) or not isinstance(page, str) or not 0 < len(page) <= 64:
        raise HTTPException(400, "id and page are required")
    if ident not in _asked:
        return {"ok": False}
    pages, said, news = _asked[ident]
    if len(str(body)) > SAID_MAX or (page not in said and len(said) >= min(pages, PAGES_MAX)):
        return {"ok": False}
    said[page] = {k: v for k, v in body.items() if k not in ("id", "page")}
    news.set()
    return {"ok": True}


@router.get("/api/panes")
async def get_panes():
    """{windows: [...]}: each window's panes, the one in use first. `in_use` is whether the owner is at it."""
    follow = show._follows()
    said = [w for w in (await _ask({"type": "panes_ask", "closely": follow}, ASK_S, lambda _: False)).values() if isinstance(w.get("panes"), list)]
    return {"windows": sorted(said, key=lambda w: not w.get("in_use")), "follow": follow}


@router.post("/api/panes/do")
async def do(body: dict):
    """{do: "open", path, pane?, side?}, {do: "move", tab, pane?, to, side}, {do: "close", tab, pane?} or {do: "use", pane}.
    `done` is true, false with the reason, or null where no page said."""
    what = body.get("do")
    if what not in DOING:
        raise HTTPException(400, "do must be one of " + ", ".join(DOING))
    need = {"open": ("path",), "move": ("tab", "to", "side"), "close": ("tab",), "use": ("pane",)}[what]
    asked = {}
    for key in ("path", "tab", "pane", "to", "side"):
        value = body.get(key)
        if value is None:
            if key in need:
                raise HTTPException(400, f"{key} is required to {what}")
            continue
        if not isinstance(value, str) or not value or len(value) > show.PATH_CAP:
            raise HTTPException(400, f"{key} must be text")
        asked[key] = value
    if "side" in asked and asked["side"] not in SIDES:
        raise HTTPException(400, "side must be one of " + ", ".join(SIDES))
    if what == "open":
        found = show._document(asked["path"])
        if found is None:
            raise HTTPException(404, "there is no such document")
        asked["path"] = found[0]
    if not show._follows():
        return {"ok": True, "done": False, "reason": "the owner has Follow switched off"}
    said = await _ask({"type": "panes_do", "do": what, **asked}, DO_S, lambda said: any(s.get("done") for s in said.values()))
    if not said:
        if not comments.listeners():
            return {"ok": True, "done": False, "reason": "no page of the writer was open"}
        return {"ok": True, "done": None, "reason": "no page answered, so whether anything was done is not known"}
    best = next((s for s in said.values() if s.get("done") is True), None)
    if best:
        return {"ok": True, "done": True, "panes": best.get("panes")}
    reasons = sorted((str(s.get("reason") or "")[:200] for s in said.values()), key=lambda r: r in show.NOT_IN_USE)
    return {"ok": True, "done": False, "reason": show.REASONS.get(reasons[0], reasons[0])}


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
