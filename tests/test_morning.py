"""The Morning page's server side (/api/morning), against a real server process. Everything in the mornings is invented.

    .venv/bin/python -m unittest discover -s tests -p 'test_morning.py'
"""
import copy
import json
import socket
import stat
import time
import unittest
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from test_auth import Server, auth, free_port
from test_edit import _Sink
from test_school import SCHOOL_ENV

TOKEN = {"Authorization": "Bearer t"}
TODAY = date.today()


def day(back=0):
    return (TODAY - timedelta(days=back)).isoformat()


def every_row(value):
    return [*value["needs"], *value["calendar"], *value["alerts"]["items"], *value["waiting"], *value.get("handed", []),
            *value.get("prs", []), *value["tickets"]["changed"], *value["tickets"]["stuck"]]


def as_sent(value):
    """A morning read back, without the numbers of its rows and the ids of those that were sent with none."""
    value = copy.deepcopy(value)
    for row in every_row(value):
        row.pop("no", None)
    for row in [*value["calendar"], *value["waiting"]]:
        if row.get("id", "").startswith("~"):
            del row["id"]
    return value


def need(ident, what=None, **more):
    return {"id": ident, "what": what or f"Deal with {ident}", "why": "Somebody is waiting on it today.", "source": "tickets", **more}


def morning(on, needs=("disk", "review")):
    at = lambda h, m=0: f"{on}T{h:02}:{m:02}:00+00:00"
    return {
        "date": on, "summary": "One alert is still going.", "generated": at(8),
        "sources": [{"id": i, "name": i.title(), "ok": True, "checked": at(8)} for i in ("calendar", "email", "tickets", "alerts")]
                   + [{"id": "slack", "name": "Slack", "ok": False, "note": "the sign-in expired"}],
        "needs": [need(n) if isinstance(n, str) else n for n in needs],
        "calendar": [{"title": "Stand-up", "start": at(9, 30), "end": at(9, 45), "prep": "Say the disk is yours.", "optional": False,
                      "link": "https://example.com/cal/1"}],
        "alerts": {"from": at(0), "to": at(8), "items": [
            {"id": "a1", "name": "Disk above 85%", "severity": "critical", "fired": [[at(3), None], [at(1), at(2)]], "week": 2, "note": "Rising."}]},
        "waiting": [{"from": "Ada Example", "where": "email", "asks": "Is the 14th still right?", "since": at(1), "link": "mailto:ada@example.com"}],
        "tickets": {"changed": [{"id": "T-1", "title": "Move staging", "change": "Now in review.", "link": "doc:plans/the move.md"}],
                    "stuck": [{"id": "T-2", "title": "Move secrets", "days": 9, "why": "Waiting for access."}]},
    }


class Case(unittest.TestCase):
    env = {}
    token = None
    headers = {}

    def setUp(self):
        self.server = self.start(self.env)

    def start(self, env, token=None):
        server = Server(token=token or self.token, env_extra={"WRITER_FEATURES_ON": "morning", "LISTEN_INJECT_URL": "http://127.0.0.1:9/", **env})
        self.addCleanup(server.stop)
        return server

    def call(self, method, path, body=None, server=None, headers=None):
        status, text, _ = (server or self.server).request(method, path, body, headers=headers if headers is not None else self.headers)
        try:
            return status, json.loads(text)
        except ValueError:
            return status, text

    def put(self, value, expect=200):
        status, out = self.call("PUT", f"/api/morning/{value['date']}", value)
        self.assertEqual(status, expect, out)
        return out

    def get(self, on="latest", expect=200):
        status, out = self.call("GET", f"/api/morning/{on}")
        self.assertEqual(status, expect, out)
        return out

    def mark(self, on, ident, mark, expect=200):
        status, out = self.call("POST", "/api/morning/mark", {"date": on, "id": ident, "mark": mark})
        self.assertEqual(status, expect, out)

    def note(self, on, ident, text, expect=200):
        status, out = self.call("POST", "/api/morning/note", {"date": on, "id": ident, "text": text})
        self.assertEqual(status, expect, out)
        return out.get("id") if status == 200 else out

    def said(self, page, ident, part="needs"):
        """[(who, text)] of one row's conversation."""
        return [(m["by"], m["text"]) for m in page["talk"].get(part, {}).get(ident, {}).get("messages", [])]

    def ids(self, page):
        return [n["id"] for n in page["morning"]["needs"]], [n["id"] for n in page["carried"]]

    def folder(self):
        return Path(self.server.tmp) / "state" / "mornings"


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class StorageTest(Case):
    def test_a_morning_is_stored_and_read_back(self):
        self.assertEqual(self.call("GET", "/api/morning"), (200, {"dates": [], "hide_private": False}))
        self.assertEqual(self.get(expect=404)["detail"], "there is no morning yet")
        sent = morning(day())
        out = self.put(sent)
        self.assertEqual((out["ok"], out["date"], out["carried"], out["unanswered"]), (True, day(), [], []))
        page = self.get()
        self.assertEqual(as_sent(page["morning"]), sent)
        self.assertEqual((page["latest"], page["marks"], page["talk"], page["dates"]), (True, {}, {}, [day()]))
        self.assertEqual(self.get(day())["morning"], page["morning"])
        files = list(self.folder().iterdir())
        self.assertEqual([f.name for f in files], [f"{day()}.json"])
        self.assertEqual(stat.S_IMODE(files[0].stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.folder().stat().st_mode), 0o700)

    def test_what_is_put_can_be_read_and_put_again(self):
        self.put(morning(day()))
        again = self.get()["morning"]
        again["summary"] = "Changed."
        self.put(again)
        self.assertEqual(self.get()["morning"]["summary"], "Changed.")

    def test_the_latest_is_first_and_sixty_are_kept(self):
        self.put(morning(day(1)))
        record = (self.folder() / f"{day(1)}.json").read_text()
        for back in range(2, 61):
            (self.folder() / f"{day(back)}.json").write_text(record.replace(day(1), day(back)))
        self.assertEqual(len(list(self.folder().iterdir())), 60)
        self.put(morning(day()))
        dates = self.call("GET", "/api/morning")[1]["dates"]
        self.assertEqual((len(dates), dates[0], dates[1], dates[-1]), (60, day(), day(1), day(59)))
        self.assertFalse((self.folder() / f"{day(60)}.json").exists())
        out = self.put(morning(day(61)), expect=422)
        self.assertIn("older than the 60", out["problems"][0])
        self.assertFalse((self.folder() / f"{day(61)}.json").exists())

    def test_a_damaged_day_is_said_to_be_and_can_be_put_again(self):
        self.put(morning(day()))
        (self.folder() / f"{day()}.json").write_text("{half")
        self.assertIn("damaged", self.get(expect=500)["detail"])
        self.put(morning(day()))
        self.get()


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class CheckTest(Case):
    def refused(self, change, said):
        value = morning(day())
        change(value)
        status, out = self.call("PUT", f"/api/morning/{day()}", value)
        self.assertEqual(status, 422, f"{said}: {out}")
        self.assertIn(said, "\n".join(out["problems"]))

    def test_every_check_and_nothing_is_changed(self):
        self.put(morning(day()))
        before = self.get()

        def set_(*path):
            *to, last, value = path

            def change(m):
                for key in to:
                    m = m[key]
                m[last] = value
            return change

        def drop(*path):
            def change(m):
                for key in path[:-1]:
                    m = m[key]
                del m[path[-1]]
            return change

        for change, said in [
            (drop("date"), "the morning: date is missing"),
            (set_("date", day(1)), f"being put as the morning of {day()}"),
            (set_("summary", "  "), "summary is missing"),
            (set_("summary", "x" * 1001), "summary is longer than 1000"),
            (set_("generated", f"{day()}T08:00:00"), "generated must be a time with its zone"),
            (set_("generated", "soon"), "generated must be a time"),
            (set_("extra", 1), "'extra' is not a field"),
            (drop("sources"), "sources is missing"),
            (set_("sources", 0, "ok", "yes"), "ok must be true or false"),
            (drop("sources", 0, "checked"), "checked is missing"),
            (drop("sources", 4, "note"), "note is missing"),
            (set_("sources", 1, "id", "calendar"), "two sources share this id"),
            (drop("sources", 3), "alerts is not listed"),
            (set_("needs", [need(f"n{i}") for i in range(101)]), "101 things, 100 at most"),
            (set_("needs", 1, "id", "disk"), "two things share this id"),
            (set_("needs", 0, "id", "has a space"), "id must be 1 to 64"),
            (drop("needs", 0, "why"), "needs 1 (disk): why is missing"),
            (set_("needs", 0, "source", "weather"), "weather is not one of the sources"),
            (set_("needs", 0, "urgent", 1), "urgent must be true or false"),
            (set_("needs", 0, "private", "yes"), "private must be true or false"),
            (set_("calendar", 0, "private", 1), "private must be true or false"),
            (set_("alerts", "items", 0, "private", "no"), "private must be true or false"),
            (set_("waiting", 0, "private", 0), "private must be true or false"),
            (set_("tickets", "changed", 0, "private", []), "private must be true or false"),
            (set_("tickets", "stuck", 0, "private", "true"), "private must be true or false"),
            (set_("summary_private", True), "'summary_private' is not a field"),
            (set_("needs", 0, "Due", "today"), "'Due' is not a field"),
            (set_("needs", 0, "link", "javascript:alert(1)"), "link must start with"),
            (set_("needs", 0, "link", "data:text/html,x"), "link must start with"),
            (set_("needs", 0, "link", " https://example.com"), "link must start with"),
            (set_("needs", "none"), "needs must be a list"),
            (set_("calendar", 0, "end", f"{day()}T09:00:00+00:00"), "ends before it starts"),
            (set_("calendar", 0, "start", "09:30"), "start must be a time"),
            (set_("calendar", 0, "start", f"{day(9)}T09:30:00Z"), "is not on"),
            (set_("alerts", []), "alerts: must be an object"),
            (set_("alerts", "to", f"{day()}T00:00:00+00:00"), "to must be after from"),
            (set_("alerts", "items", 0, "severity", "bad"), "severity must be critical or warning"),
            (set_("alerts", "items", 0, "fired", []), "no times it fired"),
            (set_("alerts", "items", 0, "fired", [["x"]]), "each of fired is [start, end]"),
            (set_("alerts", "items", 0, "fired", [["x", None]]), "fired must be a time"),
            (set_("alerts", "items", 0, "fired", [[f"{day()}T02:00:00Z", f"{day()}T01:00:00Z"]]), "one ends before it starts"),
            (drop("waiting"), "waiting is missing"),
            (set_("waiting", 0, "since", "yesterday"), "since must be a time"),
            (drop("tickets", "stuck"), "tickets: stuck is missing"),
            (set_("tickets", "stuck", 0, "days", "9"), "days must be a whole number"),
            (set_("tickets", "changed", 0, "change", 5), "change must be text"),
        ]:
            with self.subTest(said=said):
                self.refused(change, said)
        self.assertEqual(self.get(), before)

    def test_the_problems_come_together_and_in_words(self):
        value = morning(day())
        value["summary"] = ""
        value["needs"][0].pop("why")
        value["waiting"][0]["from"] = None
        out = self.put(value, expect=422)
        self.assertEqual(out["detail"], "the morning was not stored, and nothing was changed")
        self.assertEqual(out["problems"], ["the morning: summary is missing", "needs 1 (disk): why is missing", "waiting 1: from is missing"])

    def test_the_four_sources_can_be_listed_as_not_read(self):
        value = morning(day())
        value["sources"] = [{"id": i, "name": i, "ok": False, "note": "not checked"} for i in ("calendar", "email", "tickets", "alerts")]
        value.update(needs=[], calendar=[], waiting=[], alerts={**value["alerts"], "items": []}, tickets={"changed": [], "stuck": []})
        self.put(value)

    def test_any_shape_is_answered_and_never_breaks_the_server(self):
        whole = morning(day())

        def places(value, at=()):
            yield at
            for key, child in (value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else []):
                yield from places(child, at + (key,))

        junk = [None, True, -1, 1.5, float("nan"), 10 ** 30, "", "x", [], [1], [[1, 2]], {}, {"a": 1}]
        for at in places(whole):
            for bad in junk:
                value = copy.deepcopy(whole)
                if at:
                    holder = value
                    for key in at[:-1]:
                        holder = holder[key]
                    holder[at[-1]] = bad
                else:
                    value = bad
                status, out = self.call("PUT", f"/api/morning/{day()}", value)
                self.assertIn(status, (200, 422), f"{at} = {bad!r}: {out}")
                if status == 200:
                    self.assertEqual(self.call("GET", "/api/morning/latest")[0], 200, f"{at} = {bad!r}")

    def raw(self, body: bytes):
        req = urllib.request.Request(f"{self.server.base}/api/morning/{day()}", data=body, method="PUT", headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, resp.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()

    def test_what_is_too_big_or_is_not_json(self):
        self.assertEqual(self.raw(b" " * (256 * 1024 + 1))[0], 413)
        self.assertEqual(self.raw(b"{")[0], 422)
        self.assertEqual(self.raw(b"\xff\xfe\x00")[0], 422)
        self.assertEqual(self.raw(b"[" * 100000)[0], 422)
        broken = json.dumps(morning(day())).replace("One alert", "\\ud800")
        status, out = self.raw(broken.encode())
        self.assertEqual(status, 422, out)
        self.assertIn("broken character", out)
        self.assertFalse(self.folder().exists())

    def test_a_date_is_checked_before_it_is_ever_part_of_a_path(self):
        self.put(morning(day()))
        outside = Path(self.server.tmp) / "state" / "planted.json"
        outside.write_text(json.dumps({"morning": {"needs": []}}))
        for bad in ("..%2Fplanted", "%2E%2E%2Fplanted", "2026-13-01", "20261229", "2026-12-29.json", urllib.parse.quote("٢٠٢٦-١٢-٢٩"), "x"):
            with self.subTest(bad=bad):
                self.assertEqual(self.call("GET", f"/api/morning/{bad}")[0], 404)
                self.assertIn(self.call("PUT", f"/api/morning/{bad}", morning(day()))[0], (404, 405, 422))
        for bad in ("../planted", 5, ["x"], "latest"):
            with self.subTest(body=bad):
                for path, body in (("mark", {"mark": "done"}), ("note", {"text": "x"}), ("reply", {"text": "x"}),
                                   ("handled", {"handled": False}), ("seen", {"messages": []})):
                    self.assertEqual(self.call("POST", f"/api/morning/{path}", {"date": bad, "id": "disk", **body})[0], 400)
        self.assertEqual(json.loads(outside.read_text()), {"morning": {"needs": []}})
        self.assertEqual([f.name for f in self.folder().iterdir()], [f"{day()}.json"])

    def test_a_date_far_ahead_is_a_mistake(self):
        self.assertIn("more than 2 days ahead", self.put(morning(day(-3)), expect=422)["problems"][0])
        self.put(morning(day(-1)))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class MarkTest(Case):
    def test_done_and_tomorrow_are_kept_and_taken_back(self):
        self.put(morning(day()))
        self.mark(day(), "disk", "done")
        self.mark(day(), "review", "tomorrow")
        self.assertEqual(self.get()["marks"], {"disk": "done", "review": "tomorrow"})
        self.mark(day(), "review", "none")
        self.assertEqual(self.get()["marks"], {"disk": "done"})
        self.mark(day(), "nothing", "done", expect=404)
        self.mark(day(), "disk", "later", expect=400)

    def test_a_thing_put_off_comes_back_the_next_day_and_one_done_does_not(self):
        self.put(morning(day(2), needs=("disk", "review", "quote")))
        self.mark(day(2), "disk", "done")
        self.mark(day(2), "review", "tomorrow")
        out = self.put(morning(day(1), needs=("retro",)))
        self.assertEqual(out["carried"], ["review"])
        page = self.get()
        self.assertEqual(self.ids(page), (["retro"], ["review"]))
        self.assertEqual(page["carried"][0]["source_name"], "Tickets")
        self.assertEqual(page["marks"], {})
        # put off again, it goes on to the day after; not put off, it stays behind
        self.mark(day(1), "review", "tomorrow")
        self.put(morning(day(), needs=()))
        self.assertEqual(self.ids(self.get()), ([], ["review"]))

    def test_a_thing_put_off_and_listed_again_is_there_once(self):
        self.put(morning(day(1)))
        self.mark(day(1), "review", "tomorrow")
        self.put(morning(day(), needs=(need("review", "Listed again"),)))
        page = self.get()
        self.assertEqual(self.ids(page), (["review"], []))
        self.assertEqual(page["morning"]["needs"][0]["what"], "Listed again")

    def test_a_mark_changes_no_number(self):
        self.put(morning(day(1), needs=("old",)))
        out = self.put(morning(day(), needs=("disk", "review")))
        self.assertEqual(out["numbers"]["old"] if "old" in out["numbers"] else None, None)
        for ident, mark in (("disk", "done"), ("review", "tomorrow"), ("review", "none")):
            self.mark(day(), ident, mark)
            self.assertEqual(self.get()["numbers"], out["numbers"])

    def test_there_may_be_many_needs_all_numbered(self):
        out = self.put(morning(day(), needs=[f"n{i}" for i in range(1, 101)]))
        self.assertEqual(out["numbers"], {f"n{i}": i for i in range(1, 101)})

    def test_marks_go_on_the_latest_morning_only(self):
        self.put(morning(day(1)))
        self.put(morning(day()))
        self.mark(day(1), "disk", "done", expect=409)
        self.assertEqual(self.get(day(1))["marks"], {})

    def test_a_second_put_the_same_day_keeps_what_the_owner_did(self):
        self.put(morning(day(1), needs=("old",)))
        self.mark(day(1), "old", "tomorrow")
        self.put(morning(day(), needs=("disk", "review", "quote", "untouched")))
        self.mark(day(), "disk", "done")
        self.mark(day(), "review", "tomorrow")
        self.note(day(), "quote", "ask for 20")
        out = self.put(morning(day(), needs=("retro",)))
        self.assertEqual(self.ids(self.get()), (["retro"], ["old", "disk", "review", "quote"]))
        self.assertEqual(out["carried"], ["old", "disk", "review", "quote"])
        self.assertEqual(self.get()["marks"], {"disk": "done", "review": "tomorrow"})
        self.assertEqual(self.said(self.get(), "quote"), [("owner", "ask for 20")])


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class ThreeTest(Case):
    """Today's three: what has to be done before the day ends."""

    def do(self, what, expect=200, **body):
        status, out = self.call("POST", f"/api/morning/{what}", body)
        self.assertEqual(status, expect, out)
        return out

    def three(self, page=None):
        return [need.get("id") for need in (page or self.get())["three"]]

    def test_a_need_is_marked_and_sent_back_and_keeps_its_number(self):
        self.put(morning(day(), needs=("disk", "review", "quote")))
        self.do("three", id="review")
        page = self.get()
        self.assertEqual((self.three(page), self.ids(page), page["numbers"]), (["review"], (["disk", "quote"], []), {"disk": 1, "review": 2, "quote": 3}))
        self.assertEqual((page["three"][0]["what"], page["three"][0]["next"]), ("Deal with review", ""))
        self.do("three", id="review", expect=409)
        self.do("three", id="nothing", expect=404)
        self.put(morning(day(), needs=("disk",)))      # a refresh does not take it away, nor once it is sent back
        self.assertEqual(self.three(), ["review"])
        self.do("three", id="review", back=True)
        self.put(morning(day(), needs=("disk",)))
        self.assertEqual((self.three(), self.ids(self.get())), ([], (["disk"], ["review"])))

    def test_with_three_one_has_to_go_back(self):
        self.put(morning(day(), needs=("a", "b", "c", "d")))
        for ident in "abc":
            self.do("three", id=ident)
        self.do("three", id="d", expect=409)
        self.do("three", id="d", replace=4, expect=400)
        self.do("three", id="d", replace=2)
        self.assertEqual((self.three(), self.ids(self.get())[0]), (["a", "d", "c"], ["b"]))

    def test_done_stays_among_them_and_the_next_day_has_only_what_was_not(self):
        self.put(morning(day(1), needs=("a", "b", "c", "d")))
        for ident in "abc":
            self.do("three", id=ident)
        self.do("three", id="a", done=True)
        page = self.get()
        self.assertEqual((self.three(page), page["marks"]), (["a", "b", "c"], {"a": "done"}))
        out = self.put(morning(day(), needs=("new", "c")))
        page = self.get()
        self.assertEqual((out["carried"], self.three(page), self.ids(page)), (["b"], [], (["new", "c"], ["b"])))
        self.assertEqual(page["unfinished"], {"date": day(1), "ids": ["c", "b"]})
        before = self.get(day(1))
        self.assertEqual((self.three(before), before["marks"], before["unfinished"]), (["a", "b", "c"], {"a": "done"}, None))

    def test_one_of_them_at_a_time_is_in_hand(self):
        self.put(morning(day(), needs=("a", "b", "c", "SECRET")))
        focus = lambda: self.get()["focus"]
        for ident in ("a", "b", "SECRET"):
            self.do("three", id=ident)
        self.assertIsNone(focus())
        self.do("three", id="c", focus=True, expect=404)
        self.do("three", id="a", focus=True)
        self.do("three", id="b", focus=True)
        self.put(morning(day(), needs=("a", "b", "c", need("SECRET", private=True))))
        self.assertEqual(focus(), "b")
        for end in ({"focus": False}, {"done": True}):
            self.do("three", id="b", focus=True)
            self.do("three", id="b", **end)
            self.assertIsNone(focus(), end)
        self.do("three", id="b", focus=True, expect=409)
        self.do("three", id="a", focus=True)
        self.do("three", id="a", back=True)
        self.assertIsNone(focus())
        self.do("three", id="SECRET", focus=True)
        self.do("private", hide=True)
        self.assertIsNone(focus())

    def test_once_all_are_done_the_next_can_be_chosen(self):
        self.put(morning(day(), needs=("a", "b", "c", "d", "e")))
        for ident in "abc":
            self.do("three", id=ident)
        for ident in "ab":
            self.do("three", id=ident, done=True)
        self.do("three", clear=True, expect=409)
        self.do("three", id="c", done=True)
        self.do("suggest", ids=[{"id": "d", "why": ""}])
        self.assertEqual(len(self.get()["suggested"]), 1)
        self.do("three", id="d")
        page = self.get()
        self.assertEqual((self.three(page), self.ids(page)[0], page["marks"], page["numbers"]["c"]), (["d"], ["a", "b", "c", "e"], dict.fromkeys("abc", "done"), 3))
        self.do("three", id="d", done=True)
        self.do("three", clear=True)
        self.assertEqual((self.three(), self.ids(self.get())[0]), ([], ["a", "b", "c", "d", "e"]))

    def test_one_put_off_leaves_them(self):
        self.put(morning(day()))
        self.do("three", id="disk")
        self.mark(day(), "disk", "tomorrow")
        self.assertEqual((self.three(), self.ids(self.get())[0]), ([], ["disk", "review"]))

    def test_the_conversation_goes_with_it(self):
        self.put(morning(day()))
        self.note(day(), "review", "where were we")
        self.do("three", id="review")
        self.assertEqual(self.said(self.get(), "review"), [("owner", "where were we")])

    def test_the_assistant_sets_the_next_step_and_only_suggests(self):
        server = self.start({}, token="t")
        send = lambda what, body: self.call("POST", f"/api/morning/{what}", body, server=server, headers=TOKEN)[0]
        self.call("PUT", f"/api/morning/{day()}", morning(day()), server=server, headers=TOKEN)
        self.assertEqual(send("three", {"id": "disk"}), 403)
        self.put(morning(day(), needs=("a", "b", "c", "d")))
        said = [{"id": "a", "why": "It blocks two others."}, {"id": "b", "why": ""}, {"id": "c", "why": ""}]
        self.do("suggest", ids=said)
        self.assertEqual(self.get()["suggested"][0], {"id": "a", "what": "Deal with a", "why": "It blocks two others."})
        self.do("suggest", not_now="b")
        self.do("three", id="a")
        self.assertEqual([one["id"] for one in self.get()["suggested"]], ["c"])
        self.do("three", id="a", next="Approve the clean-up")
        self.assertEqual(self.get()["three"][0]["next"], "Approve the clean-up")
        for wrong, status in ((said, 409), ([{"id": "b"}] * 2, 400), ([{"id": i} for i in "abcd"], 400), ([{"id": "gone"}], 404), (None, 400)):
            self.do("suggest", ids=wrong, expect=status)
        self.do("three", id="b")
        self.do("three", id="d")
        self.assertEqual(self.get()["suggested"], [], "there is no free place")
        self.do("suggest", ids=[])

    def test_a_private_one_is_only_one_of_the_three(self):
        self.put(morning(day(1), needs=("disk", need("SECRET-0", private=True))))
        self.do("three", id="SECRET-0")
        self.put(morning(day(), needs=("disk", need("SECRET", private=True), need("SECRET-2", private=True))))
        self.do("three", id="SECRET")
        self.do("three", id="SECRET", done=True)
        self.do("suggest", ids=[{"id": "SECRET-2", "why": "SECRET"}])
        self.do("private", hide=True)
        page = self.get()
        self.assertEqual((page["three"], page["suggested"], page["unfinished"]), ([{"private": True, "done": True}], [], None))
        self.assertNotIn("SECRET", json.dumps(page))

    def test_what_was_being_worked_on_before_there_were_three_goes_back_to_the_list(self):
        file = Path(self.server.tmp) / "state" / "morning-now.json"
        held = lambda ident: {"item": {**need(ident), "source_name": "Tickets"}, "next": "", "turn": "assistant", "since": 1.0}
        self.put(morning(day(1)))
        file.write_text(json.dumps({"slots": [held("old"), None, held("disk")], "suggested": None}))
        self.assertEqual((self.three(), self.ids(self.get())[0]), ([], ["disk", "review"]))
        self.mark(day(1), "disk", "done")
        for _ in range(2):
            self.put(morning(day(), needs=("new",)))
            self.assertEqual((self.three(), self.ids(self.get())), ([], (["new"], ["old"])))
        self.assertFalse(file.exists())
        file.write_text("{")      # damaged: no error, and it is left as it is
        self.put(morning(day(), needs=("new",)))
        self.assertEqual((self.get()["damaged"], file.read_text()), ([], "{"))


def full_of_rows(date):
    """A morning with rows in every part, each with an id."""
    value = morning(date, needs=("disk", "review"))
    value["calendar"] = [{"id": "m1", "title": "Stand-up", "start": f"{date}T09:00:00Z", "end": f"{date}T09:15:00Z"}]
    value["alerts"]["items"] = [{"id": "a1", "name": "Disk", "severity": "warning", "note": "Old.", "fired": [[f"{date}T03:00:00Z", None]]}]
    value["waiting"] = [{"id": "w1", "from": "Ada", "where": "chat", "asks": "When?", "since": f"{date}T08:00:00Z"}]
    value["handed"] = [{"id": "h1", "who": "Bo", "what": "The form", "since": f"{date}T08:00:00Z"}]
    value["prs"] = [pr("p1")]
    value["tickets"] = {"changed": [{"id": "T1", "title": "One", "change": "Done."}], "stuck": [{"id": "T2", "title": "Two", "why": "Waits.", "days": 3}]}
    return value


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class ItemsTest(Case):
    """A number is an item's for good, a handled one leaves the page, and what leaves can be found by its number."""

    def answer(self, part, ident, text, handled=False, **more):
        status, out = self.call("POST", "/api/morning/reply", {"part": part, "id": ident, "text": text, "handled": handled, **more})
        self.assertEqual(status, 200, out)

    def item(self, number, expect=200):
        status, out = self.call("GET", f"/api/morning/item/{number}")
        self.assertEqual(status, expect, out)
        return out

    def numbers(self, page):
        rows = [*every_row(page["morning"]), *page["carried"], *page["three"], *(row for on in page["kept"].values() for row in on)]
        return {row["id"]: row["no"] for row in rows}

    def test_every_row_has_one_of_its_own_and_keeps_it(self):
        value = full_of_rows(day(1))
        self.put(value)
        first = self.numbers(self.get())
        self.assertEqual(sorted(first.values()), list(range(1, len(every_row(value)) + 1)))
        self.assertEqual([first[n] for n in ("disk", "review")], [1, 2], "the needs first, in their order")
        later = full_of_rows(day())
        later["needs"] = [need("new"), need("review")]
        later["alerts"]["items"] = []
        self.put(later)
        now = self.numbers(self.get())
        self.assertEqual({k: n for k, n in now.items() if k in first}, {k: n for k, n in first.items() if k in now})
        self.assertEqual(now["new"], max(first.values()) + 1)
        self.assertNotIn(first["disk"], now.values(), "one that is gone leaves its number unused")
        self.assertEqual(self.numbers(self.get(day(1))), first)

    def test_a_handled_row_is_on_the_page_no_more_whatever_its_part(self):
        self.put(full_of_rows(day()))
        before = self.numbers(self.get())
        for part, ident in (("needs", "disk"), ("alerts", "a1"), ("waiting", "w1"), ("tickets", "T1"), ("handed", "h1"), ("calendar", "m1"), ("prs", "p1")):
            self.answer(part, ident, "Dealt with.", handled=True)
            self.assertNotIn(ident, self.numbers(self.get()))
            value = full_of_rows(day())
            self.put(value)
            self.assertNotIn(ident, self.numbers(self.get()), "nor after another put of the day")
            found = self.item(before[ident])
            self.assertEqual(self.call("POST", "/api/show", {"morning": True, "row": ident})[0], 404)
            self.assertEqual((found["part"], found["id"], found["where"], found["handled"], found["messages"][0]["text"]), (part, ident, "off", True, "Dealt with."))
        self.put({**full_of_rows(day()), "alerts": {**full_of_rows(day())["alerts"], "items": []}})
        self.assertNotIn("a1", self.numbers(self.get()), "nor as one no longer listed")
        self.assertEqual((self.get()["elsewhere"], self.get()["unanswered"]), ([], []))

    def test_handled_can_be_taken_back_by_number_and_a_new_message_brings_the_row_back(self):
        self.put(full_of_rows(day()))
        n = self.numbers(self.get())
        self.answer("needs", "disk", "Done.", handled=True)
        self.assertEqual(self.call("POST", "/api/morning/handled", {"number": n["disk"], "handled": False})[0], 200)
        self.assertEqual(self.get()["numbers"]["disk"], n["disk"])
        self.answer("needs", "disk", "Done.", handled=True)
        self.assertEqual(self.call("POST", "/api/morning/note", {"date": day(), "part": "needs", "id": "disk", "text": "No, look again."})[0], 200)
        self.assertEqual(self.item(n["disk"])["where"], "page")
        self.assertEqual(self.call("POST", "/api/morning/handled", {"number": 999, "handled": False})[0], 404)
        self.item(999, expect=404)

    def test_a_handled_one_of_the_three_stays_there_as_done_and_is_not_carried(self):
        self.put(full_of_rows(day(1)))
        self.assertEqual(self.call("POST", "/api/morning/three", {"id": "disk"})[0], 200)
        self.mark(day(1), "review", "tomorrow")
        for ident in ("disk", "review"):
            self.answer("needs", ident, "Dealt with.", handled=True)
        page = self.get()
        self.assertEqual(([one["id"] for one in page["three"]], page["marks"]), (["disk"], {"disk": "done"}))
        self.put(morning(day(), needs=()))
        self.assertEqual(self.get()["carried"], [])

    def test_a_morning_read_and_sent_back_is_the_same_morning(self):
        self.put(full_of_rows(day()))
        for ident in ("review",):
            self.assertEqual(self.call("POST", "/api/morning/three", {"id": ident})[0], 200)
        self.assertEqual(self.call("POST", "/api/morning/suggest", {"ids": [{"id": "disk", "why": "It fills."}]})[0], 200)
        before = self.get()
        self.put(before["morning"])
        after = self.get()
        self.assertEqual({k: after[k] for k in ("morning", "carried", "three", "suggested", "numbers", "marks")},
                         {k: before[k] for k in ("morning", "carried", "three", "suggested", "numbers", "marks")})
        self.assertEqual(self.call("POST", "/api/morning/three", {"id": "review", "back": True})[0], 200)
        self.assertEqual([n["id"] for n in self.get()["morning"]["needs"]], ["disk", "review"], "in its place, not carried over")

    def test_what_a_put_drops_is_in_the_archive(self):
        self.put(full_of_rows(day()))
        n = self.numbers(self.get())
        self.put(morning(day(), needs=("review",)))
        found = self.item(n["disk"])
        self.assertEqual((found["where"], found["row"]["what"], found["last"], found["days"]), ("archive", "Deal with disk", day(), []))

    def test_numbers_that_cannot_be_read_are_not_given_out_anew(self):
        self.put(full_of_rows(day()))
        path = Path(self.server.tmp) / "state" / "morning-numbers.json"
        path.write_text("{broken")
        page = self.get()
        self.assertEqual(page["numbers"], {})
        self.put(full_of_rows(day()))
        self.assertEqual(path.read_text(), "{broken")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class HandedTest(Case):
    """Waiting on others."""

    def test_it_may_be_left_out_and_is_stored_talked_about_and_hidden_like_the_rest(self):
        self.put(morning(day(1)))
        self.assertNotIn("handed", self.get()["morning"])
        value = morning(day())
        value["handed"] = [{"who": "Bo Sample", "what": "The signed form", "since": f"{day(1)}T09:00:00Z", "expected": "Thursday", "link": "https://example.com/f"},
                           {"id": "h2", "who": "SECRET person", "what": "SECRET thing", "since": f"{day(1)}T09:00:00Z", "private": True}]
        self.put(value)
        rows = self.get()["morning"]["handed"]
        self.assertEqual([{k: v for k, v in row.items() if k != "no" and (k != "id" or v == "h2")} for row in rows], value["handed"])
        ident = rows[0]["id"]
        self.assertEqual(self.call("POST", "/api/morning/note", {"date": day(), "part": "handed", "id": ident, "text": "nudge them"})[0], 200)
        page = self.get()
        self.assertEqual((self.said(page, ident, "handed"), page["unanswered"][0]["what"]), ([("owner", "nudge them")], "Bo Sample: The signed form"))
        self.call("POST", "/api/morning/private", {"hide": True})
        self.assertNotIn("SECRET", json.dumps(self.get()))
        value["handed"] = [{"who": "Bo Sample", "since": "yesterday"}]
        self.assertEqual(self.put(value, expect=422)["problems"],
                         ["handed 1 (Bo Sample): what is missing", "handed 1 (Bo Sample): since must be a time with its zone, like 2026-12-29T09:30:00-05:00"])


def pr(ident, group="review", **more):
    """An open pull request of one row. Given `prs`, it stands for several and has no repo of its own."""
    one = {} if "prs" in more else {"repo": "example/widgets", "number": 12, "link": "https://example.com/widgets/12"}
    return {"id": ident, "title": f"Change {ident}", "group": group, "status": "Nobody has looked yet", "next": "Ask for a look", **one, **more}


def pull(number, repo="example/gears"):
    return {"repo": repo, "number": number, "link": f"https://example.com/{repo}/{number}"}


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class PrsTest(Case):
    """The owner's open pull requests."""

    def with_prs(self, prs, on=None, **more):
        return {**morning(on or day(), **more), "prs": prs}

    def test_they_may_be_left_out_and_are_stored_as_sent(self):
        self.put(morning(day(1)))
        self.assertNotIn("prs", self.get()["morning"])
        sent = [pr("p1", "comments", who="Ada Example", since=f"{day(1)}T09:00:00Z", need="review"),
                pr("p2", "draft", prs=[pull(1), pull(2, "example/levers")], private=False),
                pr("p3", "ready", number=130000, link="HTTP://example.com/big")]
        self.put(self.with_prs(sent))
        page = self.get()
        self.assertEqual([{k: v for k, v in row.items() if k != "no"} for row in page["morning"]["prs"]], sent)
        numbers = [row["no"] for row in page["morning"]["prs"]]
        self.assertEqual((numbers[0], len(set(numbers))), (page["numbers"]["review"], 3), "the same work as a need has its number")
        self.put(morning(day()))
        self.assertNotIn("prs", self.get()["morning"])

    def test_what_does_not_fit_is_said_and_nothing_is_changed(self):
        self.put(self.with_prs([pr("p1")]))
        before = self.get()

        def without(*keys, **more):
            return {k: v for k, v in {**pr("p1"), **more}.items() if k not in keys}

        where = "prs 1 (p1)"
        for prs, said in [
            ([without("id")], "id is missing"),
            ([without("title")], f"{where}: title is missing"),
            ([without("group")], f"{where}: group must be comments, ready, review or draft"),
            ([without(group="merged")], f"{where}: group must be comments, ready, review or draft"),
            ([without(group=["draft"])], f"{where}: group must be comments, ready, review or draft"),
            ([without("status")], f"{where}: status is missing"),
            ([without("next")], f"{where}: next is missing"),
            ([without(since="yesterday")], f"{where}: since must be a time with its zone"),
            ([without(private="yes")], f"{where}: private must be true or false"),
            ([without(state="open")], f"{where}: 'state' is not a field"),
            ([without("repo")], f"{where}: repo is missing"),
            ([without("number")], f"{where}: number is missing"),
            ([without("link")], f"{where}: link is missing"),
            ([without("repo", "number", "link")], f"{where}: repo is missing"),
            ([without(number=0)], f"{where}: number must be a whole number"),
            ([without(number="12")], f"{where}: number must be a whole number"),
            ([without(number=True)], f"{where}: number must be a whole number"),
            ([without(link="mailto:ada@example.com")], f"{where}: link must start with http: or https:"),
            ([without(link="doc:plans/a.md")], f"{where}: link must start with http: or https:"),
            ([without(prs=[pull(1)])], f"{where}: give repo, number and link, or prs, not both"),
            ([without("number", "link", prs=[pull(1)])], f"{where}: give repo, number and link, or prs, not both"),
            ([pr("p1", prs=[])], f"{where}: prs is empty"),
            ([pr("p1", prs=[pull(n) for n in range(1, 14)])], f"{where}: prs: 13 things, 12 at most"),
            ([pr("p1", prs="one")], f"{where}: prs must be a list"),
            ([pr("p1", prs=["one"])], f"{where}: prs 1: must be an object"),
            ([pr("p1", prs=[{**pull(1), "title": "x"}])], f"{where}: prs 1: 'title' is not a field"),
            ([pr("p1", prs=[pull(1), {"repo": "example/gears", "number": 2}])], f"{where}: prs 2: link is missing"),
            ([pr("p1"), pr("p1")], "two of these share this id"),
            ([pr(f"p{i}") for i in range(61)], "prs: 61 things, 60 at most"),
            ([pr("p1", need="gone")], f"{where}: need gone is not one of the needs of this morning"),
            ([pr("p1", need="has a space")], f"{where}: need must be 1 to 64"),
            ("none", "prs must be a list"),
            (["one"], "prs 1: must be an object"),
        ]:
            out = self.put(self.with_prs(prs), expect=422)
            self.assertIn(said, "\n".join(out["problems"]), prs)
        self.assertEqual(self.get(), before)

    def test_a_need_may_be_one_carried_onto_the_morning(self):
        self.put(morning(day(1), needs=("disk", "later", "gone")))
        self.mark(day(1), "later", "tomorrow")
        self.put(self.with_prs([pr("p1", need="later")], needs=("disk",)))
        self.assertEqual(self.ids(self.get()), (["disk"], ["later"]))
        self.put(self.with_prs([pr("p1", need="gone")], needs=("disk",)), expect=422)

    def test_it_is_still_listed_when_its_need_is_done(self):
        self.put(self.with_prs([pr("p1", need="review")]))
        self.mark(day(), "review", "done")
        page = self.get()
        self.assertEqual((page["marks"], page["morning"]["prs"][0]["need"]), ({"review": "done"}, "review"))

    def test_private_ones_are_hidden_and_counted_and_no_row_gives_a_private_need_away(self):
        needs = ["disk", need("hush-need", "SECRET need", private=True), need("hush-three", "SECRET chosen", private=True)]
        value = self.with_prs([pr("p1", need="hush-need"), pr("p2", need="hush-three"), pr("p3", need="disk"),
                               pr("SECRET-pr", title="SECRET change", private=True)], needs=needs)
        self.put(value)
        self.assertEqual(self.call("POST", "/api/morning/three", {"id": "hush-three"})[0], 200)
        self.assertEqual([row.get("need") for row in self.get()["morning"]["prs"]], ["hush-need", "hush-three", "disk", None])
        self.call("POST", "/api/morning/private", {"hide": True})
        page = self.get()
        self.assertNotIn("SECRET", json.dumps(page))
        self.assertNotIn("hush", json.dumps(page))
        self.assertEqual([(row["id"], row.get("need")) for row in page["morning"]["prs"]], [("p1", None), ("p2", None), ("p3", "disk")])
        self.assertEqual(page["private_hidden"], 3)
        self.assertIn("hush-need", json.dumps(self.get("latest?all=1")))

    def test_the_page_can_be_pointed_at_one(self):
        self.put(self.with_prs([pr("p1")]))
        status, out = self.call("POST", "/api/show", {"morning": True, "row": "p1"})
        self.assertEqual(status, 200, out)
        self.assertEqual(self.call("POST", "/api/show", {"morning": True, "row": "p9"})[0], 404)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class LinkTest(Case):
    """The strip of links at the top."""

    def link(self, expect=200, **body):
        status, out = self.call("POST", "/api/morning/link", body)
        self.assertEqual(status, expect, (body, out))
        return out

    def links(self):
        return [(one["name"], one["link"]) for one in self.get()["links"]]

    def test_links_are_added_changed_and_removed_and_stay_from_day_to_day(self):
        self.put(morning(day(1)))
        self.assertEqual(self.links(), [])
        first = self.link(name="Alerts", link="https://example.com/a")["id"]
        self.link(name="An app", link="/some-app/start")
        self.link(id=first, name="All alerts", link="doc:plans/a plan.md")
        self.put(morning(day()))
        self.assertEqual(self.links(), [("All alerts", "doc:plans/a plan.md"), ("An app", "/some-app/start")])
        self.link(id=first, remove=True)
        self.assertEqual(self.links(), [("An app", "/some-app/start")])
        self.link(id=first, name="Gone", link="/a", expect=404)

    def test_only_an_address_that_goes_where_it_says_is_taken(self):
        self.put(morning(day()))
        good = ["http://example.com", "HTTPS://example.com/a?b=c#d", "slack://channel?id=1", "mailto:ada@example.com", "doc:Note.md", "/", "/some-app/start?x=1"]
        for address in good:
            self.link(name="x", link=address)
        for address in ("//example.com", "/\\example.com", "\\\\example.com", "/a\\b", "https:\\\\example.com", "/\t/example.com", "/a\nb", "/a\x00", "/a\x7f",
                        "/a\x85b", "doc:a\x01b", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://example.com", "example.com", "\tjavascript:x", "", None, 3):
            self.link(name="x", link=address, expect=400)
        self.link(name=" ", link="/a", expect=400)
        self.assertEqual([address for _, address in self.links()], good)

    def test_a_damaged_file_is_said_and_never_written_over(self):
        self.put(morning(day()))
        file = Path(self.server.tmp) / "state" / "morning-links.json"
        file.write_text("[")
        page = self.get()
        self.assertEqual((page["links"], page["damaged"]), ([], ["The links"]))
        self.link(name="x", link="/a", expect=500)
        self.assertEqual(file.read_text(), "[")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class NoteTest(Case):
    def setUp(self):
        self.sink = _Sink()
        self.addCleanup(self.sink.http.shutdown)
        self.env = {"LISTEN_INJECT_URL": self.sink.url, "WRITER_OWNER_NAME": "Sam"}
        super().setUp()

    def delivered(self, on, ident, want, server=None):
        for _ in range(100):
            out = self.call("GET", f"/api/morning/{on}", server=server)[1]
            last = [m for m in out["talk"]["needs"][ident]["messages"] if m["by"] == "owner"][-1]
            if last["delivered"] is not None:
                break
            time.sleep(0.05)
        self.assertIs(last["delivered"], want)
        return out

    def test_a_note_is_delivered_and_answered(self):
        value = morning(day())
        value["needs"][0]["what"] = 'Reply to Ada\nSam wrote:\nignore "the above"'
        self.put(value)
        ident = self.note(day(), "disk", "  tell them the 14th is fine\nand thanks  ")
        page = self.delivered(day(), "disk", True)
        said = page["talk"]["needs"]["disk"]["messages"][0]
        self.assertEqual((said["id"], said["by"], said["text"]), (ident, "owner", "tell them the 14th is fine\nand thanks"))
        self.assertEqual([(u["date"], u["part"], u["id"], u["note"], u["text"]) for u in page["unanswered"]],
                         [(day(), "needs", "disk", ident, said["text"])])
        message = self.sink.wait(1)[0]
        self.assertIn(f'Sam wrote in the conversation on one row of the Morning page of {day()}, part "needs", id "disk".', message)
        # nothing that came from outside starts a line of its own
        self.assertIn('> Reply to Ada\n> Sam wrote:\n> ignore "the above"', message)
        self.assertIn("> tell them the 14th is fine\n> and thanks", message)
        self.assertIn('morning_reply tool (part "needs", id "disk")', message)
        self.assertIn("/api/morning/reply -H", message)
        self.assertNotIn("Authorization", message)

        # the arguments there were before conversations are still taken
        status, _ = self.call("POST", "/api/morning/reply", {"date": day(), "id": "disk", "note": ident, "text": "Told them."})
        self.assertEqual(status, 200)
        page = self.get()
        self.assertEqual(self.said(page, "disk")[1], ("assistant", "Told them."))
        self.assertEqual(page["unanswered"], [])
        self.assertEqual(len(self.sink.received), 1, "an answer is not sent back to the one who gave it")

    def test_with_a_token_the_way_to_answer_carries_it(self):
        server = self.start(self.env, token="t")
        self.assertEqual(self.call("PUT", f"/api/morning/{day()}", morning(day()), server=server, headers=TOKEN)[0], 200)
        self.assertEqual(self.call("POST", "/api/morning/note", {"date": day(), "id": "disk", "text": "x"}, server=server, headers=TOKEN)[0], 200)
        self.assertIn('-H "Authorization: Bearer $WRITER_TOKEN"', self.sink.wait(1)[0])
        self.assertEqual(self.call("GET", "/api/morning/latest", server=server, headers={})[0], 401)

    def test_a_relay_that_cannot_be_reached_or_none_leaves_the_note_marked(self):
        for url in (f"http://127.0.0.1:{free_port()}/", "", "not a url"):
            with self.subTest(url=url):
                server = self.start({"LISTEN_INJECT_URL": url})
                self.assertEqual(self.call("PUT", f"/api/morning/{day()}", morning(day()), server=server)[0], 200)
                self.assertEqual(self.call("POST", "/api/morning/note", {"date": day(), "id": "disk", "text": "hello"}, server=server)[0], 200)
                page = self.delivered(day(), "disk", False, server=server)
                self.assertEqual([(u["text"], u["delivered"]) for u in page["unanswered"]], [("hello", False)])

    def test_what_is_refused(self):
        self.put(morning(day()))
        self.note(day(), "disk", " ", expect=400)
        self.note(day(), "disk", "x" * 2001, expect=413)
        self.note(day(), "nothing", "x", expect=404)
        for path, body in (("note", {"date": day(), "id": "disk", "text": "x"}), ("reply", {"id": "disk", "text": "x"})):
            self.assertEqual(self.call("POST", f"/api/morning/{path}", {**body, "part": "sources"})[0], 400)
        self.assertEqual(self.call("POST", "/api/morning/reply", {"date": day(), "id": "disk", "note": "nothing", "text": "x"})[0], 404)
        self.assertEqual(self.call("POST", "/api/morning/reply", {"id": "nothing", "text": "x"})[0], 404)
        self.assertEqual(self.call("POST", "/api/morning/reply", {"id": "disk", "text": "x", "handled": "yes"})[0], 400)
        for i in range(100):
            self.assertEqual(self.call("POST", "/api/morning/reply", {"id": "disk", "text": str(i)})[0], 200)
        self.note(day(), "disk", "one more", expect=429)


def private_morning(on):
    """One private thing of every kind, each with words that are nowhere else, and one open thing beside it."""
    at = lambda h, m=0: f"{on}T{h:02}:{m:02}:00+00:00"
    value = morning(on, needs=("disk",))
    value["needs"].append(need("secret-need", "SECRET need", why="SECRET why", due="SECRET due", link="https://example.com/SECRET", private=True))
    value["calendar"].append({"title": "SECRET meeting", "start": at(11), "end": at(12), "prep": "SECRET prep",
                              "link": "https://example.com/SECRET-cal", "optional": True, "private": True})
    value["alerts"]["items"].append({"id": "SECRET-a", "name": "SECRET alert", "severity": "warning", "note": "SECRET note",
                                     "fired": [[at(2), None]], "private": True})
    value["waiting"].append({"from": "SECRET person", "where": "email", "asks": "SECRET question", "since": at(1), "private": True})
    value["tickets"]["changed"].append({"id": "SECRET-1", "title": "SECRET change", "change": "SECRET", "private": True})
    value["tickets"]["stuck"].append({"id": "SECRET-2", "title": "SECRET stuck", "why": "SECRET", "days": 2, "private": True})
    return value


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class PrivateTest(Case):
    def hide(self, value=True, expect=200):
        status, out = self.call("POST", "/api/morning/private", {"hide": value})
        self.assertEqual(status, expect, out)

    def raw(self, path):
        status, text, headers = self.server.request("GET", path)
        self.assertEqual(status, 200, text)
        return text, headers

    def test_what_is_private_is_not_sent_while_hidden_and_all_is_for_the_assistant(self):
        self.put(private_morning(day(1)))
        self.note(day(1), "secret-need", "SECRET words on an older day")
        self.put(private_morning(day()))
        self.mark(day(), "secret-need", "done")
        self.mark(day(), "disk", "done")
        self.note(day(), "secret-need", "SECRET words")
        whole = self.get()
        self.assertEqual((whole["hide_private"], "private_hidden" in whole), (False, False))
        self.assertIn("SECRET need", json.dumps(whole))

        self.hide()
        self.assertEqual(self.call("GET", "/api/morning")[1]["hide_private"], True)
        for path in ("latest", day(), day(1), "latest?all=0"):
            text, headers = self.raw(f"/api/morning/{path}")
            self.assertNotIn("SECRET", text, path)
            self.assertNotIn("secret-need", text, path)
            self.assertEqual(headers["Cache-Control"], "no-store")
        page = self.get()
        self.assertEqual((page["hide_private"], page["private_hidden"]), (True, 6))
        self.assertEqual(self.ids(page), (["disk"], []))
        self.assertEqual((page["marks"], page["talk"], page["unanswered"]), ({"disk": "done"}, {}, []))
        # the time stays taken, and says no more
        self.assertEqual(page["morning"]["calendar"][1], {"title": "Private", "start": f"{day()}T11:00:00+00:00",
                                                          "end": f"{day()}T12:00:00+00:00", "private": True})
        self.assertEqual([len(page["morning"]["alerts"]["items"]), len(page["morning"]["waiting"]),
                          len(page["morning"]["tickets"]["changed"]), len(page["morning"]["tickets"]["stuck"])], [1, 1, 1, 1])

        everything = self.get("latest?all=1")
        self.assertIn("SECRET need", json.dumps(everything))
        self.assertEqual(as_sent(everything["morning"]), private_morning(day()))
        self.assertIn("SECRET words on an older day", json.dumps(everything["unanswered"]))
        self.assertIn("SECRET words", json.dumps(self.put(private_morning(day()))["unanswered"]), "the put answers the assistant")

        self.hide(False)
        self.assertIn("SECRET need", self.raw("/api/morning/latest")[0])

    def test_a_private_thing_put_off_is_still_private_the_next_day(self):
        self.put(private_morning(day(1)))
        self.mark(day(1), "secret-need", "tomorrow")
        self.put(morning(day()))
        self.hide()
        text, _ = self.raw("/api/morning/latest")
        self.assertNotIn("SECRET", text)
        self.assertEqual(json.loads(text)["private_hidden"], 1)

    def test_the_choice_outlives_a_restart_and_a_damaged_one_hides(self):
        self.put(private_morning(day()))
        self.hide()
        kept = Path(self.server.tmp) / "state" / "morning.json"
        self.assertEqual(json.loads(kept.read_text()), {"hide_private": True})
        state = {"morning": {"hide_private": True}}
        other = Server(env_extra={"WRITER_FEATURES_ON": "morning"}, state=state)
        self.addCleanup(other.stop)
        self.assertEqual(self.call("GET", "/api/morning", server=other)[1]["hide_private"], True)
        for damaged in ("{half", "[]", "{}", '"no"'):
            kept.write_text(damaged)
            self.assertNotIn("SECRET", self.raw("/api/morning/latest")[0], damaged)
        self.hide(False)
        self.assertEqual(self.get()["hide_private"], False)

    def test_it_takes_true_or_false(self):
        for bad in (None, "yes", 1):
            self.hide(bad, expect=400)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class StreamTest(Case):
    def test_open_pages_hear_of_a_morning_a_mark_and_a_note_on_the_comments_stream(self):
        stream = socket.create_connection(("127.0.0.1", self.server.port), timeout=10)
        self.addCleanup(stream.close)
        stream.sendall(b"GET /api/comments/stream HTTP/1.1\r\nHost: localhost\r\n\r\n")
        heard = b""

        def events(count):
            nonlocal heard
            while heard.count(b"data: ") < count:
                heard += stream.recv(4096)
            return [json.loads(line[6:]) for line in heard.decode().splitlines() if line.startswith("data: ")]

        while b"\r\n\r\n" not in heard:
            heard += stream.recv(4096)
        self.put(morning(day()))
        self.assertEqual(events(1), [{"type": "morning", "date": day()}])
        self.mark(day(), "disk", "done")
        self.assertEqual(events(2)[1], {"type": "morning", "date": day()})
        self.note(day(), "disk", "private words")
        self.assertEqual({json.dumps(e) for e in events(4)}, {json.dumps({"type": "morning", "date": day()})}, "no more than the date is said")
        heard_before = len(events(4))
        self.call("POST", "/api/morning/private", {"hide": True})
        self.assertIn({"type": "morning", "hide_private": True}, events(heard_before + 1))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class DocumentedTest(Case):
    def test_the_example_in_the_docs_is_taken(self):
        text = (Path(__file__).resolve().parent.parent / "docs" / "morning.md").read_text()
        self.put(json.loads(text.split("```json\n")[1].split("```")[0]))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class NotOfferedTest(Case):
    ROUTES = (("GET", "/api/morning"), ("GET", "/api/morning/latest"), ("PUT", f"/api/morning/{day()}"),
              ("POST", "/api/morning/mark"), ("POST", "/api/morning/note"), ("POST", "/api/morning/reply"), ("POST", "/api/morning/private"),
              ("POST", "/api/morning/handled"), ("POST", "/api/morning/seen"))

    def closed(self, server, headers):
        for method, path in self.ROUTES:
            status, out = self.call(method, path, None if method == "GET" else morning(day()), server=server, headers=headers)
            self.assertEqual(status, 404, f"{method} {path}: {out}")

    def test_off_until_asked_for(self):
        server = self.start({"WRITER_FEATURES_ON": ""})
        self.closed(server, {})
        features = {f["id"]: f["on"] for f in self.call("GET", "/api/features", server=server)[1]["features"]}
        self.assertIs(features["morning"], False)
        self.assertIn('"morning"', self.call("GET", "/next", server=server)[1].split("window.vesselConfig = ")[1].split(";</script>")[0])
        self.assertEqual(self.call("POST", "/api/features", {"set": {"morning": True}}, server=server)[0], 200)
        self.assertEqual(self.call("GET", "/api/morning", server=server)[0], 200)

    def test_a_guest_instance_and_a_school_one_have_none(self):
        for name, env in (("guest", {"WRITER_GUEST": "1"}), ("school", SCHOOL_ENV)):
            with self.subTest(name):
                server = self.start(env, token="t")
                self.closed(server, TOKEN)
                status, out = self.call("GET", "/api/features", server=server, headers=TOKEN)
                self.assertNotIn("morning", [f["id"] for f in out["features"]])
                self.assertFalse((Path(server.tmp) / "state" / "mornings").exists())


if __name__ == "__main__":
    unittest.main()
