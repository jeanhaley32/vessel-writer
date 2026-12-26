"""A typed line while the pattern helper is down: the assistant answers it, and is not told to write it into the script.

    .venv/bin/python -m unittest discover -s tests
"""
import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

BACKEND = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND))

_scratch = Path(tempfile.mkdtemp())
try:
    from extensions import lessons
except ImportError:          # no fastapi on this interpreter
    lessons = None

RULE = {"match": "^hello$", "beats": [{"text": "hi"}], "repeat": True}


@unittest.skipIf(lessons is None, "needs the app's dependencies (run with .venv/bin/python)")
class MatcherDownTest(unittest.TestCase):
    def setUp(self):
        # set on the module, not in the environment: another test file may have imported it first
        for name, file in (("SCRIPT", "script.json"), ("STATE", "state.json")):
            patch = mock.patch.object(lessons.lessonscript, name, _scratch / file)
            patch.start()
            self.addCleanup(patch.stop)
        self.match = lessons.lessonmatch
        self.addCleanup(self.match._kill)
        self.addCleanup(setattr, self.match, "_retry_at", 0.0)
        self.write_script([RULE])

    def write_script(self, typed):
        path = lessons.lessonscript.SCRIPT
        self.assertTrue(str(path).startswith(tempfile.gettempdir()), f"{path} is not a scratch file")
        path.write_text(json.dumps({"typed": typed}))
        os.utime(path, ns=(time.time_ns(), time.time_ns() + 10**9))

    def typed(self, text):
        return asyncio.run(lessons._typed("s", text))

    def test_a_line_is_reported_unmatched_because_the_matcher_is_down_not_because_nothing_fits(self):
        self.match._retry_at = time.monotonic() + 60
        self.assertEqual(self.typed("hello"), (None, True))

    def test_with_the_helper_up_a_miss_is_a_plain_miss_and_a_hit_still_answers(self):
        self.assertEqual(self.typed("hello"), ([{"text": "hi"}], False))
        self.assertEqual(self.typed("something else"), (None, False))

    def test_a_script_with_no_typed_rules_never_needed_the_matcher(self):
        self.write_script([])
        self.match._retry_at = time.monotonic() + 60
        self.assertEqual(self.typed("hello"), (None, False))

    def test_the_back_off_ending_clears_the_flag(self):
        self.match._retry_at = time.monotonic() - 1
        self.assertFalse(self.match.helper_down())
        self.assertEqual(self.typed("something else"), (None, False))

    def test_the_assistant_is_not_told_to_write_the_line_down_while_the_matcher_is_down(self):
        down = lessons.MATCHER_DOWN
        self.assertIn("matcher is briefly unavailable", down)
        self.assertNotIn("lesson_person", down + lessons.talk_note("Mr. Pell", "pell", True))
        self.assertIn("Answer only as Mr. Pell", lessons.talk_note("Mr. Pell", "pell", True))
        self.assertIn("lesson_person", lessons.talk_note("Mr. Pell", "pell", False))
        self.assertIn("lesson_person", lessons.UNSCRIPTED)


if __name__ == "__main__":
    unittest.main()
