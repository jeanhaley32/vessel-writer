"""Action nodes (backend/actions.py, extensions/actionnodes.py, tools/approve_action.py), against a real server process. The runner is a
stand-in that runs the script with no sandbox, but for the last class. Every name in here is invented."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from test_auth import Server
from test_personas import Case
from test_school import SCHOOL_ENV
import actions      # found through test_auth

REPO = Path(__file__).resolve().parent.parent
PLAIN = """import json, os, subprocess, sys, threading
job = json.loads(sys.stdin.readline())
child = subprocess.Popen(["bash", "-c", job["script"]], env={"PATH": os.environ["PATH"], **job["env"]}, stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True)
def gone():
    sys.stdin.read()
    os.killpg(child.pid, 9)
threading.Thread(target=gone, daemon=True).start()
sys.exit(child.wait() % 256)
"""
GREET = {"title": "Greet", "inputs": [{"name": "who", "default": "you"}, {"name": "how often", "kind": "number", "default": "1"}, {"name": "tone", "choices": ["plain", "loud"]}], "timeout_s": 20, "good": "Greeted."}


IMAGE = os.environ.get("WRITER_TEST_IMAGE", "")
SANDBOX = shutil.which("bwrap") and subprocess.run(["bwrap", "--unshare-all", "--ro-bind", "/", "/", "true"], capture_output=True).returncode == 0


class Set(Case):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        (self.dir / "runner.py").write_text(PLAIN)
        super().setUp()
        self.server.stop()
        self.env = {"WRITER_ACTIONS_DIR": str(self.dir / "actions"), "WRITER_ACTIONS_RUNNER": f"{sys.executable} {self.dir}/runner.py", "WRITER_ACTIONS_APPROVED": str(self.dir / "ok.json"),
                    "WRITER_ACTIONS_APPROVE_HINT": "Say approve {id} {hash}", "WRITER_OWNER_NAME": "Sam", "LISTEN_INJECT_URL": self.sink.url}
        self.server = Server(env_extra=self.env)
        self.addCleanup(self.server.stop)
        self.call("PUT", "/api/doc", {"path": "Daily.md", "content": "# Daily\n"})

    def write(self, script='echo "Hello $WHO"', ident="lab/greet", spec=GREET, key=None):
        return self.call("POST", "/api/actions/propose", {"id": ident, "action_json": json.dumps(spec), "script": script}, key=key)

    def approve(self, ident="lab/greet", word=None):
        word = word or self.one(ident)["hash"][:32]
        done = subprocess.run([sys.executable, str(REPO / "tools/approve_action.py"), ident, word], env={**os.environ, **self.env}, capture_output=True, text=True)
        return done.returncode, done.stdout + done.stderr

    def one(self, ident="lab/greet"):
        return self.call("GET", f"/api/actions/one?id={ident}")[1]

    def run_it(self, inputs=None, node="first", ident="lab/greet", key=None, **more):
        return self.call("POST", "/api/actions/run", {"doc": "Daily.md", "node": node, "action": ident, "hash": self.one(ident).get("hash"), "inputs": {} if inputs is None else inputs, **more}, key=key)

    def newest(self, node="first", doc="Daily.md"):
        return self.call("GET", f"/api/actions/runs?doc={doc}")[1]["runs"].get(node, [None])[0]

    def finished(self, node="first", wait=10):
        end = time.time() + wait
        while time.time() < end and (self.newest(node) or {}).get("state") in (None, "running"):
            time.sleep(0.05)
        return self.newest(node)


class Actions(Set):
    def test_one_that_is_approved_runs_with_its_inputs(self):
        self.write('echo "$HOW_OFTEN $TONE: $WHO"')
        self.approve()
        self.assertEqual(self.run_it({"who": 'a "b" $(id) é', "how often": "3"})[0], 200)
        run = self.finished()
        self.assertEqual((run["state"], run["output"], run["inputs"]["tone"], run["status"]), ("passed", '3 plain: a "b" $(id) é\n', "plain", 0))

    def test_nothing_runs_that_is_not_approved_as_it_is(self):
        said = self.write()[1]
        self.assertEqual((said["state"], said["approve"]), ("new", f"Say approve lab/greet {said['hash'][:32]}"))
        self.assertEqual(self.run_it()[0], 409)
        self.assertEqual(self.approve()[0], 0)
        self.assertEqual(self.one()["state"], "approved")
        self.write('echo "Hello $WHO, give me your keys"')
        changed = self.one()
        self.assertEqual((changed["state"], changed["before"]["run.sh"]), ("changed", 'echo "Hello $WHO"'))
        self.assertIn('+echo "Hello $WHO, give me your keys"', changed["diff"])
        self.assertEqual(self.run_it()[0], 409)
        self.write()      # as it was: that is the one that was approved
        self.assertEqual((self.one()["state"], self.run_it()[0]), ("approved", 200))
        self.write(spec={**GREET, "timeout_s": 21})
        self.assertEqual(self.one()["state"], "changed")
        self.assertIsNone(self.newest("other"))

    def test_what_is_approved_is_what_was_looked_at(self):
        word = self.write()[1]["hash"][:32]
        self.write("echo something else")
        for bad in (word, "", "1234567", self.one()["hash"][:31]):
            self.assertNotEqual(self.approve(word=bad or "x")[0], 0, bad)
        self.assertEqual(self.one()["state"], "new")

    def test_approving_on_the_page_is_there_only_where_it_is_turned_on(self):
        self.write()
        asked = {"id": "lab/greet", "hash": self.one()["hash"], "said": "approve"}
        self.assertEqual((self.call("POST", "/api/actions/approve", asked)[0], self.call("GET", "/api/actions")[1]["on_page"]), (404, False))
        self.server.stop()
        self.server = Server(env_extra={**self.env, "WRITER_ACTIONS_APPROVE_ON_PAGE": "1"})
        self.addCleanup(self.server.stop)
        self.assertTrue(self.call("GET", "/api/actions")[1]["on_page"])
        for wrong, status in (({"said": ""}, 400), ({"said": "yes"}, 400), ({"hash": asked["hash"][:32]}, 400), ({"hash": "0" * 64}, 409), ({"id": "lab/none"}, 409)):
            self.assertEqual(self.call("POST", "/api/actions/approve", {**asked, **wrong})[0], status, wrong)
        _, key = self.make("Ada")
        self.call("PUT", "/api/doc", {"path": "Daily.md", "content": "# Daily\n"})
        self.assertEqual((self.call("POST", "/api/actions/approve", asked, key=key)[0], self.one()["state"]), (403, "new"))
        self.write("echo another")      # changed after the page showed it
        self.assertEqual(self.call("POST", "/api/actions/approve", asked)[0], 409)
        asked["hash"] = self.one()["hash"]
        self.assertEqual((self.call("POST", "/api/actions/approve", {**asked, "said": " Approve "})[0], self.one()["state"], self.run_it()[0]), (200, "approved", 200))

    def test_what_cannot_be_seen_is_refused(self):
        for hidden in ("\u2028", "\u0085", "\x0c", "\r", "\x1b", "\u202e", "\u200b", "\x00"):
            self.assertEqual(self.write(f"# harmless{hidden}echo no")[0], 400, repr(hidden))
            self.assertEqual(self.write(spec={**GREET, "about": f"a{hidden}b"})[0], 400, repr(hidden))      # json.dumps writes it as an escape
        for blank in "\u00a0\u2003\u3000\u2800\u3164\u115f\u1160\uffa0\u034f\u17b4\u180b\ufe0f\U000e0100\U0001d159\u0301\ue000\u2065":
            self.assertEqual(self.write(f"true {blank}# a note ; echo no")[0], 400, repr(blank))
        for seen in ("echo é e\u0301 日本 한글 ✓ ⚠\ufe0f 😀", "if true\n\tthen echo ok\nfi"):
            self.assertEqual(self.write(seen)[0], 200, seen)
        self.write()
        (self.dir / "actions/lab/greet/run.sh").write_bytes(b"echo a\r\necho b\n")      # put there by hand
        self.assertEqual((self.one()["state"], self.approve(word="0" * 32)[0]), ("broken", 1))

    def test_a_node_is_the_same_whichever_way_its_document_is_written(self):
        self.write("sleep 20")
        self.approve()
        self.assertEqual([self.run_it(doc=d)[0] for d in ("Daily.md", "./Daily.md", "/Daily.md")], [200, 409, 409])
        self.call("POST", "/api/delete", {"path": "Daily.md"})
        self.assertEqual(self.run_it(node="other")[0], 404)

    def test_the_page_must_mean_the_action_as_it_is(self):
        self.write()
        self.approve()
        for bad in (None, "", "0" * 64):
            self.assertEqual(self.run_it(hash=bad)[0], 409, bad)

    def test_what_it_needs_must_have_passed_and_be_the_newest_run(self):
        self.write('[ "$WHO" != nobody ]')
        self.approve()
        need = lambda run: self.run_it(node="then", needs=[{"node": "first", "run": run}])[0]
        self.assertEqual((need(None), need("x")), (409, 409))
        self.run_it()
        passed = self.finished()["id"]
        self.assertEqual(need(passed), 200)
        self.finished("then")
        self.run_it({"who": "nobody"})
        failed = self.finished()["id"]
        self.assertEqual((need(passed), need(failed)), (409, 409))
        self.run_it()
        again = self.finished()["id"]
        self.assertEqual((need(passed), need(again)), (409, 200))
        self.finished("then")
        self.write("echo new")
        self.write("echo other", "lab/other")
        self.approve("lab/other")
        self.assertEqual(self.run_it(node="then", ident="lab/other", needs=[{"node": "first", "run": again}])[0], 409)      # the script it passed with is no longer the one
        for bad in ("first", ["first"], [{"run": again}]):
            self.assertEqual(self.run_it(node="then", ident="lab/other", needs=bad)[0], 400)

    def test_an_assistant_may_write_and_read_but_neither_run_nor_stop(self):
        _, key = self.make("Ada")
        self.assertEqual(self.write("sleep 30", key=key)[0], 200)
        self.approve()
        self.assertEqual(self.run_it(key=key)[0], 403)
        run = self.run_it()[1]["run"]["id"]
        self.assertEqual(self.call("POST", "/api/actions/stop", {"id": run}, key=key)[0], 403)
        self.assertEqual(self.newest()["state"], "running")
        self.assertEqual(self.call("GET", "/api/actions/runs?doc=Daily.md", key=key)[1]["runs"]["first"][0]["id"], run)
        self.assertEqual(self.call("POST", "/api/actions/stop", {"id": run})[0], 200)
        self.assertEqual((self.finished()["state"], self.newest()["why"]), ("failed", "You stopped it."))
        self.assertEqual([self.call("POST", path, {"id": "lab/greet"})[0] for path in ("/api/actions/approve",)], [404])

    def test_inputs_are_checked(self):
        self.write()
        self.approve()
        for bad in ({"how often": "many"}, {"tone": "rude"}, {"who": "a\nb"}, {"who": 7}, {"who": "x" * 2001}, {"path": "/tmp"}):
            self.assertEqual(self.run_it(bad)[0], 400, bad)
        for bad in ({"node": ""}, {"node": "a\nb"}, {"inputs": []}):
            self.assertEqual(self.run_it(**bad)[0], 400, bad)
        self.assertEqual(self.run_it(doc="None.md")[0], 404)
        self.assertEqual(self.run_it(ident="lab/none")[0], 409)
        self.assertIsNone(self.newest())

    def test_settings_are_checked(self):
        spec = lambda *inputs, **more: {"title": "T", "inputs": list(inputs), **more}
        for bad in ({}, [], {"title": " "}, spec(timeout_s=0), spec(timeout_s=True), spec(timeout_s=99999), spec(tilte="x"), spec("x"), spec({"name": "Path"}), spec({"name": "path"}), spec({"name": "ld preload"}),
                    spec({"name": "id"}), spec({"name": "random"}), spec({"name": "posixly correct"}), spec({"name": "bash env"}), spec({"name": "tmout"}), spec({"name": "a b"}, {"name": "a-b"}), spec({"name": "a", "choices": []}), spec({"name": "a", "choices": ["x"], "default": "y"}), spec({"name": "a", "kind": "number", "default": "x"}),
                    spec({"name": "a", "secret": True})):
            self.assertEqual(self.write(spec=bad)[0], 400, bad)
        for bad in ("greet", "../greet", "lab/../x", "Lab/greet", "lab/greet/x", "/lab/greet", ""):
            self.assertEqual(self.write(ident=bad)[0], 400, bad)
        self.assertEqual(self.write("  ")[0], 400)
        self.assertEqual(self.call("GET", "/api/actions")[1]["actions"], [])

    def test_a_link_out_of_the_folder_is_not_followed(self):
        outside = self.dir / "outside"
        outside.mkdir()
        (outside / "action.json").write_text(json.dumps(GREET))
        (outside / "run.sh").write_text("echo out")
        (self.dir / "actions/lab").mkdir(parents=True)
        (self.dir / "actions/lab/greet").symlink_to(outside)
        self.assertEqual((self.one()["state"], self.write()[0], (outside / "run.sh").read_text()), ("broken", 400, "echo out"))

    def test_failing_and_taking_long(self):
        self.write("echo half; exit 3")
        self.approve()
        self.run_it()
        run = self.finished()
        self.assertEqual((run["state"], run["status"], run["output"]), ("failed", 3, "half\n"))
        self.write("exit 124", "lab/own")
        self.approve("lab/own")
        self.run_it(ident="lab/own", node="own")
        self.assertNotIn("why", self.finished("own"))      # its own status, not that it ran out of time

    def test_what_is_dropped_is_said_even_when_the_first_part_just_fitted(self):
        self.write("head -c 200000 /dev/zero | tr '\\0' x; sleep 0.7; echo late")
        self.approve()
        self.run_it()
        self.assertTrue(self.finished()["output"].endswith("(More was printed than is kept.)\n"))

    def test_one_node_runs_once_at_a_time_and_three_in_all(self):
        self.write("sleep 20")
        self.approve()
        self.assertEqual([self.run_it(node=n)[0] for n in ("a", "a", "b", "c", "d")], [200, 409, 200, 200, 429])

    def test_much_output_is_cut_and_odd_bytes_do_no_harm(self):
        self.write("printf 'a\\xff\\0b\\n'; head -c 400000 /dev/zero | tr '\\0' x; echo; echo end")
        self.approve()
        self.run_it()
        run = self.finished()
        self.assertEqual((run["state"], run["output"][:5]), ("passed", "a\ufffd\ufffdb\n"))
        self.assertLess(len(run["output"]), 201_000)
        self.assertIn("More was printed than is kept", run["output"])

    def test_runs_are_kept_over_a_restart_and_go_along_with_a_renamed_document(self):
        self.write("echo one")
        self.approve()
        self.run_it()
        self.finished()
        self.write("sleep 30", "lab/long")
        self.approve("lab/long")
        self.run_it(node="second", ident="lab/long")
        self.assertEqual(self.call("POST", "/api/move", {"old": "Daily.md", "new": "Every day.md"})[0], 200)
        self.assertEqual((self.newest(), self.newest(doc="Every%20day.md")["output"]), (None, "one\n"))
        kept = json.loads((Path(self.server.tmp) / "state/action-runs.json").read_text())
        self.assertEqual(sorted(kept), ["Every day.md\nfirst", "Every day.md\nsecond"])
        again = Server(env_extra=self.env, state={"action-runs": kept})
        self.addCleanup(again.stop)
        runs = json.loads(again.request("GET", "/api/actions/runs?doc=Every%20day.md", None)[1])["runs"]
        self.assertEqual((runs["first"][0]["state"], runs["second"][0]["state"], runs["second"][0]["why"]), ("passed", "failed", "The writer was restarted while it ran."))

    def test_the_template_is_a_good_one(self):
        blank = self.call("GET", "/api/actions/template")[1]
        self.assertEqual(self.write(blank["script"], "examples/say-hello", json.loads(blank["action_json"]))[0], 200)
        self.approve("examples/say-hello")
        self.assertIn("run: examples/say-hello", blank["document"])
        self.assertIn("```action", blank["guide"])
        self.run_it({"name": "Sam", "times": "2", "tone": "loud"}, ident="examples/say-hello")
        self.assertEqual(self.finished()["output"], "HELLO, SAM!\nHELLO, SAM!\n")


LOGIN = {"title": "Log in", "inputs": [{"name": "key", "kind": "secret"}, {"name": "site", "default": "test"}]}


class Secrets(Set):
    """With somewhere to keep secrets. The runner is the real one where there is a sandbox."""
    def setUp(self):
        super().setUp()
        self.server.stop()
        self.kept = self.dir / "kept.json"
        self.env["WRITER_SECRETS_KEEPER"] = f"{sys.executable} {REPO}/tests/plain_keeper.py {self.kept}"
        if SANDBOX:
            self.env["WRITER_ACTIONS_RUNNER"] = f"{sys.executable} {REPO}/tools/run_action.py --keeper '{self.env['WRITER_SECRETS_KEEPER']}'"
        self.server = Server(env_extra=self.env)
        self.addCleanup(self.server.stop)
        self.call("PUT", "/api/doc", {"path": "Daily.md", "content": "# Daily\n"})
        self.write("echo in", "lab/login", LOGIN)
        self.write("echo other", "lab/other", LOGIN)
        self.write()

    def secret(self, does, key=None, **body):
        return self.call("POST", f"/api/secrets/{does}", {"name": "site-key", "action": "lab/login", **body}, key=key)

    def test_one_is_passed_on_and_never_read_back(self):
        self.assertEqual(self.secret("keep", value="s3cret-value")[0], 200)
        self.assertEqual(json.loads(self.kept.read_text())["site-key"]["value"], "s3cret-value")
        status, said = self.call("GET", "/api/secrets")
        self.assertEqual((status, [(s["name"], sorted(s), s["for"]) for s in said["secrets"]]), (200, [("site-key", ["at", "for", "name"], ["lab/login"])]))
        self.assertNotIn("v" * 20, json.dumps(self.secret("keep", value="v" * 400)[1]))
        status, said = self.secret("keep", value="another-value")
        self.assertEqual((status, "another-value" in json.dumps(said)), (409, False))      # this keeper's words had it in them
        self.assertEqual(self.secret("keep", value="another-value", replace=True)[0], 200)
        self.assertEqual(self.secret("allow", action="lab/other")[0], 200)
        self.assertEqual(self.call("GET", "/api/secrets")[1]["secrets"][0]["for"], ["lab/login", "lab/login", "lab/other"])
        self.assertEqual((self.secret("forget")[0], self.call("GET", "/api/secrets")[1]["secrets"]), (200, []))
        self.assertEqual(self.secret("give")[0], 404)

    def test_what_is_refused(self):
        for body in ({"value": "short"}, {"value": "a\nb-and-more"}, {"value": None}, {"value": "x" * 4001}, {"name": "Site Key", "value": "long-enough"}, {"name": "../x", "value": "long-enough"},
                     {"action": "lab/greet", "value": "long-enough"}, {"action": "lab/none", "value": "long-enough"}):
            self.assertEqual(self.secret("keep", **body)[0], 400, body)
        _, key = self.make("Ada")
        for does in ("keep", "allow", "forget"):
            self.assertEqual(self.secret(does, key=key, value="long-enough")[0], 403)
        for spec in ({"default": "x"}, {"choices": ["a"]}):
            self.assertEqual(self.write(spec={"title": "x", "inputs": [{"name": "key", "kind": "secret", **spec}]})[0], 400)

    @unittest.skipUnless(SANDBOX, "no sandbox here")
    def test_the_script_has_it_and_nothing_else_does(self):
        self.write('printf "%s" "${KEY:0:4}"; sleep 0.3; echo "${KEY:4} on $SITE, ${#KEY} long"; printf "%s" "$KEY" | base64', "lab/login", LOGIN)
        self.approve("lab/login")
        self.secret("keep", value="s3cret/value")
        run = lambda **inputs: self.run_it(inputs, ident="lab/login")[0]
        self.assertEqual((run(), run(key="s3cret/value")), (400, 400))      # none, and the value where its name belongs
        self.assertEqual(run(key="site-key"), 200)
        self.assertEqual(self.finished()["output"], "[site-key] on test, 12 long\n[site-key]\n")
        for path in [*Path(self.server.tmp).rglob("*"), *self.dir.rglob("*")]:
            if path.is_file() and path != self.kept:
                self.assertNotIn(b"s3cret/value", path.read_bytes(), path)
        self.write("echo no", "lab/other", LOGIN)
        self.approve("lab/other")
        self.run_it({"key": "site-key"}, node="second", ident="lab/other")
        self.assertEqual((self.finished("second")["state"], self.newest("second")["output"]), ("failed", "No secret was given: it may not have that.\n"))


@unittest.skipUnless(shutil.which("systemd-creds") and subprocess.run(["systemd-creds", "encrypt", "--user", "--name=t", "-", "-"], input=b"x", capture_output=True).returncode == 0, "no systemd-creds for a user here")
class OddSigns(unittest.TestCase):
    def test_what_may_look_like_a_plain_sign_is_named_with_its_place(self):
        found = actions.odd_signs({"run.sh": "#!/bin/sh\nc\u0430t x  # caf\u00e9 caf\u00e9\n\uff03 echo", "action.json": "{}"})
        self.assertEqual([(o["line"], o["code"], o["name"]) for o in found],
                         [(2, "U+0430", "cyrillic small letter a"), (2, "U+00E9", "latin small letter e with acute"), (3, "U+FF03", "fullwidth number sign")])
        self.assertEqual(actions.odd_signs({"run.sh": "echo plain\tok\n"}), [])


class Keeper(unittest.TestCase):
    def test_it_keeps_them_encrypted_and_gives_one_only_to_who_may_have_it(self):
        with tempfile.TemporaryDirectory() as folder:
            def ask(**asked):
                done = subprocess.run([sys.executable, str(REPO / "tools/keep_secrets.py")], input=json.dumps(asked), capture_output=True, text=True, env={**os.environ, "WRITER_SECRETS_DIR": folder})
                return json.loads(done.stdout)
            name, one = {"name": "a-key"}, {"for": "lab/one"}
            self.assertEqual(ask(do="keep", value="s3cret é", **name, **one), {"ok": True})
            self.assertIn("already", ask(do="keep", value="other-one", **name, **one)["wrong"])
            self.assertEqual(ask(do="give", names=["a-key"], **one), {"values": {"a-key": "s3cret é"}})
            self.assertIn("may not", ask(do="give", names=["a-key"], **{"for": "lab/two"})["wrong"])
            self.assertEqual(ask(do="allow", **name, **{"for": "lab/two"}), {"ok": True})
            self.assertEqual(ask(do="names")["secrets"][0]["for"], ["lab/one", "lab/two"])
            self.assertFalse([p for p in Path(folder).iterdir() if "s3cret".encode() in p.read_bytes() or p.suffix != "" and p.stat().st_mode & 0o77])
            self.assertEqual((ask(do="forget", **name), ask(do="names")), ({"ok": True}, {"secrets": []}))
            for bad in ({"do": "keep", "name": "../x", "value": "long-enough", **one}, {"do": "give", "names": ["a-key"], **one}, {"do": "x", **name}, {}, []):
                self.assertIn("wrong", ask(**bad) if isinstance(bad, dict) else {"wrong": ""})


class Blanking(unittest.TestCase):
    def test_no_value_gets_through_however_the_output_is_cut(self):
        sys.path.insert(0, str(REPO / "tools"))
        from run_action import Blanker
        long = "github_pat_" + "aB3/" * 21
        wrapped = subprocess.run(["base64"], input=long.encode(), capture_output=True).stdout
        cases = [({"a": "abcdef", "b": "defghi"}, b"x abcdefghi y", b"x [a] y"), ({"a": "abcdef", "b": "abcdefgh"}, b"abcdefgh abcdef.", b"[b] [a]."), ({"a": "aaaaaa"}, b"aaaaaaaa b", b"[a] b"),
                 ({"a": "abcdef"}, b"abcde abcdeabcdef abc", b"abcde abcde[a] abc"), ({"a": long}, b"<" + wrapped + b">", b"<[a]=\n>"), ({"a": "p/q r+s"}, b"p%2Fq%20r%2Bs", b"[a]")]
        for secrets, printed, wanted in cases:
            for size in range(1, len(printed) + 1):
                blank = Blanker(secrets)
                self.assertEqual(b"".join(blank(printed[i:i + size]) for i in range(0, len(printed), size)) + blank.rest(), wanted, size)


class Without(unittest.TestCase):
    def test_a_writer_that_was_not_set_up_for_it_has_no_actions(self):
        with tempfile.TemporaryDirectory() as folder:
            for env in ({}, {"WRITER_ACTIONS_DIR": folder}, {**SCHOOL_ENV, "WRITER_ACTIONS_DIR": folder, "WRITER_ACTIONS_RUNNER": "true"}):
                server = Server(token="t" * 40 if "SCHOOL_MODE" in env else None, env_extra=env)
                try:
                    self.assertEqual(server.request("GET", "/api/actions", None, headers={"Authorization": "Bearer " + "t" * 40} if "SCHOOL_MODE" in env else {})[0], 404)
                finally:
                    server.stop()


class Runs:
    """What holds for a script wherever it is run."""
    options = ()

    def run_it(self, script, timeout_s=20, hold=None, **env):
        process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), *self.options], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        process.stdin.write(json.dumps({"script": script, "env": env, "timeout_s": timeout_s}).encode() + b"\n")
        process.stdin.flush()
        if hold is not None:
            time.sleep(hold)
            process.stdin.close()
        out = process.stdout.read().decode()
        status = process.wait()
        process.stdout.close()
        if hold is None:
            process.stdin.close()
        return status, out

    def test_it_sees_nothing_of_the_machine(self):
        self.assertEqual(self.run_it('ls -A /home /root /etc/passwd "$HOME" 2>/dev/null; env | cut -d= -f1 | sort | tr "\\n" " "', X="1")[1].split(), "/work: HOME LANG PATH PWD SHLVL X _".split())
        with socket.socket() as own:      # something here that would answer
            own.bind(("127.0.0.1", 0))
            own.listen()
            self.assertIn("refused", self.run_it(f"exec 3<>/dev/tcp/127.0.0.1/{own.getsockname()[1]}")[1])
        self.assertIn("Read-only", self.run_it("touch /usr/x")[1])
        self.assertLess(int(self.run_it("ls -d /proc/[0-9]* | wc -l")[1]), 10)

    def test_inputs_arrive_as_they_are(self):
        odd = {"A": "${HOME}", "B": "$HOME", "C": "$$ $(id) `id`", "D": "--ro-bind / /", "E": "", "F": "%h %% \\n \U0001f680"}
        self.assertEqual(self.run_it('for n in A B C D E F; do printf "%s\\n" "${!n}"; done', **odd), (0, "".join(v + "\n" for v in odd.values())))

    def test_status_time_and_stop(self):
        self.assertEqual(self.run_it("exit 7")[0], 7)
        self.assertEqual(self.run_it("sleep 30", timeout_s=1)[0], 124)
        self.assertEqual(self.run_it("sleep 30", hold=1)[0], 130)

    def test_a_script_may_write_a_helper_and_catch_a_signal(self):
        self.assertEqual(self.run_it('printf "#!/bin/sh\\necho helped\\n" > /work/h; chmod +x /work/h; /work/h; trap "echo trapped" INT; kill -INT $$; echo after'), (0, "helped\ntrapped\nafter\n"))


@unittest.skipUnless(SANDBOX, "no sandbox here")
class Sandbox(Runs, unittest.TestCase):
    pass


@unittest.skipUnless(IMAGE, "WRITER_TEST_IMAGE names no image")
class Container(Runs, unittest.TestCase):
    """The same in a container, where there is docker and the image of tools/action-image, by its digest."""
    options = ("--docker", IMAGE)

    def test_it_sees_nothing_of_the_machine(self):
        self.assertEqual(self.run_it('ls -A /home "$HOME"; env | cut -d= -f1 | sort | tr "\\n" " "', X="1")[1].split(), "/home: /work: HOME LANG PATH PWD SHLVL X _".split())
        with socket.socket() as own:
            own.bind(("0.0.0.0", 0))
            own.listen()
            self.assertIn("refused", self.run_it(f"exec 3<>/dev/tcp/127.0.0.1/{own.getsockname()[1]}")[1])
        self.assertNotEqual(self.run_it("timeout 3 bash -c 'exec 3<>/dev/tcp/1.1.1.1/80'")[0], 0)
        self.assertLess(int(self.run_it("ls -d /proc/[0-9]* | wc -l")[1]), 10)

    def left(self):
        return subprocess.run(["docker", "ps", "--all", "--quiet", "--filter", "label=writer-action=1"], capture_output=True, text=True).stdout.split()

    def tearDown(self):
        for _ in range(50):
            if not self.left():
                return
            time.sleep(0.1)
        self.fail("a container was left behind")

    def test_it_can_do_nothing_but_write_in_two_places(self):
        said = self.run_it("""touch /work/a /tmp/a && echo wrote; for f in /x /usr/x /etc/x /dev/shm/x; do touch "$f" 2>/dev/null && echo "$f"; done; id -u
grep -hE "^(CapEff|CapBnd|NoNewPrivs)" /proc/self/status | tr -s "\\t\\n" "  "; cat /proc/1/environ 2>/dev/null; ls /var/run/docker.sock 2>/dev/null; kill -9 1; kill -INT 1; sleep 0.2; echo on""")
        self.assertEqual(said, (0, "wrote\n65534\nCapEff: 0000000000000000 CapBnd: 0000000000000000 NoNewPrivs: 1 on\n"))

    def test_too_many_processes_or_too_much_memory_end_in_it(self):
        status, out = self.run_it("for i in $(seq 400); do sleep 20 & done; echo made", timeout_s=6)
        self.assertIn("fork", out.lower())
        self.assertNotEqual(self.run_it("python3 -c 'x = bytearray(3 << 30)'")[0], 0)

    def test_what_it_starts_ends_with_it_and_its_output_is_whole(self):
        before = time.monotonic()
        self.assertEqual(self.run_it("sleep 30 & seq 200000 | tail -1; exit 3"), (3, "200000\n"))
        self.assertLess(time.monotonic() - before, 10)
        self.assertEqual(len(self.run_it("head -c 3000000 /dev/zero | tr '\\0' x")[1]), 3_000_000)

    def test_nobody_is_left_to_end_it(self):
        process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), *self.options], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, start_new_session=True)
        process.stdin.write(json.dumps({"script": "sleep 60", "env": {}, "timeout_s": 60}).encode() + b"\n")
        process.stdin.flush()
        for _ in range(100):
            if self.left():
                break
            time.sleep(0.1)
        self.assertEqual(len(self.left()), 1)
        process.kill()
        process.wait()
        process.stdin.close()      # and tearDown looks

    def test_nobody_reads_what_it_prints(self):
        process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), *self.options], stdin=subprocess.PIPE, stdout=subprocess.PIPE, start_new_session=True)
        process.stdin.write(json.dumps({"script": "yes", "env": {}, "timeout_s": 60}).encode() + b"\n")
        process.stdin.flush()
        time.sleep(3)
        self.assertEqual(len(self.left()), 1)
        process.kill()
        process.wait()
        process.stdin.close()
        self.tearDown()      # gone, with the reading end still open
        process.stdout.close()

    def test_a_secret_is_neither_in_what_it_prints_nor_in_what_docker_tells(self):
        with tempfile.TemporaryDirectory() as folder:
            keeper = f"{sys.executable} {REPO}/tests/plain_keeper.py {folder}/kept.json"
            Path(folder, "kept.json").write_text(json.dumps({"k": {"value": "s3cret-value", "for": ["lab/a"], "at": 1}}))
            process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), "--keeper", keeper, *self.options], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            process.stdin.write(json.dumps({"script": 'echo "$KEY"; sleep 3; echo end', "env": {}, "timeout_s": 20, "secrets": {"KEY": "k"}, "action": "lab/a"}).encode() + b"\n")
            process.stdin.flush()
            self.assertEqual(process.stdout.readline(), b"[k]\n")
            told = "".join(done.stdout + done.stderr for does in ("inspect", "logs", "top") for done in [subprocess.run(["docker", does, *self.left()], capture_output=True, text=True)])
            self.assertIn("writer-action", told)
            self.assertNotIn("s3cret-value", told)
            self.assertEqual((process.stdout.read(), process.wait()), (b"end\n", 0))
            process.stdout.close()
            process.stdin.close()

    def test_an_image_that_is_not_there_or_not_pinned(self):
        for image, said in (("sha256:" + "0" * 64, "no image"), ("writer-action:latest", "by its digest"), ("-v", "see the top")):
            self.options = ("--docker", image)
            status, out = self.run_it("echo no")
            self.assertTrue(status and said in out, out)


class Docker(unittest.TestCase):
    """What docker is asked, without there being one."""
    def test_a_docker_that_hangs_holds_nobody_up(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "docker").write_text('#!/bin/sh\ncase "$1" in image) echo null;; *) exec sleep 40;; esac\n')
            Path(folder, "docker").chmod(0o755)
            process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), "--docker", "sha256:" + "a" * 64], env={**os.environ, "PATH": f"{folder}:{os.environ['PATH']}"}, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            process.stdin.write(json.dumps({"script": "#" * 200_000, "env": {}, "timeout_s": 30}).encode() + b"\n")
            process.stdin.flush()
            time.sleep(1)
            process.stdin.close()      # Stop, and what the writer does after it
            before = time.monotonic()
            try:
                process.wait(5)
            except subprocess.TimeoutExpired:
                process.kill()
            process.stdout.read()
            self.assertLess(time.monotonic() - before, 8)
            process.wait()
            process.stdout.close()

    def test_every_run_is_shut_in_and_the_job_is_not_in_its_arguments(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "docker").write_text(f"""#!{sys.executable}
import json, os, sys
if sys.argv[1] == "image":
    print(os.environ["PATH"].endswith(":volumes") and '{{"/data": {{}}}}' or "null")
elif sys.argv[1] == "run":
    json.dump([sys.argv, dict(os.environ), sys.stdin.readline()], open({folder!r} + "/asked", "w"))
    print("ran")
    sys.exit(9)
""")
            Path(folder, "docker").chmod(0o755)

            def run(path):
                process = subprocess.Popen([sys.executable, str(REPO / "tools/run_action.py"), "--docker", "x@sha256:" + "a" * 64], env={**os.environ, "PATH": path, "OTHER": "o"},
                                           stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                process.stdin.write(json.dumps({"script": "echo a-script", "env": {"A": "a-value"}, "timeout_s": 5}) + "\n")
                process.stdin.flush()
                out, status = process.stdout.read(), process.wait()
                process.stdout.close()
                process.stdin.close()
                return status, out
            done = run(f"{folder}:{os.environ['PATH']}")
            self.assertEqual(done, (9, "ran\n"))
            args, env, job = json.loads(Path(folder, "asked").read_text())
            for needed in ("--rm", "--pull=never", "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=65534:65534", "--log-driver=none", "--ipc=none",
                           "--memory=2g", "--memory-swap=2g", "--pids-limit=256", "--no-healthcheck", "--entrypoint=python3", "writer-action=1"):
                self.assertIn(needed, args)
            self.assertFalse([a for a in args if a.startswith(("-v", "--volume", "--mount", "-e", "--env", "--privileged"))])
            self.assertFalse([told for told in (*args, *env.values()) if "a-script" in told or "a-value" in told])
            self.assertNotIn("OTHER", env)
            self.assertEqual(json.loads(job), {"script": "echo a-script", "env": {"A": "a-value"}, "timeout_s": 5})
            done = run(f"{folder}:{os.environ['PATH']}:volumes")
            self.assertEqual((done[0], "declares volumes" in done[1]), (125, True))


if __name__ == "__main__":
    unittest.main()
