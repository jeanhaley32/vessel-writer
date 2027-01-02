"""What was deleted: listed, brought back, and taken away only when its time is up. Against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_deleted.py'
"""
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

from test_auth import REPO, auth
from test_sessions import Writer


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class DeletedTest(Writer):
    def gone(self, query=""):
        return [d["path"] for d in self.call("GET", "/api/deleted" + query)[1]["documents"]]

    def age(self, path, days):
        with sqlite3.connect(f"{self.server.tmp}/root/index.sqlite", timeout=5) as db:
            db.execute("UPDATE documents SET deleted_at=? WHERE path=?", (time.time() - days * 86400, path))

    def test_they_are_listed_with_how_long_they_are_kept_and_come_back(self):
        for path in ("a.md", "f/b.md"):
            self.put(path, "text of " + path)
            self.call("POST", "/api/delete", {"path": path})
        self.assertEqual(self.call("GET", "/api/deleted")[1]["keep_days"], 30)
        self.assertEqual(self.gone(), ["f/b.md", "a.md"])
        self.assertEqual(self.call("POST", "/api/undelete", {"path": "a.md"})[0], 200)
        self.assertEqual((self.gone(), self.text("a.md")), (["f/b.md"], "text of a.md"))

    def test_the_clean_up_takes_what_is_over_thirty_days_old(self):
        for path, days in (("old.md", 31), ("new.md", 29)):
            self.put(path, path)
            self.call("POST", "/api/delete", {"path": path})
            self.age(path, days)
        self.assertEqual(self.call("POST", "/api/reap")[1]["purged"], ["old.md"])
        self.assertEqual(self.gone(), ["new.md"])

    def test_what_was_in_a_hidden_folder_is_named_only_when_asked_for(self):
        self.put("secret/a.md", "x")
        self.call("POST", "/api/delete", {"path": "secret/a.md"})
        status, body = self.call("POST", "/api/hidden", {"folders": ["secret"]})
        self.assertEqual(status, 200, body)
        self.assertEqual((self.gone(), self.gone("?all=1")), ([], ["secret/a.md"]))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class BroughtBackTest(unittest.TestCase):
    def test_what_is_brought_back_while_the_clean_up_runs_stays(self):
        tmp = tempfile.mkdtemp()
        env = {**os.environ, "WRITER_ROOT": tmp + "/root", "WRITER_STATE_DIR": tmp + "/state", "WRITER_CLIENTLOG": tmp + "/c.log"}
        code = f"""
import sys, time
sys.path.insert(0, {str(REPO / "backend")!r})
import app
for name in ("back.md", "again.md", "gone.md"):
    app.vfs.save(name, name)
    app.vfs.delete(name)
listed = {{t["path"]: t["deleted_at"] for t in app.vfs.tombstones()}}
app.vfs.undelete("back.md")
app.vfs.undelete("again.md"); time.sleep(0.01); app.vfs.delete("again.md")
print([path for path, at in sorted(listed.items()) if app._purge_if_still_deleted(path, at)])
print([app.vfs.read(p)["content"] for p in ("back.md", "again.md")], app.vfs.read("gone.md"))
"""
        out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(out.stdout.splitlines(), ["['gone.md']", "['back.md', 'again.md'] None"])


if __name__ == "__main__":
    unittest.main()
