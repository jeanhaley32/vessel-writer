"""A peer lessons instance: where the other player's position and chat come from.

Two instances run the same world, one per player, so each player keeps their own
story, progress and sandbox. They share only two things, passed here: where each
player stands, and what they say to each other. Each instance forwards its own
player's moves and words to the other's loopback API with that instance's bearer
token, off the request path, and gives up quietly while the peer is down.

Config: PEER_URL (the other instance, e.g. http://127.0.0.1:8803), PEER_TOKEN_FILE.
"""
from __future__ import annotations

import json
import logging
import os
import queue
import threading
import time
import urllib.request
from pathlib import Path

log = logging.getLogger("vessel-writer.lessonpeer")

URL = os.environ.get("PEER_URL", "").strip().rstrip("/")
TOKEN_FILE = os.environ.get("PEER_TOKEN_FILE", "").strip()
TIMEOUT_S = 2
WARN_EVERY_S = 300

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The peer secret goes only where it was sent, never to a redirect target."""

    def redirect_request(self, *args, **kwargs):
        return None


_opener = urllib.request.build_opener(_NoRedirect)
_outbox: queue.Queue = queue.Queue(maxsize=200)
_last_warn = 0.0


def enabled() -> bool:
    return bool(URL and TOKEN_FILE)


def send(payload: dict) -> None:
    """Hand a message to the peer. Never blocks; a full outbox drops the newest."""
    if not enabled():
        return
    try:
        _outbox.put_nowait(payload)
    except queue.Full:
        pass


def _post(payload: dict) -> None:
    token = Path(os.path.expanduser(TOKEN_FILE)).read_text().strip()
    request = urllib.request.Request(f"{URL}/api/lessons/peer", data=json.dumps(payload).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
    with _opener.open(request, timeout=TIMEOUT_S):
        pass


def _run() -> None:
    global _last_warn
    while True:
        payload = _outbox.get()
        try:
            _post(payload)
        except Exception as exc:
            if time.monotonic() - _last_warn > WARN_EVERY_S:
                _last_warn = time.monotonic()
                log.warning("lessons peer unreachable (%s); its player will not see this one", exc)


threading.Thread(target=_run, name="lessons-peer", daemon=True).start()
