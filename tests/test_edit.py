"""Anchored edits (POST /api/doc/edit), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import base64
import json
import random
import time
import unittest
import urllib.request

from test_auth import Server, auth

try:
    from pycrdt import Doc, Text
except ImportError:
    Doc = None


@unittest.skipIf(auth is None or Doc is None, "needs the app's dependencies (run with .venv/bin/python)")
class EditTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def put(self, path, content):
        status, _, _ = self.server.request("PUT", "/api/doc", {"path": path, "content": content})
        self.assertEqual(status, 200)

    def edit(self, path, *ops):
        status, body, _ = self.server.request("POST", "/api/doc/edit", {"path": path, "ops": list(ops)})
        return status, json.loads(body)

    def text(self, path, live=False):
        status, body, _ = self.server.request("GET", f"/api/doc?path={path}" + ("&collab=1" if live else ""))
        self.assertEqual(status, 200)
        return json.loads(body)["content"]

    def test_insert_after_touches_only_its_span(self):
        self.put("a.md", "# Title\n\nFirst paragraph.\n\nLast paragraph.\n")
        status, _ = self.edit("a.md", {"op": "insert_after", "anchor": "First paragraph.\n",
                                       "text": "\nA new middle paragraph.\n"})
        self.assertEqual(status, 200)
        self.assertEqual(self.text("a.md"),
                         "# Title\n\nFirst paragraph.\n\nA new middle paragraph.\n\nLast paragraph.\n")

    def test_replace_insert_before_and_append_in_one_request(self):
        self.put("b.md", "alpha beta gamma")
        status, body = self.edit("b.md",
                                 {"op": "replace", "anchor": "beta", "text": "BETA"},
                                 {"op": "insert_before", "anchor": "alpha", "text": "> "},
                                 {"op": "append", "text": "delta"})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["applied"], 3)
        self.assertEqual(self.text("b.md"), "> alpha BETA gamma\ndelta")

    def test_a_request_in_which_nothing_applies_is_refused_and_changes_nothing(self):
        self.put("c.md", "one two two")
        status, body = self.edit("c.md", {"op": "insert_after", "anchor": "three", "text": "!"},
                                 {"op": "insert_after", "anchor": "two", "text": "!"})
        self.assertEqual(status, 400, body)
        self.assertEqual(body["applied"], 0)
        self.assertEqual(body["results"], [{"index": 1, "status": "no_match"},
                                           {"index": 2, "status": "multiple_matches", "count": 2}])
        self.assertEqual(self.text("c.md"), "one two two")

    def test_a_miss_is_reported_and_skipped_while_the_other_edits_apply(self):
        self.put("mixed.md", "one two two three")
        status, body = self.edit("mixed.md",
                                 {"op": "replace", "anchor": "one", "text": "1"},
                                 {"op": "replace", "anchor": "four", "text": "4"},
                                 {"op": "replace", "anchor": "two", "text": "2"},
                                 {"op": "bogus", "anchor": "three", "text": "3"},
                                 {"op": "replace", "anchor": "three", "text": "3"},
                                 {"op": "append", "text": "end"})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["applied"], 3)
        self.assertEqual([(r["index"], r["status"]) for r in body["results"]],
                         [(1, "applied"), (2, "no_match"), (3, "multiple_matches"),
                          (4, "invalid"), (5, "applied"), (6, "applied")])
        self.assertEqual(body["results"][2]["count"], 2)
        self.assertEqual(self.text("mixed.md"), "1 two two 3\nend")

    def test_each_edit_sees_the_text_the_previous_ones_left(self):
        self.put("seq.md", "alpha!")
        status, body = self.edit("seq.md",
                                 {"op": "replace", "anchor": "alpha", "text": "beta"},
                                 {"op": "replace", "anchor": "beta", "text": "gamma"},
                                 {"op": "replace", "anchor": "alpha", "text": "never"})
        self.assertEqual(status, 200, body)
        self.assertEqual([r["status"] for r in body["results"]], ["applied", "applied", "no_match"])
        self.assertEqual(self.text("seq.md"), "gamma!")

    def test_replace_all_acts_on_every_occurrence_and_counts_them(self):
        self.put("all.md", "cat dog cat bird cat")
        status, body = self.edit("all.md", {"op": "replace", "anchor": "cat", "text": "feline", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["results"], [{"index": 1, "status": "applied", "count": 3}])
        self.assertEqual(self.text("all.md"), "feline dog feline bird feline")

    def test_replace_all_with_a_single_occurrence_and_with_deletion(self):
        self.put("all2.md", "x-1 y x-2 z")
        status, body = self.edit("all2.md",
                                 {"op": "replace", "anchor": "y ", "text": "", "replace_all": True},
                                 {"op": "replace", "anchor": "x-", "text": "", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual([r["count"] for r in body["results"]], [1, 2])
        self.assertEqual(self.text("all2.md"), "1 2 z")

    def test_insert_with_replace_all_lands_at_every_occurrence(self):
        self.put("ins.md", "- a\n- b\n- c\n")
        status, body = self.edit("ins.md",
                                 {"op": "insert_after", "anchor": "\n", "text": "\n", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["results"][0]["count"], 3)
        self.assertEqual(self.text("ins.md"), "- a\n\n- b\n\n- c\n\n")
        self.put("ins2.md", "ab ab")
        self.edit("ins2.md", {"op": "insert_before", "anchor": "ab", "text": ">", "replace_all": True})
        self.assertEqual(self.text("ins2.md"), ">ab >ab")

    def test_replace_all_refuses_a_replacement_that_covers_the_whole_document(self):
        self.put("cover.md", "abab")
        status, body = self.edit("cover.md", {"op": "replace", "anchor": "ab", "text": "", "replace_all": True})
        self.assertEqual(status, 400, body)
        self.assertEqual(body["results"][0]["status"], "invalid")
        self.assertEqual(self.text("cover.md"), "abab")

    def test_overlapping_occurrences_make_an_anchor_ambiguous(self):
        self.put("overlap.md", "xaaay")
        status, body = self.edit("overlap.md", {"op": "replace", "anchor": "aa", "text": "b"})
        self.assertEqual(status, 400, body)
        self.assertEqual(body["results"], [{"index": 1, "status": "multiple_matches", "count": 2}])
        self.assertEqual(self.text("overlap.md"), "xaaay")
        status, body = self.edit("overlap.md", {"op": "replace", "anchor": "aa", "text": "b", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("overlap.md"), "xbay")

    def test_replacing_a_span_with_itself_is_applied_but_writes_nothing(self):
        self.put("same.md", "keep this and that\n")
        _, raw, _ = self.server.request("GET", "/api/doc?collab=1&path=same.md")
        writer = json.loads(raw)["ywriter"]
        status, body = self.edit("same.md", {"op": "replace", "anchor": "this", "text": "this"})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["results"], [{"index": 1, "status": "applied", "count": 1}])
        self.assertEqual(self.clocks("same.md").get(writer, 0), 0)
        self.assertEqual(self.text("same.md", live=True), "keep this and that\n")

    def test_replace_all_over_multibyte_text_in_a_live_session(self):
        old = "caf\u00e9 cat \U0001f642 cat \u4e2d\u6587 cat \u00e9\U0001f642\u4e2d end\n"
        self.put("bytes.md", old)
        _, raw, _ = self.server.request("GET", "/api/doc?collab=1&path=bytes.md")
        writer = json.loads(raw)["ywriter"]
        status, body = self.edit("bytes.md",
                                 {"op": "replace", "anchor": "cat", "text": "\u00e9\U0001f642", "replace_all": True},
                                 {"op": "insert_after", "anchor": "\u4e2d", "text": "\u6587!", "replace_all": True},
                                 {"op": "insert_before", "anchor": "\U0001f642", "text": "\u4e2d", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual([r["count"] for r in body["results"]], [3, 2, 5])
        expected = old.replace("cat", "\u00e9\U0001f642").replace("\u4e2d", "\u4e2d\u6587!") \
                      .replace("\U0001f642", "\u4e2d\U0001f642")
        self.assertEqual(self.text("bytes.md", live=True), expected)
        self.assertEqual(self.text("bytes.md"), expected)
        # every inserted character is the writer's; Yjs clocks count UTF-16 units
        units = lambda text: len(text.encode("utf-16-le")) // 2
        inserted = 3 * units("\u00e9\U0001f642") + 2 * units("\u6587!") + 5 * units("\u4e2d")
        self.assertEqual(self.clocks("bytes.md")[writer], inserted)

    def test_a_replace_all_with_too_many_matches_is_refused_fast_and_changes_nothing(self):
        old = "a " * 60_000
        self.put("many.md", old)
        self.edit("many.md", {"op": "append", "text": "x"})       # open it as a live document
        self.server.request("GET", "/api/doc?collab=1&path=many.md")
        before = self.text("many.md", live=True)
        started = time.perf_counter()
        status, body = self.edit("many.md", {"op": "replace", "anchor": " ", "text": "_", "replace_all": True})
        self.assertLess(time.perf_counter() - started, 2)
        self.assertEqual(status, 400, body)
        self.assertEqual(body["results"], [{"index": 1, "status": "too_many_matches", "count": 60_000}])
        self.assertEqual(self.text("many.md", live=True), before)

    def test_the_splices_in_one_request_are_bounded_as_a_whole(self):
        self.put("budget.md", ("a " * 600) + "\n" + ("b " * 600) + "\n" + ("c " * 1000) + "\nend\n")
        status, body = self.edit("budget.md",
                                 {"op": "replace", "anchor": "a ", "text": "A ", "replace_all": True},
                                 {"op": "replace", "anchor": "b ", "text": "B ", "replace_all": True},
                                 {"op": "replace", "anchor": "end", "text": "END"},
                                 {"op": "replace", "anchor": "c ", "text": "C ", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual([(r["status"], r.get("count")) for r in body["results"]],
                         [("applied", 600), ("too_many_matches", 600), ("applied", 1), ("too_many_matches", 1000)])
        text = self.text("budget.md")
        self.assertEqual((text.count("A "), text.count("B "), text.count("END")), (600, 0, 1))

    def test_replace_all_up_to_the_bound_applies_and_one_past_it_does_not(self):
        self.put("edge.md", "x\n" * 1000)
        self.edit("edge.md", {"op": "append", "text": "y"})
        self.server.request("GET", "/api/doc?collab=1&path=edge.md")
        status, body = self.edit("edge.md", {"op": "replace", "anchor": "x", "text": "z", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["results"][0]["count"], 1000)
        self.assertEqual(self.text("edge.md", live=True), "z\n" * 1000 + "y")
        self.put("edge2.md", "x\n" * 1001)
        status, body = self.edit("edge2.md", {"op": "replace", "anchor": "x", "text": "z", "replace_all": True})
        self.assertEqual(status, 400, body)
        self.assertEqual(body["results"][0]["status"], "too_many_matches")

    def test_an_insert_or_append_without_text_is_invalid_not_a_silent_no_op(self):
        self.put("empty.md", "keep")
        status, body = self.edit("empty.md", {"op": "append", "text": ""},
                                 {"op": "insert_after", "anchor": "keep", "text": ""})
        self.assertEqual(status, 400, body)
        self.assertEqual([r["status"] for r in body["results"]], ["invalid", "invalid"])

    def test_replace_all_may_not_replace_the_whole_document(self):
        self.put("whole.md", "same")
        status, body = self.edit("whole.md", {"op": "replace", "anchor": "same", "text": "x", "replace_all": True})
        self.assertEqual(status, 400, body)
        self.assertEqual(self.text("whole.md"), "same")

    def test_a_hundred_edits_are_the_most_one_request_takes(self):
        self.put("cap.md", "start\n")
        ops = [{"op": "append", "text": f"line {i}\n"} for i in range(100)]
        status, body = self.edit("cap.md", *ops)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["applied"], 100)
        before = self.text("cap.md")
        status, body = self.edit("cap.md", *ops, {"op": "append", "text": "one too many\n"})
        self.assertEqual(status, 413, body)
        self.assertIn("100", body["detail"])
        self.assertEqual(self.text("cap.md"), before)

    def test_edits_in_a_live_session_are_all_the_session_clients_and_exact(self):
        """What the writer's client inserted is exactly the text of the edits
        that applied: a miss writes nothing, and nothing is re-diffed."""
        self.put("attr.md", "red green red blue\n")
        _, raw, _ = self.server.request("GET", "/api/doc?collab=1&path=attr.md")
        writer = json.loads(raw)["ywriter"]
        status, body = self.edit("attr.md",
                                 {"op": "replace", "anchor": "blue", "text": "BLUE!"},
                                 {"op": "replace", "anchor": "purple", "text": "unseen"},
                                 {"op": "replace", "anchor": "red", "text": "R", "replace_all": True},
                                 {"op": "insert_before", "anchor": "green", "text": "very "})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("attr.md", live=True), "R very green R BLUE!\n")
        inserted = len("BLUE!") + 2 * len("R") + len("very ")
        self.assertEqual(self.clocks("attr.md")[writer], inserted)
        self.assertEqual(self.text("attr.md"), "R very green R BLUE!\n")

    def clocks(self, path):
        """client id -> clock in the live session, as a joining tab would read it."""
        with urllib.request.urlopen(f"{self.server.base}/api/ysync?path={path}&v=2", timeout=10) as stream:
            for raw in stream:
                line = raw.decode().strip()
                if line.startswith("data: ") and not line.startswith("data: s:"):
                    break
        doc = Doc()
        doc.apply_update(base64.b64decode(line[6:]))
        numbers, n, shift = [], 0, 0
        for byte in doc.get_state():
            n |= (byte & 0x7F) << shift
            shift += 7
            if not byte & 0x80:
                numbers.append(n)
                n, shift = 0, 0
        return dict(zip(numbers[1::2], numbers[2::2]))

    def test_an_edit_may_not_replace_the_whole_document(self):
        self.put("d.md", "all of it")
        status, _ = self.edit("d.md", {"op": "replace", "anchor": "all of it", "text": "gone"})
        self.assertEqual(status, 400)
        self.assertEqual(self.text("d.md"), "all of it")

    def test_a_missing_or_deleted_document_is_not_found(self):
        status, _ = self.edit("nope.md", {"op": "append", "text": "x"})
        self.assertEqual(status, 404)
        self.put("e.md", "here")
        self.server.request("POST", "/api/delete", {"path": "e.md"})
        status, _ = self.edit("e.md", {"op": "append", "text": "x"})
        self.assertEqual(status, 404)

    def test_an_edit_keeps_what_the_owner_typed_in_an_open_tab(self):
        """The point of the feature: the owner types at the end in a live tab,
        unsaved, while Rodin inserts near the top. Both survive."""
        self.put("live.md", "Intro.\n\nBody.\n")
        _, body, _ = self.server.request("GET", "/api/doc?collab=1&path=live.md")
        seed = json.loads(body)["yseed"]
        tab = Doc()
        tab.apply_update(base64.b64decode(seed))
        text = tab.get("content", type=Text)
        before = tab.get_state()
        text.insert(len(str(text).encode()), "Typed by the owner.\n")
        update = base64.b64encode(tab.get_update(before)).decode()
        status, _, _ = self.server.request("POST", "/api/yupdate", {"path": "live.md", "update": update, "v": 2})
        self.assertEqual(status, 200)

        status, body = self.edit("live.md", {"op": "insert_after", "anchor": "Intro.\n", "text": "Added by Rodin.\n"})
        self.assertEqual(status, 200, body)
        expected = "Intro.\nAdded by Rodin.\n\nBody.\nTyped by the owner.\n"
        self.assertEqual(self.text("live.md", live=True), expected)
        self.assertEqual(self.text("live.md"), expected)


    def test_a_tab_may_send_an_update_again_and_send_several_as_one(self):
        """A tab whose update got no answer sends it again, and after a spell offline sends what it typed as one
        update. Neither doubles or loses text."""
        self.put("resend.md", "Start.\n")
        _, body, _ = self.server.request("GET", "/api/doc?collab=1&path=resend.md")
        tab = Doc()
        tab.apply_update(base64.b64decode(json.loads(body)["yseed"]))
        text = tab.get("content", type=Text)

        def post(update):
            status, _, _ = self.server.request("POST", "/api/yupdate", {
                "path": "resend.md", "update": base64.b64encode(update).decode(), "v": 2})
            self.assertEqual(status, 200)

        before = tab.get_state()
        text.insert(len(str(text).encode()), "one ")
        first = tab.get_update(before)
        for _ in range(2):
            post(first)
        self.assertEqual(self.text("resend.md", live=True), "Start.\none ")

        before = tab.get_state()
        for word in ("two ", "three "):
            text.insert(len(str(text).encode()), word)
        both = tab.get_update(before)
        for _ in range(2):
            post(both)
        self.assertEqual(self.text("resend.md", live=True), "Start.\none two three ")

    def test_an_update_for_another_session_is_refused(self):
        """A tab that sends an update again after the server restarted must not put it into the new session."""
        self.put("sess.md", "Start.\n")
        _, body, _ = self.server.request("GET", "/api/doc?collab=1&path=sess.md")
        opened = json.loads(body)
        tab = Doc()
        tab.apply_update(base64.b64decode(opened["yseed"]))
        text = tab.get("content", type=Text)
        before = tab.get_state()
        text.insert(len(str(text).encode()), "typed ")
        update = base64.b64encode(tab.get_update(before)).decode()

        def post(session):
            status, _, _ = self.server.request("POST", "/api/yupdate", {"path": "sess.md", "update": update, "v": 2, "session": session})
            return status

        self.assertEqual(post("another"), 409)
        self.assertEqual(self.text("sess.md", live=True), "Start.\n")
        self.assertEqual(post(opened["ysession"]), 200)
        self.assertEqual(self.text("sess.md", live=True), "Start.\ntyped ")


class _Sink:
    """A stand-in for the relay's inject webhook that records what listening sends."""

    def __init__(self):
        import http.server
        import threading
        received = self.received = []
        gate = self.gate = threading.Event()      # cleared, it holds back the answer
        gate.set()

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                received.append(json.loads(self.rfile.read(int(self.headers["content-length"])))["text"])
                gate.wait(4)
                self.send_response(200)
                self.end_headers()

            def log_message(self, *_):
                pass

        self.http = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.http.server_port}/webhook/inject"

    def wait(self, count, seconds=5):
        import time
        deadline = time.time() + seconds
        while len(self.received) < count and time.time() < deadline:
            time.sleep(0.05)
        return self.received


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class OutsideEditorTest(unittest.TestCase):
    """An editor that isn't a tab (clients/nvim) writes edits of the exact text it last had from the server."""

    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def put(self, content, **more):
        status, text, _ = self.server.request("PUT", "/api/doc", {"path": "a.py", "content": content, "external": True, **more})
        self.assertEqual(status, 200, text)

    def live(self):
        return json.loads(self.server.request("GET", "/api/doc?path=a.py&collab=1")[1])["content"]

    def test_going_back_to_the_text_the_session_started_from(self):
        self.put("print(3)\n")
        self.live()                                   # the session starts from this text
        self.put("print(33)\n", base="print(3)\n", exact=True)
        self.put("print(3)\n", base="print(33)\n", exact=True)
        self.assertEqual(self.live(), "print(3)\n")

    def test_with_nobody_else_writing_the_document_is_what_was_typed(self):
        rng, words = random.Random(5), ["a\n", "b\n", "ab\n", "\n", "    ", "x"]
        text = "a\nb\n"
        self.put(text)
        self.live()
        for step in range(150):
            at = rng.randrange(len(text) + 1)
            new = text[:at] + (rng.choice(words) if rng.random() < .6 else "") + text[at + rng.randrange(4):]
            self.put(new, base=text, exact=True)
            self.assertEqual(self.live(), new, f"step {step}")
            text = new


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class AssistantWholeDocumentTest(unittest.TestCase):
    """A whole-document write the assistant makes is its own, not the owner's."""

    @classmethod
    def setUpClass(cls):
        cls.sink = _Sink()
        cls.server = Server(env_extra={"LISTEN_INJECT_URL": cls.sink.url, "LISTEN_SETTLE_S": "0.3",
                                       "LISTEN_MIN_INTERVAL_S": "0"})
        status, _, _ = cls.server.request("PUT", "/api/listening", {"listening": True})
        assert status == 200

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.sink.http.shutdown()

    def put(self, body):
        status, text, _ = self.server.request("PUT", "/api/doc", body)
        return status, text

    def test_a_new_document_the_assistant_writes_is_not_reported_as_the_owners(self):
        status, _ = self.put({"path": "goals.md", "content": "Assistant drafted this charter.\n",
                              "author": "assistant"})
        self.assertEqual(status, 200)
        before = len(self.sink.received)
        status, _ = self.put({"path": "goals.md",
                              "content": "Assistant drafted this charter.\nThe owner added a line.\n"})
        self.assertEqual(status, 200)
        sent = "\n".join(self.sink.wait(before + 1)[before:])
        self.assertIn("The owner added a line.", sent)
        self.assertNotIn("+Assistant drafted", sent, "the assistant's own text came back as the owner's")

    def test_an_unknown_author_is_refused(self):
        status, _ = self.put({"path": "x.md", "content": "x", "author": "someone"})
        self.assertEqual(status, 400)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class AssistantEditListeningTest(unittest.TestCase):
    """An anchored edit moves the listening baseline past the assistant's words
    and only those: where it cannot do so exactly, the baseline is left alone."""

    @classmethod
    def setUpClass(cls):
        cls.sink = _Sink()
        cls.server = Server(env_extra={"LISTEN_INJECT_URL": cls.sink.url, "LISTEN_SETTLE_S": "1.5",
                                       "LISTEN_MIN_INTERVAL_S": "0"})
        status, _, _ = cls.server.request("PUT", "/api/listening", {"listening": True})
        assert status == 200

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.sink.http.shutdown()

    def put(self, path, content):
        status, body, _ = self.server.request("PUT", "/api/doc", {"path": path, "content": content})
        self.assertEqual(status, 200, body)

    def edit(self, path, *ops):
        status, body, _ = self.server.request("POST", "/api/doc/edit", {"path": path, "ops": list(ops)})
        return status, json.loads(body)

    def seen(self, path, content):
        """Save `content` and wait until the model has been told, so it is the baseline."""
        count = len(self.sink.received)
        self.put(path, content)
        self.assertEqual(len(self.sink.wait(count + 1, seconds=10)), count + 1)

    def next_diff(self, count):
        received = self.sink.wait(count + 1, seconds=10)
        self.assertEqual(len(received), count + 1, "nothing was sent")
        return received[count]

    def test_a_miss_in_the_batch_does_not_stop_the_applied_edits_moving_the_baseline(self):
        self.seen("miss.md", "Alpha line.\nBeta line.\n")
        count = len(self.sink.received)
        self.put("miss.md", "Alpha line.\nBeta line.\nThe owner's line.\n")
        status, body = self.edit("miss.md", {"op": "replace", "anchor": "Alpha", "text": "ALPHA"},
                                 {"op": "replace", "anchor": "Nowhere", "text": "x"})
        self.assertEqual(status, 200, body)
        sent = self.next_diff(count)
        self.assertIn("+The owner's line.", sent)
        self.assertNotIn("ALPHA", sent, "the assistant's own words came back as the owner's")

    def test_replace_all_moves_the_baseline_past_every_span_it_changed(self):
        self.seen("all.md", "foo and foo\nbar\n")
        count = len(self.sink.received)
        self.put("all.md", "foo and foo\nbar\nThe owner's line.\n")
        status, body = self.edit("all.md", {"op": "replace", "anchor": "foo", "text": "baz", "replace_all": True})
        self.assertEqual(status, 200, body)
        sent = self.next_diff(count)
        self.assertIn("+The owner's line.", sent)
        self.assertNotIn("baz", sent)

    def test_a_replace_all_that_matches_differently_in_the_baseline_leaves_it_alone(self):
        """The owner renamed the first Ana himself, so the document has two left for
        the assistant to change and the baseline has three. Moving the baseline past
        three would make it equal the document and his rename would never be reported."""
        self.seen("rename.md", "Ana met Ana. Ana left.\n")
        count = len(self.sink.received)
        self.put("rename.md", "Bea met Ana. Ana left.\n")
        status, body = self.edit("rename.md", {"op": "replace", "anchor": "Ana", "text": "Bea", "replace_all": True})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["results"][0]["count"], 2)
        sent = self.next_diff(count)
        self.assertIn("-Ana met Ana. Ana left.", sent)
        self.assertIn("+Bea met Bea. Bea left.", sent)

    def test_an_edit_whose_anchor_is_not_in_the_baseline_leaves_it_alone(self):
        self.seen("gone.md", "Old line.\n")
        count = len(self.sink.received)
        self.put("gone.md", "Old line.\nThe owner added a marker.\n")
        status, body = self.edit("gone.md", {"op": "replace", "anchor": "a marker", "text": "MARKED"})
        self.assertEqual(status, 200, body)
        self.assertIn("+The owner added MARKED.", self.next_diff(count))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class LiveOnlyTest(unittest.TestCase):
    def test_a_deleted_document_is_served_unless_only_a_live_one_is_asked_for(self):
        server = Server()
        self.addCleanup(server.stop)

        def get(query):
            status, body, _ = server.request("GET", f"/api/doc?{query}")
            return status, json.loads(body)

        server.request("PUT", "/api/doc", {"path": "gone.md", "content": "old"})
        self.assertEqual(get("path=gone.md&live=1")[1]["content"], "old")
        server.request("POST", "/api/delete", {"path": "gone.md"})
        status, body = get("path=gone.md")
        self.assertEqual((status, body["content"]), (200, "old"), "the pages still read it")
        self.assertEqual(get("path=gone.md&live=1"), (410, {"detail": "that document is deleted"}))
        self.assertEqual(get("path=gone.md&live=1&collab=1")[0], 410)
        self.assertEqual(get("path=never.md&live=1")[0], 404)
        # A new document at the name, as the adapter makes one: the deleted text stays in the history.
        status, _, _ = server.request("PUT", "/api/doc", {"path": "gone.md", "content": "new", "create": True,
                                                          "external": True, "author": "assistant"})
        self.assertEqual((status, get("path=gone.md&live=1")[1]["content"]), (200, "new"))
        versions = json.loads(server.request("GET", "/api/history?path=gone.md")[1])["versions"]
        self.assertEqual(len(versions), 2)


if __name__ == "__main__":
    unittest.main()
