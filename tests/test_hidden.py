"""Hidden folders (/api/hidden): kept out of the page's tree, not out of the writer.

    .venv/bin/python -m unittest discover -s tests -p 'test_hidden.py'
"""
import json
import unittest

from test_auth import Server, auth


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class HiddenTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def paths(self, query=""):
        return {d["path"] for d in self.call("GET", f"/api/structure{query}")[1]["documents"]}

    def test_a_hidden_folder_leaves_the_tree_but_not_the_writer(self):
        for path in ("job-search/a.md", "job-search/deep/b.md", "job-searching.md", "notes/c.md"):
            self.assertEqual(self.call("PUT", "/api/doc", {"path": path, "content": "x"})[0], 200)
        status, body = self.call("POST", "/api/hidden", {"folders": ["/job-search/", ""]})
        self.assertEqual((status, body["folders"]), (200, ["job-search"]))
        self.assertEqual(self.paths(), {"job-searching.md", "notes/c.md"})
        self.assertIn("job-search/deep/b.md", self.paths("?all=1"))
        self.assertEqual(self.call("GET", "/api/doc?path=job-search/a.md")[0], 200)
        self.call("POST", "/api/hidden", {"folders": []})
        self.assertIn("job-search/a.md", self.paths())

    def test_a_hidden_folder_stays_hidden_through_a_rename_or_a_move(self):
        for path in ("plans/private/a.md", "plans/open.md", "secret/b.md", "secretly.md", "box/c.md"):
            self.call("PUT", "/api/doc", {"path": path, "content": "x"})
        self.call("POST", "/api/hidden", {"folders": ["plans/private", "secret"], "ticket_labels": ["kept"]})
        self.addCleanup(self.call, "POST", "/api/hidden", {"folders": [], "ticket_labels": []})

        def move(old, new, kind="folder"):
            self.assertEqual(self.call("POST", "/api/move", {"old": old, "new": new, "kind": kind})[0], 200)
            return self.call("GET", "/api/hidden")[1]

        self.assertEqual(move("plans", "ideas")["folders"], ["ideas/private", "secret"], "one above it is renamed")
        self.assertEqual(move("secret", "box/quiet")["folders"], ["box/quiet", "ideas/private"], "it is moved into another")
        self.assertEqual(move("secretly.md", "secret.md", "document")["folders"], ["box/quiet", "ideas/private"], "a name that only begins alike")
        self.assertEqual(move("box/quiet", "secret")["ticket_labels"], ["kept"], "and moved back")
        shown = self.paths()
        self.assertIn("ideas/open.md", shown)
        self.assertFalse(shown & {"ideas/private/a.md", "plans/private/a.md", "secret/b.md", "box/quiet/b.md"})

    def test_folders_must_be_a_list_of_paths(self):
        self.assertEqual(self.call("POST", "/api/hidden", {"folders": "job-search"})[0], 400)
        self.assertEqual(self.call("POST", "/api/hidden", {"folders": [3]})[0], 400)



class HiddenTicketsTest(unittest.TestCase):
    def test_a_ticket_with_a_hidden_label_is_not_listed_and_an_unnamed_label_is_left_off(self):
        import extensions.hidden as hidden
        real = hidden._strings
        hidden._strings = {"ticket_labels": ["private"], "unnamed_labels": ["goal:x"]}.get
        try:
            shown = hidden.shown_tickets([{"id": "a", "labels": ["private"]}, {"id": "b", "labels": ["goal:x", "bug"]}, {"id": "c", "labels": None}])
        finally:
            hidden._strings = real
        self.assertEqual(shown, [{"id": "b", "labels": ["bug"]}, {"id": "c", "labels": []}])


if __name__ == "__main__":
    unittest.main()
