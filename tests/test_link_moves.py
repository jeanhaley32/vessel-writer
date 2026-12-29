"""Updating links after a rename or a move (GET and POST /api/move/links), against a real server.

    .venv/bin/python -m unittest discover -s tests -p 'test_link_moves.py'
"""
import http.server
import json
import threading
import unittest
from urllib.parse import urlencode

from test_auth import Server, auth
from test_guest import LiveTab

try:
    from test_school import ENV, SCHOOL_ENV, TOKEN, Keys, jwk, jwt, make_key, sign
except ImportError:
    jwt = None


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Writer(unittest.TestCase):
    """A scratch server for each test: a move is about the whole document list."""

    def setUp(self):
        self.server = Server()
        self.addCleanup(self.server.stop)

    def who(self, method, path, body=None, **headers):
        return self.server.request(method, path, body, headers=headers)

    def call(self, method, path, body=None):
        status, raw, _ = self.who(method, path, body)
        return status, json.loads(raw)

    def write(self, **documents):
        for path, content in documents.items():
            self.put(path, content)

    def put(self, path, content):
        self.assertEqual(self.call("PUT", "/api/doc", {"path": path, "content": content})[0], 200, path)

    def text(self, path):
        return self.call("GET", "/api/doc?" + urlencode({"path": path}))[1]["content"]

    def move(self, old, new, kind="document"):
        self.assertEqual(self.call("POST", "/api/move", {"old": old, "new": new, "kind": kind})[0], 200)
        return {"old": old, "new": new, "kind": kind}

    def listing(self, move):
        return self.call("GET", "/api/move/links?" + urlencode(move))

    def update(self, move, found, documents=None):
        paths = [d["path"] for d in found["documents"]] if documents is None else documents
        return self.call("POST", "/api/move/links", {**move, "seen": found["seen"], "documents": paths})


class UpdatingTest(Writer):
    def test_what_would_change_is_listed_and_nothing_is_written_until_asked(self):
        self.put("notes/old.md", "# Old\n")
        self.put("a.md", "[[old]] and [again](notes/old.md)\n")
        self.put("b.md", "nothing to do with it\n")
        move = self.move("notes/old.md", "notes/new.md")
        status, found = self.listing(move)
        self.assertEqual(status, 200, found)
        self.assertEqual(found["documents"], [{"path": "a.md", "own": False, "links": [
            {"from": "old", "to": "new"}, {"from": "notes/old.md", "to": "notes/new.md"}]}])
        self.assertEqual(self.text("a.md"), "[[old]] and [again](notes/old.md)\n")
        status, done = self.update(move, found)
        self.assertEqual((status, done), (200, {"updated": ["a.md"], "failed": []}))
        self.assertEqual(self.text("a.md"), "[[new]] and [again](notes/new.md)\n")
        self.assertEqual(self.listing(move)[1]["documents"], [])

    def test_no_links_is_an_empty_list(self):
        self.put("old.md", "x")
        self.assertEqual(self.listing(self.move("old.md", "new.md"))[1]["documents"], [])

    def test_only_the_documents_that_were_named_are_changed(self):
        for name in ("a.md", "b.md"):
            self.put(name, "[[old]]")
        self.put("old.md", "x")
        move = self.move("old.md", "new.md")
        _, found = self.listing(move)
        self.assertEqual(self.update(move, found, ["b.md", "gone.md"])[1],
                         {"updated": ["b.md"], "failed": [{"path": "gone.md", "reason": "it is not there any more"}]})
        self.assertEqual((self.text("a.md"), self.text("b.md")), ("[[old]]", "[[new]]"))

    def test_the_text_before_stays_in_the_history(self):
        self.put("old.md", "x")
        self.put("a.md", "see [[old]]")
        move = self.move("old.md", "new.md")
        self.update(move, self.listing(move)[1])
        versions = self.call("GET", "/api/history?path=a.md")[1]["versions"]
        texts = [self.call("GET", f"/api/version?path=a.md&hash={v['hash']}")[1]["content"] for v in versions]
        self.assertEqual(texts, ["see [[new]]", "see [[old]]"])

    def test_a_folder_with_figures_and_links_inside_and_out(self):
        self.put("old/one.md", "[[two]] [b](old/two.md) [c](../out.md)")
        self.put("old/two.md", "x")
        self.put("old/f.typ", "x")
        self.put("out.md", "[[old/two|w]] ![F](old/f.typ) [[one]]")
        move = self.move("old", "far/new", "folder")
        _, found = self.listing(move)
        self.assertEqual([(d["path"], d["own"]) for d in found["documents"]], [("far/new/one.md", True), ("out.md", False)])
        self.assertEqual(self.update(move, found)[1]["updated"], ["far/new/one.md", "out.md"])
        self.assertEqual(self.text("out.md"), "[[far/new/two|w]] ![F](far/new/f.typ) [[one]]")
        self.assertEqual(self.text("far/new/one.md"), "[[two]] [b](far/new/two.md) [c](../../out.md)")

    def test_code_files_are_not_rewritten(self):
        self.put("old.md", "x")
        self.put("tool.py", "# [[old]]\n")
        self.put("Makefile", "# [[old]]\n")
        self.put("TODO", "[[old]]\n")
        move = self.move("old.md", "new.md")
        self.assertEqual([d["path"] for d in self.listing(move)[1]["documents"]], ["TODO"])


class AfterwardsTest(Writer):
    """What happens between the question and the answer."""

    def renamed(self):
        self.put("old.md", "the one")
        self.put("a.md", "[[old]]")
        move = self.move("old.md", "new.md")
        return move, self.listing(move)[1]

    def assert_refused(self, move, found, words):
        status, body = self.update(move, found)
        self.assertEqual(status, 409, body)
        self.assertIn(words, body["detail"])
        self.assertEqual(self.text("a.md"), "[[old]]")

    def test_a_second_rename(self):
        move, found = self.renamed()
        self.move("new.md", "newer.md")
        self.assert_refused(move, found, "moved again")
        self.assertEqual(self.listing(move)[0], 409)

    def test_a_second_rename_and_another_document_in_its_place(self):
        move, found = self.renamed()
        self.put("other.md", "another")
        self.move("new.md", "newer.md")
        self.move("other.md", "new.md")
        self.assert_refused(move, found, "moved again")

    def test_the_old_name_taken_again(self):
        move, found = self.renamed()
        self.put("old.md", "a new one")
        self.assert_refused(move, found, "old name")
        self.assertEqual(self.listing(move)[0], 409)

    def test_the_old_name_taken_in_another_folder(self):
        move, found = self.renamed()
        self.put("sub/old.md", "a new one")
        self.assertEqual(self.update(move, found)[1], {"updated": [], "failed": []})
        self.assertEqual(self.text("a.md"), "[[old]]")

    def test_an_edit_made_meanwhile_is_kept(self):
        move, found = self.renamed()
        self.put("a.md", "A first line.\n\n[[old]] and [[old|once more]]\n")
        self.assertEqual(self.update(move, found)[1]["updated"], ["a.md"])
        self.assertEqual(self.text("a.md"), "A first line.\n\n[[new]] and [[new|once more]]\n")


class LiveTest(Writer):
    def test_an_open_tab_gets_it_and_keeps_what_it_is_typing(self):
        self.put("old.md", "x")
        self.put("a.md", "start [[old]] end")
        tab = LiveTab(self, "a.md", self.who)
        move = self.move("old.md", "new.md")
        found = self.listing(move)[1]
        self.assertEqual(tab.post(tab.edit(lambda t: t.__iadd__(" typed")))[0], 200)      # sent, not yet saved
        later = tab.edit(lambda t: t.insert(0, "late "))                                   # not yet sent
        self.assertEqual(self.update(move, found)[1]["updated"], ["a.md"])
        self.assertEqual(self.text("a.md"), "start [[new]] end typed")
        self.assertEqual(tab.post(later)[0], 200)
        live = self.call("GET", "/api/doc?collab=1&path=a.md")[1]
        self.assertEqual((live["content"], live["ysession"]), ("late start [[new]] end typed", tab.session))

    def test_a_link_only_typed_in_an_open_tab_is_found(self):
        self.put("old.md", "x")
        self.put("a.md", "")
        tab = LiveTab(self, "a.md", self.who)
        tab.post(tab.edit(lambda t: t.__iadd__("[[old]]")))
        move = self.move("old.md", "new.md")
        self.assertEqual([d["path"] for d in self.listing(move)[1]["documents"]], ["a.md"])


class CommentsTest(Writer):
    def comment(self, path, quote, **more):
        status, body = self.call("POST", "/api/comments", {"path": path, "text": "a thought", "quote": quote, **more})
        self.assertEqual(status, 200, body)

    def quotes(self, path):
        return [c["quote"] for c in self.call("GET", f"/api/comments?path={path}")[1]["comments"]]

    def test_comments_follow_the_link_they_quote(self):
        self.put("old.md", "x")
        self.put("a.md", "Read [the page](old.md) first.")
        self.comment("a.md", "[the page](old.md) first")
        move = self.move("old.md", "new.md")
        self.update(move, self.listing(move)[1])
        self.assertEqual(self.quotes("a.md"), ["[the page](new.md) first"])

    def test_one_that_cannot_be_updated_is_named_and_the_others_are(self):
        self.put("old.md", "x")
        for path in ("a.md", "b.md", "c.md"):
            self.put(path, "See [[old]].")
        self.comment("b.md", "See [[old]].", proposal="See nothing.")
        move = self.move("old.md", "new.md")
        _, done = self.update(move, self.listing(move)[1])
        self.assertEqual(done, {"updated": ["a.md", "c.md"],
                                "failed": [{"path": "b.md", "reason": "a proposed change quotes one of its links"}]})
        self.assertEqual(self.text("b.md"), "See [[old]].")


class HiddenTest(Writer):
    def test_hidden_folders_are_not_named_or_changed(self):
        self.put("old.md", "x")
        self.put("seen.md", "[[old]]")
        self.put("private/secret.md", "[[old]]")
        self.call("POST", "/api/hidden", {"folders": ["private"]})
        move = self.move("old.md", "new.md")
        _, found = self.listing(move)
        self.assertEqual([d["path"] for d in found["documents"]], ["seen.md"])
        _, done = self.update(move, found, ["seen.md", "private/secret.md"])
        self.assertEqual(done["updated"], ["seen.md"])
        self.assertEqual(done["failed"], [{"path": "private/secret.md", "reason": "it is not there any more"}])
        self.assertEqual(self.text("private/secret.md"), "[[old]]")

    def test_a_move_into_a_hidden_folder_does_not_write_its_name_elsewhere(self):
        self.put("old.md", "x")
        self.put("seen.md", "[[old]]")
        self.put("private/keep.md", "x")
        self.call("POST", "/api/hidden", {"folders": ["private"]})
        move = self.move("old.md", "private/new.md")
        self.assertEqual(self.listing(move)[1]["documents"], [])


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class OthersTest(unittest.TestCase):
    """A guest and a student have neither route."""

    def refused(self, mode_env, headers):
        key = make_key()
        Keys.body = json.dumps({"keys": [jwk(key, "k1")]}).encode()
        keys = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=keys.serve_forever, daemon=True).start()
        self.addCleanup(keys.shutdown)
        server = Server(token=TOKEN, env_extra={**ENV, **mode_env, "LISTEN_INJECT_URL": "http://127.0.0.1:9/never",
                                                "ACCESS_CERTS_URL": f"http://127.0.0.1:{keys.server_port}/certs"})
        self.addCleanup(server.stop)
        owner = {"Authorization": f"Bearer {TOKEN}"}
        for path, content in (("old.md", "x"), ("a.md", "[[old]]")):
            self.assertEqual(server.request("PUT", "/api/doc", {"path": path, "content": content}, headers=owner)[0], 200)
        move = {"old": "old.md", "new": "new.md", "kind": "document"}
        self.assertEqual(server.request("POST", "/api/move", move, headers=owner)[0], 200)
        theirs = {"Cf-Access-Jwt-Assertion": sign(key), **headers}
        status, body, _ = server.request("GET", "/api/move/links?" + urlencode(move), headers=theirs)
        self.assertEqual(status, 404, body)
        self.assertNotIn("a.md", body)
        status, raw, _ = server.request("GET", "/api/move/links?" + urlencode(move), headers=owner)
        self.assertEqual(status, 200, raw)
        asked = {**move, "seen": json.loads(raw)["seen"], "documents": ["a.md"]}
        self.assertEqual(server.request("POST", "/api/move/links", asked, headers=theirs)[0], 404)
        self.assertEqual(json.loads(server.request("GET", "/api/doc?path=a.md", headers=owner)[1])["content"], "[[old]]")

    def test_a_guest(self):
        self.refused({"WRITER_GUEST": "1"}, {"Cf-Ray": "abc"})

    def test_a_student(self):
        self.refused(SCHOOL_ENV, {})


if __name__ == "__main__":
    unittest.main()
