"""The page's stylesheet and wording, read as text: no browser needed.

    .venv/bin/python -m unittest discover -s tests -p 'test_static_theme.py'
"""
import json
import re
import shutil
import subprocess
import sys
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
THEMES = ("sepia", "dark", "night", "rose", "green", "amber", "wordperfect", "turbo", "mac", "norton")     # plus Light (the default block) and the system block


class ThemeTest(unittest.TestCase):
    def palettes(self):
        blocks = theme_blocks(read("tokens.css"))
        return {s: b for s, b in blocks.items() if "--paper" in b}

    def test_every_theme_and_the_system_block(self):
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

    def test_the_theme_menu_offers_every_theme_and_the_system_setting(self):
        menu = re.search(r'<div class="choice-group" data-kind="theme">(.*?)</div>', read("index.html"), re.S).group(1)
        self.assertEqual(re.findall(r'data-value="(\w+)"', menu), ["system", "light", "sepia", "dark", "night", "rose", "green", "amber", "wordperfect", "turbo", "mac", "norton"])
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
        for t in ("system", "light", "sepia", "dark", "night", "rose", "green", "amber", "wordperfect", "turbo", "mac", "norton"):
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
        for name in sorted(set(re.findall(r"writer\.(renameNode|newIn|movePath|deletePath|download)\(", m3))):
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


class DockTest(unittest.TestCase):
    """The Wren side dock: the Tickets and Terminal switches open panels beside the page, read as text."""
    def test_the_page_loads_the_dock_files(self):
        page = read("wren.html")
        self.assertIn("static/wren/m8-dock.css", page)
        self.assertIn("static/wren/m8-dock.js", page)

    def test_terminal_is_not_a_top_bar_view_but_its_hooks_stay(self):
        page = read("wren.html")
        views = re.search(r'<nav class="views".*?</nav>', page, re.S).group(0)
        self.assertNotIn('data-view="terminal"', views)
        for kept in ('id="wren-view-terminal"', 'id="wren-view-board"'):      # app.py hides these by id for a school copy
            self.assertIn(kept, views)
        self.assertRegex(views, r'id="wren-view-terminal"[^>]*\bhidden\b')
        self.assertIn('id="wren-panel-terminal"', page)
        self.assertLess(views.index("wren-view-tickets"), views.index("wren-view-board"))

    def test_panel_states_use_the_wren_keys_and_the_name_is_not_hard_coded(self):
        js = read("wren/m8-dock.js")
        self.assertEqual(set(re.findall(r'"(vw_[a-z_]+)"', js)), {"vw_wren_tickets", "vw_wren_terminal", "vw_wren_terminal_wide"})
        self.assertIn("window.vesselConfig", js)
        self.assertNotRegex(re.sub(r"//.*", "", js), r"\bWren\b")

    def test_the_terminal_frame_is_removed_when_the_panel_is_off(self):
        js = read("wren/m8-dock.js")
        self.assertIn('target.textContent = ""', js)
        self.assertIn('TERMINAL_URL = "term/"', js)

    def test_the_dock_has_the_phone_rules_of_the_chat_panel(self):
        css = read("wren/m8-dock.css")
        self.assertIn("@media (max-width: 760px)", css)
        self.assertNotIn("dock-opener", css + read("wren/m8-dock.js"))       # the tab bar of m11-phone replaces the two pills

    def test_on_a_phone_a_panel_is_shown_only_while_its_sheet_is_up(self):
        js, chat = read("wren/m8-dock.js"), read("wren/m5-chat.js")
        self.assertIn("phone.matches ? body.dataset.sheet === name : on[name]", js)
        self.assertIn('body.dataset.sheet === "chat"', chat)
        self.assertIn("const open = shown(\"terminal\")", js)               # the terminal frame follows shown(), as on a desktop

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m8-dock.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

@unittest.skipUnless(shutil.which("node"), "needs node")
class GotoChatTest(unittest.TestCase):
    """m10: the Ctrl K field and the chat's times, unread marks and receipt lines. The matching and time rules run under node; the rest is read as text."""
    def run_node(self, expression):
        script = f"const m = require({str(STATIC / 'wren/m10-goto-chat.js')!r}); console.log(JSON.stringify({expression}));"
        return json.loads(subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True).stdout)

    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m10-goto-chat.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_the_wren_page_loads_it_and_the_old_page_does_not(self):
        page = read("wren.html")
        self.assertIn('href="static/wren/m10-goto-chat.css?v=', page)
        self.assertLess(page.index("static/panel.js"), page.index("static/wren/m10-goto-chat.js"))
        self.assertNotIn("m10-goto-chat", read("index.html"))

    def test_the_assistant_is_never_named_in_the_code(self):
        for name in ("wren/m10-goto-chat.js", "wren/m10-goto-chat.css"):
            code = re.sub(r"/\*.*?\*/|^\s*//.*$", "", read(name), flags=re.S | re.M)
            self.assertNotIn("Wren", code, name)

    def test_documents_match_title_and_path_with_title_first(self):
        docs = [{"path": "notes/budget.md", "title": "budget.md", "updated_at": 1},
                {"path": "budget/plan.md", "title": "Plan", "updated_at": 3},
                {"path": "misc/old budget notes.md", "title": "Old notes", "updated_at": 2},
                {"path": "misc/other.md", "title": "Other", "updated_at": 4}]
        found = self.run_node(f"m.findDocuments({json.dumps(docs)}, 'budget').map(d => d.path)")
        self.assertEqual(found, ["notes/budget.md", "budget/plan.md", "misc/old budget notes.md"])
        self.assertEqual(self.run_node(f"m.findDocuments({json.dumps(docs)}, 'MISC other').map(d => d.path)"), ["misc/other.md"])
        self.assertEqual(self.run_node(f"m.findDocuments({json.dumps(docs)}, 'zzz')"), [])

    def test_no_query_lists_the_most_recent_few(self):
        docs = [{"path": f"d{i}.md", "title": f"d{i}", "updated_at": i} for i in range(10)]
        found = self.run_node(f"m.findDocuments({json.dumps(docs)}, '  ').map(d => d.path)")
        self.assertEqual(found, ["d9.md", "d8.md", "d7.md", "d6.md", "d5.md"])

    def test_tickets_match_id_and_title_and_closed_ones_come_last(self):
        tickets = [{"id": "FY-140", "title": "Cost section", "status": "closed", "updated_at": "2026-12-04T10:00:00Z"},
                   {"id": "FY-14", "title": "Pick a 1994 count", "status": "blocked", "updated_at": "2026-12-01T10:00:00Z"},
                   {"id": "FY-2", "title": "Fy-14 follow up", "status": "open", "updated_at": "2026-12-03T10:00:00Z"}]
        found = self.run_node(f"m.findTickets({json.dumps(tickets)}, 'fy-14').map(t => t.id)")
        self.assertEqual(found, ["FY-14", "FY-140", "FY-2"])      # exact id, then id prefix, then title prefix
        same_rank = self.run_node(f"m.findTickets({json.dumps(tickets)}, 'fy').map(t => t.id)")
        self.assertEqual(same_rank, ["FY-2", "FY-14", "FY-140"])  # equal matches: open before closed, newest first
        self.assertEqual(self.run_node(f"m.findTickets({json.dumps(tickets)}, 'count').map(t => t.id)"), ["FY-14"])
        recent = self.run_node(f"m.findTickets({json.dumps(tickets)}, '').map(t => t.id)")
        self.assertEqual(recent, ["FY-2", "FY-14"])

    def test_a_message_without_a_time_shows_none(self):
        for value in ("undefined", "null", "NaN", "0", "'x'"):
            self.assertEqual(self.run_node(f"m.clock({value})"), "")

    def test_a_message_from_today_shows_hours_and_minutes_and_an_earlier_day_says_so(self):
        today = self.run_node("m.clock(new Date(2026, 11, 5, 14, 8).getTime(), new Date(2026, 11, 5, 20, 0).getTime())")
        self.assertEqual(today, "14:08")
        earlier = self.run_node("m.clock(new Date(2026, 11, 3, 9, 5).getTime(), new Date(2026, 11, 5, 20, 0).getTime())")
        self.assertTrue(earlier.endswith(", 09:05"), earlier)

    def test_receipts_are_told_apart_by_their_opening_words(self):
        self.assertTrue(self.run_node("m.isReceipt('✓ handled: reminder 7')"))
        self.assertTrue(self.run_node("m.isReceipt('  ✓ handled: x')"))
        self.assertFalse(self.run_node("m.isReceipt('I handled: it')"))
        self.assertFalse(self.run_node("m.isReceipt('Done. ✓ handled: x')"))

    def test_panel_keeps_a_time_with_each_message_and_the_old_layout_reads_none_of_it(self):
        panel = read("panel.js")
        self.assertIn("dataset.t = when", panel)
        self.assertIn("t: when", panel)
        self.assertIn("appendMsg(m.role, m.text, m.quote, true, m.t)", panel)
        self.assertNotIn("dataset.t", read("panel.css") + read("rail.js") + read("app.js"))

    def test_the_chat_switches_get_the_unread_mark_and_receipts_are_not_dropped(self):
        js, css = read("wren/m10-goto-chat.js"), read("wren/m10-goto-chat.css")
        self.assertIn('[data-panel=chat]', js)
        self.assertIn("#wren-chat-pill", js)
        self.assertIn(".msg.receipt", css)
        self.assertNotIn(".remove()", js)       # a receipt is restyled, never removed
class PhoneTest(unittest.TestCase):
    """The phone layout (max-width 760px) lives in wren/m11-phone.js and .css, loaded after every other milestone."""
    def test_the_wren_page_loads_the_script_and_the_style_last(self):
        page = read("wren.html")
        self.assertIn('href="static/wren/m11-phone.css?v=', page)
        self.assertIn('src="static/wren/m11-phone.js?v=', page)
        self.assertGreater(page.index("m11-phone.css"), page.index("m9-docbar.css"))
        self.assertGreater(page.index("m11-phone.js"), page.index("m9-docbar.js"))
        self.assertNotIn("m11-phone", read("index.html"))

    def test_the_keyboard_resizes_the_page_so_the_composer_is_not_left_behind_the_tab_bar(self):
        self.assertIn("interactive-widget=resizes-content", read("wren.html"))
        css, js = read("wren/m11-phone.css"), read("wren/m11-phone.js")
        self.assertIn("body.kb-open #wren-tabbar { display: none; }", css)
        self.assertIn("visualViewport", js)

    def test_four_tabs_and_the_terminal_one_can_be_hidden_by_id(self):
        page = read("wren.html")
        bar = re.search(r'<nav id="wren-tabbar".*?</nav>', page, re.S).group(0)
        self.assertEqual(re.findall(r'data-tab="(\w+)"', bar), ["documents", "tickets", "chat", "terminal"])
        for tab in ("documents", "tickets", "chat", "terminal"):
            self.assertIn(f'id="wren-tab-{tab}"', bar)
        self.assertIn("{{assistant}}", bar)                                      # the chat tab carries the assistant's name
        self.assertNotRegex(bar, r"\bWren\b")
        self.assertNotIn("data-panel", bar)                                      # the dock's and chat's desktop switches would take the clicks

    def test_the_script_does_not_name_the_assistant_and_reads_the_unread_mark_m10_keeps(self):
        js = read("wren/m11-phone.js")
        self.assertNotRegex("\n".join(re.sub(r"//.*", "", line) for line in js.splitlines()), r"\bWren\b")
        self.assertIn(".chat-head.alert", js)
        self.assertIn('window.vesselDock?.allowed("terminal")', js)              # a school copy has no terminal, so no tab for it

    def test_the_tab_bar_is_a_phone_thing_with_the_safe_area_and_no_pills(self):
        css = read("wren/m11-phone.css")
        phone = css[css.index("@media (max-width: 760px)"):]
        self.assertIn("#wren-tabbar, #wren-scrim { display: none; }", css[:css.index("@media")])
        self.assertIn("env(safe-area-inset-bottom", phone)
        self.assertIn("#wren-chat-pill { display: none !important; }", phone)
        self.assertIn("#wren-tabbar { position: fixed;", phone)

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m11-phone.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class ResponsiveTest(unittest.TestCase):
    """The page bar, the narrow layouts and the phone's drawer and sheets, read as text: the widths come from the pinned design."""
    WREN_FILES = sorted(p.name for p in (STATIC / "wren").iterdir() if p.suffix in (".css", ".js"))

    def test_every_wren_breakpoint_is_the_designs_760(self):
        for name in self.WREN_FILES:
            if name.startswith("m4-margin"):
                continue                      # the comment column is its own branch's
            text = read("wren/" + name)
            self.assertNotRegex(text, r"max-width:\s*640px|min-width:\s*641px", name)
        for name in ("m5-chat.js", "m8-dock.js", "m10-goto-chat.js", "m11-phone.js"):
            self.assertIn('matchMedia("(max-width: 760px)")', read("wren/" + name), name)

    def test_the_old_page_keeps_its_own_640(self):
        self.assertIn('matchMedia("(max-width: 640px)")', read("app.js"))
        self.assertNotIn("wren", read("index.html").split("</head>")[0].lower().replace("vessel-writer", ""))

    def test_the_page_bar_answers_to_the_width_of_the_page_column(self):
        css = read("wren/wren.css")
        self.assertRegex(css, r"#main \{[^}]*container: editor / inline-size")
        self.assertIn("@container editor (max-width: 880px) { #bar .lbl { display: none; } }", css)
        wrapped = css[css.index("@container editor (max-width: 600px)"):css.index("/* below this the page is one column")]
        self.assertIn(".wren #bar .crumb { flex-basis: 100%; }", wrapped)
        bar = re.search(r"\.wren #bar \{([^}]*)\}", css).group(1)
        self.assertIn("flex-wrap: wrap", bar)
        self.assertIn("padding: 0 var(--s-3) 0 var(--s-5)", bar)          # 24px on the left, as drawn
        self.assertIn("font-size: var(--fs-2)", re.search(r"\.wren #bar \.crumb \{([^}]*)\}", css).group(1))
        self.assertIn("min-width: 8rem", re.search(r"\.wren #bar \.crumb \{([^}]*)\}", css).group(1))   # the title always keeps room
        self.assertIn("top: var(--bar-h, 44px)", css)                      # the History list hangs from the foot of a taller bar
        self.assertIn("--bar-h", read("wren/m11-phone.js"))

    def test_only_the_phone_bar_has_the_menu_button(self):
        css = read("wren/wren.css")
        self.assertIn(".wren #bar > #toggle-side { display: none; }", css)
        phone = css[css.index("@media (max-width: 760px)"):]
        self.assertIn(".wren #bar > #toggle-side { display: inline-flex; }", phone)

    def test_full_screen_keeps_only_the_title_the_mode_the_comments_history_and_leave(self):
        page, css = read("wren.html"), read("wren/wren.css")
        self.assertIn('class="sep panels-sep hide-phone"', page)
        self.assertRegex(css, r"\.wren\.writer-full #bar \.panels, \.wren\.writer-full #bar \.panels-sep, \.wren\.writer-full #bar > #toggle-side \{ display: none; \}")

    def test_the_status_bar_drops_its_read_outs_below_1100_and_never_its_focus_switch(self):
        css, wren = read("wren/m9-docbar.css"), read("wren/wren.css")
        self.assertIn("@media (max-width: 1100px) { .wren .m9-wide { display: none !important; } }", css)
        self.assertIn(".wren .statusbar > * { flex: none; }", wren)
        self.assertIn(".wren .statusbar > #listen-slot { flex: 0 1 auto; min-width: 0; }", wren)

    def test_a_tablet_keeps_a_readable_page_beside_the_dock(self):
        wren, dock = read("wren/wren.css"), read("wren/m8-dock.css")
        self.assertIn("@media (max-width: 900px) {\n  .wren .app { --w-docs: 176px; --w-right: 264px; }", wren)
        self.assertIn("max-width: min(60vw, max(240px, calc(100vw - var(--w-docs) - 340px)))", dock)
        self.assertIn("@container editor (max-width: 760px) {\n  .wren.mode-board #wren-stage { display: block; overflow-y: auto;", wren)   # the board goes under the page

    def test_the_goto_field_ends_its_placeholder_with_an_ellipsis(self):
        self.assertIn("text-overflow: ellipsis", re.search(r"\.wren-goto input \{([^}]*)\}", read("wren/m10-goto-chat.css")).group(1))

    def test_the_drawer_has_a_scrim_and_a_header_and_the_menu_button_follows_the_phone_width(self):
        page, css, js = read("wren.html"), read("wren/m11-phone.css"), read("wren/m11-phone.js")
        self.assertIn('<div class="drawer-head"><b>Writer</b><button type="button" id="wren-drawer-close">Close</button></div>', page)
        self.assertIn('id="wren-scrim"', page)
        self.assertRegex(css[:css.index("@media")], r"#wren-tabbar, #wren-scrim \{ display: none; \}")
        phone = css[css.index("@media (max-width: 760px)"):]
        self.assertIn(".wren.side-open #wren-scrim, .wren[data-sheet] #wren-scrim { display: block; }", phone)
        self.assertIn("#wren-scrim { position: fixed; inset: 0;", phone)
        self.assertIn('e.target.closest("#toggle-side")', js)               # app.js would toggle zen between 641 and 760px
        self.assertIn("stopImmediatePropagation", js)
        self.assertIn('$("#wren-scrim")', js)

    def test_a_sheet_has_rounded_corners_a_shadow_and_a_title_row_with_close(self):
        css = read("wren/m11-phone.css")
        self.assertRegex(css, r"\.wren\[data-sheet\] \.right \{[^}]*border-radius: var\(--r\) var\(--r\) 0 0;[^}]*box-shadow: 0 -12px 40px var\(--shadow\)")
        self.assertIn('content: "Chat with " var(--wren-ai', css)
        self.assertIn("body.wren.mode-chat #wren-chat #chat-panel .chat-head .wren-min { display: none; }", css)
        self.assertIn("body.wren.mode-chat #wren-chat #chat-panel .chat-head .wren-close { display: inline-flex;", css)
        self.assertIn("min-height: 40px; min-width: 40px", css)             # the bar's buttons, the list's Folder and Doc, and the row's menu
        chat = read("wren/m5-chat.js")
        self.assertIn("min.onclick = close.onclick =", chat)                 # Close in the Chat view goes back to the document too

    def test_the_tickets_sheet_keeps_its_buttons_under_the_list(self):
        css = read("wren/m8-dock.css")
        phone = css[css.index("@media (max-width: 760px)"):]
        self.assertIn(".wren #wren-tickets > .dk-sec { flex: none;", phone)
        self.assertIn(".wren #wren-tickets .dk-list { flex: none; }", phone)

    def test_the_tickets_view_is_one_card_per_ticket_on_a_phone(self):
        css = read("wren/m6-board-tickets.css")
        phone = css[css.rindex("@media (max-width: 760px)"):]
        for rule in (".wren .tk-table thead { display: none; }", ".wren .tk-row { display: grid;", ".wren .tk-row .col-title { grid-area: title;"):
            self.assertIn(rule, phone)

    def test_the_lessons_bar_wraps_instead_of_running_off_the_edge_and_only_with_the_wren_class(self):
        css = read("wren/m7-tools-lessons.css")
        lessons = css[css.index("/* Lessons page"):]
        self.assertIn("flex-wrap: wrap", lessons)
        for selectors in re.findall(r"^([^{}@/\n][^{}]*)\{", lessons, re.M):
            for sel in selectors.split(","):
                self.assertTrue(sel.strip().startswith("body.lessons"), sel)
        self.assertNotIn("overflow-x: auto", lessons)


class DocBarTest(unittest.TestCase):
    """The Wren document bar, status bar, Focus and list read-outs live in wren/m9-docbar.js and key on the legacy controls."""
    def test_the_wren_page_loads_the_script_and_the_style(self):
        page = read("wren.html")
        self.assertIn("static/wren/m9-docbar.js", page)
        self.assertIn("static/wren/m9-docbar.css", page)

    def test_the_controls_it_drives_exist_and_app_exposes_what_it_reads(self):
        page, js, app = read("wren.html"), read("wren/m9-docbar.js"), read("app.js")
        for control in re.findall(r'\$\("#([\w-]+)"\)', js) + ["view-btn", "comments-btn", "wren-savebtn", "wren-save", "tree", "bar"]:
            self.assertIn(f'id="{control}"', page, control)
        self.assertRegex(app, r"window\.vesselWriter = \{[^}]*\bgetContent\b")

    def test_the_assistants_name_is_never_written_into_the_script_or_the_listening_label(self):
        code = "\n".join(re.sub(r"//.*", "", line) for line in read("wren/m9-docbar.js").splitlines())
        self.assertNotRegex(code, r"Wren")
        self.assertNotIn("Wren sees", read("wren/wren.css"))
        self.assertIn("var(--assistant-name", read("wren/wren.css"))

    def test_the_old_page_is_untouched_by_it(self):
        self.assertNotIn("m9-docbar", read("index.html"))

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m9-docbar.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_dates_read_as_time_yesterday_weekday_then_day_and_month(self):
        probe = """
const vm = require("vm"), fs = require("fs");
const ctx = vm.createContext({ document: { readyState: "loading", addEventListener() {} }, window: {} });
vm.runInContext(fs.readFileSync(process.argv[1], "utf8"), ctx);
const now = new Date(2026, 11, 5, 15, 30);
const at = (y, m, d, h = 9, min = 5) => new Date(y, m, d, h, min).getTime() / 1000;
console.log(JSON.stringify([
  vm.runInContext("m9ShortDate", ctx)(at(2026, 11, 5, 14, 21), now),
  vm.runInContext("m9ShortDate", ctx)(at(2026, 11, 4, 23, 59), now),
  vm.runInContext("m9ShortDate", ctx)(at(2026, 11, 2), now),
  vm.runInContext("m9ShortDate", ctx)(at(2026, 10, 12), now),
  vm.runInContext("m9ShortDate", ctx)(at(2025, 10, 3), now),
]));
"""
        r = subprocess.run(["node", "-e", probe, str(STATIC / "wren/m9-docbar.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), ["14:21", "Yesterday", "Wed", "12 Nov", "3 Nov 2025"])


class ThemeClarityTest(unittest.TestCase):
    """The 2026-12-18 theme audit: colours set outside the palettes must still follow the theme."""

    def test_the_contrast_check_covers_the_wren_palettes_and_the_sidebar_and_passes(self):
        out = subprocess.run([sys.executable, "tools/check_contrast.py"], cwd=STATIC.parent, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stdout)

    def test_the_classic_editor_does_not_use_the_fixed_highlight_colours(self):
        self.assertIn('spec.color ? { ...spec, color: "var(--ink-soft)" } : spec', read("app.js").split("const classicHighlight")[1][:300])

    def test_no_fixed_comment_or_ticket_colour_is_used_as_text(self):
        self.assertNotIn("#b4533a", read("tickets.css"))
        for f, sel in (("comments.css", "#comments-btn .count"), ("comments.css", ".vw-meta-head"), ("board.css", ".bcl-open")):
            rule = re.search(re.escape(sel) + r"\s*\{([^}]*)\}", read(f)).group(1)
            self.assertIn("var(--vw-comment-ink)", rule, sel)

    def test_the_primary_ticket_button_outranks_the_pane_button_rule(self):
        self.assertIn("#tickets-pane .tk-btn.primary {", read("tickets.css"))

    def test_the_avatar_letter_uses_the_paper_not_white(self):
        self.assertIn("background: var(--accent); color: var(--paper);", read("lessons.css"))

    def test_dark_themes_set_a_dark_color_scheme_and_placeholders_follow_the_theme(self):
        css = read("style.css")
        for theme in ("dark", "night", "rose", "green", "amber", "wordperfect", "turbo"):
            self.assertIn(f':root[data-theme="{theme}"]', css.split("color-scheme: dark")[0].rsplit("color-scheme: light", 1)[1])
        self.assertIn("::placeholder { color: var(--ink-soft); opacity: 1; }", css)


class TypeTest(unittest.TestCase):
    """m12-type: the page's typeface, sizes, palettes and comment marks on the Wren page only, read as text."""
    def css(self):
        return re.sub(r"/\*.*?\*/", "", read("wren/m12-type.css"), flags=re.S)

    def block(self, selector):
        return re.search(re.escape(selector) + r"\s*\{([^}]*)\}", self.css()).group(1)

    def test_the_wren_page_loads_it_before_the_phone_file_and_the_old_page_does_not(self):
        page = read("wren.html")
        self.assertIn('href="static/wren/m12-type.css?v=', page)
        self.assertLess(page.index("m12-type.css"), page.index("m11-phone.css"))
        self.assertGreater(page.index("m12-type.css"), page.index("m9-docbar.css"))
        self.assertNotIn("m12-type", read("index.html"))

    def test_every_rule_is_scoped_to_the_wren_body(self):
        # the one exception is --measure's default, which the width ruler overrides on the root element
        flat = re.sub(r"@media[^{]*\{", "", self.css().replace("html:root { --measure: 42rem; }", ""))
        for selectors in re.findall(r"([^{}]+)\{", flat):
            for selector in selectors.split(","):
                self.assertIn("body.wren", selector, selector.strip())

    def test_light_and_the_system_setting_take_the_designs_light_palette(self):
        body = self.block('html[data-theme="light"] body.wren, html:not([data-theme]) body.wren')
        for token, value in (("--paper", "#ffffff"), ("--side", "#f3f3f0"), ("--ink", "#1c1b19"), ("--ink-2", "#504d47"),
                             ("--ink-soft", "#65615a"), ("--hair", "#dddbd4"), ("--accent", "#9a3324"), ("--agent", "#23688c"),
                             ("--mark", "#fbeeb8"), ("--mark-line", "#b98a12")):
            self.assertRegex(body, rf"{token}:\s*{value};")

    def test_dark_takes_the_designs_dark_palette_for_the_theme_and_for_the_system_setting(self):
        theme = self.block('html[data-theme="dark"] body.wren')
        system = re.findall(r"html:not\(\[data-theme\]\) body\.wren\s*\{([^}]*)\}", self.css())[-1]     # the one inside the media query
        self.assertEqual(theme.split(), system.split())
        for token, value in (("--paper", "#1b1a18"), ("--side", "#141312"), ("--ink", "#e9e4da"), ("--ink-2", "#b8b0a2"),
                             ("--ink-soft", "#938b7e"), ("--hair", "#34312b"), ("--accent", "#e8917a")):
            self.assertRegex(theme, rf"{token}:\s*{value};")
        self.assertIn("prefers-color-scheme: dark", self.css())

    def test_sepia_and_rose_take_the_designs_values(self):
        sepia, rose = self.block('html[data-theme="sepia"] body.wren'), self.block('html[data-theme="rose"] body.wren')
        for token, value in (("--paper", "#f8f1e0"), ("--side", "#ede3cf"), ("--ink", "#2a2318"), ("--accent", "#8f2f1f")):
            self.assertRegex(sepia, rf"{token}:\s*{value};")
        for token, value in (("--paper", "#191724"), ("--side", "#1f1d2e"), ("--hair", "#2f2b45"), ("--accent", "#ebbcba")):
            self.assertRegex(rose, rf"{token}:\s*{value};")

    def test_night_already_has_the_designs_palette_and_only_the_mid_ink_is_set_here(self):
        self.assertEqual(self.block('html[data-theme="night"] body.wren').strip(), "--ink-2: #b5b2aa;")
        night = self.palettes_of("night")
        for token, value in (("--paper", "#0b0b0d"), ("--side", "#070708"), ("--ink", "#e8e6e1"), ("--ink-soft", "#8f8d86"),
                             ("--hair", "#232326"), ("--accent", "#c9b47a")):
            self.assertRegex(night, rf"{token}:\s*{value};")

    def palettes_of(self, theme):
        return theme_blocks(read("tokens.css"))[f':root[data-theme="{theme}"]']

    def test_the_shared_tokens_are_not_touched_by_it(self):
        light = theme_blocks(read("tokens.css"))[":root"]
        self.assertIn("--accent: #7a5c2e;", light)
        self.assertIn("--paper: #faf8f3;", light)

    def test_the_editor_uses_the_chosen_typeface_at_the_designs_size_and_column(self):
        scroller = self.block("body.wren .cm-editor .cm-scroller")
        self.assertIn("font-family: var(--editor-font)", scroller)
        self.assertIn("font-size: var(--page-fs)", scroller)
        self.assertIn("line-height: 1.72", scroller)
        self.assertRegex(self.block("body.wren"), r"--page-fs:\s*var\(--editor-fs, var\(--editor-size, 18px\)\)")      # a size set with A-/A+ still wins
        self.assertIn("max-width: calc(var(--measure) + 64px)", self.block("body.wren .cm-editor .cm-content"))      # the ruler's column and 32px either side

    def test_the_selector_outranks_the_ones_it_replaces(self):
        # codemirror's `.cm-scroller` rule is two classes, the mono rule in style.css is a root attribute and a class
        self.assertRegex(read("style.css"), r':root\[data-font="mono"\] \.cm-scroller \{ font-size: 1rem')
        self.assertIn("body.wren .cm-editor .cm-scroller", self.css())

    def test_the_preview_headings_follow_the_design(self):
        self.assertRegex(self.block("body.wren .rendered h1"), r"font: 400 calc\(var\(--page-fs\) \* 2\)/1\.12 var\(--editor-font\)")
        self.assertRegex(self.block("body.wren .rendered h2"), r"font: italic 400 calc\(var\(--page-fs\) \* 1\.28\)/1\.3")
        self.assertIn("margin: 0 0 var(--s-5)", self.block("body.wren .rendered p, body.wren .rendered ul, body.wren .rendered ol, body.wren .rendered pre,\nbody.wren .rendered blockquote, body.wren .rendered table, body.wren .rendered .mermaid"))

    def test_a_comment_is_the_yellow_mark_with_an_underline_and_no_glyph(self):
        for selector in ("body.wren .cm-comment-mark", "body.wren mark.vw-preview-comment-mark"):
            body = self.block(selector)
            self.assertIn("background: var(--mark)", body)
            self.assertIn("inset 0 -2px 0 var(--mark-line)", body)
        self.assertIn("url(", read("comments.css"))                       # the old page keeps its glyph
        self.assertNotIn("url(", self.css())
        self.assertIn("var(--agent) 13%", self.block("body.wren .cm-by-assistant"))

    def test_the_comments_chip_has_no_box(self):
        self.assertIn("border: 0", self.block("body.wren #comments-btn"))

    def test_the_markdown_source_is_restyled_only_on_the_wren_page(self):
        app = read("app.js")
        self.assertIn('const wren = document.body.classList.contains("wren");', app)
        self.assertIn("syntaxHighlighting(wren ? wrenHighlight : classicHighlight)", app)
        self.assertIn("...(wren ? [wrenHeadings] : [])", app)
        self.assertIn('"cm-md-h" + level[1].length', app)
        self.assertIn("(```|~~~)", app)                                   # a # comment inside a code fence is not a heading
        for level in ("h1", "h2", "h3"):
            self.assertIn(f".cm-line.cm-md-{level}", self.css())

    def test_the_chat_text_size_starts_at_the_designs_15_on_the_wren_page_only(self):
        self.assertIn('CHAT_FS_DEF = document.body.classList.contains("wren") ? 15 : 14', read("panel.js"))

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_app_js_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "app.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

class DetailsTest(unittest.TestCase):
    """The small things the pinned design words or draws differently (static/wren/m13-details.*, and the pieces of other Wren files it leans on)."""
    def test_the_wren_page_loads_the_files_between_the_milestones_and_the_phone_layout_and_the_old_page_does_not(self):
        page = read("wren.html")
        for name in ("m13-details.css", "m13-details.js"):
            self.assertIn(f"static/wren/{name}?v=", page)
            self.assertNotIn("m13", read("index.html"))
        self.assertGreater(page.index("m13-details.css"), page.index("m10-goto-chat.css"))
        self.assertLess(page.index("m13-details.css"), page.index("m11-phone.css"))
        self.assertGreater(page.index("m13-details.js"), page.index("m9-docbar.js"))
        self.assertLess(page.index("m13-details.js"), page.index("m11-phone.js"))

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_the_script_parses(self):
        r = subprocess.run(["node", "--check", str(STATIC / "wren/m13-details.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_a_version_is_dated_today_yesterday_weekday_then_day_with_a_24_hour_clock(self):
        probe = """
const vm = require("vm"), fs = require("fs");
const ctx = vm.createContext({ document: { readyState: "loading", addEventListener() {} }, window: {} });
vm.runInContext(fs.readFileSync(process.argv[1], "utf8"), ctx);
const now = new Date(2026, 11, 5, 15, 30);
const at = (y, m, d, h, min) => new Date(y, m, d, h, min).getTime() / 1000;
const when = vm.runInContext("m13When", ctx), sentence = vm.runInContext("m13InSentence", ctx);
console.log(JSON.stringify([
  when(at(2026, 11, 5, 14, 21), now), when(at(2026, 11, 4, 17, 48), now), when(at(2026, 11, 2, 10, 5), now),
  when(at(2026, 10, 12, 9, 5), now), when(at(2025, 10, 3, 21, 0), now), when(at(2026, 11, 5, 0, 4), now),
  sentence("Today, 14:16"), sentence("Yesterday, 17:48"), sentence("Tuesday, 10:05"),
]));
"""
        r = subprocess.run(["node", "-e", probe, str(STATIC / "wren/m13-details.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), ["Today, 14:21", "Yesterday, 17:48", "Wednesday, 10:05", "12 Nov, 09:05", "3 Nov 2025, 21:00", "Today, 00:04",
                                                "today, 14:16", "yesterday, 17:48", "Tuesday, 10:05"])

    def test_the_history_list_and_the_banner_read_as_the_design_and_the_old_page_is_as_it_was(self):
        js, css, page, app = read("wren/m13-details.js"), read("wren/m13-details.css"), read("wren.html"), read("app.js")
        for wording in ("Viewing the version from ", ". Read only.", '"Current"', '"View"'):
            self.assertIn(wording, js)
        self.assertRegex(page, r'id="preview-exit"[^>]*>Back to current</button><button id="preview-restore" class="btn primary">Restore this version')
        self.assertIn("border-left: 2px solid var(--warn)", css)
        self.assertRegex(css, r"\.preview-actions \.btn \{[^}]*white-space: nowrap")
        self.assertRegex(css, r"#history h3 \{[^}]*text-transform: none")
        self.assertIn("font-family: var(--editor-font)", css)
        self.assertIn('fmtWhen(v.at)', app)                     # app.js still draws its own list and label; the Wren pass reads them
        self.assertIn("Viewing version from ${fmtWhen(v.at)}", app)
        self.assertRegex(app, r'row\.dataset\.at = v\.at; row\.dataset\.words')

    def test_a_restore_is_announced_in_the_status_bar_until_the_text_changes(self):
        bar, details = read("wren/m9-docbar.js"), read("wren/m13-details.js")
        self.assertIn("Restored the version from ${restoreFrom}", bar)
        self.assertIn("noteRestore", bar)
        self.assertIn("noteRestore(", details)
        self.assertIn("writer.getContent() !== restoreHeld", bar)

    def test_the_view_menu_ticks_its_switches_and_opens_under_its_button(self):
        page, shell = read("wren.html"), read("wren/shell.js")
        view = re.search(r'<div class="menu top" id="m-view".*?</div>', page, re.S).group(0)
        self.assertEqual(len(re.findall(r'role="menuitemcheckbox"', view)), 2)
        self.assertEqual(len(re.findall(r'class="i tick"', view)), 3)               # the column is there on all three, for the words to line up
        self.assertRegex(view, r'data-act="side"[^>]*>.*Hide sidebar<kbd>Ctrl \\</kbd>')
        self.assertIn("window.innerWidth - t.getBoundingClientRect().right", shell)
        self.assertIn('setAttribute("aria-checked", String(body.classList.contains("writer-full")))', shell)

    def test_the_shortcuts_come_in_the_designs_order_and_nothing_else_adds_to_them(self):
        page = read("wren.html")
        sheet = re.search(r'<dl class="keys">(.*?)</dl>', page, re.S).group(1)
        self.assertEqual(re.findall(r"<dt>(.*?)</dt>", sheet), [
            "Chat with {{assistant}}", "Preview or write", "New document", "Comment on the selection", "Save now", "Hide sidebar",
            "Full screen (Esc leaves)", "Focus", "Go to a document or ticket"])
        for name in ("wren/m9-docbar.js", "wren/m10-goto-chat.js", "wren/shell.js"):
            self.assertNotIn("#m-keys", read(name), name)

    def test_appearance_has_no_hint_about_ticks_that_the_page_does_not_have(self):
        page = read("wren.html")
        self.assertNotIn("Drag the ticks", page)
        self.assertNotIn("ticks at the page edge", read("index.html"))     # the old page never had a width ruler either

    def test_the_right_click_menu_is_the_designs_menu_with_the_shortcut_named(self):
        js, css = read("wren/m13-details.js"), read("wren/m13-details.css")
        self.assertIn('make("kbd", null, "Ctrl Alt M")', js)
        self.assertRegex(css, r"\.wren #chat-ctx \{[^}]*var\(--surface\)[^}]*var\(--rule\)")
        self.assertNotIn("m13", read("panel.js"))
        self.assertNotIn("Ctrl Alt M", read("panel.js"))
        self.assertIn("ta.value = sel ?", read("wren/m5-chat.js"))             # Ask puts the quote in the box and waits for the question
        self.assertNotIn("What do you make of this", read("wren/m5-chat.js"))

    def test_the_chat_names_its_state_after_the_name_and_sends_with_the_ink_button(self):
        css = read("wren/m5-chat.css")
        self.assertRegex(css, r"\.chat-title \{ order: 0; \}")
        self.assertRegex(css, r"\.chat-dot \{ order: 1;")
        self.assertRegex(css, r"\.chat-send \{[^}]*background: var\(--ink\)[^}]*color: var\(--surface\)")
        self.assertNotRegex(css, r"\.chat-send[^}]*var\(--accent\)")

    def test_the_activity_feed_opens_above_the_activity_line_and_says_when_it_is_empty(self):
        page, css = read("wren.html"), read("wren/m13-details.css")
        self.assertLess(page.index('<div id="rail"'), page.index('<div class="activity" id="wren-activity"'))
        self.assertIn("#rail .rail-feed:empty::before", css)

    def test_the_edit_switch_in_the_status_bar_has_its_value_in_bold(self):
        css = read("wren/wren.css")
        self.assertRegex(css, r"\.listen-label::after \{[^}]*font-weight: 600")
        self.assertIn('content: "On"', css)
        self.assertNotIn("sees your edits: On", css)
        self.assertIn("#listen-toggle[data-state]::after { content: none; }", read("wren/m13-details.css"))   # the phone layout's older copy

    def test_the_legend_sits_in_the_editor_so_it_scrolls_with_the_text_and_goes_with_preview_and_old_versions(self):
        js, css = read("wren/m9-docbar.js"), read("wren/m9-docbar.css")
        self.assertIn('$("#editor .cm-scroller")', js)
        self.assertNotIn('$("#wren-doc")?.prepend(legend)', js)
        self.assertRegex(css, r"\.m9-legend \{[^}]*position: absolute")

    def test_folders_count_their_documents_and_the_open_row_shows_its_badge_not_its_date(self):
        js, css = read("wren/m9-docbar.js"), read("wren/m9-docbar.css")
        self.assertIn("m9-folder-count", js)
        self.assertIn(".node.file.active:has(.m9-count) .m9-when { display: none; }", css)
        self.assertRegex(css, r"@container doclist \(max-width: \d+px\) \{ \.wren \.m9-when \{ display: none; \} \}")

    def test_an_empty_board_is_worded_as_the_design_and_names_the_assistant_from_its_setting(self):
        css = read("wren/m13-details.css")
        self.assertIn("Nothing drawn yet.", css)
        self.assertIn("var(--assistant-name", css)
        self.assertNotRegex(re.sub(r"/\*.*?\*/", "", css, flags=re.S), r"\bWren\b")


class DockDetailsTest(unittest.TestCase):
    """The Tickets panel's confirmation and the terminal's header, read as text."""
    def test_the_question_is_kept_in_view_with_its_id_in_bold_and_the_button_stays(self):
        js, css = read("wren/m8-dock.js"), read("wren/m8-dock.css")
        self.assertIn('mk("b", "", id)', js)
        self.assertIn("function showConfirmation", js)
        self.assertIn('toggleAttribute("data-confirming"', js)
        self.assertNotIn("close.hidden", js)
        self.assertRegex(css, r"#wren-tickets\[data-confirming\] \{ max-height: none !important; \}")
        self.assertIn(".dk-close-ticket { align-self: flex-start; }", css)
        self.assertIn(".dk-detail-id { margin-left: auto; }", css)

    def test_the_list_is_cut_between_rows_and_three_fit_with_all_panels_open(self):
        js, css = read("wren/m8-dock.js"), read("wren/m8-dock.css")
        self.assertIn("function fitRows", js)
        self.assertIn("max-height: max(24%, 17rem)", css)

    def test_the_terminal_says_live_only_after_it_answered_and_the_frame_waits_for_that(self):
        js = re.sub(r"//.*", "", read("wren/m8-dock.js"))
        self.assertIn("await probe()", js)
        self.assertIn('fetch(TERMINAL_URL, { cache: "no-store" })', js)
        self.assertIn('"Unavailable"', js)
        self.assertIn('"Retry"', js)
        self.assertLess(js.index("await probe()"), js.index("frame.src = TERMINAL_URL"))
        self.assertEqual(js.count('"Live"'), 1)
        live = js[js.index('"Live"') - 200:js.index('"Live"')]
        self.assertIn('addEventListener("load"', live)
        self.assertIn("mine !== attempt", js)                                # an answer for a closed panel is dropped, so no frame appears


RETRO = {"green": "VT323", "amber": "IBM 3270", "wordperfect": "IBM VGA 8x16", "turbo": "IBM EGA 8x14", "mac": "ChicagoFLF", "norton": "IBM VGA 8x16"}


class RetroThemeTest(unittest.TestCase):
    def test_every_registry_lists_the_same_themes(self):
        listed = ["system", "light", "sepia", "dark", "night", "rose", *RETRO]
        self.assertEqual(re.findall(r'"(\w+)"', re.search(r"THEMES = \[(.*?)\]", read("theme.js")).group(1)), listed)
        wren = read("wren.html")
        self.assertEqual(re.findall(r'data-pref="theme" data-v="(\w+)"', wren), listed)
        self.assertEqual(re.findall(r'data-value="(\w+)"', re.search(r'data-kind="theme">(.*?)</div>', wren[wren.index('id="appearance"'):], re.S).group(1)), listed)
        board = (STATIC.parent / "backend" / "extensions" / "board.py").read_text()
        self.assertEqual(re.findall(r'"(\w+)"', re.search(r"^THEMES = \((.*?)\)", board, re.M).group(1)), listed[1:])

    def test_each_retro_theme_sets_both_faces_and_the_face_is_declared_and_shipped(self):
        css = read("style.css")
        for theme, face in RETRO.items():
            self.assertRegex(css, rf':root\[data-theme="{theme}"\]\s*{{\s*--face: "{re.escape(face)}"')
            declared = re.search(rf'@font-face {{ font-family: "{re.escape(face)}"; src: url\("([^"]+)"\) format\("\w+"\); font-display: swap; }}', css)
            self.assertTrue(declared, face)
            font = STATIC / declared.group(1)
            self.assertTrue(font.is_file(), declared.group(1))
            self.assertTrue(list(font.parent.glob("*.txt")), f"no licence beside {declared.group(1)}")
        group = re.search(r":root:is\((.*?)\) \{\s*--editor-font: var\(--face\); --ui-font: var\(--face\)", css).group(1)
        self.assertEqual(re.findall(r'data-theme="(\w+)"', group), list(RETRO))

    def test_a_retro_theme_sets_the_document_size_for_the_wren_page_too(self):
        self.assertIn("var(--editor-size, 18px)", read("wren/m12-type.css"))
        self.assertIn("var(--editor-size, 1.18rem)", read("style.css"))

    def test_the_mermaid_theme_is_dark_for_every_dark_retro_look_and_light_for_the_mac_and_norton(self):
        match = re.search(r"const DARK_THEMES = \[(.*?)\]", read("diagrams.js"))
        dark = re.findall(r'"(\w+)"', match.group(1))
        self.assertEqual(set(dark), {"dark", "night", "rose", "green", "amber", "wordperfect", "turbo"})
        self.assertNotIn("mac", dark)
        self.assertNotIn("norton", dark)   # black on cyan: mermaid's dark theme drew light grey labels on it

    def test_the_mac_look_is_black_white_and_grey(self):
        mac = theme_blocks(read("tokens.css"))[':root[data-theme="mac"]']
        for role in ("paper", "ink", "hair", "heading", "link", "code", "quote", "accent", *(f"dia-{i}" for i in range(1, 7))):
            value = re.search(rf"--{role}:\s*#([0-9a-f]{{6}})", mac).group(1)
            self.assertEqual(value[0:2], value[2:4], f"--{role} is not grey")
            self.assertEqual(value[2:4], value[4:6], f"--{role} is not grey")


if __name__ == "__main__":
    unittest.main()
