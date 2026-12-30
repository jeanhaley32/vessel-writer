"""Code in the conversation (/api/code/...), against a real server process, with the page and VS Code stood in for."""
import json
import threading
import time
import unittest
import urllib.request

from test_tour import TOKEN, VSCODE, Case, Stream  # noqa: F401
from test_auth import Server


class Page(threading.Thread):
    """A page: it answers each event of the two kinds with `says`."""

    def __init__(self, case, says):
        super().__init__(daemon=True)
        self.case, self.says, self.heard = case, says, []
        self.answer = urllib.request.urlopen(case.server.base + "/api/comments/stream", timeout=30)
        self.start()
        case.addCleanup(self.close)

    close = Stream.close

    def run(self):
        try:
            for line in self.answer:
                event = json.loads(line[6:]) if line.startswith(b"data: ") else {}
                if event.get("type") in ("code_ask", "show_code"):
                    self.heard.append(event)
                    self.case.call("POST", "/api/show/answer", {"id": event["id"], "page": "p1", **self.says})
        except (OSError, ValueError, AttributeError):
            pass


ASK = {"file": "/srv/example/app.py", "lines": [3, 4], "text": "def a():\n    pass\n"}
LOOK = {"file": "/srv/example/app.py", "lines": [3, 4]}


class CodeView(Case):
    def test_lines_go_to_the_page_with_where_they_are_from(self):
        page = Page(self, {"shown": True})
        self.assertEqual(self.call("POST", "/api/code/ask", ASK), (200, {"ok": True, "taken": True}))
        self.assertEqual(page.heard[0]["quote"], "/srv/example/app.py, lines 3 to 4\ndef a():\n    pass")
        self.call("POST", "/api/code/ask", {**ASK, "lines": [3, 3], "side": "before", "text": "x" * 80 + "\n" + "y" * 5000})
        self.assertEqual(page.heard[1]["quote"], "/srv/example/app.py, line 3 (as it was before)\n" + "x" * 80 + "\n… (cut here)")

    def test_the_owner_hears_when_no_page_took_them(self):
        self.assertFalse(self.call("POST", "/api/code/ask", ASK)[1]["taken"])
        Page(self, {"shown": False, "reason": "away"})
        answer = self.call("POST", "/api/code/ask", ASK)[1]
        self.assertFalse(answer["taken"])
        self.assertIn("no writer page", answer["why"])

    def test_what_is_wrong_is_refused(self):
        for bad in ({"file": "app.py"}, {"lines": [4, 3]}, {"lines": None}, {"text": "  "}, {"side": "left"}):
            self.assertEqual(self.call("POST", "/api/code/ask", {**ASK, **bad})[0], 400, bad)
        self.assertEqual(self.call("POST", "/api/code/show", {**LOOK, "file": 7})[0], 400)

    def look(self):
        """Asks, on another thread; answers with where the answer will be."""
        out = []
        thread = threading.Thread(target=lambda: out.append(self.call("POST", "/api/code/show", LOOK)[1]))
        thread.start()
        return thread, out

    def sent(self, stream):
        for _ in range(500):
            for tour in stream.looks:
                return tour
            time.sleep(0.01)
        self.fail("VS Code was not told")

    def test_lines_are_shown_where_the_page_and_vs_code_both_say_so(self):
        Page(self, {"shown": True})
        for said, want in (({"ok": True}, (True, "shown in VS Code")), ({"ok": False, "why": "no such file"}, (False, "no such file"))):
            thread, out = self.look()
            time.sleep(0.3)
            stream = Looks(self.server.base)      # it was only starting: it is told on connecting
            look = self.sent(stream)
            self.assertEqual((look["file"], look["lines"]), (LOOK["file"], LOOK["lines"]))
            self.assertEqual(self.call("POST", "/api/code/shown", {"id": "other", "ok": True})[1], {"ok": False})
            self.assertEqual(self.call("POST", "/api/code/shown", {"id": look["id"], **said})[1], {"ok": True})
            thread.join(5)
            stream.close()
            self.assertEqual((out[0]["shown"], out[0]["reason"]), want)
        stream = Looks(self.server.base)
        time.sleep(0.2)
        self.assertEqual(stream.looks, [])      # and not of one that is over
        stream.close()

    def test_a_page_that_will_not_keeps_vs_code_out_of_it(self):
        Page(self, {"shown": False, "reason": "editor"})
        stream = Looks(self.server.base)
        answer = self.call("POST", "/api/code/show", LOOK)[1]
        self.assertEqual((answer["shown"], answer["reason"]), (False, "the cursor was in VS Code, not the chat"))
        self.call("POST", "/api/show/follow", {"follow": False})
        self.assertIn("Follow", self.call("POST", "/api/code/show", LOOK)[1]["reason"])
        self.assertEqual(stream.looks, [])
        stream.close()


class Looks(Stream):
    def __init__(self, base):
        self.looks = []
        super().__init__(base)

    def run(self):
        name = b""
        try:
            for line in self.answer:
                if line.startswith(b"event: "):
                    name = line[7:].strip()
                elif line.startswith(b"data: ") and name == b"look":
                    self.looks.append(json.loads(line[6:]))
        except (OSError, ValueError, AttributeError):
            pass


class Without(unittest.TestCase):
    def test_there_is_none_of_it_without_vs_code(self):
        server = Server()
        self.addCleanup(server.stop)
        self.assertEqual(server.request("POST", "/api/code/show", LOOK)[0], 404)


del Case
if __name__ == "__main__":
    unittest.main()
