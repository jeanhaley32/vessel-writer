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
    "typed": [{"match": "^help$", "beats": [{"text": "how to play"}], "repeat": True},
              {"match": "^once$", "beats": [{"text": "only once"}]}],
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
        self.assertEqual([b["text"] for b in self.s.on_typed("a", " Help ")], ["how to play"])
        self.assertIsNone(self.s.on_typed("a", "flirt with the dean"))

    def test_a_line_typed_over_several_rows_matches_like_one(self):
        self.assertEqual([b["text"] for b in self.s.on_typed("a", "  help\n")], ["how to play"])
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({"typed": [{"match": "show.{0,10}again", "beats": [{"text": "ok"}]}]}))
        os.utime(os.environ["LESSON_SCRIPT"], (1, 99999998))
        self.assertEqual([b["text"] for b in self.s.on_typed("a", "show it\nto me again")], ["ok"])

    def test_a_typed_rule_answers_once_unless_it_repeats(self):
        self.assertEqual([b["text"] for b in self.s.on_typed("a", "once")], ["only once"])
        self.assertIsNone(self.s.on_typed("a", "once"))
        self.assertEqual([b["text"] for b in self.s.on_typed("b", "once")], ["only once"])
        self.s.on_typed("a", "help")
        self.assertEqual([b["text"] for b in self.s.on_typed("a", "help")], ["how to play"])

    def test_a_broken_script_keeps_the_last_good_copy(self):
        self.texts("a", {"talk": "dean"})
        Path(os.environ["LESSON_SCRIPT"]).write_text("{not json")
        os.utime(os.environ["LESSON_SCRIPT"], (1, 99999999999))
        self.assertEqual(self.texts("a", {"talk": "dean"}), ["again"])

    QUESTS = {"quests": [{"id": "gate", "title": "Reach the gates", "giver": "Pell", "text": "Stand at both.",
                          "given": "talk:dean", "needs": ["frontier:south", "frontier:west"]},
                         {"id": "answer", "title": "Answer the Provost", "given": "talk:dean", "needs": ["answered"]},
                         {"id": "hidden", "title": "Not yet asked", "given": "talk:stranger", "needs": ["x"]}],
              "log": {"talk:dean": "You spoke to the Dean.", "frontier:south": "You reached the south gate."}}

    def test_quests_appear_when_given_and_show_progress(self):
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({**SCRIPT, **self.QUESTS}))
        self.load()
        self.assertEqual(self.s.quest_panels("a"), [])
        self.s.on_action("a", {"talk": "dean"})
        quests = self.s.quest_panels("a")[0]["data"]
        self.assertEqual([q["label"] for q in quests], ["Reach the gates", "Answer the Provost"])
        self.assertIn("0 of 2", quests[0]["sub"])
        self.s.on_action("a", {"frontier": "south"})
        self.assertEqual(self.s.quest_panels("a")[0]["data"][0]["icon"], "◐")
        self.assertIn("1 of 2", self.s.quest_panels("a")[0]["data"][0]["sub"])

    def test_a_quest_finishes_when_every_need_is_set_and_moves_down_the_list(self):
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({**SCRIPT, **self.QUESTS}))
        self.load()
        for value in ({"talk": "dean"}, {"frontier": "south"}, {"frontier": "west"}):
            self.s.on_action("a", value)
        quests = self.s.quest_panels("a")[0]["data"]
        self.assertEqual([(q["label"], q["icon"]) for q in quests], [("Answer the Provost", "○"), ("Reach the gates", "✓")])
        self.s.set_flag("a", "answered")
        self.assertEqual({q["icon"] for q in self.s.quest_panels("a")[0]["data"]}, {"✓"})

    def test_the_logbook_records_each_flag_once_with_its_line(self):
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({**SCRIPT, **self.QUESTS}))
        self.load()
        self.s.on_action("a", {"talk": "dean"})
        self.s.on_action("a", {"talk": "dean"})
        self.s.on_action("a", {"frontier": "south"})
        self.s.on_action("a", {"talk": "marr"})
        logbook = [p for p in self.s.quest_panels("a") if p["id"] == "logbook"][0]["data"]
        self.assertEqual([e["label"] for e in logbook], ["You reached the south gate.", "You spoke to the Dean."])


if __name__ == "__main__":
    unittest.main()
