"""Reading a document's links (backend/doclinks.py) and what a move changes in them (backend/linkrewrite.py).

    .venv/bin/python -m unittest discover -s tests
"""
import json
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))

from doclinks import Documents, figure_target, links_in      # noqa: E402
from linkrewrite import Move, changes                        # noqa: E402

CASES = json.loads((Path(__file__).resolve().parent / "doclinks_cases.json").read_text())
HERE = "http://writer.test/writer/"


def targets(text):
    return [link.target for link in links_in(text)]


class SharedCasesTest(unittest.TestCase):
    """The same cases as static/doclinks.js and figure-store.js (tests/doclinks.test.mjs)."""

    def test_links_in_a_line(self):
        for line, want in CASES["lines"]:
            with self.subTest(line=line):
                self.assertEqual([link.target for link in links_in(line) if link.kind != "embed"], want)

    def test_what_a_link_leads_to(self):
        documents = Documents(CASES["docs"])
        for target, source, want in CASES["resolve"]:
            with self.subTest(target=target, source=source):
                self.assertEqual(documents.resolve(target, source, CASES["here"]), want)

    def test_what_figure_an_image_names(self):
        for src, want in CASES["figures"]:
            with self.subTest(src=src):
                self.assertEqual(figure_target(src), want)


class ReadingTest(unittest.TestCase):
    def test_embeds_with_their_captions_and_addresses(self):
        text = '![A \\[map\\]](figures/a.typ) ![](<figures/a b.typ> "t") ![p](api/upload/x.png)\n![in [brackets]](figures/c.typ)'
        self.assertEqual([(link.kind, link.target) for link in links_in(text)],
                         [("embed", "figures/a.typ"), ("embed", "figures/a b.typ"), ("embed", "figures/c.typ")])

    def test_a_link_around_a_figure_is_both(self):
        self.assertEqual(targets("[![a](f.typ)](page.md)"), ["f.typ", "page.md"])

    def test_reference_definitions_but_not_footnotes_or_prose(self):
        self.assertEqual(targets("[x][one]\n\n[one]: a.md\n[two]: <b c.md> 'title'\n[^3]: a.md\n[note]: this is prose\n"),
                         ["a.md", "b c.md"])

    def test_a_reference_definition_of_an_address_is_read_once(self):
        self.assertEqual(targets("[one]: http://e.test/a"), ["http://e.test/a"])

    def test_nothing_in_code_or_comments(self):
        text = ("```\n[[a]] ![x](f.typ)\n```\n"
                "~~~md\n[b](b.md)\n~~~\n"
                "> ```\n> [[c]]\n> ```\n"
                "- item\n\n      [[indented code in a list]]\n\n"
                "Text\n\n    [[indented code]]\n\n"
                "`[[d]]` and ``x ` [[e]]`` and `over\ntwo lines [[f]]`\n"
                "<!-- [[g]] -->\n<!--\n[[h]]\n\n[[i]]\n-->\n"
                "\\[[escaped]] \\[no](n.md)\n"
                "[[real]]\n"
                "```\n[[never closed]]\n")
        self.assertEqual(targets(text), ["real"])

    def test_what_looks_like_code_but_is_not(self):
        self.assertEqual(targets("a ` alone [[a]]\n\n\\` [[b]] \\`\n\n<!-- open [[c]]\n- item\n\n    [[in the item]]\n"),
                         ["a", "b", "c", "in the item"])

    def test_a_table_cell_holds_a_wiki_link_with_words(self):
        self.assertEqual(targets("| [[two\\|words]] |"), ["two"])


def document(path, title=""):
    return {"path": path, "title": title}


def moved(before, after_names, text, source="index.md", here=HERE, newer=()):
    """`text`, on the page `source`, after the documents of `after_names` ({old: new}) moved."""
    after = [document(after_names.get(p, p)) for p in before]
    move = Move(Documents([document(p) for p in before]), Documents(after), dict(after_names), frozenset(newer), here)
    found = changes(text, source, after_names.get(source, source), move)
    for c in reversed(found):
        if c.new is not None:
            text = text[:c.at] + c.new + text[c.at + len(c.old):]
    return text


class RewritingTest(unittest.TestCase):
    ALL = ["index.md", "notes/old.md", "notes/other.md", "figures/a.typ"]

    def rename(self, text, new="notes/new.md", old="notes/old.md", **options):
        return moved(self.ALL, {old: new}, text, **options)

    def test_each_form_is_kept(self):
        for before, after in [
            ("[[old]]", "[[new]]"),
            ("[[Old|the words]]", "[[new|the words]]"),
            ("[[ old ]]", "[[ new ]]"),
            ("[[old.md]]", "[[new.md]]"),
            ("[[old#part|w]]", "[[new#part|w]]"),
            ("[[notes/old]]", "[[notes/new]]"),
            ("[[/notes/old.md]]", "[[/notes/new.md]]"),
            ("| [[old\\|w]] |", "| [[new\\|w]] |"),
            ("[a label](notes/old.md)", "[a label](notes/new.md)"),
            ('[a](<notes/old.md> "Title")', '[a](<notes/new.md> "Title")'),
            ("[a](  ./notes/old.md#top  )", "[a](  ./notes/new.md#top  )"),
            ("[a][r]\n\n[r]: notes/old.md 'T'\n", "[a][r]\n\n[r]: notes/new.md 'T'\n"),
            ("[a](?doc=notes%2Fold.md&x=1)", "[a](?doc=notes%2Fnew.md&x=1)"),
            (HERE + "?doc=notes/old.md.", HERE + "?doc=notes/new.md."),
            ("see <" + HERE + "?doc=notes%2Fold.md>", "see <" + HERE + "?doc=notes%2Fnew.md>"),
        ]:
            with self.subTest(before=before):
                self.assertEqual(self.rename(before), after)

    def test_spaces_and_percent_escapes(self):
        new = "notes/new name (2).md"
        for before, after in [
            ("[[old]]", "[[new name (2)]]"),
            ("[a](notes/old.md)", "[a](<notes/new name (2).md>)"),
            ("[a](<notes/old.md>)", "[a](<notes/new name (2).md>)"),
            ("[a](notes/%6Fld.md)", "[a](notes/new%20name%20%282%29.md)"),
            ("[a](?doc=notes%2Fold.md)", "[a](?doc=notes%2Fnew%20name%20%282%29.md)"),
        ]:
            with self.subTest(before=before):
                self.assertEqual(self.rename(before, new), after)
        spaced = ["index.md", "my page.md"]
        self.assertEqual(moved(spaced, {"my page.md": "plain.md"}, "[a](my%20page.md) [b](<my page.md>)"), "[a](plain.md) [b](<plain.md>)")

    def test_names_that_would_read_as_something_else_are_escaped(self):
        self.assertEqual(self.rename("[a](notes/old.md)", "notes/100% sure.md"), "[a](<notes/100% sure.md>)")
        self.assertEqual(self.rename("[[old]]", "notes/Plan: B.md"), "[[Plan%3A%20B]]")
        self.assertEqual(self.rename("[a](notes/old.md)", "notes/50%20.md"), "[a](notes/50%2520.md)")

    def test_a_name_no_link_can_hold_is_left_and_told(self):
        move = Move(Documents([document("old.md")]), Documents([document("a#b.md")]), {"old.md": "a#b.md"})
        found = changes("[[old]]", "index.md", "index.md", move)
        self.assertEqual([(c.old, c.new) for c in found], [("old", None)])

    def test_figures(self):
        for new, before, after in [
            ("figures/b.typ", "![Cap](figures/a.typ)", "![Cap](figures/b.typ)"),
            ("figures/b c.typ", "![Cap](figures/a.typ)", "![Cap](<figures/b c.typ>)"),
            ("figures/b.typ", "![Cap](<figures/a.typ>)", "![Cap](<figures/b.typ>)"),
            ("figures/b c.typ", "![Cap](./figures/a.typ)", "![Cap](<./figures/b c.typ>)"),
            ("figures/b c.typ", "![Cap](figures/%61.typ)", "![Cap](figures/b%20c.typ)"),
            ("figures/b:c.typ", "![Cap](figures/a.typ)", "![Cap](figures/b%3Ac.typ)"),
        ]:
            with self.subTest(new=new, before=before):
                self.assertEqual(self.rename(before, new, "figures/a.typ"), after)

    def test_an_embed_is_from_the_root_wherever_it_is_written(self):
        documents = ["deep/page.md", "figures/a.typ", "deep/figures/a.typ"]
        self.assertEqual(moved(documents, {"figures/a.typ": "figures/b.typ"}, "![x](figures/a.typ)", "deep/page.md"), "![x](figures/b.typ)")

    def test_a_short_name_stays_short_only_while_it_is_the_only_one(self):
        documents = ["index.md", "notes/old.md", "archive/plan.md", "work/page.md"]
        self.assertEqual(moved(documents, {"notes/old.md": "notes/fresh.md"}, "[[old]]"), "[[fresh]]")
        self.assertEqual(moved(documents, {"notes/old.md": "notes/plan.md"}, "[[old]]"), "[[notes/plan]]")
        # beside the page, the short name can only mean that one
        self.assertEqual(moved(documents, {"notes/old.md": "work/plan.md"}, "[[old]]", "work/page.md"), "[[plan]]")

    def test_the_shortest_form_that_resolves(self):
        documents = ["a/very/long/way/page.md", "old.md", "new.md"]
        self.assertEqual(moved(documents, {"old.md": "a/very/long/way/down/new.md"}, "[[old]]", "a/very/long/way/page.md"), "[[down/new]]")

    def test_a_link_that_still_leads_there_is_left(self):
        for text in ["[[old]]", "[[Old|w]]", "[a](old.md)"]:
            with self.subTest(text=text):
                self.assertEqual(moved(self.ALL, {"notes/old.md": "else/old.md"}, text), text)

    def test_the_ambiguous_name_that_led_to_the_moved_one_is_updated(self):
        documents = ["index.md", "a/readme.md", "b/readme.md"]
        self.assertEqual(moved(documents, {"a/readme.md": "a/intro.md"}, "[[readme]]"), "[[intro]]")
        self.assertEqual(moved(documents, {"b/readme.md": "b/intro.md"}, "[[readme]]"), "[[readme]]")

    def test_other_links_are_not_touched(self):
        text = "[[other]] [a](notes/other.md) [[nothing]] [b](#old) [c](api/export?path=notes/old.md) `[[old]]` <!-- [[old]] -->"
        self.assertEqual(self.rename(text), text)

    def test_the_moved_documents_own_links_follow_it(self):
        text = "[a](other.md) [b](../figures/a.typ) [[other]] [c](notes/other.md) ![f](figures/a.typ)"
        self.assertEqual(self.rename(text, "deep/down/old.md", source="notes/old.md"), text.replace("(../figures/a.typ)", "(../../figures/a.typ)"))
        # a short one, where the name is no longer enough
        documents = ["notes/page.md", "notes/two.md", "else/two.md"]
        self.assertEqual(moved(documents, {"notes/page.md": "else/page.md"}, "[a](two.md) [[two|w]]", "notes/page.md"),
                         "[a](notes/two.md) [[notes/two|w]]")

    def test_a_folder(self):
        documents = ["index.md", "old/one.md", "old/two.md", "old/sub/f.typ", "out.md"]
        after = {p: "new/place" + p[3:] for p in documents if p.startswith("old/")}
        self.assertEqual(moved(documents, after, "[[one]] [[old/two]] ![x](old/sub/f.typ) [a](old/one.md)"),
                         "[[one]] [[new/place/two]] ![x](new/place/sub/f.typ) [a](new/place/one.md)")
        inside = "[[two]] [a](./two.md) [b](old/two.md) [c](../out.md)"
        self.assertEqual(moved(documents, after, inside, "old/one.md"),
                         "[[two]] [a](./two.md) [b](new/place/two.md) [c](../../out.md)")

    def test_a_link_that_now_leads_to_a_newer_document_is_meant_for_it(self):
        documents = [document(p) for p in ("b/page.md", "b/new.md", "c/old.md")]
        before = Documents([document(p) for p in ("b/page.md", "b/old.md", "c/old.md")])
        move = Move(before, Documents(documents), {"b/old.md": "b/new.md"}, frozenset({"c/old.md"}))
        self.assertEqual(changes("[[old]]", "b/page.md", "b/page.md", move), [])

    def test_only_targets_change(self):
        text = "# T\r\n\r\n  - [ old words ](notes/old.md  \"old\")\t[[old|old]]  \r\n"
        self.assertEqual(self.rename(text), text.replace("(notes/old.md", "(notes/new.md").replace("[[old|", "[[new|"))


if __name__ == "__main__":
    unittest.main()
