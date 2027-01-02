"""The three-way merge of a tab's text into a document that has moved on since the tab last synced (textdiff.merge3),
and the whole-document write that uses it (PUT /api/doc with external and base), against a real server.

    .venv/bin/python -m unittest discover -s tests
"""
import json
import random
import sys
import threading
import time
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


VOCABULARY = ("the of and a to in is was he for it with as his on be at by had are but from or have an they which one "
              "you were all we her she there would their will when who him been has more if no out so said what up its "
              "about than into them can only other new some could time these two may then do first any my now such like").split()


def paragraph(rng):
    return " ".join(rng.choice(VOCABULARY) for _ in range(rng.randint(8, 30))) + "."


def prose(rng):
    return "\n\n".join(paragraph(rng) for _ in range(rng.randint(2, 8))) + "\n"


def edited(rng, text, tag, count):
    """`text` with `count` words added, removed or replaced, and the words that were added."""
    words, added = text.split(" "), []
    for n in range(count):
        at, kind = rng.randrange(len(words)), rng.random()
        if kind < 0.5:
            words.insert(at, f"{tag}{n}x")
            added.append(f"{tag}{n}x")
        elif kind < 0.8 and len(words) > 3:
            del words[at]
        else:
            words[at] = f"{tag}{n}r"
            added.append(f"{tag}{n}r")
    text = " ".join(words)
    return text, [word for word in added if word in text]


class ProseTest(unittest.TestCase):
    """Edits of the kind people make to prose, many of them: the numbers are what a fix has to keep."""

    def test_neither_sides_words_are_lost_or_made_twice(self):
        rng = random.Random(1)
        for _ in range(600):
            base = prose(rng)
            ours, mine = edited(rng, base, "O", rng.randint(1, 4))
            theirs, yours = edited(rng, base, "T", rng.randint(1, 4))
            merged = textdiff.merge3(base, ours, theirs)
            for word in mine + yours:
                self.assertEqual(merged.count(word), 1, (word, base, ours, theirs, merged))

    def test_a_write_made_again_is_rarely_different(self):
        """The server does not rely on this (it keeps what it did, see below), but a diff that puts the same edit
        in two places would make a retry change the text, so the places are kept the same."""
        rng = random.Random(2)
        different = 0
        for _ in range(600):
            base = prose(rng)
            ours, _ = edited(rng, base, "O", rng.randint(1, 4))
            theirs, _ = edited(rng, base, "T", rng.randint(1, 4))
            once = textdiff.merge3(base, ours, theirs)
            different += textdiff.merge3(base, ours, once) != once
        self.assertLess(different / 600, 0.04)

    def test_a_tab_that_typed_nothing_takes_the_document_as_it_is_whatever_it_last_saved(self):
        """The tab was sent what collaborators wrote before the restart, which its last save does not have."""
        rng = random.Random(3)
        for _ in range(600):
            saved = prose(rng)
            before, _ = edited(rng, saved, "C", rng.randint(1, 3))      # in the tab and the store
            after, _ = edited(rng, before, "T", rng.randint(1, 3))      # written in the new session
            self.assertEqual(textdiff.rejoin_merge(saved, before, before, after), after)

    def test_what_the_tab_was_sent_is_not_added_again_and_what_it_typed_is_kept(self):
        rng = random.Random(4)
        doubled = 0
        for _ in range(600):
            saved = prose(rng)
            before, sent = edited(rng, saved, "C", rng.randint(1, 3))
            ours, typed = edited(rng, before, "O", rng.randint(0, 2))
            theirs, written = edited(rng, before, "T", rng.randint(1, 3))
            merged = textdiff.rejoin_merge(saved, ours, before, theirs)
            for word in typed + written:
                self.assertEqual(merged.count(word), 1, (word, saved, before, ours, theirs, merged))
            doubled += any(merged.count(word) > 1 for word in sent if word in ours and word in theirs)
        self.assertLess(doubled / 600, 0.08)

    def test_text_the_document_has_and_the_tab_lacks_is_not_taken_for_the_tabs_own_deletion(self):
        """Someone saved something the tab never received. The tab's base is then the older text, not the seed."""
        base = "one\ntwo\nthree\n"
        seed = "one\ntwo\nthree\nsaved by someone\n"
        ours = "one\nTYPED\nthree\n"
        self.assertEqual(textdiff.rejoin_merge(base, ours, seed, seed), "one\nTYPED\nthree\nsaved by someone\n")

    def test_a_session_that_never_ended_was_seeded_from_an_older_text(self):
        """A write the server failed ends the tab's session, not the server's. What the tab saved since that began is in
        the document already, and is not put in again."""
        seed = "# Note\n\nThe first line.\n"
        base = seed + "Typed and left. And on."
        ours = base + " Held."
        self.assertEqual(textdiff.rejoin_merge(base, ours, seed, base), ours)
        self.assertEqual(textdiff.rejoin_merge(base, seed, seed, base), seed)      # taken out again by the tab
        self.assertEqual(textdiff.rejoin_merge(base, ours, seed, "Theirs.\n\n" + base), "Theirs.\n\n" + ours)
        self.assertEqual(textdiff.rejoin_merge("a b c\nd\n", "a b c\nd!\n", "a c\n", "a b c\nd\n"), "a b c\nd!\n")

    def test_a_big_document_merges_in_linear_time(self):
        base = "".join(f"para {n} lorem ipsum dolor sit amet\n" for n in range(16000))
        theirs, ours = base.replace("dolor", "DOLOR COLLAB"), "TAB\n" + base.upper()
        began = time.monotonic()
        textdiff.merge3(base, ours, theirs)
        self.assertLess(time.monotonic() - began, 5)

    def test_a_merge_that_takes_too_long_is_refused(self):
        base = "".join(f"line {n} of the text\n" for n in range(3000))
        ours, theirs = base.replace("of", "OF"), base.replace("the", "THE")
        was, textdiff.TIME_CEILING = textdiff.TIME_CEILING, 0.0
        try:
            with self.assertRaises(textdiff.TooLarge):
                textdiff.merge3(base, ours, theirs)
        finally:
            textdiff.TIME_CEILING = was

    def test_a_merge_may_not_grow_past_the_limit(self):
        with self.assertRaises(textdiff.TooLarge):
            textdiff.merge3("", "a" * 600, "b" * 600, max_chars=1000)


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

    def test_a_tab_sent_the_collaborators_text_before_the_restart_does_not_add_it_twice(self):
        """The tab's last save is older than what it was sent: the new session was seeded from the stored text."""
        self.assertEqual(self.put("stale.md", "X a b")[0], 200)
        self.text("stale.md", live=True)
        self.assertEqual(self.put("stale.md", "X a B", external=True)[0], 200)
        self.assertEqual(self.put("stale.md", "X a b", external=True, base="X a")[0], 200)
        self.assertEqual(self.text("stale.md", live=True), "X a B")

    def test_after_a_crash_in_the_middle_of_typing_nothing_is_there_twice(self):
        """The server stored a tab's typing by itself and died; the tab hands over its text against what it last saved itself."""
        self.assertEqual(textdiff.rejoin_merge("Dear hel", "Dear hello world.", "Dear hello wor", "Dear hello wor"), "Dear hello world.")
        rng = random.Random(11)
        for _ in range(300):
            saved = prose(rng)
            at = rng.choice([i for i in range(len(saved) + 1) if i == len(saved) or saved[i] in " \n"])
            typed = " ".join(rng.choice(("one", "two", "three.", "four")) for _ in range(12))
            first = rng.randint(1, len(typed) - 1)
            stored, whole = saved[:at] + typed[:first] + saved[at:], saved[:at] + typed + saved[at:]
            self.assertEqual(textdiff.rejoin_merge(saved, whole, stored, stored), whole)

    def test_what_somebody_else_took_out_meanwhile_stays_out(self):
        base, without = "one\n\ntwo\n\nthree\n", "one\n\nthree\n"
        self.assertEqual(textdiff.rejoin_merge(base, base + "mine\n", without, without), without + "mine\n")

    def test_the_same_write_sent_again_is_not_merged_again(self):
        """A pair of texts whose merge, merged again, comes out different."""
        rng = random.Random(5)
        for _ in range(5000):
            base = prose(rng)
            ours, _ = edited(rng, base, "O", rng.randint(1, 4))
            theirs, _ = edited(rng, base, "T", rng.randint(1, 4))
            once = textdiff.merge3(base, ours, theirs)
            if textdiff.merge3(base, ours, once) != once:
                break
        else:
            self.fail("no such pair found")
        self.assertEqual(self.put("again.md", base)[0], 200)
        self.text("again.md", live=True)
        self.assertEqual(self.put("again.md", theirs, external=True)[0], 200)
        first = self.put("again.md", ours, external=True, base=base, write_id="w1")
        self.assertEqual(first[0], 200)
        self.assertEqual(self.text("again.md", live=True), once)
        self.assertEqual(self.put("again.md", ours, external=True, base=base, write_id="w1")[1], first[1])
        self.assertEqual(self.text("again.md", live=True), once)
        # more typing in the repeat is merged against what the first one wrote
        more = ours + "AND MORE\n"
        self.assertEqual(self.put("again.md", more, external=True, base=base, write_id="w1")[0], 200)
        self.assertEqual(self.text("again.md", live=True), once + "AND MORE\n")

    def test_a_session_opened_while_a_write_merges_gets_the_write(self):
        doc = "".join(f"para {n} lorem ipsum dolor sit amet\n" for n in range(12000))
        stored = doc.replace("dolor", "DOLOR COLLAB")
        tab = "TABTYPING\n" + doc.upper()                                     # a slow merge
        self.assertEqual(self.put("race.md", stored)[0], 200)
        result = {}
        thread = threading.Thread(target=lambda: result.update(status=self.put("race.md", tab, external=True, base=doc)[0]))
        thread.start()
        time.sleep(0.3)
        self.text("race.md", live=True)                                         # a session, seeded from the old text
        thread.join()
        self.assertEqual(result["status"], 200)
        self.assertTrue("TABTYPING" in self.text("race.md"), "the stored text lacks the tab's typing")
        self.assertTrue("TABTYPING" in self.text("race.md", live=True), "the session lacks the tab's typing")

    def test_two_rejoins_at_once_keep_both(self):
        doc = "".join(f"para {n} lorem ipsum dolor sit amet\n" for n in range(4000))
        self.assertEqual(self.put("both.md", doc.replace("dolor", "DOLOR"))[0], 200)
        first, second = "TAB_A_TYPING\n" + doc.replace("lorem", "LOREM"), doc.replace("amet", "AMET") + "TAB_B_TYPING\n"
        results = {}

        def write(name, text):
            results[name] = self.put("both.md", text, external=True, base=doc)[0]
        threads = [threading.Thread(target=write, args=("a", first)), threading.Thread(target=write, args=("b", second))]
        [thread.start() for thread in threads]
        [thread.join() for thread in threads]
        self.assertEqual(results, {"a": 200, "b": 200})
        final = self.text("both.md")
        self.assertTrue("TAB_A_TYPING" in final and "TAB_B_TYPING" in final, "one of the two writes was lost")

    def test_a_save_that_names_a_session_that_is_gone_is_told_to_rejoin(self):
        status, body, _ = self.put("gone.md", "text", collab=True, session="0123456789abcdef")
        self.assertEqual(status, 409)
        self.assertIn("live session", body)
        self.assertEqual(self.server.request("GET", "/api/doc?path=gone.md")[0], 404)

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
