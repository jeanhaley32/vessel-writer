"""The page's stylesheet and wording, read as text: no browser needed.

    .venv/bin/python -m unittest discover -s tests -p 'test_static_theme.py'
"""
import re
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


class ThemeTest(unittest.TestCase):
    def test_every_theme_defines_the_comment_panel_colours(self):
        blocks = theme_blocks(read("style.css"))
        palettes = {s: b for s, b in blocks.items() if "--paper" in b}
        self.assertGreaterEqual(len(palettes), 3)
        for selector, body in palettes.items():
            for var in ("--panel", "--line"):
                self.assertRegex(body, rf"{var}\s*:", f"{selector} does not define {var}")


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


if __name__ == "__main__":
    unittest.main()
