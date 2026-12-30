"""Half of a character, which a string cut through an emoji ends in, cannot be written as UTF-8: none is stored, and
what was stored with one is still served.

    .venv/bin/python -m unittest discover -s tests -p 'test_broken_text.py'
"""
import json
import unittest
import urllib.request

from test_auth import Server, auth

HIGH, LOW = "\ud83d", "\ude00"      # the two halves of one emoji
TEXT = "a" * 9 + "\U0001F600 and more"
CUT = "a" * 9 + HIGH                # TEXT as a page's slice leaves it


class Case(unittest.TestCase):
    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        self.assertEqual(status, 200, f"{method} {path}: {raw}")
        return json.loads(raw)

    def comments(self, path):
        return self.call("GET", f"/api/comments?path={path}")["comments"]


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class SentTest(Case):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def test_a_quote_cut_through_a_character_is_kept_and_still_anchors(self):
        self.call("PUT", "/api/doc", {"path": "cut.md", "content": TEXT})
        self.call("POST", "/api/comments", {"path": "cut.md", "quote": CUT, "line": 1, "text": "note", "author": "rodin"})
        self.call("POST", "/api/comments", {"path": "cut.md", "quote": LOW + " and", "text": "note", "author": "rodin"})
        self.assertEqual([c["quote"] for c in self.comments("cut.md")], ["a" * 9, " and"])
        self.assertEqual(self.call("GET", "/api/comments/orphans?path=cut.md")["comments"], [])

    def test_a_half_in_other_text_becomes_a_replacement_character(self):
        made = self.call("POST", "/api/comments", {"path": "o.md", "line": 1, "text": f"x {LOW} y", "kind": HIGH,
                                                   "author": "rodin"})
        self.call("POST", "/api/comments/reply", {"path": "o.md", "id": made["id"], "text": f"r {HIGH}", "author": "rodin"})
        [comment] = self.comments("o.md")
        self.assertEqual((comment["text"], comment["kind"], comment["replies"][0]["text"]), ("x \ufffd y", "\ufffd", "r \ufffd"))

    def test_a_workspace_a_board_and_a_document(self):
        self.call("POST", "/api/workspaces", {"name": f"w {HIGH}"})
        self.assertIn("w \ufffd", [w["name"] for w in self.call("GET", "/api/workspaces")["workspaces"]])
        self.call("POST", "/api/books", {"folder": "book", "title": f"t {HIGH}"})
        self.assertEqual(self.call("GET", "/api/books")["books"]["book"]["title"], "t \ufffd")
        self.call("POST", "/api/board/append", {"path": "d.md", "ops": [{"op": "node", "id": "n", "label": f"n {HIGH}"}]})
        self.assertEqual(self.call("GET", "/api/board?path=d.md")["ops"][0]["label"], "n \ufffd")
        self.call("PUT", "/api/doc", {"path": "d.md", "content": f"c {HIGH}", "title": f"t {HIGH}"})
        doc = self.call("GET", "/api/doc?path=d.md")
        self.assertEqual((doc["content"], doc["title"]), ("c \ufffd", "t \ufffd"))

    def test_halves_sent_as_bytes_rather_than_escaped(self):
        body = b'{"name": "raw \xed\xa0\xbd"}'
        request = urllib.request.Request(self.server.base + "/api/workspaces", data=body,
                                         headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request) as response:
            self.assertEqual(json.load(response)["name"], "raw \ufffd")

    def test_a_whole_character_sent_in_two_escapes_is_left_alone(self):
        self.call("PUT", "/api/doc", {"path": "whole.md", "content": HIGH + LOW})
        self.assertEqual(self.call("GET", "/api/doc?path=whole.md")["content"], "\U0001F600")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class StoredTest(Case):
    def setUp(self):
        comment = {"id": "abc", "path": "e.md", "author": "rodin", "text": f"note {HIGH}", "quote": CUT, "line": 1,
                   "kind": "note", "at": 1.0, "replies": [{"id": "r", "author": "jean", "text": LOW, "at": 2.0}]}
        workspace = {"id": "w1", "name": f"w {HIGH}", "label": "ws:w", "items": [], "open": None}
        self.server = Server(state={"comments": {"by_path": {"e.md": [comment]}, "meta": {"e.md": {"summary": HIGH}}},
                                    "workspaces": {"workspaces": [workspace]}})
        self.addCleanup(self.server.stop)
        self.call("PUT", "/api/doc", {"path": "e.md", "content": TEXT})

    def test_what_was_stored_is_served_and_the_comment_still_anchors(self):
        listed = self.call("GET", "/api/comments?path=e.md")
        [comment] = listed["comments"]
        self.assertEqual((comment["quote"], comment["text"], comment["replies"][0]["text"], listed["meta"]["summary"]),
                         ("a" * 9, "note \ufffd", "\ufffd", "\ufffd"))
        self.assertEqual(self.call("GET", "/api/comments/orphans")["comments"], [])
        self.assertEqual(self.call("GET", "/api/workspaces")["workspaces"][0]["name"], "w \ufffd")


if __name__ == "__main__":
    unittest.main()
