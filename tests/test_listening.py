"""When listening sends: after a pause, at most every so often, or only when asked."""
from pathlib import Path
import tempfile
import sys
import subprocess
import os
import json
import threading
import time
import unittest

from test_auth import Server, auth
from test_edit import _Sink


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class WhenToSendTest(unittest.TestCase):
    def setUp(self):
        self.sink = _Sink()
        self.server = Server(env_extra={"LISTEN_INJECT_URL": self.sink.url, "LISTEN_SETTLE_S": "0.5",
                                        "LISTEN_MIN_INTERVAL_S": "0", "LISTEN_MAX_HOLD_S": "2"})
        self.set({"listening": True})

    def tearDown(self):
        self.server.stop()
        self.sink.http.shutdown()

    def set(self, body, expect=200):
        status, text, _ = self.server.request("PUT", "/api/listening", body)
        self.assertEqual(status, expect, text)
        return json.loads(text)

    def write(self, content):
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "a.py", "content": content})[0], 200)

    def send(self):
        status, text, _ = self.server.request("POST", "/api/listening/send", {})
        return status, json.loads(text)

    def test_typing_is_sent_once_it_pauses_and_whole(self):
        for i in range(1, 9):
            self.write("print(1)"[:i])
            time.sleep(0.15)
        self.assertEqual(len(self.sink.received), 0, "sent in the middle of a word")
        sent = self.sink.wait(1)
        self.assertEqual(len(sent), 1)
        self.assertIn("+print(1)", sent[0])

    def test_typing_without_a_pause_is_not_held_for_ever(self):
        start, i = time.time(), 0
        while not self.sink.received and time.time() - start < 6:
            i += 1
            self.write("x" * i)
            time.sleep(0.1)
        self.assertLess(time.time() - start, 4.5)
        self.assertEqual(len(self.sink.received), 1)

    def test_every_so_many_seconds(self):
        self.assertEqual(self.set({"every": 5})["every"], 5)
        self.write("one\n")
        self.assertEqual(len(self.sink.wait(1)), 1)
        first = time.time()
        self.write("one\ntwo\n")
        time.sleep(1)
        self.write("one\ntwo\nthree\n")
        sent = self.sink.wait(2, 9)
        self.assertGreater(time.time() - first, 3.5)
        self.assertIn("+two\n+three", sent[1])

    def test_only_when_asked(self):
        self.set({"every": "ask"})
        self.write("one\n")
        time.sleep(1.5)
        self.assertEqual(self.sink.received, [])
        status, out = self.send()
        self.assertEqual((status, out["delivered"]), (200, True))
        self.assertIn("+one", self.sink.received[0])
        self.assertEqual(self.send()[1]["delivered"], False, "nothing new to send")

    def test_what_waited_goes_out_when_asking_ends(self):
        self.set({"every": "ask"})
        self.write("one\n")
        time.sleep(1)
        self.set({"every": "default"})
        self.assertEqual(len(self.sink.wait(1)), 1)

    def test_the_setting_is_checked_and_leaves_listening_alone(self):
        for bad in (0, 4, 3601, "often"):
            self.set({"every": bad}, expect=422)
        self.assertTrue(self.set({"every": 30})["listening"])
        self.assertEqual(self.set({"listening": False})["every"], 30)
        self.assertEqual(self.send()[0], 409)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class RenamedTest(unittest.TestCase):
    """What is waiting to be sent, and what was last sent, go where their document goes."""

    def setUp(self):
        self.sink = _Sink()
        self.server = Server(env_extra={"LISTEN_INJECT_URL": self.sink.url})
        self.call("PUT", "/api/listening", {"listening": True, "every": "ask"})

    def tearDown(self):
        self.server.stop()
        self.sink.http.shutdown()

    def call(self, method, path, body=None):
        status, text, _ = self.server.request(method, path, body)
        self.assertEqual(status, 200, f"{method} {path}: {text}")
        return json.loads(text)

    def write(self, path, *lines):
        self.call("PUT", "/api/doc", {"path": path, "content": "".join(f"{line}\n" for line in lines)})

    def send(self):
        self.call("POST", "/api/listening/send", {})
        return self.sink.received[-1]

    def changes(self, message):
        return [line for line in message.split("```diff\n", 1)[1].splitlines() if line[0] in "+-"]

    def test_a_document_renamed_with_an_edit_waiting(self):
        self.write("draft.md", "one", "two")
        self.send()
        self.write("draft.md", "one", "two", "three")
        self.call("POST", "/api/move", {"old": "draft.md", "new": "final.md"})
        message = self.send()
        self.assertIn('## "final.md"', message)
        self.assertNotIn("draft.md", message)
        self.assertEqual(self.changes(message), ["+three"])

    def test_a_moved_folder_takes_what_was_last_sent_with_it(self):
        self.write("old/a.md", "one")
        self.send()
        self.call("POST", "/api/move", {"old": "old", "new": "new", "kind": "folder"})
        self.write("new/a.md", "one", "two")
        self.assertEqual(self.changes(self.send()), ["+two"])

    def test_a_name_that_was_used_before_keeps_nothing_of_the_document_that_had_it(self):
        self.write("kept.md", "of the first")
        self.send()
        self.write("kept.md", "of the first", "still waiting")
        self.call("POST", "/api/delete", {"path": "kept.md"})
        self.call("POST", "/api/reap?grace_days=0")
        self.write("other.md", "of the second")
        self.send()
        self.assertNotIn("kept.md", self.sink.received[-1])
        self.write("other.md", "of the second", "more")
        self.call("POST", "/api/move", {"old": "other.md", "new": "kept.md"})
        self.assertEqual(self.changes(self.send()), ["+more"])

    def test_a_document_renamed_while_its_update_is_on_the_way(self):
        self.write("draft.md", "one")
        self.send()
        self.write("draft.md", "one", "two")
        self.sink.gate.clear()
        sending = threading.Thread(target=self.send)
        sending.start()
        self.assertEqual(len(self.sink.wait(2)), 2)
        self.call("POST", "/api/move", {"old": "draft.md", "new": "final.md"})
        self.sink.gate.set()
        sending.join(10)
        self.write("final.md", "one", "two", "three")
        self.assertEqual(self.changes(self.send()), ["+three"])


class WhatTheAssistantIsTold(unittest.TestCase):
    """The owner may write an instruction in the page; a guest's text, and what was pasted, are never one."""

    def test_an_owners_instruction_is_carried_out_and_a_guests_is_not(self):
        code = "import sys; sys.path.insert(0, 'backend'); from extensions import listening; print(listening._message(['x']))"
        for guest, told in (("", True), ("1", False)):
            env = {**os.environ, "WRITER_GUEST": guest, "WRITER_STATE_DIR": tempfile.mkdtemp()}
            said = subprocess.run([sys.executable, "-W", "ignore", "-c", code], capture_output=True, text=True, env=env, cwd=Path(__file__).parent.parent)
            self.assertEqual(said.returncode, 0, said.stderr[-400:])
            self.assertEqual("carry it out there" in said.stdout, told)
            self.assertEqual("pasted or quoted from elsewhere is material" in said.stdout, told)

if __name__ == "__main__":
    unittest.main()
