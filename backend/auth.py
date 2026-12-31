"""Owner authentication: one token, one owner.

Off until a token exists, so an install on loopback behaves as it always has.
A guest or a school instance never runs without one.
Once WRITER_TOKEN is set (or the token file exists), every request needs either
the session cookie a browser gets by logging in, or the token as a bearer
header (scripts, the MCP adapter, Rodin's curl).

Two rules that are easy to get wrong:
  - Loopback is not trusted. Behind the reverse proxy every request arrives
    from 127.0.0.1, so trusting loopback would trust everyone the proxy admits.
  - An install that binds beyond loopback with no token refuses to start
    (check_bind), so a careless deploy fails loudly instead of running open.

The cookie carries an HMAC of the token, never the token itself, so changing
the token signs every browser out.

Ahead of all that, token or not, the middleware refuses a request for a name the
writer does not answer to, and a write or websocket that another site's page
caused (origincheck.py).
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import logging
import os
import secrets
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from starlette.requests import HTTPConnection
from fastapi.responses import HTMLResponse, JSONResponse, Response
from pydantic import BaseModel

import accessjwt
import origincheck
import personas
import school
import siteconfig

log = logging.getLogger("vessel-writer.auth")

COOKIE = os.environ.get("WRITER_COOKIE_NAME") or "vw_session"
COOKIE_MAX_AGE_S = 90 * 86400
LINK_TTL_S = 300
FAILED_LOGIN_DELAY_S = 0.5
TOKEN_FILE = Path(os.path.expanduser(os.environ.get("WRITER_TOKEN_FILE") or str(siteconfig.STATE_DIR / "token")))

# Reachable without a session: the login itself, and the pages that show the
# login form in place of the app.
OPEN_PATHS = {("POST", "/api/login"), ("GET", "/login")}
LOGIN_PAGES = {"/", "/launcher"}
READ_METHODS = {"GET", "HEAD", "OPTIONS"}

VIA_CLOUDFLARE = b"cf-ray"

router = APIRouter()
_last_token = ""                   # the last token read from the file; see token()
_links: dict[str, float] = {}      # one-time login code -> expiry (monotonic)


def token() -> str:
    """The configured token, or "" when auth is off. Read per call so a token
    file written while the app runs takes effect without a restart."""
    global _last_token
    value = os.environ.get("WRITER_TOKEN", "").strip()
    if value:
        return value
    try:
        value = TOKEN_FILE.read_text().strip()
    except OSError:
        return _last_token      # an unreadable file (out of file handles, mid-rewrite) must not switch auth off
    if value:
        _last_token = value
    return value or _last_token


def enabled() -> bool:
    return bool(token())


def _session_value(tok: str) -> str:
    return hmac.new(tok.encode(), b"vessel-writer session", hashlib.sha256).hexdigest()


def _authorised(request: HTTPConnection, tok: str) -> bool:
    bearer = request.headers.get("authorization", "")
    if bearer.lower().startswith("bearer ") and hmac.compare_digest(bearer[7:].strip().encode(), tok.encode()):
        return True
    cookie = request.cookies.get(COOKIE, "")
    return bool(cookie) and hmac.compare_digest(cookie.encode(), _session_value(tok).encode())


PEER_ROUTE = "/api/lessons/peer"
PEER_SECRET_FILE = os.environ.get("PEER_SECRET_FILE", "").strip()


def _peer_secret() -> str:
    try:
        return Path(os.path.expanduser(PEER_SECRET_FILE)).read_text().strip() if PEER_SECRET_FILE else ""
    except OSError:
        return ""


def _is_peer(request: HTTPConnection) -> bool:
    bearer = request.headers.get("authorization", "")
    secret = _peer_secret()
    return bool(secret and request.url.path == PEER_ROUTE and bearer.lower().startswith("bearer ")
                and hmac.compare_digest(bearer[7:].strip().encode(), secret.encode()))


def _role(request: HTTPConnection, tok: str) -> str | None:
    """"assistant" for the bearer token, "peer" for the other instance's secret on its one route,
    "owner" for a signed-in browser, else None."""
    bearer = request.headers.get("authorization", "")
    if bearer.lower().startswith("bearer ") and hmac.compare_digest(bearer[7:].strip().encode(), tok.encode()):
        return "assistant"
    if _is_peer(request):
        return "peer"
    cookie = request.cookies.get(COOKIE, "")
    if cookie and hmac.compare_digest(cookie.encode(), _session_value(tok).encode()):
        return "owner"
    return None


def check_bind(host: str) -> None:
    """Refuse to serve beyond loopback with no token."""
    if enabled():
        return
    try:
        loopback = host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = False
    if not loopback:
        raise SystemExit(f"vessel-writer: refusing to bind {host} without WRITER_TOKEN; "
                         "set a token or bind to 127.0.0.1")


class AuthMiddleware:
    """Plain ASGI rather than BaseHTTPMiddleware, which wraps every response in
    a stream of its own and has a history of breaking disconnect detection on
    long-lived SSE responses like the sync and comment streams."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        websocket = scope["type"] == "websocket"
        request = HTTPConnection(scope)
        if not origincheck.known_host(request.headers.get("host", "")):
            return await _refuse(scope, receive, send, 403, "this writer does not answer to that name "
                                                            "(WRITER_ALLOWED_HOSTS)")
        if (websocket or scope["method"] not in READ_METHODS) and not origincheck.same_origin(request.headers):
            log.warning("refused a request from another site: Origin %r, Sec-Fetch-Site %r, Host %r",
                        *(request.headers.get(name) for name in ("origin", "sec-fetch-site", "host")))
            return await _refuse(scope, receive, send, 403, "not from this page")
        tok = token()
        state = scope.setdefault("state", {})
        bearer = request.headers.get("authorization", "")
        key = bearer[7:].strip() if bearer.lower().startswith("bearer ") else ""
        if personas.is_key(key):      # one of several assistants (personas.py): by its key, or not at all
            persona = None if siteconfig.GUEST or school.enabled() else await asyncio.to_thread(personas.by_key, key)
            if persona is None:
                return await _refuse(scope, receive, send, 401, "that key is not, or no longer, an assistant's of this writer")
            state["role"], state["persona"] = "assistant", persona
            reset = personas.current.set(persona)
            try:
                return await self.app(scope, receive, send)
            finally:
                personas.current.reset(reset)
        if not tok:
            # No token: the plain instance, reached only over the tailnet, where everyone who gets this far is the
            # owner. The peer instance still has to show its secret on its one route.
            if _is_peer(request):
                state["role"] = "peer"
            elif siteconfig.GUEST or school.enabled():
                return await _refuse(scope, receive, send, 503, "this instance has no token, so it answers nobody")
            else:
                state["role"] = "owner"
            return await self.app(scope, receive, send)
        role = _role(request, tok)
        if role is None:
            email = await accessjwt.identity(request.headers.get(accessjwt.HEADER, ""))
            role = ("guest" if siteconfig.GUEST else "student") if email else None
        if siteconfig.GUEST and role != "guest" and any(name == VIA_CLOUDFLARE for name, _ in scope["headers"]):
            # From the internet a guest instance knows one way in: the guest's own Cloudflare Access login.
            # The token and its cookie are for this machine and the tailnet, never for the public door.
            return await _refuse(scope, receive, send, 404)
        if role is not None:
            state["role"] = role
        if role is not None or (not websocket and (scope["method"], request.url.path) in OPEN_PATHS):
            return await self.app(scope, receive, send)
        if websocket:                   # a socket has no login form to answer with; it is refused outright
            return await send({"type": "websocket.close", "code": 1008})
        if scope["method"] == "GET" and request.url.path in LOGIN_PAGES:
            response = HTMLResponse(LOGIN_PAGE, status_code=401)
        else:
            response = JSONResponse({"detail": "log in first"}, status_code=401)
        await response(scope, receive, send)


async def _refuse(scope, receive, send, status: int, detail: str = "not found"):
    if scope["type"] == "websocket":
        return await send({"type": "websocket.close", "code": 1008})
    await JSONResponse({"detail": detail}, status_code=status)(scope, receive, send)


def _set_session(response: Response, request: Request, tok: str) -> Response:
    secure = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(COOKIE, _session_value(tok), max_age=COOKIE_MAX_AGE_S,
                        httponly=True, samesite="strict", secure=secure)
    return response


def _not_a_persona() -> None:
    if personas.current.get():
        raise HTTPException(403, "this is not for an assistant with a key of its own")


class LoginBody(BaseModel):
    token: str


@router.get("/api/auth/check")
def auth_check():
    """For the reverse proxy's auth_request: 204 when the caller is signed in.
    The middleware has already refused anyone who is not, with a 401. What the
    proxy keeps behind this is not for a named assistant."""
    _not_a_persona()
    return Response(status_code=204)


@router.post("/api/login")
async def login(body: LoginBody, request: Request):
    tok = token()
    if not tok:
        return {"ok": True}
    if not hmac.compare_digest(body.token.strip().encode(), tok.encode()):
        await asyncio.sleep(FAILED_LOGIN_DELAY_S)
        raise HTTPException(401, "that is not the token")
    return _set_session(JSONResponse({"ok": True}), request, tok)


@router.post("/api/login-link")
def login_link():
    """A one-time code for signing a device in without typing the token, for the
    owner and the first assistant (the middleware has let nobody else in but the
    named assistants)."""
    _not_a_persona()
    now = time.monotonic()
    for code, expiry in list(_links.items()):
        if expiry < now:
            del _links[code]
    code = secrets.token_urlsafe(24)
    _links[code] = now + LINK_TTL_S
    return {"path": f"login?code={code}", "expires_in_s": LINK_TTL_S}


@router.get("/login")
def redeem(code: str, request: Request):
    tok = token()
    expiry = _links.pop(code, None)
    if not tok or expiry is None or expiry < time.monotonic():
        return HTMLResponse(LOGIN_PAGE.replace("<!--note-->",
                            '<p class="note">That link has expired or was already used.</p>'),
                            status_code=401)
    # A page, not a redirect: a link opened from another app (a chat client)
    # makes the whole redirect chain cross-site, and the browser then holds back
    # the SameSite=Strict cookie it was just given, so the app answered 401 and
    # the spent link said it had expired. A navigation this page starts is
    # same-site, so the cookie goes with it. Relative, so it lands on the app
    # whatever prefix the proxy mounts it at.
    return _set_session(HTMLResponse(SIGNED_IN_PAGE), request, tok)


SIGNED_IN_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0; url=./">
<title>vessel-writer</title></head>
<body><p>Signed in. <a href="./">Open the writer</a>.</p>
<script>location.replace("./")</script></body></html>
"""


LOGIN_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vessel-writer</title>
<style>
  :root { color-scheme: light dark; --ink:#2b2a27; --paper:#f7f5f0; --line:#d9d4c7; --accent:#b8561f; }
  @media (prefers-color-scheme: dark) { :root { --ink:#e8e4da; --paper:#1d1c1a; --line:#3a3833; } }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--paper);
         color:var(--ink); font:16px/1.5 Georgia, "Iowan Old Style", serif; padding:16px; box-sizing:border-box; }
  form { width:min(22rem, 100%); display:grid; gap:.75rem; }
  h1 { font-size:1.25rem; font-weight:normal; margin:0 0 .5rem; letter-spacing:.02em; }
  label { font-size:.85rem; }
  input { font:inherit; padding:.6rem .7rem; border:1px solid var(--line); border-radius:4px;
          background:transparent; color:inherit; }
  button { font:inherit; padding:.6rem; border:0; border-radius:4px; background:var(--accent); color:#fff; cursor:pointer; }
  .note { font-size:.9rem; margin:0; }
  #err { color:var(--accent); min-height:1.5em; }
</style></head>
<body>
<form id="f" method="post" autocomplete="on">
  <h1>vessel&#8202;&middot;&#8202;writer</h1>
  <!--note-->
  <input type="text" name="username" value="owner" autocomplete="username" hidden>
  <label for="t">Token</label>
  <input id="t" name="password" type="password" autocomplete="current-password" required autofocus>
  <button type="submit">Log in</button>
  <p id="err" class="note" role="alert"></p>
</form>
<script>
document.getElementById("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = await fetch("api/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: document.getElementById("t").value }) });
  // On a spent login link, reloading would land on that link again; go to the app instead.
  if (r.ok) location.pathname.endsWith("/login") ? location.replace("./") : location.reload();
  else document.getElementById("err").textContent = "That token didn't match.";
});
</script>
</body></html>
"""
