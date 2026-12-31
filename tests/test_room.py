"""The assistants' room (/api/room), against a real server process. Every name in here is invented."""
import unittest

from test_auth import Server
from test_personas import Case
from test_school import SCHOOL_ENV


class Room(Case):
    def setUp(self):
        super().setUp()
        (self.ada, self.a), (self.ben, self.b) = self.make("Ada"), self.make("Ben")
        self.call("PUT", "/api/doc", {"path": "Plan.md", "content": "One line.\n\nTwo lines.\n"})

    def post(self, text, key=None, **more):
        return self.call("POST", "/api/room", {"text": text, **more}, key=key)

    def room(self):
        return self.call("GET", "/api/room")[1]

    def inbox(self, key):
        return self.call("GET", "/api/inbox", key=key)[1]["waiting"]

    def test_what_is_found_is_posted_with_a_name_and_a_place(self):
        self.assertEqual(self.post("Two things do not fit.", self.a, author="jean", places=[{"path": "Plan.md", "quote": "Two lines."}])[0], 200)
        m = self.room()["messages"][0]
        self.assertEqual((m["author"], m["as"], m["places"], self.room()["unseen"]), ("rodin", "Ada", [{"path": "Plan.md", "quote": "Two lines."}], 1))
        self.assertEqual((self.told(1, 0.4), self.inbox(self.b)), ([], []))

    def test_a_place_that_is_not_there_is_refused(self):
        for bad in ([{"path": "None.md"}], [{"path": "Plan.md", "quote": "not in it"}]):
            self.assertEqual(self.post("Look.", self.a, places=bad)[0], 404, bad)
        for bad in ("Plan.md", [7], [{"path": "Plan.md"}] * 6):
            self.assertEqual(self.post("Look.", self.a, places=bad)[0], 400, bad)
        for bad in ("", "  ", "x" * 1201, None):
            self.assertEqual(self.post(bad, self.a)[0], 400)
        self.assertEqual(self.room()["messages"], [])

    def test_the_owners_answer_goes_to_who_is_answered(self):
        first = self.post("Is this right?", self.a)[1]["id"]
        answer = self.post("It is.", answers=first)[1]["id"]
        self.assertEqual([(w["kind"], w["id"], [(t["who"], t["text"]) for t in w["thread"]]) for w in self.inbox(self.a)], [("room", answer, [("Ada", "Is this right?"), ("Sam", "It is.")])])
        self.assertEqual((self.inbox(self.b), self.told(1, 0.4)), ([], []))
        self.post("Thanks.", self.a, answers=answer)
        self.assertEqual(self.inbox(self.a), [])

    def test_one_is_addressed_by_name_and_nobody_is_the_first_assistant(self):
        self.post("@ben look at the plan")
        self.assertEqual((len(self.inbox(self.b)), self.inbox(self.a)), (1, []))
        self.post("Who has time?")
        self.assertIn("Who has time?", self.told(1)[0])
        self.assertIn("/api/room", self.told(1)[0])

    def test_what_the_owner_adds_to_their_own_message_goes_where_that_went(self):
        asked = self.post("@Ada look at the plan")[1]["id"]
        self.post("Only the title", answers=asked)
        self.assertEqual([w["thread"][-1]["text"] for w in self.inbox(self.a)], ["@Ada look at the plan", "Only the title"])
        self.post("I can take that", author="rodin", answers=asked)      # the first assistant's own words call nobody
        self.assertEqual((len(self.inbox(self.a)), self.told(1, 0.4)), (2, []))

    def test_two_of_them_do_not_keep_each_other_talking(self):
        first = self.post("@Ben what do you think?", self.a)[1]["id"]
        self.post("@Ada this", self.b, answers=first)
        self.assertEqual((self.inbox(self.a), self.inbox(self.b), self.told(1, 0.4)), ([], [], []))
        self.post("@Ben review this", author="rodin")      # the first assistant gives out work
        self.assertEqual(len(self.inbox(self.b)), 1)

    def test_only_so_many_an_hour(self):
        said = [self.post(f"Thing {n}", self.a)[0] for n in range(13)]
        self.assertEqual((said.count(200), said[-1]), (12, 429))
        self.assertEqual(self.post("Another's", self.b)[0], 200)

    def test_the_owner_has_seen_it(self):
        for n in range(3):
            self.post(f"Thing {n}", self.a)
        self.assertEqual(self.call("POST", "/api/room/seen", {"n": 2}, key=self.a)[0], 403)
        self.call("POST", "/api/room/seen", {"n": 2})
        self.assertEqual(self.room()["unseen"], 1)
        self.call("POST", "/api/room/seen", {"n": 1})      # another device, late
        self.call("POST", "/api/room/seen", {"n": 99})
        self.post("One more", self.b)
        self.assertEqual(self.room()["unseen"], 1)


class Others(unittest.TestCase):
    def test_a_guest_and_a_school_instance_have_none_of_it(self):
        for env in ({"WRITER_GUEST": "1"}, SCHOOL_ENV):
            server = Server(token="t", env_extra=env)
            self.addCleanup(server.stop)
            self.assertEqual(server.request("GET", "/api/room", headers={"Authorization": "Bearer t"})[0], 404)


del Case
if __name__ == "__main__":
    unittest.main()
