"""A document that shows in a second folder is still one document. Against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_shortcuts.py'
"""
import unittest

from test_auth import auth
from test_sessions import Writer


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class ShortcutTest(Writer):
    def setUp(self):
        super().setUp()
        self.put("work/plan.md", "the plan")
        self.call("POST", "/api/mkdir", {"path": "home"})
        self.assertEqual(self.show("work/plan.md", "home"), 200)

    def show(self, path, folder):
        return self.call("POST", "/api/shortcut", {"path": path, "folder": folder})[0]

    def shown(self, query=""):
        return [(s["path"], s["folder"]) for s in self.call("GET", "/api/structure" + query)[1]["shortcuts"]]

    def move(self, old, new, kind):
        status, body = self.call("POST", "/api/move", {"old": old, "new": new, "kind": kind})
        self.assertEqual(status, 200, body)

    def test_it_is_listed_once_as_a_document_and_follows_every_move(self):
        self.assertEqual([d["path"] for d in self.call("GET", "/api/structure")[1]["documents"]], ["work/plan.md"])
        self.move("work/plan.md", "work/big plan.md", "document")
        self.move("work", "office", "folder")
        self.move("home", "house/home", "folder")
        self.assertEqual(self.shown(), [("office/big plan.md", "house/home")])
        self.move("office/big plan.md", "house/home/big plan.md", "document")
        self.assertEqual(self.shown(), [])      # it is there itself now

    def test_what_is_refused(self):
        self.put("note.md", "x")
        for path, folder in (("work/plan.md", "work"), ("gone.md", "home"), ("work/plan.md", "note.md")):
            self.assertEqual(self.show(path, folder), 409, (path, folder))
        self.assertEqual(self.show("work/plan.md", "home"), 200)      # twice is once
        self.assertEqual(self.show("work/plan.md", ""), 200)
        self.assertEqual(self.shown(), [("work/plan.md", ""), ("work/plan.md", "home")])

    def test_taking_it_away_or_its_folder_leaves_the_document(self):
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "home"})[0], 409)      # not empty
        status, body = self.call("POST", "/api/rmdir", {"path": "home", "recursive": True})
        self.assertEqual((status, body["deleted_docs"], body["shortcuts"]), (200, [], [{"path": "work/plan.md", "folder": "home"}]))
        self.assertEqual((self.shown(), self.text("work/plan.md")), ([], "the plan"))
        self.show("work/plan.md", "home")
        remove = {"path": "work/plan.md", "folder": "home"}
        self.assertEqual([self.call("POST", "/api/shortcut/remove", remove)[0] for _ in range(2)], [200, 404])
        self.assertEqual(self.text("work/plan.md"), "the plan")

    def test_it_goes_and_comes_back_with_its_document(self):
        self.call("POST", "/api/delete", {"path": "work/plan.md"})
        self.assertEqual(self.shown(), [])
        self.call("POST", "/api/undelete", {"path": "work/plan.md"})
        self.assertEqual(self.shown(), [("work/plan.md", "home")])
        self.call("POST", "/api/delete", {"path": "work/plan.md"})
        self.call("POST", "/api/reap?grace_days=0")
        self.put("work/plan.md", "another")
        self.assertEqual(self.shown(), [])

    def test_neither_a_hidden_document_nor_a_hidden_folder_is_named(self):
        for folder in ("work", "home"):
            self.call("POST", "/api/hidden", {"folders": [folder]})
            self.assertEqual((self.shown(), self.shown("?all=1")), ([], [("work/plan.md", "home")]))


if __name__ == "__main__":
    unittest.main()
