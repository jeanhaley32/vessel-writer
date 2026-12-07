"""Lesson questions (backend/extensions/lessonquestions.py, the question state in lessonscript.py, /api/lessons/answer and
/api/lessons/hint): data, marking, per-session state, and the endpoints, with made-up lesson content throughout.

    cd tests && ../.venv/bin/python -m unittest test_lessonquestions
"""
import http.server
import importlib.util
import json
import os
import shutil
import stat
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from test_auth import Server, auth

BACKEND = Path(__file__).resolve().parent.parent / "backend"


def load(name):
    spec = importlib.util.spec_from_file_location(name, BACKEND / f"extensions/{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


NUMBER = {"type": "number", "ask": "A service promises 98% of a 600-minute window. How many minutes may it be down?",
          "answer": 12, "tolerance": 0.5, "unit": "minutes", "working": "2% of 600 is 12.",
          "hints": ["Work out the part not promised first.", "On other numbers: 90% of 100 minutes leaves 10 minutes."],
          "tries": 2, "set": ["checked:budget"]}
CHOICE = {"type": "choice", "ask": "Which tool lists a folder?", "tries": 2, "set": ["checked:tool"], "working": "ls lists a folder.",
          "options": [{"text": "ls", "correct": True},
                      {"text": "cd", "why": "cd changes folder; it does not list one."},
                      {"text": "rm"}, {"text": "cat", "why": "cat prints a file."}]}
CHOICES = {"type": "choices", "ask": "Which of these only read?", "set": ["checked:read"],
           "options": [{"text": "ls", "correct": True}, {"text": "cat", "correct": True}, {"text": "rm", "why": "rm deletes."}]}
TEXT = {"type": "text", "ask": "Which command shows where you are?", "accept": ["pwd", "print working directory"], "set": ["checked:where"]}


class ValidationTest(unittest.TestCase):
    def setUp(self):
        self.q = load("lessonquestions")

    def bad(self, raw, text):
        with self.assertRaises(self.q.Invalid) as caught:
            self.q.validate("q1", raw)
        self.assertIn(text, str(caught.exception))

    def test_each_type_is_read_with_its_defaults_filled_in(self):
        for raw in (NUMBER, CHOICE, CHOICES, TEXT):
            self.assertEqual(self.q.validate("q1", raw)["type"], raw["type"])
        plain = self.q.validate("q1", {"type": "text", "ask": "Name a shell.", "accept": ["bash"]})
        self.assertEqual((plain["tries"], plain["hints"], plain["set"], plain["then"], plain["by"], plain["working"]), (3, [], [], [], "", ""))
        self.assertEqual(self.q.validate("q1", {"type": "number", "ask": "x?", "answer": 3})["tolerance"], 0)

    def test_a_question_with_no_type_text_or_known_shape_is_refused_with_why(self):
        self.bad({"type": "essay", "ask": "x"}, "type must be one of")
        self.bad({"type": "text", "accept": ["a"]}, "ask must be a text")
        self.bad([], "it must be an object")
        with self.assertRaises(self.q.Invalid):
            self.q.validate("not an id!", TEXT)

    def test_choice_needs_one_right_option_and_choices_at_least_one(self):
        self.bad({**CHOICE, "options": [{"text": "a", "correct": True}, {"text": "b", "correct": True}]}, "exactly one")
        self.bad({**CHOICES, "options": [{"text": "a"}, {"text": "b"}]}, "at least one correct")
        self.bad({**CHOICE, "options": [{"text": "a", "correct": True}]}, "2-8 options")
        self.bad({**CHOICE, "options": [{"text": "a", "correct": True}, {"text": "a"}]}, "its own text")
        self.bad({**CHOICE, "options": [{"text": "a", "correct": "yes"}, {"text": "b"}]}, "true or false")

    def test_number_needs_a_finite_answer_and_a_tolerance_that_is_not_negative(self):
        self.bad({**NUMBER, "answer": "12"}, "answer must be a number")
        self.bad({**NUMBER, "answer": True}, "answer must be a number")
        self.bad({**NUMBER, "answer": float("inf")}, "answer must be a number")
        self.bad({**NUMBER, "tolerance": -1}, "negative")

    def test_text_needs_something_to_accept(self):
        self.bad({**TEXT, "accept": []}, "at least one accepted")
        self.bad({**TEXT, "accept": ["  "]}, "accept must be a list")
        self.bad({k: v for k, v in TEXT.items() if k != "accept"}, "at least one accepted")

    def test_tries_hints_flags_and_by_are_checked(self):
        self.bad({**TEXT, "tries": 0}, "tries must be")
        self.bad({**TEXT, "tries": "3"}, "tries must be")
        self.bad({**TEXT, "hints": "look again"}, "hints must be a list")
        self.bad({**TEXT, "set": "flag"}, "set must be a list")
        self.bad({**TEXT, "then": ["x"]}, "then must be a list")
        self.bad({**TEXT, "by": "not a person!"}, "by must be a person")

    def test_similar_names_other_questions_and_a_bad_entry_is_logged_and_ignored(self):
        declared = {"q1": {}, "q2": {}, "q3": {}}
        with self.assertLogs("vessel-writer.lessonquestions", "WARNING") as logged:
            got = self.q.validate("q1", {**TEXT, "similar": ["q2", "q1", "nothing", 7, "q2", "q3"]}, declared)
        self.assertEqual(got["similar"], ["q2", "q3"])
        self.assertEqual(len(logged.output), 3, "itself, a question that does not exist, and a non-id")
        self.assertEqual(self.q.validate("q1", TEXT)["similar"], [])
        self.bad({**TEXT, "similar": "q2"}, "similar must be a list")

    def test_a_bad_question_is_logged_and_left_out_and_the_rest_stay(self):
        script = {"questions": {"good": TEXT, "bad": {"type": "number", "ask": "x"}}}
        with self.assertLogs("vessel-writer.lessonquestions", "WARNING") as logged:
            got = self.q.clean(script)
        self.assertEqual(list(got), ["good"])
        self.assertIn("'bad' is not opened", logged.output[0])
        with self.assertLogs("vessel-writer.lessonquestions", "WARNING"):
            self.assertEqual(self.q.clean({"questions": ["not", "an", "object"]}), {})
        self.assertEqual(self.q.clean({}), {})


class NumberTest(unittest.TestCase):
    def setUp(self):
        self.q = load("lessonquestions")

    def test_one_number_is_read_out_of_words_and_units(self):
        for text, want in (("43.2 minutes", 43.2), ("about 7.2 min", 7.2), ("  12  ", 12), ("It is -3 degrees", -3), ("−3", -3),
                           ("7.2.", 7.2), (5, 5), (2.5, 2.5), ("~7.2", 7.2), ("97.5%", 97.5), ("12 min", 12),
                           ("1 440", 1440), ("1\u2009440", 1440), ("1\u00a0440 minutes", 1440), ("12 345 678", 12345678), ("1 440,5", 1440.5)):
            self.assertEqual(self.q.parse_number(text), want, text)
        for text in ("none", "", None, True, "...", {"a": 1}):
            self.assertIsNone(self.q.parse_number(text), text)

    def test_a_number_may_begin_with_its_decimal_mark_and_keeps_its_sign(self):
        for text, want in ((".5", 0.5), ("-.5", -0.5), ("\u22120.5", -0.5), ("−.5", -0.5), (",5", 0.5), ("about .25 s", 0.25), ("0.5", 0.5),
                           ("-0,5", -0.5)):
            self.assertEqual(self.q.parse_number(text), want, text)

    def test_more_than_one_number_is_refused_not_guessed(self):
        for text in ("1404/1440 = 97.5%", "0.005 x 1440 = 7.2", "3/4", "1e3", "43 min 12 s", "1 4400", "2026-12-06", "3-4", "1, 2", "10 or 12", "3\u20134"):
            self.assertIsNone(self.q.parse_number(text), text)
            with self.assertRaises(self.q.Refused) as caught:
                self.q.read_number(text)
            self.assertEqual((caught.exception.status, str(caught.exception)), (400, "Give just the number."), text)

    def test_a_fraction_or_superscript_stuck_to_a_digit_is_refused_not_read_as_its_digits(self):
        for text in ("1\u00bd", "\u00bd1", "10\u00b2", "2\u2083", "about 3\u00be minutes", "10\u00b2 minutes", "1\u00b3"):
            self.assertIsNone(self.q.parse_number(text), text)
            with self.assertRaises(self.q.Refused) as caught:
                self.q.read_number(text)
            self.assertEqual((caught.exception.status, str(caught.exception)), (400, "Give just the number."), text)
        q = self.q.validate("n", NUMBER)
        with self.assertRaises(self.q.Refused) as caught:
            self.q.judge(q, "1\u00bd")
        self.assertEqual(caught.exception.status, 400, "no try is counted")

    def test_an_en_dash_or_minus_sign_in_front_of_a_number_is_a_minus_where_a_minus_can_be(self):
        for text, want in (("\u20133", -3), ("\u22123", -3), ("about \u20133.5 degrees", -3.5), ("(\u20133)", -3), ("[\u22123]", -3), ("\u2013.5", -0.5),
                           ("1.440", 1.44), ("-3", -3), ("It is -3 degrees", -3)):
            self.assertEqual(self.q.parse_number(text), want, text)

    def test_a_dash_stuck_to_a_word_before_a_number_is_refused_not_dropped(self):
        for text in ("T-7", "x-3", "T\u22127", "T\u20137", "abc\u20133", "=\u20133", "COVID-19"):
            self.assertIsNone(self.q.parse_number(text), text)
            with self.assertRaises(self.q.Refused) as caught:
                self.q.read_number(text)
            self.assertEqual((caught.exception.status, str(caught.exception)), (400, "Give just the number."), text)
        self.assertEqual(self.q.parse_number("12-minute window"), 12, "a dash after the number is not a sign")

    def test_a_number_that_is_not_finite_or_far_too_long_is_refused_and_never_an_error(self):
        for given in (10 ** 400, float("inf"), float("nan"), "9" * 400, "inf", "1" + "0" * 5000):
            self.assertIsNone(self.q.parse_number(given), repr(given)[:30])
        q = self.q.validate("n", NUMBER)
        for given in (10 ** 400, float("inf"), float("nan"), "9" * 400):
            with self.assertRaises(self.q.Refused) as caught:
                self.q.judge(q, given)
            self.assertEqual(caught.exception.status, 400)

    def test_a_comma_is_a_decimal_mark_only_when_it_cannot_be_a_thousands_mark(self):
        for text, want in (("7,2", 7.2), ("7,25", 7.25), ("0,500", 0.5), ("1,440", 1440), ("12,345,678", 12345678), ("1234,567", 1234.567),
                           ("1,440.5", 1440.5), ("1.440,5", 1440.5), ("1.440.000", 1440000), ("3.5", 3.5)):
            self.assertEqual(self.q.parse_number(text), want, text)

    def test_separators_that_do_not_add_up_are_not_guessed_at(self):
        for text in ("1,2,3", "1.2.3", "1,44,5", "1.,2", "1,2,3.4"):
            self.assertIsNone(self.q.parse_number(text), text)

    def test_the_tolerance_is_absolute_and_includes_its_edge(self):
        q = self.q.validate("n", {**NUMBER, "answer": 7.2, "tolerance": 0.05})
        for given, right in (("7.2", True), ("7,2", True), ("7.25 min", True), ("7.15", True), (7.2, True), ("7.26", False), ("7.1", False), ("8", False)):
            self.assertEqual(self.q.judge(q, given).correct, right, given)
        exact = self.q.validate("n", {**NUMBER, "answer": 43, "tolerance": 0})
        self.assertTrue(self.q.judge(exact, "43 minutes").correct)
        self.assertFalse(self.q.judge(exact, "43.1").correct)

    def test_an_answer_with_no_number_is_refused_and_is_not_a_wrong_answer(self):
        q = self.q.validate("n", NUMBER)
        for given in ("lots", "", ["12"], {"n": 12}, True, "9" * 400):
            with self.assertRaises(self.q.Refused) as caught:
                self.q.judge(q, given)
            self.assertEqual(caught.exception.status, 400, given)


class TextAndChoiceTest(unittest.TestCase):
    def setUp(self):
        self.q = load("lessonquestions")

    def test_text_is_compared_after_trimming_collapsing_spaces_and_lowercasing(self):
        q = self.q.validate("t", TEXT)
        for given in ("pwd", "  PWD ", "Print   Working\tDirectory", "print working directory\n"):
            self.assertTrue(self.q.judge(q, given).correct, given)
        for given in ("pw d", "pwd -P", "", "ls"):
            self.assertFalse(self.q.judge(q, given).correct, given)
        self.assertEqual(self.q.norm_text("  A  b\n"), "a b")

    def test_text_is_compared_forgivingly_quotes_backticks_a_full_stop_and_unicode_forms(self):
        q = self.q.validate("t", {**TEXT, "accept": ["it's `pwd`", "Caf\u00e9"]})
        for given in ("It\u2019s `pwd`.", "\u201cit's `pwd`\u201d", "it's   `pwd`", "'it's `pwd`'.", "cafe\u0301", "CAF\u00c9.", "\uff23af\u00e9"):
            self.assertTrue(self.q.judge(q, given).correct, given)
        for given in ("its pwd", "it's `pwd`..x", "cafe"):
            self.assertFalse(self.q.judge(q, given).correct, given)
        self.assertEqual(self.q.norm_text("\u201cPWD.\u201d"), "pwd")
        self.assertEqual(self.q.norm_text("pwd.."), "pwd.", "only one full stop comes off")
        accepts_dotted = self.q.validate("t", {**TEXT, "accept": ["Print working directory."]})
        self.assertTrue(self.q.judge(accepts_dotted, "print working directory").correct, "the accepted answers are read the same way")

    def test_one_choice_takes_one_option_and_says_why_a_wrong_one_is_wrong(self):
        q = self.q.validate("c", CHOICE)
        self.assertEqual(self.q.judge(q, "ls"), (True, ""))
        self.assertEqual(self.q.judge(q, ["ls"]).correct, True)
        self.assertEqual(self.q.judge(q, "cd"), (False, "cd changes folder; it does not list one."))
        self.assertEqual(self.q.judge(q, "rm"), (False, ""))
        for given in ("pwd", [], ["ls", "cd"], 3, [3]):
            with self.assertRaises(self.q.Refused):
                self.q.judge(q, given)

    def test_several_choices_is_all_or_nothing(self):
        q = self.q.validate("c", CHOICES)
        self.assertTrue(self.q.judge(q, ["cat", "ls"]).correct)
        self.assertTrue(self.q.judge(q, ["ls", "cat", "ls"]).correct)
        self.assertFalse(self.q.judge(q, ["ls"]).correct, "a right option missing")
        self.assertEqual(self.q.judge(q, ["ls", "cat", "rm"]), (False, ""), "a wrong one picked; no option is named wrong on a try")
        with self.assertRaises(self.q.Refused):
            self.q.judge(q, [])

    def test_the_whys_of_choices_appear_only_in_the_result_once_resolved(self):
        q = self.q.validate("c", CHOICES)
        self.assertEqual(self.q.result(q, {"result": None}), None)
        done = self.q.result(q, {"result": {"correct": True, "explained": False}, "why": ""})
        self.assertEqual(done["why"], "rm deletes.")
        one = self.q.validate("c", CHOICE)
        self.assertEqual(self.q.result(one, {"result": {"correct": False, "explained": True}, "why": "cat prints a file."})["why"], "cat prints a file.")

    def test_options_are_shuffled_the_same_way_for_a_session_and_differently_between_them(self):
        texts = [f"option {i}" for i in range(8)]
        first = self.q.shuffled("L1", "q1", texts)
        self.assertEqual(first, self.q.shuffled("L1", "q1", texts))
        self.assertEqual(sorted(first), sorted(texts))
        self.assertGreater(len({tuple(self.q.shuffled(f"L{n}", "q1", texts)) for n in range(6)}), 1)

    def test_a_beats_question_references_are_told_from_the_person_it_names(self):
        declared = {"q1": {}, "q2": {}}
        plain, ids = self.q.split({"text": "Try this.", "ask": ["q1", "q2"]}, declared)
        self.assertEqual((plain, ids), ({"text": "Try this."}, ["q1", "q2"]))
        self.assertEqual(self.q.split({"text": "x", "ask": "q2"}, declared), ({"text": "x"}, ["q2"]))
        self.assertEqual(self.q.split({"text": "x", "ask": "marlow"}, declared), ({"text": "x", "ask": "marlow"}, []))
        self.assertEqual(self.q.split({"text": "x", "ask": "marlow", "questions": ["q1"]}, declared), ({"text": "x", "ask": "marlow"}, ["q1"]))
        self.assertEqual(self.q.split({"text": "x"}, None), ({"text": "x"}, []))


class ScriptStateTest(unittest.TestCase):
    """The per-session question state in lessonscript: opening, marking, sets, places, and surviving a reload."""

    SCRIPT = {
        "questions": {"budget": {**NUMBER, "by": "marlow", "then": [{"text": "Well done.", "speaker": "Mr. Marlow"}], "similar": ["budget2", "budget3"]},
                      "budget2": {**NUMBER, "by": "marlow", "answer": 30, "ask": "98% of 1,500 minutes?", "set": ["checked:budget2"]},
                      "budget3": {**NUMBER, "by": "marlow", "answer": 45, "ask": "97% of 1,500 minutes?", "set": []},
                      "tool": CHOICE, "read": CHOICES, "where": TEXT},
        "quests": [{"id": "checks", "title": "Checks", "giver": "Mr. Marlow", "text": "Pass the budget check.",
                    "given": "talk:marlow", "needs": ["checked:budget"]}],
        "log": {"checked:budget": "You worked out the budget."},
        "acts": {"talk:marlow": {"steps": [{"beats": [{"text": "Try this.", "speaker": "Mr. Marlow", "ask": "budget"}]}],
                                 "repeat": [{"text": "Again?", "speaker": "Mr. Marlow"}], "ask": True}},
    }

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        env = patch.dict(os.environ, {"LESSON_SCRIPT": str(Path(self.dir.name) / "script.json"),
                                      "LESSON_SCRIPT_STATE": str(Path(self.dir.name) / "state.json")})
        env.start()
        self.addCleanup(env.stop)       # a later test's server must not inherit paths that are gone
        self.write(self.SCRIPT)

    def write(self, script):
        Path(os.environ["LESSON_SCRIPT"]).write_text(json.dumps(script))
        self.load()

    def load(self):
        self.s = load("lessonscript")
        self.addCleanup(self.s.lessonmatch._kill)

    def ask_marlow(self):
        """What lessons.py does for his greeting: play the beats, and open what they ask."""
        beats = self.s.on_action("L1", {"talk": "marlow"})
        ids = [i for b in beats for i in self.s.lessonquestions.split(b, self.s.script().get("questions"))[1]]
        return self.s.open_questions("L1", ids)

    def test_a_beat_that_asks_opens_the_card_and_the_card_holds_no_answer(self):
        self.assertTrue(self.ask_marlow())
        card, = self.s.cards("L1")
        self.assertEqual((card["id"], card["by"], card["type"], card["unit"], card["tries_used"], card["position"], card["of"]),
                         ("budget", "marlow", "number", "minutes", 0, 1, 1))
        self.assertEqual((card["can_explain"], card["can_similar"]), (False, False))
        self.assertEqual((card["hints"], card["hints_more"], card["result"]), ([], True, None))
        text = json.dumps(card)
        for secret in ('"answer"', "tolerance", "2% of 600", '"correct"', "checked:budget", "Well done"):
            self.assertNotIn(secret, text)

    def test_the_talk_act_asking_to_be_asked_anything_does_not_swallow_the_question(self):
        beats = self.s.on_action("L1", {"talk": "marlow"})
        self.assertEqual((beats[0]["ask"], beats[0]["questions"]), ("marlow", ["budget"]))

    def test_the_choice_cards_carry_option_texts_only_in_a_stable_order(self):
        self.s.open_questions("L1", ["tool"])
        card, = self.s.cards("L1")
        self.assertEqual(sorted(card["options"]), ["cat", "cd", "ls", "rm"])
        self.assertEqual(card["options"], self.s.cards("L1")[0]["options"])
        self.assertNotIn("why", json.dumps(card))
        self.assertNotIn("working", json.dumps(card))
        self.assertEqual(card["by"], None)

    def test_a_bad_or_unknown_question_is_never_opened(self):
        with self.assertLogs(level="WARNING") as logged:
            self.write({**self.SCRIPT, "questions": {**self.SCRIPT["questions"], "broken": {"type": "number", "ask": "no answer given"}}})
            self.assertFalse(self.s.open_questions("L1", ["broken", "nothing"]))
        self.assertEqual(len(logged.output), 3, "one when the script loads, one for each question a beat asked for")
        self.assertEqual(self.s.cards("L1"), [])
        self.assertTrue(self.s.open_questions("L1", ["broken", "where"]), "the good one of a set still opens")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["where"])

    def test_a_right_answer_is_recorded_sets_its_flags_and_moves_the_quest_and_log(self):
        self.ask_marlow()
        marked = self.s.answer("L1", "budget", "12 minutes")
        self.assertEqual((marked.reply["correct"], marked.reply["next"], marked.then, marked.place), (True, None, [{"text": "Well done.", "speaker": "Mr. Marlow"}], "marlow"))
        self.assertIn("checked:budget", self.s.flags("L1"))
        ops = {op["id"]: op for op in self.s.quest_panels("L1")}
        self.assertEqual(ops["quests"]["data"][0]["icon"], "✓")
        self.assertEqual(ops["logbook"]["data"][0]["label"], "You worked out the budget.")
        self.assertEqual(marked.event["question"], "budget")
        self.assertEqual((marked.event["tries_used"], marked.event["hints_used"], marked.event["correct"]), (0, 0, True))

    def test_the_key_appears_only_once_the_question_is_resolved(self):
        self.s.open_questions("L1", ["budget"])
        self.assertIsNone(self.s.cards("L1")[0]["result"])
        wrong = self.s.answer("L1", "budget", "99")
        self.assertEqual((wrong.reply["correct"], wrong.reply["tries_used"], wrong.reply["can_explain"], wrong.reply["result"]), (False, 1, False, None))
        self.assertNotIn("12", json.dumps(wrong.reply))
        self.assertNotIn("checked:budget", self.s.flags("L1"))
        right = self.s.answer("L1", "budget", "12")
        self.assertEqual(right.reply["result"], {"correct": True, "explained": False, "working": "2% of 600 is 12.", "answer": 12, "why": None})
        self.assertEqual(self.s.cards("L1")[0]["result"]["working"], "2% of 600 is 12.")

    def test_tries_are_unlimited_and_explain_is_offered_only_after_the_configured_wrong_tries(self):
        self.s.open_questions("L1", ["budget"])            # "tries": 2
        first = self.s.answer("L1", "budget", "1")
        self.assertEqual((first.reply["tries_used"], first.reply["can_explain"], self.s.cards("L1")[0]["can_explain"]), (1, False, False))
        with self.assertRaises(self.s.lessonquestions.Refused) as caught:
            self.s.explain("L1", "budget")
        self.assertEqual(caught.exception.status, 409)
        second = self.s.answer("L1", "budget", "2")
        self.assertEqual((second.reply["tries_used"], second.reply["can_explain"], self.s.cards("L1")[0]["can_explain"]), (2, True, True))
        for n in range(3, 8):
            self.assertEqual(self.s.answer("L1", "budget", str(n)).reply["result"], None, "never locked, never resolved by running out")
        self.assertEqual(self.s.cards("L1")[0]["tries_used"], 7)
        self.assertTrue(self.s.answer("L1", "budget", "12").reply["correct"], "and a right answer still passes")
        self.assertIn("checked:budget", self.s.flags("L1"))

    def test_a_wrong_choice_says_why_and_costs_only_a_count(self):
        self.s.open_questions("L1", ["tool"])
        self.assertEqual(self.s.answer("L1", "tool", "cd").reply["why"], "cd changes folder; it does not list one.")

    def test_explain_resolves_without_a_pass_shows_the_key_sets_no_flag_and_is_recorded(self):
        self.s.open_questions("L1", ["tool"])
        self.s.answer("L1", "tool", "cd")
        self.s.answer("L1", "tool", "rm")
        done = self.s.explain("L1", "tool")
        self.assertEqual(done.card["result"], {"correct": False, "explained": True, "working": "ls lists a folder.", "answer": ["ls"], "why": None})
        self.assertEqual((done.working, done.place), ("ls lists a folder.", ""))
        self.assertEqual(done.event, {**done.event, "question": "tool", "answer": None, "correct": False, "explained": True, "tries_used": 2, "hints_used": 0})
        self.assertNotIn("checked:tool", self.s.flags("L1"))
        for call in (lambda: self.s.answer("L1", "tool", "ls"), lambda: self.s.hint("L1", "tool"), lambda: self.s.explain("L1", "tool")):
            with self.assertRaises(self.s.lessonquestions.Refused) as caught:
                call()
            self.assertEqual(caught.exception.status, 409)

    def test_similar_puts_the_next_unused_one_in_the_same_place_and_position(self):
        self.s.open_questions("L1", ["budget", "where"])
        for _ in range(2):
            self.s.answer("L1", "budget", "1")
        self.assertFalse(self.s.cards("L1")[0]["can_similar"], "not until it is explained")
        with self.assertRaises(self.s.lessonquestions.Refused):
            self.s.similar("L1", "budget")
        self.assertTrue(self.s.explain("L1", "budget").card["can_similar"])
        card = self.s.similar("L1", "budget")
        self.assertEqual((card["id"], card["by"], card["position"], card["of"], card["tries_used"], card["result"]), ("budget2", "marlow", 1, 2, 0, None))
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["budget2"])
        for _ in range(2):
            self.s.answer("L1", "budget2", "1")
        self.s.explain("L1", "budget2")
        self.assertEqual(self.s.similar("L1", "budget2")["id"], "budget3", "the next one not passed or explained yet")
        for _ in range(2):
            self.s.answer("L1", "budget3", "1")
        self.assertFalse(self.s.explain("L1", "budget3").card["can_similar"], "none left")

    def test_passing_a_similar_one_sets_its_flags_and_those_of_the_original(self):
        self.s.open_questions("L1", ["budget", "where"])
        for _ in range(2):
            self.s.answer("L1", "budget", "1")
        self.s.explain("L1", "budget")
        self.s.similar("L1", "budget")
        marked = self.s.answer("L1", "budget2", "30")
        self.assertEqual((marked.reply["correct"], marked.reply["next"]), (True, "where"))
        self.assertTrue({"checked:budget2", "checked:budget"} <= self.s.flags("L1"))
        self.assertEqual(marked.then, [{"text": "Well done.", "speaker": "Mr. Marlow"}], "the original's then beats play on its pass")
        self.assertFalse(self.s.open_questions("L1", ["budget"]), "the original counts as passed")
        self.assertEqual(self.s.cards("L1")[0]["position"], 2)

    def test_skip_moves_a_set_on_without_flags_and_closes_the_last_card(self):
        self.s.open_questions("L1", ["tool", "where"])
        with self.assertRaises(self.s.lessonquestions.Refused) as caught:
            self.s.skip("L1", "tool")
        self.assertEqual(caught.exception.status, 409, "only an explained question can be moved on from")
        self.s.answer("L1", "tool", "rm")
        self.s.answer("L1", "tool", "cat")
        self.s.explain("L1", "tool")
        self.assertEqual(self.s.skip("L1", "tool"), "where")
        self.assertEqual([(c["id"], c["position"], c["of"]) for c in self.s.cards("L1")], [("where", 2, 2)])
        self.assertNotIn("checked:tool", self.s.flags("L1"))
        self.s.answer("L1", "where", "ls")
        self.s.answer("L1", "where", "cd")
        self.s.answer("L1", "where", "rm")        # a text question's default is three wrong tries
        self.s.explain("L1", "where")
        self.assertEqual(self.s.skip("L1", "where"), None)
        self.assertEqual(self.s.cards("L1"), [])
        self.assertNotIn("checked:where", self.s.flags("L1"))

    CHAIN = {
        "questions": {
            "q1": {**TEXT, "by": "marlow", "accept": ["a"], "tries": 1, "set": ["done:q1"], "similar": ["q1b"], "working": "It is a.",
                   "then": [{"text": "Now the second.", "speaker": "Mr. Marlow", "ask": "q2"}]},
            "q1b": {**TEXT, "by": "marlow", "accept": ["b"], "tries": 1, "set": [], "working": "It is b."},
            "q2": {**TEXT, "by": "marlow", "accept": ["c"], "tries": 1, "set": ["done:q2"], "then": [{"ask": "q3"}]},
            "q3": {**TEXT, "by": "marlow", "accept": ["d"], "set": ["done:q3"]}},
        "acts": {}}

    def explain_wrong(self, qid):
        self.s.answer("L1", qid, "zzz")
        return self.s.explain("L1", qid)

    def test_moving_on_from_a_question_chained_through_then_opens_the_question_its_then_beat_asks(self):
        self.write(self.CHAIN)
        self.s.open_questions("L1", ["q1"])
        self.explain_wrong("q1")
        self.assertEqual(self.s.skip("L1", "q1"), "q2")
        self.assertEqual([(c["id"], c["position"]) for c in self.s.cards("L1")], [("q2", 1)])
        self.assertFalse({"done:q1", "done:q2"} & self.s.flags("L1"), "no flag is set by moving on")
        self.explain_wrong("q2")
        self.assertEqual(self.s.skip("L1", "q2"), "q3", "and the chain goes on")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q3"])

    def test_moving_on_after_a_similar_question_opens_what_the_original_chained_to(self):
        self.write(self.CHAIN)
        self.s.open_questions("L1", ["q1"])
        self.explain_wrong("q1")
        self.assertEqual(self.s.similar("L1", "q1")["id"], "q1b")
        self.explain_wrong("q1b")
        self.assertEqual(self.s.skip("L1", "q1b"), "q2")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q2"])
        self.assertNotIn("done:q1", self.s.flags("L1"))

    def test_moving_on_from_a_question_that_asks_nothing_next_just_closes_the_card(self):
        self.write(self.CHAIN)
        self.s.open_questions("L1", ["q3"])
        self.s.answer("L1", "q3", "zzz")
        self.s.answer("L1", "q3", "zzz")
        self.s.answer("L1", "q3", "zzz")
        self.s.explain("L1", "q3")
        self.assertIsNone(self.s.skip("L1", "q3"))
        self.assertEqual(self.s.cards("L1"), [])

    MIDDLE = {
        "questions": {
            "q1": {**TEXT, "by": "marlow", "accept": ["a"], "tries": 1, "set": ["done:q1"], "working": "It is a.",
                   "then": [{"text": "Now the ninth.", "speaker": "Mr. Marlow", "ask": "q9"}]},
            "q2": {**TEXT, "by": "marlow", "accept": ["b"], "tries": 1, "set": ["done:q2"], "working": "It is b.",
                   "then": [{"ask": ["q8", "q9"]}]},
            "q8": {**TEXT, "by": "marlow", "accept": ["h"], "set": ["done:q8"]},
            "q9": {**TEXT, "by": "marlow", "accept": ["i"], "set": ["done:q9"]}},
        "acts": {}}

    def pass_and_play(self, qid, given):
        """What lessons.py does for an answer: mark it, then open what the then beats ask."""
        marked = self.s.answer("L1", qid, given)
        for beat in marked.then:
            self.s.open_questions("L1", self.s.lessonquestions.split(beat, self.s.script().get("questions"))[1])
        return marked

    def test_moving_on_in_the_middle_of_a_set_keeps_what_the_question_chained_to_until_the_set_ends(self):
        self.write(self.MIDDLE)
        self.s.open_questions("L1", ["q1", "q2"])
        self.explain_wrong("q1")
        self.assertEqual(self.s.skip("L1", "q1"), "q2")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q2"], "the chained question waits for the end of the set")
        self.pass_and_play("q2", "b")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q9"], "q9 from q1's chain, then q2's own beat adds q8 behind it")
        self.assertEqual(self.s.cards("L1")[0]["position"], 1)
        self.s.answer("L1", "q9", "i")
        self.s.close("L1", "q9")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q8"], "q9 is not opened a second time")

    def test_moving_on_from_the_last_of_a_set_opens_the_chains_of_each_moved_on_question_in_order_once(self):
        self.write(self.MIDDLE)
        self.s.open_questions("L1", ["q1", "q2"])
        self.explain_wrong("q1")
        self.s.skip("L1", "q1")
        self.explain_wrong("q2")
        self.assertEqual(self.s.skip("L1", "q2"), "q9")
        self.assertEqual([(c["id"], c["of"]) for c in self.s.cards("L1")], [("q9", 2)], "q9 once, then q8, as one set")
        self.assertEqual(self.s.answer("L1", "q9", "i").reply["next"], "q8")

    def test_a_chained_question_already_passed_is_not_opened_again_when_the_set_ends(self):
        self.write(self.MIDDLE)
        self.s.open_questions("L1", ["q9"])
        self.s.answer("L1", "q9", "i")
        self.s.close("L1", "q9")
        self.s.open_questions("L1", ["q1", "q2"])
        self.explain_wrong("q1")
        self.s.skip("L1", "q1")
        self.pass_and_play("q2", "b")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q8"])

    def test_closing_the_last_card_of_a_set_opens_the_chains_kept_from_moved_on_questions(self):
        self.write(self.MIDDLE)
        self.s.open_questions("L1", ["q1", "q2"])
        self.explain_wrong("q1")
        self.s.skip("L1", "q1")
        self.explain_wrong("q2")
        self.s.close("L1", "q2")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["q9"])

    def test_a_set_whose_questions_are_consecutive_quest_steps_is_asked_whole(self):
        quest = {"id": "c", "title": "C", "given": "start", "steps": [{"flag": "c:q1"}, {"flag": "c:q2"}, {"flag": "c:q3"}]}
        self.write({"questions": {"q1": {**TEXT, "accept": ["a"], "set": ["c:q1"]}, "q2": {**TEXT, "accept": ["b"], "set": ["c:q2"]},
                                  "q3": {**TEXT, "accept": ["c"], "set": ["c:q3"]}}, "quests": [quest]})
        self.s.set_flag("L1", "start")
        self.assertTrue(self.s.open_questions("L1", ["q1", "q2", "q3"]))
        self.assertEqual([(c["id"], c["of"]) for c in self.s.cards("L1")], [("q1", 3)])
        self.assertEqual(self.s.answer("L1", "q1", "a").reply["next"], "q2")
        self.assertEqual(self.s.answer("L1", "q2", "b").reply["next"], "q3")
        self.assertTrue({"c:q1", "c:q2", "c:q3"} - self.s.flags("L1") == {"c:q3"})

    def test_a_later_question_still_out_of_order_when_its_turn_comes_is_skipped_with_a_log_line(self):
        quest = {"id": "c", "title": "C", "given": "start", "steps": [{"flag": "c:q1"}, {"flag": "c:mid"}, {"flag": "c:q3"}]}
        self.write({"questions": {"q1": {**TEXT, "accept": ["a"], "set": ["c:q1"]}, "q2": {**TEXT, "accept": ["b"], "set": ["c:q3"]},
                                  "q3": {**TEXT, "accept": ["c"], "set": []}}, "quests": [quest]})
        self.s.set_flag("L1", "start")
        self.s.open_questions("L1", ["q1", "q2", "q3"])
        with self.assertLogs("vessel-writer.lessonscript", "WARNING") as logged:
            self.assertEqual(self.s.answer("L1", "q1", "a").reply["next"], "q3")
        self.assertIn("'q2' is skipped", logged.output[0])

    def test_the_first_of_a_set_that_is_out_of_order_is_dropped_and_the_next_opens(self):
        quest = {"id": "c", "title": "C", "given": "start", "steps": [{"flag": "c:q1"}, {"flag": "c:q2"}]}
        self.write({"questions": {"q1": {**TEXT, "accept": ["a"], "set": ["c:q2"]}, "q2": {**TEXT, "accept": ["b"], "set": []}}, "quests": [quest]})
        self.s.set_flag("L1", "start")
        with self.assertLogs("vessel-writer.lessonscript", "WARNING"):
            self.assertTrue(self.s.open_questions("L1", ["q1", "q2"]))
        self.assertEqual([(c["id"], c["of"]) for c in self.s.cards("L1")], [("q2", 1)])

    def test_a_question_that_goes_away_while_open_does_not_block_its_place(self):
        self.s.open_questions("L1", ["budget"])
        broken = {k: v for k, v in self.SCRIPT["questions"]["budget"].items() if k != "answer"}
        self.write({**self.SCRIPT, "questions": {**self.SCRIPT["questions"], "budget": broken}})
        with self.assertLogs(level="WARNING"):
            self.assertEqual(self.s.cards("L1"), [], "its card is gone, not left standing")
        self.assertTrue(self.s.open_questions("L1", ["budget2"]))
        card, = self.s.cards("L1")
        self.assertEqual(card["id"], "budget2")
        self.assertTrue(self.s.answer("L1", "budget2", "30").reply["correct"])

    def test_a_script_that_cannot_be_read_does_not_close_the_open_cards(self):
        self.s.open_questions("L1", ["budget", "budget2"])
        path = Path(os.environ["LESSON_SCRIPT"])
        path.write_text("")
        self.load()                                  # a fresh start with no good copy to fall back on
        with self.assertLogs(level="WARNING"):
            self.assertEqual(self.s.cards("L1"), [], "nothing can be shown while the script cannot be read")
        with self.assertRaises(self.s.lessonquestions.Refused):
            self.s.answer("L1", "budget", "12")
        path.unlink()
        self.load()
        self.assertEqual(self.s.cards("L1"), [])
        self.write(self.SCRIPT)
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["budget"], "the question is still open when the script is back")
        self.assertTrue(self.s.answer("L1", "budget", "12").reply["correct"])

    def test_a_script_that_loads_with_no_questions_closes_the_cards_of_the_ones_it_dropped(self):
        self.s.open_questions("L1", ["budget"])
        self.write({"questions": {}})
        self.assertEqual(self.s.cards("L1"), [])
        self.write(self.SCRIPT)
        self.assertEqual(self.s.cards("L1"), [], "a script that really lost the question closed its card")

    def test_a_waiting_question_takes_the_place_of_one_that_went_away(self):
        self.s.open_questions("L1", ["budget"])
        self.s.open_questions("L1", ["budget2"])
        self.write({**self.SCRIPT, "questions": {k: v for k, v in self.SCRIPT["questions"].items() if k != "budget"}})
        with self.assertRaises(self.s.lessonquestions.Refused) as caught:
            self.s.answer("L1", "budget", "12")
        self.assertEqual(caught.exception.status, 404)
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["budget2"])
        self.assertTrue(self.s.answer("L1", "budget2", "30").reply["correct"])

    def test_a_wrong_answer_in_a_form_the_question_cannot_take_costs_no_try(self):
        self.s.open_questions("L1", ["budget"])
        with self.assertRaises(self.s.lessonquestions.Refused):
            self.s.answer("L1", "budget", "lots")
        self.assertEqual(self.s.cards("L1")[0]["tries_used"], 0)

    def test_hints_come_one_at_a_time_cost_nothing_and_stop_when_they_run_out(self):
        self.s.open_questions("L1", ["budget"])
        card = self.s.hint("L1", "budget")
        self.assertEqual((card["hints"], card["hints_more"], card["tries_used"]), (NUMBER["hints"][:1], True, 0))
        card = self.s.hint("L1", "budget")
        self.assertEqual((card["hints"], card["hints_more"]), (NUMBER["hints"], False))
        with self.assertRaises(self.s.lessonquestions.Refused) as caught:
            self.s.hint("L1", "budget")
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.s.answer("L1", "budget", "12").event["hints_used"], 2)

    def test_a_set_goes_on_to_its_next_question_when_one_is_passed(self):
        self.s.open_questions("L1", ["tool", "where", "read"])
        self.assertEqual([(c["id"], c["position"], c["of"]) for c in self.s.cards("L1")], [("tool", 1, 3)])
        self.s.answer("L1", "tool", "cd")
        marked = self.s.answer("L1", "tool", "ls")
        self.assertEqual(marked.reply["next"], "where")
        self.assertEqual([(c["id"], c["position"], c["of"], c["tries_used"]) for c in self.s.cards("L1")], [("where", 2, 3, 0)])
        with self.assertRaises(self.s.lessonquestions.Refused):
            self.s.answer("L1", "tool", "ls")
        self.s.answer("L1", "where", "PWD")
        self.assertEqual(self.s.answer("L1", "read", ["cat", "ls"]).reply["next"], None)
        self.assertEqual(self.s.cards("L1")[0]["result"]["answer"], ["ls", "cat"])
        self.assertTrue({"checked:tool", "checked:where", "checked:read"} <= self.s.flags("L1"))

    def test_a_place_has_one_card_a_finished_one_is_replaced_and_an_unfinished_one_is_waited_behind(self):
        self.s.open_questions("L1", ["where"])
        self.s.open_questions("L1", ["tool"])
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["where"], "the new one waits behind the unanswered one")
        self.s.open_questions("L1", ["budget"])
        self.s.answer("L1", "where", "pwd")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["where", "budget"], "a finished card stays until it is put away")
        self.s.close("L1", "where")
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["tool", "budget"], "and the one waiting behind it shows")
        self.s.answer("L1", "tool", "ls")
        self.s.open_questions("L1", ["read"])
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["read", "budget"], "a finished card makes way for a new question")

    def test_a_person_and_the_story_each_have_their_own_card(self):
        self.s.open_questions("L1", ["budget"])
        self.s.open_questions("L1", ["where"])
        self.assertEqual([(c["by"], c["id"]) for c in self.s.cards("L1")], [(None, "where"), ("marlow", "budget")])

    def test_a_replaced_finished_card_makes_way_and_a_passed_question_is_not_asked_again(self):
        self.s.open_questions("L1", ["where"])
        self.s.answer("L1", "where", "pwd")
        self.assertFalse(self.s.open_questions("L1", ["where"]), "already passed")
        self.assertTrue(self.s.open_questions("L1", ["tool"]))
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["tool"])
        self.assertFalse(self.s.open_questions("L1", ["tool"]), "already open")

    def test_a_question_that_was_explained_and_put_away_can_be_asked_afresh(self):
        self.s.open_questions("L1", ["tool"])
        self.s.answer("L1", "tool", "rm")
        self.s.answer("L1", "tool", "cat")
        self.s.explain("L1", "tool")
        self.s.close("L1", "tool")
        self.assertTrue(self.s.open_questions("L1", ["tool"]))
        self.assertEqual((self.s.cards("L1")[0]["tries_used"], self.s.cards("L1")[0]["result"]), (0, None))

    def test_unopened_and_finished_questions_cannot_be_answered_or_helped(self):
        for call in (lambda: self.s.answer("L1", "tool", "ls"), lambda: self.s.hint("L1", "tool"), lambda: self.s.close("L1", "tool")):
            with self.assertRaises(self.s.lessonquestions.Refused) as caught:
                call()
            self.assertEqual(caught.exception.status, 404)
        self.s.open_questions("L1", ["tool"])
        with self.assertRaises(self.s.lessonquestions.Refused) as caught:
            self.s.close("L1", "tool")
        self.assertEqual(caught.exception.status, 409)

    def test_the_state_survives_a_reload_of_the_module(self):
        self.s.open_questions("L1", ["tool", "where"])
        self.s.answer("L1", "tool", "cd")
        before = self.s.cards("L1")
        self.load()
        self.assertEqual(self.s.cards("L1"), before)
        self.assertEqual(self.s.answer("L1", "tool", "ls").reply["next"], "where")
        self.load()
        self.assertEqual([c["id"] for c in self.s.cards("L1")], ["where"])
        self.assertEqual(self.s.cards("L2"), [], "another lesson has its own")

    def test_the_guard_covers_the_later_questions_of_a_set_in_progress(self):
        self.s.open_questions("L1", ["tool", "where", "read"])
        self.assertEqual(sorted(self.s.open_guard("L1")), sorted(["ls", "pwd", "print working directory", "ls", "cat"]))
        self.s.answer("L1", "tool", "ls")
        self.assertEqual(sorted(self.s.open_guard("L1")), sorted(["pwd", "print working directory", "ls", "cat"]))

    def test_a_question_whose_flags_would_come_before_their_turn_is_not_opened(self):
        script = {**self.SCRIPT, "quests": [{"id": "q", "title": "T", "given": "start", "steps": [{"flag": "s1"}, {"flag": "checked:tool"}]}]}
        self.write(script)
        with self.assertLogs(level="WARNING"):
            self.assertFalse(self.s.open_questions("L1", ["tool"]))

    def test_open_asks_are_what_the_open_questions_ask(self):
        self.assertEqual(self.s.open_asks("L1"), [])
        self.s.open_questions("L1", ["budget"])
        self.s.open_questions("L1", ["tool"])
        self.assertEqual(sorted(self.s.open_asks("L1")), sorted([NUMBER["ask"], CHOICE["ask"]]))
        self.s.answer("L1", "budget", "12")
        self.assertEqual(self.s.open_asks("L1"), [CHOICE["ask"]], "a resolved question is no longer open")
        self.assertEqual(self.s.open_asks("L2"), [])

    def test_open_answers_are_what_the_fast_model_may_not_say(self):
        for qid in ("budget", "where", "tool"):
            self.s.open_questions("L1", [qid])      # the story's second waits behind its first
        self.assertEqual(sorted(self.s.open_guard("L1")), sorted(["12", "pwd", "print working directory", "ls"]))
        self.s.answer("L1", "budget", "12")
        self.assertNotIn("12", self.s.open_guard("L1"), "a resolved question's answer is shown anyway")
        self.assertEqual(self.s.open_guard("L2"), [])
        self.assertEqual(self.s.lessonquestions.guard_terms(self.s.script()["_questions"]["tool"]), ["ls"])
        self.assertEqual(self.s.lessonquestions.guard_terms({"type": "number", "answer": 43.0}), ["43.0", "43"])


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class QuestionCardsHttpTest(unittest.TestCase):
    """The endpoints, the thread, the record and the fast model's guard, against a real server."""

    WORLD = {"name": "T", "player": {"x": 2, "y": 2},
             "rooms": [{"id": "hall", "name": "The hall", "x": 0, "y": 0, "w": 9, "h": 7, "tpl": "empty"}],
             "things": [{"id": "marlow", "kind": "npc", "x": 4, "y": 2, "name": "Mr. Marlow", "note": "the tutor"},
                        {"id": "kestrel", "kind": "npc", "x": 6, "y": 2, "name": "Ms. Kestrel", "note": "the porter"}]}
    MARLOW = staticmethod(lambda text, **more: {"text": text, "speaker": "Mr. Marlow", "style": "dialogue", **more})
    SCRIPT = {
        "questions": {"budget": {**NUMBER, "by": "marlow", "similar": ["budget2"],
                                   "then": [{"text": "Now the tools.", "speaker": "Mr. Marlow", "style": "dialogue", "ask": ["tool", "where"]}]},
                      "budget2": {**NUMBER, "by": "marlow", "answer": 30, "ask": "98% of 1,500 minutes?", "set": ["checked:budget2"], "working": "2% of 1,500 is 30."},
                      "tool": {**CHOICE, "by": "marlow"}, "where": {**TEXT, "by": "marlow"},
                      "story": {**TEXT, "accept": ["bash"], "set": ["checked:shell"]}},
        "quests": [{"id": "checks", "title": "Checks", "giver": "Mr. Marlow", "text": "Pass the budget check.",
                    "given": "talk:marlow", "needs": ["checked:budget"]}],
        "log": {"checked:budget": "You worked out the budget.", "checked:shell": "You named a shell."},
        "acts": {"talk:marlow": {"steps": [{"beats": [{"text": "Try this.", "speaker": "Mr. Marlow", "style": "dialogue", "ask": "budget"}]}],
                                 "repeat": [{"text": "Again?", "speaker": "Mr. Marlow", "style": "dialogue"}]}},
        "typed": [{"match": "^start$", "beats": [{"text": "A question for the room.", "ask": "story"}]}],
        "guard": ["lantern"],
    }

    @classmethod
    def setUpClass(cls):
        cls.inbox = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Inbox)
        threading.Thread(target=cls.inbox.serve_forever, daemon=True).start()
        cls.dir = Path(tempfile.mkdtemp())
        cls.world = cls.dir / "worlds" / "town"
        cls.world.mkdir(parents=True)
        cls.fake = cls.dir / "claude"
        cls.fake.write_text('#!/bin/sh\ncat >/dev/null\necho \'"The allowance is 12 minutes, near enough."\'\n')
        cls.fake.chmod(cls.fake.stat().st_mode | stat.S_IEXEC)
        cls.server = Server(env_extra={
            "LESSONS_PG_DSN": "", "LISTEN_INJECT_URL": f"http://127.0.0.1:{cls.inbox.server_port}/inject",
            "LESSON_SCRIPT": str(cls.world / "script.json"), "LESSON_WORLDS_DIR": str(cls.dir / "worlds"),
            "LESSON_SCRIPT_STATE": str(cls.dir / "state.json"), "LESSONS_CHARACTER": "Jean",
            "LESSON_FAST_REPLY": "1", "LESSON_FAST_CLAUDE": str(cls.fake), "LESSON_FAST_TIMEOUT_S": "5"})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.inbox.shutdown()
        shutil.rmtree(cls.dir, ignore_errors=True)

    def setUp(self):
        (self.world / "world.json").write_text(json.dumps(self.WORLD))
        (self.world / "script.json").write_text(json.dumps(self.SCRIPT))
        Path(self.dir / "state.json").unlink(missing_ok=True)
        status, body = self.call("POST", "/api/lessons/start", {"title": "Town"})
        self.assertEqual(status, 200, body)
        Inbox.got = []

    def call(self, method, path, body=None, headers=None):
        status, raw, _ = self.server.request(method, path, body, headers)
        return status, json.loads(raw)

    def talk(self, **body):
        time.sleep(0.45)                       # opens and lines are one at a time
        return self.call("POST", "/api/lessons/talk", body)

    def state(self):
        return self.call("GET", "/api/lessons/state")[1]

    def cards(self):
        return self.state()["questions"]

    def answer(self, qid, given, **more):
        time.sleep(0.55)                       # an answer is one at a time too
        return self.call("POST", "/api/lessons/answer", {"id": qid, "answer": given, **more})

    def test_opening_their_window_asks_the_question_and_the_state_carries_the_card_without_the_key(self):
        _, body = self.talk(to="marlow")
        self.assertTrue(body["scripted"])
        st = self.state()
        card, = st["questions"]
        self.assertEqual((card["id"], card["by"], card["type"], card["tries_used"]), ("budget", "marlow", "number", 0))
        text = json.dumps(st["questions"])
        for secret in ("2% of 600", '"answer"', "checked:budget"):
            self.assertNotIn(secret, text)
        self.assertEqual([ln["text"] for ln in st["threads"]["marlow"]], ["Try this."])
        self.assertIn("questions", [e["kind"] for e in st["events"]], "the page is told through an event, which a reconnect replays")

    def test_a_wrong_then_a_right_answer_leave_the_thread_the_record_and_the_quest(self):
        self.talk(to="marlow")
        status, body = self.answer("budget", "99")
        self.assertEqual(status, 200, body)
        self.assertEqual((body["correct"], body["tries_used"], body["can_explain"], body["result"], body["next"]), (False, 1, False, None, None))
        self.assertNotIn("12", json.dumps(body))
        status, body = self.answer("budget", "12 minutes")
        self.assertEqual((body["correct"], body["result"]["answer"], body["result"]["working"], body["next"]), (True, 12, "2% of 600 is 12.", None), "next is the next of its set; the then beats ask a set of their own")
        st = self.state()
        self.assertEqual([ln["text"] for ln in st["threads"]["marlow"] if ln["from"] == "you"], ["You answered: 99", "You answered: 12 minutes"])
        self.assertEqual([ln["text"] for ln in st["threads"]["marlow"] if ln["from"] == "them"],
                         ["Try this.", "Not yet.", "Correct.", "Now the tools."])
        answers = [e for e in st["events"] if e["kind"] == "answer"]
        self.assertEqual([(e["data"]["question"], e["data"]["answer"], e["data"]["correct"], e["data"]["tries_used"]) for e in answers],
                         [("budget", "99", False, 1), ("budget", "12 minutes", True, 1)])
        self.assertEqual(set(answers[0]["data"]), {"question", "answer", "correct", "tries_used", "hints_used", "seconds"})
        quests = next(p for p in st["panels"] if p["id"] == "logbook")
        self.assertEqual(quests["data"][0]["label"], "You worked out the budget.")

    def test_passing_plays_the_then_beats_whose_ask_opens_the_next_set_in_the_same_window(self):
        self.talk(to="marlow")
        self.answer("budget", "12")
        card, = self.cards()
        self.assertEqual((card["id"], card["position"], card["of"]), ("tool", 1, 2))
        self.assertEqual(self.answer("tool", "ls")[1]["next"], "where")
        self.assertEqual(self.answer("where", "pwd")[1]["next"], None)
        card, = self.cards()
        self.assertEqual((card["id"], card["result"]["correct"], card["result"]["answer"]), ("where", True, "pwd"))
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"id": "where", "close": True})[0], 200)
        self.assertEqual(self.cards(), [])

    def test_a_wrong_choice_adds_the_options_why_to_the_persons_line(self):
        self.talk(to="marlow")
        self.answer("budget", "12")
        _, body = self.answer("tool", "cd")
        self.assertEqual(body["why"], "cd changes folder; it does not list one.")
        self.assertEqual(self.state()["threads"]["marlow"][-1]["text"], "Not yet. cd changes folder; it does not list one.")

    def test_explain_after_enough_wrong_tries_resolves_it_unpassed_and_leaves_the_working_in_the_thread(self):
        self.talk(to="marlow")
        self.answer("budget", "1")
        self.assertEqual(self.call("POST", "/api/lessons/explain", {"id": "budget"})[0], 409, "not yet")
        self.assertTrue(self.answer("budget", "2")[1]["can_explain"])
        status, card = self.call("POST", "/api/lessons/explain", {"id": "budget"})
        self.assertEqual(status, 200, card)
        self.assertEqual((card["result"]["correct"], card["result"]["explained"], card["result"]["answer"], card["can_similar"]), (False, True, 12, True))
        st = self.state()
        self.assertNotIn("logbook", [p["id"] for p in st["panels"]], "no flag, no logbook line")
        self.assertEqual(st["threads"]["marlow"][-1]["text"], "2% of 600 is 12.")
        self.assertEqual(st["threads"]["marlow"][-1]["from"], "them")
        last = [e for e in st["events"] if e["kind"] == "answer"][-1]["data"]
        self.assertEqual((last["question"], last["explained"], last["correct"], last["tries_used"]), ("budget", True, False, 2))
        self.assertEqual(self.answer("budget", "12")[0], 409)
        self.assertEqual(self.cards()[0]["result"]["explained"], True)

    def test_a_similar_one_takes_the_place_and_passing_it_counts_for_the_original(self):
        self.talk(to="marlow")
        self.answer("budget", "1")
        self.answer("budget", "2")
        self.call("POST", "/api/lessons/explain", {"id": "budget"})
        status, card = self.call("POST", "/api/lessons/similar", {"id": "budget"})
        self.assertEqual((status, card["id"], card["by"], card["result"]), (200, "budget2", "marlow", None))
        self.assertEqual([c["id"] for c in self.cards()], ["budget2"])
        self.assertEqual(self.call("POST", "/api/lessons/similar", {"id": "budget2"})[0], 409, "not explained")
        self.assertTrue(self.answer("budget2", "30")[1]["correct"])
        logbook = next(p for p in self.state()["panels"] if p["id"] == "logbook")
        self.assertEqual(logbook["data"][0]["label"], "You worked out the budget.", "the original's flag was set")
        self.assertEqual([c["id"] for c in self.cards()], ["tool"], "and what the original opens next is opened")

    def test_move_on_closes_the_card_and_opens_the_next_of_the_set_without_flags(self):
        self.talk(to="marlow")
        self.answer("budget", "12")
        self.answer("tool", "cd")
        self.answer("tool", "rm")
        self.call("POST", "/api/lessons/explain", {"id": "tool"})
        status, body = self.call("POST", "/api/lessons/skip", {"id": "tool"})
        self.assertEqual((status, body), (200, {"ok": True, "next": "where"}))
        self.assertEqual([(c["id"], c["position"], c["of"]) for c in self.cards()], [("where", 2, 2)])
        self.assertEqual(self.call("POST", "/api/lessons/skip", {"id": "where"})[0], 409, "only an explained question")

    def test_hints_are_revealed_one_at_a_time_and_returned_with_the_card(self):
        self.talk(to="marlow")
        status, card = self.call("POST", "/api/lessons/hint", {"id": "budget"})
        self.assertEqual((status, card["hints"], card["hints_more"], card["tries_used"]), (200, NUMBER["hints"][:1], True, 0))
        _, card = self.call("POST", "/api/lessons/hint", {"id": "budget"})
        self.assertEqual((card["hints"], card["hints_more"]), (NUMBER["hints"], False))
        self.assertEqual(self.call("POST", "/api/lessons/hint", {"id": "budget"})[0], 409)
        self.assertEqual(self.cards()[0]["hints"], NUMBER["hints"])
        self.assertEqual(self.answer("budget", "12")[0], 200)
        self.assertEqual([e["data"]["hints_used"] for e in self.state()["events"] if e["kind"] == "answer"], [2])

    def test_a_question_without_a_person_sits_under_the_story_and_leaves_the_threads_alone(self):
        self.call("POST", "/api/lessons/input", {"text": "start"})
        card, = self.cards()
        self.assertEqual((card["id"], card["by"]), ("story", None))
        status, body = self.answer("story", " BASH ")
        self.assertEqual((status, body["correct"]), (200, True))
        st = self.state()
        self.assertEqual(st["threads"], {})
        logbook = next(p for p in st["panels"] if p["id"] == "logbook")
        self.assertEqual(logbook["data"][0]["label"], "You named a shell.")

    def test_what_cannot_be_answered_is_refused_with_the_right_status(self):
        self.talk(to="marlow")
        self.assertEqual(self.answer("nothing", "x")[0], 404)
        self.assertEqual(self.answer("tool", "ls")[0], 404, "waiting, not open")
        self.assertEqual(self.answer("budget", "lots")[0], 400)
        status, body = self.answer("budget", "1404/1440 = 97.5%")
        self.assertEqual((status, body["detail"]), (400, "Give just the number."))
        self.assertEqual(self.cards()[0]["tries_used"], 0, "and no try was counted")
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"id": "budget"})[0], 400)
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"answer": "12"})[0], 400)
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"id": "budget", "again": True})[0], 400, "there is no again")
        self.assertEqual(self.call("POST", "/api/lessons/similar", {"id": "budget"})[0], 409)
        self.assertEqual(self.call("POST", "/api/lessons/hint", {"id": "nothing"})[0], 404)

    def test_answers_come_one_at_a_time_and_the_second_in_a_rush_is_told_so(self):
        self.talk(to="marlow")
        self.assertEqual(self.answer("budget", "1")[0], 200)
        status, body = self.call("POST", "/api/lessons/answer", {"id": "budget", "answer": "2"})
        self.assertEqual((status, body["detail"]), (429, "one at a time, please"))
        self.assertEqual(self.cards()[0]["tries_used"], 1, "the rushed one was not marked")
        time.sleep(0.55)
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"id": "budget", "answer": "2"})[0], 200)

    def test_a_refused_answer_does_not_use_up_the_window_for_the_next_one(self):
        self.talk(to="marlow")
        time.sleep(0.55)
        status, body = self.call("POST", "/api/lessons/answer", {"id": "budget", "answer": "1404/1440 = 97.5%"})
        self.assertEqual((status, body["detail"]), (400, "Give just the number."))
        status, body = self.call("POST", "/api/lessons/answer", {"id": "budget", "answer": "12"})
        self.assertEqual((status, body["correct"]), (200, True), "marked, not 429")
        status, body = self.call("POST", "/api/lessons/answer", {"id": "tool", "answer": "ls"})
        self.assertEqual(status, 429, "the marked one did use the window")

    def test_only_the_players_browser_answers_not_the_assistants_bearer(self):
        self.talk(to="marlow")
        bearer = {"Authorization": "Bearer x"}
        self.assertEqual(self.call("POST", "/api/lessons/answer", {"id": "budget", "answer": "12"}, bearer)[0], 403)
        self.assertEqual(self.call("POST", "/api/lessons/hint", {"id": "budget"}, bearer)[0], 403)
        self.assertEqual(self.call("POST", "/api/lessons/explain", {"id": "budget"}, bearer)[0], 403)
        self.assertEqual(self.call("POST", "/api/lessons/similar", {"id": "budget"}, bearer)[0], 403)
        self.assertEqual(self.call("POST", "/api/lessons/skip", {"id": "budget"}, bearer)[0], 403)
        self.assertEqual(self.cards()[0]["tries_used"], 0)

    def test_the_card_survives_a_page_reload_and_the_hints_with_it(self):
        self.talk(to="marlow")
        self.call("POST", "/api/lessons/hint", {"id": "budget"})
        again = self.cards()
        self.assertEqual(again[0]["hints"], NUMBER["hints"][:1])
        self.assertEqual(again, self.cards())

    def told(self, wait=3.0):
        end = time.time() + wait
        while time.time() < end and not Inbox.got:
            time.sleep(0.05)
        return [m["text"] for m in Inbox.got]

    def thread(self):
        return [ln["text"] for ln in self.state()["threads"]["marlow"]]

    def wait_thread(self, text, wait=4.0):
        end = time.time() + wait
        while time.time() < end and text not in self.thread():
            time.sleep(0.05)

    def test_a_fast_reply_that_gives_away_an_open_answer_goes_to_the_assistant_instead(self):
        self.talk(to="marlow")
        self.talk(to="marlow", text="What is the allowance, roughly?")
        sent = self.told()
        self.assertTrue(sent and "to marlow" in sent[0], "the fast model's reply held the open answer, so the assistant got the line")
        self.assertIn("A question is open on their desk; do not state its answer: explain the method on other numbers.", sent[0])
        self.assertNotIn("The allowance is 12 minutes, near enough.", self.thread())

    def test_a_line_to_someone_else_is_handed_over_with_whose_question_is_open(self):
        self.talk(to="marlow")
        self.talk(to="kestrel", text="What is the allowance, roughly?")
        sent = self.told()
        self.assertTrue(sent and "to kestrel" in sent[0], "the open answer is guarded in every window")
        self.assertIn("A question from Mr. Marlow is open; do not state its answer: explain the method on other numbers.", sent[0])
        self.assertNotIn("on their desk", sent[0])

    def test_a_line_typed_in_the_story_pane_is_handed_over_with_the_open_question_noted(self):
        self.talk(to="marlow")
        Inbox.got = []
        self.call("POST", "/api/lessons/input", {"text": "what is the allowance?"})
        sent = self.told()
        self.assertTrue(sent and "world" in sent[0])
        self.assertIn("A question from Mr. Marlow is open; do not state its answer: explain the method on other numbers.", sent[0])
        self.answer("budget", "12")
        self.answer("tool", "ls")
        self.answer("where", "pwd")
        Inbox.got = []
        self.call("POST", "/api/lessons/input", {"text": "anything else here?"})
        self.assertNotIn("is open", " ".join(self.told()), "nothing is open now, so no note")

    def test_a_story_question_is_named_as_the_storys_in_a_note_to_someone_else(self):
        self.call("POST", "/api/lessons/input", {"text": "start"})
        Inbox.got = []
        self.call("POST", "/api/lessons/input", {"text": "what shell is it?"})
        self.assertIn("A question from the story is open; do not state its answer", " ".join(self.told()))

    def test_once_the_question_is_resolved_the_same_fast_reply_is_shown(self):
        self.talk(to="marlow")
        self.answer("budget", "12")
        self.answer("tool", "ls")
        self.answer("where", "pwd")
        Inbox.got = []
        self.talk(to="marlow", text="What is the allowance, roughly?")
        self.wait_thread('"The allowance is 12 minutes, near enough."')
        self.assertIn('"The allowance is 12 minutes, near enough."', self.thread())
        self.assertEqual(Inbox.got, [])


class Inbox(http.server.BaseHTTPRequestHandler):
    got: list = []

    def do_POST(self):
        Inbox.got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok":true}')

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    unittest.main()
