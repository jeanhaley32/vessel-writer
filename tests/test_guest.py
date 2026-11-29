"""A guest instance (WRITER_GUEST=1) never serves the admin-only views and
never speaks to the relay as the admin.

    .venv/bin/python -m unittest discover -s tests
"""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from test_auth import Server, auth

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestPageTest(unittest.TestCase):
    def test_guest_gets_no_activity_feed_even_when_enabled(self):
        server = Server(env_extra={"WRITER_GUEST": "1", "ACTIVITY_ENABLED": "1"})
        try:
            status, body, _ = server.request("GET", "/api/activity/stream")
            self.assertEqual((status, body), (204, ""))
        finally:
            server.stop()

    def test_guest_terminal_path_is_refused(self):
        server = Server(env_extra={"WRITER_GUEST": "1"})
        try:
            for path in ("/term", "/term/", "/term/ws", "/term/token", "/api/activity", "/api/activity/other"):
                self.assertEqual(server.request("GET", path)[0], 404, path)
        finally:
            server.stop()

    def test_guest_has_no_lessons(self):
        server = Server(env_extra={"WRITER_GUEST": "1"})
        try:
            for method, path in (("GET", "/lessons"), ("GET", "/lessons/editor"), ("GET", "/api/lessons/status"),
                                 ("POST", "/api/lessons/start"), ("POST", "/api/lessons/say")):
                self.assertEqual(server.request(method, path)[0], 404, path)
            self.assertEqual(server.request("GET", "/api/tree")[0], 200)
        finally:
            server.stop()

    def test_guest_page_hides_the_rail_and_owner_page_does_not(self):
        guest = Server(env_extra={"WRITER_GUEST": "1"})
        try:
            self.assertIn("#rail, #lesson-btn { display: none !important; }", guest.request("GET", "/")[1])
        finally:
            guest.stop()
        owner = Server()
        try:
            self.assertNotIn("#lesson-btn { display: none", owner.request("GET", "/")[1])
            self.assertEqual(owner.request("GET", "/term/")[0], 404)
        finally:
            owner.stop()


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GuestInjectTest(unittest.TestCase):
    def load(self, env):
        with mock.patch.dict(os.environ, env, clear=False):
            for name in ("LISTEN_CONV_ID", "LISTEN_GUEST_SECRET_FILE", "WRITER_GUEST"):
                if name not in env:
                    os.environ.pop(name, None)
            import siteconfig
            importlib.reload(siteconfig)
            from extensions import listening
            return importlib.reload(listening)

    def tearDown(self):
        for name in ("LISTEN_CONV_ID", "LISTEN_GUEST_SECRET_FILE", "WRITER_GUEST"):
            os.environ.pop(name, None)
        import siteconfig
        importlib.reload(siteconfig)
        from extensions import listening
        importlib.reload(listening)

    def test_guest_without_its_own_conversation_sends_nothing(self):
        listening = self.load({"WRITER_GUEST": "1"})
        with mock.patch("urllib.request.urlopen") as urlopen:
            ok, reason = listening._inject("hello")
        self.assertFalse(ok)
        self.assertIn("LISTEN_CONV_ID", reason)
        urlopen.assert_not_called()

    def test_guest_without_a_secret_sends_nothing(self):
        listening = self.load({"WRITER_GUEST": "1", "LISTEN_CONV_ID": "web-guest"})
        with mock.patch("urllib.request.urlopen") as urlopen:
            ok, reason = listening._inject("hello")
        self.assertFalse(ok)
        self.assertIn("secret", reason)
        urlopen.assert_not_called()

    def test_guest_sends_as_itself_with_its_secret(self):
        with tempfile.NamedTemporaryFile("w", suffix=".secret") as f:
            f.write("s" * 40 + "\n")
            f.flush()
            listening = self.load({"WRITER_GUEST": "1", "LISTEN_CONV_ID": "web-guest",
                                   "LISTEN_GUEST_SECRET_FILE": f.name})
            with mock.patch("urllib.request.urlopen") as urlopen:
                ok, _ = listening._inject("hello")
            self.assertTrue(ok)
            req = urlopen.call_args[0][0]
            self.assertEqual(req.get_header("X-relay-guest-secret"), "s" * 40)
            self.assertIn(b'"conv_id": "web-guest"', req.data)

    def test_owner_instance_sends_no_guest_header(self):
        listening = self.load({})
        with mock.patch("urllib.request.urlopen") as urlopen:
            ok, _ = listening._inject("hello")
        self.assertTrue(ok)
        self.assertIsNone(urlopen.call_args[0][0].get_header("X-relay-guest-secret"))


try:
    import http.server
    import json
    import threading
    from test_school import ENV, TOKEN, Keys, jwk, jwt, make_key, sign
except ImportError:
    jwt = None


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class GuestAccessTest(unittest.TestCase):
    """Through Cloudflare the guest's Access login is the only way in."""

    @classmethod
    def setUpClass(cls):
        cls.key = make_key()
        Keys.body = json.dumps({"keys": [jwk(cls.key, "k1")]}).encode()
        cls.keys = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=cls.keys.serve_forever, daemon=True).start()
        cls.server = Server(token=TOKEN, env_extra={
            **ENV, "WRITER_GUEST": "1", "LISTEN_INJECT_URL": "http://127.0.0.1:1/never",
            "ACCESS_CERTS_URL": f"http://127.0.0.1:{cls.keys.server_port}/certs"})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.keys.shutdown()

    def guest(self, method, path, body=None):
        return self.server.request(method, path, body,
                                   headers={"Cf-Access-Jwt-Assertion": sign(self.key), "Cf-Ray": "abc"})

    def test_the_guest_writes_in_his_own_space(self):
        self.assertEqual(self.guest("GET", "/")[0], 200)
        self.assertEqual(self.guest("PUT", "/api/doc", {"path": "notes.md", "content": "hello\n"})[0], 200)
        status, body, _ = self.guest("GET", "/api/doc?path=notes.md")
        self.assertEqual((status, json.loads(body)["content"]), (200, "hello\n"))

    def test_the_guest_cannot_write_as_the_assistant_or_mint_a_session(self):
        for extra in ({"author": "assistant"}, {"external": True}):
            self.assertEqual(self.guest("PUT", "/api/doc", {"path": "x.md", "content": "y", **extra})[0], 400, extra)
        self.assertEqual(self.guest("POST", "/api/login-link")[0], 404)
        self.assertEqual(self.guest("POST", "/api/doc/edit", {"path": "notes.md", "ops": []})[0], 404)
        self.assertEqual(self.guest("POST", "/api/reap")[0], 404)
        self.assertEqual(self.guest("GET", "/lessons")[0], 404)
        self.assertEqual(self.guest("GET", "/term/")[0], 404)

    def test_the_token_is_no_use_through_cloudflare(self):
        for headers in ({"Authorization": f"Bearer {TOKEN}", "Cf-Ray": "abc"}, {"Cf-Ray": "abc"}):
            self.assertEqual(self.server.request("GET", "/api/tree", headers=headers)[0], 404)
            self.assertEqual(self.server.request("GET", "/", headers=headers)[0], 404)
        status, _, _ = self.server.request("POST", "/api/login", {"token": TOKEN}, headers={"Cf-Ray": "abc"})
        self.assertEqual(status, 404)

    def test_a_bad_access_login_is_nobody(self):
        other = make_key()
        status, _, _ = self.server.request("GET", "/api/tree",
                                           headers={"Cf-Access-Jwt-Assertion": sign(other), "Cf-Ray": "abc"})
        self.assertEqual(status, 404)

    def test_the_assistant_still_works_on_this_machine(self):
        headers = {"Authorization": f"Bearer {TOKEN}"}
        self.assertEqual(self.server.request("GET", "/api/tree", headers=headers)[0], 200)
        self.assertEqual(self.server.request("POST", "/api/login-link", headers=headers)[0], 200)


if __name__ == "__main__":
    unittest.main()
