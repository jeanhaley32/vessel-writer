// Browser test: the next page's proposed changes (static/next/comment-marks.js, comments.js, comment-peek.js), with no relay.
//   node tests/next_proposals.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextprop-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "", WRITER_ASSISTANT_NAME: "Rodin" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning",
  "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const listed = async (p, archived = 0) => (await send("GET", `api/comments?path=${encodeURIComponent(p)}&archived=${archived}`)).comments;
const stored = async (p) => (await send("GET", `api/doc?path=${encodeURIComponent(p)}`)).content;
const propose = (p, quote, proposal, more) => send("POST", "api/comments", { path: p, quote, proposal, author: "rodin", ...more }).then((r) => r.id);
// Waits for what `read` says to be `want`, and answers with what it said last, so a failure shows it.
async function becomes(read, want, ms = 8000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
  return got;
}

const TEXT = "# Note\n\nThe quick brown fox.\n\nA second line to change.\n\nThe third line goes.\n\nThe fourth stays put.\n\nthe cat and the dog\n";
const MARKED = "# Marked\n\nTwo parts, **alpha** and **beta**. More text.\n\nSee [the guide](https://example.com/a_b) first.\n\n- one item\n- **Label:** the second item\n\nThe first **half** of a line.\n\nThis is where **it** ends.\n";
const MARKUP = '<img src=x onerror="window.hit=1"><script>window.hit=1</script> **not bold**';
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: TEXT + "An earlier line.\n" });
  const { hash } = await send("GET", "api/doc?path=Note.md");
  await send("POST", "api/doc/replace", { path: "Note.md", content: TEXT, base_hash: hash });      // which keeps what it replaced
  await send("PUT", "api/doc", { path: "Other.md", content: "Another document.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  async function open(options, doc = "Note.md") {
    const page = await (await browser.newContext(options)).newPage();
    // threads start folded, and what is tested is inside them
    await page.addInitScript(() => { setInterval(() => document.querySelectorAll(".comments .thread.folded .fold").forEach((b) => b.click()), 80); });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next?doc=" + doc, { waitUntil: "load" });
    await page.waitForFunction((x) => window.vesselNext?.documents.path === x, doc);
    return page;
  }
  const page = await open({ viewport: { width: 1440, height: 860 } });
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  const thread = (id) => page.locator(`.comments [data-thread="${id}"]`);
  const resolved = (id) => page.locator(`.comments [data-resolved="${id}"]`);
  const all = (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((n) => n.textContent), selector);
  const shows = (id) => Promise.all([all(`.cm-content .cm-proposed[data-comment="${id}"]`), all(`.cm-content .cm-proposal[data-comment="${id}"]`)])
    .then(([old, now]) => [old.join(""), now.join("")]);
  const rendered = (id) => Promise.all([all(`#preview mark[data-comment="${id}"] del.next-struck`), all(`#preview ins.next-proposal[data-comment="${id}"]`)])
    .then(([old, now]) => [old.join(""), now.join("")]);
  const change = (scope) => scope.locator(".proposed-change").evaluate((el) => [el.querySelector("del").textContent, el.querySelector("ins").textContent]);
  const toast = () => page.evaluate(() => (document.querySelector("#toast").hidden ? "" : document.querySelector("#toast").textContent));
  const line = (has) => page.locator(".cm-line", { hasText: has }).first();
  const select = async (has, skip, length) => {
    await line(has).click();
    await page.keyboard.press("Home");
    for (let i = 0; i < skip; i++) await page.keyboard.press("ArrowRight");
    for (let i = 0; i < length; i++) await page.keyboard.press("Shift+ArrowRight");
  };

  // ---- one arrives ----
  await page.click('.top [data-part="comments"]');      // shut: what arrives out of sight is announced
  const fox = await propose("Note.md", "quick brown", "slow red", { line: 3 });
  same("its arrival is announced as a proposal", await becomes(() => page.evaluate(() => (document.querySelector("#arrival").hidden ? ""
    : document.querySelector("#arrival span").textContent)), "Proposes: quick brown → slow red"), "Proposes: quick brown → slow red");
  same("in the editor: the old words struck, the new beside them", await becomes(() => shows(fox), ["quick brown", "slow red"]), ["quick brown", "slow red"]);
  same("and they look it", await page.evaluate(() => [getComputedStyle(document.querySelector(".cm-proposed")).textDecorationLine,
    getComputedStyle(document.querySelector(".cm-proposal")).textDecorationLine, !!document.querySelector(".cm-proposal").closest(".cm-proposed")]),
  ["line-through", "none", false]);
  same("the document is not changed by showing it", [await text(), await stored("Note.md")], [TEXT, TEXT]);
  await page.click('.top [data-part="comments"]');
  await thread(fox).locator(".accept").waitFor();
  same("the thread says what is proposed", [await thread(fox).locator(".kind").textContent(), await change(thread(fox)),
    await thread(fox).locator(".decide button").allTextContents()], ["Proposed change", ["quick brown", "slow red"], ["Reject", "Accept"]]);
  await shot("proposal");

  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  same("in the rendered view, before and after", await becomes(() => rendered(fox), ["quick brown", "slow red"]), ["quick brown", "slow red"]);
  await shot("rendered");
  same("and the old words' strike does not reach the new", await page.evaluate(() => !document.querySelector(".next-proposal").closest("mark, del")), true);
  await page.click("#preview ins.next-proposal");
  await page.waitForSelector(`.comments [data-thread="${fox}"].flash`);
  await page.click("#preview-toggle button");

  const card = page.locator(".comment-peek");
  await page.mouse.move(5, 500);
  await page.locator(`.cm-content .cm-proposal[data-comment="${fox}"]`).hover();
  await card.waitFor({ state: "visible" });
  same("the card of a resting pointer shows before and after", await change(card), ["quick brown", "slow red"]);
  await page.mouse.move(5, 500);

  // ---- a quote with markdown in it ----
  await send("PUT", "api/doc", { path: "Marked.md", content: MARKED });
  const drawn = await open({ viewport: { width: 1200, height: 800 } }, "Marked.md");
  const inView = (id) => drawn.evaluate((i) => [[...document.querySelectorAll(`#preview mark[data-comment="${i}"] del`)].map((n) => n.textContent).join(""),
    document.querySelector(`#preview ins[data-comment="${i}"]`)?.textContent ?? ""], id);
  if (!await drawn.locator("#preview h1").isVisible()) await drawn.click("#preview-toggle button");
  await drawn.waitForSelector("#preview h1");
  for (const [what, quote, want] of [
    ["bold", "Two parts, **alpha** and **beta**. More text.", "Two parts, alpha and beta. More text."],
    ["a link", "See [the guide](https://example.com/a_b) first.", "See the guide first."],
    ["a list item", "- **Label:** the second item", "Label: the second item"],
  ]) {
    const id = await propose("Marked.md", quote, "new words");
    same(`a proposal quoting ${what} is struck in the rendered view`, await becomes(() => inView(id), [want, "new words"]), [want, "new words"]);
  }
  const half = await propose("Marked.md", "half** of", "part** of");
  same("one that cannot be placed is said in its block", await becomes(() => inView(half), ["", "Proposed here: part** of"]), ["", "Proposed here: part** of"]);
  same("which is the paragraph it is about", await drawn.evaluate((i) => document.querySelector(`#preview ins[data-comment="${i}"]`).closest("p").textContent.startsWith("The first"), half), true);
  const gone = await propose("Marked.md", "it** ends", "");
  same("so is a deletion", await becomes(() => inView(gone), ["", "Proposed here: a deletion"]), ["", "Proposed here: a deletion"]);
  if (shots) await drawn.screenshot({ path: path.join(shots, "marked.png") });
  await drawn.close();

  // ---- not over an earlier version ----
  await page.click("#versions button");
  await page.locator("#versions .versions button:not([disabled])").first().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  same("nothing is decided over an earlier version", await thread(fox).locator(".accept").isVisible(), false);
  await page.click("#version-bar .back");
  await shot("back");
  await thread(fox).locator(".accept").waitFor();

  // ---- accept ----
  await select("fourth stays", 0, 0);
  const accepted = TEXT.replace("quick brown", "slow red");
  await thread(fox).locator(".accept").click();
  same("accept puts the change into the document", await becomes(text, accepted), accepted);
  same("and it is stored", await becomes(() => stored("Note.md"), accepted), accepted);
  // the caret is where it was, so the keys reach the editor
  await page.keyboard.press("Control+z");
  same("one undo takes the whole change back", await becomes(text, TEXT), TEXT);
  await page.keyboard.press("Control+y");
  same("and one redo makes it again", await becomes(text, accepted), accepted);
  same("the thread is resolved, as accepted", [await becomes(async () => (await listed("Note.md", 1)).map((c) => [c.id, c.decision, c.decided_by]), [[fox, "accepted", "jean"]]),
    await becomes(() => thread(fox).count(), 0), await shows(fox)], [[[fox, "accepted", "jean"]], 0, ["", ""]]);
  await page.click(".show-resolved ui-switch");
  same("and says by whom", [await resolved(fox).locator("small").textContent(), await change(resolved(fox))], ["Accepted by You", ["quick brown", "slow red"]]);

  // ---- reject ----
  const second = await propose("Note.md", "second line", "2nd line", { text: "Shorter?" });
  await thread(second).locator(".reject").waitFor();
  await thread(second).locator("textarea").fill("Why shorter?");
  await thread(second).locator("textarea").press("Enter");
  same("it can be talked over first", await becomes(async () => (await listed("Note.md"))[0]?.replies.map((r) => r.text), ["Why shorter?"]), ["Why shorter?"]);
  await thread(second).locator(".reject").click();
  same("reject records it", await becomes(() => resolved(second).locator("small").textContent().catch(() => ""), "Rejected by You"), "Rejected by You");
  same("and leaves the text", [await text(), await stored("Note.md")], [accepted, accepted]);
  same("and keeps what was said", await resolved(second).locator(".message p").allTextContents(), ["Shorter?", "Why shorter?"]);

  // ---- a decision made elsewhere ----
  const elsewhere = await propose("Note.md", "fourth", "4th");
  await thread(elsewhere).waitFor();
  await send("POST", "api/comments/decide", { path: "Note.md", id: elsewhere, decision: "rejected", by: "rodin" });
  same("is followed", await becomes(() => resolved(elsewhere).locator("small").textContent().catch(() => ""), "Rejected by Rodin"), "Rejected by Rodin");

  // ---- the server cannot be told ----
  const unsent = await propose("Note.md", "fourth stays", "fourth stays, stays");
  await thread(unsent).locator(".accept").waitFor();
  await page.route("**/api/comments/decide", (route) => route.abort());
  await thread(unsent).locator(".accept").click();
  same("an accept that cannot be recorded takes its change back", [await becomes(() => toast().then((t) => t.startsWith("Not accepted")), true), await text()], [true, accepted]);
  same("and the proposal stays open, shown again", [await becomes(() => shows(unsent), ["fourth stays", "fourth stays, stays"]), (await listed("Note.md")).map((c) => c.id)],
    [["fourth stays", "fourth stays, stays"], [unsent]]);
  await page.unroute("**/api/comments/decide");
  await thread(unsent).locator(".reject").click();
  await becomes(() => thread(unsent).count(), 0);

  // ---- the text was edited meanwhile ----
  const third = await propose("Note.md", "third line goes", "third line went");
  await becomes(() => shows(third), ["third line goes", "third line went"]);
  await select("third line", 9, 0);
  await page.keyboard.type(" very");
  const edited = accepted.replace("third line goes", "third very line goes");
  same("edited inside, it no longer shows as a change to make", [await text(), await becomes(() => shows(third), ["", ""])], [edited, ["", ""]]);
  await thread(third).locator(".accept").click();
  same("accept refuses with a notice", await becomes(() => toast().then((t) => t.startsWith("Not accepted: the text it would change")), true), true);
  await pause(1600);
  same("the text is as typed and the proposal still open, about the old words", [await text(), await stored("Note.md"), (await listed("Note.md")).map((c) => [c.quote, c.decision ?? null])],
    [edited, edited, [["third line goes", null]]]);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Note.md");
  await thread(third).locator(".accept").click();
  same("and after a reload it still refuses", [await becomes(() => toast().then((t) => t.startsWith("Not accepted")), true), await text()], [true, edited]);
  await thread(third).locator(".reject").click();
  await becomes(() => thread(third).count(), 0);

  // ---- an empty proposal ----
  const cut = await propose("Note.md", "The fourth stays put.\n\n", "");
  await thread(cut).locator(".accept").waitFor();
  const looks = () => page.evaluate((id) => getComputedStyle(document.querySelector(`.cm-proposed-gone[data-comment="${id}"]`)).textDecorationColor
    !== getComputedStyle(document.querySelector(`.cm-proposed-gone[data-comment="${id}"]`)).color, cut);
  same("a deletion is shown as one, with nothing beside it", await becomes(() => page.evaluate((id) => [document.querySelectorAll(`.cm-proposed-gone[data-comment="${id}"]`).length > 0,
    document.querySelectorAll(".cm-proposal").length], cut), [true, 0]), [true, 0]);
  same("in a look of its own", await looks(), true);
  await thread(cut).locator(".accept").click();
  const without = edited.replace("The fourth stays put.\n\n", "");
  same("and accepting it deletes the passage", [await becomes(text, without), await becomes(() => stored("Note.md"), without)], [without, without]);

  // ---- the owner proposes ----
  await select("second line", 2, 11);
  await page.keyboard.press("Control+Alt+m");
  await page.waitForSelector(".composer .propose:not([hidden])");
  await page.click(".composer .propose ui-switch");
  const box = page.locator(".composer textarea.proposal");
  same("Propose a change has the selected text to edit", await box.inputValue(), "second line");
  same("in place of the kind", [await page.locator(".composer ui-select").isVisible(), await page.locator(".composer [type=submit]").textContent()], [false, "Propose"]);
  await page.click(".composer [type=submit]");
  same("unchanged, it is not posted", [await page.locator(".composer .failed").isVisible(), (await listed("Note.md")).length], [true, 0]);
  await box.fill("2nd row");
  await shot("composer");
  await box.press("Control+Enter");
  const own = await becomes(async () => (await listed("Note.md")).map((c) => [c.author, c.quote, c.proposal, c.text, c.kind, c.line]),
    [["jean", "second line", "2nd row", "", "proposal", 5]]);
  same("it posts the quote and the proposal", own, [["jean", "second line", "2nd row", "", "proposal", 5]]);
  const mine = (await listed("Note.md"))[0].id;
  same("and shows as any other", await becomes(() => shows(mine), ["second line", "2nd row"]), ["second line", "2nd row"]);
  await thread(mine).locator(".reject").click();
  await becomes(() => thread(mine).count(), 0);

  // a word that is there twice is widened until it says which one
  await select("the cat and", 12, 3);
  await page.keyboard.press("Control+Alt+m");
  await page.click(".composer .propose ui-switch");
  const widened = await box.inputValue();
  same("a passage that reads in two places is widened to one", [widened.includes("the"), widened.length > 3, (await text()).split(widened).length - 1], [true, true, 1]);
  await box.fill(widened.replace(/the(?!.*the)/s, "one"));
  await box.press("Control+Enter");
  await becomes(async () => (await listed("Note.md")).length, 1);
  const dog = (await listed("Note.md"))[0];
  await thread(dog.id).locator(".accept").click();
  const dogged = without.replace("and the dog", "and one dog");
  same("and accepting changes the one that was selected", await becomes(text, dogged), dogged);

  // the switch off again posts an ordinary comment
  await select("second line", 2, 11);
  await page.keyboard.press("Control+Alt+m");
  await page.click(".composer .propose ui-switch");
  await page.click(".composer .propose ui-switch");
  same("switched off, the second box goes", await box.count(), 0);
  await page.click(".composer .cancel");

  // ---- what is proposed is only text ----
  const evil = await propose("Note.md", "second line", MARKUP, { text: "Try this" });
  same("markup is drawn as written in the editor", await becomes(() => shows(evil), ["second line", MARKUP]), ["second line", MARKUP]);
  same("and in the thread", await change(thread(evil)), ["second line", MARKUP]);
  await page.mouse.move(5, 500);
  await page.locator(`.cm-content .cm-proposal[data-comment="${evil}"]`).hover();
  await card.waitFor({ state: "visible" });
  same("and on the card", await change(card), ["second line", MARKUP]);
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  same("and in the rendered view", await becomes(() => rendered(evil), ["second line", MARKUP]), ["second line", MARKUP]);
  same("where nothing in it becomes an element or runs", [await page.locator(".next-proposal *, .cm-proposal *, .proposed-change img, .proposed-change script, .comment-peek img").count(),
    await page.evaluate(() => window.hit)], [0, undefined]);
  await thread(evil).locator(".accept").click();
  const marked = dogged.replace("second line", MARKUP);
  same("accepted from the rendered view, it goes in as written", [await becomes(text, marked), await page.evaluate(() => window.hit)], [marked, undefined]);
  await page.click("#preview-toggle button");

  // ---- of two copies, the one on its line ----
  await send("PUT", "api/doc", { path: "Twice.md", content: "Said twice.\n\nSomething between.\n\nSaid twice.\n" });
  await page.evaluate(() => window.vesselNext.documents.open("Twice.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Twice.md");
  const later = await propose("Twice.md", "Said twice.", "Said again.", { line: 5 });
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview p");
  const struckIn = () => page.evaluate((id) => [...document.querySelectorAll("#preview p")].map((p) => !!p.querySelector(`mark[data-comment="${id}"]`)), later);
  same("the rendered view strikes the copy the proposal is about", await becomes(struckIn, [false, false, true]), [false, false, true]);
  await thread(later).locator(".accept").click();
  same("which is the one accept changes", await becomes(text, "Said twice.\n\nSomething between.\n\nSaid again.\n"),
    "Said twice.\n\nSomething between.\n\nSaid again.\n");
  await page.click("#preview-toggle button");

  // ---- on a phone ----
  await send("PUT", "api/doc", { path: "Phone.md", content: "A line for the phone.\n" });
  await propose("Phone.md", "the phone", "a small screen");
  const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, "Phone.md");
  await phone.locator('.tabbar [data-tab="comments"]').tap();
  await phone.locator(".comments .accept").waitFor();
  same("Accept and Reject are big enough for a finger", await phone.evaluate(() => [...document.querySelectorAll(".comments .decide button")]
    .map((b) => b.getBoundingClientRect()).map((r) => r.height >= 40 && r.width >= 40 && r.right <= innerWidth)), [true, true]);
  if (shots) await phone.screenshot({ path: path.join(shots, "phone.png") });

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
