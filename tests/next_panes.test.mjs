// Browser test: the assistant and the owner's panes (backend/extensions/panes.py): read, changed, and passages lit in any.
//   node tests/next_panes.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const vscode = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>stand-in</title>stand-in editor"));
const said = [];
const relay = http.createServer((req, res) => {
  const open = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
  if (req.url.startsWith("/stream")) { res.writeHead(200, { "content-type": "text/event-stream", ...open }).write(": hello\n\n"); return; }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { if (raw) said.push(JSON.parse(raw)); res.writeHead(200, open).end("{}"); });
});
const vscodeUrl = await listen(vscode) + "/", relayUrl = await listen(relay);
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextpanes-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_RELAY_CHAT: relayUrl, WRITER_VSCODE_URL: vscodeUrl, WRITER_FEATURES_ON: "code", WRITER_OPENS_IN: "edit" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const text = (name) => `# ${name}\n\n${Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of ${name}.`).join("\n\n")}\n`;
  for (const name of ["One", "Two", "Three"]) await send("PUT", "api/doc", { path: name + ".md", content: text(name) });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1800, height: 900 } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => { errors.push(e.message); console.log("PAGE", e.message, (e.stack || "").split("\n")[1]); });
  page.on("frameattached", () => {});
  await page.addInitScript(() => { const real = performance.getEntriesByType.bind(performance); performance.getEntriesByType = (type) => (type === "navigation" ? [{ nextHopProtocol: "h2" }] : real(type)); });
  await page.goto(base + "next?doc=One.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "One.md");
  const get = async () => (await send("GET", "api/panes")).windows[0], act = (body) => send("POST", "api/panes/do", body);
  const brief = (panes) => panes.map((p) => `${p.pane === "main" ? "main" : "p"}${p.in_use ? "!" : ""} ${p.at.join(",")} ${p.tabs.map((t) => t.tab + (t.on_show ? "*" : "")).join(" ")}`);
  if (!await page.locator(".chat textarea").isVisible()) await page.click('.top [data-part="chat"]');
  const chat = () => page.click(".chat textarea");

  // ---- read ----
  await page.locator("main #editor .cm-line", { hasText: "Line 2 of One." }).dblclick();
  let now = await get();
  same("one pane, one tab", [now.in_use, now.side, brief(now.panes)], [true, "chat", ["main! 0,0,100,100 One.md*"]]);
  same("where the owner is in it", [now.panes[0].here.view, now.panes[0].here.lines[0], now.panes[0].here.caret, now.panes[0].here.selected?.length > 0], ["editor", 1, 5, true]);

  // ---- changed, only from the chat ----
  same("nothing moves while the owner writes", [(await act({ do: "open", path: "Two.md", side: "right" })).reason, brief((await get()).panes)], ["the cursor was in the document, not the chat", ["main! 0,0,100,100 One.md*"]]);
  await chat();
  same("from the chat a document is opened beside", brief((await act({ do: "open", path: "Two.md", side: "right" })).panes), ["main 0,0,50,100 One.md*", "p! 50,0,50,100 Two.md*"]);
  same("with the cursor left in the chat", await page.evaluate(() => document.activeElement.matches(".chat textarea")), true);
  const right = (await get()).panes[1].pane;
  same("and in the row of a pane", brief((await act({ do: "open", path: "Three.md", pane: "main" })).panes)[0].startsWith("main! 0,0,50,100"), true);
  await until(async () => (await get()).panes[0].tabs.some((t) => t.tab === "Three.md"), true);
  same("a tab is moved into another pane", brief((await act({ do: "move", tab: "Three.md", to: right, side: "middle" })).panes)[1], "p! 50,0,50,100 Two.md Three.md*");
  same("what is not there is said", [(await act({ do: "close", tab: "Nope.md" })).reason, (await act({ do: "move", tab: "Two.md", to: "p99", side: "left" })).reason], ["Nope.md is not open in a tab", "there is no pane p99"]);
  same("a document there is none of", await act({ do: "open", path: "Nope.md" }), 404);

  // ---- pointed at, in any pane ----
  const frame = () => page.locator("iframe.split-frame").contentFrame();
  const show = (path, quote) => send("POST", "api/show", { path, passages: [{ quote }] });
  let shown = await show("Two.md", "Line 40 of Two.");
  same("a passage of a document in the other pane is lit there, its tab brought up", [shown.shown, shown.lit, await until(async () => brief((await get()).panes)[1], "p! 50,0,50,100 Two.md* Three.md")], [true, [1], "p! 50,0,50,100 Two.md* Three.md"]);
  same("in sight, and the page's own pane left alone", [await frame().locator(".cm-shown, mark.next-shown").first().isVisible(), await page.evaluate(() => window.vesselNext.documents.path)], [true, "One.md"]);
  same("with the cursor still in the chat", await page.evaluate(() => document.activeElement.matches(".chat textarea")), true);
  now = (await get()).panes[1].here.lines;
  same("and what is on the screen there is told", now[0] < 81 && now[1] > 81, true);
  shown = await show("One.md", "Line 30 of One.");
  same("one in the page's own pane is lit in that", [shown.shown, await page.locator("main .cm-shown, main mark.next-shown").first().isVisible()], [true, true]);
  await send("POST", "api/show", { clear: true });
  same("cleared in all of them", await until(async () => await page.locator("main .cm-shown").count() + await frame().locator(".cm-shown").count(), 0), 0);
  await frame().locator("#editor .cm-content").click();
  same("not while the owner is in that pane", (await show("Two.md", "Line 3 of Two.")).shown, false);

  // ---- closed, and Follow off ----
  await chat();
  same("a tab is closed", brief((await act({ do: "close", tab: "Two.md" })).panes)[1], "p! 50,0,50,100 Three.md*");
  await act({ do: "close", tab: "Three.md" });
  same("and the last one with its pane", brief((await get()).panes), ["main! 0,0,100,100 One.md*"]);
  await send("POST", "api/show/follow", { follow: false });
  const off = await get();
  same("with Follow off nothing is moved, and where they are is not told", [(await act({ do: "open", path: "Two.md" })).done, "here" in off.panes[0], off.panes[0].tabs.length], [false, false, 1]);
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
  vscode.close();
  relay.close();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
