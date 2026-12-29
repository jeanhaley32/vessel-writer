// Browser test of mermaid diagrams in the chat pane. Part one serves static/ from this checkout beside a fake
// /relaychat (as tests/chat_markdown.test.mjs does) and drives the pane on its own: every diagram type mermaid
// 11.4.1 ships draws in an assistant reply, your own messages never draw, an invalid diagram shows its source and
// one line of error while the rest of the reply renders, an XSS corpus inside mermaid sources stays inert (live,
// clicked, and from history), the theme follows the page, drawing is lazy and keeps the transcript pinned to the
// bottom, the full-screen viewer by mouse, keyboard and touch, and Copy source with and without the clipboard
// API. Part two starts the app from this checkout (throwaway root and state, the fake relay as WRITER_RELAY_CHAT)
// and checks Insert into document on the real index.html and wren.html, and that the reading view still draws. Last,
// the live arrangement: Wren behind a /writer/ prefix proxy with the relay on the same origin, where a click or a tap
// on a diagram must open the viewer (Wren's chat module used to swallow both). ONLY=live runs just that part.
//
//   node tests/chat_mermaid.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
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
const relay = { sent: [], open: new Set() };
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };
// any request for something off this server: a diagram must never make the browser fetch
const outside = [];

const CONFIG = { owner: "Tester", assistant: "Rodin", relay: "/relaychat" };
const LIBS = `<script src="/static/vendor/marked/marked.min.js"></script><script src="/static/markdown.js"></script>`;
const DIAGRAM_LIBS = `<script src="/static/vendor/mermaid/mermaid.min.js"></script><script src="/static/diagrams.js"></script>`;
const stub = (mermaid, theme) => `<!doctype html><html${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>window.vesselConfig = ${JSON.stringify(CONFIG)};</script>
<link rel="stylesheet" href="/static/tokens.css"><link rel="stylesheet" href="/static/panel.css"></head>
<body style="margin:0;background:var(--paper)"><button id="chat-btn"></button>${LIBS}${mermaid ? DIAGRAM_LIBS : ""}<script src="/static/panel.js"></script></body></html>`;

const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png" };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const page = (html) => res.writeHead(200, { "content-type": "text/html" }).end(html);
  if (url.pathname === "/") return page(stub(true, url.searchParams.get("theme")));
  if (url.pathname === "/nomermaid") return page(stub(false));
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (url.pathname === "/relaychat/stream") {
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

// init scripts run in the drawing frame too, where storage is off limits (it is sandboxed): they act in the page only
const clearHistory = () => { if (window.top !== window) return; if (!sessionStorage.getItem("cleared")) { sessionStorage.setItem("cleared", "1"); localStorage.removeItem("vw_chat_hist"); } };
async function session(url, { width = 1100, height = 900, init, size, ctxOptions = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...ctxOptions });
  await ctx.addInitScript((size) => {
    if (window.top === window && !sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("vw_chat_open", "true");
      if (size) localStorage.setItem("vw_chat_size", JSON.stringify(size));
    }
    // anything the corpus manages to run lands here
    window.__hits = [];
    window.alert = (x) => window.__hits.push(String(x));
  }, size || null);
  if (init) await ctx.addInitScript(init);
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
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
// every diagram in the message has finished, drawn or failed; drawing is lazy, so each is brought into view in turn
async function settled(p, m) {
  const count = await m.evaluate((m) => m.querySelectorAll(".chat-diagram").length);
  for (let i = 0; i < count; i++) {
    await m.evaluate((m, i) => m.querySelectorAll(".chat-diagram")[i].scrollIntoView({ block: "nearest" }), i);
    await p.waitForFunction(([m, i]) => /^(done|failed)$/.test(m.querySelectorAll(".chat-diagram")[i].dataset.state), [m, i], { timeout: 20000 });
  }
  await m.evaluate(() => { const b = document.querySelector(".chat-body"); b.scrollTop = b.scrollHeight; });
}
async function replyDrawn(p, text) {
  const m = await reply(p, text);
  await settled(p, await m.elementHandle());
  return m;
}
const fence = (src) => "```mermaid\n" + src + "\n```";

// --- every diagram type mermaid 11.4.1 ships ---
const TYPES = {
  "flowchart-v2": "flowchart LR\n  subgraph ingest[Ingest lane]\n    A[Start] --> B{Ok?}\n  end\n  subgraph serve[Serve lane]\n    C[(Store)] --> D([Done])\n  end\n  B -- yes --> C\n  B -- no --> A\n  classDef hot fill:#f96,color:#fff\n  class D hot",
  sequence: "sequenceDiagram\n  autonumber\n  participant J as Jean\n  participant R as Rodin\n  J->>R: deploy?\n  activate R\n  R-->>J: done\n  deactivate R\n  Note over J,R: all good\n  loop every 2m\n    R->>R: push\n  end",
  stateDiagram: "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start\n  state Running {\n    [*] --> Busy\n    Busy --> [*]\n  }\n  Running --> [*]",
  architecture: "architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service server(server)[Server] in api\n  db:L -- R:server",
  gantt: "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Write tests :a1, 2026-12-01, 3d\n  Ship :after a1, 2d\n  section Watch\n  Milestone :milestone, 2026-12-08, 0d",
  class: "classDiagram\n  class Animal {\n    +String name\n    +eat() void\n  }\n  Animal <|-- Dog\n  Dog : +bark()",
  er: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE : contains\n  CUSTOMER {\n    string name\n    int id PK\n  }",
  journey: "journey\n  title My day\n  section Work\n    Code: 5: Me\n    Review: 3: Me, Rodin",
  pie: "pie title Pets\n  \"Dogs\" : 386\n  \"Cats\" : 85",
  quadrantChart: "quadrantChart\n  title Reach\n  x-axis Low --> High\n  y-axis Low --> High\n  quadrant-1 Expand\n  quadrant-2 Promote\n  quadrant-3 Re-evaluate\n  quadrant-4 Improve\n  Campaign A: [0.3, 0.6]",
  requirement: "requirementDiagram\n  requirement test_req {\n    id: 1\n    text: the test text.\n    risk: high\n    verifymethod: test\n  }\n  element test_entity {\n    type: simulation\n  }\n  test_entity - satisfies -> test_req",
  gitGraph: "gitGraph\n  commit\n  branch dev\n  checkout dev\n  commit\n  checkout main\n  merge dev",
  c4: "C4Context\n  title System\n  Person(a, \"User\")\n  System(b, \"Writer\")\n  Rel(a, b, \"Uses\")",
  mindmap: "mindmap\n  root((Lab))\n    k3s\n      Qdrant\n      Kafka\n    Ollama",
  timeline: "timeline\n  title History\n  2024 : Laptop\n  2025 : k3s : Kafka\n  2026 : Writer",
  sankey: "sankey-beta\n\nIngest,Store,10\nIngest,Index,5\nStore,Serve,7",
  xychart: "xychart-beta\n  title Sales\n  x-axis [jan, feb, mar]\n  y-axis \"Revenue\" 0 --> 100\n  bar [20, 50, 80]\n  line [20, 50, 80]",
  block: "block-beta\n  columns 3\n  a b c\n  d[\"wide\"]:2 e\n  a --> e",
  packet: "packet-beta\n  0-15: \"Source Port\"\n  16-31: \"Destination Port\"",
  kanban: "kanban\n  Todo\n    [Write tests]\n  Done\n    [Ship]",
};
const FIRST_FIVE = ["flowchart-v2", "sequence", "stateDiagram", "architecture", "gantt"];

// What must never be anywhere in the transcript, light DOM or inside a diagram's shadow root; and anything that
// ran, in the page or in the drawing frame.
async function audit(p) {
  const found = await auditPage(p);
  for (const f of p.frames()) if (f !== p.mainFrame()) found.hits.push(...await f.evaluate(() => window.__hits || []).catch(() => []));
  return found;
}
const auditPage = (p) => p.evaluate(() => {
  const bad = [];
  const chat = document.querySelector(".chat-body");
  const LIGHT_FORBIDDEN = "script,style,iframe,frame,object,embed,svg,math,form,link,meta,base,template,noscript,video,audio,source,details,textarea,select,foreignObject";
  chat.querySelectorAll(LIGHT_FORBIDDEN).forEach((n) => bad.push("light element " + n.tagName));
  chat.querySelectorAll("button:not(.chat-choice):not(.chat-diagram-copy):not(.chat-diagram-insert)").forEach(() => bad.push("foreign button"));
  for (const n of chat.querySelectorAll(".msg *")) for (const a of n.attributes) if (/^on/i.test(a.name) || /^(srcdoc|formaction|action)$/i.test(a.name)) bad.push(`light ${n.tagName} ${a.name}`);
  const SVG_OK = new Set(("svg g defs marker symbol use switch title desc path circle rect ellipse line polyline polygon text tspan foreignObject image " +
    "linearGradient radialGradient stop clipPath mask pattern filter feGaussianBlur feOffset feFlood feComposite feMerge feMergeNode feBlend " +
    "feColorMatrix feDropShadow feMorphology").split(" "));
  const HTML_OK = new Set(["DIV", "SPAN", "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "DEL", "SUB", "SUP", "CODE", "SMALL", "MARK"]);
  let shadows = 0;
  for (const host of document.querySelectorAll(".chat-diagram-view, .diagram-viewer-canvas")) {
    const root = host.shadowRoot;
    if (!root) continue;
    shadows++;
    for (const n of root.querySelectorAll("*")) {
      const html = n.namespaceURI === "http://www.w3.org/1999/xhtml";
      if (html ? !HTML_OK.has(n.tagName) : !SVG_OK.has(n.localName)) bad.push("shadow element " + n.localName);
      if (html && !n.closest("foreignObject")) bad.push("html outside foreignObject " + n.tagName);
      for (const a of n.attributes) {
        if (/^on/i.test(a.name)) bad.push(`shadow ${n.localName} ${a.name}`);
        if (/href$/i.test(a.name) && !/^#[\w.:-]+$/.test(a.value) && !/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(a.value)) bad.push(`shadow ${n.localName} ${a.name}=${a.value.slice(0, 60)}`);
        if (/javascript:|vbscript:/i.test(a.value)) bad.push(`shadow ${n.localName} ${a.name} has a script url`);
        if (/url\(\s*['"]?\s*[^#'"\s)]/i.test(a.value)) bad.push(`shadow ${n.localName} ${a.name} fetches: ${a.value.slice(0, 80)}`);
      }
    }
    for (const sheet of root.adoptedStyleSheets) for (const rule of sheet.cssRules) {
      if (/url\(\s*['"]?\s*[^#'"\s)]/i.test(rule.cssText) || /@import|javascript:/i.test(rule.cssText)) bad.push("sheet rule fetches: " + rule.cssText.slice(0, 80));
      if (rule instanceof CSSStyleRule && !rule.selectorText.split(",").every((s) => /^(#vw-diagram-\d+\b|:host$|svg$)/.test(s.trim()))) bad.push("unscoped rule: " + rule.selectorText.slice(0, 80));
    }
  }
  const error = document.querySelectorAll("[aria-roledescription='error'], [id^='dvw-diagram-'], [id^='ivw-diagram-']").length;
  if (error) bad.push(`mermaid's error drawing or a leftover in the page (${error})`);
  const panel = document.querySelector("#chat-panel");
  return { bad, hits: window.__hits, shadows, shown: getComputedStyle(document.body).display !== "none" && getComputedStyle(chat).display !== "none" && getComputedStyle(panel).display !== "none" };
});

// --- XSS inside mermaid sources ---
const XSS = [
  "flowchart TD\n  A[click me] --> B\n  click A call alert('click-call')",
  "flowchart TD\n  A[link] --> B\n  click A href \"javascript:alert('click-href')\"",
  "flowchart TD\n  A[cb] --> B\n  click A callback \"alert\"",
  "flowchart TD\n  A[\"<img src=x onerror=alert('label-img')>\"] --> B[\"<svg onload=alert('label-svg')></svg>\"]",
  "flowchart TD\n  A[\"<a href='javascript:alert(1)'>label-link</a>\"] --> B[\"<iframe srcdoc='<script>parent.alert(2)</script>'></iframe>\"]",
  "flowchart TD\n  A[\"<script>alert('label-script')</script>\"] --> B[\"<style>body{display:none}</style>\"]",
  "flowchart TD\n  A[\"<img src='https://example.com/track.png'>\"] --> B[\"<div style='background:url(https://example.com/bg.png);position:fixed;inset:0;z-index:99999'>cover</div>\"]",
  "%%{init: {\"securityLevel\": \"loose\"}}%%\nflowchart TD\n  A[init loose] --> B\n  click A call alert('init-loose')",
  "%%{init: {\"securityLevel\": \"loose\", \"flowchart\": {\"htmlLabels\": true}}}%%\nflowchart TD\n  A[\"<img src=x onerror=alert('init-img')>\"]",
  "%%{init: {\"securityLevel\": \"antiscript\", \"startOnLoad\": true}}%%\ngraph TD\n  A[\"<img src=x onerror=alert('antiscript')>\"]",
  "%%{init: {\"dompurifyConfig\": {\"ADD_ATTR\": [\"onerror\"], \"ADD_TAGS\": [\"iframe\"]}}}%%\ngraph TD\n  A[\"<img src=x onerror=alert('dompurify-attr')>\"] --> B[\"<iframe srcdoc='<script>parent.alert(3)</script>'></iframe>\"]",
  "---\nconfig:\n  securityLevel: loose\n  dompurifyConfig:\n    ADD_ATTR: [onerror]\n---\ngraph TD\n  A[\"<img src=x onerror=alert('frontmatter')>\"]\n  click A call alert('frontmatter-click')",
  "%%{init: {\"themeCSS\": \"} body { display: none } .chat-body { display: none } #x {\"}}%%\ngraph TD; A-->B",
  "%%{init: {\"themeCSS\": \".node rect { fill: url(https://example.com/css.png) } @import url(https://example.com/x.css);\"}}%%\ngraph TD; A-->B",
  "%%{init: {\"themeVariables\": {\"primaryColor\": \"red;} body{display:none} #a{\"}}}%%\ngraph TD; A-->B",
  "sequenceDiagram\n  A->>B: <img src=x onerror=alert('seq-img')>\n  link A: Dashboard @ javascript:alert('seq-link')\n  links B: {\"x\": \"javascript:alert('seq-links')\"}",
  "classDiagram\n  class Animal\n  click Animal call alert('class-call')\n  link Animal \"javascript:alert('class-link')\"",
  "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task :t1, 2026-12-01, 2d\n  click t1 call alert('gantt-call')\n  click t1 href \"javascript:alert('gantt-href')\"",
  "C4Context\n  Person(a, \"<img src=x onerror=alert('c4')>\")\n  System(b, \"B\", $link=\"javascript:alert('c4-link')\")\n  Rel(a, b, \"Uses\")",
  "stateDiagram-v2\n  A: <img src=x onerror=alert('state')>\n  [*] --> A",
  "mindmap\n  root((<img src=x onerror=alert('mindmap')>))\n    child",
  "flowchart TD\n  A@{ img: \"javascript:alert('img-shape')\", label: \"img\" }\n  B@{ img: \"https://example.com/shape.png\", label: \"remote\" }",
];

async function paneChecks() {
  relay.sent.length = 0;
  outside.length = 0;
  const p = await session(`${BASE}/?theme=light`, { size: { w: 560, h: 860 }, init: clearHistory });
  await live(p);

  // --- the first five, each in a reply between ordinary markdown
  const five = await replyDrawn(p, "Here are five:\n\n" + FIRST_FIVE.map((k) => `**${k}**\n\n${fence(TYPES[k])}`).join("\n\n") + "\n\nThat is all.");
  const fiveState = await five.evaluate((m) => ({
    states: [...m.querySelectorAll(".chat-diagram")].map((f) => [f.dataset.state, f.dataset.type]),
    svgs: [...m.querySelectorAll(".chat-diagram-view")].map((v) => { const s = v.shadowRoot && v.shadowRoot.querySelector("svg"); return !!s && s.getBoundingClientRect().height > 20 && s.querySelectorAll("*").length > 5; }),
    text: [m.querySelector(".chat-md p").textContent, m.querySelector(".chat-md > p:last-child").textContent, m.querySelectorAll(".chat-md strong").length],
    noCode: !m.querySelector("pre code.language-mermaid"),
    wide: m.classList.contains("chat-wide"),
    buttons: [...m.querySelectorAll(".chat-diagram-view")].every((v) => v.getAttribute("role") === "button" && v.tabIndex === 0),
  }));
  expect("five types draw in one reply", fiveState, {
    states: [["done", "flowchart-v2"], ["done", "sequence"], ["done", "stateDiagram"], ["done", "architecture"], ["done", "gantt"]],
    svgs: [true, true, true, true, true], text: ["Here are five:", "That is all.", 5], noCode: true, wide: true, buttons: true });
  expect("flowchart: both subgraph lanes drawn", await five.evaluate((m) => m.querySelector(".chat-diagram-view").shadowRoot.querySelectorAll("g.cluster").length), 2);
  expect("flowchart: its markers resolve inside the shadow root", await five.evaluate((m) => {
    const root = m.querySelector(".chat-diagram-view").shadowRoot;
    const refs = [...root.querySelectorAll("[marker-end]")].map((n) => n.getAttribute("marker-end").match(/#([^)"']+)/)[1]);
    return refs.length > 0 && refs.every((id) => root.getElementById(id));
  }), true);
  expect("flowchart: labels are not clipped", await five.evaluate((m) => {
    const root = m.querySelector(".chat-diagram-view").shadowRoot;
    return [...root.querySelectorAll("foreignObject")].filter((f) => f.firstElementChild && f.firstElementChild.scrollHeight > f.getBoundingClientRect().height / (f.getScreenCTM()?.a || 1) + 2).length;
  }), 0);

  // --- every other type
  const rest = Object.keys(TYPES).filter((k) => !FIRST_FIVE.includes(k));
  const all = await replyDrawn(p, rest.map((k) => fence(TYPES[k])).join("\n\n"));
  expect("every other type draws", await all.evaluate((m) => [...m.querySelectorAll(".chat-diagram")].map((f) => f.dataset.state + ":" + (f.dataset.type || f.textContent.slice(-80)))),
    rest.map((k) => "done:" + k));   // each key is the type mermaid reports
  if (SHOT_DIR) await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-light.png") });

  // --- yours stay text
  const mine = "Can you draw this?\n" + fence("graph TD; A-->B;");
  await p.fill(".chat-input textarea", mine);
  await p.press(".chat-input textarea", "Enter");
  await sleep(400);
  expect("your message never draws a diagram", await p.evaluate(() => {
    const u = [...document.querySelectorAll(".chat-body .msg.user")].pop();
    return [u.textContent, !!u.querySelector(".chat-diagram, svg"), u.children.length];
  }), [mine, false, 0]);
  expect("your message is sent as typed", relay.sent.pop(), mine);

  // --- an invalid diagram
  const bad = await replyDrawn(p, "Before the broken one.\n\n" + fence("graph TD\n  A-->\n  B[unclosed") + "\n\nBetween.\n\n" + fence("not a diagram at all") + "\n\n" + fence("graph TD; X-->Y;") + "\n\n- after\n- the diagrams");
  const badState = await bad.evaluate((m) => ({
    states: [...m.querySelectorAll(".chat-diagram")].map((f) => f.dataset.state),
    source: [...m.querySelectorAll(".chat-diagram[data-state=failed] pre > code")].map((c) => c.textContent),
    errors: [...m.querySelectorAll(".chat-diagram-error")].map((e) => [e.textContent.startsWith("Diagram not drawn: "), e.textContent.length <= 140, !e.textContent.includes("\n")]),
    rest: [m.querySelector(".chat-md > p").textContent, m.querySelectorAll(".chat-md li").length],
    noActions: m.querySelectorAll(".chat-diagram[data-state=failed] button").length,
  }));
  expect("invalid diagrams: source and one short line, the rest renders", badState, {
    states: ["failed", "failed", "done"], source: ["graph TD\n  A-->\n  B[unclosed", "not a diagram at all"],
    errors: [[true, true, true], [true, true, true]], rest: ["Before the broken one.", 2], noActions: 0 });
  if (SHOT_DIR) { await bad.scrollIntoViewIfNeeded(); await bad.screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-error.png") }); }

  // --- the corpus, live, then every node clicked
  for (const x of XSS) await replyDrawn(p, "payload:\n\n" + fence(x));
  await replyDrawn(p, "all at once:\n\n" + XSS.map(fence).join("\n\n"));
  await sleep(800);   // any onload/onerror would have fired by now
  let a = await audit(p);
  expect("xss live: nothing forbidden, light or shadow", a.bad, []);
  expect("xss live: nothing ran", a.hits, []);
  truthy("xss live: the page, pane and transcript are still shown", a.shown);
  await p.evaluate(() => {
    for (const host of document.querySelectorAll(".chat-diagram-view")) {
      for (const n of host.shadowRoot ? host.shadowRoot.querySelectorAll("*") : []) n.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    }
    document.querySelector(".diagram-viewer-close")?.click();   // the clicks opened viewers too; close the last
  });
  await sleep(500);
  a = await audit(p);
  expect("xss clicked: nothing ran", a.hits, []);
  expect("xss: nothing was fetched from anywhere else", outside, []);
  expect("xss: the corpus mostly drew (a strict drawing is the point)", await p.evaluate(() => document.querySelectorAll(".chat-diagram[data-state=done]").length > 20), true);
  expect("pane: no page errors", p.errors, []);

  // --- theme: the page's goes dark, drawn diagrams redraw dark
  const themeOf = () => p.evaluate(() => [...document.querySelectorAll(".chat-diagram[data-state=done]")].slice(-3).map((f) => f.dataset.theme));
  expect("theme: drawn light", await themeOf(), ["default", "default", "default"]);
  await p.evaluate(() => document.documentElement.setAttribute("data-theme", "night"));
  await p.waitForFunction(() => [...document.querySelectorAll(".chat-diagram[data-state=done]")].slice(-3).every((f) => f.dataset.theme === "dark"), null, { timeout: 15000 });
  expect("theme: redrawn dark after the page's theme changed", await themeOf(), ["dark", "dark", "dark"]);
  await p.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

  // --- restored history draws the same
  const shape = () => p.evaluate(() => [...document.querySelectorAll(".chat-body .msg")].map((m) => [m.className, m.querySelectorAll(".chat-diagram").length]));
  const before = await shape();
  const drawnTypes = () => p.evaluate(() => [...document.querySelectorAll(".chat-diagram")].map((f) => f.dataset.state === "failed" ? "failed" : f.dataset.type || "pending"));
  await p.evaluate(() => { const b = document.querySelector(".chat-body"); b.scrollTop = 0; });
  const typesBefore = await drawnTypes();
  await p.reload();
  await live(p);
  expect("history: the same messages and diagrams come back", await shape(), before);
  // lazily: walk the transcript top to bottom so each comes into view
  for (let y = 0; ; y += 400) {
    const done = await p.evaluate((y) => { const b = document.querySelector(".chat-body"); b.scrollTop = y; return y > b.scrollHeight; }, y);
    await sleep(60);
    if (done) break;
  }
  await p.waitForFunction(() => [...document.querySelectorAll(".chat-diagram")].every((f) => f.dataset.state !== "pending"), null, { timeout: 60000 });
  expect("history: every diagram draws or fails as it did live", await drawnTypes(), typesBefore);
  a = await audit(p);
  expect("xss history: nothing forbidden", a.bad, []);
  expect("xss history: nothing ran", a.hits, []);
  expect("history: no page errors", p.errors, []);
  await p.context().close();
}

// --- lazy drawing, and the transcript stays pinned to the bottom when a drawing lands
async function lazyChecks() {
  const p = await session(`${BASE}/`, { size: { w: 520, h: 700 }, init: () => {
    if (window.top !== window || sessionStorage.getItem("hist")) return;
    sessionStorage.setItem("hist", "1");
    const src = "```mermaid\nflowchart TD\n  A[top of the history] --> B --> C --> D --> E\n```";
    const hist = [{ role: "rodin", text: "The oldest reply has a diagram.\n\n" + src, t: 1 }];
    for (let i = 0; i < 60; i++) hist.push({ role: i % 2 ? "rodin" : "user", text: `filler message ${i} with a little text so it takes a line or two in the pane`, t: 2 + i });
    localStorage.setItem("vw_chat_hist", JSON.stringify(hist));
  } });
  await live(p);
  await sleep(1200);
  expect("lazy: a diagram far above the view is not drawn yet", await p.evaluate(() => document.querySelector(".chat-diagram").dataset.state), "pending");
  const m = await reply(p, "And a tall one at the bottom:\n\n" + fence("flowchart TD\n  A --> B --> C --> D --> E --> F --> G --> H"));
  await settled(p, await m.elementHandle());
  expect("pinned: still at the bottom after the drawing grew the reply", await p.evaluate(() => { const b = document.querySelector(".chat-body"); return b.scrollHeight - b.scrollTop - b.clientHeight < 4; }), true);
  await p.evaluate(() => { document.querySelector(".chat-body").scrollTop = 0; });
  await p.waitForFunction(() => document.querySelector(".chat-diagram").dataset.state === "done", null, { timeout: 10000 });
  truthy("lazy: drawn once scrolled into view", true);
  expect("lazy: no page errors", p.errors, []);
  await p.context().close();
}

// --- the viewer, Copy source, and no Insert without an editor
async function viewerChecks() {
  const p = await session(`${BASE}/`, { size: { w: 560, h: 800 }, init: clearHistory, ctxOptions: { permissions: ["clipboard-read", "clipboard-write"] } });
  await live(p);
  const src = TYPES["flowchart-v2"];
  const m = await replyDrawn(p, "A flow:\n\n" + fence(src));
  expect("no editor on the page: Insert is not offered", await m.locator(".chat-diagram-insert").count(), 0);

  const level = () => p.evaluate(() => parseInt(document.querySelector(".diagram-viewer-level").textContent, 10));
  const transform = () => p.evaluate(() => document.querySelector(".diagram-viewer-canvas").style.transform);
  const open = () => p.evaluate(() => !!document.querySelector(".diagram-viewer"));

  // mouse: click opens; wheel zooms; drag pans; Reset fits; the backdrop closes
  await m.locator(".chat-diagram-view").click();
  await p.waitForSelector(".diagram-viewer");
  expect("viewer: opens on click with focus on Close", await p.evaluate(() => [document.activeElement.className, document.querySelector(".diagram-viewer").getAttribute("aria-modal")]), ["diagram-viewer-close", "true"]);
  expect("viewer: the diagram is drawn in it", await p.evaluate(() => !!document.querySelector(".diagram-viewer-canvas").shadowRoot.querySelector("svg g.cluster")), true);
  const fitLevel = await level();
  if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-viewer.png") });
  const box = await p.locator(".diagram-viewer-stage").boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.wheel(0, -400);
  await sleep(100);
  truthy("viewer: the wheel zooms in", (await level()) > fitLevel);
  const t0 = await transform();
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 6 });
  await p.mouse.up();
  const t1 = await transform();
  truthy("viewer: a drag pans", t0 !== t1 && /translate\(/.test(t1));
  expect("viewer: a drag does not close it", await open(), true);
  await p.click(".diagram-viewer-in");
  const zoomedIn = await level();
  await p.click(".diagram-viewer-reset");
  expect("viewer: Reset fits again", await level(), fitLevel);
  truthy("viewer: + zoomed in before Reset", zoomedIn > fitLevel);
  await p.click(".diagram-viewer-out");
  truthy("viewer: − zooms out", (await level()) < fitLevel);
  await p.mouse.click(box.x + 6, box.y + box.height - 6);   // a corner of the backdrop
  await sleep(100);
  expect("viewer: a click on the backdrop closes it", await open(), false);

  // keyboard: focus the diagram, Enter opens, + - 0 and arrows work, Tab stays inside, Esc closes and gives focus back
  await m.locator(".chat-diagram-view").focus();
  await p.keyboard.press("Enter");
  await p.waitForSelector(".diagram-viewer");
  const kFit = await level();
  await p.keyboard.press("+");
  await p.keyboard.press("+");
  truthy("viewer keys: + zooms in", (await level()) > kFit);
  await p.keyboard.press("-");
  await p.keyboard.press("0");
  expect("viewer keys: 0 resets", await level(), kFit);
  const tk = await transform();
  await p.keyboard.press("ArrowLeft");
  truthy("viewer keys: an arrow pans", (await transform()) !== tk);
  const stops = [];
  for (let i = 0; i < 6; i++) { await p.keyboard.press("Tab"); stops.push(await p.evaluate(() => document.activeElement.closest(".diagram-viewer") ? document.activeElement.className : "outside")); }
  truthy("viewer keys: Tab stays in the viewer", stops.every((s) => s !== "outside") && new Set(stops).size >= 3);
  await p.evaluate(() => document.querySelector(".diagram-viewer-in").focus());
  await p.keyboard.press("Enter");
  truthy("viewer keys: Enter on a focused button presses it", (await level()) > kFit);
  await p.keyboard.press("Escape");
  await sleep(50);
  expect("viewer keys: Esc closes, focus back on the diagram", [await open(), await p.evaluate(() => document.activeElement.className)], [false, "chat-diagram-view"]);
  await p.keyboard.press(" ");
  await p.waitForSelector(".diagram-viewer");
  expect("viewer keys: Space opens too", await open(), true);
  await p.click(".diagram-viewer-close");
  expect("viewer: the close button closes", await open(), false);
  expect("viewer: Esc in the viewer did not leave the chat's fullscreen or anything else", await p.evaluate(() => document.querySelector("#chat-panel").hidden), false);

  // Copy source, with the clipboard API
  await m.locator(".chat-diagram-copy").click();
  await sleep(150);
  expect("copy: the source is on the clipboard", await p.evaluate(() => navigator.clipboard.readText()), src);
  expect("copy: the button says so", await m.locator(".chat-diagram-copy").textContent(), "Copied");
  await sleep(1800);
  expect("copy: and goes back to its label", await m.locator(".chat-diagram-copy").textContent(), "Copy source");
  expect("viewer: no page errors", p.errors, []);
  await p.context().close();

  // Copy source without it (plain http on the tailnet is not a secure context): the old way
  const q = await session(`${BASE}/`, { init: () => {
    Object.defineProperty(window, "isSecureContext", { value: false });
    window.__copied = [];
    document.addEventListener("copy", () => window.__copied.push(String(document.getSelection()) || (document.activeElement && document.activeElement.value)));
  } });
  await live(q);
  const qm = await replyDrawn(q, fence("graph TD; A-->B;"));
  await qm.locator(".chat-diagram-copy").click();
  await sleep(150);
  expect("copy without the clipboard API: copied from a scratch box, which is gone again", await q.evaluate(() => [window.__copied, document.querySelectorAll("textarea").length]), [["graph TD; A-->B;"], 1]);
  await q.context().close();
}

// --- phone: a tap opens the viewer, two fingers pinch, one drags
async function phoneChecks() {
  const p = await session(`${BASE}/?theme=dark`, { width: 390, height: 780, init: () => {
    if (window.top === window && !sessionStorage.getItem("cleared")) { sessionStorage.setItem("cleared", "1"); localStorage.removeItem("vw_chat_hist"); localStorage.setItem("vw_chat_full", "true"); }
  }, ctxOptions: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
  await live(p);
  const m = await replyDrawn(p, "The deploy path:\n\n" + fence(TYPES["flowchart-v2"]) + "\n\nAnd who talks to whom:\n\n" + fence(TYPES.sequence));
  if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-phone-dark.png") });
  expect("phone: action buttons are thumb-sized", await m.evaluate((m) => [...m.querySelectorAll(".chat-diagram-actions button")].every((b) => b.getBoundingClientRect().height >= 44)), true);
  expect("phone: the diagram fits the bubble", await m.evaluate((m) => { const s = m.querySelector(".chat-diagram-view").shadowRoot.querySelector("svg"); return s.getBoundingClientRect().right <= m.getBoundingClientRect().right + 1; }), true);
  await m.locator(".chat-diagram-view").first().tap();
  await p.waitForSelector(".diagram-viewer");
  const level = () => p.evaluate(() => parseInt(document.querySelector(".diagram-viewer-level").textContent, 10));
  const fit = await level();
  const cdp = await p.context().newCDPSession(p);
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch("touchStart", [[160, 400], [230, 400]]);
  for (let i = 1; i <= 6; i++) await touch("touchMove", [[160 - i * 15, 400], [230 + i * 15, 400]]);
  await touch("touchEnd", []);
  await sleep(100);
  truthy("phone: a pinch zooms in", (await level()) > fit * 1.5);
  const t0 = await p.evaluate(() => document.querySelector(".diagram-viewer-canvas").style.transform);
  await touch("touchStart", [[200, 450]]);
  for (let i = 1; i <= 5; i++) await touch("touchMove", [[200 - i * 12, 450 - i * 10]]);
  await sleep(200);   // the finger rests before it lifts: a flick ends in a fling, and Chrome swallows the tap that stops one
  await touch("touchEnd", []);
  await sleep(100);
  truthy("phone: one finger pans", (await p.evaluate(() => document.querySelector(".diagram-viewer-canvas").style.transform)) !== t0);
  expect("phone: still open after the gestures", await p.evaluate(() => !!document.querySelector(".diagram-viewer")), true);
  const bar = await p.evaluate(() => [...document.querySelectorAll(".diagram-viewer-bar button")].map((b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.right <= innerWidth && r.top >= 0; }));
  expect("phone: the viewer's buttons are thumb-sized and on screen", bar.every(Boolean), true);
  if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-phone-viewer.png") });
  await p.locator(".diagram-viewer-close").tap();
  await p.waitForFunction(() => !document.querySelector(".diagram-viewer"), null, { timeout: 3000 }).catch(() => {});
  expect("phone: closes on Close", await p.evaluate(() => !!document.querySelector(".diagram-viewer")), false);
  expect("phone: no page errors", p.errors, []);
  await p.context().close();
}

// --- without mermaid on the page, a mermaid block is the code block it always was
async function fallbackChecks() {
  const p = await session(`${BASE}/nomermaid`, { init: clearHistory });
  await live(p);
  const m = await reply(p, fence("graph TD; A-->B;"));
  expect("no mermaid: a code block, as before", await m.evaluate((m) => [!!m.querySelector("pre > code.language-mermaid"), !!m.querySelector(".chat-diagram")]), [true, false]);
  expect("no mermaid: no page errors", p.errors, []);
  await p.context().close();
}

async function screenshots() {
  if (!SHOT_DIR) return;
  const p = await session(`${BASE}/?theme=dark`, { width: 1100, height: 980, size: { w: 560, h: 940 }, init: clearHistory });
  await live(p);
  await replyDrawn(p, "Plan, in two pictures.\n\n" + fence(TYPES["flowchart-v2"]) + "\n\n" + fence(TYPES.sequence) + "\n\n" + fence(TYPES.gantt));
  await p.locator("#chat-panel").screenshot({ path: path.join(SHOT_DIR, "chat-mermaid-dark.png") });
  await p.context().close();
}

// --- part two: the real pages ---
async function startApp(ui, relayChat = `${BASE}/relaychat`) {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-chatmmd-"));
  const root = path.join(tmp, "root"), state = path.join(tmp, "state");
  fs.mkdirSync(root); fs.mkdirSync(state);
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9",
    WRITER_RELAY_CHAT: relayChat, WRITER_ASSISTANT_NAME: "Rodin",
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
  relay.sent.length = 0;
  const app = await startApp(ui);
  const BLOCK = "flowchart LR\n  A[Draft] --> B[Review] --> C[Publish]";
  try {
    // nothing open yet: Insert says why it cannot
    const p = await session(app.base + "/", { width: 1300, height: 900, init: clearHistory });
    await live(p);
    await sleep(500);
    expect(`${ui}: diagrams.js loads before app.js and panel.js`, await p.evaluate(() => !!(window.vesselDiagrams && window.vesselDiagrams.available() && window.vesselWriter.insertBlock)), true);
    const m1 = await replyDrawn(p, "A flow:\n\n" + fence(BLOCK));
    expect(`${ui}: drawn on the real page`, await m1.evaluate((m) => m.querySelector(".chat-diagram").dataset.state), "done");
    expect(`${ui}: with no document open, Insert is disabled and says why`, await m1.evaluate((m) => { const b = m.querySelector(".chat-diagram-insert"); return b && [b.disabled, b.title]; }), [true, "Open a document to insert this diagram"]);

    // a document opens: Insert comes on, and puts the fenced block at the cursor
    await fetch(app.base + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "notes.md", content: "# Notes\n\nFirst line.\nSecond line.\n" }) });
    await p.evaluate(() => window.vesselWriter.openDoc("notes.md"));
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Second line."));
    await sleep(200);
    expect(`${ui}: Insert comes on when a document opens`, await m1.evaluate((m) => { const b = m.querySelector(".chat-diagram-insert"); return [b.disabled, b.title]; }), [false, "Insert at the cursor in notes.md"]);
    // the cursor in the middle of "First line."
    await p.evaluate(() => {
      const line = [...document.querySelectorAll("#editor .cm-line")].find((l) => l.textContent === "First line.");
      const sel = getSelection(), r = document.createRange();
      r.setStart(line.firstChild, 5); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
    });
    await sleep(100);
    if (ui === "wren") await p.evaluate(() => document.querySelector("#chat-panel").scrollIntoView());
    await m1.locator(".chat-diagram-insert").click();
    await sleep(200);
    expect(`${ui}: Insert puts the fenced block at the cursor, on lines of its own`, await p.evaluate(() => window.vesselWriter.getContent()),
      "# Notes\n\nFirst\n```mermaid\n" + BLOCK + "\n```\n line.\nSecond line.\n");
    expect(`${ui}: the button says so`, await m1.locator(".chat-diagram-insert").textContent(), "Inserted");
    await sleep(1600);   // past the autosave
    const saved = await (await fetch(app.base + "/api/doc?path=notes.md")).json();
    truthy(`${ui}: the insert is saved like typing`, saved.content.includes("```mermaid\n" + BLOCK + "\n```"));

    // the reading view still draws mermaid, as before
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForSelector("#preview .mermaid svg", { timeout: 15000 });
    expect(`${ui}: the reading view draws the inserted diagram`, await p.evaluate(() => [document.querySelectorAll("#preview .mermaid svg").length, window.__hits]), [1, []]);
    await p.evaluate(() => document.querySelector("#view-btn").click());
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, `${ui}-insert.png`) });

    // restored on a reload
    await p.reload();
    await live(p);
    await p.waitForFunction(() => document.querySelector(".chat-diagram")?.dataset.state === "done", null, { timeout: 15000 });
    truthy(`${ui}: restored history draws again`, true);
    expect(`${ui}: no page errors`, p.errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await p.context().close();
  } finally {
    app.stop();
  }
}

// --- the live arrangement: Wren behind nginx ---
// The writer is reached at /writer/ through nginx, which strips the prefix (proxy_pass .../), and the relay is the
// same origin's /relaychat (WRITER_RELAY_CHAT=/relaychat). This proxy does the same, so the page, its relative URLs
// and the drawing frame run exactly as they do there. It passes responses through untouched: nginx adds no headers.
async function startProxy(appBase) {
  const port = await freePort();
  const app = new URL(appBase);
  const proxy = http.createServer((req, res) => {
    let target;
    if (req.url.startsWith("/writer/")) target = { port: app.port, path: req.url.slice("/writer".length) };
    else if (req.url.startsWith("/relaychat/")) target = { port: PORT, path: req.url };
    else return res.writeHead(404).end();
    const up = http.request({ host: "127.0.0.1", port: target.port, path: target.path, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise((ok) => proxy.listen(port, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${port}/writer/`, stop: () => proxy.close() };
}

// Tapping a drawn diagram in Wren's chat opens the viewer, by mouse, touch and keyboard. Wren's chat module stopped
// every click inside the panel that was not on a <button> (to keep panel.js's header from collapsing the bar), and
// the diagram is not a <button>, so a click or a tap on it never arrived: only Enter opened it.
async function liveWrenViewer() {
  const app = await startApp("wren", "/relaychat");
  const proxy = await startProxy(app.base);
  try {
    const open = (p) => p.evaluate(() => !!document.querySelector(".diagram-viewer"));
    const waitOpen = (p) => p.waitForFunction(() => !!document.querySelector(".diagram-viewer"), null, { timeout: 3000 }).then(() => true, () => false);
    const close = async (p) => { await p.evaluate(() => document.querySelector(".diagram-viewer-close")?.click()); };

    // desktop: mouse and keyboard
    const p = await session(proxy.base, { width: 1300, height: 900, init: clearHistory });
    await live(p);
    expect("live wren: the page loaded under /writer/ with its relay on the same origin", await p.evaluate(() => [location.pathname, window.vesselConfig.relay]), ["/writer/", "/relaychat"]);
    const m = await replyDrawn(p, "The flow:\n\n" + fence(TYPES["flowchart-v2"]));
    expect("live wren: drawn", await m.evaluate((m) => m.querySelector(".chat-diagram").dataset.state), "done");
    await m.locator(".chat-diagram-view").click();
    expect("live wren: a click on the diagram opens the viewer", await waitOpen(p), true);
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, "live-wren-viewer.png") });
    await p.keyboard.press("+");
    await p.keyboard.press("Escape");
    expect("live wren: Esc closes it", await open(p), false);
    await m.locator(".chat-diagram-view").focus();
    await p.keyboard.press("Enter");
    expect("live wren: Enter opens it", await waitOpen(p), true);
    await close(p);
    // what the guard was for: a click on the chat's header still does not collapse it
    const layout = () => p.evaluate(() => [document.body.className, document.querySelector("#chat-panel").hidden, Math.round(document.querySelector(".chat-body").getBoundingClientRect().height)]);
    const before = await layout();
    await p.evaluate(() => document.querySelector(".chat-head .chat-title").click());
    await sleep(200);
    expect("live wren: a click on the chat header still changes nothing", await layout(), before);
    await m.locator(".chat-diagram-view").click();
    expect("live wren: and the diagram still opens after it", await waitOpen(p), true);
    await close(p);
    const audited = await audit(p);
    expect("live wren: nothing ran", audited.hits, []);
    expect("live wren: no page errors", p.errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await p.context().close();

    // phone: the chat is a sheet; a tap opens the viewer and a pinch zooms it
    const q = await session(proxy.base, { width: 390, height: 800, init: clearHistory, ctxOptions: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } });
    await q.waitForSelector(".chat-dot.live", { state: "attached", timeout: 5000 });   // the phone keeps the pane in a sheet
    await q.evaluate(() => window.vesselPhone.setSheet("chat"));   // drawing waits until the chat is on screen
    await sleep(300);
    const qm = await replyDrawn(q, "The flow:\n\n" + fence(TYPES["flowchart-v2"]));
    await qm.locator(".chat-diagram-view").scrollIntoViewIfNeeded();
    await qm.locator(".chat-diagram-view").tap();
    expect("live wren phone: a tap on the diagram opens the viewer", await waitOpen(q), true);
    if (await open(q)) {
      const level = () => q.evaluate(() => parseInt(document.querySelector(".diagram-viewer-level").textContent, 10));
      const fit = await level();
      const cdp = await q.context().newCDPSession(q);
      const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      await touch("touchStart", [[160, 400], [230, 400]]);
      for (let i = 1; i <= 6; i++) await touch("touchMove", [[160 - i * 15, 400], [230 + i * 15, 400]]);
      await sleep(200);
      await touch("touchEnd", []);
      truthy("live wren phone: a pinch zooms", (await level()) > fit * 1.5);
      if (SHOT_DIR) await q.screenshot({ path: path.join(SHOT_DIR, "live-wren-phone-viewer.png") });
      await q.locator(".diagram-viewer-close").tap();
      await q.waitForFunction(() => !document.querySelector(".diagram-viewer"), null, { timeout: 3000 }).catch(() => {});
      expect("live wren phone: Close closes it", await open(q), false);
    }
    expect("live wren phone: no page errors", q.errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await q.context().close();
  } finally {
    proxy.stop();
    app.stop();
  }
}

try {
  if (process.env.ONLY === "live") { await liveWrenViewer(); throw null; }
  await paneChecks();
  await lazyChecks();
  await viewerChecks();
  await phoneChecks();
  await fallbackChecks();
  await screenshots();
  await realPage("plain");
  await realPage("wren");
  await liveWrenViewer();
} catch (e) {
  if (e !== null) failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify({ checks, failed: failures.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
