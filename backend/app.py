"""vessel-writer backend.

A tiny FastAPI app: serves the distraction-free editor SPA and a small JSON API
over the virtual filesystem / blob store. Deliberately a thin core so features
bolt on as extensions (see extensions/) without touching this file.

Run:  ./run.sh   (configuration: siteconfig.py and docs/configuration.md)
"""
from __future__ import annotations

import asyncio
import base64
import collections
import datetime
import hashlib
import html
import json
import logging
import multiprocessing
import os
import secrets
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qs

from anyio import from_thread
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask
from starlette.routing import Match
from pydantic import BaseModel, Field
from pycrdt import Doc, Text

import auth
import commentfollow
import commenttables
import exporter
import guest
import livekeep
import school
import mergework
import personas
import pycrdt
import siteconfig
import snapshotlock
import textclean
import textdiff
from blobstore import BlobDamaged
from vfs import VFS, BadPath, norm as _norm
from extensions import features, registry
from extensions import ingestion
from extensions import hidden
from extensions import linkmoves
from extensions import comments
from extensions import board as boards
from extensions import show
from extensions import actionnodes
from extensions import typst_kits
from extensions import typst_standalone

log = logging.getLogger("vessel-writer")
ROOT = siteconfig.WRITER_ROOT
STATIC = Path(__file__).resolve().parent.parent / "static"

auth.check_bind(os.environ.get("WRITER_HOST", "127.0.0.1"))
if school.enabled() and not auth.enabled():
    raise SystemExit("vessel-writer: SCHOOL_MODE needs WRITER_TOKEN, which is how the assistant reaches the lessons")
if siteconfig.GUEST and not auth.enabled():
    raise SystemExit("vessel-writer: WRITER_GUEST needs WRITER_TOKEN, which is how its owner and assistant are told from others")
if school.enabled() and school.missing_settings():
    raise SystemExit("vessel-writer: SCHOOL_MODE needs " + ", ".join(school.missing_settings()))
if siteconfig.comments_store_problem():
    raise SystemExit("vessel-writer: " + siteconfig.comments_store_problem())
vfs = VFS(ROOT)
comments.bind_documents(vfs.find)
boards.bind_documents(lambda path: vfs.find(path, live_only=True))
actionnodes.bind_documents(lambda path: vfs.find(path, live_only=True))
typst_kits.bind_documents(lambda path: (vfs.read(path, live_only=True) or {}).get("content"),
                          lambda: [d["path"] for d in hidden.visible(vfs.structure())["documents"]])
app = FastAPI(title="vessel-writer")


@app.exception_handler(BadPath)
async def bad_path(request: Request, exc: BadPath):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.exception_handler(BlobDamaged)
async def blob_damaged(request: Request, exc: BlobDamaged):
    log.error("%s %s: %s", request.method, request.url.path, exc)
    return JSONResponse({"detail": "the stored text of this document is damaged or cannot be read, so nothing was "
                                   "changed. An earlier version may still be whole: see its history."}, status_code=500)


app.add_middleware(snapshotlock.Middleware)      # the innermost: only what the others let through
app.add_middleware(textclean.Middleware)
app.add_middleware(features.FeatureGate)
app.add_middleware(guest.GuestGate)
app.add_middleware(school.SchoolGate)
app.add_middleware(auth.AuthMiddleware)
app.include_router(auth.router)

# NOTE: a CacheControlMiddleware was tried here to force revalidation of the
# module chain, but it broke the page load in the browser (empty tree, editor
# never mounted) even though curl saw 200s — removed. StaticFiles' built-in
# ETag/Last-Modified revalidation is sufficient; if mobile staleness recurs,
# handle it with per-URL versioning (?v=), not a broad response middleware.


class SaveBody(BaseModel):
    path: str
    content: str
    title: str | None = Field(default=None, max_length=200)
    # An editor tab in a live session sets collab + session: the server's copy of
    # the shared document is then the truth and `content` is not applied. Any
    # other writer (Rodin, scripts) sets external: its content is merged into the
    # live session as an edit, so open tabs see it instead of overwriting it.
    collab: bool = False
    session: str | None = None
    external: bool = False
    # Make a new document: refused when there is one at `path` already, however the name was written.
    create: bool = False
    # With external: the text the writer last had in common with the server, of which `content` is an edit. Only
    # what `content` changed from it is written, so what others wrote since is kept. Without it, `content` replaces
    # the document. A tab whose session ended sends it, so that its rejoin does not delete what was written meanwhile.
    base: str | None = None
    # With base: it is exactly what the writer and the server last agreed on, never an older save. A tab can't say
    # that (see textdiff.rejoin_merge, which then allows for what the tab was sent since); an outside editor can.
    exact: bool = False
    # Names one write of a tab's text, which the tab sends again if it got no answer: a repeat is not merged a
    # second time (see _rejoin_writes).
    write_id: str | None = Field(default=None, max_length=64)
    # "assistant" when the assistant writes the whole document (creating one,
    # say), so listening does not report its words back to it as the owner's.
    author: str | None = None


class MoveBody(BaseModel):
    old: str
    new: str
    kind: Literal["document", "folder"] | None = None   # refuse if `old` is the other one


class PathBody(BaseModel):
    path: str


class RmdirBody(BaseModel):
    path: str
    recursive: bool = False


@app.get("/api/tree")
def tree():
    return {"documents": vfs.tree()}


def _etag_matches(header: str | None, etag: str) -> bool:
    """If-None-Match against our ETag, by weak comparison: a compressing proxy turns "x" into W/"x" on the way out,
    and the browser sends back what it was given."""
    if not header:
        return False
    wanted = etag.removeprefix("W/")
    return any(tag.strip() == "*" or tag.strip().removeprefix("W/") == wanted for tag in header.split(","))


@app.get("/api/structure")
def structure(request: Request, all: bool = False, words: bool = False, headings: bool = False):
    """The file list. The page polls it every few seconds, so it carries an ETag (a hash of the body) and an
    unchanged list answers If-None-Match with a bare 304 instead of the whole list again. `words` adds each
    document's word count, `headings` its first heading."""
    listed = vfs.structure_with(words, headings)
    body = JSONResponse(listed if all else hidden.visible(listed)).body
    etag = '"' + hashlib.sha256(body).hexdigest()[:24] + '"'
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    if _etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


class ShortcutBody(BaseModel):
    path: str
    folder: str


@app.post("/api/shortcut")
def add_shortcut(body: ShortcutBody):
    """The document shows in this folder as well. It stays one document, in the folder it is in."""
    try:
        return vfs.add_shortcut(_named(body.path), body.folder)
    except ValueError as e:
        raise HTTPException(409, str(e))


@app.post("/api/shortcut/remove")
def remove_shortcut(body: ShortcutBody):
    if not vfs.remove_shortcut(_named(body.path), body.folder):
        raise HTTPException(404, "the document does not show there")
    return {"ok": True}


@app.post("/api/mkdir")
def mkdir(body: PathBody):
    try:
        return vfs.mkdir(body.path)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/api/rmdir")
async def rmdir(body: RmdirBody):      # on the loop, as delete is: no save can come between the delete and the end of its session
    path = _named(body.path, folder=True)
    _store_typing(path)
    try:
        res = vfs.rmdir(path, body.recursive)
    except ValueError as e:
        raise HTTPException(409, str(e))
    for d in res.get("deleted_docs", []):
        _end_session(d)
    for d in res.get("deleted_docs", []):
        registry.fire("on_delete", vfs=vfs, path=d)
    res["workspace_items"] = []          # what the workspaces lost with it, which Undo puts back
    registry.fire("on_rmdir", vfs=vfs, path=res["removed_folder"], lost=res["workspace_items"])
    _deleted_on_guest_instance()
    return res


UNDO_WINDOW_S = float(os.environ.get("GUEST_UNDO_WINDOW_S", "3600"))


def _undoable_allowance() -> int:
    """How much deleted text does not count against a guest: it is still undoable, and a quarter of the quota
    is what that may cost."""
    return guest.quota_bytes() // 4


def _deleted_on_guest_instance() -> None:
    """Deleted documents stay undoable, and up to a quarter of the quota of them stops counting against the
    guest. So that deleting and writing again cannot fill the disk, deleted documents past that allowance
    are purged, oldest first, once they are older than the undo window. Anything inside the window is kept."""
    if not siteconfig.GUEST:
        return
    while vfs.tombstoned_bytes() > _undoable_allowance():
        old = vfs.tombstones(older_than_s=UNDO_WINDOW_S)
        oldest = min(old, key=lambda t: t["deleted_at"], default=None)
        if oldest is None:
            break
        registry.fire("on_purge", vfs=vfs, path=oldest["path"])
        _purge_document(oldest["path"])
    guest.remeasure()


def _purge_document(path: str) -> None:
    """Purge, and end any session on it: one left behind would give its text to whatever has the path next. On the
    loop, with no wait between the two, so that no save lands between them."""
    vfs.purge(path)
    _end_session(path)
    registry.fire("on_purged", vfs=vfs, path=path)


def _purge_if_still_deleted(path: str, deleted_at: float) -> bool:
    """Purge what was listed as deleted then, unless it was brought back, or deleted again, since. Looked at on the loop
    with no wait before the purge, where a request that brings it back cannot come between."""
    if vfs.deleted_at(path) != deleted_at:
        return False
    registry.fire("on_purge", vfs=vfs, path=path)      # ingestion clears PG + Qdrant
    _purge_document(path)
    return True


def _named(path: str, folder: bool = False) -> str:
    """The path a request means. A tab or a link from before a rename at start-up (VFS.clean_paths) still says the old
    name, which norm() can turn into another's."""
    return vfs.former(path, folder) or path


@app.get("/api/doc")
async def get_doc(path: str, collab: bool = False, live: bool = False):
    """A deleted document is served like any other, unless `live` asks for one that is not: it is then a 410."""
    doc = vfs.read(_named(path), live_only=live)
    if doc is None:
        if live and vfs.find(_named(path)):
            raise HTTPException(410, "that document is deleted")
        raise HTTPException(404, "not found")
    if collab:
        session = _session(doc["path"], doc["content"])
        doc["content"] = _session_text(session)
        doc["yseed"] = session["seed"]
        doc["ysession"] = session["id"]
        # The session's own Yjs client writes every non-tab edit (the
        # assistant's), so a tab can attribute text by client id.
        doc["ywriter"] = session["doc"].client_id
    return doc


@app.get("/api/export")
def export(path: str | None = None, folder: str | None = None, all: bool = False, standalone: bool = False):
    """One document as a file, or a folder or everything as a zip. Reads only: nothing is written or counted.
    standalone: a figure (.typ) with all it needs to compile without the writer."""
    if [path is not None, folder is not None, all].count(True) != 1:
        raise HTTPException(400, "give exactly one of path, folder or all")
    if standalone and not _norm(path or "").lower().endswith(".typ"):
        raise HTTPException(400, "only a figure, a .typ document, can be exported on its own")
    if path is not None:
        return _export_document(path, standalone)
    if folder is not None and not _norm(folder):
        raise HTTPException(400, "name a folder, or use all=1 for everything")
    return _export_zip(_norm(folder or ""))


def _download_headers(name: str, **extra: str) -> dict:
    return {"Content-Disposition": exporter.disposition(name), "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store, private", **extra}


def _export_document(path: str, standalone: bool = False) -> Response:
    doc = vfs.read(path, live_only=True)
    if doc is None:
        raise HTTPException(404, "not found")
    content = typst_standalone.standalone(doc["content"]) if standalone else doc["content"]
    return Response(content.encode("utf-8"), media_type="text/plain; charset=utf-8" if standalone else "text/markdown; charset=utf-8",
                    headers=_download_headers(exporter.document_name(doc["path"])))


def _export_zip(folder: str) -> StreamingResponse:
    try:
        held = exporter.build_zip(vfs, folder, spool_dir=siteconfig.STATE_DIR)
    except exporter.NotFound:
        raise HTTPException(404, "not found")
    except exporter.TooLarge as e:
        raise HTTPException(413, str(e))
    except exporter.Busy as e:
        raise HTTPException(429, str(e))
    size = held.file.seek(0, os.SEEK_END)
    held.file.seek(0)
    return StreamingResponse(exporter.stream(held), media_type="application/zip", background=BackgroundTask(held.close),
                             headers=_download_headers(exporter.zip_name(folder), **{"Content-Length": str(size)}))


@app.put("/api/doc")
async def put_doc(body: SaveBody, request: Request):
    if personas.current.get():
        body.author = "assistant"      # whatever it says of itself
    if body.author not in (None, "assistant"):
        raise HTTPException(400, "author must be \"assistant\" or absent")
    role = getattr(request.state, "role", None)
    if not body.create:
        body.path = _named(body.path)
    path = _norm(body.path)
    if body.create:
        if vfs.has_document(path):
            raise HTTPException(409, "there is already a document with that name")
        _end_session(path)      # a tab may have reopened the deleted document of this name, which this is not
    session = _ysessions.get(path)
    if role in ("student", "guest") and body.author:
        raise HTTPException(400, "a student saves as himself" if role == "student" else "this login saves as itself")
    if role == "student" and body.external and body.base is None:      # with a base it is his own tab, back after a restart
        raise HTTPException(400, "a student saves as himself")
    if session is not None and body.collab and body.session == session["id"] and session.get("refused"):
        # Some of this session's updates were refused (a full guest, a document at its cap), so the tab's text
        # is ahead of the session's. Saving the session's text and answering 200 would show "saved" for text
        # that is not saved; the tab rejoins instead, which hands its text over as an ordinary write.
        if body.content != _session_text(session):
            raise HTTPException(409, "document has a live session; reload the editor")
        session["refused"] = False
    if session is None and body.collab and body.session:
        # The session this tab joined is gone (the server restarted). Its text is not the document's to store: the
        # tab hands it over as a write against what it last synced, which is what a 409 tells it to do.
        raise HTTPException(409, "the live session this editor joined has ended; reload the editor")
    rejoin = body.external and body.base is not None and not (body.collab and session is not None and body.session == session["id"])
    if rejoin:
        return await _rejoin_put(body, role, path)
    if role == "guest":
        size = len(body.content.encode())
        stored = _stored_bytes(body.path)
        refusal = guest.admit(max(0, size - stored), shrinking=size <= stored)
        if refusal is not None:
            return refusal
    before = _session_text(session) if session is not None else (vfs.read(body.path) or {}).get("content", "")
    content = body.content
    if session is not None:
        if body.collab and body.session == session["id"]:
            content = _session_text(session)
        elif body.external:
            try:
                await _merge_external(path, session, body.content)
            except textdiff.TooLarge:
                raise HTTPException(413, "this document is too large to rewrite whole while it has a live "
                                         "session; send targeted edits to POST /api/doc/edit instead")
            session["refused"] = False
            if _ysessions.get(path) is session:
                # What is saved is the live text: the write and whatever a tab
                # typed while it merged. No await since the merge, so it is current.
                content = _session_text(session)
        else:
            # An editor tab from before live sessions existed, or one whose
            # session ended (server restart). Its copy can be stale, so it must
            # reload rather than write over the live document.
            raise HTTPException(409, "document has a live session; reload the editor")
    res = _store(body.path, content, body.title, keep_previous=body.create)      # a name deleted a moment ago keeps its last version
    _fire_assistant_edit(body, res, before, body.content if body.external else content)
    return res


def _stored_bytes(path: str) -> int:
    """For a guest's allowance only. A text that cannot be read counts as none, which asks for more room, not less."""
    try:
        return len((vfs.read(path) or {}).get("content", "").encode())
    except OSError:
        return 0


def _fire_assistant_edit(body: "SaveBody", res: dict, before: str, after: str) -> None:
    if body.author == "assistant":
        # What the assistant wrote. A tab typing while it merged is merged
        # alongside it, and those keystrokes are the owner's.
        # A whole-document write has no anchors to replay, so only a baseline
        # that still matches the text before the write can be moved past it.
        # One that does not holds owner writing not yet reported; it is left
        # alone, and the assistant sees its own words once rather than the
        # owner's being swallowed.
        registry.fire("on_assistant_edit", path=res["path"],
                      rebase=lambda text: after if text == before else text)


# A tab that rejoins hands its text over as a write against `base`, the text it last had in common with the server,
# so that what was written meanwhile is kept. It names the write, and sends it again if it got no answer. A write
# the server has already made is not made a second time: merging the same typing into a document that has it
# already can, where a diff puts it a little differently, add it again. The server keeps what it made, for a few
# minutes, under the write's name; a repeat of the same text is answered as before, and a repeat with more typing
# in it is merged against what the first one wrote, so that only the new typing is.
REJOIN_KEEP_SECONDS = 300
REJOIN_KEEP_BYTES = 64 * 1024 * 1024
MERGE_TRIES = 3
_rejoin_writes: "collections.OrderedDict[tuple[str, str], dict]" = collections.OrderedDict()


def _forget_rejoins() -> None:
    now = time.monotonic()
    held = sum(w["size"] for w in _rejoin_writes.values())
    for key in list(_rejoin_writes):
        write = _rejoin_writes[key]
        if write["lock"].locked():
            continue
        if now - write["at"] > REJOIN_KEEP_SECONDS or held > REJOIN_KEEP_BYTES:
            held -= write["size"]
            del _rejoin_writes[key]


async def _rejoin_put(body: SaveBody, role: str | None, path: str) -> dict:
    _forget_rejoins()
    before_session = _ysessions.get(path)
    before = _session_text(before_session) if before_session is not None else (vfs.read(body.path) or {}).get("content", "")
    key = (path, body.write_id) if body.write_id else None
    write = _rejoin_writes.setdefault(key, {"lock": asyncio.Lock(), "ours": None, "size": 0, "result": None, "at": time.monotonic()}) if key else None
    if write is None:
        return await _rejoin_made(body, role, path, body.base, before)
    async with write["lock"]:
        base = body.base
        if write["ours"] is not None:
            if write["ours"] == body.content:
                return write["result"]
            base = write["ours"]
        res = await _rejoin_made(body, role, path, base, before)
        if isinstance(res, dict):                 # a refusal wrote nothing, so there is nothing to remember
            write.update(ours=body.content, size=len(body.content.encode()), result=res, at=time.monotonic())
        else:
            write["at"] = time.monotonic()
        _rejoin_writes.move_to_end(key)
    return res


async def _rejoin_made(body: SaveBody, role: str | None, path: str, base: str, before: str) -> dict:
    if role == "guest":
        # What the merge will add is not what the tab sent: with a base unlike the document, it is both. So the
        # guest's allowance is asked for what the merged text adds to the document, found before anything is written.
        session = _ysessions.get(path)
        live = _session_text(session) if session is not None else (vfs.read(body.path) or {}).get("content", "")
        try:
            estimate = await _in_worker(mergework.merge_text, base, body.content, None if body.exact else session["seed_text"] if session else live,
                                        live, textdiff.MAX_CHARS)
        except textdiff.TooLarge:
            raise HTTPException(413, "this document is too large to merge with what was written meanwhile")
        size, stored = len(estimate.encode()), len(live.encode())
        refusal = guest.admit(max(0, size - stored), shrinking=size <= stored)
        if refusal is not None:
            return refusal
    content = await _rejoin_content(path, body.content, base, body.exact)
    res = _store(body.path, content, body.title)
    _fire_assistant_edit(body, res, before, content)
    return res


async def _rejoin_content(path: str, ours: str, base: str, exact: bool = False) -> str:
    """The text to store for a write of `ours`, an edit of `base`: the document as it is now with the edit made to
    it. Into the live session if there is one, else into the stored text. The stored text is looked at again
    once merged, with no wait before it is replaced, because a session opened meanwhile was seeded from the old
    text and must take the edit itself, and a second write may have stored text of its own."""
    for _ in range(MERGE_TRIES):
        session = _ysessions.get(path)
        if session is not None:
            try:
                await _merge_external(path, session, ours, base=base, exact=exact)
            except textdiff.TooLarge:
                raise HTTPException(413, "this document is too large to merge with what was written meanwhile; "
                                         "send targeted edits to POST /api/doc/edit instead")
            session["refused"] = False
            if _ysessions.get(path) is session:
                return _session_text(session)
            continue                      # the session ended meanwhile: the stored text is the document
        stored = vfs.read(path)
        if stored is None or stored["content"] == base:
            return ours
        try:
            merged = await _in_worker(mergework.merge_text, base, ours, None if exact else stored["content"], stored["content"],
                                      textdiff.MAX_CHARS)
        except textdiff.TooLarge:
            raise HTTPException(413, "this document is too large to merge with what was written meanwhile; "
                                     "send targeted edits to POST /api/doc/edit instead")
        now = vfs.read(path)
        if _ysessions.get(path) is None and now is not None and now["content"] == stored["content"]:
            return merged
    raise HTTPException(409, "this document kept changing while it was merged; try again")


def _store(path: str, content: str, title: str | None = None, keep_previous: bool = False, theirs: bool = False) -> dict:
    """`theirs`: the text is not that of the caller, who is about to write over it."""
    try:
        before = vfs.read(path) if comments.open_quoted(_norm(path)) else None
    except BlobDamaged:
        before = None      # the comments stay as they are; what is written here does not come from what was read
    try:
        res = vfs.save(path, content, title, keep_previous, who=None if theirs else personas.by_name())
    except ValueError as e:
        raise HTTPException(400, str(e))
    session = _ysessions.get(res["path"])
    if session is not None and session.get("unstored") is not None and _session_text(session) == content:
        session["unstored"] = None
    if res.get("revived"):
        registry.fire("on_undelete", vfs=vfs, path=res["path"])
    # extension hook: fire only when a NEW 30s version slot opens — not on the
    # frequent intra-slot autosaves — so ingestion embeds ~once per version, not
    # once per keystroke-pause.
    if res.get("new_version"):
        registry.fire("on_save", vfs=vfs, path=res["path"], hash=res["hash"])
    if res.get("changed"):
        registry.fire("on_change", vfs=vfs, path=res["path"], hash=res["hash"])
        if before is not None:
            comments.follow_text(res["path"], before["content"], content)
    return res


# --- Anchored edits -----------------------------------------------------------
# How a collaborator who is not an editor tab (Rodin, a script) writes into a
# document: "insert this after X", "replace X with Y", "append this". Each edit
# is located by quoting text that is in the document now, at the moment it is
# applied, so it touches only its own span and can never write back a stale
# copy over what the owner typed meanwhile. Edits are independent: each is
# applied to the text the ones before it left, and one whose anchor is missing
# or ambiguous is skipped and reported, so a caller retries only the misses. A
# request in which nothing applied changes nothing and is refused.

MAX_EDITS = 100
# Every match of a replace_all is a splice into the live document, applied while
# the session lock is held, so the splices in one request are bounded too. An
# edit that would go past the bound is refused as too_many_matches, not applied.
MAX_SPLICES = 1000


class EditOp(BaseModel):
    op: str                      # insert_after | insert_before | replace | append
    text: str
    anchor: str | None = None
    replace_all: bool = False    # act on every occurrence of the anchor, not only a unique one


class EditBody(BaseModel):
    path: str
    ops: list[EditOp]
    detach_comments: bool = False    # go ahead although an edit removes text an open comment is anchored to


def _occurrences(content: str, anchor: str, limit: int, overlapping: bool) -> list[int]:
    """Where `anchor` starts in `content`, at most `limit` of them. Overlapping
    ones count when deciding whether an anchor is unique ("aa" is not unique in
    "aaa"); replace_all acts on non-overlapping ones, as str.replace does."""
    found, step = [], 1 if overlapping else len(anchor)
    at = content.find(anchor)
    while at != -1 and len(found) < limit:
        found.append(at)
        at = content.find(anchor, at + step)
    return found


def _splice_group(content: str, group: list[tuple[int, int, str]]) -> str:
    """`content` with a group of splices applied: (at, delete, insert) in
    ascending order, none overlapping, all positioned in `content` itself."""
    out, prev = [], 0
    for at, delete, insert in group:
        out += (content[prev:at], insert)
        prev = at + delete
    out.append(content[prev:])
    return "".join(out)


def _clip_quote(quote: str, limit: int = 60) -> str:
    quote = " ".join(quote.split())
    return quote if len(quote) <= limit else quote[:limit - 1] + "…"


def _steps(content: str, groups: list[list[tuple[int, int, str]]]) -> list[tuple[str, str, list[tuple[int, int, str]]]]:
    """The groups of splices of an edit, each as (text before, text after, splices)."""
    steps = []
    for group in groups:
        after = _splice_group(content, group)
        steps.append((content, after, commentfollow.narrowed(content, group)))
        content = after
    return steps


def _lost_comments(path: str, before: str, after: str, steps=None) -> list[dict]:
    """The open comments whose quoted text the assistant's change would leave nowhere."""
    return [{"id": c["id"], "quote": _clip_quote(c["quote"])}
            for c, now in comments.moved_quotes(path, before, after, reworded=True, steps=steps) if now is None]


def _refuse_losing(lost: list[dict]) -> JSONResponse:
    names = "; ".join(f'{c["id"]} ("{c["quote"]}")' for c in lost)
    return JSONResponse({"detail": f"nothing applied: the edit would remove text that open comments are anchored to: {names}. "
                                   "Resolve them, edit around the quoted text, or send detach_comments: true to detach them.",
                         "comments": lost}, status_code=409)


def _follow_comments(path: str, before: str, after: str, steps=None) -> list[dict]:
    """Take the open comments along with the assistant's change. Called before the text is stored, so that the
    store's own pass, which cannot know that the change is a rewording, finds them already there."""
    return [{"id": c["id"], "quote": _clip_quote(c["quote"])}
            for c in comments.follow_text(path, before, after, reworded=True, steps=steps)]


def _apply_ops(content: str, ops: list[EditOp]):
    """Apply each op independently. Returns the edited text, the splices that
    produce it (one group per op that changed anything, each positioned in the
    text the previous groups left), one result per op (index counts from 1),
    and the ops that applied, each with the number of spans it changed."""
    groups, results, applied, used = [], [], [], 0
    for n, op in enumerate(ops, 1):
        def refuse(status, **extra):
            results.append({"index": n, "status": status, **extra})

        if op.op not in ("append", "insert_after", "insert_before", "replace"):
            refuse("invalid", message=f"unknown op {op.op!r}")
            continue
        if op.op != "replace" and not op.text:
            refuse("invalid", message=f"{op.op} needs text")
            continue
        if op.op != "append" and not op.anchor:
            refuse("invalid", message=f"{op.op} needs an anchor")
            continue
        if used >= MAX_SPLICES:
            refuse("too_many_matches")
            continue
        if op.op == "append":
            joiner = "" if not content or content.endswith("\n") else "\n"
            group = [(len(content), 0, joiner + op.text)]
            spans = 1
        else:
            anchor = op.anchor
            found = _occurrences(content, anchor, 2, overlapping=True)
            if not found:
                refuse("no_match")
                continue
            if len(found) > 1 and not op.replace_all:
                refuse("multiple_matches",
                       count=len(_occurrences(content, anchor, MAX_SPLICES + 1, overlapping=True)))
                continue
            room = MAX_SPLICES - used
            starts = _occurrences(content, anchor, room + 1, overlapping=False) if op.replace_all else found[:1]
            if len(starts) > room:
                refuse("too_many_matches", count=content.count(anchor))
                continue
            if op.op == "replace" and len(starts) * len(anchor) == len(content):
                refuse("invalid", message="an edit may not replace the whole document")
                continue
            spans = len(starts)
            if op.op == "replace":
                # replacing a span with itself changes nothing, so it is not
                # re-attributed to the assistant
                group = [] if op.text == anchor else [(at, len(anchor), op.text) for at in starts]
            elif op.op == "insert_before":
                group = [(at, 0, op.text) for at in starts]
            else:
                group = [(at + len(anchor), 0, op.text) for at in starts]
        if group:
            content = _splice_group(content, group)
            groups.append(group)
            used += len(group)
        applied.append((op, spans))
        results.append({"index": n, "status": "applied", "count": spans})
    return content, groups, results, applied


@app.post("/api/doc/edit")
async def edit_doc(body: EditBody):
    if not body.ops:
        raise HTTPException(400, "no edits given")
    if len(body.ops) > MAX_EDITS:
        raise HTTPException(413, f"{len(body.ops)} edits in one request; the limit is {MAX_EDITS}. "
                                 "Send the rest in another request.")
    path = _norm(body.path)
    return await _with_session(path, lambda session: _edit(path, session, body.ops, body.detach_comments))


async def _with_session(path: str, work):
    """work(session) on the document's live session, held, or work(None) when it has none."""
    while True:
        session = _ysessions.get(path)
        if session is None:
            return work(None)
        # A whole-document merge writes as the session's client from a snapshot,
        # so an edit by that client in the meantime would reuse its clocks.
        async with session["lock"]:
            if _ysessions.get(path) is session:
                return work(session)


async def _apply_proposal(path: str, comment: dict, detach_comments: bool):
    """A proposal accepted with no editor to make the change: its quote is replaced as POST /api/doc/edit does it.
    Returns that edit's result, or its refusal."""
    path = _norm(path)

    def work(session):
        if comment.get("archived"):
            raise HTTPException(404, "no such open comment")      # decided while this waited for the session
        doc = vfs.read(path)
        if doc is None:
            raise HTTPException(404, "not found")
        current = _session_text(session) if session is not None else doc["content"]
        if len(_occurrences(current, comment["quote"], 2, overlapping=True)) != 1:
            raise HTTPException(409, "nothing applied: the quoted text is not in the document exactly once")
        op = EditOp(op="replace", anchor=comment["quote"], text=comment["proposal"])
        comment["archived"] = True      # the change removes its own quote, which is not to be guarded or followed
        try:
            return _edit(path, session, [op], detach_comments)
        finally:
            comment.pop("archived")
    return await _with_session(path, work)


comments.bind_editor(_apply_proposal)


async def _rewrite_links(path: str, splices_for) -> bool:
    """The splices splices_for(text) gives, made to the document as it is now: POST /api/move/links. Comments follow,
    open tabs get them as they happen, and what they replace stays in the history. Refused rather than take the text
    a proposal is about. False when there was nothing to change."""
    def work(session):
        doc = vfs.read(path, live_only=True)
        if doc is None:
            raise HTTPException(404, "it is not there any more")
        current = _session_text(session) if session is not None else doc["content"]
        group = splices_for(current)
        if not group:
            return False
        updated = _splice_group(current, group)
        steps = _steps(current, [group]) if comments.open_quoted(path) else None
        if _lost_comments(path, current, updated, steps):
            raise HTTPException(409, "a proposed change quotes one of its links")
        _store(path, current, theirs=True)        # what a tab had typed but not yet saved, so that the history has it
        if session is not None:
            _apply_as_owner(path, session, [group])
        _follow_comments(path, current, updated, steps)
        _store(path, updated, keep_previous=True)
        return True
    return await _with_session(path, work)


def _live_text(path: str) -> str | None:
    """The document's text now, or None when there is none to be had. For reading only: what gets None is passed over."""
    session = _ysessions.get(path)
    if session is not None:
        return _session_text(session)
    try:
        return (vfs.read(path, live_only=True) or {}).get("content")
    except BlobDamaged as e:
        log.warning("passed over %r: %s", path, e)
        return None


linkmoves.bind(vfs, _live_text, _rewrite_links)


def _shown_document(path: str) -> tuple[str, str] | None:
    path = _norm(_named(path))
    text = _live_text(path)
    return None if text is None else (path, text)


show.bind(_shown_document)


def _edit(path: str, session: dict | None, ops: list[EditOp], detach_comments: bool = False):
    doc = vfs.read(path)
    if doc is None or path in {t["path"] for t in vfs.tombstones()}:
        raise HTTPException(404, "not found")
    # No await between reading the live text and merging into it, so no tab's
    # update can land in between: the edits apply to exactly this text.
    current = _session_text(session) if session is not None else doc["content"]
    updated, groups, results, applied = _apply_ops(current, ops)
    if not applied:
        return JSONResponse({"detail": "no edit applied; the document is unchanged",
                             "applied": 0, "results": results}, status_code=400)
    steps = _steps(current, groups) if comments.open_quoted(path) else None
    detached = _lost_comments(path, current, updated, steps)
    if detached and not detach_comments:
        return _refuse_losing(detached)
    if session is not None:
        _apply_splices(session, groups)
    moved = _follow_comments(path, current, updated, steps)
    res = _store(path, updated)

    def rebase(text: str) -> str:
        # Replays what applied here, and only if it does the same there: a
        # baseline where an anchor is missing, ambiguous or matches a different
        # number of spans differs from the live text in more than the assistant's
        # words, and moving it past them would hide the owner's. Raising leaves
        # that baseline alone.
        rebased, _, replayed, _ = _apply_ops(text, [op for op, _ in applied])
        for (_, spans), result in zip(applied, replayed):
            if result["status"] != "applied" or result["count"] != spans:
                raise ValueError("the edits do not apply to this baseline as they did to the document")
        return rebased

    # Tell listeners which text is the assistant's: anything that keeps a
    # baseline of "what the owner has written" applies the same edits to it,
    # so the assistant's own words are never reported back to it as his.
    registry.fire("on_assistant_edit", path=path, rebase=rebase)
    out = {**res, "applied": len(applied), "results": results}
    if detached:
        out["detached_comments"] = detached
    if moved:
        out["moved_comments"] = moved
    return out


class ReplaceBody(BaseModel):
    path: str
    content: str
    base_hash: str                   # the document as the caller read it; refused if it has changed since
    detach_comments: bool = False    # go ahead although text an open comment is anchored to would be gone


@app.post("/api/doc/replace")
async def replace_doc(body: ReplaceBody):
    """The assistant's whole-document write: only over the text it has read, and what it replaces stays in the
    history. A tab that is typing meanwhile keeps its typing, as with any other write."""
    path = _norm(body.path)
    doc = vfs.read(path, live_only=True)
    if doc is None:
        raise HTTPException(404, "not found")
    if not body.content.strip():
        raise HTTPException(400, "content is empty; delete the document instead")
    session = _ysessions.get(path)
    current = _session_text(session) if session is not None else doc["content"]
    if hashlib.sha256(current.encode()).hexdigest() != body.base_hash:
        raise HTTPException(409, "the document has changed since it was read, or is being typed in; read it again")
    detached = _lost_comments(path, current, body.content)
    if detached and not body.detach_comments:
        return _refuse_losing(detached)
    content = body.content
    if session is not None:
        try:
            await _merge_external(path, session, content, base=current, exact=True)
        except textdiff.TooLarge:
            raise HTTPException(413, "this document is too large to rewrite whole while it is open; use POST /api/doc/edit")
        if _ysessions.get(path) is not session:
            raise HTTPException(409, "the document was closed, moved or restarted meanwhile; read it again")
        content = _session_text(session)
    moved = _follow_comments(path, current, content)
    _store(path, current, theirs=True)            # what a tab had typed but not yet saved, so that the history has it
    res = _store(path, content, keep_previous=True)
    registry.fire("on_assistant_edit", path=path, rebase=lambda text: body.content if text == current else text)
    return {**res, "detached_comments": detached, "moved_comments": moved}


@app.get("/api/comments/orphans")
async def comment_orphans(path: str = "", folder: str = ""):
    """The comments whose quoted text is no longer in their document."""
    return {"comments": comments.orphans(_live_text, _norm(folder), _norm(path))}


@app.get("/api/search")
def search(q: str, folder: str = "", limit: int = Query(100, ge=1, le=500)):
    if not q.strip():
        raise HTTPException(400, "give some text to search for")
    return vfs.search(q, folder, limit)


@app.get("/api/deleted")
def deleted(all: bool = False):
    """The deleted documents that /api/undelete can still bring back, the latest first, and how long they are kept. What was
    in a hidden folder is left out, as in /api/structure, unless `all`."""
    documents = sorted(vfs.tombstones(), key=lambda t: -t["deleted_at"])
    if not all:
        documents = hidden.visible({"documents": documents, "folders": []})["documents"]
    return {"documents": documents, "keep_days": siteconfig.KEEP_DELETED_DAYS}


@app.post("/api/reconcile")
def reconcile():
    return ingestion.reconcile(vfs)


@app.post("/api/move")
async def move(body: MoveBody):
    body.old = _named(body.old, folder=body.kind == "folder")
    _store_typing(body.old)
    try:
        res = vfs.move(body.old, body.new, body.kind)
    except ValueError as e:
        raise HTTPException(409, str(e))
    for old_p, new_p in res.get("moved_docs", []):
        _end_session(old_p, new_p)
    # keep recall paths in sync with renames/moves
    for old_p, new_p in res.get("moved_docs", []):
        registry.fire("on_move", vfs=vfs, old=old_p, new=new_p)
    registry.fire("on_rename", vfs=vfs, old=body.old, new=body.new)     # once, for the folder or document itself
    return res


@app.post("/api/delete")
async def delete(body: PathBody):
    path = _named(body.path)
    _store_typing(path)
    res = vfs.delete(path)
    _end_session(res["deleted"])
    # tombstone marker propagates to recall so deleted writing stops surfacing
    registry.fire("on_delete", vfs=vfs, path=res["deleted"])
    _deleted_on_guest_instance()
    return res


@app.post("/api/undelete")
async def undelete(body: PathBody):
    res = vfs.undelete(_named(body.path))
    if res["restored"] is None:
        raise HTTPException(404, "that document is gone")
    registry.fire("on_undelete", vfs=vfs, path=res["restored"])
    return res


@app.post("/api/reap")
def reap(grace_days: float | None = None):
    """Physically purge docs tombstoned longer than grace_days: PG + Qdrant
    (via the on_purge hook) then the VFS row/versions/blobs. Runs server-side so
    the app stays the single owner of the SQLite index."""
    grace_days = siteconfig.KEEP_DELETED_DAYS if grace_days is None else grace_days
    purged = [t["path"] for t in vfs.tombstones(older_than_s=grace_days * 86400)
              if from_thread.run_sync(_purge_if_still_deleted, t["path"], t["deleted_at"])]      # sessions belong to the loop
    return {"grace_days": grace_days, "purged": purged, "count": len(purged)}


@app.get("/api/history")
def history(path: str):
    return {"versions": vfs.history_with_words(path)}


@app.get("/api/version")
def version(path: str, hash: str):
    content = vfs.version_content(path, hash)
    if content is None:
        raise HTTPException(404, "no such version for this document")
    return {"path": path, "hash": hash, "content": content}


@app.post("/api/restore")
async def restore(path: str, hash: str):
    path = _norm(path)
    content = vfs.version_content(path, hash)
    if content is None:
        raise HTTPException(404, "no such version for this document")
    session = _ysessions.get(path)
    if session is not None:
        # Merged into the live session before it is saved, so a merge that
        # fails leaves nothing saved for a tab to write its old text back over.
        # It is never refused for size, and ending the session instead would not
        # do: each tab would write its own text back when it rejoined.
        await _merge_external(path, session, content, max_chars=None)
    res = vfs.restore(path, hash)
    if res is None:
        raise HTTPException(404, "no such version for this document")
    if session is not None and _ysessions.get(path) is session and _session_text(session) != content:
        # A tab typed while the restore merged; the live text, with it, is the
        # current text. Saved within the restore's version slot, it replaces it.
        live = _session_text(session)
        res = {**res, "hash": _store(path, live)["hash"], "content": live}
    # restoring changes the current text -> a new version slot -> re-ingest for recall
    if res.get("new_version"):
        registry.fire("on_save", vfs=vfs, path=res["path"], hash=res["hash"])
    return res


# --- Live co-editing ------------------------------------------------------
# Each open document has one live session: a server-side Yjs document that
# every editor tab joins. The server seeds it once from the saved text, hands
# that exact seed to every tab, and applies every tab's update to its own copy,
# so its copy is always the current shared text. That is what lets a writer
# that is not an editor tab (Rodin, a script, a restore) change an open
# document safely: the change is merged in as an edit by its own Yjs client and
# broadcast, instead of being written underneath the tabs.
#
# Sessions live in memory. What is typed into one is stored when a tab asks for it, and by the server itself when none
# has for AUTOSAVE_SECONDS. They are carried over a restart (livekeep); after a crash tabs notice the new session id
# on reconnect and hand their text over.
_ysessions: dict[str, dict] = {}                   # path -> {"id", "doc", "seed", "lock", "pending", "used"}
_ysubs: dict[str, set[asyncio.Queue]] = {}         # path -> set of subscriber queues
SYNC_PROTOCOL = 2


MAX_SESSIONS = 200          # live editing sessions; each holds a whole document in memory. See _drop_idle_session
MAX_SUBSCRIBERS = 256       # open sync streams across all documents
MAX_GUEST_SUBSCRIBERS = 32  # ... of which the guest's own login may hold this many
_guest_ysubs: set[asyncio.Queue] = set()
MAX_AWARENESS_BYTES = 8 * 1024


def _session(path: str, content: str) -> dict:
    session = _ysessions.get(path)
    if session is not None:
        session["used"] = time.monotonic()
        return session
    if len(_ysessions) >= MAX_SESSIONS and not _drop_idle_session():
        raise HTTPException(429, "too many documents are open for live editing right now")
    seeder = Doc(client_id=secrets.randbits(30) + 1)
    if content:
        seeder.get("content", type=Text).insert(0, content)
    seed = seeder.get_update()
    doc = Doc(client_id=secrets.randbits(30) + 1)
    doc.apply_update(seed)
    session = {"id": secrets.token_hex(8), "doc": doc, "seed": base64.b64encode(seed).decode(), "seed_text": content,
               "lock": asyncio.Lock(), "pending": [], "used": time.monotonic()}
    _ysessions[path] = session
    return session


def _drop_idle_session() -> bool:
    """Make room: end the session used longest ago that holds nothing of its own, that is, no tab listening, no
    update waiting, no write under way, and the text that is stored. A tab that comes back to it rejoins, as after a
    restart. False when there is none."""
    for path, session in sorted(_ysessions.items(), key=lambda item: item[1]["used"]):
        if _ysubs.get(path) or session["pending"] or session["lock"].locked():
            continue
        try:
            stored = vfs.read(path)
        except OSError:
            continue        # it cannot be told that the text is stored, and the session may hold the only good copy
        if stored is not None and stored["content"] == _session_text(session):
            del _ysessions[path]
            return True
    return False


def _session_text(session: dict) -> str:
    return str(session["doc"].get("content", type=Text))


# A whole-document merge is diffing and CRDT work that takes a core's worth of
# time, so it runs in a worker process of its own rather than sharing the event
# loop's GIL (see mergework). One worker, started with the server, so that it
# loads the same code the server did; it refuses to run if its code differs
# all the same, and leaves by itself if this process dies without shutting the
# pool down. It is forkserver-started, not forked: this process has an event
# loop, threads and open sockets that a fork would copy.
_merge_pool: ProcessPoolExecutor | None = None


def _pool() -> ProcessPoolExecutor:
    global _merge_pool
    if _merge_pool is None:
        context = multiprocessing.get_context("forkserver")
        context.set_forkserver_preload(["mergework"])
        _merge_pool = ProcessPoolExecutor(max_workers=1, mp_context=context, initializer=mergework.start_worker,
                                          initargs=(os.getpid(), mergework.FINGERPRINT))
    return _merge_pool


def _drop_pool() -> None:
    global _merge_pool
    pool, _merge_pool = _merge_pool, None
    if pool is not None:
        pool.shutdown(wait=False, cancel_futures=True)


@app.on_event("startup")
async def _start_merge_pool() -> None:
    try:
        await asyncio.get_running_loop().run_in_executor(_pool(), mergework.ready)
    except Exception:
        log.exception("merge worker did not start; merges will start one or run in a thread")
        _drop_pool()


# --- Storing what is open without being asked ---------------------------------
# A tab asks for its text to be stored once its typing pauses. One that is closed, asleep or offline at that moment never
# does, and someone who types without a pause is not stored meanwhile, so the server does not rely on it.
AUTOSAVE_SECONDS = siteconfig.AUTOSAVE_SECONDS
_autosaver: asyncio.Task | None = None


def _store_open(path: str, session: dict) -> bool:
    """Store the text of a live session, if it is one the server may store by itself. False: not now. An emptied document
    is left to whoever emptied it, as the page does; a deleted one is not brought back; a full guest stays full."""
    text, stored = _session_text(session), vfs.read(path, live_only=True)
    if stored is None or (not text.strip() and stored["content"].strip()):
        session["unstored"] = None
        return False
    if text != stored["content"]:
        if siteconfig.GUEST:
            size, had = len(text.encode()), len(stored["content"].encode())
            if guest.admit(max(0, size - had), shrinking=size <= had) is not None:
                return False
        _store(path, text, theirs=True)
    session["unstored"] = None
    return True


def _store_typing(path: str) -> None:
    """Store what is typed but not stored in the document `path`, or in those of the folder, before its session ends. A tab then
    hands its text over to a document that has all of it. One that the server had stored a part of by itself, which the tab
    was not told, would otherwise be merged with a correction of that part, and both would stay."""
    path = _norm(path)
    for name, session in list(_ysessions.items()):
        if (name == path or name.startswith(path + "/")) and session.get("unstored") is not None and not session["lock"].locked():
            try:
                _store_open(name, session)
            except Exception:
                log.exception("could not store the open document %s before its session ends", name)


async def _store_overdue(older_than: float) -> None:
    """Store every open document whose typing has waited longer than that."""
    for path, session in list(_ysessions.items()):
        since = session.get("unstored")
        if since is None or time.monotonic() - since < older_than:
            continue
        try:
            async with snapshotlock.shared():
                # Read again after the wait: a tab may have stored it, or the document gone.
                if _ysessions.get(path) is session and session.get("unstored") is not None and not session["lock"].locked():
                    if not _store_open(path, session) and session.get("unstored") is not None:
                        session["unstored"] = time.monotonic()
        except Exception:
            session["unstored"] = time.monotonic()      # the text is still in the session: try again in a while
            log.exception("could not store the open document %s", path)


async def _autosave() -> None:
    while True:
        await asyncio.sleep(min(2.0, AUTOSAVE_SECONDS))
        await _store_overdue(AUTOSAVE_SECONDS)


@app.on_event("startup")
async def _take_up_sessions() -> None:
    global _autosaver
    for kept in livekeep.take():
        try:
            path, stored = kept["path"], vfs.read(kept["path"], live_only=True)
            if stored is None or stored["hash"] != kept["stored"] or len(_ysessions) >= MAX_SESSIONS:
                continue
            _ysessions[path] = {**livekeep.unpacked(kept), "lock": asyncio.Lock(), "used": time.monotonic(),
                                "unstored": time.monotonic()}
        except Exception:
            log.exception("a live session could not be taken up again; its tabs rejoin")
    _autosaver = asyncio.create_task(_autosave())


@app.on_event("shutdown")
async def _put_sessions_down() -> None:
    """By now no request is under way, so what the sessions hold is all that was sent."""
    if _autosaver is not None:
        _autosaver.cancel()
    await _store_overdue(0)
    kept = []
    for path, session in sorted(_ysessions.items(), key=lambda item: -item[1]["used"]):
        try:
            stored = vfs.read(path, live_only=True)
            if stored is not None:
                kept.append(livekeep.packed(path, session, stored["hash"]))
        except Exception:
            log.exception("the live session of %s is not carried over", path)
    try:
        livekeep.write(kept)
    except OSError:
        log.exception("live sessions are not carried over")


@app.on_event("shutdown")
def _shutdown_merge_pool() -> None:
    if _merge_pool is not None:
        _merge_pool.shutdown(cancel_futures=True)      # an idle worker leaves at once


async def _in_worker(function, *args):
    """`function(*args)` in the worker process. If the worker is gone (killed,
    out of memory), cannot start, refuses its code, or fails in any way, a
    fresh one is tried once, and then it runs in a thread with this
    process's own code, so that a write never fails for the worker.
    textdiff.TooLarge passes through."""
    loop = asyncio.get_running_loop()
    for _ in range(2):
        try:
            return await loop.run_in_executor(_pool(), function, *args)
        except textdiff.TooLarge:
            raise
        except Exception:
            log.warning("merge worker failed; starting a new one", exc_info=True)
            _drop_pool()
    return await asyncio.to_thread(function, *args)


async def _run_merge(snapshot: bytes, client_id: int, new: str, max_chars: int | None, base: str | None = None,
                     seed: str | None = None):
    """mergework.merge in the worker process."""
    return await _in_worker(mergework.merge, snapshot, client_id, new, max_chars, base, seed)


def _var_uints(data: bytes) -> list[int]:
    numbers, n, shift = [], 0, 0
    for byte in data:
        n |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            numbers.append(n)
            n, shift = 0, 0
    return numbers


def _clocks(state: bytes) -> dict[int, int]:
    """An encoded Yjs state vector as client id -> clock."""
    numbers = _var_uints(state)
    return dict(zip(numbers[1::2], numbers[2::2]))


def _clock(state: bytes, client_id: int) -> int:
    return _clocks(state).get(client_id, 0)


# Tabs post updates without waiting for each other, so one can arrive before
# the update it builds on and wait, unintegrated, inside the session document,
# however long the other takes. A Yjs encoding of the document leaves such
# updates out, so the session keeps every one until it is integrated, and a
# merge that replaces the document replays them into the new one.

def _is_pending(doc: Doc, update: bytes) -> bool:
    """Whether some of `update` is not yet in `doc`: items it adds, or items it
    deletes that the document does not have yet."""
    state = doc.get_state()
    missing = _var_uints(pycrdt.get_update(update, state))
    if missing[0]:
        return True                     # items the document does not have
    # No items left, only the update's deletions: client, count, then (clock, length) each.
    clocks, at = _clocks(state), 2
    for _ in range(missing[1]):
        client, count = missing[at], missing[at + 1]
        at += 2
        for _ in range(count):
            clock, length = missing[at], missing[at + 1]
            at += 2
            if clock + length > clocks.get(client, 0):
                return True
    return False


PENDING_CAP = 256      # updates held back until what they depend on arrives
PENDING_BYTES = 8 * 1024 * 1024      # ... and no more than this much of them, whatever their number


def _track_pending(session: dict, update: bytes) -> None:
    """After `update` has been applied: keep it if it is waiting, and let go
    of any it has unblocked."""
    doc = session["doc"]
    kept = [u for u in session["pending"] + [update] if _is_pending(doc, u)][-PENDING_CAP:]
    while len(kept) > 1 and sum(map(len, kept)) > PENDING_BYTES:
        kept.pop(0)
    session["pending"] = kept


async def _merge_external(path: str, session: dict, new: str, max_chars: int | None = textdiff.MAX_CHARS,
                          base: str | None = None, exact: bool = False) -> None:
    """Write `new` into the live session as an edit by the session's own
    client, exactly the characters that changed, and send it to the tabs.
    The work happens in the worker on a snapshot, so the event loop keeps
    serving; tabs that type meanwhile are merged with it by the CRDT, as any
    two editors are. Merges and anchored edits take the session's lock, so the
    session's client makes no edit while the snapshot is out. Raises
    textdiff.TooLarge, before touching the session, for a document over
    `max_chars`. With a `base`, `new` is an edit of it and only its changes are
    written, so that what the session holds now that `new` lacks is kept.
    `exact` says that nothing the session was seeded with needs allowing for (see SaveBody)."""
    async with session["lock"]:
        doc = session["doc"]
        snapshot, seen = doc.get_update(), doc.get_state()
        result = await _run_merge(snapshot, doc.client_id, new, max_chars, base, None if exact else session.get("seed_text"))
        if _ysessions.get(path) is not session or result is None:
            return      # nothing to change, or the session ended meanwhile and tabs reload from the store
        update, state, cursor = result
        live = session["doc"]
        if _clock(live.get_state(), live.client_id) != _clock(seen, live.client_id):
            raise RuntimeError("the session's own client wrote during a merge, which the lock forbids")
        # Integrating the edit into the live document costs time in proportion to
        # splices times document size; decoding the new state costs one pass.
        merged = Doc(client_id=live.client_id)
        merged.apply_update(state)
        merged.apply_update(live.get_update(seen))         # what tabs typed meanwhile
        for pending in session["pending"]:
            merged.apply_update(pending)                    # and any update still waiting on another
        session["doc"] = merged
        _broadcast(path, base64.b64encode(update).decode())
        if cursor is not None:
            try:
                _publish_cursor(path, session, cursor)
            except Exception:
                # presence is a nicety; it must never fail the write it decorates
                log.exception("could not place Rodin's cursor in %s", path)


def _splice_doc(doc: Doc, groups: list[list[tuple[int, int, str]]]) -> tuple[bytes, str]:
    """Apply groups of (at, delete, insert) splices to `doc` as one Yjs transaction by its client; returns the
    update that carries it and the text it left. A group is ascending and non-overlapping, positioned in the
    text the groups before it left. pycrdt indexes text by UTF-8 byte, so character offsets are
    converted, once per group in a single pass over the text it covers. A group
    is applied front to back: pycrdt finds a position quickly when the last one
    was just before it, and a hundred times slower when it was just after."""
    text = doc.get("content", type=Text)
    before = doc.get_state()
    current = str(text)         # read once per group, not per splice; pycrdt's read beats rebuilding it in Python
    with doc.transaction():
        for group in groups:
            spans, prev, byte = [], 0, 0
            for at, delete, _ in group:
                byte += len(current[prev:at].encode())
                width = len(current[at:at + delete].encode())
                spans.append((byte, width))
                byte += width
                prev = at + delete
            shift = 0
            for (start, width), (_, _, insert) in zip(spans, group):
                start += shift
                if width:
                    del text[start:start + width]
                if insert:
                    text.insert(start, insert)
                shift += len(insert.encode()) - width
            current = str(text)
    return doc.get_update(before), current


def _apply_splices(session: dict, groups: list[list[tuple[int, int, str]]]) -> None:
    """The splices by the session's own client, then broadcast and Rodin's cursor shown after
    the last one. That client is how a tab attributes text to
    Rodin, so the splices must be exactly the edit: an anchored insert goes in
    as itself, never as an equivalent diff that would shift which characters
    count as his."""
    if not groups:
        return
    update, current = _splice_doc(session["doc"], groups)
    path = next(p for p, s in _ysessions.items() if s is session)
    _broadcast(path, base64.b64encode(update).decode())
    last = groups[-1]
    # where the last splice ends in the finished text
    end = last[-1][0] + sum(len(insert) - delete for _, delete, insert in last[:-1]) + len(last[-1][2])
    try:
        _show_cursor(path, session, len(current[:end].encode()))
    except Exception:
        # presence is a nicety; it must never fail the write it decorates
        log.exception("could not place Rodin's cursor in %s", path)


def _apply_as_owner(path: str, session: dict, groups: list[list[tuple[int, int, str]]]) -> None:
    """The splices by a client of their own, so that no tab shows them as the assistant's words."""
    other = Doc(client_id=secrets.randbits(30) + 1)
    other.apply_update(session["doc"].get_update())
    update, _ = _splice_doc(other, groups)
    session["doc"].apply_update(update)
    _broadcast(path, base64.b64encode(update).decode())


# Rodin has no editor tab, so it publishes its own presence: a named cursor at
# the end of its latest edit, withdrawn a few seconds later. The wire format is
# y-protocols awareness: count, then per client (id, clock, JSON state).
RODIN_USER = {"name": siteconfig.ASSISTANT_NAME, "color": "#b8561f", "colorLight": "#b8561f33"}
CURSOR_LINGER_S = 6.0


def _var_uint(n: int) -> bytes:
    out = bytearray()
    while n > 0x7F:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)
    return bytes(out)


def _awareness_update(client_id: int, clock: int, state) -> str:
    payload = json.dumps(state).encode()
    raw = _var_uint(1) + _var_uint(client_id) + _var_uint(clock) + _var_uint(len(payload)) + payload
    return base64.b64encode(raw).decode()


def _show_cursor(path: str, session: dict, byte_index: int) -> None:
    text = session["doc"].get("content", type=Text)
    # pycrdt panics on an index at the very end of the text, which is where an
    # append lands, so anchor to the last character instead.
    size = len(str(text).encode())
    if size == 0:
        return
    _publish_cursor(path, session, text.sticky_index(min(byte_index, size - 1)).to_json())


def _publish_cursor(path: str, session: dict, position: dict) -> None:
    """Show Rodin's cursor at `position`, a sticky index as JSON."""
    client_id = session["doc"].client_id
    session["aclock"] = session.get("aclock", 0) + 1
    state = {"user": RODIN_USER, "cursor": {"anchor": position, "head": position}}
    _broadcast(path, "a:" + _awareness_update(client_id, session["aclock"], state))
    clock = session["aclock"]

    def withdraw():
        if session.get("aclock") == clock and _ysessions.get(path) is session:
            session["aclock"] = clock + 1
            _broadcast(path, "a:" + _awareness_update(client_id, clock + 1, None))

    asyncio.get_running_loop().call_later(CURSOR_LINGER_S, withdraw)


def _broadcast(path: str, message: str) -> None:
    for q in list(_ysubs.get(path, ())):
        try:
            q.put_nowait(message)
        except asyncio.QueueFull:
            pass


def _end_session(path: str, moved_to: str | None = None) -> None:
    """A tab that has the document open follows it to `moved_to`, or finds it gone."""
    if _ysessions.pop(_norm(path), None) is not None:
        _broadcast(_norm(path), f"s:moved:{moved_to}" if moved_to else "s:ended")


class YUpdateBody(BaseModel):
    path: str
    update: str   # base64-encoded Yjs update
    v: int = 1
    session: str | None = None   # the live session the tab joined: an update for another one is refused


SESSION_BYTES_CAP = 4 * guest.DOCUMENT_BODY_CAP     # what a guest's open document may encode to, with its history
MEASURE_EVERY_BYTES = 1024 * 1024


def _text_after(session: dict, update: bytes) -> int:
    """Bytes of text the document would have with `update` applied, counting the updates still waiting on
    something (this one may be what they wait for). Tried on a copy."""
    probe = Doc()
    probe.apply_update(session["doc"].get_update())
    for waiting in session["pending"]:
        probe.apply_update(waiting)
    probe.apply_update(update)
    return len(probe.get("content", type=Text))


def _grows(session: dict, update: bytes) -> bool:
    return _text_after(session, update) > len(session["doc"].get("content", type=Text))


def _guest_instance_update(path: str, session: dict, update: bytes) -> None:
    """What a guest's keystrokes may not do to the session, checked before they are applied: speak with the
    session's own client id (the assistant's, in every tab's eyes), or grow the document past what a
    document may be. Typing into a document already over the cap is refused; deleting from it is not."""
    doc = session["doc"]
    try:
        clients = _clocks(pycrdt.get_state(update))
    except Exception:
        raise HTTPException(400, "update must be a base64 Yjs update")
    if doc.client_id in clients:
        raise HTTPException(400, "that update claims to be the assistant's")
    held = len(doc.get("content", type=Text))
    if held + len(update) + sum(map(len, session["pending"])) > guest.DOCUMENT_BODY_CAP:
        # An update is never bigger than the text it inserts, so this is only a question near the cap.
        after = _text_after(session, update)
        if after > guest.DOCUMENT_BODY_CAP and after > held:
            raise HTTPException(413, "this document is as large as a document may be")


def _measure_guest_session(path: str, session: dict, update: bytes) -> None:
    """Text is capped above; anything else an update can carry is caught here: every MEASURE_EVERY_BYTES
    of updates the whole session is sized, and one that has grown past its allowance is ended."""
    session["inflow"] = session.get("inflow", 0) + len(update)
    if session["inflow"] < MEASURE_EVERY_BYTES:
        return
    session["inflow"] = 0
    if len(session["doc"].get_update()) > SESSION_BYTES_CAP:
        _end_session(path)
        raise HTTPException(413, "this document's live session grew too large and was closed; reload the editor")


def _live_session_bytes() -> int:
    """What open documents hold that the files do not: text past what is stored, and updates still waiting."""
    total = 0
    for path, session in list(_ysessions.items()):
        total += max(0, len(session["doc"].get("content", type=Text)) - _stored_bytes(path)) + sum(map(len, session["pending"]))
    return total


guest.tombstoned_bytes = lambda: min(vfs.tombstoned_bytes(), _undoable_allowance())
guest.live_session_bytes = _live_session_bytes


@app.post("/api/yupdate")
async def yupdate(body: YUpdateBody, request: Request):
    session = _ysessions.get(_norm(body.path))
    if body.v < SYNC_PROTOCOL or session is None:
        # An outdated tab seeds itself differently from the session, so its
        # updates would duplicate text. Drop them; its saves get a 409.
        return {"ok": False, "reason": "reload the editor"}
    if body.session is not None and body.session != session["id"]:
        # The session this tab joined is over, and this is another one. A tab's updates may be sent again some time
        # after they were made, so they are not to be taken for the new session's: the tab rejoins instead.
        raise HTTPException(409, "document has a new live session; reload the editor")
    try:
        update = base64.b64decode(body.update, validate=True)
    except Exception:
        raise HTTPException(400, "update must be a base64 Yjs update")
    guest_role = siteconfig.GUEST and getattr(request.state, "role", None) == "guest"
    if guest_role:
        try:
            _guest_instance_update(_norm(body.path), session, update)
            # a full guest may still delete, or otherwise shrink the text
            refusal = guest.admit(len(update), shrinking=lambda: not _grows(session, update))
        except HTTPException:
            session["refused"] = True
            raise
        if refusal is not None:
            session["refused"] = True        # the tab's text is now ahead of the session's: see put_doc
            return refusal
    try:
        session["doc"].apply_update(update)
    except Exception:
        raise HTTPException(400, "update must be a base64 Yjs update")
    _track_pending(session, update)
    session["used"] = time.monotonic()
    if session.get("unstored") is None:
        session["unstored"] = session["used"]
    _broadcast(_norm(body.path), body.update)
    if guest_role:
        _measure_guest_session(_norm(body.path), session, update)
    return {"ok": True}


@app.post("/api/awareness")
async def awareness(body: YUpdateBody):
    """Relay an ephemeral awareness (cursor/selection/presence) update to peers.
    Tagged 'a:' on the shared sync stream and never stored."""
    if len(body.update) > MAX_AWARENESS_BYTES:
        raise HTTPException(413, "an awareness update is a few hundred bytes")
    if _norm(body.path) not in _ysessions:
        return {"ok": False, "reason": "no live session"}
    try:
        base64.b64decode(body.update, validate=True)
    except Exception:
        raise HTTPException(400, "update must be base64")
    _broadcast(_norm(body.path), "a:" + body.update)
    return {"ok": True}


@app.get("/api/ystate")
def ystate(path: str):
    """Whether a doc has a live session, and its current shared text length."""
    session = _ysessions.get(_norm(path))
    return {"live": session is not None, "session": session and session["id"],
            "length": session and len(_session_text(session))}


@app.get("/api/ysync")
async def ysync(path: str, request: Request, v: int = 1):
    """SSE: announce the session id, send the full current state, then stream
    every new update. 's:'-tagged events carry the session id, 'a:' awareness."""
    path = _norm(path)
    guest = getattr(request.state, "role", None) == "guest"
    if sum(len(subs) for subs in _ysubs.values()) >= MAX_SUBSCRIBERS or (guest and len(_guest_ysubs) >= MAX_GUEST_SUBSCRIBERS):
        raise HTTPException(429, "too many open sync streams")
    q: asyncio.Queue = asyncio.Queue(maxsize=1024)
    _ysubs.setdefault(path, set()).add(q)
    if guest:
        _guest_ysubs.add(q)
    session = _ysessions.get(path)

    async def gen():
        try:
            yield ": connected\n\n"
            if v >= SYNC_PROTOCOL:
                yield f"data: s:{session['id'] if session else 'none'}\n\n"
                if session is not None:
                    yield f"data: {base64.b64encode(session['doc'].get_update()).decode()}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    u = await asyncio.wait_for(q.get(), timeout=25)
                    if v >= SYNC_PROTOCOL:     # an outdated tab can't apply session updates safely
                        yield f"data: {u}\n\n"
                except asyncio.TimeoutError:
                    yield ": ka\n\n"      # keepalive
        finally:
            _guest_ysubs.discard(q)
            subscribers = _ysubs.get(path)
            if subscribers is not None:
                subscribers.discard(q)
                if not subscribers:
                    del _ysubs[path]
            if path in _ysessions:
                _ysessions[path]["used"] = time.monotonic()      # a tab left it just now

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


_CLIENTLOG = siteconfig.CLIENTLOG
_CLIENTLOG_MAX_BYTES = 2 * 1024 * 1024


class ClientLogBody(BaseModel):
    level: str = "info"
    msg: str = ""


def _one_line(text: str, limit: int) -> str:
    """A client-supplied string on a single log line: a newline in it must not
    be able to start what looks like another entry."""
    return " ".join(text.split())[:limit]


@app.post("/api/clientlog")
async def clientlog(body: ClientLogBody):
    """Capture client-side errors/events (window.onerror, editor lifecycle) to a
    server log so the writer is actually troubleshootable without the browser
    console. Best-effort, single-line entries, and the file stops growing at
    _CLIENTLOG_MAX_BYTES."""
    try:
        if _CLIENTLOG.exists() and _CLIENTLOG.stat().st_size >= _CLIENTLOG_MAX_BYTES:
            return {"ok": False}
        stamp = datetime.datetime.now().isoformat(timespec="seconds")
        with open(_CLIENTLOG, "a") as f:
            f.write(f"{stamp} [{_one_line(body.level, 12)}] {_one_line(body.msg, 1800)}\n")
    except OSError:
        log.warning("could not write the client log", exc_info=True)
    return {"ok": True}


# There is no raw terminal stream in the writer. `/api/insight` used to
# screen-scrape the session's tmux pane here, which carried command output and
# so contradicted the activity feed's guarantee that tool results never reach
# the page. The terminal lives at `tmux attach` or ttyd (:8793), not here.


def _next_is_the_page() -> bool:
    """The rewrite (static/next) is what opens at "/", unless WRITER_PAGE=classic. Never for a guest or a student, whose
    pages it does not have yet; the page it replaces stays at /classic."""
    return os.environ.get("WRITER_PAGE") != "classic" and not siteconfig.GUEST and not school.enabled()


@app.get("/")
@app.get("/write")
@app.get("/classic")
def index(request: Request):
    """The app page, with this installation's names and relay filled in. An instance that opens on its
    lessons (LESSONS_HOME=1) sends "/" there, and keeps the writer one tap away at /write."""
    if request.url.path == "/" and os.environ.get("LESSONS_HOME") == "1":
        return RedirectResponse("lessons")
    if request.url.path == "/" and _next_is_the_page() and request.query_params.get("ui") not in ("classic", "wren"):
        return next_page()
    shown = siteconfig.browser_config()
    if school.enabled():
        shown["relay"] = ""         # the student has no business with the owner's chat relay
    off = features.off()
    if off:
        shown["off"] = off
        if "chat" in off:
            shown["relay"] = ""
        if "tickets" in off:
            shown.pop("tickets", None)
    config = json.dumps(shown).replace("</", "<\\/")
    wren = os.environ.get("WRITER_UI") == "wren" or request.query_params.get("ui") == "wren"
    page = (STATIC / ("wren.html" if wren else "index.html")).read_text()
    page = page.replace("{{assistant}}", html.escape(siteconfig.ASSISTANT_NAME))
    page = page.replace("/*{{config}}*/null", config)
    if school.enabled():     # the owner's activity feed and boards are not his to see
        hidden = "#rail, #board-btn, #board-pane"
        if wren:
            hidden += ", #wren-view-board, #wren-view-terminal, #wren-panel-terminal, #wren-tab-terminal, #wren-activity, #wren-board"
        page = page.replace("</head>", f"<style>{hidden} {{ display: none !important; }}</style></head>", 1)
    elif siteconfig.GUEST:   # the activity feed and the terminal behind it are admin-only
        hidden = "#rail, #lesson-btn, .board-clear, .board-delete"
        if wren:
            hidden += ", #wren-view-lessons, #wren-view-terminal, #wren-panel-terminal, #wren-tab-terminal, #wren-activity"
        page = page.replace("</head>", f"<style>{hidden} {{ display: none !important; }}</style></head>", 1)
    return HTMLResponse(features.trim(page))


@app.get("/next")
def next_page():
    """The rewrite of the page on ui-sdk (static/next), on the same documents as the page before it. The owner's own
    instance only. It is also what "/" serves, unless WRITER_PAGE=classic."""
    if siteconfig.GUEST or school.enabled():
        raise HTTPException(404)
    shown = siteconfig.browser_config()
    if siteconfig.SECURE_ORIGIN:
        shown["secure"] = siteconfig.SECURE_ORIGIN      # the page moves itself there: see next.html
    off = features.off()
    if off:
        shown["off"] = off      # the page leaves out what Features has switched off
    if os.environ.get("WRITER_OPENS_IN") == "edit":
        shown["opens"] = "edit"      # documents open in the editor, not in the rendered view
    if _next_is_the_page():
        shown["classic"] = "classic"      # where the page before this one is, for what this one cannot do yet
    page = (STATIC / "next" / "next.html").read_text()
    shown["build"] = _build(page)
    config = json.dumps(shown).replace("</", "<\\/")
    # not kept: a browser that starts again puts back a kept page without asking whether there is a newer one
    return HTMLResponse(page.replace("/*{{config}}*/null", config), headers={"Cache-Control": "no-store"})


def _build(page: str) -> str:
    """Which version of the page this is. Every change to one of its files changes a ?v= that leads to it."""
    return hashlib.sha256(page.encode()).hexdigest()[:12]


@app.get("/api/build")
def build():
    """For an open page, to tell whether it is still the one that would be sent now."""
    return {"build": _build((STATIC / "next" / "next.html").read_text())}


class VersionedStatic(StaticFiles):
    """StaticFiles that lets the browser keep a file for good when it was asked for with a ?v= version. The
    pages change the version whenever the file changes, so that URL never names different bytes. Files asked
    for without one keep the plain ETag revalidation. Private: the pages sit behind a login, and a shared cache has
    no business keeping them."""

    IMMUTABLE = "private, max-age=31536000, immutable"

    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        versioned = "v" in parse_qs(scope.get("query_string", b"").decode("latin-1"))
        if versioned and response.status_code in (200, 304):
            response.headers["Cache-Control"] = self.IMMUTABLE
        return response


app.mount("/static", VersionedStatic(directory=STATIC), name="static")


def include_extension_routers():
    """Extension routers go in last so the core always wins a path collision:
    Starlette serves the first matching route, so a colliding extension route is
    inert by construction. It is still a bug in the extension, so it is logged."""
    core_routes = list(app.router.routes)
    routers = registry.routers()
    for router in routers:
        app.include_router(router)
    registry.seal()
    claimed = {}
    for router in routers:
        for route in router.routes:
            for method in route.methods:
                winner = _first_matching_route(method, route.path)
                if winner in core_routes:
                    log.error("extension route %s %s is shadowed by core %s and will never be served",
                              method, route.path, winner.path)
                elif (method, route.path) in claimed:
                    log.error("extension route %s %s is shadowed by %s and will never be served",
                              method, route.path, claimed[(method, route.path)])
                claimed.setdefault((method, route.path), route.endpoint.__module__)


def _first_matching_route(method: str, path: str):
    scope = {"type": "http", "method": method, "path": path, "root_path": "", "headers": []}
    for route in app.router.routes:
        if route.matches(scope)[0] == Match.FULL:
            return route
    raise AssertionError(f"{method} {path} matches no route, not even its own")


include_extension_routers()


def _carry_renames() -> None:
    """A store from before norm() stripped each segment: rename what it would no longer find, and have what is keyed by
    path follow. A rename stays recorded as not carried until all of that has run, so that a crash has it run again."""
    vfs.clean_paths()
    documents, folders = vfs.uncarried()
    if not documents and not folders:
        return
    for old, new in [*folders.items(), *documents.items()]:
        log.warning("renamed %r to %r: a name may not begin or end with a space", old, new)
    if registry.fire("on_repath", vfs=vfs, documents=documents, renamed_folders=folders):
        vfs.carried()


_carry_renames()
if siteconfig.COMMENTS_STORE == "both":      # once every document has the name it keeps
    comments.bind_tables(commenttables.CommentTables(vfs))
