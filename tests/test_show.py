"""The assistant showing a passage (/api/show), against a real server process. A page is stood in for by a thread.

    .venv/bin/python -m unittest discover -s tests -p 'test_show.py'
"""
import contextlib
import json
import socket
import threading
import time
import unittest
import urllib.request

from test_auth import Server, auth
from test_morning import day, morning, need
from test_school import SCHOOL_ENV

DOC = """# Plan

Intro with a repeated phrase here.

## The **second** part

The quick brown fox
jumps over the lazy dog.

```sh
# not a heading
make all
```

Then a repeated phrase there, 𝔘 and after.
"""


class Stream(threading.Thread):
    """A page's event stream: what the server said, in order."""

    def __init__(self, base, headers=None):
        super().__init__(daemon=True)
        self.events = []
        self.answer = urllib.request.urlopen(urllib.request.Request(base + "/api/comments/stream", headers=headers or {}), timeout=30)
        self.start()

    def close(self):
        """Closing under a blocked read waits for the server's next keepalive: the socket is shut first."""
        with contextlib.suppress(OSError):
            self.answer.fp.raw._sock.shutdown(socket.SHUT_RDWR)
        self.join(5)
        self.answer.close()

    def run(self):
        try:
            for line in self.answer:
                if line.startswith(b"data: "):
                    self.events.append(json.loads(line[6:]))
        except (OSError, ValueError, AttributeError):
            pass

    def next(self, after=0, type="show"):
        for _ in range(500):
            found = [e for e in self.events[after:] if e["type"] == type]
            if found:
                return found[0]
            time.sleep(0.01)
        raise AssertionError(f"no {type} event: {self.events}")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Case(unittest.TestCase):
    token = None
    env = {}

    def setUp(self):
        self.server = Server(token=self.token, env_extra=self.env)
        self.addCleanup(self.server.stop)
        self.headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}

    def call(self, method, path, body=None, headers=None):
        status, raw, _ = self.server.request(method, path, body, headers=self.headers if headers is None else headers)
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, raw

    def put(self, path="plan.md", content=DOC):
        self.assertEqual(self.call("PUT", "/api/doc", {"path": path, "content": content})[0], 200)

    def show(self, expect=200, **body):
        status, out = self.call("POST", "/api/show", body)
        self.assertEqual(status, expect, out)
        return out

    def listen(self):
        stream = Stream(self.server.base, self.headers)
        self.addCleanup(stream.close)
        return stream


class FindingTest(Case):
    def setUp(self):
        super().setUp()
        self.put()

    def event(self, **body):
        stream = self.listen()
        out = self.show(path="plan.md", **body)
        return out, stream.next()

    def test_passages_are_numbered_and_found_in_the_text(self):
        out, event = self.event(passages=[{"quote": "brown fox jumps", "note": " a  few\nwords "}, {"quote": "not there"},
                                          {"quote": "make all"}])
        self.assertEqual(out["passages"], [{"number": 1, "found": True, "times": 1}, {"number": 2, "found": False, "times": 0},
                                           {"number": 3, "found": True, "times": 1}])
        self.assertEqual(event["passages"], [{"n": 1, "line": 7, "col": 10, "quote": "brown fox\njumps", "note": "a few words"},
                                             {"n": 3, "line": 12, "col": 0, "quote": "make all"}])
        self.assertEqual(event["section"], "The **second** part")
        self.assertEqual((out["shown"], out["pages"]), (None, 1))

    def test_a_quote_found_more_than_once_is_said_and_can_be_chosen(self):
        out, event = self.event(passages=[{"quote": "repeated phrase"}, {"quote": "repeated phrase", "occurrence": 2},
                                          {"quote": "repeated phrase", "before": "Then  a"}, {"quote": "repeated phrase", "occurrence": 3}])
        self.assertEqual([p["times"] for p in out["passages"]], [2, 2, 1, 2])
        self.assertEqual([p["found"] for p in out["passages"]], [True, True, True, False])
        self.assertEqual([p["line"] for p in event["passages"]], [3, 15, 15])

    def test_a_column_is_counted_as_the_browser_counts(self):
        _, event = self.event(quote="and after")
        self.assertEqual(event["target"], {"line": 15, "col": len("Then a repeated phrase there, ") + 3, "quote": "and after"})

    def test_a_heading_is_found_by_its_words_and_not_in_a_code_block(self):
        out, event = self.event(heading="the second part")
        self.assertEqual((out["heading_found"], event["heading"]), (True, {"line": 5, "to": 16}))
        self.assertFalse(self.show(path="plan.md", heading="not a heading")["heading_found"])

    def test_windows_line_ends_read_as_the_editor_reads_them(self):
        self.put("crlf.md", "# A\r\n\r\none two\r\nthree\r\n")
        stream = self.listen()
        self.show(path="crlf.md", passages=[{"quote": "two\nthree"}])
        self.assertEqual(stream.next()["passages"][0], {"n": 1, "line": 3, "col": 4, "quote": "two\nthree"})

    def test_what_is_asked_is_checked(self):
        for body in ({}, {"path": "plan.md", "passages": [{"quote": "a"}] * 9}, {"path": "plan.md", "passages": [{}]},
                     {"path": "plan.md", "passages": [{"quote": "x" * 1001}]}, {"path": "plan.md", "passages": [{"quote": "a", "note": "n" * 81}]},
                     {"path": "plan.md", "passages": "a"}, {"path": "plan.md", "quote": 3}, {"path": "plan.md", "clear": "yes"},
                     {"path": "plan.md", "quote": "a", "occurrence": 0}):
            self.show(expect=400, **body)
        self.show(expect=404, path="nothing.md")
        self.assertEqual(self.call("POST", "/api/delete", {"path": "plan.md"})[0], 200)
        self.show(expect=404, path="plan.md")

    def test_nothing_of_it_is_written_into_the_document(self):
        before = self.call("GET", "/api/history?path=plan.md")[1]
        self.show(path="plan.md", passages=[{"quote": "quick"}])
        self.assertEqual(self.call("GET", "/api/doc?path=plan.md")[1]["content"], DOC)
        self.assertEqual(self.call("GET", "/api/history?path=plan.md")[1], before)
        self.assertEqual(self.call("GET", "/api/comments?path=plan.md")[1]["comments"], [])


class ReportTest(Case):
    """What the pages answer, as the caller is told it. The pages are stood in for by streams and posted answers."""

    def setUp(self):
        super().setUp()
        self.put()

    def pages(self, n):
        return [self.listen() for _ in range(n)]

    def reported(self, stream, *answers, **body):
        """A show, answered by pages: each a dict, or a number of seconds to wait first."""
        box, after = {}, len(stream.events)
        thread = threading.Thread(target=lambda: box.update(self.show(**{"path": "plan.md", **body})))
        started = time.monotonic()
        thread.start()
        ident = stream.next(after=after)["id"]
        for said in answers:
            if isinstance(said, (int, float)):
                time.sleep(said)
                continue
            self.assertEqual(self.call("POST", "/api/show/answer", {"id": ident, **said})[0], 200, said)
        thread.join(20)
        box["took"] = time.monotonic() - started
        return box

    def test_no_page_open_is_said_at_once(self):
        started = time.monotonic()
        out = self.show(path="plan.md")
        self.assertEqual((out["shown"], out["reason"], out["pages"]), (False, "no page of the writer was open", 0))
        self.assertLess(time.monotonic() - started, 2)

    def test_a_page_that_says_nothing_is_no_answer_and_not_a_failure(self):
        stream, = self.pages(1)
        out = self.reported(stream)
        self.assertEqual((out["shown"], out["pages"], out["answered"]), (None, 1, 0))
        self.assertIn("no answer: 1 page connected and none answered", out["reason"])
        self.assertIn("older version", out["reason"])

    def test_one_page_that_showed_it_is_success_whatever_the_others_say(self):
        stream, _ = self.pages(2)
        out = self.reported(stream, {"page": "a", "shown": False, "reason": "away"},
                            {"page": "b", "shown": True, "view": "preview", "lit": [1], "missed": [{"n": 2, "why": "unmarked"}]},
                            passages=[{"quote": "quick"}, {"quote": "lazy"}, {"quote": "not there"}])
        self.assertEqual((out["shown"], out["reason"], out["view"], out["lit"]), (True, "shown in the rendered view", "preview", [1]))
        self.assertEqual([m["number"] for m in out["missed"]], [2, 3])
        self.assertEqual(out["missed"][1]["why"], "not found in the document")
        self.assertLess(out["took"], 2.5)

    def test_the_page_in_use_gives_the_reason(self):
        stream, _ = self.pages(2)
        out = self.reported(stream, {"page": "a", "shown": False, "reason": "away"}, {"page": "b", "shown": False, "reason": "document"})
        self.assertEqual((out["shown"], out["reason"]), (False, "the cursor was in the document, not the chat"))
        out = self.reported(stream, {"page": "a", "shown": False, "reason": "morning"})
        self.assertEqual(out["reason"], "the focus was on the Morning page, not in the chat or a conversation there (1 page more did not answer)")

    def test_a_page_opening_the_document_is_waited_for_longer(self):
        stream, = self.pages(1)
        out = self.reported(stream, {"page": "a", "opening": True}, 4, {"page": "a", "shown": True, "view": "editor"})
        self.assertEqual((out["shown"], out["reason"]), (True, "shown in the editor"))

    def test_the_wait_holds_nothing_else_up(self):
        stream, = self.pages(1)
        box = {}
        thread = threading.Thread(target=lambda: box.update(self.show(path="plan.md")))
        thread.start()
        stream.next()
        started = time.monotonic()
        self.assertEqual(self.call("GET", "/api/structure")[0], 200)
        self.assertLess(time.monotonic() - started, 1)
        thread.join(10)

    def test_opened_with_nothing_asked_for_in_it_is_not_success(self):
        stream, = self.pages(1)
        out = self.reported(stream, {"page": "a", "shown": True, "view": "editor"}, passages=[{"quote": "not there"}])
        self.assertEqual((out["shown"], out["reason"]), (False, "the document was opened, but nothing that was asked for was found in it"))

    def test_clear_is_answered_the_same_way(self):
        stream, = self.pages(1)
        box = {}
        thread = threading.Thread(target=lambda: box.update(self.show(clear=True)))
        thread.start()
        ident = stream.next()["id"]
        self.call("POST", "/api/show/answer", {"id": ident, "page": "a", "shown": True})
        thread.join(10)
        self.assertEqual((box["shown"], box["reason"], box["pages"]), (True, "the marks are off", 1))

    def test_an_answer_is_a_code_and_numbers_and_nothing_else(self):
        stream, = self.pages(1)
        box = {}
        thread = threading.Thread(target=lambda: box.update(self.show(path="plan.md")))
        thread.start()
        ident = stream.next()["id"]
        for said in ({"shown": False, "reason": "they were reading mail"}, {"shown": False}, {"shown": True, "lit": ["a"]},
                     {"shown": True, "missed": [{"n": 1, "why": "text"}]}, {"shown": "yes"}):
            self.assertEqual(self.call("POST", "/api/show/answer", {"id": ident, "page": "a", **said})[0], 400, said)
        self.call("POST", "/api/show/answer", {"id": ident, "page": "a", "shown": True, "extra": "text"})
        thread.join(10)
        self.assertNotIn("extra", box)
        self.assertEqual(self.call("POST", "/api/show/answer", {"id": ident, "page": "a", "shown": True})[1], {"ok": False})


class FollowTest(Case):
    def test_follow_is_on_until_the_owner_turns_it_off_and_every_page_is_told(self):
        self.put()
        self.assertEqual(self.call("GET", "/api/show")[1], {"follow": True})
        stream = self.listen()
        self.assertEqual(self.call("POST", "/api/show/follow", {"follow": False})[0], 200)
        self.assertFalse(stream.next(type="show_follow")["follow"])
        self.assertEqual(self.call("GET", "/api/show")[1], {"follow": False})
        started = time.monotonic()
        out = self.show(path="plan.md", passages=[{"quote": "quick"}])
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual((out["shown"], out["reason"], out["pages"]), (False, "the owner has Follow switched off", 1))
        self.assertEqual([e["type"] for e in stream.events], ["show_follow"])
        self.assertEqual(self.call("POST", "/api/show/follow", {"follow": "no"})[0], 400)


class MorningTest(Case):
    """The Morning page pointed at, and a row of it."""
    env = {"WRITER_FEATURES_ON": "morning"}

    def setUp(self):
        super().setUp()
        for back in (1, 0):
            self.assertEqual(self.call("PUT", f"/api/morning/{day(back)}", morning(day(back), needs=("disk", need("own", private=True))))[0], 200)

    def test_the_page_is_told_the_day_and_the_row_and_what_it_did_is_handed_on(self):
        stream = self.listen()
        for body, want in (({}, (day(), True, None, "")), ({"date": day(1), "row": "disk"}, (day(1), False, "needs", "disk")),
                           ({"row": "a1"}, (day(), True, "alerts", "a1"))):
            box, after = {}, len(stream.events)
            thread = threading.Thread(target=lambda: box.update(self.show(morning=True, **body)))
            thread.start()
            event = stream.next(after=after, type="show_morning")
            self.assertEqual((event["date"], event["latest"], event["part"], event["row"]), want)
            self.call("POST", "/api/show/answer", {"id": event["id"], "page": "a", "shown": True})
            thread.join(10)
            self.assertEqual(box, {"ok": True, "date": want[0], "shown": True, "reason": "shown on the Morning page", "pages": 1, "answered": 1})

    def test_what_is_not_there_is_an_error(self):
        self.show(expect=404, morning=True, date="2001-01-01")
        self.show(expect=404, morning=True, row="nothing")
        self.show(expect=400, morning=True, date="yesterday")
        self.show(expect=400, morning=True, path="plan.md")

    def test_a_private_row_is_not_shown_while_they_are_hidden_and_not_named(self):
        self.call("POST", "/api/morning/private", {"hide": True})
        stream = self.listen()
        out = self.show(morning=True, row="own")
        self.assertEqual((out["shown"], out["reason"]), (False, "that is private, and Hide private is on"))
        self.assertEqual(set(out), {"ok", "date", "shown", "reason", "pages", "answered"})
        self.assertEqual(stream.events, [])

    def test_follow_or_the_feature_switched_off_is_said(self):
        self.call("POST", "/api/show/follow", {"follow": False})
        self.assertEqual(self.show(morning=True)["reason"], "the owner has Follow switched off")
        self.call("POST", "/api/features", {"set": {"morning": False}})
        out = self.show(morning=True)
        self.assertEqual((out["shown"], out["reason"]), (False, "the Morning page is switched off"))


class NumberTest(Case):
    def test_how_many_were_asked_for_is_said_to_the_pages(self):
        self.put()
        stream = self.listen()
        self.show(path="plan.md", passages=[{"quote": "quick"}, {"quote": "not there"}])
        event = stream.next()
        self.assertEqual((event["of"], [p["n"] for p in event["passages"]]), (2, [1]))


class TokenTest(Case):
    token = "t"

    def test_only_the_owner_turns_follow(self):
        self.assertEqual(self.call("POST", "/api/show/follow", {"follow": False})[0], 403)

    def test_a_caller_with_no_token_is_refused(self):
        self.assertEqual(self.call("POST", "/api/show", {"path": "plan.md"}, headers={})[0], 401)


class GuestTest(Case):
    token = "t"
    env = {"WRITER_GUEST": "1"}

    def test_a_guest_instance_has_none_of_it(self):
        self.put()
        self.show(expect=404, path="plan.md")
        self.assertEqual(self.call("GET", "/api/show")[0], 404)


class SchoolTest(Case):
    token = "t"
    env = SCHOOL_ENV

    def test_a_school_instance_has_none_of_it(self):
        self.assertEqual(self.call("POST", "/api/show", {"path": "plan.md"})[0], 404)


if __name__ == "__main__":
    unittest.main()
