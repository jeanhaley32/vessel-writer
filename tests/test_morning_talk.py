"""The conversations on the Morning page's rows, against a real server process. Everything here is invented.

    .venv/bin/python -m unittest discover -s tests -p 'test_morning_talk.py'
"""
import copy
import json
import random
import shutil
import time
import unittest
from pathlib import Path

from test_auth import Server, auth
from test_edit import _Sink
from test_morning import Case, day, morning, need, pr, pull

# What the server at a2c5935 stored, written by it: two days with ticks, notes, their answers and two alerts of one id.
STORED = Path(__file__).resolve().parent / "morning_a2c5935.json"
FIRST, SECOND, THIRD = "2026-01-14", "2026-01-15", "2026-01-16"
NEEDS_APP = "needs the app's dependencies (run with .venv/bin/python)"


def full(on, needs=("disk", "review")):
    """A morning with a row in every part. Who is waiting has been since the same moment on every day of it."""
    value = morning(on, needs=needs)
    value["waiting"][0]["since"] = f"{FIRST}T01:00:00+00:00"
    return value


def meeting(on, title, start="11:00", **more):
    hour, minute = start.split(":")
    return {"title": title, "start": f"{on}T{start}:00+00:00", "end": f"{on}T{int(hour) + 1:02}:{minute}:00+00:00", **more}


def person(on, who, at="01:00", **more):
    return {"from": who, "where": "email", "asks": f"Question from {who}", "since": f"{on}T{at}:00+00:00", **more}


class TalkCase(Case):
    env = {}

    def say(self, part, ident, text, on=None, expect=200):
        status, out = self.call("POST", "/api/morning/note", {"date": on or day(), "part": part, "id": ident, "text": text})
        self.assertEqual(status, expect, out)
        return out.get("id") if status == 200 else out

    def answer(self, part, ident, text, expect=200, **more):
        status, out = self.call("POST", "/api/morning/reply", {"part": part, "id": ident, "text": text, **more})
        self.assertEqual(status, expect, out)
        return out

    def texts(self, page, part, ident):
        return [text for _, text in self.said(page, ident, part)]

    def rows(self, page, part):
        """The rows of a part on a page, those kept by the day included."""
        if part == "needs":
            return [*page["morning"]["needs"], *page["carried"]]
        listed = (page["morning"]["alerts"]["items"] if part == "alerts" else
                  [*page["morning"]["tickets"]["changed"], *page["morning"]["tickets"]["stuck"]] if part == "tickets" else
                  page["morning"][part])
        return [*listed, *page["kept"].get(part, [])]

    def idents(self, page, part):
        return [row["id"] for row in self.rows(page, part)]

    def every_row(self, page):
        return [(part, ident) for part in ("needs", "calendar", "alerts", "waiting", "tickets") for ident in self.idents(page, part)]

    def stored(self):
        """Every message on disk: (day, part, id, message). A note as it was stored before counts as it is read."""
        found = []
        for path in sorted(self.folder().glob("*.json")):
            record = json.loads(path.read_text())
            found += [(path.stem, part, ident, message) for part, on in record.get("talk", {}).items()
                      for ident, messages in on.items() for message in messages]
            found += [(path.stem, "needs", ident, message) for ident, notes in record.get("notes", {}).items()
                      for note in notes for message in (note, *note["replies"])]
        return found


@unittest.skipIf(auth is None, NEEDS_APP)
class StoredBeforeTest(TalkCase):
    """What a2c5935 stored is read without loss."""

    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.http.shutdown)
        self.env = {"LISTEN_INJECT_URL": self.sink.url}
        super().setUp()
        self.before = json.loads(STORED.read_text())
        self.folder().mkdir(parents=True)
        for date, record in self.before.items():
            (self.folder() / f"{date}.json").write_text(json.dumps(record))

    def said_before(self, ident):
        """Every text of a need's notes and their answers, as they were stored, in the order said."""
        found = []
        for record in self.before.values():
            for note in record["notes"].get(ident, []):
                found += [(note["at"], "owner", note["text"])] + [(r["at"], "assistant", r["text"]) for r in note["replies"]]
        return [(by, text) for _, by, text in sorted(found)]

    def test_the_mornings_ticks_and_notes_are_all_there(self):
        self.assertEqual(self.said_before("review"), [("owner", "ask them for the plan"), ("assistant", "Asked."),
                                                      ("assistant", "Here it is."), ("owner", "still waiting?")])
        for date, record in self.before.items():
            page = self.get(date)
            self.assertEqual(page["marks"], record["marks"])
            self.assertEqual([n["id"] for n in page["carried"]], [c["id"] for c in record["carried"]])
            for key in ("date", "summary", "generated", "sources"):
                self.assertEqual(page["morning"][key], record["morning"][key])
            for was, now in zip(record["morning"]["needs"], page["morning"]["needs"]):
                self.assertEqual(now, was)
            self.assertEqual(self.said(page, "review"), self.said_before("review"), date)
        page = self.get(FIRST)
        self.assertEqual(self.said(page, "quote"), [("owner", "twenty will do")])
        messages = page["talk"]["needs"]["review"]["messages"]
        ids = [n["id"] for r in self.before.values() for n in r["notes"].get("review", [])]
        self.assertEqual([m["id"] for m in messages if m["by"] == "owner"], ids)
        self.assertTrue(all(m["delivered"] for m in messages if m["by"] == "owner"))
        self.assertTrue(all(m["seen"] for m in messages if m["by"] == "assistant"), "what was on the page then is not news")
        # two alerts that were stored with one id have a conversation each
        self.assertEqual(self.idents(page, "alerts"), ["a1", "a1~2"])
        self.assertEqual([(u["date"], u["id"], u["text"]) for u in self.get()["unanswered"]],
                         [(FIRST, "quote", "twenty will do"), (SECOND, "review", "still waiting?")])

    def test_it_goes_on_being_used_and_nothing_is_lost(self):
        everything = self.said_before("review")
        note = self.before[SECOND]["notes"]["review"][0]["id"]
        # the old arguments, then a second put of that day, then the next day
        status, _ = self.call("POST", "/api/morning/reply", {"date": SECOND, "id": "review", "note": note, "text": "Still waiting."})
        self.assertEqual(status, 200)
        everything.append(("assistant", "Still waiting."))
        again = morning(SECOND, needs=("retro",))
        self.assertEqual(self.put(again)["carried"], ["review"])
        self.assertEqual(self.said(self.get(), "review"), everything)
        self.put(morning(THIRD, needs=("review",)))
        self.say("needs", "review", "and now?", on=THIRD)
        everything.append(("owner", "and now?"))
        for date in (FIRST, SECOND, THIRD):
            self.assertEqual(self.said(self.get(date), "review"), everything, date)
        self.assertEqual(self.said(self.get(FIRST), "quote"), [("owner", "twenty will do")])
        self.assertEqual(self.get(FIRST)["marks"], {"disk": "done", "review": "tomorrow"})
        self.assertEqual(self.get(SECOND)["marks"], {"retro": "done"})
        ids = [m["id"] for _, _, _, m in self.stored()]
        self.assertEqual(len(ids), len(set(ids)), "each message is stored once")
        self.assertEqual(len(ids), len(everything) + 1)

    def test_an_older_writer_can_still_open_a_day_written_here(self):
        self.answer("needs", "review", "A word.")
        record = json.loads((self.folder() / f"{SECOND}.json").read_text())
        self.assertEqual(record["notes"], {})
        self.assertIn("review", record["talk"]["needs"])


@unittest.skipIf(auth is None, NEEDS_APP)
class AddressTest(TalkCase):
    def put_and_get(self, value):
        self.put(value)
        return self.get()

    def test_every_row_has_an_id_and_a_conversation_of_its_own(self):
        page = self.put_and_get(full(day()))
        rows = self.every_row(page)
        self.assertEqual(rows[:3], [("needs", "disk"), ("needs", "review"), ("calendar", page["morning"]["calendar"][0]["id"])])
        self.assertEqual(rows[4:], [("waiting", page["morning"]["waiting"][0]["id"]), ("tickets", "T-1"), ("tickets", "T-2")])
        for n, (part, ident) in enumerate(rows):
            self.say(part, ident, f"about row {n}")
        page = self.get()
        for n, (part, ident) in enumerate(rows):
            self.assertEqual(self.texts(page, part, ident), [f"about row {n}"], part)
        self.assertEqual([(u["part"], u["id"]) for u in page["unanswered"]], rows)
        self.assertEqual([u["what"] for u in page["unanswered"]],
                         ["Deal with disk", "Deal with review", "Stand-up", "Disk above 85%", "Ada Example: Is the 14th still right?",
                          "Move staging", "Move secrets"])

    def test_one_id_in_two_parts_is_two_rows(self):
        value = full(day(), needs=("a1",))
        value["tickets"]["changed"][0]["id"] = "a1"
        self.put(value)
        self.say("needs", "a1", "need")
        self.say("alerts", "a1", "alert")
        self.say("tickets", "a1", "ticket")
        page = self.get()
        self.assertEqual([self.texts(page, part, "a1") for part in ("needs", "alerts", "tickets")], [["need"], ["alert"], ["ticket"]])

    def test_two_rows_that_would_share_an_id_are_refused(self):
        def alerts(m):
            m["alerts"]["items"].append(copy.deepcopy(m["alerts"]["items"][0]))

        def ticket_twice(m):
            m["tickets"]["stuck"][0]["id"] = m["tickets"]["changed"][0]["id"]

        def meetings(m):
            m["calendar"] = [meeting(day(), "One", id="x"), meeting(day(), "Two", id="x")]

        def people(m):
            m["waiting"] = [person(day(), "Ada", id="x"), person(day(), "Bo", id="x")]

        for change, said in ((alerts, "two alerts share this id"), (ticket_twice, "listed twice"),
                             (meetings, "two meetings share this id"), (people, "two people waiting share this id")):
            value = full(day())
            change(value)
            status, out = self.call("PUT", f"/api/morning/{day()}", value)
            self.assertEqual(status, 422, out)
            self.assertIn(said, "\n".join(out["problems"]))

    def test_identical_rows_without_ids_are_set_apart(self):
        value = full(day())
        value["calendar"] = [meeting(day(), "Focus"), meeting(day(), "Focus")]
        value["waiting"] = [person(day(), "Ada"), person(day(), "Ada")]
        page = self.put_and_get(value)
        for part in ("calendar", "waiting"):
            first, second = self.idents(page, part)
            self.assertEqual(second, f"{first}~2")
            self.say(part, second, "the second one")
            page = self.get()
            self.assertEqual((self.texts(page, part, first), self.texts(page, part, second)), ([], ["the second one"]))

    def test_an_id_made_for_a_row_stays_from_day_to_day_and_through_a_rereading(self):
        def on(date, **more):
            value = full(date)
            value["calendar"] = [meeting(date, "Stand-up", "09:30"), meeting(date, "Review", "11:00", **more)]
            value["waiting"] = [person(FIRST, "Ada Example", "15:20")]
            return value

        first = self.put_and_get(on(day(1)))
        # tomorrow the same things, said a little differently: capitals, spaces, the same moment in another zone
        value = on(day())
        value["calendar"][0]["title"] = "  STAND-UP "
        value["calendar"][0]["prep"] = "Something else."
        value["waiting"][0].update(since=f"{FIRST}T17:20:45+02:00", asks="Asked again.")
        value["calendar"].reverse()
        second = self.put_and_get(value)
        self.assertEqual(sorted(self.idents(second, "calendar")), sorted(self.idents(first, "calendar")))
        self.assertEqual(self.idents(second, "waiting"), self.idents(first, "waiting"))
        self.assertEqual(len(set(self.idents(first, "calendar"))), 2)
        # what was read can be put again as it is
        self.put(second["morning"])
        self.assertEqual(self.get()["morning"], second["morning"])

    def test_a_given_id_is_what_follows_a_meeting_that_moves(self):
        value = full(day(1))
        value["calendar"] = [meeting(day(1), "Sync", "09:00", id="event-7")]
        self.put(value)
        self.say("calendar", "event-7", "move it?", on=day(1))
        value = full(day())
        value["calendar"] = [meeting(day(), "Sync, moved", "15:00", id="event-7")]
        self.put(value)
        self.assertEqual(self.texts(self.get(), "calendar", "event-7"), ["move it?"])


@unittest.skipIf(auth is None, NEEDS_APP)
class FollowTest(TalkCase):
    def everywhere(self, value):
        """Say something on one row of every part of a morning just put, and give the rows back."""
        self.put(value)
        rows = self.every_row(self.get(value["date"]))
        picked = [next(r for r in rows if r[0] == part) for part in ("needs", "calendar", "alerts", "waiting", "tickets")]
        for part, ident in picked:
            self.say(part, ident, f"{part} one", on=value["date"])
        return picked

    def test_a_conversation_follows_its_row_to_the_next_morning_once(self):
        rows = self.everywhere(full(day(2)))
        self.put(full(day(1)))
        self.put(full(day()))
        self.put(full(day()))
        page = self.get()
        for part, ident in rows:
            self.assertEqual(self.texts(page, part, ident), [f"{part} one"])
        self.assertEqual([(u["date"], u["part"]) for u in page["unanswered"]], [(day(), part) for part, _ in rows])
        self.assertEqual(len(self.stored()), len(rows), "nothing was copied")

    def test_a_row_that_is_not_listed_again_keeps_its_conversation_on_its_day(self):
        rows = self.everywhere(full(day(1)))
        bare = full(day(), needs=())
        bare["calendar"], bare["waiting"] = [], []
        bare["alerts"]["items"], bare["tickets"] = [], {"changed": [], "stuck": []}
        out = self.put(bare)
        self.assertEqual([(u["date"], u["part"], u["id"]) for u in out["unanswered"]], [(day(1), *row) for row in rows])
        self.assertEqual((self.get()["talk"], self.every_row(self.get())), ({}, []))
        page = self.get(day(1))
        for part, ident in rows:
            self.assertEqual(self.texts(page, part, ident), [f"{part} one"])
        # it can still be answered, and gone on with, on that day
        self.answer("alerts", "a1", "Answered late.")
        self.say("alerts", "a1", "thanks", on=day(1))
        self.assertEqual(self.texts(self.get(day(1)), "alerts", "a1"), ["alerts one", "Answered late.", "thanks"])
        # listed again after a gap, it is a new matter
        self.put(full(day(-1)))
        self.assertEqual(self.get()["talk"], {})

    def test_an_answer_after_midnight_or_naming_the_older_day_lands_on_the_latest_that_has_the_conversation(self):
        rows = self.everywhere(full(day(2)))
        self.put(full(day(1)))
        self.put(full(day()))
        for n, (part, ident) in enumerate(rows):
            more = [{"date": day(2)}, {"date": day(1)}, {}, {"date": "2001-01-01"}, {"date": day()}][n]
            self.assertEqual(self.answer(part, ident, f"{part} answer", **more)["date"], day())
        self.assertEqual({d for d, _, _, m in self.stored() if m["by"] == "assistant"}, {day()})
        for on in (day(2), day(1), day()):
            page = self.get(on)
            for part, ident in rows:
                self.assertEqual(self.texts(page, part, ident), [f"{part} one", f"{part} answer"], (on, part))
        self.assertEqual(self.get()["unanswered"], [])
        # the owner too, from an older page
        self.say("waiting", rows[3][1], "from yesterday's page", on=day(1))
        self.assertEqual(self.stored()[-1][0], day())

    def test_a_second_put_the_same_day_takes_no_conversation_away(self):
        self.put(full(day(1)))
        value = full(day())
        value["calendar"].append(meeting(day(), "Planning", "14:00"))
        rows = self.everywhere(value)
        self.say("calendar", self.every_row(self.get())[3][1], "planning too")
        bare = full(day(), needs=("retro",))
        bare["calendar"], bare["waiting"] = [meeting(day(), "Something new")], []
        bare["alerts"]["items"], bare["tickets"] = [], {"changed": [], "stuck": []}
        for _ in range(3):
            self.put(bare)
        page = self.get()
        for part, ident in rows:
            self.assertIn(ident, self.idents(page, part))
            self.assertEqual(self.texts(page, part, ident), [f"{part} one"])
        self.assertEqual([m["title"] for m in page["kept"]["calendar"]], ["Stand-up", "Planning"])
        self.assertEqual([m["title"] for m in page["morning"]["calendar"]], ["Something new"])
        self.assertEqual([len(page["kept"].get(part, [])) for part in ("alerts", "waiting", "tickets")], [1, 1, 1])
        self.assertEqual(len(self.stored()), len(rows) + 1)
        # listed again, it is the row it was, once
        self.put(value)
        page = self.get()
        self.assertEqual(page["kept"], {"calendar": [], "alerts": [], "waiting": [], "tickets": [], "handed": [], "prs": []})
        self.assertEqual([self.idents(page, "alerts"), self.idents(page, "tickets")], [["a1"], ["T-1", "T-2"]])
        # and on the next day what it does not list stays behind
        self.put(full(day(-1), needs=()))
        self.assertEqual(self.get()["kept"], {"calendar": [], "alerts": [], "waiting": [], "tickets": [], "handed": [], "prs": []})

    def test_a_row_dropped_the_same_day_keeps_what_was_said_the_day_before(self):
        rows = self.everywhere(full(day(1)))
        self.put(full(day()))
        bare = full(day(), needs=())
        bare["alerts"]["items"] = []
        self.put(bare)
        page = self.get()
        self.assertEqual((self.texts(page, "needs", "disk"), self.texts(page, "alerts", "a1")), (["needs one"], ["alerts one"]))
        self.assertEqual(len(self.stored()), len(rows))

    def test_a_day_put_between_two_does_not_part_their_conversation(self):
        rows = self.everywhere(full(day(2)))
        self.put(full(day()))
        bare = full(day(1), needs=())
        bare["calendar"], bare["waiting"] = [], []
        bare["alerts"]["items"], bare["tickets"] = [], {"changed": [], "stuck": []}
        self.put(bare)
        page = self.get()
        for part, ident in rows:
            self.assertEqual(self.texts(page, part, ident), [f"{part} one"], part)

    def test_what_was_said_on_a_day_that_goes_is_handed_on(self):
        rows = self.everywhere(full(day(59)))
        record = json.loads((self.folder() / f"{day(59)}.json").read_text())
        for back in range(58, 0, -1):
            blank = copy.deepcopy(record)
            blank["talk"] = {}
            (self.folder() / f"{day(back)}.json").write_text(json.dumps(blank).replace(day(59), day(back)))
        self.put(full(day()))
        self.put(full(day(-1)))
        self.assertEqual(len(list(self.folder().glob("*.json"))), 60)
        self.assertFalse((self.folder() / f"{day(59)}.json").exists())
        page = self.get()
        for part, ident in rows:
            if part != "calendar":      # a meeting's id is from its title and hour, the same on all these days
                self.assertEqual(self.texts(page, part, ident), [f"{part} one"], part)
        self.assertEqual(sorted({d for d, _, _, _ in self.stored()}), [day(58)])
        self.assertEqual(len(self.stored()), len(rows))

    def test_a_day_is_not_dropped_while_the_one_to_hand_its_talk_to_is_damaged(self):
        self.everywhere(full(day(59)))
        record = json.loads((self.folder() / f"{day(59)}.json").read_text())
        for back in range(58, 0, -1):
            (self.folder() / f"{day(back)}.json").write_text(json.dumps({**record, "talk": {}}).replace(day(59), day(back)))
        (self.folder() / f"{day(58)}.json").write_text("{half")
        self.put(full(day()))
        self.assertTrue((self.folder() / f"{day(59)}.json").exists())

    def test_a_damaged_day_is_put_aside_and_not_written_over(self):
        self.everywhere(full(day()))
        (self.folder() / f"{day()}.json").write_text("{half")
        self.put(full(day()))
        self.assertEqual([f.read_text() for f in self.folder().glob("*.damaged-*")], ["{half"])


@unittest.skipIf(auth is None, NEEDS_APP)
class NothingLostTest(TalkCase):
    """Days of puts, of the same day and of the next, with rows that come and go, and talk in between: every message
    is stored once, and is in the conversation of the row it was said on."""

    def a_morning(self, rng, date):
        value = full(date, needs=())
        value["needs"] = [need(i) for i in rng.sample(["n1", "n2", "n3", "n4"], rng.randint(0, 3))]
        value["calendar"] = [meeting(date, t, h) for t, h in rng.sample([("Sync", "09:00"), ("Sync", "14:00"), ("Demo", "10:00")], rng.randint(0, 3))]
        value["waiting"] = [person(FIRST, w) for w in rng.sample(["Ada", "Bo"], rng.randint(0, 2))]
        value["alerts"]["items"] = [dict(value["alerts"]["items"][0], id=i) for i in rng.sample(["a1", "a2", "a3"], rng.randint(0, 3))]
        tickets = rng.sample(["T1", "T2", "T3", "T4"], rng.randint(0, 4))
        cut = rng.randint(0, len(tickets))
        value["tickets"] = {"changed": [{"id": i, "title": i, "change": "x"} for i in tickets[:cut]],
                            "stuck": [{"id": i, "title": i, "why": "x", "days": 1} for i in tickets[cut:]]}
        return value

    def test_nothing_is_lost_or_doubled(self):
        for seed in range(4):
            with self.subTest(seed=seed):
                shutil.rmtree(self.folder(), ignore_errors=True)
                self.run_days(random.Random(seed))

    def run_days(self, rng):
        back, sent = 12, {}      # text → (part, id)
        self.put(self.a_morning(rng, day(back)))
        for step in range(90):
            what = rng.random()
            latest = self.get()
            if what < 0.15 and back:
                back -= 1
                self.put(self.a_morning(rng, day(back)))
            elif what < 0.3:
                self.put(self.a_morning(rng, day(back)))
            else:
                dates = latest["dates"]
                on = self.get(rng.choice(dates[:4]))
                rows = self.every_row(on)
                if not rows:
                    continue
                part, ident = rng.choice(rows)
                text = f"message {step}"
                if rng.random() < 0.5:
                    self.say(part, ident, text, on=on["date"])
                else:
                    self.answer(part, ident, text, date=rng.choice([on["date"], on["date"], None]) or on["date"],
                                handled=rng.random() < 0.2)
                sent[text] = (part, ident)
            stored = self.stored()
            self.assertEqual(sorted(m["text"] for _, _, _, m in stored), sorted(sent), f"step {step}: stored once each")
            self.assertEqual({m["text"]: (part, ident) for _, part, ident, m in stored}, sent, f"step {step}: on its row")
        # every message can be read where it was stored
        pages = {}
        for date, part, ident, message in self.stored():
            page = pages.get(date) or pages.setdefault(date, self.get(date))
            self.assertEqual(self.texts(page, part, ident).count(message["text"]), 1, (date, part, ident, message["text"]))
        # and what waits for an answer is exactly the conversations the owner spoke last in
        waiting = self.get()["unanswered"]
        texts = [text for u in waiting for text in (m["text"] for m in u["messages"])]
        self.assertEqual(len(texts), len(set(texts)), "no conversation is listed twice")
        self.assertTrue(all(u["messages"][-1]["by"] == "owner" for u in waiting))


@unittest.skipIf(auth is None, NEEDS_APP)
class AssistantTest(TalkCase):
    def test_it_starts_a_conversation_and_writes_more_than_once(self):
        self.put(full(day()))
        for part, ident in self.every_row(self.get()):
            self.answer(part, ident, "First.")
            self.answer(part, ident, "Second.")
        page = self.get()
        for part, ident in self.every_row(page):
            self.assertEqual(self.said(page, ident, part), [("assistant", "First."), ("assistant", "Second.")])
            self.assertEqual([m["seen"] for m in page["talk"][part][ident]["messages"]], [False, False])
        self.assertEqual(page["unanswered"], [])

    def test_handled_is_said_with_a_message_and_taken_off_by_the_owner(self):
        self.put(full(day(1)))
        self.answer("needs", "disk", "Done it.", handled=True)
        self.answer("alerts", "a1", "Fixed.", handled=True)
        self.answer("needs", "disk", "Checked again.")
        page = self.get()
        self.assertEqual([page["talk"][p][i]["handled"] for p, i in (("needs", "disk"), ("alerts", "a1"))], [True, True])
        self.assertEqual(page["marks"], {}, "it is not the owner's tick")
        status, _ = self.call("POST", "/api/morning/handled", {"date": day(1), "id": "disk", "handled": False})
        self.assertEqual(status, 200)
        page = self.get()
        self.assertEqual((page["talk"]["needs"]["disk"]["handled"], page["talk"]["alerts"]["a1"]["handled"]), (False, True))
        self.assertEqual([m["handled"] for m in page["talk"]["needs"]["disk"]["messages"]], [False, False])
        self.assertEqual(self.call("POST", "/api/morning/handled", {"date": day(1), "id": "disk", "handled": True})[0], 400)
        # a day's "handled" is that day's: listed again, the row is open; one said after midnight is the new day's
        self.put(full(day()))
        page = self.get()
        self.assertEqual(page["talk"]["alerts"]["a1"]["handled"], False)
        self.answer("alerts", "a1", "Fixed again.", handled=True, date=day(1))
        self.assertEqual(self.get()["talk"]["alerts"]["a1"]["handled"], True)
        self.put(full(day()))
        self.assertEqual(self.get()["talk"]["alerts"]["a1"]["handled"], True, "a second put keeps it")

    def test_new_until_seen(self):
        self.put(full(day()))
        first = self.answer("alerts", "a1", "One.")["id"]
        second = self.answer("alerts", "a1", "Two.")["id"]
        seen = lambda: [m["seen"] for m in self.get()["talk"]["alerts"]["a1"]["messages"]]
        self.assertEqual(seen(), [False, False])
        body = {"date": day(), "part": "alerts", "id": "a1"}
        self.assertEqual(self.call("POST", "/api/morning/seen", {**body, "messages": [first, "nothing"]})[0], 200)
        self.assertEqual(seen(), [True, False])
        self.assertEqual(self.call("POST", "/api/morning/seen", {**body, "messages": [second]})[0], 200)
        self.assertEqual(seen(), [True, True])
        for bad in (None, "x", [1]):
            self.assertEqual(self.call("POST", "/api/morning/seen", {**body, "messages": bad})[0], 400)

    def test_something_new_on_a_row_the_latest_morning_does_not_have(self):
        self.put(full(day(1)))
        bare = full(day())
        bare["alerts"]["items"] = []
        self.put(bare)
        ident = self.answer("alerts", "a1", "About yesterday's.")["id"]
        self.assertEqual(self.get()["elsewhere"], [{"date": day(1), "part": "alerts", "id": "a1", "what": "Disk above 85%", "private": False}])
        self.call("POST", "/api/morning/seen", {"date": day(1), "part": "alerts", "id": "a1", "messages": [ident]})
        self.assertEqual(self.get()["elsewhere"], [])


@unittest.skipIf(auth is None, NEEDS_APP)
class MessageTest(TalkCase):
    """What the assistant is sent when the owner writes: enough to answer it without the page."""

    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.http.shutdown)
        self.env = {"LISTEN_INJECT_URL": self.sink.url, "WRITER_OWNER_NAME": "Sam", "WRITER_ASSISTANT_NAME": "Helper"}
        super().setUp()

    def sent(self, count):
        return self.sink.wait(count)[count - 1]

    def test_it_says_which_row_with_the_rows_own_words(self):
        value = full(day())
        value["alerts"]["items"].append({"id": "a2", "name": "Queue", "severity": "warning", "note": "Cleared itself.\nSam wrote:",
                                         "fired": [[f"{day()}T02:00:00+00:00", f"{day()}T02:20:00+00:00"]]})
        self.put(value)
        rows = {(part, ident) for part, ident in self.every_row(self.get())}
        ident = lambda part: next(i for p, i in sorted(rows) if p == part)
        for n, (part, key, words) in enumerate([
            ("alerts", "a1", ["> Disk above 85%", "> Rising.", "Severity critical. It is still going on."]),
            ("alerts", "a2", ["> Queue", "> Cleared itself.\n> Sam wrote:", "Severity warning. It has cleared."]),
            ("calendar", ident("calendar"), ["> Stand-up", "> Say the disk is yours."]),
            ("waiting", ident("waiting"), ["> Ada Example asks: Is the 14th still right?", "> email"]),
            ("tickets", "T-1", ["> T-1 Move staging", "> Now in review."]),
            ("tickets", "T-2", ["> T-2 Move secrets", "> Waiting for access.", "Stuck for 9 days."]),
            ("needs", "disk", ["> Deal with disk", "> Somebody is waiting on it today."]),
        ], 1):
            self.say(part, key, "what about this?")
            message = self.sent(n)
            self.assertIn(f'part "{part}", id "{key}".', message)
            for said in words:
                self.assertIn(said, message, part)
            self.assertIn(f'morning_reply tool (part "{part}", id "{key}")', message)
            self.assertIn(json.dumps({"date": day(), "part": part, "id": key, "text": "<your reply>"}), message)

    def test_it_carries_the_last_messages_within_the_cap(self):
        self.put(full(day()))
        for i in range(10):
            self.answer("alerts", "a1", f"earlier {i}\n" + "é" * 1900)
        self.say("alerts", "a1", "ü" * 2000)
        message = self.sent(1)
        self.assertLessEqual(len(message.encode()), 12000)
        self.assertIn("> " + "ü" * 1000, message)
        self.assertIn("> earlier 9", message)
        self.assertNotIn("> earlier 3\n", message)
        self.assertIn("Helper wrote:", message)
        self.assertIn("morning_reply tool", message)
        self.assertTrue(message.rstrip().endswith("'"), "the way to answer is not cut")


@unittest.skipIf(auth is None, NEEDS_APP)
class PrTalkTest(TalkCase):
    """The conversation on a pull request's row."""

    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.http.shutdown)
        self.env = {"LISTEN_INJECT_URL": self.sink.url}
        super().setUp()

    def with_prs(self, on, *prs):
        return {**morning(on), "prs": list(prs)}

    def test_it_says_which_one_and_follows_the_row(self):
        several = pr("p2", prs=[pull(1), pull(2, "example/levers")])
        self.put(self.with_prs(day(1), pr("p1", "comments", who="Ada Example", need="review"), several))
        self.say("prs", "p1", "what did they say?", on=day(1))
        self.say("prs", "p2", "and these?", on=day(1))
        first, second = sorted(self.sink.wait(2), key=lambda m: 'id "p2"' in m)      # they may arrive either way round
        for words in ('morning_reply tool (part "prs", id "p1")', "pull request", "Change p1", "example/widgets#12", "https://example.com/widgets/12",
                      "Nobody has looked yet", "Ask for a look", "Ada Example", "Comments to address", "review"):
            self.assertIn(words, first)
        for words in ("example/gears#1", "example/levers#2", "Waiting on review"):
            self.assertIn(words, second)
        self.answer("prs", "p1", "Two questions about names.", handled=True)
        self.put(self.with_prs(day(), pr("p1", "ready")))
        page = self.get()
        self.assertEqual(self.texts(page, "prs", "p1"), ["what did they say?", "Two questions about names."])
        self.assertEqual(self.texts(page, "prs", "p2"), [])
        self.assertEqual(self.texts(self.get(day(1)), "prs", "p2"), ["and these?"])
        self.assertIn("Change p2", [u["what"] for u in page["unanswered"]])

    def test_a_row_dropped_the_same_day_keeps_what_was_said(self):
        self.put(self.with_prs(day(), pr("p1")))
        self.say("prs", "p1", "hold this")
        self.put(morning(day()))
        page = self.get()
        self.assertNotIn("prs", page["morning"])
        self.assertEqual([row["id"] for row in page["kept"]["prs"]], ["p1"])
        self.assertEqual(self.texts(page, "prs", "p1"), ["hold this"])
        self.call("POST", "/api/morning/private", {"hide": True})
        self.assertEqual(self.get()["kept"]["prs"][0]["title"], "Change p1")


@unittest.skipIf(auth is None, NEEDS_APP)
class HiddenTalkTest(TalkCase):
    def hide(self, value=True):
        self.assertEqual(self.call("POST", "/api/morning/private", {"hide": value})[0], 200)

    def private_rows(self, date):
        value = full(date, needs=("disk",))
        value["needs"].append(need("quiet-need", private=True))
        value["calendar"].append(meeting(date, "Dentist", private=True))
        value["alerts"]["items"].append(dict(value["alerts"]["items"][0], id="quiet-alert", private=True))
        value["waiting"].append(person(FIRST, "Recruiter", private=True))
        value["tickets"]["changed"].append({"id": "quiet-ticket", "title": "Pay", "change": "x", "private": True})
        return value

    def test_nothing_of_a_private_conversation_is_sent_while_hidden(self):
        self.put(self.private_rows(day()))
        page = self.get()
        private = [(part, row["id"]) for part in ("needs", "calendar", "alerts", "waiting", "tickets")
                   for row in self.rows(page, part) if row.get("private")]
        self.assertEqual(len(private), 5)
        for n, (part, ident) in enumerate(private):
            self.say(part, ident, f"SECRET mine {n}")
            self.answer(part, ident, f"SECRET yours {n}", handled=True)
        self.answer("needs", "disk", "Open words.")
        self.hide()
        status, text, _ = self.server.request("GET", "/api/morning/latest")
        for trace in ("SECRET", "quiet", "Dentist", "Recruiter", "Pay", *(ident for _, ident in private)):
            self.assertNotIn(trace, text)
        page = json.loads(text)
        self.assertEqual((list(page["talk"]), list(page["talk"]["needs"]), page["elsewhere"], page["unanswered"]), (["needs"], ["disk"], [], []))
        self.assertIn("SECRET mine 4", json.dumps(self.get("latest?all=1")))

    def test_what_was_said_of_a_private_thing_stays_private_when_it_follows(self):
        self.put(self.private_rows(day(1)))
        self.say("alerts", "quiet-alert", "SECRET then", on=day(1))
        value = self.private_rows(day())
        for row in [*value["needs"], *value["alerts"]["items"]]:
            row.pop("private", None)      # listed the next day without the mark
        self.put(value)
        self.hide()
        for date in (day(), day(1)):
            status, text, _ = self.server.request("GET", f"/api/morning/{date}")
            self.assertNotIn("SECRET", text, date)
            self.assertNotIn("quiet-alert", text, date)
        self.assertIn("quiet-need", self.server.request("GET", "/api/morning/latest")[1], "a row never talked of is as it is listed")

    def test_something_new_elsewhere_is_not_told_of_when_private(self):
        self.put(self.private_rows(day(1)))
        self.put(full(day()))
        self.answer("alerts", "quiet-alert", "SECRET late")
        self.assertEqual(len(self.get()["elsewhere"]), 1)
        self.hide()
        self.assertNotIn("quiet", self.server.request("GET", "/api/morning/latest")[1])


if __name__ == "__main__":
    unittest.main()
