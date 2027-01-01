"""Uploads: what is taken, by what it holds, and how it is given back."""
import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
os.environ.setdefault("WRITER_ROOT", tempfile.mkdtemp())
os.environ.setdefault("WRITER_STATE_DIR", tempfile.mkdtemp())

from fastapi import HTTPException

from extensions import uploads


class Sent:
    def __init__(self, data):
        self.data, self.headers = data, {"content-length": str(len(data))}

    async def body(self):
        return self.data


class UploadsTest(unittest.TestCase):
    def setUp(self):
        self.was, uploads.UPLOAD_DIR = uploads.UPLOAD_DIR, Path(tempfile.mkdtemp())

    def tearDown(self):
        uploads.UPLOAD_DIR = self.was

    def send(self, data):
        return asyncio.run(uploads.upload(Sent(data)))["name"]

    def test_a_pdf_is_only_ever_a_download(self):
        name = self.send(b"%PDF-1.7 one")
        self.assertRegex(name, r"^[0-9a-f]{20}\.pdf$")
        back = uploads.fetch(name)
        self.assertEqual((Path(back.path).read_bytes(), back.media_type), (b"%PDF-1.7 one", "application/pdf"))
        self.assertTrue(back.headers["content-disposition"].startswith("attachment"))
        self.assertEqual((back.headers["content-security-policy"], back.headers["x-content-type-options"]), ("sandbox", "nosniff"))

    def test_a_picture_is_shown(self):
        self.assertNotIn("content-disposition", uploads.fetch(self.send(b"\x89PNG\r\n\x1a\n one")).headers)

    def test_what_it_holds_counts(self):
        for data in (b"<svg/>", b"<html>%PDF-1.7", b" %PDF-1.7", b"PK\x03\x04", b""):
            with self.assertRaises(HTTPException) as refused:
                self.send(data)
            self.assertEqual(refused.exception.status_code, 415, data)


if __name__ == "__main__":
    unittest.main()
