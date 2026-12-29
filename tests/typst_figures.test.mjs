// Browser test of ```typst figures: in the reading view (drawn, remembered across a refresh, redrawn on a new
// theme, an error shown inline with its source, hostile sources inert) and in the chat pane (drawn from a reply,
// full-screen viewer). It starts the app from this checkout on a free loopback port with a throwaway document root,
// state and figure cache (the real typst install is used, so run tools/typst_seed.py first), and serves a stub chat
// page beside a fake relay that forwards the render calls to that app. Skips cleanly when typst is not installed.
//
//   node tests/typst_figures.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STATIC = path.join(REPO, "static");
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const TYPST_HOME = process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst");
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const lock = JSON.parse(fs.readFileSync(path.join(REPO, "backend/extensions/typst/typst.lock"), "utf8"));
if (!fs.existsSync(path.join(TYPST_HOME, lock.typst.version, "typst")) || !fs.existsSync(path.join(TYPST_HOME, "packages/preview"))) {
  console.log("skipped: typst is not installed (python3 tools/typst_seed.py)");
  process.exit(0);
}

const failures = [];
let checks = 0;
const expect = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { checks++; if (!got) failures.push({ what, got, want: "truthy" }); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

// --- the app ---
const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-typst-"));
fs.mkdirSync(path.join(tmp, "root")); fs.mkdirSync(path.join(tmp, "state"));
const appPort = await freePort();
const app = spawn(UVICORN, ["app:app", "--app-dir", path.join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(appPort), "--timeout-graceful-shutdown", "1"], {
  env: { WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: path.join(tmp, "root"), WRITER_STATE_DIR: path.join(tmp, "state"),
    WRITER_HOST: "127.0.0.1", WRITER_TYPST_HOME: TYPST_HOME, WRITER_TYPST_CACHE: path.join(tmp, "cache"),
    LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9" },
  cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
let appLog = "";
app.stdout.on("data", (d) => { appLog += d; }); app.stderr.on("data", (d) => { appLog += d; });
const APP = `http://127.0.0.1:${appPort}`;
const stopAll = () => { try { process.kill(app.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(app.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); fs.rmSync(tmp, { recursive: true, force: true }); };
for (let i = 0; ; i++) {
  try { if ((await fetch(APP + "/")).ok) break; } catch (_) {}
  if (i > 100) { stopAll(); throw new Error("app did not start:\n" + appLog); }
  await sleep(150);
}

// --- a stub chat page, a fake relay, and the render call forwarded to the app ---
const relay = { open: new Set() };
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };
const CONFIG = { owner: "Tester", assistant: "Rodin", relay: "/relaychat" };
const stub = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>window.vesselConfig = ${JSON.stringify(CONFIG)};</script>
<link rel="stylesheet" href="/static/tokens.css"><link rel="stylesheet" href="/static/panel.css"></head>
<body style="margin:0;background:var(--paper)"><button id="chat-btn"></button>
<script src="/static/vendor/marked/marked.min.js"></script><script src="/static/markdown.js"></script>
<script src="/static/vendor/mermaid/mermaid.min.js"></script><script src="/static/diagrams.js"></script>
<script src="/static/typst-figures.js"></script><script src="/static/panel.js"></script></body></html>`;
const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png" };
const stubServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(stub);
  if (url.pathname === "/relaychat/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write("retry: 100\n: hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  if (url.pathname === "/api/typst/render" && req.method === "POST") {
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", async () => {
      const r = await fetch(APP + url.pathname, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(parts) });
      res.writeHead(r.status, { "content-type": "application/json" }).end(Buffer.from(await r.arrayBuffer()));
    });
    return;
  }
  if (url.pathname.startsWith("/static/")) {
    const file = path.join(STATIC, path.normalize(url.pathname.slice("/static/".length)));
    if (!file.startsWith(STATIC) || !fs.existsSync(file)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  }
  res.writeHead(404).end();
});
const stubPort = await freePort();
await new Promise((ok) => stubServer.listen(stubPort, "127.0.0.1", ok));
const STUB = `http://127.0.0.1:${stubPort}`;

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
const outside = [];
async function session(url, { width = 1100, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(() => {
    if (window.top === window && !sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("vw_chat_open", "true"); }
    window.__hits = [];
    window.alert = (x) => window.__hits.push(String(x));
  });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.errors = [];
  page.renders = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  page.on("request", (r) => { if (r.url().endsWith("/api/typst/render")) page.renders.push(JSON.parse(r.postData()).theme); });
  await page.goto(url);
  return page;
}

const FLOW = '#flow((("a", "Start", "pill"), ("b", "Check", "diamond"), ("c", "Done", "pill")), edges: (("a", "b"), ("b", "c", "yes")))';
const SEQ = '#seq(("A", "B"), (("A", "B", "hi"), ("B", "A", "ok", "reply")))';
const BAD = '#let a = 1\n#panic("this figure is broken")';
const EVIL = '#import "@preview/evil:1.0.0": *\n#evil.run()';
const XSS = '#flow((("a", "<script>window.__hits.push(1)</script>"), ("b", "<img src=x onerror=alert(1)>")))';
const md = ["# Figures", "", "Before the figure.", "", "```typst", FLOW, "```", "", "Between.", "", "```typst", BAD, "```", "",
  "```typst", EVIL, "```", "", "```typst", XSS, "```", "", "After the figures.", ""].join("\n");

// what a figure holds, read through its shadow root
const figures = (p, scope) => p.evaluate((scope) => [...document.querySelectorAll(`${scope} .typst-figure`)].map((f) => {
  const root = f.querySelector(".typst-figure-view")?.shadowRoot;
  const svg = root && root.querySelector("svg");
  return { state: f.dataset.state, theme: f.dataset.theme, hasSvg: !!svg, markup: svg ? svg.outerHTML : "",
    error: f.querySelector(".typst-error-msg")?.textContent || "", errorHead: f.querySelector(".typst-error-head")?.textContent || "" };
}), scope);
const settled = (p, scope, n) => p.waitForFunction(([scope, n]) => {
  const all = [...document.querySelectorAll(`${scope} .typst-figure`)];
  return all.length === n && all.every((f) => f.dataset.state === "done" || f.dataset.state === "failed");
}, [scope, n], { timeout: 30000 });

try {
  await fetch(APP + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "fig.md", content: md }) });

  // ---- the reading view
  {
    const p = await session(`${APP}/?doc=fig.md`);
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Before the figure"));
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await settled(p, "#preview", 4);
    let figs = await figures(p, "#preview");
    expect("reading view: drawn, failed, failed, drawn", figs.map((f) => f.state), ["done", "failed", "failed", "done"]);
    truthy("reading view: the flow is an svg in a shadow root", figs[0].hasSvg && figs[0].markup.includes("<path"));
    truthy("reading view: the page's own tree holds no svg of it", await p.evaluate(() => !document.querySelector("#preview .typst-figure svg")));
    truthy("reading view: a compile error shows typst's message, from the author's line", /line 2:.*this figure is broken/.test(figs[1].error));
    expect("reading view: the error has a heading", figs[1].errorHead, "Figure not drawn");
    truthy("reading view: an unavailable package says so", /not available/.test(figs[2].error) && /@preview\/fletcher:0\.6\.0/.test(figs[2].error));
    truthy("reading view: the source stays readable under the error", await p.evaluate(() => /panic/.test(document.querySelectorAll("#preview .typst-error details code")[0].textContent)));
    expect("reading view: nothing in the sources ran", await p.evaluate(() => window.__hits), []);
    expect("reading view: no page errors", p.errors, []);
    truthy("reading view: the light palette's terminal colour (3) is in the drawing", figs[0].markup.includes("#2f7a3a"));
    expect("reading view: one render call per distinct source", p.renders.length, 4);
    if (SHOT_DIR) { await p.locator("#preview .typst-figure").first().scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(SHOT_DIR, "reading-light.png") }); }

    // a refresh rebuilds the preview's html; known figures come back from memory without asking the server
    const before = p.renders.length;
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await settled(p, "#preview", 4);
    expect("reading view: a rebuilt preview asks the server for nothing it already has", p.renders.length - before, 0);

    // a new theme redraws every figure
    await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .typst-figure")].every((f) => f.dataset.theme === "dark" && /^(done|failed)$/.test(f.dataset.state)), null, { timeout: 30000 });
    figs = await figures(p, "#preview");
    truthy("dark theme: the drawing uses the dark palette", figs[0].markup.includes("#9bcf8a") && !figs[0].markup.includes("#2f7a3a"));
    expect("dark theme: the server was asked with the theme", p.renders.slice(-2).every((t) => t === "dark"), true);
    if (SHOT_DIR) { await p.screenshot({ path: path.join(SHOT_DIR, "reading-dark.png") }); }
    expect("reading view: no page errors after the theme change", p.errors, []);
    await p.context().close();
  }

  // ---- the chat pane
  {
    const p = await session(STUB + "/");
    await p.waitForSelector(".chat-dot.live", { timeout: 5000 });
    pushReply("Here is the flow.\n\n```typst\n" + FLOW + "\n```\n\nAnd a sequence:\n\n```typst\n" + SEQ + "\n```\n\nAnd one that fails:\n\n```typst\n" + BAD + "\n```");
    await p.waitForSelector(".chat-body .msg.rodin");
    await settled(p, ".chat-body .msg.rodin", 3);
    const figs = await figures(p, ".chat-body .msg.rodin");
    expect("chat: drawn, drawn, failed", figs.map((f) => f.state), ["done", "done", "failed"]);
    truthy("chat: the failure keeps the reply's other figures", /this figure is broken/.test(figs[2].error));
    truthy("chat: the bubble takes the full width", await p.evaluate(() => !!document.querySelector(".chat-body .chat-wide")));
    await p.locator(".chat-body .typst-figure-view[role='button']").first().click();
    await p.waitForSelector(".diagram-viewer");
    truthy("chat: a click opens the full-screen viewer with the drawing", await p.evaluate(() => !!document.querySelector(".diagram-viewer-canvas")?.shadowRoot?.querySelector("svg")));
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, "chat-viewer.png") });
    await p.keyboard.press("Escape");
    expect("chat: Escape closes the viewer", await p.evaluate(() => !document.querySelector(".diagram-viewer")), true);
    pushReply("Hostile:\n\n```typst\n" + XSS + "\n```");
    await p.waitForFunction(() => document.querySelectorAll(".chat-body .msg.rodin").length === 2);
    await settled(p, ".chat-body .msg.rodin:nth-of-type(2)", 1).catch(() => {});
    await sleep(500);
    expect("chat: nothing in a hostile figure ran", await p.evaluate(() => window.__hits), []);
    expect("chat: no page errors", p.errors, []);
    await p.context().close();
  }
  expect("nothing fetched from outside the loopback", outside, []);
} finally {
  stopAll();
  stubServer.close();
  await browser.close();
}

if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  console.error(`${failures.length} of ${checks} expectations failed`);
  process.exit(1);
}
console.log(`ok: ${checks} expectations`);
process.exit(0);
