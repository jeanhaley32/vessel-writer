"""Minimal, bounded text diffs, for turning a whole-document write into edits.

A character diff of two whole documents is near quadratic, so it is done in
stages: the shared start and end are trimmed, the lines that differ are found
with a line diff, and only inside a block of changed lines are characters
compared. The result is still a minimal edit: every splice deletes and inserts
exactly the characters that changed, so a collaborator who attributes text by
who typed it never sees unchanged text re-attributed.

A rewrite too large to diff quickly raises TooLarge rather than tying up the
caller; the writer's event loop is single, and one slow diff stalls every
request.
"""
from __future__ import annotations

import difflib
import time

# Character diffing a changed block costs about the product of its two sizes
# (a random 5000-character pair takes about a second), so one block's product
# is capped. The line diff slows sharply on lists full of repeated lines, so
# their count is capped too. The time budget is the backstop for both.
BLOCK_WORK_LIMIT = 6_000_000
LINE_LIMIT = 20_000
TIME_BUDGET = 1.0          # seconds


class TooLarge(Exception):
    """The change is too big to diff within the budget."""


class _Matcher(difflib.SequenceMatcher):
    """A SequenceMatcher that gives up once the budget's deadline passes. It
    checks between the searches that make up a diff, so a diff overruns by at
    most one of them."""

    def __init__(self, a, b, deadline: float, autojunk: bool):
        super().__init__(None, a, b, autojunk=autojunk)
        self.deadline = deadline

    def find_longest_match(self, *args, **kwargs):
        if time.monotonic() > self.deadline:
            raise TooLarge("diff ran out of time")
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


def minimal_splices(old: str, new: str) -> list[tuple[int, int, str]]:
    """(at, delete, insert) splices that turn `old` into `new`, last first, so
    each `at` is an offset into `old` as it still stands. Offsets count
    characters. Raises TooLarge if the changed region is too big to diff."""
    if old == new:
        return []
    deadline = time.monotonic() + TIME_BUDGET
    base, a, b = _trim(old, new)
    if not a or not b:
        return [(base, len(a), b)]
    a_lines, a_at = _lines(a)
    b_lines, b_at = _lines(b)
    if len(a_lines) > LINE_LIMIT or len(b_lines) > LINE_LIMIT:
        raise TooLarge("too many changed lines")
    splices: list[tuple[int, int, str]] = []
    # Popular lines (blank ones, mostly) make an exact line diff crawl, and the
    # character diff below corrects anything the line diff leaves coarse.
    for tag, i1, i2, j1, j2 in _Matcher(a_lines, b_lines, deadline, autojunk=True).get_opcodes():
        if tag == "equal":
            continue
        at, block_old, block_new = base + a_at[i1], a[a_at[i1]:a_at[i2]], b[b_at[j1]:b_at[j2]]
        head, block_old, block_new = _trim(block_old, block_new)
        at += head
        if not block_old or not block_new:
            splices.append((at, len(block_old), block_new))
            continue
        if len(block_old) * len(block_new) > BLOCK_WORK_LIMIT:
            raise TooLarge("changed region too large")
        for t, k1, k2, l1, l2 in _Matcher(block_old, block_new, deadline, autojunk=False).get_opcodes():
            if t != "equal":
                splices.append((at + k1, k2 - k1, block_new[l1:l2]))
    splices.reverse()
    return splices
