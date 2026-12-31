"""The owner's conversation with each assistant that has a name: what the chat shows when it is switched to one.

The first assistant's conversation goes over the relay and is not here. What the owner writes waits in the assistant's inbox
(kind "chat") with what was said before it, until it answers. It answers and does not begin: what it brings by itself goes in the
room, so that a chat is as quiet as the owner leaves it. An assistant sees its own conversation and no other. Kept in
<state dir>/talks.json, the newest KEPT of each.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid

from fastapi import APIRouter, HTTPException, Request

import personas
import school
import siteconfig

from . import comments, registry, show

router = APIRouter()
FILE = siteconfig.STATE_DIR / "talks.json"
TEXT_CAP, QUOTE_CAP, KEPT, CONTEXT, HERE_S = 8000, 4000, 300, 20, 120
_ID = re.compile(r"^[A-Za-z0-9_-]{6,40}$")
_lock = threading.Lock()


def _load() -> dict:
    """A file that is there and cannot be read is an error: taken for none, the next message would write it away."""
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def _save(talks: dict) -> None:
    FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(talks, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, FILE)


def _none() -> dict:
    return {"messages": [], "seen": 0, "answered": 0}


def _persona(ident: str, request: Request) -> dict:
    """The one whose conversation it is. Another assistant, the first one too, is told no more than that it is not its own."""
    asking = personas.current.get()
    if asking["id"] != ident if asking else getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "this is another assistant's conversation")
    found = next((p for p in personas.everyone() if p["id"] == ident), None)
    if found is None:
        raise HTTPException(404, "there is no such assistant")
    return found


def _waiting(talk: dict) -> list[dict]:
    return [m for m in talk["messages"] if m["author"] == "jean" and m["n"] > talk["answered"]]


def _state(talk: dict, persona: dict) -> dict:
    return {"waiting": bool(_waiting(talk)), "here": not persona.get("off") and time.time() - (persona.get("seen") or 0) < HERE_S}


@router.get("/api/talks")
async def unseen(request: Request):
    """How many answers the owner has not seen, for each assistant that has some."""
    if getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "only the owner can do this")
    counts = {ident: sum(m["author"] != "jean" and m["n"] > talk["seen"] for m in talk["messages"]) for ident, talk in _load().items()}
    return {"unseen": {ident: n for ident, n in counts.items() if n}}


@router.get("/api/talks/{ident}")
async def read(ident: str, request: Request):
    persona = _persona(ident, request)
    talk = _load().get(ident) or _none()
    return {"messages": talk["messages"], "seen": talk["seen"], **_state(talk, persona)}


@router.post("/api/talks/{ident}")
async def say(ident: str, body: dict, request: Request):
    """The owner: {text, quote?, doc? (the document that was open), id? (made by the page: the same one twice is one message)}.
    The assistant: {text, answers? (the id of the newest message it read)}, while something waits for its answer."""
    persona, mine = _persona(ident, request), personas.current.get() is not None
    text = show._words(body, "text", TEXT_CAP)
    if not text:
        raise HTTPException(400, "text is required")
    ident_of = body.get("id") if not mine else None
    if ident_of is not None and not (isinstance(ident_of, str) and _ID.match(ident_of)):
        raise HTTPException(400, "id must be 6 to 40 letters and digits")
    quote, doc = (None, None) if mine else (show._words(body, "quote", QUOTE_CAP), show._words(body, "doc", show.PATH_CAP))
    found = show._document(doc) if doc else None
    with _lock:
        talks = _load()
        talk = talks.setdefault(ident, _none())
        if ident_of and any(m["id"] == ident_of for m in talk["messages"]):
            return {"ok": True, "id": ident_of, **_state(talk, persona)}
        last = talk["messages"][-1]["n"] if talk["messages"] else 0
        if mine:
            if not _waiting(talk):
                raise HTTPException(409, "nothing waits for your answer here: what you bring by yourself goes in the room (room_post)")
            read_to = body.get("answers")
            about = next((m for m in talk["messages"] if m["id"] == read_to), None)
            if read_to is not None and about is None:
                raise HTTPException(404, "there is no message with that id")
            talk["answered"] = max(talk["answered"], about["n"] if about else last)
        message = {"id": ident_of or uuid.uuid4().hex[:12], "n": last + 1, "author": "rodin" if mine else "jean", "text": text, "at": time.time(),
                   **({"quote": quote} if quote else {}), **({"doc": found[0]} if found else {})}
        talk["messages"] = [*talk["messages"], message][-KEPT:]
        _save(talks)
        state = _state(talk, persona)
    comments._publish({"type": "talk", "persona": ident, "message": message, "waiting": state["waiting"]}, between=ident)
    if not mine:
        comments._inbox_changed()
    return {"ok": True, "id": message["id"], **state}


@router.post("/api/talks/{ident}/seen")
async def seen(ident: str, body: dict, request: Request):
    """{n}: the owner has seen up to there."""
    if getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "only the owner can do this")
    _persona(ident, request)
    n = body.get("n")
    if type(n) is not int or n < 0:
        raise HTTPException(400, "n is the number of a message")
    with _lock:
        talks = _load()
        talk = talks.get(ident)
        if talk and n > talk["seen"]:
            talk["seen"] = min(n, talk["messages"][-1]["n"])
            _save(talks)
            comments._publish({"type": "talk_seen", "persona": ident, "n": talk["seen"]}, between=ident)
    return {"ok": True}


def inbox(ident: str) -> list[dict]:
    """What the owner wrote to a persona in the chat and it has not answered: one thing, with what was said before."""
    talk = _load().get(ident)
    waiting = _waiting(talk) if talk else []
    if not waiting:
        return []
    said = [{"who": comments.OWNER if m["author"] == "jean" else "you", "text": m["text"], "at": m["at"], **{k: m[k] for k in ("quote", "doc") if k in m}}
            for m in talk["messages"][-max(CONTEXT, len(waiting)):]]
    return [{"kind": "chat", "id": waiting[-1]["id"], "at": waiting[0]["at"], "new": len(waiting), "thread": said}]


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
