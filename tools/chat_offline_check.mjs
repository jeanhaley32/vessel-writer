// Headless check for the chat pane's offline state. Serves static/ from this
// checkout beside a fake /relaychat whose stream can be made to fail or recover,
// then drives the pane through: initial-load grace, stream down (banner, frozen
// send, draft kept, watchdog retries), Retry now, natural recovery, a reply
// arriving, a deployment with no relay, and a hostile assistant name.
//
//   node tools/chat_offline_check.mjs <playwright-core dir> <chromium> [port=8795]
// Nothing here touches a real relay or the live writer. Exits 1 if any check fails.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const [pwDir, chromiumPath, portArg] = process.argv.slice(2);
const PORT = Number(portArg || 8795);
if (PORT === 8791 || PORT === 8792) throw new Error("8791 and 8792 belong to the live writer");
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "static");

// --- fake relay ---
const relay = { mode: "up", streamHits: 0, sent: [], open: new Set() };
function setMode(mode) {
  relay.mode = mode;
  if (mode === "down") { for (const res of relay.open) res.destroy(); relay.open.clear(); }
}
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };

const page = (config) => `<!doctype html><html data-theme="light"><head>
<script>window.vesselConfig = ${JSON.stringify(config)};</script>
<link rel="stylesheet" href="/static/panel.css"></head>
<body><button id="chat-btn"></button><script src="/static/panel.js"></script></body></html>`;

const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(page({ owner: "Tester", assistant: "Rodin", relay: "/relaychat" }));
  if (url.pathname === "/norelay") return res.writeHead(200, { "content-type": "text/html" }).end(page({ owner: "Tester", assistant: "Rodin", relay: "" }));
  if (url.pathname === "/hostile") return res.writeHead(200, { "content-type": "text/html" }).end(page({ owner: "Tester", assistant: "<i>Bob</i>", relay: "/relaychat" }));
  if (url.pathname === "/relaychat/stream") {
    relay.streamHits++;
    if (relay.mode === "down") return res.writeHead(503).end("relay restarting");
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write("retry: 100\n: hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  if (url.pathname === "/relaychat/send" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => { try { relay.sent.push(JSON.parse(raw).text); } catch {} res.writeHead(200).end("{}"); });
    return;
  }
  if (url.pathname.startsWith("/static/")) {
    const file = path.join(STATIC, path.normalize(url.pathname.slice("/static/".length)));
    if (!file.startsWith(STATIC) || !fs.existsSync(file)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  }
  res.writeHead(404).end();
});
await new Promise((ok) => server.listen(PORT, "127.0.0.1", ok));

// --- harness ---
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, ...(ok ? {} : { detail }) }); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const bannerShown = (p) => p.evaluate(() => { const b = document.querySelector(".chat-banner"); return !!b && !b.hidden && getComputedStyle(b).display !== "none"; });
const sendDisabled = (p) => p.evaluate(() => document.querySelector(".chat-send").disabled);
const draft = (p) => p.evaluate(() => document.querySelector(".chat-input textarea").value);
const isLive = (p) => p.evaluate(() => document.querySelector(".chat-dot").classList.contains("live"));

async function open(browser, route) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.addInitScript(() => { localStorage.setItem("vw_chat_open", "true"); });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`http://127.0.0.1:${PORT}${route}`);
  return { ctx, p, errors };
}

const browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
try {
  // 1. relay unreachable at load: no banner inside the grace period, banner after it
  setMode("down");
  {
    const { ctx, p } = await open(browser, "/");
    await sleep(500);
    check("grace: no banner in the first 500ms", !(await bannerShown(p)));
    await p.waitForFunction(() => { const b = document.querySelector(".chat-banner"); return b && !b.hidden; }, null, { timeout: 5000 })
      .then(() => check("grace: banner appears once the grace period is over", true), (e) => check("grace: banner appears once the grace period is over", false, String(e)));
    await ctx.close();
  }

  // 2. live, then the stream goes down
  setMode("up");
  const { ctx, p, errors } = await open(browser, "/");
  await p.waitForSelector(".chat-dot.live", { timeout: 5000 });
  check("live: banner hidden", !(await bannerShown(p)));
  check("live: send enabled", !(await sendDisabled(p)));
  await p.fill(".chat-input textarea", "first message");
  await p.press(".chat-input textarea", "Enter");
  await sleep(300);
  check("live: message reaches the relay", relay.sent.includes("first message"), relay.sent);
  pushReply("a reply");
  await p.waitForSelector(".msg.rodin", { timeout: 3000 })
    .then(() => check("live: reply renders", true), (e) => check("live: reply renders", false, String(e)));

  setMode("down");
  await p.waitForFunction(() => { const b = document.querySelector(".chat-banner"); return b && !b.hidden; }, null, { timeout: 5000 })
    .then(() => check("down: banner appears", true), (e) => check("down: banner appears", false, String(e)));
  const text = await p.evaluate(() => document.querySelector(".chat-banner").textContent);
  check("down: banner names the assistant and the consequence", /Disconnected from Rodin/.test(text) && /can't reach you/.test(text), text);
  check("down: send button disabled", await sendDisabled(p));
  check("down: dot is offline, not live", await p.evaluate(() => { const c = document.querySelector(".chat-dot").classList; return c.contains("offline") && !c.contains("live"); }));
  check("down: dot has a tooltip", await p.evaluate(() => /Disconnected/.test(document.querySelector(".chat-dot").title)));

  const sentBefore = relay.sent.length;
  await p.fill(".chat-input textarea", "draft that must survive");
  await p.press(".chat-input textarea", "Enter");
  await p.evaluate(() => document.querySelector(".chat-send").click());
  await sleep(400);
  check("down: Enter and the send button send nothing", relay.sent.length === sentBefore, relay.sent);
  check("down: typed text survives", (await draft(p)) === "draft that must survive", await draft(p));

  const hitsBefore = relay.streamHits;
  // backoff is 1s, 2s, 5s, 10s: by now the 1s and 2s retries have usually run, so allow for the 5s one
  await sleep(7000);
  check("down: watchdog keeps retrying (native reconnect has stopped by now)", relay.streamHits - hitsBefore >= 1, relay.streamHits - hitsBefore);
  check("down: only one stream is ever open", relay.open.size === 0, relay.open.size);

  // 3. recover through "Retry now"
  setMode("up");
  await p.click(".chat-banner-retry");
  await p.waitForSelector(".chat-dot.live", { timeout: 3000 })
    .then(() => check("retry now: reconnects immediately", true), (e) => check("retry now: reconnects immediately", false, String(e)));
  check("retry now: banner cleared", !(await bannerShown(p)));
  check("retry now: send enabled", !(await sendDisabled(p)));
  check("retry now: exactly one stream open", relay.open.size === 1, relay.open.size);
  check("retry now: draft still there", (await draft(p)) === "draft that must survive");
  await p.press(".chat-input textarea", "Enter");
  await sleep(300);
  check("retry now: the kept draft sends", relay.sent.includes("draft that must survive"), relay.sent);
  check("retry now: textarea cleared after a real send", (await draft(p)) === "");

  // 4. recover on its own, through the backoff
  setMode("down");
  await p.waitForFunction(() => { const b = document.querySelector(".chat-banner"); return b && !b.hidden; }, null, { timeout: 5000 });
  setMode("up");
  await p.waitForSelector(".chat-dot.live", { timeout: 9000 })
    .then(() => check("backoff: reconnects by itself once the stream is back", true), (e) => check("backoff: reconnects by itself once the stream is back", false, String(e)));
  check("backoff: banner cleared", !(await bannerShown(p)));
  check("backoff: one stream open", relay.open.size === 1, relay.open.size);
  check("no page errors", errors.length === 0, errors);
  await ctx.close();

  // 5. no relay configured: nothing connects, nothing offline
  {
    const hits = relay.streamHits;
    const { ctx: c, p: np, errors: e2 } = await open(browser, "/norelay");
    await sleep(2500);
    check("no relay: no stream requested", relay.streamHits === hits);
    check("no relay: no chat panel or banner", await np.evaluate(() => !document.querySelector("#chat-panel") && !document.querySelector(".chat-banner")));
    check("no relay: no page errors", e2.length === 0, e2);
    await c.close();
  }

  // 6. an assistant name that is markup stays text in the banner
  setMode("down");
  {
    const { ctx: c, p: hp } = await open(browser, "/hostile");
    await hp.waitForFunction(() => { const b = document.querySelector(".chat-banner"); return b && !b.hidden; }, null, { timeout: 5000 });
    check("hostile name: banner shows it as text", await hp.evaluate(() => {
      const b = document.querySelector(".chat-banner");
      return b.textContent.includes("<i>Bob</i>") && !b.querySelector("i");
    }));
    await c.close();
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 1));
process.exit(failed.length ? 1 : 0);
