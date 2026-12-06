"""Fast replies in a conversation window (backend/extensions/lessonfast.py): what is shown, what goes back to the assistant.

    .venv/bin/python -m unittest discover -s tests
"""
import asyncio
import importlib.util
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "backend"

WORLD = {"floors": [{"id": "g", "name": "Ground", "rooms": [{"id": "c101", "name": "Classroom 101", "x": 1, "y": 1, "w": 10, "h": 6, "desc": "Chalk dust."}],
                     "things": [{"id": "kessler", "kind": "npc", "name": "Professor Kessler", "note": "teaches arithmetic", "x": 3, "y": 2, "app": "f,bun,gry"},
                                {"id": "sign", "kind": "sign", "name": "A sign", "x": 2, "y": 2}]}]}


class FastReplyTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.log = Path(self.dir.name) / "fast.jsonl"

    def load(self, script: str):
        fake = Path(self.dir.name) / "claude"
        fake.write_text("#!/bin/sh\n" + script)
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        os.environ.update(LESSON_FAST_CLAUDE=str(fake), LESSON_FAST_LOG=str(self.log), LESSON_FAST_TIMEOUT_S="2")
        spec = importlib.util.spec_from_file_location("lessonfast", BACKEND / "extensions/lessonfast.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def ask(self, mod):
        return asyncio.run(mod.reply("Jean", "Mr. Pell", "voice: chatty", "notes", [{"who": "Jean", "text": "hello"}], "Where is Kessler?"))

    def test_a_good_reply_is_shown_and_recorded(self):
        mod = self.load('cat >/dev/null; echo \'"Classroom 101, at the Institute."\'\n')
        self.assertEqual(self.ask(mod), '"Classroom 101, at the Institute."')
        entry = json.loads(self.log.read_text().splitlines()[-1])
        self.assertTrue(entry["shown"])
        self.assertEqual(entry["said"], "Where is Kessler?")

    def test_the_model_is_given_the_question_as_data_and_no_tools(self):
        seen = Path(self.dir.name) / "seen"
        mod = self.load(f'echo "$@" > {seen}.args; cat > {seen}.in; echo \'"Yes."\'\n')
        self.ask(mod)
        args = Path(f"{seen}.args").read_text()
        self.assertIn("--tools  --strict-mcp-config", args)        # the empty tools list
        self.assertIn("The character is Mr. Pell.", args)
        self.assertIn('"Where is Kessler?"', Path(f"{seen}.in").read_text())

    def test_a_hand_back_a_failure_and_a_slow_answer_all_go_to_the_assistant(self):
        self.assertIsNone(self.ask(self.load("cat >/dev/null; echo ESCALATE\n")))
        self.assertIsNone(self.ask(self.load("cat >/dev/null; echo 'Not logged in'; exit 1\n")))
        self.assertIsNone(self.ask(self.load("cat >/dev/null; sleep 5; echo '\"late\"'\n")))
        self.assertIsNone(asyncio.run(self.load_missing().reply("Jean", "Pell", "", "", [], "hi")))

    def test_a_short_guard_term_is_matched_as_a_whole_token_and_a_longer_one_as_text(self):
        mod = self.load("")
        for reply in ('"You have 2 minutes."', '"Try 2."', '"It is 2, then."', '"(2)"'):
            self.assertIsNone(mod.acceptable(reply, ["2"]), reply)
        for reply in ('"That is 12 minutes."', '"About 2.5 minutes."', '"Version 1.2 is out."', '"Use route A2."', '"It took 20 s."'):
            self.assertEqual(mod.acceptable(reply, ["2"]), reply, reply)
        self.assertIsNone(mod.acceptable('"Run LS now."', ["ls"]))
        self.assertEqual(mod.acceptable('"The tools are fine."', ["ls"]), '"The tools are fine."')
        self.assertIsNone(mod.acceptable('"The answer is pwd."', ["pwd"]))
        self.assertEqual(mod.acceptable('"That gives 12x."', ["12"]), '"That gives 12x."', "two characters is still a whole token")
        self.assertIsNone(mod.acceptable('"That gives 125."', ["125"]), "three characters or more is plain text")
        self.assertIsNone(mod.acceptable('"It is 10x faster."', ["10x"]))

    def load_missing(self):
        mod = self.load("")
        mod.COMMAND = str(Path(self.dir.name) / "missing")
        return mod

    def test_what_may_not_be_shown(self):
        mod = self.load("")
        self.assertIsNone(mod.acceptable(""))
        self.assertIsNone(mod.acceptable("I cannot say. escalate"))
        self.assertIsNone(mod.acceptable("x" * 901))
        self.assertIsNone(mod.acceptable("[to: terminal] hello"))
        self.assertIsNone(mod.acceptable("As an AI I cannot"))
        self.assertEqual(mod.acceptable('*He points.* "West."'), 'He points. "West."')
        self.assertEqual(mod.acceptable('"Write int *p = &n; then *p is 42."'), '"Write int *p = &n; then *p is 42."')
        self.assertEqual(mod.acceptable('"The line 30 2 * * * runs it nightly."'), '"The line 30 2 * * * runs it nightly."')
        self.assertIsNone(mod.acceptable('"That is 43.2 minutes."', ["43.2", "forty-three"]))
        self.assertIsNone(mod.acceptable('"About Forty-Three of them."', ["43.2", "forty-three"]))
        self.assertEqual(mod.acceptable('"About seven minutes."', ["43.2", "", None]), '"About seven minutes."')
        self.assertEqual(mod.acceptable(' "West — along the High." '), '"West ,  along the High."')

    def test_world_notes_name_places_people_and_tasks(self):
        mod = self.load("")
        notes = mod.world_notes(WORLD, [{"id": "q", "title": "Sums", "text": "Sit down in Classroom 101."}])
        self.assertIn("Place: Classroom 101\n", notes)
        self.assertIn("Person: Professor Kessler (she), teaches arithmetic; in Classroom 101", notes)
        self.assertNotIn("A sign", notes)
        self.assertIn("Task (Sums): Sit down in Classroom 101.", notes)

    def test_written_answers_are_given_as_material(self):
        mod = self.load("")
        view = {"topics": [{"id": "a", "label": "Where is the library?", "say": "West along the High.",
                            "topics": [{"id": "b", "label": "When does it shut?", "say": "At six."}]}],
                "lines": [{"match": "well", "say": "Older than the town."}, {"match": "43", "say": "Correct.", "set": ["answered:nines"]}]}
        text = mod.written(view)
        self.assertIn('Asked "Where is the library?": West along the High.', text)
        self.assertIn('  Asked "When does it shut?": At six.', text)
        self.assertIn("Has said: Older than the town.", text)
        self.assertNotIn("Correct.", text)        # what marks an answer is not material
        self.assertIn("Answers already written", mod.system_prompt("Pell", "", "", text))
        self.assertNotIn("Answers already written", mod.system_prompt("Pell", "", ""))

    def test_it_is_off_unless_asked_for(self):
        mod = self.load("")
        os.environ.pop("LESSON_FAST_REPLY", None)
        self.assertFalse(mod.enabled())
        os.environ["LESSON_FAST_REPLY"] = "1"
        self.addCleanup(os.environ.pop, "LESSON_FAST_REPLY", None)
        self.assertTrue(mod.enabled())


if __name__ == "__main__":
    unittest.main()
