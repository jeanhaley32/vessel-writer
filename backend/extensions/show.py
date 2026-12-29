"""Show: the assistant points the owner at a document, and at places in it (writer-mcp's doc_show).

POST /api/show finds the passages in the document's text as it is now and says so on the comments' stream, which every
page already holds. A page acts on it only while the focus is in its chat; the server is not told whether one did, and
keeps nothing. The highlights are the pages' own and never part of a document. A guest or a school instance has none of
it: there the one at the page is not the one the assistant works for.
"""
from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, HTTPException

import school
import siteconfig

from . import comments, registry

router = APIRouter()
PASSAGES_MAX = 8
PATH_CAP, HEADING_CAP, QUOTE_CAP, BEFORE_CAP, NOTE_CAP = 512, 300, 1000, 200, 80
MATCHES_MAX = 100

_document = None      # set by the app: path -> (the document's own path, its text now), or None when it is not live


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


@router.post("/api/show")
async def show(body: dict):
    """{path, heading?, quote?, before?, occurrence?, passages?: [{quote, before?, occurrence?, note?}]}, or {clear: true}."""
    if _flag(body, "clear"):
        comments._publish({"type": "show", "id": uuid.uuid4().hex[:12], "clear": True})
        return {"ok": True, "cleared": True}
    name = _words(body, "path", PATH_CAP)
    if not name:
        raise HTTPException(400, "path is required")
    found = _document(name)
    if found is None:
        raise HTTPException(404, "there is no such document")
    event, told = _asked_for(body, found[0], _plain(found[1]))
    comments._publish(event)
    return {"ok": True, **told, "page": "unknown: a page shows it only while the focus is in its chat, and does not report back"}


if not (siteconfig.GUEST or school.enabled()):
    registry.route(router)
