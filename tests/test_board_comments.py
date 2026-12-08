"""Comments anchored to an element of a board (/api/comments with board and element), against a real server.

    .venv/bin/python -m unittest discover -s tests -p 'test_board_comments.py'
"""
import json
import time
import unittest

from test_auth import Server, auth
from test_edit import _Sink


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class BoardCommentTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sink = _Sink()
        cls.server = Server(env_extra={"LISTEN_INJECT_URL": cls.sink.url})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def draw(self, doc, board="main"):
        status, body = self.call("POST", "/api/board/append", {"path": doc, "board": board, "ops": [
            {"op": "zone", "id": "dmz", "label": "DMZ"},
            {"op": "node", "id": "web", "label": "Web server", "sub": "nginx", "zone": "dmz"},
            {"op": "node", "id": "db", "label": "Database", "rank": 1},
            {"op": "link", "from": "web", "to": "db", "label": "queries"}]})
        self.assertEqual(status, 200, body)
        return body["seqs"]

    def ask(self, doc, element, text="what is this for?", board="main", **extra):
        return self.call("POST", "/api/comments", {"path": doc, "board": board, "element": element, "text": text,
                                                   "author": "jean", **extra})

    def told(self, needle):
        """The message the assistant was sent that holds needle; the sends are off the request, so it waits."""
        deadline = time.time() + 5
        while time.time() < deadline:
            found = next((m for m in list(self.sink.received) if needle in m), None)
            if found:
                return found
            time.sleep(0.05)
        self.fail(f"the assistant was never told {needle!r}")

    def on_board(self, doc, board="main", archived=0):
        status, body = self.call("GET", f"/api/comments?path={doc}&board={board}&archived={archived}")
        self.assertEqual(status, 200)
        return body["comments"]

    def test_a_comment_on_a_node_keeps_its_anchor_and_stays_off_the_documents_own_list(self):
        self.draw("post.md")
        status, body = self.ask("post.md", "db")
        self.assertEqual(status, 200, body)
        stored = self.on_board("post.md")
        self.assertEqual([(c["id"], c["anchor"]) for c in stored],
                         [(body["id"], {"board": "main", "element": "db", "kind": "node"})])
        self.assertEqual((stored[0]["quote"], stored[0]["line"]), (None, None))
        self.assertEqual(self.call("GET", "/api/comments?path=post.md")[1]["comments"], [])
        self.assertEqual(self.on_board("post.md", "other"), [])
        self.assertNotIn("post.md", self.call("GET", "/api/comments/counts")[1]["counts"])

    def test_a_link_is_asked_about_by_the_seq_that_drew_it_and_a_zone_by_its_id(self):
        seqs = self.draw("kinds.md")
        link = f"link:{seqs[-1]}"
        self.assertEqual(self.ask("kinds.md", link)[0], 200)
        self.assertEqual(self.ask("kinds.md", "dmz")[0], 200)
        self.assertEqual({c["anchor"]["kind"] for c in self.on_board("kinds.md")}, {"link", "zone"})

    def test_an_unknown_board_or_element_is_refused(self):
        self.draw("refuse.md")
        self.assertEqual(self.ask("refuse.md", "ghost")[0], 404)
        self.assertEqual(self.ask("refuse.md", "link:99")[0], 404)
        self.assertEqual(self.ask("refuse.md", "db", board="nowhere")[0], 404)
        self.assertEqual(self.ask("refuse.md", "db", board="bad/name")[0], 400)
        self.assertEqual(self.call("POST", "/api/comments", {"path": "refuse.md", "board": "main", "text": "x"})[0], 400)
        self.assertEqual(self.on_board("refuse.md"), [])

    def test_the_assistant_is_told_which_document_board_and_element_and_how_to_answer(self):
        self.draw("tell.md", board="flow")
        self.assertEqual(self.ask("tell.md", "web", "why is this exposed?", board="flow")[0], 200)
        message = self.told("why is this exposed?")
        self.assertIn('"tell.md"', message)
        self.assertIn('the board "flow"', message)
        self.assertIn('"web"', message)
        self.assertIn('labelled "Web server"', message)
        self.assertIn("> why is this exposed?", message)
        self.assertIn("/api/comments/reply", message)

    def test_a_reply_joins_the_thread_and_the_owners_reaches_the_assistant_with_the_element(self):
        self.draw("thread.md")
        _, body = self.ask("thread.md", "db")
        self.assertEqual(self.call("POST", "/api/comments/reply",
                                   {"path": "thread.md", "id": body["id"], "text": "It holds orders.", "author": "rodin"})[0], 200)
        self.assertEqual(self.call("POST", "/api/comments/reply",
                                   {"path": "thread.md", "id": body["id"], "text": "And users?", "author": "jean"})[0], 200)
        message = self.told("And users?")
        self.assertTrue(all("And users?" in m for m in self.sink.received if "It holds orders." in m), "the assistant's own reply was sent back to it")
        self.assertIn('on the board "main" of "thread.md"', message)
        self.assertIn('"db"', message)
        self.assertIn("> And users?", message)
        thread = self.on_board("thread.md")[0]["replies"]
        self.assertEqual([(r["author"], r["text"]) for r in thread], [("rodin", "It holds orders."), ("jean", "And users?")])

    def test_resolving_takes_a_comment_off_the_board_and_restoring_brings_it_back(self):
        self.draw("resolve.md")
        gone, kept = self.ask("resolve.md", "db")[1]["id"], self.ask("resolve.md", "web")[1]["id"]
        self.call("POST", "/api/comments/resolve", {"path": "resolve.md", "id": gone})
        self.assertEqual([c["id"] for c in self.on_board("resolve.md")], [kept])
        self.assertEqual([c["id"] for c in self.on_board("resolve.md", archived=1)], [gone])
        self.call("POST", "/api/comments/restore", {"path": "resolve.md", "id": gone})
        self.assertEqual({c["id"] for c in self.on_board("resolve.md")}, {gone, kept})

    def test_resolving_the_whole_document_leaves_the_board_threads(self):
        self.draw("bulk.md")
        asked = self.ask("bulk.md", "db")[1]["id"]
        self.call("POST", "/api/comments", {"path": "bulk.md", "text": "a doc note", "line": 1, "author": "rodin"})
        self.call("POST", "/api/comments/resolve", {"path": "bulk.md"})
        self.assertEqual(self.call("GET", "/api/comments?path=bulk.md")[1]["comments"], [])
        self.assertEqual([c["id"] for c in self.on_board("bulk.md")], [asked])

    def test_a_comment_survives_its_element_and_the_message_says_so(self):
        self.draw("undone.md")
        self.call("POST", "/api/board/append", {"path": "undone.md", "ops": [{"op": "node", "id": "tmp", "label": "Scratch"}]})
        _, body = self.ask("undone.md", "tmp")
        self.call("POST", "/api/board/undo", {"path": "undone.md"})
        self.call("POST", "/api/comments/reply", {"path": "undone.md", "id": body["id"], "text": "still there?", "author": "jean"})
        self.assertIn("no longer on the board", self.told("still there?"))
        self.assertEqual([c["id"] for c in self.on_board("undone.md")], [body["id"]])


if __name__ == "__main__":
    unittest.main()
