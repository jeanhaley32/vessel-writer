"""School mode: Access identity, the student's reach, the proctor, lesson requests.

    .venv/bin/python -m unittest discover -s tests
"""
import asyncio
import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa
    import accessjwt
    from test_auth import Server
except ImportError:
    jwt = None

TEAM, AUD, EMAIL = "testteam", "aud-1", "student@example.test"
ENV = {"ACCESS_TEAM": TEAM, "ACCESS_AUD": AUD, "ACCESS_EMAILS": EMAIL}
TOKEN = "writer-token-for-tests"
SCHOOL_ENV = {"SCHOOL_MODE": "1", "LESSONS_PLAYER_NOTE": "[STUDENT]", "LESSONS_CHARACTER": "Stu", "LESSONS_ACTOR": "stu",
              "LESSONS_SOURCE": "school test", "LESSON_SCRIPT": "/nonexistent/script.json",
              "LESSON_SCRIPT_STATE": "/tmp/school-test-state.json", "SCHOOL_WORKSPACE": "/tmp",
              "SCHOOL_CHECKS_DIR": "/tmp", "WRITER_OWNER_NAME": "Stu"}


def make_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def jwk(key, kid):
    data = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    return {**data, "kid": kid, "alg": "RS256", "use": "sig"}


def sign(key, kid="k1", aud=AUD, iss=f"https://{TEAM}.cloudflareaccess.com", email=EMAIL, exp=3600):
    now = int(time.time())
    claims = {"aud": [aud], "iss": iss, "email": email, "iat": now, "exp": now + exp}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": kid})


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class AccessJwtTest(unittest.TestCase):
    def setUp(self):
        self.key = make_key()
        accessjwt._keys, accessjwt._fetched, accessjwt._attempted = {}, 0.0, 0.0
        patch = mock.patch.dict(os.environ, ENV)
        patch.start()
        self.addCleanup(patch.stop)
        fetch = mock.patch.object(accessjwt, "_fetch_certs", lambda: {"keys": [jwk(self.key, "k1")]})
        fetch.start()
        self.addCleanup(fetch.stop)

    def who(self, token):
        return asyncio.run(accessjwt.identity(token))

    def test_a_good_token_names_the_student(self):
        self.assertEqual(self.who(sign(self.key)), EMAIL)

    def test_the_wrong_audience_issuer_email_or_age_is_nobody(self):
        for bad in (sign(self.key, aud="other"), sign(self.key, iss="https://evil.test"),
                    sign(self.key, email="intruder@example.test"), sign(self.key, exp=-10)):
            self.assertIsNone(self.who(bad))

    def test_a_token_signed_by_another_key_is_nobody(self):
        self.assertIsNone(self.who(sign(make_key())))

    def test_an_unknown_key_id_is_nobody(self):
        self.assertIsNone(self.who(sign(self.key, kid="nope")))

    def test_a_failed_key_fetch_fails_closed(self):
        with mock.patch.object(accessjwt, "_fetch_certs", side_effect=OSError("down")):
            self.assertIsNone(self.who(sign(self.key)))

    def test_garbage_and_empty_are_nobody(self):
        self.assertIsNone(self.who("not.a.jwt"))
        self.assertIsNone(self.who(""))

    def test_it_is_off_unless_all_three_settings_exist(self):
        with mock.patch.dict(os.environ, {"ACCESS_AUD": ""}):
            self.assertIsNone(self.who(sign(self.key)))


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class SchoolConfigTest(unittest.TestCase):
    def test_school_mode_refuses_to_start_with_recall_ingestion_configured(self):
        with self.assertRaises(RuntimeError):
            Server(token=TOKEN, env_extra={**SCHOOL_ENV, "INGEST_PG_DSN": "postgresql://x@127.0.0.1:1/x"})

    def test_an_unreadable_token_file_never_turns_auth_off(self):
        tmp = tempfile.mkdtemp()
        Path(f"{tmp}/token").write_text("file-token")
        server = Server(token=None, env_extra={"WRITER_TOKEN_FILE": f"{tmp}/token"})
        try:
            self.assertEqual(server.request("GET", "/api/structure")[0], 401)
            self.assertEqual(server.request("GET", "/api/structure", headers={"Authorization": "Bearer file-token"})[0], 200)
            (Path(tmp) / "token").unlink()
            self.assertEqual(server.request("GET", "/api/structure")[0], 401)       # still closed with the file gone
            self.assertEqual(server.request("GET", "/api/structure", headers={"Authorization": "Bearer file-token"})[0], 200)
        finally:
            server.stop()

    def test_school_mode_refuses_to_start_with_a_setting_missing(self):
        with self.assertRaises(RuntimeError):
            Server(token=TOKEN, env_extra={**SCHOOL_ENV, "LESSONS_PLAYER_NOTE": ""})

    def _ide_in_page(self, value):
        server = Server(token=TOKEN, env_extra={"LESSON_IDE_URL": value})
        try:
            status, body, _ = server.request("GET", "/lessons", headers={"Authorization": f"Bearer {TOKEN}"})
            self.assertEqual(status, 200)
            return body
        finally:
            server.stop()

    def test_the_page_carries_only_the_editor_its_own_instance_names(self):
        body = self._ide_in_page("https://editor.example.test/")
        self.assertIn('"ide": "https://editor.example.test/"', body)

    def test_an_editor_that_is_not_https_is_left_out_of_the_page(self):
        self.assertIn('"ide": ""', self._ide_in_page("http://editor.example.test/"))
        self.assertIn('"ide": ""', self._ide_in_page(""))


class Keys(http.server.BaseHTTPRequestHandler):
    body = b"{}"

    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(self.body)

    def log_message(self, *args):
        pass


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class StudentTalkTest(unittest.TestCase):
    """A student talks to the world's people in their windows, his lines there rationed with the story box's, and fetches
    their portraits; writing what they say stays the author's. Every path is a scratch one."""

    @classmethod
    def setUpClass(cls):
        cls.key = make_key()
        Keys.body = json.dumps({"keys": [jwk(cls.key, "k1")]}).encode()
        cls.keys = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=cls.keys.serve_forever, daemon=True).start()
        cls.dir = Path(tempfile.mkdtemp())
        world = cls.dir / "worlds" / "town"
        (cls.dir / "work").mkdir()
        world.mkdir(parents=True)
        (world / "world.json").write_text(json.dumps({"name": "T", "player": {"x": 2, "y": 2},
            "rooms": [{"id": "hall", "name": "Hall", "x": 0, "y": 0, "w": 8, "h": 6, "tpl": "empty"}],
            "things": [{"id": "pell", "kind": "npc", "x": 4, "y": 2, "name": "Mr. Pell"}]}))
        (world / "script.json").write_text(json.dumps({"questions": {"hours": {
            "by": "pell", "type": "number", "ask": "How many hours in a working day?", "answer": 8, "hints": ["Think of a shift."], "tries": 1,
            "working": "Eight.", "similar": ["hours2"]},
            "hours2": {"by": "pell", "type": "number", "ask": "Half of 16?", "answer": 8}}, "acts": {"talk:pell": {
            "repeat": [{"text": "Yes?", "speaker": "Mr. Pell", "ask": "hours"}],
            "choices": [{"id": "hours", "label": "Hours?", "beats": [{"text": "Six.", "speaker": "Mr. Pell"}]}]}}}))
        cls.server = Server(token=TOKEN, env_extra={
            **ENV, **SCHOOL_ENV, "LISTEN_INJECT_URL": "http://127.0.0.1:9/never", "LESSONS_PG_DSN": "",
            "LESSON_SCRIPT": str(world / "script.json"), "LESSON_SCRIPT_STATE": str(cls.dir / "state.json"),
            "LESSON_WORLDS_DIR": str(cls.dir / "worlds"), "SCHOOL_WORKSPACE": str(cls.dir / "work"),
            "SCHOOL_CHECKS_DIR": str(cls.dir / "work"),
            "ACCESS_CERTS_URL": f"http://127.0.0.1:{cls.keys.server_port}/certs"})
        status, _, _ = cls.server.request("POST", "/api/lessons/start", {"title": "t"}, headers={"Authorization": f"Bearer {TOKEN}"})
        assert status == 200, status

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.keys.shutdown()
        shutil.rmtree(cls.dir, ignore_errors=True)

    def student(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body, headers={"Cf-Access-Jwt-Assertion": sign(self.key)})
        return status, json.loads(raw or "{}")

    def test_a_student_talks_in_a_window_and_his_lines_there_are_rationed_with_the_story_box(self):
        status, body = self.student("POST", "/api/lessons/talk", {"to": "pell"})
        self.assertEqual(status, 200, body)
        time.sleep(INPUT_GAP)
        self.assertEqual(self.student("POST", "/api/lessons/input", {"text": "look", "channel": "ooc"})[0], 200)
        self.assertEqual(self.student("POST", "/api/lessons/talk", {"to": "pell", "text": "hello"})[0], 429)
        time.sleep(INPUT_GAP)
        self.assertEqual(self.student("POST", "/api/lessons/talk", {"to": "pell", "choose": "talk:pell/hours"})[0], 200)
        self.assertEqual(self.student("POST", "/api/lessons/talk", {"to": "pell", "choose": "talk:pell/hours"})[0], 429)

    def test_a_student_answers_a_question_card_takes_a_hint_and_moves_on(self):
        time.sleep(INPUT_GAP)
        self.assertEqual(self.student("POST", "/api/lessons/talk", {"to": "pell"})[0], 200)
        status, state = self.student("GET", "/api/lessons/state")
        self.assertEqual((status, [c["id"] for c in state["questions"]]), (200, ["hours"]))
        status, card = self.student("POST", "/api/lessons/hint", {"id": "hours"})
        self.assertEqual((status, card["hints"]), (200, ["Think of a shift."]), card)
        time.sleep(ANSWER_GAP)
        status, marked = self.student("POST", "/api/lessons/answer", {"id": "hours", "answer": "7"})
        self.assertEqual((status, marked["correct"], marked["can_explain"]), (200, False, True), marked)
        status, card = self.student("POST", "/api/lessons/explain", {"id": "hours"})
        self.assertEqual((status, card["result"]["explained"]), (200, True), card)
        self.assertEqual(self.student("POST", "/api/lessons/similar", {"id": "hours"})[1]["id"], "hours2")
        time.sleep(ANSWER_GAP)
        status, marked = self.student("POST", "/api/lessons/answer", {"id": "hours2", "answer": "8"})
        self.assertEqual((status, marked["correct"]), (200, True), marked)
        self.assertEqual(self.student("POST", "/api/lessons/answer", {"id": "hours2", "close": True})[0], 200)

    def test_a_student_may_fetch_a_portrait_but_not_write_people_or_things(self):
        status, body = self.student("GET", "/api/lessons/portrait?id=pell")
        self.assertEqual((status, body.get("detail")), (404, "no portrait"), "the route is open; this person has no picture")
        for method, path, body in (("POST", "/api/lessons/person", {"id": "pell", "greeting": "hi"}),
                                   ("GET", "/api/lessons/person?id=pell", None),
                                   ("POST", "/api/lessons/thing", {"id": "pell", "note": "x"}),
                                   ("GET", "/api/lessons/thing?id=pell", None)):
            self.assertIn(self.student(method, path, body)[0], (403, 404), path)
        self.assertEqual(json.loads((self.dir / "worlds" / "town" / "script.json").read_text())["acts"]["talk:pell"]["repeat"][0]["text"], "Yes?")


INPUT_GAP = 1.6
ANSWER_GAP = 0.6


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class StudentReachTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = make_key()
        Keys.body = json.dumps({"keys": [jwk(cls.key, "k1")]}).encode()
        cls.keys = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=cls.keys.serve_forever, daemon=True).start()
        cls.server = Server(token=TOKEN, env_extra={
            **ENV, **SCHOOL_ENV, "LISTEN_INJECT_URL": "http://127.0.0.1:1/never",
            "ACCESS_CERTS_URL": f"http://127.0.0.1:{cls.keys.server_port}/certs"})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.keys.shutdown()

    def student(self, method, path, body=None):
        return self.server.request(method, path, body, headers={"Cf-Access-Jwt-Assertion": sign(self.key)})

    def test_the_student_cannot_write_what_people_say_or_what_things_read(self):
        for method, path, body in (("POST", "/api/lessons/person", {"id": "pell", "greeting": "hi"}),
                                   ("GET", "/api/lessons/person?id=pell", None),
                                   ("POST", "/api/lessons/thing", {"id": "sign", "text": "x"}),
                                   ("GET", "/api/lessons/thing?id=sign", None)):
            self.assertIn(self.student(method, path, body)[0], (403, 404), path)

    def test_the_student_gets_the_lessons_page_and_its_assets(self):
        self.assertEqual(self.student("GET", "/lessons")[0], 200)
        self.assertEqual(self.student("GET", "/static/lessons.js")[0], 200)
        self.assertEqual(self.student("GET", "/next")[0], 404)
        self.assertEqual(self.student("GET", "/api/lessons/status")[0], 200)

    def test_the_wren_lessons_page_takes_the_shared_bar_and_sends_the_student_to_his_own_writer(self):
        _, plain, _ = self.student("GET", "/lessons")
        self.assertNotIn("wren-ui", plain.split("</head>")[1].split(">")[0])
        status, page, _ = self.student("GET", "/lessons?ui=wren")
        self.assertEqual(status, 200)
        self.assertIn('<body class="lessons wren-ui"', page)
        self.assertIn('<a href="write?ui=wren" id="wren-nav-documents">', page)
        self.assertEqual(self.student("GET", "/api/resources")[0], 404)     # so the Tools link stays hidden

    def test_the_student_has_a_writer_of_his_own(self):
        self.assertEqual(self.student("GET", "/write")[0], 200)
        status, _, _ = self.server.request("PUT", "/api/doc", {"path": "notes.md", "content": "hello\n"},
                                           headers={"Cf-Access-Jwt-Assertion": sign(self.key)})
        self.assertEqual(status, 200)
        status, body, _ = self.student("GET", "/api/doc?path=notes.md")
        self.assertEqual((status, json.loads(body)["content"]), (200, "hello\n"))
        self.assertEqual(self.student("GET", "/api/structure")[0], 200)

    def test_the_wren_page_hides_the_owners_views_from_the_student(self):
        status, page, _ = self.student("GET", "/write?ui=wren")
        self.assertEqual(status, 200)
        self.assertIn('id="wren-view-board"', page)
        for hidden in ("wren-view-terminal", "wren-panel-terminal", "wren-tab-terminal", "wren-activity", "wren-board"):
            self.assertIn(f'id="{hidden}"', page)
        self.assertIn("#rail, #board-btn, #board-pane, #wren-view-board, #wren-view-terminal, "
                      "#wren-panel-terminal, #wren-tab-terminal, #wren-activity, #wren-board { display: none !important; }", page)

    def test_a_student_has_no_comments_or_proposals(self):
        for method, path, body in (("GET", "/api/comments?path=notes.md", None),
                                   ("POST", "/api/comments", {"path": "notes.md", "quote": "a", "proposal": "b"}),
                                   ("POST", "/api/comments/decide", {"path": "notes.md", "id": "x", "decision": "accepted"})):
            self.assertEqual(self.student(method, path, body)[0], 404, path)

    def test_a_student_cannot_save_as_the_assistant_or_externally(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}
        for extra in ({"author": "assistant"}, {"external": True}):
            status, _, _ = self.server.request("PUT", "/api/doc", {"path": "x.md", "content": "y", **extra}, headers=headers)
            self.assertEqual(status, 400, extra)

    def test_a_student_whose_session_is_gone_hands_his_typing_over(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}

        def put(content, **more):
            return self.server.request("PUT", "/api/doc", {"path": "back.md", "content": content, **more}, headers=headers)[0]
        self.assertEqual(put("one"), 200)
        self.assertEqual(put("one two", collab=True, session="gone"), 409)
        self.assertEqual(put("one two", external=True, base="one", write_id="w"), 200)
        self.assertIn('"one two"', self.server.request("GET", "/api/doc?path=back.md", headers=headers)[1])

    def test_a_path_that_is_far_too_long_or_deep_is_refused(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}
        deep = "/".join(["a"] * 5000)
        self.assertEqual(self.server.request("POST", "/api/mkdir", {"path": deep}, headers=headers)[0], 400)
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "x" * 600, "content": "y"}, headers=headers)[0], 400)
        self.assertEqual(self.server.request("PUT", "/api/doc", {"path": "ok/fine.md", "content": "y"}, headers=headers)[0], 200)

    def test_anything_arriving_through_cloudflare_that_is_not_the_student_is_nobody(self):
        status, _, _ = self.server.request("GET", "/api/lessons/state", headers={"Authorization": f"Bearer {TOKEN}", "Cf-Ray": "abc"})
        self.assertEqual(status, 404)

    def test_a_student_write_is_capped_and_must_have_a_length(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}
        big = {"path": "big.md", "content": "x" * (1024 * 1024 + 10)}
        # The server answers 413 from the length alone and closes, without reading the megabyte. Linux lets the client finish
        # sending and read that answer; macOS fails the send with a broken pipe or a reset. Either way it was refused.
        try:
            status = self.server.request("PUT", "/api/doc", big, headers=headers)[0]
        except (BrokenPipeError, ConnectionResetError):
            status = 413
        except urllib.error.URLError as e:
            if not isinstance(e.reason, (BrokenPipeError, ConnectionResetError)):
                raise
            status = 413
        self.assertEqual(status, 413)

    def test_the_root_sends_the_student_to_the_lessons(self):
        status, _, headers = self.student("GET", "/")
        self.assertIn(status, (200, 307))     # urllib follows the redirect to the page

    def test_everything_else_answers_404(self):
        for method, path in (("GET", "/api/comments/stream"), ("GET", "/api/comments"), ("GET", "/api/comments/counts"), ("GET", "/api/listening"),
                             ("GET", "/api/activity/stream"), ("GET", "/api/board"), ("GET", "/api/resources"),
                             ("GET", "/launcher"), ("GET", "/api/upload/x"), ("GET", "/openapi.json"), ("GET", "/docs"),
                             ("POST", "/api/reap"), ("POST", "/api/clientlog"), ("POST", "/api/upload"), ("POST", "/api/board/append"),
                             ("POST", "/api/comments"), ("GET", "/lessons/editor"), ("GET", "/api/lessons/world"), ("PUT", "/api/listening"),
                             ("PUT", "/api/lessons/world"), ("GET", "/api/tree"), ("GET", "/api/ystate?path=a"),
                             ("POST", "/api/doc/edit"), ("POST", "/api/restore"), ("POST", "/api/reconcile"),
                             ("POST", "/api/hidden"), ("POST", "/api/lessons/narrate"),
                             ("POST", "/api/lessons/say"), ("POST", "/api/lessons/start"),
                             ("POST", "/api/lessons/panels"), ("POST", "/api/lessons/resume"),
                             ("POST", "/api/login"), ("GET", "/login?code=x")):
            status, _, _ = self.student(method, path, {} if method == "POST" else None)
            self.assertEqual(status, 404, f"{method} {path}")

    def test_no_token_and_no_identity_is_refused(self):
        self.assertEqual(self.server.request("GET", "/lessons")[0], 401)
        status, _, _ = self.server.request("GET", "/lessons", headers={"Cf-Access-Jwt-Assertion": sign(make_key())})
        self.assertEqual(status, 401)

    def test_a_login_path_through_cloudflare_is_closed(self):
        status, _, _ = self.server.request("POST", "/api/login", {"token": TOKEN}, headers={"Cf-Ray": "abc"})
        self.assertEqual(status, 404)

    def test_head_trailing_slash_and_websocket_are_not_reachable(self):
        for method, path in (("HEAD", "/api/lessons/state"), ("GET", "/lessons/"), ("GET", "/api/lessons/state/"),
                             ("GET", "/static/../backend/app.py"), ("GET", "/api/lessons/peer")):
            self.assertEqual(self.student(method, path)[0], 404, f"{method} {path}")

    def test_a_student_post_must_be_json_from_the_pages_own_origin(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}
        status, _, _ = self.server.request("POST", "/api/lessons/commons", {"text": "x"},
                                           headers={**headers, "Content-Type": "text/plain"})
        self.assertEqual(status, 403)
        status, _, _ = self.server.request("POST", "/api/lessons/commons", {"text": "x"},
                                           headers={**headers, "Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        status, _, _ = self.server.request("POST", "/api/lessons/commons", {"text": "x"},
                                           headers={**headers, "Origin": "https://evil.example"})
        self.assertEqual(status, 403)

    def test_a_students_lines_are_rationed(self):
        bearer = {"Authorization": f"Bearer {TOKEN}"}
        status, _, _ = self.server.request("POST", "/api/lessons/start", {"title": "t", "world": "w", "topic": "t",
                                                                         "objective": "o"}, headers=bearer)
        self.assertEqual(status, 200)
        first = self.student("POST", "/api/lessons/input", {"text": "hello", "channel": "ooc"})[0]
        second = self.student("POST", "/api/lessons/input", {"text": "hello again", "channel": "ooc"})[0]
        self.assertEqual((first, second), (200, 429))

    def test_the_student_cannot_post_as_a_peer(self):
        self.assertEqual(self.student("POST", "/api/lessons/peer", {"kind": "commons", "name": "X", "text": "y"})[0], 404)

    def test_the_page_does_not_show_the_student_the_owners_chat_relay(self):
        status, body, _ = self.student("GET", "/lessons")
        self.assertEqual(status, 200)
        self.assertNotIn("relaychat", body)

    def test_the_assistants_bearer_still_reaches_the_lesson_api(self):
        status, _, _ = self.server.request("POST", "/api/lessons/narrate", {"text": "x"},
                                           headers={"Authorization": f"Bearer {TOKEN}"})
        self.assertNotEqual(status, 404)       # 409: no lesson is running

    def test_a_student_cannot_use_the_bearer_routes_even_with_a_forged_header_value(self):
        status, _, _ = self.server.request("POST", "/api/lessons/narrate", {"text": "x"},
                                           headers={"Authorization": "Bearer guess"})
        self.assertEqual(status, 401)


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class ProctorTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        root = Path(self.dir.name)
        os.environ["LESSON_SCRIPT"] = str(root / "script.json")
        os.environ["LESSON_SCRIPT_STATE"] = str(root / "state.json")
        from extensions import lessonproctor, lessonrequests, lessonscript
        self.p, self.r, self.s = lessonproctor, lessonrequests, lessonscript
        patches = [mock.patch.dict(os.environ, {"SCHOOL_WORKSPACE": str(root / "ws")}),
                   mock.patch.object(lessonscript, "SCRIPT", root / "script.json"),
                   mock.patch.object(lessonscript, "STATE", root / "state.json"),
                   mock.patch.object(lessonscript, "_mtime", 0.0)]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        (root / "checks").mkdir()
        (root / "checks" / "one.py").write_text("print('ok')")
        (root / "checks" / "two.py").write_text("print('ok')")
        (root / "script.json").write_text(json.dumps({"exercises": {
            "one": {"order": 1, "dir": "campus/one", "check": "one.py", "pass": {"set": ["passed:one"], "beats": [{"text": "well done"}]},
                    "fail": {"beats": [{"text": "not yet: {output} ({attempts})"}]}},
            "two": {"order": 2, "requires": ["passed:one"], "dir": "campus/two", "check": "two.py",
                    "pass": {"set": ["passed:two"], "beats": [{"text": "two done"}]}},
            "bad": {"order": 3, "dir": "../escape", "check": "one.py", "pass": {"set": ["passed:bad"]}},
            "worse": {"order": 4, "dir": "campus/x", "check": "../one.py", "pass": {"set": ["passed:worse"]}}}}))
        self.addCleanup(self.dir.cleanup)
        self.addCleanup(lambda: self.p._last.clear())

    def run_submit(self, session, wanted, code=0, output="ok"):
        async def fake(directory, check, timeout):
            self.ran = (directory, check.name, timeout)
            return code, output
        with mock.patch.object(self.p, "_exec", fake):
            return asyncio.run(self.p.submit(session, wanted))

    def test_it_recognises_hand_in_lines(self):
        self.assertEqual(self.p.parse("submit"), "")
        self.assertEqual(self.p.parse("  Check my work  "), "")
        self.assertEqual(self.p.parse("submit one"), "one")
        self.assertIsNone(self.p.parse("I will submit later"))

    def test_a_pass_sets_the_flag_and_opens_the_next(self):
        out = self.run_submit("s", "")
        self.assertEqual((out.exercise, out.verdict), ("one", "pass"))
        self.assertIn("passed:one", self.s.flags("s"))
        self.assertEqual(self.ran[0], "campus/one")
        self.assertEqual(self.run_submit("s", "").exercise, "two")

    def test_a_fail_fills_in_the_output_and_attempts_with_braces_intact(self):
        self.p._last.clear()
        out = self.run_submit("s", "", code=1, output="got {'a': 1}")
        self.assertEqual(out.verdict, "fail")
        self.assertEqual(out.beats[0]["text"], "not yet: got {'a': 1} (1)")
        self.assertNotIn("passed:one", self.s.flags("s"))

    def test_a_timeout_is_an_error_not_a_fail(self):
        self.assertEqual(self.run_submit("s", "", code=124, output="").verdict, "error")

    def test_a_second_hand_in_within_seconds_is_asked_to_wait(self):
        self.run_submit("s", "")
        self.assertEqual(self.run_submit("s", "one").verdict, "slow")

    def test_a_closed_exercise_cannot_be_forced_by_name(self):
        self.assertEqual(self.run_submit("s", "two").verdict, "closed")

    def test_an_unknown_name_has_nothing_to_mark(self):
        self.assertEqual(self.run_submit("s", "nope").verdict, "none")

    def test_an_escaping_dir_or_check_path_is_never_run(self):
        self.ran = None
        self.assertEqual(self.run_submit("s", "bad").verdict, "error")
        self.assertEqual(self.run_submit("s", "worse").verdict, "error")
        self.assertIsNone(self.ran)

    @unittest.skipUnless(shutil.which("podman"), "needs podman")
    def test_an_opened_lesson_is_copied_into_the_workspace_once(self):
        root = Path(self.dir.name)
        (root / "workspace/campus/one").mkdir(parents=True)
        (root / "workspace/campus/one/work.py").write_text("stub")
        (root / "ws").mkdir()
        self.assertEqual(asyncio.run(self.p.deliver(set())), ["campus/one"])      # `one` requires nothing
        (root / "ws/campus/one/work.py").write_text("his work")
        self.assertEqual(asyncio.run(self.p.deliver({"passed:one"})), [])         # never overwritten
        self.assertEqual((root / "ws/campus/one/work.py").read_text(), "his work")

    @unittest.skipUnless(shutil.which("podman"), "needs podman")
    def test_a_planted_symlink_never_makes_delivery_write_outside_the_workspace(self):
        root = Path(self.dir.name)
        (root / "workspace/campus/one").mkdir(parents=True)
        (root / "workspace/campus/one/work.py").write_text("stub")
        (root / "ws").mkdir()
        outside = root / "outside"
        outside.mkdir()
        (root / "ws/campus").symlink_to(outside)           # what the student could do from his sandbox
        asyncio.run(self.p.deliver(set()))
        self.assertEqual(list(outside.iterdir()), [])

    def test_no_workspace_means_nothing_is_delivered_or_marked(self):
        with mock.patch.dict(os.environ, {"SCHOOL_WORKSPACE": ""}):
            self.assertEqual(asyncio.run(self.p.deliver(set())), [])
            self.assertEqual(self.run_submit("s", "").verdict, "error")

    def test_a_flood_of_output_keeps_only_the_tail(self):
        async def run():
            proc = await asyncio.create_subprocess_exec("python3", "-c", "print('x' * 3_000_000); print('end')",
                                                       stdout=asyncio.subprocess.PIPE)
            return await self.p._tail(proc.stdout, 100)
        tail = asyncio.run(run())
        self.assertLessEqual(len(tail), 100)
        self.assertTrue(tail.endswith(b"end\n"))

    def test_requests_are_written_down_and_limited_per_day(self):
        file = Path(self.dir.name) / "requests.jsonl"
        with mock.patch.dict(os.environ, {"SCHOOL_REQUESTS_FILE": str(file)}):
            self.assertEqual(self.r.parse("Request: a lesson on dicts"), "a lesson on dicts")
            self.assertEqual(self.r.parse("request"), "")
            self.assertIsNone(self.r.parse("requesting more"))
            self.assertEqual(self.r.record("s", ""), "empty")
            results = [self.r.record("s", f"topic {n}") for n in range(self.r.PER_DAY + 1)]
            self.assertEqual(results[:-1], ["ok"] * self.r.PER_DAY)
            self.assertEqual(results[-1], "limit")
            self.assertEqual(len(file.read_text().splitlines()), self.r.PER_DAY)


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class PeerTest(unittest.TestCase):
    """Two instances of the same world: each player sees the other's position and words."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        for name in ("a", "b"):
            Path(f"{cls.tmp}/{name}-secret").write_text(f"peer-secret-{name}")
        from test_auth import free_port
        port_a, port_b = free_port(), free_port()
        cls.a = Server(token="token-a", port=port_a, env_extra={
            "LESSONS_CHARACTER": "Ann", "PEER_URL": f"http://127.0.0.1:{port_b}", "PEER_TOKEN_FILE": f"{cls.tmp}/b-secret",
            "PEER_SECRET_FILE": f"{cls.tmp}/a-secret"})
        cls.b = Server(token="token-b", port=port_b, env_extra={
            "LESSONS_CHARACTER": "Bo", "PEER_URL": f"http://127.0.0.1:{port_a}", "PEER_TOKEN_FILE": f"{cls.tmp}/a-secret",
            "PEER_SECRET_FILE": f"{cls.tmp}/b-secret"})

    @classmethod
    def tearDownClass(cls):
        cls.a.stop()
        cls.b.stop()

    def state(self, server, token):
        return json.loads(server.request("GET", "/api/lessons/state", headers={"Authorization": f"Bearer {token}"})[1])

    def wait_for(self, check):
        deadline = time.time() + 5
        while time.time() < deadline:
            if check():
                return True
            time.sleep(0.1)
        return False

    def test_a_players_position_and_words_reach_the_other(self):
        auth_a = {"Authorization": "Bearer token-a"}
        self.assertEqual(self.a.request("POST", "/api/lessons/presence", {"x": 4, "y": 7}, headers=auth_a)[0], 200)
        self.assertTrue(self.wait_for(lambda: [p["name"] for p in self.state(self.b, "token-b")["presence"]
                                               if p["name"] == "Ann"]))
        seen = [p for p in self.state(self.b, "token-b")["presence"] if p["name"] == "Ann"][0]
        self.assertEqual((seen["x"], seen["y"]), (4, 7))
        self.assertEqual(self.a.request("POST", "/api/lessons/commons", {"text": "  hello   there "}, headers=auth_a)[0], 200)
        self.assertTrue(self.wait_for(lambda: self.state(self.b, "token-b")["commons"]))
        message = self.state(self.b, "token-b")["commons"][-1]
        self.assertEqual((message["name"], message["text"]), ("Ann", "hello there"))
        self.assertEqual(self.state(self.a, "token-a")["commons"][-1]["text"], "hello there")

    def test_only_the_peer_secret_may_post_to_the_peer_route(self):
        body = {"kind": "commons", "name": "Bo", "text": "x"}
        self.assertEqual(self.a.request("POST", "/api/lessons/peer", body, headers={"Authorization": "Bearer wrong"})[0], 401)
        # the instance's own bearer token is not the peer secret
        self.assertEqual(self.a.request("POST", "/api/lessons/peer", body, headers={"Authorization": "Bearer token-a"})[0], 403)
        # the peer secret opens that route and no other
        secret = {"Authorization": "Bearer peer-secret-a"}
        self.assertEqual(self.a.request("POST", "/api/lessons/peer", body, headers=secret)[0], 200)
        self.assertEqual(self.a.request("POST", "/api/lessons/narrate", {"text": "x"}, headers=secret)[0], 401)
        status, _, _ = self.a.request("POST", "/api/lessons/peer", {"kind": "commons", "name": "Ann", "text": "x"}, headers=secret)
        self.assertEqual(status, 400)     # a peer cannot speak as this instance's own player

    def test_an_instance_with_no_token_is_the_owners_but_the_peer_route_still_wants_its_secret(self):
        tmp = tempfile.mkdtemp()
        Path(f"{tmp}/secret").write_text("the-secret")
        server = Server(token=None, env_extra={"PEER_SECRET_FILE": f"{tmp}/secret", "LESSONS_CHARACTER": "Open",
                                                  "LESSON_SCRIPT": f"{tmp}/script.json", "LESSON_SCRIPT_STATE": f"{tmp}/ls.json"})
        try:
            self.assertEqual(server.request("GET", "/api/lessons/world")[0], 404)     # no world file, but the owner reached it
            body = {"kind": "commons", "name": "Other", "text": "hi"}
            self.assertEqual(server.request("POST", "/api/lessons/peer", body)[0], 403)
            self.assertEqual(server.request("POST", "/api/lessons/peer", body, headers={"Authorization": "Bearer the-secret"})[0], 200)
        finally:
            server.stop()

    def test_bad_coordinates_and_empty_words_are_refused(self):
        auth = {"Authorization": "Bearer token-a"}
        self.assertEqual(self.a.request("POST", "/api/lessons/presence", {"x": "1", "y": 2}, headers=auth)[0], 400)
        self.assertEqual(self.a.request("POST", "/api/lessons/presence", {"x": 10 ** 9, "y": 2}, headers=auth)[0], 400)
        self.assertEqual(self.a.request("POST", "/api/lessons/commons", {"text": "   "}, headers=auth)[0], 400)


if __name__ == "__main__":
    unittest.main()


class StudentShellTest(unittest.TestCase):
    """A school-mode student reaches the Laptop terminal's routes, and only the instance's own sandbox."""

    def test_shell_routes_are_student_routes(self):
        import school
        self.assertTrue(school.student_may("GET", "/api/lessons/shell/stream"))
        self.assertTrue(school.student_may("POST", "/api/lessons/shell/input"))
        self.assertTrue(school.student_may("POST", "/api/lessons/shell/resize"))
        self.assertFalse(school.student_may("POST", "/api/lessons/panels"))

    def test_only_the_own_laptop(self):
        import school
        with mock.patch.dict(os.environ, {"SCHOOL_MODE": "1", "LESSON_LAPTOP_CONTAINER": "lesson-laptop-x"}):
            self.assertTrue(school.shell_permitted("lesson-laptop-x"))
            self.assertFalse(school.shell_permitted("lesson-laptop"))
            self.assertFalse(school.shell_permitted("kali-ctf"))
        with mock.patch.dict(os.environ, {"SCHOOL_MODE": "1", "LESSON_LAPTOP_CONTAINER": ""}):
            self.assertFalse(school.shell_permitted("lesson-laptop-x"))
        with mock.patch.dict(os.environ, {"SCHOOL_MODE": ""}):
            self.assertTrue(school.shell_permitted("kali-ctf"))
