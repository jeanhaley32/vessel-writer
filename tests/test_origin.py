"""Requests other sites cause are refused, and names this writer does not answer to. Everything is driven in
process: the gate on its own, then the whole app in a child interpreter, neither with a server or a socket.

    .venv/bin/python -m unittest discover -s tests
"""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from test_auth import TOKEN, auth

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))

if auth is not None:
    import accessjwt
    import origincheck
    import siteconfig

HOST = "writer.example"
MINE = {"host": HOST, "origin": f"http://{HOST}"}
REFUSED = {
    "another site": {"origin": "http://other.example"},
    "another port of this host": {"origin": f"http://{HOST}:8080"},
    "a sandboxed frame or a local file": {"origin": "null"},
    "no scheme": {"origin": HOST},
    "not a web page": {"origin": f"chrome-extension://{HOST}"},
    "a name that only starts like it": {"origin": f"http://{HOST}.other.example"},
    "a name carrying it as a user": {"origin": f"http://{HOST}@other.example"},
    "cross-site": {"sec-fetch-site": "cross-site"},
    "same-site": {"sec-fetch-site": "same-site"},
    "cross-site with a matching origin": {"sec-fetch-site": "cross-site", "origin": f"http://{HOST}"},
    "another origin marked same-origin": {"sec-fetch-site": "same-origin", "origin": "http://other.example"},
}
PASSED = {
    "neither header, as a program sends": (HOST, {}),
    "this page": (HOST, {"origin": f"http://{HOST}"}),
    "this page, fetch metadata too": (HOST, {"origin": f"https://{HOST}", "sec-fetch-site": "same-origin"}),
    "typed or bookmarked": (HOST, {"sec-fetch-site": "none"}),
    "https on its default port": (HOST, {"origin": f"https://{HOST}"}),
    "https behind a proxy that says http": (HOST, {"origin": f"https://{HOST}", "x-forwarded-proto": "http"}),
    "the port spelled out in Host": (f"{HOST}:443", {"origin": f"https://{HOST}"}),
    "the port spelled out in Origin": (HOST, {"origin": f"http://{HOST}:80"}),
    "another port, both saying it": ("127.0.0.1:8791", {"origin": "http://127.0.0.1:8791"}),
    "an IPv6 address": ("[::1]:8791", {"origin": "http://[::1]:8791"}),
    "another case": (HOST.upper(), {"origin": f"http://{HOST}"}),
}
CLOSED_SOCKET = [{"type": "websocket.close", "code": 1008}]


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class GateTest(unittest.TestCase):
    def setUp(self):
        for target, name, value in ((auth, "TOKEN_FILE", Path(tempfile.mkdtemp()) / "absent"), (auth, "_last_token", ""),
                                    (siteconfig, "ALLOWED_HOSTS", ""), (siteconfig, "SECURE_ORIGIN", ""),
                                    (siteconfig, "GUEST", False), (origincheck, "_warned", True)):
            patch = mock.patch.object(target, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        env = mock.patch.dict(os.environ, {"WRITER_TOKEN": ""})
        env.start()
        self.addCleanup(env.stop)

    def gate(self, headers, method="POST", path="/api/reap", kind="http"):
        """(status the gate answered with, or None when it let the request in; the role it gave)."""
        sent, reached = [], []

        async def inner(scope, receive, send):
            reached.append(scope["state"].get("role"))

        async def send(message):
            sent.append(message)

        scope = {"type": kind, "path": path, "raw_path": path.encode(), "root_path": "", "query_string": b"",
                 "scheme": "http" if kind == "http" else "ws", "server": ("127.0.0.1", 8791),
                 "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()]}
        if kind == "http":
            scope["method"] = method
        asyncio.run(auth.AuthMiddleware(inner)(scope, None, send))
        if reached:
            self.assertEqual(sent, [])
            return None, reached[0]
        if kind == "websocket":
            self.assertEqual(sent, CLOSED_SOCKET)
            return 403, None
        return sent[0]["status"], None

    def test_writes_from_elsewhere_are_refused(self):
        for why, extra in REFUSED.items():
            for method in ("POST", "PUT", "PATCH", "DELETE"):
                with self.subTest(why, method=method):
                    self.assertEqual(self.gate({"host": HOST, **extra}, method), (403, None))

    def test_websockets_from_elsewhere_are_refused(self):
        for why, extra in REFUSED.items():
            with self.subTest(why):
                self.assertEqual(self.gate({"host": HOST, **extra}, kind="websocket"), (403, None))

    def test_the_writers_own_page_and_programs_pass(self):
        for why, (host, extra) in PASSED.items():
            for kind in ("http", "websocket"):
                with self.subTest(why, kind=kind):
                    self.assertEqual(self.gate({"host": host, **extra}, kind=kind), (None, "owner"))

    def test_reads_are_not_judged_by_where_they_came_from(self):
        for why, extra in REFUSED.items():
            for method in ("GET", "HEAD", "OPTIONS"):
                with self.subTest(why, method=method):
                    self.assertEqual(self.gate({"host": HOST, **extra}, method), (None, "owner"))

    def test_the_proxys_login_subrequest_passes(self):
        """nginx asks with a GET that keeps the browser's Origin. The name it passes on is judged like any other."""
        with mock.patch.object(siteconfig, "ALLOWED_HOSTS", HOST):
            for host, status in ((HOST, None), ("127.0.0.1:8791", None), ("other.example", 403)):
                with self.subTest(host):
                    headers = {"host": host, "origin": f"https://{HOST}"}
                    self.assertEqual(self.gate(headers, "GET", "/api/auth/check")[0], status)

    def test_a_token_changes_nothing_about_it(self):
        os.environ["WRITER_TOKEN"] = TOKEN
        callers = {"assistant": {"authorization": f"Bearer {TOKEN}"},
                   "owner": {"cookie": f"{auth.COOKIE}={auth._session_value(TOKEN)}"}}
        for role, proof in callers.items():
            with self.subTest(role):
                self.assertEqual(self.gate({**MINE, **proof}), (None, role))
                self.assertEqual(self.gate({"host": HOST, **proof}), (None, role))
                self.assertEqual(self.gate({"host": HOST, "origin": "null", **proof}), (403, None))
                self.assertEqual(self.gate({"host": HOST, "origin": "null", **proof}, kind="websocket"), (403, None))
        self.assertEqual(self.gate({"host": HOST}), (401, None))          # its own page still has to log in
        self.assertEqual(self.gate(MINE, path="/api/login")[0], None)
        self.assertEqual(self.gate({"host": HOST, "origin": "http://other.example"}, path="/api/login"), (403, None))

    def test_access_and_peer_roles_are_held_to_it_too(self):
        os.environ["WRITER_TOKEN"] = TOKEN
        secret = Path(tempfile.mkdtemp()) / "peer"
        secret.write_text("peer-secret")
        peer = {"authorization": "Bearer peer-secret"}

        async def identity(assertion):
            return "someone@example.test"

        with mock.patch.object(accessjwt, "identity", identity), mock.patch.object(auth, "PEER_SECRET_FILE", str(secret)):
            for guest, role in ((True, "guest"), (False, "student")):
                with self.subTest(role), mock.patch.object(siteconfig, "GUEST", guest):
                    self.assertEqual(self.gate(MINE), (None, role))
                    self.assertEqual(self.gate({"host": HOST, "origin": "http://other.example"}), (403, None))
            self.assertEqual(self.gate({"host": HOST, **peer}, path=auth.PEER_ROUTE), (None, "peer"))
            self.assertEqual(self.gate({"host": HOST, "origin": "null", **peer}, path=auth.PEER_ROUTE), (403, None))

    def test_addresses_and_localhost_need_no_listing(self):
        with mock.patch.object(siteconfig, "ALLOWED_HOSTS", "writer.example"):
            for host in ("127.0.0.1", "127.0.0.1:8791", "192.0.2.7:80", "[::1]", "[2001:db8::1]:8791", "localhost",
                         "LocalHost:8791"):
                with self.subTest(host):
                    self.assertEqual(self.gate({"host": host}, "GET")[0], None)
            self.assertEqual(self.gate({}, "GET")[0], None)       # no browser leaves Host out

    def test_listed_names_pass_and_the_rest_are_refused(self):
        with mock.patch.object(siteconfig, "ALLOWED_HOSTS", " Writer.Example:8443 , shortname,"), \
                mock.patch.object(siteconfig, "SECURE_ORIGIN", "https://secure.example:8443"):
            for host in ("writer.example", "WRITER.EXAMPLE.", "writer.example:8080", "shortname:80", "secure.example"):
                with self.subTest(host):
                    self.assertEqual(self.gate({"host": host}, "GET")[0], None)
            for host in ("other.example", "writer.example.other.example", "sub.writer.example", "localhost.other.example",
                         "127.0.0.1.other.example", "writer.example#.other", "writer.example/x", "a b"):
                for method in ("GET", "HEAD", "OPTIONS", "POST"):
                    with self.subTest(host, method=method):
                        self.assertEqual(self.gate({"host": host}, method), (403, None))
                with self.subTest(host, kind="websocket"):
                    self.assertEqual(self.gate({"host": host}, kind="websocket"), (403, None))

    def test_an_unlisted_name_is_refused_even_to_the_token(self):
        os.environ["WRITER_TOKEN"] = TOKEN
        with mock.patch.object(siteconfig, "ALLOWED_HOSTS", HOST):
            headers = {"host": "other.example", "authorization": f"Bearer {TOKEN}"}
            self.assertEqual(self.gate(headers, "GET"), (403, None))

    def test_with_none_listed_any_name_is_answered_and_said_once(self):
        with mock.patch.object(origincheck, "_warned", False), \
                self.assertLogs("vessel-writer.origincheck", "WARNING") as logs:
            for host in ("shortname", "other.example", "shortname"):
                self.assertEqual(self.gate({"host": host}, "GET")[0], None)
        self.assertEqual(len(logs.output), 1)
        self.assertIn("WRITER_ALLOWED_HOSTS", logs.output[0])
        self.assertIn("'shortname'", logs.output[0])


# Imports the app and calls it as a server would, one scope after another.
DRIVER = """
import asyncio, json, sys
sys.path.insert(0, sys.argv[1])
import app

async def call(method, target, headers, body):
    path, _, query = target.partition("?")
    data = json.dumps(body).encode() if body is not None else b""
    sent, waiting = [], [{"type": "http.request", "body": data, "more_body": False}]

    async def receive():
        if waiting:
            return waiting.pop()
        await asyncio.Event().wait()       # the caller stays connected

    async def send(message):
        sent.append(message)

    headers = {"content-type": "application/json", "content-length": str(len(data)), **headers}
    await app.app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http",
                   "path": path, "raw_path": path.encode(), "root_path": "", "query_string": query.encode(),
                   "server": ("127.0.0.1", 8791), "client": ("127.0.0.1", 50000),
                   "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()]}, receive, send)
    return [sent[0]["status"], b"".join(m.get("body", b"") for m in sent[1:]).decode()]

async def main():
    print(json.dumps([await call(*request) for request in json.load(sys.stdin)]))

asyncio.run(main())
"""


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class AppTest(unittest.TestCase):
    def app(self, requests, **settings):
        tmp = tempfile.mkdtemp()
        env = {k: v for k, v in os.environ.items() if not k.startswith(("INGEST_", "WRITER_"))}
        env.update(WRITER_ROOT=f"{tmp}/root", WRITER_STATE_DIR=f"{tmp}/state", WRITER_TOKEN_FILE=f"{tmp}/no-token-file",
                   WRITER_CLIENTLOG=f"{tmp}/client.log", ACTIVITY_PROJECT_DIR=f"{tmp}/transcripts",
                   LISTEN_INJECT_URL="http://127.0.0.1:9/never", **settings)
        ran = subprocess.run([sys.executable, "-c", DRIVER, str(REPO / "backend")], input=json.dumps(requests),
                             env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(ran.returncode, 0, ran.stderr)
        return [(status, body) for status, body in json.loads(ran.stdout.splitlines()[-1])]

    def test_the_trash_cannot_be_emptied_from_elsewhere(self):
        answers = self.app([
            ["PUT", "/api/doc", MINE, {"path": "kept.md", "content": "words"}],
            ["POST", "/api/delete", MINE, {"path": "kept.md"}],
            ["POST", "/api/reap?grace_days=0", {"host": HOST, "origin": "http://other.example"}, None],
            ["POST", "/api/reap?grace_days=0", {"host": HOST, "sec-fetch-site": "cross-site"}, None],
            ["GET", "/api/deleted", MINE, None],
            ["POST", "/api/undelete", {"host": HOST}, {"path": "kept.md"}],
        ])
        self.assertEqual([status for status, _ in answers], [200, 200, 403, 403, 200, 200])
        self.assertIn("kept.md", answers[4][1])

    def test_listed_names_hold_for_pages_the_api_and_files(self):
        other = {"host": "other.example"}
        answers = self.app([["GET", path, headers, None]
                            for headers in (other, {"host": HOST})
                            for path in ("/", "/api/structure", "/static/theme.js")],
                           WRITER_ALLOWED_HOSTS=HOST)
        self.assertEqual([status for status, _ in answers], [403, 403, 403, 200, 200, 200])

    def test_a_guest_instance_refuses_the_same_and_keeps_its_own_writes(self):
        token = {"authorization": "Bearer t"}
        answers = self.app([
            ["PUT", "/api/doc", {"host": HOST, "origin": "http://other.example", **token}, {"path": "a.md", "content": "x"}],
            ["PUT", "/api/doc", {**MINE, **token}, {"path": "a.md", "content": "x"}],
            ["GET", "/api/activity", {**MINE, **token}, None],
        ], WRITER_GUEST="1", WRITER_TOKEN="t")
        self.assertEqual([status for status, _ in answers], [403, 200, 404])


if __name__ == "__main__":
    unittest.main()
