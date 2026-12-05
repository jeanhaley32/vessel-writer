"""Matching the player's typed lines against the script's patterns, with a time limit.

A pattern can take seconds, or minutes, on an awkward line: stacked repeats like \\w{0,20}\\w{0,20}... or a repeated group
that repeats. Python's re cannot be interrupted, and no check of a pattern's shape catches every such case without also
refusing the patterns authors really write, so the work is bounded instead: a line is matched on its first MATCH_CHARS
characters, in a small helper process, and a pattern that gives no answer within PATTERN_BUDGET_S is taken as no match,
the helper is restarted, and that pattern is skipped from then on (logged once). A line's patterns together get LINE_BUDGET_S.
If the helper cannot run, matching happens here, as it did before.
"""
from __future__ import annotations

import json
import logging
import os
import re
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
_slow: set[str] = set()
_broken = False


def _helper() -> subprocess.Popen | None:
    global _proc, _broken
    if _proc is not None and _proc.poll() is None:
        return _proc
    if _broken:
        return None
    try:
        _proc = subprocess.Popen([sys.executable, "-I", "-c", HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, text=True, bufsize=1)
    except OSError as exc:
        log.warning("lesson patterns: no helper process, matching in the server without a time limit (%s)", exc)
        _broken = True
        return None
    return _proc


def _kill() -> None:
    global _proc
    if _proc is not None:
        _proc.kill()
        _proc.wait()
        _proc = None


def _inline(patterns: list[str], text: str) -> dict[str, bool | None]:
    out: dict[str, bool | None] = {}
    for p in patterns:
        try:
            out[p] = re.search(p, text, re.IGNORECASE) is not None
        except re.error:
            out[p] = None
    return out


def search(patterns: list[str], text: str) -> dict[str, bool | None]:
    """For each pattern: True if it is found in the first MATCH_CHARS characters of text, False if not or if it ran out of
    time, None if it is not a valid pattern. A pattern that runs out of time does not hold up the ones after it."""
    text = text[:MATCH_CHARS]
    want = list(dict.fromkeys(p for p in patterns if isinstance(p, str)))
    out: dict[str, bool | None] = {p: False for p in want if p in _slow}
    todo = [p for p in want if p not in _slow]
    start = time.monotonic()
    with _lock:
        while todo and time.monotonic() - start < LINE_BUDGET_S:
            proc = _helper()
            if proc is None:
                out.update(_inline(todo, text))
                return out
            done = _run(proc, todo, text, start)
            for p, r in zip(todo, done):
                out[p] = None if r == "e" else r == "1"
            todo = todo[len(done):]
            if todo and _proc is None and time.monotonic() - start < LINE_BUDGET_S:     # the helper was stopped on a slow pattern
                out[todo[0]] = False
                todo = todo[1:]
    for p in todo:
        out[p] = False
    return out


def _run(proc: subprocess.Popen, todo: list[str], text: str, start: float) -> list[str]:
    """The helper's answers, in order, until it has answered all, a pattern takes over PATTERN_BUDGET_S (it is noted as
    slow and the helper stopped) or the line's budget runs out (the helper is stopped)."""
    try:
        proc.stdin.write(json.dumps({"patterns": todo, "text": text}) + "\n")
        proc.stdin.flush()
    except OSError:
        _kill()
        return []
    fd, buf, got, last = proc.stdout.fileno(), "", [], time.monotonic()
    while len(got) < len(todo):
        now = time.monotonic()
        wait = min(last + PATTERN_BUDGET_S, start + LINE_BUDGET_S) - now
        if wait <= 0 or not select.select([fd], [], [], wait)[0]:
            if time.monotonic() - last >= PATTERN_BUDGET_S:
                _slow.add(todo[len(got)])
                log.warning("lesson patterns: %r took over %.1fs on a line and is skipped from now on", todo[len(got)], PATTERN_BUDGET_S)
            _kill()
            return got
        chunk = os.read(fd, 65536).decode()
        if not chunk:
            _kill()
            return got
        buf += chunk
        *lines, buf = buf.split("\n")
        got.extend(lines)
        last = time.monotonic()
    return got
