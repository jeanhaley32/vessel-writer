"""Workspaces: sets that point at documents, follow a rename, and lose nothing when deleted."""
import os
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
os.environ.setdefault("WRITER_ROOT", tempfile.mkdtemp())
os.environ.setdefault("WRITER_STATE_DIR", tempfile.mkdtemp())

from fastapi import HTTPException

from extensions import statefile, workspaces


class WorkspacesTest(unittest.TestCase):
    def setUp(self):
        self.was, statefile.STATE_DIR = statefile.STATE_DIR, Path(tempfile.mkdtemp())
        self.made = workspaces.create({"name": " My  book ", "items": [{"kind": "folder", "path": "book"}]})

    def tearDown(self):
        statefile.STATE_DIR = self.was

    def test_it_is_kept_and_changed(self):
        wid = self.made["id"]
        self.assertEqual(self.made["name"], "My book")
        self.assertEqual(self.made["label"], "ws:my-book")
        workspaces.change(wid, {"add": {"kind": "doc", "path": "notes/a.md"}, "open": "notes/a.md"})
        workspaces.change(wid, {"add": {"kind": "doc", "path": "notes/a.md"}})
        workspaces.change(wid, {"remove": {"kind": "folder", "path": "book"}})
        self.assertEqual(workspaces.list_workspaces()["workspaces"], [{**self.made, "items": [{"kind": "doc", "path": "notes/a.md"}], "open": "notes/a.md"}])
        workspaces.delete(wid)
        self.assertEqual(workspaces.list_workspaces()["workspaces"], [])

    def test_it_follows_a_rename_but_not_a_lookalike(self):
        workspaces.change(self.made["id"], {"add": {"kind": "doc", "path": "bookmarks/x.md"}, "open": "book/one.md"})
        workspaces._moved(old="book", new="novel")
        w = workspaces.list_workspaces()["workspaces"][0]
        self.assertEqual([i["path"] for i in w["items"]], ["novel", "bookmarks/x.md"])
        self.assertEqual(w["open"], "novel/one.md")

    def test_a_deleted_folder_leaves_and_can_be_put_back_in_its_place(self):
        wid = self.made["id"]
        for item in ({"kind": "doc", "path": "book/one.md"}, {"kind": "folder", "path": "book/parts"}, {"kind": "folder", "path": "bookmarks"}):
            workspaces.change(wid, {"add": item})
        before, lost = workspaces.list_workspaces()["workspaces"][0]["items"], []
        workspaces._folder_deleted(path="book", lost=lost)
        self.assertEqual([i["path"] for i in workspaces.list_workspaces()["workspaces"][0]["items"]], ["book/one.md", "bookmarks"])
        for back in lost:
            workspaces.change(back["id"], {"add": back["add"], "at": back["at"]})
        self.assertEqual(workspaces.list_workspaces()["workspaces"][0]["items"], before)

    def test_it_may_have_a_folder_of_code_that_is_there(self):
        wid = self.made["id"]
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(workspaces.siteconfig, "VSCODE_URL", "/code/"):
            self.assertEqual(workspaces.change(wid, {"root": folder + "/"})["root"], folder)
            for bad in ("project", folder + "/none", 7, "/a\x00b"):
                with self.assertRaises(HTTPException):
                    workspaces.change(wid, {"root": bad, "name": "Not this"})
            self.assertEqual([(w["root"], w["name"]) for w in workspaces.list_workspaces()["workspaces"]], [(folder, "My book")])
            self.assertIsNone(workspaces.change(wid, {"root": ""})["root"])
        with mock.patch.object(workspaces.siteconfig, "VSCODE_URL", ""), self.assertRaises(HTTPException):
            workspaces.change(wid, {"root": "/"})

    def test_a_folder_where_vs_code_runs_elsewhere_is_taken_as_given(self):
        wid = self.made["id"]
        with mock.patch.object(workspaces.siteconfig, "VSCODE_URL", "/code/"):
            with self.assertRaises(HTTPException):
                workspaces.change(wid, {"root": "/no-such-folder/here"})
            with mock.patch.object(workspaces.siteconfig, "VSCODE_ELSEWHERE", True):
                self.assertEqual(workspaces.change(wid, {"root": " /no-such-folder/here "})["root"], "/no-such-folder/here")
                for bad in ("workspace", "~/workspace", 7, "/a\x00b"):
                    with self.assertRaises(HTTPException):
                        workspaces.change(wid, {"root": bad})
                self.assertIsNone(workspaces.change(wid, {"root": None})["root"])

    def test_a_link_is_a_web_address(self):
        for url in ("javascript:alert(1)", "data:text/html,x", ""):
            with self.assertRaises(HTTPException):
                workspaces.change(self.made["id"], {"add": {"kind": "link", "url": url}})


if __name__ == "__main__":
    unittest.main()
