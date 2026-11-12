"""Cloudflare Access identity: who the request is from, proven by the JWT Access adds.

Access sits in front of the tunnel and signs every request it lets through with
a short-lived RS256 token in `Cf-Access-Jwt-Assertion`. We check the signature
against the team's published keys, the audience of our own Access application,
the issuer, the expiry and the email, so a request that did not pass through
Access (or passed as someone else) is nobody.

On when ACCESS_TEAM, ACCESS_AUD and ACCESS_EMAILS (comma list) are all set.
Fails closed: any problem fetching keys or reading the token means no identity.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
import urllib.request

import jwt

log = logging.getLogger("vessel-writer.accessjwt")

HEADER = "cf-access-jwt-assertion"
KEY_TTL_S = 3600
REFRESH_MIN_INTERVAL_S = 30
FETCH_TIMEOUT_S = 5

_lock = threading.Lock()
_keys: dict[str, object] = {}
_fetched = 0.0
_attempted = 0.0


def team() -> str:
    return os.environ.get("ACCESS_TEAM", "").strip()


def audience() -> str:
    return os.environ.get("ACCESS_AUD", "").strip()


def emails() -> set[str]:
    return {e.strip().lower() for e in os.environ.get("ACCESS_EMAILS", "").split(",") if e.strip()}


def enabled() -> bool:
    return bool(team() and audience() and emails())


def _issuer() -> str:
    return f"https://{team()}.cloudflareaccess.com"


def _fetch_certs() -> dict:
    url = os.environ.get("ACCESS_CERTS_URL") or f"{_issuer()}/cdn-cgi/access/certs"    # the override is for tests
    with urllib.request.urlopen(url, timeout=FETCH_TIMEOUT_S) as response:
        return json.load(response)


def _refresh() -> None:
    """Replace the cached keys. Never raises: a failed fetch keeps the old keys
    and the caller sees an unknown key, which is no identity."""
    global _keys, _fetched, _attempted
    with _lock:
        now = time.monotonic()
        if now - _attempted < REFRESH_MIN_INTERVAL_S:
            return
        _attempted = now
        try:
            fresh = {k["kid"]: jwt.PyJWK(k).key for k in _fetch_certs().get("keys", []) if k.get("kid")}
        except Exception as exc:
            log.warning("access keys could not be fetched (%s)", exc)
            return
        if fresh:
            _keys, _fetched = fresh, now


async def identity(token: str) -> str | None:
    """The verified email for this token, or None."""
    if not enabled() or not token:
        return None
    try:
        kid = jwt.get_unverified_header(token).get("kid")
    except jwt.PyJWTError:
        return None
    now = time.monotonic()
    if (kid not in _keys or now - _fetched > KEY_TTL_S) and now - _attempted >= REFRESH_MIN_INTERVAL_S:
        await asyncio.to_thread(_refresh)
    key = _keys.get(kid)
    if key is None:
        return None
    try:
        claims = jwt.decode(token, key, algorithms=["RS256"], audience=audience(), issuer=_issuer(),
                            options={"require": ["exp", "iat", "aud", "iss"]})
    except jwt.PyJWTError:
        return None
    email = str(claims.get("email", "")).strip().lower()
    return email if email in emails() else None
