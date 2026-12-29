"""Which page caused a request, and which name it came for.

A browser says both in headers that a page cannot set for itself. Programs that are not browsers (writer-mcp,
curl, the peer instance) do not say whose page they are, and pass.
"""
from __future__ import annotations

import ipaddress
import logging
import re
from urllib.parse import urlsplit

import siteconfig

log = logging.getLogger("vessel-writer.origincheck")

DEFAULT_PORT = {"http": 80, "https": 443}
_HOST = re.compile(r"(\[[0-9A-Fa-f:.]+\]|[^\[\]:/?#@\s]+)(?::([0-9]{1,5}))?")
_warned = False


def _split(netloc: str) -> tuple[str, int | None] | None:
    """(name, port) of "name[:port]", or None for anything else."""
    found = _HOST.fullmatch(netloc.strip())
    if not found:
        return None
    return found[1].strip("[]").lower().rstrip("."), int(found[2]) if found[2] else None


def same_origin(headers) -> bool:
    """False when a browser says another page than this writer's own caused the request.

    A port left out, of Origin or of Host, is the default one for the Origin's scheme. The scheme this
    process sees, and X-Forwarded-Proto, are not consulted: a proxy that ends HTTPS talks plain HTTP from
    there on, and a second proxy behind it may well report that instead."""
    if headers.get("sec-fetch-site", "none") not in ("same-origin", "none"):
        return False
    origin = headers.get("origin")
    if origin is None:
        return True
    scheme, _, netloc = origin.partition("://")
    theirs, ours = _split(netloc), _split(headers.get("host", ""))
    if scheme not in DEFAULT_PORT or not theirs or not ours:      # "null" is one: a sandboxed frame or a local file
        return False
    default = DEFAULT_PORT[scheme]
    return (theirs[0], theirs[1] or default) == (ours[0], ours[1] or default)


def _listed(entries) -> set[str]:
    return {parts[0] for parts in map(_split, entries) if parts}


def known_host(host: str) -> bool:
    """Whether to answer to this Host: an IP address, localhost, or a name in WRITER_ALLOWED_HOSTS. With none
    listed every name is answered, and the first one is logged."""
    global _warned
    if not host:                        # no browser leaves it out
        return True
    parts = _split(host)
    name = parts[0] if parts else host
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    allowed = [e for e in siteconfig.ALLOWED_HOSTS.split(",") if e.strip()]
    secure = urlsplit(siteconfig.SECURE_ORIGIN).netloc      # a name this writer is already told it has
    if name == "localhost" or name in _listed(allowed + [secure]):
        return True
    if allowed:
        return False
    if not _warned:
        _warned = True
        log.warning("answering to the name %r, and to any other: set WRITER_ALLOWED_HOSTS to the names this "
                    "writer is reached by, and the rest are refused", name[:255])
    return True
