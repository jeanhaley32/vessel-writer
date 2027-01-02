"""Comments in the index database beside their file (WRITER_COMMENTS_STORE=both, backend/commenttables.py), against real servers.

The test that an older version of the writer works on a store that `both` has written needs that version's backend folder in
OLDER_BACKEND, and is skipped without it.

    .venv/bin/python -m unittest discover -s tests -p 'test_commenttables.py'
"""
import http.client
import http.server
import json
import os
import random
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import quote

from test_auth import REPO, TOKEN, Server, auth
from test_renames import store_as_it_was

try:
    import commenttables
    from test_school import ENV, SCHOOL_ENV, Keys, jwk, make_key, sign
    from vfs import VFS
except ImportError:
    auth = None

NOWHERE = "http://127.0.0.1:9/never"
KILLING_SECONDS = 20


def thread(ident, path, text="hm"):
    return {"id": ident, "path": path, "author": "jean", "text": text, "quote": None, "line": 1, "kind": "note", "at": 1.5, "replies": []}


def table_names(root):
    with sqlite3.connect(f"file:{root}/index.sqlite?mode=ro", uri=True) as db:
        return {name for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def rows(root):
    """What the tables hold, read without the code under test, and that each row is tied to what it should be."""
    db = sqlite3.connect(f"file:{root}/index.sqlite?mode=ro", uri=True)
    try:
        documents = dict(db.execute("SELECT id, path FROM documents"))
        by_path, meta = {}, {}
        for ident, doc_id, path, place, body in db.execute("SELECT id, doc_id, path, place, body FROM comment ORDER BY place"):
            name = path if doc_id is None else documents[doc_id]
            assert doc_id is not None or (path and path not in documents.values()), ("a document has this name", path)
            assert doc_id is None or path is None, path
            held = by_path.setdefault(name, [])
            assert place == len(held) and "path" not in json.loads(body) and json.loads(body)["id"] == ident
            held.append({**json.loads(body), "path": name})
        for doc_id, path, body in db.execute("SELECT doc_id, path, body FROM comment_meta"):
            assert doc_id is not None or path not in documents.values(), ("a document has this name", path)
            meta[path if doc_id is None else documents[doc_id]] = json.loads(body)
        return by_path, meta
    finally:
        db.close()


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.root = self.tmp / "root"
        self.server = None

    def start(self, store="both", app_dir=None, **env):
        if self.server:
            self.server.stop()
        self.server = Server(app_dir=app_dir, env_extra={"WRITER_ROOT": str(self.root), "WRITER_STATE_DIR": str(self.tmp / "state"),
                                                         "LISTEN_INJECT_URL": NOWHERE, "WRITER_COMMENTS_STORE": store, **env})
        self.addCleanup(self.server.stop)
        return self.server

    def ask(self, method, path, body=None, headers=None):
        status, raw, _ = self.server.request(method, path, body, headers=headers)
        return status, json.loads(raw)

    def do(self, method, path, body=None, headers=None):
        status, answer = self.ask(method, path, body, headers)
        self.assertEqual(status, 200, (method, path, body, answer))
        return answer

    def put(self, path, content="One line.\n\nTwo lines.\n"):
        return self.do("PUT", "/api/doc", {"path": path, "content": content})

    def comment(self, path, text="hm", **body):
        return self.do("POST", "/api/comments", {"path": path, "text": text, "line": 1, "author": "jean", **body})["id"]

    def listed(self, path, query="", headers=None):
        return self.do("GET", f"/api/comments?path={quote(path)}{query}", headers=headers)["comments"]

    def file(self):
        try:
            kept = json.loads((self.tmp / "state/comments.json").read_text())
        except FileNotFoundError:
            return {}, {}
        return {path: threads for path, threads in kept["by_path"].items() if threads}, kept["meta"]

    def same(self, failed=0):
        """The tables say what the file says, by their own reading and by the server's."""
        self.assertEqual(rows(self.root), self.file())
        report = self.do("GET", "/api/comments/store")
        self.assertEqual((report["differences"], report["failed_writes"]), ([], failed))
        self.assertEqual(report["threads"]["file"], report["threads"]["database"])
        return report

    def elsewhere(self):
        """The index, opened by another process as far as the server can tell."""
        db = sqlite3.connect(self.root / "index.sqlite", isolation_level=None, timeout=5)
        self.addCleanup(db.close)
        return db


class EveryOperation(Case):
    def steps(self):
        """Everything that changes a comment or what it hangs on, one thing at a time."""
        def post(route, **body):
            return lambda: self.do("POST", route, body)

        yield lambda: self.put("notes/Plan.md")
        yield lambda: self.put("notes/Other.md")
        ids = {}

        def comment(name, path="notes/Plan.md", **body):
            return lambda: ids.__setitem__(name, self.comment(path, **body))

        def on(name, route, path="notes/Plan.md", **body):
            return lambda: self.do("POST", f"/api/comments/{route}", {"path": path, "id": ids[name], **body})

        yield comment("line")
        yield comment("quote", quote="One line.", line=None)
        yield comment("assistant", author="rodin", text="why?")
        yield on("line", "reply", text="because", author="rodin")
        yield on("line", "reply", text="I see", author="jean")
        yield on("quote", "detach", detached=True)
        yield on("quote", "detach", detached=False)
        yield on("line", "resolve")
        yield on("line", "restore")
        yield post("/api/comments/meta", path="notes/Plan.md", summary="a plan", thinking="hm")
        yield comment("refused", author="rodin", quote="Two", proposal="Three")
        yield on("refused", "decide", decision="rejected", by="jean")
        yield comment("taken", author="rodin", quote="Two", proposal="Three")
        yield on("taken", "decide", decision="accepted", by="jean", apply=True)
        yield post("/api/doc/edit", path="notes/Plan.md", ops=[{"op": "replace", "anchor": "One line", "text": "A single line"}])
        yield lambda: self.do("PUT", "/api/doc", {"path": "notes/Plan.md", "content": "A single long line.\n\nThree lines.\n", "external": True})
        yield post("/api/board/append", path="notes/Plan.md", board="flow", ops=[{"op": "node", "id": "web", "label": "Web"}])
        yield comment("board", board="flow", element="web")
        yield on("board", "reply", text="on the board", author="rodin")
        yield post("/api/move", old="notes/Plan.md", new="notes/Scheme.md")
        yield post("/api/move", old="notes", new="old/notes")
        yield post("/api/delete", path="old/notes/Scheme.md")
        yield comment("while deleted", path="old/notes/Scheme.md")
        yield post("/api/undelete", path="old/notes/Scheme.md")
        yield post("/api/board/delete", path="old/notes/Scheme.md", board="flow", confirm=True)
        yield comment("no document", path="later.md")
        yield post("/api/comments/meta", path="later.md", summary="not there yet")
        yield lambda: self.put("later.md")
        yield post("/api/move", old="later.md", new="now.md")
        yield comment("a name waits", path="target.md")
        yield comment("it waits too", path="target.md")
        yield post("/api/comments/meta", path="target.md", summary="waiting")
        yield post("/api/move", old="now.md", new="target.md")
        yield comment("other", path="old/notes/Other.md")
        yield post("/api/rmdir", path="old", recursive=True)
        yield post("/api/reap?grace_days=0")
        yield lambda: self.put("old/notes/Scheme.md", "Something else.\n")
        yield post("/api/move", old="old/notes/Scheme.md", new="again.md")
        yield post("/api/comments/resolve", path="target.md")

    def outcome(self):
        """What is kept in the end, without its ids and times."""
        named = {}

        def plain(value):
            if isinstance(value, dict):
                return {k: named.setdefault(v, len(named)) if k in ("id", "instance") else plain(v)
                        for k, v in value.items() if k not in ("at", "archived_at", "decided_at", "detached_at")}
            return [plain(v) for v in value] if isinstance(value, list) else value
        return plain(list(self.file()))

    def test_after_each_operation_both_stores_say_the_same(self):
        self.start()
        for number, step in enumerate(self.steps()):
            step()
            with self.subTest(step=number):
                self.same()
        both = self.outcome()
        self.assertEqual({path: len(threads) for path, threads in both[0].items()},
                         {"again.md": 7, "target.md": 3, "old/notes/Other.md": 1})
        self.setUp()
        self.start("files")
        for step in self.steps():
            step()
        self.assertEqual(self.outcome(), both)

    def test_a_named_assistants_comments(self):
        self.start(WRITER_OWNER_NAME="Sam", WRITER_ASSISTANT_NAME="Helper")
        made = self.do("POST", "/api/personas", {"name": "Ada"})
        ident, hers = made["persona"]["id"], {"Authorization": "Bearer " + made["key"]}
        self.put("Plan.md")
        asked = self.do("POST", "/api/comments", {"path": "Plan.md", "quote": "One line.", "text": "Why?"}, hers)["id"]
        self.do("POST", "/api/comments/reply", {"path": "Plan.md", "id": asked, "text": "Because.", "author": "jean"})
        self.same()
        proposed = self.do("POST", "/api/comments", {"path": "Plan.md", "quote": "Two", "proposal": "Three"}, hers)["id"]
        self.do("POST", "/api/comments/decide", {"path": "Plan.md", "id": proposed, "decision": "rejected", "by": "jean"})
        self.assertEqual(rows(self.root)[0]["Plan.md"][1]["untold"], ident)
        self.same()
        self.assertEqual([w["id"] for w in self.do("GET", "/api/inbox", headers=hers)["waiting"]], [asked, proposed])
        self.do("POST", "/api/inbox/seen", {"ids": [proposed]}, hers)
        self.same()
        self.assertEqual([c["as"] for c in self.listed("Plan.md", headers=hers)], ["Ada"])
        self.assertEqual(self.ask("GET", "/api/comments/store", headers=hers)[0], 403)


class Starting(Case):
    def state(self, by_path, meta=None):
        (self.tmp / "state").mkdir(exist_ok=True)
        (self.tmp / "state/comments.json").write_text(json.dumps({"by_path": by_path, "meta": meta or {}}))

    def test_files_leaves_the_database_as_it_was(self):
        for store in ("files", ""):
            self.start(store)
            self.put("A.md")
            self.comment("A.md")
            self.assertEqual(table_names(self.root), {"documents", "versions", "folders", "renames", "shortcuts", "sqlite_sequence"})
            self.assertEqual(self.ask("GET", "/api/comments/store")[0], 404)

    def test_any_other_value_is_refused_by_name_before_anything_is_made(self):
        for store, said in (("database", "WRITER_COMMENTS_STORE=database is not built yet"), ("Both", "WRITER_COMMENTS_STORE is 'Both'")):
            env = {**os.environ, "WRITER_ROOT": str(self.root), "WRITER_STATE_DIR": str(self.tmp / "state"), "WRITER_COMMENTS_STORE": store}
            out = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); import app", str(REPO / "backend")],
                                 env=env, capture_output=True, text=True, timeout=60)
            self.assertNotEqual(out.returncode, 0)
            self.assertIn(said, out.stderr)
            self.assertFalse(self.root.exists())

    def test_back_and_forth_between_files_and_both(self):
        self.start("files")
        self.put("A.md")
        self.comment("A.md")
        self.start("both")
        self.same()
        gone = self.comment("A.md", "second")
        self.do("POST", "/api/comments/meta", {"path": "A.md", "summary": "s"})
        self.same()
        held = rows(self.root)
        self.start("files")
        self.do("POST", "/api/comments/resolve", {"path": "A.md", "id": gone})
        self.comment("B.md")
        self.assertEqual(rows(self.root), held)      # left as they were
        self.do("POST", "/api/move", {"old": "A.md", "new": "B2.md"})
        self.start("both")
        self.same()

    def test_the_tables_are_filled_anew_whatever_they_held(self):
        self.start()
        self.put("A.md")
        self.comment("A.md")
        self.server.stop()
        db = self.elsewhere()
        db.executescript("DROP TABLE comment; CREATE TABLE comment(something TEXT); DELETE FROM comment_meta; "
                         "INSERT INTO comment_meta(path, body) VALUES('ghost.md', '{}')")
        self.start()
        self.same()

    def test_the_renames_at_start_are_followed(self):
        store_as_it_was(self.root, {"drafts /a.md": "one", "b.md ": "two", "drafts/keep.md": "three"})
        self.state({"drafts /a.md": [thread("c1", "drafts /a.md")], "b.md ": [thread("c2", "b.md ")], "b.md": [thread("c3", "b.md")],
                    "none .md": [thread("c4", "none .md")], "empty.md": []}, {"drafts /a.md": {"summary": "s"}})
        self.start()
        self.same()
        self.assertEqual({path: [c["id"] for c in threads] for path, threads in rows(self.root)[0].items()},
                         {"drafts (2)/a.md": ["c1"], "b.md": ["c3", "c2"], "none .md": ["c4"]})

    def test_what_the_tables_cannot_hold_is_reported_and_keeps_nobody_from_commenting(self):
        self.state({"A.md": [thread("twice", "A.md", "SECRET one")], "B.md": [thread("twice", "B.md", "SECRET two")]})
        self.start()
        self.comment("A.md")
        report = self.do("GET", "/api/comments/store")
        self.assertEqual(report["differences"], [{"kind": "missing", "path": "A.md", "id": "twice"}])

    @unittest.skipUnless(os.environ.get("OLDER_BACKEND"), "needs OLDER_BACKEND")
    def test_the_writer_from_before_works_on_what_both_has_written(self):
        older = os.path.expanduser(os.environ["OLDER_BACKEND"])
        self.assertFalse(Path(older, "commenttables.py").exists())
        self.start()
        self.put("A.md")
        kept = self.comment("A.md")
        self.comment("no document.md")
        self.start(app_dir=older, PYTHONDONTWRITEBYTECODE="1")
        self.assertEqual([c["id"] for c in self.listed("A.md")], [kept])
        self.comment("A.md", "from before")
        self.put("no document.md")
        self.do("POST", "/api/move", {"old": "A.md", "new": "B.md"})
        self.do("POST", "/api/delete", {"path": "B.md"})
        self.do("POST", "/api/reap?grace_days=0")
        self.assertEqual(len(self.listed("B.md")), 2)
        self.start()
        self.same()


class AFailingDatabase(Case):
    def test_comments_go_on_while_another_process_holds_the_database(self):
        self.start()
        self.put("A.md")
        first = self.comment("A.md")
        db = self.elsewhere()
        db.execute("BEGIN IMMEDIATE")
        began = time.monotonic()
        second = self.comment("A.md", "SECRET", author="rodin")
        self.assertLess(time.monotonic() - began, 1)
        self.assertEqual([c["id"] for c in self.listed("A.md")], [first, second])
        report = self.do("GET", "/api/comments/store")
        self.assertEqual((report["failed_writes"], report["differences"]), (1, [{"kind": "missing", "path": "A.md", "id": second}]))
        self.assertEqual(report["threads"], {"file": 2, "database": 1})
        db.execute("ROLLBACK")
        self.comment("A.md", author="rodin")
        self.same(failed=1)

    def test_a_write_that_breaks_off_leaves_the_tables_whole_and_the_next_one_catches_up(self):
        self.start()
        self.put("f/A.md")
        for _ in range(3):
            self.comment("f/A.md", author="rodin")
        held = rows(self.root)
        db = self.elsewhere()
        db.execute("CREATE TRIGGER breaks BEFORE INSERT ON comment WHEN NEW.place = 2 BEGIN SELECT RAISE(ABORT, 'no'); END")
        self.do("POST", "/api/comments/resolve", {"path": "f/A.md"})
        self.assertEqual(rows(self.root), held)
        report = self.do("GET", "/api/comments/store")
        self.assertEqual([d["kind"] for d in report["differences"]], ["changed"] * 3)
        db.execute("DROP TRIGGER breaks")
        self.comment("f/A.md", author="rodin")
        self.same(failed=1)

    def test_without_its_tables_the_writer_goes_on_and_says_so(self):
        self.start()
        self.put("A.md")
        self.elsewhere().executescript("DROP TABLE comment; DROP TABLE comment_meta")
        made = self.comment("A.md", author="rodin")
        self.put("B.md")
        self.do("POST", "/api/move", {"old": "A.md", "new": "C.md"})
        self.do("POST", "/api/delete", {"path": "C.md"})
        self.do("POST", "/api/reap?grace_days=0")
        self.assertEqual([c["id"] for c in self.listed("C.md")], [made])
        self.assertEqual(self.ask("GET", "/api/comments/store")[0], 503)
        self.start()
        self.same()

    def test_a_difference_is_reported_and_not_repaired(self):
        self.start()
        self.put("A.md")
        first, second = (self.comment("A.md", "SECRET", author="rodin") for _ in range(2))
        self.do("POST", "/api/comments/meta", {"path": "A.md", "summary": "SECRET"})
        db = self.elsewhere()

        def found():
            status, raw, _ = self.server.request("GET", "/api/comments/store")
            self.assertEqual(status, 200)
            self.assertNotIn("SECRET", raw)
            return [(d["kind"], d["path"], d["id"]) for d in json.loads(raw)["differences"]]
        for change, back, said in (
                ("UPDATE comment SET place = 1 - place WHERE doc_id = 1", "UPDATE comment SET place = 1 - place WHERE doc_id = 1", [("order", "A.md", None)]),
                ("UPDATE comment SET doc_id = 77 WHERE doc_id = 1", "UPDATE comment SET doc_id = 1 WHERE doc_id = 77",
                 [("missing", "A.md", first), ("missing", "A.md", second), ("extra", None, first), ("extra", None, second)]),
                ("UPDATE comment_meta SET doc_id = NULL, path = 'A.md'", "UPDATE comment_meta SET doc_id = 1, path = NULL", [("unclaimed", "A.md", None)]),
                ("UPDATE comment_meta SET body = '{}'", None, [("meta changed", "A.md", None)])):
            db.execute(change)
            self.assertEqual(found(), said, change)
            self.comment("other.md", author="rodin")
            self.assertEqual(found(), said, change)
            if back:
                db.execute(back)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Tables(unittest.TestCase):
    """The module by itself."""

    def setUp(self):
        self.vfs = VFS(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.vfs.root)
        self.addCleanup(self.vfs.close)
        self.vfs.save("A.md", "text")
        self.tables = commenttables.CommentTables(self.vfs)
        self.comments = {"A.md": [thread("c1", "A.md", "SECRET")]}

    def refused(self):
        with self.assertLogs("vessel-writer.commenttables", "ERROR") as said:
            began = time.monotonic()
            self.tables.write(self.comments, {})
        self.assertLess(time.monotonic() - began, 0.5)
        self.assertNotIn("SECRET", "".join(said.output))

    def test_what_could_not_be_filled_is_filled_by_the_next_write(self):
        with mock.patch.object(commenttables, "_write_changes", side_effect=sqlite3.OperationalError("disk I/O error")):
            self.refused()
        self.assertEqual((self.tables.failed_writes, "comment" in table_names(self.vfs.root)), (1, False))
        self.tables.write(self.comments, {})
        self.assertEqual(self.tables.read(), (self.comments, {}))

    def test_a_comment_does_not_wait_for_the_index(self):
        held, over = threading.Event(), threading.Event()

        def hold():
            with self.vfs._lock:
                held.set()
                over.wait(5)
        holder = threading.Thread(target=hold)
        holder.start()
        held.wait(5)
        try:
            self.refused()
        finally:
            over.set()
            holder.join()

    def test_a_change_the_index_has_under_way_is_neither_kept_nor_undone(self):
        self.tables.write({}, {})
        self.vfs.db.execute("UPDATE documents SET title='half'")
        self.refused()
        self.assertTrue(self.vfs.db.in_transaction)
        self.vfs.db.commit()
        self.assertEqual(self.vfs.tree()[0]["title"], "half")
        self.assertEqual(self.vfs.db.execute("PRAGMA busy_timeout").fetchone()[0], 5000)

    def test_only_what_changed_is_written(self):
        self.comments["A.md"] += [thread(f"n{i}", "A.md") for i in range(50)]
        self.tables.write(self.comments, {"A.md": {"summary": "s"}})
        before = self.vfs.db.total_changes
        self.tables.write(self.comments, {"A.md": {"summary": "s"}})
        self.assertEqual(self.vfs.db.total_changes, before)
        self.comments["A.md"][7]["text"] = "other"
        self.tables.write(self.comments, {"A.md": {"summary": "s"}})
        self.assertLessEqual(self.vfs.db.total_changes - before, 2)      # the row, and the one it replaces
        self.assertEqual(self.tables.read()[0], self.comments)


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class Others(unittest.TestCase):
    """Who is not the owner, through an Access login."""

    def through_access(self, **env):
        key = make_key()
        Keys.body = json.dumps({"keys": [jwk(key, "k1")]}).encode()
        keys = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keys)
        threading.Thread(target=keys.serve_forever, daemon=True).start()
        self.addCleanup(keys.server_close)
        self.addCleanup(keys.shutdown)
        server = Server(token=TOKEN, env_extra={**ENV, "WRITER_COMMENTS_STORE": "both", "LISTEN_INJECT_URL": NOWHERE, "LESSONS_PG_DSN": "",
                                                "ACCESS_CERTS_URL": f"http://127.0.0.1:{keys.server_port}/certs", **env})
        self.addCleanup(server.stop)

        def theirs(method, path, body=None):
            return server.request(method, path, body, headers={"Cf-Access-Jwt-Assertion": sign(key), "Cf-Ray": "abc"})

        def owners(method, path, body=None):
            return server.request(method, path, body, headers={"Cookie": f"{auth.COOKIE}={auth._session_value(TOKEN)}"})
        return server, theirs, owners

    def test_a_guests_comments(self):
        server, guest, owner = self.through_access(WRITER_GUEST="1")
        self.assertEqual(guest("PUT", "/api/doc", {"path": "A.md", "content": "One line.\n"})[0], 200)
        made = guest("POST", "/api/comments", {"path": "A.md", "text": "hm", "line": 1, "author": "rodin"})
        self.assertEqual(made[0], 200)
        self.assertEqual(guest("POST", "/api/comments", {"path": "none.md", "text": "hm", "line": 1})[0], 404)
        listed = json.loads(guest("GET", "/api/comments?path=A.md")[1])["comments"]
        self.assertEqual([(c["id"], c["author"]) for c in listed], [(json.loads(made[1])["id"], "jean")])
        self.assertEqual(rows(server.tmp + "/root")[0], {"A.md": listed})
        self.assertEqual(guest("GET", "/api/comments/store")[0], 404)
        self.assertEqual(server.request("GET", "/api/comments/store")[0], 401)
        status, raw, _ = owner("GET", "/api/comments/store")
        self.assertEqual((status, json.loads(raw)["differences"]), (200, []))

    def test_a_student(self):
        _, student, _ = self.through_access(**SCHOOL_ENV)
        self.assertEqual(student("GET", "/api/structure")[0], 200)
        self.assertEqual(student("GET", "/api/comments/store")[0], 404)


class Killed(Case):
    """SIGKILL at random moments, while documents are made, moved and purged and commented on."""

    def busy(self, seed, kept):
        """One who does all that until the server is gone, and notes the ids of the comments it was told were kept."""
        rng, mine = random.Random(seed), f"s{seed % 3}"
        names = [f"{folder}/{mine} {n}.md" for folder in ("a", "b") for n in range(3)]

        def once():
            path = rng.choice(names)
            kind = rng.randrange(9)
            if kind < 4:
                answer = self.server.request("POST", "/api/comments", {"path": path, "text": "hm", "line": 1, "author": "rodin"})
                if answer[0] == 200:
                    kept.append(json.loads(answer[1])["id"])
            elif kind == 4:
                self.server.request("PUT", "/api/doc", {"path": path, "content": f"text {rng.random()}\n"})
            elif kind == 5:
                self.server.request("POST", "/api/move", {"old": path, "new": rng.choice(names)})
            elif kind == 6:
                old, new = rng.sample(("a", "b", "c"), 2)
                self.server.request("POST", "/api/move", {"old": old, "new": new, "kind": "folder"})
            elif kind == 7:
                self.server.request("POST", "/api/comments/meta", {"path": path, "summary": str(rng.random())})
            else:
                self.server.request("POST", "/api/delete", {"path": path})
                self.server.request("POST", "/api/reap?grace_days=0")
        try:
            while True:
                once()
        except (OSError, http.client.HTTPException):
            return

    def test_after_any_death_the_tables_are_the_file_again(self):
        seed = random.randrange(10 ** 6)
        rng, kept, until, rounds = random.Random(seed), [], time.monotonic() + KILLING_SECONDS, 0
        self.start(COMMENTS_PER_DOC_CAP="100000")
        while time.monotonic() < until:
            busy = [threading.Thread(target=self.busy, args=(seed + rounds * 3 + n, kept)) for n in range(3)]
            for one in busy:
                one.start()
            time.sleep(rng.uniform(0.05, 0.9))
            self.server.proc.kill()
            for one in busy:
                one.join(10)
            self.start(COMMENTS_PER_DOC_CAP="100000")
            rounds += 1
            with self.subTest(seed=seed, round=rounds):
                self.same()
                there = {c["id"] for threads in rows(self.root)[0].values() for c in threads}
                self.assertLessEqual(set(kept), there)
        self.assertGreater(rounds, 4)
        self.assertGreater(len(kept), 50)


if __name__ == "__main__":
    unittest.main()
