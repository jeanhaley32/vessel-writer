#!/usr/bin/env python3
"""books: look inside the epubs in the books folder, to write a lesson from a real chapter.

    python3 books.py list
    python3 books.py shelf-json                       the Reader panel's first data (for lw.py put reader --data -)
    python3 books.py toc "learning python"          chapters of a book (id or part of the title), numbered from 0
    python3 books.py text "learning python" 22      one chapter as plain text
    python3 books.py text "learning python" 22 --pages     the same, cut as the Reader shows it

A lesson script opens the Reader at a place with a beat: {"text": "...", "reader": {"book": "learning-python", "chap": 22, "page": 0}}
(and {"reader": {"shelf": true}} opens the shelf). Books are Jean's: the folder is LESSON_BOOKS_DIR (default ~/books here), and a lesson
service without that variable shows no books at all.
"""
import argparse
import json
import os
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
os.environ.setdefault("LESSON_BOOKS_DIR", str(pathlib.Path.home() / "books"))
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("lessonbooks", HERE.parent / "backend" / "extensions" / "lessonbooks.py")
B = importlib.util.module_from_spec(_spec)
sys.modules["lessonbooks"] = B
_spec.loader.exec_module(B)        # the module on its own: importing the extensions package would pull in the whole web app


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    sub.add_parser("shelf-json")
    t = sub.add_parser("toc"); t.add_argument("book")
    x = sub.add_parser("text"); x.add_argument("book"); x.add_argument("chap", type=int); x.add_argument("--pages", action="store_true")
    a = ap.parse_args()
    if a.cmd == "list":
        for b in B.shelf():
            print(f"{b['id']:48} {b['title']}")
        return
    if a.cmd == "shelf-json":
        print(json.dumps(B.view(None)))
        return
    book = B.book(a.book)
    if book is None:
        sys.exit(f"no book matching {a.book!r}; try: books.py list")
    if a.cmd == "toc":
        print(book.title)
        for i, (title, _, depth) in enumerate(book.entries):
            print(f"{i:3} {'  ' * (depth - 1)}{title}")
    elif a.pages:
        for n, page in enumerate(book.pages(a.chap)):
            print(f"\n----- page {n + 1} -----")
            print("\n".join(b["x"] for b in page))
    else:
        print(B.text(book.id, a.chap))


if __name__ == "__main__":
    main()
