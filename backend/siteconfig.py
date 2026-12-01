"""Everything about one installation that the code must not assume.

Names, where data lives, and whether a chat relay exists all come from the
environment, with defaults that suit a fresh clone: data under ./data, a
generic owner and assistant, and no relay (so the chat pane stays hidden).
"""
from __future__ import annotations

import os
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / "data"


def _path(var: str, default: Path) -> Path:
    return Path(os.path.expanduser(os.environ.get(var) or str(default)))


OWNER_NAME = os.environ.get("WRITER_OWNER_NAME", "You")
ASSISTANT_NAME = os.environ.get("WRITER_ASSISTANT_NAME", "Assistant")
# Base URL of the chat relay (SSE at <base>/stream, POST at <base>/send), or
# empty for none. Without one, the chat pane and active listening are hidden.
RELAY_CHAT = os.environ.get("WRITER_RELAY_CHAT", "").rstrip("/")

# A guest instance belongs to someone who is not this machine's admin. The
# admin-only views (the assistant's activity feed and its live terminal) are
# never served there, whatever else the environment says, and nothing it sends
# to the relay may travel under the admin's conversation.
GUEST = os.environ.get("WRITER_GUEST") == "1"

# Tickets: the owner's beads tracker as a tab beside the writing. Off unless WRITER_TICKETS=1, and never on a
# guest or school instance, whatever else the environment says: beads hold private work and money items.
# WRITER_TICKETS_DIR is the beads project (where `bd` runs); WRITER_BD names the bd binary if it is not on PATH.
TICKETS = os.environ.get("WRITER_TICKETS") == "1" and not GUEST and os.environ.get("SCHOOL_MODE") != "1"
TICKETS_DIR = os.environ.get("WRITER_TICKETS_DIR", "").strip()
BD_BINARY = os.environ.get("WRITER_BD", "").strip() or "bd"

WRITER_ROOT = _path("WRITER_ROOT", DATA / "writing")
STATE_DIR = _path("WRITER_STATE_DIR", DATA / "state")
CLIENTLOG = _path("WRITER_CLIENTLOG", DATA / "client.log")


def browser_config() -> dict:
    """What the page needs to know, injected into index.html."""
    shown = {"owner": OWNER_NAME, "assistant": ASSISTANT_NAME, "relay": RELAY_CHAT}
    if TICKETS:
        shown["tickets"] = True      # only present when on, so every other instance's page is unchanged
    return shown
