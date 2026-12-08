"""The world compiler's floors, and the map editor's API.

    .venv/bin/python -m unittest discover -s tests
"""
import contextlib
import copy
import fcntl
import io
import importlib.util
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "lesson-widgets"))
sys.path.insert(0, str(REPO / "tests"))

import world

spec = importlib.util.spec_from_file_location("lessonscript", REPO / "backend/extensions/lessonscript.py")
lessonscript = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lessonscript)

try:
    from test_auth import Server
except ImportError:
    Server = None

ROOM = {"id": "hall", "tpl": "hall", "x": 1, "y": 1, "w": 9, "h": 6, "name": "Hall"}
ONE_FLOOR = {"name": "T", "glyph": "@", "nonce": 1, "player": {"x": 3, "y": 3}, "rooms": [ROOM], "doors": [], "things": [], "paint": []}


def two_floors():
    w = copy.deepcopy(ONE_FLOOR)
    w["floors"] = [{"id": "ground", "name": "Ground", "rooms": [dict(ROOM)], "doors": [], "paint": [],
                    "things": [{"id": "up", "kind": "stairs", "x": 4, "y": 3, "name": "Up", "to": {"floor": "top", "x": 3, "y": 3}}]},
                   {"id": "top", "name": "Top", "rooms": [dict(ROOM, id="loft")], "doors": [], "paint": [],
                    "things": [{"id": "down", "kind": "stairs", "x": 3, "y": 3, "name": "Down", "to": {"floor": "ground", "x": 4, "y": 3}}]}]
    for key in ("rooms", "doors", "things", "paint"):
        del w[key]
    return w


class CompileTest(unittest.TestCase):
    def test_a_one_floor_world_compiles_to_the_old_shape(self):
        data = world.compile_world(ONE_FLOOR)
        self.assertIn("map", data)
        self.assertNotIn("floors", data)
        self.assertEqual(world.validate(ONE_FLOOR), [])

    def test_floors_compile_separately_and_the_player_starts_on_one(self):
        data = world.compile_world(two_floors())
        self.assertEqual([f["id"] for f in data["floors"]], ["ground", "top"])
        self.assertEqual(data["floor"], "ground")
        self.assertNotIn("map", data)
        self.assertEqual(data["floors"][0]["things"][0]["ch"], "^")
        self.assertEqual(data["floors"][0]["map"][3][4], "^")

    def test_stairs_must_lead_somewhere_real(self):
        w = two_floors()
        self.assertEqual(world.validate(w), [])
        w["floors"][0]["things"][0]["to"]["floor"] = "nowhere"
        self.assertTrue(any("stairs" in p for p in world.validate(w)))

    def test_ids_must_be_unique_across_floors(self):
        w = two_floors()
        w["floors"][1]["rooms"][0]["id"] = "hall"
        self.assertTrue(any("used twice" in p for p in world.validate(w)))
        w = two_floors()
        w["floors"][1]["id"] = "ground"
        self.assertTrue(world.validate(w))

    def test_bad_input_is_reported_not_raised(self):
        w = two_floors()
        w["floors"][0]["rooms"][0]["tpl"] = "castle"
        self.assertTrue(world.validate(w))
        self.assertEqual(world.validate({"player": {"x": "a", "y": 1}}), ["the player start needs whole-number x and y"])


class SaveTest(unittest.TestCase):
    """world.py writes the way the server does: under the lock lessonscript.file_lock takes, and by rename."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "world.json"
        self.path.write_text(json.dumps(ONE_FLOOR))

    def temp_files(self):
        return [p.name for p in self.path.parent.iterdir() if p.name.endswith(".tmp")]

    def run_cli(self, *args):
        with mock.patch.object(sys, "argv", ["world.py", "--file", str(self.path), *args]), contextlib.redirect_stdout(io.StringIO()):
            world.main()

    def test_a_save_replaces_the_file_and_leaves_no_temp_file(self):
        world.save(self.path, two_floors())
        self.assertEqual(json.loads(self.path.read_text()), two_floors())
        self.assertEqual(self.temp_files(), [])

    def test_a_failure_while_writing_leaves_the_old_file_whole(self):
        before = self.path.read_text()
        with mock.patch.object(world.os, "fsync", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                world.save(self.path, two_floors())
        self.assertEqual(self.path.read_text(), before)
        self.assertEqual(self.temp_files(), [])

    def test_a_save_waits_for_the_servers_lock(self):
        with lessonscript.file_lock(self.path):
            writer = threading.Thread(target=world.save, args=(self.path, two_floors()))
            writer.start()
            writer.join(0.3)
            self.assertTrue(writer.is_alive(), "saved while another writer held the lock")
            self.assertEqual(json.loads(self.path.read_text()), ONE_FLOOR)
        writer.join(5)
        self.assertFalse(writer.is_alive())
        self.assertEqual(json.loads(self.path.read_text()), two_floors())

    def test_a_command_reads_the_world_only_once_it_holds_the_lock_so_an_editor_save_is_not_lost(self):
        command = threading.Thread(target=self.run_cli, args=("hud", "from the command line"))
        with lessonscript.file_lock(self.path):
            command.start()
            command.join(0.3)
            self.assertTrue(command.is_alive(), "ran while the editor held the lock")
            self.path.write_text(json.dumps({**ONE_FLOOR, "name": "edited in the editor"}))
        command.join(5)
        self.assertFalse(command.is_alive())
        saved = json.loads(self.path.read_text())
        self.assertEqual((saved["name"], saved["hud"]), ("edited in the editor", "from the command line"))

    def test_a_command_that_stops_early_lets_go_of_the_lock(self):
        gone = self.path.with_name("missing") / "world.json"
        with mock.patch.object(sys, "argv", ["world.py", "--file", str(gone), "hud", "x"]):
            with self.assertRaises(SystemExit):
                world.main()
        with open(gone.with_name(f".{gone.name}.lock"), "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_show_does_not_wait_for_the_lock(self):
        shown = threading.Thread(target=self.run_cli, args=("show",))
        with lessonscript.file_lock(self.path):
            shown.start()
            shown.join(5)
            self.assertFalse(shown.is_alive())


@unittest.skipIf(Server is None, "needs the app's dependencies (run with .venv/bin/python)")
class EditorApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        (cls.tmp / "world.json").write_text(json.dumps(ONE_FLOOR))
        cls.server = Server(token="t", env_extra={"LESSON_SCRIPT": str(cls.tmp / "script.json"),
                                                  "LESSON_SCRIPT_STATE": str(cls.tmp / "state.json")})
        cls.auth = {"Authorization": "Bearer t"}

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, text, _ = self.server.request(method, path, body, headers=self.auth)
        return status, json.loads(text) if text.startswith(("{", "[")) else text

    def test_load_compile_save_and_backup(self):
        status, loaded = self.call("GET", "/api/lessons/world")
        self.assertEqual(status, 200)
        status, out = self.call("POST", "/api/lessons/world/compile", {"world": two_floors()})
        self.assertEqual((status, out["problems"]), (200, []))
        self.assertEqual(len(out["data"]["floors"]), 2)
        status, _ = self.call("PUT", "/api/lessons/world", {"world": two_floors(), "version": loaded["version"]})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads((self.tmp / "world.json").read_text())["floors"][1]["id"], "top")
        self.assertEqual(len(list((self.tmp / "world.json.bak").iterdir())), 1)

    def test_a_stale_or_invalid_save_is_refused_and_changes_nothing(self):
        _, loaded = self.call("GET", "/api/lessons/world")
        before = (self.tmp / "world.json").read_text()
        self.assertEqual(self.call("PUT", "/api/lessons/world", {"world": two_floors(), "version": "stale"})[0], 409)
        bad = two_floors()
        bad["floors"][0]["things"][0]["to"]["floor"] = "nowhere"
        self.assertEqual(self.call("PUT", "/api/lessons/world", {"world": bad, "version": loaded["version"]})[0], 400)
        self.assertEqual(self.call("PUT", "/api/lessons/world", {"world": "nonsense", "version": loaded["version"]})[0], 400)
        self.assertEqual((self.tmp / "world.json").read_text(), before)

    def test_the_editor_needs_the_author(self):
        self.assertEqual(self.server.request("GET", "/api/lessons/world")[0], 401)
        self.assertEqual(self.server.request("GET", "/lessons/editor")[0], 401)
        status, _, _ = self.server.request("GET", "/lessons/editor", headers=self.auth)
        self.assertEqual(status, 200)


if __name__ == "__main__":
    unittest.main()
