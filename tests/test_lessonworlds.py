"""Switching a lesson's world folder (lessonscript.use): the script and the map path follow the active folder.

    .venv/bin/python -m unittest tests.test_lessonworlds
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

root = Path(tempfile.mkdtemp())
for name in ("alpha", "beta"):
    (root / name).mkdir()
    (root / name / "script.json").write_text(json.dumps({"name": name}))
os.environ["LESSON_SCRIPT"] = str(root / "alpha" / "script.json")
os.environ["LESSON_SCRIPT_STATE"] = str(root / "state.json")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend" / "extensions"))
import lessonscript as S  # noqa: E402


class UseWorld(unittest.TestCase):
    def test_use_switches_and_returns(self):
        self.assertEqual(S.script()["name"], "alpha")
        S.use(root / "beta")
        self.assertEqual(S.script()["name"], "beta")
        self.assertEqual(S.SCRIPT.parent.name, "beta")
        S.use(None)
        self.assertEqual(S.script()["name"], "alpha")


if __name__ == "__main__":
    unittest.main()
