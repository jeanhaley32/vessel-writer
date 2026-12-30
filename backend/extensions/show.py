"""Show: the assistant points the owner at a document and at places in it, or at the Morning page (writer-mcp's doc_show).

POST /api/show finds the passages in the document's text as it is now and says so on the comments' stream, which every
page already holds. A page acts on it only while the focus is in its chat. Each page that hears it answers
(/api/show/answer) with what it did: shown, or not and why, in a code, never in text of its own. The request waits a few
seconds for that, longer while a page says it is opening the document, and says in words what came of it. A page that
did not answer is not said to have failed.

Nothing is kept once the request is answered, and the highlights are the pages' own, never part of a document. What is
kept is the owner's switch, "Follow", in <state dir>/show.json: off, the pages are not told. A guest or a school instance
has none of it: there the one at the page is not the one the assistant works for.
"""
from __future__ import annotations

import asyncio
import re
import uuid

from fastapi import APIRouter, HTTPException, Request, Response

import school
import siteconfig

from . import comments, features, morning, registry, statefile

router = APIRouter()
_STATE = "show"
PASSAGES_MAX = 8
PATH_CAP, HEADING_CAP, QUOTE_CAP, BEFORE_CAP, NOTE_CAP = 512, 300, 1000, 200, 80
MATCHES_MAX = 100
ANSWER_S = 3         # how long the pages have to answer
OPENING_S = 10       # and one that says it is opening the document

# Why a page did not show it, as the assistant is told. The pages send the name alone.
REASONS = {
    "away": "the window or tab was not the one in use",
    "document": "the cursor was in the document, not the chat",
    "list": "the focus was in the document list, not the chat",
    "comments": "the focus was in the comments, not the chat",
    "tickets": "the focus was in the tickets, not the chat",
    "figures": "the focus was in the figures, not the chat",
    "terminal": "the focus was in the terminal, not the chat",
    "toolbar": "the focus was on a button or bar of the page, not the chat",
    "dialog": "the focus was in a dialog or menu",
    "figure": "the focus was on a figure being edited",
    "nowhere": "nothing had the focus: the cursor was not in the chat",
    "elsewhere": "the focus was in another part of the page, not the chat",
    "part": "that window is one part of the writer on its own, with no document beside it",
    "morning": "the focus was on the Morning page, not in the chat or a conversation there",
    "writing": "something half written would have been covered",
    "version": "an earlier version of the document was on show",
    "opening": "another document was already being opened",
    "left": "the focus left the chat while the document was opening",
    "replaced": "a newer show took its place",
    "open_failed": "the document would not open",
    "save_failed": "the document on show could not be saved, so it stayed",
    "covered": "on that small screen something was over the document",
    "missing": "nothing that was asked for could be lit in the document",
    "sight": "it could not be brought into sight",
    "unloaded": "that window was opened without the Morning page: a reload brings it",
    "reading": "a book was open to be read, over the document",
    "code": "the Code view was up, over the document",
    "editor": "the cursor was in VS Code, not the chat",
    "no_code": "that window has no Code view: it is too small, or was opened before it was there",
    "unread": "the Morning page came up, but that day could not be read",
    "row": "the Morning page came up, but the row was not on it",
}
NOT_IN_USE = ("away", "part")      # said only where no page has more to say
MISSED = {"missing": "not in the document as the page has it", "unmarked": "its block is bright, but the words could not be marked in the rendered view"}

_document = None      # set by the app: path -> (the document's own path, its text now), or None when it is not live
_waiting: dict[str, "_Heard"] = {}      # the requests that wait for the pages, by the id of their event


def bind(document) -> None:
    global _document
    _document = document


# ---- finding ----

def _plain(text: str) -> str:
    """With the line ends the editor has."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _all(text: str, needle: str) -> list[int]:
    found, at = [], text.find(needle)
    while at >= 0 and len(found) < MATCHES_MAX:
        found.append(at)
        at = text.find(needle, at + 1)
    return found


def occurrences(text: str, quote: str, before: str = "") -> list[tuple[int, int]]:
    """Where `quote` is in `text`, with `before` just ahead of it if given: exactly, or else with any run of white
    space for another, as a quote taken from the rendered view has it."""
    spans = [(at, at + len(quote)) for at in _all(text, quote)]
    if not spans:
        flat, places = [], []
        for i, ch in enumerate(text):
            if ch.isspace():
                if flat and flat[-1] == " ":
                    continue
                ch = " "
            flat.append(ch)
            places.append(i)
        needle = " ".join(quote.split())
        spans = [(places[at], places[at + len(needle) - 1] + 1) for at in _all("".join(flat), needle)] if needle else []
    lead = " ".join(before.split())
    if lead:
        spans = [(start, end) for start, end in spans
                 if " ".join(text[max(0, start - 4 * BEFORE_CAP):start].split()).endswith(lead)]
    return spans


_FENCE = re.compile(r" {0,3}(```+|~~~+)")
_ATX = re.compile(r" {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
_UNDERLINE = re.compile(r" {0,3}(=+|-+)[ \t]*$")


def headings(text: str) -> list[tuple[int, str]]:
    """(line, title) of each markdown heading, lines counted from 1."""
    found, fence, lines = [], "", text.split("\n")
    for n, line in enumerate(lines, 1):
        mark = _FENCE.match(line)
        if mark and (not fence or mark[1].startswith(fence)):
            fence = "" if fence else mark[1]
            continue
        if fence:
            continue
        atx = _ATX.match(line)
        if atx:
            found.append((n, atx[1]))
        elif line.strip() and n < len(lines) and _UNDERLINE.match(lines[n]) and (n == 1 or not lines[n - 2].strip()):
            found.append((n, line.strip()))
    return found


def _section_end(text: str, heads: list[tuple[int, str]], start: int) -> int:
    """The last line of the section whose heading is on line `start`."""
    lines = text.split("\n")

    def level(n):
        hashes = re.match(r" {0,3}(#+)", lines[n - 1])
        return len(hashes[1]) if hashes else 1 if lines[n].lstrip().startswith("=") else 2
    return next((n - 1 for n, _ in heads if n > start and level(n) <= level(start)), len(lines))


def _bare(title: str) -> str:
    """A heading's words, without the markdown around them."""
    title = re.sub(r"!?\[\[?([^\]]*)\]\]?(?:\([^)]*\))?", r"\1", title)
    return " ".join(re.sub(r"[*_`~]", "", title).split()).casefold()


def _units(text: str) -> int:
    """A length as the browser counts it."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def _place(text: str, start: int, end: int) -> dict:
    head = text.rfind("\n", 0, start) + 1
    return {"line": text.count("\n", 0, start) + 1, "col": _units(text[head:start]), "quote": text[start:end]}


# ---- what the pages answer ----

class _Heard:
    def __init__(self, pages: int):
        self.pages = pages                     # how many streams it was published to
        self.answers: dict[str, dict] = {}     # page -> what it did
        self.opening: set[str] = set()         # pages that are opening the document
        self.changed = asyncio.Event()

    @property
    def busy(self) -> bool:
        return bool(self.opening - self.answers.keys())

    @property
    def settled(self) -> bool:
        if any(a["shown"] for a in self.answers.values()):
            return True
        return len(self.answers) >= self.pages and not self.busy


async def _publish_and_hear(event: dict) -> _Heard:
    heard = _Heard(comments.listeners())
    _waiting[event["id"]] = heard
    try:
        comments._publish(event)
        clock = asyncio.get_running_loop().time
        start = clock()
        while not heard.settled:
            left = start + (OPENING_S if heard.busy else ANSWER_S) - clock()
            if left <= 0:
                break
            heard.changed.clear()
            try:
                await asyncio.wait_for(heard.changed.wait(), left)
            except asyncio.TimeoutError:
                pass
    finally:
        del _waiting[event["id"]]
    return heard


def _pages(n: int) -> str:
    return f"{n} page" if n == 1 else f"{n} pages"


def _outcome(heard: _Heard) -> dict:
    """What came of it: `shown` true, false, or null where no page's answer says."""
    out = {"pages": heard.pages, "answered": len(heard.answers)}
    if not heard.pages:
        return {**out, "shown": False, "reason": "no page of the writer was open"}
    shown = next((a for a in heard.answers.values() if a["shown"]), None)
    if shown:
        rest = {k: shown[k] for k in ("view", "lit", "missed") if k in shown}
        return {**out, "shown": True, "reason": f"shown in the {'rendered view' if shown.get('view') == 'preview' else 'editor'}", **rest}
    if heard.busy:
        return {**out, "shown": None, "reason": "no answer: a page said it was opening the document and had not finished when the wait ended"}
    if not heard.answers:
        return {**out, "shown": None, "reason": f"no answer: {_pages(heard.pages)} connected and none answered, so whether anything was shown is not "
                "known. It may be an older version of the page (a reload brings it up to date), the earlier writer or an editor plugin"}
    said = sorted((a["reason"] for a in heard.answers.values()), key=lambda r: r in NOT_IN_USE)
    silent = heard.pages - len(heard.answers)
    more = f" ({_pages(silent)} more did not answer)" if silent > 0 else ""
    return {**out, "shown": False, "reason": REASONS[said[0]] + more}


@router.post("/api/show/answer")
async def answer(body: dict):
    """A page's: {id, page, opening: true}, then {id, page, shown, reason?, view?, lit?, missed?: [{n, why}]}."""
    ident, page = body.get("id"), body.get("page")
    if not isinstance(ident, str) or not isinstance(page, str) or not 0 < len(page) <= 64:
        raise HTTPException(400, "id and page are required")
    heard = _waiting.get(ident)
    if heard is None or (page not in heard.answers and len(heard.answers) >= heard.pages):
        return {"ok": False}      # the wait is over
    if _flag(body, "opening"):
        heard.opening.add(page)
    else:
        said = {"shown": _flag(body, "shown")}
        if not said["shown"]:
            reason = body.get("reason")
            if not isinstance(reason, str) or reason not in REASONS:
                raise HTTPException(400, "reason must be one of the reasons")
            said["reason"] = reason
        if body.get("view") in ("editor", "preview"):
            said["view"] = body["view"]
        number = lambda n: type(n) is int and 0 < n <= PASSAGES_MAX
        lit, missed = body.get("lit", []), body.get("missed", [])
        if not isinstance(lit, list) or not all(map(number, lit)) or not isinstance(missed, list) or not all(
                isinstance(m, dict) and number(m.get("n")) and m.get("why") in MISSED for m in missed):
            raise HTTPException(400, "lit and missed are by the passages' numbers")
        said["lit"] = lit[:PASSAGES_MAX]
        said["missed"] = [{"number": m["n"], "why": MISSED[m["why"]]} for m in missed[:PASSAGES_MAX]]
        heard.answers[page] = said
    heard.changed.set()
    return {"ok": True}


# ---- the request ----

def _words(holder: dict, key: str, cap: int, where: str = "") -> str:
    value = holder.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise HTTPException(400, f"{where}{key} must be text")
    if len(value) > cap:
        raise HTTPException(400, f"{where}{key} is longer than {cap} characters")
    try:
        value.encode()
    except UnicodeEncodeError:
        raise HTTPException(400, f"{where}{key} has a broken character in it") from None
    return _plain(value).strip()


def _flag(body: dict, key: str) -> bool:
    value = body.get(key, False)
    if not isinstance(value, bool):
        raise HTTPException(400, f"{key} must be true or false")
    return value


def _wanted(holder: dict, text: str, where: str = "") -> tuple[tuple[int, int] | None, int]:
    """The span `holder`'s quote means, or None, and how many times the quote was found."""
    quote = _words(holder, "quote", QUOTE_CAP, where)
    if not quote:
        raise HTTPException(400, f"{where}quote is missing")
    nth = holder.get("occurrence")
    if nth is not None and (type(nth) is not int or nth < 1):
        raise HTTPException(400, f"{where}occurrence counts from 1")
    spans = occurrences(text, quote, _words(holder, "before", BEFORE_CAP, where))
    at = (nth or 1) - 1
    return (spans[at] if at < len(spans) else None), len(spans)


def _asked_for(body: dict, path: str, text: str) -> tuple[dict, dict]:
    """The event the pages are told, and what the caller is told about finding it."""
    event = {"type": "show", "id": uuid.uuid4().hex[:12], "path": path, "passages": []}
    told: dict = {"path": path}
    passages = body.get("passages") or []
    if not isinstance(passages, list) or len(passages) > PASSAGES_MAX:
        raise HTTPException(400, f"passages must be a list of at most {PASSAGES_MAX}")
    event["of"] = len(passages)      # one alone is drawn without a number
    for n, passage in enumerate(passages, 1):
        where = f"passage {n}: "
        if not isinstance(passage, dict):
            raise HTTPException(400, f"{where}must have a quote")
        note = " ".join(_words(passage, "note", NOTE_CAP, where).split())
        span, times = _wanted(passage, text, where)
        told.setdefault("passages", []).append({"number": n, "found": span is not None, "times": times})
        if span:
            event["passages"].append({"n": n, **_place(text, *span), **({"note": note} if note else {})})
    heads = headings(text)
    heading = _words(body, "heading", HEADING_CAP)
    if heading:
        name = _bare(heading.lstrip("#"))
        found = next(((line, title) for line, title in heads if _bare(title) == name), None)
        told["heading_found"] = found is not None
        if found:
            event["heading"] = {"line": found[0], "to": _section_end(text, heads, found[0])}
            event["section"] = found[1]
    if _words(body, "quote", QUOTE_CAP):
        span, times = _wanted(body, text)
        told["quote_found"], told["quote_times"] = span is not None, times
        if span:
            event["target"] = _place(text, *span)
    first = event.get("target") or (event["passages"][0] if event["passages"] else None)
    if "section" not in event and first:
        above = [title for line, title in heads if line <= first["line"]]
        if above:
            event["section"] = above[-1]
    if "section" in event:
        event["section"] = event["section"][:HEADING_CAP]
    return event, told


async def _show_morning(body: dict) -> dict:
    if any(body.get(key) for key in ("path", "heading", "quote", "passages")):
        raise HTTPException(400, "morning takes a date and a row, and nothing of a document")
    day, row = _words(body, "date", 10), _words(body, "row", 200)
    told: dict = {"ok": True}
    no = lambda reason: {**told, "shown": False, "reason": reason, "pages": comments.listeners(), "answered": 0}
    if not features.enabled("morning"):
        return no("the Morning page is switched off")
    at = morning.place(day, row)
    told["date"] = at["date"]
    if at["hidden"]:
        return no("that is private, and Hide private is on")
    if not _follows():
        return no("the owner has Follow switched off")
    # a type of its own, which a page from before this leaves alone
    out = _outcome(await _publish_and_hear({"type": "show_morning", "id": uuid.uuid4().hex[:12], "date": at["date"],
                                            "latest": at["latest"], "part": at["part"], "row": row}))
    if out["shown"]:
        out = {"pages": out["pages"], "answered": out["answered"], "shown": True, "reason": "shown on the Morning page"}
    return {**told, **out}


@router.post("/api/show")
async def show(body: dict):
    """{path, heading?, quote?, before?, occurrence?, passages?: [{quote, before?, occurrence?, note?}]},
    {morning: true, date?, row?} for the Morning page, the latest without a date, or {clear: true}.
    The answer has `shown` (true, false, or null where no page's answer says), `reason` in words, `pages` and `answered`."""
    if _flag(body, "clear"):
        out = _outcome(await _publish_and_hear({"type": "show", "id": uuid.uuid4().hex[:12], "clear": True}))
        if out["shown"]:
            out = {"pages": out["pages"], "answered": out["answered"], "shown": True, "reason": "the marks are off"}
        return {"ok": True, **out}
    if _flag(body, "morning"):
        return await _show_morning(body)
    name = _words(body, "path", PATH_CAP)
    if not name:
        raise HTTPException(400, "path is required")
    found = _document(name)
    if found is None:
        raise HTTPException(404, "there is no such document")
    event, told = _asked_for(body, found[0], _plain(found[1]))
    wanted = any(body.get(key) for key in ("passages", "heading", "quote"))
    if not _follows():
        return {"ok": True, **told, "shown": False, "reason": "the owner has Follow switched off", "pages": comments.listeners(), "answered": 0}
    out = _outcome(await _publish_and_hear(event))
    if out["shown"] and wanted and not (event["passages"] or event.get("heading") or event.get("target")):
        out = {"pages": out["pages"], "answered": out["answered"], "shown": False,
               "reason": "the document was opened, but nothing that was asked for was found in it"}
    unfound = [{"number": p["number"], "why": "not found in the document"} for p in told.get("passages", []) if not p["found"]]
    if unfound:
        out["missed"] = sorted(out.get("missed", []) + unfound, key=lambda m: m["number"])
    return {"ok": True, **told, **out}


# ---- the owner's switch ----

def _follows() -> bool:
    return statefile.load(_STATE, {}).get("follow") is not False


@router.get("/api/show")
async def state(response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"follow": _follows()}


@router.post("/api/show/follow")
async def follow(body: dict, request: Request):
    """The switch, for every device. It is the owner's: the assistant's token may not turn it."""
    if getattr(request.state, "role", None) == "assistant":
        raise HTTPException(403, "only the owner can switch this")
    on = body.get("follow")
    if not isinstance(on, bool):
        raise HTTPException(400, "follow must be true or false")
    statefile.save(_STATE, {"follow": on})
    comments._publish({"type": "show_follow", "follow": on})
    return {"ok": True, "follow": on}


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
