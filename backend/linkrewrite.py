"""What a rename or a move changes in one document's links.

Only targets are changed, each kept in the form it was written: a short name, a path from the folder or from the root,
with or without ".md", percent-escaped or in angle brackets. Every new target is tried out before it is used.
"""
from __future__ import annotations

import posixpath
import re
from dataclasses import dataclass
from urllib.parse import quote

from doclinks import Documents, Link, bare, decoded, dir_of, figure_target, is_address, links_in, name_of

_NOT_DOCUMENTS = ("#", "api/", "/api/", "static/", "/static/")      # the page leaves these to the browser
_SAFE = "!~*'"


@dataclass(frozen=True)
class Move:
    before: Documents           # the document list as it was
    after: Documents            # and as it is
    moved: dict[str, str]       # old path -> new path
    newer: frozenset[str] = frozenset()      # made since the move: a link that leads to one is meant for it
    here: str = ""              # the page's address, for links written as addresses


@dataclass(frozen=True)
class Change:
    at: int
    old: str
    new: str | None             # None: the new place cannot be written in this kind of link


def changes(text: str, was_at: str, now_at: str, move: Move) -> list[Change]:
    """The targets to change in the document at `now_at`, which was at `was_at`, in text order."""
    found = []
    for link in links_in(text):
        old = _old_target(link, was_at, move)
        new = old and _wanted(link, old, was_at, now_at, move)
        if new:
            written = next((t for t in _spellings(link, old, new, was_at, now_at, move) if _leads(link, t, now_at, move) == new), None)
            found.append(Change(link.start, text[link.start:link.end], written))
    return found


def _old_target(link: Link, was_at: str, move: Move) -> str | None:
    if link.kind == "embed":
        path = figure_target(link.target)
        return path if path in move.before.paths else None
    if link.target.startswith("#") or (link.kind == "link" and link.target.startswith(_NOT_DOCUMENTS)):
        return None
    return move.before.resolve(link.target, was_at, move.here)


def _wanted(link: Link, old: str, was_at: str, now_at: str, move: Move) -> str | None:
    """The document the link has to lead to now, or None where it is to be left as it is."""
    if was_at == now_at and old not in move.moved:      # only what moved, and the links written from what moved
        return None
    new = move.moved.get(old, old)
    if new not in move.after.paths:
        return None
    if link.kind == "embed":
        return new if new != old and new.lower().endswith(".typ") else None
    now = move.after.resolve(link.target, now_at, move.here)
    return new if now != new and now not in move.newer else None


def _leads(link: Link, written: str, now_at: str, move: Move) -> str | None:
    target = written[1:-1] if written.startswith("<") else written
    if link.kind == "embed":
        return figure_target(target)
    return move.after.resolve(target, now_at, move.here)


def _spellings(link: Link, old: str, new: str, was_at: str, now_at: str, move: Move):
    """What could be written in place of the target, the most like what is there first."""
    if link.kind == "embed":
        yield from _embed_spellings(link, new)
        return
    if is_address(link.target):
        yield from _address_spellings(link, new)
        return
    path, hash_, fragment = link.target.partition("#")
    escaped = re.search(r"%[0-9a-fA-F]{2}", path)
    for name in _names(decoded(path).strip(), old, new, now_at, move):
        for written in ([] if escaped else [name]) + [quote(name, safe="/" + _SAFE)]:
            yield from _shaped(link, written + hash_ + fragment)


def _names(want: str, old: str, new: str, now_at: str, move: Move):
    def shorten(path):
        return path if want.lower().endswith(".md") else bare(path)

    root = shorten(new)
    relative = shorten(posixpath.relpath(new, dir_of(now_at) or "."))
    if "/" not in want:                     # a short name stays short while there is no doubt about it
        name = shorten(name_of(new))
        if move.after.alone(name) or dir_of(new) == dir_of(now_at):
            yield name
        yield from sorted([root, relative, "/" + root], key=len)
    elif want.startswith(("./", "../")) or (not want.startswith("/") and bare(want).lower() != bare(old).lower()):
        if want.startswith("./") and not relative.startswith("../"):
            relative = "./" + relative
        yield from (relative, root, "/" + root)
    else:
        slash = "/" if want.startswith("/") else ""
        yield from (slash + root, "/" + root, relative)


def _shaped(link: Link, target: str):
    if link.kind == "wiki":
        if not re.search(r"[\[\]|\n]", target):
            yield target
    elif not re.search(r"[<>\n]", target):
        yield f"<{target}>" if not link.angle and re.search(r"[\s()]", target) else target


def _address_spellings(link: Link, new: str):
    value = re.search(r"(?<=[?&]doc=)[^&#]*", link.target)
    if value:
        written = quote(new, safe=_SAFE + ("/" if "/" in value[0] else ""))
        yield link.target[:value.start()] + written + link.target[value.end():]


def _embed_spellings(link: Link, new: str):
    """As embedOf in static/next/figure-store.js writes one."""
    lead = re.match(r"(?:\.?/)*", link.target)[0]
    if re.search(r"%[0-9a-fA-F]{2}", link.target):
        yield from _shaped(link, lead + quote(new, safe="/" + _SAFE))
    else:
        yield from _shaped(link, lead + re.sub(r"[%:<>\\]", lambda c: f"%{ord(c[0]):02X}", new))
