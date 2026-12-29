// Browser test: the journal's Today button on the next page (static/next/journal.js).
//   node tests/next_journal.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextjournal-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p)))?.content;
const documents = async () => (await send("GET", "api/structure?all=1")).documents.map((d) => d.path).sort();
// Waits for a stored text, and answers with what is there in the end, so a failure shows it.
async function storedAs(p, want, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (await stored(p).catch(() => null) === want) break;
  return stored(p);
}

// a fixed morning, so that "today" and "yesterday" do not depend on when this runs
const NOW = new Date(2027, 0, 2, 9, 0, 0), TODAY = "journal/2027/2027-01-02.md", LAST = "journal/2026/2026-12-31.md", OLDER = "journal/2026/2026-12-30.md";
const HEADING = "Saturday, January 2, 2027", FRESH = `# ${HEADING}\n\n- [ ] `;
const was = "# Thursday\n\n- [x] done\n- [ ] call the bank\n    - about the card\n- [o] lunch\n- [!] file it\n- a note\n";
const outside = { "Todo.md": "- [ ] not the journal's\n", "notes/2027-01-01.md": "- [ ] nor this\n", "journal/ideas.md": "- [ ] not a day\n" };

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  for (const [p, content] of Object.entries({ ...outside, [LAST]: was, [OLDER]: "- [ ] older\n" })) await send("PUT", "api/doc", { path: p, content });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await context.clock.setFixedTime(NOW);
  const page = await context.newPage();
  const errors = [], writes = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (/api\/(doc|mkdir)$/.test(r.url()) && r.method() !== "GET") writes.push(JSON.parse(r.postData()).path); });
  await page.goto(base + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = () => page.waitForFunction((want) => window.vesselNext.documents.path === want, TODAY, { timeout: 8000 }).then(() => TODAY, () => page.evaluate(() => window.vesselNext.documents.path));
  const toast = async () => (await page.locator("#toast").isVisible()) ? (await page.locator("#toast").innerText()).replace(/\n/g, "") : "";

  await page.waitForSelector("#today", { state: "visible" });
  same("Today sits beside the workspace picker", await page.evaluate(() => { const a = document.querySelector(".ws-bar .ws-pick").getBoundingClientRect(), b = document.querySelector("#today").getBoundingClientRect();
    return [Math.abs(a.top - b.top) < 2, b.left > a.right, a.width > b.width]; }), [true, true, true]);
  await shot("today-button");

  // the first press makes the page, and offers what the last one left open
  await page.click("#today");
  same("Today opens today's page", await open(), TODAY);
  same("made with the day for its heading and an empty task", await stored(TODAY), FRESH);
  same("and shown in the list", await page.waitForSelector(`ui-tree-item[value="f:${TODAY}"]`, { timeout: 5000 }).then(() => true, () => false), true);      // the list is read again after the page opens
  await page.waitForSelector("#toast button");
  same("the last page's open tasks are offered", await toast(), "2 unfinished tasks from Thursday, December 31.Bring forward");
  same("nothing has been moved yet", [await stored(LAST), writes], [was, ["journal/2027", TODAY]]);

  // a second press opens the same one
  await page.evaluate(() => window.vesselNext.documents.open("Todo.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Todo.md");
  writes.length = 0;
  await page.click("#today");
  same("again opens the same page", await open(), TODAY);
  same("which is made once", [writes, (await documents()).filter((p) => p.startsWith("journal/2027/"))], [[], [TODAY]]);

  // bringing forward
  await page.waitForSelector("#toast button");
  await page.click("#toast button");
  const brought = `# ${HEADING}\n\n- [ ] call the bank\n    - about the card\n- [!] file it\n`;
  same("open tasks come into today, with what is under them, over the empty one", await storedAs(TODAY, brought), brought);
  same("and are marked as moved where they were", await storedAs(LAST, was.replace("[ ] call", "[>] call").replace("[!] file", "[>] file")), was.replace("[ ] call", "[>] call").replace("[!] file", "[>] file"));
  await page.click(".cm-content");
  await page.keyboard.press("Control+z");
  same("it is an edit like any other, which can be undone", await storedAs(TODAY, FRESH), FRESH);
  await page.keyboard.press("Control+y");
  await storedAs(TODAY, brought);
  writes.length = 0;
  await page.evaluate(() => { document.querySelector("#toast").hidden = true; });
  await page.click("#today");
  await pause(800);
  same("with nothing left open, nothing is offered", [await toast(), writes], ["", []]);
  same("older pages and everything outside the journal are as they were",
    await Promise.all([OLDER, ...Object.keys(outside)].map(stored)), ["- [ ] older\n", ...Object.values(outside)]);
  same("no document was made outside journal/", await documents(), [...Object.keys(outside), OLDER, LAST, TODAY].sort());

  // today cannot be saved: the last page keeps its tasks open
  await send("PUT", "api/doc", { path: LAST, content: "- [ ] kept\n", external: true });
  await page.click("#today");
  await page.waitForSelector("#toast button");
  const refused = (route) => (route.request().method() === "PUT" && JSON.parse(route.request().postData()).path === TODAY ? route.fulfill({ status: 500, body: "no" }) : route.continue());
  await page.route("**/api/doc", refused);
  await page.click("#toast button");
  await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("not marked"), null, { timeout: 15000 }).catch(() => {});
  same("tasks that could not be saved in today stay open where they were", [await toast(), await stored(LAST)],
    [`The tasks are in today, which is not saved yet, so ${LAST} was not marked.`, "- [ ] kept\n"]);
  await page.unroute("**/api/doc", refused);
  same("and today has them once it can be saved", await storedAs(TODAY, brought + "- [ ] kept\n", 40000), brought + "- [ ] kept\n");
  await send("PUT", "api/doc", { path: TODAY, content: brought, external: true });
  await page.waitForFunction(() => !window.vesselNext.documents.active.content.includes("kept"));

  // asked for and then left: nothing moves
  await send("PUT", "api/doc", { path: LAST, content: "- [ ] again\n", external: true });
  await page.click("#today");
  await page.waitForSelector("#toast button");
  await page.evaluate(() => window.vesselNext.documents.open("Todo.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Todo.md");
  writes.length = 0;
  await page.click("#toast button");
  await pause(600);
  same("away from today's page, nothing is moved", [await toast(), writes, await stored(LAST), await stored("Todo.md")], ["Open today's page first, then try again.", [], "- [ ] again\n", outside["Todo.md"]]);

  // the list in a window of its own has no editor: the writer's window shows the page, and the tasks still move
  const [list] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => window.vesselNext.parts.open("documents"))]);
  list.on("pageerror", (e) => errors.push(e.message));
  await list.waitForSelector("#today", { state: "visible" });
  await list.click("#today");
  same("from the list's window, today opens in the writer's", await open(), TODAY);
  await list.waitForSelector("#toast button");
  await list.click("#toast button");
  same("and the tasks can be brought forward there", [await storedAs(TODAY, brought + "- [ ] again\n"), await storedAs(LAST, "- [>] again\n")], [brought + "- [ ] again\n", "- [>] again\n"]);
  await pause(500);
  same("the writer's window shows them", await page.locator(".cm-content").innerText().then((t) => t.includes("again")), true);
  await list.close();

  // switched off among the writer's features, and workspaces too
  await send("POST", "api/features", { set: { journal: false } });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  await pause(400);
  same("switched off, there is no Today", [await page.locator("#today").isVisible(), await page.locator(".ws-pick").first().isVisible()], [false, true]);
  await send("POST", "api/features", { set: { journal: true, workspaces: false } });
  await page.evaluate(() => localStorage.removeItem("vw_ws_list"));
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  await pause(400);
  same("without workspaces it stays", [await page.locator("#today").isVisible(), await page.locator("#ws-menu").isVisible()], [true, false]);
  await send("POST", "api/features", { set: { journal: false } });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  await pause(400);
  same("with both off the line goes", await page.locator(".ws-bar").isVisible(), false);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
