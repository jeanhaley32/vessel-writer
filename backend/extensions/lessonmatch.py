"""Matching the player's typed lines against the script's patterns, with a time limit.

A pattern can take seconds, or minutes, on an awkward line: stacked repeats like \\w{0,20}\\w{0,20}... or a repeated group
that repeats. Python's re cannot be interrupted, and no check of a pattern's shape catches every such case without also
refusing the patterns authors really write, so the work is bounded instead: a line is matched on its first MATCH_CHARS
characters, in a small helper process, and a pattern that gives no answer within PATTERN_BUDGET_S is taken as no match,
the helper is restarted; a pattern that does so twice is skipped until the script changes. A line's patterns together get
LINE_BUDGET_S. If the helper cannot start, nothing matches until starting it is tried again after a back-off: matching in
this process would have no time limit, and one awkward pattern could then hold up every caller. The caller should not hold
up anything else while this waits: lessons.py runs it in a worker thread.
"""
from __future__ import annotations

import json
import logging
import os
import select
import subprocess
import sys
import threading
import time

log = logging.getLogger("vessel-writer.lessonmatch")

MATCH_CHARS = 300
PATTERN_BUDGET_S = 0.3
LINE_BUDGET_S = 1.5

HELPER = r"""
import json, re, sys
cache = {}
for line in sys.stdin:
    job = json.loads(line)
    for p in job["patterns"]:
        try:
            rx = cache.get(p)
            if rx is None:
                rx = cache[p] = re.compile(p, re.IGNORECASE)
            out = "1" if rx.search(job["text"]) else "0"
        except (re.error, RecursionError):
            out = "e"
        sys.stdout.write(out + "\n")
        sys.stdout.flush()
"""

_lock = threading.Lock()
_proc: subprocess.Popen | None = None
_strikes: dict[str, int] = {}       # pattern -> times it ran out of time; at STRIKES it is skipped
_retry_at = 0.0                     # after a failed start, when to try again
_backoff = 0.0
STRIKES = 2
BACKOFF_S = (2.0, 60.0)


_generation = _seen = 0


def forget() -> None:
    """The script changed: every pattern gets a fresh start. Takes no lock, so it never waits on a match in progress."""
    global _generation
    _generation += 1


def helper_down() -> bool:
    """Whether the helper could not be started and is being waited on: every line matches nothing until then, which is not
    the same as no rule fitting it."""
    return time.monotonic() < _retry_at


def skipped() -> set[str]:
    return {p for p, n in _strikes.items() if n >= STRIKES}


def _helper() -> subprocess.Popen | None:
    """The running helper, starting one if there is none; None while a failed start is being waited out."""
    global _proc, _retry_at, _backoff
    if _proc is not None and _proc.poll() is None:
        return _proc
    _kill()
    if time.monotonic() < _retry_at:
        return None
    try:
        _proc = subprocess.Popen([sys.executable, "-I", "-c", HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, text=True, bufsize=1)
    except OSError as exc:              # e.g. EAGAIN when the unit is at its task limit: try again after a while
        _backoff = min(BACKOFF_S[1], _backoff * 2 or BACKOFF_S[0])
        _retry_at = time.monotonic() + _backoff
        log.warning("lesson patterns: the helper did not start (%s); typed lines match nothing for %.0fs", exc, _backoff)
        return None
    _backoff = 0.0
    return _proc


def _kill() -> None:
    global _proc
    if _proc is None:
        return
    proc, _proc = _proc, None
    try:
        proc.kill()
    except OSError:
        pass
    for pipe in (proc.stdin, proc.stdout):
        try:
            pipe.close()
        except (OSError, ValueError):       # a pipe whose other end is gone; nothing to say about it
            pass
    proc.wait()


def search(patterns: list[str], text: str) -> dict[str, bool | None]:
    """For each pattern: True if it is found in the first MATCH_CHARS characters of text, False if not, if it ran out of
    time or if the helper is down, None if it is not a valid pattern. A pattern that runs out of time does not hold up the
    ones after it; one that does so STRIKES times is skipped until the script changes. A helper that died is started again
    and the work redone once."""
    text = text[:MATCH_CHARS]
    want = list(dict.fromkeys(p for p in patterns if isinstance(p, str)))
    start = time.monotonic()
    global _seen
    with _lock:
        if _seen != _generation:
            _seen = _generation
            _strikes.clear()
        skip = skipped()
        out: dict[str, bool | None] = {p: False for p in want if p in skip}
        todo = [p for p in want if p not in skip]
        retried = False
        while todo and time.monotonic() - start < LINE_BUDGET_S:
            proc = _helper()
            if proc is None:                # the helper is down and being waited on: no match, never an unbounded one here
                break
            done, why = _run(proc, todo, text, start)
            for p, r in zip(todo, done):
                out[p] = None if r == "e" else r == "1"
            todo = todo[len(done):]
            if why == "slow":
                stuck = todo.pop(0)
                out[stuck] = False
                _strikes[stuck] = _strikes.get(stuck, 0) + 1
                log.warning("lesson patterns: %r took over %.1fs on a line (%s of %s before it is skipped)", stuck,
                            PATTERN_BUDGET_S, _strikes[stuck], STRIKES)
            elif why == "dead":
                if retried:
                    break
                retried = True
            elif why == "budget":
                break
    for p in todo:
        out[p] = False
    return out


def _run(proc: subprocess.Popen, todo: list[str], text: str, start: float) -> tuple[list[str], str]:
    """The helper's answers, in order, and why it stopped: "done" with every answer; "slow" when the next pattern took over
    PATTERN_BUDGET_S; "budget" when the line's time ran out; "dead" when the helper was gone. All but "done" stop the helper."""
    try:
        proc.stdin.write(json.dumps({"patterns": todo, "text": text}) + "\n")
        proc.stdin.flush()
    except (OSError, ValueError):
        _kill()
        return [], "dead"
    fd, buf, got, last = proc.stdout.fileno(), "", [], time.monotonic()
    while len(got) < len(todo):
        now = time.monotonic()
        wait = min(last + PATTERN_BUDGET_S, start + LINE_BUDGET_S) - now
        if wait <= 0 or not select.select([fd], [], [], wait)[0]:
            why = "slow" if time.monotonic() - last >= PATTERN_BUDGET_S else "budget"
            _kill()
            return got, why
        chunk = os.read(fd, 65536).decode()
        if not chunk:
            _kill()
            return got, "dead"
        buf += chunk
        *lines, buf = buf.split("\n")
        got.extend(lines)
        last = time.monotonic()
    return got, "done"
