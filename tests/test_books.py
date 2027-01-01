"""Books: a folder's pages keep the order they were given, through a rename, and the documents are never touched."""
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
os.environ.setdefault("WRITER_ROOT", tempfile.mkdtemp())
os.environ.setdefault("WRITER_STATE_DIR", tempfile.mkdtemp())

from fastapi import HTTPException

from extensions import books, statefile


class BooksTest(unittest.TestCase):
    def setUp(self):
        self.was, statefile.STATE_DIR = statefile.STATE_DIR, Path(tempfile.mkdtemp())

    def tearDown(self):
        statefile.STATE_DIR = self.was

    def test_a_book_keeps_its_id_and_order_and_follows_renames(self):
        first = books.put_book({"folder": "tales/novel"})
        self.assertEqual((first["title"], first["order"]), ("novel", []))
        books.put_book({"folder": "tales/novel", "title": "The Novel", "order": ["tales/novel/b.md", "tales/novel/a.md"]})
        books._moved(old="tales/novel/a.md", new="tales/novel/start.md")
        books._moved(old="tales", new="stories")
        self.assertEqual(books.list_books()["books"], {"stories/novel": {"id": first["id"], "title": "The Novel", "author": "", "order": ["stories/novel/b.md", "stories/novel/start.md"]}})
        books._moved(old="stories/novel/b.md", new="elsewhere/b.md")
        self.assertEqual(books.list_books()["books"]["stories/novel"]["order"], ["stories/novel/start.md"])

    def test_a_book_moved_to_where_a_deleted_one_was_stays_itself(self):
        for first, last in (("kept", "gone"), ("gone", "kept")):      # whichever was made first
            for folder in (first, last, "gone/part"):
                books.put_book({"folder": folder, "title": f"The {folder}", "order": [f"{folder}/one.md"]})
            books._moved(old="kept", new="gone")
            left = books.list_books()["books"]
            self.assertEqual({folder: (book["title"], book["order"]) for folder, book in left.items()}, {"gone": ("The kept", ["gone/one.md"])})
            books.remove_book({"folder": "gone"})

    def test_a_page_is_in_the_books_folder(self):
        for body in ({}, {"folder": "a", "order": ["b/x.md"]}, {"folder": "a", "order": "a/x.md"}):
            with self.assertRaises(HTTPException):
                books.put_book(body)


if __name__ == "__main__":
    unittest.main()
