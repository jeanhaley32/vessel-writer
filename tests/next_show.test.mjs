// Browser test: the assistant showing a passage in the next page (static/next/show.js).
//   node tests/next_show.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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

// The relay the chat talks to: it keeps what it is sent and says nothing.
const said = [];
const relay = http.createServer((req, res) => {
  const open = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
  if (req.url.startsWith("/stream")) { res.writeHead(200, { "content-type": "text/event-stream", ...open }).write(": hello\n\n"); return; }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { if (raw) said.push(JSON.parse(raw)); res.writeHead(200, open).end("{}"); });
});
await new Promise((ok) => relay.listen(0, "127.0.0.1", ok));

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextshow-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: `http://127.0.0.1:${relay.address().port}`, WRITER_ASSISTANT_NAME: "Helper" };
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
  await page.addInitScript(() => localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'));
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
  const numbers = (where) => page.$$eval(`${where} .show-tag[data-n]`, (els) => els.map((e) => e.dataset.n));
  const onScreen = (selector) => page.$eval(selector, (e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight / 2; });
  const passages = [{ quote: "brown** fox", note: "the animal" }, { quote: "second item", note: "a note far too long to fit anywhere at all on one short line" }, { quote: "no such words" }];
  const show = (body) => send("POST", "api/show", body);      // it answers once the page has said what it did
  const why = async (body) => { const out = await show(body); return [out.shown, out.reason.replace(/ \(\d+ pages? more did not answer\)$/, "")]; };

  // ---- not in the chat: nothing happens ----
  await page.click(".cm-content");
  same("with the focus in the document it is said", await why({ path: "Note.md", passages }), [false, "the cursor was in the document, not the chat"]);
  same("and nothing moves", [await open(), await page.locator(".cm-shown, mark.next-shown").count()], ["Other.md", 0]);

  // ---- in the chat ----
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await chat();
  await box.fill("half a message");
  await page.click(".chat .talk", { position: { x: 20, y: 20 } });
  same("a click on the transcript keeps the focus in the chat", await inChat(), true);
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
  same("a passage with a bold word in it is one mark", await page.locator("#preview mark.next-shown").count(), 2);
  same("two numbered in the rendered view", await numbers("#preview"), ["1", "2"]);
  same("and in sight", await onScreen("#preview mark.next-shown"), true);
  same("the rest is dimmed and theirs is not", await page.$$eval("#preview > *", (els) => [getComputedStyle(els.find((e) => e.tagName === "H1")).opacity, getComputedStyle(els.find((e) => e.querySelector("mark.next-shown"))).opacity]), ["0.38", "1"]);
  await shot("rendered-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await pause(800);      // the page's colours ease from one theme to the other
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
  same("Escape brings the rest back", await page.locator(".cm-shown, mark.next-shown, .show-tag, .cm-showing").count(), 0);
  await chat();
  await show({ path: "Note.md", heading: "far part" });
  same("a heading leaves its section bright", await page.$$eval(".cm-shown-line", (els) => [els[0].textContent, els.some((e) => e.textContent === "## After")]), ["## Far part", false]);
  // every move since the document was opened has its own entry, the owner having done things in between
  for (let n = 0; n < 6 && await open() !== "Other.md"; n++) { await page.goBack(); await pause(400); }
  same("Back, move by move, goes where they were", await open(), "Other.md");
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
  await other.addInitScript(() => localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'));
  other.on("pageerror", (e) => errors.push(e.message));
  await other.goto(base + "next?doc=Other.md");
  await other.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  await other.click(".cm-content");
  await chat();
  const two = await show({ path: "Note.md", passages });
  same("one of two shows it", [two.shown, two.pages], [true, 2]);
  same("and the other does nothing", await other.evaluate(() => [window.vesselNext.documents.path, document.querySelectorAll(".cm-shown, mark.next-shown").length]), ["Other.md", 0]);
  if (await page.locator("#editor").isHidden()) await page.click("#preview-toggle button");
  await page.click(".cm-content");
  const neither = await show({ path: "Other.md" });
  same("with neither in the chat, both answer and it is said", [neither.shown, neither.answered, neither.reason], [false, 2, "the cursor was in the document, not the chat"]);
  await chat();
  await other.evaluate(() => document.querySelector(".chat textarea").focus());      // chosen there too, whether or not on show
  await other.evaluate(() => { document.hasFocus = () => false; });      // as a tab behind another is
  const behind = await show({ path: "Note.md", passages });
  same("two tabs with the chat box chosen: the one in use", [behind.shown, await other.evaluate(() => window.vesselNext.documents.path)], [true, "Other.md"]);
  await other.close();

  // ---- the light through a rewrite ----
  const lit = () => page.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => [...line.querySelectorAll(".cm-shown")].map((n) => n.textContent).join(""))
    .filter(Boolean).join(" | "));
  const becomes = async (what, want, read = lit) => {
    let got;
    for (const end = Date.now() + 6000; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
    if (JSON.stringify(got) !== JSON.stringify(want)) console.log("     wanted", JSON.stringify(want));
    same(what, got, want);
  };
  const SENTENCE = "The quick brown fox jumps over the lazy dog.", REST = "\n\nAnother paragraph that stays.\n";
  let count = 0, doc;
  const fresh = async (quote) => {
    doc = `Rewrite ${++count}.md`;
    await send("PUT", "api/doc", { path: doc, content: `# Rewrite\n\nBefore it. ${SENTENCE} After it.${REST}` });
    await chat();
    const out = await show({ path: doc, passages: [{ quote }] });
    same(`${doc} is lit`, [out.shown, await lit()], [true, quote]);
  };
  const edit = (anchor, text, op = "replace") => send("POST", "api/doc/edit", { path: doc, ops: [{ op, anchor, text }] });

  await fresh("quick brown fox");
  await edit("quick", "slow");
  await becomes("a first word replaced", "slow brown fox");
  await edit("brown", "red");
  await edit("fox", "hound");
  await becomes("word by word, to the last", "slow red hound");
  await edit(" jumps", ", as they say,", "insert_before");
  await edit("Before it. ", "Long before it. ");
  await becomes("what is put beside it is no part of it", "slow red hound");

  await fresh(SENTENCE);
  await edit(SENTENCE, "A sleepy cat watched.");
  await becomes("replaced whole by one edit", "A sleepy cat watched.");
  await edit("sleepy cat", "wide awake owl");
  await becomes("and again", "A wide awake owl watched.");

  await fresh("quick brown fox");
  await edit(`Before it. ${SENTENCE} After it.`, `Before it. The nimble red vixen jumps over the lazy dog. After it.`);
  await becomes("its whole paragraph replaced by one edit, the passage is the new words alone", "nimble red vixen");

  await fresh(SENTENCE);
  const read = await send("GET", "api/doc?path=" + encodeURIComponent(doc));
  const hash = await page.evaluate(async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join(""), read.content);
  await send("POST", "api/doc/replace", { path: doc, base_hash: hash, content: `# Rewrite\n\nBefore it. Nobody saw any animal today. After it.${REST}` });
  await becomes("replaced whole by rewriting the document", "Nobody saw any animal today.");

  await fresh(SENTENCE);
  const { id } = await send("POST", "api/comments", { path: doc, text: "shorter", quote: SENTENCE, proposal: "Foxes jump.", author: "jean" });
  await send("POST", "api/comments/decide", { path: doc, id, decision: "accepted", by: "rodin", apply: true });
  await becomes("a proposal of the owner's, accepted by the assistant", "Foxes jump.");

  await fresh(SENTENCE);
  await send("POST", "api/comments", { path: doc, text: "calmer", quote: SENTENCE, proposal: "The dog slept on.", author: "rodin" });
  await page.click('.top [data-part="comments"]');
  await page.locator(".comments .thread .fold").first().click();
  await page.locator(".comments .thread .accept").first().click();
  await becomes("a proposal the owner accepts", "The dog slept on.");

  await fresh("fox jumps over the lazy dog.");
  await edit("jumps over", "stops.\n\nThen it jumps over");
  await becomes("split into two paragraphs, both are lit", "fox stops. | Then it jumps over the lazy dog.");

  await fresh("quick brown fox");
  await page.evaluate(() => {
    const { view } = window.vesselNext.documents.active, from = view.state.doc.toString().indexOf("quick");
    view.focus();
    view.dispatch({ selection: { anchor: from, head: from + "quick brown fox".length } });
  });
  await page.keyboard.type("very old badger", { delay: 20 });
  await becomes("typed over by the owner, the new words are lit", "very old badger");
  await page.keyboard.press("End");
  await page.keyboard.type(" More.");
  await becomes("and what is typed elsewhere is not", "very old badger");

  await fresh("quick brown fox");
  await chat();
  if (await page.locator("#preview").isHidden()) await page.click("#preview-toggle button");
  const drawnLit = () => page.$$eval("#preview mark.next-shown", (els) => els.map((e) => e.textContent).join(""));
  await edit("quick brown fox", "striped badger");
  await becomes("the rendered view follows too", "striped badger", drawnLit);
  await send("POST", "api/move", { old: doc, new: "Moved on.md", kind: "document" });
  await page.waitForFunction(() => window.vesselNext.documents.path === "Moved on.md");
  await becomes("and after a rename", "striped badger", drawnLit);
  await page.click("#preview-toggle button");
  await becomes("in the editor after it", "striped badger");
  doc = "Moved on.md";
  await edit("striped badger ", "");
  await becomes("and one whose text is gone goes away", "");
  same("with the dimming", await page.locator(".cm-showing").count(), 0);

  // ---- the way back ----
  await send("PUT", "api/doc", { path: "Home.md", content: `# Home\n\n${FILLER}\n` });
  const goHome = async () => {
    await page.evaluate(() => window.vesselNext.documents.open("Home.md"));
    await page.waitForFunction(() => window.vesselNext.documents.path === "Home.md");
    if (await page.locator("#editor").isHidden()) await page.click("#preview-toggle button");
    await page.evaluate(() => {
      const { view } = window.vesselNext.documents.active;
      view.dispatch({ selection: { anchor: 100, head: 108 } });
      view.scrollDOM.scrollTop = 700;
    });
    await pause(300);
  };
  // where the page is by what is at its top: a view made anew estimates the heights above, so pixels are not compared
  const place = () => page.evaluate(() => {
    const session = window.vesselNext.documents.active, article = document.querySelector("#preview"), { view } = session, { anchor, head } = view.state.selection.main;
    let at;
    if (article.hidden) {
      const height = view.scrollDOM.getBoundingClientRect().top - view.documentTop, block = view.lineBlockAtHeight(height);
      at = [view.state.doc.lineAt(block.from).number, Math.round((height - block.top) / 8)];
    } else {
      const top = article.getBoundingClientRect().top, el = [...article.children].find((c) => c.getBoundingClientRect().bottom > top + 1);
      at = [Number(el.dataset.from), Math.round((top - el.getBoundingClientRect().top) / 8)];
    }
    return { path: session.path, preview: !article.hidden, at, anchor, head };
  });
  const back = page.locator("#show-back");
  const where = () => page.evaluate(() => window.vesselNext.documents.path);

  await goHome();
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed just now.");
  await pause(500);
  await page.evaluate(() => { const { view } = window.vesselNext.documents.active; view.dispatch({ selection: { anchor: 100, head: 108 } }); view.scrollDOM.scrollTop = 700; });
  await pause(300);
  const home = await place();
  await chat();
  same("no way back before any move", await back.isVisible(), false);
  await show({ path: "Note.md", passages });
  same("a way back after a move to another document", [await where(), await back.isVisible()], ["Note.md", true]);
  await shot("way-back");
  await show({ path: "Note.md", heading: "After" });
  await back.click();
  await becomes("it returns the document, view, scroll and caret, from where the first show found them", home, place);
  same("with nothing lit, and the way back gone", [await page.locator(".cm-shown, mark.next-shown, .show-tag, .cm-showing").count(), await back.isVisible()], [0, false]);
  same("what was typed before is there", (await send("GET", "api/doc?path=Home.md")).content.endsWith("Typed just now."), true);

  await chat();
  await show({ path: "Note.md", passages });
  await page.goBack();
  await becomes("the browser's Back does the same", home, place);

  await chat();
  await show({ path: "Home.md", passages: [{ quote: "Filler paragraph 55." }] });
  same("a move within the document has a way back too", [await back.isVisible(), (await place()).at[0] !== home.at[0]], [true, true]);
  await back.click();
  await becomes("to the same scroll and caret", home, place);

  await chat();
  await show({ path: "Home.md", passages: [{ quote: "Filler paragraph 20." }] });
  await back.click();
  await chat();
  await show({ path: "Home.md", quote: "Filler paragraph 14." });      // already where the page is
  await show({ path: "Home.md", quote: "Filler paragraph 14." });
  same("a show that leaves the page where it was offers no new way", await page.evaluate(() => history.state?.vwnShowTo !== undefined), await back.isVisible());
  await chat();
  await show({ path: "Note.md", passages });
  await page.keyboard.press("Escape");
  same("Escape puts the way back away", await back.waitFor({ state: "hidden", timeout: 3000 }).then(() => false, () => true), false);      // the chat asks the server first whether there is something to stop
  await goHome();
  await chat();
  await show({ path: "Note.md", passages });
  await page.evaluate(() => window.vesselNext.documents.open("Other.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  same("and so does the next switch by hand", await back.isVisible(), false);

  await goHome();
  await page.click("#preview-toggle button");
  await page.evaluate(() => { document.querySelector("#preview").scrollTop = 900; });
  const drawnHome = await place();
  await chat();
  await show({ path: "Note.md", passages });
  await back.click();
  await becomes("from the rendered view it returns there", drawnHome, place);
  await page.click("#preview-toggle button");

  // ---- the note beside the number ----
  await page.evaluate(() => window.vesselNext.documents.open("Note.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  if (await page.locator("#editor").isHidden()) await page.click("#preview-toggle button");
  // what is drawn, and whether the note can be seen
  const tags = (where) => page.$$eval(`${where} .show-tag`, (els) => els.map((e) => [e.dataset.n ?? "", e.dataset.note ?? "", e.dataset.note ? getComputedStyle(e, "::after").display !== "none" : false]));
  for (const [where, view] of [[".cm-content", "editor"], ["#preview", "rendered view"]]) {
    if (where === "#preview") await page.click("#preview-toggle button");
    await chat();
    await show({ path: "Note.md", passages: passages.slice(0, 2) });
    same(`each note beside its number, in the ${view}`, (await tags(where)).map(([n, note, seen]) => [n, note.slice(0, 10), seen]), [["1", "the animal", true], ["2", "a note far", true]]);
    same("and none past the right edge", await page.$$eval(`${where} .show-tag`, (els) => els.every((e) => e.getBoundingClientRect().right <= (e.closest(".cm-scroller") ?? e.closest("#preview")).getBoundingClientRect().right)), true);
    await shot(`notes-${view.split(" ")[0]}`);
    const three = await show({ path: "Note.md", passages: [{ quote: "brown** fox", note: "the animal" }, { quote: "first item", note: "where it starts" }, { quote: "second item" }] });
    same(`three numbered in the ${view}`, [three.lit, await numbers(where)], [[1, 2, 3], ["1", "2", "3"]]);
    await shot(`three-${view.split(" ")[0]}`);
    if (view !== "editor") {
      await page.emulateMedia({ colorScheme: "dark" });
      await pause(800);
      await shot("three-rendered-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await pause(800);
    }
    await show({ path: "Note.md", passages: [{ quote: "second item", note: "alone" }] });
    same("one alone has its note and no number", await tags(where), [["", "alone", true]]);
    const one = await show({ path: "Note.md", passages: [{ quote: "second item" }] });
    same("or nothing over it, and is still reported by its number", [await tags(where), one.lit], [[], [1]]);
  }
  await page.click("#preview-toggle button");

  // ---- shows close together ----
  await page.evaluate(() => window.vesselNext.documents.open("Other.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  let release;
  const held = new Promise((ok) => { release = ok; });
  await page.route("**/api/doc?collab=1&path=Home.md", async (route) => { await held; await route.continue(); });
  await chat();
  const first = show({ path: "Home.md" });
  await pause(500);      // on its way, and not arrived
  const second = show({ path: "Note.md", passages: passages.slice(0, 2) });
  const overtaken = await first;
  same("the later of two wins", [(await second).shown, overtaken.shown, overtaken.reason, await where()], [true, false, "a newer show took its place", "Note.md"]);
  same("and the chat keeps the focus", await inChat(), true);
  release();
  await page.unroute("**/api/doc?collab=1&path=Home.md");

  await page.route("**/api/doc?collab=1&path=Home.md", async (route) => { await pause(1500); await route.continue(); });
  await chat();
  const going = show({ path: "Home.md" });
  await pause(500);
  const sooner = show({ path: "Note.md" });      // back to the one it is leaving
  same("even back to the one being left", [(await sooner).shown, (await going).shown, await where()], [true, false, "Note.md"]);
  await pause(1500);
  same("which is where it stays", await where(), "Note.md");
  same("with the chat still in the focus", await inChat(), true);

  await chat();
  const slow = show({ path: "Home.md" });
  await pause(500);
  await page.evaluate(() => { document.hasFocus = () => false; });
  const refused = show({ path: "Note.md" });
  await pause(100);
  await page.evaluate(() => { delete document.hasFocus; });
  const [made, not] = [await slow, await refused];
  same("one that is not acted on leaves the one on its way", [not.shown, made.shown, await where()], [false, true, "Home.md"]);
  await page.unroute("**/api/doc?collab=1&path=Home.md");

  // ---- the Follow switch ----
  const follow = page.locator('#view ui-menu-checkbox-item[value="follow"]');
  const toggle = async () => { await page.click("#view ui-menu-trigger > button"); await follow.waitFor(); await follow.click(); await page.keyboard.press("Escape"); await pause(300); };
  await page.click("#view ui-menu-trigger > button");
  await follow.waitFor();
  same("View has Follow, on at first", [(await follow.innerText()).trim(), await follow.getAttribute("aria-checked")], ["Follow Helper", "true"]);
  await page.keyboard.press("Escape");
  await toggle();
  same("switched off, the server keeps it", await send("GET", "api/show"), { follow: false });
  await chat();
  const before = await where();
  same("and no page is moved, with that said", await why({ path: "Other.md" }), [false, "the owner has Follow switched off"]);
  same("it stays", await where(), before);
  const elsewhere = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  await elsewhere.addInitScript(() => localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'));
  await elsewhere.goto(base + "next?doc=Other.md");
  await elsewhere.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  await elsewhere.click("#view ui-menu-trigger > button");
  await elsewhere.locator('#view ui-menu-checkbox-item[value="follow"]').waitFor();
  same("another device finds it off", await elsewhere.locator('#view ui-menu-checkbox-item[value="follow"]').getAttribute("aria-checked"), "false");
  await elsewhere.close();
  await toggle();
  same("and on again", await send("GET", "api/show"), { follow: true });

  // ---- the Morning page: a show takes the owner from it, and the way back returns there ----
  const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
  const TODAY = day(0), YESTERDAY = day(1);
  const morning = (date) => {
    const at = (h) => `${date}T${String(h).padStart(2, "0")}:00:00Z`;
    return { date, generated: at(8), summary: "Much to do.",
      sources: ["calendar", "email", "tickets", "alerts"].map((id) => ({ id, name: id, ok: true, checked: at(8) })),
      needs: [{ id: "disk", what: "Free the disk", why: "It is filling.", source: "alerts" }, { id: "review", what: "Review the change", why: "Somebody waits.", source: "tickets" },
        { id: "salary", what: "A SECRET MATTER", why: "Keep it off a shared screen.", source: "email", private: true }],
      calendar: [], alerts: { from: at(0), to: at(8), items: [] },
      waiting: Array.from({ length: 40 }, (_, i) => ({ id: "w" + i, from: "Person " + i, where: "email", asks: "Is this answered yet?", since: at(1) })),
      tickets: { changed: [], stuck: [] } };
  };
  await send("POST", "api/features", { set: { morning: true } });
  for (const date of [YESTERDAY, TODAY]) await send("PUT", "api/morning/" + date, morning(date));
  await page.reload();
  await page.waitForSelector("#morning-btn");
  await page.waitForFunction(() => window.vesselNext.documents.path);
  if (await page.locator("#editor").isHidden()) await page.click("#preview-toggle button");

  const mo = page.locator("main > .mo");
  const key = (k) => page.locator(`.mo [data-key="${k}"]`);
  const talkBox = () => key("draft:needs:disk");
  const state = () => page.evaluate(() => {
    const root = document.querySelector("main > .mo");
    return { up: !root.hidden, address: location.search, scroll: Math.round(root.scrollTop), open: [...root.querySelectorAll(".mo-composer textarea")].map((t) => t.dataset.key),
      under: window.vesselNext.documents.path, entries: history.length };
  });
  const focusAt = () => page.evaluate(() => {
    const at = document.activeElement;
    return !at || at === document.body ? "nothing" : at.closest(".chat") ? "chat" : at.closest(".mo") ? "morning" : at.closest("#editor, #preview") ? "document" : at.tagName;
  });
  // every frame from here: what could be seen with the Morning page not up
  const watch = () => page.evaluate(() => {
    window.bare = [];
    const look = () => { if (document.querySelector("main > .mo").hidden) window.bare.push(window.vesselNext.documents.path); window.looking = requestAnimationFrame(look); };
    cancelAnimationFrame(window.looking);
    look();
  });
  const bare = () => page.evaluate(() => { cancelAnimationFrame(window.looking); return [...new Set(window.bare)]; });
  const openMorning = async (date) => {
    await page.click("#morning-btn");
    await mo.waitFor();
    if (date) { await page.evaluate((d) => { history.pushState(null, "", "?morning=" + d); dispatchEvent(new PopStateEvent("popstate")); }, date); await pause(500); }
    await page.waitForSelector(".mo-things li");
  };
  const toMorning = async () => { if (!(await state()).up) await openMorning(); };
  await page.evaluate(() => window.vesselNext.documents.open("Other.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");

  await openMorning(YESTERDAY);
  await key("talk:needs:disk").click();
  await page.keyboard.press("Escape");      // folded, then opened again, to be left open and empty
  await key("talk:needs:disk").click();
  await mo.evaluate((root) => { root.scrollTop = 500; });
  const left = await state();
  await chat();
  const from = await show({ path: "Note.md", passages: passages.slice(0, 2) });
  const there = await state();
  same("from the chat, the Morning page makes way for the document", [from.shown, there.up, there.under, there.address], [true, false, "Note.md", "?doc=Note.md"]);
  same("with one entry in the history for it", there.entries - left.entries, 1);
  same("and the passages lit, the chat still in the focus", [await page.locator(".cm-shown").count() > 0, await inChat()], [true, true]);
  same("a way back is offered", await back.isVisible(), true);

  await watch();
  await back.click();
  await pause(800);
  const returned = await state();
  same("back is the Morning page: its day, its scroll, its open conversation, and the document under it", returned, { ...left, entries: there.entries });
  same("the document under it is never seen on the way", (await bare()).filter((p) => p !== "Note.md"), []);
  same("nothing lit is left", await page.locator(".cm-shown, mark.next-shown, .show-tag").count(), 0);
  await page.goForward();
  await pause(800);
  same("forward is the document again", [(await state()).up, (await state()).under], [false, "Note.md"]);
  await page.goBack();
  await pause(800);
  same("and back the page, once", [(await state()).up, (await state()).address], [true, `?morning=${YESTERDAY}`]);

  await mo.evaluate((root) => { root.scrollTop = 500; });
  const again = await state();
  await chat();
  await show({ path: "Note.md", passages: passages.slice(0, 2) });
  await watch();
  await page.goBack();
  await pause(800);
  same("the browser's Back does the same as the button", await state(), { ...again, entries: (await state()).entries });
  same("without the document showing first", (await bare()).filter((p) => p !== "Note.md"), []);
  await page.goBack();
  await pause(800);
  same("and one more Back is what came before the Morning page, with no extra step between", [(await state()).up, (await state()).address === left.address], [true, false]);

  await toMorning();
  await chat();
  const underneath = await show({ path: (await state()).under });
  same("the document lying underneath comes back into view", [underneath.shown, (await state()).up], [true, false]);

  // from a row's own box
  await openMorning();
  if (!await talkBox().count()) await key("talk:needs:disk").click();
  await talkBox().click();
  const inBox = await show({ path: "Note.md", passages: passages.slice(0, 2) });
  same("from an empty Talk box", [inBox.shown, (await state()).up], [true, false]);
  same("the focus goes to the chat, which is on show, and never into the document", await focusAt(), "chat");

  await openMorning();
  await talkBox().fill("take me to the far part");
  same("words not yet sent keep the page where it is", await why({ path: "Other.md" }), [false, "something half written would have been covered"]);
  same("from the chat too, while that box is open", await (async () => { await chat(); return why({ path: "Other.md" }); })(), [false, "something half written would have been covered"]);
  await talkBox().press("Escape");
  await chat();
  same("folded away, the draft is kept and is no reason", [(await show({ path: "Other.md" })).shown, (await state()).up], [true, false]);
  await openMorning();
  await key("talk:needs:disk").click();
  same("and it is there when the page is", await talkBox().inputValue(), "take me to the far part");

  await talkBox().click();
  await key("send:needs:disk").click();
  await pause(500);
  same("sending leaves the focus in the box", await page.evaluate(() => document.activeElement?.dataset.key), "draft:needs:disk");
  same("and a show comes from there", (await show({ path: "Note.md", passages: passages.slice(0, 2) })).shown, true);
  await openMorning();
  if (!await talkBox().count()) await key("talk:needs:disk").click();
  await talkBox().fill("and again");
  await talkBox().press("Enter");
  await pause(500);
  await key("talk:needs:disk").focus();
  same("on the row's controls just after sending, the same", (await show({ path: "Other.md" })).shown, true);
  await openMorning();
  await key("talk:needs:review").focus();
  same("on another row's controls, not", await why({ path: "Note.md" }), [false, "the focus was on the Morning page, not in the chat or a conversation there"]);
  await mo.focus();
  same("nor on the page itself", await why({ path: "Note.md" }), [false, "the focus was on the Morning page, not in the chat or a conversation there"]);

  // the chat not on show: the focus goes nowhere
  await page.click('.top [data-part="chat"]');
  await pause(400);
  if (!await talkBox().count()) await key("talk:needs:disk").click();
  await talkBox().click();
  same("with the chat shut, a Talk box is enough", (await show({ path: "Note.md", passages: passages.slice(0, 2) })).shown, true);
  same("and the focus goes to nothing", await focusAt(), "nothing");
  await page.click('.top [data-part="chat"]');
  await pause(400);

  // what is private stays so
  await openMorning();
  await send("POST", "api/morning/private", { hide: true });
  await page.waitForFunction(() => !document.querySelector("main > .mo").textContent.includes("A SECRET MATTER"));
  await chat();
  await show({ path: "Note.md", passages: passages.slice(0, 2) });
  await page.evaluate(() => {
    window.leaked = false;
    new MutationObserver(() => { window.leaked ||= document.body.textContent.includes("A SECRET MATTER"); }).observe(document.body, { childList: true, subtree: true });
  });
  await page.goBack();
  await pause(800);
  same("back to the page, what is private is still hidden, and was at no moment drawn",
    [(await state()).up, await mo.textContent().then((t) => t.includes("A SECRET MATTER")), await page.evaluate(() => window.leaked)], [true, false, false]);
  await send("POST", "api/morning/private", { hide: false });
  await page.click("#morning-btn");
  await pause(500);

  // ---- the Morning page itself pointed at ----
  const marked = () => page.$$eval(".mo-shown", (all) => all.map((e) => e.dataset.row));
  const rowInSight = (ref) => page.$eval(`[data-row="${ref}"]`, (e) => { const r = e.getBoundingClientRect(), m = e.closest(".mo").getBoundingClientRect(); return r.top >= m.top && r.bottom <= m.bottom; });
  if ((await state()).up) await page.click("#morning-btn");
  await page.evaluate(() => window.vesselNext.documents.open("Note.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  await page.evaluate(() => { window.vesselNext.documents.active.view.scrollDOM.scrollTop = 700; });
  await pause(300);
  await page.click(".cm-content");
  same("the Morning page does not come over someone writing", [await why({ morning: true }), (await state()).up], [[false, "the cursor was in the document, not the chat"], false]);
  await chat();
  const docTop = () => page.evaluate(() => Math.round(window.vesselNext.documents.active.view.scrollDOM.scrollTop)), wasAt = await docTop(), entries = (await state()).entries;
  const brought = await show({ morning: true, row: "w30" });
  same("from the chat it comes, at the row, which is marked, and the chat keeps the focus",
    [brought.shown, brought.reason, (await state()).up, (await state()).address, await marked(), await rowInSight("waiting:w30"), await inChat()],
    [true, "shown on the Morning page", true, "?morning", ["waiting:w30"], true, true]);
  if (shots) await shot("morning-row");
  const placed = async () => [(await state()).up, (await state()).under, (await state()).address, await docTop()];
  same("with one entry in the history, and the way back in sight", [(await state()).entries - entries <= 1, await back.isVisible(), await back.evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + 9, r.top + 9)?.closest("#show-back") === b; })], [true, true, true]);
  await show({ morning: true, date: YESTERDAY, row: "disk" });
  same("up already, it goes to the day and the row, in the same entry", [(await state()).address, await marked(), await rowInSight("needs:disk"), (await state()).entries - entries <= 1], [`?morning=${YESTERDAY}`, ["needs:disk"], true, true]);
  await pause(3300);
  same("the mark goes by itself", await marked(), []);
  await back.click();
  await pause(800);
  same("the button returns to the document and the place", [await placed(), await back.isVisible(), await page.locator(".page-bar #show-back").count()], [[false, "Note.md", "?doc=Note.md", wasAt], false, 1]);
  await chat();
  await show({ morning: true });
  await page.goBack();
  await pause(800);
  same("and so does the browser's Back", await placed(), [false, "Note.md", "?doc=Note.md", wasAt]);
  await chat();
  await show({ morning: true });
  await page.click("#morning-btn");
  same("closed by the owner, no way back is left over", [(await state()).up, await back.isVisible()], [false, false]);
  await openMorning();
  if (!await talkBox().count()) await key("talk:needs:disk").click();
  await talkBox().fill("half a thought");
  same("nor does it move under something half written", await why({ morning: true, row: "w30" }), [false, "something half written would have been covered"]);
  await talkBox().fill("");
  await page.click("#morning-btn");
  await pause(300);

  // ---- today's three, and Work on this ----
  const busy = morning(TODAY);
  busy.needs = [["one", "The first thing"], ["two", "Read the note", "doc:Note.md"], ["three", "The third thing"], ["four", "The fourth thing"]]
    .map(([id, what, link]) => ({ id, what, why: "Somebody waits.", source: "tickets", ...(link && { link }) }));
  fs.rmSync(`${root}/state/mornings/${TODAY}.json`);      // or what was talked about above is kept in it
  await send("PUT", "api/morning/" + TODAY, busy);
  await page.evaluate(() => window.vesselNext.documents.open("Other.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  await openMorning();
  const inList = () => page.$$eval(".mo-things li", (all) => all.map((li) => li.dataset.id));
  const chosen = () => page.$$eval(".mo-chosen li", (all) => all.map((li) => li.dataset.row ?? li.textContent));
  const aside = () => page.locator(".mo-three h2 small").innerText();
  await page.waitForFunction(() => document.querySelectorAll(".mo-things li").length === 4);
  same("with none marked it asks which", await page.locator(".mo-three .mo-quiet").innerText(), "Nothing chosen yet. Which three have to be done today?");
  await box.fill("a draft in the chat");
  await key("work:two").click();
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  await pause(500);
  const { two: twoNo, four: fourNo } = Object.fromEntries(Object.entries((await send("GET", "api/morning/latest")).numbers).map(([id, n]) => [id, String(n)]));
  same("Work on this tells the assistant in the chat, the row's words quoted, and the draft there stays", [said.map(({ text, quote }) => [text, quote]), await box.inputValue()],
    [[[`Let's work on this: number ${twoNo} on the Morning page (id two).`, "Read the note\ndoc:Note.md"]], "a draft in the chat"]);
  same("and opens the document it links to", (await state()).up, false);
  await page.goBack();
  await mo.waitFor();
  await page.waitForSelector(".mo-things li");
  same("it marks nothing", [await chosen(), await inList()], [[], ["one", "two", "three", "four"]]);
  await key("pick:two").click();
  await page.waitForSelector('.mo-chosen [data-row="needs:two"]');
  same("marked, the row moves up with its number, and nothing is said in the chat",
    [await chosen(), await inList(), await page.locator(".mo-chosen .mo-rank").innerText(), await aside(), said.length], [["needs:two"], ["one", "three", "four"], twoNo, "0 of 1 done", 1]);
  await send("POST", "api/morning/three", { id: "two", next: "Say whether the end is right" });
  await page.waitForSelector(".mo-step");
  same("its next step is said", await page.locator(".mo-chosen .mo-step").innerText(), "Next: Say whether the end is right");
  await key("talk:needs:two").click();
  same("it can be talked about there", await page.locator('.mo-chosen [data-key="draft:needs:two"]').count(), 1);
  await page.keyboard.press("Escape");
  await key("work:two").click();
  await page.waitForFunction(() => document.querySelector("main > .mo").hidden);
  for (let i = 0; i < 30 && said.length < 2; i++) await pause(100);
  same("and worked on from there", said[1]?.text, said[0].text);
  await page.goBack();
  await mo.waitFor();
  await page.waitForSelector('.mo-in-hand[data-row="needs:two"]');
  await key("pick:one").click();
  await page.waitForSelector('.mo-chosen [data-row="needs:one"]');
  const inHand = () => page.$$eval(".mo-chosen li", (all) => all.map((li) => (li.matches(".mo-in-hand") ? "in hand" : li.matches(".mo-aside") ? "aside" : "")));
  same("worked on, it is the one in hand, and the other is dimmed", [await inHand(), await page.locator(".mo-in-hand .mo-why").innerText()], [["in hand", "aside"], "Somebody waits."]);
  if (shots) await shot("one-in-hand");
  await key("work:one").click();
  await page.waitForSelector('.mo-in-hand[data-row="needs:one"]');
  same("starting another moves it", await inHand(), ["aside", "in hand"]);
  await key("work:one").click();
  await page.waitForSelector(".mo-in-hand", { state: "detached" });
  same("and Put down ends it, with nothing said", [await inHand(), said.length], [["", ""], 3]);
  await send("POST", "api/morning/suggest", { ids: [{ id: "three", why: "It is short." }, { id: "four", why: "" }] });
  await page.waitForSelector(".mo-suggested");
  same("suggestions are only said, with their reasons", [await page.locator(".mo-suggested p").allInnerTexts(), await chosen()],
    [["Helper suggests: The third thing. It is short.", "Helper suggests: The fourth thing"], ["needs:two", "needs:one"]]);
  if (shots) await shot("todays-three");
  await key("not-now:four").click();
  await page.waitForFunction(() => document.querySelectorAll(".mo-suggested").length === 1);
  await key("pick-suggested:three").click();
  await page.waitForSelector('.mo-chosen [data-row="needs:three"]');
  same("until the owner marks one", [await chosen(), await page.locator(".mo-suggested").count()], [["needs:two", "needs:one", "needs:three"], 0]);
  await key("pick:four").click();
  await page.click('#move .choices button:has-text("Read the note")');
  await page.waitForSelector('.mo-chosen [data-row="needs:four"]');
  same("with three already, the one chosen goes back to its place in the list", [await chosen(), await inList()], [["needs:four", "needs:one", "needs:three"], ["two"]]);
  await key("done:four").click();
  await page.waitForSelector('.mo-chosen li.mo-done[data-row="needs:four"]');
  same("done, it stays there crossed off, with Undo", [await aside(), await key("done:four").innerText(), await key("back:four").count()], ["1 of 3 done", "Undo", 0]);
  await key("back:one").click();
  await page.waitForSelector('.mo-things li[data-id="one"]');
  same("one that is not done can go back", [await chosen(), await inList()], [["needs:four", "needs:three"], ["one", "two"]]);
  await key("done:three").click();
  await key("next-three").waitFor();
  same("with all of them done it says so", [await page.locator(".mo-three .mo-suggested p").innerText(), await aside()], ["All done.", "2 of 2 done"]);
  await key("next-three").click();
  await page.waitForSelector('.mo-things li.mo-done[data-id="four"]');
  same("and the next can be chosen, the done ones crossed off in the list with their numbers", [await chosen(), await page.locator('.mo-things li[data-id="four"] .mo-rank').innerText()], [[], fourNo]);
  await key("done:three").click();
  await page.waitForSelector('.mo-things li[data-id="three"]:not(.mo-done)');
  await key("done:four").click();
  await page.waitForSelector('.mo-things li[data-id="four"]:not(.mo-done)');
  await key("pick:four").click();
  await page.waitForSelector('.mo-chosen [data-row="needs:four"]');
  await key("pick:three").click();
  await page.waitForSelector('.mo-chosen [data-row="needs:three"]');
  await key("done:four").click();
  await page.waitForSelector('.mo-chosen li.mo-done[data-row="needs:four"]');
  const tomorrow = morning(day(-1));
  await send("PUT", "api/morning/" + day(-1), { ...tomorrow, needs: tomorrow.needs.slice(0, 1) });
  await page.waitForSelector('.mo-things li[data-id="three"]');
  same("the next morning starts with none, and says which was left", [await chosen(), await page.locator('.mo-things li[data-id="three"] .mo-meta b').innerText(), await page.locator('.mo-things li[data-id="four"]').count()], [[], "One of yesterday's three", 0]);
  await key("earlier").click();
  await page.waitForSelector(".mo-chosen li");
  same("the day before shows its three as they ended", [await chosen(), await aside(), await page.locator('.mo-three button:not([data-key^="talk:"])').count()], [["needs:four", "needs:three"], "1 of 2 done", 0]);
  fs.rmSync(`${root}/state/mornings/${day(-1)}.json`);
  await page.click("#morning-btn");
  await box.fill("");
  await send("PUT", "api/morning/" + TODAY, morning(TODAY));

  // ---- a phone, where the chat is over the page ----
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await phone.addInitScript(() => localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'));
  phone.on("pageerror", (e) => errors.push(e.message));
  await page.close();
  await phone.goto(base + "next?doc=Other.md");
  await phone.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  const sheet = () => phone.evaluate(() => document.body.classList.contains("slide-right-out"));
  const draft = phone.locator(".chat textarea");
  const tab = () => phone.click('.tabbar [data-tab="chat"]');
  await tab();
  await draft.fill("half a thought");
  const onPhone = await show({ path: "Note.md", passages: passages.slice(0, 2) });
  same("on a phone the document is put in front", [onPhone.shown, await sheet(), await phone.evaluate(() => window.vesselNext.documents.path)], [true, false, "Note.md"]);
  same("with the passage in sight", await phone.$eval("mark.next-shown, .cm-shown", (e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight && r.right <= innerWidth; }), true);
  same("and nothing wider than the screen", await phone.evaluate(() => [...document.querySelectorAll("#preview, .cm-scroller")].every((e) => !e.clientWidth || e.scrollWidth <= e.clientWidth)), true);
  await pause(500);      // the sheet slides away
  if (shots) await phone.screenshot({ path: path.join(shots, "phone.png") });
  same("there is a way back", await phone.locator("#show-back").isVisible(), true);
  await tab();
  same("one tap is the chat again, its draft kept", [await sheet(), await draft.inputValue()], [true, "half a thought"]);
  same("up, the chat is enough: the box need not have the focus", (await show({ path: "Note.md", quote: "The end." })).shown, true);
  same("for the same document too the sheet goes", await sheet(), false);
  same("on the document, a phone is not moved", (await show({ path: "Other.md" })).shown, false);
  await phone.click("#show-back").catch(() => {});
  await phone.evaluate(() => document.querySelector("#morning-btn").click());
  await phone.locator("main > .mo").waitFor();
  await tab();
  same("on a phone the chat's sheet over the Morning page", [(await show({ path: "Note.md", passages: passages.slice(0, 2) })).shown, await phone.locator("main > .mo").isHidden(), await sheet()], [true, true, false]);
  await phone.click("#show-back");
  await pause(600);
  same("and back to the Morning page", await phone.locator("main > .mo").isVisible(), true);
  await phone.evaluate(() => document.querySelector("#morning-btn").click());
  await tab();
  same("the Morning page is put in front of the chat's sheet", [(await show({ morning: true, row: "three" })).shown, await phone.locator('.mo-shown[data-row="needs:three"]').isVisible(), await sheet(), await phone.locator("#show-back").isVisible()], [true, true, false, true]);
  same("the three are one under the other, inside the screen", await phone.$$eval(".mo-chosen li, .mo-chosen li *, .mo-things .mo-acts *", (all) => [all.length > 3, all.every((e) => e.getBoundingClientRect().right <= innerWidth)]), [true, true]);
  if (shots) { await phone.evaluate(() => { document.querySelector(".mo").scrollTop = 0; }); await phone.screenshot({ path: path.join(shots, "phone-morning.png") }); }
  await phone.click("#show-back");
  await pause(500);
  same("and Back is the document", await phone.locator("main > .mo").isHidden(), true);
  await phone.evaluate(() => document.querySelector("#morning-btn").click());
  await phone.click('.mo [data-key="talk:needs:disk"]');
  await phone.locator('.mo [data-key="draft:needs:disk"]').click();
  same("a Talk box on a phone", [(await show({ path: "Note.md", passages: passages.slice(0, 2) })).shown, await phone.evaluate(() => document.activeElement === document.body)], [true, true]);
  await phone.click('.tabbar [data-tab="comments"]');
  same("nor behind another sheet", await why({ path: "Other.md" }), [false, "on that small screen something was over the document"]);
  await phone.close();

  // ---- an upright tablet, where the chat is beside the page ----
  const tablet = await browser.newPage({ viewport: { width: 820, height: 1100 }, hasTouch: true, isMobile: true });
  await tablet.addInitScript(() => localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'));
  tablet.on("pageerror", (e) => errors.push(e.message));
  await tablet.goto(base + "next?doc=Other.md");
  await tablet.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  if (!await tablet.locator(".chat textarea").isVisible()) await tablet.click('.top [data-part="chat"]');
  await tablet.locator(".chat textarea").click();
  await tablet.locator(".chat textarea").fill("on the tablet");
  const onTablet = await show({ path: "Note.md", passages: passages.slice(0, 2) });
  same("on a tablet the page moves beside the chat, which keeps the focus", [onTablet.shown,
    await tablet.evaluate(() => [!!document.activeElement.closest(".chat"), document.activeElement.value])], [true, [true, "on the tablet"]]);
  await tablet.close();
  await pause(500);
  same("no page open", await why({ path: "Note.md" }), [false, "no page of the writer was open"]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relay.closeAllConnections();
  relay.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? JSON.stringify(failures, null, 1) : "all passed");
process.exit(failures.length ? 1 : 0);
