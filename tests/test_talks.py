"""The owner's conversation with each named assistant (/api/talks), against a real server process. Every name in here is invented."""
import unittest

from test_auth import Server
from test_personas import Case
from test_school import SCHOOL_ENV


class Talks(Case):
    def setUp(self):
        super().setUp()
        (self.ada, self.a), (self.ben, self.b) = self.make("Ada"), self.make("Ben")
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "One line.\n"})

    def say(self, text, key=None, to=None, **more):
        return self.call("POST", "/api/talks/" + (to or self.ada), {"text": text, **more}, key=key)

    def talk(self, key=None):
        return self.call("GET", "/api/talks/" + self.ada, key=key)[1]

    def inbox(self, key):
        return self.call("GET", "/api/inbox", key=key)[1]["waiting"]

    def test_a_question_waits_for_its_answer(self):
        self.say("What is this?", doc="Plan.md", quote="One line.")
        [w] = self.inbox(self.a)
        self.assertEqual((w["kind"], w["new"], [(t["who"], t["text"], t["quote"], t["doc"]) for t in w["thread"]]), ("chat", 1, [("Sam", "What is this?", "One line.", "Plan.md")]))
        self.assertTrue(self.talk()["waiting"])
        self.assertEqual((self.inbox(self.b), self.told(1, 0.4)), ([], []))
        self.assertEqual(self.say("A plan.", self.a, answers=w["id"])[0], 200)
        self.assertEqual((self.inbox(self.a), self.talk()["waiting"], [m["author"] for m in self.talk()["messages"]]), ([], False, ["jean", "rodin"]))
        self.say("Whose?")
        self.assertEqual([t["who"] for t in self.inbox(self.a)[0]["thread"]], ["Sam", "you", "Sam"])

    def test_what_is_written_meanwhile_still_waits(self):
        self.say("One")
        first = self.inbox(self.a)[0]["id"]
        self.say("Two")
        self.say("To one", self.a, answers=first)
        self.assertEqual((self.inbox(self.a)[0]["new"], self.talk()["waiting"]), (1, True))

    def test_it_answers_and_does_not_begin(self):
        self.assertEqual(self.say("Hello!", self.a)[0], 409)
        self.say("Hi")
        self.assertEqual(self.say("Hello", self.a, answers="nothing")[0], 404)
        self.assertEqual([self.say("Hello", self.a)[0], self.say("And", self.a)[0]], [200, 409])

    def test_each_has_its_own(self):
        self.say("Only for Ada")
        self.assertEqual([self.call("GET", "/api/talks/" + self.ada, key=self.b)[0], self.say("I am Ada", self.b)[0], self.call("GET", "/api/talks", key=self.a)[0],
                          self.call("POST", f"/api/talks/{self.ada}/seen", {"n": 1}, key=self.a)[0]], [403] * 4)
        self.assertEqual([self.call("GET", "/api/talks/none")[0], self.say("To nobody", to="none")[0]], [404, 404])

    def test_the_same_message_twice_is_one(self):
        self.assertEqual([self.say("Once", id="abcdef1")[0], self.say("Once", id="abcdef1")[0], self.say("x", id="a b")[0]], [200, 200, 400])
        self.assertEqual(len(self.talk()["messages"]), 1)
        for bad in ("", "  ", "x" * 8001, 7):
            self.assertEqual(self.say(bad)[0], 400)
        self.assertEqual(self.say("Where?", doc="Gone.md")[0], 200)
        self.assertNotIn("doc", self.talk()["messages"][-1])

    def test_what_was_not_seen(self):
        unseen = lambda: self.call("GET", "/api/talks")[1]["unseen"]
        self.say("Hi")
        self.assertEqual(unseen(), {})
        self.say("Hello", self.a)
        self.assertEqual(unseen(), {self.ada: 1})
        self.call("POST", f"/api/talks/{self.ada}/seen", {"n": 99})
        self.assertEqual(unseen(), {})
        self.assertTrue(self.talk()["here"])

    def test_a_guest_and_a_school_instance_have_none_of_it(self):
        for env in ({"WRITER_GUEST": "1"}, SCHOOL_ENV):
            server = Server(token="t", env_extra=env)
            self.addCleanup(server.stop)
            self.assertEqual(server.request("GET", "/api/talks", headers={"Authorization": "Bearer t"})[0], 404)


del Case
if __name__ == "__main__":
    unittest.main()
