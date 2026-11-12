"""School mode: one student gets the lessons room and nothing else.

On with SCHOOL_MODE=1. The student arrives through Cloudflare Access (see
accessjwt.py) and has the role "student". This gate sits behind the auth
middleware and answers 404 to every route a student has no business with, so
the rest of the app is not even revealed. The assistant's bearer token and the
owner's browser session keep full reach.
"""
from __future__ import annotations

import os

from fastapi.responses import JSONResponse, RedirectResponse

STUDENT_GET = {"/lessons", "/api/lessons/state", "/api/lessons/status", "/api/lessons/stream",
               "/api/lessons/history", "/api/lessons/sessions"}
STUDENT_POST = {"/api/lessons/input", "/api/lessons/action", "/api/lessons/notes",
                "/api/lessons/presence", "/api/lessons/commons"}
STATIC_PREFIX = "/static/"
VIA_CLOUDFLARE = b"cf-ray"


def enabled() -> bool:
    return os.environ.get("SCHOOL_MODE", "") == "1"


def student_may(method: str, path: str) -> bool:
    if method == "GET":
        return path in STUDENT_GET or path.startswith(STATIC_PREFIX) and ".." not in path
    return method == "POST" and path in STUDENT_POST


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
        if role is None:
            # The login paths stay open for the owner on this machine, never through Cloudflare.
            via_cloudflare = any(name == VIA_CLOUDFLARE for name, _ in scope["headers"])
            if via_cloudflare:
                return await JSONResponse({"detail": "not found"}, status_code=404)(scope, receive, send)
        elif role == "student":
            if method == "GET" and path == "/":
                return await RedirectResponse("/lessons")(scope, receive, send)
            if not student_may(method, path):
                return await JSONResponse({"detail": "not found"}, status_code=404)(scope, receive, send)
        return await self.app(scope, receive, send)
