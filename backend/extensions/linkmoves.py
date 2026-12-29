"""Links that a rename or a move would leave behind: which documents have them, and updating them.

    GET  /api/move/links?old=&new=&kind=document|folder&here=
         {"documents": [{"path", "own", "links": [{"from", "to"}]}], "seen"}
    POST /api/move/links {"old", "new", "kind", "here", "seen", "documents": [path]}
         {"updated": [path], "failed": [{"path", "reason"}]}

Both come after POST /api/move. Nothing is changed but what a POST names, and `seen`, from the GET, ties it to what was
moved: after a second move, or when the old name is taken again, it is refused. Documents in hidden folders are not read,
named or changed. A guest and a student have neither route (guest.py, school.py list what they have).
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from doclinks import Documents, name_of
from linkrewrite import Move, changes
from vfs import norm

from . import comments, hidden, registry

log = logging.getLogger("vessel-writer.ext")
router = APIRouter()
_vfs = _text_of = _rewrite = None
_CODE_NAMES = {"makefile", "gnumakefile", "dockerfile", "containerfile", "gemfile", "rakefile"}      # as static/code.js


def bind(vfs, text_of, rewrite) -> None:
    """text_of(path) is a document's text now, or None. rewrite(path, splices_for) makes the splices that
    splices_for(text) gives to the document as it is when its turn comes, as any edit is made."""
    global _vfs, _text_of, _rewrite
    _vfs, _text_of, _rewrite = vfs, text_of, rewrite


def _is_markdown(path: str, text: str) -> bool:
    name = name_of(path).lower()
    return name.endswith((".md", ".markdown")) or "." not in name and name not in _CODE_NAMES and not text.startswith("#!")


def _visible(documents: list[dict]) -> list[dict]:
    return hidden.visible({"folders": [], "documents": documents})["documents"]


def _refuse(detail: str) -> HTTPException:
    return HTTPException(409, detail)


def _moved_paths(old: str, new: str, kind: str, documents: list[dict], at: float) -> dict[str, str]:
    """Old path -> new path, for what was moved: what is at `new` now and was there by `at`."""
    there = [d["path"] for d in documents if d["created_at"] <= at]
    if kind == "folder":
        if _vfs.live_documents(old) or _vfs.folders_in(old):
            raise _refuse("something else is at the old name now")
        return {old + path[len(new):]: path for path in there if path.startswith(new + "/")}
    if _vfs.has_document(old):
        raise _refuse("something else is at the old name now")
    if new not in there:
        raise _refuse("it has been moved again")
    return {old: new}


def _identity(documents: list[dict], moved: dict[str, str]) -> str:
    """Tells the documents that were moved from others that have their names later."""
    made = {d["path"]: d["created_at"] for d in documents}
    return hashlib.sha256(json.dumps(sorted((path, made[path]) for path in moved.values())).encode()).hexdigest()[:24]


def _without_old_name(document: dict, old: str) -> dict:
    """A title is the file's first name until someone gives another, and a rename leaves it. A link that only still
    works through it is one to update."""
    title = document.get("title") or ""
    stale = name_of(old) != name_of(document["path"]) and (title.lower().endswith(".md") or title == name_of(old))
    return {**document, "title": ""} if stale else document


def _as_made(old: str, new: str, kind: str, here: str, at: float) -> tuple[Move, str]:
    """The move as it stands now, checked, and the identity of what it moved."""
    everything = _vfs.tree()
    moved = _moved_paths(old, new, kind, everything, at)
    came_from = {new_path: old_path for old_path, new_path in moved.items()}
    before = _visible([{**d, "path": came_from.get(d["path"], d["path"])} for d in everything])
    after = _visible([_without_old_name(d, came_from[d["path"]]) if d["path"] in came_from else d for d in everything])
    newer = frozenset(d["path"] for d in after if d["created_at"] > at)
    return Move(Documents(before), Documents(after), moved, newer, here), _identity(everything, moved)


def _ends(old: str, new: str) -> tuple[str, str]:
    old, new = norm(old), norm(new)
    if not old or not new or old == new:
        raise HTTPException(400, "give the old and the new path")
    return old, new


def _plan(move: Move, texts: dict[str, str]) -> list[dict]:
    came_from = {new: old for old, new in move.moved.items()}
    documents = []
    for path, text in texts.items():
        found = changes(text, came_from.get(path, path), path, move)
        if found:
            documents.append({"path": path, "own": path in came_from, "links": [{"from": c.old, "to": c.new} for c in found]})
    return documents


@router.get("/api/move/links")
async def links_to_update(old: str, new: str, kind: Literal["document", "folder"], here: str = ""):
    old, new = _ends(old, new)
    at = time.time()
    move, identity = _as_made(old, new, kind, here, at)
    # the texts are read here, where the live documents may be touched; looking through them is work for a thread
    texts = {path: text for path in sorted(move.after.paths) if (text := _text_of(path)) is not None and _is_markdown(path, text)}
    return {"documents": await asyncio.to_thread(_plan, move, texts), "seen": f"{at!r}:{identity}"}


class UpdateBody(BaseModel):
    old: str
    new: str
    kind: Literal["document", "folder"]
    here: str = ""
    seen: str = Field(max_length=100)
    documents: list[str] = Field(max_length=10000)


@router.post("/api/move/links")
async def update_links(body: UpdateBody):
    old, new = _ends(body.old, body.new)
    stamp, _, identity = body.seen.partition(":")
    try:
        at = float(stamp)
    except ValueError:
        raise HTTPException(400, "seen is not from GET /api/move/links")

    def as_asked() -> Move:
        move, now = _as_made(old, new, body.kind, body.here, at)
        if now != identity:
            raise _refuse("it has been moved again")
        return move

    as_asked()
    updated, failed = [], []
    for path in dict.fromkeys(norm(p) for p in body.documents):
        try:
            changed, stuck = await _update(path, as_asked)
        except HTTPException as e:
            failed.append({"path": path, "reason": e.detail})
        except Exception:
            log.exception("could not update the links in %s", path)
            failed.append({"path": path, "reason": "the server could not write it"})
        else:
            if changed:
                updated.append(path)
            if stuck:
                failed.append({"path": path, "reason": "a link in it cannot be written for the new name"})
    return {"updated": updated, "failed": failed}


async def _update(path: str, as_asked) -> tuple[bool, bool]:
    """Whether the document was changed, and whether a link in it had to be left."""
    stuck = False

    def splices_for(text: str) -> list[tuple[int, int, str]]:
        nonlocal stuck
        move = as_asked()      # with no wait before the text is written: nothing can move in between
        if path not in move.after.paths:
            raise HTTPException(404, "it is not there any more")
        if not _is_markdown(path, text):
            return []
        was_at = next((old for old, new in move.moved.items() if new == path), path)
        found = changes(text, was_at, path, move)
        stuck = any(c.new is None for c in found)
        return [(c.at, len(c.old), c.new) for c in found if c.new is not None]

    return await _rewrite(path, splices_for), stuck


def _on_repath(documents: dict, **_) -> None:
    """Links that named a renamed document by its old name, in the stored text. This runs before anything is served, so
    there is no live session to write into, and what is replaced stays in the history."""
    everything = _vfs.tree()
    came_from = {new: old for old, new in documents.items()}
    before = [{**d, "path": came_from.get(d["path"], d["path"])} for d in everything]
    after = [_without_old_name(d, came_from[d["path"]]) if d["path"] in came_from else d for d in everything]
    move = Move(Documents(before), Documents(after), documents)
    for path in sorted(move.after.paths):
        try:
            text = _vfs.read(path)["content"]
            found = changes(text, came_from.get(path, path), path, move) if _is_markdown(path, text) else []
            updated = text
            for change in reversed([c for c in found if c.new is not None]):
                updated = updated[:change.at] + change.new + updated[change.at + len(change.old):]
            if updated == text:
                continue
            if any(now is None for _, now in comments.moved_quotes(path, text, updated, reworded=True)):
                log.warning("left the links in %r as they were: a proposed change quotes one of them", path)
                continue
            comments.follow_text(path, text, updated, reworded=True)
            _vfs.save(path, updated, keep_previous=True)
        except Exception as e:      # a document that cannot be read or written stays as it is
            log.warning("could not update the links in %r (%s)", path, type(e).__name__)


registry.on("on_repath", _on_repath)
registry.route(router)
