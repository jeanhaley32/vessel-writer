"""Guided tours of code changes: the assistant leads the owner through a change it made, in VS Code, inside the page.

A tour is a list of stops, each a file, some lines and a short note. There is one at a time, kept in <state dir>/tour.json.
The writer never reads the repository: it only keeps what it is told. Three hear of it. The page (static/next/code-tour.js)
draws the strip over an embedded VS Code and follows along on the comments' stream, which it holds already. A VS Code
extension holds /api/tour/stream, opens the stop's lines and says whether it did (/api/tour/shown). The assistant puts the
tour, moves it and answers, and is told what the owner writes on a stop.

A request to go to a stop waits a few seconds for VS Code. One that did not answer is not said to have failed, only that
it is not known. A guest or a school instance has none of this.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
import uuid

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

import personas
import siteconfig

from . import comments, features, morning, registry

log = logging.getLogger("vessel-writer.tour")

FILE = siteconfig.STATE_DIR / "tour.json"
MAX_BYTES = 256 * 1024       # one tour as sent
STOPS_MAX = 60
TITLE_CAP, NOTE_CAP, PATH_CAP, REVISION_CAP, WHY_CAP, TEXT_CAP = 100, 1500, 1000, 200, 200, 2000
LINE_MAX = 10**7
MESSAGES_MAX = 100           # messages on one stop
EARLIER = 6                  # messages before the newest that go to the assistant with it
IDLE_S = 24 * 3600          # a tour nobody has touched for this long has ended
ANSWER_S = 6                 # how long VS Code has to say it has shown a stop
BEAT_S = 15
MAX_SUBSCRIBERS = 32         # open tour streams
REPLY_URL = f"http://127.0.0.1:{os.environ.get('WRITER_PORT') or 8791}/api/tour/reply"

REVISION = re.compile(r"[^-\s\x00-\x1f\x7f][^\s\x00-\x1f\x7f]*")

router = APIRouter()
_subscribers: set[asyncio.Queue] = set()      # VS Code's streams
_first: list = []      # what else a stream is told on connecting: functions that give an event, or ""
_waiting: list[tuple[str, int, asyncio.Future]] = []      # the requests that wait for a stop to be shown
_sending: set[str] = set()      # ids of the messages that are on their way to the assistant


# ---- the checks, made as the Morning page's are ----

def _absolute(value):
    wrong = morning._text(PATH_CAP)(value)
    if wrong:
        return wrong
    if not value.startswith("/") or "\x00" in value:
        return "must be an absolute folder, like /home/you/project"


def _inside(value):
    wrong = morning._text(PATH_CAP)(value)
    if wrong:
        return wrong
    if value.startswith("/") or "\x00" in value or ".." in value.split("/"):
        return "must be a path inside the repository, like src/app.py"


def _revision(value):
    wrong = morning._text(REVISION_CAP)(value)
    if wrong:
        return wrong
    if not REVISION.fullmatch(value):
        return "must be a git revision, like HEAD~1 or a commit"


def _number(value) -> bool:
    return type(value) is int and 1 <= value <= LINE_MAX


def _lines(value):
    if value is None:
        return "is missing"
    if not (isinstance(value, list) and len(value) == 2 and all(map(_number, value)) and value[0] <= value[1]):
        return "must be [from, to], line numbers counted from 1, from no later than to"


def _side(value):
    if value not in ("before", "after"):
        return "must be before or after"


def check(sent) -> tuple[dict, list[str]]:
    """(the tour's own fields and its stops, what is wrong with them). Nothing is stored when anything is."""
    c = morning._Check()
    if not isinstance(sent, dict):
        return {}, ["the tour must be a JSON object"]
    tour = c.record("the tour", sent, {"id": morning._ident, "title": morning._text(TITLE_CAP), "repo": _absolute, "base": _revision},
                    {"head": _revision}, parts=("stops",))
    tour.setdefault("head", None)
    if sent.get("stops") == []:
        c.no("stops is empty")
    tour["stops"] = []
    for n, value in enumerate(c.items("", sent, "stops", STOPS_MAX), 1):
        where = morning._named("stop", n, value, "title")
        stop = c.record(where, value, {"title": morning._text(TITLE_CAP), "note": morning._text(NOTE_CAP), "file": _inside, "lines": _lines},
                        {"side": _side})
        tour["stops"].append({"side": "after", **stop, "messages": []})
    return tour, c.problems


# ---- storage ----

def _load() -> dict | None:
    """The stored tour, or None when there is none or it is damaged."""
    try:
        tour = json.loads(FILE.read_text(encoding="utf-8"))
        if isinstance(tour, dict) and tour.get("stops"):
            return {**tour, "state": "ended"} if _forgotten(tour) else tour
    except FileNotFoundError:
        pass
    except ValueError as e:
        log.warning("%s is damaged: %s", FILE.name, e)
    return None


def _forgotten(tour: dict) -> bool:
    """Open, and nobody has moved it or said anything for a day. One where the owner still waits for an answer stays."""
    return (tour.get("state") == "open" and time.time() - FILE.stat().st_mtime > IDLE_S
            and not any(stop["messages"] and stop["messages"][-1]["by"] == "owner" for stop in tour["stops"]))


def _current() -> dict:
    tour = _load()
    if tour is None:
        raise HTTPException(404, "there is no tour")
    return tour


def _as_shown(tour: dict | None) -> dict | None:
    """With `delivered` on the owner's messages: true or false, or null while one is on its way."""
    for stop in tour["stops"] if tour else []:
        for message in stop["messages"]:
            if message["by"] == "owner":
                message["delivered"] = None if message["id"] in _sending else message.get("delivered") is True
    return tour


def _event() -> str:
    return f"event: tour\ndata: {json.dumps({'tour': _as_shown(_load())})}\n\n"


def tell(event: str) -> None:
    """To every VS Code that is connected."""
    for queue in list(_subscribers):
        if queue.full():
            queue.get_nowait()      # each event is whole, so the oldest can go
        queue.put_nowait(event)


def on_connect(event) -> None:
    _first.append(event)


def _changed() -> None:
    """To VS Code the tour itself; to the pages that it changed, and they read it again."""
    tell(_event())
    comments._publish({"type": "tour"})


def _save(tour: dict) -> None:
    morning._write(FILE, tour)
    _changed()


def _overtaken() -> None:
    for _, _, answer in _waiting:
        if not answer.done():
            answer.set_result((False, "the tour moved on before VS Code answered"))


# ---- routes ----

def _refused(problems: list[str]) -> JSONResponse:
    more = len(problems) - morning.PROBLEMS_SHOWN
    return JSONResponse({"detail": "the tour was not stored, and nothing was changed",
                         "problems": problems[:morning.PROBLEMS_SHOWN] + ([f"and {more} more"] if more > 0 else [])}, status_code=422)


def _waits_for_another(tour: dict) -> bool:
    """Whether the owner waits there for an answer of an assistant other than the one that asks, and one that can give it."""
    whose, asking = tour.get("persona"), personas.current.get()
    if tour["state"] != "open" or whose == (asking["id"] if asking else None) or (whose and not comments._persona(whose)):
        return False
    return any(stop["messages"] and stop["messages"][-1]["by"] == "owner" for stop in tour["stops"])


@router.post("/api/tour")
async def put_tour(request: Request):
    """The assistant's. The same id again is the same tour put right: it stays on its stop, and a stop with the same
    file and title keeps what was said on it."""
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, f"a tour is at most {MAX_BYTES // 1024} KB: shorten its notes")
    try:
        sent = json.loads(raw)
    except (ValueError, RecursionError):
        return _refused(["the body is not JSON"])
    tour, problems = check(sent)
    if problems:
        return _refused(problems)
    old, at = _load(), 1
    if old and old["id"] != tour["id"] and _waits_for_another(old):
        raise HTTPException(409, f"{old.get('as') or comments.ASSISTANT} has not yet answered what {comments.OWNER} wrote on the tour that is up: "
                                 "put yours up when that is answered, or when that tour is ended")
    if old and old["id"] == tour["id"]:
        at = min(old["at"], len(tour["stops"]))
        said = [stop for stop in old["stops"] if stop["messages"]]
        for stop in tour["stops"]:
            same = next((s for s in said if (s["file"], s["title"]) == (stop["file"], stop["title"])), None)
            if same:
                said.remove(same)
                stop["messages"] = same["messages"]
    _overtaken()
    _save({**tour, "at": at, "state": "open", **personas.signature()})
    return {"ok": True, "id": tour["id"]}


@router.get("/api/tour")
async def get_tour():
    return JSONResponse({"tour": _as_shown(_load())}, headers={"Cache-Control": "no-store"})


@router.get("/api/tour/stream")
async def stream(request: Request):
    if len(_subscribers) >= MAX_SUBSCRIBERS:
        raise HTTPException(429, "too many open tour streams")
    queue: asyncio.Queue = asyncio.Queue(maxsize=8)
    _subscribers.add(queue)

    async def gen():
        try:
            yield _event() + "".join(also() for also in _first)
            while not await request.is_disconnected():
                try:
                    yield await asyncio.wait_for(queue.get(), BEAT_S)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            _subscribers.discard(queue)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/api/tour/go")
async def go(body: dict):
    """{n} or {to: "next" | "back"}, from the page, VS Code or the assistant."""
    n, to = body.get("n"), body.get("to")
    if not ((type(n) is int and to is None) or (n is None and to in ("next", "back"))):
        raise HTTPException(400, 'give n, the number of a stop, or to: "next" or "back"')
    tour = _current()
    if tour["state"] != "open":
        raise HTTPException(409, "the tour has ended")
    count = len(tour["stops"])
    if to:
        n = tour["at"] + (1 if to == "next" else -1)
    if not 1 <= n <= count:
        if to:
            raise HTTPException(409, f"this is the {'last' if to == 'next' else 'first'} stop")
        raise HTTPException(409, f"this tour has stops 1 to {count}")
    _overtaken()
    answer = asyncio.get_running_loop().create_future()
    waiter = (tour["id"], n, answer)
    _waiting.append(waiter)
    try:
        _save({**tour, "at": n})
        shown, why = await asyncio.wait_for(answer, ANSWER_S)
    except asyncio.TimeoutError:
        shown, why = False, (f"VS Code did not answer in {ANSWER_S} seconds, so whether it is showing there is not known" if _subscribers
                             else "no VS Code is connected to the writer")
    finally:
        _waiting.remove(waiter)
    return {"ok": True, "at": n, "shown": shown, **({"why": why} if why else {})}


@router.post("/api/tour/shown")
async def shown(body: dict):
    """VS Code's: {id, n, ok, why?}. Answers ok false when nothing was waiting for it."""
    ok, why = body.get("ok"), body.get("why") or ""
    if not isinstance(ok, bool) or not isinstance(why, str):
        raise HTTPException(400, "ok must be true or false, and why must be text")
    heard = False
    for ident, n, answer in _waiting:
        if (body.get("id"), body.get("n")) == (ident, n) and not answer.done():
            answer.set_result((ok, "" if ok else why[:WHY_CAP] or "VS Code could not show it"))
            heard = True
    return {"ok": heard}


def _on_stop(body: dict) -> tuple[dict, int, dict, str]:
    """(the tour, the stop's number, the stop, the text) of a message."""
    text = body.get("text")
    text = text.strip() if isinstance(text, str) else ""
    wrong = morning._text(TEXT_CAP)(text)
    if wrong:
        raise HTTPException(413 if len(text) > TEXT_CAP else 400, f"text {wrong}")
    tour, n = _current(), body.get("n")
    if type(n) is not int or not 1 <= n <= len(tour["stops"]):
        raise HTTPException(404, f"the tour has no stop with that number: it has stops 1 to {len(tour['stops'])}")
    stop = tour["stops"][n - 1]
    if len(stop["messages"]) >= MESSAGES_MAX:
        raise HTTPException(429, "there are too many messages on this stop")
    return tour, n, stop, text


def message(tour: dict, n: int, before: list[dict], new: dict) -> str:
    """What the assistant is sent when the owner writes on a stop. The way to answer is at the end and is never cut."""
    stop = tour["stops"][n - 1]
    on_line = f", on line {new['line']}" if "line" in new else ""
    head = [f"{comments.OWNER} wrote on stop {n} of {len(tour['stops'])} of the code tour {comments._shown(tour['title'])}.",
            comments.QUOTE_NOTE, "",
            f"The stop {comments._shown(stop['title'])}: file {comments._shown(stop['file'])}, lines {stop['lines'][0]} to {stop['lines'][1]} "
            f"{'as they were before' if stop['side'] == 'before' else 'as changed'}, in {comments._shown(tour['repo'])}.",
            "Its note:", comments._words(stop["note"], 1800)]
    newest = ["", f"{comments.OWNER} has just written{on_line}:",
              comments._words(new["text"], 4000)]
    tail = ["", f"Answer on the stop, not in chat: use the code_tour_reply tool (tour {tour['id']}, n {n}), or post your reply with:",
            comments.curl_command(REPLY_URL, {"tour": tour["id"], "n": n, "text": "<your reply>"})]
    room = comments.MESSAGE_CAP - comments._size("\n".join(head + newest + tail)) - 100
    earlier: list[str] = []
    for said in reversed(before[-EARLIER:]):
        block = [f"{comments.ASSISTANT if said['by'] == 'assistant' else comments.OWNER} wrote:", comments._words(said["text"], 600)]
        room -= comments._size("\n".join(block)) + 1
        if room < 0:
            break
        earlier = block + earlier
    return comments._clip("\n".join(head + (["", "Earlier on this stop:", *earlier] if earlier else []) + newest + tail), comments.MESSAGE_CAP)


def _told(ident: str, delivered: bool) -> None:
    """On the loop, so that nothing else is between the read and the write."""
    _sending.discard(ident)
    tour = _load()
    for stop in tour["stops"] if tour else []:
        for said in stop["messages"]:
            if said["id"] == ident:
                said["delivered"] = delivered
                _save(tour)


@router.post("/api/tour/say")
async def say(body: dict, request: Request):
    """The owner's: {n, text, line?}."""
    morning._owner_only(request)
    line = body.get("line")
    if line is not None and not _number(line):
        raise HTTPException(400, "line must be a line number, from 1")
    tour, n, stop, text = _on_stop(body)
    before = list(stop["messages"])
    entry = {"id": uuid.uuid4().hex[:12], "by": "owner", "text": text, "at": time.time(), "delivered": False,
             **({"line": line} if line else {})}
    stop["messages"].append(entry)
    _sending.add(entry["id"])
    _save(tour)
    if comments._persona(tour.get("persona")):      # it waits in the inbox of the assistant whose tour it is
        _told(entry["id"], True)
        comments._inbox_changed()
        return {"ok": True, "id": entry["id"]}
    sent = asyncio.get_running_loop().run_in_executor(None, comments._deliver, message(tour, n, before, entry))
    sent.add_done_callback(lambda done: _told(entry["id"], not done.cancelled() and done.result()))
    return {"ok": True, "id": entry["id"]}


@router.post("/api/tour/reply")
async def reply(body: dict):
    """The assistant's: {n, text, tour? (the id of the tour it answers on)}. A named assistant answers on its own tour."""
    tour, _, stop, text = _on_stop(body)
    asking = personas.current.get()
    if body.get("tour") not in (None, tour["id"]) or (asking and tour.get("persona") != asking["id"]):
        raise HTTPException(409, "the tour you answer on is no longer the one that is up")
    entry = {"id": uuid.uuid4().hex[:12], "by": "assistant", "text": text, "at": time.time(), **personas.signature()}
    stop["messages"].append(entry)
    _save(tour)
    return {"ok": True, "id": entry["id"]}


def inbox(ident: str) -> list[dict]:
    """The stops of a persona's tour where the owner has the last word."""
    tour = _load()
    if not tour or tour.get("persona") != ident:
        return []
    return [{"kind": "tour", "tour": tour["id"], "n": n, "title": stop["title"], "file": stop["file"], "lines": stop["lines"], "at": stop["messages"][-1]["at"],
             "thread": [{"who": comments.OWNER if m["by"] == "owner" else m.get("as") or comments.ASSISTANT, "text": m["text"], "at": m["at"]} for m in stop["messages"]]}
            for n, stop in enumerate(tour["stops"], 1) if stop["messages"] and stop["messages"][-1]["by"] == "owner"]


@router.post("/api/tour/end")
async def end():
    tour = _current()
    _overtaken()
    _save({**tour, "state": "ended"})
    return {"ok": True}


if features.FEATURES["code"].offered:      # without VS Code, and on a guest or school instance, there are no such routes
    registry.route(router)
