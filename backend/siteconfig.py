"""Everything about one installation that the code must not assume.

Names, where data lives, and whether a chat relay exists all come from the
environment, with defaults that suit a fresh clone: data under ./data, a
generic owner and assistant, and no relay (so the chat pane stays hidden).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

log = logging.getLogger("vessel-writer.siteconfig")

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

WRITER_ROOT = _path("WRITER_ROOT", DATA / "writing")
STATE_DIR = _path("WRITER_STATE_DIR", DATA / "state")
CLIENTLOG = _path("WRITER_CLIENTLOG", DATA / "client.log")

# How long what is typed may wait in a live session before the server stores it without being asked.
AUTOSAVE_SECONDS = max(0.2, float(os.environ.get("WRITER_AUTOSAVE_SECONDS") or 5))

# How long a deleted document can be brought back, before the clean-up (/api/reap) may take it away for good.
KEEP_DELETED_DAYS = max(0.0, float(os.environ.get("WRITER_KEEP_DELETED_DAYS") or 30))

# Where comments are kept (docs/one-database.md): in comments.json alone, or in the index database as well, which is then
# compared with the file.
COMMENTS_STORE = os.environ.get("WRITER_COMMENTS_STORE", "").strip() or "files"


def comments_store_problem() -> str:
    """Why this installation's WRITER_COMMENTS_STORE cannot be had, or ""."""
    if COMMENTS_STORE == "database":
        return "WRITER_COMMENTS_STORE=database is not built yet: use files or both"
    return "" if COMMENTS_STORE in ("files", "both") else f"WRITER_COMMENTS_STORE is {COMMENTS_STORE!r}: use files or both"


def _real(path: str) -> str:
    return os.path.realpath(os.path.expanduser(path))


def _inside(path: str, root: str) -> bool:
    return path == root or path.startswith(root.rstrip("/") + "/")


def _overlap(a: str, b: str) -> bool:
    return _inside(a, b) or _inside(b, a)


DEFAULT_FORBIDDEN = "~/vessel-log"


def guest_tickets_dir(environ, state_dir, writer_root, clientlog=None) -> tuple[str, str]:
    """The beads project a guest instance may use, as (real path, ""), or ("", why not). Both empty is a guest
    instance that never asked for tickets. Every comparison is on resolved paths, symlinks followed, so a link
    cannot dress the owner's beads up as the guest's.

    Refused: a directory that is missing or not absolute; one that equals, holds or sits inside WRITER_TICKETS_DIR
    (the owner's own setting, which a guest instance never uses) or any root in WRITER_GUEST_TICKETS_FORBID
    (colon-separated, default ~/vessel-log); one that is not inside the parent of the state directory, which
    is this instance's own area; one that overlaps the state directory, the documents or the upload directory
    (WRITER_UPLOAD_DIR, default <state>/uploads), which the guest writes to; and one that holds or is the client
    log (WRITER_CLIENTLOG, default ./data/client.log), which the browser writes to."""
    if environ.get("WRITER_TICKETS") != "1" or environ.get("SCHOOL_MODE") == "1":
        return "", ""
    raw = os.path.expanduser(environ.get("WRITER_GUEST_TICKETS_DIR", "").strip())
    if not raw:
        return "", "WRITER_GUEST_TICKETS_DIR is not set"
    if not os.path.isabs(raw):
        return "", "WRITER_GUEST_TICKETS_DIR is not an absolute path"
    path = _real(raw)
    if not os.path.isdir(path):
        return "", f"WRITER_GUEST_TICKETS_DIR {path} is not a directory"
    owner = environ.get("WRITER_TICKETS_DIR", "").strip()
    forbidden = [r for r in (environ.get("WRITER_GUEST_TICKETS_FORBID", "").strip() or DEFAULT_FORBIDDEN).split(":") if r.strip()]
    for root in ([owner] if owner else []) + forbidden:
        if _overlap(path, _real(root.strip())):
            return "", f"{path} is, holds or sits inside {_real(root.strip())}, which is not the guest's to use"
    state, documents = _real(str(state_dir)), _real(str(writer_root))
    area = os.path.dirname(state)
    if path == area or not _inside(path, area):
        return "", f"{path} is not inside this instance's own directory {area}"
    uploads = _real(environ.get("WRITER_UPLOAD_DIR", "").strip() or os.path.join(state, "uploads"))
    if _overlap(path, state) or _overlap(path, documents) or _overlap(path, uploads):
        return "", f"{path} overlaps the guest's own state, documents or uploads"
    log_file = _real(str(clientlog)) if clientlog else _real(environ.get("WRITER_CLIENTLOG", "").strip() or str(DATA / "client.log"))
    if _inside(log_file, path):
        return "", f"{path} is, or holds, the client log {log_file}"
    return path, ""


# Tickets: the beads tracker as a tab beside the writing. Off unless WRITER_TICKETS=1, and never on a school instance.
# Beads hold private work and money items, so the owner's and a guest's are never the same project.
#   - Owner instance: WRITER_TICKETS_DIR is the beads project (where `bd` runs); only the owner's role is served.
#   - Guest instance (WRITER_GUEST=1): on only with WRITER_TICKETS=1 and WRITER_GUEST_TICKETS_DIR, a directory of the
#     guest's own under this instance's data area, and not the owner's beads (see guest_tickets_dir). The owner's
#     WRITER_TICKETS_DIR is ignored there. The guest and the owner's browser are served, and only their project.
# Any refused combination leaves tickets off, with one line in the log. WRITER_BD names the bd binary if it is not on PATH.
if GUEST:
    TICKETS_DIR, _why = guest_tickets_dir(os.environ, STATE_DIR, WRITER_ROOT, CLIENTLOG)
    TICKETS = bool(TICKETS_DIR)
    if _why:
        log.warning("tickets stay off on this guest instance: %s", _why)
else:
    TICKETS = os.environ.get("WRITER_TICKETS") == "1" and os.environ.get("SCHOOL_MODE") != "1"
    TICKETS_DIR = os.environ.get("WRITER_TICKETS_DIR", "").strip()
GUEST_TICKETS = GUEST and TICKETS
BD_BINARY = os.environ.get("WRITER_BD", "").strip() or "bd"


# Where this writer is served over HTTPS, as "https://host" with no path. Over plain HTTP a browser gives one site six
# connections for all its tabs, and each tab of the page holds three or four open for live edits, comments, activity and
# chat: two tabs stall each other. HTTP/2 has no such limit, so the next page moves itself to this origin.
SECURE_ORIGIN = os.environ.get("WRITER_SECURE_ORIGIN", "").strip().rstrip("/")

# The names this writer answers to, comma-separated, ports ignored. IP addresses, localhost and the host of
# WRITER_SECURE_ORIGIN need no listing. Unset, any name is answered (and one line logged), so an install already
# reached by a name of its own keeps working.
ALLOWED_HOSTS = os.environ.get("WRITER_ALLOWED_HOSTS", "")


# Where the browser finds VS Code: a path on this writer's own address ("/code/") or a whole URL. With it the Code part
# (guided tours of code changes) is offered; never on a guest or a school instance.
VSCODE_URL = "" if GUEST or os.environ.get("SCHOOL_MODE") == "1" else os.environ.get("WRITER_VSCODE_URL", "").strip()
# VS Code runs on another machine or in a container: its folders are not here to be looked for
VSCODE_ELSEWHERE = os.environ.get("WRITER_VSCODE_ELSEWHERE") == "1"


def browser_config() -> dict:
    """What the page needs to know, injected into index.html."""
    shown = {"owner": OWNER_NAME, "assistant": ASSISTANT_NAME, "relay": RELAY_CHAT}
    if TICKETS:
        shown["tickets"] = True      # only present when on, so every other instance's page is unchanged
    if VSCODE_URL:
        shown["vscode"] = VSCODE_URL      # likewise
    return shown
