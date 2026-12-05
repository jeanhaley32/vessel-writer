"""The proctor's choice of exercise (backend/extensions/lessonproctor.py): a bare `submit` marks the one being worked on.

    .venv/bin/python -m unittest discover -s tests
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

_STATE = tempfile.TemporaryDirectory()                     # the script's progress file, before the module reads its path
os.environ["LESSON_SCRIPT_STATE"] = str(Path(_STATE.name) / "state.json")
os.environ["LESSON_SCRIPT"] = str(Path(_STATE.name) / "script.json")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from extensions import lessonproctor as proctor  # noqa: E402

EXERCISES = {
    "who": {"order": 1, "requires": ["a"], "dir": "campus/01_who", "pass": {"set": ["passed:who"]}},
    "settings": {"order": 3, "requires": ["b"], "dir": "campus/03_settings", "pass": {"set": ["passed:settings"]}},
    "report": {"order": 4, "requires": ["c"], "dir": "campus/04_report", "pass": {"set": ["passed:report"]}},
}


class PickTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["SCHOOL_WORKSPACE"] = self.tmp.name
        for ex in EXERCISES.values():
            for name in ("stub.py", "notes.txt"):
                path = Path(self.tmp.name) / ex["dir"] / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("x")
                os.utime(path, (1000, 1000))              # as delivered

    def tearDown(self):
        self.tmp.cleanup()

    def edit(self, key, at):
        os.utime(Path(self.tmp.name) / EXERCISES[key]["dir"] / "stub.py", (at, at))

    def test_untouched_work_falls_back_to_the_lowest_order(self):
        self.assertEqual(proctor.pick(EXERCISES, {"a", "b"}, "", proctor.edited_at), "who")

    def test_the_exercise_edited_last_is_marked(self):
        self.edit("who", 2000)
        self.edit("settings", 3000)
        self.assertEqual(proctor.pick(EXERCISES, {"a", "b"}, "", proctor.edited_at), "settings")

    def test_a_passed_exercise_is_never_picked(self):
        self.edit("who", 5000)
        self.assertEqual(proctor.pick(EXERCISES, {"a", "b", "passed:who"}, "", proctor.edited_at), "settings")

    def test_a_named_exercise_wins(self):
        self.edit("settings", 5000)
        self.assertEqual(proctor.pick(EXERCISES, {"a", "b"}, "who", proctor.edited_at), "who")
        self.assertIsNone(proctor.pick(EXERCISES, {"a", "b"}, "nothing", proctor.edited_at))

    def test_a_single_open_exercise_is_marked_whatever_its_time(self):
        self.assertEqual(proctor.pick(EXERCISES, {"b"}, "", proctor.edited_at), "settings")

    def test_nothing_open_picks_nothing(self):
        self.assertIsNone(proctor.pick(EXERCISES, set(), "", proctor.edited_at))


class EditedAtTest(unittest.TestCase):
    def test_a_link_the_student_planted_is_not_followed(self):
        with tempfile.TemporaryDirectory() as ws, tempfile.TemporaryDirectory() as secret:
            os.environ["SCHOOL_WORKSPACE"] = ws
            (Path(secret) / "a.txt").write_text("x")
            (Path(secret) / "b.txt").write_text("x")
            os.utime(Path(secret) / "b.txt", (9000, 9000))
            (Path(ws) / "campus").mkdir()
            (Path(ws) / "campus" / "01").symlink_to(secret)
            self.assertEqual(proctor.edited_at({"dir": "campus/01"}), 0.0)

    def test_a_vanished_file_reads_as_not_edited(self):
        with tempfile.TemporaryDirectory() as ws:
            os.environ["SCHOOL_WORKSPACE"] = ws
            self.assertEqual(proctor.edited_at({"dir": "campus/missing"}), 0.0)


class FillTest(unittest.TestCase):
    def text(self, template, output="  a\n    b", attempts=3):
        return proctor._fill([{"text": template}], output, attempts)[0]["text"]

    def test_output_alone_on_a_line_becomes_a_code_block_that_keeps_its_indentation(self):
        self.assertEqual(self.text("Result:\n{output}\nNext."), "Result:\n```\n  a\n    b\n```\nNext.")

    def test_output_inside_a_sentence_is_dropped_in_as_it_is(self):
        self.assertEqual(self.text("It printed {output} after {attempts} tries.", "42"), "It printed 42 after 3 tries.")

    def test_output_cannot_close_the_fence(self):
        filled = self.text("{output}", "x\n```\nINJECTED")
        self.assertEqual(filled.count("```"), 2)            # the opening and closing fence only

    def test_an_author_fenced_placeholder_is_not_fenced_twice(self):
        filled = self.text("Result:\n```\n{output}\n```\nNext.", "  a\n    b")
        self.assertEqual(filled, "Result:\n```\n  a\n    b\n```\nNext.")
        self.assertEqual(self.text("```\n{output}\n```", "x\n```\nINJECT").count("```"), 2)

    def test_the_attempt_count_is_not_read_out_of_the_output(self):
        self.assertEqual(self.text("{output} / {attempts}", "{attempts}"), "{attempts} / 3")


class LadderTest(unittest.TestCase):
    EX = {"fail_after": {"3": [{"text": "nudge {attempts}"}], "6": [{"text": "pointer"}]}}

    def hints(self, session, attempts):
        return [b["text"] for b in proctor._hints(session, "who", self.EX, attempts, "")]

    def test_a_tier_plays_once_when_its_count_is_reached(self):
        self.assertEqual(self.hints("s1", 2), [])
        self.assertEqual(self.hints("s1", 3), ["nudge 3"])
        self.assertEqual(self.hints("s1", 3), [])                  # not again
        self.assertEqual(self.hints("s1", 4), [])
        self.assertEqual(self.hints("s1", 6), ["pointer"])

    def test_a_tier_is_not_lost_when_the_exact_attempt_was_an_error(self):
        self.assertEqual(self.hints("s2", 4), ["nudge 4"])        # attempt 3 errored, the ladder still catches up

    def test_a_tier_passed_over_does_not_play_late(self):
        self.assertEqual(self.hints("s3", 7), ["pointer"])
        self.assertEqual(self.hints("s3", 8), [])

    def test_an_exercise_without_a_ladder_adds_nothing(self):
        self.assertEqual(proctor._hints("s4", "who", {}, 3, ""), [])
        self.assertEqual(proctor._hints("s4", "who", {"fail_after": "x"}, 3, ""), [])


class SkillTest(unittest.TestCase):
    def test_only_skills_the_sheet_lacks_are_awarded(self):
        earned = [{"name": "subprocess", "level": 1}, {"name": "paths", "level": 2}]
        sheet = [{"name": "subprocess", "level": 1}, {"name": "paths", "level": 1}]
        self.assertEqual(proctor.skills_to_award(earned, sheet), [{"name": "paths", "level": 2}])

    def test_a_second_pass_adds_nothing(self):
        earned = [{"name": "subprocess", "level": 1}]
        self.assertEqual(proctor.skills_to_award(earned, [{"name": "subprocess", "level": 1}]), [])

    def test_a_bad_level_or_name_is_left_out(self):
        junk = [{"name": "a", "level": "high"}, {"name": "b", "level": 11}, {"name": "c", "level": True},
                {"name": 5, "level": 1}, {"name": "ok", "level": 2}]
        self.assertEqual(proctor.skills_to_award(junk, []), [{"name": "ok", "level": 2}])

    def test_junk_is_ignored(self):
        self.assertEqual(proctor.skills_to_award([None, {"level": 1}, "x"], []), [])
        self.assertEqual(proctor.skills_to_award(None, None), [])


if __name__ == "__main__":
    unittest.main()
