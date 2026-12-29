// Browser test: the assistant showing a passage in the next page (static/next/show.js).
//   node tests/next_show.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextshow-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "ws://127.0.0.1:9/", WRITER_ASSISTANT_NAME: "Helper" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };

const FILLER = Array.from({ length: 60 }, (_, i) => `Filler paragraph ${i}.`).join("\n\n");
const TEXT = `# Note\n\n${FILLER}\n\n## Far part\n\nThe quick **brown** fox.\n\n- first item\n- second item to see\n\n## After\n\n${FILLER}\n\nThe end.\n`;
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: TEXT });
  await send("PUT", "api/doc", { path: "Other.md", content: "Another document.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Other.md");
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = () => page.evaluate(() => window.vesselNext.documents.path);
  const box = page.locator(".chat textarea");
  const chat = async () => { if (!await box.isVisible()) await page.click('.top [data-part="chat"]'); await box.click(); };
  const inChat = () => page.evaluate(() => !!document.activeElement?.closest(".chat"));
  const numbers = (where) => page.$$eval(`${where} [data-shown]`, (els) => els.map((e) => e.dataset.shown));
  const onScreen = (selector) => page.$eval(selector, (e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight / 2; });
  const passages = [{ quote: "brown** fox" }, { quote: "second item" }, { quote: "no such words" }];
  const show = (body) => send("POST", "api/show", body);      // it answers once the page has said what it did
  const why = async (body) => { const out = await show(body); return [out.shown, out.reason.replace(/ \(\d+ pages? more did not answer\)$/, "")]; };

  // ---- not in the chat: nothing happens ----
  await page.click(".cm-content");
  same("with the focus in the document it is said", await why({ path: "Note.md", passages }), [false, "the cursor was in the document, not the chat"]);
  same("and nothing moves", [await open(), await page.locator("[data-shown]").count()], ["Other.md", 0]);

  // ---- in the chat ----
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await chat();
  await box.fill("half a message");
  const out = await show({ path: "Note.md", passages });
  same("what was found is said", out.passages.map((p) => p.found), [true, true, false]);
  same("success says the view and the numbers lit, and why one was not", [out.shown, out.view, out.lit, out.missed, out.pages, out.answered],
    [true, "preview" === out.view ? "preview" : "editor", [1, 2], [{ number: 3, why: "not found in the document" }], 1, 1]);
  same("the document opens", await open(), "Note.md");
  same("the chat keeps its focus and its text", [await inChat(), await box.inputValue()], [true, "half a message"]);
  same("what was typed in the document left is saved", (await send("GET", "api/doc?path=Other.md")).content, "Another document.\n typed");
  if (await page.locator("#preview").isHidden()) await page.click("#preview-toggle button");
  await chat();
  const drawn = await show({ path: "Note.md", passages });
  same("the rendered view is said", [drawn.shown, drawn.reason, drawn.lit], [true, "shown in the rendered view", [1, 2]]);
  same("two numbered in the rendered view", await numbers("#preview"), ["1", "2"]);
  same("and in sight", await onScreen("#preview mark.next-shown"), true);
  same("the rest is dimmed and theirs is not", await page.$$eval("#preview > *", (els) => [getComputedStyle(els.find((e) => e.tagName === "H1")).opacity, getComputedStyle(els.find((e) => e.querySelector("[data-shown]"))).opacity]), ["0.38", "1"]);
  await shot("rendered-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("rendered-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.click("#preview-toggle button");
  await chat();
  same("the editor is said", (await show({ path: "Note.md", passages })).reason, "shown in the editor");
  same("two numbered in the editor", await numbers(".cm-content"), ["1", "2"]);
  same("in sight there too", await onScreen(".cm-shown"), true);
  same("the text is as it was", await page.evaluate(() => window.vesselNext.documents.active.content), TEXT);
  await shot("editor");
  await page.click(".cm-line >> text=quick");
  same("it stays when the document is clicked", await numbers(".cm-content"), ["1", "2"]);
  await page.keyboard.press("Escape");
  same("Escape brings the rest back", await page.locator("[data-shown], .cm-showing").count(), 0);
  await chat();
  await show({ path: "Note.md", heading: "far part" });
  same("a heading leaves its section bright", await page.$$eval(".cm-shown-line", (els) => [els[0].textContent, els.some((e) => e.textContent === "## After")]), ["## Far part", false]);
  await page.goBack();
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md").catch(() => {});
  same("Back goes where they were", await open(), "Other.md");
  await page.evaluate(() => window.vesselNext.documents.open("Note.md"));
  await page.click(".cm-content");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Control+Alt+m");
  await page.locator(".comments .composer textarea").fill("half a comment");
  same("a half-written comment is where the focus is", await why({ path: "Other.md" }), [false, "the focus was in the comments, not the chat"]);
  same("a half-written comment keeps the page where it is", [await open(), await page.locator(".comments .composer textarea").inputValue()], ["Note.md", "half a comment"]);
  // ---- why not ----
  await page.locator(".comments .composer .cancel").click();
  await page.focus("ui-tree-item-label >> nth=0").catch(() => {});
  await page.evaluate(() => { const row = document.querySelector('ui-tree-item[value="f:Note.md"] ui-tree-item-label'); row.tabIndex = 0; row.focus(); });
  same("the focus in the list", await why({ path: "Other.md" }), [false, "the focus was in the document list, not the chat"]);
  await page.focus("#save-now");
  same("on a button of the page", await why({ path: "Other.md" }), [false, "the focus was on a button or bar of the page, not the chat"]);
  await page.evaluate(() => document.activeElement.blur());
  same("nowhere", await why({ path: "Other.md" }), [false, "nothing had the focus: the cursor was not in the chat"]);
  await chat();
  await page.keyboard.press("Control+k");
  await page.locator("#palette input").waitFor();
  same("in a dialog", await why({ path: "Other.md" }), [false, "the focus was in a dialog or menu"]);
  await page.keyboard.press("Escape");
  await pause(300);
  await chat();
  await page.evaluate(() => { document.hasFocus = () => false; });
  same("a window that is not in use", await why({ path: "Other.md" }), [false, "the window or tab was not the one in use"]);
  await page.evaluate(() => { delete document.hasFocus; });
  same("clear answers too", await why({ clear: true }), [true, "the marks are off"]);

  await page.route("**/api/doc?collab=1&path=Broken.md", (route) => route.fulfill({ status: 500, body: "no" }));
  await send("PUT", "api/doc", { path: "Broken.md", content: "Broken.\n" });
  await chat();
  same("a document that will not open", await why({ path: "Broken.md" }), [false, "the document would not open"]);
  same("and the one on show stays", await open(), "Note.md");

  await page.route("**/api/history?**", (route) => route.fulfill({ json: { versions: [{ hash: "b", at: 1, words: 1 }, { hash: "a", at: 0, words: 1 }] } }));
  await page.route("**/api/version?**", (route) => route.fulfill({ json: { content: "An old one.\n" } }));
  await page.click("#versions button");
  await page.locator("#versions .versions button").nth(1).click();
  await page.waitForSelector("#version-bar:not([hidden])");
  await chat();
  same("an earlier version on show", await why({ path: "Note.md", passages }), [false, "an earlier version of the document was on show"]);
  await page.click("#version-bar .back");

  await send("PUT", "api/doc", { path: "Noted.md", content: "# Noted\n\nText.\n\n<!-- a note -->\n" });
  await page.evaluate(async () => { await window.vesselNext.files.sync(); window.vesselNext.documents.open("Noted.md"); });
  await page.waitForFunction(() => window.vesselNext.documents.path === "Noted.md");
  if (await page.locator("#preview").isHidden()) await page.click("#preview-toggle button");
  await page.click("#notes-toggle button");
  await page.click("#preview .next-note");
  await page.locator("#preview .note-box").fill("half a note");
  await chat();
  same("something half written that a switch would take", await why({ path: "Other.md" }), [false, "something half written would have been covered"]);
  same("and it is still there", await page.locator("#preview .note-box").inputValue(), "half a note");
  await page.locator("#preview .note-box").press("Escape");

  // ---- two tabs: the one in the chat ----
  const other = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  other.on("pageerror", (e) => errors.push(e.message));
  await other.goto(base + "next?doc=Other.md");
  await other.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  await other.click(".cm-content");
  await chat();
  const two = await show({ path: "Note.md", passages });
  same("one of two shows it", [two.shown, two.pages], [true, 2]);
  same("and the other does nothing", await other.evaluate(() => [window.vesselNext.documents.path, document.querySelectorAll("[data-shown]").length]), ["Other.md", 0]);
  if (await page.locator("#editor").isHidden()) await page.click("#preview-toggle button");
  await page.click(".cm-content");
  const neither = await show({ path: "Other.md" });
  same("with neither in the chat, both answer and it is said", [neither.shown, neither.answered, neither.reason], [false, 2, "the cursor was in the document, not the chat"]);
  await other.close();

  // ---- the Morning page ----
  await send("POST", "api/features", { set: { morning: true } });
  await page.reload();
  await page.waitForSelector("#morning-btn");
  await page.click("#morning-btn");
  await chat();
  same("the Morning page is up", await why({ path: "Note.md" }), [false, "the Morning page was up"]);

  // ---- a phone, where the chat is over the page ----
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await page.close();
  await phone.goto(base + "next?doc=Other.md");
  await phone.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  await phone.click('.tabbar [data-tab="chat"]');
  await phone.locator(".chat textarea").click();
  same("on a phone the chat is over it", await why({ path: "Note.md" }), [false, "on that small screen something was over the document"]);
  await phone.close();
  await pause(500);
  same("no page open", await why({ path: "Note.md" }), [false, "no page of the writer was open"]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? JSON.stringify(failures, null, 1) : "all passed");
process.exit(failures.length ? 1 : 0);
