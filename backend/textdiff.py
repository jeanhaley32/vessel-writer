"""Minimal, bounded text diffs, for turning a whole-document write into edits.

A character diff of two whole documents is near quadratic, so it is done in
stages: the shared start and end are trimmed to whole lines, the lines that
differ are found by anchoring on lines unique to each side, and only inside a block of changed lines
are characters compared. Where the budget allows, every splice deletes and
inserts exactly the characters that changed, so a collaborator who attributes
text by who typed it never sees unchanged text re-attributed.

A write never fails for being hard to diff. A block too big to compare
character by character is split line by line when both sides have the same
number of lines (the usual shape of a sweeping edit), and otherwise becomes
one splice for the block; a diff that runs out of time does the same for what
is left. Only that block loses fine-grained attribution, and the result is
always exact. Likewise the number of splices is bounded, because applying
them costs time in proportion to the document: neighbours are merged until
the count fits. The one refusal is a document over MAX_CHARS.

The diff runs on strings alone, so the server can run it in a thread; the
limits still bound its work, and the splice count bounds the time the server
then spends applying them, which cannot leave the event loop.
"""
from __future__ import annotations

import difflib
import os
import threading
import time
from collections import Counter

# Character diffing a block costs about the product of its two sizes (a random
# 5000-character pair takes about a second), so a block's product is capped.
BLOCK_WORK_LIMIT = 2_500_000
# A block with as many lines on each side is compared whole only if it is this
# small, and only while the run as a whole has spent less than the run limit
# on such comparisons; past either, its lines are compared in pairs.
WHOLE_BLOCK_LIMIT = 250_000
RUN_WORK_LIMIT = 4_000_000
# Lines are matched by anchoring on lines unique to each side, which is cheap.
# Their count is capped only so that the cap on time is not the only guard.
LINE_LIMIT = 200_000
TIME_BUDGET = 1.0          # seconds for the diff
# Applying a splice to the live document takes about 1.7 ns per character of
# document (0.5 ms at 300 KB), so the splice count is capped by splices x size.
APPLY_WORK_LIMIT = 100_000_000
# The one document too large to merge at all (characters, either side).
MAX_CHARS = 4_000_000


class TooLarge(Exception):
    """A document is over MAX_CHARS."""


class _OutOfTime(Exception):
    pass


class _Run:
    """The clock and the work spent so far for one call."""

    def __init__(self):
        self.deadline = time.monotonic() + TIME_BUDGET
        self.work = 0

    def late(self) -> bool:
        return time.monotonic() > self.deadline


class _Matcher(difflib.SequenceMatcher):
    """A SequenceMatcher that gives up once the deadline passes. It checks
    between the searches that make up a diff, so a diff overruns by at most
    one of them."""

    def __init__(self, a, b, run: _Run):
        super().__init__(None, a, b, autojunk=False)
        self.run = run

    def find_longest_match(self, *args, **kwargs):
        if self.run.late():
            raise _OutOfTime
        return super().find_longest_match(*args, **kwargs)


def _common_prefix(a: str, b: str) -> int:
    lo, hi = 0, min(len(a), len(b))
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if a[:mid] == b[:mid]:
            lo = mid
        else:
            hi = mid - 1
    return lo


def _common_suffix(a: str, b: str, limit: int) -> int:
    lo, hi = 0, min(len(a), len(b), limit)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if a[len(a) - mid:] == b[len(b) - mid:]:
            lo = mid
        else:
            hi = mid - 1
    return lo


def _trim(a: str, b: str) -> tuple[int, str, str]:
    """The length of the shared start, then what is left of each side once the
    shared start and end are removed."""
    head = _common_prefix(a, b)
    tail = _common_suffix(a, b, min(len(a), len(b)) - head)
    return head, a[head:len(a) - tail], b[head:len(b) - tail]


def _trim_lines(a: str, b: str) -> tuple[int, str, str]:
    """Like _trim, but only whole lines are removed, so what is left starts and
    ends on line boundaries and the line diff sees the same lines on both sides."""
    head = _common_prefix(a, b)
    tail = _common_suffix(a, b, min(len(a), len(b)) - head)
    head = a.rfind("\n", 0, head) + 1
    cut = a.find("\n", len(a) - tail)
    tail = 0 if cut == -1 else len(a) - cut - 1
    return head, a[head:len(a) - tail], b[head:len(b) - tail]


def _lines(text: str) -> tuple[list[str], list[int]]:
    """The lines of `text`, each keeping its newline, and where each starts."""
    parts = text.split("\n")
    lines = [p + "\n" for p in parts[:-1]]
    if parts[-1]:
        lines.append(parts[-1])
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line))
    return lines, starts


def _whole(at: int, a: str, b: str) -> list[tuple[int, int, str]]:
    """One splice for a block, trimmed of what its two sides share."""
    head, a, b = _trim(a, b)
    return [(at + head, len(a), b)] if a or b else []


def _chars(a: str, b: str, at: int, run: _Run) -> list[tuple[int, int, str]]:
    """The minimal splices between two small blocks, or one splice if time runs out."""
    head, a, b = _trim(a, b)
    at += head
    if not a or not b:
        return [(at, len(a), b)] if a or b else []
    if len(a) * len(b) > BLOCK_WORK_LIMIT or run.late():
        return [(at, len(a), b)]
    run.work += len(a) * len(b)
    try:
        ops = _Matcher(a, b, run).get_opcodes()
    except _OutOfTime:
        return [(at, len(a), b)]
    return [(at + i1, i2 - i1, b[j1:j2]) for tag, i1, i2, j1, j2 in ops if tag != "equal"]


def _block(a: str, b: str, at: int, run: _Run) -> list[tuple[int, int, str]]:
    """Splices for a block of changed lines (`a` and `b` both start and end on
    line boundaries). Compare characters across the whole block if it is small
    enough. A bigger block with as many lines on each side is almost always an
    edit of those same lines, so they are compared in pairs, which costs little
    however big the block is."""
    head, ta, tb = _trim(a, b)
    cost = len(ta) * len(tb)
    a_lines, a_at = _lines(a)
    b_lines, b_at = _lines(b)
    if len(a_lines) != len(b_lines):
        return _chars(ta, tb, at + head, run)
    if cost <= WHOLE_BLOCK_LIMIT and run.work + cost <= RUN_WORK_LIMIT:
        return _chars(ta, tb, at + head, run)
    out: list[tuple[int, int, str]] = []
    for k, (line_a, line_b) in enumerate(zip(a_lines, b_lines)):
        if line_a != line_b:
            out += _chars(line_a, line_b, at + a_at[k], run)
    return out


def _changed_blocks(a: list[str], b: list[str], run: _Run) -> list[tuple[int, int, int, int]]:
    """The runs of lines that differ, as (a start, a end, b start, b end),
    found by anchoring on lines that occur once on each side, patience-diff
    style. That stays cheap on a list full of blank or repeated lines, which
    sends difflib's own line matching quadratic, and a blank line between two
    matched lines is simply matched along with them."""
    blocks = []
    todo = [(0, len(a), 0, len(b))]
    while todo:
        if run.late():
            raise _OutOfTime
        alo, ahi, blo, bhi = todo.pop()
        while alo < ahi and blo < bhi and a[alo] == b[blo]:
            alo += 1
            blo += 1
        while alo < ahi and blo < bhi and a[ahi - 1] == b[bhi - 1]:
            ahi -= 1
            bhi -= 1
        if alo == ahi or blo == bhi:
            if alo < ahi or blo < bhi:
                blocks.append((alo, ahi, blo, bhi))
            continue
        in_a, in_b = Counter(a[alo:ahi]), Counter(b[blo:bhi])
        where = {b[j]: j for j in range(blo, bhi) if in_b[b[j]] == 1}
        pairs = [(i, where[a[i]]) for i in range(alo, ahi) if in_a[a[i]] == 1 and a[i] in where]
        if not pairs:
            blocks.append((alo, ahi, blo, bhi))
            continue
        # The longest run of pairs that keeps both sides in order.
        tails: list[int] = []        # tails[k]: index in `pairs` of the best run of length k+1 ending lowest in b
        prev = [-1] * len(pairs)
        for n, (_, j) in enumerate(pairs):
            k = _lowest(pairs, tails, j)
            prev[n] = tails[k - 1] if k else -1
            if k == len(tails):
                tails.append(n)
            else:
                tails[k] = n
        chain = []
        n = tails[-1]
        while n != -1:
            chain.append(pairs[n])
            n = prev[n]
        chain.reverse()
        at_a, at_b = alo, blo
        for i, j in chain:
            todo.append((at_a, i, at_b, j))
            at_a, at_b = i + 1, j + 1
        todo.append((at_a, ahi, at_b, bhi))
    blocks.sort()
    return blocks


def _lowest(pairs: list[tuple[int, int]], tails: list[int], j: int) -> int:
    """Where a pair ending at b-line `j` goes among the run tails (kept sorted by b-line)."""
    lo, hi = 0, len(tails)
    while lo < hi:
        mid = (lo + hi) // 2
        if pairs[tails[mid]][1] < j:
            lo = mid + 1
        else:
            hi = mid
    return lo


def _diff(a: str, b: str, run: _Run) -> list[tuple[int, int, str]]:
    """Ascending splices from `a` to `b`, which start and end on line boundaries."""
    if not a or not b:
        return [(0, len(a), b)]
    a_lines, a_at = _lines(a)
    b_lines, b_at = _lines(b)
    if len(a_lines) > LINE_LIMIT or len(b_lines) > LINE_LIMIT:
        return _whole(0, a, b)
    try:
        blocks = _changed_blocks(a_lines, b_lines, run)
    except _OutOfTime:
        return _whole(0, a, b)
    out: list[tuple[int, int, str]] = []
    for i1, i2, j1, j2 in blocks:
        out += _block(a[a_at[i1]:a_at[i2]], b[b_at[j1]:b_at[j2]], a_at[i1], run)
    return out


def _coalesce(old: str, splices: list[tuple[int, int, str]], limit: int) -> list[tuple[int, int, str]]:
    """Merge the closest neighbouring splices until at most `limit` remain.
    A merged splice keeps the text between its two parts, so the result is
    still exact, just coarser where changes were close together."""
    excess = len(splices) - max(limit, 1)
    if excess <= 0:
        return splices
    gaps = sorted(range(1, len(splices)), key=lambda k: splices[k][0] - splices[k - 1][0] - splices[k - 1][1])
    joined = set(gaps[:excess])
    out: list[list] = []
    for k, (at, delete, insert) in enumerate(splices):
        if k in joined:
            last = out[-1]
            last[2] += [old[last[1]:at], insert]
            last[1] = at + delete
        else:
            out.append([at, at + delete, [insert]])
    return [(at, end - at, "".join(parts)) for at, end, parts in out]


def minimal_splices(old: str, new: str, max_chars: int | None = MAX_CHARS) -> list[tuple[int, int, str]]:
    """(at, delete, insert) splices that turn `old` into `new`, last first, so
    each `at` is an offset into `old` as it still stands. Offsets count
    characters. Raises TooLarge for a document over `max_chars` (None for no
    limit); any other pair of texts yields splices that are exact, and minimal
    wherever the budget allowed."""
    if old == new:
        return []
    if max_chars is not None and max(len(old), len(new)) > max_chars:
        raise TooLarge(f"a document over {max_chars} characters")
    run = _Run()
    base, a, b = _trim_lines(old, new)
    splices = [(base + at, delete, insert) for at, delete, insert in _diff(a, b, run)]
    splices = _coalesce(old, splices, APPLY_WORK_LIMIT // max(len(old), len(new)))
    splices.reverse()
    return splices


PARENT_POLL_SECONDS = 1.0


def exit_with_parent(parent_pid: int) -> None:
    """Worker-process initializer: leave once the server process is gone. A
    pool worker holds both ends of its own job queue, so it never sees its end
    close, and would otherwise outlive a server that died without shutting the
    pool down (and keep the forkserver alive with it)."""
    def watch():
        while True:
            time.sleep(PARENT_POLL_SECONDS)
            try:
                os.kill(parent_pid, 0)
            except ProcessLookupError:
                os._exit(0)
    threading.Thread(target=watch, daemon=True).start()
