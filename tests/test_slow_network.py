"""What the page needs from the server on a slow link: the file list answers an unchanged poll with a 304, and
a static file asked for with a ?v= version may be kept by the browser for good.

    .venv/bin/python -m unittest discover -s tests -p 'test_slow_network.py'
"""
import json
import unittest

from test_auth import Server, auth

IMMUTABLE = "private, max-age=31536000, immutable"


@unittest.skipIf(auth is None, "needs the app's dependencies (run with .venv/bin/python)")
class SlowNetworkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def get(self, path, headers=None):
        return self.server.request("GET", path, headers=headers)

    def structure_tag(self):
        status, _, headers = self.get("/api/structure")
        self.assertEqual(status, 200)
        return headers["ETag"]

    # --- /api/structure ---

    def test_the_file_list_carries_an_etag_that_is_stable_while_nothing_changes(self):
        status, body, headers = self.get("/api/structure")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(headers["Cache-Control"], "no-cache")
        self.assertIn("documents", json.loads(body))
        self.assertRegex(headers["ETag"], r'^"[0-9a-f]+"$')
        self.assertEqual(self.structure_tag(), headers["ETag"])

    def test_an_unchanged_list_answers_if_none_match_with_a_bare_304(self):
        tag = self.structure_tag()
        status, body, headers = self.get("/api/structure", {"If-None-Match": tag})
        self.assertEqual((status, body), (304, ""))
        self.assertEqual(headers["ETag"], tag)

    def test_a_weak_or_listed_tag_still_matches(self):
        tag = self.structure_tag()
        for sent in (f"W/{tag}", f'"other", {tag}', f'W/"other" , W/{tag}', "*"):
            with self.subTest(sent=sent):
                self.assertEqual(self.get("/api/structure", {"If-None-Match": sent})[0], 304)

    def test_a_tag_that_does_not_match_gets_the_whole_list(self):
        for sent in ('"stale"', "garbage", ""):
            with self.subTest(sent=sent):
                status, body, _ = self.get("/api/structure", {"If-None-Match": sent})
                self.assertEqual(status, 200)
                self.assertIn("documents", json.loads(body))

    def test_a_changed_list_gets_a_new_tag_and_the_old_one_no_longer_matches(self):
        before = self.structure_tag()
        status, _, _ = self.server.request("PUT", "/api/doc", {"path": "slow/net.md", "content": "hello"})
        self.assertEqual(status, 200)
        status, body, headers = self.get("/api/structure", {"If-None-Match": before})
        self.assertEqual(status, 200)
        self.assertNotEqual(headers["ETag"], before)
        self.assertIn("slow/net.md", {d["path"] for d in json.loads(body)["documents"]})
        self.assertEqual(self.get("/api/structure", {"If-None-Match": headers["ETag"]})[0], 304)

    def test_the_hidden_view_and_the_full_view_are_different_lists_with_different_tags(self):
        self.server.request("PUT", "/api/doc", {"path": "tucked/away.md", "content": "x"})
        self.server.request("POST", "/api/hidden", {"folders": ["tucked"]})
        try:
            shown = self.structure_tag()
            _, _, everything = self.get("/api/structure?all=1")
            self.assertNotEqual(everything["ETag"], shown)
            self.assertEqual(self.get("/api/structure?all=1", {"If-None-Match": shown})[0], 200)
        finally:
            self.server.request("POST", "/api/hidden", {"folders": []})

    # --- static files ---

    def test_a_versioned_static_file_is_kept_for_good(self):
        status, _, headers = self.get("/static/style.css?v=hue5")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], IMMUTABLE)

    def test_the_header_is_there_on_a_304_too(self):
        _, _, headers = self.get("/static/style.css?v=hue5")
        status, body, again = self.get("/static/style.css?v=hue5", {"If-None-Match": headers["ETag"]})
        self.assertEqual((status, body), (304, ""))
        self.assertEqual(again["Cache-Control"], IMMUTABLE)

    def test_an_unversioned_static_file_is_left_to_revalidate(self):
        for url in ("/static/style.css", "/static/style.css?other=1", "/static/style.css?v="):
            with self.subTest(url=url):
                status, _, headers = self.get(url)
                self.assertEqual(status, 200)
                self.assertIsNone(headers["Cache-Control"])
                self.assertIsNotNone(headers["ETag"])

    def test_a_missing_versioned_file_is_not_marked_immutable(self):
        status, _, headers = self.get("/static/no-such-file.js?v=1")
        self.assertEqual(status, 404)
        self.assertIsNone(headers["Cache-Control"])

    def test_the_pages_and_the_api_are_not_given_the_static_header(self):
        for url in ("/?v=1", "/api/structure?v=1"):
            with self.subTest(url=url):
                _, _, headers = self.get(url)
                self.assertNotIn("immutable", headers["Cache-Control"] or "")


if __name__ == "__main__":
    unittest.main()
