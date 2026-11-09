"""Lesson scripts (backend/extensions/lessonscript.py): ordered steps, gating, repeats, silence.

    .venv/bin/python -m unittest discover -s tests
"""
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"

SCRIPT = {
    "acts": {
        "talk:dean": {"steps": [{"beats": [{"text": "first"}]},
                                {"beats": [{"text": "second"}], "when": ["frontier:south"]}],
                      "repeat": [{"text": "again"}]},
        "frontier:south": {"steps": [{"beats": [{"text": "gate"}]}]},
    },
    "typed": [{"match": "^help$", "beats": [{"text": "how to play"}]}],
}


class ScriptTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["LESSON_SCRIPT"] = str(Path(self.dir.name) / "script.json")
        os.environ["LESSON_SCRIPT_STATE"] = str(Path(self.dir.name) / "state.json")
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(SCRIPT))
        self.load()

    def load(self):
        spec = importlib.util.spec_from_file_location("lessonscript", BACKEND / "extensions/lessonscript.py")
        self.s = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.s)

    def tearDown(self):
        self.dir.cleanup()

    def texts(self, session, value):
        beats = self.s.on_action(session, value)
        return None if beats is None else [b["text"] for b in beats]

    def test_steps_play_once_in_order_then_repeat(self):
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["first"])
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["again"])      # step two waits for the south gate
        self.assertEqual(self.texts("a", {"frontier": "south"}), ["gate"])
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["second"])
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["again"])

    def test_sessions_do_not_share_progress(self):
        self.texts("a", {"talk": "dean"})
        self.assertEqual(self.texts("b", {"talk": "dean"}), ["first"])

    def test_progress_survives_a_restart(self):
        self.texts("a", {"talk": "dean"})
        self.load()
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["again"])

    def test_unscripted_actions_go_to_the_assistant_but_arrivals_are_silent(self):
        self.assertIsNone(self.texts("a", {"talk": "stranger"}))
        self.assertEqual(self.texts("a", {"entered": "lobby"}), [])
        self.assertIsNone(self.texts("a", {"at": [1, 2]}))

    def test_a_scripted_act_with_nothing_left_to_say_is_silent(self):
        self.texts("a", {"frontier": "south"})
        self.assertEqual(self.texts("a", {"frontier": "south"}), [])

    def test_typed_lines_match_by_pattern(self):
        self.assertEqual([b["text"] for b in self.s.on_typed(" Help ")], ["how to play"])
        self.assertIsNone(self.s.on_typed("flirt with the dean"))

    def test_a_broken_script_keeps_the_last_good_copy(self):
        self.texts("a", {"talk": "dean"})
        Path(os.environ["LESSON_SCRIPT"]).write_text("{not json")
        os.utime(os.environ["LESSON_SCRIPT"], (1, 99999999999))
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["again"])


if __name__ == "__main__":
    unittest.main()
