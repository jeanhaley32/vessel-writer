"""Component kits for flowcharts: which kits there are, what a figure gets of them, the errors, the cache, who may
read one, and the routes against a real server.

    .venv/bin/python -m unittest tests.test_typst_kits

The compile tests need what test_typst_figures needs and skip without it.
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "tests"))

from test_typst_figures import NEEDS_APP, NEEDS_TYPST, CacheDir, drawing_height, drawing_width, flow_marks, flow_places, tf  # noqa: E402
from test_auth import TOKEN, Server  # noqa: E402

if tf:
    from extensions import typst_kits as kits
    from extensions import typst_kit_routes as routes
    from extensions import typst_standalone

MINE = """#kit(name: "Mine", pieces: (
  (id: "box", name: "Box", colour: 4, meaning: "A box of mine", size: (80pt, 30pt)),
  (id: "stamp", name: "Stamp", draw: (label, colour) => rect(width: 40pt, height: 40pt, stroke: 3pt + colour, label)),
  (id: "mark", name: "Mark", colour: 2, draw: circle(radius: 9pt)),
), arrows: (
  (id: "soft", line: "dotted", colour: 6, heads: "both", width: 2pt),
  (id: "bare", heads: "none"),
))
"""


def chart(nodes, rest="", kit="Mine"):
    return f'#flow(kit: "{kit}", ({nodes},){rest})'


class Documents(CacheDir):
    """Kits read from a dictionary standing in for the writer's documents."""
    def setUp(self):
        super().setUp()
        tf.TIMEOUT = 30      # these are not tests of the time limit, and a busy machine is slow (CacheDir puts it back)
        self.docs, self.hidden = {}, set()
        self.bound = kits._read, kits._paths
        kits.bind_documents(self.docs.get, lambda: [p for p in self.docs if p not in self.hidden])

    def tearDown(self):
        kits.bind_documents(*self.bound)
        super().tearDown()

    def mine(self, text=MINE):
        self.docs["kits/Mine.typ"] = text

    def refused(self, source, theme="light"):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.render(source, theme)
        return ctx.exception.status, ctx.exception.message


@NEEDS_APP
class WhichKitsTest(Documents):
    def test_the_built_in_one_is_there_until_a_document_takes_its_name(self):
        self.assertEqual(kits.names(), ["Architecture"])
        self.assertIn('id: "db"', kits.text("Architecture"))
        self.docs["kits/Architecture.typ"] = "mine now"
        self.assertEqual(kits.text("Architecture"), "mine now")
        self.assertEqual(kits.names(), ["Architecture"])

    def test_documents_in_the_folder_are_kits(self):
        self.docs.update({"kits/b two.typ": "", "kits/A.typ": "", "kits/notes.md": "", "kits/sub/C.typ": "", "other/D.typ": ""})
        self.assertEqual(kits.names(), ["A", "Architecture", "b two"])

    def test_a_name_is_never_a_path(self):
        read = []
        kits.bind_documents(lambda path: read.append(path) or "secret", lambda: [])
        for name in ("../x", "a/b", "a\\b", ".hidden", "..", "a.typ", "", " x", "x\n", "x" * 61, 'a"b'):
            self.assertIsNone(kits.text(name), repr(name))
        self.assertEqual(read, [])

    def test_only_a_figure_that_speaks_of_kits_gets_any(self):
        self.assertIsNone(kits.named_in('#flow((("a", "kit"),))'))
        self.assertEqual(tf.kit_files('#flow((("a", "A"),))'), {})
        files = tf.kit_files(chart('("a", "A")', kit="Architecture"))
        self.assertEqual(sorted(files), ["kits.typ", "kits/Architecture.typ"])
        self.assertEqual(sorted(tf.kit_files("#flow(kit: name, ())")), ["kits.typ"])

    def test_a_figure_cannot_name_more_than_a_few(self):
        status, message = self.refused(" ".join(f'#flow(kit: "k{i}", ())' for i in range(5)))
        self.assertEqual(status, 422)
        self.assertIn("at most 4", message)

    def test_the_cache_key_follows_the_kits_text(self):
        self.mine()
        source = chart('("a", "A", (kind: "box"))')
        key = lambda: tf.cache_key(source, "light", kit_files=tf.kit_files(source))
        first = key()
        self.assertEqual(first, key())
        self.assertNotEqual(first, tf.cache_key(source, "light"))
        self.mine(MINE.replace("colour: 4", "colour: 5"))
        self.assertNotEqual(first, key())

    def test_a_kit_is_held_to_the_same_packages_and_size(self):
        self.mine('#import "@preview/evil:1.0.0": *\n' + MINE)
        status, message = self.refused(chart('("a", "A")'))
        self.assertEqual(status, 422)
        self.assertIn('kit "Mine": package "@preview/evil:1.0.0" is not available', message)
        self.mine(MINE + "// " + "x" * tf.MAX_SOURCE)
        status, message = self.refused(chart('("a", "A")'))
        self.assertEqual(status, 413)
        self.assertIn('kit "Mine"', message)


@NEEDS_TYPST
class FlowKitTest(Documents):
    def places(self, source):
        return flow_places(tf.compile_svg(source, "light", True))

    def test_a_piece_looks_as_the_same_box_written_out(self):
        by_kind = chart('("a", "Store", (kind: "db")), ("b", "API", (kind: "service"))', kit="Architecture")
        by_hand = '#flow((("a", "Store", "db", 5), ("b", "API", "rect", 1)))'
        self.assertEqual(tf.render(by_kind, "dark")[0], tf.render(by_hand, "dark")[0])

    def test_what_a_node_says_wins_over_its_piece(self):
        self.mine()
        said = chart('("a", "A", "pill", 2, (kind: "box", size: (100pt, 40pt)))')
        self.assertEqual(tf.render(said, "light")[0], tf.render('#flow((("a", "A", "pill", 2, (size: (100pt, 40pt))),))', "light")[0])
        plain = chart('("a", "A", (kind: "box"))')
        self.assertEqual(self.places(plain)[0][2:], (80, 30))

    def test_what_an_edge_says_wins_over_its_arrow(self):
        self.mine()
        nodes = '("a", "A"), ("b", "B")'
        both = lambda edge: tf.render(chart(nodes, f", edges: ({edge},)"), "light")[0]
        by_hand = lambda edge: tf.render(f'#flow(({nodes},), edges: ({edge},))', "light")[0]
        self.assertEqual(both('("a", "b", (kind: "soft"))'),
                         by_hand('("a", "b", (line: "dotted", colour: 6, heads: "both", width: 2pt))'))
        self.assertEqual(both('("a", "b", "x", (kind: "soft", colour: 2, line: "solid"))'),
                         by_hand('("a", "b", "x", (colour: 2, heads: "both", width: 2pt))'))
        self.assertEqual(both('("a", "b", "", "dashed", (kind: "soft"))'),
                         by_hand('("a", "b", (line: "dashed", colour: 6, heads: "both", width: 2pt))'))
        self.assertEqual(both('("a", "b", "", "both", (kind: "bare"))'), by_hand('("a", "b", "", "both")'))

    def test_a_piece_with_a_drawing_of_its_own(self):
        self.mine()
        stamp = self.places(chart('("a", "A", (kind: "stamp"))'))[0]
        self.assertEqual(stamp[2:], (40, 40))
        marks = self.places(chart('("a", "A", (kind: "mark")), ("b", "B", (kind: "mark")), ("c", "A much longer label", (kind: "mark"))'))
        self.assertEqual(marks[0][2:], marks[1][2:])
        self.assertGreater(marks[2][2], marks[0][2])      # the label under the drawing
        self.assertEqual(self.places(chart('("a", "A", "rect", (kind: "stamp"))'))[0][2:], self.places('#flow((("a", "A"),))')[0][2:])

    def test_an_unknown_kind_or_kit_is_named_with_what_there_is(self):
        self.mine()
        for source, words in (
            (chart('("a", "A")', kit="Nope"), ['no kit "Nope"', "Architecture, Mine"]),
            (chart('("a", "A", (kind: "zzz"))'), ['node "a"', 'no piece "zzz"', "box, stamp, mark"]),
            (chart('("a", "A"), ("b", "B")', ', edges: (("a", "b", (kind: "zzz")),)'), ['no arrow "zzz"', "soft, bare"]),
            ('#let k = "Mine"\n#flow(kit: k, ())', ['name in the call, as kit: "Mine"']),
        ):
            status, message = self.refused(source)
            self.assertEqual(status, 422, source)
            for word in words:
                self.assertIn(word, message)

    def test_a_kind_means_nothing_to_a_chart_without_a_kit(self):
        self.assertEqual(tf.render('#flow((("a", "A", (kind: "db")),))', "light")[0], tf.render('#flow((("a", "A"),))', "light")[0])

    def test_a_broken_kit_says_which_and_where(self):
        for text, words in (
            ('#kit(name: "Mine",\n  pieces: ((id: "a", shape: "star"),))', ['piece "a"', "shape is one of"]),
            ('#kit(name: "Mine", pieces: ((id: "a"), (id: "a")))', ["two pieces"]),
            ('#kit(name: "Mine", pieces: (id: "a"))', ["needs a comma"]),
            ('\n#nothing-here', ['kit "Mine", line 2', "unknown variable"]),
            ("Just words.", ["no #kit(...) call"]),
        ):
            self.mine(text)
            status, message = self.refused(chart('("a", "A")'))
            self.assertEqual(status, 422, text)
            for word in words:
                self.assertIn(word, message)

    def test_a_changed_kit_is_drawn_again(self):
        self.mine()
        source = chart('("a", "A", (kind: "box"))')
        first, cached = tf.render(source, "light")
        self.assertFalse(cached)
        self.assertEqual(tf.render(source, "light"), (first, True))
        self.mine(MINE.replace("(80pt, 30pt)", "(120pt, 30pt)"))
        second, cached = tf.render(source, "light")
        self.assertFalse(cached)
        self.assertNotEqual(first, second)

    def test_a_kit_cannot_read_what_the_figure_did_not_name(self):
        self.mine()
        self.docs["kits/Secret.typ"] = "#kit(name: \"Secret\")"
        status, message = self.refused(chart('("a", "A")') + '\n#read("kits/Secret.typ")')
        self.assertEqual(status, 422)
        self.assertNotIn("#kit(name", message)

    def test_an_empty_chart_is_drawn(self):
        for source in (chart("", kit="Architecture").replace("(,)", "()"), '#flow(kit: "Architecture", edges: none, (\n))'):
            svg = tf.render(source, "light")[0]
            self.assertGreater(float(svg.split('viewBox="0 0 ')[1].split()[0]), 60, source)

    def test_a_kit_on_its_own_draws_its_sheet_in_every_theme(self):
        for theme in tf.themes():
            for text in (kits.text("Architecture"), MINE):
                self.assertIn("<path", tf.render(text, theme)[0])

    def test_a_kit_is_described_for_the_page(self):
        found = routes._described("Architecture", kits.text("Architecture"))
        self.assertEqual([p["id"] for p in found["pieces"]],
                         ["person", "app", "service", "worker", "db", "queue", "cache", "gateway", "outside"])
        self.assertEqual({p["shape"] for p in found["pieces"]},
                         {"circle", "pill", "rect", "hex", "db", "chevron", "ellipse", "diamond", "house"})
        self.assertEqual([(a["id"], a["line"]) for a in found["arrows"]], [("request", "solid"), ("message", "dashed")])
        mine = routes._described("Mine", MINE)
        self.assertEqual([p["drawn"] for p in mine["pieces"]], [False, True, True])
        self.assertEqual([p["size"] for p in mine["pieces"]], [[80, 30], None, None])
        self.assertEqual([(a["heads"], a["colour"], a["width"]) for a in mine["arrows"]], [("both", 6, 2), ("none", None, None)])

    def test_a_marked_chart_has_every_piece_and_nothing_of_the_key(self):
        self.mine()
        source = chart('("a", "A", (kind: "box")), ("b", "B", (kind: "stamp")), ("c", "C", (kind: "mark")), ("d", "", (kind: "mark", at: (90pt, 90pt), size: (50pt, 60pt)))',
                       ', key: true, edges: (("a", "b", "x", (kind: "soft")), ("b", "c", (kind: "bare")))')
        plain, marked = tf.render(source, "light")[0], tf.render(source, "light", True)[0]
        self.assertEqual((drawing_width(plain), drawing_height(plain)), (drawing_width(marked), drawing_height(marked)))
        marks = flow_marks(marked)
        self.assertEqual((sorted(marks["node"]), sorted(marks["words"]), sorted(marks["edge"])), ([0, 1, 2, 3], [0, 1, 2, 3], [0, 1]))
        self.assertAlmostEqual(marks["node"][3][3], 60, places=2)

    def test_a_drawing_of_ones_own_can_have_a_size_whatever_shape_it_stands_for(self):
        for shape in ("db", "house", "circle", "io"):
            self.docs["kits/Mine.typ"] = f'#kit(name: "Mine", pieces: ((id: "p", shape: "{shape}", draw: (label, colour) => box(inset: 6pt, label)),))'
            tf.render(chart('("a", "A", (kind: "p", size: (90pt, 50pt)))'), "light")

    def test_a_kit_cannot_forge_what_the_page_is_told(self):
        with self.assertRaises(tf.FigureError) as ctx:
            routes._described("x", "#[#metadata((name: 1)) <vessel-kit>]")
        self.assertEqual(ctx.exception.status, 422)


@NEEDS_TYPST
class KeyTest(Documents):
    """The drawing's words are outlines, so what a key says is told by drawings that must, or must not, be the same."""
    NODES = '("a", "A", (kind: "service")), ("b", "B", (kind: "db"))'
    EDGES = ', edges: (("a", "b", (kind: "message")),)'

    def draw(self, nodes=None, edges=None, key=True, kit="Architecture", parts=False):
        rest = (self.EDGES if edges is None else edges) + (", key: true" if key else "")
        return tf.render(chart(self.NODES if nodes is None else nodes, rest, kit), "light", parts)[0]

    def copy(self, change=lambda text: text):
        self.docs["kits/Copy.typ"] = change(kits.BUILTIN["Architecture"])
        return self.draw(kit="Copy")

    def test_it_says_what_is_used_and_nothing_else(self):
        whole = self.copy()
        self.assertEqual(whole, self.draw())
        unused = lambda text: "\n".join(line for line in text.split("\n") if not any(f'id: "{i}"' in line for i in ("person", "queue", "cache", "request")))
        self.assertEqual(self.copy(unused), whole)
        self.assertEqual(self.copy(lambda text: text.replace("A cache", "Something else")), whole)
        for used in ('"A service"', '"Stores data"', 'meaning: "Message or event"'):
            self.assertNotEqual(self.copy(lambda text: text.replace(used, used[:-1] + ', or so"')), whole, used)

    def test_it_is_in_the_kits_order_not_the_charts(self):
        def swapped(text):
            lines = text.split("\n")
            a, b = (next(i for i, line in enumerate(lines) if f'id: "{name}"' in line) for name in ("service", "db"))
            lines[a], lines[b] = lines[b], lines[a]
            return "\n".join(lines)
        self.assertNotEqual(self.copy(swapped), self.copy())

    def test_it_stands_under_the_chart_and_moves_nothing_in_it(self):
        for direction in ("right", "down"):
            nodes, edges = self.NODES, self.EDGES + f', dir: "{direction}"'
            with_key, without = (self.draw(nodes, edges, key, parts=True) for key in (True, False))
            self.assertEqual(flow_places(with_key), flow_places(without))
            self.assertGreater(drawing_height(with_key), drawing_height(without) + 20)
            self.assertGreaterEqual(drawing_width(with_key), drawing_width(without))

    def test_no_key_where_there_is_nothing_to_say(self):
        plain = '("a", "A"), ("b", "B")'
        self.assertEqual(self.draw(plain, ""), self.draw(plain, "", key=False))
        empty = lambda key: tf.render(f'#flow(kit: "Architecture", key: {key}, ())', "light")[0]
        self.assertEqual(empty("true"), empty("false"))

    def test_a_key_needs_a_kit_and_is_true_or_false(self):
        for source, words in (('#flow((("a", "A"),), key: true)', "needs a kit"), (chart('("a", "A")', ", key: 1"), "true or false")):
            status, message = self.refused(source)
            self.assertEqual(status, 422)
            self.assertIn(words, message)

    def test_every_kind_of_mark_has_its_place_in_one(self):
        self.mine()
        nodes = '("a", "A", (kind: "box")), ("b", "B", (kind: "stamp")), ("c", "C", (kind: "mark"))'
        edges = ', edges: (("a", "b", (kind: "soft")), ("b", "c", (kind: "bare")))'
        for theme in tf.themes():
            source = chart(nodes, edges + ", key: true, check: true", "Mine")
            self.assertGreater(drawing_height(tf.render(source, theme)[0]), drawing_height(tf.render(source.replace("key: true, ", ""), theme)[0]))


def compiled_alone(text):
    """The cleaned drawing of a file by the typst binary itself, in a folder that holds nothing else."""
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "figure.typ").write_text(text)
        subprocess.run([str(tf.BINARY), "compile", "--root", folder, "--ignore-system-fonts", "--package-cache-path", str(tf.PACKAGES),
                        "--package-path", str(tf.PACKAGES), "--format", "svg", "figure.typ", "out.svg"],
                       cwd=folder, check=True, capture_output=True, timeout=60)
        return tf.sanitize_svg(Path(folder, "out.svg").read_text())


@NEEDS_TYPST
class StandaloneTest(Documents):
    def test_it_compiles_on_its_own_to_the_same_drawing(self):
        self.mine()
        for source in (
            chart('("a", "Reader", (kind: "person")), ("b", "Store", (kind: "db"))', ', edges: (("a", "b", (kind: "message")),), key: true', "Architecture"),
            chart('("a", "A", (kind: "box")), ("b", "B", (kind: "stamp"))', ', edges: (("a", "b", (kind: "soft")),), key: true'),
            '#flow(kit: "Architecture", key: true, (("a", "A", (kind: "app")),))\n#v(4pt)\n' + chart('("b", "B", (kind: "mark"))'),
            '#flow((("a", "No kit"), ("b", "At all")))',
            kits.BUILTIN["Architecture"],
        ):
            alone = typst_standalone.standalone(source)
            self.assertTrue(alone.endswith(source))
            self.assertEqual(compiled_alone(alone), tf.render(source, "light")[0], source)

    def test_it_carries_the_kits_and_only_those_named(self):
        self.mine()
        self.docs["kits/Other.typ"] = '#kit(name: "Other")'
        alone = typst_standalone.standalone(chart('("a", "A")'))
        self.assertIn("A box of mine", alone)
        self.assertNotIn('#kit(name: "Other")', alone)


@NEEDS_TYPST
class KitRoutesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cache = tempfile.TemporaryDirectory()
        cls.server = Server(token=TOKEN, env_extra={"WRITER_TYPST_CACHE": cls.cache.name, "WRITER_TYPST_TIMEOUT": "30"})
        cls.auth = {"Authorization": f"Bearer {TOKEN}"}

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.cache.cleanup()

    def call(self, method, path, body=None, headers=None):
        status, raw, _ = self.server.request(method, path, body, self.auth if headers is None else headers)
        return status, json.loads(raw)

    def test_a_kit_is_a_document_with_the_documents_rules(self):
        render = {"source": chart('("a", "A", (kind: "box"))'), "theme": "light"}
        self.assertEqual(self.call("GET", "/api/typst/kits"), (200, {"kits": ["Architecture"]}))
        status, body = self.call("GET", "/api/typst/kit?name=Architecture")
        self.assertEqual((status, body["builtin"], body["path"], len(body["pieces"])), (200, True, "kits/Architecture.typ", 9))
        status, body = self.call("POST", "/api/typst/render", render)
        self.assertEqual(status, 422)
        self.assertIn('no kit "Mine"', body["detail"])

        self.call("PUT", "/api/doc", {"path": "kits/Mine.typ", "content": MINE, "create": True})
        self.assertEqual(self.call("GET", "/api/typst/kits")[1], {"kits": ["Architecture", "Mine"]})
        self.assertEqual(self.call("POST", "/api/typst/render", render)[0], 200)
        status, body = self.call("GET", "/api/typst/kit?name=Mine")
        self.assertEqual((status, body["builtin"], body["text"]), (200, False, MINE))

        # hidden: in no list, and still readable by name as the document is
        self.call("POST", "/api/hidden", {"folders": ["kits"]})
        self.assertEqual(self.call("GET", "/api/typst/kits")[1], {"kits": ["Architecture"]})
        self.assertNotIn("Mine", self.call("POST", "/api/typst/render", {"source": chart('("a", "A")', kit="Nope"), "theme": "light"})[1]["detail"])
        self.assertEqual(self.call("POST", "/api/typst/render", render)[0], 200)
        self.call("POST", "/api/hidden", {"folders": []})

        # deleted: gone, whatever was cached
        self.call("POST", "/api/delete", {"path": "kits/Mine.typ"})
        self.assertEqual(self.call("GET", "/api/typst/kit?name=Mine")[0], 404)
        self.assertEqual(self.call("POST", "/api/typst/render", render)[0], 422)

    def test_a_figure_is_exported_as_one_file(self):
        source = chart('("a", "A", (kind: "db"))', ", key: true", "Architecture")
        self.call("PUT", "/api/doc", {"path": "figures/one.typ", "content": source, "create": True})
        self.call("PUT", "/api/doc", {"path": "note.md", "content": "words", "create": True})
        status, body, headers = self.server.request("GET", "/api/export?path=figures/one.typ&standalone=1", None, self.auth)
        self.assertEqual(status, 200)
        self.assertIn('filename="one.typ"', headers["Content-Disposition"])
        self.assertIn("<path", compiled_alone(body))
        self.assertEqual(self.server.request("GET", "/api/export?path=figures/one.typ", None, self.auth)[1], source)
        for query in ("path=note.md&standalone=1", "all=1&standalone=1", "folder=figures&standalone=1"):
            self.assertEqual(self.server.request("GET", "/api/export?" + query, None, self.auth)[0], 400, query)

    def test_text_is_checked_before_it_is_saved(self):
        status, body = self.call("POST", "/api/typst/kit", {"text": MINE})
        self.assertEqual((status, [p["id"] for p in body["pieces"]]), (200, ["box", "stamp", "mark"]))
        status, body = self.call("POST", "/api/typst/kit", {"text": '#kit(name: "x", pieces: ((id: "a",'})
        self.assertEqual(status, 422)
        self.assertEqual(self.call("POST", "/api/typst/kit", {"txt": "x"})[0], 400)
        self.assertEqual(self.call("POST", "/api/typst/kit", {"text": "x" * (tf.MAX_SOURCE * 5)})[0], 413)

    def test_it_needs_the_owner(self):
        for method, path, body in (("GET", "/api/typst/kits", None), ("GET", "/api/typst/kit?name=Architecture", None),
                                   ("POST", "/api/typst/kit", {"text": MINE})):
            self.assertEqual(self.call(method, path, body, {})[0], 401, path)

    def test_no_name_reaches_outside_the_folder(self):
        self.call("PUT", "/api/doc", {"path": "secret.typ", "content": "#kit(name: \"s\")", "create": True})
        for name in ("..%2Fsecret", "%2E%2E%2Fsecret", "kits%2Fx", ""):
            self.assertEqual(self.call("GET", "/api/typst/kit?name=" + name)[0], 404, name)

    def test_guests_and_students_have_no_way_in(self):
        import guest
        import school
        for method, path in (("GET", "/api/typst/kits"), ("GET", "/api/typst/kit"), ("POST", "/api/typst/kit"), ("POST", "/api/typst/render")):
            self.assertFalse(guest.allowed(method, path), path)
            self.assertFalse(school.student_may(method, path), path)


if __name__ == "__main__":
    unittest.main()
