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

    def test_folders_must_be_a_list_of_paths(self):
        self.assertEqual(self.call("POST", "/api/hidden", {"folders": "job-search"})[0], 400)
        self.assertEqual(self.call("POST", "/api/hidden", {"folders": [3]})[0], 400)


if __name__ == "__main__":
    unittest.main()
