"""The owner's list of assistants, and what one of them asks about itself (personas.py keeps them).

The owner makes a persona here, gets its key once, and can switch it off, give it a new key or take it away. A persona asks who
it is (/api/me) and what waits for it (/api/inbox), which it may wait for. What is for it is decided where it was written:
comments.py, tour.py, room.py and talks.py.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import time

from fastapi import APIRouter, HTTPException, Request

import personas
import school
import siteconfig

from . import comments, registry, room, talks, tour

router = APIRouter()
ABOUT_MAX, WAIT_MAX = 200, 25


def _owner_only(request: Request) -> None:
    if getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "only the owner can do this")


def _name(value, taken: str = "") -> str:
    wrong = personas.name_problem(value, taken)
    if not wrong and " ".join(value.split()).casefold() in (comments.OWNER.casefold(), comments.ASSISTANT.casefold()):
        wrong = "that is what the owner or the first assistant is called"
    if wrong:
        raise HTTPException(400, wrong)
    return value


def _about(value) -> str:
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > ABOUT_MAX:
        raise HTTPException(400, f"about is text of at most {ABOUT_MAX} characters")
    return " ".join(value.split())


def _changed() -> None:
    comments._publish({"type": "personas"})


@router.get("/api/personas")
async def everyone():
    return {"personas": [{**p, "waiting": 0 if p["off"] else len(_waiting(p["id"]))} for p in personas.everyone()]}


@router.post("/api/personas")
async def make(body: dict, request: Request):
    """{name, about?}. The answer has the `key`, which is not to be had again."""
    _owner_only(request)
    if len(personas.everyone()) >= personas.MOST:
        raise HTTPException(409, f"there can be {personas.MOST} assistants")
    persona, key = personas.make(_name(body.get("name")), _about(body.get("about")))
    _changed()
    return {"persona": personas.shown(persona), "key": key}


@router.post("/api/personas/{ident}")
async def change(ident: str, body: dict, request: Request):
    """Any of name, about, off, and new_key: true."""
    _owner_only(request)
    changed = {}
    if "name" in body:
        changed["name"] = " ".join(_name(body["name"], ident).split())
    if "about" in body:
        changed["about"] = _about(body["about"])
    if "off" in body:
        if not isinstance(body["off"], bool):
            raise HTTPException(400, "off must be true or false")
        changed["off"] = body["off"]
    if personas.change(ident, **changed) is None:
        raise HTTPException(404, "there is no such assistant")
    key = personas.rekey(ident) if body.get("new_key") is True else None
    _changed()
    return {"persona": personas.shown(personas.find(ident)), **({"key": key} if key else {})}


@router.delete("/api/personas/{ident}")
async def remove(ident: str, request: Request):
    _owner_only(request)
    if not personas.remove(ident):
        raise HTTPException(404, "there is no such assistant")
    _changed()
    return {"ok": True}


# ---- a persona's own ----

def _waiting(ident: str) -> list[dict]:
    return sorted(comments.inbox(ident) + tour.inbox(ident) + room.inbox(ident) + talks.inbox(ident), key=lambda w: w["at"])


def _known(waiting: list[dict]) -> str:
    """A word for what waits, another one as soon as something is said, decided or answered."""
    said = [[w.get(k) for k in ("kind", "path", "id", "tour", "n", "at", "decision")] for w in waiting]
    return hashlib.sha256(json.dumps(said).encode()).hexdigest()[:16]


def _mine() -> dict:
    persona = personas.current.get()
    if persona is None:
        raise HTTPException(400, "this is for an assistant with a key of its own: ask the owner for one")
    return persona


@router.get("/api/me")
async def me(request: Request):
    persona = personas.current.get()
    role = getattr(request.state, "role", None)
    return {"role": role, "name": persona["name"] if persona else comments.OWNER if role == "owner" else comments.ASSISTANT, "owner": comments.OWNER,
            **({"id": persona["id"], "about": persona.get("about", ""), "waiting": len(_waiting(persona["id"]))} if persona else {})}


@router.get("/api/inbox")
async def inbox(wait: float = 0, known: str = ""):
    """What waits for the persona that asks. With `wait`, up to that many seconds for something to come; with `known`, which an
    answer gives, for something else to be there than was then."""
    ident, waiting = _mine()["id"], asyncio.Event()
    end = time.monotonic() + min(max(wait, 0), WAIT_MAX)
    comments._inbox_waiting.add(waiting)
    try:
        while (not (found := _waiting(ident)) or _known(found) == known) and (left := end - time.monotonic()) > 0:
            waiting.clear()
            try:
                await asyncio.wait_for(waiting.wait(), left)
            except asyncio.TimeoutError:
                break
    finally:
        comments._inbox_waiting.discard(waiting)
    return {"waiting": found, "known": _known(found)}


@router.post("/api/inbox/seen")
async def seen(body: dict):
    """{ids}: decisions that were read. A comment or a stop leaves the inbox when it is answered."""
    ids = body.get("ids")
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise HTTPException(400, "ids must be a list of ids")
    return {"ok": True, "seen": comments.told(_mine()["id"], ids)}


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
