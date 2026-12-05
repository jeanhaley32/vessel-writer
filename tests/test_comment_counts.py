"""GET /api/comments/counts: open comments per document, for the document list's badges.

    .venv/bin/python -m unittest discover -s tests -p 'test_comment_counts.py'
"""
import json
import unittest

from test_auth import Server, auth


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class CommentCountsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def counts(self):
        status, body = self.call("GET", "/api/comments/counts")
        self.assertEqual(status, 200)
        return body["counts"]

    def comment(self, path, text="a note"):
        status, body = self.call("POST", "/api/comments", {"path": path, "text": text, "line": 1, "author": "rodin"})
        self.assertEqual(status, 200)
        return body["id"]

    def test_only_documents_with_open_comments_are_listed_with_their_counts(self):
        self.assertNotIn("counted/none.md", self.counts())
        self.comment("counted/two.md")
        self.comment("counted/two.md", "another")
        self.comment("counted/one.md")
        counts = self.counts()
        self.assertEqual((counts["counted/two.md"], counts["counted/one.md"]), (2, 1))
        self.assertNotIn("counted/none.md", counts)

    def test_a_resolved_comment_stops_counting_and_a_restored_one_counts_again(self):
        keep, gone = self.comment("resolved/a.md"), self.comment("resolved/a.md", "second")
        self.call("POST", "/api/comments/resolve", {"path": "resolved/a.md", "id": gone})
        self.assertEqual(self.counts()["resolved/a.md"], 1)
        self.call("POST", "/api/comments/resolve", {"path": "resolved/a.md", "id": keep})
        self.assertNotIn("resolved/a.md", self.counts())
        self.call("POST", "/api/comments/restore", {"path": "resolved/a.md", "id": gone})
        self.assertEqual(self.counts()["resolved/a.md"], 1)


if __name__ == "__main__":
    unittest.main()
