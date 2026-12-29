"""The links of a markdown document to other documents, and what each leads to.

The page finds and follows them in static/doclinks.js and static/next/figure-store.js; this is the same reading for the
server, which rewrites them after a rename. tests/doclinks_cases.json is tried on both, so that they agree. What is in
code or in a comment is no link, found as static/next/notes.js finds those.
"""
from __future__ import annotations

import posixpath
import re
from dataclasses import dataclass
from urllib.parse import parse_qs, unquote, urljoin, urlsplit


@dataclass(frozen=True)
class Link:
    kind: str           # "wiki", "link" (markdown), "address" (bare) or "embed" (of a figure)
    target: str         # as written, without the angle brackets around it
    start: int          # where the target is in the text
    end: int
    angle: bool = False


# --- what is not read ---------------------------------------------------------
_FENCE = re.compile(r"([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}(?=[^`]*$)|~{3,})")
_ITEM = re.compile(r"[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+")
_BLOCK_START = re.compile(r"[ \t]*(?:(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])[ \t]*)*")
_BLANK_LINE = re.compile(r"\n[ \t\r]*\n")
_TOKEN = re.compile(r"\\.|`+|<!--")


def _closing_run(text: str, at: int, ticks: str) -> int | None:
    """Where the backtick run that closes a code span opened by `ticks` ends, or None: the run is then only text."""
    found = re.compile(rf"(?<!`){ticks}(?!`)|\n(?=[ \t\r]*(?:\n|#{{1,6}} |[-*+] |\d{{1,9}}[.)] |<!--|```|~~~))").search(text, at)
    return found.end() if found and found[0] != "\n" else None


def unread_spans(text: str) -> list[tuple[int, int]]:
    """The code blocks, code spans and comments of a markdown text."""
    spans: list[tuple[int, int]] = []
    taken, blank, indented, column = 0, True, False, 0
    ahead = None            # the next token, kept until passed
    for found in re.finditer(r"^.*$", text, re.M):
        line, index, end = found[0], found.start(), found.end()
        if index >= taken:
            fence, after = _FENCE.match(line), blank
            blank = not line.strip()
            if fence:
                lead, mark = fence[1], fence[2]
                quoted = r"^(?![ \t]*>)|" if ">" in lead else ""
                close = re.compile(rf"{quoted}^[ \t]*(?:>[ \t]*)*{mark[0]}{{{len(mark)},}}[ \t\r]*$", re.M).search(text, min(end + 1, len(text)))
                taken = close.end() if close and end < len(text) else len(text)
                spans.append((index, taken))
                continue
            if not blank:
                width = len(re.match(r"[ \t]*", line)[0].replace("\t", "    "))
                item = _ITEM.match(line)
                indented = (after or indented) and width >= column + 4
                if indented:
                    spans.append((index, end))
                    continue
                if item:
                    column = len(item[0])
                elif not width:
                    column = 0
        at = max(index, taken)
        while True:
            if ahead is None or ahead[0] < at:
                token = _TOKEN.search(text, at)
                ahead = (token.start(), token[0]) if token else (len(text) + 1, "")
            start, mark = ahead
            if start >= end:
                break
            at = start + len(mark)
            if mark == "<!--":
                close = text.find("-->", start + 2)
                # one that starts within a line cannot run past its paragraph
                if close < 0 or (not _BLOCK_START.fullmatch(text, index, start) and _BLANK_LINE.search(text, start, close)):
                    continue
                at = taken = close + 3
                spans.append((start, at))
            elif mark[0] == "`":
                closed = _closing_run(text, at, mark)
                if closed is not None:
                    at = taken = closed
                    spans.append((start, at))
    return spans


def _blanked(text: str) -> str:
    """The text with what is not read turned to spaces, so that every position stays where it was."""
    out, at = [], 0
    for start, end in unread_spans(text):
        out += (text[at:start], re.sub(r"[^\n]", " ", text[start:end]))
        at = end
    return "".join(out) + text[at:]


# --- finding ------------------------------------------------------------------
_WIKI = re.compile(r"(!?)\[\[([^\[\]|\n]+)(\|[^\[\]\n]+)?\]\]")
_LABEL = r"(?:\\.|[^\[\]\\\n]|\[(?:\\.|[^\[\]\\\n])*\])*"
_DESTINATION = r"<[^<>\n]+>|[^()\s<][^()\s]*(?:\([^()\s]*\)[^()\s]*)*"
_TITLE = r"""(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*"""
_INLINE = {image: re.compile(rf"{mark}\[({_LABEL})\]\([ \t]*({_DESTINATION}){_TITLE}\)")
           for image, mark in ((False, ""), (True, "!"))}
_DEFINITION = re.compile(rf"^ {{0,3}}\[(?!\^)(?:\\.|[^\[\]\\\n])+\]:[ \t]*({_DESTINATION}){_TITLE}\r?$", re.M)
_ADDRESS = re.compile(r"""https?://[^\s<>()\[\]]*[^\s<>()\[\].,;:!?'"]""")


def _escaped(text: str, at: int) -> bool:
    before = at
    while before and text[before - 1] == "\\":
        before -= 1
    return (at - before) % 2 == 1


def _wiki_links(text: str, taken: list):
    for m in _WIKI.finditer(text):
        if _escaped(text, m.start()):
            continue
        taken.append(m.span())
        target = m[2].strip()
        if m[3] and target.endswith("\\"):          # "\|" is how a table holds a wiki link with words of its own
            target = target[:-1].rstrip()
        if not m[1] and target:
            start = m.start(2) + len(m[2]) - len(m[2].lstrip())
            yield Link("wiki", target, start, start + len(target))


def _destination(kind: str, m: re.Match, group: int) -> Link:
    written, start, end = m[group], m.start(group), m.end(group)
    return Link(kind, written[1:-1], start + 1, end - 1, True) if written.startswith("<") else Link(kind, written, start, end)


def _marks_an_image(text: str, at: int) -> bool:
    return text[at - 1:at] == "!" and not _escaped(text, at - 1)


def _markdown_links(text: str, taken: list):
    wiki = list(taken)
    for image in (False, True):
        for m in _INLINE[image].finditer(text):
            if _escaped(text, m.start()) or any(a <= m.start() + image < b for a, b in wiki):
                continue
            if not image and (not m[1] or _marks_an_image(text, m.start())):      # as the page, a link has words
                continue
            taken.append(m.span())
            link = _destination("embed" if image else "link", m, 2)
            if not image or figure_target(link.target):
                yield link
    for m in _DEFINITION.finditer(text):
        taken.append(m.span())
        yield _destination("link", m, 1)


def _addresses(text: str, taken: list):
    for m in _ADDRESS.finditer(text):
        if not any(a < m.end() and m.start() < b for a, b in taken):
            yield Link("address", m[0], m.start(), m.end())


def links_in(text: str) -> list[Link]:
    """Every link and figure embed of the text, in order."""
    read, taken = _blanked(text), []
    found = [*_wiki_links(read, taken), *_markdown_links(read, taken), *_addresses(read, taken)]
    return sorted(found, key=lambda link: link.start)


# --- resolving ----------------------------------------------------------------
_SCHEME = re.compile(r"[a-z][a-z0-9+.-]*:", re.I)
_NOWHERE = "http://writer.invalid/"


def name_of(path: str) -> str:
    return path.rsplit("/", 1)[-1]


def dir_of(path: str) -> str:
    return posixpath.dirname(path)


def bare(path: str) -> str:
    return re.sub(r"\.md$", "", path, flags=re.I)


def _key(path: str) -> str:
    return bare(path).lower()


def decoded(text: str) -> str:
    """As the page's decodeURIComponent, which gives up on the whole of a text with a "%" of its own."""
    if re.search(r"%(?![0-9a-fA-F]{2})", text):
        return text
    try:
        return unquote(text, errors="strict")
    except UnicodeDecodeError:
        return text


def is_address(target: str) -> bool:
    return bool(_SCHEME.match(target)) or target.startswith("?")


def _origin(url) -> tuple:
    return url.scheme, url.hostname, url.port or {"http": 80, "https": 443}.get(url.scheme)


def _addressed_document(target: str, here: str) -> str | None:
    """The document an address opens in this writer, whose page is at `here`."""
    try:
        url, page = urlsplit(urljoin(here or _NOWHERE, target)), urlsplit(here or _NOWHERE)
        if url.scheme not in ("http", "https") or _origin(url) != _origin(page) or url.path != page.path:
            return None
    except ValueError:
        return None
    return parse_qs(url.query).get("doc", [None])[0]


def figure_target(src: str) -> str | None:
    """The figure an image's address names, as a path from the writer's root; None for any other picture."""
    if not src or re.match(r"[a-z][a-z0-9+.-]*:|//|[?#]", src, re.I):
        return None
    path = re.sub(r"^(?:\.?/)+", "", decoded(src))
    return path if path.lower().endswith(".typ") else None


class Documents:
    """The document list, as links are looked up in it: [{"path", "title"}]."""

    def __init__(self, documents: list[dict]):
        self.paths: set[str] = set()
        self._by_path: dict[str, str] = {}
        self._by_name: dict[str, list[str]] = {}
        self._by_title: dict[str, list[str]] = {}
        for document in sorted(documents, key=lambda d: d["path"]):
            path = document["path"]
            self.paths.add(path)
            self._by_path.setdefault(_key(path), path)
            self._by_name.setdefault(_key(name_of(path)), []).append(path)
            if document.get("title"):
                self._by_title.setdefault(_key(document["title"]), []).append(path)

    def alone(self, name: str) -> bool:
        return len(self._by_name.get(_key(name), ())) == 1

    def resolve(self, target: str, source: str = "", here: str = "") -> str | None:
        """The document a link on the page `source` leads to, or None."""
        if is_address(target):
            found = _addressed_document(target, here)
            return found if found in self.paths else None
        want = decoded(target).split("#", 1)[0].strip()
        near: list[str] = []
        for part in f"{dir_of(source)}/{want}".split("/"):
            if part == "..":
                del near[-1:]
            elif part not in ("", "."):
                near.append(part)

        def closest(paths):
            return next((p for p in paths if dir_of(p) == dir_of(source)), paths[0] if paths else None)

        return (self._by_path.get(_key("/".join(near))) or self._by_path.get(_key(want.lstrip("/")))
                or closest(self._by_name.get(_key(want), [])) or closest(self._by_title.get(_key(want), [])))
