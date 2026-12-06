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
import unittest
import urllib.parse
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from test_auth import Server, auth
from test_school import TOKEN
from test_tickets import calls, fake_bd, real_bd, set_mode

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

    def test_it_may_not_be_where_the_guest_writes(self):
        for inside in (self.a.state, self.a.root, self.a.state / "beads", self.a.root / "beads"):
            inside.mkdir(exist_ok=True)
            self.refused(self.a.environ(WRITER_GUEST_TICKETS_DIR=str(inside)), "overlaps the guest's own state or documents")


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
        server = Server(env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ(**env)})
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
        server = Server(env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), "WRITER_GUEST": "1", "WRITER_TICKETS": "1",
                                   "WRITER_TICKETS_DIR": str(owner)})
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
        # a copy of the owner's unit settings: the owner's directory and variables that point bd at it
        cls.extra_env = {**SAFE_ENV, "WRITER_BD": fake_bd(cls.bin), "WRITER_TICKETS": "1",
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

    def test_a_full_guest_can_close_but_not_add(self):
        import guest
        with mock.patch.object(guest, "admit", return_value=guest._refuse("full", 507)) as admit:
            self.assertEqual(guest.check_write("POST", "/api/tickets", {"content-type": "application/json", "content-length": "5"}).status_code, 507)
            self.assertEqual(guest.check_write("PATCH", "/api/tickets/tk-abc", {"content-type": "application/json", "content-length": "5"}).status_code, 507)
            self.assertIsNone(guest.check_write("POST", "/api/tickets/tk-abc/close", {"content-type": "application/json", "content-length": "5"}))
            self.assertIsNone(guest.check_write("POST", "/api/tickets/tk-abc/reopen", {"content-type": "application/json", "content-length": "5"}))
            self.assertEqual(admit.call_count, 2)

    def test_the_guests_beads_count_towards_its_quota(self):
        import guest
        with mock.patch.object(siteconfig, "GUEST_TICKETS", True), mock.patch.object(siteconfig, "TICKETS_DIR", str(self.a.beads)):
            self.assertIn(self.a.beads.resolve(), guest.storage_dirs())
        with mock.patch.object(siteconfig, "GUEST_TICKETS", False):
            self.assertNotIn(self.a.beads.resolve(), guest.storage_dirs())


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestProjectNotSetUpTest(unittest.TestCase):
    """A guest directory with no beads project of its own would let bd climb to one above it."""

    def setUp(self):
        self.a = Area()
        self.bin = tempfile.mkdtemp()
        self.addCleanup(self.a.cleanup)
        self.addCleanup(shutil.rmtree, self.bin, True)

    def serve(self):
        server = Server(env_extra={**SAFE_ENV, "WRITER_BD": fake_bd(self.bin), **self.a.environ()})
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

    def test_a_dot_beads_that_is_a_link_out_of_the_directory_is_refused(self):
        beads_project(self.a.owner)
        (self.a.beads / ".beads").symlink_to(self.a.owner / ".beads")
        self.assertEqual(self.serve().request("GET", "/api/tickets")[0], 503)
        self.assertEqual(calls(self.bin), [])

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


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
@unittest.skipIf(real_bd() is None or shutil.which("git") is None, "needs bd and git on PATH")
class RealGuestBeadsTest(unittest.TestCase):
    """The real bd: a guest's tickets land in the guest's project, not in the project that sits above it
    (which bd would otherwise find first by climbing) and not in the owner's."""

    @classmethod
    def setUpClass(cls):
        cls.a = Area()
        env = {**os.environ, "BD_NON_INTERACTIVE": "1", "HOME": str(cls.a.top / "home")}
        (cls.a.top / "home").mkdir()
        for path, prefix in ((cls.a.owner, "own"), (cls.a.area, "up"), (cls.a.beads, "gst")):
            subprocess.run(["git", "init", "-q", str(path)], check=True, env=env)
            init = subprocess.run([real_bd(), "init", "--prefix", prefix, "--non-interactive", "--quiet"], cwd=path, env=env,
                                  capture_output=True, text=True, timeout=120)
            if init.returncode != 0:
                cls.a.cleanup()
                raise unittest.SkipTest("bd init failed here: " + init.stderr.strip()[:200])
        cls.server = Server(env_extra={**SAFE_ENV, **cls.a.environ(WRITER_TICKETS_DIR=str(cls.a.owner), HOME=str(cls.a.top / "home"))})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.a.cleanup()

    def cli(self, where, *args):
        out = subprocess.run([real_bd(), *args, "--json"], cwd=where, capture_output=True, text=True, timeout=60,
                             env={**os.environ, "HOME": str(self.a.top / "home"), "BD_NON_INTERACTIVE": "1"})
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_the_guests_tickets_land_in_the_guests_project_only(self):
        status, raw, _ = self.server.request("POST", "/api/tickets", {"title": "--db=/elsewhere", "labels": ["a"]})
        made = json.loads(raw)
        self.assertEqual(status, 200, raw)
        self.assertTrue(made["id"].startswith("gst-"), made["id"])
        self.assertEqual(self.server.request("POST", f"/api/tickets/{made['id']}/close", {"reason": "done"})[0], 200)
        self.assertEqual([t["id"] for t in self.cli(self.a.beads, "list", "--all")], [made["id"]])
        self.assertEqual(self.cli(self.a.owner, "list", "--all"), [])
        self.assertEqual(self.cli(self.a.area, "list", "--all"), [])
        listed = json.loads(self.server.request("GET", "/api/tickets")[1])["tickets"]
        self.assertEqual([t["id"] for t in listed], [made["id"]])


if __name__ == "__main__":
    unittest.main()
