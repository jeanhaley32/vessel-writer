"""When a live editing session ends: its document went, or its place is wanted. Against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_sessions.py'
"""
import base64
import json
import os
import secrets
import subprocess
import sys
import tempfile
import unittest
import urllib.request
from urllib.parse import urlencode

from test_auth import REPO, Server, auth

try:
    from pycrdt import Doc, Text
except ImportError:
    Doc = Text = None


class Writer(unittest.TestCase):
    ENV: dict = {}

    def setUp(self):
        self.server = Server(signed_in="WRITER_GUEST" in self.ENV,
                             env_extra={"LISTEN_INJECT_URL": "http://127.0.0.1:9/never", **self.ENV})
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
        url = f"{self.server.base}/api/ysync?" + urlencode({"path": path, "v": 2})
        stream = urllib.request.urlopen(urllib.request.Request(url, headers=self.server.headers), timeout=5)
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
class FullTest(Writer):
    """As many documents have been opened as there may be sessions."""

    MOST = 200
    TEXT = "The first paragraph.\n\nThe last paragraph."
    ENV = {"WRITER_AUTOSAVE_SECONDS": "3600"}      # a session whose text is not stored has to stay that way here

    def setUp(self):
        super().setUp()
        for i in range(self.MOST):
            self.put(f"d{i}.md", self.TEXT)
            self.open(f"d{i}.md")
        self.put("more.md", "one more")

    def try_to_open(self, path):
        return self.call("GET", "/api/doc?" + urlencode({"path": path, "collab": 1}))[0]

    def tab_left_longest_ago(self):
        """A tab on d0, whose session is then the one to drop: every other has been used since."""
        tab = Tab(self, "d0.md")
        for i in range(1, self.MOST):
            self.open(f"d{i}.md")
        return tab

    def test_the_session_used_longest_ago_makes_room(self):
        self.open("d0.md")
        self.assertEqual(self.try_to_open("more.md"), 200)
        self.assertEqual([self.live(p) for p in ("d0.md", "d1.md", "d2.md", "more.md")], [True, False, True, True])

    def test_a_session_that_holds_something_stays(self):
        self.watch("d0.md")      # a tab is listening
        tab = Tab(self, "d1.md")      # typing that reached the session and has not been saved
        tab.post(tab.type(" typed"))
        tab = Tab(self, "d2.md")      # an update waiting for one that has not arrived
        tab.type(" lost")
        tab.post(tab.type(" later"))
        self.assertEqual(self.try_to_open("more.md"), 200)
        self.assertEqual([self.live(f"d{i}.md") for i in range(4)], [True, True, True, False])

    def test_it_is_still_full_when_every_session_holds_something(self):
        for i in range(self.MOST):
            tab = Tab(self, f"d{i}.md")
            tab.post(tab.type("!"))
        self.assertEqual(self.try_to_open("more.md"), 429)
        self.assertTrue(all(self.live(f"d{i}.md") for i in range(self.MOST)))

    def test_a_tab_that_comes_back_to_a_dropped_session_loses_nothing(self):
        tab = self.tab_left_longest_ago()
        self.assertEqual(self.try_to_open("more.md"), 200)
        self.assertFalse(self.live("d0.md"))
        tab.type(" typed while away")
        changed = self.TEXT.replace("first", "opening")
        self.put("d0.md", changed, external=True)
        status, body = self.call("PUT", "/api/doc", {"path": "d0.md", "content": tab.content, "collab": True, "session": tab.session})
        self.assertEqual(status, 409, body)      # so the tab hands its text over as a write against what it had
        self.put("d0.md", tab.content, external=True, base=self.TEXT)
        self.assertEqual(self.text("d0.md"), changed + " typed while away")

    def test_and_so_when_its_session_has_been_opened_again(self):
        tab = self.tab_left_longest_ago()
        self.assertEqual(self.try_to_open("more.md"), 200)
        self.assertFalse(self.live("d0.md"))
        tab.type(" typed while away")
        again = Tab(self, "d0.md")
        again.text.insert(0, "From another tab.\n\n")
        again.post(again.doc.get_update())
        self.assertEqual(tab.post(tab.type("."))[0], 409)      # an update is not taken for the new session
        self.put("d0.md", tab.content, external=True, base=self.TEXT)
        self.assertEqual(self.open("d0.md")["content"], "From another tab.\n\n" + self.TEXT + " typed while away.")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class HeldSessionTest(unittest.TestCase):
    def test_a_session_being_written_to_stays_and_so_does_one_whose_stored_text_cannot_be_read(self):
        tmp = tempfile.mkdtemp()
        env = {**os.environ, "WRITER_ROOT": tmp + "/root", "WRITER_STATE_DIR": tmp + "/state", "WRITER_CLIENTLOG": tmp + "/c.log"}
        code = f"""
import asyncio, sys
sys.path.insert(0, {str(REPO / "backend")!r})
import app
app.MAX_SESSIONS = 2
for name in ("held.md", "gone.md", "idle.md", "new.md"):
    app.vfs.save(name, name)

async def main():
    held = app._session("held.md", "held.md")
    app._session("gone.md", "gone.md")
    digest = app.vfs.read("gone.md")["hash"]
    (app.vfs.blobs.dir / digest[:2] / digest).unlink()
    async with held["lock"]:
        try:
            app._session("idle.md", "idle.md")
        except app.HTTPException as e:
            print(e.status_code, sorted(app._ysessions))
    app._session("idle.md", "idle.md")
    print(sorted(app._ysessions))

asyncio.run(main())
"""
        out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(out.stdout.splitlines(), ["429 ['gone.md', 'held.md']", "['gone.md', 'idle.md']"])


class Tab:
    """A Yjs copy of a live session, as the page's editor holds it."""

    def __init__(self, case, path):
        opened = case.open(path)
        self.case, self.path, self.session = case, path, opened["ysession"]
        self.doc = Doc(client_id=secrets.randbits(30) + 1)
        self.doc.apply_update(base64.b64decode(opened["yseed"]))
        self.text = self.doc.get("content", type=Text)

    @property
    def content(self):
        return str(self.text)

    def type(self, keys):
        """The update for typing `keys` at the end, without sending it."""
        before = self.doc.get_state()
        self.text.insert(len(self.content.encode()), keys)
        return self.doc.get_update(before)

    def post(self, update):
        return self.case.call("POST", "/api/yupdate", {"path": self.path, "v": 2, "session": self.session,
                                                       "update": base64.b64encode(update).decode()})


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
