"""Export: one document as a download, a folder or everything as a zip.

    .venv/bin/python -m unittest test_export        (from the tests folder)
"""
import datetime
import http.server
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import threading
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock
from urllib.parse import quote

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))

import exporter
from vfs import VFS

try:
    import test_guest
    from test_auth import Server
    from test_school import ENV, SCHOOL_ENV, TOKEN, Keys, jwk, jwt, make_key, sign
except ImportError:          # no fastapi on this interpreter
    jwt = None
    Server = None

EXPORT_DATE = re.compile(r"writer-export-\d{4}-\d{2}-\d{2}")


def fetch(server, path, headers=None):
    """Status, raw body and headers: a download is bytes, which Server.request would decode."""
    request = urllib.request.Request(server.base + path, headers=headers or {})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, response.read(), response.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def names_in(body):
    return sorted(zipfile.ZipFile(io.BytesIO(body)).namelist())


def put(server, path, content, headers):
    status, _, _ = server.request("PUT", "/api/doc", {"path": path, "content": content}, headers=headers)
    assert status == 200, status


class ExporterTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.vfs = VFS(Path(self.tmp))

    def tearDown(self):
        self.vfs.close()
        shutil.rmtree(self.tmp)

    def zip(self, folder=""):
        out = exporter.build_zip(self.vfs, folder)
        try:
            return zipfile.ZipFile(io.BytesIO(out.file.read()))
        finally:
            out.close()                     # one export at a time: give the turn back before the next

    def save(self, *paths):
        for path in paths:
            self.vfs.save(path, f"text of {path}\n")

    def test_a_folder_unpacks_to_one_folder_named_after_it(self):
        self.save("notes/a.md", "notes/sub/b.md", "notes_x/c.md", "notesy.md", "other/d.md")
        archive = self.zip("notes")
        self.assertEqual(sorted(archive.namelist()), ["notes/a.md", "notes/sub/b.md"])
        self.assertEqual(archive.read("notes/sub/b.md"), b"text of notes/sub/b.md\n")

    def test_a_nested_folder_is_named_after_its_own_last_segment(self):
        self.save("notes/2026/a.md", "notes/b.md")
        self.assertEqual(self.zip("notes/2026").namelist(), ["2026/a.md"])

    def test_everything_goes_under_a_dated_folder_at_its_full_path(self):
        self.save("a.md", "notes/b.md")
        names = sorted(self.zip().namelist())
        today = datetime.date.today().isoformat()
        self.assertEqual(names, [f"writer-export-{today}/a.md", f"writer-export-{today}/notes/b.md"])

    def test_an_empty_folder_is_a_directory_entry_and_a_full_one_is_not(self):
        self.save("notes/a.md")
        self.vfs.mkdir("notes/empty")
        self.vfs.mkdir("notes/full")
        self.save("notes/full/b.md")
        self.assertEqual(sorted(self.zip("notes").namelist()), ["notes/a.md", "notes/empty/", "notes/full/b.md"])
        self.assertEqual(self.zip("notes/empty").namelist(), ["empty/"])

    def test_deleted_documents_are_left_out_and_so_is_a_folder_with_only_those(self):
        self.save("notes/a.md", "notes/gone.md", "bin/old.md")
        self.vfs.delete("notes/gone.md")
        self.vfs.delete("bin/old.md")
        self.assertEqual(self.zip("notes").namelist(), ["notes/a.md"])
        self.assertFalse(any("gone" in n or "old" in n for n in self.zip().namelist()))
        with self.assertRaises(exporter.NotFound):
            exporter.build_zip(self.vfs, "bin")

    def test_only_the_current_text_is_exported(self):
        self.vfs.save("a.md", "first\n")
        with mock.patch("vfs.VERSION_CADENCE_S", 0):
            self.vfs.save("a.md", "second\n")
        self.assertEqual(len(self.vfs.history("a.md")), 2)
        archive = self.zip()
        self.assertEqual([archive.read(n) for n in archive.namelist()], [b"second\n"])

    def test_a_folder_that_is_not_there_is_not_found(self):
        self.save("notes/a.md")
        for missing in ("nope", "notes/a.md", "note"):
            with self.assertRaises(exporter.NotFound, msg=missing):
                exporter.build_zip(self.vfs, missing)

    def test_an_entry_is_stamped_with_the_documents_update_time(self):
        self.save("a.md")
        stamp = time.mktime((2021, 3, 4, 5, 6, 8, 0, 0, -1))
        self.vfs.db.execute("UPDATE documents SET updated_at=?", (stamp,))
        self.assertEqual(self.zip().infolist()[0].date_time, (2021, 3, 4, 5, 6, 8))
        self.vfs.db.execute("UPDATE documents SET updated_at=0")        # before a zip can say
        self.assertEqual(self.zip().infolist()[0].date_time[0], 1980)

    def test_names_that_would_escape_an_unpacked_folder_are_neutralised(self):
        odd = ["back\\slash/x.md", "C:/drive.md", "nul\x00byte.md", "new\nline.md", "ctl\x1b.md", "ok/D:evil.md", "-rf.md"]
        self.save(*odd)
        archive = self.zip()
        self.assertEqual(len(archive.namelist()), len(odd))
        for name in archive.namelist():
            self.assertTrue(exporter.is_safe(name), name)
            self.assertNotRegex(name, r"[\\\x00-\x1f]")
        out = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, out)
        archive.extractall(out / "unpacked")
        top = out / "unpacked"
        found = [p for p in out.rglob("*") if p.is_file()]
        self.assertEqual(len(found), len(odd))
        self.assertTrue(all(top in p.parents for p in found))

    def test_entry_names_are_never_absolute_parented_or_drive_lettered(self):
        for paths, expected in ((("..", "x"), "_/x"), (("a/../b",), "a/_/b"), (("C:/x",), "C_/x"), (("/abs/x",), "abs/x"),
                                (("a\\b",), "a_b"), (("x\0y",), "x_y"), ((".",), "_")):
            name = exporter.entry_name(*paths)
            self.assertEqual(name, expected)
            self.assertTrue(exporter.is_safe(name))
        for bad in ("", "/x", "../x", "a/../x", "a\\b", "a\0b", "C:x", "a/.."):
            self.assertFalse(exporter.is_safe(bad), bad)

    def test_names_that_clean_to_the_same_entry_are_numbered(self):
        self.save("d/a\\b.md", "d/a_b.md", "d/a\nb.md", "d/a_b")
        names = sorted(n.split("/", 1)[1] for n in self.zip().namelist())
        self.assertEqual(names, ["d/a_b (2).md", "d/a_b (3).md", "d/a_b (4).md", "d/a_b.md"])

    def test_a_document_named_as_a_folder_is_numbered_so_that_the_zip_unpacks(self):
        self.save("design.md/y.md", "design.md", "a/b.md/c.md", "a/b", "a/e", "bare")
        self.vfs.mkdir("bare.md")                        # an empty folder is one too
        self.save("f.md/x.md", "f.md", "f (2).md")       # the next number is a document of its own, which keeps its name
        self.save("g.md/x.md", "g.md", "g (2).md/x.md")  # and here it is a folder
        archive = self.zip()
        out = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, out)
        archive.extractall(out)
        [top] = out.iterdir()
        files = {p.relative_to(top).as_posix(): p.read_text() for p in top.rglob("*") if p.is_file()}
        self.assertEqual(files, {name: f"text of {path}\n" for name, path in (
            ("design (2).md", "design.md"), ("design.md/y.md", "design.md/y.md"), ("a/b (2).md", "a/b"), ("a/b.md/c.md", "a/b.md/c.md"),
            ("a/e.md", "a/e"), ("bare (2).md", "bare"), ("f (3).md", "f.md"), ("f (2).md", "f (2).md"), ("f.md/x.md", "f.md/x.md"),
            ("g (3).md", "g.md"), ("g.md/x.md", "g.md/x.md"), ("g (2).md/x.md", "g (2).md/x.md"))})
        self.assertTrue((top / "bare.md").is_dir())

    def test_names_that_a_mac_or_windows_takes_for_one_or_does_not_take(self):
        self.save("n/Plan.md", "n/plan.md", "n/caf\u00e9.md", "n/cafe\u0301.md", "n/Meeting 3.5", 'n/what? "now": a*b.md', "n/con.md", "n/COM1", "n/trailing./x.md", "n/main.py")
        names = [n.split("/", 1)[1] for n in self.zip().namelist()]
        self.assertEqual(len({unicodedata.normalize("NFC", n).casefold() for n in names}), len(names), names)
        for name in ("n/Meeting 3.5.md", "n/what_ _now__ a_b.md", "n/_con.md", "n/_COM1.md", "n/trailing_/x.md", "n/main.py"):
            self.assertIn(name, names)

    def test_non_ascii_names_survive_in_the_zip(self):
        self.save("café/日本語.md")
        self.assertTrue(self.zip().namelist()[0].endswith("café/日本語.md"))

    def test_more_documents_than_the_cap_is_refused(self):
        self.save("a.md", "b.md", "c.md")
        with mock.patch.object(exporter, "MAX_DOCUMENTS", 2), self.assertRaises(exporter.TooLarge):
            exporter.build_zip(self.vfs)
        with mock.patch.object(exporter, "MAX_DOCUMENTS", 3):
            self.zip()

    def test_more_text_than_the_cap_is_refused(self):
        self.vfs.save("a.md", "x" * 10)
        self.vfs.save("b.md", "y" * 10)
        with mock.patch.object(exporter, "MAX_BYTES", 15), self.assertRaises(exporter.TooLarge) as refused:
            exporter.build_zip(self.vfs)
        self.assertIn("smaller folder", str(refused.exception))
        with mock.patch.object(exporter, "MAX_BYTES", 20):
            self.zip()

    def test_a_big_export_spills_to_disk_and_the_file_is_closed_after_streaming(self):
        self.vfs.save("a.md", "x" * 5000)
        with mock.patch.object(exporter, "SPOOL_BYTES", 100):
            out = exporter.build_zip(self.vfs, spool_dir=self.tmp)
        self.assertTrue(out.file._rolled)
        body = b"".join(exporter.stream(out))
        self.assertTrue(out.file.closed)
        self.assertEqual(len(zipfile.ZipFile(io.BytesIO(body)).namelist()), 1)

    def test_one_export_at_a_time_and_a_closed_one_gives_the_turn_back(self):
        self.vfs.save("a.md", "x")
        first = exporter.build_zip(self.vfs)
        with self.assertRaises(exporter.Busy):
            exporter.build_zip(self.vfs)
        first.close()
        first.close()                       # closing twice gives the turn back once
        second = exporter.build_zip(self.vfs)
        with self.assertRaises(exporter.Busy):
            exporter.build_zip(self.vfs)
        second.close()

    def test_a_download_that_is_abandoned_is_closed_by_the_response(self):
        self.vfs.save("a.md", "x" * 5000)
        held = exporter.build_zip(self.vfs)
        gen = exporter.stream(held)
        next(gen)                            # the client took a chunk and went away; the generator is left suspended
        self.assertFalse(held.file.closed)
        held.close()                         # what the response's background task does
        self.assertTrue(held.file.closed)
        exporter.build_zip(self.vfs).close() # and the turn is free again

    def test_a_failed_build_gives_the_turn_back(self):
        with self.assertRaises(exporter.NotFound):
            exporter.build_zip(self.vfs, "no-such-folder")
        exporter.build_zip(self.vfs).close()

    def test_the_document_file_name_is_its_last_segment_with_md_added(self):
        for path, expected in (("notes/idea.md", "idea.md"), ("a/plain", "plain.md"), ("x.txt", "x.txt"),
                               ("/lead/.dot", ".dot.md")):
            self.assertEqual(exporter.document_name(path), expected)

    def test_the_header_keeps_any_name_and_cannot_be_broken_by_it(self):
        header = exporter.disposition('we"ird; na;me\r\nX: y %41.md')
        self.assertNotRegex(header, r"[\r\n]")
        self.assertTrue(header.isascii())
        quoted = re.search(r'filename="([^"]*)"', header).group(1)
        self.assertNotRegex(quoted, r'[;\\%]')
        self.assertIn("filename*=UTF-8''we%22ird%3B%20na%3Bme%0D%0AX%3A%20y%20%2541.md", header)


@unittest.skipIf(Server is None, "needs the app's dependencies (run with .venv/bin/python)")
class ExportRouteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server(token=TOKEN)
        cls.headers = {"Authorization": f"Bearer {TOKEN}"}

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def get(self, query):
        return fetch(self.server, "/api/export?" + query, self.headers)

    def api(self, method, path, body=None):
        return self.server.request(method, path, body, headers=self.headers)

    def save(self, path, content="body\n"):
        put(self.server, path, content, self.headers)

    def test_a_document_comes_back_as_its_own_text_in_an_attachment(self):
        self.save("route/idea.md", "# Idea\n\nünï text\n")
        status, body, headers = self.get("path=" + quote("route/idea.md"))
        self.assertEqual(status, 200)
        self.assertEqual(body, "# Idea\n\nünï text\n".encode())
        self.assertEqual(headers["Content-Type"], "text/markdown; charset=utf-8")
        self.assertEqual(headers["Content-Disposition"], "attachment; filename=\"idea.md\"; filename*=UTF-8''idea.md")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_a_name_without_an_extension_gets_md(self):
        self.save("route/plain")
        self.assertIn('filename="plain.md"', self.get("path=route/plain")[2]["Content-Disposition"])

    def test_a_non_ascii_name_survives_in_the_utf8_form(self):
        self.save("route/Café ünï.md")
        _, _, headers = self.get("path=" + quote("route/Café ünï.md"))
        self.assertEqual(headers["Content-Disposition"],
                         "attachment; filename=\"Caf_ _n_.md\"; filename*=UTF-8''Caf%C3%A9%20%C3%BCn%C3%AF.md")

    def test_quotes_and_semicolons_in_a_name_cannot_end_the_quoted_name(self):
        self.save('route/we"ird; na;me.md')
        _, _, headers = self.get("path=" + quote('route/we"ird; na;me.md'))
        self.assertEqual(headers["Content-Disposition"],
                         "attachment; filename=\"we_ird_ na_me.md\"; filename*=UTF-8''we%22ird%3B%20na%3Bme.md")

    def test_a_missing_or_deleted_document_is_not_found(self):
        self.assertEqual(self.get("path=route/never-was.md")[0], 404)
        self.save("route/short-lived.md")
        self.assertEqual(self.get("path=route/short-lived.md")[0], 200)
        self.api("POST", "/api/delete", {"path": "route/short-lived.md"})
        self.assertEqual(self.get("path=route/short-lived.md")[0], 404)
        self.api("POST", "/api/undelete", {"path": "route/short-lived.md"})
        self.assertEqual(self.get("path=route/short-lived.md")[0], 200)

    def test_a_folder_comes_back_as_a_zip_with_one_top_folder(self):
        self.save("zipped/a.md", "alpha\n")
        self.save("zipped/deep/b.md", "beta\n")
        self.api("POST", "/api/mkdir", {"path": "zipped/hollow"})
        status, body, headers = self.get("folder=zipped")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/zip")
        self.assertEqual(headers["Content-Disposition"], "attachment; filename=\"zipped.zip\"; filename*=UTF-8''zipped.zip")
        self.assertEqual(headers["Content-Length"], str(len(body)))
        self.assertEqual(names_in(body), ["zipped/a.md", "zipped/deep/b.md", "zipped/hollow/"])
        self.assertEqual(zipfile.ZipFile(io.BytesIO(body)).read("zipped/deep/b.md"), b"beta\n")

    def test_everything_comes_back_under_a_dated_folder(self):
        self.save("whole/a.md")
        status, body, headers = self.get("all=1")
        self.assertEqual(status, 200)
        top = names_in(body)[0].split("/")[0]
        self.assertRegex(top, EXPORT_DATE)
        self.assertIn(f"{top}/whole/a.md", names_in(body))
        self.assertIn(f'filename="{top}.zip"', headers["Content-Disposition"])

    def test_a_folder_that_is_not_there_is_not_found(self):
        self.assertEqual(self.get("folder=no/such/folder")[0], 404)

    def test_deleted_documents_stay_out_of_a_zip(self):
        self.save("tidy/keep.md")
        self.save("tidy/drop.md")
        self.api("POST", "/api/delete", {"path": "tidy/drop.md"})
        self.assertEqual(names_in(self.get("folder=tidy")[1]), ["tidy/keep.md"])

    def test_exactly_one_selector_is_needed(self):
        self.save("pick/a.md")
        for query in ("", "path=pick/a.md&folder=pick", "path=pick/a.md&all=1", "folder=pick&all=1",
                      "folder=", "folder=/", "all=0"):
            status, body, _ = self.get(query)
            self.assertEqual(status, 400, query)
            self.assertIn(b"detail", body)

    def test_exporting_changes_nothing(self):
        self.save("still/a.md")
        before = self.api("GET", "/api/structure")[1]
        for query in ("path=still/a.md", "folder=still", "all=1"):
            self.get(query)
        self.assertEqual(self.api("GET", "/api/structure")[1], before)

    def test_a_caller_who_is_not_signed_in_is_refused(self):
        for query in ("path=x.md", "folder=x", "all=1"):
            self.assertEqual(fetch(self.server, "/api/export?" + query)[0], 401)

    def test_a_cap_is_a_413_with_a_plain_message(self):
        code = """
import app, exporter
from fastapi import HTTPException
app.vfs.save("big/a.md", "x" * 50)
app.vfs.save("big/b.md", "y" * 50)
for name, value in (("MAX_DOCUMENTS", 1), ("MAX_BYTES", 60)):
    setattr(exporter, name, value)
    try:
        app.export(folder="big")
    except HTTPException as e:
        print(e.status_code, e.detail)
    setattr(exporter, name, 10 ** 9)
"""
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        env = {**os.environ, "WRITER_ROOT": tmp + "/root", "WRITER_STATE_DIR": tmp + "/state", "WRITER_CLIENTLOG": tmp + "/c.log"}
        out = subprocess.run([sys.executable, "-c", f"import sys; sys.path.insert(0, {str(REPO / 'backend')!r})\n{code}"],
                             env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        lines = out.stdout.strip().splitlines()
        self.assertEqual(len(lines), 2, out.stdout)
        self.assertTrue(all(line.startswith("413 ") and "smaller folder" in line for line in lines))


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class GuestExportTest(test_guest.GuestLockdownBase if jwt else object):
    def test_the_guest_exports_his_own_documents(self):
        put(self.server, "mine/a.md", "hello\n", self.guest_headers())
        put(self.server, "mine/sub/b.md", "again\n", self.guest_headers())
        status, body, headers = fetch(self.server, "/api/export?path=mine/a.md", self.guest_headers())
        self.assertEqual((status, body), (200, b"hello\n"))
        self.assertIn("attachment", headers["Content-Disposition"])
        status, body, _ = fetch(self.server, "/api/export?folder=mine", self.guest_headers())
        self.assertEqual((status, names_in(body)), (200, ["mine/a.md", "mine/sub/b.md"]))
        status, body, _ = fetch(self.server, "/api/export?all=1", self.guest_headers())
        self.assertEqual(status, 200)
        self.assertTrue(any(n.endswith("/mine/a.md") for n in names_in(body)))

    def test_exporting_changes_nothing_and_a_stranger_gets_nothing(self):
        put(self.server, "room/a.md", "hello\n", self.guest_headers())
        before = self.guest("GET", "/api/structure")[1]
        fetch(self.server, "/api/export?all=1", self.guest_headers())
        self.assertEqual(self.guest("GET", "/api/structure")[1], before)
        self.assertEqual(fetch(self.server, "/api/export?path=room/a.md", {"Cf-Ray": "abc"})[0], 404)
        self.assertEqual(fetch(self.server, "/api/export?path=room/a.md", {"Authorization": "Bearer wrong", "Cf-Ray": "abc"})[0], 404)

    def test_the_assistants_bearer_can_read_too(self):
        put(self.server, "room/c.md", "x\n", self.guest_headers())
        status, body, _ = fetch(self.server, "/api/export?path=room/c.md", {"Authorization": f"Bearer {TOKEN}"})
        self.assertEqual((status, body), (200, b"x\n"))


@unittest.skipIf(jwt is None, "needs PyJWT and the app's dependencies (run with .venv/bin/python)")
class StudentExportTest(unittest.TestCase):
    """GET /api/doc is open to a student in his own writer, so its export is."""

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

    def test_a_student_exports_his_notes(self):
        headers = {"Cf-Access-Jwt-Assertion": sign(self.key)}
        put(self.server, "notes/a.md", "hello\n", headers)
        self.assertEqual(fetch(self.server, "/api/export?path=notes/a.md", headers)[:2], (200, b"hello\n"))
        status, body, _ = fetch(self.server, "/api/export?folder=notes", headers)
        self.assertEqual((status, names_in(body)), (200, ["notes/a.md"]))
        self.assertEqual(fetch(self.server, "/api/export?all=1", headers)[0], 200)
        self.assertEqual(fetch(self.server, "/api/export?path=notes/a.md")[0], 401)


if __name__ == "__main__":
    unittest.main()
