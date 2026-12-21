"""The three-way merge of a tab's text into a document that has moved on since the tab last synced (textdiff.merge3),
and the whole-document write that uses it (PUT /api/doc with external and base), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import json
import random
import sys
import unittest

from test_auth import REPO, Server

sys.path.insert(0, str(REPO / "backend"))
import textdiff

BASE = "".join(f"line {n}\n" for n in range(1, 11))


def at_line(text, n, edit):
    """`text` with line `n` (1-based) replaced by edit(line)."""
    lines = text.split("\n")
    lines[n - 1] = edit(lines[n - 1])
    return "\n".join(lines)


class Merge3Test(unittest.TestCase):
    def test_what_one_side_left_alone_is_the_other_sides(self):
        ours, theirs = at_line(BASE, 2, lambda s: s + " ours"), at_line(BASE, 8, lambda s: s + " theirs")
        self.assertEqual(textdiff.merge3(BASE, ours, BASE), ours)
        self.assertEqual(textdiff.merge3(BASE, BASE, theirs), theirs)
        self.assertEqual(textdiff.merge3(BASE, ours, ours), ours)
        self.assertEqual(textdiff.merge3(BASE, BASE, BASE), BASE)

    def test_edits_in_different_places_both_land(self):
        ours, theirs = at_line(BASE, 2, lambda s: s + " ours"), at_line(BASE, 8, lambda s: s + " theirs")
        both = at_line(at_line(BASE, 2, lambda s: s + " ours"), 8, lambda s: s + " theirs")
        self.assertEqual(textdiff.merge3(BASE, ours, theirs), both)

    def test_a_deletion_by_one_and_an_insertion_by_the_other_both_land(self):
        ours = BASE.replace("line 3\n", "")
        theirs = BASE.replace("line 9\n", "line 9\nadded by them\n")
        self.assertEqual(textdiff.merge3(BASE, ours, theirs), BASE.replace("line 3\n", "").replace("line 9\n", "line 9\nadded by them\n"))

    def test_the_same_edit_on_both_sides_is_made_once(self):
        both = at_line(BASE, 5, lambda s: s + " same")
        self.assertEqual(textdiff.merge3(BASE, both, both), both)
        extra = at_line(both, 1, lambda s: s + " mine")
        self.assertEqual(textdiff.merge3(BASE, extra, both), extra)

    def test_text_added_at_the_same_place_by_both_is_kept_by_both(self):
        ours, theirs = BASE + "mine\n", BASE + "theirs\n"
        self.assertEqual(textdiff.merge3(BASE, ours, theirs), BASE + "theirs\nmine\n")

    def test_a_line_both_edited_keeps_both_versions_and_the_rest_merges(self):
        ours = at_line(at_line(BASE, 4, lambda s: s + " mine"), 1, lambda s: "first " + s)
        theirs = at_line(at_line(BASE, 4, lambda s: s + " theirs"), 9, lambda s: s + "!")
        merged = textdiff.merge3(BASE, ours, theirs)
        self.assertEqual(merged, "first line 1\n" + BASE.split("line 1\n")[1].replace("line 4\n", "line 4 theirs\nline 4 mine\n").replace("line 9\n", "line 9!\n"))

    def test_a_write_sent_again_after_its_answer_was_lost_changes_nothing(self):
        ours = at_line(at_line(BASE, 2, lambda s: s + " ours"), 5, lambda s: "first " + s)
        theirs = at_line(BASE, 8, lambda s: s + " theirs")
        once = textdiff.merge3(BASE, ours, theirs)
        self.assertEqual(textdiff.merge3(BASE, ours, once), once)

    def test_a_line_one_side_deleted_and_the_other_edited_survives_edited(self):
        ours = BASE.replace("line 6\n", "")
        theirs = BASE.replace("line 6\n", "line 6 revised\n")
        self.assertEqual(textdiff.merge3(BASE, ours, theirs), theirs)

    def test_no_final_newline_and_unicode(self):
        base = "héllo wörld\nsecond"
        ours, theirs = "héllo wörld, mine\nsecond", "héllo wörld\nsecond, theirs"
        self.assertEqual(textdiff.merge3(base, ours, theirs), "héllo wörld, mine\nsecond, theirs")
        self.assertEqual(textdiff.merge3("a", "aO", "aT"), "aT\naO")

    def test_a_document_over_the_limit_is_refused(self):
        with self.assertRaises(textdiff.TooLarge):
            textdiff.merge3("a\n", "b\n" * 10, "c\n", max_chars=5)

    def test_random_edits_never_lose_what_either_side_typed(self):
        rng = random.Random(7)
        words = [f"w{n:03d}" for n in range(400)]
        for round_ in range(60):
            base = "\n".join(" ".join(rng.sample(words, 6)) for _ in range(20)) + "\n"

            def typed(text, mark):
                at = rng.randrange(len(text) + 1)
                return text[:at] + mark + text[at:]
            ours, theirs = typed(base, "<<OURS>>"), typed(base, "<<THEIRS>>")
            if rng.random() < 0.5:          # and a deletion each, which may or may not meet the typing
                a = rng.randrange(len(ours) - 40)
                ours = ours[:a] + ours[a + rng.randrange(1, 40):]
                b = rng.randrange(len(theirs) - 40)
                theirs = theirs[:b] + theirs[b + rng.randrange(1, 40):]
            merged = textdiff.merge3(base, ours, theirs)
            for mark, side in (("<<OURS>>", ours), ("<<THEIRS>>", theirs)):
                if mark in side:
                    self.assertEqual(merged.count(mark), 1, (round_, mark, base, ours, theirs, merged))
            self.assertEqual(textdiff.merge3(base, ours, base), ours)
            self.assertEqual(textdiff.merge3(base, base, theirs), theirs)

    def test_random_edits_to_separate_lines_compose_exactly(self):
        rng = random.Random(11)
        for round_ in range(60):
            base = "".join(f"row {n} " + "x" * rng.randrange(1, 30) + "\n" for n in range(30))
            lines = list(range(30))
            rng.shuffle(lines)
            mine, yours = sorted(lines[:5]), sorted(lines[5:10])
            if any(abs(m - y) < 2 for m in mine for y in yours):
                continue                      # neighbouring lines are the same hunk to a diff

            def edit(text, numbers, tag):
                parts = text.split("\n")
                for n in numbers:
                    parts[n] = parts[n] + f" {tag}{n}"
                return "\n".join(parts)
            self.assertEqual(textdiff.merge3(base, edit(base, mine, "o"), edit(base, yours, "t")), edit(edit(base, mine, "o"), yours, "t"))


class RejoinWriteTest(unittest.TestCase):
    """What the server does with a tab's text when its session has ended: the tab sends what it last synced as `base`."""

    @classmethod
    def setUpClass(cls):
        cls.server = Server()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def put(self, path, content, **extra):
        return self.server.request("PUT", "/api/doc", {"path": path, "content": content, **extra})

    def text(self, path, live=False):
        status, body, _ = self.server.request("GET", f"/api/doc?path={path}" + ("&collab=1" if live else ""))
        self.assertEqual(status, 200)
        return json.loads(body)["content"]

    def test_a_collaborators_edit_in_the_new_session_survives_the_rejoin_and_so_does_the_tabs_typing(self):
        self.assertEqual(self.put("rj.md", BASE)[0], 200)
        self.text("rj.md", live=True)                       # the session the tab joined; a restart ends it, as does a delete
        self.server.request("POST", "/api/delete", {"path": "rj.md"})
        self.assertEqual(self.put("rj.md", BASE)[0], 200)   # the document as the store has it
        self.text("rj.md", live=True)                       # the new session
        collaborator = at_line(BASE, 8, lambda s: s + " from the collaborator")
        self.assertEqual(self.put("rj.md", collaborator, external=True)[0], 200)
        tab = at_line(BASE, 2, lambda s: s + " typed in the tab")
        status, body, _ = self.put("rj.md", tab, external=True, base=BASE)
        self.assertEqual(status, 200, body)
        want = at_line(collaborator, 2, lambda s: s + " typed in the tab")
        self.assertEqual(self.text("rj.md", live=True), want)
        self.assertEqual(self.text("rj.md"), want)

    def test_the_same_write_sent_twice_is_made_once(self):
        self.assertEqual(self.put("twice.md", BASE)[0], 200)
        self.text("twice.md", live=True)
        self.assertEqual(self.put("twice.md", at_line(BASE, 8, lambda s: s + " from the collaborator"), external=True)[0], 200)
        tab = at_line(BASE, 2, lambda s: s + " typed in the tab")
        for _ in range(2):
            self.assertEqual(self.put("twice.md", tab, external=True, base=BASE)[0], 200)
        self.assertEqual(self.text("twice.md", live=True), at_line(at_line(BASE, 8, lambda s: s + " from the collaborator"), 2, lambda s: s + " typed in the tab"))

    def test_without_a_base_the_write_still_makes_the_document_equal_to_it(self):
        self.assertEqual(self.put("plain.md", BASE)[0], 200)
        self.text("plain.md", live=True)
        self.assertEqual(self.put("plain.md", at_line(BASE, 8, lambda s: s + " a"), external=True)[0], 200)
        mine = at_line(BASE, 2, lambda s: s + " b")
        self.assertEqual(self.put("plain.md", mine, external=True)[0], 200)
        self.assertEqual(self.text("plain.md", live=True), mine)

    def test_with_no_session_yet_the_stored_text_is_merged_too(self):
        self.assertEqual(self.put("nosession.md", BASE)[0], 200)
        collaborator = at_line(BASE, 8, lambda s: s + " from the collaborator")
        self.assertEqual(self.put("nosession.md", collaborator, external=True)[0], 200)   # stored as it is: no session
        tab = at_line(BASE, 2, lambda s: s + " typed in the tab")
        self.assertEqual(self.put("nosession.md", tab, external=True, base=BASE)[0], 200)
        want = at_line(collaborator, 2, lambda s: s + " typed in the tab")
        self.assertEqual(self.text("nosession.md"), want)

    def test_a_document_that_does_not_exist_yet_is_written_as_it_is(self):
        status, body, _ = self.put("fresh.md", "hello\n", external=True, base="something\n")
        self.assertEqual(status, 200, body)
        self.assertEqual(self.text("fresh.md"), "hello\n")

    def test_a_document_too_large_to_merge_is_refused_not_overwritten(self):
        big = "x" * (textdiff.MAX_CHARS + 1)
        self.assertEqual(self.put("big.md", "small\nand more\n")[0], 200)
        self.assertEqual(self.put("big.md", big, external=True, base="small\n")[0], 413)
        self.assertEqual(self.text("big.md"), "small\nand more\n")


if __name__ == "__main__":
    unittest.main()
