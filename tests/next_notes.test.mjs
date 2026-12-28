// Browser test: notes, markdown's comments, on the next page (static/next/notes.js).
//   node tests/next_notes.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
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
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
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

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
