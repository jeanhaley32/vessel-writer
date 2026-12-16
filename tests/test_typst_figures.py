"""```typst figures: the import allowlist, cache keys, the SVG cleaner, the sandbox's limits, the house
helpers end to end, and the endpoint against a real server.

    .venv/bin/python -m unittest tests.test_typst_figures

The compile tests need the pinned typst and its packages (python3 tools/typst_seed.py) and bubblewrap,
and skip without them.
"""
import json
import os
import re
import sys
import tempfile
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "tests"))

_state = tempfile.mkdtemp()
os.environ.setdefault("WRITER_STATE_DIR", _state)
try:
    from extensions import typst_figures as tf
except ImportError:          # no fastapi on this interpreter
    tf = None

from test_auth import TOKEN, Server  # noqa: E402

NEEDS_APP = unittest.skipIf(tf is None, "needs the app's dependencies (run with .venv/bin/python)")
NEEDS_TYPST = unittest.skipIf(tf is None or tf.available() is not None,
                              "needs the pinned typst and bubblewrap (python3 tools/typst_seed.py)")


def doc_examples():
    """The typst blocks in docs/typst-figures.md: every example a reader is told to copy."""
    text = (REPO / "docs" / "typst-figures.md").read_text()
    return re.findall(r"```typst\n(.*?)```", text, re.S)


class CacheDir(unittest.TestCase):
    """A cache of its own for the test, and the module's settings put back after."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.saved = {n: getattr(tf, n) for n in ("CACHE_DIR", "CACHE_CAP", "TIMEOUT", "MAX_SVG")}
        tf.CACHE_DIR = Path(self.tmp.name)
        tf._errors.clear()

    def tearDown(self):
        for n, v in self.saved.items():
            setattr(tf, n, v)
        self.tmp.cleanup()


@NEEDS_APP
class AllowlistTest(unittest.TestCase):
    def refused(self, source):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.check_source(source)
        self.assertEqual(ctx.exception.status, 422)
        return ctx.exception.message

    def test_the_pinned_packages_pass(self):
        for ref in ("fletcher:0.6.0", "chronos:0.3.0", "cetz:0.5.3"):
            tf.check_source(f'#import "@preview/{ref}": *\n#[x]')

    def test_any_other_package_is_refused_with_what_is_available(self):
        for ref in ("evil:1.0.0", "fletcher:0.5.8", "cetz:0.4.2", "oxifmt:1.0.0", "fletcher"):
            message = self.refused(f'#import "@preview/{ref}": *')
            self.assertIn(f"@preview/{ref.split(':')[0]}", message)
            self.assertIn("@preview/fletcher:0.6.0", message)
        self.assertIn("@local/mine", self.refused('#import "@local/mine:0.1.0": x'))

    def test_the_refusal_comes_before_any_compile(self):
        called = []
        saved = tf._run
        tf._run = lambda *a, **k: called.append(a)
        try:
            with self.assertRaises(tf.FigureError):
                tf.render('#import "@preview/evil:1.0.0": *', "light")
        finally:
            tf._run = saved
        self.assertEqual(called, [])

    def test_an_email_address_in_text_is_not_a_package(self):
        tf.check_source("#[write to me@preview.example]")

    def test_the_size_cap_and_empty_source(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.check_source("a" * (tf.MAX_SOURCE + 1))
        self.assertEqual(ctx.exception.status, 413)
        tf.check_source("a" * tf.MAX_SOURCE)
        self.assertEqual(self.refused("  \n "), "the figure is empty")


@NEEDS_APP
class ThemeTest(unittest.TestCase):
    def test_every_theme_in_tokens_css_has_every_colour(self):
        found = tf.themes()
        css = (REPO / "static" / "tokens.css").read_text()
        declared = set(re.findall(r':root\[data-theme="([\w-]+)"\]\s*\{', css)) | {"light"}
        self.assertEqual(set(found), declared)
        for name, palette in found.items():
            self.assertEqual(sorted(palette), sorted(tf.COLOUR_KEYS), name)
            for value in palette.values():
                self.assertRegex(value, r"^#[0-9a-f]{6}([0-9a-f]{2})?$", name)

    def test_colours_are_read_from_the_stylesheet(self):
        light, dark = tf.themes()["light"], tf.themes()["dark"]
        self.assertEqual(light["paper"], "#faf8f3")
        self.assertEqual(light["dia-1"], "#1f5fa8")
        self.assertEqual(dark["paper"], "#16140f")
        self.assertEqual(dark["line"], "#e9e0cf2e")      # rgba(233, 224, 207, .18)

    def test_colour_forms(self):
        self.assertEqual(tf._hex("#abc"), "#aabbcc")
        self.assertEqual(tf._hex("rgba(0, 0, 0, .5)"), "#00000080")
        self.assertEqual(tf._hex("rgb(1,2,3)"), "#010203")
        self.assertIsNone(tf._hex("var(--x)"))


@NEEDS_APP
class CacheKeyTest(CacheDir):
    def test_the_key_follows_every_input(self):
        base = tf.cache_key("a", "light")
        self.assertEqual(base, tf.cache_key("a", "light"))
        self.assertNotEqual(base, tf.cache_key("b", "light"), "source")
        self.assertNotEqual(base, tf.cache_key("a", "dark"), "theme")
        self.assertNotEqual(base, tf.cache_key("a", "light", version="0.0.0"), "typst version")
        self.assertNotEqual(base, tf.cache_key("a", "light", lock="other"), "package lock")
        self.assertNotEqual(base, tf.cache_key("a", "light", house="other"), "house template")

    def test_a_changed_palette_is_a_different_key(self):
        before = tf.cache_key("a", "light")
        original = tf.themes()["light"]["dia-1"]
        tf.themes()["light"]["dia-1"] = "#000001"
        try:
            self.assertNotEqual(before, tf.cache_key("a", "light"))
        finally:
            tf.themes()["light"]["dia-1"] = original

    def test_an_unknown_theme_is_a_400(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.cache_key("a", "neon")
        self.assertEqual(ctx.exception.status, 400)

    def test_the_cache_round_trips_and_evicts_the_least_recently_used(self):
        tf.CACHE_CAP = 1000
        for i in range(3):
            tf.cache_put(f"k{i}", "x" * 400)
            os.utime(tf.CACHE_DIR / f"k{i}.svg", (100 + i, 100 + i))
        self.assertIsNotNone(tf.cache_get("k2"))
        tf.cache_put("k3", "y" * 400)
        left = sorted(p.stem for p in tf.CACHE_DIR.glob("*.svg"))
        self.assertIn("k3", left)
        self.assertNotIn("k0", left)
        self.assertLessEqual(sum(p.stat().st_size for p in tf.CACHE_DIR.glob("*.svg")), 1000)


@NEEDS_APP
class SanitizerTest(unittest.TestCase):
    def clean(self, body, attrs=""):
        return tf.sanitize_svg(f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
                               f'viewBox="0 0 10 10"{attrs}>{body}</svg>')

    def test_a_typst_style_drawing_survives(self):
        out = self.clean('<defs><symbol id="g1" overflow="visible"><path d="M0 0h5"/></symbol></defs>'
                         '<g transform="translate(1 2)"><use xlink:href="#g1" x="0" y="0" fill="#000000"/>'
                         '<path fill="none" stroke="#123456" stroke-width="0.5" d="M0 0L1 1"/></g>')
        self.assertIn('<use xlink:href="#g1"', out)
        self.assertIn('stroke="#123456"', out)
        self.assertIn('viewBox="0 0 10 10"', out)

    def test_nothing_that_runs_or_fetches_survives(self):
        hostile = (
            '<script>alert(1)</script>'
            '<foreignObject width="9" height="9"><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>'
            '<style>@import url(http://evil/x.css); rect { fill: red }</style>'
            '<animate attributeName="x" to="1"/><set attributeName="href" to="javascript:alert(1)"/>'
            '<a xlink:href="javascript:alert(1)"><rect width="1" height="1" onclick="alert(1)" onload="alert(1)"/></a>'
            '<rect width="1" height="1" style="fill:url(http://evil/p)" fill="url(http://evil/x)" stroke="url(#ok)"/>'
            '<use xlink:href="http://evil/x.svg#a"/><use href="data:image/svg+xml;base64,PHN2Zz4="/>'
            '<image xlink:href="http://evil/p.png" width="1" height="1"/>'
            '<image xlink:href="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=" width="1" height="1"/>'
            '<image xlink:href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>'
        )
        out = self.clean(hostile, ' onload="alert(1)"')
        for needle in ("script", "foreignObject", "<style", "@import", "animate", "<set", "javascript", "onclick", "onload",
                       "evil", "<div", "<a ", "svg+xml"):
            self.assertNotIn(needle, out, needle)
        self.assertIn('stroke="url(#ok)"', out)              # a reference inside the drawing stays
        self.assertIn('data:image/png;base64,iVBORw0KGgo=', out)   # a raster stays
        self.assertIn("<rect", out)                          # and so does the drawing inside a link

    def test_text_is_escaped(self):
        out = self.clean('<text x="0" y="1">a &lt;b&gt; &amp; c<tspan>d</tspan> tail</text>')
        self.assertIn("a &lt;b&gt; &amp; c<tspan>d</tspan> tail", out)

    def test_a_dtd_or_a_non_svg_root_is_refused(self):
        for bad in ('<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
                    '<?xml-stylesheet href="x.css"?><svg xmlns="http://www.w3.org/2000/svg"/>',
                    '<html xmlns="http://www.w3.org/1999/xhtml"/>', "<svg", ""):
            with self.assertRaises(tf.FigureError):
                tf.sanitize_svg(bad)


@NEEDS_APP
class RunnerTest(unittest.TestCase):
    """The process limits, with plain commands: no typst needed."""
    def test_a_command_that_runs_too_long_is_killed(self):
        started = time.monotonic()
        with self.assertRaises(tf.FigureError) as ctx:
            tf._run(["sleep", "30"], 0.5, 1000)
        self.assertEqual(ctx.exception.status, 504)
        self.assertLess(time.monotonic() - started, 3)

    def test_its_children_go_with_it(self):
        mark = f"typst-test-{os.getpid()}-{time.monotonic_ns()}"
        with self.assertRaises(tf.FigureError):
            tf._run(["sh", "-c", f"sleep 31 & exec -a {mark} sleep 32"], 0.5, 1000)
        time.sleep(0.3)
        alive = [p for p in Path("/proc").glob("[0-9]*/cmdline")
                 if p.exists() and mark.encode() in p.read_bytes()]
        self.assertEqual(alive, [])

    def test_too_much_output_is_cut_off(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf._run(["yes"], 5, 10_000)
        self.assertEqual(ctx.exception.status, 422)
        self.assertIn("too large", ctx.exception.message)

    def test_output_and_exit_code_come_back(self):
        code, out, err = tf._run(["sh", "-c", "echo hi; echo bad >&2; exit 3"], 5, 1000)
        self.assertEqual((code, out, err), (3, b"hi\n", b"bad\n"))


@NEEDS_TYPST
class CompileTest(CacheDir):
    def test_a_looping_document_is_killed(self):
        tf.TIMEOUT = 1.5
        started = time.monotonic()
        with self.assertRaises(tf.FigureError) as ctx:
            tf.render("#let n = 0\n#for i in range(100000) { for j in range(100000) { n = n + i * j } }", "light")
        self.assertEqual(ctx.exception.status, 504)
        self.assertLess(time.monotonic() - started, 5)
        stray = [p for p in Path("/proc").glob("[0-9]*/cmdline") if p.exists() and b"/typst\0compile" in p.read_bytes()]
        self.assertEqual(stray, [])
        self.assertEqual(list(tf.CACHE_DIR.glob("*.svg")), [], "a timeout is never cached")

    def test_a_document_that_wants_too_much_memory_fails_plainly(self):
        saved = tf.MEMORY
        tf.MEMORY = 512 * 1024 * 1024
        try:
            with self.assertRaises(tf.FigureError) as ctx:
                tf.render("#let big = range(50000000).map(x => (x, x, x))\n#big.len()", "light")
        finally:
            tf.MEMORY = saved
        self.assertEqual(ctx.exception.status, 422)
        self.assertIn("memory", ctx.exception.message)

    def test_it_cannot_read_the_machine_or_reach_the_network(self):
        for source, want in (('#read("/etc/passwd")', "file not found"),
                             ('#read("../../etc/passwd")', "escape the project root"),
                             ('#import ("@preview/" + "ev" + "il:1.0.0"): *', "not available")):
            with self.assertRaises(tf.FigureError) as ctx:
                tf.render(source, "light")
            self.assertIn(want, ctx.exception.message, source)

    def test_an_error_names_the_line_of_the_figure(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.render('#let a = 1\n#let b = 2\n#panic("boom")', "light")
        self.assertEqual(ctx.exception.status, 422)
        self.assertIn("line 3:", ctx.exception.message)
        self.assertIn("boom", ctx.exception.message)

    def test_a_bad_helper_call_says_what_was_wrong(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.render('#flow((("a", "A"),), edges: (("a", "zzz"),))', "light")
        self.assertIn('"zzz", which is not a node', ctx.exception.message)

    def test_a_drawing_is_cached_and_the_theme_changes_it(self):
        source = '#flow((("a", "One"), ("b", "Two")))'
        first, cached = tf.render(source, "light")
        again, cached_again = tf.render(source, "light")
        dark, cached_dark = tf.render(source, "dark")
        self.assertEqual((cached, cached_again, cached_dark), (False, True, False))
        self.assertEqual(first, again)
        self.assertNotEqual(first, dark)
        self.assertIn("#1f5fa8", first)      # light dia-1
        self.assertIn("#7fb4ea", dark)       # dark dia-1

    def test_every_example_in_the_docs_draws_in_every_theme(self):
        examples = doc_examples()
        self.assertGreaterEqual(len(examples), 6)
        for source in examples:
            for theme in ("light", "dark", "mac"):
                svg, _ = tf.render(source, theme)
                self.assertTrue(svg.startswith("<svg "), source)
                self.assertNotIn("<script", svg)
                self.assertGreater(len(svg), 500)

    def test_each_helper_on_its_own(self):
        cases = {
            "flow chained": '#flow((("a", "A"), ("b", "B", "diamond"), ("c", "C", "db", 4)))',
            "flow down with a loop-back": '#flow(dir: "down", (("a", "A"), ("b", "B")), edges: (("a", "b"), ("b", "a", "again")))',
            "seq": '#seq(("A", "B"), (("A", "B", "hi"), ("B", "A", "ok", "reply")))',
            "callout": '#callout("danger")[Careful]',
            "callout by colour": "#callout(3, title: none)[Plain]",
            "timeline": '#timeline(("1", "a"), ("2", "b"))',
            "timeline down": '#timeline(dir: "down", ("1", "a", "more"), ("2", "b"))',
        }
        for name, source in cases.items():
            svg, _ = tf.render(source, "light")
            self.assertTrue(svg.startswith("<svg "), name)


@unittest.skipIf(tf is None, "needs the app's dependencies (run with .venv/bin/python)")
class EndpointTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cache = tempfile.TemporaryDirectory()
        cls.server = Server(token=TOKEN, env_extra={"WRITER_TYPST_CACHE": cls.cache.name, "WRITER_TYPST_MAX_SOURCE": "2048"})
        cls.auth = {"Authorization": f"Bearer {TOKEN}"}

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.cache.cleanup()

    def post(self, body, headers=None):
        status, raw, _ = self.server.request("POST", "/api/typst/render", body, headers or self.auth)
        return status, json.loads(raw)

    def test_it_needs_the_owners_token(self):
        status, _, _ = self.server.request("POST", "/api/typst/render", {"source": "x", "theme": "light"})
        self.assertEqual(status, 401)

    def test_bad_requests(self):
        self.assertEqual(self.post({"theme": "light"})[0], 400)
        self.assertEqual(self.post({"source": "#[x]", "theme": "neon"})[0], 400)
        status, body = self.post({"source": "a" * 2049, "theme": "light"})
        self.assertEqual(status, 413)
        self.assertIn("limit", body["detail"])
        status, body = self.post({"source": '#import "@preview/evil:1.0.0": *', "theme": "light"})
        self.assertEqual(status, 422)
        self.assertIn("not available", body["detail"])

    @NEEDS_TYPST
    def test_a_figure_is_drawn_then_served_from_the_cache(self):
        source = '#flow((("a", "Start", "pill"), ("b", "End", "pill")))'
        status, first = self.post({"source": source, "theme": "sepia"})
        self.assertEqual(status, 200, first)
        self.assertTrue(first["svg"].startswith("<svg "))
        self.assertFalse(first["cached"])
        self.assertEqual(first["version"], tf.VERSION)
        status, second = self.post({"source": source, "theme": "sepia"})
        self.assertEqual((status, second["cached"], second["svg"]), (200, True, first["svg"]))

    @NEEDS_TYPST
    def test_a_compile_error_is_a_422_with_typsts_message(self):
        status, body = self.post({"source": '#panic("nope")', "theme": "light"})
        self.assertEqual(status, 422)
        self.assertIn("nope", body["detail"])


if __name__ == "__main__":
    unittest.main()
