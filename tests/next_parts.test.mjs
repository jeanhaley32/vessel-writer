// Browser test: parts of the next page in windows of their own (static/next/parts.js).
//   node tests/next_parts.test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

// A relay that only counts who is listening.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
const listening = new Set();
const relay = http.createServer((req, res) => {
  if (!req.url.startsWith("/stream")) return res.writeHead(200, CORS).end("{}");
  res.writeHead(200, { "content-type": "text/event-stream", ...CORS }).write(": hello\n\n");
  listening.add(res);
  req.on("close", () => listening.delete(res));
});
await new Promise((ok) => relay.listen(0, "127.0.0.1", ok));

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextparts-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
    WRITER_RELAY_CHAT: `http://127.0.0.1:${relay.address().port}`, WRITER_ASSISTANT_NAME: "Rodin" } });
const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  for (const p of ["One.md", "Two.md"]) await send("PUT", "api/doc", { path: p, content: "# " + p + "\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  await context.route("**/term/", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "terminal" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=One.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "One.md");
  await page.waitForSelector('.chat[data-state="open"]');
  const out = async (name, how) => { const [win] = await Promise.all([context.waitForEvent("page"), how()]); win.on("pageerror", (e) => errors.push(name + ": " + e.message)); await win.waitForFunction(() => window.vesselNext); return win; };
  const listVisible = () => page.locator("#docs-pane #tree").isVisible();

  // the document list, from the View menu
  const list = await out("documents", async () => { await page.click("#view button"); await page.locator("#view ui-menu-sub-trigger").click(); await page.click('#view [value="window:documents"]'); });
  same("the list's window shows the list alone", [await list.locator("#solo #tree ui-tree-item").count(), await list.locator(".top").isVisible(), await list.locator(".cm-editor").count()], [2, false, 0]);
  await pause(500);
  same("and the writer's window leaves it out", await listVisible(), false);
  await list.click('ui-tree-item[value="f:Two.md"] .row-name');
  same("a document chosen there opens in the writer's window", await page.waitForFunction(() => window.vesselNext.documents.path === "Two.md", null, { timeout: 5000 }).then(() => true, () => false), true);
  await list.close();
  same("closing it puts the list back", await page.waitForSelector("#docs-pane #tree", { state: "visible", timeout: 8000 }).then(() => true, () => false), true);

  // the chat: one stream, wherever the chat is
  same("one window, one stream", listening.size, 1);
  const chat = await out("chat", () => page.evaluate(() => window.vesselNext.parts.open("chat")));
  await chat.waitForSelector('.chat[data-state="open"]');
  same("a part's window holds the part and nothing else", await chat.evaluate(() => {
    const solo = document.querySelector("#solo").getBoundingClientRect(), panes = document.querySelector("#panes").getBoundingClientRect();
    return [Math.round(solo.height) === innerHeight, panes.height];
  }), [true, 0]);
  await pause(600);
  same("the chat's window has the stream, and the writer's has let go", [listening.size, await page.locator('#side ui-tabs-tab[value="chat"]').isVisible(), await chat.locator("#solo .chat textarea").isVisible()], [1, false, true]);
  if (await page.locator(".cm-line").count()) {      // asking about a passage reaches the chat where it is
    const line = page.locator(".cm-line").filter({ hasText: /\S{3}/ }).first(), words = (await line.innerText()).trim();
    await line.click({ clickCount: 3 }); await line.click({ button: "right" });
    await page.click('#passage-menu [value="ask"]');
    same("a passage asked about goes to the chat's own window", await chat.locator(".quoted").waitFor({ state: "visible", timeout: 5000 }).then(() => chat.locator(".quoted").innerText(), () => "nothing arrived").then((t) => t.includes(words.slice(0, 12))), true);
    await chat.locator(".quoted button").click();
  } else same("the writer has a document open for the ask check", false, true);
  await page.click('.top [data-part="chat"]'); await pause(300);
  same("its button does not bring a second chat into the writer's window", await page.locator("#side .chat").isVisible(), false);
  await chat.close();
  same("closing it brings the chat back, on its stream", await page.waitForSelector('#side ui-tabs-tab[value="chat"]', { state: "visible", timeout: 8000 }).then(() => true, () => false), true);
  await pause(800);
  same("still one stream", listening.size, 1);

  // the terminal
  const terminal = await out("terminal", () => page.evaluate(() => window.vesselNext.parts.open("terminal")));
  same("the terminal has a window to itself", await terminal.waitForSelector("#solo .terminal iframe", { timeout: 5000 }).then(() => true, () => false), true);
  await terminal.close();

  // a part's window whose writer is gone opens one for the document
  const alone = await context.newPage();
  await page.close();
  await alone.goto(base + "next?part=documents", { waitUntil: "load" });
  await alone.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  const [opened] = await Promise.all([context.waitForEvent("page"), alone.click('ui-tree-item[value="f:One.md"] .row-name')]);
  same("with no writer's window, the document opens in a new one", await opened.waitForFunction(() => window.vesselNext?.documents.path === "One.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relay.closeAllConnections(); relay.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
