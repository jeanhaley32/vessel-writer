"""Lessons (/api/lessons*), against a real server with no database.

    .venv/bin/python -m unittest discover -s tests
"""
import json
import os
import unittest

from test_auth import Server, auth

# No database and a dead inject URL: these tests must never reach a real relay.
ENV = {"LESSONS_PG_DSN": "", "LISTEN_INJECT_URL": "http://127.0.0.1:9/inject"}
BEARER = {"Authorization": "Bearer x"}
SCRATCH = ("LESSON_SCRIPT", "LESSON_SCRIPT_STATE")      # the server falls back to the live world and state when these are unset


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class LessonsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        unset = [name for name in SCRATCH if not os.environ.get(name)]
        if unset:
            raise RuntimeError(f"set {', '.join(unset)} to scratch files: unset, the server would use the live lesson data")
        cls.server = Server(env_extra=ENV)

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None, headers=None):
        status, raw, _ = self.server.request(method, path, body, headers)
        return status, json.loads(raw)

    def start(self, **extra):
        status, body = self.call("POST", "/api/lessons/start", {"title": "T", **extra})
        self.assertEqual(status, 200, body)
        return body["session"]

    def state(self):
        return self.call("GET", "/api/lessons/state")[1]

    def test_a_refused_start_leaves_the_running_lesson_alone(self):
        sid = self.start(panels=[{"id": "inv", "widget": "list", "data": ["rope"]}])
        status, body = self.call("POST", "/api/lessons/start", {
            "title": "Next", "panels": [{"id": "deck", "widget": "shell", "shell": {"container": "k3s"}}]})
        self.assertEqual(status, 400, body)
        st = self.state()
        self.assertEqual(st["session"]["id"], sid)
        self.assertEqual(st["session"]["status"], "active")
        self.assertEqual([p["id"] for p in st["panels"]], ["inv"])

    def test_a_panel_batch_is_all_or_nothing(self):
        self.start(panels=[{"id": "inv", "widget": "list", "data": []}])
        status, body = self.call("POST", "/api/lessons/panels", {"ops": [
            {"op": "append", "id": "inv", "items": ["lamp"]},
            {"op": "remove", "id": "ghost"}]})
        self.assertEqual(status, 400, body)
        self.assertIn("panel op 2", body["detail"])
        self.assertEqual(self.state()["panels"][0]["data"], [])

    def test_append_works_on_a_list_kept_as_items(self):
        self.start(panels=[{"id": "inv", "widget": "list", "data": {"items": ["rope"]}}])
        status, _ = self.call("POST", "/api/lessons/panels", {"ops": [{"op": "append", "id": "inv", "items": ["lamp"]}]})
        self.assertEqual(status, 200)
        self.assertEqual(self.state()["panels"][0]["data"], ["rope", "lamp"])

    def test_only_sandbox_containers_can_be_shell_items(self):
        self.start()
        for name in ("k3s", "buzz", "lesson-", "../lesson-x"):
            status, body = self.call("POST", "/api/lessons/panels", {"ops": [
                {"id": "deck", "widget": "shell", "shell": {"container": name}}]})
            self.assertEqual(status, 400, (name, body))
        status, _ = self.call("POST", "/api/lessons/panels", {"ops": [
            {"id": "deck", "widget": "shell", "shell": {"container": "lesson-vault"}}]})
        self.assertEqual(status, 200)

    def test_bearer_callers_cannot_act_as_the_player(self):
        self.start(panels=[{"id": "nb", "widget": "notes", "data": ""},
                           {"id": "deck", "widget": "shell", "shell": {"container": "lesson-x"}}])
        for method, path, body in [
            ("POST", "/api/lessons/input", {"text": "look"}),
            ("POST", "/api/lessons/action", {"panel": "nb", "value": 1}),
            ("POST", "/api/lessons/notes", {"panel": "nb", "text": "x"}),
            ("POST", "/api/lessons/shell/input", {"panel": "deck", "data": "ls\r"}),
            ("POST", "/api/lessons/shell/resize", {"panel": "deck", "rows": 2, "cols": 10}),
            ("GET", "/api/lessons/shell/stream?panel=deck", None),
        ]:
            status, _ = self.call(method, path, body, BEARER)
            self.assertEqual(status, 403, path)

    def test_the_character_tab_is_reserved(self):
        self.start()
        status, body = self.call("POST", "/api/lessons/panels", {"ops": [{"id": "x", "widget": "text", "tab": "Character"}]})
        self.assertEqual(status, 400, body)

    def test_notes_are_kept_but_not_broadcast(self):
        self.start(panels=[{"id": "nb", "widget": "notes", "data": ""}])
        before = self.state()["seq"]
        status, _ = self.call("POST", "/api/lessons/notes", {"panel": "nb", "text": "SET ROLE?"})
        self.assertEqual(status, 200)
        st = self.state()
        self.assertEqual(st["seq"], before, "a notebook save went onto the stream")
        self.assertEqual(st["panels"][0]["data"], "SET ROLE?")
        recent = self.call("GET", "/api/lessons/recent")[1]
        self.assertEqual(recent["panels"][0]["notes"], "SET ROLE?")

    def test_a_patch_to_an_html_widget_does_not_resend_its_html(self):
        self.start(panels=[{"id": "w", "widget": "html", "html": "<b>x</b>", "data": 1}])
        seq = self.call("POST", "/api/lessons/panels", {"ops": [{"op": "patch", "id": "w", "data": 2}]})[1]["seq"]
        # the state snapshot slims panel events to op and id, so read the event as stored and streamed
        ev = self.call("GET", f"/api/lessons/history?before={seq + 1}")[1]["events"][-1]
        self.assertEqual(ev["data"]["op"], "patch")
        self.assertNotIn("html", ev["data"]["panel"])
        self.assertEqual(ev["data"]["panel"]["data"], 2)

    def test_starting_a_lesson_pauses_the_running_one(self):
        self.start(title="First")
        self.start(title="Second")
        status, body = self.call("GET", "/api/lessons/state")
        self.assertEqual(body["session"]["title"], "Second")
        # with no database there is nothing to resume from
        self.assertEqual(self.call("POST", "/api/lessons/resume", {"session": "L0"})[0], 409)

    def test_a_lesson_keeps_its_look_and_refuses_unknown_ones(self):
        self.start(look="book")
        self.assertEqual(self.state()["look"], "book")
        self.assertEqual(self.call("POST", "/api/lessons/look", {"look": "neon"})[0], 400)
        status, _ = self.call("POST", "/api/lessons/look", {"look": "terminal"})
        self.assertEqual(status, 200)
        st = self.state()
        self.assertEqual(st["look"], "terminal")
        self.assertEqual(st["events"][-1]["kind"], "look")
        self.assertEqual(self.call("POST", "/api/lessons/start", {"title": "T", "look": "neon"})[0], 400)

    def test_a_map_needs_rooms_on_whole_grid_cells(self):
        self.start()
        good = {"rooms": [{"id": "shore", "x": 0, "y": 0}], "here": "shore",
                "markers": [{"room": "shore", "label": "Spyglass", "ref": {"panel": "inv"}}]}
        status, _ = self.call("POST", "/api/lessons/panels", {"ops": [{"id": "map", "widget": "map", "data": good}]})
        self.assertEqual(status, 200)
        for bad in ({"rooms": "shore"}, {"rooms": [{"id": "a", "x": 0.5, "y": 0}]},
                    {"rooms": [{"id": "a", "x": 0, "y": 99}]}, {"rooms": [{"x": 0, "y": 0}]}, ["a"]):
            status, body = self.call("POST", "/api/lessons/panels", {"ops": [{"op": "patch", "id": "map", "data": bad}]})
            self.assertEqual(status, 400, (bad, body))

    def test_the_atlas_moves_the_player_and_marks_where_he_has_been(self):
        self.start()
        status, body = self.call("POST", "/api/lessons/atlas", {"places": [
            {"id": "shore", "name": "The Shore", "x": 0, "y": 0, "exits": [{"to": "jetty"}, {"to": "fog", "label": "north"}]},
            {"id": "jetty", "name": "Stone jetty", "x": 1, "y": 0, "seen": True}], "here": "shore", "goal": "jetty"})
        self.assertEqual(status, 200, body)
        w = self.state()["atlas"]
        self.assertEqual((w["here"], w["goal"]), ("shore", "jetty"))
        self.assertTrue(w["places"][0]["visited"])
        self.assertTrue(w["places"][1]["seen"])
        self.call("POST", "/api/lessons/narrate", {"text": "You walk out.", "atlas": {"here": "jetty", "goal": None}})
        w = self.state()["atlas"]
        self.assertEqual((w["here"], w["goal"]), ("jetty", None))
        jetty = w["places"][1]
        self.assertTrue(jetty["visited"])
        self.assertNotIn("seen", jetty)

    def test_a_refused_atlas_change_changes_nothing(self):
        self.start(atlas={"places": [{"id": "a", "name": "A"}], "here": "a"})
        before = self.state()
        for bad in ({"here": "nowhere"}, {"goal": "b"}, {"places": [{"id": "b", "x": 1.5}]},
                    {"places": [{"id": "b", "exits": [{"to": "a", "by": "air"}]}]},
                    {"places": [{"id": "b", "things": [{"label": "x", "kind": "dragon"}]}]}, {"remove": ["zz"]}):
            status, body = self.call("POST", "/api/lessons/atlas", bad)
            self.assertEqual(status, 400, (bad, body))
        status, _ = self.call("POST", "/api/lessons/narrate", {"text": "x", "atlas": {"here": "nowhere"}})
        self.assertEqual(status, 400)
        after = self.state()
        self.assertEqual(after["atlas"], before["atlas"])
        self.assertEqual(after["seq"], before["seq"])

    def test_the_here_tab_is_reserved(self):
        self.start()
        status, _ = self.call("POST", "/api/lessons/panels", {"ops": [{"id": "x", "widget": "text", "tab": "Here"}]})
        self.assertEqual(status, 400)

    def test_end_closes_the_lesson_and_refuses_more_moves(self):
        self.start()
        status, _ = self.call("POST", "/api/lessons/end", {"summary": "done"})
        self.assertEqual(status, 200)
        self.assertEqual(self.state()["session"]["status"], "ended")
        self.assertEqual(self.call("POST", "/api/lessons/narrate", {"text": "more"})[0], 409)


if __name__ == "__main__":
    unittest.main()
