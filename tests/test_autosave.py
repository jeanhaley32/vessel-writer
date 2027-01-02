"""The server stores open documents by itself, and carries live sessions over a restart. Against a real server process.

    .venv/bin/python -m unittest discover -s tests -p 'test_autosave.py'
"""
import base64
import json
import os
import random
import time
import unittest
import urllib.request
from pathlib import Path
from urllib.parse import urlencode

from test_auth import auth
from test_sessions import Tab, Writer

SOON = {"WRITER_AUTOSAVE_SECONDS": "0.3"}
NEVER = {"WRITER_AUTOSAVE_SECONDS": "3600"}


class Live(Writer):
    def stored(self, path):
        return self.call("GET", "/api/doc?" + urlencode({"path": path}))[1].get("content")

    def until_stored(self, path, text):
        for _ in range(60):
            if self.stored(path) == text:
                return
            time.sleep(0.05)
        self.assertEqual(self.stored(path), text)

    def versions(self, path):
        return self.call("GET", "/api/versions?" + urlencode({"path": path}))[1]

    def kept(self):
        return Path(self.server.tmp, "state/live-sessions.json")

    def restart(self, kill=False, between=None):
        (self.server.proc.kill if kill else self.server.proc.terminate)()
        self.server.proc.wait(timeout=10)
        if between:
            between()
        self.server.start()

    def sync(self, tab):
        """A tab's stream coming back: the session's name, then its whole state, which the tab takes in."""
        url = f"{self.server.base}/api/ysync?" + urlencode({"path": tab.path, "v": 2})
        with urllib.request.urlopen(urllib.request.Request(url, headers=self.server.headers), timeout=5) as stream:
            data = (line.decode().strip()[len("data: "):] for line in stream if line.startswith(b"data: "))
            name = next(data)[len("s:"):]
            if name == tab.session:
                tab.doc.apply_update(base64.b64decode(next(data)))
            return name


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class AutosaveTest(Live):
    ENV = SOON

    def test_typing_nobody_asked_to_store_is_stored(self):
        self.put("a.md", "one")
        tab = Tab(self, "a.md")
        tab.post(tab.type(" two"))
        self.until_stored("a.md", "one two")
        tab.post(tab.type(" three"))
        self.until_stored("a.md", "one two three")
        self.assertTrue(self.live("a.md"))

    def handed_over(self, change, rest, old="d/a.md", new="d/b.md", moved=("d/a.md", "d/b.md")):
        """What is stored when a tab's typing was stored by the server, the tab then changed it, and somebody moved the document:
        the tab hands its text over against what it last stored itself."""
        self.put(old, "Intro\n")
        tab = Tab(self, old)
        tab.post(tab.type("Teh ca"))
        self.until_stored(old, "Intro\nTeh ca")
        before = tab.doc.get_state()
        del tab.text[6:]
        tab.text.insert(6, change)
        tab.post(tab.doc.get_update(before))
        self.assertEqual(self.call("POST", "/api/move", dict(zip(("old", "new"), moved)))[0], 200)
        tab.type(rest)                                   # typed before the tab has heard of it
        self.put(new, tab.content, external=True, base="Intro\n", write_id="w1")
        return self.stored(new), tab.content

    def test_a_correction_is_not_doubled_by_a_rename(self):
        self.assertEqual(self.handed_over("The cat sat", " down"), ("Intro\nThe cat sat down",) * 2)

    def test_nor_by_a_folder_s(self):
        self.assertEqual(self.handed_over("The cat sat", "", new="e/a.md", moved=("d", "e")), ("Intro\nThe cat sat",) * 2)

    def test_a_sentence_taken_out_does_not_come_back_with_a_rename(self):
        self.assertEqual(self.handed_over("", ""), ("Intro\n",) * 2)

    def test_the_last_words_before_a_delete_can_be_brought_back(self):
        for path, call, body in (("a.md", "/api/delete", {"path": "a.md"}), ("f/a.md", "/api/rmdir", {"path": "f", "recursive": True})):
            self.put(path, "one")
            tab = Tab(self, path)
            tab.post(tab.type(" two"))
            self.assertEqual(self.call("POST", call, body)[0], 200)
            self.call("POST", "/api/undelete", {"path": path})
            self.assertEqual(self.stored(path), "one two")

    def test_an_emptied_document_is_not_stored(self):
        self.put("a.md", "kept")
        tab = Tab(self, "a.md")
        before = tab.doc.get_state()
        del tab.text[0:4]
        tab.post(tab.doc.get_update(before))
        time.sleep(1)
        self.assertEqual(self.stored("a.md"), "kept")
        tab.post(tab.type("new"))
        self.until_stored("a.md", "new")

    def test_a_deleted_document_is_not_brought_back(self):
        self.put("a.md", "old")
        self.call("POST", "/api/delete", {"path": "a.md"})
        tab = Tab(self, "a.md")
        tab.post(tab.type(" typed"))
        time.sleep(1)
        self.assertEqual(self.call("GET", "/api/structure")[1]["documents"], [])
        self.assertEqual(self.stored("a.md"), "old")

    def test_a_comment_follows_what_the_server_stores(self):
        self.put("a.md", "The quoted words stay.")
        status, made = self.call("POST", "/api/comments", {"path": "a.md", "quote": "quoted words", "text": "here"})
        self.assertEqual(status, 200, made)
        tab = Tab(self, "a.md")
        before = tab.doc.get_state()
        tab.text.insert(0, "Before. ")
        tab.post(tab.doc.get_update(before))
        self.until_stored("a.md", "Before. The quoted words stay.")
        self.assertIn("quoted words", json.dumps(self.call("GET", "/api/comments?" + urlencode({"path": "a.md"}))[1]))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class RestartTest(Live):
    ENV = NEVER

    def test_what_was_typed_is_stored_when_the_server_stops_and_the_session_goes_on(self):
        self.put("a.md", "one")
        tab = Tab(self, "a.md")
        tab.post(tab.type(" two"))
        self.assertEqual(self.stored("a.md"), "one")
        late = tab.type(" three")      # typed while the server was away
        self.restart()
        self.assertEqual(self.stored("a.md"), "one two")
        self.assertFalse(self.kept().exists())
        self.assertEqual(self.sync(tab), tab.session)
        self.assertEqual(tab.post(late)[0], 200)
        status, body = self.call("PUT", "/api/doc", {"path": "a.md", "content": tab.content, "collab": True, "session": tab.session})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.stored("a.md"), "one two three")

    def test_an_update_waiting_for_another_still_waits_after_the_restart(self):
        self.put("a.md", "one")
        tab = Tab(self, "a.md")
        first, second = tab.type(" two"), tab.type(" three")
        tab.post(second)
        self.restart()
        self.assertEqual(self.sync(tab), tab.session)
        tab.post(first)
        self.assertEqual(self.open("a.md")["content"], "one two three")

    def test_the_assistant_writes_on_in_a_session_taken_up(self):
        self.put("a.md", "one\n")
        tab = Tab(self, "a.md")
        for n in (1, 2):
            self.call("POST", "/api/doc/edit", {"path": "a.md", "ops": [{"op": "append", "text": f"line {n}\n"}]})
            self.restart()
            self.assertEqual(self.sync(tab), tab.session)
        self.put("a.md", tab.content + "whole\n", external=True)
        self.sync(tab)
        self.assertEqual(tab.content, "one\nline 1\nline 2\nwhole\n")
        self.assertEqual(self.stored("a.md"), tab.content)

    def test_a_document_changed_while_the_server_was_away_gets_a_new_session(self):
        self.put("a.md", "one")
        tab = Tab(self, "a.md")
        tab.post(tab.type(" two"))

        def change():
            kept = json.loads(self.kept().read_text())
            self.assertEqual(oct(os.stat(self.kept()).st_mode & 0o777), "0o600")
            kept["sessions"][0]["stored"] = "0" * 64
            self.kept().write_text(json.dumps(kept))
        self.restart(between=change)
        self.assertEqual(self.sync(tab), "none")
        self.assertEqual(self.stored("a.md"), "one two")

    def test_a_kept_file_that_cannot_be_used_does_not_stop_the_server(self):
        self.put("a.md", "one")
        for text in ("not json", '{"v": 99}', '{"v": 1, "sessions": [{"path": "a.md"}, 7]}', "[]"):
            self.open("a.md")
            self.restart(between=lambda: self.kept().write_text(text))
            self.assertFalse(self.kept().exists())
            self.assertFalse(self.live("a.md"))

    def test_after_a_crash_no_old_session_is_taken_up(self):
        self.put("a.md", "one")
        tab = Tab(self, "a.md")
        self.restart()
        self.assertEqual(self.sync(tab), tab.session)
        tab.post(tab.type(" two"))
        self.restart(kill=True)
        self.assertEqual(self.sync(tab), "none")
        self.put("a.md", tab.content, external=True, base="one")
        self.assertEqual(self.stored("a.md"), "one two")

    def test_two_people_typing_across_restarts_lose_and_double_nothing(self):
        pick = random.Random(7)
        self.put("a.md", "start\n")
        tabs, words = [Tab(self, "a.md"), Tab(self, "a.md")], []
        for n in range(6):
            held = []
            for k, tab in enumerate(tabs):
                for m in range(pick.randint(1, 4)):
                    words.append(f"w{n}-{k}-{m}.")
                    at, before = pick.randint(0, len(tab.content)), tab.doc.get_state()
                    while 0 < at < len(tab.content) and tab.content[at - 1] not in ".\n":
                        at -= 1
                    tab.text.insert(at, words[-1])
                    update = tab.doc.get_update(before)
                    held.append((tab, update)) if pick.random() < 0.4 else self.assertEqual(tab.post(update)[0], 200)
            self.restart()
            for tab, update in held:
                self.assertEqual(tab.post(update)[0], 200)
            for tab in tabs:
                self.assertEqual(self.sync(tab), tab.session)
        final = self.open("a.md")["content"]
        self.assertEqual({tab.content for tab in tabs}, {final})
        self.assertEqual([w for w in words if final.count(w) != 1], [])


if __name__ == "__main__":
    unittest.main()
