// Browser test: the next page's comments (static/next/comment-store.js, comment-marks.js, comments.js), with no relay.
//   node tests/next_comments.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextcomm-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "", WRITER_ASSISTANT_NAME: "Rodin" };
const start = () => spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning",
  "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
let server = start();
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const listed = async (p, archived = 0) => (await send("GET", `api/comments?path=${encodeURIComponent(p)}&archived=${archived}`)).comments;
const post = (p, text, more) => send("POST", "api/comments", { path: p, text, author: "rodin", ...more }).then((r) => r.id);
// Waits for what `read` says to be `want`, and answers with what it said last, so a failure shows it.
async function becomes(read, want, ms = 6000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
  return got;
}

const FILLER = Array.from({ length: 60 }, (_, i) => `Filler paragraph ${i}.`).join("\n\n");
const TEXT = `# Note\n\nThe quick brown fox.\n\nA second line to comment on.\n\n${FILLER}\n\nThe last words are far down.\n`;
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: TEXT });
  await send("PUT", "api/doc", { path: "Other.md", content: "Another document.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  // Threads start folded. The steps before the ones about folding are about what is in a thread, so there every thread is
  // unfolded as it appears.
  await page.addInitScript(() => {
    setInterval(() => { if (!localStorage.getItem("test_folds")) document.querySelectorAll(".comments .thread.folded .fold").forEach((b) => b.click()); }, 80);
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const load = async (p = "Note.md") => {
    await page.goto(base + "next?doc=" + p, { waitUntil: "load" });
    await page.waitForFunction((x) => window.vesselNext?.documents.path === x, p);
  };
  await load();
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  const marks = (id) => page.evaluate((i) => [...document.querySelectorAll(`.cm-content [data-comment="${i}"]`)].map((n) => n.textContent).join(""), id);
  const marked = (what, id, want) => becomes(() => marks(id), want).then((got) => same(what, got, want));
  const quotes = () => page.locator(".comments .thread .quote").allTextContents();
  const threads = (what, want) => becomes(quotes, want).then((got) => same(what, got, want));
  const thread = (id) => page.locator(`.comments [data-thread="${id}"]`);
  const badge = () => page.evaluate(() => { const b = document.querySelector('.top [data-part="comments"] .count'); return b.hidden ? "" : b.textContent; });
  const focused = () => page.evaluate(() => { const el = document.activeElement; return el.matches(".cm-content") ? "editor" : `${el.tagName} ${el.className}`; });
  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  const line = (has) => page.locator(".cm-line", { hasText: has }).first();
  // Puts the caret `skip` characters into the line that has `has`, then selects `length` characters.
  const select = async (has, skip, length = 0) => {
    await page.evaluate(() => { window.vesselNext.documents.active.view.scrollDOM.scrollTop = 0; });      // the editor draws only what is near the view
    await line(has).click();
    await page.keyboard.press("Home");
    for (let i = 0; i < skip; i++) await page.keyboard.press("ArrowRight");
    for (let i = 0; i < length; i++) await page.keyboard.press("Shift+ArrowRight");
  };

  // ---- a comment on the selection ----
  await select("quick brown", 4, 11);
  await page.keyboard.press("Control+Alt+m");
  await page.waitForFunction(() => document.activeElement?.matches(".comments .composer textarea"));
  same("Ctrl Alt M opens a box with the selection", await page.locator(".composer blockquote").textContent(), "quick brown");
  same("which fits the pane", await page.evaluate(() => { const box = document.querySelector(".comments .composer").getBoundingClientRect();
    return [...document.querySelectorAll(".comments .composer :is(textarea, button)")].filter((el) => el.offsetParent).every((el) => el.getBoundingClientRect().right <= box.right); }), true);
  await shot("composer");
  await page.keyboard.type("Too quick?");
  await page.click(".composer ui-select button");
  await page.click('.composer ui-select-item[value="flag"]');
  await page.click(".composer textarea"); await page.keyboard.press("Control+Enter");
  await threads("it is a thread", ["quick brown"]);
  const first = (await listed("Note.md"))[0];
  same("and is stored as written", [first.quote, first.line, first.kind, first.author, first.text], ["quick brown", 3, "flag", "jean", "Too quick?"]);
  await marked("and a mark in the editor", first.id, "quick brown");
  same("of its kind", await page.locator(`.cm-content [data-comment="${first.id}"]`).getAttribute("class"), "cm-comment-mark vw-comment-flag");
  same("with who, what and kind", [await thread(first.id).locator(".who b").textContent(), await thread(first.id).locator(".message p").textContent(),
    await thread(first.id).locator(".kind").textContent()], ["You", "Too quick?", "Flag"]);
  same("counted on the button", await badge(), "1");
  same("the box is gone and the caret back in the text", [await page.locator(".composer").isVisible(), await focused()], [false, "editor"]);

  // the passage menu, which without a relay has only Comment and Copy
  await select("second line", 2, 11);
  await line("second line").click({ button: "right", position: { x: 60, y: 8 } });
  await page.waitForSelector('#passage-menu ui-menu-item[value="comment"]');
  same("the menu without a relay", await page.locator("#passage-menu ui-menu-item:visible").allTextContents(), ["Comment on this", "Copy"]);
  await page.click('#passage-menu ui-menu-item[value="comment"]');
  await page.waitForFunction(() => document.activeElement?.matches(".comments .composer textarea"));
  await page.keyboard.type("Second thoughts");
  // another document and back: what was being written stays with its own
  await page.evaluate(() => window.vesselNext.documents.open("Other.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  same("another document shows none of it", [await becomes(quotes, []), await page.locator(".composer").isVisible(), await badge()], [[], false, ""]);
  await page.evaluate(() => window.vesselNext.documents.open("Note.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  same("and it is there on the way back", await page.locator(".composer textarea").inputValue(), "Second thoughts");
  await page.click(".composer [type=submit]");
  await threads("threads are in the order of the text", ["quick brown", "second line"]);
  same("posted by the button, the caret is back in the text too", await becomes(focused, "editor"), "editor");
  const second = (await listed("Note.md"))[1];
  await marked("the second is marked", second.id, "second line");

  // ---- marks follow the text ----
  await select("quick brown", 0);
  await page.keyboard.type("Now: ");
  await marked("a mark follows typing before it", first.id, "quick brown");
  await select("quick brown", 14);
  await page.keyboard.type(" very");
  await marked("and typing inside it", first.id, "quick very brown");
  same("the server follows the saved text", await becomes(async () => (await listed("Note.md"))[0].quote, "quick very brown"), "quick very brown");

  // deleted text hides its comment, undo brings it back
  await select("second line", 2, 11);
  await page.keyboard.press("Backspace");
  await threads("a comment whose text is deleted leaves the page", ["quick very brown"]);
  same("and the count", await badge(), "1");
  same("the server is told", await becomes(async () => !!(await listed("Note.md"))[1].detached_at, true), true);
  await page.keyboard.press("Control+z");
  await marked("undo brings the mark back", second.id, "second line");
  await threads("and the thread", ["quick very brown", "second line"]);
  same("and the server is told again", await becomes(async () => !!(await listed("Note.md"))[1].detached_at, false), false);

  // ---- arriving while the writer types ----
  await select("Filler paragraph 0", 0);
  await page.keyboard.press("End");
  const caret = () => page.evaluate(() => { const r = getSelection().getRangeAt(0).getClientRects()[0]; return Math.round(r.top); });
  const top = await caret();
  const typing = page.keyboard.type(" abcdefghijklmnopqrstuvwxyz", { delay: 110 });
  await pause(600);
  const live = await post("Note.md", "From Rodin while you type", { quote: "The quick", line: 3 });
  await pause(900);
  same("an arrival waits while you type", [await marks(live), await thread(live).count()], ["", 0]);
  await typing;
  await marked("and lands at the pause", live, "The quick");
  same("without moving the caret or the focus", [await caret(), await focused(), (await text()).includes("Filler paragraph 0. abcdefghijklmnopqrstuvwxyz\n")],
    [top, "editor", true]);
  await page.keyboard.type("!");
  same("and typing goes on where it was", (await text()).includes("abcdefghijklmnopqrstuvwxyz!\n"), true);
  same("the assistant is named", await thread(live).locator(".who b").textContent(), "Rodin");

  // the assistant's notes
  await send("POST", "api/comments/meta", { path: "Note.md", summary: "Mostly about a fox.", thinking: "Reading on" });
  same("notes are shown", await becomes(() => page.locator(".comments .notes p").allTextContents(), ["Mostly about a fox.", "Reading on"]), ["Mostly about a fox.", "Reading on"]);

  // ---- replies ----
  await thread(first.id).locator("textarea").fill("Yes, too quick.");
  await thread(first.id).locator("textarea").press("Enter");
  same("a reply is stored", await becomes(async () => (await listed("Note.md"))[0].replies.map((r) => [r.author, r.text]), [["jean", "Yes, too quick."]]),
    [["jean", "Yes, too quick."]]);
  await thread(first.id).locator("textarea").click();
  await page.keyboard.type("half written");
  await page.keyboard.press("ArrowLeft");
  await send("POST", "api/comments/reply", { path: "Note.md", id: first.id, text: "Agreed.", author: "rodin" });
  await post("Note.md", "Above the one being answered", { quote: "Note", line: 1 });
  same("replies arrive, each once", await becomes(() => thread(first.id).locator(".message p").allTextContents(), ["Too quick?", "Yes, too quick.", "Agreed."]),
    ["Too quick?", "Yes, too quick.", "Agreed."]);
  await becomes(() => page.locator(".comments .thread").count(), 4);
  await page.keyboard.type("_");
  same("and the reply being written keeps its caret", await thread(first.id).locator("textarea").inputValue(), "half writte_n");
  await page.keyboard.press("Escape");
  same("Escape goes back to the text", await focused(), "editor");
  await shot("threads");

  // ---- from the thread to the text, and back ----
  const far = await post("Note.md", "Right at the end", { quote: "The last words" });
  await becomes(() => thread(far).count(), 1);
  const before = await page.evaluate(() => [window.vesselNext.documents.active.view.state.selection.main.head, window.vesselNext.documents.active.view.scrollDOM.scrollTop]);
  await thread(far).locator(".quote").click();
  await page.waitForSelector(".cm-content .cm-comment-mark.flash");
  await page.waitForFunction((top) => window.vesselNext.documents.active.view.scrollDOM.scrollTop > top, before[1], { timeout: 4000 }).catch(() => {});
  const after = await page.evaluate(() => [window.vesselNext.documents.active.view.state.selection.main.head, window.vesselNext.documents.active.view.scrollDOM.scrollTop]);
  same("a click on a thread scrolls to its text and leaves the caret", [after[0] === before[0], after[1] > before[1]], [true, true]);
  await page.click('.top [data-part="comments"]');
  await pause(200);
  same("the pane hides", await page.getAttribute('.top [data-part="comments"]', "aria-pressed"), "false");
  await send("POST", "api/comments/reply", { path: "Note.md", id: far, text: "Still there?", author: "rodin" });
  same("news marks the button", await page.waitForSelector('.top [data-part="comments"] .unread:not([hidden])', { timeout: 3000 }).then(() => true, () => false), true);
  await page.click(`.cm-content [data-comment="${far}"]`);
  await page.waitForSelector(`.comments [data-thread="${far}"].flash`);
  same("a click on a mark shows its thread and leaves the caret in the text",
    [await page.getAttribute('.top [data-part="comments"]', "aria-pressed"), await focused()], ["true", "editor"]);

  // ---- resolve, show resolved, restore ----
  await thread(far).locator(".resolve").click();
  same("resolve takes it off the page", [await becomes(() => thread(far).count(), 0), await becomes(() => marks(far), "")], [0, ""]);
  same("which is not shown until asked", [await page.locator(".resolved").isVisible(), await page.locator(".show-resolved span").textContent()], [false, "Show resolved (1)"]);
  await page.click(".show-resolved ui-switch");
  same("the switch shows it", await page.locator(`.resolved [data-resolved="${far}"] .message p`).first().textContent(), "Right at the end");
  const within = await page.evaluate((id) => {
    const pane = document.querySelector(".comments").getBoundingClientRect(), button = document.querySelector(`.resolved [data-resolved="${id}"] button`).getBoundingClientRect();
    return button.right <= pane.right && button.width > 20;
  }, far);
  same("with its Restore button in reach", within, true);
  await page.locator(`.resolved [data-resolved="${far}"] button`).click();
  same("restore brings it back", [await becomes(() => thread(far).count(), 1), await becomes(() => marks(far), "The last words"), (await listed("Note.md", 1)).length], [1, "The last words", 0]);
  await send("POST", "api/comments/resolve", { path: "Note.md", id: far });
  same("a resolve from elsewhere is followed", await becomes(() => thread(far).count(), 0), 0);

  // ---- renames keep the comments ----
  const ids = () => page.evaluate(() => [...document.querySelectorAll(".comments .thread")].map((t) => t.dataset.thread).sort());
  const count = () => ids().then((all) => all.length);
  const detached = async (p, id) => !!(await listed(p)).find((c) => c.id === id)?.detached_at;
  const gone = await post("Note.md", "On text that will go", { quote: "Filler paragraph 1." });      // by its quote alone
  await becomes(() => thread(gone).count(), 1);
  const had = await count(), stored = (await listed("Note.md")).length;
  await select("Filler paragraph 1.", 0, 19);
  await page.keyboard.press("Backspace");
  await becomes(count, had - 1);
  await page.evaluate(() => window.vesselNext.files.move("f:Note.md", "Renamed.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Renamed.md");
  await marked("a renamed document keeps its marks", first.id, "quick very brown");
  same("and its threads, the hidden one still hidden", [await becomes(count, had - 1), (await listed("Renamed.md")).length,
    await becomes(() => detached("Renamed.md", gone), true)], [had - 1, stored, true]);
  await pause(700);      // the new session's stream has to be listening to hear of it
  await send("POST", "api/move", { old: "Renamed.md", new: "Again.md", kind: "document" });
  await page.waitForFunction(() => window.vesselNext.documents.path === "Again.md");
  await marked("so does one renamed from elsewhere", first.id, "quick very brown");
  await post("Again.md", "After the move", { quote: "Filler paragraph 2." });
  same("and new ones arrive on the new path", await becomes(count, had), had);

  // ---- detached in an earlier session ----
  await pause(1500);
  await load("Again.md");
  same("text still gone at the next opening: put away", await becomes(async () => (await listed("Again.md", 1)).some((c) => c.id === gone), true), true);
  await page.click(".show-resolved ui-switch");
  await page.locator(`.resolved [data-resolved="${gone}"] button`).click();
  same("restored, it is listed without a mark", [await becomes(() => thread(gone).locator(".lost").isVisible(), true), await marks(gone)], [true, ""]);
  await pause(1200);
  same("and stays", (await listed("Again.md")).some((c) => c.id === gone), true);

  // ---- the rendered view ----
  const rendered = (id) => page.evaluate((i) => [...document.querySelectorAll(`#preview mark[data-comment="${i}"]`)].map((n) => n.textContent).join(""), id);
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  same("the rendered view has the marks", await becomes(() => rendered(first.id), "quick very brown"), "quick very brown");
  const across = await post("Again.md", "Across a bold run", { quote: "Filler paragraph 3.\n\nFiller paragraph 4." });
  same("one that arrives is marked there, across blocks", await becomes(() => rendered(across), "Filler paragraph 3.Filler paragraph 4."),
    "Filler paragraph 3.Filler paragraph 4.");
  const piece = page.locator(`#preview mark[data-comment="${first.id}"]`);      // its first words are under another comment too
  await piece.click({ position: { x: (await piece.boundingBox()).width - 8, y: 8 } });
  same("a click on one lights its thread", await page.waitForSelector(`.comments [data-thread="${first.id}"].flash`, { timeout: 3000 }).then(() => true, () => false), true);
  await page.locator("#preview p", { hasText: "Filler paragraph 7." }).click({ clickCount: 3 });
  await page.keyboard.press("Control+Alt+m");
  await page.waitForFunction(() => document.activeElement?.matches(".comments .composer textarea"));
  await page.keyboard.type("From the reading view");
  await page.keyboard.press("Control+Enter");
  const seventh = (await text()).split("\n").indexOf("Filler paragraph 7.") + 1;
  const fromPreview = await becomes(async () => (await listed("Again.md")).filter((c) => c.text === "From the reading view").map((c) => [c.quote, c.line]), [["Filler paragraph 7.", seventh]]);
  same("a comment can be written there, on its line", fromPreview, [["Filler paragraph 7.", seventh]]);
  await shot("preview");
  await thread(across).locator(".resolve").click();
  same("a resolved one loses its mark there", await becomes(() => rendered(across), ""), "");
  await page.evaluate(() => window.addEventListener("copy", (e) => { window.copied = e.clipboardData.getData("text/plain"); }));
  await page.locator("#preview p", { hasText: "Filler paragraph 8." }).click({ clickCount: 3 });
  await page.locator("#preview p", { hasText: "Filler paragraph 8." }).click({ button: "right" });
  await page.click('#passage-menu ui-menu-item[value="copy"]');
  same("the menu copies from the rendered view", await becomes(() => page.evaluate(() => window.copied?.trim()), "Filler paragraph 8."), "Filler paragraph 8.");
  await page.click("#preview-toggle button");

  // ---- a server restart ----
  const marksBefore = await marks(first.id), threadsBefore = await count();
  server.kill("SIGKILL");
  await pause(500);
  server = start();
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await post("Again.md", "After the restart", { quote: "Filler paragraph 10." });
  same("after a restart the comments are read again", [await becomes(count, threadsBefore + 1, 20000), await becomes(() => marks(first.id), marksBefore)],
    [threadsBefore + 1, marksBefore]);

  // ---- comment text is only text ----
  const bad = '<img src=x onerror="window.hit=1"><script>window.hit=1</script>';
  const evil = await post("Again.md", bad, { quote: "Filler paragraph 9.", kind: '"><img src=x>' });
  await send("POST", "api/comments/reply", { path: "Again.md", id: evil, text: bad, author: "rodin" });
  await send("POST", "api/comments/meta", { path: "Again.md", summary: bad, thinking: bad });
  await post("Again.md", "quoting markup", { quote: bad });
  await thread(evil).locator(".message").nth(1).waitFor();
  same("markup in a comment is cleaned as the chat cleans it: no picture from outside, no script, nothing run",
    [await thread(evil).locator("img, script, [onerror]").count(), await page.evaluate(() => window.hit)], [0, undefined]);

  // ---- and is drawn as the chat draws a reply ----
  const rich = await post("Again.md", "Use `fmt.Errorf`:\n\n```go\nreturn fmt.Errorf(\"line %d\", n)\n```\n\n- one\n- two\n\n[a link](https://example.com)", { quote: "Filler paragraph 8." });
  await thread(rich).locator(".reply pre code").waitFor({ timeout: 8000 });
  same("a comment's code, list and link are drawn", await thread(rich).evaluate((el) =>
    [el.querySelector(".reply p code")?.textContent, el.querySelector(".reply pre code")?.textContent.trim(), el.querySelectorAll(".reply li").length, el.querySelector(".reply a")?.getAttribute("href")]),
  ["fmt.Errorf", 'return fmt.Errorf("line %d", n)', 2, "https://example.com"]);
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  await pause(600);
  same("and nothing in it runs", [await page.evaluate(() => window.hit), await page.locator(".comments img, .comments script").count()], [undefined, 0]);
  // folding: a thread goes down to one line, and says when it holds something unread
  {
    await page.evaluate(() => { localStorage.setItem("test_folds", "1"); localStorage.removeItem("vwn_comment_threads"); });
    await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path);
    const text = await page.evaluate(() => window.vesselWriter.getContent());
    const quote = text.split("\n").find((line) => line.trim().length > 8).trim().slice(0, 8);
    const made = await send("POST", "api/comments", { path: await page.evaluate(() => window.vesselNext.documents.path), quote, text: "Fold me", author: "jean", kind: "note" });
    const id = made.id ?? made.comment?.id;
    const card = page.locator(`.thread[data-thread="${id}"]`);
    if (await page.getAttribute('.top [data-part="comments"]', "aria-pressed") !== "true") await page.click('.top [data-part="comments"]');
    await card.waitFor({ state: "visible", timeout: 8000 });
    same("a thread starts folded, as one line, and its own author sees no unread mark",
      [await card.locator(".fold").getAttribute("aria-expanded"), await card.locator(".messages").isVisible(), (await card.locator(".folded-line").innerText()).includes("1 message"),
        await card.locator(".unread").isVisible()], ["false", false, true, false]);
    await send("POST", "api/comments/reply", { path: await page.evaluate(() => window.vesselNext.documents.path), id, text: "An answer", author: "rodin" });
    same("a reply to it shows as unread", await card.locator(".unread").waitFor({ state: "visible", timeout: 8000 }).then(() => true, () => false), true);
    await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path);
    if (await page.getAttribute('.top [data-part="comments"]', "aria-pressed") !== "true") await page.click('.top [data-part="comments"]');
    await card.waitFor({ state: "visible", timeout: 8000 });
    same("folded and unread still, after a reload", [await card.locator(".messages").isVisible(), await card.locator(".unread").isVisible()], [false, true]);

    // resting the mouse on a thread brings its line into view
    const others = page.locator(".thread:not(.resolved)");
    await card.hover(); await pause(700);
    same("resting on a thread lights its text in the document", await page.locator(`.cm-comment-mark.flash[data-comment="${id}"], #preview mark.flash[data-comment="${id}"]`).count() > 0, true);

    // its mark in the text unfolds it, and only it
    const foldedBefore = await others.evaluateAll((cards) => cards.filter((c) => c.classList.contains("folded")).length);
    await page.locator(`.cm-comment-mark[data-comment="${id}"]:visible, #preview mark[data-comment="${id}"]:visible`).first().click();
    await card.locator(".messages").waitFor({ state: "visible", timeout: 5000 });
    same("asked for from the text, that thread unfolds, read, and no other does",
      [await card.locator(".message").count(), await card.locator(".unread").isVisible(), await others.evaluateAll((cards) => cards.filter((c) => c.classList.contains("folded")).length)],
      [2, false, foldedBefore - 1]);
    await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path);
    if (await page.getAttribute('.top [data-part="comments"]', "aria-pressed") !== "true") await page.click('.top [data-part="comments"]');
    await card.waitFor({ state: "visible", timeout: 8000 });
    same("what was unfolded stays unfolded", await card.locator(".messages").isVisible(), true);
    await card.locator(".fold").click();
    same("and folds again by hand", await card.locator(".messages").isVisible(), false);
  }

  // the list says which documents have open comments, and how many
  await page.waitForSelector("ui-tree-item .noted", { timeout: 8000 }).catch(() => {});
  same("a row in the list carries its count of open comments", await page.locator("ui-tree-item .noted").first().innerText().then((t) => Number(t) > 0, () => false), true);

  // ---- from the rendered view, across formatting ----
  await send("PUT", "api/doc", { path: "Format.md", content: "# Format\n\nA **bold** start, then a plain tail to hold on to.\n\nx**y**z**w**\n\nsoft wrapped\nover two lines\n" });
  await load("Format.md");
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  const onPreview = async (has, note) => {
    await page.locator("#preview p", { hasText: has }).click({ clickCount: 3 });
    await page.keyboard.press("Control+Alt+m");
    await page.waitForFunction(() => document.activeElement?.matches(".comments .composer textarea"));
    await page.keyboard.type(note);
    await page.keyboard.press("Control+Enter");
    return becomes(async () => (await listed("Format.md")).filter((c) => c.text === note).length, 1).then(async () => (await listed("Format.md")).find((c) => c.text === note));
  };
  const spans = await onPreview("start, then", "Across the bold");
  same("a selection across formatting is anchored by its longest run", [spans.quote, spans.line], ["start, then a plain tail to hold on to.", 3]);
  same("its thread appears with that quote", await becomes(quotes, [spans.quote]), [spans.quote]);
  same("and its mark shows in Preview", await becomes(() => rendered(spans.id), spans.quote), spans.quote);
  const wrapped = await onPreview("soft wrapped", "Over a line break");
  same("a selection over a line break is found where it starts", [wrapped.quote.replace(/\s+/g, " "), wrapped.line], ["soft wrapped over two lines", 7]);
  await page.locator("#preview p", { hasText: "xyzw" }).click({ clickCount: 3 });
  await page.keyboard.press("Control+Alt+m");
  same("one that is nowhere in the source is refused with a notice", [await page.locator("#toast").innerText().then((t) => t.startsWith("No comment made")),
    await page.locator(".composer").isVisible()], [true, false]);

  // ---- a pointer resting on a highlight ----
  await send("PUT", "api/doc", { path: "Peek.md", content: "# Peek\n\nThe first line here.\n\nThe other line here.\n" });
  const talked = await post("Peek.md", "How it began", { quote: "first line" });
  await send("POST", "api/comments/reply", { path: "Peek.md", id: talked, text: "The **last** word", author: "rodin" });
  const single = await post("Peek.md", "Only <img src=x onerror=\"window.hit=1\"> this", { quote: "other line", author: "jean" });
  await load("Peek.md");
  const card = page.locator(".comment-peek");
  const says = () => card.evaluate((el) => (el.hidden ? null : [el.querySelector(".who b").textContent, el.querySelector(".reply, p").textContent.trim(), el.querySelector("small")?.textContent ?? ""]));
  const onMark = (id) => page.locator(`.cm-content [data-comment="${id}"], #preview mark[data-comment="${id}"]`).locator("visible=true").first();
  const away = async () => { await page.mouse.move(5, 500); await pause(450); };
  await onMark(talked).waitFor();
  await page.mouse.move(5, 500);
  await onMark(talked).hover(); await pause(200);
  same("a pointer passing over a highlight shows nothing", await says(), null);
  same("resting on it shows the last message, and how many there are", await becomes(says, ["Rodin", "The last word", "2 messages"]), ["Rodin", "The last word", "2 messages"]);
  same("drawn as a comment is", await card.locator(".reply strong").textContent(), "last");
  same("by the highlight, on the page", await page.evaluate((id) => {
    const at = document.querySelector(`.cm-content [data-comment="${id}"]`).getBoundingClientRect(), box = document.querySelector(".comment-peek").getBoundingClientRect();
    return box.top >= at.bottom && box.top - at.bottom < 10 && box.left >= 0 && box.right <= innerWidth;
  }, talked), true);
  await shot("peek");
  await card.hover(); await pause(450);
  same("it stays while the pointer is on it", (await says())?.[0], "Rodin");
  await away();
  same("and goes when the pointer leaves both", await says(), null);
  await onMark(single).hover();
  same("one message is shown with no count, as text that runs nothing", [await becomes(async () => (await says())?.[2], ""), (await says())?.[0],
    await card.locator("img, script, [onerror]").count(), await page.evaluate(() => window.hit)], ["", "You", 0, undefined]);
  await onMark(talked).click(); await pause(100);
  same("a click hides it and opens the thread as before", [await says(), await page.waitForSelector(`.comments [data-thread="${talked}"].flash`, { timeout: 3000 }).then(() => true, () => false)], [null, true]);
  await away();
  await onMark(talked).evaluate((el) => el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "touch", clientX: el.getBoundingClientRect().x + 2, clientY: el.getBoundingClientRect().y + 2 })));
  await pause(800);
  same("a finger gets no card", await says(), null);
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview mark[data-comment]");
  await page.mouse.move(5, 500);
  await onMark(talked).hover();
  same("the same in the rendered view", await becomes(says, ["Rodin", "The last word", "2 messages"]), ["Rodin", "The last word", "2 messages"]);
  await send("POST", "api/comments/resolve", { path: "Peek.md", id: talked });
  same("a comment resolved meanwhile takes its card with it", await becomes(says, null), null);

  // ---- a line that does not break stays in its box ----
  const LONG = "a line of code that goes on ".repeat(30);
  await send("PUT", "api/doc", { path: "Wide.md", content: "# Wide\n\nOne here.\n\nTwo here.\n\nThree here.\n" });
  for (const [quote, said] of [["One", "```\n" + LONG + "\n```"], ["Two", "- in a list\n\n      " + LONG], ["Three", "| " + "wide | ".repeat(40) + "\n| " + "--- | ".repeat(40)]]) await post("Wide.md", said, { quote });
  await page.evaluate(() => window.vesselNext.documents.open("Wide.md"));
  const parts = page.locator(".comments .threads .reply :is(pre, table)");
  await becomes(() => parts.count(), 3);
  await page.evaluate(() => document.querySelectorAll(".comments .thread.folded .fold").forEach((fold) => fold.click()));
  await parts.last().waitFor({ state: "visible" });
  same("comments with a long line of code or a wide table keep to the pane", await page.evaluate(() => {
    const scroll = document.querySelector(".comments .scroll"), right = scroll.getBoundingClientRect().right;
    scroll.scrollLeft = 500;
    return [scroll.scrollLeft, [...scroll.querySelectorAll(".thread, .message, .reply")].every((el) => el.getBoundingClientRect().right <= right), scroll.querySelector("pre").scrollWidth <= scroll.querySelector("pre").clientWidth];
  }), [0, true, true]);
  await shot("long-line");

  // ---- a long selection is quoted by whole characters ----
  const KEPT = "x".repeat(499);      // the emoji after it straddles the cut
  await send("PUT", "api/doc", { path: "Long.md", content: KEPT + "😀 and after.\n" });
  const long = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  long.on("pageerror", (e) => errors.push(e.message));
  await long.goto(base + "next?doc=Long.md", { waitUntil: "load" });
  await long.waitForFunction(() => window.vesselNext?.documents.path === "Long.md");
  const quoted = async () => (await listed("Long.md"))?.map((c) => c.quote);
  const commentOn = async (words) => {
    await long.keyboard.press("Control+Alt+m");
    await long.waitForFunction(() => document.activeElement?.matches(".comments .composer textarea"));
    await long.keyboard.type(words); await long.keyboard.press("Control+Enter");
  };
  await long.click(".cm-content"); await long.keyboard.press("Control+a");
  await commentOn("On the text");
  same("a quote cut in the editor keeps no half of an emoji", await becomes(quoted, [KEPT]), [KEPT]);
  same("and is found in the text", await becomes(() => long.evaluate(() => [...document.querySelectorAll(".cm-content .cm-comment-mark")].map((n) => n.textContent).join("")), KEPT), KEPT);
  await long.click("#preview-toggle button");
  await long.waitForSelector("#preview p");
  await long.evaluate(() => getSelection().selectAllChildren(document.querySelector("#preview p")));
  await commentOn("On the rendered view");
  same("nor does one cut in the rendered view", await becomes(quoted, [KEPT, KEPT]), [KEPT, KEPT]);
  await long.close();

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
