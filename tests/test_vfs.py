"""Storage-layer tests. Plain unittest, stdlib only:

    python3 -m unittest discover -s tests
"""
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from blobstore import BlobStore
from vfs import VFS


def live_paths(vfs):
    return sorted(d["path"] for d in vfs.tree())


class VFSTest(unittest.TestCase):
    def setUp(self):
        self.vfs = VFS(tempfile.mkdtemp())
        self.addCleanup(self.vfs.close)

    def test_has_document_is_about_live_documents_however_the_path_is_written(self):
        self.vfs.save("folder/a.md", "one")
        self.assertTrue(self.vfs.has_document("/folder//a.md"))
        self.assertFalse(self.vfs.has_document("folder"))
        self.vfs.delete("folder/a.md")
        self.assertFalse(self.vfs.has_document("folder/a.md"))

    def test_writing_to_a_deleted_path_brings_it_back(self):
        self.vfs.save("a.md", "one")
        self.vfs.delete("a.md")
        res = self.vfs.save("a.md", "two")
        self.assertTrue(res["revived"])
        self.assertEqual(live_paths(self.vfs), ["a.md"])
        self.assertEqual(self.vfs.tombstones(), [])
        self.assertEqual(self.vfs.read("a.md")["content"], "two")

    def test_rewriting_identical_content_over_a_deleted_path_revives_it(self):
        self.vfs.save("a.md", "same")
        self.vfs.delete("a.md")
        self.assertTrue(self.vfs.save("a.md", "same")["revived"])
        self.assertEqual(live_paths(self.vfs), ["a.md"])

    def test_removing_a_folder_leaves_a_lookalike_alone(self):
        # '_' is a LIKE wildcard; 'a_b' must not match 'axb'
        self.vfs.save("a_b/x.md", "1")
        self.vfs.save("axb/y.md", "2")
        self.vfs.mkdir("a_b")
        self.vfs.mkdir("axb")
        res = self.vfs.rmdir("a_b", recursive=True)
        self.assertEqual(res["deleted_docs"], ["a_b/x.md"])
        self.assertEqual(live_paths(self.vfs), ["axb/y.md"])
        self.assertIn("axb", self.vfs.folders())

    def test_removing_a_folder_that_is_not_there_says_so(self):
        for recursive in (False, True):
            with self.assertRaises(ValueError):
                self.vfs.rmdir("nowhere", recursive=recursive)

    def test_moving_a_folder_leaves_a_lookalike_alone(self):
        self.vfs.save("a%/x.md", "1")
        self.vfs.save("abc/y.md", "2")
        self.vfs.mkdir("a%")
        self.vfs.mkdir("abc")
        self.vfs.move("a%", "moved")
        self.assertEqual(live_paths(self.vfs), ["abc/y.md", "moved/x.md"])

    def test_move_refuses_to_overwrite(self):
        self.vfs.save("a.md", "a")
        self.vfs.save("b.md", "b")
        with self.assertRaises(ValueError):
            self.vfs.move("a.md", "b.md")
        self.assertEqual(live_paths(self.vfs), ["a.md", "b.md"])

    def test_move_refuses_a_tombstoned_destination(self):
        self.vfs.save("a.md", "a")
        self.vfs.save("b.md", "b")
        self.vfs.delete("b.md")
        with self.assertRaises(ValueError):
            self.vfs.move("a.md", "b.md")
        self.assertEqual(live_paths(self.vfs), ["a.md"])

    def test_move_of_nothing_is_an_error(self):
        with self.assertRaises(ValueError):
            self.vfs.move("ghost.md", "real.md")

    def test_a_folder_that_only_its_documents_make_moves_too(self):
        self.vfs.save("f/sub/x.md", "x")
        self.assertEqual(self.vfs.folders(), [])
        res = self.vfs.move("f", "g")
        self.assertTrue(res["folder"])
        self.assertEqual(live_paths(self.vfs), ["g/sub/x.md"])

    def test_a_folder_does_not_merge_into_one_that_only_its_documents_make(self):
        self.vfs.save("f/x.md", "x")
        self.vfs.save("g/y.md", "y")
        with self.assertRaises(ValueError):
            self.vfs.move("f", "g")
        self.assertEqual(live_paths(self.vfs), ["f/x.md", "g/y.md"])

    def test_kind_refuses_the_other_one(self):
        self.vfs.save("f/x.md", "x")
        with self.assertRaises(ValueError):
            self.vfs.move("f", "g", "document")
        with self.assertRaises(ValueError):
            self.vfs.move("f/x.md", "f/y.md", "folder")
        self.vfs.move("f/x.md", "f/y.md", "document")
        self.vfs.move("f", "g", "folder")
        self.assertEqual(live_paths(self.vfs), ["g/y.md"])

    def test_a_folder_cannot_move_into_itself(self):
        self.vfs.save("f/x.md", "1")
        self.vfs.mkdir("f")
        with self.assertRaises(ValueError):
            self.vfs.move("f", "f/inner")
        self.assertEqual(live_paths(self.vfs), ["f/x.md"])

    def test_a_refused_move_leaves_nothing_half_done(self):
        self.vfs.save("f/x.md", "1")
        self.vfs.save("g/x.md", "2")
        self.vfs.mkdir("f")
        self.vfs.mkdir("g")
        with self.assertRaises(ValueError):
            self.vfs.move("f", "g")
        self.assertEqual(live_paths(self.vfs), ["f/x.md", "g/x.md"])
        self.assertEqual(self.vfs.folders(), ["f", "g"])

    def test_concurrent_saves_do_not_corrupt_the_index(self):
        errors = []

        def writer(n):
            try:
                for i in range(25):
                    self.vfs.save(f"doc{n}.md", f"{n}:{i}")
            except Exception as exc:       # noqa: BLE001 - the test reports any failure
                errors.append(exc)

        threads = [threading.Thread(target=writer, args=(n,)) for n in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual(len(live_paths(self.vfs)), 6)

    def test_version_content_serves_only_this_documents_versions(self):
        self.vfs.save("a.md", "secret")
        other = self.vfs.save("b.md", "other")["hash"]
        self.assertIsNone(self.vfs.version_content("a.md", other))


class HistoryWordsTest(unittest.TestCase):
    def setUp(self):
        self.vfs = VFS(tempfile.mkdtemp())
        self.addCleanup(self.vfs.close)

    def age_versions(self, seconds):
        self.vfs.db.execute("UPDATE versions SET at = at - ?", (seconds,))   # saves within 30s share one version slot
        self.vfs.db.commit()

    def test_each_version_carries_its_word_count_newest_first(self):
        self.vfs.save("a.md", "# Title\n\none two three\n")
        self.age_versions(60)
        self.vfs.save("a.md", "one two\n\n\n")
        self.age_versions(60)
        self.vfs.save("a.md", "")
        versions = self.vfs.history_with_words("a.md")
        self.assertEqual([v["words"] for v in versions], [0, 2, 5])
        self.assertEqual([v["hash"] for v in versions], [v["hash"] for v in self.vfs.history("a.md")])

    def test_counts_are_remembered_and_a_missing_blob_has_none(self):
        digest = self.vfs.save("a.md", "alpha beta")["hash"]
        self.assertEqual(self.vfs.history_with_words("a.md")[0]["words"], 2)
        (self.vfs.blobs.dir / digest[:2] / digest).unlink()
        self.assertEqual(self.vfs.history_with_words("a.md")[0]["words"], 2, "remembered, not read again")
        fresh = VFS(self.vfs.root)
        self.addCleanup(fresh.close)
        self.assertIsNone(fresh.history_with_words("a.md")[0]["words"])

    def test_an_unknown_document_has_no_versions(self):
        self.assertEqual(self.vfs.history_with_words("nothing.md"), [])


class HeadingsTest(unittest.TestCase):
    def setUp(self):
        self.vfs = VFS(tempfile.mkdtemp())
        self.addCleanup(self.vfs.close)

    def headings(self):
        return {d["path"]: d.get("heading") for d in self.vfs.structure_with(headings=True)["documents"]}

    def test_a_markdown_document_carries_its_first_heading(self):
        self.vfs.save("a.md", "intro\n\n## The first one ##\n\n# Not this\n")
        self.vfs.save("fenced.md", "```sh\n# a comment\n```\n#tag\n#   \n  # Real C#\r\n")
        self.vfs.save("none.md", "just words\n")
        self.vfs.save("a.py", "# a comment\n")
        self.assertEqual(self.headings(), {"a.md": "The first one", "fenced.md": "Real C#", "none.md": None, "a.py": None})

    def test_it_follows_the_text_and_is_asked_for(self):
        self.vfs.save("a.md", "# Old\n")
        self.vfs.save("a.md", "# New\n")
        self.assertEqual(self.headings(), {"a.md": "New"})
        self.assertNotIn("heading", self.vfs.structure_with(words=True)["documents"][0])


class BlobStoreTest(unittest.TestCase):
    def test_a_digest_that_is_not_a_digest_never_becomes_a_path(self):
        store = BlobStore(tempfile.mkdtemp())
        for bad in ("../../etc/passwd", "abc", "g" * 64, ""):
            with self.assertRaises(ValueError):
                store.get(bad)

    def test_round_trip(self):
        store = BlobStore(tempfile.mkdtemp())
        self.assertEqual(store.get(store.put(b"hello")), b"hello")


if __name__ == "__main__":
    unittest.main()
