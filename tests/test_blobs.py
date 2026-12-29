"""Damaged blobs: that they are errors and not empty documents, what still works around one, and that a new blob is on
disk before it is named.

    .venv/bin/python -m unittest discover -s tests -p 'test_blobs.py'
"""
import base64
import gzip
import hashlib
import http.server
import io
import json
import os
import sqlite3
import stat
import tempfile
import threading
import unittest
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock

from test_auth import Server, auth

import blobstore
from blobstore import BlobDamaged, BlobStore

try:
    from pycrdt import Doc, Text
except ImportError:
    Doc = Text = None

TEXT = b"important text, long enough to be worth compressing " * 20


def file_of(root, content):
    digest = hashlib.sha256(content).hexdigest()
    return Path(root) / "blobs" / digest[:2] / digest


DAMAGE = {
    "emptied": lambda p: p.write_bytes(b""),
    "cut short": lambda p: p.write_bytes(p.read_bytes()[:20]),
    "a byte changed": lambda p: p.write_bytes(p.read_bytes()[:12] + b"\x00\xff" + p.read_bytes()[14:]),
    "other content": lambda p: p.write_bytes(gzip.compress(b"something else")),
    "gone": lambda p: p.unlink(),
}


class BlobStoreTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.store = BlobStore(self.root)

    def test_a_damaged_blob_is_an_error_and_saving_its_content_again_repairs_it(self):
        digest = self.store.put(TEXT)
        for name, damage in DAMAGE.items():
            damage(file_of(self.root, TEXT))
            with self.assertRaises(BlobDamaged, msg=name):
                self.store.get(digest)
            self.assertEqual(self.store.put(TEXT), digest)
            self.assertEqual(self.store.get(digest), TEXT, name)

    def test_blobs_stored_uncompressed_are_still_read_and_left_as_they_are(self):
        for content in (b"", b"plain", b"\x1f\x8b starts as gzip does"):
            path = file_of(self.root, content)
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(content)
            self.assertEqual(self.store.get(self.store.put(content)), content)
            self.assertEqual(path.read_bytes(), content)

    def test_the_file_is_synced_before_it_is_named_and_its_folder_after(self):
        done = []
        real_sync, real_replace = os.fsync, os.replace

        def sync(fd):
            done.append("folder" if stat.S_ISDIR(os.fstat(fd).st_mode) else "file")
            real_sync(fd)

        def replace(old, new):
            done.append("named")
            real_replace(old, new)

        with mock.patch.object(blobstore.os, "fsync", sync), mock.patch.object(blobstore.os, "replace", replace):
            self.store.put(TEXT)
            self.assertEqual(done, ["file", "named", "folder", "folder"])      # its folder is new, so the one above too
            done.clear()
            self.store.put(TEXT)
            self.assertEqual(done, [])


class Sink(http.server.BaseHTTPRequestHandler):
    """Where active listening sends."""
    heard: list = []

    def do_POST(self):
        self.heard.append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))["text"])
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args):
        pass


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class DamagedDocumentTest(unittest.TestCase):
    def setUp(self):
        Sink.heard = []
        sink = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Sink)
        threading.Thread(target=sink.serve_forever, daemon=True).start()
        self.addCleanup(sink.server_close)
        self.addCleanup(sink.shutdown)
        self.server = Server(env_extra={"LISTEN_INJECT_URL": f"http://127.0.0.1:{sink.server_port}/webhook/inject",
                                        "LISTEN_SETTLE_S": "30", "LISTEN_MIN_INTERVAL_S": "0"})
        self.addCleanup(self.server.stop)
        self.root = Path(self.server.tmp) / "root"

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def ok(self, method, path, body=None):
        status, answer = self.call(method, path, body)
        self.assertEqual(status, 200, (path, answer))
        return answer

    def put(self, path, content, **more):
        return self.ok("PUT", "/api/doc", {"path": path, "content": content, **more})

    def damaged(self, path="f/bad.md", text="needle in the damaged one\n"):
        """A document whose stored text has been emptied, beside one that is whole."""
        self.put("f/good.md", "needle in the good one\n")
        self.put(path, text)
        file_of(self.root, text.encode()).write_bytes(b"")
        return text

    def stored(self):
        return json.loads((self.root / "manifest.json").read_text())

    def test_it_does_not_open_as_an_empty_document(self):
        self.damaged()
        for query in ("path=f/bad.md", "path=f/bad.md&collab=true"):
            status, body = self.call("GET", "/api/doc?" + query)
            self.assertEqual(status, 500, body)
            self.assertIn("damaged", body["detail"])
            self.assertNotIn("content", body)
        self.assertFalse(self.ok("GET", "/api/ystate?path=f/bad.md")["live"])

    def test_nothing_is_written_over_it_by_what_would_have_to_read_it(self):
        text = self.damaged()
        before = self.stored()
        digest = hashlib.sha256(text.encode()).hexdigest()
        for method, route, body in (
                ("PUT", "/api/doc", {"path": "f/bad.md", "content": ""}),
                ("PUT", "/api/doc", {"path": "f/bad.md", "content": "new"}),
                ("PUT", "/api/doc", {"path": "f/bad.md", "content": "new", "external": True, "base": "old"}),
                ("POST", "/api/doc/edit", {"path": "f/bad.md", "ops": [{"op": "append", "text": "more"}]}),
                ("POST", "/api/doc/replace", {"path": "f/bad.md", "content": "new", "base_hash": digest})):
            status, answer = self.call(method, route, body)
            self.assertEqual(status, 500, (route, body, answer))
        self.assertEqual(self.stored(), before)

    def test_the_rest_of_the_writer_goes_on_around_it(self):
        self.damaged()
        listed = {d["path"]: d for d in self.ok("GET", "/api/structure?words=1&headings=1")["documents"]}
        self.assertEqual((listed["f/good.md"]["words"], listed["f/bad.md"]["words"]), (5, None))
        found = self.ok("GET", "/api/search?q=needle")
        self.assertEqual(([m["path"] for m in found["matches"]], found["unreadable"]), (["f/good.md"], ["f/bad.md"]))
        self.assertEqual([v["words"] for v in self.ok("GET", "/api/history?path=f/bad.md")["versions"]], [None])
        for query in ("folder=f", "all=1"):
            with urllib.request.urlopen(f"{self.server.base}/api/export?{query}") as response:
                archive = zipfile.ZipFile(io.BytesIO(response.read()))
            names = {name.rsplit("/", 1)[-1]: name for name in archive.namelist()}
            self.assertEqual(sorted(names), ["NOT EXPORTED.txt", "good.md"], query)
            self.assertIn("f/bad.md", archive.read(names["NOT EXPORTED.txt"]).decode())
            self.assertEqual(archive.read(names["good.md"]), b"needle in the good one\n")
        self.assertEqual(self.call("GET", "/api/export?path=f/bad.md")[0], 500)
        self.put("old.md", "x")
        self.put("points.md", "[[old]]")
        self.ok("POST", "/api/move", {"old": "old.md", "new": "new.md", "kind": "document"})
        links = self.ok("GET", "/api/move/links?old=old.md&new=new.md&kind=document")
        self.assertEqual([d["path"] for d in links["documents"]], ["points.md"])
        self.ok("POST", "/api/move", {"old": "f/bad.md", "new": "f/moved.md"})
        self.ok("POST", "/api/delete", {"path": "f/moved.md"})

    def test_an_earlier_version_can_be_restored_over_it(self):
        self.put("a.md", "the first text")
        first = self.ok("GET", "/api/doc?path=a.md")["hash"]
        self.put("other.md", "x")
        self.ok("POST", "/api/delete", {"path": "other.md"})
        db = sqlite3.connect(self.root / "index.sqlite")
        db.execute("UPDATE versions SET at = at - 60")      # a version slot of its own
        db.commit()
        db.close()
        self.put("a.md", "the second text")
        file_of(self.root, b"the second text").write_bytes(b"")
        self.assertEqual(self.call("GET", "/api/doc?path=a.md")[0], 500)
        self.ok("POST", f"/api/restore?path=a.md&hash={first}")
        self.assertEqual(self.ok("GET", "/api/doc?path=a.md")["content"], "the first text")

    def test_a_live_session_that_holds_the_text_still_saves_it(self):
        self.put("a.md", "quoted words here")
        opened = self.ok("GET", "/api/doc?path=a.md&collab=true")
        self.ok("POST", "/api/comments", {"path": "a.md", "text": "a note", "quote": "quoted words"})
        tab = Doc(client_id=4242)
        tab.apply_update(base64.b64decode(opened["yseed"]))
        text = tab.get("content", type=Text)
        before = tab.get_state()
        text.insert(len(str(text)), ", and more")
        self.ok("POST", "/api/yupdate", {"path": "a.md", "v": 2, "update": base64.b64encode(tab.get_update(before)).decode()})
        file_of(self.root, b"quoted words here").write_bytes(b"")
        self.put("a.md", str(text), collab=True, session=opened["ysession"])
        self.assertEqual(self.ok("GET", "/api/doc?path=a.md")["content"], "quoted words here, and more")

    def test_listening_does_not_report_it_as_emptied(self):
        self.ok("PUT", "/api/listening", {"listening": True})
        self.put("a.md", "a paragraph the owner wrote")
        self.ok("POST", "/api/listening/send")
        Sink.heard.clear()
        self.put("a.md", "a paragraph the owner wrote\nand another")
        file_of(self.root, b"a paragraph the owner wrote\nand another").write_bytes(b"")
        self.put("b.md", "another document")
        self.ok("POST", "/api/listening/send")
        self.assertEqual(len(Sink.heard), 1)
        self.assertIn("another document", Sink.heard[0])
        self.assertNotIn("a.md", Sink.heard[0])


if __name__ == "__main__":
    unittest.main()
