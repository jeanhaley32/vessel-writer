"""Tickets: a beads tracker, as a tab beside the writing.

The `bd` command line is the only store. Every read and every edit here is a bd call, so the page
and the terminal always agree and there is no second database to drift from the first.

Beads hold private work: job search, money, the lab. So the owner's are the owner's alone, and a guest
instance can have tickets only from a beads project of its own, never the owner's. Three layers that do
not depend on each other:
  - siteconfig.TICKETS is off unless WRITER_TICKETS=1, and is forced off on a school instance. Off, no route
    is registered at all, so every path here is a plain 404. A guest instance (WRITER_GUEST=1) is on only
    with WRITER_GUEST_TICKETS_DIR too, a directory under its own data area that is not, holds or sits inside
    the owner's beads (WRITER_TICKETS_DIR, ignored there, and WRITER_GUEST_TICKETS_FORBID); any other
    combination is refused at start-up with a line in the log and tickets stay off.
  - the guest gate lists /api/tickets as closed, ahead of every router, and opens it only on a guest instance
    that has its own project.
  - every route here refuses with a 403 anyone but the owner, and on a guest instance the guest as well: the
    assistant's bearer token, the peer instance and a student never get in. Hiding the tab is not the
    protection; this is.

How bd is called. Always an argument list, never a shell string, from the beads directory, with a
small environment (the writer's token and the rest of its settings are not handed to a child). bd looks
for its project in BEADS_DIR, BEADS_DB, BD_DB, --db, --directory and --global before it looks at where it
runs, and in every directory above that; so none of those variables is passed on, no argument is ever one
of those flags. On a guest instance bd also gets a home of its own (<project>/.home) and none of the owner's
identity, BEADS_DIR pinned to the project's own .beads, and the project must hold what `bd init` makes
(.beads/metadata.json and .beads/embeddeddolt): bd passes over a .beads with less and opens the database of any
project above it, and the pin does not stop that. The project is also the very directory resolved at start-up,
so swapping it for a link is caught. That home holds a config that turns bd's anonymous usage metrics off (bd
otherwise turns them on and reports every call, reads included), rewritten if it ever says otherwise. Every bd
write on a guest instance is charged to the quota (each grows the journal by about 20 KB) and the calls are
rate-limited. The owner's own browser on a guest instance is served the guest's tickets and shares that
allowance and quota.
Free text goes in on stdin or as --flag=value, so a title or note that starts with a dash cannot
be read as an option. Ids, labels, statuses and priorities are checked against strict patterns
first. bd's embedded database allows one process at a time, so calls are taken one at a time, and
a pile-up of more than MAX_WAITING is refused with a 503 instead of holding the server's threads.
Output is read in chunks and the process is killed if it passes MAX_OUTPUT_BYTES or TIMEOUT_S.
"""
from __future__ import annotations

import json
import logging
import os
import re
import selectors
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from collections import deque
from contextlib import contextmanager

from fastapi import APIRouter, Depends, HTTPException, Request

import guest
import siteconfig

from . import registry
from . import hidden

log = logging.getLogger("vessel-writer.tickets")

TIMEOUT_S = float(os.environ.get("TICKETS_BD_TIMEOUT_S", "20"))
MAX_OUTPUT_BYTES = 16 * 1024 * 1024
MAX_WAITING = 8                   # calls queued behind the running one before the next is refused
MAX_LIST = 5000
MAX_ERROR_CHARS = 300
SEARCH_CHARS = 1500               # how much of a ticket's text the list carries, for the page's text search

# What `bd init --prefix` accepts: a letter or underscore, then letters, digits, underscores and hyphens, so a project
# called FY or My_Proj has ids like FY-1gs. Never a leading dash, a slash, a dot outside the numeric suffix or a space.
ID = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,23}(?:-[A-Za-z0-9_]{1,16}){1,3}(?:\.[0-9]{1,6}){0,4}")
LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,39}")
SETTABLE_STATUSES = ("open", "in_progress", "blocked", "deferred")     # closing goes through /close
TYPES = ("task", "bug", "feature", "epic", "chore", "decision")
PRIORITIES = range(0, 5)
TITLE_MAX, TEXT_MAX, REASON_MAX, LABELS_MAX = 200, 20000, 500, 20
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")      # tabs and newlines are text; the rest is not
BEADS_SUBDIR = ".beads"
GUEST_HOME = ".home"              # a guest instance's bd gets this as HOME, inside its own project directory
# Guest instance only: bd calls a minute through the routes, so a script cannot keep a core busy or grow the journal.
def _per_minute(name: str, default: int) -> int:
    """A cap from the environment. Empty or not a number: the default, with a line in the log. Zero or less is kept
    and means that kind of call is always refused."""
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        return int(raw.strip())
    except ValueError:
        log.warning("%s=%r is not a whole number; using %d", name, raw, default)
        return default


WRITES_PER_MIN = _per_minute("WRITER_GUEST_TICKETS_WRITES_PER_MIN", 30)
READS_PER_MIN = _per_minute("WRITER_GUEST_TICKETS_READS_PER_MIN", 120)
# What one bd write adds to the embedded database's journal, measured at 17-20 KB; the quota is charged this much
# (and the body) for every write, so a loop of small ones cannot outrun the measuring of the disk.
WRITE_COST_BYTES = 24 * 1024
# Not here, on purpose: BEADS_DIR, BEADS_DB and BD_DB name the project bd opens, BEADS_DOLT_* and BD_SOCKET the server it
# talks to. Only names on this list reach the child.
KEPT_ENV = ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME")


class BdError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def require_owner(request: Request):
    """The one gate. Anything that is not the signed-in owner (or the owner of a tokenless instance,
    which only the tailnet reaches) is refused, whatever else it is allowed to do on this app. On a guest
    instance, whose tickets are the guest's own, the guest passes too, and nobody else new."""
    role = getattr(request.state, "role", None)
    if role != "owner" and not (role == "guest" and siteconfig.GUEST_TICKETS):
        raise HTTPException(403, "tickets are for the owner only")


class _Window:
    """Calls in the last minute, to refuse the one past `limit`. Cheap and exact enough for one guest."""

    def __init__(self):
        self.times, self.lock = deque(), threading.Lock()

    def take(self, limit: int) -> float:
        """0 if this call is allowed (and counted), else the seconds until one would be."""
        now = time.monotonic()
        with self.lock:
            while self.times and now - self.times[0] >= 60:
                self.times.popleft()
            if len(self.times) >= limit:
                return 60 - (now - self.times[0])
            self.times.append(now)
            return 0


_reads, _writes = _Window(), _Window()


def rate_limit(request: Request):
    """On a guest instance only: past the cap the answer is a 429 and bd is not run."""
    if not siteconfig.GUEST_TICKETS:
        return
    read = request.method in ("GET", "HEAD")
    limit = READS_PER_MIN if read else WRITES_PER_MIN
    wait = (_reads if read else _writes).take(limit) if limit > 0 else 60
    if wait:
        raise HTTPException(429, "too many ticket requests; try again in a moment", headers={"Retry-After": str(int(wait) + 1)})


def _admit(adds: bool, body=None):
    """On a guest instance every bd write is charged to the quota, because each one grows the database on disk.
    A write that only tidies (close, reopen, a status or priority change, removing a label) is let through
    a little past the quota, as everywhere else on this instance, so a full guest can still clear up."""
    if not siteconfig.GUEST:
        return
    refusal = guest.admit(WRITE_COST_BYTES + len(json.dumps(body or {})), shrinking=not adds)
    if refusal is not None:
        raise HTTPException(refusal.status_code, json.loads(refusal.body)["detail"])


router = APIRouter(prefix="/api/tickets", dependencies=[Depends(require_owner), Depends(rate_limit)])


# --- running bd ---

_queue = threading.Lock()         # held by whoever is running bd
_waiting = 0
_count = threading.Lock()         # guards _waiting
_held = threading.local()


def _env(project: str) -> dict:
    env = {k: os.environ[k] for k in KEPT_ENV if k in os.environ}
    env.update(NO_COLOR="1", BD_NON_INTERACTIVE="1")
    if siteconfig.GUEST_TICKETS:
        # Nothing of the owner's: not their home (git and dolt identity, bd's config), not their user name. The
        # actor is the instance's own owner name, and git is told to read no configuration at all.
        home = _guest_home(project)
        for name in ("USER", "LOGNAME"):
            env.pop(name, None)
        env.update(HOME=home, XDG_CONFIG_HOME=os.path.join(home, ".config"), XDG_DATA_HOME=os.path.join(home, ".local", "share"),
                   BEADS_DIR=os.path.join(project, BEADS_SUBDIR), BEADS_ACTOR=siteconfig.OWNER_NAME, BD_ACTOR=siteconfig.OWNER_NAME,
                   GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_NOSYSTEM="1")
    return env


METRICS_OFF = "metrics:\n    disabled: true\n"


def _guest_home(project: str) -> str:
    """The guest project's own HOME, made if it is not there, with bd's anonymous usage metrics switched off in
    it. Without a config of its own bd turns them on and sends an event to an outside address on every call, reads
    included. Nothing on the way to the file may be a link."""
    home = os.path.join(project, GUEST_HOME)
    if os.path.islink(home) or os.path.realpath(home) != home:
        raise BdError(503, "the guest's bd home is not a plain directory")
    try:
        os.makedirs(home, mode=0o700, exist_ok=True)
        folder = home
        for part in (".config", "bd"):
            folder = os.path.join(folder, part)
            if os.path.islink(folder):
                raise BdError(503, "the guest's bd home holds a link where bd's config should be")
            os.makedirs(folder, mode=0o700, exist_ok=True)
        _write_metrics_off(os.path.join(folder, "config.yaml"))
    except OSError as e:
        raise BdError(503, f"the guest's bd home could not be made: {e.strerror}") from e
    return home


def _metrics_off(text: str) -> bool:
    inside = False
    for line in text.splitlines():
        if line and not line[0].isspace():
            inside = line.strip() == "metrics:"
        elif inside and line.strip() == "disabled: true":
            return True
    return False


def _write_metrics_off(path: str):
    """Make path say `metrics: disabled: true`: made if missing, rewritten if it says anything else."""
    if os.path.islink(path):
        raise BdError(503, "the guest's bd config is a link")
    try:
        with open(path) as f:
            if _metrics_off(f.read()):
                return
    except FileNotFoundError:
        pass
    fd, temp = tempfile.mkstemp(prefix=".config-", dir=os.path.dirname(path))      # new, mode 0600, beside it
    try:
        with os.fdopen(fd, "w") as f:
            f.write(METRICS_OFF)
        os.replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise


def _binary() -> str:
    found = shutil.which(siteconfig.BD_BINARY)
    if not found:
        raise BdError(503, "the bd command is not installed here")
    return found


def _project() -> str:
    if not siteconfig.TICKETS_DIR:
        raise BdError(503, "WRITER_TICKETS_DIR is not set")
    path = os.path.expanduser(siteconfig.TICKETS_DIR)
    if not os.path.isdir(path):
        raise BdError(503, "the beads directory is not there")
    if siteconfig.GUEST_TICKETS:
        _own_beads(path)
    return path


def _initialised(beads: str) -> bool:
    """What `bd init` leaves. A .beads with less (only metadata.json, say) is passed over by bd, which then opens the
    database of a project above it."""
    meta, database = os.path.join(beads, "metadata.json"), os.path.join(beads, "embeddeddolt")
    return (os.path.isfile(meta) and os.path.isdir(database) and not os.path.islink(meta) and not os.path.islink(database)
            and os.path.realpath(meta) == meta and os.path.realpath(database) == database)


def _own_beads(path: str):
    """A guest's project must hold a .beads of its own that stays inside it. `path` is the directory as it
    was resolved at start-up (siteconfig), and it has to still be that directory: replacing it with a link
    would otherwise turn it into someone else's. Without a .beads bd would climb to whatever project lies
    above."""
    beads = os.path.join(path, BEADS_SUBDIR)
    if os.path.realpath(path) != path or os.path.realpath(beads) != beads or not _initialised(beads):
        raise BdError(503, "the guest's beads project is not set up (run bd init in its directory)")


@contextmanager
def exclusive():
    """Hold the line to bd, so a read-then-write (or an edit and the read that shows its result) is not
    broken up by another request."""
    global _waiting
    with _count:
        if _waiting >= MAX_WAITING:
            raise BdError(503, "tickets are busy; try again in a moment")
        _waiting += 1
    try:
        with _queue:
            _held.on = True
            try:
                yield
            finally:
                _held.on = False
    finally:
        with _count:
            _waiting -= 1


def _reap(proc: subprocess.Popen):
    """Make sure nothing of this call is left running, and its pipes are closed."""
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
    proc.wait()
    for pipe in (proc.stdin, proc.stdout, proc.stderr):
        if pipe is not None:
            pipe.close()


def run(args: list[str], stdin: str | None = None) -> bytes:
    """One bd call, inside exclusive(). Returns stdout; any failure is a BdError with a status."""
    if not getattr(_held, "on", False):
        raise RuntimeError("bd must be called inside exclusive()")
    command = [_binary(), *args]
    try:
        project = _project()
        proc = subprocess.Popen(command, cwd=project, env=_env(project), stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    except OSError as e:
        raise BdError(503, f"bd could not be started: {e.strerror}") from e
    try:
        try:
            if stdin:
                proc.stdin.write(stdin.encode())      # at most TEXT_MAX characters: fits the pipe
            proc.stdin.close()
        except OSError:
            pass                                       # bd did not want it; its exit status says why
        out, err = _read(proc)
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired as e:
        raise BdError(504, "bd took too long") from e
    finally:
        _reap(proc)
    if proc.returncode != 0:
        raise _failure(out, err)
    return out


def _read(proc: subprocess.Popen) -> tuple[bytes, bytes]:
    chunks = {proc.stdout: [], proc.stderr: []}
    total = 0
    deadline = time.monotonic() + TIMEOUT_S
    with selectors.DefaultSelector() as sel:
        sel.register(proc.stdout, selectors.EVENT_READ)
        sel.register(proc.stderr, selectors.EVENT_READ)
        while sel.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise BdError(504, "bd took too long")
            for key, _ in sel.select(remaining):
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    sel.unregister(key.fileobj)
                    continue
                total += len(chunk)
                if total > MAX_OUTPUT_BYTES:
                    raise BdError(502, "bd answered with more than the page can take")
                chunks[key.fileobj].append(chunk)
    return b"".join(chunks[proc.stdout]), b"".join(chunks[proc.stderr])


def _failure(out: bytes, err: bytes) -> BdError:
    """What bd said when it failed, as a status and a short line. It speaks on stderr, or as JSON on stdout."""
    text = err.decode(errors="replace").strip()
    if not text:
        try:
            text = str(json.loads(out).get("error", ""))
        except (ValueError, AttributeError):
            text = out.decode(errors="replace").strip()
    line = (text.splitlines() or ["bd failed"])[0].removeprefix("Error:").strip()
    line = CONTROL.sub(" ", line)[:MAX_ERROR_CHARS] or "bd failed"
    lowered = text.lower()
    if "no issue found" in lowered or "no issues found" in lowered:
        return BdError(404, "no such ticket")
    if "invalid" in lowered or "looks like a flag" in lowered or "must be" in lowered:
        return BdError(400, line)
    if lowered.startswith("cannot "):           # bd refusing on the ticket's state, such as closing one that is blocked
        return BdError(409, line)
    if re.search(r"\block(ed)?\b|another process", lowered):
        return BdError(503, "bd is busy elsewhere; try again in a moment")
    log.warning("bd failed: %s", line)
    return BdError(502, f"bd failed: {line}")


def _json(raw: bytes):
    try:
        return json.loads(raw)
    except ValueError as e:
        raise BdError(502, "bd answered with something that is not JSON") from e


# --- what the page is given ---

def _slim(issue: dict) -> dict:
    """A list row: enough to sort, filter and search, without every ticket's whole text."""
    text = f"{issue.get('description') or ''}\n{issue.get('notes') or ''}"
    row = {k: issue.get(k) for k in ("id", "title", "status", "priority", "issue_type", "assignee", "created_at",
                                     "updated_at", "closed_at", "dependency_count", "dependent_count", "comment_count")}
    row["labels"] = list(issue.get("labels") or [])
    row["search"] = text[:SEARCH_CHARS]
    return row


SUMMARY_FIELDS = ("id", "title", "status", "priority", "assignee", "updated_at")


def _summary(issue: dict) -> dict:
    """A row for the side dock and the go-to list: what they show and sort by, with no labels and no search text."""
    return {k: issue.get(k) for k in SUMMARY_FIELDS}


def _linked(items) -> list[dict]:
    return [{k: item.get(k) for k in ("id", "title", "status", "priority", "issue_type", "dependency_type")}
            for item in (items or []) if isinstance(item, dict)]


def _detail(issue: dict) -> dict:
    out = {k: issue.get(k) for k in ("id", "title", "description", "notes", "design", "acceptance_criteria", "status",
                                     "priority", "issue_type", "assignee", "owner", "created_at", "created_by",
                                     "updated_at", "closed_at", "close_reason")}
    out["labels"] = list(issue.get("labels") or [])
    out["dependencies"] = _linked(issue.get("dependencies"))
    out["dependents"] = _linked(issue.get("dependents"))
    out["comments"] = [{k: c.get(k) for k in ("id", "author", "text", "created_at")}
                       for c in (issue.get("comments") or []) if isinstance(c, dict)]
    return out


def _show(ticket_id: str) -> dict:
    data = _json(run(["show", ticket_id, "--json", "--include-comments", "--include-dependents"]))
    issue = data[0] if isinstance(data, list) and data else data
    if not isinstance(issue, dict) or issue.get("id") != ticket_id:
        raise BdError(404, "no such ticket")
    return _detail(issue)


# --- checking what the page sends ---

def _fail(message: str):
    raise HTTPException(400, message)


def _id(value) -> str:
    if not isinstance(value, str) or len(value) > 64 or not ID.fullmatch(value):
        raise HTTPException(400, "not a ticket id")
    return value


def _text(body: dict, key: str, limit: int, required=False) -> str | None:
    value = body.get(key)
    if value is None or value == "":
        if required:
            _fail(f"{key} is required")
        return None
    if not isinstance(value, str):
        _fail(f"{key} must be text")
    if len(value) > limit:
        _fail(f"{key} is over {limit} characters")
    if CONTROL.search(value):
        _fail(f"{key} has control characters")
    if not value.strip():
        _fail(f"{key} is empty" if required else f"{key} is blank")
    return value


def _title(body: dict, required=True) -> str | None:
    value = _text(body, "title", TITLE_MAX, required)
    if value is not None and "\n" in value:
        _fail("a title is one line")
    return value.strip() if value else None


def _priority(body: dict) -> str | None:
    value = body.get("priority")
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value not in PRIORITIES:
        _fail("priority is 0 (highest) to 4")
    return str(value)


def _labels(body: dict, key: str) -> list[str]:
    value = body.get(key)
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > LABELS_MAX or not all(isinstance(v, str) for v in value):
        _fail(f"{key} is a list of up to {LABELS_MAX} labels")
    for label in value:
        if not LABEL.fullmatch(label):
            _fail(f"{label[:40]!r} is not a label (letters, digits and _ . : / -, up to 40)")
    return list(dict.fromkeys(value))


def _body(body) -> dict:
    if not isinstance(body, dict):
        _fail("send a JSON object")
    return body


def _answer(call):
    try:
        return call()
    except BdError as e:
        raise HTTPException(e.status, e.message) from e


# --- routes ---

@router.get("")
def list_tickets(fields: str | None = None, label: str | None = None):
    """The tracker's tickets. By default each row is slim (_slim), for the full Tickets tab. ?fields=summary sends
    only what the dock and the go-to list show (about a fifth of the bytes), and ?fields=count only how many are
    open, for the badge on the Tickets switch. ?label= keeps only the tickets that carry it (a workspace's)."""
    if label is not None and not LABEL.fullmatch(label):
        raise HTTPException(400, "that is not a label")
    if fields not in (None, "summary", "count"):
        raise HTTPException(400, "fields is summary or count")

    def go():
        with exclusive():
            issues = _json(run(["list", "--all", "-n", "0", "--json"]))
        if not isinstance(issues, list):
            raise BdError(502, "bd answered with something that is not a list")
        kept = [i for i in hidden.shown_tickets([i for i in issues[:MAX_LIST] if isinstance(i, dict)]) if isinstance(i, dict) and isinstance(i.get("id"), str)
                and (label is None or label in (i.get("labels") or []))]
        truncated = len(issues) > MAX_LIST
        if fields == "count":
            return {"open": sum(1 for i in kept if i.get("status") != "closed"), "total": len(kept), "truncated": truncated}
        return {"tickets": [(_summary if fields == "summary" else _slim)(i) for i in kept], "truncated": truncated}
    return _answer(go)


@router.get("/{ticket_id}")
def get_ticket(ticket_id: str):
    ticket_id = _id(ticket_id)

    def go():
        with exclusive():
            return _show(ticket_id)
    return _answer(go)


@router.post("")
def create_ticket(body: dict):
    body = _body(body)
    title = _title(body)
    description = _text(body, "description", TEXT_MAX)
    priority = _priority(body)
    kind = body.get("type", "task")
    if kind not in TYPES:
        _fail(f"type is one of {', '.join(TYPES)}")
    labels = _labels(body, "labels")
    args = ["create", f"--title={title}", f"--type={kind}", "--json"]
    if priority is not None:
        args.append(f"--priority={priority}")
    if labels:
        args.append(f"--labels={','.join(labels)}")
    if description:
        args.append("--stdin")

    def go():
        _admit(True, body)
        with exclusive():
            made = _json(run(args, stdin=description))
            made = made[0] if isinstance(made, list) and made else made
            new_id = made.get("id") if isinstance(made, dict) else None
            if not isinstance(new_id, str) or not ID.fullmatch(new_id):
                raise BdError(502, "bd did not say which ticket it made")
            return _show(new_id)
    return _answer(go)


@router.patch("/{ticket_id}")
def edit_ticket(ticket_id: str, body: dict):
    ticket_id = _id(ticket_id)
    body = _body(body)
    unknown = set(body) - {"title", "status", "priority", "add_labels", "remove_labels"}
    if unknown:
        _fail(f"cannot change {', '.join(sorted(unknown))} here")
    args = ["update", ticket_id, "--json"]
    title = _title(body, required=False)
    if title:
        args.append(f"--title={title}")
    status = body.get("status")
    if status is not None:
        if status not in SETTABLE_STATUSES:
            _fail(f"status is one of {', '.join(SETTABLE_STATUSES)}; closing and reopening have their own buttons")
        args.append(f"--status={status}")
    priority = _priority(body)
    if priority is not None:
        args.append(f"--priority={priority}")
    added, removed = _labels(body, "add_labels"), _labels(body, "remove_labels")
    if set(added) & set(removed):
        _fail("a label cannot be added and removed at once")
    args += [f"--add-label={label}" for label in added] + [f"--remove-label={label}" for label in removed]
    if len(args) == 3:
        _fail("nothing to change")
    adds = bool(title or added)

    def go():
        _admit(adds, body)
        with exclusive():
            if status is not None and _show(ticket_id)["status"] == "closed":
                raise BdError(409, "this ticket is closed; reopen it first")
            run(args)
            return _show(ticket_id)
    return _answer(go)


@router.post("/{ticket_id}/close")
def close_ticket(ticket_id: str, body: dict | None = None):
    ticket_id = _id(ticket_id)
    body = _body(body or {})
    reason = _text(body, "reason", REASON_MAX)
    if body.get("force") not in (None, True, False):
        _fail("force is true or false")
    # bd will not close a ticket that open tickets still block unless told to
    args = ["close", ticket_id, "--json"] + ([f"--reason={reason}"] if reason else []) + (["--force"] if body.get("force") else [])

    def go():
        _admit(False, body)
        with exclusive():
            run(args)
            return _show(ticket_id)
    return _answer(go)


@router.post("/{ticket_id}/reopen")
def reopen_ticket(ticket_id: str, body: dict | None = None):
    ticket_id = _id(ticket_id)
    reason = _text(_body(body or {}), "reason", REASON_MAX)
    args = ["reopen", ticket_id, "--json"] + ([f"--reason={reason}"] if reason else [])

    def go():
        _admit(False, body)
        with exclusive():
            run(args)
            return _show(ticket_id)
    return _answer(go)


def _add_text(ticket_id: str, body, verb: str):
    ticket_id = _id(ticket_id)
    text = _text(_body(body), "text", TEXT_MAX, required=True)

    def go():
        _admit(True, body)
        with exclusive():
            run([verb, ticket_id, "--stdin", "--json"], stdin=text)
            return _show(ticket_id)
    return _answer(go)


@router.post("/{ticket_id}/note")
def add_note(ticket_id: str, body: dict):
    """Appended to the ticket's notes, as `bd note` does."""
    return _add_text(ticket_id, body, "note")


@router.post("/{ticket_id}/comment")
def add_comment(ticket_id: str, body: dict):
    return _add_text(ticket_id, body, "comment")


if siteconfig.TICKETS:
    if siteconfig.GUEST_TICKETS:
        try:
            _guest_home(os.path.expanduser(siteconfig.TICKETS_DIR))
        except BdError as e:
            log.warning("guest tickets: %s", e.message)
    registry.route(router)
