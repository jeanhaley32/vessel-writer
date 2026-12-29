"""Names that begin or end with a space: what norm() does with them now, and what happens to a store that holds some
from before, at the server's start.

    .venv/bin/python -m unittest discover -s tests -p 'test_renames.py'
"""
import itertools
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlencode

from test_auth import REPO, Server, auth
from vfs import VFS, norm


class NormTest(unittest.TestCase):
    PIECES = ("", " ", ".", " .. ", "a", " a", "a ", "b c", "\t", "\u00a0x", "..a")

    def test_a_path_normalized_twice_is_the_same_path(self):
        for parts in itertools.product(self.PIECES, repeat=3):
            once = norm("/".join(parts))
            self.assertEqual(norm(once), once, parts)

    def test_every_name_is_stripped(self):
        self.assertEqual(norm("/ notes.md"), "notes.md")
        self.assertEqual(norm("dest.md /"), "dest.md")
        self.assertEqual(norm(" drafts / typo.md "), "drafts/typo.md")
        self.assertEqual(norm("a/ /./ .. /b"), "a/b")

    def test_removing_a_folder_named_with_a_space_removes_that_folder(self):
        vfs = VFS(tempfile.mkdtemp())
        self.addCleanup(vfs.close)
        vfs.save("drafts/keep.md", "stays")
        self.assertEqual(vfs.save("drafts /typo.md", "goes")["path"], "drafts/typo.md")
        self.assertEqual(vfs.rmdir("drafts ", True)["deleted_docs"], ["drafts/keep.md", "drafts/typo.md"])


def store_as_it_was(root: Path, documents: dict, folders=()) -> None:
    """A store holding these paths as they are written here, which norm() no longer lets through."""
    vfs = VFS(root)
    for number, (path, content) in enumerate(documents.items()):
        vfs.save(f"placeholder{number}", content)
        vfs.db.execute("UPDATE documents SET path=?, title=? WHERE path=?",
                       (path, path.rsplit("/", 1)[-1], f"placeholder{number}"))
    for path in folders:
        vfs.db.execute("INSERT INTO folders(path, created_at) VALUES(?, 0)", (path,))
    vfs.db.commit()
    vfs.close()


class CleanPathsTest(unittest.TestCase):
    def store(self, documents, folders=()):
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root)
        store_as_it_was(root, documents, folders)
        vfs = VFS(root)
        self.addCleanup(vfs.close)
        return vfs

    def contents(self, vfs):
        return {d["path"]: vfs.read(d["path"])["content"] for d in vfs.tree()}

    def test_a_taken_name_is_numbered_and_nothing_is_merged_or_replaced(self):
        vfs = self.store({"drafts/keep.md": "keep", "drafts /typo.md": "typo", " drafts/third.md": "third",
                          "a.md": "first", " a.md": "second", "a.md ": "third a", "a (2).md": "fourth",
                          "x/ /y.md": "unnamed folder", "x/y.md": "beside it", "n /m ": "nested"},
                         folders=("drafts", "drafts ", " drafts", "drafts /empty "))
        vfs.clean_paths()
        self.assertEqual(self.contents(vfs), {
            "drafts/keep.md": "keep", "drafts (2)/third.md": "third", "drafts (3)/typo.md": "typo",
            "a.md": "first", "a (3).md": "second", "a (4).md": "third a", "a (2).md": "fourth",
            "x/untitled/y.md": "unnamed folder", "x/y.md": "beside it", "n/m": "nested"})
        self.assertEqual(vfs.folders(), ["drafts", "drafts (2)", "drafts (3)", "drafts (3)/empty"])
        self.assertEqual([d["path"] for d in vfs.tree() if norm(d["path"]) != d["path"]], [])

    def test_versions_and_deleted_documents_go_along_and_a_second_run_does_nothing(self):
        vfs = self.store({"old /a.md": "one", "old /gone.md": "deleted"})
        row = vfs.db.execute("SELECT id FROM documents WHERE path='old /a.md'").fetchone()
        digest = vfs.blobs.put(b"two")
        vfs.db.execute("INSERT INTO versions(doc_id,hash,at) VALUES(?,?,?)", (row["id"], digest, 2e9))
        vfs.db.execute("UPDATE documents SET current_hash=? WHERE id=?", (digest, row["id"]))
        vfs.db.execute("UPDATE documents SET deleted_at=1 WHERE path='old /gone.md'")
        vfs.db.commit()
        vfs.clean_paths()
        self.assertEqual(len(vfs.history("old/a.md")), 2)
        self.assertEqual([t["path"] for t in vfs.tombstones()], ["old/gone.md"])
        self.assertEqual(json.loads((vfs.root / "manifest.json").read_text()), {"old/a.md": digest})
        renamed = vfs.uncarried()
        self.assertEqual(renamed, ({"old /a.md": "old/a.md", "old /gone.md": "old/gone.md"}, {"old ": "old"}))
        vfs.carried()
        before = vfs.db.total_changes
        vfs.clean_paths()
        self.assertEqual((vfs.db.total_changes, vfs.uncarried()), (before, ({}, {})))


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class StartUpTest(unittest.TestCase):
    """The server started on a store from before."""

    LINKS = "[one](drafts%20/typo.md) [[keep]] [a](<drafts /typo.md>) ![fig](drafts%20/fig.typ) `drafts /typo.md`\n"

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        store_as_it_was(self.tmp / "root", {
            "drafts/keep.md": "keep", "drafts /typo.md": "the typo, with the word SECRET in it",
            "drafts /fig.typ": "#flow()", "index.md": self.LINKS}, folders=("drafts", "drafts "))
        self.state("comments", {"by_path": {"drafts /typo.md": [
            {"id": "c1", "path": "drafts /typo.md", "author": "jean", "text": "a note", "replies": []}]}, "meta": {}})
        self.state("boards", {"version": 2, "by_path": {"drafts /typo.md": {"main": {"ops": [], "next_seq": 1, "id": "b1"}}}})
        self.state("workspaces", {"workspaces": [{"id": "w", "name": "W", "label": "ws:w", "open": "drafts /typo.md", "items": [
            {"kind": "folder", "path": "drafts "}, {"kind": "doc", "path": "drafts /typo.md"},
            {"kind": "doc", "path": "drafts/keep.md"}]}]})
        self.state("books", {"books": {"drafts ": {"id": "b", "title": "T", "author": "", "order": ["drafts /typo.md"]}}})
        self.state("hidden", {"folders": ["drafts "], "ticket_labels": ["x"]})

    def state(self, name, value):
        (self.tmp / "state").mkdir(exist_ok=True)
        (self.tmp / "state" / f"{name}.json").write_text(json.dumps(value))

    def start(self):
        server = Server(env_extra={"WRITER_ROOT": str(self.tmp / "root"), "WRITER_STATE_DIR": str(self.tmp / "state"),
                                   "LISTEN_INJECT_URL": "http://127.0.0.1:9/never"})
        self.addCleanup(server.stop)
        return server

    def call(self, server, method, path, body=None):
        status, raw, _ = server.request(method, path, body)
        return status, json.loads(raw)

    def get(self, server, route, **query):
        status, body = self.call(server, "GET", f"{route}?{urlencode(query)}" if query else route)
        self.assertEqual(status, 200, (route, body))
        return body

    def carried_over(self, server):
        new = "drafts (2)/typo.md"
        listed = self.get(server, "/api/structure", all=1)
        self.assertEqual([d["path"] for d in listed["documents"]],
                         ["drafts (2)/fig.typ", new, "drafts/keep.md", "index.md"])
        self.assertEqual([d["path"] for d in self.get(server, "/api/structure")["documents"]],
                         ["drafts/keep.md", "index.md"])      # the hidden folder is still hidden
        self.assertEqual([c["id"] for c in self.get(server, "/api/comments", path=new)["comments"]], ["c1"])
        self.assertEqual([b["name"] for b in self.get(server, "/api/board/list", path=new)["boards"]], ["main"])
        workspace = self.get(server, "/api/workspaces")["workspaces"][0]
        self.assertEqual((workspace["open"], [i["path"] for i in workspace["items"]]),
                         (new, ["drafts (2)", new, "drafts/keep.md"]))
        books = self.get(server, "/api/books")["books"]
        self.assertEqual({folder: book["order"] for folder, book in books.items()}, {"drafts (2)": [new]})
        hidden = self.get(server, "/api/hidden")
        self.assertEqual((hidden["folders"], hidden["ticket_labels"]), (["drafts (2)"], ["x"]))
        text = self.get(server, "/api/doc", path="index.md")["content"]
        self.assertEqual(text, "[one](drafts%20%282%29/typo.md) [[keep]] [a](<drafts (2)/typo.md>) "
                               "![fig](drafts%20%282%29/fig.typ) `drafts /typo.md`\n")
        self.assertEqual(len(self.get(server, "/api/history", path="index.md")["versions"]), 2)

    def test_everything_keyed_by_a_path_follows_the_rename_once(self):
        server = self.start()
        self.carried_over(server)
        server.stop()
        self.carried_over(self.start())      # a second start changes nothing

    def test_what_a_crash_left_uncarried_is_carried_at_the_next_start(self):
        vfs = VFS(self.tmp / "root")
        vfs.clean_paths()      # and the process died here
        vfs.close()
        self.carried_over(self.start())

    def test_a_tab_from_before_reaches_its_own_document_under_the_old_name(self):
        server = self.start()
        self.call(server, "PUT", "/api/doc", {"path": "drafts/typo.md", "content": "another document by that name"})
        opened = self.get(server, "/api/doc", path="drafts /typo.md")
        self.assertEqual(opened["path"], "drafts (2)/typo.md")
        was = "the typo, with the word SECRET in it"
        status, body = self.call(server, "PUT", "/api/doc", {"path": "drafts /typo.md", "content": was + " and more",
                                                             "external": True, "base": was})
        self.assertEqual((status, body["path"]), (200, "drafts (2)/typo.md"), body)
        self.assertEqual(self.get(server, "/api/doc", path="drafts/typo.md")["content"], "another document by that name")
        self.assertEqual(self.call(server, "POST", "/api/delete", {"path": "drafts /typo.md"})[1],
                         {"deleted": "drafts (2)/typo.md"})

    def test_an_old_folder_name_moves_and_removes_that_folder_and_not_the_one_it_now_reads_as(self):
        server = self.start()
        self.assertEqual(self.call(server, "POST", "/api/move", {"old": "drafts ", "new": "typos", "kind": "folder"})[0], 200)
        self.assertEqual(self.get(server, "/api/hidden")["folders"], ["typos"])
        self.assertEqual([d["path"] for d in self.get(server, "/api/structure", all=1)["documents"]],
                         ["drafts/keep.md", "index.md", "typos/fig.typ", "typos/typo.md"])
        server.stop()
        self.setUp()
        status, body = self.call(self.start(), "POST", "/api/rmdir", {"path": "drafts ", "recursive": True})
        self.assertEqual((status, body["deleted_docs"]), (200, ["drafts (2)/fig.typ", "drafts (2)/typo.md"]), body)

    def test_the_log_names_what_was_renamed_and_shows_no_text(self):
        code = "import sys; sys.path.insert(0, sys.argv[1]); import app"
        env = {**os.environ, "WRITER_ROOT": str(self.tmp / "root"), "WRITER_STATE_DIR": str(self.tmp / "state"),
               "WRITER_CLIENTLOG": str(self.tmp / "c.log")}
        out = subprocess.run([sys.executable, "-c", code, str(REPO / "backend")], env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("renamed 'drafts /typo.md' to 'drafts (2)/typo.md'", out.stderr)
        self.assertNotIn("SECRET", out.stderr + out.stdout)


if __name__ == "__main__":
    unittest.main()
