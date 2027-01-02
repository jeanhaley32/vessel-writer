"""Minimal, bounded text diffs, for turning a whole-document write into edits.

A character diff of two whole documents is near quadratic, so past a size it
is done in stages: the shared start and end are trimmed to whole lines, and
what is left is compared character by character if it is small enough.
Otherwise the lines that differ are found by anchoring on lines unique to each
side, and only inside a block of changed lines are characters compared. Where
the budget allows, every splice deletes and inserts exactly the characters
that changed, so a collaborator who attributes text by who typed it never sees
unchanged text re-attributed.

A write never fails for being hard to diff. A block too big to compare
character by character is split line by line when both sides have the same
number of lines (the usual shape of a sweeping edit), and otherwise becomes
one splice for the block; a diff that runs out of time does the same for what
is left. Only that block loses fine-grained attribution, and the result is
always exact. The one refusal is a document over MAX_CHARS.
"""
from __future__ import annotations

import difflib
import re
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
# The diff runs in a worker, so its time no longer holds the server up, only
# the write (and the document's session) waiting for it. So the time it may take
# grows with the document, enough that a sweeping edit of a document at
# MAX_CHARS is still diffed exactly (about 2 s unloaded at 3.9 MB), and the
# ceiling only stops a runaway.
TIME_BUDGET = 2.0                  # seconds, plus
TIME_PER_MILLION_CHARS = 5.0       # this many per million characters of the larger side,
TIME_CEILING = 30.0                # and never more than this
# The one document too large to merge at all (characters, either side).
MAX_CHARS = 4_000_000


class TooLarge(Exception):
    """A document is over MAX_CHARS."""


class _OutOfTime(Exception):
    pass


class _Run:
    """The clock and the work spent so far for one call."""

    def __init__(self, size: int):
        budget = min(TIME_BUDGET + TIME_PER_MILLION_CHARS * size / 1_000_000, TIME_CEILING)
        self.deadline = time.monotonic() + budget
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


def _compare(a: str, b: str, run: _Run) -> list[tuple[int, int, str]]:
    """The character diff of `a` and `b` as they are, untrimmed, or one splice
    if time runs out."""
    try:
        ops = _Matcher(a, b, run).get_opcodes()
    except _OutOfTime:
        return _whole(0, a, b)
    return [(i1, i2 - i1, b[j1:j2]) for tag, i1, i2, j1, j2 in ops if tag != "equal"]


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
    run = _Run(max(len(old), len(new)))
    # The stages only bound the work, and each can pair text up differently
    # from a character diff of the whole, re-attributing text it would keep.
    # So whatever is small enough to compare whole is compared whole: both
    # documents if they are small, else the lines that differ.
    if len(old) * len(new) <= BLOCK_WORK_LIMIT:
        return _compare(old, new, run)[::-1]
    base, a, b = _trim_lines(old, new)
    if len(a) * len(b) <= BLOCK_WORK_LIMIT:
        found = _chars(a, b, 0, run)
    else:
        found = _diff(a, b, run)
    splices = [(base + at, delete, insert) for at, delete, insert in found]
    splices.reverse()
    return splices


_SLIDE_LIMIT = 4096        # how far a change is moved to where an equal change would be put (a run of one character)


def _hunks(base: str, new: str, max_chars: int | None) -> list[tuple[int, int, str]]:
    """(start, end, text) of each change from `base` to `new`, ascending, offsets into `base`.

    A pure insertion or deletion of text that repeats the text before it can be put at several places that give
    the same result (a space before a word or after the one before). A diff picks any of them, so the same edit,
    found in two texts, can sit at places one character apart. They are all moved as far left as they will go,
    which makes the same edit the same hunk."""
    out, floor = [], 0
    for at, delete, insert in reversed(minimal_splices(base, new, max_chars)):
        start, end = at, at + delete
        if insert and not delete:
            size, steps = len(insert), 0
            while start - steps > floor and steps < _SLIDE_LIMIT and base[start - steps - 1] == insert[-1 - steps % size]:
                steps += 1
            start -= steps
            end = start
            if steps % size:
                insert = insert[-(steps % size):] + insert[:-(steps % size)]
        elif delete and not insert:
            steps = 0
            while start - steps > floor and steps < _SLIDE_LIMIT and base[start - steps - 1] == base[end - steps - 1]:
                steps += 1
            start, end = start - steps, end - steps
        out.append((start, end, insert))
        floor = end
    return out


_SPACE = re.compile(r"\s")
_OURS, _THEIRS = 1, 2


class _Cluster:
    """A stretch of the base that changes on one side, the other, or both. Its changes are in order of start."""

    __slots__ = ("start", "end", "hunks", "sides", "clash")

    def __init__(self, hunk: tuple[int, int, str, int]):
        self.start, self.end = hunk[0], hunk[1]
        self.hunks = [hunk]
        self.sides = hunk[3]
        self.clash = False

    def takes(self, hunk: tuple[int, int, str, int], base: str) -> bool:
        """Whether a change, met in order of start, belongs with this stretch: it begins inside it, or no space
        lies between them. Edits to one word, or to words with nothing between, are one place, so that a
        diff which pairs up the characters two rewrites happen to share cannot interleave them."""
        return hunk[0] < self.end or _SPACE.search(base, self.end, hunk[0]) is None

    def add(self, hunk: tuple[int, int, str, int]) -> None:
        self.hunks.append(hunk)
        self.end = max(self.end, hunk[1])
        self.sides |= hunk[3]

    def join(self, earlier: "_Cluster | None", later: "_Cluster | None") -> None:
        """Take the stretch before this one and the one after, which it now reaches."""
        if earlier is not None:
            self.hunks = earlier.hunks + self.hunks
            self.start = min(self.start, earlier.start)
            self.end = max(self.end, earlier.end)
            self.sides |= earlier.sides
        if later is not None:
            self.hunks += later.hunks
            self.end = max(self.end, later.end)
            self.sides |= later.sides
        self.clash = True


def _apply_side(base: str, cluster: _Cluster, side: int) -> str:
    """The cluster's stretch of the base as one side's changes in it leave it."""
    parts, at = [], cluster.start
    for start, end, text, mine in cluster.hunks:
        if mine == side:
            parts += [base[at:start], text]
            at = end
    parts.append(base[at:cluster.end])
    return "".join(parts)


def merge3(base: str, ours: str, theirs: str, max_chars: int | None = MAX_CHARS) -> str:
    """`base` with both sides' changes made: `ours` and `theirs` are each an edit of `base`, as a tab's text and the
    document's live text are each an edit of the text they last had in common.

    Changes in different places, with a space between them at least, all land. The same change on both sides lands
    once. Where the two sides change the same place differently, nothing is thrown away: the stretch, widened to
    whole lines, appears twice, as `theirs` has it and then as `ours` has it, for whoever reads it to settle; lines
    they share are not repeated. Raises TooLarge for a document over `max_chars`, in `base`, `ours` or `theirs`, and
    for a merge that takes longer than TIME_CEILING."""
    if ours == theirs or theirs == base:
        return ours
    if ours == base:
        return theirs
    deadline = time.monotonic() + TIME_CEILING
    hunks = sorted([(*h, _OURS) for h in _hunks(base, ours, max_chars)] + [(*h, _THEIRS) for h in _hunks(base, theirs, max_chars)],
                   key=lambda h: (h[0], h[1]))
    raw: list[_Cluster] = []
    for hunk in hunks:
        if raw and raw[-1].takes(hunk, base):
            raw[-1].add(hunk)
        else:
            raw.append(_Cluster(hunk))
    # A stretch where the two sides clash is widened to whole lines, which can reach the stretches either side of
    # it: those become part of it. Each stretch is looked at once, and what it joins is already a clash.
    settled: list[_Cluster] = []
    for count, cluster in enumerate(raw):
        if count % 512 == 0 and time.monotonic() > deadline:
            raise TooLarge("a merge that takes too long")
        if settled and cluster.start < settled[-1].end:
            settled[-1].join(None, cluster)
            _widen(base, settled[-1])
            continue
        if cluster.sides == _OURS | _THEIRS:
            whole = base[cluster.start:cluster.end]
            mine, yours = _apply_side(base, cluster, _OURS), _apply_side(base, cluster, _THEIRS)
            cluster.clash = not (mine == yours or mine == whole or yours == whole)
        if cluster.clash:
            while True:
                _widen(base, cluster)
                if not settled or cluster.start >= settled[-1].end:
                    break
                cluster.join(settled.pop(), None)
        settled.append(cluster)
    out, at = [], 0
    for cluster in settled:
        out.append(base[at:cluster.start])
        whole = base[cluster.start:cluster.end]
        mine, yours = _apply_side(base, cluster, _OURS), _apply_side(base, cluster, _THEIRS)
        if mine == yours or yours == whole:
            out.append(mine)
        elif mine == whole:
            out.append(yours)
        else:
            # Whole lines both sides still share are not repeated.
            head, tail = _shared_lines(yours, mine)
            yours_only, mine_only = yours[head:len(yours) - tail], mine[head:len(mine) - tail]
            out += [yours[:head], yours_only, "\n" if yours_only and mine_only and not yours_only.endswith("\n") else "", mine_only,
                    yours[len(yours) - tail:]]
        at = cluster.end
    out.append(base[at:])
    result = "".join(out)
    if max_chars is not None and len(result) > max_chars:
        raise TooLarge(f"a merged document over {max_chars} characters")
    return result


def _shared_lines(a: str, b: str) -> tuple[int, int]:
    """How much of the start and of the end `a` and `b` share, counting only whole lines."""
    head = _common_prefix(a, b)
    head = a.rfind("\n", 0, head) + 1
    tail = _common_suffix(a, b, min(len(a), len(b)) - head)
    at_a, at_b = len(a) - tail, len(b) - tail
    if not ((at_a == 0 or a[at_a - 1] == "\n") and (at_b == 0 or b[at_b - 1] == "\n")):
        cut = a.find("\n", at_a)
        tail = 0 if cut == -1 else len(a) - cut - 1
    return head, tail


def _widen(base: str, cluster: _Cluster) -> None:
    """Grow the stretch to whole lines."""
    cluster.start = base.rfind("\n", 0, cluster.start) + 1
    end = cluster.end
    if 0 < end < len(base) and base[end - 1] != "\n":
        end = base.find("\n", end) + 1 or len(base)
    cluster.end = end


def _older(seed: str, base: str, theirs: str, max_chars: int | None) -> bool:
    """Whether `seed` is a text from before `base`: it lacks something of `base`, and `theirs` has all of that."""
    lacks = [(at, at + delete) for at, delete, _ in minimal_splices(base, seed, max_chars) if delete]
    gone = [(at, at + delete) for at, delete, _ in minimal_splices(base, theirs, max_chars) if delete]
    n = 0
    for start, end in lacks:
        while n < len(gone) and gone[n][1] <= start:
            n += 1
        if n < len(gone) and gone[n][0] < end:
            return False
    return bool(lacks)


def _only_adds(seed: str, ours: str, max_chars: int | None) -> bool:
    """Whether `ours` is `seed` with text added and none taken away."""
    return len(ours) >= len(seed) and not any(delete for _, delete, _ in minimal_splices(seed, ours, max_chars))


def rejoin_merge(base: str, ours: str, seed: str | None, theirs: str, max_chars: int | None = MAX_CHARS) -> str:
    """`ours`, a tab's text, written into `theirs`, the document as it is now, where `base` is what the tab last
    saved or opened. The tab has since been sent what others wrote, which is in `ours` but not in `base`; if the
    document was started from `seed` (the text the new session was seeded from, or the stored text) and `ours`
    already has every change that `seed` has over `base`, then `seed` is what the tab and the document share, and
    the tab's own typing is `ours`'s difference from it. So it is when `seed` is `base` with only text added and `ours` is
    `seed` with only text added: that is what a tab looks like whose typing the server stored by itself, in the middle of a
    line, before it died. Where `seed` lacks something of `base`, somebody else took it out, and a tab that still has it did
    not put it there. Otherwise the typing is `ours`'s difference from `base`.

    A session that is still the one the tab was in was seeded from a text older than `base`: that one lacks what the tab
    has saved since, which `theirs` has. Taking it for the shared text would put those lines in twice."""
    if theirs == base:
        return ours      # nobody wrote anything meanwhile
    if seed is not None and seed != base and ((_only_adds(base, seed, max_chars) and _only_adds(seed, ours, max_chars))
                                              or merge3(base, ours, seed, max_chars) == ours):
        if ours == seed or not _older(seed, base, theirs, max_chars):
            base = seed
    return merge3(base, ours, theirs, max_chars)
