// Browser test: notes, markdown's comments, on the next page (static/next/notes.js, preview-notes.js, source-map.js).
//   node tests/next_notes.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextnotes-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", VERSION_CADENCE_S: "0" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p))).content;
const becomes = async (read, want, ms = 6000) => {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
  return got;
};
const PAGE = "One two three.\n\nalpha\nbeta\n\n<!-- kept out\n\nof it -->\n\n```html\n<!-- in a fence -->\n```\n\nSay `<!--` in code, and an arrow --> there.\n";
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Page.md", content: PAGE });
  await send("PUT", "api/doc", { path: "tool.py", content: "x = 1\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = async (p) => { await page.evaluate((x) => window.vesselNext.documents.open(x), p); await page.waitForFunction((x) => window.vesselNext.documents.path === x, p); };
  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  // Puts the selection on `from` (the caret `into` characters in), or from there to the end of `to`.
  const select = (from, to = null, into = 0) => page.evaluate(([a, b, n]) => {
    const view = window.vesselNext.documents.active.view, doc = view.state.doc.toString(), at = doc.indexOf(a) + n;
    view.focus();
    view.dispatch({ selection: { anchor: at, head: b === null ? at : doc.indexOf(b) + b.length } });
  }, [from, to, into]);
  const press = (key) => page.keyboard.press(key);
  const greyed = () => page.locator("#editor .cm-note").allTextContents().then((all) => all.join(""));

  // ---- greyed in the editor ----
  same("a note is greyed, over its blank line too, and not one in a fence or in code", await greyed(), "<!-- kept outof it -->");
  same("muted and italic", await page.locator("#editor .cm-note").first().evaluate((e) => getComputedStyle(e).fontStyle), "italic");
  await shot("editor");

  // ---- Ctrl / ----
  await select("two three", null);
  await press("Control+/");
  same("with nothing selected, a new note at the caret", await text(), PAGE.replace("One ", "One <!--  -->"));
  await page.keyboard.type("why");
  same("with the caret inside", await text(), PAGE.replace("One ", "One <!-- why -->"));
  await press("Control+z");
  same("what is typed in it is undone by itself", await text(), PAGE.replace("One ", "One <!--  -->"));
  await press("Control+z");
  same("and the note by one more undo", await text(), PAGE);
  await select("two", "two");
  await press("Control+/");
  const wrapped = PAGE.replace("two", "<!-- two -->");
  same("a selection is wrapped", await text(), wrapped);
  same("and stays selected", await page.evaluate(() => { const s = window.vesselNext.documents.active.view.state; return s.sliceDoc(s.selection.main.from, s.selection.main.to); }), "two");
  same("and is greyed", (await greyed()).startsWith("<!-- two -->"), true);
  same("and stored", await becomes(() => stored("Page.md"), wrapped), wrapped);
  await press("Control+/");
  same("again takes the marks off", await text(), PAGE);
  await press("Control+z");
  same("each in one undo step", await text(), wrapped);
  await press("Control+z");
  same("and the other", await text(), PAGE);
  await select("alpha", "beta\n");
  await press("Control+/");
  same("whole lines get one note around them", await text(), PAGE.replace("alpha\nbeta", "<!-- alpha\nbeta -->"));
  await select("beta", null, 2);
  await press("Control+/");
  same("the caret inside one takes its marks off", await text(), PAGE);
  await select("kept out", null, 2);
  await press("Control+/");
  same("one over several paragraphs too", await text(), PAGE.replace("<!-- kept out\n\nof it -->", "kept out\n\nof it"));
  await press("Control+z");
  await select("One", "alp");
  await press("Control+/");
  same("a selection across a blank line takes its whole lines", await text(), PAGE.replace("One two three.\n\nalpha", "<!-- One two three.\n\nalpha -->"));
  await press("Control+z");
  await select("two", "two");
  await press("Control+/");
  await select("One", "three.");
  await press("Control+/");
  same("a note within the selection becomes part of the one around it", await text(), PAGE.replace("One two three.", "<!-- One two three. -->"));
  await press("Control+z"); await press("Control+z");
  same("back as it was", await text(), PAGE);
  await select("an arrow", "there.");
  await press("Control+/");
  same("a selection with --> in it is left as it is, and that is said", [await text(), (await page.locator("#toast").innerText()).startsWith("Not made a note")], [PAGE, true]);

  await send("PUT", "api/doc", { path: "Block.md", content: "<!--\nown lines\n-->\n" });
  await open("Block.md");
  await select("own", null, 1);
  await press("Control+/");
  same("marks on lines of their own leave no empty lines", await text(), "own lines\n");

  await open("tool.py");
  await select("x = 1", null, 1);
  await press("Control+/");
  same("in a code file Ctrl / makes no note", [(await text()).includes("<!--"), await page.locator("#editor .cm-note").count()], [false, 0]);

  await open("Page.md");
  await page.click("#view button"); await page.click('ui-menu-item[value="keys"]');
  same("the shortcut is listed", await page.locator("#keys dt", { hasText: "note" }).count(), 1);
  await press("Escape");

  // ---- the rendered view ----
  const MAP = "# Title\n\nFirst paragraph.\n\n<!-- between -->\n\n- one\n- two <!-- in an item -->\n\n| a | b |\n|---|---|\n| <!-- in a cell --> 1 | 2 |\n\n"
    + "```js\n<!-- in a fence -->\n```\n\n## Last\nClosing <!-- inline --> words.\n\n[r]: http://example.com\n\nA [link][r].\n";
  const show = async (p, content) => {
    if (content !== undefined) await send("PUT", "api/doc", { path: p, content });
    await page.evaluate(() => window.vesselNext.files.sync());
    await open(p);
    if (!await page.locator("#preview").isVisible()) await page.click("#preview-toggle button");
    await page.waitForFunction((x) => document.querySelector("#preview").dataset.path === x, p);
  };
  const chips = () => page.locator("#preview .next-note").allTextContents();
  const gaps = page.locator("#preview > .note-gap button");
  const pick = async (kind) => { await page.locator(`#add-menu [value="${kind}"]`).click(); };      // what the + Add menu offers
  const box = page.locator("#preview .note-box");
  const stamps = () => page.locator("#preview > [data-from]").evaluateAll((all) => all.map((el) => `${el.tagName} ${el.dataset.from}-${el.dataset.to}`));
  const toast = () => page.locator("#toast").innerText();
  // The gap just ahead of the block that starts with `words`, or the last one.
  const gapBefore = (words) => page.evaluate((w) => {
    const all = [...document.querySelectorAll("#preview > .note-gap")];
    return w === null ? all.length - 1 : all.findIndex((gap) => { let el = gap.nextElementSibling; while (el && !el.dataset.from) el = el.nextElementSibling; return el?.textContent.startsWith(w); });
  }, words);
  const add = async (words, note) => {
    await gaps.nth(await gapBefore(words)).evaluate((b) => b.click()); await pick("note");
    await box.fill(note);
    await box.press("Enter");
  };
  const notes = page.locator("#notes-toggle button");

  await show("Map.md", MAP);
  same("off at first: no note is drawn, and the lines to add from are there", [await notes.getAttribute("aria-pressed"), await chips(), await gaps.count() > 0, (await stamps()).length > 0],
    ["false", [], true, true]);
  // under the last of the text, wherever the pointer is there; and not once it is back in it
  const under = async () => {
    await page.evaluate(() => { const view = document.querySelector("#preview"); view.scrollTop = view.scrollHeight; });
    const last = await page.locator("#preview > [data-from]").last().boundingBox();
    await page.mouse.move(last.x + last.width - 40, last.y + last.height + 14);
    const there = await gaps.last().evaluate((b) => new Promise((ok) => setTimeout(() => ok(getComputedStyle(b).visibility), 300)));
    await page.mouse.move(last.x + last.width - 40, last.y + 4);
    return [there, await gaps.last().evaluate((b) => new Promise((ok) => setTimeout(() => ok(getComputedStyle(b).visibility), 1200)))];
  };
  same("something can be added under the end of the document", await under(), ["visible", "hidden"]);
  await notes.click();
  await page.waitForSelector("#preview .next-note");
  same("each block has its lines", await stamps(), ["H1 1-1", "P 3-3", "UL 7-8", "DIV 10-12", "PRE 14-16", "H2 18-18", "P 19-19", "P 23-23"]);
  same("each note is drawn, not the one in the fence", await chips(), ["between", "in an item", "in a cell", "inline"]);
  same("each where it is", await page.evaluate(() => [...document.querySelectorAll("#preview .next-note")].map((n) => (n.parentElement.id === "preview"
    ? `${n.previousElementSibling.tagName}|${n.nextElementSibling.nextElementSibling.tagName}` : n.parentElement.tagName))), ["P|UL", "LI", "TD", "P"]);
  same("a comment's mark reads past a note, not through it", await page.evaluate(async () => {
    const { markRendered } = await import("./static/next/comment-marks.js?v=n4");
    markRendered(document.querySelector("#preview"), [{ id: "c", kind: "note", quote: "Closing words." }]);
    const marked = [...document.querySelectorAll("#preview mark.next-comment-mark")].map((m) => m.textContent).join("");
    markRendered(document.querySelector("#preview"), []);
    return marked;
  }), "Closing  words.");
  same("in the middle of its sentence", await page.evaluate(() => { const n = document.querySelector("#preview p > .next-note"); return [n.previousSibling.textContent, n.nextSibling.nextSibling.textContent]; }), ["Closing ", " words."]);
  await page.locator("#preview > [data-from]").first().hover({ position: { x: 10, y: 8 } });      // pointing at a block shows the place to add under it
  same("the line to add one is there when pointed at", await becomes(() => gaps.nth(1).evaluate((b) => getComputedStyle(b.parentElement).opacity), "1"), "1");
  await shot("preview-notes");

  await show("Two.md", "Alpha.\n\nBeta.\n");
  same("a line above, between and below", await gaps.count(), 3);

  // the document's own words can be added from here too, with or without the notes on show
  await gaps.nth(1).evaluate((b) => b.click());
  same("the menu says what can be added between blocks", await page.locator("#add-menu ui-menu-item:visible").evaluateAll((items) => items.map((i) => i.getAttribute("value"))),
    ["text", "h2", "h3", "bullet", "numbered", "task", "quote", "code", "figure", "note", "divider"]);
  await pick("text");
  await page.locator("#preview .text-box").fill("Between, in **markdown**.");
  await page.keyboard.press("Shift+Enter"); await page.keyboard.type("A second line.");
  await page.keyboard.press("Enter");
  same("text added between two blocks is written into the source there, set off by blank lines",
    await becomes(() => page.evaluate(() => window.vesselWriter.getContent()), "Alpha.\n\nBetween, in **markdown**.\nA second line.\n\nBeta.\n"), "Alpha.\n\nBetween, in **markdown**.\nA second line.\n\nBeta.\n");
  same("and is drawn as the document's own", await becomes(() => page.locator("#preview strong").allTextContents(), ["markdown"]), ["markdown"]);
  await page.locator(".cm-content").evaluate(() => {});
  await page.evaluate(() => { const v = window.vesselNext.documents.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "Alpha.\n\nBeta.\n" } }); });
  await becomes(() => gaps.count(), 3);
  for (const [kind, typed, written] of [["h2", "A heading", "## A heading"], ["task", "one\ntwo", "- [ ] one\n- [ ] two"], ["quote", "said", "> said"], ["code", "x = 1", "```\nx = 1\n```"]]) {
    await gaps.nth(1).evaluate((b) => b.click()); await pick(kind);
    await page.locator("#preview .text-box").fill(typed); await page.locator("#preview .text-box").press("Enter");
    same(`a ${kind} is written as one`, await becomes(() => page.evaluate(() => window.vesselWriter.getContent()), `Alpha.\n\n${written}\n\nBeta.\n`), `Alpha.\n\n${written}\n\nBeta.\n`);
    await page.evaluate(() => { const v = window.vesselNext.documents.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "Alpha.\n\nBeta.\n" } }); });
    await becomes(() => gaps.count(), 3);
  }
  await gaps.nth(1).evaluate((b) => b.click()); await pick("text");
  await page.locator("#preview .text-box").fill("turned into a note"); await page.locator("#preview .text-box").press("Control+/"); await page.locator("#preview .text-box").press("Enter");
  same("Ctrl / in the box makes what was typed a note", await becomes(() => page.evaluate(() => window.vesselWriter.getContent()), "Alpha.\n\n<!-- turned into a note -->\n\nBeta.\n"),
    "Alpha.\n\n<!-- turned into a note -->\n\nBeta.\n");
  await page.evaluate(() => { const v = window.vesselNext.documents.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "Alpha.\n\nBeta.\n" } }); });
  await page.waitForSelector('#preview > p[data-from="3"]');      // drawn again from the text as it now is
  await gaps.nth(1).evaluate((b) => b.click()); await pick("divider");
  same("a divider needs no words", await becomes(() => page.evaluate(() => window.vesselWriter.getContent()), "Alpha.\n\n---\n\nBeta.\n"), "Alpha.\n\n---\n\nBeta.\n");
  await page.evaluate(() => { const v = window.vesselNext.documents.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "Alpha.\n\nBeta.\n" } }); });
  await becomes(() => gaps.count(), 3);

  // inside a list: an item between two others, and after the last, written as its neighbours are
  const LIST = "Shopping:\n\n- [ ] eggs\n- [x] milk\n\n1. one\n2. two\n\nEnd.\n";
  await show("List.md", LIST);
  const itemGaps = page.locator("#preview li.item-gap button");
  same("a list has a place to add between its items, and none of its own after the last", await becomes(() => itemGaps.count(), 2), 2);
  const offered = () => page.locator("#preview .note-gap").evaluateAll((all) => all.filter((g) => getComputedStyle(g).visibility === "visible").length);
  const milk = await page.locator("#preview li", { hasText: "milk" }).boundingBox();
  await page.mouse.move(milk.x + 10, milk.y + milk.height / 2);
  await pause(1000);
  same("pointing at a list's last item offers one button, not two", await offered(), 1);
  await itemGaps.nth(0).evaluate((b) => b.click());
  same("among tasks the menu offers a task or an item like them", await page.locator("#add-menu ui-menu-item:visible").evaluateAll((items) => items.map((i) => i.getAttribute("value"))), ["like-task", "like"]);
  await pick("like-task");
  await page.locator("#preview .text-box").fill("bread"); await page.keyboard.press("Enter");
  await becomes(() => page.evaluate(() => window.vesselWriter.getContent().includes("bread")), true);
  await gaps.nth(2).evaluate((b) => b.click());      // under the tasks
  same("the button under a list offers an item of it, and any block", await page.locator("#add-menu ui-menu-item:visible").evaluateAll((items) => items.map((i) => i.getAttribute("value")).slice(0, 3)), ["like-task", "like", "text"]);
  await pick("like");
  await page.locator("#preview .text-box").fill("no box"); await page.keyboard.press("Enter");
  await becomes(() => page.evaluate(() => window.vesselWriter.getContent().includes("- no box\n")), true);
  await page.evaluate(() => { const v = window.vesselNext.documents.active.view, at = v.state.doc.toString().indexOf("- no box\n"); v.dispatch({ changes: { from: at, to: at + 9 } }); });
  await becomes(() => page.evaluate(() => window.vesselWriter.getContent().includes("no box")), false);
  await itemGaps.last().evaluate((b) => b.click());      // between "one" and "two"
  same("in a list without tasks only an item is offered", await page.locator("#add-menu ui-menu-item:visible").evaluateAll((items) => items.map((i) => i.getAttribute("value"))), ["like"]);
  await page.keyboard.press("Escape");
  await gaps.nth(3).evaluate((b) => b.click());      // under the numbers
  await pick("like");
  await page.locator("#preview .text-box").fill("three"); await page.keyboard.press("Enter");
  same("an item is added as its neighbours are written: a task box unticked, the next number",
    await becomes(() => page.evaluate(() => window.vesselWriter.getContent()), "Shopping:\n\n- [ ] eggs\n- [ ] bread\n- [x] milk\n\n1. one\n2. two\n3. three\n\nEnd.\n"),
    "Shopping:\n\n- [ ] eggs\n- [ ] bread\n- [x] milk\n\n1. one\n2. two\n3. three\n\nEnd.\n");
  same("and the boxes still tick the right lines", await page.locator('#preview input[type="checkbox"]').count(), 3);
  await show("Two.md", "Alpha.\n\nBeta.\n");
  await becomes(() => gaps.count(), 3);
  await add("Beta.", "hello there");
  same("Enter writes the note on a line of its own", await text(), "Alpha.\n\n<!-- hello there -->\n\nBeta.\n");
  same("it is drawn, and stored", [await becomes(chips, ["hello there"]), await becomes(() => stored("Two.md"), "Alpha.\n\n<!-- hello there -->\n\nBeta.\n")], [["hello there"], "Alpha.\n\n<!-- hello there -->\n\nBeta.\n"]);
  await page.click("#preview-toggle button"); await page.click(".cm-content"); await press("Control+z");
  same("one undo step", await text(), "Alpha.\n\nBeta.\n");
  await page.click("#preview-toggle button");
  await add("Alpha.", "top");
  same("above the first", await text(), "<!-- top -->\n\nAlpha.\n\nBeta.\n");
  await becomes(chips, ["top"]);
  await add(null, "end");
  same("below the last", await text(), "<!-- top -->\n\nAlpha.\n\nBeta.\n\n<!-- end -->\n");
  same("both drawn", await becomes(chips, ["top", "end"]), ["top", "end"]);

  const two = await text();
  await gaps.nth(1).evaluate((b) => b.click()); await pick("note"); await box.fill("never"); await box.press("Escape");
  same("Escape leaves nothing", [await text(), await box.count()], [two, 0]);
  await gaps.nth(0).evaluate((b) => b.click()); await pick("note"); await gaps.nth(2).evaluate((b) => b.click()); await pick("note");
  same("an untouched box gives way to the next", await box.count(), 1);
  await box.press("Escape");

  await page.click('#preview .next-note:has-text("top")');
  same("a click edits a note in place", [await box.inputValue(), await chips()], ["top", ["end"]]);
  await box.fill("topmost"); await box.press("Enter");
  same("and Enter writes it", await text(), two.replace("<!-- top -->", "<!-- topmost -->"));
  await becomes(chips, ["topmost", "end"]);
  await page.click('#preview .next-note:has-text("end")'); await box.fill(""); await box.press("Enter");
  same("emptied, it is removed", await text(), "<!-- topmost -->\n\nAlpha.\n\nBeta.\n");
  await becomes(chips, ["topmost"]);
  await page.click('#preview .next-note:has-text("topmost")'); await box.fill(""); await box.press("Enter");
  same("at the top too", await text(), "Alpha.\n\nBeta.\n");
  await page.click("#preview-toggle button"); await page.click(".cm-content"); await press("Control+z");
  same("a removal is one undo step", await text(), "<!-- topmost -->\n\nAlpha.\n\nBeta.\n");

  await show("Tight.md", "# Head\ntext\n");
  await add("text", "x");
  same("blank lines are put where there were none", await text(), "# Head\n\n<!-- x -->\n\ntext\n");
  await show("Inline.md", "Some <!-- one --> words.\n\n> <!-- first\n> second -->\n> quoted\n");
  await page.click('#preview .next-note:has-text("one")'); await box.fill(""); await box.press("Enter");
  same("removed from within a line, with one space", (await text()).split("\n")[0], "Some words.");
  await page.click("#preview .next-note");
  same("a note over two lines of a quote is edited without the quote's marks", [await box.evaluate((b) => b.tagName), await box.inputValue()], ["TEXTAREA", "first\nsecond"]);
  await box.fill("first\nand second"); await box.press("Enter");
  same("and keeps them", await text(), "Some words.\n\n> <!-- first\n> and second -->\n> quoted\n");

  // the text changes under the view
  await show("Move.md", "Alpha.\n\nBeta.\n");
  await gaps.nth(1).evaluate((b) => b.click()); await pick("note"); await box.fill("kept");
  const edit = (at, take, insert) => page.evaluate(([a, t, i]) => {
    const view = window.vesselNext.documents.active.view, from = view.state.doc.toString().indexOf(a);
    view.dispatch({ changes: { from, to: from + t, insert: i } });
  }, [at, take, insert]);
  await edit("Alpha", 0, "New on top.\n\n");
  await pause(600);
  same("a redraw waits for what is being typed", await box.inputValue(), "kept");
  await box.press("Enter");
  same("lines added above: the note goes between the same two", await text(), "New on top.\n\nAlpha.\n\n<!-- kept -->\n\nBeta.\n");
  await becomes(chips, ["kept"]);
  await gaps.nth(await gapBefore("Beta.")).evaluate((b) => b.click()); await pick("note"); await box.fill("lost?");
  await edit("Beta.", 5, "Gamma.");
  await box.press("Enter");
  same("the line it was to go before is gone: nothing is written, and that is said", [await text(), (await toast()).startsWith("Not written"), await box.inputValue()],
    ["New on top.\n\nAlpha.\n\n<!-- kept -->\n\nGamma.\n", true, "lost?"]);
  await box.press("Escape");
  await page.click("#preview .next-note"); await box.fill("mine");
  await edit("kept", 4, "theirs");
  await box.press("Enter");
  same("a note changed meanwhile is not written over", [(await text()).includes("<!-- theirs -->"), (await text()).includes("mine"), (await toast()).startsWith("Not written")], [true, false, true]);
  await box.press("Escape");
  same("and is shown as it now is", await becomes(chips, ["theirs"]), ["theirs"]);

  // text only
  const HOSTILE = "<img src=x onerror=\"window.hit=1\"><script>window.hit=1</script>";
  await show("Hostile.md", `Alpha.\n\n<!-- ${HOSTILE} -->\n\nBeta <!-- ${HOSTILE} --> gamma.\n`);
  same("a note's text is shown as its letters", await chips(), [HOSTILE, HOSTILE]);
  await add("Alpha.", HOSTILE);
  same("typed in too", await becomes(chips, [HOSTILE, HOSTILE, HOSTILE]), [HOSTILE, HOSTILE, HOSTILE]);
  same("and nothing in it runs or becomes an element", await page.evaluate(() => [window.hit ?? null, document.querySelectorAll("#preview img, #preview script").length]), [null, 0]);
  const hostile = await text();
  await add("Alpha.", "ends --> early");
  same("a note cannot hold -->", [await text(), (await toast()).startsWith("A note cannot hold -->")], [hostile, true]);
  await box.press("Escape");

  // what cannot be mapped
  await show("Split.md", "<div>\n\n*x*\n\n</div>\n\n<!-- n -->\n\nend\n");
  same("blocks that cannot be told: no notes, no lines to add one, no error", [await stamps(), await chips(), await gaps.count(), errors], [[], [], 0, []]);

  // an earlier version, and a code file
  await send("PUT", "api/doc", { path: "Old.md", content: "first <!-- old -->\n" });
  await send("POST", "api/doc/replace", { path: "Old.md", content: "second\n", base_hash: createHash("sha256").update("first <!-- old -->\n").digest("hex") });
  await show("Old.md");
  await page.click("#versions button"); await page.locator(".versions button").last().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  same("an earlier version has no switch and no lines", [await notes.isVisible(), await gaps.count(), await chips()], [false, 0, []]);
  await page.click("#version-bar .back");
  await show("tool.py");
  same("a code file has no switch", [await notes.isVisible(), await gaps.count()], [false, 0]);

  // the switch is kept
  await page.goto(base + "next?doc=Map.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Map.md");
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  same("the switch is kept through a reload", [await notes.getAttribute("aria-pressed"), (await chips()).length], ["true", 4]);
  await notes.click();
  same("off again: the notes go, the lines to add from stay", [await becomes(chips, []), await gaps.count() > 0], [[], true]);

  // an EPUB has none of them, and none of a heading inside one is a title; the download of the source has them
  await send("PUT", "api/doc", { path: "book/1.md", content: "<!--\n# SECRET heading\n-->\n\nStory <!-- SECRET aside --> told.\n\n```html\n<!-- shown code -->\n```\n\n1. one\n\n       <!-- code in a list -->\n\n<!-- SECRET left open\n" });
  const epub = await page.evaluate(async () => {
    const { makeBook } = await import("./static/next/book-epub.js?v=n2");
    return (await makeBook({ id: "", title: "Book", author: "" }, [{ path: "book/1.md", title: "" }])).text();
  });
  same("no note is in the EPUB, not even unseen", [epub.includes("SECRET"), /Story\s+told/.test(epub), epub.includes("shown code"), epub.includes("code in a list")], [false, true, true, true]);
  same("the markdown download keeps them", (await (await fetch(base + "api/export?path=book%2F1.md")).text()).includes("<!-- SECRET aside -->"), true);

  // touch
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  phone.on("pageerror", (e) => errors.push(e.message));
  await send("PUT", "api/doc", { path: "Phone.md", content: "Alpha.\n\nBeta.\n" });
  await phone.goto(base + "next?doc=Phone.md", { waitUntil: "load" });
  await phone.waitForFunction(() => window.vesselNext?.documents.path === "Phone.md");
  await phone.tap("#preview-toggle button");
  await phone.tap("#notes-toggle button");
  const tapped = phone.locator("#preview > .note-gap button").nth(1);
  await tapped.waitFor({ state: "attached" });
  // which of the places to add are on show, as their places among all of them
  const shown = () => phone.locator("#preview .note-gap").evaluateAll((all) => all.flatMap((g, n) => (getComputedStyle(g).visibility === "visible" ? [n] : [])));
  same("on a phone no + note breaks up the reading", await shown(), []);
  await phone.locator("#preview > p", { hasText: "Beta." }).tap();
  same("tapping a block shows the one under it", await becomes(shown, [2]), [2]);
  await phone.locator("#preview > p", { hasText: "Alpha." }).tap();
  same("and only under the block tapped last", await becomes(shown, [1]), [1]);
  const top = await phone.locator("#preview > p").first().boundingBox();
  await phone.touchscreen.tap(top.x + 20, top.y - 6);
  same("a tap above the first block shows the one there", await becomes(shown, [0]), [0]);
  await phone.locator("#preview > p", { hasText: "Alpha." }).tap();
  same("on a phone the + note is on show and big enough to tap", await tapped.evaluate((b) => [getComputedStyle(b.parentElement).opacity > 0, b.getBoundingClientRect().height >= 40]), [true, true]);
  await tapped.tap();
  await phone.locator('#add-menu [value="note"]').tap();
  await phone.locator("#preview .note-box").fill("by thumb");
  await phone.locator("#preview .note-box").press("Enter");
  same("and adds one", await phone.evaluate(() => window.vesselWriter.getContent()), "Alpha.\n\n<!-- by thumb -->\n\nBeta.\n");
  await phone.waitForSelector("#preview .next-note");
  if (shots) await phone.screenshot({ path: path.join(shots, "phone.png") });
  await send("PUT", "api/doc", { path: "Items.md", content: "- one\n- two\n- three\n\nEnd.\n" });
  await phone.evaluate(() => window.vesselNext.files.sync());
  await phone.evaluate(() => { window.vesselNext.documents.open("Items.md"); });
  await phone.waitForSelector('#preview[data-path="Items.md"] li.item-gap', { state: "attached" });
  // the places are, in order: above the list, after "one", after "two", under the list, under "End."
  for (const [words, want] of [["two", [2]], ["three", [3]]]) {
    await phone.locator("#preview li", { hasText: words }).tap();
    same(`a tap on the item "${words}" shows one button, right under it`, await becomes(shown, want), want);
  }

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
