"""A comment follows its text when the text is reworded; an edit that would remove the text is refused, unless told to
detach the comment.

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

    def quotes(self, path, archived=0):
        return [c["quote"] for c in self.call("GET", f"/api/comments?path={path}&archived={archived}")[1]["comments"]]

    def replace(self, path, content, **more):
        base = self.call("GET", f"/api/doc?path={path}")[1]["hash"]
        return self.call("POST", "/api/doc/replace", {"path": path, "content": content, "base_hash": base, **more})

    def test_a_reworded_quote_takes_its_comment_along(self):
        self.draft("guard/replace.md")
        cid = self.comment("guard/replace.md", "First paragraph here.")
        status, body = self.edit("guard/replace.md", {"op": "replace", "anchor": "First paragraph here.", "text": "Rewritten."})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["moved_comments"], [{"id": cid, "quote": "Rewritten."}])
        self.assertEqual(self.quotes("guard/replace.md"), ["Rewritten."])

    def test_a_word_inside_the_quote_and_a_word_that_is_the_quote(self):
        self.draft("guard/word.md")
        self.comment("guard/word.md", "First paragraph here.")
        self.comment("guard/word.md", "Second")
        status, body = self.edit("guard/word.md", {"op": "replace", "anchor": "First paragraph", "text": "Opening section"},
                  {"op": "replace", "anchor": "Second paragraph", "text": "Closing paragraph"})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.quotes("guard/word.md"), ["Opening section here.", "Closing"])

    def test_removing_the_quote_is_refused_and_applies_nothing(self):
        self.draft("guard/delete.md")
        cid = self.comment("guard/delete.md", "First paragraph here.")
        status, body = self.edit("guard/delete.md",
                                 {"op": "replace", "anchor": "Second paragraph", "text": "2nd paragraph"},
                                 {"op": "replace", "anchor": "First paragraph here.\n\n", "text": ""})
        self.assertEqual(status, 409, body)
        self.assertEqual(body["comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertIn("detach_comments", body["detail"])
        self.assertEqual(self.text("guard/delete.md"), DRAFT)

    def test_the_owners_own_save_moves_a_comment_only_while_half_of_its_text_is_left(self):
        self.draft("guard/own.md")
        self.comment("guard/own.md", "First paragraph here.")
        self.comment("guard/own.md", "Second paragraph here.")
        new = DRAFT.replace("First paragraph", "First long paragraph").replace("Second paragraph here.", "Quite different.")
        self.call("PUT", "/api/doc", {"path": "guard/own.md", "content": new})
        self.assertEqual(self.quotes("guard/own.md"), ["First long paragraph here.", "Second paragraph here."])
        found = self.call("GET", "/api/comments/orphans?folder=guard&path=guard/own.md")[1]["comments"]
        self.assertEqual([(c["quote"], c["archived"]) for c in found], [("Second paragraph here.", False)])

    def test_orphans_name_what_the_page_put_away_and_not_what_was_resolved(self):
        self.draft("lost/a.md")
        away, done = self.comment("lost/a.md", "First paragraph here."), self.comment("lost/a.md", "Second paragraph here.")
        self.call("POST", "/api/comments/resolve", {"path": "lost/a.md", "id": done})
        self.edit("lost/a.md", {"op": "replace", "anchor": "First paragraph here.\n\nSecond paragraph here.", "text": ""}, detach_comments=True)
        self.call("POST", "/api/comments/detach", {"path": "lost/a.md", "id": away, "detached": True})
        self.call("POST", "/api/comments/resolve", {"path": "lost/a.md", "id": away})
        found = self.call("GET", "/api/comments/orphans?folder=lost")[1]["comments"]
        self.assertEqual([(c["id"], c["archived"]) for c in found], [(away, True)])

    def test_a_whole_document_is_replaced_only_over_the_text_that_was_read(self):
        path = "whole/a.md"
        self.draft(path)
        read = self.call("GET", f"/api/doc?path={path}")[1]["hash"]
        self.comment(path, "First paragraph here.")
        status, body = self.replace(path, "# New\n\nFirst new paragraph here.\n")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["moved_comments"][0]["quote"], "First new paragraph here.")
        status, body = self.call("POST", "/api/doc/replace", {"path": path, "content": "x", "base_hash": read})
        self.assertEqual(status, 409, body)
        self.assertEqual(self.text(path), "# New\n\nFirst new paragraph here.\n")
        versions = self.call("GET", f"/api/history?path={path}")[1]["versions"]
        self.assertEqual(self.call("GET", f"/api/version?path={path}&hash={versions[1]['hash']}")[1]["content"], DRAFT)
        self.assertEqual(self.replace(path, "# New\n")[0], 409)
        self.assertEqual(self.replace(path, " \n")[0], 400)
        self.assertEqual(self.call("POST", "/api/doc/replace", {"path": "whole/none.md", "content": "x", "base_hash": read})[0], 404)

    def test_replacing_an_open_document_reaches_its_session(self):
        path = "whole/open.md"
        self.draft(path)
        self.call("GET", f"/api/doc?collab=1&path={path}")
        self.assertEqual(self.replace(path, "# Other\n")[0], 200)
        self.assertEqual(self.call("GET", f"/api/doc?collab=1&path={path}")[1]["content"], "# Other\n")

    def test_search_and_the_deleted_list(self):
        for name, text in (("find/a.md", "one\nThe Needle here\n"), ("find/sub/b.md", "needle\n" + "x" * 300 + "needle\n"), ("other.md", "needle\n")):
            self.call("PUT", "/api/doc", {"path": name, "content": text})
        found = self.call("GET", "/api/search?q=nEEdle&folder=find")[1]
        self.assertEqual([(m["path"], m["line"]) for m in found["matches"]], [("find/a.md", 2), ("find/sub/b.md", 1), ("find/sub/b.md", 2)])
        self.assertLess(len(found["matches"][2]["snippet"]), 200)
        self.assertEqual((len(self.call("GET", "/api/search?q=needle&limit=2")[1]["matches"]), self.call("GET", "/api/search?q=needle&limit=2")[1]["more"]), (2, True))
        self.call("POST", "/api/delete", {"path": "other.md"})
        self.assertIn("other.md", [d["path"] for d in self.call("GET", "/api/deleted")[1]["documents"]])
        self.assertNotIn("other.md", [m["path"] for m in self.call("GET", "/api/search?q=needle")[1]["matches"]])
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "find"})[0], 409)
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "nowhere"})[0], 409)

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
                                 {"op": "replace", "anchor": "First paragraph here.\n\n", "text": ""},
                                 detach_comments=True)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["detached_comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertEqual(self.text("guard/optin.md"), DRAFT.replace("First paragraph here.\n\n", ""))


if __name__ == "__main__":
    unittest.main()
