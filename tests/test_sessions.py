"""When a live editing session ends: its document went, or its place is wanted. Against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_sessions.py'
"""
import json
import os
import unittest
import urllib.request
from urllib.parse import urlencode

from test_auth import Server, auth


class Writer(unittest.TestCase):
    ENV: dict = {}

    def setUp(self):
        self.server = Server(env_extra={"LISTEN_INJECT_URL": "http://127.0.0.1:9/never", **self.ENV})
        self.addCleanup(self.server.stop)

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def put(self, path, content, **more):
        status, body = self.call("PUT", "/api/doc", {"path": path, "content": content, **more})
        self.assertEqual(status, 200, body)
        return body

    def open(self, path):
        """What a tab does: join the live session."""
        status, body = self.call("GET", "/api/doc?" + urlencode({"path": path, "collab": 1}))
        self.assertEqual(status, 200, body)
        return body

    def watch(self, path):
        """The sync stream of a tab, as a function giving the next thing it is told about its session."""
        stream = urllib.request.urlopen(f"{self.server.base}/api/ysync?" + urlencode({"path": path, "v": 2}), timeout=5)
        self.addCleanup(stream.close)

        def told():
            for raw in stream:
                if raw.startswith(b"data: s:"):
                    return raw.decode().strip()[len("data: s:"):]

        told()      # the session it joined
        return told

    def live(self, path):
        return self.call("GET", "/api/ystate?" + urlencode({"path": path}))[1]["live"]

    def text(self, path):
        status, body = self.call("GET", "/api/doc?" + urlencode({"path": path}))
        return body["content"] if status == 200 else None


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GoneDocumentTest(Writer):
    def test_deleting_a_folder_ends_the_sessions_of_its_documents_and_tells_their_tabs(self):
        tabs = {}
        for path in ("f/a.md", "f/deep/b.md", "other.md"):
            self.put(path, "text")
            self.open(path)
            tabs[path] = self.watch(path)
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "f", "recursive": True})[0], 200)
        self.assertEqual((tabs["f/a.md"](), tabs["f/deep/b.md"]()), ("ended", "ended"))
        self.assertEqual([self.live(p) for p in tabs], [False, False, True])
        self.put("f/a.md", "new", create=True)
        self.assertEqual(self.text("f/a.md"), "new")

    def test_a_tab_of_a_deleted_folder_saves_over_it_only_with_what_it_typed(self):
        self.put("f/a.md", "kept")
        session = self.open("f/a.md")["ysession"]
        self.call("POST", "/api/rmdir", {"path": "f", "recursive": True})
        status, body = self.call("PUT", "/api/doc", {"path": "f/a.md", "content": "kept", "collab": True, "session": session})
        self.assertEqual(status, 409, body)      # not a save that brings it back
        self.assertEqual(self.call("GET", "/api/structure")[1]["documents"], [])
        self.put("f/a.md", "kept, and typed", external=True, base="kept")      # what a tab with unsaved typing then sends
        self.assertEqual(self.text("f/a.md"), "kept, and typed")

    def test_a_purge_ends_a_session_reopened_on_the_deleted_document(self):
        self.put("f/old.md", "purged text")
        self.call("POST", "/api/delete", {"path": "f/old.md"})
        self.open("f/old.md")       # the classic page opens a document again when its session ends
        told = self.watch("f/old.md")
        self.assertEqual(self.call("POST", "/api/reap?grace_days=0")[0], 200)
        self.assertEqual(told(), "ended")
        self.put("g.md", "my real document")
        self.call("POST", "/api/mkdir", {"path": "f"})
        self.assertEqual(self.call("POST", "/api/move", {"old": "g.md", "new": "f/old.md"})[0], 200)
        self.assertEqual(self.open("f/old.md")["content"], "my real document")

    def test_a_new_document_can_take_a_deleted_name_that_a_tab_has_reopened(self):
        self.put("a.md", "old")
        self.call("POST", "/api/delete", {"path": "a.md"})
        self.open("a.md")
        told = self.watch("a.md")
        self.put("a.md", "new", create=True)
        self.assertEqual(told(), "ended")
        self.assertEqual(self.open("a.md")["content"], "new")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestPurgeTest(Writer):
    ENV = {"WRITER_GUEST": "1", "GUEST_QUOTA_MB": "0.002", "GUEST_UNDO_WINDOW_S": "0"}

    def test_what_a_guest_instance_purges_by_itself_ends_its_session(self):
        self.put("big.md", os.urandom(600).hex())      # past the quarter of the quota that deleted text may hold
        self.put("small.md", "x")
        self.call("POST", "/api/delete", {"path": "small.md"})
        self.open("small.md")
        told = self.watch("small.md")
        self.assertEqual(self.call("POST", "/api/delete", {"path": "big.md"})[0], 200)
        self.assertEqual(self.call("GET", "/api/deleted")[1]["documents"], [])
        self.assertEqual(told(), "ended")


if __name__ == "__main__":
    unittest.main()
