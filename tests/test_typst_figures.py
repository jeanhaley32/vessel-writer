"""```typst figures: the import allowlist, cache keys, the SVG cleaner, the sandbox's limits, the house
helpers end to end, and the endpoint against a real server.

    .venv/bin/python -m unittest tests.test_typst_figures

The compile tests need the pinned typst and its packages (python3 tools/typst_seed.py) and the platform's
sandbox (bubblewrap on Linux, sandbox-exec on macOS), and skip without them. The tests of how the sandbox
command line, the macOS profile and the seeder's choice of binary are built need none of that: they mock
the platform and run anywhere.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "tests"))
sys.path.insert(0, str(REPO / "tools"))

_state = tempfile.mkdtemp()
os.environ.setdefault("WRITER_STATE_DIR", _state)
try:
    from extensions import typst_figures as tf
except ImportError:          # no fastapi on this interpreter
    tf = None

from test_auth import TOKEN, Server  # noqa: E402
import typst_seed  # noqa: E402

NEEDS_APP = unittest.skipIf(tf is None, "needs the app's dependencies (run with .venv/bin/python)")
NEEDS_TYPST = unittest.skipIf(tf is None or tf.available() is not None,
                              "needs the pinned typst and the sandbox (python3 tools/typst_seed.py; bwrap or sandbox-exec)")


def running(needle: str) -> list[str]:
    """The command lines of processes whose command line holds needle (ps, so Linux and macOS alike)."""
    out = subprocess.run(["ps", "-axww", "-o", "command="], capture_output=True, text=True).stdout
    return [line for line in out.splitlines() if needle in line]


def family(pid: int) -> dict[int, str]:
    """The process pid and everything started under it: each one's pid and command line."""
    out = subprocess.run(["ps", "-axww", "-o", "pid=,ppid=,command="], capture_output=True, text=True).stdout
    table = {int(p): (int(parent), command) for p, parent, command in (line.split(None, 2) for line in out.splitlines())}
    found = [pid] if pid in table else []
    for one in found:      # grows as it goes: children, then theirs
        found += [p for p, (parent, _) in table.items() if parent == one]
    return {p: table[p][1] for p in found}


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
        mark = f"sleep 31.{time.monotonic_ns()}"      # a length of sleep that is nobody else's
        started = Path(tempfile.mkdtemp(), "started")
        self.addCleanup(shutil.rmtree, started.parent)
        with self.assertRaises(tf.FigureError):
            tf._run(["sh", "-c", f"{mark} & echo $! >{started}; sleep 32"], 0.5, 1000)
        self.assertTrue(started.read_text().strip().isdigit())
        time.sleep(0.3)
        self.assertEqual(running(mark), [])

    def test_too_much_output_is_cut_off(self):
        with self.assertRaises(tf.FigureError) as ctx:
            tf._run(["yes"], 5, 10_000)
        self.assertEqual(ctx.exception.status, 422)
        self.assertIn("too large", ctx.exception.message)

    def test_output_and_exit_code_come_back(self):
        code, out, err = tf._run(["sh", "-c", "echo hi; echo bad >&2; exit 3"], 5, 1000)
        self.assertEqual((code, out, err), (3, b"hi\n", b"bad\n"))


def sbpl_forms(profile: str) -> list[tuple[str, str, str]]:
    """The profile's top-level rules as (action, operation, the rest), in order: enough to ask what it
    allows without a macOS to load it on."""
    forms, depth, start = [], 0, 0
    for i, ch in enumerate(profile):
        if ch == "(":
            if depth == 0:
                start = i
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                inner = " ".join(profile[start + 1:i].split())
                action, _, rest = inner.partition(" ")
                op, _, args = rest.partition(" ")
                forms.append((action, op, args))
    assert depth == 0, "unbalanced parentheses in the profile"
    return forms


@NEEDS_APP
class DarwinProfileTest(unittest.TestCase):
    forms = None

    def setUp(self):
        self.forms = sbpl_forms(tf.SANDBOX_PROFILE)

    def allowed(self, op):
        return [args for action, o, args in self.forms if action == "allow" and o.rstrip("*") == op.rstrip("*")]

    def test_it_starts_from_nothing(self):
        self.assertEqual(self.forms[0][:2], ("version", "1"))
        self.assertEqual(self.forms[1][:2], ("deny", "default"))

    def test_the_network_is_denied_and_nothing_after_that_can_reopen_it(self):
        self.assertEqual(self.allowed("network"), [])
        last = max(i for i, (a, o, _) in enumerate(self.forms) if o.startswith("network"))
        self.assertEqual(self.forms[last][:2], ("deny", "network*"))
        self.assertEqual(last, len(self.forms) - 1)

    def test_nothing_is_writable_but_dev_null(self):
        writes = self.allowed("file-write")
        self.assertEqual(writes, ['(literal "/dev/null")'])
        for action, op, args in self.forms:
            self.assertFalse(op.startswith("file-write") and action == "allow" and args != '(literal "/dev/null")')
        denied = [i for i, (a, o, _) in enumerate(self.forms) if a == "deny" and o == "file-write*"]
        opened = [i for i, (a, o, _) in enumerate(self.forms) if a == "allow" and o == "file-write*"]
        self.assertTrue(denied and opened and denied[0] < opened[0])

    def test_only_the_typst_binary_may_be_run_and_nothing_forks(self):
        self.assertEqual(self.allowed("process-exec"), ['(literal (param "BIN"))'])
        self.assertEqual(self.allowed("process-fork"), [])

    def test_what_may_be_read_is_the_three_inputs_and_the_system(self):
        reads = " ".join(self.allowed("file-read"))
        for need in ('(literal (param "BIN"))', '(subpath (param "PKGS"))', '(subpath (param "WORK"))',
                     '(subpath "/usr/lib")', '(subpath "/System/Library")', '(literal "/")'):
            self.assertIn(need, reads)
        for broad in ('(subpath "/")', '(subpath "/Users")', '(subpath "/private")', '(subpath "/etc")', '(subpath "/tmp")',
                      '(subpath "/var")', '(subpath "/Library")'):
            self.assertNotIn(broad, reads)

    def test_paths_are_parameters_not_text(self):
        self.assertNotIn(str(tf.BINARY), tf.SANDBOX_PROFILE)
        self.assertNotIn(str(tf.PACKAGES), tf.SANDBOX_PROFILE)

    def test_the_stuff_that_is_not_a_rule_is_not_in_it(self):
        for banned in ("(allow default", "(allow network", "(allow file-write* (subpath", "(allow process-fork", "(import"):
            self.assertNotIn(banned, tf.SANDBOX_PROFILE)


@NEEDS_APP
class BackendTest(unittest.TestCase):
    """The sandbox command line for each OS, built with the platform mocked."""
    def setUp(self):
        self.inputs = {k: "#123456" for k in tf.COLOUR_KEYS}
        self.work = tempfile.TemporaryDirectory()
        for name, value in (("BWRAP", "/usr/bin/bwrap"), ("PRLIMIT", "/usr/bin/prlimit"), ("SANDBOX_EXEC", "/usr/bin/sandbox-exec"),
                            ("PS", "/bin/ps"), ("BINARY", Path("/opt/typst/0.15.1/typst")), ("PACKAGES", Path("/opt/typst/packages"))):
            p = mock.patch.object(tf, name, value)
            p.start()
            self.addCleanup(p.stop)

    def tearDown(self):
        self.work.cleanup()

    def on(self, system):
        p = mock.patch.object(tf, "_system", lambda: system)
        p.start()
        self.addCleanup(p.stop)

    def test_linux_is_bubblewrap_under_prlimit_exactly_as_before(self):
        self.on("Linux")
        self.assertEqual(tf.sandbox_kind(), "bwrap")
        argv = tf._argv(self.work.name, self.inputs)
        self.assertEqual(argv[:3], ["/usr/bin/prlimit", f"--as={tf.MEMORY}", "--core=0"])
        self.assertEqual(argv[3:5], ["/usr/bin/bwrap", "--unshare-all"])
        for flag in ("--die-with-parent", "--clearenv", "--new-session"):
            self.assertIn(flag, argv)
        self.assertIn("/typst", argv)
        i = argv.index("/typst", argv.index("--chdir"))
        self.assertEqual(argv[i + 1:i + 4], ["compile", "--root", "/work"])
        self.assertEqual(argv[-2:], ["main.typ", "-"])
        self.assertEqual(argv.count("--ro-bind"), 3)
        self.assertNotIn("--bind", argv)
        self.assertEqual(tf._launch(self.work.name), {})

    def test_linux_without_prlimit_still_has_bwrap(self):
        self.on("Linux")
        with mock.patch.object(tf, "PRLIMIT", ""):
            self.assertEqual(tf._argv(self.work.name, self.inputs)[0], "/usr/bin/bwrap")

    def test_macos_is_sandbox_exec_with_the_profile_and_real_paths(self):
        self.on("Darwin")
        self.assertEqual(tf.sandbox_kind(), "sandbox-exec")
        argv = tf._argv(self.work.name, self.inputs)
        work = os.path.realpath(self.work.name)
        self.assertEqual(argv[0], "/usr/bin/sandbox-exec")
        params = [argv[i + 1] for i, a in enumerate(argv) if a == "-D"]
        self.assertEqual(params, ["BIN=/opt/typst/0.15.1/typst", "PKGS=/opt/typst/packages", f"WORK={work}"])
        self.assertEqual(argv[argv.index("-p") + 1], tf.SANDBOX_PROFILE)
        i = argv.index("/opt/typst/0.15.1/typst")
        self.assertEqual(argv[i + 1:i + 4], ["compile", "--root", work])
        self.assertEqual(argv[-2:], ["main.typ", "-"])
        self.assertNotIn("/usr/bin/bwrap", argv)
        self.assertNotIn("/usr/bin/prlimit", argv)

    def test_macos_resolves_a_symlinked_temp_root(self):
        self.on("Darwin")
        with tempfile.TemporaryDirectory() as parent:
            real = Path(parent, "private-var")
            real.mkdir()
            link = Path(parent, "var")
            link.symlink_to(real)
            argv = tf._argv(str(link), self.inputs)
            cwd = tf._launch(str(link))["cwd"]
            resolved = os.path.realpath(real)
        self.assertIn(f"WORK={resolved}", argv)
        self.assertEqual(cwd, resolved)
        self.assertNotIn(str(link), " ".join(argv))

    def test_macos_launch_clears_the_environment_and_holds_memory_by_polling(self):
        self.on("Darwin")
        launch = tf._launch(self.work.name)
        self.assertEqual(launch["env"], {"RUST_BACKTRACE": "0"})
        self.assertEqual(launch["memory"], tf.MEMORY)
        self.assertTrue(callable(launch["preexec_fn"]))

    def test_macos_child_limits_are_core_and_cpu_only(self):
        import resource
        calls = []
        with mock.patch.object(tf.resource, "setrlimit", lambda which, lim: calls.append((which, lim))):
            tf._limits_darwin()
        self.assertEqual([c[0] for c in calls], [resource.RLIMIT_CORE, resource.RLIMIT_CPU])
        self.assertEqual(calls[0][1], (0, 0))
        self.assertGreater(calls[1][1][0], tf.TIMEOUT)

    def test_a_dangerous_path_stays_one_parameter(self):
        self.on("Darwin")
        evil = Path(self.work.name, 'x") (allow network*) ("')
        evil.mkdir()
        argv = tf._argv(str(evil), self.inputs)
        self.assertEqual(len([a for a in argv if a.startswith("WORK=")]), 1)
        self.assertNotIn("allow network", tf.SANDBOX_PROFILE)
        self.assertEqual(argv[argv.index("-p") + 1], tf.SANDBOX_PROFILE)

    def test_the_sandbox_it_needs_is_named_when_missing(self):
        self.on("Darwin")
        with mock.patch.object(tf, "SANDBOX_EXEC", ""):
            self.assertIn("sandbox-exec", tf.available())
        self.on("Linux")
        with mock.patch.object(tf, "BWRAP", ""):
            self.assertEqual(tf.available(), "typst figures need bubblewrap (bwrap) on the server")

    def test_without_a_sandbox_a_compile_is_a_503_and_never_runs(self):
        for system, name in (("Darwin", "SANDBOX_EXEC"), ("Linux", "BWRAP")):
            self.on(system)
            with mock.patch.object(tf, name, ""), mock.patch.object(tf, "_run") as run:
                with self.assertRaises(tf.FigureError) as ctx:
                    tf.compile_svg("#[x]", "light")
            self.assertEqual(ctx.exception.status, 503)
            run.assert_not_called()

    def test_compile_hands_the_launch_options_to_the_runner(self):
        self.on("Darwin")
        with mock.patch.object(tf, "available", lambda: None), mock.patch.object(tf, "_run", return_value=(0, b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"")) as run:
            tf.compile_svg("#[x]", "light")
        argv = run.call_args.args[0]
        self.assertEqual(argv[0], "/usr/bin/sandbox-exec")
        self.assertEqual(run.call_args.kwargs["memory"], tf.MEMORY)
        self.assertIn("cwd", run.call_args.kwargs)


@NEEDS_APP
class MemoryWatchTest(unittest.TestCase):
    """The resident-size limit macOS uses, tried on any OS with a process that really grows."""
    def test_a_process_over_the_limit_is_killed_plainly(self):
        started = time.monotonic()
        grow = "x = bytearray(400 * 1024 * 1024); x[::4096] = b'a' * len(x[::4096]); import time; time.sleep(30)"
        with self.assertRaises(tf.FigureError) as ctx:
            tf._run([sys.executable, "-c", grow], 20, 1000, memory=150 * 1024 * 1024)
        self.assertEqual(ctx.exception.status, 422)
        self.assertIn("memory", ctx.exception.message)
        self.assertLess(time.monotonic() - started, 10)

    def test_a_process_under_it_is_left_alone(self):
        code, out, _ = tf._run([sys.executable, "-c", "print('ok')"], 10, 1000, memory=2 * 1024**3)
        self.assertEqual((code, out), (0, b"ok\n"))

    def test_the_resident_size_of_a_live_process_is_read(self):
        self.assertGreater(tf._resident_bytes(os.getpid()), 1024 * 1024)
        self.assertEqual(tf._resident_bytes(2 ** 22 + 12345), 0)


class SeedTest(unittest.TestCase):
    TRIPLES = {("Linux", "x86_64"): "x86_64-unknown-linux-musl", ("Linux", "aarch64"): "aarch64-unknown-linux-musl",
               ("Darwin", "arm64"): "aarch64-apple-darwin", ("Darwin", "x86_64"): "x86_64-apple-darwin"}

    def setUp(self):
        self.lock = json.loads((REPO / "backend" / "extensions" / "typst" / "typst.lock").read_text())

    def test_each_platform_gets_its_own_binary_from_the_lock(self):
        for (system, machine), triple in self.TRIPLES.items():
            self.assertEqual(typst_seed.target_triple(system, machine), triple)
            asset = typst_seed.asset_for(self.lock, triple)
            self.assertTrue(asset["url"].endswith(f"/v{self.lock['typst']['version']}/typst-{triple}.tar.xz"), triple)
            self.assertRegex(asset["sha256"], r"^[0-9a-f]{64}$")
            self.assertRegex(asset["binary_sha256"], r"^[0-9a-f]{64}$")

    def test_the_machine_is_read_from_platform_by_default(self):
        with mock.patch.object(typst_seed.platform, "system", lambda: "Darwin"), \
             mock.patch.object(typst_seed.platform, "machine", lambda: "arm64"):
            self.assertEqual(typst_seed.target_triple(), "aarch64-apple-darwin")
        with mock.patch.object(typst_seed.platform, "system", lambda: "Linux"), \
             mock.patch.object(typst_seed.platform, "machine", lambda: "x86_64"):
            self.assertEqual(typst_seed.target_triple(), "x86_64-unknown-linux-musl")

    def test_every_platform_has_a_distinct_archive_and_binary(self):
        assets = self.lock["typst"]["assets"].values()
        self.assertEqual(len({a["sha256"] for a in assets}), len(self.lock["typst"]["assets"]))
        self.assertEqual(len({a["binary_sha256"] for a in assets}), len(self.lock["typst"]["assets"]))

    def test_an_unsupported_platform_is_a_clear_error(self):
        for system, machine in (("Windows", "AMD64"), ("Linux", "riscv64"), ("FreeBSD", "amd64")):
            with self.assertRaises(SystemExit) as ctx:
                typst_seed.target_triple(system, machine)
            self.assertIn(f"{system} {machine.lower()}", str(ctx.exception))
            self.assertIn("aarch64-apple-darwin", str(ctx.exception))

    def test_a_triple_the_lock_lacks_names_what_it_has(self):
        with self.assertRaises(SystemExit) as ctx:
            typst_seed.asset_for(self.lock, "riscv64gc-unknown-linux-gnu")
        self.assertIn("x86_64-apple-darwin", str(ctx.exception))

    def test_quarantine_is_cleared_only_when_present_and_only_on_that_file(self):
        with tempfile.TemporaryDirectory() as d:
            binary = Path(d, "typst")
            binary.write_text("x")
            binary.chmod(0o555)
            calls = []

            def fake(marked):
                def run(cmd, **kw):
                    calls.append(cmd)
                    ok = cmd[1] == "-d" or marked
                    return subprocess.CompletedProcess(cmd, 0 if ok else 1)
                return run
            with mock.patch.object(typst_seed.platform, "system", lambda: "Darwin"):
                self.assertTrue(typst_seed.clear_quarantine(binary, run=fake(True)))
                self.assertEqual(calls[-1], ["xattr", "-d", "com.apple.quarantine", str(binary)])
                calls.clear()
                self.assertFalse(typst_seed.clear_quarantine(binary, run=fake(False)))
                self.assertEqual([c[1] for c in calls], ["-p"], "no -d when there is no mark")

                def missing(cmd, **kw):
                    raise FileNotFoundError("xattr")
                self.assertFalse(typst_seed.clear_quarantine(binary, run=missing))
            self.assertEqual(binary.stat().st_mode & 0o777, 0o555, "the binary stays read-only")
            calls.clear()
            with mock.patch.object(typst_seed.platform, "system", lambda: "Linux"):
                self.assertFalse(typst_seed.clear_quarantine(binary, run=fake(True)))
            self.assertEqual(calls, [], "Linux never runs xattr")


STAND_IN = """#!/bin/sh
# sandbox-exec's argument shape (-D k=v ... -p profile command...), minus the sandbox: runs the command
while [ "$1" = "-D" ]; do shift 2; done
[ "$1" = "-p" ] && shift 2
exec "$@"
"""


@NEEDS_TYPST
@unittest.skipIf(sys.platform == "darwin", "this is the macOS path without the macOS sandbox; a Mac runs the real one")
class DarwinPathTest(CacheDir):
    """The macOS launch (real paths, working directory, cleared environment, child limits, resident-size
    watch) driving the real typst on this machine, with a stand-in for sandbox-exec. It proves the
    arguments and the process setup; only a Mac proves the profile."""
    def test_a_figure_draws_through_the_macos_command_line(self):
        with tempfile.TemporaryDirectory() as d:
            fake = Path(d, "sandbox-exec")
            fake.write_text(STAND_IN)
            fake.chmod(0o755)
            with mock.patch.object(tf, "_system", lambda: "Darwin"), mock.patch.object(tf, "SANDBOX_EXEC", str(fake)):
                self.assertIsNone(tf.available())
                svg, cached = tf.render('#flow((("a", "One"), ("b", "Two")))', "light")
                self.assertTrue(svg.startswith("<svg "))
                with self.assertRaises(tf.FigureError) as ctx:
                    tf.render('#let a = 1\n#panic("boom")', "light")
                self.assertIn("line 2:", ctx.exception.message)
                self.assertIn("boom", ctx.exception.message)


@NEEDS_TYPST
class CompileTest(CacheDir):
    def test_a_looping_document_is_killed(self):
        tf.TIMEOUT = 1.5
        # Its own processes, by pid, noted as they are about to be killed: other tests run typst at the same time
        own, killpg = {}, os.killpg

        def noting(pid, sig):
            own.update(family(pid))
            killpg(pid, sig)
        started = time.monotonic()
        with self.assertRaises(tf.FigureError) as ctx, mock.patch.object(tf.os, "killpg", noting):
            tf.render("#let n = 0\n#for i in range(100000) { for j in range(100000) { n = n + i * j } }", "light")
        self.assertEqual(ctx.exception.status, 504)
        self.assertLess(time.monotonic() - started, 5)
        self.assertTrue(any("compile --root" in command for command in own.values()), own)
        # The sandbox's inner processes end just after the outer one: wait for that
        deadline = time.monotonic() + 5
        while (left := {p: c for p in own if (c := family(p).get(p)) == own[p]}) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertEqual(left, {})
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


def svg_paths(svg: str) -> list[dict]:
    """Every <path> in a drawing as its attributes, with the translate split out as x and y."""
    out = []
    for m in re.finditer(r"<path ([^>]*)>", svg):
        attrs = dict(re.findall(r'([\w:-]+)="([^"]*)"', m.group(1)))
        t = re.match(r"translate\(([-\d.]+)(?: ([-\d.]+))?\)", attrs.get("transform", ""))
        attrs["x"], attrs["y"] = (float(t.group(1)), float(t.group(2) or 0)) if t else (0.0, 0.0)
        out.append(attrs)
    return out


def drawing_width(svg: str) -> float:
    return float(re.match(r'<svg viewBox="0 0 ([\d.]+) ', svg).group(1))


def drawing_height(svg: str) -> float:
    return float(re.match(r'<svg viewBox="0 0 [\d.]+ ([\d.]+)"', svg).group(1))


REPORTED = ('(("train","Train\\ndev workbench",1),("reg","Dev MLflow","db",5),("copy","Copy task\\ndev cluster",2),'
            '("dp","Data-pipeline MLflow","db",5),("act","Activate\\napproval gate","diamond",2),'
            '("avm","AVM service\\nstaging / prod","pill",3)), edges: (("train","reg","register"),("reg","copy"),'
            '("copy","dp","inert copy"),("dp","act"),("act","avm","move prod alias, restart"))')
CULL = ('(("tick","Cull tick","pill"),("small","Library under 50 items?","diamond"),("keep1","Keep","pill"),'
        '("fav","Favourite, or played in 30 days?","diamond"),("keep2","Keep","pill"),("ttl","Past its TTL?","diamond"),'
        '("keep3","Keep","pill"),("drop","Drop it","hex",6)), edges: (("tick","small"),("small","keep1","yes"),'
        '("small","fav","no"),("fav","keep2","yes"),("fav","ttl","no"),("ttl","keep3","no"),("ttl","drop","yes"))')


@NEEDS_TYPST
class FlowLayoutTest(CacheDir):
    """flow lays out from measured sizes. check: true makes Typst refuse a figure in which two boxes overlap,
    a label sits on a node, or a skipping edge runs through one, so a figure that compiles has none."""

    def draw(self, source, theme="light"):
        svg, _ = tf.render(source, theme)
        return svg

    def test_the_reported_figure_has_no_overlap_in_any_direction(self):
        for d in ("right", "down", "left", "up"):
            self.draw(f'#flow(check: true, dir: "{d}", {REPORTED})')

    def test_the_cull_ladder_has_no_overlap(self):
        for d in ("down", "right"):
            self.draw(f'#flow(check: true, dir: "{d}", {CULL})')

    def test_two_labels_do_not_land_on_each_other(self):
        chart = ('#flow(dir: "{}", (("you", "You", "circle"), ("page", "The page", "pill"), ("server", "Server"), ("docs", "Documents", "db"), ("relay", "Relay", "hex"), '
                 '("claude", "Claude", "house")), edges: (("you", "page", "write"), ("page", "server", "edits"), ("server", "docs", "save"), ("page", "relay", "chat", "dashed"), '
                 '("relay", "claude", "message", "dashed"), ("claude", "server", "suggests")))')
        for d in ("right", "down", "left", "up"):
            marks = flow_marks(tf.compile_svg(chart.format(d), "light", True))
            taken = list(marks["label"].values())
            for i, (x, y, w, h) in enumerate(taken):
                for u, v, s, t in taken[i + 1:] + list(marks["node"].values()):
                    self.assertTrue(x + w <= u + 0.01 or u + s <= x + 0.01 or y + h <= v + 0.01 or v + t <= y + 0.01, f"{d}: label {i}")

    def test_check_does_refuse_an_overlap(self):
        for source, want in (
            ('#flow(check: true, gap: (-30pt, 18pt), (("a", "Alpha"), ("b", "Beta")))', "overlaps"),
            ('#flow(check: true, gap: (18pt, -40pt), dir: "down", (("a", "Alpha"), ("b", "Beta")))', "overlaps"),
        ):
            with self.assertRaises(tf.FigureError) as ctx:
                self.draw(source)
            self.assertEqual(ctx.exception.status, 422)
            self.assertIn(want, ctx.exception.message)

    def test_the_gap_between_steps_grows_with_the_label(self):
        def two(label, d):
            return self.draw(f'#flow(check: true, dir: "{d}", (("a", "A"), ("b", "B")), edges: (("a", "b", "{label}"),))')
        # going right a label costs width: the gap is as wide as the text
        self.assertGreater(drawing_width(two("an unusually long edge label", "right")) - drawing_width(two("ok", "right")), 60)
        # going down it costs height: a label of four lines needs a taller gap than the standard one
        self.assertGreater(drawing_height(two("one\\ntwo\\nthree\\nfour", "down")) - drawing_height(two("ok", "down")), 10)

    def test_a_head_into_a_cylinder_shows_above_its_rim(self):
        svg = self.draw('#flow(dir: "down", (("a", "A"), ("b", "Store", "db")))')
        shaft = [p for p in svg_paths(svg) if p.get("stroke") == "#6b6456" and re.search(r"v [\d.]+$", p["d"])]
        self.assertEqual(len(shaft), 1)
        end = shaft[0]["y"] + float(re.search(r"v ([\d.]+)$", shaft[0]["d"]).group(1))
        body = [p for p in svg_paths(svg) if p.get("stroke") == "#17707a" and p.get("fill") not in (None, "none")]
        self.assertEqual(len(body), 1)
        # the arrow stops at the rim, not on the lid's front arc inside the cylinder where its head is painted over
        self.assertLessEqual(end, body[0]["y"] + 0.6)

    def test_every_shape_takes_an_edge_from_every_direction(self):
        shapes = ("rect", "pill", "diamond", "circle", "ellipse", "hex", "io", "db", "house", "chevron")
        nodes = ",".join(f'("{s}", "{s}", "{s}")' for s in shapes)
        edges = ",".join(f'("src", "{s}")' for s in shapes)
        for d in ("right", "down", "left", "up"):
            svg = self.draw(f'#flow(check: true, dir: "{d}", (("src", "Source"), {nodes}), edges: ({edges}))')
            self.assertTrue(svg.startswith("<svg "), d)

    def test_wide_siblings_do_not_overlap(self):
        for d in ("right", "down"):
            self.draw(f'''#flow(check: true, dir: "{d}", (("a", "Start", "pill"),
              ("b", "Read before, and fits under the cap?", "diamond"), ("c", "Wanted (pinned)"), ("d", "Keep", "pill"),
              ("e", "Fetch it"), ("f", "Fits under the cap?", "diamond"), ("g", "Drop", "hex", 6)),
              edges: (("a", "b"), ("a", "c"), ("b", "d", "yes"), ("b", "e", "no"), ("c", "f"), ("f", "g", "no")))''')

    def test_the_layout_helpers_do_their_arithmetic(self):
        self.draw("""
#assert(_passes((0pt, 0pt), (10pt, 10pt), (2pt, 5pt, 2pt, 5pt)))
#assert(not _passes((0pt, 0pt), (0pt, 10pt), (2pt, 5pt, 2pt, 5pt)))
#assert(not _passes((5pt, 0pt), (5pt, 10pt), (2pt, 5pt, 2pt, 5pt)))
#assert.eq(_spread((0pt, 0pt, 0pt), (20pt, 40pt, 20pt), 10pt), (-40pt, 0pt, 40pt))
#assert.eq(_spread((0pt, 100pt), (20pt, 40pt), 10pt), (0pt, 100pt))
#assert.eq(_spread((10pt, 0pt), (20pt, 20pt), 10pt), (20pt, -10pt))
""")

    def test_an_edge_that_skips_a_step_goes_round_the_nodes_between(self):
        chain = '(("a", "Start"), ("b", "Middle one"), ("c", "Middle two"), ("d", "Join")), edges: (("a", "b"), ("b", "c"), ("c", "d"), ("a", "d", "skips"))'
        for d in ("right", "down"):
            self.draw(f'#flow(check: true, dir: "{d}", {chain})')
        # a node with parents at two depths, and loop-backs over several steps
        self.draw('''#flow(check: true, dir: "down", (("a", "Start"), ("b", "Middle one"), ("c", "Middle two"), ("d", "Join"), ("e", "Late parent")),
          edges: (("a", "b"), ("b", "c"), ("c", "d"), ("a", "d", "skips"), ("e", "d"), ("d", "a", "again", "dashed")))''')

    def test_the_docs_loop_example_with_a_loop_back_over_nodes(self):
        self.draw('''#flow(check: true, (("req", "Request", "pill"), ("auth", "Signed in?", "diamond"), ("load", "Load profile"),
          ("cache", "Cache", "db"), ("deny", "Reject 401", "pill", 6), ("out", "Respond", "pill")),
          edges: (("req", "auth"), ("auth", "load", "yes"), ("auth", "deny", "no"), ("load", "cache", "miss", "dashed"),
          ("load", "out"), ("cache", "out"), ("out", "req", "next", "dashed")))''')

    def test_a_random_batch_of_graphs_lays_out_clean(self):
        import random
        shapes = ("rect", "pill", "diamond", "circle", "ellipse", "hex", "io", "db", "house", "chevron")
        texts = ("Short", "A much longer node label here", "Read before, and fits under the cap?", "x", "Two\\nlines")
        notes = ("yes", "no", "inert copy", "move prod alias, restart", "a fairly long edge label that goes on")
        for seed in range(6):
            r = random.Random(seed)
            n = r.randint(4, 8)
            nodes = ",".join(f'("n{i}", "{r.choice(texts)}", "{r.choice(shapes)}")' for i in range(n))
            pairs = [(r.randrange(j), j) for j in range(1, n)]
            pairs += [(r.randrange(n), r.randrange(n)) for _ in range(r.randint(0, 3))]
            edges = ",".join(f'("n{a}", "n{b}"' + (f', "{r.choice(notes)}"' if r.random() < 0.6 else "") + ")"
                             for a, b in pairs if a != b)
            d = ("right", "down", "left", "up")[seed % 4]
            self.draw(f'#flow(check: true, dir: "{d}", ({nodes},), edges: ({edges},))')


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
    def test_a_drawing_with_its_parts_marked_is_asked_for_by_name(self):
        source = '#flow((("a", "One"), ("b", "Two")))'
        for extra, boxes in (({}, 0), ({"parts": True}, 2), ({"parts": False}, 0)):
            status, body = self.post({"source": source, "theme": "light", **extra})
            self.assertEqual((status, len(flow_marks(body["svg"])["node"])), (200, boxes))
        self.assertEqual(self.post({"source": source, "theme": "light", "parts": "maybe"})[0], 400)

    @NEEDS_TYPST
    def test_a_compile_error_is_a_422_with_typsts_message(self):
        status, body = self.post({"source": '#panic("nope")', "theme": "light"})
        self.assertEqual(status, 422)
        self.assertIn("nope", body["detail"])


def path_corners(d: str) -> list[tuple[float, float]]:
    """The corners of a path of straight lines, as Typst writes one."""
    x = y = 0.0
    out = []
    for step, args in re.findall(r"([MmLlHhVv])([^A-Za-z]*)", d):
        a = [float(v) for v in args.replace(",", " ").split()]
        dx, dy = (a[0], 0) if step in "Hh" else (0, a[0]) if step in "Vv" else a
        x, y = (dx, dy) if step == "M" else (x + dx, y + dy)
        if step not in "Mm" or not out:
            out.append((x, y))
        else:
            out[-1] = (x, y)
    return out


def along_path(d: str) -> list[tuple[float, float]]:
    """Points all along a path, a tenth of a point or so apart."""
    out, (x, y) = [], (0.0, 0.0)
    start = (x, y)
    for step, args in re.findall(r"([MmLlHhVvCcZz])([^A-Za-z]*)", d):
        a = [float(v) for v in args.replace(",", " ").split()]
        if step in "Zz":
            a, step = [start[0] - x, start[1] - y], "l"
        if step in "hv":
            a = [a[0], 0] if step == "h" else [0, a[0]]
        if step == "M":
            a = [a[0] - x, a[1] - y]
        ends = [(x + a[i], y + a[i + 1]) for i in range(0, len(a), 2)]
        if step in "Mm":
            (x, y) = start = ends[0]
            continue
        p = [(x, y), *ends]
        for n in range(1001):
            t = n / 1000
            weights = [1 - t, t] if len(p) == 2 else [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
            out.append(tuple(sum(w * q[i] for w, q in zip(weights, p)) for i in (0, 1)))
        x, y = ends[-1]
    return out


def flow_marks(svg: str) -> dict:
    """What a drawing made with parts carries: {"node": {i: (left, top, width, height)}, "least", "label", "origin",
    "points": {i: [(x, y) of the eight]}, "edge": {k: how many strokes}}, in the drawing's own units."""
    out = {"node": {}, "least": {}, "label": {}, "origin": {}, "points": {}, "edge": {}, "words": [], "word": []}
    kinds = {1: "node", 2: "least", 3: "label", 4: "origin"}

    def times(m, n):
        return (m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5])

    def walk(el, m):
        for name, args in re.findall(r"(\w+)\(([^)]*)\)", el.get("transform") or ""):
            a = [float(x) for x in args.replace(",", " ").split()]
            m = times(m, tuple(a) if name == "matrix" else (1, 0, 0, 1, a[0], a[1] if len(a) > 1 else 0))
        code = float(el.get("stroke-miterlimit") or 0)
        if code >= 100000:
            kind, i = divmod(round(code), 100000)
            if kind > 5:
                out["words" if kind == 6 else "word"].append(i)
            elif kind == 5:
                out["points"][i] = [(m[4] + x, m[5] + y) for x, y in path_corners(el.get("d"))]
            else:
                w, h = (float(re.search(rf"{axis} ([-\d.]+)", el.get("d")).group(1)) for axis in "hv")
                out[kinds[kind]][i] = (m[4], m[5], w, h)
        extra = float(el.get("stroke-width") or 0) * 1e6 % 10000
        if round(extra) > 0 and abs(extra - round(extra)) < 0.001:
            out["edge"][round(extra) - 1] = out["edge"].get(round(extra) - 1, 0) + 1
        for child in el:
            walk(child, m)

    walk(ET.fromstring(svg), (1, 0, 0, 1, 0, 0))
    return out


def flow_places(svg: str) -> dict:
    """{i: (x, y, width, height)} of each node's middle, in the units of `at`."""
    marks = flow_marks(svg)
    ox, oy = marks["origin"][0][:2]
    return {i: (x + w / 2 - ox, y + h / 2 - oy, w, h) for i, (x, y, w, h) in marks["node"].items()}


SHAPES = ("rect", "pill", "diamond", "circle", "ellipse", "hex", "io", "db", "house", "chevron")
POINTS = ("top", "top-right", "right", "bottom-right", "bottom", "bottom-left", "left", "top-left")
SIDES = ("right", "down", "left", "up")


@NEEDS_TYPST
class FlowPlaceTest(CacheDir):
    """A node's `at` and `size`."""
    CHART = ('#flow(check: {check}, dir: "{dir}", (("a", "Start", "pill"{a}), ("b", "Is it OK?", "diamond"{b}), ("c", "Load", 4{c}), ("d", "Store", "db"{d})), '
             'edges: (("a", "b"), ("b", "c", "yes"), ("b", "d", "no", "dashed"), ("c", "d"), ("d", "a", "again")))')

    def chart(self, dir="right", check="false", **nodes):
        return tf.compile_svg(self.CHART.format(dir=dir, check=check, **{k: nodes.get(k, "") for k in "abcd"}), "light", True)

    def near(self, got, want, tol=0.01, msg=None):
        self.assertEqual(len(got), len(want), msg)
        for g, w in zip(got, want):
            self.assertAlmostEqual(g, w, delta=tol, msg=msg)

    @unittest.skipUnless(sys.platform.startswith("linux"), "recorded on Linux; another libm may round a coordinate otherwise")
    def test_a_chart_with_neither_draws_byte_for_byte_as_before(self):
        # recorded before `at` and `size` were added, with the Typst and packages of that lock
        for case in json.loads((REPO / "tests" / "flow_automatic.json").read_text()):
            svg = tf.compile_svg(case["source"], case["theme"])
            self.assertEqual(hashlib.sha256(svg.encode()).hexdigest(), case["sha256"], case["name"])

    def test_a_box_goes_where_at_says_in_every_direction_and_no_other_moves(self):
        for d in SIDES:
            before = flow_places(self.chart(d))
            after = flow_places(self.chart(d, c=", (at: (120pt, -90pt))"))
            self.near(after[2][:2], (120, -90), msg=d)
            self.near(after[2][2:], before[2][2:], msg=d)
            for i in (0, 1, 3):
                self.near(after[i], before[i], msg=f"{d} {i}")
            self.near(before[0][:2], (0, 0), msg=d)

    def test_moving_one_shifts_no_placed_one_and_the_page_holds_them_all(self):
        others = {"a": ", (at: (0pt, 0pt))", "b": ", (at: (100pt, 60pt))", "d": ", (at: (-80pt, 200pt), size: (60pt, 90pt))"}
        for c in ("(300pt, 10pt)", "(-900pt, -700pt)", "(20cm, 0.5cm)"):
            svg = self.chart(c=f", (at: {c})", **others)
            places, marks = flow_places(svg), flow_marks(svg)
            self.near(places[0][:2], (0, 0))
            self.near(places[1][:2], (100, 60))
            self.near(places[3], (-80, 200, 60, 90))
            for x, y, w, h in marks["node"].values():
                self.assertTrue(x > 7 and y > 7 and x + w < drawing_width(svg) - 7 and y + h < drawing_height(svg) - 7, c)
        self.near(places[2][:2], (20 * 72 / 2.54, 0.5 * 72 / 2.54))

    def test_a_shape_is_drawn_as_large_as_its_size_and_no_smaller_than_its_text(self):
        for w, h in ((180, 60), (90, 160), (180, 170), (5, 5)):
            for shape in SHAPES:
                svg = tf.compile_svg(f'#flow((("a", "Some words", "{shape}", 1, (at: (0pt, 0pt), size: ({w}pt, {h}pt))),))', "light", True)
                marks = flow_marks(svg)
                (_, _, lw, lh), got = marks["least"][0], marks["node"][0][2:]
                want = (max(w, lw), max(h, lh))
                if shape == "circle":
                    want = (max(want),) * 2
                self.near(got, want, msg=f"{shape} {w} {h}")
                # the page is cut to the outline and has 8pt round it, so its size says how large the outline really is
                self.near((drawing_width(svg), drawing_height(svg)), (want[0] + 16, want[1] + 16), msg=f"{shape} {w} {h}")

    def test_a_size_alone_is_laid_out_like_any_other(self):
        plain, sized = flow_places(self.chart()), flow_places(self.chart(check="true", b=", (size: (200pt, 80pt))"))
        self.near(sized[1][2:], (200, 80))
        self.assertGreater(sized[3][0] - plain[3][0], 100, "the chart makes room for it")
        self.near(flow_places(self.chart(b=", (size: (200pt, 80pt), at: (100pt, 200pt))"))[3], plain[3], msg="and for a placed one it need not")

    def test_an_automatic_box_makes_way_for_a_placed_one(self):
        for d in SIDES:
            home = flow_places(self.chart(d))[1]
            places = flow_places(self.chart(d, c=f", (at: ({home[0]:.0f}pt, {home[1]:.0f}pt))"))
            for i in range(4):
                for j in range(i):
                    (x, y, w, h), (p, q, s, t) = places[i], places[j]
                    self.assertTrue(abs(x - p) >= (w + s) / 2 or abs(y - q) >= (h + t) / 2, f"{d}: {i} on {j}")

    def test_an_arrow_goes_round_a_box_that_is_in_the_way(self):
        # check refuses an arrow through a box: a, b and d in one line, and one arrow from b to d and one from d to a
        for d in SIDES:
            self.chart(d, "true", a=", (at: (0pt, 0pt))", b=", (at: (0pt, 100pt))", c=", (at: (0pt, 200pt))", d=", (at: (0pt, 300pt))")
            self.chart(d, "true", a=", (at: (0pt, 0pt))", b=", (at: (150pt, 0pt))", c=", (at: (300pt, 0pt))", d=", (at: (450pt, 0pt))")

    def test_boxes_on_top_of_each_other_still_draw(self):
        for x in (0, 1, 10, 30, 60):
            marks = flow_marks(self.chart(a=", (at: (0pt, 0pt))", b=f", (at: ({x}pt, 0pt))", c=f", (at: ({x}pt, {x}pt))", d=f", (at: (0pt, {x}pt))"))
            self.assertEqual(sorted(marks["node"]), [0, 1, 2, 3])

    def test_an_arrow_there_and_one_back_are_apart(self):
        source = '#flow((("a", "A", (at: (0pt, 0pt))), ("b", "B", (at: (100pt, 0pt)))), edges: (("a", "b"){}))'
        one, two = (drawing_height(tf.compile_svg(source.format(more), "light")) for more in (",", ', ("b", "a")'))
        self.assertGreater(two, one)

    def test_a_wrong_place_or_size_names_the_node(self):
        for value, want in (("at: (120, 40)", "two lengths"), ("at: 120pt", "two lengths"), ("at: (1pt, 2pt, 3pt)", "two lengths"),
                            ("at: (10%, 4pt)", "two lengths"), ("size: (90pt, auto)", "two lengths"), ('size: "big"', "two lengths"),
                            ("size: (-90pt, 34pt)", "between"), ("size: (90pt, 9999pt)", "between"), ("at: (0pt, 1e9pt)", "between"),
                            ("at: (calc.inf * 1pt, 0pt)", "between")):
            with self.assertRaises(tf.FigureError) as ctx:
                tf.render(f'#flow((("a", "A"), ("box-7", "B", ({value}))))', "light")
            self.assertEqual(ctx.exception.status, 422)
            self.assertIn("box-7", ctx.exception.message, value)
            self.assertIn(want, ctx.exception.message, value)

    def test_other_keys_draw_nothing_and_harm_nothing(self):
        plain = tf.compile_svg('#flow((("a", "A", "db"), ("b", "B", (at: (90pt, 9pt)))))', "light")
        more = tf.compile_svg('#flow((("a", "A", "db", (kind: "database")), ("b", "B", (kind: "person", at: (90pt, 9pt), note: [x]))))', "light")
        self.assertEqual(plain, more)

    def test_a_chart_can_have_no_arrows_and_no_boxes(self):
        self.assertEqual(flow_marks(tf.compile_svg('#flow((("a", "A"), ("b", "B")), edges: none)', "light", True))["edge"], {})
        for edges in ("", ", edges: none"):
            svg = tf.compile_svg(f"#flow((){edges})", "light", True)
            self.assertEqual((flow_marks(svg)["node"], list(flow_marks(svg)["origin"])), ({}, [0]))
            self.assertEqual(drawing_width(svg), drawing_width(tf.compile_svg(f"#flow((){edges})", "light")))


@NEEDS_TYPST
class FlowArrowTest(CacheDir):
    """An edge's points and looks, and the text shape."""
    def pair(self, edges, parts=True, b="(at: (140pt, 90pt))", check="true"):
        return tf.compile_svg(f'#flow(check: {check}, (("a", "Alpha", (at: (0pt, 0pt))), ("b", "Beta", "diamond", {b})), edges: ({edges},))', "light", parts)

    def strokes(self, svg):
        """The arrows' strokes, {k: [its line, then its heads]}: each is as wide as asked for and k + 1 millionths."""
        found = {}
        for path in svg_paths(svg):
            extra = float(path.get("stroke-width") or 0) * 1e6 % 10000
            if round(extra) > 0 and "stroke" in path:
                found.setdefault(round(extra) - 1, []).append(path)
        return found

    def test_a_point_is_on_the_outline_of_every_shape(self):
        for size in ("", ", size: (110pt, 60pt)", ", size: (50pt, 130pt)"):
            for shape in SHAPES:
                svg = tf.compile_svg(f'#flow((("a", "Box", "{shape}", 6, (at: (0pt, 0pt){size})),))', "light", True)
                group = [float(v) for v in re.search(r'<g transform="translate\(([\d.]+) ([\d.]+)\)"><g>', svg).groups()]
                outline = [(p["x"] + group[0] + x, p["y"] + group[1] + y) for p in svg_paths(svg)
                           if p.get("stroke") == tf.themes()["light"]["dia-6"] and "Z" in p["d"] for x, y in along_path(p["d"])]
                marks = flow_marks(svg)
                x, y, w, h = marks["node"][0]
                self.assertEqual(len(marks["points"][0]), 8)
                for name, (px, py) in zip(POINTS, marks["points"][0]):
                    self.assertLess(min(abs(px - u) + abs(py - v) for u, v in outline), 0.25, f"{shape}{size} {name}")
                    self.assertEqual((round((px - x - w / 2) / w, 2) > 0, round((py - y - h / 2) / h, 2) > 0), ("right" in name, "bottom" in name), f"{shape} {name}")

    def test_an_arrow_starts_and_ends_at_its_points_and_follows_the_box(self):
        for b in ("(at: (140pt, 90pt))", "(at: (-60pt, 120pt), size: (120pt, 70pt))"):
            for leave, arrive in (("right", "top"), ("bottom", "left"), ("top", "top"), ("left", "right"), ("bottom-right", "top-left")):
                svg = self.pair(f'("a", "b", "", (from: "{leave}", to: "{arrive}", heads: "none"))', b=b)
                marks, line = flow_marks(svg), self.strokes(svg)[0][0]
                group = [float(v) for v in re.search(r'<g transform="translate\(([\d.]+) ([\d.]+)\)"><g>', svg).groups()]
                xs, ys = zip(*[marks["points"][0][POINTS.index(leave)], marks["points"][1][POINTS.index(arrive)]])
                numbers = [(line["x"] + group[0], line["y"] + group[1])]
                # the line's own box holds both points, and a straight one is no larger than they are apart
                self.assertLessEqual(numbers[0][0], min(xs) + 0.01, (b, leave, arrive))
                self.assertLessEqual(numbers[0][1], min(ys) + 0.01, (b, leave, arrive))

    def test_an_arrow_leaves_away_from_its_box_and_misses_every_box(self):
        # check refuses an arrow through a third box: every pair of points, with a box halfway
        for x, y in ((240, 0), (-10, 200), (-200, -90)):
            for p in POINTS[::2]:
                rows = ", ".join(f'("a", "b", "", (from: "{p}", to: "{q}"))' for q in POINTS[::2])
                tf.compile_svg(f'#flow(check: true, (("a", "A", (at: (0pt, 0pt))), ("b", "B", (at: ({x}pt, {y}pt))), '
                               f'("c", "Between", (at: ({x / 2}pt, {y / 2}pt)))), edges: ({rows}))', "light")

    def test_two_arrows_on_different_points_are_apart(self):
        svg = self.pair('("a", "b", "", (from: "right", to: "left")), ("b", "a", "", (from: "top", to: "top")), ("a", "b", "", (from: "bottom", to: "bottom")), ("a", "b")')
        lines = [s[0]["d"] + s[0].get("transform", "") for s in self.strokes(svg).values()]
        self.assertEqual((len(lines), len(set(lines))), (4, 4))

    def test_how_an_arrow_looks(self):
        palette = tf.themes()["light"]
        svg = self.pair('("a", "b", "x", (colour: 3, line: "dotted", width: 1.5pt)), ("a", "b", "", (from: "top", to: "top", line: "dashed")), ("a", "b", "", (from: "bottom", to: "bottom"))')
        first, second, third = (self.strokes(svg)[k][0] for k in range(3))
        self.assertEqual((first["stroke"], round(float(first["stroke-width"]), 3)), (palette["dia-3"], 1.5))
        self.assertEqual([("stroke-dasharray" in p) for p in (first, second, third)], [True, True, False])
        self.assertNotEqual(first["stroke-dasharray"], second["stroke-dasharray"])
        self.assertEqual((second["stroke"], round(float(second["stroke-width"]), 3)), (palette["ink-soft"], 0.9))
        count = {heads: len(self.strokes(self.pair(f'("a", "b", "", (heads: "{heads}"))'))[0]) for heads in ("none", "end", "start", "both")}
        self.assertEqual((count["none"], count["end"] == count["start"], count["both"] - 1), (1, True, 2 * (count["end"] - 1)))

    def test_the_flags_and_the_keys_mean_the_same(self):
        for flag, key in (('"dashed"', 'line: "dashed"'), ('"plain"', 'heads: "none"'), ('"both"', 'heads: "both"')):
            source = '#flow((("a", "A"), ("b", "B")), edges: (("a", "b", "x", {}),))'
            self.assertEqual(tf.compile_svg(source.format(flag), "light"), tf.compile_svg(source.format(f"({key})"), "light"))
        plain = '#flow((("a", "A"), ("b", "B")), edges: (("a", "b", "x"{}),))'
        self.assertEqual(tf.compile_svg(plain.format(""), "light"),
                         tf.compile_svg(plain.format(', (from: "auto", to: "auto", heads: "end", line: "solid", width: 0.9pt, meaning: "later")'), "light"))

    def test_a_wrong_value_names_the_arrow(self):
        for value, want in (('from: "middle"', "from is one of"), ("to: 3", "to is one of"), ('heads: "all"', "heads is one of"), ('line: "wavy"', "line is one of"),
                            ("colour: red", "colour is a number"), ("width: 2", "width is a length"), ("width: 99pt", "between"), ("width: -1pt", "between")):
            with self.assertRaises(tf.FigureError) as ctx:
                tf.render(f'#flow((("a", "A"), ("b-9", "B")), edges: (("a", "b-9", "x", ({value})),))', "light")
            self.assertIn("b-9", ctx.exception.message, value)
            self.assertIn(want, ctx.exception.message, value)

    def test_text_has_no_box_wraps_at_its_width_and_leaves_the_chart_alone(self):
        chart = '#flow((("a", "Alpha"), ("b", "Beta"){}))'
        plain = tf.compile_svg(chart.format(""), "light", True)
        words = ', ("t", "Several words that go on for a while", "text"{})'
        noted = tf.compile_svg(chart.format(words.format(", (at: (40pt, 90pt))")), "light", True)
        for i in (0, 1):
            for got, want in zip(flow_places(noted)[i], flow_places(plain)[i]):
                self.assertAlmostEqual(got, want, places=3)
        self.assertEqual(list(flow_marks(noted)["edge"]), [0], "it is not in the chain")
        visible = lambda svg: sum(1 for p in svg_paths(svg) if p.get("stroke") not in (None, "#00000000"))
        self.assertEqual(visible(noted), visible(plain))
        wide = flow_marks(noted)["node"][2]
        for given in (90, 60):
            svg = tf.compile_svg(chart.format(words.format(f", (at: (40pt, 90pt), size: ({given}pt, 10pt))")), "light", True)
            _, _, w, h = flow_marks(svg)["node"][2]
            self.assertAlmostEqual(w, given, delta=0.02)
            self.assertGreater(h, wide[3] + 8)
        _, _, w, _ = flow_marks(tf.compile_svg(chart.format(words.format(", (size: (2pt, 2pt))")), "light", True))["node"][2]
        self.assertTrue(20 < w < 60, "the longest word is not cut")

    def test_an_arrow_can_run_to_text(self):
        svg = tf.compile_svg('#flow((("a", "Alpha"), ("t", "words", "text", 6, (at: (20pt, 70pt)))), edges: (("t", "a", "", (from: "top", to: "bottom")),))', "light", True)
        self.assertEqual(list(flow_marks(svg)["edge"]), [0])
        self.assertIn(tf.themes()["light"]["dia-6"], svg)


@NEEDS_TYPST
class FlowPartsTest(CacheDir):
    """The marks a drawing carries when it is asked for with parts."""
    def test_every_box_label_and_arrow_is_marked_once_in_every_direction(self):
        for d in SIDES:
            marks = flow_marks(tf.compile_svg(f'#flow(dir: "{d}", {REPORTED})', "light", True))
            self.assertEqual(sorted(marks["node"]), list(range(6)), d)
            self.assertEqual(sorted(marks["least"]), list(range(6)), d)
            self.assertEqual(sorted(marks["edge"]), list(range(5)), d)
            self.assertEqual({i: len(p) for i, p in marks["points"].items()}, {i: 8 for i in range(6)}, d)
            self.assertEqual(sorted(marks["label"]), [0, 2, 4], d)
            self.assertEqual((sorted(marks["words"]), sorted(marks["word"])), (list(range(6)), [0, 2, 4]), d)

    def test_a_mark_is_where_its_box_is_drawn(self):
        svg = tf.compile_svg('#flow((("a", "A", 1), ("b", "Bee", 2), ("c", "Sea", 6, (at: (50pt, 70pt), size: (80pt, 30pt)))))', "light", True)
        palette, marks = tf.themes()["light"], flow_marks(svg)["node"]
        for i, colour in enumerate((1, 2, 6)):
            # the one path drawn in the node's colour, a rectangle: its marks' left, top and width
            box = next(p for p in svg_paths(svg) if p.get("stroke") == palette[f"dia-{colour}"])
            group = re.search(r'<g transform="translate\(([\d.]+) ([\d.]+)\)"><g>', svg)
            self.assertAlmostEqual(box["x"] + float(group.group(1)), marks[i][0], delta=0.01)
            self.assertAlmostEqual(box["y"] + float(group.group(2)), marks[i][1], delta=0.01)

    def test_the_drawing_is_the_same_but_for_the_marks(self):
        def drawn(svg):      # (all but the arrows, how many strokes the arrows have)
            svg = re.sub(r'<path fill="none" stroke="#00000000"[^>]*></path>', "", svg)
            svg, arrows = re.subn(r'<path [^>]*stroke-width="0\.9\d*"[^>]*></path>', "<arrow>", svg)
            while re.search(r"<g[^>]*></g>", svg):
                svg = re.sub(r"<g[^>]*></g>", "", svg)
            return svg, arrows
        for case in json.loads((REPO / "tests" / "flow_automatic.json").read_text()):
            plain, marked = (drawn(tf.compile_svg(case["source"], case["theme"], parts)) for parts in (False, True))
            self.assertTrue(plain == marked, case["name"])

    def test_a_drawing_not_asked_for_with_parts_has_none_and_is_kept_apart(self):
        source = '#flow((("a", "One"), ("b", "Two")))'
        plain, _ = tf.render(source, "light")
        marked, cached = tf.render(source, "light", True)
        self.assertFalse(cached)
        self.assertEqual(flow_marks(plain), {"node": {}, "least": {}, "label": {}, "origin": {}, "points": {}, "edge": {}, "words": [], "word": []})
        self.assertEqual(len(flow_marks(marked)["node"]), 2)
        self.assertEqual((tf.render(source, "light"), tf.render(source, "light", True)), ((plain, True), (marked, True)))

    def test_the_cleaner_has_nothing_new_to_let_through(self):
        marked = tf.compile_svg(f"#flow({REPORTED})", "light", True)
        self.assertEqual(tf.sanitize_svg(marked), marked)
        self.assertEqual(tf.SANITIZER, "1")


if __name__ == "__main__":
    unittest.main()
