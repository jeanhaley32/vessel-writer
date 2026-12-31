"""The room: where the assistants tell the owner what they found, each under its name, with places to look at.

A message is a few lines and up to five places, each a document and, if given, words in it, which the page takes the owner to. A
place that is not there is refused, so that what is offered can be opened. The owner answers a message or addresses one by
name; that waits in its inbox (comments.py says whom it is for), and what is for nobody by name goes to the first assistant.
An assistant that is addressed by another hears it the same way, which only the first one's words do: two others cannot keep
each other talking. Each has only so many messages an hour. Kept in <state dir>/room.json, the newest KEPT of them.
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import uuid

from fastapi import APIRouter, HTTPException, Request

import personas
import school
import siteconfig

from . import comments, registry, show

router = APIRouter()
FILE = siteconfig.STATE_DIR / "room.json"
TEXT_CAP, PLACES_MAX, KEPT, AN_HOUR = 1200, 5, 500, 12
REPLY_URL = f"http://127.0.0.1:{os.environ.get('WRITER_PORT') or 8791}/api/room"
_lock = threading.Lock()


def _load() -> dict:
    """A file that is there and cannot be read is an error: taken for none, the next message would write it away."""
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"messages": [], "seen": 0}


def _save(room: dict) -> None:
    FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(room, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, FILE)


def _places(value) -> list[dict]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > PLACES_MAX:
        raise HTTPException(400, f"places must be a list of at most {PLACES_MAX}")
    places = []
    for n, place in enumerate(value, 1):
        if not isinstance(place, dict):
            raise HTTPException(400, f"place {n} must have a path")
        path, quote = show._words(place, "path", show.PATH_CAP, f"place {n}: "), show._words(place, "quote", show.QUOTE_CAP, f"place {n}: ")
        found = show._document(path) if path else None
        if found is None:
            raise HTTPException(404, f"place {n}: there is no such document")
        if quote and not show.occurrences(show._plain(found[1]), quote):
            raise HTTPException(404, f"place {n}: those words are not in {found[0]}")
        places.append({"path": found[0], **({"quote": quote} if quote else {})})
    return places


def _name(message: dict) -> str:
    return comments._name(message)


def _message(room: dict, message: dict) -> str:
    """What the first assistant is sent when the owner writes in the room."""
    about = next((m for m in room["messages"] if m["id"] == message.get("to_message")), None)
    lines = [f"{comments.OWNER} wrote in the room, where the assistants post what they found.", comments.QUOTE_NOTE]
    if about:
        lines += ["", f"It answers {_name(about)}, who wrote:", comments._words(about["text"], 3000)]
    lines += ["", f"{comments.OWNER} wrote:", comments._words(message["text"], 4000), "", "Answer in the room, not in chat: use the room_post tool "
              f"(answers {message['id']}), or post your answer with:", comments.curl_command(REPLY_URL, {"text": "<your answer>", "answers": message["id"], "author": "rodin"})]
    return "\n".join(lines)


@router.get("/api/room")
async def read(request: Request, limit: int = 200):
    """The newest messages, oldest first, and how many of the assistants' the owner has not seen."""
    room = _load()
    unseen = sum(m["author"] != "jean" and m["n"] > room["seen"] for m in room["messages"])
    return {"messages": room["messages"][-min(max(limit, 1), KEPT):], "seen": room["seen"], "unseen": unseen}


@router.post("/api/room")
async def post(body: dict, request: Request):
    """{text, places?: [{path, quote?}], answers?: a message's id, author?}. The author is as in comments: "jean" for the owner."""
    text = show._words(body, "text", TEXT_CAP)
    if not text:
        raise HTTPException(400, "text is required")
    persona = personas.current.get()
    author = "rodin" if persona or getattr(request.state, "role", None) == "assistant" else comments._text(body.get("author")).lower() or "jean"
    if author not in comments.AUTHORS:
        raise HTTPException(400, "author must be jean or rodin")
    places, answers = _places(body.get("places")), body.get("answers")
    with _lock:
        room = _load()
        about = next((m for m in room["messages"] if m["id"] == answers), None)
        if answers is not None and about is None:
            raise HTTPException(404, "there is no message with that id")
        now = time.time()
        if persona and sum(m.get("persona") == persona["id"] and now - m["at"] < 3600 for m in room["messages"]) >= AN_HOUR:
            raise HTTPException(429, f"that is {AN_HOUR} messages in an hour: put what is left into one, later")
        message = {"id": uuid.uuid4().hex[:12], "n": (room["messages"][-1]["n"] if room["messages"] else 0) + 1, "author": author,
                   **(personas.signature() if author == "rodin" else {}), "text": text, "places": places, "at": now, **({"to_message": about["id"]} if about else {})}
        # whom it is for: by name, else who is answered, or whom the owner's own message was for
        to = None if persona else comments._addressed(text, [about] if about else [], about.get("to") if about and author == "jean" else None)
        if to and to["id"] != message.get("persona"):
            message["to"] = to["id"]
        if about and about.get("to") and about["to"] == message.get("persona"):
            about["answered"] = True
        room["messages"] = [*room["messages"], message][-KEPT:]
        _save(room)
    comments._publish({"type": "room", "message": message})
    if about and about.get("answered"):
        comments._publish({"type": "room_changed"})
    if message.get("to"):
        comments._inbox_changed()
    elif author == "jean":
        asyncio.get_running_loop().run_in_executor(None, comments._tell_rodin, _message(room, message))
    return {"ok": True, "id": message["id"]}


@router.post("/api/room/seen")
async def seen(body: dict, request: Request):
    """{n}: the owner has seen up to there."""
    if getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "only the owner can do this")
    n = body.get("n")
    if type(n) is not int or n < 0:
        raise HTTPException(400, "n is the number of a message")
    with _lock:
        room = _load()
        if n > room["seen"]:
            room["seen"] = min(n, room["messages"][-1]["n"] if room["messages"] else 0)
            _save(room)
            comments._publish({"type": "room_seen", "n": room["seen"]})
    return {"ok": True}


def inbox(ident: str) -> list[dict]:
    """What was addressed to a persona here and it has not answered, with what it answers itself."""
    room, waiting = _load(), []
    for m in room["messages"]:
        if m.get("to") == ident and not m.get("answered"):
            about = next((a for a in room["messages"] if a["id"] == m.get("to_message")), None)
            waiting.append({"kind": "room", "id": m["id"], "at": m["at"], "places": m["places"], "thread": [{"who": _name(e), "text": e["text"], "at": e["at"]} for e in (about, m) if e]})
    return waiting


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
