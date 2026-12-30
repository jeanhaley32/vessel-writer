"""Tickets (/api/tickets): the beads tracker, against a real server process.

Three kinds of check. The gate: off by default and then no route exists, owner only
when on (a guest instance's own tickets are in test_guest_tickets.py). How bd is called:
a stand-in `bd` records every argument list and can be told to be slow, huge or broken. And the real thing: a throwaway beads project and the real
`bd`, so the page's edits are checked against what the CLI itself reads back.

    .venv/bin/python -m unittest discover -s tests -p 'test_tickets.py'
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace

from test_auth import TOKEN, Server, auth, with_cookies

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

# A stand-in for bd. It logs each call (argv and stdin) next to itself and does what the file "mode" there says.
FAKE_BD = '''#!{python}
import json, os, sys, time
here = os.path.dirname(os.path.abspath(__file__))
mode = open(os.path.join(here, "mode")).read().strip() if os.path.exists(os.path.join(here, "mode")) else "ok"
stdin = "" if sys.stdin.isatty() else sys.stdin.read()
start = time.time()
with open(os.path.join(here, "calls.jsonl"), "a") as log:
    log.write(json.dumps({{"argv": sys.argv[1:], "stdin": stdin, "cwd": os.getcwd(),
                          "env": sorted(os.environ), "beads_dir": os.environ.get("BEADS_DIR"), "start": start,
                          "vars": {{k: os.environ.get(k) for k in ("HOME", "USER", "LOGNAME", "BEADS_ACTOR", "BD_ACTOR", "GIT_CONFIG_GLOBAL",
                                                                  "GIT_CONFIG_NOSYSTEM", "XDG_CONFIG_HOME", "XDG_DATA_HOME")}},
                          "home_config": (open(os.path.join(os.environ["HOME"], ".config", "bd", "config.yaml")).read()
                                          if os.path.exists(os.path.join(os.environ.get("HOME", "/"), ".config", "bd", "config.yaml")) else None)}}) + "\\n")
beads = os.environ.get("BEADS_DIR")
if sys.argv[1] in ("create", "update", "close", "reopen", "note", "comment") and beads and os.path.isdir(beads):
    with open(os.path.join(beads, "journal"), "ab") as journal:     # what a real write adds to bd's database
        journal.write(b"j" * 20000)
if mode == "sleep":
    time.sleep(30)
if mode == "slow":
    time.sleep(0.4)
if mode == "huge":
    sys.stdout.write("x" * (17 * 1024 * 1024))
    sys.exit(0)
if mode.startswith("fail:"):
    sys.stderr.write(mode[5:] + "\\n")
    sys.exit(1)
if mode == "notjson":
    print("hello")
    sys.exit(0)
issue = {{"id": "tk-abc", "title": "First", "description": "d", "notes": "n", "status": "open", "priority": 2,
         "issue_type": "task", "labels": ["goal:lab"], "created_at": "2026-12-01T10:00:00Z",
         "updated_at": "2026-12-01T11:00:00Z", "dependency_count": 0, "dependent_count": 0, "comment_count": 0}}
cmd = sys.argv[1]
if cmd == "list" and mode == "mixed":
    print(json.dumps([issue, dict(issue, id="tk-old", status="closed", assignee="rodin")]))
elif cmd == "list":
    print(json.dumps([issue] * (int(os.environ.get("FAKE_N", "1")))))
elif cmd == "create":
    print(json.dumps({{"id": "tk-abc"}}))
elif cmd == "show":
    shown = dict(issue, comments=[{{"id": "c1", "author": "a", "text": "hi", "created_at": "2026-12-01T10:30:00Z"}}],
                 dependencies=[{{"id": "tk-dep", "title": "Needed", "status": "open", "priority": 1, "issue_type": "task",
                                "dependency_type": "blocks", "description": "must not leak"}}], dependents=[])
    if mode == "closed":
        shown["status"] = "closed"
    print(json.dumps([dict(shown, id=sys.argv[2])] if sys.argv[2] in ("tk-abc", "FY-1gs", "My_Proj-sub.2") else []))
else:
    print("[]")
'''


def fake_bd(directory: str) -> str:
    script = Path(directory) / "bd"
    script.write_text(FAKE_BD.format(python=sys.executable))
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script)


def quiet_home(home) -> dict:
    """A home for a real bd to use in a test, with its anonymous usage metrics off, so a test run sends nothing anywhere
    (bd with no config of its own turns them on and reports every command). Returns the environment that points bd at it."""
    home = Path(home)
    (home / ".config" / "bd").mkdir(parents=True, exist_ok=True)
    (home / ".config" / "bd" / "config.yaml").write_text("metrics:\n    disabled: true\n")
    return {"HOME": str(home), "XDG_CONFIG_HOME": str(home / ".config"), "XDG_DATA_HOME": str(home / ".local" / "share")}


def calls(directory: str) -> list:
    path = Path(directory) / "calls.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def set_mode(directory: str, mode: str):
    (Path(directory) / "mode").write_text(mode)


class FakeBdCase(unittest.TestCase):
    """A server with tickets on and the stand-in bd, with no token: everyone who reaches it is the owner."""
    env = {}

    @classmethod
    def setUpClass(cls):
        cls.bin = tempfile.mkdtemp()
        cls.project = tempfile.mkdtemp()
        cls.server = Server(env_extra={"WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": cls.project,
                                       "WRITER_BD": fake_bd(cls.bin), **cls.env})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        shutil.rmtree(cls.bin, ignore_errors=True)
        shutil.rmtree(cls.project, ignore_errors=True)

    def setUp(self):
        set_mode(self.bin, "ok")
        shutil.rmtree(Path(self.bin) / "calls.jsonl", ignore_errors=True)
        (Path(self.bin) / "calls.jsonl").unlink(missing_ok=True)

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, raw


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GateTest(unittest.TestCase):
    ROUTES = (("GET", "/api/tickets"), ("GET", "/api/tickets/tk-abc"), ("POST", "/api/tickets"),
              ("PATCH", "/api/tickets/tk-abc"), ("POST", "/api/tickets/tk-abc/close"),
              ("POST", "/api/tickets/tk-abc/reopen"), ("POST", "/api/tickets/tk-abc/note"),
              ("POST", "/api/tickets/tk-abc/comment"))

    def setUp(self):
        self.bin = tempfile.mkdtemp()
        self.project = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.bin, True)
        self.addCleanup(shutil.rmtree, self.project, True)
        self.env = {"WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": self.project, "WRITER_BD": fake_bd(self.bin)}

    def server(self, token=None, signed_in=False, **extra):
        server = Server(token=token, signed_in=signed_in, env_extra={**self.env, **extra})
        self.addCleanup(server.stop)
        return server

    def test_off_by_default_there_are_no_routes_and_the_page_does_not_know_them(self):
        server = Server()
        self.addCleanup(server.stop)
        for method, path in self.ROUTES:
            self.assertEqual(server.request(method, path, {} if method != "GET" else None)[0], 404, (method, path))
        config = json.loads(server.request("GET", "/")[1].split("window.vesselConfig = ")[1].split(";</script>")[0])
        self.assertNotIn("tickets", config)
        self.assertEqual(calls(self.bin), [])

    def test_the_flag_has_to_be_exactly_one(self):
        for value in ("0", "true", "yes", ""):
            server = Server(env_extra={**self.env, "WRITER_TICKETS": value})
            try:
                self.assertEqual(server.request("GET", "/api/tickets")[0], 404, value)
            finally:
                server.stop()

    def test_on_the_page_says_so_and_the_owner_is_served(self):
        server = self.server()
        page = server.request("GET", "/")[1]
        config = json.loads(page.split("window.vesselConfig = ")[1].split(";</script>")[0])
        self.assertIs(config["tickets"], True)
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)

    def test_a_guest_instance_has_no_tickets_without_a_directory_of_its_own(self):
        server = self.server(signed_in=True, WRITER_GUEST="1")
        for method, path in self.ROUTES:
            self.assertEqual(server.request(method, path, {} if method != "GET" else None)[0], 404, (method, path))
        config = json.loads(server.request("GET", "/")[1].split("window.vesselConfig = ")[1].split(";</script>")[0])
        self.assertNotIn("tickets", config)
        self.assertEqual(calls(self.bin), [])

    def test_with_a_token_nobody_gets_in_unsigned_and_only_the_owners_browser_does(self):
        server = self.server(token=TOKEN)
        for method, path in self.ROUTES:
            self.assertEqual(server.request(method, path, {} if method != "GET" else None)[0], 401, (method, path))
        opener = with_cookies()
        self.assertEqual(server.request("POST", "/api/login", {"token": TOKEN}, opener=opener)[0], 200)
        self.assertEqual(server.request("GET", "/api/tickets", opener=opener)[0], 200)
        self.assertEqual(server.request("GET", "/api/tickets/tk-abc", opener=opener)[0], 200)

    def test_the_assistants_token_is_refused_on_every_route(self):
        server = self.server(token=TOKEN)
        bearer = {"Authorization": f"Bearer {TOKEN}"}
        for method, path in self.ROUTES:
            status, body, _ = server.request(method, path, {"text": "x", "title": "x"} if method != "GET" else None, headers=bearer)
            self.assertEqual(status, 403, (method, path))
            self.assertEqual(json.loads(body)["detail"], "tickets are for the owner only")
        self.assertEqual(calls(self.bin), [], "a refused request must not have run bd")

    def test_only_the_owner_role_passes_the_gate(self):
        from extensions import tickets
        from fastapi import HTTPException

        def who(role):
            return SimpleNamespace(state=SimpleNamespace(**({"role": role} if role else {})))
        tickets.require_owner(who("owner"))
        for role in ("assistant", "peer", "guest", "student", "", None, "OWNER"):
            with self.assertRaises(HTTPException) as caught:
                tickets.require_owner(who(role))
            self.assertEqual(caught.exception.status_code, 403, role)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class CallingBdTest(FakeBdCase):
    env = {"TICKETS_BD_TIMEOUT_S": "2"}

    def test_the_list_is_slim_and_asks_bd_for_everything_as_json(self):
        status, body = self.call("GET", "/api/tickets")
        self.assertEqual(status, 200)
        self.assertFalse(body["truncated"])
        row = body["tickets"][0]
        self.assertEqual((row["id"], row["status"], row["priority"], row["labels"]), ("tk-abc", "open", 2, ["goal:lab"]))
        self.assertNotIn("description", row)
        self.assertIn("d\nn", row["search"])
        made = calls(self.bin)
        self.assertEqual([c["argv"] for c in made], [["list", "--all", "-n", "0", "--json"]])
        self.assertEqual(os.path.realpath(made[0]["cwd"]), os.path.realpath(self.project))

    def test_a_summary_list_is_only_what_the_dock_shows(self):
        set_mode(self.bin, "mixed")
        status, body = self.call("GET", "/api/tickets?fields=summary")
        self.assertEqual(status, 200)
        self.assertEqual([t["id"] for t in body["tickets"]], ["tk-abc", "tk-old"])
        self.assertEqual(sorted(body["tickets"][1]), sorted(("id", "title", "status", "priority", "assignee", "updated_at")))
        self.assertEqual(body["tickets"][1]["assignee"], "rodin")
        self.assertFalse(body["truncated"])
        full = self.call("GET", "/api/tickets")[1]["tickets"][0]
        self.assertLess(len(json.dumps(body["tickets"][0])), len(json.dumps(full)))
        self.assertEqual([c["argv"] for c in calls(self.bin)][0], ["list", "--all", "-n", "0", "--json"])

    def test_a_count_is_only_how_many_are_open(self):
        set_mode(self.bin, "mixed")
        self.assertEqual(self.call("GET", "/api/tickets?fields=count"), (200, {"open": 1, "total": 2, "truncated": False}))

    def test_a_label_keeps_only_the_tickets_that_carry_it(self):
        set_mode(self.bin, "mixed")
        self.assertEqual(self.call("GET", "/api/tickets?fields=count&label=ws:none")[1]["total"], 0)
        have = self.call("GET", "/api/tickets")[1]["tickets"]
        for label in {l for t in have for l in t["labels"]}:
            self.assertEqual([t["id"] for t in self.call("GET", f"/api/tickets?label={label}")[1]["tickets"]], [t["id"] for t in have if label in t["labels"]])
        self.assertEqual(self.call("GET", "/api/tickets?label=--json")[0], 400)

    def test_an_unknown_fields_value_is_refused(self):
        for value in ("everything", "", "Summary"):
            with self.subTest(value=value):
                self.assertEqual(self.call("GET", f"/api/tickets?fields={value}")[0], 400)

    def test_bd_gets_a_small_environment_not_the_writers_settings(self):
        self.call("GET", "/api/tickets")
        names = set(calls(self.bin)[0]["env"])
        self.assertFalse({n for n in names if n.startswith(("WRITER_", "INGEST_"))}, names)
        self.assertNotIn("ACTIVITY_PROJECT_DIR", names)
        self.assertIn("PATH", names)

    def test_the_detail_carries_comments_and_dependencies_and_nothing_extra(self):
        status, body = self.call("GET", "/api/tickets/tk-abc")
        self.assertEqual(status, 200)
        self.assertEqual(body["comments"][0]["text"], "hi")
        self.assertEqual(body["dependencies"], [{"id": "tk-dep", "title": "Needed", "status": "open", "priority": 1,
                                                 "issue_type": "task", "dependency_type": "blocks"}])
        self.assertEqual(calls(self.bin)[0]["argv"], ["show", "tk-abc", "--json", "--include-comments", "--include-dependents"])

    def test_an_id_with_capitals_or_an_underscore_opens_and_closes_as_bd_issues_it(self):
        for ticket_id in ("FY-1gs", "My_Proj-sub.2"):
            status, body = self.call("GET", f"/api/tickets/{ticket_id}")
            self.assertEqual((status, body.get("id")), (200, ticket_id), body)
            self.assertEqual(self.call("POST", f"/api/tickets/{ticket_id}/close", {})[0], 200)
        shown = [c["argv"] for c in calls(self.bin)]
        self.assertIn(["close", "FY-1gs", "--json"], shown)
        self.assertIn(["close", "My_Proj-sub.2", "--json"], shown)

    def test_text_never_becomes_an_option_or_a_shell_word(self):
        title = "--priority=0; $(touch /tmp/pwned) `id` | -rf"
        status, body = self.call("POST", "/api/tickets", {"title": title, "description": "--force\n$(x)", "priority": 1,
                                                          "type": "bug", "labels": ["a", "goal:b"]})
        self.assertEqual(status, 200, body)
        create = calls(self.bin)[0]
        self.assertEqual(create["argv"], ["create", f"--title={title}", "--type=bug", "--json", "--priority=1",
                                          "--labels=a,goal:b", "--stdin"])
        self.assertEqual(create["stdin"], "--force\n$(x)")
        self.assertFalse(os.path.exists("/tmp/pwned"))
        self.assertEqual(calls(self.bin)[1]["argv"][:2], ["show", "tk-abc"], "the answer is read back from bd")

    def test_edits_become_one_update_and_answer_with_the_fresh_ticket(self):
        status, body = self.call("PATCH", "/api/tickets/tk-abc", {"status": "blocked", "priority": 0, "title": " New ",
                                                                  "add_labels": ["x"], "remove_labels": ["y"]})
        self.assertEqual(status, 200, body)
        update = [c["argv"] for c in calls(self.bin) if c["argv"][0] == "update"]
        self.assertEqual(update, [["update", "tk-abc", "--json", "--title=New", "--status=blocked", "--priority=0",
                                   "--add-label=x", "--remove-label=y"]])
        self.assertEqual(body["id"], "tk-abc")

    def test_close_reopen_note_and_comment(self):
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/close", {"reason": "shipped"})[0], 200)
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/close")[0], 200)
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/close", {"force": True})[0], 200)
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/reopen", {})[0], 200)
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/note", {"text": "- a note"})[0], 200)
        self.assertEqual(self.call("POST", "/api/tickets/tk-abc/comment", {"text": "--a comment"})[0], 200)
        made = [(c["argv"], c["stdin"]) for c in calls(self.bin) if c["argv"][0] != "show"]
        self.assertEqual(made, [(["close", "tk-abc", "--json", "--reason=shipped"], ""), (["close", "tk-abc", "--json"], ""),
                                (["close", "tk-abc", "--json", "--force"], ""),
                                (["reopen", "tk-abc", "--json"], ""), (["note", "tk-abc", "--stdin", "--json"], "- a note"),
                                (["comment", "tk-abc", "--stdin", "--json"], "--a comment")])

    def test_a_closed_ticket_is_reopened_not_given_a_status(self):
        set_mode(self.bin, "closed")
        status, body = self.call("PATCH", "/api/tickets/tk-abc", {"status": "open"})
        self.assertEqual((status, body["detail"]), (409, "this ticket is closed; reopen it first"))
        self.assertEqual(self.call("PATCH", "/api/tickets/tk-abc", {"priority": 1})[0], 200, "other edits still go through")

    def test_bad_input_is_refused_before_bd_is_run(self):
        long_text = "x" * 20001
        cases = [
            ("GET", "/api/tickets/-FY-1gs", None), ("GET", "/api/tickets/-rf", None), ("GET", "/api/tickets/FY-1gs;ls", None),
            ("GET", "/api/tickets/FY-1gs.x", None), ("GET", "/api/tickets/F%20Y-1gs", None), ("GET", "/api/tickets/9FY-1gs", None),
            ("GET", "/api/tickets/FY-1gs..2", None), ("GET", "/api/tickets/FY.1-1gs", None), ("GET", "/api/tickets/tk-abc;ls", None),
            ("GET", "/api/tickets/tk-abc..", None), ("GET", "/api/tickets/" + "a-b" * 40, None),
            ("POST", "/api/tickets", {}), ("POST", "/api/tickets", {"title": ""}), ("POST", "/api/tickets", {"title": "a\nb"}),
            ("POST", "/api/tickets", {"title": "x" * 201}), ("POST", "/api/tickets", {"title": "t", "priority": 5}),
            ("POST", "/api/tickets", {"title": "t", "priority": "1"}), ("POST", "/api/tickets", {"title": "t", "priority": True}),
            ("POST", "/api/tickets", {"title": "t", "type": "wizard"}), ("POST", "/api/tickets", {"title": "t", "labels": ["-x"]}),
            ("POST", "/api/tickets", {"title": "t", "labels": ["a b"]}), ("POST", "/api/tickets", {"title": "t", "labels": "a"}),
            ("POST", "/api/tickets", {"title": "t", "labels": ["l%d" % i for i in range(21)]}),
            ("POST", "/api/tickets", {"title": "t", "description": long_text}),
            ("POST", "/api/tickets", {"title": "t\x00"}), ("POST", "/api/tickets", ["not", "an", "object"]),
            ("PATCH", "/api/tickets/tk-abc", {}), ("PATCH", "/api/tickets/tk-abc", {"status": "closed"}),
            ("PATCH", "/api/tickets/tk-abc", {"status": "bogus"}), ("PATCH", "/api/tickets/tk-abc", {"description": "x"}),
            ("PATCH", "/api/tickets/tk-abc", {"add_labels": ["a"], "remove_labels": ["a"]}),
            ("PATCH", "/api/tickets/tk-abc", {"priority": -1}),
            ("POST", "/api/tickets/tk-abc/note", {}), ("POST", "/api/tickets/tk-abc/note", {"text": "  "}),
            ("POST", "/api/tickets/tk-abc/comment", {"text": long_text}),
            ("POST", "/api/tickets/tk-abc/close", {"reason": "x" * 501}), ("POST", "/api/tickets/tk-abc/close", {"force": "yes"}),
        ]
        for method, path, body in cases:
            status, _, _ = self.server.request(method, path, body)
            self.assertIn(status, (400, 422), (method, path, body))
        self.assertEqual(calls(self.bin), [])

    def test_bd_failures_become_clear_errors(self):
        for message, status, detail in [
            ('Error fetching tk-abc: no issue found matching "tk-abc"', 404, "no such ticket"),
            ('Error: invalid status "x"', 400, 'invalid status "x"'),
            ("cannot close tk-abc: blocked by open issues [tk-x] (use --force to override)", 409,
             "cannot close tk-abc: blocked by open issues [tk-x] (use --force to override)"),
            ("Error: database is locked by another process", 503, "bd is busy elsewhere; try again in a moment"),
            ("panic: something /home/secret/path broke", 502, "bd failed: panic: something /home/secret/path broke"),
        ]:
            set_mode(self.bin, "fail:" + message)
            got, body = self.call("GET", "/api/tickets/tk-abc")
            self.assertEqual((got, body["detail"]), (status, detail), message)

    def test_a_blocked_word_in_an_error_is_not_a_lock(self):
        set_mode(self.bin, "fail:Error: cannot proceed while blocked")
        self.assertEqual(self.call("GET", "/api/tickets/tk-abc")[0], 502)

    def test_bd_that_does_not_answer_json_is_a_502(self):
        set_mode(self.bin, "notjson")
        self.assertEqual(self.call("GET", "/api/tickets")[0], 502)

    def test_a_missing_bd_or_beads_directory_is_a_503(self):
        server = Server(env_extra={"WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": self.project, "WRITER_BD": "/nowhere/bd"})
        try:
            self.assertEqual(server.request("GET", "/api/tickets")[0], 503)
        finally:
            server.stop()
        server = Server(env_extra={"WRITER_TICKETS": "1", "WRITER_BD": fake_bd(self.bin)})
        try:
            status, body, _ = server.request("GET", "/api/tickets")
            self.assertEqual((status, json.loads(body)["detail"]), (503, "WRITER_TICKETS_DIR is not set"))
        finally:
            server.stop()

    def test_a_slow_bd_is_cut_off_and_does_not_hold_the_line(self):
        set_mode(self.bin, "sleep")
        began = time.time()
        status, _ = self.call("GET", "/api/tickets")
        self.assertEqual(status, 504)
        self.assertLess(time.time() - began, 10)
        set_mode(self.bin, "ok")
        self.assertEqual(self.call("GET", "/api/tickets")[0], 200)

    def test_output_past_the_bound_is_refused(self):
        set_mode(self.bin, "huge")
        status, body = self.call("GET", "/api/tickets")
        self.assertEqual((status, body["detail"]), (502, "bd answered with more than the page can take"))

    def test_bd_calls_never_overlap(self):
        set_mode(self.bin, "slow")
        results = []
        threads = [threading.Thread(target=lambda: results.append(self.call("PATCH", "/api/tickets/tk-abc", {"priority": 1})[0]))
                   for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(results, [200] * 4)
        starts = sorted(c["start"] for c in calls(self.bin))
        # each call sleeps 0.4s, so one that began before the last finished would start less than that after it
        self.assertTrue(all(b - a >= 0.35 for a, b in zip(starts, starts[1:])), starts)

    def test_a_pile_up_is_refused_not_queued_without_end(self):
        set_mode(self.bin, "slow")
        results = []
        threads = [threading.Thread(target=lambda: results.append(self.call("GET", "/api/tickets")[0])) for _ in range(14)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertIn(503, results)
        self.assertIn(200, results)
        self.assertEqual(set(results) - {200, 503}, set())


def real_bd():
    return shutil.which("bd")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
@unittest.skipIf(real_bd() is None or shutil.which("git") is None, "needs bd and git on PATH")
class RealBeadsTest(unittest.TestCase):
    """The page's edits against a throwaway beads project: what the API answers is what the CLI reads back."""

    @classmethod
    def setUpClass(cls):
        cls.project = tempfile.mkdtemp()
        cls.home = tempfile.mkdtemp()
        cls.env = {**os.environ, "BD_NON_INTERACTIVE": "1", **quiet_home(cls.home)}
        env = cls.env
        subprocess.run(["git", "init", "-q", cls.project], check=True, env=env)
        init = subprocess.run([real_bd(), "init", "--prefix", "tk", "--non-interactive", "--quiet"], cwd=cls.project,
                              env=env, capture_output=True, text=True, timeout=120)
        if init.returncode != 0:
            shutil.rmtree(cls.project, ignore_errors=True)
            shutil.rmtree(cls.home, ignore_errors=True)
            raise unittest.SkipTest("bd init failed here: " + init.stderr.strip()[:200])
        cls.server = Server(env_extra={"WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": cls.project, **quiet_home(cls.home)})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        shutil.rmtree(cls.project, ignore_errors=True)
        shutil.rmtree(cls.home, ignore_errors=True)

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def cli(self, *args):
        out = subprocess.run([real_bd(), *args, "--json"], cwd=self.project, capture_output=True, text=True, timeout=60, env=self.env)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_the_whole_life_of_a_ticket(self):
        title = "--weird; $(echo hi) title"
        status, made = self.call("POST", "/api/tickets", {"title": title, "description": "- first line\nsecond", "priority": 1,
                                                          "type": "bug", "labels": ["goal:lab", "x"]})
        self.assertEqual(status, 200, made)
        tid = made["id"]
        self.assertRegex(tid, r"^tk-")
        self.assertEqual((made["title"], made["priority"], made["issue_type"], sorted(made["labels"])), (title, 1, "bug", ["goal:lab", "x"]))
        self.assertEqual(made["description"], "- first line\nsecond")

        in_list = {t["id"]: t for t in self.call("GET", "/api/tickets")[1]["tickets"]}
        self.assertEqual(in_list[tid]["title"], title)

        status, edited = self.call("PATCH", f"/api/tickets/{tid}", {"status": "in_progress", "priority": 0, "title": "Renamed",
                                                                    "add_labels": ["y"], "remove_labels": ["x"]})
        self.assertEqual(status, 200, edited)
        seen = self.cli("show", tid)[0]
        self.assertEqual((seen["status"], seen["priority"], seen["title"], sorted(seen["labels"])), ("in_progress", 0, "Renamed", ["goal:lab", "y"]))

        self.assertEqual(self.call("POST", f"/api/tickets/{tid}/note", {"text": "- first note"})[0], 200)
        status, noted = self.call("POST", f"/api/tickets/{tid}/note", {"text": "second note"})
        self.assertEqual(noted["notes"], "- first note\nsecond note")
        status, commented = self.call("POST", f"/api/tickets/{tid}/comment", {"text": "--looks good"})
        self.assertEqual([c["text"] for c in commented["comments"]], ["--looks good"])
        self.assertEqual([c["text"] for c in self.cli("comments", tid)], ["--looks good"])

        status, closed = self.call("POST", f"/api/tickets/{tid}/close", {"reason": "done here"})
        self.assertEqual((status, closed["status"], closed["close_reason"]), (200, "closed", "done here"))
        self.assertEqual(self.call("PATCH", f"/api/tickets/{tid}", {"status": "open"})[0], 409)
        status, reopened = self.call("POST", f"/api/tickets/{tid}/reopen", {})
        self.assertEqual((status, reopened["status"]), (200, "open"))
        self.assertEqual(self.cli("show", tid)[0]["status"], "open")

    def test_dependencies_are_shown_both_ways(self):
        blocker = self.call("POST", "/api/tickets", {"title": "blocker"})[1]["id"]
        blocked = self.call("POST", "/api/tickets", {"title": "blocked"})[1]["id"]
        done = subprocess.run([real_bd(), "dep", "add", blocked, blocker], cwd=self.project, capture_output=True, text=True, timeout=60,
                              env=self.env)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual([d["id"] for d in self.call("GET", f"/api/tickets/{blocked}")[1]["dependencies"]], [blocker])
        self.assertEqual([d["id"] for d in self.call("GET", f"/api/tickets/{blocker}")[1]["dependents"]], [blocked])
        status, body = self.call("POST", f"/api/tickets/{blocked}/close", {})
        self.assertEqual(status, 409, body)
        self.assertIn("blocked by open issues", body["detail"])
        self.assertEqual(self.call("POST", f"/api/tickets/{blocked}/close", {"force": True})[1]["status"], "closed")

    def test_an_unknown_ticket_is_a_404_and_a_bad_status_never_reaches_bd(self):
        self.assertEqual(self.call("GET", "/api/tickets/tk-nope")[0], 404)
        self.assertEqual(self.call("PATCH", "/api/tickets/tk-nope", {"priority": 1})[0], 404)
        self.assertEqual(self.call("POST", "/api/tickets/tk-nope/close", {})[0], 404)
        self.assertEqual(self.call("POST", "/api/tickets/tk-nope/comment", {"text": "x"})[0], 404)

    def test_two_edits_at_once_both_land(self):
        tid = self.call("POST", "/api/tickets", {"title": "race", "labels": ["base"]})[1]["id"]
        results = []
        edits = [{"add_labels": [f"l{i}"]} for i in range(5)]
        threads = [threading.Thread(target=lambda e=e: results.append(self.call("PATCH", f"/api/tickets/{tid}", e)[0])) for e in edits]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(results, [200] * 5)
        self.assertEqual(sorted(self.cli("show", tid)[0]["labels"]), sorted(["base"] + [f"l{i}" for i in range(5)]))


if __name__ == "__main__":
    unittest.main()
