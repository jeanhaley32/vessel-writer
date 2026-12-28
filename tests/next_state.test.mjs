// Browser test: what the next page says about the open document (static/next/state.js): a slow and a failed open, the bar
// over text that is not stored, and when it was last saved.
//   node tests/next_state.test.mjs <playwright-core dir> <chromium>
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
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1",
  () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "next-state-")), base = `http://127.0.0.1:${port}/`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning",
  "--timeout-graceful-shutdown", "1"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren",
    LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
});

// Stands in front of the server: `rule(req)` can hold a request back ({ before: ms }) or refuse it ({ status }).
let rule = () => null, writes = 0;
const front = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (req.method === "PUT" && req.url.startsWith("/api/doc")) writes++;
  const what = rule(req) || {};
  if (what.status) { res.writeHead(what.status).end("no"); return; }
  if (what.before) await pause(what.before);
  const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.headers); r.pipe(res);
    r.on("error", () => res.destroy());
  });
  up.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end("bad gateway"); });
  res.on("close", () => up.destroy());
  up.end(Buffer.concat(chunks));
});
await new Promise((ok) => front.listen(0, "127.0.0.1", ok));
const page0 = `http://127.0.0.1:${front.address().port}/`;
const isWrite = (req) => req.method === "PUT" && req.url.startsWith("/api/doc");
const reads = (name) => (req) => req.method === "GET" && req.url.startsWith("/api/doc?") && req.url.endsWith("path=" + encodeURIComponent(name));

const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" },
  body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p)))?.content;
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL",
  what); if (!ok) failures.push({ what, got, want }); };
async function storedAs(p, want, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await stored(p).catch(() => null) === want) break;
  return stored(p);
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const odd = "<img src=x>.md";
  for (const name of ["One", "Two", "Slow", "Broken", "Typing", "Fail", "Offline", "Big", "Clock"]) await send("PUT", "api/doc", { path: name + ".md",
    content: name + "\n" });
  await send("PUT", "api/doc", { path: odd, content: "odd\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const load = async (query = "", on = context) => {
    const page = await on.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(page0 + "next" + query, { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext);
    return page;
  };
  let page = await load("?unsaved-wait=1500");
  const ask = (p) => page.evaluate((x) => { window.vesselNext.documents.open(x); }, p);
  const open = async (p) => { await ask(p); await page.waitForFunction((x) => window.vesselNext.documents.path === x, p, { timeout: 15000 }); };
  const type = async (text, delay = 0) => { await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type(text,
    { delay }); };
  const shows = (selector, ms = 8000) => page.waitForSelector(selector, { state: "visible", timeout: ms }).then(() => true, () => false);
  const goes = (selector, ms = 8000) => page.waitForSelector(selector, { state: "hidden", timeout: ms }).then(() => true, () => false);
  const says = (selector) => page.locator(selector + " span").textContent();
  const saved = () => page.locator("#save").textContent();
  const SAVED = /^Saved \d\d:\d\d$/;
  const savedShows = () => page.waitForFunction(() => /^Saved \d\d:\d\d$/.test(document.querySelector("#save").textContent), null,
    { timeout: 10000 }).then(() => true, () => false);

  // ---- a slow open ----
  await open("One.md");
  same("a document just opened says when it was changed", SAVED.test(await saved()), true);
  let held = reads("Slow.md");
  rule = (req) => (held(req) ? { before: 12000 } : null);
  await ask("Slow.md");
  await pause(2000);
  same("nothing is said at first", await page.locator("#still-opening p").isVisible(), false);
  same("then that it is still opening", await shows("#still-opening p", 4000), true);
  same("by name", await says("#still-opening"), "Still opening “Slow”…");
  rule = () => null;
  await page.click("#still-opening button");
  same("Retry opens it", await page.waitForFunction(() => window.vesselNext.documents.path === "Slow.md", null, { timeout: 4000 }).then(() => true,
    () => false), true);
  same("and the line goes", await goes("#still-opening p", 1000), true);
  rule = (req) => (held(req) ? { before: 6000 } : null);
  await open("Two.md");
  await ask("Slow.md");
  same("and again on the next slow one", await shows("#still-opening p"), true);
  await ask("Two.md");
  same("going back to the open one takes the line away", await goes("#still-opening p", 1000), true);
  rule = () => null;

  // ---- a failed open ----
  const broken = reads("Broken.md");
  rule = (req) => (broken(req) ? { status: 500 } : null);
  await ask("Broken.md");
  same("a failed open says so", await shows("#open-failed"), true);
  same("with the reason", await says("#open-failed"), "Could not open “Broken”. The server could not open it.");
  same("over the document that stayed", [await page.evaluate(() => window.vesselNext.documents.path), await page.locator("#toast").isVisible()],
    ["Two.md", false]);
  await pause(8500);
  same("and goes on saying it", await page.locator("#open-failed").isVisible(), true);
  await page.click("#open-failed button");
  same("Retry that fails too says it again", await shows("#open-failed"), true);
  rule = () => null;
  await page.click("#open-failed button");
  same("Retry opens it once it can", await page.waitForFunction(() => window.vesselNext.documents.path === "Broken.md", null,
    { timeout: 8000 }).then(() => true, () => false), true);
  same("and the panel goes", await page.locator("#open-failed").isVisible(), false);
  await open("Two.md");
  rule = (req) => (broken(req) ? { status: 500 } : null);
  await ask("Broken.md"); await shows("#open-failed");
  await open("One.md");
  same("another document clears it", await page.locator("#open-failed").isVisible(), false);
  await ask("Broken.md"); await shows("#open-failed");
  await page.click('ui-tree-item[value="f:One.md"] .row-name');
  same("and so does choosing the one still open", await goes("#open-failed", 2000), true);
  const oddReads = reads(odd);
  rule = (req) => (oddReads(req) ? { status: 500 } : null);
  await ask(odd); await shows("#open-failed");
  same("a name is only text", [await says("#open-failed"), await page.locator("#open-failed img").count()],
    ["Could not open “<img src=x>”. The server could not open it.", 0]);
  rule = (req) => (broken(req) ? { status: 500 } : null);
  const fresh = await load("?doc=Broken.md");
  same("a first open that fails stays on the page too", await fresh.waitForSelector("#open-failed", { state: "visible",
    timeout: 8000 }).then(() => true, () => false), true);
  same("in place of the empty page's words", [await fresh.locator("#empty").isVisible(), await fresh.locator("#save").textContent()], [false,
    "could not open"]);
  await fresh.close();
  rule = () => null;

  // ---- ordinary typing ----
  await open("Typing.md");
  await page.evaluate(() => {
    window.barSeen = false;
    const bar = document.querySelector("#not-saved");
    new MutationObserver(() => { if (!bar.hidden) window.barSeen = true; }).observe(bar, { attributes: true });
  });
  await type("steady typing that goes on far longer than the wait ", 100);
  await pause(2500);
  await type("and again after a pause", 100);
  await savedShows();
  same("ordinary typing shows no bar", [await page.evaluate(() => window.barSeen), SAVED.test(await saved())], [false, true]);

  // ---- saves that fail ----
  await open("Fail.md");
  rule = (req) => (isWrite(req) ? { status: 503 } : null);
  writes = 0;
  await type("kept");
  await pause(1300);
  same("not said at once", await page.locator("#not-saved").isVisible(), false);
  same("said once it has lasted", await shows("#not-saved"), true);
  same("what and why", await says("#not-saved"),
    "Not saved: your latest changes to “Fail” are only in this editor. The server answered with an error (503).");
  for (const end = Date.now() + 20000; writes < 3 && Date.now() < end;) await pause(100);      // the next retry of its own is 8s off
  rule = () => null;
  await page.click("#not-saved button");
  same("Try again stores it", await storedAs("Fail.md", "Fail\nkept", 3000), "Fail\nkept");
  same("and the bar goes", await goes("#not-saved", 2000), true);
  same("saved, with the time", await savedShows(), true);
  rule = (req) => (isWrite(req) ? { status: 503 } : null);
  await type(" more");
  await shows("#not-saved");
  rule = () => null;
  same("it goes by itself when a retry gets through", await goes("#not-saved", 20000), true);
  same("with everything stored", await stored("Fail.md"), "Fail\nkept more");

  // ---- no connection ----
  await open("Offline.md");
  await context.setOffline(true);
  await type("typed while there is no connection, and on and on", 60);
  same("offline is said while typing goes on", [await page.locator("#not-saved").isVisible(),
    (await says("#not-saved")).endsWith("The server cannot be reached.")], [true, true]);
  await context.setOffline(false);
  same("and unsaid when it is back", await goes("#not-saved", 20000), true);

  // ---- a refusal ----
  await open("Big.md");
  rule = (req) => (isWrite(req) ? { status: 413 } : null);
  await type("too much");
  same("a refusal is said", await shows("#not-saved", 5000), true);
  same("with what to do", await says("#not-saved"),
    "Not saved: your latest changes to “Big” are only in this editor. The server will not take it: it is too large. Copy them out before you reload.");
  same("and no button that would send nothing", await page.locator("#not-saved button").isVisible(), false);
  rule = () => null;
  await type("!");
  same("an edit it takes clears it", [await storedAs("Big.md", "Big\ntoo much!"), await goes("#not-saved", 5000)], ["Big\ntoo much!", true]);

  // ---- the saved time, days later ----
  const later = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await later.clock.install({ time: new Date() });
  page = await load("?doc=Clock.md", later);
  await page.waitForFunction(() => window.vesselNext.documents.path === "Clock.md");
  same("today, a time", SAVED.test(await saved()), true);
  const at = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(12, 0, 0, 0); return d; };
  const reads2 = async (want) => { await page.waitForFunction((w) => document.querySelector("#save").textContent === w, want,
    { timeout: 5000 }).catch(() => {}); return saved(); };
  await later.clock.setSystemTime(at(1));
  same("the next day, without a reload", await reads2("Saved yesterday"), "Saved yesterday");
  await later.clock.setSystemTime(at(5));
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short",
    ...(at(5).getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
  same("then the date", await reads2("Saved " + date), "Saved " + date);
  await type("new");
  same("a save brings the time back", [await savedShows(), await storedAs("Clock.md", "Clock\nnew")], [true, "Clock\nnew"]);
  await later.close();
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  front.close();
  front.closeAllConnections();
  server.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
