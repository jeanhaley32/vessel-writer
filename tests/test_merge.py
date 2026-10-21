"""Whole-document writes into a live session (PUT /api/doc with external), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import base64
import difflib
import json
import os
import random
import shutil
import signal
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

from pathlib import Path

from corpus import document, sentence
from test_auth import REPO, Server, auth

sys.path.insert(0, str(REPO / "backend"))
import textdiff

try:
    import mergework
except ImportError:          # no pycrdt on this interpreter
    mergework = None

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


def every_line(text, suffix):
    return "\n".join(line + suffix if line else line for line in text.split("\n"))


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
            self.assertEqual(changed(splices), changed(exact_splices(old, new)), seed)

    def test_small_edits_re_attribute_exactly_what_the_character_diff_does(self):
        """Where the changed lines are small enough to compare whole, they are, so the line
        stage cannot pair lines up differently and re-attribute text the character diff keeps."""
        lines = ["", "", "", "- item", "```", "---", "| a | b |", "Some prose line here about the garden.",
                 "Another line.", "}", "\treturn x", "> quote"]
        rnd = random.Random(1)
        for case in range(400):
            old = "\n".join(rnd.choice(lines) if rnd.random() < .6 else sentence(rnd)
                            for _ in range(rnd.randint(1, 40))) + ("\n" if rnd.random() < .5 else "")
            new = list(old)
            for _ in range(rnd.randint(1, 4)):
                at, kind = rnd.randint(0, len(new)), rnd.random()
                if kind < .3:
                    new[at:at] = list(rnd.choice(lines) + "\n")
                elif kind < .6:
                    del new[at:at + rnd.randint(1, 30)]
                elif kind < .8:
                    new[at:at] = list(rnd.choice(["x", " the", "\n", "\n\n"]))
                else:
                    new[at:at + 5] = list("REPL")
            new = "".join(new)
            splices = textdiff.minimal_splices(old, new)
            self.assertEqual(applied(old, splices), new, case)
            self.assertEqual(changed(splices), changed(exact_splices(old, new)), case)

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
            "a word on every line": (small, every_line(small, " ok")),
            "rename a word everywhere": (big, big.replace("garden", "orchard")),
        }
        for name, (old, new) in cases.items():
            started = time.monotonic()
            splices = textdiff.minimal_splices(old, new)
            self.assertLess(time.monotonic() - started, 3, name)
            self.assertEqual(applied(old, splices), new, name)

    def test_a_sweeping_edit_of_a_big_document_re_attributes_only_what_changed(self):
        """Nothing coarsens a sweeping edit for the sake of applying it: every changed
        character is its own splice, however many there are."""
        old = document(274_000)
        flipped = textdiff.minimal_splices(old, old.replace(" an", " An"))
        appended = textdiff.minimal_splices(old, every_line(old, " ok"))
        count = old.count(" an")
        self.assertEqual(changed(flipped), (count, count))
        self.assertEqual(changed(appended), (0, 3 * sum(1 for line in old.split("\n") if line)))

    def test_a_sweeping_edit_up_to_the_hard_limit_is_diffed_exactly_in_time(self):
        """The time a diff may take grows with the document, so a sweep of a big one is not
        cut short and coarsened."""
        for size in (2_500_000, 3_900_000):
            old = document(size)
            count = old.count(" an")
            self.assertEqual(changed(textdiff.minimal_splices(old, old.replace(" an", " An"))), (count, count), size)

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
        was = textdiff.TIME_BUDGET, textdiff.TIME_PER_MILLION_CHARS
        textdiff.TIME_BUDGET = textdiff.TIME_PER_MILLION_CHARS = 0.0
        try:
            splices = textdiff.minimal_splices(old, new)
        finally:
            textdiff.TIME_BUDGET, textdiff.TIME_PER_MILLION_CHARS = was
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


def rewrite_lines(text, share, seed):
    """`text` with about `share` of its lines replaced by new sentences."""
    rnd = random.Random(seed)
    return "\n".join(sentence(rnd, 30) if line and rnd.random() < share else line for line in text.split("\n"))


def is_forkserver(pid):
    try:
        with open(f"/proc/{pid}/cmdline") as cmdline:
            return "forkserver" in cmdline.read()
    except OSError:
        return False


@unittest.skipIf(mergework is None, "needs the app's dependencies (run with .venv/bin/python)")
class WorkerTest(unittest.TestCase):
    def test_a_worker_whose_code_differs_from_the_servers_refuses_to_start(self):
        with self.assertRaises(mergework.StaleWorker):
            mergework.start_worker(os.getpid(), "0" * 64)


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

    def tab(self, path):
        """A tab joined to the live session: its Yjs document, which sees nothing the server sends."""
        status, body, _ = self.server.request("GET", f"/api/doc?path={path}&collab=1")
        self.assertEqual(status, 200)
        tab = Doc()
        tab.apply_update(base64.b64decode(json.loads(body)["yseed"]))
        return tab

    def type_into(self, tab, at, keys):
        """The update for typing `keys` at character `at` in the tab, without posting it."""
        text = tab.get("content", type=Text)
        state = tab.get_state()
        text.insert(len(str(text)[:at].encode()), keys)
        return tab.get_update(state)

    def post_update(self, path, update):
        status, body, _ = self.server.request(
            "POST", "/api/yupdate", {"path": path, "update": base64.b64encode(update).decode(), "v": 2})
        self.assertEqual(status, 200, body)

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

    def in_background(self, path, content):
        """Start an external write in a thread; a function that waits for it and checks it."""
        result = {}
        thread = threading.Thread(target=lambda: result.update(zip(
            ("status", "body"), self.put(path, content, external=True)[:2])))
        thread.start()

        def finish():
            thread.join()
            self.assertEqual(result["status"], 200, result["body"])
        return finish

    def busy_worker(self, path):
        """Start a slow merge of another document in the background, which holds the one
        merge worker for a while; a function that waits for it. A merge started after it
        has certainly taken its snapshot and is waiting its turn a moment later."""
        base = document(1_500_000, seed=3)
        self.live(path, base)
        finish = self.in_background(path, rewrite_lines(base, 0.3, seed=4))
        time.sleep(0.3)
        return finish

    def test_the_server_keeps_answering_and_keeps_every_keystroke_while_a_big_write_merges(self):
        ending = "The end.\n"
        base = document(300_000)
        old, new = base + ending, rewrite_lines(base, 0.3, seed=2) + ending
        self.live("busy.md", old)
        tab = self.tab("busy.md")
        typed, waits, done = [], [], threading.Event()

        def typist():                   # the owner typing at the end, about 6 keys a second
            while not done.is_set():
                typed.append(time.monotonic())
                self.post_update("busy.md", self.type_into(tab, len(str(tab.get("content", type=Text))), "k"))
                time.sleep(0.15)

        def probe():
            while not done.is_set():
                started = time.monotonic()
                self.server.request("GET", "/api/history?path=busy.md")
                waits.append(time.monotonic() - started)
                time.sleep(0.01)

        threads = [threading.Thread(target=typist), threading.Thread(target=probe)]
        for thread in threads:
            thread.start()
        time.sleep(0.2)
        started = time.monotonic()
        status, body, _ = self.put("busy.md", new, external=True)
        elapsed = time.monotonic() - started
        done.set()
        for thread in threads:
            thread.join()
        self.assertEqual(status, 200, body)
        # What was typed before the merge took its snapshot is not in the text written, so
        # it goes; what was typed after is merged alongside the write, not written over.
        # The snapshot is taken as the request arrives, so certainly before halfway.
        live = self.text("busy.md", live=True)
        kept = len(live) - len(new)
        self.assertEqual(live, new + "k" * kept)
        late = sum(1 for at in typed if at > started + elapsed / 2)
        self.assertGreater(late, 0)
        self.assertGreaterEqual(kept, late)
        # Relative, so that a loaded machine, which slows both, cannot fail it: a merge
        # on the event loop would hold some request up for most of its duration.
        self.assertLess(max(waits), 0.5 * elapsed, (max(waits), elapsed))

    def test_a_sweeping_merge_attributes_only_the_changed_characters_to_the_writer(self):
        old = document(200_000)
        new = every_line(old, " ok")
        ywriter = self.live("sweep.md", old)
        self.assertEqual(self.put("sweep.md", new, external=True)[0], 200)
        self.assertEqual(self.text("sweep.md", live=True), new)
        self.assertEqual(self.session_clocks("sweep.md")[ywriter], 3 * sum(1 for line in old.split("\n") if line))

    def test_a_keystroke_typed_during_a_merge_stays_where_it_was_typed(self):
        old = document(200_000)
        new = every_line(old, " ok")
        self.live("keys.md", old)
        tab = self.tab("keys.md")
        lines = old.split("\n")
        # The shortest line between two changed lines: the changes nearest each other.
        row = min((i for i in range(1, len(lines) - 1) if lines[i] and lines[i - 1] and lines[i + 1]),
                  key=lambda i: len(lines[i]))
        middle = len(lines[row]) // 2
        keystroke = self.type_into(tab, sum(len(line) + 1 for line in lines[:row]) + middle, "X")
        self.assertEqual(self.put("keys.md", new, external=True)[0], 200)
        self.post_update("keys.md", keystroke)          # typed before the tab saw the merge
        expected = new.split("\n")
        expected[row] = lines[row][:middle] + "X" + lines[row][middle:] + " ok"
        self.assertEqual(self.text("keys.md", live=True), "\n".join(expected))

    def test_an_update_still_waiting_on_another_survives_a_merge(self):
        """However many other updates arrive meanwhile: an insert, and a deletion of text
        whose insert has not arrived yet."""
        self.live("pending.md", "alpha\n")
        tab, other = self.tab("pending.md"), self.tab("pending.md")
        first = self.type_into(tab, 0, "ONE ")
        second = self.type_into(tab, 4, "TWO ")
        typo = self.type_into(tab, 8, "x")
        state = tab.get_state()
        text = tab.get("content", type=Text)
        del text[8:9]
        backspace = tab.get_update(state)
        for update in (second, backspace):            # each arrives before what it builds on
            self.post_update("pending.md", update)
        for _ in range(300):                          # another tab keeps typing
            self.post_update("pending.md", self.type_into(other, len(str(other.get("content", type=Text))), "b"))
        live = self.text("pending.md", live=True)
        self.assertEqual(self.put("pending.md", live.replace("alpha", "ALPHA"), external=True)[0], 200)
        for update in (first, typo):
            self.post_update("pending.md", update)
        self.assertEqual(self.text("pending.md", live=True), "ONE TWO ALPHA\n" + "b" * 300)

    def test_keystrokes_typed_during_a_merge_are_saved_with_it(self):
        """What is saved after a merge, from a write or a restore, is the live text, keystrokes and all."""
        self.assertEqual(self.put("saved.md", "first version\n")[0], 200)
        db = sqlite3.connect(f"{self.server.tmp}/root/index.sqlite")
        db.execute("UPDATE versions SET at = at - 60")      # a version slot of its own
        db.commit()
        db.close()
        _, body, _ = self.server.request("GET", "/api/history?path=saved.md")
        first = json.loads(body)["versions"][0]["hash"]
        self.live("saved.md", "second version\n")
        tab = self.tab("saved.md")

        slow = self.busy_worker("slow-saved.md")
        merge = self.in_background("saved.md", "second version, rewritten\n")
        time.sleep(0.3)
        self.post_update("saved.md", self.type_into(tab, 0, "K"))
        slow()
        merge()
        self.assertEqual(self.text("saved.md", live=True), "Ksecond version, rewritten\n")
        self.assertEqual(self.text("saved.md"), "Ksecond version, rewritten\n")

        slow = self.busy_worker("slow-saved-2.md")
        result = {}
        restore = threading.Thread(target=lambda: result.update(zip(("status", "body"), self.server.request(
            "POST", f"/api/restore?path=saved.md&hash={first}")[:2])))
        restore.start()
        time.sleep(0.3)
        self.post_update("saved.md", self.type_into(tab, 0, "Z"))
        slow()
        restore.join()
        self.assertEqual(result["status"], 200, result["body"])
        self.assertEqual(self.text("saved.md", live=True), "Zfirst version\n")
        self.assertEqual(self.text("saved.md"), "Zfirst version\n")
        self.assertEqual(json.loads(result["body"])["content"], "Zfirst version\n")

    def test_an_anchored_edit_waits_for_a_merge_in_progress_and_lands_after_it(self):
        self.live("edit-race.md", "first line\n")
        slow = self.busy_worker("slow-edit.md")
        quick = self.in_background("edit-race.md", "first line, rewritten\n")
        time.sleep(0.3)
        status, body, _ = self.server.request("POST", "/api/doc/edit", {
            "path": "edit-race.md", "ops": [{"op": "append", "text": "Postscript.\n"}]})
        slow()
        quick()
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("edit-race.md", live=True), "first line, rewritten\nPostscript.\n")
        self.assertEqual(self.text("edit-race.md"), "first line, rewritten\nPostscript.\n")

    def test_a_batch_of_edits_with_a_miss_waits_for_a_merge_and_applies_to_its_result(self):
        self.live("edit-batch.md", "red green blue\n")
        slow = self.busy_worker("slow-edit-batch.md")
        quick = self.in_background("edit-batch.md", "red green blue, rewritten\n")
        time.sleep(0.3)
        status, body, _ = self.server.request("POST", "/api/doc/edit", {"path": "edit-batch.md", "ops": [
            {"op": "replace", "anchor": "rewritten", "text": "REWRITTEN"},      # exists only after the merge
            {"op": "replace", "anchor": "purple", "text": "x"},
            {"op": "replace", "anchor": "e", "text": "E", "replace_all": True}]})
        slow()
        quick()
        self.assertEqual(status, 200, body)
        results = json.loads(body)["results"]
        self.assertEqual([r["status"] for r in results], ["applied", "no_match", "applied"])
        expected = "rEd grEEn bluE, REWRITTEN\n"
        self.assertEqual(self.text("edit-batch.md", live=True), expected)
        self.assertEqual(self.text("edit-batch.md"), expected)

    def test_code_changed_on_disk_never_reaches_a_merge(self):
        """A deploy can land on disk before the restart. The worker starts with the server,
        so it has the server's code, and one started later from the new files refuses to run."""
        root = tempfile.mkdtemp()
        backend = Path(root) / "backend"
        shutil.copytree(REPO / "backend", backend, ignore=shutil.ignore_patterns("__pycache__"))
        (Path(root) / "static").symlink_to(REPO / "static")
        server = Server(app_dir=backend)
        try:
            self.assertTrue(descendants(server.proc.pid, 2), "no merge worker running from the start")
            put = lambda path, content, **extra: server.request(
                "PUT", "/api/doc", {"path": path, "content": content, **extra})
            text = lambda path: json.loads(server.request("GET", f"/api/doc?path={path}&collab=1")[1])["content"]
            self.assertEqual(put("a.md", "one\n")[0], 200)
            # Saves within 30 seconds share one version slot; age this one so it keeps its own.
            db = sqlite3.connect(f"{server.tmp}/root/index.sqlite")
            db.execute("UPDATE versions SET at = at - 60")
            db.commit()
            db.close()
            text("a.md")
            textdiff_py = backend / "textdiff.py"
            original = textdiff_py.read_text()
            textdiff_py.write_text(original.replace(
                "def minimal_splices(old: str, new: str, max_chars",
                "def minimal_splices(old: str, new: str, *, max_chars"))
            status, body, _ = put("a.md", "one two\n", external=True)
            self.assertEqual(status, 200, body)
            self.assertEqual(text("a.md"), "one two\n")
            # Now code that would quietly write the wrong text, and a worker that has to
            # be started again from the files.
            textdiff_py.write_text(original)
            mergework_py = backend / "mergework.py"
            mergework_py.write_text(mergework_py.read_text().replace(
                "textdiff.minimal_splices(old, new, max_chars)",
                "textdiff.minimal_splices(old, new + 'STALE', max_chars)"))
            helpers = [pid for pid in descendants(server.proc.pid, 1) if is_forkserver(pid)]
            self.assertTrue(helpers, "no forkserver found")
            for pid in helpers + sorted(descendants(server.proc.pid, 2)):
                os.kill(pid, signal.SIGKILL)
            time.sleep(0.3)
            status, body, _ = put("a.md", "one two three\n", external=True)
            self.assertEqual(status, 200, body)
            self.assertEqual(text("a.md"), "one two three\n")
            _, body, _ = server.request("GET", "/api/history?path=a.md")
            first = next(v["hash"] for v in json.loads(body)["versions"] if json.loads(server.request(
                "GET", f"/api/version?path=a.md&hash={v['hash']}")[1])["content"] == "one\n")
            status, body, _ = server.request("POST", f"/api/restore?path=a.md&hash={first}")
            self.assertEqual(status, 200, body)
            self.assertEqual(text("a.md"), "one\n")
        finally:
            server.stop()
            shutil.rmtree(root, ignore_errors=True)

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
