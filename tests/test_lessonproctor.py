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



if __name__ == "__main__":
    unittest.main()
