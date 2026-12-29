"""Parts of the writer switched on and off: the page, the routes, and what is remembered.

    .venv/bin/python -m unittest discover -s tests
"""
import json
import unittest

try:
    from test_auth import Server, auth
except ImportError:
    auth = None

TOKEN = {"Authorization": "Bearer t"}


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class FeaturesTest(unittest.TestCase):
    def start(self, env=None, state=None, token=None):
        server = Server(token=token, env_extra={"WRITER_UI": "wren", "WRITER_FEATURES_ON": "", **(env or {})}, state=state)
        self.addCleanup(server.stop)
        return server

    def get(self, server, path):
        return server.request("GET", path)[:2]

    def on(self, server):
        return {f["id"]: f["on"] for f in json.loads(self.get(server, "/api/features")[1])["features"]}

    def test_a_part_switched_off_leaves_the_page_and_its_routes_and_comes_back(self):
        server = self.start()
        self.assertTrue(self.on(server)["lessons"])
        self.assertIn("lesson-link.js", self.get(server, "/classic")[1])
        status, _, _ = server.request("POST", "/api/features", {"set": {"lessons": False, "workspaces": False}})
        self.assertEqual(status, 200)
        page = self.get(server, "/classic")[1]
        self.assertNotIn("lesson-link.js", page)
        self.assertNotIn("m15-workspaces.js", page)
        self.assertIn('"off": ["lessons", "board", "workspaces", "morning"]', page)
        for path in ("/lessons", "/api/lessons/status", "/api/workspaces"):
            self.assertEqual(self.get(server, path)[0], 404, path)
        self.assertEqual(self.get(server, "/api/books")[0], 200)
        server.request("POST", "/api/features", {"set": {"lessons": True}})
        self.assertEqual(self.get(server, "/api/lessons/status")[0], 200)

    def test_the_board_is_opt_in_and_its_pictures_stay(self):
        server = self.start()
        self.assertFalse(self.on(server)["board"])
        self.assertEqual(self.get(server, "/api/board/list?path=a.md")[0], 404)
        self.assertNotIn("switched off", self.get(server, "/api/board/embed?path=a.md&board=main")[1])
        server.request("POST", "/api/features", {"set": {"board": True}})
        self.assertNotIn("switched off", self.get(server, "/api/board/list?path=a.md")[1])

    def test_what_this_installation_cannot_have_is_not_offered(self):
        self.assertFalse({"chat", "listening", "tickets", "activity"} & set(self.on(self.start())))
        no_bd = self.start({"WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": "/tmp", "WRITER_BD": "/nonexistent/bd"})
        self.assertNotIn("tickets", self.on(no_bd))
        self.assertEqual(no_bd.request("POST", "/api/features", {"set": {"tickets": True}})[0], 400)

    def test_the_environment_says_how_it_starts_until_the_owner_chooses(self):
        server = self.start({"WRITER_FEATURES_OFF": "lessons, books"})
        self.assertEqual({n for n, on in self.on(server).items() if not on}, {"lessons", "books", "board", "morning"})
        self.assertFalse(any(self.on(self.start({"WRITER_FEATURES_NEW": "0"})).values()))
        chosen = self.start({"WRITER_FEATURES_OFF": "lessons"}, state={"features": {"on": ["lessons"], "off": [], "new": True}})
        self.assertTrue(self.on(chosen)["lessons"])

    def test_turning_new_parts_off_leaves_todays_as_they_are(self):
        server = self.start()
        before = self.on(server)
        server.request("POST", "/api/features", {"new": False})
        self.assertEqual(self.on(server), before)

    def test_a_guest_cannot_switch_anything(self):
        server = self.start({"WRITER_GUEST": "1"}, token="t")
        self.assertEqual(server.request("GET", "/api/features")[0], 401)
        self.assertEqual(server.request("POST", "/api/features", {"set": {"nothing": True}}, headers=TOKEN)[0], 400)


if __name__ == "__main__":
    unittest.main()
