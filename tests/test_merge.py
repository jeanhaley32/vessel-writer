"""Whole-document writes into a live session (PUT /api/doc with external), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import base64
import json
import random
import sqlite3
import sys
import time
import unittest
import urllib.request

from corpus import document, sentence
from test_auth import REPO, Server, auth

sys.path.insert(0, str(REPO / "backend"))
import textdiff

try:
    from pycrdt import Doc, Text
except ImportError:
    Doc = None


def applied(old, splices):
    """What `old` becomes after the splices, applied in the order given."""
    for at, delete, insert in splices:
        old = old[:at] + insert + old[at + delete:]
    return old


class SplicesTest(unittest.TestCase):
    def test_splices_rebuild_the_new_text_exactly(self):
        rnd = random.Random(11)
        pieces = ["alpha", "beta\n", "\n", "café ", "\U0001f642", "x", " ", "line one\nline two\n", "中文"]
        for _ in range(300):
            old = "".join(rnd.choice(pieces) for _ in range(rnd.randint(0, 30)))
            new = "".join(rnd.choice(pieces) for _ in range(rnd.randint(0, 30)))
            self.assertEqual(applied(old, textdiff.minimal_splices(old, new)), new, (old, new))

    def test_a_missing_final_newline_is_a_change_not_a_match(self):
        old, new = "keep\nmiddle\nend", "keep\nMIDDLE\nend\n"
        self.assertEqual(applied(old, textdiff.minimal_splices(old, new)), new)

    def test_one_changed_word_is_a_splice_inside_that_word(self):
        old = document(60_000)
        at = old.index("garden", 30_000)
        new = old[:at] + "orchard" + old[at + len("garden"):]
        splices = textdiff.minimal_splices(old, new)
        self.assertTrue(splices)
        for start, delete, insert in splices:
            self.assertGreaterEqual(start, at)
            self.assertLessEqual(start + delete, at + len("garden"))
        self.assertEqual(applied(old, splices), new)

    def test_a_replaced_word_in_a_changed_paragraph_leaves_the_rest_alone(self):
        old = "First.\n\nThe quick brown fox jumps over the lazy dog.\n\nLast.\n"
        new = "First.\n\nThe quick red fox jumps over the lazy dog.\n\nLast.\n"
        start = old.index("brown")
        for at, delete, _ in textdiff.minimal_splices(old, new):
            self.assertTrue(start <= at and at + delete <= start + len("brown"))

    def test_unicode_offsets_are_in_characters(self):
        old = "café \U0001f642 中文 ends here\n" * 5
        new = old.replace("中文", "中文字", 3).replace("ends", "ENDS", 1)
        splices = textdiff.minimal_splices(old, new)
        self.assertEqual(applied(old, splices), new)
        for at, delete, _ in splices:
            self.assertLessEqual(at + delete, len(old))

    def test_too_large_a_rewrite_is_refused_quickly(self):
        old, new = document(300_000), document(300_000, seed=99)
        started = time.monotonic()
        with self.assertRaises(textdiff.TooLarge):
            textdiff.minimal_splices(old, new)
        self.assertLess(time.monotonic() - started, 1)

    def test_a_diff_that_runs_out_of_time_is_refused(self):
        rnd = random.Random(2)
        old = document(300_000)
        new = "\n".join(sentence(rnd, 30) if line and rnd.random() < 0.3 else line for line in old.split("\n"))
        was, textdiff.TIME_BUDGET = textdiff.TIME_BUDGET, 0.05
        try:
            with self.assertRaises(textdiff.TooLarge):
                textdiff.minimal_splices(old, new)
        finally:
            textdiff.TIME_BUDGET = was


def var_uints(data):
    out, n, shift = [], 0, 0
    for byte in data:
        n |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            out.append(n)
            n, shift = 0, 0
    return out


@unittest.skipIf(auth is None or Doc is None, "needs the app's dependencies (run with .venv/bin/python)")
class MergeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def put(self, path, content, **extra):
        return self.server.request("PUT", "/api/doc", {"path": path, "content": content, **extra})

    def live(self, path, content):
        """Save `content` and open a live session on it; its writer's client id."""
        self.assertEqual(self.put(path, content)[0], 200)
        status, body, _ = self.server.request("GET", f"/api/doc?path={path}&collab=1")
        self.assertEqual(status, 200)
        return json.loads(body)["ywriter"]

    def text(self, path, live=False):
        status, body, _ = self.server.request("GET", f"/api/doc?path={path}" + ("&collab=1" if live else ""))
        self.assertEqual(status, 200)
        return json.loads(body)["content"]

    def session_clocks(self, path):
        """client id -> clock of the live session, as a joining tab would read it."""
        with urllib.request.urlopen(f"{self.server.base}/api/ysync?path={path}&v=2", timeout=10) as stream:
            states = []
            for raw in stream:
                line = raw.decode().strip()
                if line.startswith("data: ") and not line.startswith("data: s:"):
                    states.append(line[6:])
                    break
        doc = Doc()
        doc.apply_update(base64.b64decode(states[0]))
        numbers = var_uints(doc.get_state())
        return dict(zip(numbers[1::2], numbers[2::2]))

    def test_scattered_sentence_edits_to_a_300kb_document_merge_fast(self):
        old = document(300_000)
        self.assertGreater(len(old), 300_000)
        rnd = random.Random(4)
        sentences = [s for s in old.replace("\n", " ").split(". ") if len(s) > 40]
        new = old
        for target in rnd.sample(sentences, 15):
            new = new.replace(target, "Replaced, " + target.split(" ", 3)[-1].upper(), 1)
        self.assertNotEqual(new, old)
        self.live("big.md", old)
        started = time.monotonic()
        status, body, _ = self.put("big.md", new, external=True)
        elapsed = time.monotonic() - started
        self.assertEqual(status, 200, body)
        self.assertLess(elapsed, 1.0)
        self.assertEqual(self.text("big.md", live=True), new)
        self.assertEqual(self.text("big.md"), new)

    def test_a_merge_adds_only_the_changed_characters_to_the_writers_clock(self):
        old = "Intro paragraph.\n\nThe quick brown fox jumps over the lazy dog.\n\nClosing words.\n"
        ywriter = self.live("attr.md", old)
        new = old.replace("brown", "red")
        self.assertEqual(self.put("attr.md", new, external=True)[0], 200)
        self.assertEqual(self.text("attr.md", live=True), new)
        # What the writer inserted is all that can be attributed to it: no
        # more than the replacement word, and none of the unchanged text.
        self.assertLessEqual(self.session_clocks("attr.md")[ywriter], len("red"))

    def test_multibyte_text_before_and_between_the_changes(self):
        old = "café \U0001f642 中文 one\n\nnaïve second ü paragraph\n\nthird € end\n"
        self.live("uni.md", old)
        new = old.replace("one", "ONE").replace("second", "2nd").replace("end", "fin")
        self.assertEqual(self.put("uni.md", new, external=True)[0], 200)
        self.assertEqual(self.text("uni.md", live=True), new)
        self.assertEqual(self.text("uni.md"), new)

    def test_edits_applied_front_to_back_land_correctly_in_multibyte_text(self):
        self.live("fwd.md", "éé alpha \U0001f642 beta 中 gamma")
        ops = [{"op": "replace", "anchor": "alpha", "text": "ALPHA!"},
               {"op": "replace", "anchor": "beta", "text": "B"},
               {"op": "insert_after", "anchor": "gamma", "text": " ü"}]
        status, body, _ = self.server.request("POST", "/api/doc/edit", {"path": "fwd.md", "ops": ops})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("fwd.md", live=True), "éé ALPHA! \U0001f642 B 中 gamma ü")

    def test_a_rewrite_too_big_to_merge_is_refused_and_the_document_untouched(self):
        old = document(300_000)
        self.live("rewrite.md", old)
        started = time.monotonic()
        status, body, _ = self.put("rewrite.md", document(300_000, seed=99), external=True)
        self.assertEqual(status, 413)
        self.assertIn("/api/doc/edit", body)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(self.text("rewrite.md", live=True), old)
        self.assertEqual(self.text("rewrite.md"), old)

    def test_restoring_a_version_too_different_to_merge_ends_the_session(self):
        first = document(300_000)
        self.assertEqual(self.put("restore.md", first)[0], 200)
        # Saves within 30 seconds share one version slot; age this one so the next opens its own.
        db = sqlite3.connect(f"{self.server.tmp}/root/index.sqlite")
        db.execute("UPDATE versions SET at = at - 60")
        db.commit()
        db.close()
        self.assertEqual(self.put("restore.md", document(300_000, seed=99))[0], 200)
        self.live("restore.md", document(300_000, seed=99))
        _, body, _ = self.server.request("GET", "/api/history?path=restore.md")
        original = next(v["hash"] for v in json.loads(body)["versions"] if json.loads(self.server.request(
            "GET", f"/api/version?path=restore.md&hash={v['hash']}")[1])["content"] == first)
        status, body, _ = self.server.request("POST", f"/api/restore?path=restore.md&hash={original}")
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("restore.md"), first)
        _, body, _ = self.server.request("GET", "/api/ystate?path=restore.md")
        self.assertFalse(json.loads(body)["live"])
