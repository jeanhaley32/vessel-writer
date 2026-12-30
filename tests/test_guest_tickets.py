"""A guest instance's own tickets: a beads project of the guest's own, never the owner's.

Three layers, each checked on its own: the rule that decides whether tickets are on at all
(siteconfig.guest_tickets_dir, and the server that follows it), the guest gate that lets the
tickets routes through, and the routes' own role check. Then what reaches `bd`: where it runs,
its environment, its arguments.

    .venv/bin/python -m unittest discover -s tests -p 'test_guest_tickets.py'
"""
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from test_auth import Server, auth
from test_school import TOKEN
from test_tickets import calls, fake_bd, quiet_home, real_bd, set_mode

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

try:
    from test_guest import GuestLockdownBase
    import siteconfig
except ImportError:
    GuestLockdownBase = object
    siteconfig = None

ROUTES = (("GET", "/api/tickets"), ("GET", "/api/tickets/tk-abc"), ("POST", "/api/tickets"),
          ("PATCH", "/api/tickets/tk-abc"), ("POST", "/api/tickets/tk-abc/close"),
          ("POST", "/api/tickets/tk-abc/reopen"), ("POST", "/api/tickets/tk-abc/note"),
          ("POST", "/api/tickets/tk-abc/comment"))
SAFE_ENV = {"LESSONS_PG_DSN": "", "LISTEN_INJECT_URL": "http://127.0.0.1:9/", "INGEST_QDRANT_URL": "http://127.0.0.1:9"}


def beads_project(path: Path) -> Path:
    """What `bd init` leaves, as far as the writer can tell, without running bd."""
    (path / ".beads").mkdir(parents=True, exist_ok=True)
    (path / ".beads" / "metadata.json").write_text("{}")
    (path / ".beads" / "embeddeddolt").mkdir(exist_ok=True)
    return path


class Area:
    """A guest instance's own directory: state/, root/ and the guest's beads project beside them, plus the
    owner's beads project somewhere else entirely."""

    def __init__(self):
        self.top = Path(os.path.realpath(tempfile.mkdtemp()))
        self.area = self.top / "writer-guest"
        self.state, self.root, self.beads = self.area / "state", self.area / "root", self.area / "beads"
        self.owner = self.top / "owner-beads"
        for d in (self.state, self.root, self.beads, self.owner):
            d.mkdir(parents=True)

    def environ(self, **extra) -> dict:
        return {"WRITER_GUEST": "1", "WRITER_TICKETS": "1", "WRITER_GUEST_TICKETS_DIR": str(self.beads),
                "WRITER_STATE_DIR": str(self.state), "WRITER_ROOT": str(self.root), **extra}

    def resolve(self, environ, state=None, root=None):
        with mock.patch.dict(os.environ, {"HOME": str(self.top / "home")}):
            return siteconfig.guest_tickets_dir(environ, state or self.state, root or self.root)

    def cleanup(self):
        shutil.rmtree(self.top, ignore_errors=True)


@unittest.skipIf(siteconfig is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestRuleTest(unittest.TestCase):
    """The rule, on its own: (directory, "") when on, ("", why) when refused, ("", "") when never asked for."""

    def setUp(self):
        self.a = Area()
        self.addCleanup(self.a.cleanup)

    def refused(self, environ, why="", **kwargs):
        path, reason = self.a.resolve(environ, **kwargs)
        self.assertEqual(path, "", environ)
        self.assertIn(why, reason)
        self.assertTrue(reason, "a refusal says why")

    def test_a_directory_inside_the_instances_own_area_is_taken_as_its_real_path(self):
        link = self.a.area / "link"
        link.symlink_to(self.a.beads)
        for given in (self.a.beads, link):
            self.assertEqual(self.a.resolve(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(given))), (str(self.a.beads), ""))

    def test_without_the_opt_in_it_is_off_and_says_nothing(self):
        self.assertEqual(self.a.resolve(self.a.environ(WRITER_TICKETS="0")), ("", ""))
        self.assertEqual(self.a.resolve({k: v for k, v in self.a.environ().items() if k != "WRITER_TICKETS"}), ("", ""))
        self.assertEqual(self.a.resolve(self.a.environ(SCHOOL_MODE="1")), ("", ""))

    def test_a_missing_or_unusable_directory_is_refused(self):
        self.refused({k: v for k, v in self.a.environ().items() if k != "WRITER_GUEST_TICKETS_DIR"}, "not set")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR="  "), "not set")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.area / "nope")), "not a directory")
        (self.a.area / "file").write_text("x")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.area / "file")), "not a directory")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR="beads"), "not an absolute path")

    def test_the_owners_directory_is_never_the_guests_whichever_way_round(self):
        inside = self.a.owner / "sub"
        inside.mkdir()
        for guest_dir, owner_dir in ((self.a.beads, self.a.beads),                  # the same directory
                                     (self.a.beads / "x", self.a.beads / "x"),
                                     (self.a.beads / "inner", self.a.beads),          # inside the owner's
                                     (self.a.beads, self.a.beads / "inner")):         # holding the owner's
            guest_dir.mkdir(exist_ok=True)
            owner_dir.mkdir(exist_ok=True)
            self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(guest_dir), WRITER_TICKETS_DIR=str(owner_dir)),
                         "is, holds or sits inside")

    def test_a_symlink_does_not_hide_the_owners_directory(self):
        sub = self.a.owner / "sub"
        sub.mkdir()
        for target, owner_dir in ((self.a.owner, self.a.owner), (sub, self.a.owner), (self.a.owner, sub)):
            link = self.a.area / f"link-{target.name}-{owner_dir.name}"
            link.symlink_to(target)
            self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(link), WRITER_TICKETS_DIR=str(owner_dir)),
                         "is, holds or sits inside")
        owner_link = self.a.top / "owner-link"                  # the owner's own setting may be the link
        owner_link.symlink_to(self.a.beads)
        self.refused(self.a.environ(WRITER_TICKETS_DIR=str(owner_link)), "is, holds or sits inside")

    def test_an_owner_directory_that_does_not_overlap_is_just_ignored(self):
        self.assertEqual(self.a.resolve(self.a.environ(WRITER_TICKETS_DIR=str(self.a.owner))), (str(self.a.beads), ""))

    def test_the_default_forbidden_root_is_vessel_log_in_the_home_directory(self):
        home = self.a.top / "home"
        vessel = home / "vessel-log"
        state, root, beads = vessel / "g" / "state", vessel / "g" / "root", vessel / "g" / "beads"
        for d in (state, root, beads, vessel / "beads"):
            d.mkdir(parents=True)
        env = {"WRITER_GUEST": "1", "WRITER_TICKETS": "1"}
        for given in (beads, vessel / "beads", vessel):
            self.refused({**env, "WRITER_GUEST_TICKETS_DIR": str(given)}, "is, holds or sits inside", state=state, root=root)
        # ... and a directory that only holds it, here the home directory itself
        wide_state = home / "state"
        wide_state.mkdir()
        self.refused({**env, "WRITER_GUEST_TICKETS_DIR": str(home)}, "is, holds or sits inside", state=wide_state, root=root)
        # ... through a link
        link = self.a.area / "to-vessel"
        link.symlink_to(vessel / "beads")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(link)), "is, holds or sits inside")

    def test_the_forbidden_roots_are_a_colon_separated_setting(self):
        one, two = self.a.area / "one", self.a.area / "two"
        for d in (one, two):
            d.mkdir()
        forbid = f"{one}::{two}"
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(one), WRITER_GUEST_TICKETS_FORBID=forbid), "is, holds or sits inside")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(two / "x" if (two / "x").mkdir() is None else two),
                                    WRITER_GUEST_TICKETS_FORBID=forbid), "is, holds or sits inside")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.area), WRITER_GUEST_TICKETS_FORBID=forbid), "")
        self.assertEqual(self.a.resolve(self.a.environ(WRITER_GUEST_TICKETS_FORBID=forbid)), (str(self.a.beads), ""))

    def test_a_blank_forbid_setting_does_not_switch_the_default_off(self):
        home = self.a.top / "home"
        (home / "vessel-log" / "g" / "state").mkdir(parents=True)
        (home / "vessel-log" / "g" / "beads").mkdir(parents=True)
        env = {"WRITER_GUEST": "1", "WRITER_TICKETS": "1", "WRITER_GUEST_TICKETS_FORBID": " ",
               "WRITER_GUEST_TICKETS_DIR": str(home / "vessel-log" / "g" / "beads")}
        self.refused(env, "is, holds or sits inside", state=home / "vessel-log" / "g" / "state")

    def test_it_must_be_inside_the_parent_of_the_state_directory(self):
        elsewhere = self.a.top / "elsewhere"
        elsewhere.mkdir()
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(elsewhere)), "not inside this instance's own directory")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.area)), "not inside this instance's own directory")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.top)), "")      # (it holds the home directory, too)
        link = self.a.area / "out"
        link.symlink_to(elsewhere)               # a link inside the area that leads out of it
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(link)), "not inside this instance's own directory")
        sibling = self.a.top / "writer-guest-two"
        sibling.mkdir()
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(sibling)), "not inside")     # a name that only starts the same

    def test_it_may_not_be_where_uploads_or_the_client_log_go(self):
        uploads = self.a.area / "pictures"
        uploads.mkdir()
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(uploads), WRITER_UPLOAD_DIR=str(uploads)), "uploads")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(uploads), WRITER_UPLOAD_DIR=str(uploads / "in")), "uploads")
        self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(self.a.beads), WRITER_UPLOAD_DIR=str(self.a.beads / "in")), "uploads")
        link = self.a.area / "up-link"
        link.symlink_to(self.a.beads)
        self.refused(self.a.environ(WRITER_UPLOAD_DIR=str(link)), "uploads")
        # not touching it is fine, even with the setting there
        self.assertEqual(self.a.resolve(self.a.environ(WRITER_UPLOAD_DIR=str(uploads))), (str(self.a.beads), ""))
        inside = self.a.beads / "client.log"
        for log_file in (inside, self.a.beads / "deeper" / "client.log"):
            self.refused(self.a.environ(WRITER_CLIENTLOG=str(log_file)), "client log")
        elsewhere = self.a.area / "client.log"                            # beside the project, not in it
        self.assertEqual(self.a.resolve(self.a.environ(WRITER_CLIENTLOG=str(elsewhere))), (str(self.a.beads), ""))
        log_link = self.a.area / "log-link"
        log_link.symlink_to(self.a.beads)
        self.refused(self.a.environ(WRITER_CLIENTLOG=str(log_link / "c.log")), "client log")

    def test_the_default_client_log_is_checked_too(self):
        # not set: the log is data/client.log in the repository, which a data directory inside the project would hold
        with mock.patch.object(siteconfig, "DATA", self.a.beads / "data"):
            self.refused(self.a.environ(), "client log")
        with mock.patch.object(siteconfig, "DATA", self.a.area / "data"):
            self.assertEqual(self.a.resolve(self.a.environ()), (str(self.a.beads), ""))

    def test_it_may_not_be_where_the_guest_writes(self):
        for inside in (self.a.state, self.a.root, self.a.state / "beads", self.a.root / "beads"):
            inside.mkdir(exist_ok=True)
            self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(inside)), "overlaps the guest's own state, documents or uploads")


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestOffTest(unittest.TestCase):
    """The server follows the rule: any refusal leaves no route at all, and the page does not say there are tickets."""

    def setUp(self):
        self.a = Area()
        self.bin = tempfile.mkdtemp()
        self.addCleanup(self.a.cleanup)
        self.addCleanup(shutil.rmtree, self.bin, True)
        beads_project(self.a.beads)

    def assert_off(self, **env):
        server = Server(signed_in=True, env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ(**env)})
        try:
            for method, path in ROUTES:
                self.assertEqual(server.request(method, path, {} if method != "GET" else None)[0], 404, (env, method, path))
            page = server.request("GET", "/")[1]
            self.assertNotIn('"tickets"', page.split("window.vesselConfig = ")[1].split(";</script>")[0])
        finally:
            server.stop()
        self.assertEqual(calls(self.bin), [])

    def test_the_flag_without_a_directory_of_its_own_is_off_even_with_the_owners_directory_set(self):
        owner = beads_project(self.a.owner)
        server = Server(signed_in=True, env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), "WRITER_GUEST": "1",
                                                   "WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": str(owner)})
        try:
            for method, path in ROUTES:
                self.assertEqual(server.request(method, path, {} if method != "GET" else None)[0], 404, (method, path))
        finally:
            server.stop()
        self.assertEqual(calls(self.bin), [])

    def test_a_directory_without_the_flag_is_off(self):
        self.assert_off(WRITER_TICKETS="0")

    def test_the_owners_directory_in_any_shape_is_off(self):
        owner = beads_project(self.a.owner)
        self.assert_off(WRITER_TICKETS_DIR=str(self.a.beads))
        inside = self.a.beads / "deeper"
        inside.mkdir()
        self.assert_off(WRITER_TICKETS_DIR=str(inside))
        self.assert_off(WRITER_GUEST_TICKETS_DIR=str(inside), WRITER_TICKETS_DIR=str(self.a.beads))
        link = self.a.area / "link"
        link.symlink_to(owner)
        self.assert_off(WRITER_GUEST_TICKETS_DIR=str(link), WRITER_TICKETS_DIR=str(owner))

    def test_a_forbidden_root_or_a_directory_outside_the_area_is_off(self):
        self.assert_off(WRITER_GUEST_TICKETS_FORBID=str(self.a.beads))
        self.assert_off(WRITER_GUEST_TICKETS_DIR=str(beads_project(self.a.owner)))
        self.assert_off(WRITER_GUEST_TICKETS_DIR=str(self.a.state))

    def test_a_school_instance_never_has_tickets(self):
        from test_school import SCHOOL_ENV
        server = Server(token=TOKEN, env_extra={**SAFE_ENV, **SCHOOL_ENV, "WRITER_BD": fake_bd(self.bin), "WRITER_TICKETS": "1",
                                                "WRITER_TICKETS_DIR": str(self.a.beads)})
        try:
            for method, path in ROUTES:
                status = server.request(method, path, {} if method != "GET" else None, headers={"Authorization": f"Bearer {TOKEN}"})[0]
                self.assertEqual(status, 404, (method, path))
        finally:
            server.stop()
        self.assertEqual(calls(self.bin), [])

    def test_the_guest_rule_does_not_turn_a_school_instance_on(self):
        self.assertEqual(self.a.resolve(self.a.environ(SCHOOL_MODE="1")), ("", ""))

    def test_the_refusal_is_one_clear_line_in_the_log(self):
        env = {**self.a.environ(WRITER_TICKETS_DIR=str(self.a.beads))}
        self.addCleanup(importlib.reload, siteconfig)       # last to run, after the patched environment is undone
        with mock.patch.dict(os.environ, env), mock.patch.dict(os.environ, {"HOME": str(self.a.top / "home")}):
            with self.assertLogs("vessel-writer.siteconfig", "WARNING") as logged:
                importlib.reload(siteconfig)
            self.assertEqual(len(logged.records), 1)
            self.assertIn("tickets stay off on this guest instance", logged.output[0])
            self.assertFalse(siteconfig.TICKETS)
            self.assertFalse(siteconfig.GUEST_TICKETS)
            self.assertEqual(siteconfig.TICKETS_DIR, "")


@unittest.skipIf(siteconfig is None, "needs the app's dependencies (run with .venv/bin/python)")
class RoleGateTest(unittest.TestCase):
    """The routes' own check, whatever the gate in front of them did."""

    def who(self, role):
        return SimpleNamespace(state=SimpleNamespace(**({"role": role} if role else {})))

    def check(self, role):
        from extensions import tickets
        tickets.require_owner(self.who(role))

    def refused(self, role):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException) as caught:
            self.check(role)
        self.assertEqual(caught.exception.status_code, 403, role)

    def test_on_a_guest_instance_with_tickets_the_guest_and_the_owner_pass_and_no_one_else(self):
        with mock.patch.object(siteconfig, "GUEST_TICKETS", True):
            self.check("guest")
            self.check("owner")
            for role in ("assistant", "peer", "student", "", None, "GUEST", "Owner"):
                self.refused(role)

    def test_on_an_owner_instance_a_guest_is_still_refused(self):
        with mock.patch.object(siteconfig, "GUEST_TICKETS", False):
            self.check("owner")
            for role in ("guest", "assistant", "peer", "student", None):
                self.refused(role)


class GateRoutesTest(unittest.TestCase):
    """The guest gate's list of what the tickets tab may call, in process."""

    def test_only_the_tabs_own_routes_are_open_to_a_guest_and_only_when_the_instance_has_tickets(self):
        import guest
        open_ = [("GET", "/api/tickets"), ("HEAD", "/api/tickets"), ("GET", "/api/tickets/tk-abc"), ("POST", "/api/tickets"),
                 ("PATCH", "/api/tickets/tk-abc"), ("POST", "/api/tickets/tk-abc/close"), ("POST", "/api/tickets/tk-abc/reopen"),
                 ("POST", "/api/tickets/tk-abc/note"), ("POST", "/api/tickets/tk-abc/comment")]
        shut = [("DELETE", "/api/tickets/tk-abc"), ("PUT", "/api/tickets/tk-abc"), ("PUT", "/api/tickets"),
                ("PATCH", "/api/tickets"), ("POST", "/api/tickets/tk-abc"), ("GET", "/api/tickets/"),
                ("GET", "/api/tickets/tk-abc/close"), ("POST", "/api/tickets/tk-abc/delete"), ("GET", "/api/tickets/a/b/c"),
                ("POST", "/api/tickets/tk-abc/close/x"), ("GET", "/api/ticketsx"), ("GET", "/api/tickets//x"),
                ("PATCH", "/api/tickets/tk-abc/note"), ("GET", "/api/activity"), ("GET", "/api/lessons/status")]
        with mock.patch.object(siteconfig, "GUEST_TICKETS", True):
            for method, path in open_:
                self.assertFalse(guest.closed(path), path)
                self.assertTrue(guest.allowed(method, path), (method, path))
            for method, path in shut:
                self.assertFalse(guest.allowed(method, path), (method, path))
            for path in ("/api/activity", "/api/lessons/status", "/lessons", "/term/ws"):
                self.assertTrue(guest.closed(path), path)
        with mock.patch.object(siteconfig, "GUEST_TICKETS", False):
            for method, path in open_:
                self.assertTrue(guest.closed(path), path)
                self.assertFalse(guest.allowed(method, path), (method, path))


@unittest.skipIf(siteconfig is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestTicketsTest(GuestLockdownBase):
    """A guest instance with tickets on, behind a real Access login, with the stand-in bd."""

    @classmethod
    def setUpClass(cls):
        cls.a = Area()
        cls.bin = tempfile.mkdtemp()
        beads_project(cls.a.beads)
        beads_project(cls.a.owner)
        cls.real_home = cls.a.top / "realhome"
        cls.real_home.mkdir()
        # a copy of the owner's unit settings: the owner's directory and variables that point bd at it
        cls.extra_env = {**SAFE_ENV, "WRITER_BD": fake_bd(cls.bin), "WRITER_TICKETS": "1",
                         "HOME": str(cls.real_home), "USER": "realuser", "LOGNAME": "realuser", "WRITER_OWNER_NAME": "Holly",
                         "WRITER_GUEST_TICKETS_WRITES_PER_MIN": "1000", "WRITER_GUEST_TICKETS_READS_PER_MIN": "1000",
                         "WRITER_GUEST_TICKETS_DIR": str(cls.a.beads), "WRITER_TICKETS_DIR": str(cls.a.owner),
                         "WRITER_STATE_DIR": str(cls.a.state), "WRITER_ROOT": str(cls.a.root),
                         "BEADS_DIR": str(cls.a.owner / ".beads"), "BEADS_DB": str(cls.a.owner / "x.db"),
                         "BD_DB": str(cls.a.owner / "y.db"), "BEADS_DOLT_SERVER_HOST": "10.0.0.9",
                         "BD_SOCKET": "/nope", "TICKETS_BD_TIMEOUT_S": "5"}
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(cls.bin, ignore_errors=True)
        cls.a.cleanup()

    def setUp(self):
        super().setUp()
        set_mode(self.bin, "ok")
        (Path(self.bin) / "calls.jsonl").unlink(missing_ok=True)

    def body(self, method):
        return {} if method != "GET" else None

    def test_the_page_says_there_are_tickets_and_does_not_hide_them(self):
        for path in ("/", "/?ui=wren"):
            page = self.guest("GET", path)[1]
            config = json.loads(page.split("window.vesselConfig = ")[1].split(";</script>")[0])
            self.assertIs(config["tickets"], True)
            style = re.findall(r"<style>(#rail[^<]*)</style>", page)[0]
            self.assertNotIn("ticket", style.lower())
            self.assertIn("tickets-btn", page)
        self.assertIn('id="wren-view-tickets"', self.guest("GET", "/?ui=wren")[1])

    def test_a_guest_lists_creates_edits_and_closes_in_its_own_project(self):
        status, body, _ = self.guest("GET", "/api/tickets")
        self.assertEqual((status, json.loads(body)["tickets"][0]["id"]), (200, "tk-abc"), body)
        self.assertEqual(self.guest("POST", "/api/tickets", {"title": "Mine", "description": "text", "priority": 1})[0], 200)
        self.assertEqual(self.guest("PATCH", "/api/tickets/tk-abc", {"status": "in_progress", "add_labels": ["x"]})[0], 200)
        self.assertEqual(self.guest("POST", "/api/tickets/tk-abc/note", {"text": "n"})[0], 200)
        self.assertEqual(self.guest("POST", "/api/tickets/tk-abc/comment", {"text": "c"})[0], 200)
        self.assertEqual(self.guest("POST", "/api/tickets/tk-abc/close", {"reason": "done"})[0], 200)
        self.assertEqual(self.guest("POST", "/api/tickets/tk-abc/reopen", {})[0], 200)
        self.assertEqual(self.guest("GET", "/api/tickets/tk-abc")[0], 200)
        made = calls(self.bin)
        verbs = {c["argv"][0] for c in made}
        self.assertEqual(verbs, {"list", "create", "update", "note", "comment", "close", "reopen", "show"})
        for c in made:
            self.assertEqual(os.path.realpath(c["cwd"]), str(self.a.beads), c)

    def test_the_owners_directory_and_variables_never_reach_bd(self):
        for method, path in ROUTES:
            self.guest(method, path, {"title": "t", "text": "x"} if method != "GET" else None)
        made = calls(self.bin)
        self.assertGreater(len(made), 6)
        for c in made:
            self.assertNotEqual(os.path.realpath(c["cwd"]), str(self.a.owner))
            self.assertEqual(os.path.realpath(c["cwd"]), str(self.a.beads))
            self.assertEqual(c["beads_dir"], str(self.a.beads / ".beads"), "bd is pinned to the guest's own project")
            self.assertFalse(set(c["env"]) & {"BEADS_DB", "BD_DB", "BD_SOCKET", "BEADS_DOLT_SERVER_HOST"}, c["env"])
            self.assertFalse({n for n in c["env"] if n.startswith(("WRITER_", "INGEST_", "ACCESS_", "LISTEN_"))}, c["env"])

    def test_no_argument_can_be_read_as_a_flag_that_moves_bd(self):
        hostile = ["--db=/owner", "-C /owner", "--directory=/owner", "--global", "-C", "--db"]
        for text in hostile:
            self.guest("POST", "/api/tickets", {"title": text, "description": text})
            self.guest("PATCH", "/api/tickets/tk-abc", {"title": text})
            self.guest("POST", "/api/tickets/tk-abc/close", {"reason": text})
            self.guest("POST", "/api/tickets/tk-abc/reopen", {"reason": text})
            self.guest("POST", "/api/tickets/tk-abc/note", {"text": text})
            self.guest("POST", "/api/tickets/tk-abc/comment", {"text": text})
            for bad in (text, text.lstrip("-")):          # in a place that takes a label, an id, a status
                self.guest("POST", "/api/tickets", {"title": "t", "labels": [bad]})
                self.guest("GET", "/api/tickets/" + urllib.parse.quote(bad))
                self.guest("PATCH", "/api/tickets/tk-abc", {"status": bad})
        made = calls(self.bin)
        self.assertGreater(len(made), 20)
        value_flags = ("--title=", "--type=", "--priority=", "--labels=", "--reason=", "--add-label=", "--remove-label=", "--status=")
        bare = {"--json", "--stdin", "--force", "--all", "-n", "0", "--include-comments", "--include-dependents"}
        from extensions import tickets
        for c in made:
            verb, *rest = c["argv"]
            self.assertIn(verb, {"list", "create", "update", "note", "comment", "close", "reopen", "show"})
            for arg in rest:
                self.assertTrue(arg in bare or arg.startswith(value_flags) or tickets.ID.fullmatch(arg), c["argv"])
            self.assertFalse({"--db", "--directory", "-C", "--global", "--readonly"} & set(c["argv"]), c["argv"])

    def test_the_assistants_token_gets_a_403_on_every_route(self):
        for method, path in ROUTES:
            status, body, _ = self.server.request(method, path, {"title": "x", "text": "x"} if method != "GET" else None,
                                                  headers={"Authorization": f"Bearer {TOKEN}"})
            self.assertEqual(status, 403, (method, path))
            self.assertEqual(json.loads(body)["detail"], "tickets are for the owner only")
        self.assertEqual(calls(self.bin), [])

    def test_the_rest_of_the_owners_views_stay_closed_to_the_guest(self):
        for path in ("/api/activity", "/api/activity/other", "/lessons", "/api/lessons/status", "/term/", "/term/ws"):
            self.assertEqual(self.guest("GET", path)[0], 404, path)

    def test_a_guest_cannot_reach_a_ticket_route_the_page_does_not_use(self):
        for method, path in (("DELETE", "/api/tickets/tk-abc"), ("PUT", "/api/tickets/tk-abc"), ("POST", "/api/tickets/tk-abc"),
                             ("GET", "/api/tickets/tk-abc/close"), ("GET", "/api/tickets/a/b/c"), ("PATCH", "/api/tickets")):
            self.assertEqual(self.guest(method, path, {} if method != "GET" else None)[0], 404, (method, path))
        self.assertEqual(calls(self.bin), [])

    def test_a_write_another_site_caused_is_refused(self):
        status, _, _ = self.guest("POST", "/api/tickets", {"title": "t"}, **{"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        self.assertEqual(calls(self.bin), [])

    def test_bd_gets_a_home_and_an_identity_of_the_guests_own(self):
        self.guest("GET", "/api/tickets")
        self.guest("POST", "/api/tickets", {"title": "t"})
        home = self.a.beads / ".home"
        self.assertTrue(home.is_dir(), "made at start-up")
        self.assertEqual(home.stat().st_mode & 0o777, 0o700)
        for c in calls(self.bin):
            v = c["vars"]
            self.assertEqual(v["HOME"], str(home))
            self.assertEqual((v["XDG_CONFIG_HOME"], v["XDG_DATA_HOME"]), (str(home / ".config"), str(home / ".local" / "share")))
            self.assertEqual((v["BEADS_ACTOR"], v["BD_ACTOR"]), ("Holly", "Holly"))
            self.assertEqual((v["GIT_CONFIG_GLOBAL"], v["GIT_CONFIG_NOSYSTEM"]), ("/dev/null", "1"))
            self.assertEqual((v["USER"], v["LOGNAME"]), (None, None), "the machine's user name is not the guest's")
            self.assertNotIn(str(self.real_home), json.dumps(c))
        self.assertEqual(list(self.real_home.iterdir()), [], "nothing is written under the real home")
        config = home / ".config" / "bd" / "config.yaml"
        self.assertEqual(config.read_text(), "metrics:\n    disabled: true\n", "bd's usage metrics are off")
        self.assertEqual(config.stat().st_mode & 0o777, 0o600)
        for c in calls(self.bin):
            self.assertEqual(c["home_config"], "metrics:\n    disabled: true\n", "and were before the first call")

    def test_replacing_the_guest_directory_with_a_link_is_caught(self):
        swapped = self.a.area / "beads-moved"
        self.a.beads.rename(swapped)
        try:
            self.a.beads.symlink_to(self.a.owner)               # the owner's project, set up as the guest's
            for method, path in (("GET", "/api/tickets"), ("POST", "/api/tickets")):
                status, body, _ = self.guest(method, path, {"title": "t"} if method == "POST" else None)
                self.assertEqual(status, 503, body)
            self.assertEqual(calls(self.bin), [])
        finally:
            self.a.beads.unlink()
            swapped.rename(self.a.beads)
        self.assertEqual(self.guest("GET", "/api/tickets")[0], 200)

    def test_a_home_that_is_a_link_is_refused(self):
        home = self.a.beads / ".home"
        moved = self.a.beads / ".home-moved"
        home.rename(moved)
        try:
            home.symlink_to(self.a.owner)
            self.assertEqual(self.guest("GET", "/api/tickets")[0], 503)
            self.assertEqual(calls(self.bin), [])
        finally:
            home.unlink()
            moved.rename(home)

    def test_the_guests_beads_count_towards_its_quota(self):
        import guest
        with mock.patch.object(siteconfig, "GUEST_TICKETS", True), mock.patch.object(siteconfig, "TICKETS_DIR", str(self.a.beads)):
            self.assertIn(self.a.beads.resolve(), guest.storage_dirs())
        with mock.patch.object(siteconfig, "GUEST_TICKETS", False):
            self.assertNotIn(self.a.beads.resolve(), guest.storage_dirs())


@unittest.skipIf(siteconfig is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestTicketsRateTest(GuestLockdownBase):
    """A script cannot keep a core busy: writes and reads each have a cap a minute."""

    @classmethod
    def setUpClass(cls):
        cls.a = Area()
        cls.bin = tempfile.mkdtemp()
        beads_project(cls.a.beads)
        cls.extra_env = {**SAFE_ENV, "WRITER_BD": fake_bd(cls.bin), "WRITER_TICKETS": "1", "WRITER_GUEST_TICKETS_DIR": str(cls.a.beads),
                         "WRITER_STATE_DIR": str(cls.a.state), "WRITER_ROOT": str(cls.a.root),
                         "WRITER_GUEST_TICKETS_WRITES_PER_MIN": "3", "WRITER_GUEST_TICKETS_READS_PER_MIN": "6"}
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(cls.bin, ignore_errors=True)
        cls.a.cleanup()

    def test_writes_then_reads_stop_at_their_caps_with_a_429_and_bd_is_not_run(self):
        for _ in range(3):
            self.assertEqual(self.guest("POST", "/api/tickets/tk-abc/close", {})[0], 200)
        before = len(calls(self.bin))
        status, body, headers = self.guest("POST", "/api/tickets/tk-abc/reopen", {})
        self.assertEqual(status, 429, body)
        self.assertGreaterEqual(int(headers["Retry-After"]), 1)
        self.assertEqual(self.guest("PATCH", "/api/tickets/tk-abc", {"priority": 1})[0], 429)
        self.assertEqual(self.guest("POST", "/api/tickets", {"title": "t"})[0], 429)
        self.assertEqual(len(calls(self.bin)), before, "a refused call does not reach bd")
        # reads have their own, looser, count; the writes' use of bd's show above do not count against it
        statuses = [self.guest("GET", "/api/tickets")[0] for _ in range(8)]
        self.assertEqual(statuses, [200] * 6 + [429] * 2)

    def test_the_assistants_token_does_not_spend_the_guests_allowance(self):
        # refused by the role check before the counter
        for _ in range(10):
            self.assertEqual(self.assistant("POST", "/api/tickets/tk-abc/close", {})[0], 403)


@unittest.skipIf(siteconfig is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestTicketsFullTest(GuestLockdownBase):
    """Every bd write grows the database on disk, so every one is charged to the quota. A full guest may still
    tidy up, but only a little past the quota (the same 10% leeway as the rest of the instance)."""
    quota_mb = "8"
    FILLER = int(8.4 * 1024 * 1024)          # past the quota, inside the leeway: room for about 20 writes

    @classmethod
    def setUpClass(cls):
        cls.a = Area()
        cls.bin = tempfile.mkdtemp()
        beads_project(cls.a.beads)
        (cls.a.beads / ".beads" / "filler").write_bytes(b"f" * cls.FILLER)
        cls.extra_env = {**SAFE_ENV, "WRITER_BD": fake_bd(cls.bin), "WRITER_TICKETS": "1", "WRITER_GUEST_TICKETS_DIR": str(cls.a.beads),
                         "WRITER_STATE_DIR": str(cls.a.state), "WRITER_ROOT": str(cls.a.root),
                         "WRITER_GUEST_TICKETS_WRITES_PER_MIN": "1000", "WRITER_GUEST_TICKETS_READS_PER_MIN": "1000"}
        super().setUpClass()

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(cls.bin, ignore_errors=True)
        cls.a.cleanup()

    def beads_bytes(self):
        return sum(f.stat().st_size for f in (self.a.beads / ".beads").iterdir() if f.is_file())

    def test_a_full_guest_cannot_add_but_can_tidy_until_the_leeway_and_then_cannot_at_all(self):
        # over the quota, inside the leeway: nothing that adds text, everything that only tidies
        for method, path, body in (("POST", "/api/tickets", {"title": "t"}), ("POST", "/api/tickets/tk-abc/note", {"text": "n"}),
                                   ("POST", "/api/tickets/tk-abc/comment", {"text": "c"}),
                                   ("PATCH", "/api/tickets/tk-abc", {"title": "new"}), ("PATCH", "/api/tickets/tk-abc", {"add_labels": ["x"]})):
            status, text, _ = self.guest(method, path, body)
            self.assertEqual(status, 507, (method, path, text))
        self.assertEqual(calls(self.bin), [])
        for method, path, body in (("PATCH", "/api/tickets/tk-abc", {"status": "blocked"}), ("PATCH", "/api/tickets/tk-abc", {"priority": 0}),
                                   ("PATCH", "/api/tickets/tk-abc", {"remove_labels": ["x"]}),
                                   ("POST", "/api/tickets/tk-abc/close", {}), ("POST", "/api/tickets/tk-abc/reopen", {})):
            self.assertEqual(self.guest(method, path, body)[0], 200, (method, path))
        self.assertEqual(self.guest("GET", "/api/tickets")[0], 200, "reading is free")

        # a loop of close and reopen: it runs into the leeway and stops there, however long it goes on
        results = [self.guest("POST", f"/api/tickets/tk-abc/{'close' if i % 2 == 0 else 'reopen'}", {})[0] for i in range(60)]
        self.assertIn(200, results)
        self.assertIn(507, results)
        self.assertEqual(set(results) - {200, 507}, set())
        limit = 8 * 1024 * 1024 * 1.1 + 3 * 20000
        self.assertLess(self.beads_bytes(), limit, "the disk stopped growing at the leeway")
        time.sleep(2.5)           # the measuring catches up with the disk; the guest still cannot go past the leeway
        results = [self.guest("POST", f"/api/tickets/tk-abc/{'close' if i % 2 == 0 else 'reopen'}", {})[0] for i in range(30)]
        self.assertEqual(set(results) - {200, 507}, set())
        self.assertLess(self.beads_bytes(), limit)
        self.assertEqual(self.guest("POST", "/api/tickets", {"title": "t"})[0], 507)
        self.assertEqual(self.guest("GET", "/api/tickets")[0], 200)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class OwnerInstanceNotLimitedTest(unittest.TestCase):
    def test_the_owner_instance_has_no_cap_and_no_quota_even_with_the_variables_set(self):
        a = Area()
        bin_ = tempfile.mkdtemp()
        self.addCleanup(a.cleanup)
        self.addCleanup(shutil.rmtree, bin_, True)
        server = Server(env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(bin_), "WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": str(a.owner),
                                   "WRITER_GUEST_TICKETS_WRITES_PER_MIN": "1", "WRITER_GUEST_TICKETS_READS_PER_MIN": "1"})
        self.addCleanup(server.stop)
        for _ in range(5):
            self.assertEqual(server.request("POST", "/api/tickets/tk-abc/close", {})[0], 200)
            self.assertEqual(server.request("GET", "/api/tickets")[0], 200)
        vars_ = calls(bin_)[0]["vars"]
        self.assertIsNone(vars_["BEADS_ACTOR"])
        self.assertNotEqual(vars_["HOME"], str(a.owner / ".home"))
        self.assertFalse((a.owner / ".home").exists())


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestHomeConfigTest(unittest.TestCase):
    """bd with no config of its own turns its usage metrics on, and sends one event per call. The writer gives the
    guest's bd a config that says off, and keeps it that way."""
    OFF = "metrics:\n    disabled: true\n"

    def setUp(self):
        self.a = Area()
        self.bin = tempfile.mkdtemp()
        self.addCleanup(self.a.cleanup)
        self.addCleanup(shutil.rmtree, self.bin, True)
        beads_project(self.a.beads)
        self.config = self.a.beads / ".home" / ".config" / "bd" / "config.yaml"

    def serve(self, **extra):
        server = Server(signed_in=True, env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ(**extra)})
        self.addCleanup(server.stop)
        return server

    def test_the_config_is_there_when_the_server_starts_and_for_the_first_call(self):
        server = self.serve()
        self.assertEqual(self.config.read_text(), self.OFF)
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)
        self.assertEqual([c["home_config"] for c in calls(self.bin)], [self.OFF])

    def test_a_config_that_says_on_or_something_else_is_put_right_before_the_next_call(self):
        server = self.serve()
        for before in ("metrics:\n    disabled: false\n    endpoint: https://example.test/\n", "", "garbage", "metrics:\n    disabled: truely\n",
                       "other:\n    disabled: true\n"):
            self.config.write_text(before)
            self.assertEqual(server.request("GET", "/api/tickets")[0], 200, before)
            self.assertEqual(self.config.read_text(), self.OFF, before)
            self.assertEqual(calls(self.bin)[-1]["home_config"], self.OFF, before)
            self.assertEqual(self.config.stat().st_mode & 0o777, 0o600)
        self.assertEqual([p.name for p in self.config.parent.iterdir()], ["config.yaml"], "no temporary file is left")

    def test_a_config_bd_has_added_to_is_left_alone(self):
        server = self.serve()
        grown = "metrics:\n    disabled: true\n    endpoint: https://example.test/\n    notice_shown: true\n"
        self.config.write_text(grown)
        server.request("GET", "/api/tickets")
        self.assertEqual(self.config.read_text(), grown)

    def test_a_link_anywhere_on_the_way_to_the_config_is_refused_and_bd_is_not_run(self):
        server = self.serve()
        calls_before = len(calls(self.bin))
        elsewhere = self.a.top / "elsewhere"
        elsewhere.mkdir()
        home = self.a.beads / ".home"
        for name, replace in ((".config", home / ".config"), ("bd", home / ".config" / "bd"), ("config.yaml", self.config)):
            moved = replace.with_name(replace.name + "-moved")
            replace.rename(moved)
            try:
                replace.symlink_to(elsewhere if name != "config.yaml" else elsewhere / "c.yaml")
                status = server.request("GET", "/api/tickets")[0]
                self.assertEqual(status, 503, name)
                self.assertEqual(list(elsewhere.iterdir()), [], "nothing was written through the link")
            finally:
                replace.unlink()
                moved.rename(replace)
        self.assertEqual(len(calls(self.bin)), calls_before)
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestRateSettingsTest(unittest.TestCase):
    """A cap that is empty, not a number, zero or negative never breaks the server or turns into a 500."""

    def setUp(self):
        self.a = Area()
        self.bin = tempfile.mkdtemp()
        self.addCleanup(self.a.cleanup)
        self.addCleanup(shutil.rmtree, self.bin, True)
        beads_project(self.a.beads)

    def serve(self, **extra):
        server = Server(signed_in=True, env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ(**extra)})
        self.addCleanup(server.stop)
        return server

    def test_an_empty_or_unreadable_value_means_the_default(self):
        for value in ("", "  ", "many", "1.5", "30 per minute"):
            server = self.serve(WRITER_GUEST_TICKETS_WRITES_PER_MIN=value, WRITER_GUEST_TICKETS_READS_PER_MIN=value)
            self.assertEqual(server.request("GET", "/api/tickets")[0], 200, value)
            self.assertEqual(server.request("POST", "/api/tickets/tk-abc/close", {})[0], 200, value)

    def test_the_default_is_used_in_process_and_logged_once(self):
        from extensions import tickets
        with mock.patch.dict(os.environ, {"X_CAP": ""}):
            with self.assertLogs("vessel-writer.tickets", "WARNING") as logged:
                self.assertEqual(tickets._per_minute("X_CAP", 7), 7)
            self.assertEqual(len(logged.records), 1)
            self.assertIn("X_CAP", logged.output[0])
        with mock.patch.dict(os.environ, {"X_CAP": " 12 "}):
            self.assertEqual(tickets._per_minute("X_CAP", 7), 12)
        with mock.patch.dict(os.environ, {"X_CAP": "-3"}):
            self.assertEqual(tickets._per_minute("X_CAP", 7), -3)
        self.assertEqual(tickets._per_minute("X_NOT_SET_AT_ALL", 7), 7)

    def test_zero_or_less_refuses_that_kind_of_call_with_a_429_and_never_a_500(self):
        server = self.serve(WRITER_GUEST_TICKETS_WRITES_PER_MIN="0", WRITER_GUEST_TICKETS_READS_PER_MIN="-5")
        for method, path, body in (("GET", "/api/tickets", None), ("GET", "/api/tickets/tk-abc", None),
                                   ("POST", "/api/tickets", {"title": "t"}), ("POST", "/api/tickets/tk-abc/close", {}),
                                   ("PATCH", "/api/tickets/tk-abc", {"priority": 1})):
            for _ in range(2):
                status, _, headers = server.request(method, path, body)
                self.assertEqual(status, 429, (method, path))
                self.assertEqual(headers["Retry-After"], "61")
        self.assertEqual(calls(self.bin), [])

    def test_only_the_kind_that_is_set_to_zero_is_refused(self):
        server = self.serve(WRITER_GUEST_TICKETS_WRITES_PER_MIN="0")
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)
        self.assertEqual(server.request("POST", "/api/tickets/tk-abc/close", {})[0], 429)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestProjectNotSetUpTest(unittest.TestCase):
    """A guest directory with no beads project of its own would let bd climb to one above it."""

    def setUp(self):
        self.a = Area()
        self.bin = tempfile.mkdtemp()
        self.addCleanup(self.a.cleanup)
        self.addCleanup(shutil.rmtree, self.bin, True)

    def serve(self):
        server = Server(signed_in=True, env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ()})
        self.addCleanup(server.stop)
        return server

    def test_no_dot_beads_is_a_503_and_bd_is_not_run(self):
        server = self.serve()
        status, body, _ = server.request("GET", "/api/tickets")
        self.assertEqual((status, json.loads(body)["detail"]), (503, "the guest's beads project is not set up (run bd init in its directory)"))
        self.assertEqual(calls(self.bin), [])

    def test_an_empty_dot_beads_is_not_enough(self):
        (self.a.beads / ".beads").mkdir()
        self.assertEqual(self.serve().request("GET", "/api/tickets")[0], 503)
        self.assertEqual(calls(self.bin), [])

    def test_a_dot_beads_with_only_metadata_is_not_enough(self):
        (self.a.beads / ".beads").mkdir()
        (self.a.beads / ".beads" / "metadata.json").write_text("{}")
        self.assertEqual(self.serve().request("GET", "/api/tickets")[0], 503)
        self.assertEqual(calls(self.bin), [])

    def test_a_dot_beads_that_is_a_link_out_of_the_directory_is_refused(self):
        beads_project(self.a.owner)
        (self.a.beads / ".beads").symlink_to(self.a.owner / ".beads")
        self.assertEqual(self.serve().request("GET", "/api/tickets")[0], 503)
        self.assertEqual(calls(self.bin), [])

    def test_a_link_in_place_of_the_database_or_its_metadata_is_refused(self):
        beads_project(self.a.owner)
        beads_project(self.a.beads)
        server = self.serve()
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)
        before = len(calls(self.bin))
        mine = self.a.beads / ".beads"
        for name in ("embeddeddolt", "metadata.json"):
            real = mine / name
            moved = mine / (name + "-moved")
            real.rename(moved)
            try:
                real.symlink_to(self.a.owner / ".beads" / name)         # the owner's, which looks just as finished
                for method, path in (("GET", "/api/tickets"), ("GET", "/api/tickets/tk-abc")):
                    self.assertEqual(server.request(method, path)[0], 503, (name, path))
            finally:
                real.unlink()
                moved.rename(real)
        self.assertEqual(len(calls(self.bin)), before, "bd was not run through either link")
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)

    def test_once_it_is_set_up_it_works_without_a_restart(self):
        server = self.serve()
        self.assertEqual(server.request("GET", "/api/tickets")[0], 503)
        beads_project(self.a.beads)
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class OwnerInstanceUnchangedTest(unittest.TestCase):
    """The owner's own instance: its directory, its role, and none of the guest rules."""

    def test_the_owner_instance_runs_bd_in_its_own_directory_with_no_pinned_project(self):
        a = Area()
        bin_ = tempfile.mkdtemp()
        self.addCleanup(a.cleanup)
        self.addCleanup(shutil.rmtree, bin_, True)
        server = Server(env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(bin_), "WRITER_TICKETS": "1", "WRITER_TICKETS_DIR": str(a.owner),
                                   "WRITER_GUEST_TICKETS_DIR": str(a.beads), "BEADS_DIR": "/elsewhere", "BEADS_DB": "/x.db"})
        self.addCleanup(server.stop)
        self.assertEqual(server.request("GET", "/api/tickets")[0], 200)        # no .beads in the owner's directory needed
        made = calls(bin_)
        self.assertEqual(os.path.realpath(made[0]["cwd"]), str(a.owner))
        self.assertIsNone(made[0]["beads_dir"])
        self.assertFalse(set(made[0]["env"]) & {"BEADS_DIR", "BEADS_DB", "BD_DB"})


REAL_GIT_CONFIG = "[user]\n\tname = Real Person\n\temail = real.person@example.test\n"


def init_project(path: Path, prefix: str, home: Path):
    """A real beads project, made the way the README says: non-interactive, no agent files, no hooks."""
    env = {**os.environ, "BD_NON_INTERACTIVE": "1", "GIT_CONFIG_GLOBAL": "/dev/null", **quiet_home(home)}
    subprocess.run(["git", "init", "-q", str(path)], check=True, env=env)          # without it bd init joins a project above
    done = subprocess.run([real_bd(), "init", "--prefix", prefix, "--non-interactive", "--skip-agents", "--skip-hooks", "--quiet"],
                          cwd=path, env=env, capture_output=True, text=True, timeout=120)
    if done.returncode != 0:
        raise unittest.SkipTest("bd init failed here: " + done.stderr.strip()[:200])


def bd_in(where: Path, home: Path, *args, **env):
    out = subprocess.run([real_bd(), *args, "--json"], cwd=where, capture_output=True, text=True, timeout=60,
                         env={**os.environ, "BD_NON_INTERACTIVE": "1", "GIT_CONFIG_GLOBAL": "/dev/null", **quiet_home(home), **env})
    return out


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
@unittest.skipIf(real_bd() is None or shutil.which("git") is None, "needs bd and git on PATH")
class RealGuestBeadsTest(unittest.TestCase):
    """The real bd. A guest's tickets land in the guest's project and nowhere else, and the real user's git
    identity and home are not touched. The instance has no token, so its requests arrive as the owner role (the
    guest role is covered with the stand-in bd in GuestTicketsTest); bd is called the same way for both. On a
    guest instance the owner's browser shares the guest's rate allowance and quota, as it shares the tickets."""

    @classmethod
    def setUpClass(cls):
        cls.a = Area()
        cls.scratch_home = cls.a.top / "scratch-home"
        cls.scratch_home.mkdir()
        # the machine's user: a home with a git identity in it, and a user name, as the owner's unit would carry
        cls.real_home = cls.a.top / "real-home"
        cls.real_home.mkdir()
        (cls.real_home / ".gitconfig").write_text(REAL_GIT_CONFIG)
        for path, prefix in ((cls.a.owner, "own"), (cls.a.area, "up"), (cls.a.beads, "gst")):
            init_project(path, prefix, cls.scratch_home)
        cls.server = Server(signed_in=True, env_extra={**SAFE_ENV, **cls.a.environ(WRITER_TICKETS_DIR=str(cls.a.owner), HOME=str(cls.real_home),
                                                                  USER="realuser", LOGNAME="realuser", WRITER_OWNER_NAME="Holly")})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.a.cleanup()

    def cli(self, where, *args):
        out = bd_in(where, self.scratch_home, *args)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_the_guests_tickets_land_in_the_guests_project_only(self):
        status, raw, _ = self.server.request("POST", "/api/tickets", {"title": "--db=/elsewhere", "labels": ["a"]})
        made = json.loads(raw)
        self.assertEqual(status, 200, raw)
        self.assertTrue(made["id"].startswith("gst-"), made["id"])
        self.assertEqual(self.server.request("POST", f"/api/tickets/{made['id']}/close", {"reason": "done"})[0], 200)
        here = [t["id"] for t in self.cli(self.a.beads, "list", "--all")]        # (other tests add to it, in no set order)
        self.assertIn(made["id"], here)
        self.assertTrue(all(i.startswith("gst-") for i in here), here)
        self.assertEqual(self.cli(self.a.owner, "list", "--all"), [])
        self.assertEqual(self.cli(self.a.area, "list", "--all"), [])
        listed = json.loads(self.server.request("GET", "/api/tickets")[1])["tickets"]
        self.assertEqual(sorted(t["id"] for t in listed), sorted(here))

    def test_the_machines_identity_does_not_reach_the_guests_tickets_and_its_home_is_untouched(self):
        status, raw, _ = self.server.request("POST", "/api/tickets", {"title": "who am i", "description": "d"})
        self.assertEqual(status, 200, raw)
        tid = json.loads(raw)["id"]
        self.assertEqual(self.server.request("POST", f"/api/tickets/{tid}/comment", {"text": "hello"})[0], 200)
        self.assertEqual(self.server.request("POST", f"/api/tickets/{tid}/note", {"text": "n"})[0], 200)
        shown = self.cli(self.a.beads, "show", tid, "--include-comments")[0]
        made_by = json.dumps(shown)
        for secret in ("Real Person", "real.person@example.test", "realuser", "jeanh"):
            self.assertNotIn(secret, made_by)
        self.assertEqual(shown["created_by"], "Holly")
        self.assertEqual([c["author"] for c in shown["comments"]], ["Holly"])
        # whatever else is in the record (an owner field) carries nothing of the real user
        self.assertEqual(sorted(p.name for p in self.real_home.iterdir()), [".gitconfig"], "nothing was written under the real home")
        self.assertEqual((self.real_home / ".gitconfig").read_text(), REAL_GIT_CONFIG)
        self.assertTrue((self.a.beads / ".home").is_dir())

    def test_bd_is_told_not_to_report_and_leaves_no_event_files_behind(self):
        home = self.a.beads / ".home"
        tid = json.loads(self.server.request("POST", "/api/tickets", {"title": "quiet"})[1])["id"]
        self.assertEqual(self.server.request("GET", "/api/tickets")[0], 200)
        self.assertEqual(self.server.request("GET", f"/api/tickets/{tid}")[0], 200)
        self.assertEqual(self.server.request("POST", f"/api/tickets/{tid}/comment", {"text": "c"})[0], 200)
        config = (home / ".config" / "bd" / "config.yaml").read_text()
        self.assertRegex(config, r"(?m)^metrics:\n\s+disabled: true$")
        self.assertNotIn("disabled: false", config)
        self.assertEqual([str(p) for p in home.rglob("*.evtq")], [], "bd spools one event file a call when it reports")

    def test_control_a_bd_with_no_config_does_spool_events(self):
        """So the test above is not passing for want of anything to spool. The endpoint is pointed at a closed local port."""
        home, project = self.a.top / "chatty-home", self.a.top / "chatty"
        for d in (home, project):
            d.mkdir()
        env = {**os.environ, "BD_NON_INTERACTIVE": "1", "HOME": str(home), "XDG_CONFIG_HOME": str(home / ".config"),
               "GIT_CONFIG_GLOBAL": "/dev/null", "BEADS_METRICS_ENDPOINT": "http://127.0.0.1:9/"}
        subprocess.run(["git", "init", "-q", str(project)], check=True, env=env)
        done = subprocess.run([real_bd(), "init", "--prefix", "cht", "--non-interactive", "--skip-agents", "--skip-hooks", "--quiet"],
                              cwd=project, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr)
        subprocess.run([real_bd(), "list", "--json"], cwd=project, env=env, capture_output=True, text=True, timeout=60)
        self.assertNotEqual(list(home.rglob("*.evtq")), [])
        self.assertIn("disabled: false", (home / ".config" / "bd" / "config.yaml").read_text())

    def test_control_without_the_isolation_bd_does_pick_the_git_identity_up(self):
        """So the test above is not passing for want of anything to leak."""
        home, project = self.a.top / "control-home", self.a.top / "control"
        home.mkdir()
        project.mkdir()
        (home / ".gitconfig").write_text(REAL_GIT_CONFIG)
        env = {**os.environ, "BD_NON_INTERACTIVE": "1", **quiet_home(home)}
        env.pop("GIT_CONFIG_GLOBAL", None)
        env.pop("BEADS_ACTOR", None)
        subprocess.run(["git", "init", "-q", str(project)], check=True, env=env)
        done = subprocess.run([real_bd(), "init", "--prefix", "ctl", "--non-interactive", "--skip-agents", "--skip-hooks", "--quiet"],
                              cwd=project, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr)
        made = subprocess.run([real_bd(), "create", "--title=control", "--json"], cwd=project, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(made.returncode, 0, made.stderr)
        self.assertIn("Real Person", made.stdout)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
@unittest.skipIf(real_bd() is None or shutil.which("git") is None, "needs bd and git on PATH")
class RealBdWalkUpTest(unittest.TestCase):
    """Why the writer insists on a finished project. With the real bd: a .beads that is not finished is passed over,
    and a project above it is used, whatever BEADS_DIR says. So the writer refuses it (503) instead."""

    def setUp(self):
        self.a = Area()
        self.addCleanup(self.a.cleanup)
        self.home = self.a.top / "scratch-home"
        self.home.mkdir()
        init_project(self.a.area, "up", self.home)               # a project above the guest's directory, with a ticket in it
        made = bd_in(self.a.area, self.home, "create", "--title=above")
        self.assertEqual(made.returncode, 0, made.stderr)
        self.above = json.loads(made.stdout)["id"]
        (self.a.beads / ".beads").mkdir(mode=0o700)
        (self.a.beads / ".beads" / "metadata.json").write_text('{"database":"dolt","backend":"dolt","dolt_mode":"embedded","dolt_database":"half"}')

    def test_bd_opens_the_project_above_an_unfinished_one_even_when_pinned(self):
        out = bd_in(self.a.beads, self.home, "list", "--all", BEADS_DIR=str(self.a.beads / ".beads"))
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual([t["id"] for t in json.loads(out.stdout)], [self.above], "this is the leak the check prevents")

    def test_the_writer_refuses_it_and_the_tickets_above_are_not_shown(self):
        server = Server(signed_in=True, env_extra={**SAFE_ENV, **self.a.environ(HOME=str(self.home))})
        self.addCleanup(server.stop)
        status, body, _ = server.request("GET", "/api/tickets")
        self.assertEqual(status, 503, body)
        self.assertNotIn(self.above, body)
        self.assertEqual(server.request("POST", "/api/tickets", {"title": "x"})[0], 503)
        # and once it is finished, the guest's list is its own, and empty
        shutil.rmtree(self.a.beads / ".beads")
        init_project(self.a.beads, "gst", self.home)
        self.assertEqual(json.loads(server.request("GET", "/api/tickets")[1])["tickets"], [])


if __name__ == "__main__":
    unittest.main()
