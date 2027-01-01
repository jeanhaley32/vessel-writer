"""A state file that cannot be read is put aside, never written over (backend/extensions/statefile.py)."""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from extensions import statefile


class UnreadableTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        for patch in (mock.patch.object(statefile, "STATE_DIR", self.folder), mock.patch.object(statefile, "_untouchable", set())):
            patch.start()
            self.addCleanup(patch.stop)

    def files(self):
        return {p.name.split("-")[0]: p.read_bytes() for p in self.folder.iterdir()}

    def test_what_it_held_is_kept_beside_what_comes_after(self):
        for broken in (b'{"by_path": {"a.md": [1, 2', b"", b'{"x": "\xff"}'):
            with self.subTest(broken), self.assertLogs(statefile.log, "ERROR"):
                (self.folder / "comments.json").write_bytes(broken)
                self.assertEqual(statefile.load("comments", {}), {})
                statefile.save("comments", {"new": 1})
                self.assertEqual(self.files(), {"comments.json": b'{"new": 1}', "comments.unreadable": broken})
                self.assertEqual(statefile.load("comments", {}), {"new": 1})
            for p in self.folder.iterdir():
                p.unlink()

    def test_a_second_one_does_not_replace_the_first(self):
        for _ in range(2):
            (self.folder / "a.json").write_text("{")
            with self.assertLogs(statefile.log, "ERROR"):
                statefile.load("a", None)
        self.assertEqual(len(list(self.folder.iterdir())), 2)

    def test_one_that_cannot_be_put_aside_is_not_written_over(self):
        (self.folder / "a.json").write_text("{half")
        with mock.patch.object(os, "rename", side_effect=PermissionError), self.assertLogs(statefile.log, "ERROR"):
            self.assertEqual(statefile.load("a", 0), 0)
        statefile.save("a", 1)
        self.assertEqual((self.folder / "a.json").read_text(), "{half")

    def test_one_that_is_not_there_is_no_error(self):
        with self.assertNoLogs(statefile.log, "WARNING"):
            self.assertEqual(statefile.load("none", 7), 7)


if __name__ == "__main__":
    unittest.main()
