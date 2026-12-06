"""Guest instance: one person who is not this machine's admin gets a writer of their own.

On with WRITER_GUEST=1. The guest arrives through Cloudflare Access (see accessjwt.py) and has the
role "guest". This gate sits behind the auth middleware. For the guest it is an allowlist, as
school.SchoolGate is for a student: every route the page uses is listed, anything else answers 404 so
the rest of the app is not even revealed, and what is let through is checked for where it came from,
how big it is and whether the guest still has room. The assistant's bearer token and the owner's
browser session keep their reach, except that on any guest instance the admin-only views stay closed.
"""
from __future__ import annotations

import os
import threading
import time
from pathlib import Path

from fastapi.responses import JSONResponse, Response

import siteconfig

# The admin's own surfaces: the lessons (Play), the activity feed and the terminal behind it, the tickets. Closed for
# every role on a guest instance, ahead of every router, so a route added later under these is closed
# by default. The tickets open only when this instance has a beads project of the guest's own
# (siteconfig.GUEST_TICKETS); until then they stay shut like the rest.
CLOSED = ("/lessons", "/api/lessons", "/api/activity", "/api/tickets", "/term")
TICKETS = "/api/tickets"

# What the guest's page uses, and nothing else. The board is read-only for the guest: drawing on it is
# the assistant's. Not here on purpose: login and login-link (a way to mint the owner's session),
# /api/doc/edit and /api/reap (the assistant's), /api/hidden, /api/reconcile, the board's writes,
# comments/meta, and the launcher and its resources.
GET = {"/", "/write", "/favicon.ico",
       "/api/tree", "/api/structure", "/api/doc", "/api/history", "/api/version",
       "/api/ysync",
       "/api/comments", "/api/comments/stream",
       "/api/listening",
       "/api/board", "/api/board/list", "/api/board/stream", "/board-render",
       "/api/auth/check"}
POST = {"/api/mkdir", "/api/rmdir", "/api/move", "/api/delete", "/api/undelete", "/api/restore",
        "/api/yupdate", "/api/awareness",
        "/api/comments", "/api/comments/reply", "/api/comments/resolve", "/api/comments/detach",
        "/api/comments/restore",
        "/api/upload", "/api/clientlog"}
PUT = {"/api/doc", "/api/listening"}
UPLOAD_PREFIX = "/api/upload/"       # GET of one image by its hash name
STATIC_PREFIX = "/static/"

DOCUMENT_BODY_CAP = 2 * 1024 * 1024
OTHER_BODY_CAP = 256 * 1024
DOCUMENT_ROUTES = {"/api/doc", "/api/yupdate"}      # text of the guest's own writing
UPLOAD_ROUTE = "/api/upload"
# What adds to what is stored. The rest (delete, resolve, move, ...) stays possible when the guest is full.
GROWS = DOCUMENT_ROUTES | {UPLOAD_ROUTE, "/api/comments", "/api/comments/reply", "/api/restore", "/api/mkdir"}
CHECKED_BY_ROUTE = {"/api/doc", "/api/yupdate"}      # the route knows whether the write grows anything, so it asks admit() itself
USAGE_TTL_S = 2.0
SHRINK_LEEWAY = 1.1          # a write that does not make the document bigger is let through up to this far over

# What the app tells this module about what the files do not show. Set by app.py.
tombstoned_bytes = lambda: 0      # disk held by deleted documents: undoable, but not the guest's to fill
live_session_bytes = lambda: 0    # text and waiting updates held in memory for open documents

_usage_lock = threading.Lock()
_usage = (0.0, 0)            # (monotonic time measured, bytes)


def closed(path: str) -> bool:
    return any(path == p or path.startswith(p + "/") for p in CLOSED if not (p == TICKETS and siteconfig.GUEST_TICKETS))


def _ticket_route(method: str, path: str) -> bool:
    """The routes the tickets tab calls, and no others: the list, one ticket, and the five writes on them."""
    if path == TICKETS:
        parts = []
    elif path.startswith(TICKETS + "/"):
        parts = path[len(TICKETS) + 1:].split("/")
    else:
        return False
    if "" in parts or len(parts) > 2:
        return False
    if method in ("GET", "HEAD"):
        return len(parts) <= 1
    if method == "POST":
        return len(parts) == 0 or (len(parts) == 2 and parts[1] in ("close", "reopen", "note", "comment"))
    return method == "PATCH" and len(parts) == 1


def _adds_ticket_text(path: str) -> bool:
    """A ticket write that stores more (a new ticket, an edit, a note, a comment); closing and reopening do not
    count, so a full guest can still close tickets."""
    return (path == TICKETS or path.startswith(TICKETS + "/")) and not path.endswith(("/close", "/reopen"))


def allowed(method: str, path: str) -> bool:
    if siteconfig.GUEST_TICKETS and (path == TICKETS or path.startswith(TICKETS + "/")):
        return _ticket_route(method, path)
    if method in ("GET", "HEAD"):
        return (path in GET or (path.startswith(UPLOAD_PREFIX) and "/" not in path[len(UPLOAD_PREFIX):])
                or (path.startswith(STATIC_PREFIX) and ".." not in path))
    return (method == "POST" and path in POST) or (method == "PUT" and path in PUT)


def body_cap(path: str) -> int:
    from extensions import uploads
    if path == UPLOAD_ROUTE:
        return uploads.MAX_BYTES
    return DOCUMENT_BODY_CAP if path in DOCUMENT_ROUTES else OTHER_BODY_CAP


def quota_bytes() -> int:
    try:
        return int(float(os.environ.get("GUEST_QUOTA_MB") or 500) * 1024 * 1024)
    except ValueError:
        return 500 * 1024 * 1024


def _tree_size(root: Path) -> int:
    total = 0
    stack = [root]
    while stack:
        try:
            with os.scandir(stack.pop()) as entries:
                for entry in entries:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                        elif entry.is_file(follow_symlinks=False):
                            total += entry.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def storage_dirs() -> list[Path]:
    """Where the guest's things live: documents, state, uploads. One nested in another is counted once."""
    from extensions import uploads
    found = [Path(p).resolve() for p in (siteconfig.WRITER_ROOT, siteconfig.STATE_DIR, uploads.UPLOAD_DIR,
                                         *([siteconfig.TICKETS_DIR] if siteconfig.GUEST_TICKETS else []))]
    return [p for p in dict.fromkeys(found) if not any(q != p and q in p.parents for q in found)]


def used_bytes() -> int:
    """Bytes the guest holds: what is on disk, less what deleting freed, plus what open documents hold in
    memory. Measured at most every USAGE_TTL_S, so a busy editor does not walk the disk; what writes have
    been let through since is added by admit()."""
    global _usage
    with _usage_lock:
        measured_at, total = _usage
        if time.monotonic() - measured_at > USAGE_TTL_S:
            total = max(0, sum(_tree_size(p) for p in storage_dirs()) - tombstoned_bytes()) + live_session_bytes()
            _usage = (time.monotonic(), total)
        return total


def remeasure() -> None:
    """Measure again on the next ask: something was deleted, and the guest should see the room at once."""
    global _usage
    with _usage_lock:
        _usage = (0.0, _usage[1])


def _reserve(length: int) -> None:
    global _usage
    with _usage_lock:
        _usage = (_usage[0], _usage[1] + length)


def admit(length: int, shrinking=False) -> JSONResponse | None:
    """Room for a write of `length` bytes, or the refusal. A write that does not make anything bigger
    (`shrinking`, or a function that says so, asked only when it matters) is let through a little past the
    quota, so a full guest can still cut text down."""
    quota = quota_bytes()
    used = used_bytes()
    if used + length > quota and not (used < quota * SHRINK_LEEWAY and (shrinking() if callable(shrinking) else shrinking)):
        return _refuse(f"this writer is full ({used // (1024 * 1024)} of {quota // (1024 * 1024)} MB). Deleting "
                       "documents frees space at once; uploaded images cannot be removed from here, so if they "
                       "are what fills it, ask the owner.", 507)
    _reserve(length)
    return None


def _same_origin(headers: dict) -> bool:
    """The guest's browser posts from the page itself. A request another site caused is refused."""
    if headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        return False
    origin = headers.get("origin")
    if origin is None:
        return True
    return origin.split("://", 1)[-1] == headers.get("host", "")


def _refuse(detail: str, status: int) -> JSONResponse:
    return JSONResponse({"detail": detail}, status_code=status)


def check_write(method: str, path: str, headers: dict) -> JSONResponse | None:
    """Why this write from the guest is refused, or None."""
    if not _same_origin(headers):
        return _refuse("not from this page", 403)
    if "transfer-encoding" in headers:       # a streamed body has no length to check
        return _refuse("send a whole request", 411)
    try:
        length = int(headers.get("content-length") or 0)
    except ValueError:
        return _refuse("bad content-length", 400)
    if length < 0:
        return _refuse("bad content-length", 400)
    if length > body_cap(path):
        return _refuse("that is too large", 413)
    # A body that is not JSON skips the browser's preflight, so only the image upload may send one.
    if length and path != UPLOAD_ROUTE and not headers.get("content-type", "").lower().startswith("application/json"):
        return _refuse("not from this page", 403)
    if (path in GROWS and path not in CHECKED_BY_ROUTE) or (method != "GET" and _adds_ticket_text(path)):
        return admit(length)
    return None


class GuestGate:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if not siteconfig.GUEST or scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        path = scope["path"]
        role = scope.get("state", {}).get("role")
        if closed(path):
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            if path == "/api/activity/stream":      # 204 makes the page's EventSource stop instead of retrying forever
                return await Response(status_code=204)(scope, receive, send)
            return await _refuse("not available on this instance", 404)(scope, receive, send)
        if role == "guest":
            if scope["type"] == "websocket":        # the page opens none
                return await send({"type": "websocket.close", "code": 1008})
            method = scope["method"]
            if not allowed(method, path):
                return await _refuse("not found", 404)(scope, receive, send)
            if method not in ("GET", "HEAD"):
                headers = {k.decode().lower(): v.decode("latin-1") for k, v in scope["headers"]}
                refusal = check_write(method, path, headers)
                if refusal is not None:
                    return await refusal(scope, receive, send)
        return await self.app(scope, receive, send)
