// Browser test of parts in windows of their own (static/wren/m23-parts.js): each opens, shows only itself, leaves the
// writer's window and comes back when closed; the windows work together; the chat keeps one history.
//   node tests/parts_windows.test.mjs <playwright-core dir> <chromium>      SHOT_DIR also writes screenshots there.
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
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn"), SHOTS = process.env.SHOT_DIR;
const failures = [];
let checks = 0;
const same = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

// a relay that answers "re: <what you said>"
const streams = new Set(), CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
let frame = 100;
const relay = http.createServer((req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, CORS).end(); return; }
  if (req.url.startsWith("/stream")) {
    res.writeHead(200, { ...CORS, "content-type": "text/event-stream" });
    res.write(`: connected\n\nid: ${frame}\nevent: at\ndata: ${frame}\n\n`);
    streams.add(res); req.on("close", () => streams.delete(res));
    return;
  }
  let raw = "";
  req.on("data", (d) => { raw += d; }).on("end", () => {
    res.writeHead(204, CORS).end();
    if (req.url !== "/send") return;
    frame++;
    for (const s of streams) s.write(`id: ${frame}\ndata: ${JSON.stringify({ text: "re: " + JSON.parse(raw).text, ts: new Date().toISOString() })}\n\n`);
  });
});
const relayPort = await freePort(), port = await freePort();
await new Promise((ok) => relay.listen(relayPort, "127.0.0.1", ok));
const root = fs.mkdtempSync(path.join(tmpdir(), "parts-")), base = `http://127.0.0.1:${port}/`;
const app = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren", WRITER_RELAY_CHAT: `http://127.0.0.1:${relayPort}`, LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
});
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await new Promise((ok) => setTimeout(ok, 250)); }
  for (const p of ["one.md", "two.md"]) await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, content: "# " + p + "\n" }) });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), errors = [];
  await context.route("**/term/", (r) => r.fulfill({ contentType: "text/html", body: "<p>a terminal</p>" }));
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(String(e))));
  await context.addInitScript(() => { const Real = window.EventSource; window.__streams = []; window.EventSource = class extends Real { constructor(...a) { super(...a); window.__streams.push(this); } }; });
  const main = await context.newPage();
  await main.goto(base, { waitUntil: "load" });
  await main.waitForFunction(() => window.vesselWriter?.currentPath());
  const seen = (page, s) => page.evaluate((q) => { const n = document.querySelector(q), r = n?.getBoundingClientRect(); return !!r && r.width > 40 && r.height > 40 && getComputedStyle(n).visibility !== "hidden"; }, s);
  const width = () => main.evaluate(() => Math.round(document.querySelector("#main").getBoundingClientRect().width));
  const until = async (what, page, fn, arg) => { checks++; try { await page.waitForFunction(fn, arg, { timeout: 8000 }); } catch { failures.push({ what, got: "never", want: "in time" }); } };
  const popup = async (act) => { const [w] = await Promise.all([context.waitForEvent("page"), act()]); await w.waitForLoadState("load"); await w.waitForTimeout(400); return w; };
  const alone = async (w, own) => { const got = {}; for (const s of ["#sidebar", "#main", "#bar", "#wren-chat", "#wren-terminal", ".topbar", ".statusbar"]) if (await seen(w, s)) got[s] = 1; same(`only ${own} in its window`, Object.keys(got), [own]); };
  const say = async (page, text) => { await page.fill(".chat-input textarea", text); await page.press(".chat-input textarea", "Enter"); };
  const lines = (page) => page.evaluate(() => [...document.querySelectorAll("#chat-panel .msg")].map((n) => n.textContent.trim().replace(/\s*\d+:\d+.*$/, "")));

  // chat
  await until("the chat connects", main, () => document.querySelector(".chat-dot.live"));
  await say(main, "before");
  await until("an answer in the main window", main, () => document.querySelectorAll("#chat-panel .msg.rodin").length === 1);
  const narrow = await width();
  const chat = await popup(() => main.click("#wren-chat .part-out"));
  await alone(chat, "#wren-chat");
  same("the writer's window lets the chat go", await seen(main, "#wren-chat"), false);
  same("and the page takes its room", (await width()) > narrow + 200, true);
  same("the history came along", await lines(chat), ["before", "re: before"]);
  await until("the chat window connects", chat, () => document.querySelector(".chat-dot.live"));
  await say(chat, "outside");
  await until("it answers there", chat, () => document.querySelectorAll("#chat-panel .msg.rodin").length === 2);
  same("no unread mark for what is read over there", await main.evaluate(() => { return [...document.querySelectorAll("#wren-view-chat .unread, .wren-unread")].every((n) => n.hidden || getComputedStyle(n).display === "none"); }), true);
  await chat.setViewportSize({ width: 420, height: 700 }); await chat.waitForTimeout(300);
  await alone(chat, "#wren-chat");
  if (SHOTS) { await chat.setViewportSize({ width: 520, height: 800 }); await chat.screenshot({ path: SHOTS + "/chat.png" }); await main.screenshot({ path: SHOTS + "/main-without-chat.png" }); }

  // documents
  const docs = await popup(() => main.click(".docs-foot .part-out"));
  await alone(docs, "#sidebar");
  same("the list is gone from the writer's window", await seen(main, "#sidebar"), false);
  await docs.setViewportSize({ width: 320, height: 700 }); await docs.waitForTimeout(300);
  await alone(docs, "#sidebar");
  const other = (await main.evaluate(() => window.vesselWriter.currentPath())) === "one.md" ? "two.md" : "one.md";
  await docs.click(`#tree .node.file[data-path="${other}"]`);
  await until("a document clicked there opens in the writer's window", main, (p) => window.vesselWriter.currentPath() === p, other);
  same("and not in the list's", await docs.evaluate(() => [window.vesselWriter.currentPath(), !!document.querySelector("#editor .cm-content")]), [null, false]);
  await until("the list marks what is open", docs, (p) => document.querySelector("#tree .node.active")?.dataset.path === p, other);
  if (SHOTS) { await docs.setViewportSize({ width: 320, height: 700 }); await docs.screenshot({ path: SHOTS + "/documents.png" }); }

  // terminal, from the View menu
  await main.click('.topbar [data-menu="m-view"]');
  const term = await popup(() => main.click('#m-view .part-item:text-is("Terminal")'));
  await until("the terminal's frame is there", term, () => document.querySelector("#wren-term-frame"));
  await alone(term, "#wren-terminal");
  same("and not in the writer's window", await main.locator("#wren-term-frame").count(), 0);
  if (SHOTS) await term.screenshot({ path: SHOTS + "/terminal.png" });

  // a writer's window that is reloaded finds the parts that are out
  await main.reload({ waitUntil: "load" });
  await until("after a reload the parts are still out", main, () => ["documents", "chat", "terminal"].every((p) => window.vesselParts.isOut(p)));
  await main.waitForTimeout(300);
  same("and still left out", [await seen(main, "#wren-chat"), await seen(main, "#sidebar")], [false, false]);

  // A browser gives one site six connections: with every part out there must still be one to ask with.
  await main.waitForTimeout(500);
  same("every window can still reach the writer", await Promise.all([main, chat, docs, term].map((w) => w.evaluate(async () => {
    const r = await Promise.race([fetch("api/tree", { cache: "no-store" }), new Promise((ok) => setTimeout(() => ok({ status: "stuck" }), 4000))]); return r.status; }))), [200, 200, 200, 200]);
  const live = { main: 0, parts: 0 };
  for (const w of [main, chat, docs, term]) live[w === main ? "main" : "parts"] += await w.evaluate(() => window.__streams.filter((s) => s.readyState < 2).length);
  same("one stream for all the parts together, five at most for the writer's page", [live.parts, live.main <= 5], [1, true]);

  // closing puts them back
  await chat.close({ runBeforeUnload: true });
  await until("closing the chat window puts it back", main, () => !window.vesselParts.isOut("chat"));
  await main.waitForTimeout(300);
  same("on the page", await seen(main, "#wren-chat"), true);
  same("with everything that was said, once", await lines(main), ["before", "re: before", "outside", "re: outside"]);
  await until("it connects again", main, () => document.querySelector(".chat-dot.live"));
  await say(main, "after");
  await until("and carries on", main, () => document.querySelectorAll("#chat-panel .msg.rodin").length === 3);
  await main.waitForTimeout(2200);      // long enough to count as put back, not as the browser quitting
  await main.reload({ waitUntil: "load" });
  await main.waitForTimeout(500);
  same("nothing doubled after a reload", await lines(main), ["before", "re: before", "outside", "re: outside", "after", "re: after"]);
  await main.click('.topbar [data-menu="m-view"]');
  await main.click('#m-view .part-item:text-is("Document list")');
  await until("the menu brings a part back too", main, () => !window.vesselParts.isOut("documents"));
  await main.waitForTimeout(300);
  same("the list is back", await seen(main, "#sidebar"), true);
  await main.waitForTimeout(2200);
  same("only what is still out is remembered", await main.evaluate(() => JSON.parse(localStorage.getItem("vw_parts_set"))), ["terminal"]);

  // everything else out, in one go: the list and the page stay together
  await term.close({ runBeforeUnload: true });
  await until("the terminal is back", main, () => !window.vesselParts.isOut("terminal"));
  await main.click('.topbar [data-menu="m-view"]');
  const opened = [];
  context.on("page", (p) => opened.push(p));
  await main.click('#m-view .part-item:text-is("All of these, leaving documents here")');
  await until("chat and terminal go out together", main, () => ["chat", "terminal"].every((p) => window.vesselParts.isOut(p)));
  await main.waitForTimeout(500);
  same("leaving the list and the page", [await seen(main, "#sidebar"), await seen(main, "#editor"), await seen(main, ".right")], [true, true, false]);
  for (const w of opened.filter((w) => w.url().includes("part=chat"))) await w.close({ runBeforeUnload: true });
  const term2 = opened.find((w) => w.url().includes("part=terminal"));
  await main.waitForTimeout(2400);

  // a part whose writer's window is gone opens one, and the arrangement comes back after everything was closed
  await main.close();
  await term2.close({ runBeforeUnload: true });
  const again = await context.newPage();
  await again.goto(base, { waitUntil: "load" });
  await again.waitForTimeout(500);
  await again.click('.topbar [data-menu="m-view"]');
  const back = await popup(() => again.click('#m-view .part-item:text-is("Bring back my windows")'));
  same("the last arrangement comes back", await back.evaluate(() => window.vesselParts.mine), "terminal");
  same("no errors on any page", errors, []);
} finally {
  await browser?.close();
  app.kill(); relay.closeAllConnections(); relay.close();
  fs.rmSync(root, { recursive: true, force: true });
}
for (const f of failures) console.log("FAIL", JSON.stringify(f));
console.log(`${checks - failures.length} of ${checks} ok`);
process.exit(failures.length ? 1 : 0);
