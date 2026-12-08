"""Lesson scripts (backend/extensions/lessonscript.py): ordered steps, gating, repeats, silence.

    .venv/bin/python -m unittest discover -s tests
"""
import importlib.util
import json
import os
import tempfile
import time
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
        self.addCleanup(self.s.lessonmatch._kill)

    def tearDown(self):
        self.dir.cleanup()

    def script(self, **more):
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({**SCRIPT, **more}))
        self.load()

    def test_a_persona_alone_reads_as_before(self):
        self.script(personas={"dean": {"voice": "brisk", "never": "never gossips"}})
        self.assertEqual(self.s.persona("dean"), "voice: brisk; never: never gossips")
        self.assertEqual(self.s.persona("nobody"), "")

    def test_the_worlds_voice_comes_before_a_characters_own(self):
        self.script(voice=" Plain words first. ", personas={"dean": {"voice": "brisk"}})
        self.assertEqual(self.s.persona("dean"),
                         "For every character in this world: Plain words first. For this character: voice: brisk")

    def test_a_character_with_no_persona_still_gets_the_worlds_voice(self):
        self.script(voice="Plain words first.")
        self.assertEqual(self.s.persona("porter"), "For every character in this world: Plain words first.")

    def test_a_voice_that_is_not_text_is_ignored(self):
        self.script(voice={"x": 1}, personas={"dean": "brisk"})
        self.assertEqual(self.s.persona("dean"), "brisk")

    WINDOW = [{"match": "maths", "beats": [{"text": "a passer-by answers", "speaker": "A student"}], "repeat": True},
              {"match": "watch", "beats": [{"text": "she opens it"}, {"text": "never wrong", "speaker": "Provost Lindqvist"}], "repeat": True},
              {"match": "^sit$", "room": "c101", "beats": [{"text": "you sit"}], "repeat": True},
              {"match": "^help$", "beats": [{"text": "how to play"}], "repeat": True},
              {"match": "well", "to": "bedel", "beats": [{"text": "old", "speaker": "Mr. Pell"}], "repeat": True}]

    def matches(self, to, name):
        return [r["match"] for r, _ in self.s.typed_open("w", "x", to, name)]

    def test_in_a_window_only_that_person_or_an_exercise_answers(self):
        self.script(typed=self.WINDOW)
        got = self.matches("bedel", "Mr. Pell, the Bedel")
        self.assertIn("well", got)
        self.assertNotIn("maths", got)      # a passing student does not speak in Mr. Pell's window
        self.assertNotIn("watch", got)      # nor the Provost
        self.assertNotIn("^help$", got)     # nor the narrator, with nothing going on
        self.assertIn("watch", self.matches("provost", "Provost Lindqvist"))
        self.assertIn("watch", self.matches("lindqvist", ""))    # matched by id when the name is unknown

    def test_outside_a_window_every_rule_is_tried_as_before(self):
        self.script(typed=self.WINDOW)
        got = [r["match"] for r, _ in self.s.typed_open("w", "x")]
        self.assertEqual(sorted(got), sorted(["maths", "watch", "^help$"]))     # no room entered, no window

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

    def test_a_scoped_typed_rule_waits_for_its_flag_and_room(self):
        scoped = {"acts": {}, "typed": [
            {"match": "^six$", "beats": [{"text": "in the hall"}], "room": "hall", "repeat": True},
            {"match": "^six$", "beats": [{"text": "after the talk"}], "when": ["talk:dean"], "repeat": True},
            {"match": "^six$", "beats": [{"text": "before the talk"}], "unless": ["talk:dean"], "repeat": True},
            {"match": "^six$", "beats": [{"text": "anywhere"}], "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "before the talk")   # no flag, no room
        self.s.on_action("a", {"talk": "dean"})
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "after the talk")
        self.s.on_action("a", {"entered": "hall"})
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "in the hall")
        self.s.on_action("a", {"entered": "yard"})
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "after the talk")    # no longer in the hall

    def test_a_rule_whose_gate_closed_while_its_line_was_matched_is_refused(self):
        scoped = {"acts": {}, "typed": [
            {"match": "^open$", "beats": [{"text": "opened"}], "set": ["door:open"]},
            {"match": "^knock$", "beats": [{"text": "knocked"}], "unless": ["door:open"], "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        first, second = self.s.typed_open("a", "open"), self.s.typed_open("a", "knock")
        self.assertEqual(len(first), 2)                 # both lines are let through while the door is shut
        found = {"^open$": True, "^knock$": True}
        self.assertEqual(self.s.typed_take("a", first, found)[0]["text"], "opened")
        self.assertIsNone(self.s.typed_take("a", second, {"^open$": False, "^knock$": True}))
        self.assertEqual(self.s.flags("a"), {"door:open"})

    def test_a_rule_whose_room_was_left_while_its_line_was_matched_is_refused(self):
        scoped = {"acts": {}, "typed": [{"match": "^go$", "beats": [{"text": "hall rule"}], "room": "hall", "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.s.on_action("a", {"room": "hall"})
        rules = self.s.typed_open("a", "go")
        self.s.on_action("a", {"room": "yard"})
        self.assertIsNone(self.s.typed_take("a", rules, {"^go$": True}))

    def test_a_rule_whose_flag_was_lost_while_its_line_was_matched_is_refused(self):
        scoped = {"acts": {}, "typed": [{"match": "^go$", "beats": [{"text": "after"}], "when": ["talk:dean"], "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.s.on_action("a", {"talk": "dean"})
        rules = self.s.typed_open("a", "go")
        self.assertEqual(len(rules), 1)
        self.s._write_state({"a": {"flags": [], "used": {}}})               # the session was reset in between
        self.assertIsNone(self.s.typed_take("a", rules, {"^go$": True}))

    def test_the_room_follows_a_flag_set_from_outside(self):
        scoped = {"acts": {}, "typed": [{"match": "^go$", "beats": [{"text": "yard rule"}], "room": "yard", "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.assertIsNone(self.s.on_typed("a", "go"))
        self.s.set_flag("a", "entered:yard")
        self.assertEqual(self.s.on_typed("a", "go")[0]["text"], "yard rule")

    def test_same_pattern_scoped_rules_are_used_up_separately(self):
        scoped = {"acts": {}, "typed": [
            {"match": "^six$", "beats": [{"text": "hall"}], "room": "hall"},
            {"match": "^six$", "beats": [{"text": "yard"}], "room": "yard"}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.s.on_action("a", {"room": "hall"})
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "hall")
        self.s.on_action("a", {"room": "yard"})
        self.assertEqual(self.s.on_typed("a", "six")[0]["text"], "yard")      # the hall's answer did not use up the yard's

    def test_a_room_act_follows_the_player_and_leaves_no_flag(self):
        scoped = {"acts": {}, "typed": [{"match": "^go$", "beats": [{"text": "hall rule"}], "room": "hall", "repeat": True}]}
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(scoped))
        self.load()
        self.assertEqual(self.s.on_action("a", {"room": "hall"}), [])
        self.assertEqual(self.s.on_typed("a", "go")[0]["text"], "hall rule")
        self.assertEqual(self.s.on_action("a", {"room": "-"}), [])           # walked out of every room
        self.assertIsNone(self.s.on_typed("a", "go"))
        self.assertFalse([f for f in self.s.flags("a") if f.startswith("room")])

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


class QuestOrderTest(unittest.TestCase):
    """A sequential quest's steps are set only in order; dialogue choices nest and set flags."""

    SCRIPT = {
        "quests": [{"id": "q", "given": "g", "steps": [{"flag": "a"}, {"flag": "b"}]},
                   {"id": "r", "given": "g", "order": "any", "steps": [{"flag": "x"}, {"flag": "y"}]}],
        "acts": {"talk:giver": {"steps": [{"beats": [{"text": "here"}], "set": ["g", "a"]}]},
                 "talk:early": {"steps": [{"beats": [{"text": "b"}], "set": ["b"]}], "repeat": [{"text": "not yet"}]},
                 "talk:free": {"steps": [{"beats": [{"text": "y"}], "set": ["y"]}]},
                 "talk:tree": {"ask": True, "steps": [{"beats": [{"text": "hi", "choices": [
                     {"id": "one", "label": "One", "set": ["picked"], "beats": [{"text": "1"}],
                      "choices": [{"id": "deep", "label": "Deep", "beats": [{"text": "d"}]}]}]}]}]}}}

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["LESSON_SCRIPT"] = str(Path(self.dir.name) / "script.json")
        os.environ["LESSON_SCRIPT_STATE"] = str(Path(self.dir.name) / "state.json")
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(self.SCRIPT))
        spec = importlib.util.spec_from_file_location("lessonscript", BACKEND / "extensions/lessonscript.py")
        self.s = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.s)
        self.addCleanup(self.s.lessonmatch._kill)

    def tearDown(self):
        self.dir.cleanup()

    def test_a_later_step_waits_for_its_turn(self):
        self.assertEqual(self.s.on_action("s", {"talk": "early"}), [{"text": "not yet"}])
        self.s.on_action("s", {"talk": "giver"})
        self.assertEqual(self.s.on_action("s", {"talk": "early"}), [{"text": "b"}])
        self.assertIn("b", self.s.flags("s"))

    def test_any_order_quest_is_free(self):
        self.assertEqual(self.s.on_action("s", {"talk": "free"}), [{"text": "y"}])

    def test_choices_nest_and_set_flags(self):
        first = self.s.on_action("s", {"talk": "tree"})
        self.assertEqual(first[0]["choices"], [{"id": "talk:tree/one", "label": "One"}])
        self.assertEqual(first[-1]["ask"], "tree")
        second = self.s.on_action("s", {"choose": "talk:tree/one"})
        self.assertEqual(second[0]["choices"], [{"id": "talk:tree/one/deep", "label": "Deep"}])
        self.assertIn("picked", self.s.flags("s"))
        self.assertEqual(self.s.on_action("s", {"choose": "talk:tree/nope"}), [])


class PersonWindowTest(unittest.TestCase):
    """A person's window: rules said to them, what opening it plays, their standing topics, things read, the script saved."""

    SCRIPT = {"acts": {"talk:pell": {"steps": [{"beats": [{"text": "welcome"}]}, {"beats": [{"text": "you made it"}], "when": ["frontier:gate"]}],
                                     "repeat": [{"text": "again?"}],
                                     "choices": [{"id": "hours", "label": "Hours?", "beats": [{"text": "six"}]},
                                                 {"id": "secret", "label": "The secret", "needs": ["told"], "beats": [{"text": "shh"}]}]}},
              "typed": [{"match": "lib", "beats": [{"text": "anyone"}], "repeat": True},
                        {"match": "lib", "to": "pell", "beats": [{"text": "pell's own"}], "repeat": True},
                        {"match": "^only pell$", "to": "pell", "beats": [{"text": "once"}]}]}

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["LESSON_SCRIPT"] = str(Path(self.dir.name) / "script.json")
        os.environ["LESSON_SCRIPT_STATE"] = str(Path(self.dir.name) / "state.json")
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(self.SCRIPT))
        spec = importlib.util.spec_from_file_location("lessonscript", BACKEND / "extensions/lessonscript.py")
        self.s = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.s)
        self.addCleanup(self.s.lessonmatch._kill)

    def tearDown(self):
        self.dir.cleanup()

    def text(self, beats):
        return None if beats is None else [b["text"] for b in beats]

    def test_a_line_said_to_someone_takes_their_rule_first_and_others_never(self):
        self.assertEqual(self.text(self.s.on_typed("a", "lib", to="pell")), ["pell's own"])
        self.assertEqual(self.text(self.s.on_typed("a", "lib")), ["anyone"])
        self.assertEqual(self.text(self.s.on_typed("a", "lib", to="dean")), ["anyone"])
        self.assertIsNone(self.s.on_typed("a", "only pell"))
        self.assertEqual(self.text(self.s.on_typed("a", "only pell", to="pell")), ["once"])
        self.assertIsNone(self.s.on_typed("a", "only pell", to="pell"), "a rule without repeat answers once")

    def test_opening_a_window_plays_a_ready_step_or_a_first_greeting_and_otherwise_nothing(self):
        self.assertEqual(self.text(self.s.greet("a", "pell", first=True)), ["welcome"])
        self.assertIsNone(self.s.greet("a", "pell", first=False))
        self.assertEqual(self.text(self.s.greet("b", "pell", first=False)), ["welcome"], "a step that is due plays")
        self.s.on_action("a", {"frontier": "gate"})
        self.assertEqual(self.text(self.s.greet("a", "pell", first=False)), ["you made it"])
        self.assertIsNone(self.s.greet("a", "nobody", first=True))

    def test_a_persons_standing_topics_are_the_open_ones(self):
        self.assertEqual(self.s.topics("a", "pell"), [{"id": "talk:pell/hours", "label": "Hours?"}])
        self.s.set_flag("a", "told")
        self.assertEqual([t["label"] for t in self.s.topics("a", "pell")], ["Hours?", "The secret"])
        self.assertEqual(self.s.topics("a", "nobody"), [])

    def test_reading_is_silent_and_leaves_a_flag(self):
        self.assertEqual(self.s.on_action("a", {"read": "signpost", "at": [1, 1]}), [])
        self.assertIn("read:signpost", self.s.flags("a"))

    def test_saving_the_script_keeps_the_old_one_and_takes_effect_at_once(self):
        new = {**self.SCRIPT, "typed": [{"match": "lib", "to": "pell", "beats": [{"text": "new"}], "repeat": True}]}
        self.s.save(new)
        self.assertEqual(self.text(self.s.on_typed("a", "lib", to="pell")), ["new"])
        backups = list(Path(os.environ["LESSON_SCRIPT"] + ".bak").iterdir())
        self.assertEqual(len(backups), 1)
        self.assertEqual(json.loads(backups[0].read_text()), self.SCRIPT)
        self.assertNotIn("_dir", self.s.raw())

    def test_a_choice_label_comes_from_the_script(self):
        self.assertEqual(self.s.choice_label("talk:pell/hours"), "Hours?")
        self.assertEqual(self.s.choice_label("talk:pell/secret"), "The secret", "whether it is open is for on_action to say")
        for path in ("talk:pell/nope", "talk:pell", "talk:dean/hours", "talk:pell/hours/deeper", "nonsense"):
            self.assertIsNone(self.s.choice_label(path), path)

    def test_an_edit_against_an_old_version_is_refused_and_writes_nothing(self):
        v = self.s.version()
        self.s.edit(lambda sc: {**sc, "log": {"a": "b"}}, v)
        with self.assertRaises(self.s.Stale):
            self.s.edit(lambda sc: {**sc, "log": {"c": "d"}}, v)
        self.assertEqual(self.s.raw()["log"], {"a": "b"})
        with self.assertRaises(ZeroDivisionError):
            self.s.edit(lambda sc: 1 / 0)
        self.assertEqual(self.s.raw()["log"], {"a": "b"})
        self.assertEqual([f for f in os.listdir(self.dir.name) if f.endswith(".tmp")], [])


class SlowPatternTest(unittest.TestCase):
    """A typed rule's pattern that would take seconds on a line is cut off, and the rules after it still answer."""

    SLOW = [r"\w{0,20}" * 6 + "!", "a{0,20}" * 5 + "c", r"(\w+\s?)+\?"]

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ["LESSON_SCRIPT"] = str(Path(self.dir.name) / "script.json")
        os.environ["LESSON_SCRIPT_STATE"] = str(Path(self.dir.name) / "state.json")
        rules = [{"match": m, "beats": [{"text": "slow"}], "repeat": True} for m in self.SLOW]
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps({"typed": rules + [{"match": "library", "beats": [{"text": "six"}], "repeat": True}]}))
        spec = importlib.util.spec_from_file_location("lessonscript", BACKEND / "extensions/lessonscript.py")
        self.s = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.s)
        self.addCleanup(self.s.lessonmatch._kill)

    def tearDown(self):
        self.s.lessonmatch._kill()
        self.dir.cleanup()

    def test_three_hanging_patterns_give_way_quickly_and_the_next_rule_answers(self):
        line = "library " + "a" * 2000
        for _ in range(self.s.lessonmatch.STRIKES):
            started = time.monotonic()
            self.assertEqual(self.s.on_typed("a", line), [{"text": "six"}])
            self.assertLess(time.monotonic() - started, 2.5)
        started = time.monotonic()
        self.assertEqual(self.s.on_typed("a", line), [{"text": "six"}])
        self.assertLess(time.monotonic() - started, 0.5, "a pattern that ran out of time twice is skipped after that")
        self.assertEqual(self.s.lessonmatch.skipped(), set(self.SLOW))
        Path(os.environ["LESSON_SCRIPT"]).write_text(Path(os.environ["LESSON_SCRIPT"]).read_text() + " ")
        os.utime(os.environ["LESSON_SCRIPT"], ns=(time.time_ns(), time.time_ns() + 10**9))
        self.s.on_typed("a", "library")
        self.assertEqual(self.s.lessonmatch._strikes, {}, "a changed script gives every pattern a fresh start")


class MatchHelperTest(unittest.TestCase):
    """The helper that matches with a time limit: it is started again after it dies or fails to start, and only a real
    timeout counts against a pattern."""

    def setUp(self):
        spec = importlib.util.spec_from_file_location("lessonmatch", BACKEND / "extensions/lessonmatch.py")
        self.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.m)
        self.addCleanup(self.m._kill)

    def test_a_helper_killed_from_outside_is_started_again_and_the_line_still_matches(self):
        self.assertEqual(self.m.search(["help"], "help"), {"help": True})
        os.kill(self.m._proc.pid, 9)
        self.m._proc.wait()
        self.assertEqual(self.m.search(["help", "maths", "x"], "help maths"), {"help": True, "maths": True, "x": False})
        self.assertEqual(self.m._strikes, {}, "a dead helper is not a slow pattern")

    def test_a_failed_start_matches_nothing_for_a_while_then_tries_again(self):
        real = self.m.subprocess.Popen
        def refuse(*a, **k):
            raise BlockingIOError(11, "Resource temporarily unavailable")
        self.m.subprocess.Popen = refuse
        try:
            self.assertEqual(self.m.search(["help"], "help me"), {"help": False}, "not matched here without a time limit")
            self.assertIsNone(self.m._proc)
        finally:
            self.m.subprocess.Popen = real
        self.assertEqual(self.m.search(["help"], "help me"), {"help": False})
        self.assertIsNone(self.m._proc, "not before the back-off is over")
        self.m._retry_at = 0.0
        self.assertEqual(self.m.search(["help"], "help me"), {"help": True})
        self.assertIsNotNone(self.m._proc, "started again after it")

    def test_a_pathological_pattern_cannot_stall_a_caller_while_the_helper_is_down(self):
        slow = r"\w{0,20}" * 6 + "!"
        self.m._retry_at = time.monotonic() + 60
        started = time.monotonic()
        self.assertEqual(self.m.search([slow, "help"], "a" * 100 + " help"), {slow: False, "help": False})
        self.assertLess(time.monotonic() - started, 0.1, "answered at once, without running the pattern here")
        self.assertIsNone(self.m._proc)

    def test_one_timeout_is_a_strike_and_two_skip_the_pattern(self):
        slow = r"\w{0,20}" * 6 + "!"
        self.m.search([slow], "a" * 100)
        self.assertEqual((self.m._strikes.get(slow), self.m.skipped()), (1, set()))
        self.m.search([slow], "a" * 100)
        self.assertEqual(self.m.skipped(), {slow})
        self.m.forget()
        self.m.search(["x"], "x")
        self.assertEqual(self.m.skipped(), set())

    def test_stopping_the_helper_closes_its_pipes(self):
        self.m.search(["x"], "x")
        proc = self.m._proc
        self.m._kill()
        self.assertTrue(proc.stdin.closed and proc.stdout.closed)
        self.assertIsNotNone(proc.returncode)
