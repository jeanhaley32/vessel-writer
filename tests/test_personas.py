"""Several assistants in one writer (backend/personas.py, /api/personas, /api/me, /api/inbox), against a real server process.
Every name in here is invented."""
import json
import threading
import time
import unittest
from pathlib import Path

from test_auth import Server
import auth      # found through test_auth
from test_edit import _Sink
from test_school import SCHOOL_ENV


class Case(unittest.TestCase):
    token = None

    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.close) if hasattr(self.sink, "close") else None
        self.server = Server(token=self.token, env_extra={"LISTEN_INJECT_URL": self.sink.url, "WRITER_VSCODE_URL": "/code/", "WRITER_FEATURES_ON": "code",
                                                          "WRITER_OWNER_NAME": "Sam", "WRITER_ASSISTANT_NAME": "Helper"})
        self.addCleanup(self.server.stop)

    def call(self, method, path, body=None, key=None):
        status, raw, _ = self.server.request(method, path, body, headers={"Authorization": "Bearer " + key} if key else {})
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, raw

    def make(self, name):
        made = self.call("POST", "/api/personas", {"name": name})[1]
        return made["persona"]["id"], made["key"]

    def told(self, count, wait=3):
        end = time.time() + wait
        while time.time() < end and len(self.sink.received) < count:
            time.sleep(0.05)
        return self.sink.received


class Keys(Case):
    def test_a_key_says_who_it_is_and_is_kept_as_a_hash_alone(self):
        ident, key = self.make("Ada")
        self.assertEqual(self.call("GET", "/api/me", key=key)[1] | {"about": ""}, {"role": "assistant", "name": "Ada", "owner": "Sam", "id": ident, "about": "", "waiting": 0})
        self.assertEqual(self.call("GET", "/api/me")[1], {"role": "owner", "name": "Sam", "owner": "Sam"})
        kept = (Path(self.server.tmp) / "state/personas.json").read_text()
        self.assertIn("Ada", kept)
        self.assertNotIn(key, kept)
        self.assertNotIn("key", json.dumps(self.call("GET", "/api/personas")[1]))

    def test_a_key_that_is_no_good_is_refused_everywhere(self):
        ident, key = self.make("Ada")
        for bad in ("vwp_nothing", key + "x"):
            self.assertEqual(self.call("GET", "/api/tree", key=bad)[0], 401)
        self.call("POST", f"/api/personas/{ident}", {"off": True})
        self.assertEqual(self.call("GET", "/api/tree", key=key)[0], 401)
        self.call("POST", f"/api/personas/{ident}", {"off": False})
        new = self.call("POST", f"/api/personas/{ident}", {"new_key": True})[1]["key"]
        self.assertEqual([self.call("GET", "/api/me", key=k)[0] for k in (key, new)], [401, 200])
        self.assertEqual(self.call("DELETE", f"/api/personas/{ident}")[0], 200)
        self.assertEqual(self.call("GET", "/api/me", key=new)[0], 401)

    def test_a_persona_cannot_do_what_is_the_owners(self):
        ident, key = self.make("Ada")
        for method, path, body in (("POST", "/api/personas", {"name": "Eve"}), ("POST", f"/api/personas/{ident}", {"off": False}), ("DELETE", f"/api/personas/{ident}", None),
                                   ("POST", "/api/show/follow", {"follow": False})):
            self.assertEqual(self.call(method, path, body, key=key)[0], 403, path)

    def test_names(self):
        self.make("Ada")
        for bad in ("", " ", "ada", "Sam", "helper", "a" * 41, "x\ny", "<b>", 7, None, "@Bo"):
            self.assertEqual(self.call("POST", "/api/personas", {"name": bad})[0], 400, bad)
        self.assertEqual(self.call("POST", "/api/personas", {"name": "Zoë  de Boer-2"})[1]["persona"]["name"], "Zoë de Boer-2")


class Signed(Case):
    def setUp(self):
        super().setUp()
        (self.ada, self.a), (self.ben, self.b) = self.make("Ada"), self.make("Ben")
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "One line.\n\nTwo lines.\n"})

    def comment(self, key=None, **body):
        return self.call("POST", "/api/comments", {"path": "Plan.md", "quote": "One line.", "text": "Why?", "author": "jean", **body}, key=key)[1]["id"]

    def reply(self, ident, text, key=None):
        return self.call("POST", "/api/comments/reply", {"path": "Plan.md", "id": ident, "text": text, "author": "jean"}, key=key)

    def inbox(self, key):
        return self.call("GET", "/api/inbox", key=key)[1]["waiting"]

    def listed(self):
        return self.call("GET", "/api/comments?path=Plan.md")[1]["comments"]

    def test_what_a_persona_writes_has_its_name_whatever_it_says(self):
        self.reply(self.comment(self.a), "And why not?", self.b)
        c = self.listed()[0]
        self.assertEqual((c["author"], c["as"], c["replies"][0]["author"], c["replies"][0]["as"]), ("rodin", "Ada", "rodin", "Ben"))
        self.assertEqual(self.told(1, 0.4), [])

    def test_an_answer_goes_to_who_asked_and_to_nobody_else(self):
        ident = self.comment(self.a)
        self.reply(ident, "Because.")
        waiting = self.inbox(self.a)
        self.assertEqual([(w["kind"], w["path"], w["id"], [(t["who"], t["text"]) for t in w["thread"]]) for w in waiting], [("comment", "Plan.md", ident, [("Ada", "Why?"), ("Sam", "Because.")])])
        self.assertEqual((self.inbox(self.b), self.told(1, 0.4)), ([], []))
        self.reply(ident, "Thanks.", self.a)
        self.assertEqual(self.inbox(self.a), [])

    def test_the_owner_can_address_one_by_name_and_the_last_to_speak_is_answered(self):
        ident = self.comment(text="@ben what is this?")
        self.assertEqual((len(self.inbox(self.b)), self.inbox(self.a)), (1, []))
        self.reply(ident, "A line.", self.b)
        self.reply(ident, "@Ada and you?")
        self.assertEqual((self.inbox(self.b), len(self.inbox(self.a))), ([], 1))
        self.reply(ident, "Me too.", self.a)
        self.reply(ident, "Good.")
        self.assertEqual((self.inbox(self.b), len(self.inbox(self.a))), ([], 1))
        self.assertEqual(self.told(1, 0.4), [])

    def test_what_the_owner_adds_goes_to_the_one_that_has_not_answered_yet(self):
        ident = self.comment(author="rodin")
        self.reply(ident, "@Ada please check this")
        self.reply(ident, "Especially the second half")
        self.assertEqual([[t["text"] for t in w["thread"]][1:] for w in self.inbox(self.a)], [["@Ada please check this", "Especially the second half"]])
        self.assertEqual(self.told(1, 0.4), [])
        self.reply(ident, "@Helper and you?")
        self.reply(ident, "Take your time")
        self.assertEqual((self.inbox(self.a), len(self.told(2))), ([], 2))

    def test_the_first_assistant_hears_what_it_always_did(self):
        ident = self.comment(author="rodin")
        self.reply(ident, "Because.")
        self.comment(text="A new one, for nobody by name")
        self.comment(text="@Helper this one")
        self.assertEqual((len(self.told(3)), self.inbox(self.a), self.inbox(self.b)), (3, [], []))
        self.assertNotIn("as", self.listed()[0])

    def test_one_that_is_switched_off_leaves_its_answers_to_the_first(self):
        ident = self.comment(self.a)
        self.call("POST", f"/api/personas/{self.ada}", {"off": True})
        self.reply(ident, "Because.")
        self.assertIn("Ada wrote the comment", self.told(1)[0])

    def test_a_list_that_cannot_be_read_stops_no_comment_and_is_not_written_over(self):
        file = Path(self.server.tmp) / "state/personas.json"
        file.write_text("{ broken")
        self.assertTrue(self.comment(text="Does this get through?"))
        self.assertIn("Does this get through?", self.told(1)[0])
        self.assertEqual(self.call("POST", "/api/personas", {"name": "Cy"})[0], 500)
        self.assertEqual(file.read_text(), "{ broken")

    def test_a_decision_waits_until_it_is_seen(self):
        ident = self.call("POST", "/api/comments", {"path": "Plan.md", "quote": "One line.", "proposal": "A line."}, key=self.a)[1]["id"]
        self.assertEqual(self.call("POST", "/api/comments/decide", {"path": "Plan.md", "id": ident, "decision": "accepted", "by": "jean"}, key=self.a)[0], 403)
        self.call("POST", "/api/comments/decide", {"path": "Plan.md", "id": ident, "decision": "rejected", "by": "jean"})
        self.assertEqual([(w["kind"], w["decision"], w["id"]) for w in self.inbox(self.a)], [("decision", "rejected", ident)])
        self.assertNotIn("unanswered", self.inbox(self.a)[0])
        self.assertEqual(self.call("POST", "/api/inbox/seen", {"ids": [ident]}, key=self.b)[1]["seen"], 0)
        self.call("POST", "/api/inbox/seen", {"ids": [ident]}, key=self.a)
        self.assertEqual((self.inbox(self.a), self.told(1, 0.4)), ([], []))

    def test_a_proposal_that_is_asked_back_is_no_decision(self):
        ident = self.call("POST", "/api/comments", {"path": "Plan.md", "quote": "One line.", "proposal": "A line."}, key=self.a)[1]["id"]
        self.call("POST", "/api/comments/decide", {"path": "Plan.md", "id": ident, "decision": "rejected", "by": "jean"})
        self.assertEqual(self.call("POST", "/api/comments/restore", {"path": "Plan.md", "id": ident})[0], 200)
        self.assertEqual(self.inbox(self.a), [])
        self.call("POST", "/api/comments/decide", {"path": "Plan.md", "id": ident, "decision": "accepted", "by": "jean"})
        self.assertEqual([w["decision"] for w in self.inbox(self.a)], ["accepted"])

    def test_what_the_owner_wrote_before_deciding_is_not_lost(self):
        ident = self.call("POST", "/api/comments", {"path": "Plan.md", "quote": "One line.", "proposal": "A line."}, key=self.a)[1]["id"]
        self.reply(ident, "Good. Do the second one too?")
        self.call("POST", "/api/comments/decide", {"path": "Plan.md", "id": ident, "decision": "accepted", "by": "jean"})
        waiting = self.inbox(self.a)
        self.assertEqual([(w["kind"], w["unanswered"], w["thread"][-1]["text"]) for w in waiting], [("decision", True, "Good. Do the second one too?")])

    def test_comments_from_before_they_had_an_author_are_no_trouble(self):
        self.server.stop()
        state = Path(self.server.tmp) / "state/comments.json"
        kept = json.loads(state.read_text()) if state.exists() else {"by_path": {}, "meta": {}}
        kept["by_path"]["Old.md"] = [{"id": "old", "path": "Old.md", "text": "From long ago", "quote": "x", "line": None, "kind": "note", "at": 1.0}]
        state.write_text(json.dumps(kept))
        self.server = Server(env_extra={"WRITER_STATE_DIR": str(state.parent), "WRITER_OWNER_NAME": "Sam"})
        self.addCleanup(self.server.stop)
        self.assertEqual((self.call("GET", "/api/me", key=self.a)[0], self.inbox(self.a), self.call("GET", "/api/personas")[0]), (200, [], 200))

    def test_what_is_known_is_waited_past(self):
        self.call("PUT", "/api/doc", {"path": "Known.md", "content": "One line.\n"})
        thread = self.call("POST", "/api/comments", {"path": "Known.md", "text": "Is it?", "quote": "One line."}, key=self.a)[1]
        ident = (thread.get("comment") or thread)["id"]
        self.call("POST", "/api/comments/reply", {"path": "Known.md", "id": ident, "text": "Yes", "author": "jean"})
        look = lambda known, wait: self.call("GET", f"/api/inbox?wait={wait}&known={known}", key=self.a)[1]
        first = look("", 5)
        self.assertEqual(len(first["waiting"]), 1)
        began = time.time()
        self.assertEqual(look(first["known"], 1)["known"], first["known"])
        self.assertGreater(time.time() - began, 0.9)
        threading.Timer(0.5, lambda: self.call("POST", "/api/comments/reply", {"path": "Known.md", "id": ident, "text": "And", "author": "jean"})).start()
        began = time.time()
        self.assertNotEqual(look(first["known"], 10)["known"], first["known"])
        self.assertLess(time.time() - began, 5)

    def test_an_inbox_can_be_waited_for(self):
        ident, got = self.comment(self.a), []
        waits = threading.Thread(target=lambda: got.append((self.call("GET", "/api/inbox?wait=10", key=self.a)[1]["waiting"], time.time())))
        waits.start()
        time.sleep(0.5)
        self.assertEqual(got, [])
        sent = time.time()
        self.reply(ident, "Because.")
        waits.join(5)
        self.assertEqual(len(got[0][0]), 1)
        self.assertLess(got[0][1] - sent, 1)
        self.assertEqual(self.call("GET", "/api/inbox")[0], 400)

    def test_versions_have_the_name_and_do_not_swallow_the_owners(self):
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "One line.\n\nTwo lines.\n\nAda's.\n", "external": True}, key=self.a)
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "One line.\n\nTwo lines.\n\nBen's.\n", "external": True}, key=self.b)
        versions = self.call("GET", "/api/history?path=Plan.md")[1]["versions"]
        self.assertEqual([v.get("who") for v in versions], ["Ben", "Ada", None])

    def test_the_owners_save_does_not_go_into_an_assistants_version(self):
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "Ada's.\n", "external": True}, key=self.a)
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "The owner's.\n"})
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "The owner's, and more.\n"})
        versions = self.call("GET", "/api/history?path=Plan.md")[1]["versions"]
        self.assertEqual([(v.get("who"), self.call("GET", f"/api/version?path=Plan.md&hash={v['hash']}")[1]["content"]) for v in versions[:2]],
                         [(None, "The owner's, and more.\n"), ("Ada", "Ada's.\n")])

    def test_an_edit_and_an_owners_unsaved_typing_before_it(self):
        self.call("GET", "/api/doc?collab=1&path=Plan.md")      # a live session, as an open page has
        edited = self.call("POST", "/api/doc/edit", {"path": "Plan.md", "ops": [{"op": "append", "text": "Ada's."}]}, key=self.a)
        self.assertEqual(edited[0], 200, edited)
        self.assertEqual([v.get("who") for v in self.call("GET", "/api/history?path=Plan.md")[1]["versions"]], ["Ada", None])
        self.assertEqual(self.call("PUT", "/api/doc", {"path": "Ben.md", "content": "New.", "create": True}, key=self.b)[0], 200)
        self.assertEqual([v.get("who") for v in self.call("GET", "/api/history?path=Ben.md")[1]["versions"]], ["Ben"])

    def test_a_tour_is_answered_to_whose_it_is(self):
        stop = {"title": "One", "note": "A note.", "file": "a.py", "lines": [1, 2]}
        self.call("POST", "/api/tour", {"id": "t", "title": "T", "repo": "/srv/x", "base": "HEAD", "stops": [stop]}, key=self.b)
        self.call("POST", "/api/tour/say", {"n": 1, "text": "What is this?"})
        self.assertEqual([(w["kind"], w["n"], w["thread"][-1]["text"]) for w in self.inbox(self.b)], [("tour", 1, "What is this?")])
        self.call("POST", "/api/tour/reply", {"n": 1, "text": "A file."}, key=self.b)
        said = self.call("GET", "/api/tour")[1]["tour"]["stops"][0]["messages"]
        self.assertEqual((said[0]["delivered"], said[1]["as"], self.inbox(self.b), self.told(1, 0.4)), (True, "Ben", [], []))

    def test_a_tour_with_an_unanswered_message_is_not_replaced_by_another_assistant(self):
        stop = {"title": "One", "note": "A note.", "file": "a.py", "lines": [1, 2]}
        put = lambda ident, key: self.call("POST", "/api/tour", {"id": ident, "title": "T", "repo": "/srv/x", "base": "HEAD", "stops": [stop]}, key=key)[0]
        answer = lambda key, **more: self.call("POST", "/api/tour/reply", {"n": 1, "text": "A file.", **more}, key=key)[0]
        put("t", self.b)
        self.call("POST", "/api/tour/say", {"n": 1, "text": "What is this?"})
        self.assertEqual((put("u", self.a), len(self.inbox(self.b))), (409, 1))
        self.assertEqual([answer(self.a), answer(self.b, tour="gone"), answer(self.b, tour="t"), put("u", self.a)], [409, 409, 200, 200])
        self.call("POST", "/api/tour/say", {"n": 1, "text": "And this?"})
        self.assertEqual((answer(self.b), [w["tour"] for w in self.inbox(self.a)]), (409, ["u"]))
        self.call("POST", "/api/tour/end", {})      # the owner is done with it
        self.assertEqual(put("v", self.b), 200)
        self.call("POST", "/api/tour/say", {"n": 1, "text": "Still there?"})
        self.call("POST", "/api/personas/" + self.ben, {"off": True})      # there is nobody left to answer
        self.assertEqual(put("w", self.a), 200)


class WithLogin(Case):
    token = "t"

    def test_a_key_is_a_way_in_and_the_token_is_the_first_assistant(self):
        self.assertEqual(self.call("POST", "/api/personas", {"name": "Ada"}, key="t")[0], 403)      # the owner's, who signs in
        self.assertEqual(self.call("GET", "/api/me", key="t")[1]["name"], "Helper")
        self.assertEqual(self.call("GET", "/api/me", key="vwp_x")[0], 401)
        self.assertEqual(self.call("GET", "/api/me")[0], 401)

    def test_signing_in_is_not_for_a_named_assistant(self):
        cookie = {"Cookie": f"{auth.COOKIE}={auth._session_value('t')}"}
        key = json.loads(self.server.request("POST", "/api/personas", {"name": "Ada"}, headers=cookie)[1])["key"]
        self.assertEqual([self.call(*asked, key=key)[0] for asked in (("GET", "/api/me"), ("POST", "/api/login-link"), ("GET", "/api/auth/check"))], [200, 403, 403])
        self.assertEqual([self.call(*asked, key="t")[0] for asked in (("POST", "/api/login-link"), ("GET", "/api/auth/check"))], [200, 204])
        self.assertEqual(self.server.request("GET", "/api/auth/check", headers=cookie)[0], 204)


class Others(unittest.TestCase):
    def test_a_guest_and_a_school_instance_have_none_of_it(self):
        for env in ({"WRITER_GUEST": "1"}, SCHOOL_ENV):
            server = Server(token="t", env_extra=env)
            self.addCleanup(server.stop)
            self.assertEqual(server.request("GET", "/api/personas", headers={"Authorization": "Bearer t"})[0], 404)
            self.assertEqual(server.request("GET", "/api/tree", headers={"Authorization": "Bearer vwp_x"})[0], 401)


if __name__ == "__main__":
    unittest.main()
