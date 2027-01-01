"""A backup freezes the store between two changes, never inside one (backend/snapshotlock.py), against a real server."""
import fcntl
import json
import os
import sqlite3
import sys
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_auth import Server, auth


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class SnapshotLockTest(unittest.TestCase):
    def setUp(self):
        self.server = Server()
        self.addCleanup(self.server.stop)
        self.put("A.md", "one\n")
        self.lock = Path(self.server.tmp, "state/snapshot.lock")

    def put(self, path, content):
        return self.server.request("PUT", "/api/doc", {"path": path, "content": content})[0]

    def hold(self, patience=5):
        """The lock as a backup takes it."""
        fd = os.open(self.lock, os.O_RDWR)
        until = time.monotonic() + patience
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return fd
            except BlockingIOError:
                self.assertLess(time.monotonic(), until, "the server never let go of the lock")
                time.sleep(0.002)

    def test_a_change_waits_for_the_snapshot_and_reading_does_not(self):
        held, done = self.hold(), []
        writer = threading.Thread(target=lambda: done.append(self.put("A.md", "two\n")))
        writer.start()
        time.sleep(0.5)
        status, body, _ = self.server.request("GET", "/api/doc?path=A.md")
        self.assertEqual((done, status, json.loads(body)["content"]), ([], 200, "one\n"))
        os.close(held)
        writer.join(5)
        self.assertEqual(done, [200])
        self.assertEqual(json.loads(self.server.request("GET", "/api/doc?path=A.md")[1])["content"], "two\n")

    def test_an_open_stream_does_not_keep_the_backup_waiting(self):
        import urllib.request
        with urllib.request.urlopen(self.server.base + "/api/comments/stream", timeout=5):
            os.close(self.hold(1))

    def test_a_request_that_fails_lets_go(self):
        self.assertEqual(self.server.request("POST", "/api/move", {"old": "none.md", "new": "x.md"})[0], 409)
        os.close(self.hold(1))

    def test_a_document_and_its_comments_are_frozen_under_the_same_name(self):
        self.assertEqual(self.server.request("POST", "/api/comments", {"path": "A.md", "text": "hm", "quote": "one"})[0], 200)
        names, over, seen = ["A.md", "B.md"], threading.Event(), set()

        def mover():
            while not over.is_set():
                self.assertEqual(self.server.request("POST", "/api/move", {"old": names[0], "new": names[1]})[0], 200)
                names.reverse()
        thread = threading.Thread(target=mover)
        thread.start()
        try:
            for _ in range(60):
                held = self.hold()
                index = sqlite3.connect(f"file:{self.server.tmp}/root/index.sqlite?mode=ro", uri=True)
                document = [p for (p,) in index.execute("SELECT path FROM documents WHERE deleted_at IS NULL")]
                index.close()
                by_path = json.loads(Path(self.server.tmp, "state/comments.json").read_text())["by_path"]
                manifest = list(json.loads(Path(self.server.tmp, "root/manifest.json").read_text()))
                os.close(held)
                self.assertEqual((document, manifest), ([p for p, threads in by_path.items() if threads],) * 2)
                seen.add(document[0])
                time.sleep(0.01)
        finally:
            over.set()
            thread.join(10)
        self.assertEqual(seen, {"A.md", "B.md"})      # it did move meanwhile


if __name__ == "__main__":
    unittest.main()
