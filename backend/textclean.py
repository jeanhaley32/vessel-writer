"""A str can hold half of a character (a lone surrogate): JSON can name one, and a page that cuts a string through an
emoji sends one. It cannot be written as UTF-8, so one that is kept breaks every answer that carries it. It is taken
out here, from what is sent (Middleware) and from what was already stored (statefile.load).
"""
from __future__ import annotations

import json
import re

from fastapi.responses import JSONResponse

LONE = re.compile("[\ud800-\udfff]")
HALVES = "".join(map(chr, range(0xD800, 0xE000)))
# What JSON that names one can look like: the escape, the bytes themselves, or an encoding with NULs in it (UTF-16).
SUSPECT = re.compile(rb"\\u[dD][89a-fA-F]|\xed[\xa0-\xbf]|\x00")
# Left as sent: an upload is an image, and the Morning page and show refuse such text themselves.
AS_SENT = ("/api/upload", "/api/morning", "/api/show")


def clean(value, key=None):
    """`value` as parsed JSON, with each lone surrogate replaced. One at either end of a quote is dropped instead: a
    cut left it there, and without it the quote is still found in its document."""
    if isinstance(value, str):
        return LONE.sub("\ufffd", value.strip(HALVES) if key == "quote" else value)
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        return {clean(k): clean(v, k) for k, v in value.items()}
    return value


def _clean_body(body: bytes) -> bytes:
    """`body`, rewritten only when it is JSON that holds a lone surrogate."""
    if not SUSPECT.search(body):
        return body
    try:
        sent = json.loads(body)
    except ValueError:
        return body          # not JSON: the route says what is wrong with it
    cleaned = clean(sent)
    return body if cleaned == sent else json.dumps(cleaned, ensure_ascii=False).encode()


class Middleware:
    """Innermost, so that the body is read only once everything before it has let the request through."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS")
                or any(scope["path"] == p or scope["path"].startswith(p + "/") for p in AS_SENT)):
            return await self.app(scope, receive, send)
        chunks, message = [], await receive()
        while message["type"] == "http.request":
            chunks.append(message.get("body", b""))
            if not message.get("more_body"):
                break
            message = await receive()
        if message["type"] != "http.request":
            return          # the client left before it had sent it all
        try:
            body = _clean_body(b"".join(chunks))
        except RecursionError:
            return await JSONResponse({"detail": "that is nested too deeply"}, status_code=400)(scope, receive, send)
        held = [{"type": "http.request", "body": body, "more_body": False}]

        async def replay():
            return held.pop() if held else await receive()

        await self.app(scope, replay, send)
