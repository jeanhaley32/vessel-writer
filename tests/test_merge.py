"""Whole-document writes into a live session (PUT /api/doc with external), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import base64
import difflib
import json
import os
import random
import signal
import sqlite3
import sys
import threading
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


def exact_splices(old, new):
    """What the original whole-text character diff produced: the minimal edit, to compare against."""
    ops = difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes()
    return [(i1, i2 - i1, new[j1:j2]) for tag, i1, i2, j1, j2 in reversed(ops) if tag != "equal"]


def changed(splices):
    """(characters deleted, characters inserted), the amount of text a splice list re-attributes."""
    return sum(delete for _, delete, _ in splices), sum(len(insert) for *_, insert in splices)


def append_to_lines(text, count, seed):
    rnd = random.Random(seed)
    lines = text.split("\n")
    for i in rnd.sample([i for i, line in enumerate(lines) if line], count):
        lines[i] += " " + rnd.choice(["extra", "more words", "again"])
    return "\n".join(lines)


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

    def test_appending_to_a_few_lines_re_attributes_exactly_what_the_original_diff_did(self):
        """A bare newline left at the start of the trimmed text once threw the line diff off by
        one line, so whole unchanged lines were deleted and reinserted."""
        for seed in range(25):
            old = document(4_000, seed=seed)
            new = append_to_lines(old, 10, seed)
            splices = textdiff.minimal_splices(old, new)
            self.assertEqual(applied(old, splices), new)
            self.assertEqual(changed(splices), changed(exact_splices(old, new)), seed)

    def test_edits_across_a_multi_line_document_cost_no_more_than_the_original_diff(self):
        rnd = random.Random(9)
        for seed in range(25):
            old = document(5_000, seed=seed)
            new = old
            for target in rnd.sample([s for s in old.replace("\n", " ").split(". ") if len(s) > 30], 3):
                new = new.replace(target, sentence(rnd, 7)[:-1], 1)
            new = new.replace("\n\n", "\n", 1)
            splices = textdiff.minimal_splices(old, new)
            self.assertEqual(applied(old, splices), new)
            ours, original = changed(splices), changed(exact_splices(old, new))
            # Not always identical (the line diff may pair lines up differently), but never
            # more than a line or so of unchanged text beyond the minimum.
            self.assertLessEqual(ours[0], original[0] + 120, seed)
            self.assertLessEqual(ours[1], original[1] + 120, seed)

    def test_appending_a_word_to_every_line_of_a_big_document_is_exact_and_fast(self):
        old = document(10_000)
        new = "\n".join(line + " word" if line else line for line in old.split("\n"))
        started = time.monotonic()
        splices = textdiff.minimal_splices(old, new)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(applied(old, splices), new)
        self.assertEqual(changed(splices), (0, 5 * (new.count(" word"))))

    def test_sweeping_edits_are_merged_not_refused(self):
        big = document(274_000)
        small = document(20_000)
        cases = {
            "case flip across most paragraphs": (big, big.replace(" an", " An")),
            "line endings": (small, small.replace("\n", "\r\n")),
            "a word on every line": (small, "\n".join(line + " ok" if line else line for line in small.split("\n"))),
            "rename a word everywhere": (big, big.replace("garden", "orchard")),
        }
        for name, (old, new) in cases.items():
            started = time.monotonic()
            splices = textdiff.minimal_splices(old, new)
            self.assertLess(time.monotonic() - started, 3, name)
            self.assertEqual(applied(old, splices), new, name)
            self.assertLessEqual(len(splices), textdiff.APPLY_WORK_LIMIT // len(old), name)

    def test_the_splice_count_is_bounded_by_merging_the_closest_changes(self):
        old = "".join(f"line {i:04d} stays\n" for i in range(2_000))
        new = "".join(f"line {i:04d} stays\n" if i % 2 else f"LINE {i:04d} stays\n" for i in range(2_000))
        limit = textdiff.APPLY_WORK_LIMIT
        textdiff.APPLY_WORK_LIMIT = 10 * len(old)
        try:
            splices = textdiff.minimal_splices(old, new)
        finally:
            textdiff.APPLY_WORK_LIMIT = limit
        self.assertLessEqual(len(splices), 10)
        self.assertEqual(applied(old, splices), new)

    def test_a_rewrite_too_big_to_compare_becomes_one_exact_splice_per_block(self):
        old, new = document(300_000), document(300_000, seed=99)
        started = time.monotonic()
        splices = textdiff.minimal_splices(old, new)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(applied(old, splices), new)
        self.assertLessEqual(len(splices), 20)

    def test_a_diff_that_runs_out_of_time_is_still_exact(self):
        rnd = random.Random(2)
        old = document(300_000)
        new = "\n".join(sentence(rnd, 30) if line and rnd.random() < 0.3 else line for line in old.split("\n"))
        was, textdiff.TIME_BUDGET = textdiff.TIME_BUDGET, 0.0
        try:
            splices = textdiff.minimal_splices(old, new)
        finally:
            textdiff.TIME_BUDGET = was
        self.assertEqual(applied(old, splices), new)

    def test_only_a_document_over_the_hard_limit_is_refused(self):
        big = "x\n" * (textdiff.MAX_CHARS // 2 + 1)
        with self.assertRaises(textdiff.TooLarge):
            textdiff.minimal_splices(big, big + "y")
        self.assertEqual(textdiff.minimal_splices(big, big + "y", max_chars=None), [(len(big), 0, "y")])


def descendants(pid, depth):
    """Processes `depth` generations below `pid`, from /proc."""
    level = {pid}
    for _ in range(depth):
        level = {int(name) for name in os.listdir("/proc") if name.isdigit()
                 for ppid in [_ppid(name)] if ppid in level}
    return level


def _ppid(name):
    try:
        with open(f"/proc/{name}/stat") as stat:
            return int(stat.read().rsplit(")", 1)[1].split()[1])
    except (OSError, IndexError, ValueError):
        return None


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

    def test_a_rewrite_of_the_whole_document_is_merged_not_refused(self):
        old, new = document(300_000), document(300_000, seed=99)
        self.live("rewrite.md", old)
        started = time.monotonic()
        status, body, _ = self.put("rewrite.md", new, external=True)
        self.assertEqual(status, 200, body)
        self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(self.text("rewrite.md", live=True), new)
        self.assertEqual(self.text("rewrite.md"), new)

    def test_a_killed_merge_worker_does_not_stop_the_next_write(self):
        old = document(50_000)
        self.live("worker.md", old)
        edited = old.replace("garden", "orchard", 1)
        self.assertEqual(self.put("worker.md", edited, external=True)[0], 200)
        # The server's children are the forkserver and the resource tracker;
        # the merge worker is one level further down.
        workers = descendants(self.server.proc.pid, 2)
        self.assertTrue(workers, "no merge worker process found")
        for pid in workers:
            os.kill(pid, signal.SIGKILL)
        time.sleep(0.3)
        edited_again = edited.replace("harbour", "quay", 1)
        status, body, _ = self.put("worker.md", edited_again, external=True)
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("worker.md", live=True), edited_again)
        self.assertEqual(self.text("worker.md"), edited_again)

    def test_the_merge_worker_does_not_outlive_a_server_that_was_killed(self):
        server = Server()
        try:
            server.request("PUT", "/api/doc", {"path": "a.md", "content": "one\n"})
            server.request("GET", "/api/doc?path=a.md&collab=1")
            status, _, _ = server.request("PUT", "/api/doc", {"path": "a.md", "content": "one two\n", "external": True})
            self.assertEqual(status, 200)
            helpers = descendants(server.proc.pid, 1) | descendants(server.proc.pid, 2)
            self.assertTrue(descendants(server.proc.pid, 2), "no merge worker process found")
            server.proc.kill()
            server.proc.wait()
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and any(os.path.exists(f"/proc/{pid}") for pid in helpers):
                time.sleep(0.2)
            self.assertEqual([pid for pid in helpers if os.path.exists(f"/proc/{pid}")], [])
        finally:
            server.stop()

    def test_a_document_over_the_hard_limit_is_refused_pointing_at_edits(self):
        self.live("huge.md", "small\n")
        status, body, _ = self.put("huge.md", "x\n" * 2_100_000, external=True)
        self.assertEqual(status, 413)
        self.assertIn("/api/doc/edit", body)
        self.assertEqual(self.text("huge.md", live=True), "small\n")

    def test_the_server_keeps_answering_while_a_big_write_merges(self):
        old = document(300_000)
        new = old.replace(" an", " An")
        self.live("busy.md", old)
        waits, done = [], threading.Event()

        def probe():
            while not done.is_set():
                started = time.monotonic()
                self.server.request("GET", "/api/history?path=busy.md")
                waits.append(time.monotonic() - started)
                time.sleep(0.01)

        thread = threading.Thread(target=probe)
        thread.start()
        started = time.monotonic()
        status, body, _ = self.put("busy.md", new, external=True)
        elapsed = time.monotonic() - started
        done.set()
        thread.join()
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("busy.md", live=True), new)
        # The merge itself takes a while; what matters is that no other request waited for it.
        self.assertLess(max(waits), 0.6, waits)

    def test_a_restore_far_from_the_live_text_keeps_the_session_and_the_restored_text(self):
        first, second = document(300_000), document(300_000, seed=99)
        self.assertEqual(self.put("restore.md", first)[0], 200)
        # Saves within 30 seconds share one version slot; age this one so the next opens its own.
        db = sqlite3.connect(f"{self.server.tmp}/root/index.sqlite")
        db.execute("UPDATE versions SET at = at - 60")
        db.commit()
        db.close()
        self.assertEqual(self.put("restore.md", second)[0], 200)
        self.live("restore.md", second)
        status, body, _ = self.server.request("GET", "/api/doc?path=restore.md&collab=1")
        opened = json.loads(body)
        tab = Doc()                                  # a tab open on the document, as it stood
        tab.apply_update(base64.b64decode(opened["yseed"]))
        _, body, _ = self.server.request("GET", "/api/history?path=restore.md")
        original = next(v["hash"] for v in json.loads(body)["versions"] if json.loads(self.server.request(
            "GET", f"/api/version?path=restore.md&hash={v['hash']}")[1])["content"] == first)
        status, body, _ = self.server.request("POST", f"/api/restore?path=restore.md&hash={original}")
        self.assertEqual(status, 200, body)
        # The session is still the one the tab joined, so the tab never rejoins and
        # never writes its own (pre-restore) text back over the restore.
        _, body, _ = self.server.request("GET", "/api/ystate?path=restore.md")
        state = json.loads(body)
        self.assertTrue(state["live"])
        self.assertEqual(state["session"], opened["ysession"])
        self.assertEqual(self.text("restore.md"), first)
        self.assertEqual(self.text("restore.md", live=True), first)
        # What the tab receives converges on the restored text.
        with urllib.request.urlopen(f"{self.server.base}/api/ysync?path=restore.md&v=2", timeout=10) as stream:
            for raw in stream:
                line = raw.decode().strip()
                if line.startswith("data: ") and not line.startswith("data: s:"):
                    tab.apply_update(base64.b64decode(line[6:]))
                    break
        self.assertEqual(str(tab.get("content", type=Text)), first)
