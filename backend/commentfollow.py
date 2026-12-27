"""Where a comment's quoted text went when the document around it changed.

A comment is anchored by quoting the text it is about, so an edit that rewords that text would lose it. follow()
says what the quote has become, or that it is gone."""
from __future__ import annotations

import textdiff

MAX_CHARS = 400_000          # a document past this is not diffed for its comments: it runs on the event loop
KEPT_SHARE = 0.5             # how much of the quote must be left for the rest to still be what the comment is about


def _word_edges(text: str, start: int, end: int, open_start: bool, open_end: bool) -> tuple[int, int]:
    """A character diff cuts through words. An edge that an edit moved goes out to the end of its word."""
    while open_start and 0 < start < end and text[start - 1].isalnum() and text[start].isalnum():
        start -= 1
    while open_end and start < end < len(text) and text[end - 1].isalnum() and text[end].isalnum():
        end += 1
    while start < end and text[start].isspace():
        start += 1
    while end > start and text[end - 1].isspace():
        end -= 1
    return start, end


def narrowed(text: str, group: list[tuple[int, int, str]]) -> list[tuple[int, int, str]]:
    """The same edits of `text` as (at, delete, insert), with what each one deletes only to put it back left out."""
    return [(at + sub, delete, insert) for at, width, new in group
            for sub, delete, insert in reversed(textdiff.minimal_splices(text[at:at + width], new))]


def follow(before: str, after: str, span: tuple[int, int], reworded: bool,
           splices: list[tuple[int, int, str]] | None = None) -> tuple[int, int] | None:
    """Where before[span] is in `after`, which `splices` (first to last) make of it, or a diff when they are not
    known. Text that replaced part of it counts as it, and with `reworded` (an edit
    that says it is one) so does text that replaced all of it; otherwise half of the quote must be left. None
    when it is gone."""
    start, end = span
    if splices is None:
        if max(len(before), len(after)) > MAX_CHARS:
            return None
        splices = textdiff.minimal_splices(before, after)[::-1]
    shift, low, high, before_start, before_end, removed = 0, None, None, 0, 0, 0
    for at, delete, insert in splices:
        stop = at + delete
        if at >= end:
            break
        if (delete and stop > start) or start < at:
            removed += sum(not ch.isspace() for ch in before[max(at, start):min(stop, end)])
            if at <= start:
                low = at + shift
            if stop >= end:
                high = at + shift + len(insert)
        else:
            before_start = shift + len(insert) - delete
        shift += len(insert) - delete
        before_end = shift
    quoted = sum(not ch.isspace() for ch in before[start:end])
    if not reworded and removed > quoted * (1 - KEPT_SHARE):
        return None
    found = _word_edges(after, start + before_start if low is None else low, end + before_end if high is None else high,
                        low is not None, high is not None)
    return found if found[1] > found[0] else None
