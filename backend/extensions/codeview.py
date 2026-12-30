"""Code in the conversation, tour or no tour, both ways between the page and the VS Code in it (clients/vscode).

The owner asks about lines: VS Code sends them (/api/code/ask), and the page that has Code on show puts them above its chat's
box, where the question is typed. Nothing goes to the assistant until the owner sends it.

The assistant points at lines (/api/code/show): a page brings Code up, by the rules of show.py (only while the owner is in
the chat, and has Follow on), and then VS Code opens the file and lights them, and says whether it did (/api/code/shown). A
VS Code that is only starting is told on connecting. The writer never reads the file. Nothing of either is kept.
"""
from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, HTTPException, Request

from . import features, morning, registry, show, tour

router = APIRouter()
CODE_CAP = 4000      # characters of code in one question
STARTING_S = 15      # how long VS Code has, which may have to start first

_look: tuple[dict, asyncio.Future] | None = None      # what VS Code is asked to show, while that is waited for


def _file(body: dict) -> str:
    wrong = tour._absolute(body.get("file"))
    if wrong:
        raise HTTPException(400, f"file {wrong.replace('folder, like /home/you/project', 'path, like /home/you/project/app.py')}")
    return body["file"]


def _lines(body: dict) -> list[int]:
    wrong = tour._lines(body.get("lines"))
    if wrong:
        raise HTTPException(400, f"lines {wrong}")
    return body["lines"]


def quote(file: str, lines: list[int], text: str, side: str = "") -> str:
    """The lines as they stand above the question: where they are from, then the code, cut at a line's end."""
    first, last = lines
    where = f"{file}, {f'line {first}' if first == last else f'lines {first} to {last}'}{f' ({side})' if side else ''}"
    text = text.replace("\r\n", "\n").rstrip()
    if len(text) > CODE_CAP:
        cut = text[:CODE_CAP]
        text = (cut[:cut.rfind("\n")] if "\n" in cut else cut) + "\n… (cut here)"
    return f"{where}\n{text}"


@router.post("/api/code/ask")
async def ask(body: dict, request: Request):
    """VS Code's: {file, lines, text, side?}. `taken` says whether a page has them; if not, `why` is for the owner to read."""
    morning._owner_only(request)
    file, lines, text, side = _file(body), _lines(body), body.get("text"), body.get("side") or ""
    if not isinstance(text, str) or not text.strip():
        raise HTTPException(400, "there is nothing on those lines")
    if side not in ("", "before", "after"):
        raise HTTPException(400, "side must be before or after")
    heard = await show._publish_and_hear({"type": "code_ask", "id": uuid.uuid4().hex[:12],
                                          "quote": quote(file, lines, text, {"before": "as it was before", "after": "as changed"}.get(side, ""))})
    taken = any(a["shown"] for a in heard.answers.values())
    return {"ok": True, "taken": taken, **({} if taken else {"why": "no writer page with Code and the chat took them. Reload the writer's page and try again"})}


@router.post("/api/code/show")
async def show_code(body: dict):
    """The assistant's: {file, lines}. `shown` is true, false, or null where nobody's answer says; `reason` is in words."""
    global _look
    look = {"id": uuid.uuid4().hex[:12], "file": _file(body), "lines": _lines(body)}
    if not show._follows():
        return {"ok": True, "shown": False, "reason": "the owner has Follow switched off"}
    page = show._outcome(await show._publish_and_hear({"type": "show_code", "id": look["id"]}))
    if not page["shown"]:
        return {"ok": True, "shown": page["shown"], "reason": page["reason"]}
    if _look and not _look[1].done():
        _look[1].set_result((False, "a newer one took its place"))
    answer = asyncio.get_running_loop().create_future()
    mine = _look = (look, answer)
    tour.tell(event())
    try:
        shown, why = await asyncio.wait_for(answer, STARTING_S)
    except asyncio.TimeoutError:
        shown, why = None, f"Code is up, but VS Code did not answer in {STARTING_S} seconds, so whether it is showing the lines is not known"
    finally:
        if _look is mine:
            _look = None
    return {"ok": True, "shown": shown, "reason": why or "shown in VS Code"}


def event() -> str:
    """For VS Code's stream: what it is to show, or nothing."""
    return f"event: look\ndata: {json.dumps(_look[0])}\n\n" if _look and not _look[1].done() else ""


@router.post("/api/code/shown")
async def shown(body: dict):
    """VS Code's: {id, ok, why?}. Answers ok false when nothing was waiting for it."""
    ok, why = body.get("ok"), body.get("why") or ""
    if not isinstance(ok, bool) or not isinstance(why, str):
        raise HTTPException(400, "ok must be true or false, and why must be text")
    if not _look or body.get("id") != _look[0]["id"] or _look[1].done():
        return {"ok": False}
    _look[1].set_result((ok, "" if ok else why[:tour.WHY_CAP] or "VS Code could not show it"))
    return {"ok": True}


if features.FEATURES["code"].offered:
    tour.on_connect(event)
    registry.route(router)
