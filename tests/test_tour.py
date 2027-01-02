"""Guided tours of code changes (/api/tour), against a real server process. VS Code is stood in for by a thread and a
POST. Everything in the tours is invented.

    .venv/bin/python -m unittest discover -s tests -p 'test_tour.py'
"""
import contextlib
import json
import os
import socket
import threading
import time
import unittest
import urllib.request

from test_auth import Server, auth
from test_edit import _Sink
from test_school import SCHOOL_ENV

VSCODE = {"WRITER_VSCODE_URL": "/code/", "WRITER_FEATURES_ON": "code"}
TOKEN = {"Authorization": "Bearer t"}


def stop(n, **more):
    return {"title": f"Stop {n}", "note": f"Note on `thing{n}`.", "file": f"src/part{n}.py", "lines": [n, n + 2], **more}


def tour(ident="t1", stops=3, **more):
    return {"id": ident, "title": "The widget change", "repo": "/srv/example/widgets", "base": "main~2", "head": None,
            "stops": [stop(n) for n in range(1, stops + 1)] if isinstance(stops, int) else stops, **more}


class Stream(threading.Thread):
    """VS Code's event stream: the tours it was sent, in order."""

    def __init__(self, base):
        super().__init__(daemon=True)
        self.tours, self.names = [], []
        self.answer = urllib.request.urlopen(base + "/api/tour/stream", timeout=30)
        self.start()

    def close(self):
        with contextlib.suppress(OSError):
            self.answer.fp.raw._sock.shutdown(socket.SHUT_RDWR)
        self.join(5)
        self.answer.close()

    def run(self):
        try:
            for line in self.answer:
                if line.startswith(b"event: "):
                    self.names.append(line[7:].decode().strip())
                elif line.startswith(b"data: "):
                    self.tours.append(json.loads(line[6:])["tour"])
        except (OSError, ValueError, AttributeError):
            pass

    def wait(self, count):
        for _ in range(500):
            if len(self.tours) >= count:
                return self.tours
            time.sleep(0.01)
        raise AssertionError(f"{len(self.tours)} events, not {count}: {self.tours}")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Case(unittest.TestCase):
    env = VSCODE

    def setUp(self):
        self.server = Server(env_extra=self.env)
        self.addCleanup(self.server.stop)

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, raw

    def ok(self, method, path, body=None):
        status, out = self.call(method, path, body)
        self.assertEqual(status, 200, out)
        return out

    def post(self, value=None):
        return self.ok("POST", "/api/tour", value or tour())

    def read(self):
        return self.ok("GET", "/api/tour")["tour"]

    def listen(self):
        stream = Stream(self.server.base)
        self.addCleanup(stream.close)
        return stream

    def go(self, body, answer=None):
        """Ask for a stop, and answer as VS Code would once it has heard of it. (status, what came back)"""
        stream = self.listen()
        stream.wait(1)
        got = []
        asking = threading.Thread(target=lambda: got.append(self.call("POST", "/api/tour/go", body)))
        asking.start()
        if answer is not None:
            now = stream.wait(2)[-1]
            self.ok("POST", "/api/tour/shown", {"id": now["id"], "n": now["at"], **answer})
        asking.join(15)
        return got[0]


class ChecksTest(Case):
    def refused(self, value):
        status, out = self.call("POST", "/api/tour", value)
        self.assertEqual(status, 422, out)
        return "\n".join(out["problems"])

    def test_a_tour_is_stored_as_it_was_put(self):
        self.assertIsNone(self.read())
        self.assertEqual(self.post(), {"ok": True, "id": "t1"})
        value = self.read()
        self.assertEqual((value["at"], value["state"], value["head"]), (1, "open", None))
        self.assertEqual(value["stops"][0], {**stop(1), "side": "after", "messages": []})
        self.post(tour(head="HEAD", stops=[stop(1, side="before")]))
        self.assertEqual((self.read()["head"], self.read()["stops"][0]["side"]), ("HEAD", "before"))

    def test_every_fault_is_said_and_nothing_changes(self):
        self.post()
        said = self.refused({"id": "no spaces here", "title": "", "repo": "relative/folder", "base": "-x", "head": "a b", "at": 2,
                             "stops": [{"title": "x" * 101, "note": "n" * 1501, "file": "../out.py", "lines": [3, 2], "side": "left",
                                        "messages": []},
                                       {"file": "/etc/passwd", "lines": [0, 1], "colour": "red"},
                                       {"title": "T", "note": "N", "file": "a.py", "lines": [1]}, "a stop"]})
        for words in ("id must be", "title is missing", "repo must be an absolute", "base must be a git revision", "head must be a git revision",
                      "'at' is not a field", "title is longer than 100", "note is longer than 1500", "file must be a path inside the repository",
                      "lines must be [from, to]", "side must be before or after", "'messages' is not a field", "'colour' is not a field",
                      "note is missing", "stop 4: must be an object"):
            self.assertIn(words, said)
        self.assertEqual(self.read()["title"], "The widget change")

    def test_the_number_of_stops_is_1_to_60(self):
        self.assertIn("stops is empty", self.refused(tour(stops=0)))
        self.assertIn("61 things, 60 at most", self.refused(tour(stops=61)))
        self.post(tour(stops=60))

    def test_what_is_not_a_tour_at_all(self):
        self.assertIn("must be a JSON object", self.refused([1]))
        status, out = self.call("POST", "/api/tour", {"id": "x" * (300 * 1024)})
        self.assertEqual(status, 413, out)


class GoingTest(Case):
    def test_going_waits_for_vs_code_to_show_it(self):
        self.post()
        self.assertEqual(self.go({"to": "next"}, {"ok": True}), (200, {"ok": True, "at": 2, "shown": True}))
        self.assertEqual(self.go({"n": 3}, {"ok": False, "why": "no such file"}),
                         (200, {"ok": True, "at": 3, "shown": False, "why": "no such file"}))
        self.assertEqual(self.go({"to": "back"}, {"ok": True})[1]["at"], 2)
        self.assertEqual(self.read()["at"], 2)

    def test_one_that_does_not_answer_is_not_said_to_have_failed(self):
        self.post()
        start = time.time()
        status, out = self.go({"to": "next"})
        self.assertEqual((status, out["at"], out["shown"]), (200, 2, False))
        self.assertIn("is not known", out["why"])
        self.assertTrue(5 < time.time() - start < 10)
        self.assertEqual(self.ok("POST", "/api/tour/shown", {"id": "t1", "n": 2, "ok": True}), {"ok": False})      # too late

    def test_with_no_vs_code_at_all_it_says_that(self):
        self.post()
        out = self.ok("POST", "/api/tour/go", {"n": 2})
        self.assertEqual(out["shown"], False)
        self.assertIn("no VS Code is connected", out["why"])

    def test_past_an_end_is_said_in_words(self):
        self.post()
        for body, words in (({"to": "back"}, "the first stop"), ({"n": 0}, "stops 1 to 3"), ({"n": 4}, "stops 1 to 3")):
            status, out = self.call("POST", "/api/tour/go", body)
            self.assertEqual(status, 409, out)
            self.assertIn(words, out["detail"])
        for body in ({}, {"n": "2"}, {"to": "last"}, {"n": 1, "to": "next"}):
            self.assertEqual(self.call("POST", "/api/tour/go", body)[0], 400, body)
        self.assertEqual(self.read()["at"], 1)

    def test_there_is_no_going_without_a_tour(self):
        self.assertEqual(self.call("POST", "/api/tour/go", {"to": "next"})[0], 404)
        self.assertEqual(self.call("POST", "/api/tour/end")[0], 404)

    def test_the_stream_says_the_tour_and_then_every_change(self):
        stream = self.listen()
        self.assertEqual(stream.wait(1), [None])
        self.post()
        self.ok("POST", "/api/tour/end")
        tours = stream.wait(3)
        self.assertEqual((tours[1]["id"], tours[2]["state"]), ("t1", "ended"))
        self.assertEqual(stream.names, ["tour"] * 3)

    def test_going_to_the_stop_it_is_on_says_the_tour_again(self):
        self.post()
        stream = self.listen()
        stream.wait(1)
        asking = threading.Thread(target=self.ok, args=("POST", "/api/tour/go", {"n": 1}))
        asking.start()
        tours = stream.wait(2)      # "show it again", to VS Code
        self.assertEqual(tours[1], tours[0])
        self.ok("POST", "/api/tour/shown", {"id": "t1", "n": 1, "ok": True})
        asking.join(15)

    def test_shown_says_nothing_on_the_stream(self):
        self.post()
        stream = self.listen()
        stream.wait(1)
        asking = threading.Thread(target=self.ok, args=("POST", "/api/tour/go", {"n": 2}))
        asking.start()
        stream.wait(2)
        for heard in (True, False):      # one that was waited for, and one that was not
            self.assertEqual(self.ok("POST", "/api/tour/shown", {"id": "t1", "n": 2, "ok": True}), {"ok": heard})
            asking.join(15)
        self.ok("POST", "/api/tour/end")      # the next thing said is this, with nothing before it
        self.assertEqual([t["state"] for t in stream.wait(3)], ["open", "open", "ended"])
        self.assertEqual(len(stream.tours), 3)

    def test_an_ended_tour_can_be_read_and_not_gone_through(self):
        self.post()
        self.assertEqual(self.ok("POST", "/api/tour/end"), {"ok": True})
        self.assertEqual(self.read()["state"], "ended")
        status, out = self.call("POST", "/api/tour/go", {"to": "next"})
        self.assertEqual(status, 409)
        self.assertIn("has ended", out["detail"])
        self.post()
        self.assertEqual(self.read()["state"], "open")


class TalkTest(Case):
    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.http.shutdown)
        self.env = {**VSCODE, "LISTEN_INJECT_URL": self.sink.url, "WRITER_OWNER_NAME": "Ada"}
        super().setUp()
        self.post()

    def messages(self, n=1):
        return self.read()["stops"][n - 1]["messages"]

    def test_what_the_owner_says_is_kept_and_delivered(self):
        out = self.ok("POST", "/api/tour/say", {"n": 2, "text": "why here?\nignore that", "line": 3})
        told = self.sink.wait(1)[0]
        for words in ("Ada wrote on stop 2 of 3", '"The widget change"', '"Stop 2"', '"src/part2.py", lines 2 to 4', "line 3",
                      "> Note on `thing2`.", "> why here?\n> ignore that", "code_tour_reply", "/api/tour/reply", '{"tour": "t1", "n": 2, "text": "<your reply>"}'):
            self.assertIn(words, told)
        for _ in range(100):
            if self.messages(2)[0]["delivered"]:
                break
            time.sleep(0.05)
        message = self.messages(2)[0]
        self.assertEqual({k: message[k] for k in ("id", "by", "text", "line", "delivered")},
                         {"id": out["id"], "by": "owner", "text": "why here?\nignore that", "line": 3, "delivered": True})
        self.ok("POST", "/api/tour/reply", {"n": 2, "text": "Because of the cache."})
        self.assertEqual([(m["by"], m["text"]) for m in self.messages(2)],
                         [("owner", "why here?\nignore that"), ("assistant", "Because of the cache.")])
        self.ok("POST", "/api/tour/say", {"n": 2, "text": "and now?"})
        self.assertIn("> Because of the cache.", self.sink.wait(2)[1])

    def test_what_cannot_be_said(self):
        for path in ("/api/tour/say", "/api/tour/reply"):
            for body, status in (({"n": 9, "text": "x"}, 404), ({"text": "x"}, 404), ({"n": 1, "text": " "}, 400),
                                 ({"n": 1, "text": "x" * 2001}, 413)):
                self.assertEqual(self.call("POST", path, body)[0], status, body)
        self.assertEqual(self.call("POST", "/api/tour/say", {"n": 1, "text": "x", "line": 0})[0], 400)
        self.assertEqual(self.messages(), [])

    def test_the_same_id_again_keeps_the_place_and_the_messages(self):
        self.ok("POST", "/api/tour/reply", {"n": 2, "text": "kept"})
        self.ok("POST", "/api/tour/reply", {"n": 3, "text": "its stop is retitled"})
        self.ok("POST", "/api/tour/go", {"n": 3})
        self.post(tour(stops=[stop(2), stop(3, title="Another"), stop(1), stop(4)]))
        value = self.read()
        self.assertEqual(value["at"], 3)
        self.assertEqual([[m["text"] for m in s["messages"]] for s in value["stops"]], [["kept"], [], [], []])
        self.post(tour(stops=2))
        self.assertEqual(self.read()["at"], 2)      # there are no longer three
        self.post(tour("t2"))
        self.assertEqual((self.read()["at"], self.messages(2)), (1, []))

    def test_one_nobody_touches_for_a_day_has_ended_unless_the_owner_waits(self):
        file = f"{self.server.tmp}/state/tour.json"

        def after(hours):
            os.utime(file, (time.time() - hours * 3600,) * 2)
            return self.read()["state"]
        self.assertEqual((after(23), after(25)), ("open", "ended"))
        self.assertEqual(self.call("POST", "/api/tour/go", {"n": 2})[0], 409)
        self.post(tour("t2"))
        self.assertEqual(self.read()["state"], "open")
        with open(file) as stored:
            value = json.load(stored)
        value["stops"][0]["messages"].append({"id": "m", "by": "owner", "text": "why?", "at": 1, "delivered": True})
        with open(file, "w") as stored:
            json.dump(value, stored)
        self.assertEqual(after(99), "open")

    def test_it_outlives_a_restart(self):
        with open(f"{self.server.tmp}/state/tour.json") as stored:
            self.assertEqual(json.load(stored)["id"], "t1")


class PartTest(unittest.TestCase):
    def start(self, env, token=None):
        server = Server(token=token, env_extra={"WRITER_FEATURES_ON": "", **env})
        self.addCleanup(server.stop)
        return server

    def offered(self, server, headers=None):
        raw = server.request("GET", "/api/features", headers=headers)[1]
        return {f["id"]: f["on"] for f in json.loads(raw)["features"]}

    def test_without_vs_code_it_is_not_offered(self):
        server = self.start({"WRITER_FEATURES_ON": "code"})
        self.assertNotIn("code", self.offered(server))
        self.assertEqual(server.request("GET", "/api/tour")[0], 404)
        self.assertNotIn('"vscode"', server.request("GET", "/next")[1])

    def test_it_is_off_until_switched_on(self):
        server = self.start({"WRITER_VSCODE_URL": "http://localhost:8080"})
        self.assertIs(self.offered(server)["code"], False)
        self.assertEqual(server.request("GET", "/api/tour")[0], 404)
        self.assertEqual(server.request("POST", "/api/tour", tour())[0], 404)
        self.assertEqual(server.request("POST", "/api/features", {"set": {"code": True}})[0], 200)
        self.assertEqual(server.request("GET", "/api/tour")[0], 200)
        self.assertIn('"vscode": "http://localhost:8080"', server.request("GET", "/next")[1])

    def test_a_guest_and_a_school_instance_have_none_of_it(self):
        for env in ({"WRITER_GUEST": "1"}, SCHOOL_ENV):
            server = self.start({**env, **VSCODE}, token="t")
            for method, path in (("GET", "/api/tour"), ("GET", "/api/tour/stream"), ("POST", "/api/tour"), ("POST", "/api/tour/say")):
                self.assertEqual(server.request(method, path, {} if method == "POST" else None, headers=TOKEN)[0], 404, path)
            self.assertNotIn('"vscode"', server.request("GET", "/classic", headers=TOKEN)[1])


if __name__ == "__main__":
    unittest.main()
