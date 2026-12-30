"""Which parts of the writer this installation uses.

Every installation runs the same code, and not every one wants all of it: a work writer has no lessons. Each part named
in FEATURES can be switched on or off in the page (View, Features) or by the assistant. A part that is off is left out of
the page and its routes answer 404; what it stored stays where it is, and comes back when it is switched on.

The choices are kept in <state dir>/features.json as {"on": [...], "off": [...], "new": true}. A part named in neither
list follows "new": whether a part this installation has not decided about, such as one a later version adds, starts on.
An opt_in part never starts on. Tickets need the beads command (bd), so they are not offered where it is missing.
Until the owner chooses, WRITER_FEATURES_ON and WRITER_FEATURES_OFF (comma-separated names) and WRITER_FEATURES_NEW=0 say how
it starts.
"""
from __future__ import annotations

import os
import re
import shutil
from dataclasses import dataclass

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

import siteconfig

from . import registry, statefile

router = APIRouter()
_STATE = "features"
_SCHOOL = os.environ.get("SCHOOL_MODE") == "1"


@dataclass(frozen=True)
class Feature:
    label: str
    about: str
    scripts: tuple = ()          # under static/, left out of the page
    hide: str = ""               # what is in the page for it, as a CSS selector
    routes: tuple = ()           # path prefixes that answer 404
    keep: tuple = ()             # of those, the ones that stay: what other parts read
    offered: bool = True         # False where this installation cannot have it, or cannot do without it
    opt_in: bool = False         # off until someone asks for it, whatever "new" says


FEATURES = {
    "chat": Feature("Chat", "Talk with {assistant} beside your writing.", offered=bool(siteconfig.RELAY_CHAT)),
    "listening": Feature("{assistant} sees your edits", "The switch that sends what you change to {assistant} as you write.",
                         ("listening.js",), "#listen-slot", ("/api/listening",), offered=bool(siteconfig.RELAY_CHAT)),
    "activity": Feature("Activity and terminal", "What {assistant} is doing, and the live terminal.", ("rail.js",),
                        "#rail, #wren-view-terminal, #wren-panel-terminal, #wren-tab-terminal, #wren-activity", ("/api/activity",),
                        offered=os.environ.get("ACTIVITY_ENABLED") == "1" and not siteconfig.GUEST),
    "status": Feature("Model and usage", "What {assistant} is running on and how much of the plan is left, in the bottom bar.",
                      ("wren/m22-status.js",), "", ("/api/assistant",),
                      offered=os.environ.get("ACTIVITY_ENABLED") == "1" and not siteconfig.GUEST),
    "tickets": Feature("Tickets", "The ticket list beside your documents.", (), "", ("/api/tickets",), offered=siteconfig.TICKETS and bool(shutil.which(siteconfig.BD_BINARY))),
    "figures": Feature("Figures", "Typst diagrams as documents of their own: a gallery of them, and putting them into your writing.",
                       offered=not (siteconfig.GUEST or _SCHOOL)),
    "lessons": Feature("Lessons", "The lessons room.", ("lesson-link.js",), "#lesson-btn, #wren-view-lessons", ("/lessons", "/api/lessons"),
                       offered=os.environ.get("LESSONS_HOME") != "1" and not siteconfig.GUEST),
    "board": Feature("Board", "The drawing board. Boards already in a document still show as pictures.", (),
                     "#board-btn, #wren-view-board, #board-pane", ("/api/board", "/board-render"), ("/api/board/embed", "/api/board/stream"), opt_in=True),
    "tools": Feature("Tools", "The page listing everything hosted on this machine.", (), "", ("/api/resources", "/launcher"), offered=not siteconfig.GUEST),
    "workspaces": Feature("Workspaces", "Named sets of folders and documents, picked above the document list.", ("wren/m15-workspaces.js",), "", ("/api/workspaces",)),
    "journal": Feature("Bullet journal", "The Today button, which opens the day's page.", ("wren/m17-journal.js",)),
    "books": Feature("Books", "Read a folder as a book, and export it as an EPUB.", ("wren/m18-book.js",), "", ("/api/books",)),
    "morning": Feature("Morning", "A page of what needs you today, which {assistant} fills in.", (), "", ("/api/morning",),
                       offered=not (siteconfig.GUEST or _SCHOOL), opt_in=True),
    "code": Feature("Code", "VS Code beside the chat, where {assistant} leads you through the code it changed.", (), "", ("/api/tour", "/api/code"),
                    offered=bool(siteconfig.VSCODE_URL), opt_in=True),
}


def _names(value) -> set[str]:
    return {v for v in value if isinstance(v, str)} if isinstance(value, list) else set()


def _choices() -> tuple[set[str], set[str], bool]:
    kept = statefile.load(_STATE, {})
    if not isinstance(kept, dict) or not kept:
        on, off = ({n.strip() for n in os.environ.get(var, "").split(",") if n.strip()} for var in ("WRITER_FEATURES_ON", "WRITER_FEATURES_OFF"))
        return on - off, off, os.environ.get("WRITER_FEATURES_NEW", "1") != "0"
    return _names(kept.get("on")), _names(kept.get("off")), kept.get("new") is not False


def enabled(name: str) -> bool:
    """A part that is not offered is left as the rest of the configuration has it, whatever was chosen."""
    if _SCHOOL or not FEATURES[name].offered:
        return True
    on, off, new = _choices()
    return name in on or (new and name not in off and not FEATURES[name].opt_in)


def off() -> list[str]:
    return [name for name in FEATURES if not enabled(name)]


def trim(page: str) -> str:
    """The app page without the scripts of the parts that are off, and with what is left of them hidden."""
    hide = []
    for name in off():
        for script in FEATURES[name].scripts:
            page = re.sub(rf'[ \t]*<script[^>]*src="static/{re.escape(script)}(?:\?[^"]*)?"[^>]*></script>\n?', "", page)
        if FEATURES[name].hide:
            hide.append(FEATURES[name].hide)
    return page.replace("</head>", f"<style>{', '.join(hide)} {{ display: none !important; }}</style></head>", 1) if hide else page


def _under(path: str, prefixes: tuple) -> bool:
    return any(path == p or path.startswith(p + "/") for p in prefixes)


def closed(path: str) -> bool:
    return any(_under(path, FEATURES[name].routes) and not _under(path, FEATURES[name].keep) for name in off())


class FeatureGate:
    """Answers 404 for the routes of a part that is off."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and closed(scope["path"]):
            return await JSONResponse({"detail": "that part of the writer is switched off here"}, status_code=404)(scope, receive, send)
        await self.app(scope, receive, send)


def _shown() -> dict:
    def say(text):
        return text.replace("{assistant}", siteconfig.ASSISTANT_NAME)
    return {"features": [{"id": n, "label": say(f.label), "about": say(f.about), "on": enabled(n)} for n, f in FEATURES.items() if f.offered],
            "new": _choices()[2]}


@router.get("/api/features")
async def get_features():
    return _shown()


@router.post("/api/features")
async def set_features(request: Request, body: dict):
    """{"set": {name: true or false}, "new": true or false}: either, or both. Only the parts named change."""
    if _SCHOOL or getattr(request.state, "role", None) in ("guest", "student"):
        raise HTTPException(403, "only the owner can switch parts of the writer on or off")
    wanted, new = body.get("set", {}), body.get("new")
    if not isinstance(wanted, dict) or any(n not in FEATURES or not FEATURES[n].offered or not isinstance(v, bool) for n, v in wanted.items()):
        raise HTTPException(400, "set must map the names of features to true or false")
    if new is not None and not isinstance(new, bool):
        raise HTTPException(400, "new must be true or false")
    on, off_, was_new = _choices()
    for name, value in wanted.items():
        (on if value else off_).add(name)
        (off_ if value else on).discard(name)
    if new is not None and new != was_new:
        for name, f in FEATURES.items():        # what is there today stays as it is; only later parts follow the new rule
            if f.offered and name not in on | off_:
                (on if enabled(name) else off_).add(name)
    statefile.save(_STATE, {"on": sorted(on), "off": sorted(off_), "new": was_new if new is None else new})
    return _shown()


registry.route(router)
