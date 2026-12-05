"""Books for the lessons room: Jean's own epubs, read page by page in a panel and quoted by lesson scripts.

LESSON_BOOKS_DIR names a folder of .epub files. Unset, the shelf is empty and nothing is ever read from disk, so
an instance that is not Jean's never shows his books.

A book is opened with the standard library only: the zip, its container.xml, the package (OPF) for the title, the
reading order and the contents list (the EPUB 3 nav document, or the older NCX). A chapter is the run of reading-order
documents from one contents entry up to the next. Its text comes out as plain blocks (headings, paragraphs, list items,
quotes, code, figures' captions), cut into pages of about PAGE_CHARS characters, and the widget draws them with
textContent, so nothing in a book can put markup on the page.

    shelf()                       -> [{"id", "title", "author"}]
    book(id)                      -> Book (title, chapters)
    view(id, chap, page)          -> the dict the Reader panel shows
    text(id, chap)                -> a chapter as plain text, for writing lessons from it
"""
from __future__ import annotations

import os
import posixpath
import re
import threading
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree as ET

PAGE_CHARS = 3200
MAX_ZIP_ENTRY = 8_000_000
MAX_BOOKS_CACHED = 6
SKIP_TAGS = {"script", "style", "svg", "head", "nav"}
CODE_CLASS = re.compile(r"(^|[\s_-])(program|programs|code|codeblock|codelisting|listing|programlisting|screen|terminal|source|pre|mono)([\s_-]|$)", re.I)
INLINE_CLASS = re.compile(r"(^|[\s_-])(literal|code|mono|inlinecode|cmd|command|filename|userinput)([\s_-]|$)", re.I)
BLOCK_TAGS = {"p", "div", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "tr", "figcaption", "dt", "dd", "section", "article", "aside", "table", "ul", "ol", "dl", "body", "caption"}
_lock = threading.Lock()
_cache: dict[str, "Book"] = {}
_shelf_sig: tuple = ()
_shelf: list[dict] = []


def _dir() -> Path | None:
    raw = os.environ.get("LESSON_BOOKS_DIR")
    return Path(raw).expanduser() if raw else None


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "book"


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _read(z: zipfile.ZipFile, name: str) -> bytes:
    info = z.getinfo(name)
    if info.file_size > MAX_ZIP_ENTRY:
        raise ValueError(f"{name} is too large")
    return z.read(info)


class _Blocks(HTMLParser):
    """XHTML to a flat list of blocks: {"t": "h"|"p"|"li"|"quote"|"code"|"fig", "x": text, "l": heading level}."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[dict] = []
        self.buf: list[str] = []
        self.kind = "p"
        self.level = 0
        self.skip = 0
        self.pre = 0
        self.code = 0
        self.quote = 0
        self.stack: list[tuple[str, str]] = []       # open tags that changed the mode: (tag, "code" | "tick")

    def flush(self) -> None:
        text = "".join(self.buf)
        self.buf = []
        if self.kind == "code":
            text = text.replace("\xa0", " ").strip("\n").rstrip()
        else:
            text = re.sub(r"\s+", " ", text).strip()
        if text:
            block = {"t": self.kind, "x": text}
            if self.kind == "h":
                block["l"] = self.level
            self.blocks.append(block)
        self.kind = "quote" if self.quote else "p"
        self.level = 0

    def handle_starttag(self, tag, attrs):
        if tag in SKIP_TAGS:
            self.skip += 1
            return
        if self.skip:
            return
        if tag == "img":
            alt = dict(attrs).get("alt") or ""
            self.flush()
            self.blocks.append({"t": "fig", "x": alt.strip() or "[figure]"})
            return
        if tag == "br":
            self.buf.append("\n" if self.pre else " ")
            return
        cls = dict(attrs).get("class") or ""
        if tag in ("code", "tt", "kbd", "samp") and not self.pre:
            self.buf.append("`")
            self.code += 1
            return
        if tag in ("span", "em", "strong", "b", "i", "a") and not self.pre and INLINE_CLASS.search(cls):
            self.buf.append("`")
            self.stack.append((tag, "tick"))
            return
        if tag in BLOCK_TAGS:
            self.flush()
            if tag == "pre":
                self.pre += 1
                self.kind = "code"
            elif tag in ("p", "div") and CODE_CLASS.search(cls) and not self.pre:
                self.pre += 1
                self.kind = "code"
                self.stack.append((tag, "code"))
            elif tag.startswith("h") and len(tag) == 2:
                self.kind = "h"
                self.level = int(tag[1])
            elif tag == "li":
                self.kind = "li"
            elif tag == "blockquote":
                self.quote += 1
                self.kind = "quote"
            elif tag == "figcaption":
                self.kind = "fig"
            if tag in ("td", "th"):
                self.buf.append(" | ")

    def handle_endtag(self, tag):
        if tag in SKIP_TAGS:
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        if tag in ("code", "tt", "kbd", "samp") and self.code and not self.pre:
            self.buf.append("`")
            self.code -= 1
            return
        if self.stack and self.stack[-1] == (tag, "tick"):
            self.stack.pop()
            self.buf.append("`")
            return
        if tag in BLOCK_TAGS:
            self.flush()
            if self.stack and self.stack[-1] == (tag, "code"):
                self.stack.pop()
                self.pre = max(0, self.pre - 1)
            elif tag == "pre":
                self.pre = max(0, self.pre - 1)
            elif tag == "blockquote":
                self.quote = max(0, self.quote - 1)
                self.kind = "quote" if self.quote else "p"

    def handle_data(self, data):
        if self.skip:
            return
        if any(mode == "code" for _, mode in self.stack):         # a listing set in a paragraph: its line breaks are the <br>s, not the source's newlines
            data = data.replace("\r", "").replace("\n", "")
        self.buf.append(data)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)


def _blocks(xhtml: bytes) -> list[dict]:
    parser = _Blocks()
    parser.feed(xhtml.decode("utf-8", errors="replace"))
    parser.flush()
    out: list[dict] = []
    for block in parser.blocks:            # a listing set one line to a paragraph reads as one block
        if block["t"] == "code" and out and out[-1]["t"] == "code":
            out[-1] = {"t": "code", "x": out[-1]["x"] + "\n" + block["x"]}
        else:
            out.append(block)
    return out


class Book:
    def __init__(self, path: Path):
        self.path = path
        self.id = _slug(path.stem)
        self.title = path.stem
        self.author = ""
        self.spine: list[str] = []
        self.entries: list[tuple[str, int, int]] = []       # (title, first spine index, depth)
        self._pages: dict[int, list[list[dict]]] = {}
        with zipfile.ZipFile(path) as z:
            self._load(z)

    def _load(self, z: zipfile.ZipFile) -> None:
        container = ET.fromstring(_read(z, "META-INF/container.xml"))
        opf_path = next(e.get("full-path") for e in container.iter() if _local(e.tag) == "rootfile")
        opf = ET.fromstring(_read(z, opf_path))
        base = posixpath.dirname(opf_path)
        meta = next((e for e in opf if _local(e.tag) == "metadata"), None)
        if meta is not None:
            for e in meta:
                if _local(e.tag) == "title" and (e.text or "").strip() and self.title == self.path.stem:
                    self.title = e.text.strip()
                elif _local(e.tag) == "creator" and (e.text or "").strip() and not self.author:
                    self.author = e.text.strip()
        manifest = {}
        for item in next(e for e in opf if _local(e.tag) == "manifest"):
            manifest[item.get("id")] = (posixpath.normpath(posixpath.join(base, unquote(item.get("href", "")))), item.get("media-type", ""), item.get("properties", ""))
        spine_el = next(e for e in opf if _local(e.tag) == "spine")
        self.spine = [manifest[r.get("idref")][0] for r in spine_el if r.get("idref") in manifest and "html" in manifest[r.get("idref")][1]]
        index = {name: i for i, name in enumerate(self.spine)}
        toc: list[tuple[str, str, int]] = []                 # (title, href resolved, depth)
        nav = next((v for v in manifest.values() if "nav" in v[2].split()), None)
        if nav:
            toc = self._nav(z, nav[0])
        if not toc and spine_el.get("toc") in manifest:
            toc = self._ncx(z, manifest[spine_el.get("toc")][0])
        seen: set[int] = set()
        for title, href, depth in toc:
            i = index.get(href.split("#")[0])
            if i is not None and i not in seen:
                seen.add(i)
                self.entries.append((title, i, depth))
        self.entries.sort(key=lambda e: e[1])
        if not self.entries and self.spine:
            self.entries = [(self.title, 0, 1)]
        elif self.entries and self.entries[0][1] > 0:
            self.entries.insert(0, ("Front matter", 0, 1))

    def _nav(self, z, name):
        root = ET.fromstring(_read(z, name))
        base = posixpath.dirname(name)
        out = []
        navs = [e for e in root.iter() if _local(e.tag) == "nav"]
        pick = next((n for n in navs if "toc" in (n.get("{http://www.idpf.org/2007/ops}type") or n.get("type") or "")), navs[0] if navs else None)
        if pick is None:
            return out

        def walk(el, depth):
            for child in el:
                if _local(child.tag) == "li":
                    a = next((x for x in child if _local(x.tag) in ("a", "span")), None)
                    if a is not None and a.get("href"):
                        title = " ".join("".join(a.itertext()).split())
                        out.append((title, posixpath.normpath(posixpath.join(base, unquote(a.get("href")))), depth))
                    for sub in child:
                        if _local(sub.tag) in ("ol", "ul"):
                            walk(sub, depth + 1)
                elif _local(child.tag) in ("ol", "ul"):
                    walk(child, depth)
        for ol in pick:
            if _local(ol.tag) in ("ol", "ul"):
                walk(ol, 1)
        return out

    def _ncx(self, z, name):
        root = ET.fromstring(_read(z, name))
        base = posixpath.dirname(name)
        out = []

        def walk(el, depth):
            for p in el:
                if _local(p.tag) == "navPoint":
                    label = next((t for t in p.iter() if _local(t.tag) == "text"), None)
                    content = next((c for c in p if _local(c.tag) == "content"), None)
                    if label is not None and content is not None and content.get("src"):
                        out.append((" ".join((label.text or "").split()), posixpath.normpath(posixpath.join(base, unquote(content.get("src")))), depth))
                    walk(p, depth + 1)
        for nm in root.iter():
            if _local(nm.tag) == "navMap":
                walk(nm, 1)
        return out

    def chapter_blocks(self, chap: int) -> list[dict]:
        first = self.entries[chap][1]
        last = self.entries[chap + 1][1] if chap + 1 < len(self.entries) else len(self.spine)
        out: list[dict] = []
        with zipfile.ZipFile(self.path) as z:
            for name in self.spine[first:last]:
                try:
                    out += _blocks(_read(z, name))
                except (KeyError, ValueError):
                    continue
        return out

    def pages(self, chap: int) -> list[list[dict]]:
        if chap not in self._pages:
            pages: list[list[dict]] = [[]]
            size = 0
            for block in self.chapter_blocks(chap):
                for piece in _split(block):
                    n = len(piece["x"]) + 40
                    if size and size + n > PAGE_CHARS:
                        pages.append([])
                        size = 0
                    pages[-1].append(piece)
                    size += n
            self._pages[chap] = [p for p in pages if p] or [[{"t": "p", "x": "(Nothing to read in this part.)"}]]
        return self._pages[chap]


def _split(block: dict) -> list[dict]:
    """A block longer than a page goes in pieces: code by lines, prose by sentences."""
    text = block["x"]
    if len(text) <= PAGE_CHARS - 200:
        return [block]
    parts = text.split("\n") if block["t"] == "code" else re.split(r"(?<=[.!?])\s+", text)
    out, cur = [], ""
    for part in parts:
        joiner = "\n" if block["t"] == "code" else " "
        if cur and len(cur) + len(part) > PAGE_CHARS - 400:
            out.append({**block, "x": cur})
            cur = part
        else:
            cur = f"{cur}{joiner}{part}" if cur else part
    if cur:
        out.append({**block, "x": cur})
    return out


def shelf() -> list[dict]:
    """The epubs in the books folder, newest listing first by title. Rebuilt when the folder changes."""
    global _shelf, _shelf_sig
    root = _dir()
    if root is None or not root.is_dir():
        return []
    files = sorted(root.glob("*.epub"))
    sig = tuple((f.name, f.stat().st_mtime_ns) for f in files)
    with _lock:
        if sig == _shelf_sig:
            return _shelf
    entries = []
    for f in files:
        entries.append({"id": _slug(f.stem), "title": f.stem, "author": "", "file": f.name})
    with _lock:
        _shelf, _shelf_sig = entries, sig
    return entries


def book(ident: str) -> Book | None:
    """A book by id, or by a distinctive part of its title. None when there is no such book on the shelf."""
    ident = (ident or "").strip().lower()
    items = shelf()
    pick = next((b for b in items if b["id"] == ident), None) or next((b for b in items if ident and ident in b["title"].lower()), None)
    if pick is None:
        return None
    with _lock:
        hit = _cache.get(pick["id"])
    if hit is not None:
        return hit
    try:
        loaded = Book((_dir() or Path()) / pick["file"])
    except (OSError, ValueError, KeyError, StopIteration, zipfile.BadZipFile, ET.ParseError):
        return None
    loaded.id = pick["id"]
    with _lock:
        if len(_cache) >= MAX_BOOKS_CACHED:
            _cache.pop(next(iter(_cache)))
        _cache[pick["id"]] = loaded
    return loaded


def view(ident: str | None, chap: int = 0, page: int = 0) -> dict:
    """What the Reader panel shows. No ident: the shelf. An ident without a chapter number: that book's contents."""
    if not ident:
        return {"mode": "shelf", "books": [{"id": b["id"], "title": b["title"]} for b in shelf()], "enabled": _dir() is not None}
    b = book(ident)
    if b is None:
        return {"mode": "shelf", "books": [{"id": x["id"], "title": x["title"]} for x in shelf()], "enabled": _dir() is not None, "note": "That book is not on the shelf."}
    head = {"book": {"id": b.id, "title": b.title}, "chaps": [{"i": i, "t": e[0][:90], "d": e[2]} for i, e in enumerate(b.entries)]}
    if chap < 0:
        return {"mode": "toc", **head}
    chap = max(0, min(chap, len(b.entries) - 1))
    pages = b.pages(chap)
    page = max(0, min(page, len(pages) - 1))
    return {"mode": "page", **head, "chap": chap, "chapTitle": b.entries[chap][0], "page": page, "pages": len(pages), "blocks": pages[page],
            "last": chap == len(b.entries) - 1 and page == len(pages) - 1}


def step(ident: str, chap: int, page: int, delta: int) -> tuple[int, int]:
    """One page on or back, across chapter ends. Stays put at the first and last page of the book."""
    b = book(ident)
    if b is None:
        return chap, page
    page += delta
    if page >= len(b.pages(chap)):
        return (chap + 1, 0) if chap + 1 < len(b.entries) else (chap, len(b.pages(chap)) - 1)
    if page < 0:
        return (chap - 1, len(b.pages(chap - 1)) - 1) if chap > 0 else (0, 0)
    return chap, page


def text(ident: str, chap: int) -> str:
    """A whole chapter as plain text: headings marked with #, code indented, for writing a lesson from it."""
    b = book(ident)
    if b is None or not 0 <= chap < len(b.entries):
        return ""
    lines = []
    for block in b.chapter_blocks(chap):
        if block["t"] == "h":
            lines.append("\n" + "#" * min(4, block.get("l", 2)) + " " + block["x"])
        elif block["t"] == "code":
            lines.append("\n".join("    " + ln for ln in block["x"].split("\n")))
        elif block["t"] == "li":
            lines.append("- " + block["x"])
        else:
            lines.append(block["x"])
    return "\n".join(lines)
