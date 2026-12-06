"""School mode: one student gets the lessons room and a writer of his own, and nothing else.

On with SCHOOL_MODE=1. The student arrives through Cloudflare Access (see
accessjwt.py) and has the role "student". This gate sits behind the auth
middleware and answers 404 to every route a student has no business with, so
the rest of the app is not even revealed. The assistant's bearer token and the
owner's browser session keep full reach.
"""
from __future__ import annotations

import os

from fastapi.responses import JSONResponse, RedirectResponse

# The lessons room, and the writer for his own notes. The writer here is a separate folder of his own;
# nothing that reaches the assistant (listening), the owner's terminal (activity), the shared board or
# comments is on the list.
STUDENT_GET = {"/lessons", "/api/lessons/state", "/api/lessons/status", "/api/lessons/stream",
               "/api/lessons/history", "/api/lessons/sessions", "/api/lessons/portrait",
               "/write", "/api/structure", "/api/doc", "/api/export", "/api/history", "/api/version", "/api/ysync", "/api/hidden",
               "/api/lessons/shell/stream"}      # the Laptop terminal: only this instance's sandbox (lessons.py checks it)
STUDENT_POST = {"/api/lessons/input", "/api/lessons/action", "/api/lessons/notes", "/api/lessons/talk",
                "/api/lessons/presence", "/api/lessons/commons",
                "/api/lessons/answer", "/api/lessons/hint", "/api/lessons/explain", "/api/lessons/similar", "/api/lessons/skip",
                "/api/mkdir", "/api/rmdir", "/api/move", "/api/delete", "/api/undelete", "/api/yupdate",
                "/api/awareness", "/api/lessons/shell/input", "/api/lessons/shell/resize"}
STUDENT_PUT = {"/api/doc"}
BODY_CAP = 1024 * 1024
STATIC_PREFIX = "/static/"
VIA_CLOUDFLARE = b"cf-ray"


REFUSED_IF_SET = ("INGEST_PG_DSN",)      # would write his documents into the owner's recall index
REQUIRED = ("LESSONS_PLAYER_NOTE", "LESSONS_CHARACTER", "LESSONS_ACTOR", "LESSONS_SOURCE", "LESSON_SCRIPT",
            "LESSON_SCRIPT_STATE", "SCHOOL_WORKSPACE", "SCHOOL_CHECKS_DIR", "WRITER_OWNER_NAME")


def enabled() -> bool:
    return os.environ.get("SCHOOL_MODE", "") == "1"


def shell_permitted(container: str) -> bool:
    """In school mode the only terminal is the student's own Laptop sandbox (LESSON_LAPTOP_CONTAINER): a panel that names
    any other container is refused, whoever placed it, so a lesson can never hand the student a shell into anything else."""
    if not enabled():
        return True
    own = os.environ.get("LESSON_LAPTOP_CONTAINER", "").strip()
    return bool(own) and container == own


def missing_settings() -> list[str]:
    """Settings school mode cannot run without. Each default elsewhere falls back to the owner, so a
    missing one would put the student's words in the owner's name; better to refuse to start."""
    return ([name for name in REQUIRED if not os.environ.get(name, "").strip()]
            + [f"{name} unset" for name in REFUSED_IF_SET if os.environ.get(name, "").strip()])


def _same_origin(headers: dict) -> bool:
    """A student's browser posts from the page itself. A post from another site, or one that is not JSON
    (which skips the browser's preflight), is refused."""
    if not headers.get("content-type", "").lower().startswith("application/json"):
        return False
    if headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        return False
    origin = headers.get("origin")
    return origin is None or origin.split("://", 1)[-1] == headers.get("host", "")


def student_may(method: str, path: str) -> bool:
    if method == "GET":
        return path in STUDENT_GET or path.startswith(STATIC_PREFIX) and ".." not in path
    return (method == "POST" and path in STUDENT_POST) or (method == "PUT" and path in STUDENT_PUT)


class SchoolGate:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if not enabled() or scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        if scope["type"] == "websocket":
            return await send({"type": "websocket.close", "code": 1008})
        role = scope.get("state", {}).get("role")
        path, method = scope["path"], scope["method"]
        # Owner, assistant and peer never arrive through Cloudflare, so whatever comes that way is the student
        # or nobody, however it got its role.
        if role != "student" and any(name == VIA_CLOUDFLARE for name, _ in scope["headers"]):
            return await JSONResponse({"detail": "not found"}, status_code=404)(scope, receive, send)
        if role is None:
            # The login paths stay open for the owner on this machine, never through Cloudflare.
            via_cloudflare = any(name == VIA_CLOUDFLARE for name, _ in scope["headers"])
            if via_cloudflare:
                return await JSONResponse({"detail": "not found"}, status_code=404)(scope, receive, send)
        elif role == "student":
            if method == "GET" and path == "/":
                return await RedirectResponse("lessons")(scope, receive, send)
            if not student_may(method, path):
                return await JSONResponse({"detail": "not found"}, status_code=404)(scope, receive, send)
            headers = {k.decode().lower(): v.decode("latin-1") for k, v in scope["headers"]}
            if method in ("POST", "PUT"):
                if not _same_origin(headers):
                    return await JSONResponse({"detail": "not from this page"}, status_code=403)(scope, receive, send)
                if "transfer-encoding" in headers:       # a streamed body has no length to check
                    return await JSONResponse({"detail": "send a whole request"}, status_code=411)(scope, receive, send)
                if int(headers.get("content-length") or 0) > BODY_CAP:
                    return await JSONResponse({"detail": "that is too large"}, status_code=413)(scope, receive, send)
        return await self.app(scope, receive, send)
