"""The player's notes (backend/extensions/lessonnotes.py): folders, bounded names, and nothing outside the notes folder.

    .venv/bin/python -m unittest discover -s tests
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend" / "extensions"))
import lessonnotes as N  # noqa: E402


class Notes(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.notes = self.tmp / "notes"
        os.environ["LESSON_NOTES_DIR"] = str(self.notes)
        self.max_docs = N.MAX_DOCS

    def tearDown(self):
        N.MAX_DOCS = self.max_docs

    def test_names_take_folders_and_always_end_in_md(self):
        self.assertEqual(N.clean("Note 1"), "Note 1.md")
        self.assertEqual(N.clean("class/week 1/Note.md"), "class/week 1/Note.md")
        self.assertEqual(N.clean_dir("a/b"), "a/b")
        for bad in ["../x", "a//b", "a/../b", ".hidden", "a/.b", "", "x" * 61, "/".join(["d"] * 6)]:
            with self.assertRaises(ValueError, msg=bad):
                N.clean(bad)

    def test_write_in_a_subfolder_lists_and_reads(self):
        N.write("class/week 1/Plan", "# Plan\n")
        self.assertEqual(N.read("class/week 1/Plan.md"), "# Plan\n")
        self.assertEqual([d["name"] for d in N.listing()], ["class/week 1/Plan.md"])
        self.assertEqual(N.dirs(), ["class", "class/week 1"])

    def test_make_dir_and_remove_only_when_empty(self):
        self.assertEqual(N.make_dir("a/b"), "a/b")
        N.write("a/b/n", "x")
        with self.assertRaises(ValueError):
            N.remove_dir("a/b")
        N.delete("a/b/n")
        N.remove_dir("a/b")
        self.assertEqual(N.dirs(), ["a"])

    def test_rename_moves_between_folders_and_keeps_shared(self):
        N.write("n", "text")
        N.mark_shared("n")
        self.assertEqual(N.rename("n", "box/n"), "box/n.md")
        self.assertFalse((self.notes / "n.md").exists())
        self.assertTrue(N.listing()[0]["shared"])
        N.write("m", "x")
        with self.assertRaises(ValueError):
            N.rename("m", "box/n")

    def test_a_symlink_planted_in_the_folder_cannot_reach_outside(self):
        secret = self.tmp / "secret.md"
        secret.write_text("private")
        self.notes.mkdir()
        (self.notes / "link.md").symlink_to(secret)
        (self.notes / "dir").symlink_to(self.tmp, target_is_directory=True)
        with self.assertRaises(ValueError):
            N.read("link")
        with self.assertRaises(ValueError):
            N.write("dir/new", "x")
        self.assertFalse((self.tmp / "new.md").exists())
        self.assertEqual((N.listing(), N.dirs()), ([], []))

    def test_note_count_is_capped(self):
        N.MAX_DOCS = 2
        N.write("a/1", "x")
        N.write("b", "x")
        with self.assertRaises(ValueError):
            N.write("c", "x")
        N.write("b", "y")


if __name__ == "__main__":
    unittest.main()
