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
        self.assertTrue(out["page"].startswith("unknown"))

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


class TokenTest(Case):
    token = "t"

    def test_a_caller_with_no_token_is_refused(self):
        self.assertEqual(self.call("POST", "/api/show", {"path": "plan.md"}, headers={})[0], 401)


class GuestTest(Case):
    env = {"WRITER_GUEST": "1"}

    def test_a_guest_instance_has_none_of_it(self):
        self.put()
        self.show(expect=404, path="plan.md")


class SchoolTest(Case):
    token = "t"
    env = SCHOOL_ENV

    def test_a_school_instance_has_none_of_it(self):
        self.assertEqual(self.call("POST", "/api/show", {"path": "plan.md"})[0], 404)


if __name__ == "__main__":
    unittest.main()
