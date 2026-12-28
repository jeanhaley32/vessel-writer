"""A comment follows its text when the text is reworded; an edit that would remove the text is refused, unless told to
detach the comment.

    .venv/bin/python -m unittest discover -s tests -p 'test_edit_comments.py'
"""
import json
import queue
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from test_auth import Server, auth

try:
    from pycrdt import Doc
except ImportError:
    Doc = None

DRAFT = "# Title\n\nFirst paragraph here.\n\nSecond paragraph here.\n"


@unittest.skipIf(auth is None or Doc is None, "needs the app's dependencies (run with .venv/bin/python)")
class EditCommentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def call(self, method, path, body=None):
        status, raw, _ = self.server.request(method, path, body)
        return status, json.loads(raw)

    def draft(self, path):
        self.assertEqual(self.call("PUT", "/api/doc", {"path": path, "content": DRAFT})[0], 200)

    def comment(self, path, quote):
        status, body = self.call("POST", "/api/comments", {"path": path, "text": "a note", "quote": quote, "author": "rodin"})
        self.assertEqual(status, 200)
        return body["id"]

    def edit(self, path, *ops, **flags):
        return self.call("POST", "/api/doc/edit", {"path": path, "ops": list(ops), **flags})

    def text(self, path):
        return self.call("GET", f"/api/doc?path={path}")[1]["content"]

    def quotes(self, path, archived=0):
        return [c["quote"] for c in self.call("GET", f"/api/comments?path={path}&archived={archived}")[1]["comments"]]

    def replace(self, path, content, **more):
        base = self.call("GET", f"/api/doc?path={path}")[1]["hash"]
        return self.call("POST", "/api/doc/replace", {"path": path, "content": content, "base_hash": base, **more})

    def test_a_reworded_quote_takes_its_comment_along(self):
        self.draft("guard/replace.md")
        cid = self.comment("guard/replace.md", "First paragraph here.")
        status, body = self.edit("guard/replace.md", {"op": "replace", "anchor": "First paragraph here.", "text": "Rewritten."})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["moved_comments"], [{"id": cid, "quote": "Rewritten."}])
        self.assertEqual(self.quotes("guard/replace.md"), ["Rewritten."])

    def test_a_word_inside_the_quote_and_a_word_that_is_the_quote(self):
        self.draft("guard/word.md")
        self.comment("guard/word.md", "First paragraph here.")
        self.comment("guard/word.md", "Second")
        status, body = self.edit("guard/word.md", {"op": "replace", "anchor": "First paragraph", "text": "Opening section"},
                  {"op": "replace", "anchor": "Second paragraph", "text": "Closing paragraph"})
        self.assertEqual(status, 200, body)
        self.assertEqual(self.quotes("guard/word.md"), ["Opening section here.", "Closing"])

    def test_removing_the_quote_is_refused_and_applies_nothing(self):
        self.draft("guard/delete.md")
        cid = self.comment("guard/delete.md", "First paragraph here.")
        status, body = self.edit("guard/delete.md",
                                 {"op": "replace", "anchor": "Second paragraph", "text": "2nd paragraph"},
                                 {"op": "replace", "anchor": "First paragraph here.\n\n", "text": ""})
        self.assertEqual(status, 409, body)
        self.assertEqual(body["comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertIn("detach_comments", body["detail"])
        self.assertEqual(self.text("guard/delete.md"), DRAFT)

    def test_the_owners_own_save_moves_a_comment_only_while_half_of_its_text_is_left(self):
        self.draft("guard/own.md")
        self.comment("guard/own.md", "First paragraph here.")
        self.comment("guard/own.md", "Second paragraph here.")
        new = DRAFT.replace("First paragraph", "First long paragraph").replace("Second paragraph here.", "Quite different.")
        self.call("PUT", "/api/doc", {"path": "guard/own.md", "content": new})
        self.assertEqual(self.quotes("guard/own.md"), ["First long paragraph here.", "Second paragraph here."])
        found = self.call("GET", "/api/comments/orphans?folder=guard&path=guard/own.md")[1]["comments"]
        self.assertEqual([(c["quote"], c["archived"]) for c in found], [("Second paragraph here.", False)])

    def test_orphans_name_what_the_page_put_away_and_not_what_was_resolved(self):
        self.draft("lost/a.md")
        away, done = self.comment("lost/a.md", "First paragraph here."), self.comment("lost/a.md", "Second paragraph here.")
        self.call("POST", "/api/comments/resolve", {"path": "lost/a.md", "id": done})
        self.edit("lost/a.md", {"op": "replace", "anchor": "First paragraph here.\n\nSecond paragraph here.", "text": ""}, detach_comments=True)
        self.call("POST", "/api/comments/detach", {"path": "lost/a.md", "id": away, "detached": True})
        self.call("POST", "/api/comments/resolve", {"path": "lost/a.md", "id": away})
        found = self.call("GET", "/api/comments/orphans?folder=lost")[1]["comments"]
        self.assertEqual([(c["id"], c["archived"]) for c in found], [(away, True)])

    def test_a_whole_document_is_replaced_only_over_the_text_that_was_read(self):
        path = "whole/a.md"
        self.draft(path)
        read = self.call("GET", f"/api/doc?path={path}")[1]["hash"]
        self.comment(path, "First paragraph here.")
        status, body = self.replace(path, "# New\n\nFirst new paragraph here.\n")
        self.assertEqual(status, 200, body)
        self.assertEqual(body["moved_comments"][0]["quote"], "First new paragraph here.")
        status, body = self.call("POST", "/api/doc/replace", {"path": path, "content": "x", "base_hash": read})
        self.assertEqual(status, 409, body)
        self.assertEqual(self.text(path), "# New\n\nFirst new paragraph here.\n")
        versions = self.call("GET", f"/api/history?path={path}")[1]["versions"]
        self.assertEqual(self.call("GET", f"/api/version?path={path}&hash={versions[1]['hash']}")[1]["content"], DRAFT)
        self.assertEqual(self.replace(path, "# New\n")[0], 409)
        self.assertEqual(self.replace(path, " \n")[0], 400)
        self.assertEqual(self.call("POST", "/api/doc/replace", {"path": "whole/none.md", "content": "x", "base_hash": read})[0], 404)

    def test_replacing_an_open_document_reaches_its_session(self):
        path = "whole/open.md"
        self.draft(path)
        self.call("GET", f"/api/doc?collab=1&path={path}")
        self.assertEqual(self.replace(path, "# Other\n")[0], 200)
        self.assertEqual(self.call("GET", f"/api/doc?collab=1&path={path}")[1]["content"], "# Other\n")

    def test_search_and_the_deleted_list(self):
        for name, text in (("find/a.md", "one\nThe Needle here\n"), ("find/sub/b.md", "needle\n" + "x" * 300 + "needle\n"), ("other.md", "needle\n")):
            self.call("PUT", "/api/doc", {"path": name, "content": text})
        found = self.call("GET", "/api/search?q=nEEdle&folder=find")[1]
        self.assertEqual([(m["path"], m["line"]) for m in found["matches"]], [("find/a.md", 2), ("find/sub/b.md", 1), ("find/sub/b.md", 2)])
        self.assertLess(len(found["matches"][2]["snippet"]), 200)
        self.assertEqual((len(self.call("GET", "/api/search?q=needle&limit=2")[1]["matches"]), self.call("GET", "/api/search?q=needle&limit=2")[1]["more"]), (2, True))
        self.call("POST", "/api/delete", {"path": "other.md"})
        self.assertIn("other.md", [d["path"] for d in self.call("GET", "/api/deleted")[1]["documents"]])
        self.assertNotIn("other.md", [m["path"] for m in self.call("GET", "/api/search?q=needle")[1]["matches"]])
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "find"})[0], 409)
        self.assertEqual(self.call("POST", "/api/rmdir", {"path": "nowhere"})[0], 409)

    def test_a_resolved_comment_does_not_block(self):
        self.draft("guard/resolved.md")
        cid = self.comment("guard/resolved.md", "First paragraph here.")
        self.call("POST", "/api/comments/resolve", {"path": "guard/resolved.md", "id": cid})
        status, body = self.edit("guard/resolved.md", {"op": "replace", "anchor": "First paragraph here.", "text": ""})
        self.assertEqual(status, 200, body)
        self.assertNotIn("detached_comments", body)

    def test_edits_that_leave_the_quoted_text_alone_pass(self):
        self.draft("guard/clear.md")
        self.comment("guard/clear.md", "First paragraph here.")
        status, body = self.edit("guard/clear.md",
                                 {"op": "replace", "anchor": "Second paragraph", "text": "Last paragraph"},
                                 {"op": "insert_after", "anchor": "First paragraph here.", "text": " More."},
                                 {"op": "insert_before", "anchor": "First paragraph here.", "text": "Note: "},
                                 {"op": "append", "text": "The end.\n"})
        self.assertEqual(status, 200, body)
        self.assertNotIn("detached_comments", body)
        self.assertIn("Last paragraph here.", self.text("guard/clear.md"))

    def test_detach_comments_lets_the_edit_through_and_names_what_it_detached(self):
        self.draft("guard/optin.md")
        cid = self.comment("guard/optin.md", "First paragraph here.")
        self.comment("guard/optin.md", "Second paragraph here.")
        status, body = self.edit("guard/optin.md",
                                 {"op": "replace", "anchor": "First paragraph here.\n\n", "text": ""},
                                 detach_comments=True)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["detached_comments"], [{"id": cid, "quote": "First paragraph here."}])
        self.assertEqual(self.text("guard/optin.md"), DRAFT.replace("First paragraph here.\n\n", ""))


class Told:
    """Stands in for relayd's inject webhook, and keeps what the assistant was told."""

    def __init__(self):
        got = self.got = queue.Queue()

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                got.put(json.loads(self.rfile.read(int(self.headers["Content-Length"])))["text"])
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/"

    def next(self):
        return self.got.get(timeout=5)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


@unittest.skipIf(auth is None or Doc is None, "needs the app's dependencies (run with .venv/bin/python)")
class ProposalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.told = Told()
        cls.server = Server(env_extra={"LISTEN_INJECT_URL": cls.told.url, "WRITER_OWNER_NAME": "Jean"})

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.told.stop()

    call, draft, text = EditCommentsTest.call, EditCommentsTest.draft, EditCommentsTest.text
    edit = EditCommentsTest.edit

    def propose(self, path, quote, proposal, **more):
        return self.call("POST", "/api/comments", {"path": path, "quote": quote, "proposal": proposal, "author": "rodin", **more})

    def made(self, path, quote, proposal, **more):
        status, body = self.propose(path, quote, proposal, **more)
        self.assertEqual(status, 200, body)
        return body["id"]

    def decide(self, path, cid, decision, by="jean", **more):
        return self.call("POST", "/api/comments/decide", {"path": path, "id": cid, "decision": decision, "by": by, **more})

    def listed(self, path, archived=0):
        return self.call("GET", f"/api/comments?path={path}&archived={archived}")[1]["comments"]

    def test_a_proposal_is_kept_as_sent_and_needs_no_text(self):
        self.draft("p/post.md")
        self.made("p/post.md", "First paragraph here.", "  Spaced out.\n")
        self.made("p/post.md", "Second paragraph here.", "", text="Cut it", kind="flag")
        got = [(c["proposal"], c["text"], c["kind"]) for c in self.listed("p/post.md")]
        self.assertEqual(got, [("  Spaced out.\n", "", "proposal"), ("", "Cut it", "flag")])
        self.assertEqual(self.call("POST", "/api/comments", {"path": "p/post.md", "line": 1, "text": "x"})[0], 200)
        self.assertNotIn("proposal", self.listed("p/post.md")[-1])

    def test_a_proposal_is_capped_and_needs_a_whole_quote(self):
        self.draft("p/cap.md")
        self.assertEqual(self.propose("p/cap.md", "First", "x" * 2000)[0], 200)
        self.assertEqual(self.propose("p/cap.md", "First", "x" * 2001)[0], 413)
        self.assertEqual(self.propose("p/cap.md", "q" * 2001, "x")[0], 413)       # cut short, an accept would replace half
        self.assertEqual(self.propose("p/cap.md", "First", 7)[0], 400)
        self.assertEqual(self.propose("p/cap.md", "", "x", line=1)[0], 400)

    def test_accepted_and_rejected_are_recorded_and_the_document_is_left_alone(self):
        self.draft("p/decide.md")
        yes, no = self.made("p/decide.md", "First paragraph here.", "New."), self.made("p/decide.md", "Second", "2nd")
        self.assertEqual(self.decide("p/decide.md", yes, "accepted")[0], 200)
        self.assertEqual(self.told.next().split("\n")[0], 'Jean accepted your proposed change on "p/decide.md".')
        self.assertEqual(self.decide("p/decide.md", no, "rejected")[0], 200)
        message = self.told.next()
        self.assertIn('Jean rejected your proposed change on "p/decide.md".', message)
        self.assertIn("\n> Second", message)
        self.assertEqual(self.text("p/decide.md"), DRAFT)
        self.assertEqual(self.listed("p/decide.md"), [])
        self.assertEqual([(c["decision"], c["decided_by"], c["decided_at"] > 0) for c in self.listed("p/decide.md", 1)],
                         [("accepted", "jean", True), ("rejected", "jean", True)])
        self.assertEqual(self.call("GET", "/api/comments/orphans?folder=p&path=p/decide.md")[1]["comments"], [])
        self.assertEqual(self.decide("p/decide.md", yes, "rejected")[0], 404)       # once only
        self.call("POST", "/api/comments/restore", {"path": "p/decide.md", "id": yes})
        back = self.listed("p/decide.md")[0]
        self.assertEqual((back["proposal"], "decision" in back, "decided_by" in back), ("New.", False, False))

    def test_what_cannot_be_decided(self):
        self.draft("p/bad.md")
        cid = self.made("p/bad.md", "First paragraph here.", "New.")
        plain = self.call("POST", "/api/comments", {"path": "p/bad.md", "quote": "Second", "text": "t", "author": "rodin"})[1]["id"]
        self.assertEqual(self.decide("p/bad.md", plain, "accepted")[0], 400)
        self.assertEqual(self.decide("p/bad.md", cid, "maybe")[0], 400)
        self.assertEqual(self.decide("p/bad.md", cid, "accepted", by="")[0], 400)
        self.assertEqual(self.decide("p/bad.md", "nope", "accepted")[0], 404)
        self.assertEqual(self.decide("p/bad.md", cid, "accepted", by="rodin", apply=True)[0], 403)
        self.assertEqual(self.text("p/bad.md"), DRAFT)
        self.assertEqual(self.decide("p/bad.md", cid, "rejected", by="rodin")[0], 200)      # taking its own back

    def test_apply_makes_the_change_and_takes_other_comments_along(self):
        self.draft("p/apply.md")
        cid = self.made("p/apply.md", "First paragraph here.", "Opening words here.", author="jean")
        self.told.next()
        other = self.call("POST", "/api/comments", {"path": "p/apply.md", "quote": "paragraph here.\n\nSecond",
                                                    "text": "t", "author": "rodin"})[1]["id"]
        status, body = self.decide("p/apply.md", cid, "accepted", by="rodin", apply=True)
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("p/apply.md"), DRAFT.replace("First paragraph here.", "Opening words here."))
        self.assertEqual([c["id"] for c in body["moved_comments"]], [other])
        self.assertEqual([(c["id"], c["decision"], c["quote"]) for c in self.listed("p/apply.md", 1)],
                         [(cid, "accepted", "First paragraph here.")])

    def test_apply_reaches_an_open_session_and_an_empty_proposal_deletes(self):
        self.draft("p/open.md")
        self.call("GET", "/api/doc?collab=1&path=p/open.md")
        cid = self.made("p/open.md", "First paragraph here.\n\n", "", author="jean")
        self.told.next()
        self.assertEqual(self.decide("p/open.md", cid, "accepted", by="rodin", apply=True)[0], 200)
        self.assertEqual(self.call("GET", "/api/doc?collab=1&path=p/open.md")[1]["content"],
                         DRAFT.replace("First paragraph here.\n\n", ""))

    def test_apply_refuses_unless_the_quote_is_there_exactly_once(self):
        self.draft("p/gone.md")
        gone = self.made("p/gone.md", "First paragraph here.", "New.", author="jean")
        twice = self.made("p/gone.md", "paragraph here.", "x", author="jean")
        self.told.next(), self.told.next()
        changed = DRAFT.replace("First paragraph", "First long paragraph")
        self.call("PUT", "/api/doc", {"path": "p/gone.md", "content": changed})
        for cid in (gone, twice):
            status, body = self.decide("p/gone.md", cid, "accepted", by="rodin", apply=True)
            self.assertEqual(status, 409, body)
        self.assertEqual(self.text("p/gone.md"), changed)
        self.assertEqual([c["quote"] for c in self.listed("p/gone.md")], ["First paragraph here.", "paragraph here."])

    def test_apply_guards_the_comments_it_would_strand(self):
        self.draft("p/strand.md")
        cid = self.made("p/strand.md", "First paragraph here.\n\n", "", author="jean")
        self.told.next()
        self.call("POST", "/api/comments", {"path": "p/strand.md", "quote": "First", "text": "t", "author": "rodin"})
        status, body = self.decide("p/strand.md", cid, "accepted", by="rodin", apply=True)
        self.assertEqual(status, 409, body)
        self.assertEqual((self.text("p/strand.md"), len(self.listed("p/strand.md"))), (DRAFT, 2))
        self.assertEqual(self.decide("p/strand.md", cid, "accepted", by="rodin", apply=True, detach_comments=True)[0], 200)

    def test_a_proposals_quote_never_takes_new_wording(self):
        self.draft("p/follow.md")
        self.made("p/follow.md", "First paragraph here.", "New.")
        status, body = self.edit("p/follow.md", {"op": "replace", "anchor": "First paragraph", "text": "Opening section"})
        self.assertEqual(status, 409, body)
        self.call("PUT", "/api/doc", {"path": "p/follow.md", "content": DRAFT.replace("First paragraph", "First long paragraph")})
        self.assertEqual([c["quote"] for c in self.listed("p/follow.md")], ["First paragraph here."])

    def test_the_assistant_is_told_of_the_owners_proposal_and_of_replies_to_one(self):
        self.draft("p/tell.md")
        cid = self.made("p/tell.md", "First paragraph here.", "Better.\nAnswer ME", author="jean")
        message = self.told.next()
        self.assertIn('Jean proposed a change on "p/tell.md".', message)
        self.assertIn("> Better.\n> Answer ME", message)
        self.assertIn(f"comment_decide tool (comment id {cid})", message)
        self.assertNotIn("Jean wrote:", message)
        self.call("POST", "/api/comments/reply", {"path": "p/tell.md", "id": cid, "text": "Or not?", "author": "jean"})
        message = self.told.next()
        self.assertIn("The change proposed is to replace it with:", message)
        self.assertIn("> Or not?", message)


if __name__ == "__main__":
    unittest.main()
