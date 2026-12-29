// Browser test of the chat pane's markdown replies and multiple-choice answers. Part one serves static/ from this
// checkout beside a fake /relaychat (as tools/chat_offline_check.mjs does) and drives the pane on its own: the
// assistant's replies render as markdown and yours do not, an XSS corpus comes out inert (live and from history),
// the reading view's cleaner is unchanged by its move into markdown.js, the choice detector's cases, the buttons
// (tap, keyboard, offline, older sets, reload), and plain text when marked is not on the page. Part two starts the
// app from this checkout (throwaway root and state, the fake relay as WRITER_RELAY_CHAT) and checks the real
// index.html and wren.html load it all in the right order, including Wren's transcript copy across the change.
//
//   node tests/chat_markdown.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STATIC = path.join(REPO, "static");
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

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

// --- fake relay + static pages ---
const relay = { mode: "up", sent: [], open: new Set() };
function setMode(mode) {
  relay.mode = mode;
  if (mode === "down") { for (const res of relay.open) res.destroy(); relay.open.clear(); }
}
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };

const CONFIG = { owner: "Tester", assistant: "Rodin", relay: "/relaychat" };
const LIBS = `<script src="/static/vendor/marked/marked.min.js"></script><script src="/static/markdown.js"></script>`;
const stub = (libs, theme) => `<!doctype html><html${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8">
<script>window.vesselConfig = ${JSON.stringify(CONFIG)};</script>
<link rel="stylesheet" href="/static/tokens.css"><link rel="stylesheet" href="/static/panel.css"></head>
<body style="margin:0;background:var(--paper)"><button id="chat-btn"></button>${libs ? LIBS : ""}<script src="/static/panel.js"></script></body></html>`;

const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png" };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST" };
// an upload to show: a small two-tone picture, made here so the test carries no binary
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) row.set(y < h / 2 ? [122, 92, 46] : [35, 104, 140], 1 + x * 3);
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const PNG = png(240, 90);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const page = (html) => res.writeHead(200, { "content-type": "text/html" }).end(html);
  if (url.pathname === "/") return page(stub(true, url.searchParams.get("theme")));
  if (url.pathname === "/bare") return page(stub(false));
  if (url.pathname === "/lib") return page(`<!doctype html><html><body>${LIBS}</body></html>`);
  if (url.pathname.startsWith("/api/upload/")) return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (url.pathname === "/relaychat/stream") {
    if (relay.mode === "down") return res.writeHead(503, CORS).end("relay restarting");
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", ...CORS });
    res.write("retry: 100\n: hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  if (url.pathname === "/relaychat/send" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => { try { relay.sent.push(JSON.parse(raw).text); } catch {} res.writeHead(200, CORS).end("{}"); });
    return;
  }
  if (url.pathname.startsWith("/static/")) {
    const file = path.join(STATIC, path.normalize(url.pathname.slice("/static/".length)));
    if (!file.startsWith(STATIC) || !fs.existsSync(file)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  }
  res.writeHead(404).end();
});
const PORT = await freePort();
await new Promise((ok) => server.listen(PORT, "127.0.0.1", ok));
const BASE = `http://127.0.0.1:${PORT}`;

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });

async function session(url, { width = 1100, height = 860, init, size } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript((size) => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("vw_chat_open", "true");
      if (size) localStorage.setItem("vw_chat_size", JSON.stringify(size));
    }
    // anything the corpus manages to run lands here
    window.__hits = [];
    window.alert = (x) => window.__hits.push(String(x));
  }, size || null);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  await page.goto(url);
  return page;
}
const live = (p) => p.waitForSelector(".chat-dot.live", { timeout: 5000 });
const replies = (p) => p.locator(".chat-body .msg.rodin");
async function reply(p, text) {
  const n = await replies(p).count();
  pushReply(text);
  await p.waitForFunction((n) => document.querySelectorAll(".chat-body .msg.rodin").length > n, n, { timeout: 3000 });
  return replies(p).nth(n);
}

// --- the detector and the moved cleaner, on their own ---
// app.js's cleaner as it was before it moved into markdown.js, frozen here so the shared one is held to it.
const OLD_SANITIZE = `(html) => {
  const UNSAFE_ELEMENTS = "script,style,iframe,object,embed,link,meta,base,form,svg,math";
  const SAFE_URL = /^(https?:|mailto:|#|\\/|\\.{0,2}\\/|api\\/|static\\/|[^:]*$)/i;
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(UNSAFE_ELEMENTS).forEach((n) => n.remove());
  doc.querySelectorAll("*").forEach((n) => {
    for (const a of [...n.attributes]) {
      const isUrl = /^(href|src|xlink:href|action|formaction|srcset)$/i.test(a.name);
      if (/^on/i.test(a.name) || (isUrl && !SAFE_URL.test(a.value.trim()))) n.removeAttribute(a.name);
    }
  });
  return doc.body.innerHTML;
}`;

const XSS = [
  "<script>alert('script')</script>",
  "<img src=x onerror=alert('img-onerror')>",
  "<img src=\"api/upload/0123456789abcdef0123.png\" onload=alert('upload-onload')>",
  "<body onload=alert('body-onload')>",
  "<svg onload=alert('svg-onload')><circle r=5></circle></svg>",
  "<svg><script>alert('svg-script')</script></svg>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert('math')>",
  "<iframe src=\"javascript:alert('iframe-js')\"></iframe>",
  "<iframe srcdoc=\"<script>parent.alert('srcdoc')</script>\"></iframe>",
  "<object data=\"javascript:alert('object')\"></object>",
  "<embed src=\"javascript:alert('embed')\">",
  "[md-js](javascript:alert('md-js'))",
  "[md-js-case](JaVaScRiPt:alert('md-js-case'))",
  "[md-js-tab](java&#x09;script:alert('md-js-tab'))",
  "<a href=\"&#106;avascript:alert('entity')\">entity</a>",
  "<a href=\" javascript:alert('space')\">space</a>",
  "[md-data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "![md-img-js](javascript:alert('md-img-js'))",
  "<a href=\"vbscript:msgbox('vb')\">vb</a>",
  "<style>.chat-body{display:none !important} #chat-panel{display:none !important}</style>",
  "<div style=\"position:fixed;inset:0;background:red;z-index:9999\">cover</div>",
  "<p style=\"color:red\" class=\"chat-banner\" id=\"chat-btn\" name=\"vesselChat\">spoof</p>",
  "<form action=\"javascript:alert('form')\"><button formaction=\"javascript:alert('formaction')\">go</button></form>",
  "<input autofocus onfocus=alert('input-focus')>",
  "<details open ontoggle=alert('toggle')>details</details>",
  "<video><source onerror=alert('source')></video>",
  "<link rel=stylesheet href=\"data:text/css,body{display:none}\">",
  "<meta http-equiv=\"refresh\" content=\"0;url=javascript:alert('meta')\">",
  "<base href=\"javascript:alert('base')//\">",
  "<noscript><p title=\"</noscript><img src=x onerror=alert('noscript')>\">",
  "<template><script>alert('template')</script></template>",
  "<a href=\"https://example.com\" onclick=\"alert('onclick')\" style=\"color:red\">styled link</a>",
  "<img src=\"https://example.com/track.png\" srcset=\"javascript:alert('srcset') 1x\" alt=\"tracker\">",
  "`<script>alert('code')</script>`",
];

async function unitChecks() {
  const p = await session(`${BASE}/lib`);
  await p.waitForFunction(() => window.vesselMarkdown);
  const corpus = await p.evaluate((xss) => {
    const docs = ["# Title\n\nSome *em* and **strong**, a [link](https://example.com \"t\") and ![img](api/upload/0123456789abcdef0123.png).\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n- [ ] task\n- [x] done\n\n```mermaid\ngraph TD; A-->B;\n```\n\n> quote\n\n<span style=\"color:red\" class=\"x\" id=\"y\">styled</span>"];
    return [...docs, ...xss].flatMap((md) => [md, marked.parse(md, { gfm: true })]);
  }, XSS);
  const [same, outputs] = await p.evaluate(([old, corpus]) => {
    const before = eval(old);
    const diff = corpus.filter((h) => before(h) !== window.vesselMarkdown.sanitize(h));
    return [diff, corpus.length];
  }, [OLD_SANITIZE, corpus]);
  expect(`reading view: the shared cleaner matches app.js's old one on ${outputs} inputs`, same, []);
  expect("reading view: style, class and id still pass there (unchanged behaviour)", await p.evaluate(() => window.vesselMarkdown.sanitize('<span style="color:red" class="x" id="y">s</span>')), '<span style="color:red" class="x" id="y">s</span>');

  const yes = {
    "question then list": ["Which one?\n\n1. a\n2. b", { start: 1, count: 2 }],
    "context lines, question, list, trailing blank lines": ["Here is the plan.\nShould we ship it?\n1. Yes\n2. No\n3. Later\n\n  \n", { start: 1, count: 3 }],
    "question in bold": ["**Pick one?**\n\n1. a\n2. b", { start: 1, count: 2 }],
    "list starting at 3": ["Pick?\n\n3. c\n4. d", { start: 3, count: 2 }],
    "eight items": ["Pick?\n\n" + [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${n}. item ${n}`).join("\n"), { start: 1, count: 8 }],
    "loose list": ["Pick?\n\n1. a\n\n2. b\n", { start: 1, count: 2 }],
    "inline formatting in items": ["Which path?\n\n1. **Fast** path\n2. The `slow` one", { start: 1, count: 2 }],
    "earlier paragraphs and a heading": ["## Plan\n\nWe could go two ways.\n\nWhich do you want?\n\n1. a\n2. b", { start: 1, count: 2 }],
  };
  const no = {
    "list not last": "Pick?\n\n1. a\n2. b\n\nThoughts welcome.",
    "no question": "Options:\n\n1. a\n2. b",
    "question not in the paragraph just before": "Pick?\n\nSome text.\n\n1. a\n2. b",
    "question mark mid-line only": "Is it? I think so.\n\n1. a\n2. b",
    "one item": "Pick?\n\n1. a",
    "nine items": "Pick?\n\n" + [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}. item ${n}`).join("\n"),
    "list in a code block": "Pick?\n\n```\n1. a\n2. b\n```",
    "list in a code block, trailing text after": "Pick?\n\n```\n1. a\n2. b\n```\n",
    "unordered list": "Pick?\n\n- a\n- b",
    "an item with a nested list": "Pick?\n\n1. a\n   - x\n2. b",
    "an item with a second line": "Pick?\n1. a\n2. b\nmore",
    "list in a blockquote": "Pick?\n\n> 1. a\n> 2. b",
    "empty": "",
  };
  const got = await p.evaluate(([yes, no]) => ({
    yes: Object.fromEntries(Object.entries(yes).map(([k, [md]]) => [k, window.vesselMarkdown.choicesIn(md)])),
    no: Object.fromEntries(Object.entries(no).map(([k, md]) => [k, window.vesselMarkdown.choicesIn(md)])),
  }), [yes, no]);
  for (const [k, [, want]] of Object.entries(yes)) expect(`choices: ${k}`, got.yes[k], want);
  for (const k of Object.keys(no)) expect(`no choices: ${k}`, got.no[k], null);
  expect("unit page: no errors", p.errors, []);
  await p.context().close();
}

// What must never be in the transcript, whatever a reply contained.
const auditTranscript = (p) => p.evaluate(() => {
  const body = document.querySelector(".chat-body");
  const bad = [];
  const forbidden = "script,style,iframe,frame,object,embed,svg,math,form,link,meta,base,template,noscript,video,audio,source,details,textarea,select";
  body.querySelectorAll(forbidden).forEach((n) => bad.push("element " + n.tagName));
  body.querySelectorAll("input").forEach((n) => { if (n.type !== "checkbox" || !n.disabled) bad.push("live input"); });
  body.querySelectorAll("button:not(.chat-choice)").forEach(() => bad.push("foreign button"));
  const ourClasses = /^(msg|user|rodin|pending|quote|chat-md|chat-img|chat-choices|chat-choice|chat-choice-n|chat-choice-label|picked|answered|language-[\w+-]+)$/;
  for (const n of body.querySelectorAll(".msg *")) {
    for (const a of n.attributes) {
      if (/^on/i.test(a.name)) bad.push(`${n.tagName} ${a.name}`);
      if (/^(style|id|name|srcset|srcdoc|formaction|action)$/i.test(a.name)) bad.push(`${n.tagName} ${a.name}`);
      if (/^(href|src)$/i.test(a.name) && !/^(https?:|mailto:|#|\/|\.{0,2}\/|api\/|static\/|[^:]*$)/i.test(a.value.trim())) bad.push(`${n.tagName} ${a.name}=${a.value}`);
    }
    for (const c of n.classList) if (!ourClasses.test(c)) bad.push(`${n.tagName} class ${c}`);
  }
  for (const img of body.querySelectorAll("img")) if (!/^api\/upload\/[0-9a-f]{20}\.(png|jpg|gif|webp)$/.test(img.getAttribute("src") || "")) bad.push("foreign img " + img.getAttribute("src"));
  for (const a of body.querySelectorAll(".chat-md a[href]")) if (a.target !== "_blank" || !/\bnoopener\b/.test(a.rel)) bad.push("link without a new tab and noopener: " + a.href);
  const panel = document.querySelector("#chat-panel");
  return { bad, hits: window.__hits, bodyShown: getComputedStyle(body).display !== "none", panelShown: getComputedStyle(panel).display !== "none",
    spoofed: !!document.querySelector(".chat-body .chat-banner, .chat-body #chat-btn") };
});

const SAMPLE = [
  "## Deploy status",
  "",
  "The **writer** is healthy and *relayd* restarted cleanly. Details: [the runbook](https://example.com/runbook).",
  "",
  "- build `vw-2026-12-14` passed",
  "- 3 checks green",
  "",
  "> The backup window opens at 02:00.",
  "",
  "```sh",
  "systemctl --user status vessel-writer.service --no-pager --lines=20 | grep -E 'Active|Main PID'",
  "```",
  "",
  "| Service | State | Since | Note |",
  "|---|:-:|--:|---|",
  "| writer | up | 09:12 | serving the tailnet on the usual port |",
  "| relayd | up | 09:14 | restarted after the config change |",
  "",
  "![](api/upload/0123456789abcdef0123.png)",
  "![remote](https://example.com/remote.png)",
].join("\n");
const QUESTION = "Should I roll the same change out to the guest instance now?\n\n1. **Yes**, roll it out now\n2. No, leave it\n3. Wait for `v2` first";

async function paneChecks() {
  setMode("up");
  relay.sent.length = 0;
  const p = await session(`${BASE}/`);
  await live(p);

  // --- markdown for the assistant, plain text for you
  const m = await reply(p, SAMPLE);
  const shape = await m.evaluate((m) => {
    const md = m.querySelector(".chat-md");
    const q = (s) => !!md.querySelector(s);
    const a = md.querySelector("a[href='https://example.com/runbook']");
    return {
      md: !!md, h2: q("h2"), strong: q("strong"), em: q("em"), ul: q("ul > li"), inlineCode: q("li code"), pre: q("pre > code.language-sh"),
      table: q("table th") && md.querySelector("td[align=center]") !== null, quote: q("blockquote"),
      link: a ? [a.target, a.rel] : null, upload: !!md.querySelector("img.chat-img[src^='api/upload/']"),
      remoteIsLink: !md.querySelector("img[src*='example.com']") && !!md.querySelector("a[href='https://example.com/remote.png']"),
      source: m.dataset.text.startsWith("## Deploy status"),
    };
  });
  expect("assistant markdown renders", shape, { md: true, h2: true, strong: true, em: true, ul: true, inlineCode: true, pre: true, table: true, quote: true,
    link: ["_blank", "noopener noreferrer"], upload: true, remoteIsLink: true, source: true });
  const wide = await reply(p, "| " + ["Service", "State", "Since", "Owner", "Region", "Restarts", "Version", "Checksum"].join(" | ") + " |\n|" + "---|".repeat(8) + "\n| " +
    ["writer", "running", "09:12", "jeanh", "tailnet", "0", "vw-2026-12-14", "sha256:9f2c4e1a7b"].join(" | ") + " |");
  const fit = await m.evaluate((m, wide) => {
    const pre = m.querySelector("pre"), table = wide.querySelector("table"), body = document.querySelector(".chat-body");
    return { preScrolls: pre.scrollWidth > pre.clientWidth && getComputedStyle(pre).overflowX === "auto",
      tableScrolls: table.scrollWidth > table.clientWidth && getComputedStyle(table).overflowX === "auto",
      inside: m.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1,
      h2Modest: parseFloat(getComputedStyle(m.querySelector("h2")).fontSize) <= 1.15 * parseFloat(getComputedStyle(m).fontSize) };
  }, await wide.elementHandle());
  expect("code and tables scroll inside the bubble; headings modest", fit, { preScrolls: true, tableScrolls: true, inside: true, h2Modest: true });

  const mine = "**not bold** and `not code`\n# not a heading\n1. not\n2. a list?";
  await p.fill(".chat-input textarea", mine);
  await p.press(".chat-input textarea", "Enter");
  await p.waitForFunction(() => document.querySelector(".chat-body .msg.user"));
  expect("your message stays plain text", await p.evaluate(() => {
    const u = [...document.querySelectorAll(".chat-body .msg.user")].pop();
    return [u.textContent, u.children.length, !!u.dataset.text];
  }), [mine, 0, false]);
  await sleep(200);
  expect("your message is sent as typed", relay.sent.pop(), mine);

  // --- the corpus, live: one reply per payload and one with all of them
  for (const x of XSS) await reply(p, "payload: " + x);
  await reply(p, "all at once:\n\n" + XSS.join("\n\n"));
  await sleep(800);   // any onload/onerror would have fired by now
  const audit = await auditTranscript(p);
  expect("xss live: nothing forbidden in the transcript", audit.bad, []);
  expect("xss live: nothing ran", audit.hits, []);
  truthy("xss live: the pane is still shown", audit.bodyShown && audit.panelShown);
  truthy("xss live: nothing passes for the pane's own parts", !audit.spoofed);
  truthy("xss live: code spans show markup as text", await p.evaluate(() => [...document.querySelectorAll(".chat-md code")].some((c) => c.textContent === "<script>alert('code')</script>")));

  // --- choices: tap
  const q1 = await reply(p, QUESTION);
  const q1State = await q1.evaluate((m) => ({
    list: !!m.querySelector(".chat-md ol"),
    buttons: [...m.querySelectorAll(".chat-choice")].map((b) => [b.querySelector(".chat-choice-n").textContent, b.querySelector(".chat-choice-label").textContent, b.disabled, b.type]),
    bold: !!m.querySelector(".chat-choice strong"), code: !!m.querySelector(".chat-choice code"),
    tall: [...m.querySelectorAll(".chat-choice")].every((b) => b.getBoundingClientRect().height >= 44),
    group: m.querySelector(".chat-choices").getAttribute("role"),
  }));
  expect("choices: the list is drawn as buttons", q1State, {
    list: false,
    buttons: [["1.", "Yes, roll it out now", false, "button"], ["2.", "No, leave it", false, "button"], ["3.", "Wait for v2 first", false, "button"]],
    bold: true, code: true, tall: true, group: "group" });
  await q1.locator(".chat-choice").nth(1).click();
  await sleep(250);
  expect("choices: a tap sends \"<n>. <item>\"", relay.sent.pop(), "2. No, leave it");
  expect("choices: the set is disabled and the pick marked", await q1.evaluate((m) => [...m.querySelectorAll(".chat-choice")].map((b) => [b.disabled, b.classList.contains("picked"), b.getAttribute("aria-pressed")])),
    [[true, false, "false"], [true, true, "true"], [true, false, "false"]]);
  expect("choices: the pick shows as your message", await p.evaluate(() => [...document.querySelectorAll(".chat-body .msg.user")].pop().textContent), "2. No, leave it");
  await q1.locator(".chat-choice").nth(0).click({ force: true });
  await sleep(200);
  expect("choices: a disabled set sends nothing", relay.sent.length, 0);

  // --- choices: keyboard, and only the newest set is live
  const q2 = await reply(p, "Which log should I tail?\n\n1. relayd\n2. writer");
  expect("choices: an answered older set stays disabled", await q1.evaluate((m) => [...m.querySelectorAll(".chat-choice")].every((b) => b.disabled)), true);
  let focused = false;
  for (let i = 0; i < 40 && !focused; i++) {
    await p.keyboard.press("Tab");
    focused = await p.evaluate(() => document.activeElement && document.activeElement.classList.contains("chat-choice"));
  }
  truthy("choices: reachable with Tab", focused);
  expect("choices: visible focus", await p.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2; }), true);
  if (SHOT_DIR) await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, "choices-focus.png") });
  await p.keyboard.press("Enter");
  await sleep(250);
  expect("choices: Enter on a focused choice sends it", relay.sent.pop(), "1. relayd");

  const q3 = await reply(p, "Restart it now?\n\n1. Yes\n2. No");
  await reply(p, "Also, the disk is at 41%.");
  expect("choices: a newer reply disables an unanswered set", await q3.evaluate((m) => [...m.querySelectorAll(".chat-choice")].map((b) => b.disabled)), [true, true]);

  // --- a free answer still works while a set is live
  const q4 = await reply(p, "Keep the old build around?\n\n1. Keep it\n2. Delete it");
  await p.fill(".chat-input textarea", "keep it for a week, then delete");
  await p.press(".chat-input textarea", "Enter");
  await sleep(250);
  expect("choices: typing a free answer sends it", relay.sent.pop(), "keep it for a week, then delete");
  expect("choices: a free answer picks nothing", await q4.evaluate((m) => m.querySelectorAll(".chat-choice.picked").length), 0);

  // --- offline: a tap neither sends nor spends the set
  const q5 = await reply(p, "Ready to merge?\n\n1. Merge\n2. Hold");
  setMode("down");
  await p.waitForFunction(() => { const b = document.querySelector(".chat-banner"); return b && !b.hidden; }, null, { timeout: 6000 });
  await q5.locator(".chat-choice").nth(0).click();
  await sleep(250);
  expect("choices offline: nothing sent", relay.sent.length, 0);
  expect("choices offline: the set stays live", await q5.evaluate((m) => [...m.querySelectorAll(".chat-choice")].map((b) => b.disabled)), [false, false]);
  setMode("up");
  await p.click(".chat-banner-retry");
  await live(p);
  await q5.locator(".chat-choice").nth(0).click();
  await sleep(250);
  expect("choices: after reconnecting, the tap sends", relay.sent.pop(), "1. Merge");
  expect("pane: no page errors", p.errors, []);

  // --- reload: history renders the same, picks are remembered, the corpus is still inert
  const before = await p.evaluate(() => [...document.querySelectorAll(".chat-body .msg")].map((m) => m.innerHTML));
  await p.reload();
  await live(p);
  await sleep(800);
  const after = await p.evaluate(() => [...document.querySelectorAll(".chat-body .msg")].map((m) => m.innerHTML));
  expect("history: every message renders as it did live", after.length === before.length && after.every((h, i) => h === before[i]), true);
  const restored = await p.evaluate(() => [...document.querySelectorAll(".chat-body .chat-choices")].map((g) =>
    [...g.querySelectorAll(".chat-choice")].map((b) => (b.classList.contains("picked") ? "P" : "") + (b.disabled ? "d" : "e")).join(" ")));
  expect("history: picks marked, every set disabled (the last one was answered)", restored, ["d Pd d", "Pd d", "d d", "d d", "Pd d"]);
  const audit2 = await auditTranscript(p);
  expect("xss history: nothing forbidden", audit2.bad, []);
  expect("xss history: nothing ran", audit2.hits, []);
  expect("history: no page errors", p.errors, []);

  // a reload with the last question unanswered leaves it live
  await reply(p, "One more?\n\n1. Yes\n2. No");
  await p.reload();
  await live(p);
  expect("history: the newest unanswered set is live after a reload", await p.evaluate(() => [...document.querySelectorAll(".chat-body .chat-choices")].pop().querySelectorAll(".chat-choice:not(:disabled)").length), 2);
  await p.context().close();
}

async function fallbackChecks() {
  setMode("up");
  const p = await session(`${BASE}/bare`, { init: () => { if (!sessionStorage.getItem("cleared")) { sessionStorage.setItem("cleared", "1"); localStorage.removeItem("vw_chat_hist"); } } });
  await live(p);
  const text = "**bold** reply\n\nPick?\n\n1. a\n2. b\n![](api/upload/0123456789abcdef0123.png)";
  const m = await reply(p, text);
  expect("no marked: the reply is plain text, as before", await m.evaluate((m) => [!!m.querySelector(".chat-md, strong, .chat-choice"), m.textContent.includes("**bold** reply"), !!m.querySelector("img.chat-img")]), [false, true, true]);
  await reply(p, XSS.join("\n"));
  await sleep(500);
  const audit = await auditTranscript(p);
  expect("no marked: the corpus is inert", [audit.bad, audit.hits], [[], []]);
  expect("no marked: no page errors", p.errors, []);
  await p.context().close();
}

async function screenshots() {
  if (!SHOT_DIR) return;
  for (const theme of ["light", "dark"]) {
    const p = await session(`${BASE}/?theme=${theme}`, { width: 1100, height: 980, size: { w: 520, h: 940 },
      init: () => { if (!sessionStorage.getItem("cleared")) { sessionStorage.setItem("cleared", "1"); localStorage.removeItem("vw_chat_hist"); } } });
    await live(p);
    await reply(p, SAMPLE);
    await reply(p, QUESTION);
    await p.waitForTimeout(300);
    await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, `chat-markdown-${theme}.png`) });
    await p.locator(".chat-choice").nth(0).click();
    await p.waitForTimeout(300);
    await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, `chat-choice-picked-${theme}.png`) });
    await p.context().close();
  }
  const p = await session(`${BASE}/?theme=dark`, { width: 390, height: 800,
    init: () => { if (!sessionStorage.getItem("cleared")) { sessionStorage.setItem("cleared", "1"); localStorage.removeItem("vw_chat_hist"); localStorage.setItem("vw_chat_full", "true"); } } });
  await live(p);
  await reply(p, QUESTION);
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(SHOT_DIR, "chat-choices-phone-dark.png") });
  await p.context().close();
}

// --- part two: the real pages ---
async function startApp(ui) {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-chatmd-"));
  const root = path.join(tmp, "root"), state = path.join(tmp, "state");
  fs.mkdirSync(root); fs.mkdirSync(state);
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9",
    WRITER_RELAY_CHAT: `${BASE}/relaychat`, WRITER_ASSISTANT_NAME: "Rodin",
  };
  if (ui === "wren") env.WRITER_UI = "wren";
  const child = spawn(UVICORN, ["app:app", "--app-dir", path.join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
    { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { try { process.kill(child.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(child.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); fs.rmSync(tmp, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/")).ok) return { base, stop }; } catch (_) {}
    await sleep(150);
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

async function realPage(ui) {
  setMode("up");
  relay.sent.length = 0;
  const app = await startApp(ui);
  try {
    // Wren keeps its own copy of the transcript and matches it against panel.js's by text. Its log from before this
    // change holds a reply's source text; the reply now renders as markdown, and must still match (no duplicates).
    const seed = () => {
      if (sessionStorage.getItem("seeded2")) return;
      sessionStorage.setItem("seeded2", "1");
      const hist = [{ role: "user", text: "first question", t: 1 }, { role: "rodin", text: "**Bold** opening of a reply with `code`", t: 2 }, { role: "user", text: "second question", t: 3 }];
      localStorage.setItem("vw_chat_hist", JSON.stringify(hist));
      localStorage.setItem("vw_wren_chat_log", JSON.stringify(hist.map(({ role, text }) => ({ role, text }))));
    };
    const p = await session(app.base + "/", { width: 1300, height: 900, init: seed });
    await live(p);
    await sleep(600);
    expect(`${ui}: markdown.js loads before app.js and panel.js`, await p.evaluate(() => !!(window.vesselMarkdown && window.vesselMarkdown.available())), true);
    expect(`${ui}: restored history renders as markdown, nothing duplicated`, await p.evaluate(() => {
      const msgs = [...document.querySelectorAll(".chat-body .msg")];
      return [msgs.map((m) => m.className.replace(/ receipt/, "")), !!document.querySelector(".chat-body .msg.rodin .chat-md strong")];
    }), [["msg user", "msg rodin", "msg user"], true]);
    const q = await reply(p, QUESTION);
    expect(`${ui}: choices drawn`, await q.locator(".chat-choice").count(), 3);
    await q.locator(".chat-choice").nth(2).click();
    await sleep(300);
    expect(`${ui}: a tap sends through the relay`, relay.sent.pop(), "3. Wait for v2 first");
    if (ui === "wren") {
      expect("wren: the transcript copy logs the reply's source", await p.evaluate(() => JSON.parse(localStorage.getItem("vw_wren_chat_log")).filter((e) => e.role === "rodin").map((e) => e.text).pop()), QUESTION);
      await p.reload();
      await live(p);
      await sleep(600);
      expect("wren: after a reload, still nothing duplicated", await p.evaluate(() => [...document.querySelectorAll(".chat-body .msg")].map((m) => m.classList.contains("user") ? "u" : "r").join("")), "ururu");
      if (SHOT_DIR) await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, "wren-chat.png") });
    }
    // the reading view still renders, through the shared cleaner
    await fetch(app.base + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "md.md", content: "# Doc\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<img src=x onerror=alert('preview')>\n" }) });
    await p.goto(app.base + "/?doc=md.md");
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Doc"));
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForSelector("#preview .table-wrap");
    await sleep(500);
    expect(`${ui}: reading view renders and stays clean`, await p.evaluate(() => [!!document.querySelector("#preview h1"), !!document.querySelector("#preview img[onerror]"), window.__hits]), [true, false, []]);
    expect(`${ui}: no page errors`, p.errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await p.context().close();
  } finally {
    app.stop();
  }
}

try {
  await unitChecks();
  await paneChecks();
  await fallbackChecks();
  await screenshots();
  await realPage("plain");
  await realPage("wren");
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify({ checks, failed: failures.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
