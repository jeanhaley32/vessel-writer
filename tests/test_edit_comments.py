"""POST /api/doc/edit refuses to remove text an open comment is anchored to, unless told to detach it.

    .venv/bin/python -m unittest discover -s tests -p 'test_edit_comments.py'
"""
import json
import unittest

from test_auth import Server, auth

try:
    from pycrdt import Doc
except ImportError:
    Doc = None

DRAFT = "# Title\n\nFirst paragraph here.\n\nSecond paragraph here.\n"


@unittest.skipIf(auth is None or Doc is None, "needs the app's dependencies (run with .venv/bin/python)")
class EditCommentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def draft(self, path):
        self.assertEqual(self.call("PUT", "/api/doc", {"path": path, "content": DRAFT})[0], 200)

    def comment(self, path, quote):
        status, body = self.call("POST", "/api/comments", {"path": path, "text": "a note", "quote": quote, "author": "rodin"})
        self.assertEqual(status, 200)
        return body["id"]

    def edit(self, path, *ops, **flags):
        return self.call("POST", "/api/doc/edit", {"path": path, "ops": list(ops), **flags})

    def text(self, path):
        return self.call("GET", f"/api/doc?path={path}")[1]["content"]

    def test_a_replace_over_an_open_comment_is_refused_and_applies_nothing(self):
        self.draft("guard/replace.md")
        cid = self.comment("guard/replace.md", "First paragraph here.")
        status, body = self.edit("guard/replace.md",
                                 {"op": "replace", "anchor": "Second paragraph", "text": "2nd paragraph"},
                                 {"op": "replace", "anchor": "First paragraph here.", "text": "Rewritten."})
        self.assertEqual(status, 409, body)
        self.assertEqual(body["comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertIn(cid, body["detail"])
        self.assertIn("detach_comments", body["detail"])
        self.assertEqual(self.text("guard/replace.md"), DRAFT)

    def test_a_delete_that_clips_part_of_the_quote_is_refused(self):
        self.draft("guard/delete.md")
        cid = self.comment("guard/delete.md", "First paragraph here.")
        status, body = self.edit("guard/delete.md", {"op": "replace", "anchor": "paragraph here.\n\nSecond", "text": ""})
        self.assertEqual(status, 409, body)
        self.assertEqual([c["id"] for c in body["comments"]], [cid])
        self.assertEqual(self.text("guard/delete.md"), DRAFT)

    def test_a_resolved_comment_does_not_block(self):
        self.draft("guard/resolved.md")
        cid = self.comment("guard/resolved.md", "First paragraph here.")
        self.call("POST", "/api/comments/resolve", {"path": "guard/resolved.md", "id": cid})
        status, body = self.edit("guard/resolved.md", {"op": "replace", "anchor": "First paragraph here.", "text": ""})
        self.assertEqual(status, 200, body)
        self.assertNotIn("detached_comments", body)

    def test_edits_that_leave_the_quoted_text_alone_pass(self):
        self.draft("guard/clear.md")
        self.comment("guard/clear.md", "First paragraph here.")
        status, body = self.edit("guard/clear.md",
                                 {"op": "replace", "anchor": "Second paragraph", "text": "Last paragraph"},
                                 {"op": "insert_after", "anchor": "First paragraph here.", "text": " More."},
                                 {"op": "insert_before", "anchor": "First paragraph here.", "text": "Note: "},
                                 {"op": "append", "text": "The end.\n"})
        self.assertEqual(status, 200, body)
        self.assertNotIn("detached_comments", body)
        self.assertIn("Last paragraph here.", self.text("guard/clear.md"))

    def test_detach_comments_lets_the_edit_through_and_names_what_it_detached(self):
        self.draft("guard/optin.md")
        cid = self.comment("guard/optin.md", "First paragraph here.")
        self.comment("guard/optin.md", "Second paragraph here.")
        status, body = self.edit("guard/optin.md",
                                 {"op": "replace", "anchor": "First paragraph here.", "text": "Rewritten."},
                                 detach_comments=True)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["detached_comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertEqual(self.text("guard/optin.md"), DRAFT.replace("First paragraph here.", "Rewritten."))


if __name__ == "__main__":
    unittest.main()
