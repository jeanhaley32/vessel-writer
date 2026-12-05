"""The page's stylesheet and wording, read as text: no browser needed.

    .venv/bin/python -m unittest discover -s tests -p 'test_static_theme.py'
"""
import re
import shutil
import subprocess
import unittest
from pathlib import Path

STATIC = Path(__file__).resolve().parent.parent / "static"


def read(name):
    return (STATIC / name).read_text()


def theme_blocks(css):
    """Every block that sets a palette: the default, the system dark one, and each [data-theme]."""
    blocks = {}
    for selector, body in re.findall(r"(:root(?::not\(\[data-theme\]\)|\[data-theme=\"[a-z]+\"\])?)\s*\{([^}]*)\}", css):
        blocks.setdefault(selector, "")
        blocks[selector] += body
    return blocks


SEMANTIC = ("--panel", "--line", "--ok", "--warn", "--bad", "--agent", "--mark", "--mark-line")
THEMES = ("sepia", "dark", "night", "rose")     # plus Light (the default block) and the system block


class ThemeTest(unittest.TestCase):
    def palettes(self):
        blocks = theme_blocks(read("tokens.css"))
        return {s: b for s, b in blocks.items() if "--paper" in b}

    def test_five_themes_and_the_system_block(self):
        selectors = set(self.palettes())
        self.assertEqual(selectors, {":root", ":root:not([data-theme])"} | {f':root[data-theme="{t}"]' for t in THEMES})

    def test_every_theme_defines_the_comment_panel_and_semantic_colours(self):
        for selector, body in self.palettes().items():
            for var in SEMANTIC:
                self.assertRegex(body, rf"{var}\s*:", f"{selector} does not define {var}")

    def test_the_scale_is_defined_once(self):
        root = theme_blocks(read("tokens.css"))[":root"]
        for var in ("--fs-1", "--fs-6", "--s-1", "--s-6", "--r"):
            self.assertRegex(root, rf"{var}\s*:")

    def test_the_palettes_live_only_in_tokens_css(self):
        self.assertNotIn("--paper:", read("style.css"))
        for gone in ("nord", "gruvbox", "forest", "solarized"):
            for name in ("tokens.css", "style.css", "lessons.css", "index.html"):
                self.assertNotIn(f'"{gone}"', read(name), name)

    def test_tokens_load_before_the_stylesheet_on_every_page_that_uses_it(self):
        for name in ("index.html", "lessons.html", "launcher.html", "board-render.html"):
            page = read(name)
            self.assertLess(page.index("static/tokens.css"), page.index("static/style.css"), name)

    def test_the_lessons_page_carries_the_shared_bar_links_and_the_m7_files(self):
        page = read("lessons.html")
        for needle in ('class="views"', 'id="wren-nav-documents"', 'id="wren-nav-tools"', "static/wren/m7-tools-lessons.css", "static/wren/m7-tools-lessons.js"):
            self.assertIn(needle, page)
        self.assertIn('id="wren-nav-tools" hidden', page)       # shown only when the list can be read
        for old in ('id="type-btn"', 'id="history-btn"', 'id="ooc-toggle"', 'id="commons-toggle"', 'id="phone-toggle"', 'id="editor-link"'):
            self.assertIn(old, page)

    def test_the_theme_menu_offers_the_five_and_the_system_setting(self):
        menu = re.search(r'<div class="choice-group" data-kind="theme">(.*?)</div>', read("index.html"), re.S).group(1)
        self.assertEqual(re.findall(r'data-value="(\w+)"', menu), ["system", "light", "sepia", "dark", "night", "rose"])
        self.assertIn("Match the system", menu)

    def test_the_icon_sprite_resolves_every_reference(self):
        page = read("index.html")
        defined = set(re.findall(r'<symbol id="(i-[a-z]+)"', page))
        self.assertGreaterEqual(len(defined), 16)
        self.assertLessEqual(set(re.findall(r'<use href="#(i-[a-z]+)"', page)), defined)

    def test_the_names_the_guest_and_student_copies_hide_are_still_there(self):
        page = read("index.html")
        for needle in ('id="rail"', 'id="board-btn"', 'id="board-pane"', 'id="lesson-btn"', "board-clear", "board-delete"):
            self.assertIn(needle, page)


@unittest.skipUnless(shutil.which("node"), "needs node")
class StoredThemeTest(unittest.TestCase):
    def stored(self, value):
        script = (
            "const store = {}; globalThis.localStorage = { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = v; } };"
            + (f"store.vw_theme = {value!r};" if value is not None else "")
            + f"import({str(STATIC / 'theme.js')!r}).then(m => console.log(m.storedTheme() + ' ' + store.vw_theme));"
        )
        out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True).stdout.split()
        return out[0], (out[1] if len(out) > 1 else None)

    def test_kept_themes_pass_through(self):
        for t in ("system", "light", "sepia", "dark", "night", "rose"):
            self.assertEqual(self.stored(t), (t, t))

    def test_nothing_stored_is_the_system_setting(self):
        self.assertEqual(self.stored(None), ("system", "undefined"))

    def test_a_cut_theme_becomes_dark_or_light_and_is_saved_that_way(self):
        for old, new in (("nord", "dark"), ("gruvbox", "dark"), ("forest", "dark"), ("solarized", "light")):
            self.assertEqual(self.stored(old), (new, new))

    def test_an_unknown_value_is_the_system_setting(self):
        self.assertEqual(self.stored("plaid")[0], "system")


class WordingTest(unittest.TestCase):
    def test_status_wording(self):
        app = read("app.js")
        self.assertIn('setStatus("Name this document to save it")', app)
        self.assertIn('setStatus("Not saved: the document is empty")', app)
        self.assertNotIn("needs a path", app)
        self.assertNotIn("save held (blank)", app)

    def test_a_comment_is_resolved_not_dismissed(self):
        for name in ("app.js", "comments.js"):
            src = read(name)
            self.assertIn('dismiss.textContent = "Resolve"', src, name)
            self.assertNotIn('"Dismiss"', src, name)

    def test_the_reading_view_is_called_preview(self):
        page = read("index.html")
        self.assertIn('title="Preview (', page)
        self.assertIn("Preview ↔ edit", page)
        self.assertNotIn("Reading view", page)

    def test_the_shortcuts_sheet_lists_comment_on_selection(self):
        sheet = re.search(r'<dl class="shortcuts">(.*?)</dl>', read("index.html"), re.S).group(1)
        self.assertRegex(sheet, r"Comment on selected text</dt><dd><kbd>⌘</kbd><kbd>⌥</kbd><kbd>M</kbd>")


class DocListTest(unittest.TestCase):
    """The Wren document list reaches app.js only through window.vesselWriter, and its banner keys on app.js's status words."""
    def test_app_exposes_what_the_row_menu_calls(self):
        app, m3 = read("app.js"), read("wren/m3-doclist.js")
        for name in sorted(set(re.findall(r"writer\.(renameNode|newIn|movePath|deletePath)\(", m3))):
            self.assertRegex(app, rf"\b{name}\b", name)

    def test_the_failure_banner_follows_the_save_status_words(self):
        app, m3 = read("app.js"), read("wren/m3-doclist.js")
        self.assertIn('setStatus("save failed")', app)
        self.assertIn("save failed", m3)
        for word in ("saved", "opened", "restored"):
            self.assertIn(word, m3)

    def test_the_stub_is_loaded_by_the_wren_page(self):
        self.assertIn("static/wren/m3-doclist.js", read("wren.html"))

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m3-doclist.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
