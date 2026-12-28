"""The list of earlier versions (/api/history), against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_history.py'
"""
import json
import sqlite3
import unittest

from test_auth import Server, auth


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class HistoryEndpointTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def versions(self, path):
        status, body, _ = self.server.request("GET", f"/api/history?path={path}")
        self.assertEqual(status, 200, body)
        return json.loads(body)["versions"]

    def test_every_version_says_when_and_how_many_words(self):
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "words.md", "content": "one two three"})[0], 200)
        db = sqlite3.connect(f"{self.server.tmp}/root/index.sqlite")
        db.execute("UPDATE versions SET at = at - 60")      # a version slot of its own
        db.commit()
        db.close()
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "words.md", "content": "one two three four five\n\nsix"})[0], 200)
        versions = self.versions("words.md")
        self.assertEqual([v["words"] for v in versions], [6, 3])
        self.assertEqual(set(versions[0]), {"hash", "at", "words"})
        self.assertGreater(versions[0]["at"], versions[1]["at"])

    def test_the_list_says_how_many_words_only_when_asked(self):
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "listed.md", "content": "one two three"})[0], 200)
        listed = lambda query: {d["path"]: d for d in json.loads(self.server.request("GET", "/api/structure" + query)[1])["documents"]}
        self.assertEqual(listed("?words=1")["listed.md"]["words"], 3)
        self.assertNotIn("words", listed("")["listed.md"])

    def test_the_list_gives_first_headings_when_asked(self):
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "headed.md", "content": "# A title\n"})[0], 200)
        listed = lambda query: {d["path"]: d for d in json.loads(self.server.request("GET", "/api/structure" + query)[1])["documents"]}
        self.assertEqual(listed("?headings=1")["headed.md"]["heading"], "A title")
        self.assertNotIn("heading", listed("")["headed.md"])

    def test_a_document_that_is_not_there_has_no_versions(self):
        self.assertEqual(self.versions("missing.md"), [])


if __name__ == "__main__":
    unittest.main()
