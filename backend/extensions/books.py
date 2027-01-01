"""Books: folders whose documents are pages, in an order the owner chooses.

A book is only a note about a folder: its title, its author and the order of its pages. The documents are ordinary
documents. The order lists the ones that were placed by hand; the page puts any others after them by name, so a new
document is never missing. Kept in <state dir>/books.json. The EPUB is made in the browser (static/wren/m18-book.js).
"""
from __future__ import annotations

import threading
import uuid

from fastapi import APIRouter, HTTPException

from vfs import followed, norm

from . import registry, statefile

router = APIRouter()
_STATE = "books"
_lock = threading.Lock()
TEXT_MAX, PAGES_MAX = 200, 5000


def _load() -> dict:
    return statefile.load(_STATE, {"books": {}}).get("books", {})


def _save(books: dict) -> None:
    statefile.save(_STATE, {"books": books})


def _folder(body: dict) -> str:
    folder = norm(body["folder"]) if isinstance(body.get("folder"), str) else ""
    if not folder:
        raise HTTPException(400, "a book is a folder")
    return folder


@router.get("/api/books")
def list_books():
    return {"books": _load()}


@router.post("/api/books")
def put_book(body: dict):
    """Make a folder a book, or change it: any of title, author, order (paths of its documents, first to last)."""
    folder = _folder(body)
    with _lock:
        books = _load()
        book = books.setdefault(folder, {"id": str(uuid.uuid4()), "title": folder.rsplit("/", 1)[-1], "author": "", "order": []})
        for key in ("title", "author"):
            if isinstance(body.get(key), str):
                book[key] = " ".join(body[key].split())[:TEXT_MAX] or (book["title"] if key == "title" else "")
        order = body.get("order")
        if order is not None:
            if not isinstance(order, list) or len(order) > PAGES_MAX or not all(isinstance(p, str) for p in order):
                raise HTTPException(400, "order is a list of document paths")
            paths = list(dict.fromkeys(norm(p) for p in order))
            if not all(p.startswith(folder + "/") for p in paths):
                raise HTTPException(400, "a page is a document in the book's folder")
            book["order"] = paths
        _save(books)
    return book


@router.post("/api/books/remove")
def remove_book(body: dict):
    """The folder stops being a book. Its documents are not touched."""
    folder = _folder(body)
    with _lock:
        books = _load()
        if books.pop(folder, None) is not None:
            _save(books)
    return {"removed": folder}


def _moved(old: str, new: str, **_):
    old, new = norm(old), norm(new)
    within = lambda p, folder: p == folder or p.startswith(folder + "/")
    follow = lambda p: new + p[len(old):] if within(p, old) else p
    with _lock:
        books = _load()
        after = {}
        for folder, book in books.items():
            if within(folder, new) and not within(folder, old):
                continue        # of a folder that was deleted: nothing can be moved to where one still is
            folder = follow(folder)
            after[folder] = {**book, "order": [p for p in map(follow, book["order"]) if p.startswith(folder + "/")]}
        if after != books:
            _save(after)


def _on_repath(documents: dict, renamed_folders: dict, **_):
    with _lock:
        books = _load()
        after = {}
        for folder, book in books.items():
            new = followed(folder, renamed_folders)
            if new != folder and (new in books or new in after):
                new = folder        # never over another book
            after[new] = {**book, "order": [documents.get(p, p) for p in book["order"]]}
        if after != books:
            _save(after)


registry.on("on_rename", _moved)
registry.on("on_repath", _on_repath)
registry.route(router)
