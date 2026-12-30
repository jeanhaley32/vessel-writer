"""The owner's panes for the assistant (/api/panes), against a real server process, with the page stood in for."""
import json
import threading
import unittest
import urllib.request

from test_auth import Server
from test_school import SCHOOL_ENV
from test_tour import TOKEN, Case, Stream


class Page(threading.Thread):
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
                if event.get("type") in ("panes_ask", "panes_do"):
                    self.heard.append(event)
                    self.case.call("POST", "/api/panes/answer", {"id": event["id"], "page": "p1", **self.says})
        except (OSError, ValueError, AttributeError):
            pass


class Panes(Case):
    env = {}

    def test_what_the_pages_say_is_told_the_one_in_use_first(self):
        self.assertEqual(self.call("GET", "/api/panes")[1], {"windows": [], "follow": True})
        Page(self, {"in_use": True, "panes": [{"pane": "main"}]})
        self.assertEqual(self.call("GET", "/api/panes")[1]["windows"], [{"in_use": True, "panes": [{"pane": "main"}]}])
        self.assertEqual(self.call("POST", "/api/panes/answer", {"id": "old", "page": "p1"})[1], {"ok": False})

    def test_a_change_is_asked_of_the_pages_and_comes_back_in_words(self):
        self.call("PUT", "/api/doc", {"path": "A.md", "content": "a"})
        self.assertEqual(self.call("POST", "/api/panes/do", {"do": "open", "path": "A.md"})[1]["done"], False)
        page = Page(self, {"done": False, "reason": "document"})
        self.assertEqual(self.call("POST", "/api/panes/do", {"do": "open", "path": "A.md", "side": "left"})[1]["reason"], "the cursor was in the document, not the chat")
        self.assertEqual({k: page.heard[0][k] for k in ("do", "path", "side")}, {"do": "open", "path": "A.md", "side": "left"})
        self.call("POST", "/api/show/follow", {"follow": False})
        self.assertIn("Follow", self.call("POST", "/api/panes/do", {"do": "use", "pane": "main"})[1]["reason"])
        self.call("GET", "/api/panes")
        self.assertEqual([e.get("closely") for e in page.heard], [None, False])

    def test_what_is_wrong_is_refused(self):
        for bad, status in (({}, 400), ({"do": "burn"}, 400), ({"do": "open"}, 400), ({"do": "open", "path": "None.md"}, 404), ({"do": "move", "tab": "A.md", "to": "main", "side": "up"}, 400),
                            ({"do": "close", "tab": 7}, 400), ({"do": "use", "pane": "x" * 600}, 400)):
            self.assertEqual(self.call("POST", "/api/panes/do", bad)[0], status, bad)


class Others(unittest.TestCase):
    def test_a_guest_and_a_school_instance_have_none_of_it(self):
        for env in ({"WRITER_GUEST": "1"}, SCHOOL_ENV):
            server = Server(token="t", env_extra=env)
            self.addCleanup(server.stop)
            for method, path in (("GET", "/api/panes"), ("POST", "/api/panes/do"), ("POST", "/api/panes/answer")):
                self.assertEqual(server.request(method, path, {} if method == "POST" else None, headers=TOKEN)[0], 404, path)


del Case
if __name__ == "__main__":
    unittest.main()
