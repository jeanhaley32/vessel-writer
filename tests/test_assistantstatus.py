"""The assistant's model, effort and usage, and changing them through its terminal.

    .venv/bin/python -m unittest discover -s tests
"""
import asyncio
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
try:
    from fastapi import HTTPException
    from extensions import assistantstatus as status
except ImportError:
    status = None

RULE = "─" * 40


def pane(prompt="", notice="", above="❯ an earlier message\n"):
    return f"{above}{notice}\n{RULE}\n❯ {prompt}\n{RULE}\n  bypass permissions on\n"


@unittest.skipIf(status is None, "needs the app's dependencies (run with .venv/bin/python)")
class AssistantStatusTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        status._seen = (None, None, {})
        for patch in (mock.patch.dict("os.environ", {"ACTIVITY_ENABLED": "1"}), mock.patch.object(status, "TMUX", "relay"),
                      mock.patch.object(status, "USAGE_FILE", str(self.dir / "usage.json"))):
            patch.start()
            self.addCleanup(patch.stop)

    def transcript(self, *records):
        path = self.dir / "t.jsonl"
        path.write_text("\n".join(json.dumps(r) for r in records) + "\n")
        with mock.patch.object(status.transcript, "active_transcript", lambda: str(path)):
            return status.running()

    def test_the_last_answer_of_the_main_conversation_is_what_counts(self):
        def answer(model, **more):
            return {"type": "assistant", "effort": "high", "message": {"model": model, "content": []}, **more}
        self.assertEqual(self.transcript(answer("claude-opus-5-6"), answer("claude-sonnet-5-6", isSidechain=True), answer("<synthetic>"),
                                         {"type": "user", "message": {"content": '"model"'}}), {"model": "claude-opus-5-6", "effort": "high"})

    def test_usage_is_what_is_left_and_an_old_reading_is_not_shown(self):
        file = self.dir / "usage.json"
        file.write_text(json.dumps({"week": {"used": 12.4, "resets_at": "x"}, "at": time.time()}))
        self.assertEqual(status.usage(), {"week": {"left": 88, "resets_at": "x"}})
        file.write_text(json.dumps({"week": {"used": 12.4}, "at": time.time() - 7200}))
        self.assertEqual(status.usage(), {})

    def test_the_prompt_is_empty_typed_in_or_not_there(self):
        self.assertEqual(status.prompt_text(pane()), "")
        self.assertEqual(status.prompt_text(pane("half a tho")), "half a tho")
        self.assertIsNone(status.prompt_text("Do you want to proceed?\n❯ 1. Yes\n  2. No\n"))

    def change(self, body, *panes, role=None):
        typed, shown = [], list(panes)

        def tmux(*args):
            if args[0] == "send-keys":
                typed.append(args[-1])
                return ""
            return shown.pop(0) if len(shown) > 1 else shown[0]

        async def no_wait(_):
            return None
        request = SimpleNamespace(state=SimpleNamespace(role=role))
        with mock.patch.object(status, "_tmux", tmux), mock.patch.object(status.asyncio, "sleep", no_wait):
            try:
                return asyncio.run(status.change(request, body)), typed
            except HTTPException as e:
                return e.status_code, typed

    def test_a_choice_is_typed_and_the_terminals_answer_comes_back(self):
        said, typed = self.change({"effort": "high"}, pane(notice="  Set effort level to low"), pane(notice="  Set effort level to high (saved)"))
        self.assertEqual((said, typed), ({"said": "Set effort level to high (saved)"}, ["/effort high", "Enter"]))

    def test_nothing_is_typed_that_is_not_on_the_lists_or_over_something_else(self):
        for body in ({"model": "claude-opus-5-6\n!rm"}, {"model": "claude-made-up-9"}, {"effort": "huge"}, {"cmd": "x"}, {}, {"model": "claude-opus-5-6", "effort": "low"}, {"effort": ["low"]}):
            self.assertEqual(self.change(body, pane()), (400, []), body)
        self.assertEqual(self.change({"effort": "low"}, pane("draft")), (409, []))
        self.assertEqual(self.change({"effort": "low"}, pane(), role="guest"), (403, []))

    def test_the_list_is_every_model_in_the_file_newest_first(self):
        file, all_ = self.dir / "models.json", list(status.EFFORTS)
        file.write_text(json.dumps({"models": [
            {"id": "claude-opus-5-6", "name": "Claude Opus 5.6", "created": "2026-12-21", "efforts": all_},
            {"id": "claude-opus-5-5", "name": "Claude Opus 5.5", "created": "2026-09-21", "efforts": all_},
            {"id": "claude-nova-6", "name": "Claude Nova 6", "created": "2027-02-01", "efforts": ["low", "high"]},
            {"id": "claude-haiku-4-5", "name": "Claude Haiku 4.5", "created": "2025-10-15", "efforts": []},
            {"id": "claude-x; rm -rf", "created": "2027-03-01", "efforts": all_}, "junk"]}))
        with mock.patch.object(status, "MODELS_FILE", str(file)), mock.patch.object(status, "running", lambda: {"model": "claude-opus-5-5"}):
            listed = status.models()
            self.assertEqual([m["id"] for m in listed], ["claude-nova-6", "claude-opus-5-6", "claude-opus-5-5", "claude-haiku-4-5"])
            self.assertEqual(listed[0]["efforts"], ["low", "high"])
            self.assertEqual(self.change({"model": "claude-nova-6"}, pane(), pane(notice="  Set model to Nova 6"))[1], ["/model claude-nova-6", "Enter"])
            self.assertEqual(listed[-1]["efforts"], [])
        with mock.patch.object(status, "MODELS_FILE", str(self.dir / "missing.json")):
            self.assertEqual([m["id"] for m in status.models()], [m["id"] for m in status.FALLBACK])
            with mock.patch.object(status, "running", lambda: {"model": "claude-old-3"}):
                self.assertEqual(status.models()[-1], {"id": "claude-old-3", "name": "", "efforts": list(status.EFFORTS)})   # a way back

    def stop(self, shown, role=None):
        typed = []

        def tmux(*args):
            return typed.append(args[-1]) or "" if args[0] == "send-keys" else shown
        with mock.patch.object(status, "_tmux", tmux):
            try:
                return asyncio.run(status.stop(SimpleNamespace(state=SimpleNamespace(role=role))))["stopped"], typed
            except HTTPException as e:
                return e.status_code, typed

    def test_escape_is_sent_only_while_a_turn_runs_and_once_for_a_press(self):
        status._stopped_at = -60.0
        working = pane().replace("permissions on", "permissions on · 1 shell · esc to interrupt")
        self.assertEqual(self.stop(pane(above="it says esc to interrupt\n")), (False, []))
        self.assertEqual(self.stop("Do you want to proceed?\n❯ 1. Yes\n  2. No\n"), (False, []))
        for role in ("guest", "student"):
            self.assertEqual(self.stop(working, role), (403, []))
        self.assertEqual(self.stop(working), (True, ["Escape"]))
        self.assertEqual(self.stop(working), (False, []))
        status._stopped_at -= 60
        was = status.personas.current.set({"name": "Juno"})
        self.addCleanup(status.personas.current.reset, was)
        self.assertEqual(self.stop(working), (403, []))

    def test_no_answer_is_said_to_be_no_answer(self):
        self.assertEqual(self.change({"model": "claude-sonnet-5-6"}, pane(), "Switch model?\n❯ 1. Yes\n")[0], 504)

    def test_a_session_on_its_own_tmux_server_is_reached_there(self):
        done = SimpleNamespace(returncode=0, stdout="x")
        for socket, want in (("", ["tmux", "kill"]), ("work", ["tmux", "-L", "work", "kill"])):
            with mock.patch.object(status, "TMUX_SOCKET", socket), mock.patch.object(status.subprocess, "run", return_value=done) as run:
                status._tmux("kill")
            self.assertEqual(run.call_args.args[0], want)

    def test_the_status_line_tool_keeps_a_file_the_bar_can_read(self):
        tool = Path(__file__).resolve().parent.parent / "tools" / "statusline_usage.py"
        file = self.dir / "usage.json"

        def line(given):
            return subprocess.run([sys.executable, str(tool), str(file)], input=given, capture_output=True, text=True, check=True).stdout
        self.assertEqual(line(json.dumps({"rate_limits": {"five_hour": {"used_percentage": 23.5, "resets_at": 1738425600}, "seven_day": {"used_percentage": 41}}})),
                         "session 76% left, week 59% left\n")
        self.assertEqual(status.usage(), {"session": {"left": 76, "resets_at": "2025-02-01T16:00:00+00:00"}, "week": {"left": 59, "resets_at": None}})
        kept = file.read_text()
        for nothing in ("{}", "not json", '{"rate_limits": {"five_hour": {}}}', '{"context_window": {"used_percentage": null}}'):
            line(nothing)
            self.assertEqual(file.read_text(), kept, nothing)
        self.assertEqual(status.context(), {})
        self.assertEqual(line('{"context_window": {"used_percentage": 8, "remaining_percentage": 92}}'), "context 92% left\n")
        self.assertEqual((status.context(), status.usage()["week"]["left"]), ({"left": 92}, 59))        # the plan's figures stay
        line('{"context_window": {"used_percentage": null}}')
        self.assertEqual((status.context(), status.usage()["week"]["left"]), ({}, 59))                  # not known is not none left
        file.unlink()
        line('{"context_window": {"used_percentage": 100}}')
        self.assertEqual((status.context(), status.usage()), ({"left": 0}, {}))                         # a login without a plan


if __name__ == "__main__":
    unittest.main()
