// Browser test: the next page's Code view (static/next/code-tour.js), with a stand-in page for VS Code, a stand-in for
// its extension (the tour's stream, and "shown") and one for the relay. Everything in the tours is invented.
//   node tests/next_code_tour.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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

const listen = async (server) => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); return `http://127.0.0.1:${server.address().port}`; };

// VS Code: a page with something to type in. It keeps the folders it was loaded with.
const loads = [];
const vscode = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname !== "/") { res.writeHead(404).end(); return; }
  loads.push(url.searchParams.get("folder"));
  res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>stand-in</title><body>stand-in editor <input id=box>");
});
const relay = http.createServer((req, res) => {
  const open = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
  if (req.url.startsWith("/stream")) { res.writeHead(200, { "content-type": "text/event-stream", ...open }).write(": hello\n\n"); return; }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { if (raw) said.push(JSON.parse(raw)); res.writeHead(200, open).end("{}"); });
});
const said = [];
const [vscodeUrl, relayUrl] = [await listen(vscode) + "/", await listen(relay)];

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextcode-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log",
  LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_RELAY_CHAT: relayUrl, WRITER_ASSISTANT_NAME: "Helper", WRITER_VSCODE_URL: vscodeUrl };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_ON", "WRITER_FEATURES_OFF", "WRITER_TOKEN"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
// Waits for a value, and answers with what there is in the end, so a failure shows it.
async function until(get, want, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(await get()) === JSON.stringify(want)) return want;
  return get();
}

// The extension: it answers each stop it has not yet answered, as `answer` says, or not at all while that is null.
let answer = { ok: true };
const extension = new AbortController();
async function follow() {
  const reader = (await fetch(base + "api/tour/stream", { signal: extension.signal })).body.getReader(), decoder = new TextDecoder();
  let held = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    held += decoder.decode(value, { stream: true });
    const events = held.split("\n\n");
    held = events.pop();
    for (const event of events) {
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      const tour = data && JSON.parse(data.slice(6)).tour;
      if (tour?.state === "open" && answer) await send("POST", "api/tour/shown", { id: tour.id, n: tour.at, ...answer });
    }
  }
}

const stop = (n, title) => ({ title, note: `Note on \`part${n}\`.`, file: `src/part${n}.py`, lines: [n, n + 2] });
const tour = (repo = "/srv/example/widgets", more = {}) => ({ id: "t1", title: "The widget cache", repo, base: "HEAD~1",
  stops: [stop(1, "Where the cache is made"), stop(2, "Where it is read"), stop(3, "Where it is emptied")], ...more });

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const NOTE = "# Note\n\nThe first line.\n";
  await send("PUT", "api/doc", { path: "Note.md", content: NOTE });
  await send("PUT", "api/doc", { path: "Other.md", content: "# Other\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  async function open(url, options = { viewport: { width: 1600, height: 950 } }) {
    const context = await browser.newContext(options), page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    const asked = [];
    page.on("request", (r) => asked.push(r.url()));
    await page.goto(base + url, { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext);
    return Object.assign(page, { asked });
  }

  // ---- switched off: nothing of it is loaded or in the page ----
  let page = await open("next?code");
  await pause(600);
  same("off, there is no button and no view", [await page.locator("#code-btn").count(), await page.locator(".tour").count()], [0, 0]);
  same("nothing of it is asked for", page.asked.filter((u) => u.includes("code-tour") || u.includes("api/tour")), []);
  await page.context().close();

  // ---- on, with no tour ----
  await send("POST", "api/features", { set: { code: true, morning: true } });
  page = await open("next?doc=Note.md");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const address = () => page.evaluate(() => location.search);
  const text = (selector) => page.locator(selector).innerText();
  const count = () => text(".tour-count");
  const next = page.locator(".tour-strip button", { hasText: "Next" }), back = page.locator(".tour-strip button", { hasText: "Back" });
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  const inert = () => page.evaluate(() => ({ document: document.querySelector("#work").inert, code: document.querySelector("main > .tour").inert,
    morning: document.querySelector("main > .mo")?.inert ?? null }));
  const editorText = () => page.evaluate(() => window.vesselNext.documents.active.content);
  const says = () => page.locator(".tour-says").isVisible().then((on) => (on ? text(".tour-says span") : ""));
  same("Code sits beside Today and Morning", await page.evaluate(() => { const [a, b, c] = ["#today", "#morning-btn", "#code-btn"].map((s) => document.querySelector(s).getBoundingClientRect());
    return [Math.abs(a.top - c.top) < 2, c.left > b.right - 1]; }), [true, true]);
  same("VS Code is not loaded before it is asked for", loads, []);
  await page.click("#code-btn");
  await page.waitForSelector("main > .tour", { state: "visible" });
  same("it is at ?code", [await address(), await page.title()], ["?code", "Code · Writer"]);
  same("VS Code is there all the same, with no folder", await until(async () => loads, [null]), [null]);
  same("and nothing is said of tours", await says(), "");
  same("with no strip", await page.locator(".tour-strip").isVisible(), false);
  same("the frame has a title and may use the clipboard", await page.$eval(".tour-frame", (f) => [f.title, f.allow, f.getAttribute("src")]), ["VS Code", "clipboard-read; clipboard-write", vscodeUrl]);
  same("the document underneath is out of reach", await inert(), { document: true, code: false, morning: false });
  await page.keyboard.type("typed at the cover");
  await page.keyboard.press("Control+Shift+P");
  same("and nothing typed reaches it", await editorText(), NOTE);

  // ---- the chat beside it ----
  const box = page.locator(".chat textarea");
  if (!await box.isVisible()) await page.click('.top [data-part="chat"]');
  await box.fill("still here?");
  await box.press("Enter");
  same("the chat takes what is typed and sends it", await until(async () => said.length, 1), 1);
  same("and the view stays", await page.locator("main > .tour").isVisible(), true);
  await box.click();
  const shown = await send("POST", "api/show", { path: "Note.md", quote: "first line" });
  same("showing a passage is not done under the view, and why is said", [shown.shown, shown.reason], [false, "the Code view was up, over the document"]);

  // ---- a tour, put elsewhere ----
  const extending = follow().catch(() => {});
  await pause(300);
  await send("POST", "api/tour", tour());
  await page.waitForSelector(".tour-strip", { state: "visible" });
  same("the strip has the title, the place and the stop", [await text(".tour-title"), await count(), await text(".tour-stop")], ["The widget cache", "1 of 3", "Where the cache is made"]);
  same("VS Code opens the tour's folder", await until(async () => loads, [null, "/srv/example/widgets"]), [null, "/srv/example/widgets"]);
  same("the line is gone", await says(), "");
  same("Back is off on the first stop", [await back.getAttribute("aria-disabled"), await next.getAttribute("aria-disabled")], ["true", "false"]);
  const frame = page.frameLocator(".tour-frame");
  await frame.locator("#box").fill("left as it is");
  await next.click();
  same("Next goes on", await until(count, "2 of 3"), "2 of 3");
  same("to the server too", (await send("GET", "api/tour")).tour.at, 2);
  same("the focus stays on the button", await focused(), "Next");
  await page.keyboard.press("Enter");
  same("and Enter goes on again", await until(count, "3 of 3"), "3 of 3");
  same("Next is off on the last, and keeps the focus", [await next.getAttribute("aria-disabled"), await focused()], ["true", "Next"]);
  await next.click({ force: true });      // pressed all the same: nothing is to happen
  await back.click();
  same("Back goes back", await until(count, "2 of 3"), "2 of 3");
  same("VS Code was not loaded again for any stop", [loads.length, await frame.locator("#box").inputValue()], [2, "left as it is"]);
  await shot("code-light");

  // ---- the list of stops ----
  await page.click('.tour-strip button:has-text("Stops")');
  await page.waitForSelector(".tour-stops li", { state: "visible" });
  same("every stop is listed, the one in hand marked", await page.$$eval(".tour-stops li button", (all) => all.map((b) => [b.textContent, b.getAttribute("aria-current")])),
    [["1Where the cache is made", null], ["2Where it is read", "step"], ["3Where it is emptied", null]]);
  await page.click(".tour-stops li:nth-child(3) button");
  same("choosing one goes there and closes the list", [await until(count, "3 of 3"), await until(() => page.locator(".tour-stops").isVisible(), false)], ["3 of 3", false]);

  // ---- changes made elsewhere, and what VS Code says ----
  await send("POST", "api/tour/go", { n: 1 });
  same("a move made elsewhere is followed", await until(count, "1 of 3"), "1 of 3");
  answer = { ok: false, why: "no such file" };
  await next.click();
  same("what VS Code could not do is said", await until(says, "VS Code: no such file"), "VS Code: no such file");
  answer = { ok: true };
  await next.click();
  same("and goes when it can", await until(says, ""), "");
  answer = null;
  await back.click();
  same("no answer is not said as a failure", await until(says, "VS Code did not answer in 6 seconds, so whether it is showing there is not known"),
    "VS Code did not answer in 6 seconds, so whether it is showing there is not known");
  answer = { ok: true };
  await send("POST", "api/tour", tour("/srv/example/gears", { id: "t2", title: "The gear table" }));
  same("another tour's folder is opened", await until(async () => loads.at(-1), "/srv/example/gears"), "/srv/example/gears");
  same("with its title", await until(() => text(".tour-title"), "The gear table"), "The gear table");

  // ---- hidden and kept ----
  let loaded = loads.length;
  await page.click("#code-btn");
  same("its button gives the document back", [await page.locator("main > .tour").isVisible(), await address(), (await inert()).document], [false, "?doc=Note.md", false]);
  same("VS Code is kept", await page.locator(".tour-frame").count(), 1);
  await page.goBack();
  same("Back returns to it", [await until(() => page.locator("main > .tour").isVisible(), true), await address()], [true, "?code"]);
  await page.goBack();
  same("and Back again to the document", [await until(() => page.locator("main > .tour").isVisible(), false), (await inert()).document], [false, false]);
  await page.click("#code-btn");
  same("it was not loaded again", loads.length, loaded);
  await page.click('ui-tree-item[value="f:Other.md"] ui-tree-item-label');
  same("a document chosen in the list takes it away", [await until(() => page.locator("main > .tour").isVisible(), false), await address(), (await inert()).document], [false, "?doc=Other.md", false]);

  // ---- with the Morning page ----
  await page.click("#morning-btn");
  await page.click("#code-btn");
  same("Code over Morning: one of them is up", [await page.locator("main > .mo").isVisible(), await page.locator("main > .tour").isVisible(), await address()], [false, true, "?code"]);
  same("with the document still out of reach", await inert(), { document: true, code: false, morning: false });
  await page.click("#morning-btn");
  same("Morning over Code, the same", [await page.locator("main > .mo").isVisible(), await page.locator("main > .tour").isVisible(), await address()], [true, false, "?morning"]);
  same("and Morning is within reach", [(await inert()).morning, (await inert()).document, await page.title().then((t) => t.startsWith("Morning"))], [false, true, true]);
  await page.click("#morning-btn");
  same("and the document after both", [(await inert()).document, await address()], [false, "?doc=Other.md"]);

  // ---- ended ----
  await page.click("#code-btn");
  await page.waitForSelector(".tour-strip", { state: "visible" });
  await page.click('.tour-strip button:has-text("End")');
  same("End ends it", [await until(() => page.locator(".tour-strip").isVisible(), false) || "", await page.locator(".tour-strip").isVisible(), loads.length],
    ["", false, loaded]);
  await page.emulateMedia({ colorScheme: "dark" });
  await send("POST", "api/tour", tour("/srv/example/gears", { id: "t3" }));
  await page.waitForSelector(".tour-strip", { state: "visible" });
  await pause(800);
  await shot("code-dark");
  same("nothing was typed into any document", (await send("GET", "api/doc?path=Note.md")).content, NOTE);

  // ---- reloaded at its address, with a document to open again underneath ----
  await page.goto(base + "next?code", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  await page.waitForSelector(".tour-strip", { state: "visible" });
  same("a reload stays on the view, over the document", [await page.locator("main > .tour").isVisible(), await address(), (await inert()).document, await page.title()],
    [true, "?code", true, "Code · Writer"]);
  loaded = loads.length;

  // ---- a window made narrow ----
  await page.setViewportSize({ width: 860, height: 800 });
  const why = await until(says, "VS Code and its tours need a bigger screen, with a mouse and keyboard.");      // once the page has heard
  same("narrow, there is no button and it says why", [await page.locator("#code-btn").isVisible(), why,
    await page.locator(".tour-frame").isVisible(), await page.locator(".tour-strip").isVisible()], [false, "VS Code and its tours need a bigger screen, with a mouse and keyboard.", false, false]);
  await page.setViewportSize({ width: 1600, height: 950 });
  same("wide again, it is as it was", [await until(() => page.locator(".tour-frame").isVisible(), true), await page.locator("#code-btn").isVisible(), loads.length], [true, true, loaded]);
  await page.context().close();

  // ---- a tour is waiting: VS Code starts out of sight ----
  const early = loads.length;
  page = await open("next?doc=Note.md");
  await page.waitForSelector(".cm-content");
  await page.click(".cm-content");
  same("with a tour open, VS Code is started before Code is pressed", await until(async () => loads.length, early + 1), early + 1);
  await page.keyboard.type("Typed meanwhile. ");
  same("unseen, out of reach, and without the focus", [await page.locator("main > .tour").isVisible(), await page.locator("main > .tour").evaluate((t) => t.inert),
    await page.locator(".cm-content").evaluate((e) => e.contains(document.activeElement)), await address()], [false, true, true, "?doc=Note.md"]);
  same("at its full size", await page.locator(".tour-frame").evaluate((f) => f.getBoundingClientRect().width > 500), true);
  await page.click("#code-btn");
  same("pressed, the same one is on show", [await until(() => page.locator(".tour-frame").isVisible(), true), await page.locator("main > .tour").evaluate((t) => t.inert), loads.length],
    [true, false, early + 1]);
  await page.context().close();

  // ---- no tour: the workspace's own folder ----
  await send("POST", "api/tour/end");
  const shelf = fs.mkdtempSync(path.join(root, "shelf-")), mill = fs.mkdtempSync(path.join(root, "mill-"));
  const made = [];
  for (const name of ["Shelf", "Mill"]) made.push(await send("POST", "api/workspaces", { name, items: [{ kind: "doc", path: name === "Shelf" ? "Note.md" : "Other.md" }] }));
  await send("POST", "api/workspaces/" + made[0].id, { root: shelf });
  page = await open("next?code");
  await page.waitForSelector(".tour-frame");
  const pick = async (name) => { await page.click("#ws-menu button"); await page.locator("#ws-menu ui-menu-radio-item", { hasText: name }).click();
    await page.waitForSelector("#ws-menu ui-menu-content", { state: "hidden" }); };
  await pick("Shelf");
  same("choosing a workspace opens its folder", await until(async () => loads.at(-1), shelf), shelf);
  same("and the view stays, without a word", [await page.locator("main > .tour").isVisible(), await says()], [true, ""]);
  await pick("Mill");
  same("one without a folder says so and keeps what is there", [await until(says, "This workspace has no code folder yet."), loads.at(-1)], ["This workspace has no code folder yet.", shelf]);
  await page.click('.tour-says button:has-text("Choose its folder")');
  await page.locator("#name input").fill(path.join(root, "nowhere"));
  await page.keyboard.press("Enter");
  await page.waitForSelector("text=there is no folder");
  await page.click('.tour-says button:has-text("Choose its folder")');
  await page.locator("#name input").fill(mill);
  await page.keyboard.press("Enter");
  same("given one, it is opened and kept", [await until(async () => loads.at(-1), mill), (await send("GET", "api/workspaces")).workspaces[1].root, await until(says, "")], [mill, mill, ""]);
  await send("POST", "api/tour", tour("/srv/example/gears", { id: "t9" }));
  same("a tour borrows the space", await until(async () => loads.at(-1), "/srv/example/gears"), "/srv/example/gears");
  await send("POST", "api/tour/end");
  same("and gives it back", await until(async () => loads.at(-1), mill), mill);
  await page.click("#ws-menu button");
  same("the workspace's menu has it too", await page.locator("#ws-menu ui-menu-item", { hasText: "Code folder…" }).count(), 1);
  await page.keyboard.press("Escape");
  await page.context().close();
  await send("POST", "api/tour", tour("/srv/example/gears", { id: "t10" }));

  // ---- code in the conversation ----
  page = await open("next?doc=Note.md");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");
  if (!await page.locator(".chat textarea").isVisible()) await page.click('.top [data-part="chat"]');
  const lines = { file: "/srv/example/gears/src/part1.py", lines: [3, 4] }, looks = () => send("POST", "api/code/show", lines);
  await page.bringToFront();
  await page.evaluate(() => { document.querySelector("#editor .cm-content").focus(); });
  same("the assistant moves nothing while the owner writes", (await looks()).reason, "the cursor was in the document, not the chat");
  await page.click(".chat textarea");
  same("from the chat it brings Code up, and says VS Code is not known to follow", (await looks()).shown, null);
  same("with the cursor left in the chat", await page.evaluate(() => [location.search, document.querySelector("main > .tour").inert, document.activeElement.matches(".chat textarea")]), ["?code", false, true]);
  await page.locator(".tour-frame").contentFrame().locator("#box").click();
  same("nor while they are in VS Code", (await looks()).reason, "the cursor was in VS Code, not the chat");
  same("lines asked about are taken from there", (await send("POST", "api/code/ask", { ...lines, text: "def gear():\n    return 3\n" })).taken, true);
  same("they wait above the box, which has the cursor", [await text(".quoted blockquote"), await page.evaluate(() => document.activeElement.matches(".chat textarea"))],
    ["/srv/example/gears/src/part1.py, lines 3 to 4\ndef gear():\n    return 3", true]);
  const sent = said.length;
  await page.keyboard.type("Why three?");
  await page.keyboard.press("Enter");
  same("and go with the question", await until(async () => said.slice(sent).map((m) => [m.text, m.quote]), [["Why three?", "/srv/example/gears/src/part1.py, lines 3 to 4\ndef gear():\n    return 3"]]),
    [["Why three?", "/srv/example/gears/src/part1.py, lines 3 to 4\ndef gear():\n    return 3"]]);
  await page.click("#code-btn");
  same("with Code put away no page takes them", (await send("POST", "api/code/ask", { ...lines, text: "x" })).taken, false);
  await page.context().close();

  // ---- a small screen and a touch screen ----
  const before = loads.length;
  for (const [what, options] of [["narrow", { viewport: { width: 800, height: 900 } }], ["touch", { viewport: { width: 1200, height: 900 }, hasTouch: true, isMobile: true }]]) {
    page = await open("next?code", options);
    await page.waitForSelector("main > .tour", { state: "visible" });
    same(`${what}: no button, no VS Code, and a word why`, [await page.locator("#code-btn").isVisible(), await page.locator(".tour-frame").count(), await page.locator(".tour-says span").innerText()],
      [false, 0, "VS Code and its tours need a bigger screen, with a mouse and keyboard."]);
    await page.click('.tour-says button:has-text("Back to the document")');
    same(`${what}: and a way back`, await page.locator("main > .tour").isVisible(), false);
    await page.context().close();
  }
  same("VS Code was not asked for there", loads.length, before);

  extension.abort();
  await extending;
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  extension.abort();
  server.kill();
  for (const s of [vscode, relay]) { s.closeAllConnections(); s.close(); }
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
