// Browser test of boards embedded by a ```board fence, in the reading view and in a chat reply, against the real app
// from this checkout (throwaway root and state; the relay is a fake served from here).
//
//   node tests/board_embed.test.mjs <playwright-core dir> <chromium>
//
// Checks: the fence is recognised in the reading view and the chat (and not in your own messages); each of its forms
// (empty body, a name, a path#name, a path alone); an unknown board and a missing document are a one-line note, not
// an error; the picture is board.js's own (same classes, no clipped text); a board change draws again without a
// reload, and so does an undo; a click opens the board, or the element clicked, in the pane; the chat's picture sits
// in a shadow root and opens full screen; a hostile body fetches nothing but the one fixed route, runs nothing and
// shows a note. Set SHOT_DIR to also write screenshots. Exits non-zero when any expectation fails.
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
const PYTHON_UVICORN = process.env.HOME + "/vessel-writer/.venv/bin/uvicorn";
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

// --- a fake relay: the chat's stream and send, with CORS since it is another origin ---
const relay = { open: new Set() };
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST" };
const relayServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (url.pathname === "/relaychat/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", ...CORS });
    res.write("retry: 100\n: hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  if (url.pathname === "/relaychat/send") return res.writeHead(200, CORS).end("{}");
  res.writeHead(404).end();
});
const RELAY_PORT = await freePort();
await new Promise((ok) => relayServer.listen(RELAY_PORT, "127.0.0.1", ok));

async function startApp(ui) {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-boardembed-"));
  const root = path.join(tmp, "root"), state = path.join(tmp, "state");
  fs.mkdirSync(root); fs.mkdirSync(state);
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_FEATURES_ON: "board", WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9",
    WRITER_RELAY_CHAT: `http://127.0.0.1:${RELAY_PORT}/relaychat`, WRITER_ASSISTANT_NAME: "Rodin",
  };
  if (ui === "wren") env.WRITER_UI = "wren";
  const bin = fs.existsSync(UVICORN) ? UVICORN : PYTHON_UVICORN;
  const child = spawn(bin, ["app:app", "--app-dir", path.join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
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

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
const outside = [];
async function session(url, { width = 1300, height = 900, theme } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript((theme) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("vw_chat_open", "true");
    localStorage.removeItem("vw_chat_hist");
    if (theme) localStorage.setItem("vw_theme", theme);
    window.__hits = [];
    window.alert = (x) => window.__hits.push(String(x));
  }, theme || null);
  // The reading view is built again a moment after a document is opened (its first sync), and then its embeds are empty until
  // they draw: what is read of them is read in one step with finding them all drawn
  await ctx.addInitScript(() => { window.__drawn = () => [...document.querySelectorAll("#preview .board-embed")].every((f) => f.dataset.state !== "loading"); });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.errors = [];
  page.embedFetches = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  page.hosts = new Set();
  page.on("request", (r) => { const u = new URL(r.url()); page.hosts.add(u.host); if (u.pathname.endsWith("/api/board/embed")) page.embedFetches.push([u.searchParams.get("path"), u.searchParams.get("board")]); });
  await page.goto(url);
  return page;
}

const api = (app) => async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return res.json().catch(() => ({}));
};
const node = (id, label, extra = {}) => ({ op: "node", id, label, ...extra });
const draw = (call, doc, board, ...ops) => call("POST", "/api/board/append", { path: doc, board, ops });
// back to the writer with the reading view showing, whatever the last step left
async function reading(p, doc) {
  await p.evaluate(() => window.vesselWriter.setMode("writer"));
  if (doc) await p.evaluate((doc) => window.vesselWriter.openDoc(doc), doc);
  await p.waitForFunction(() => document.body.classList.contains("mode-writer") || !document.body.classList.contains("mode-board"));
  if (!(await p.locator("#preview").isVisible())) await p.evaluate(() => document.querySelector("#view-btn").click());
  await p.waitForSelector("#preview .board-embed[data-state=ready]", { timeout: 8000 });
  await p.waitForFunction(() => window.__drawn(), null, { timeout: 8000 });
}
// what `read` says of the page, once the reading view's embeds are drawn
const drawn = async (p, read, arg) => (await p.waitForFunction(read, arg, { timeout: 8000 })).jsonValue();
const embeds = (p, where = "#preview") => drawn(p, (where) => (where !== "#preview" || window.__drawn()) && [...document.querySelectorAll(where + " .board-embed")].map((f) => ({
  state: f.dataset.state, note: f.querySelector(".board-embed-note").hidden ? "" : f.querySelector(".board-embed-note").textContent,
  title: f.querySelector(".board-embed-title").textContent,
  nodes: (f.querySelector(".board-embed-view").shadowRoot || f.querySelector(".board-embed-view")).querySelectorAll(".bnode").length })), where);

async function scenario(ui) {
  const app = await startApp(ui);
  const call = api(app);
  try {
    const notes = "# Notes\n\nA board of this document:\n\n```board\n```\n\nA named one:\n\n```board\nflow\n```\n\n" +
      "Another document's, written on the fence line:\n\n```board other.md#side\n```\n\nAnd in the body:\n\n```board\nother.md#side\n```\n\n" +
      "One not drawn yet:\n\n```board\nnothing yet\n```\n\nA document that is not there:\n\n```board\nghost.md\n```\n\nAnd a path with no hash:\n\n```board\nother.md\n```\n";
    await call("PUT", "/api/doc", { path: "notes.md", content: notes });
    await call("PUT", "/api/doc", { path: "other.md", content: "# Other\n" });
    await draw(call, "notes.md", "main", node("a", "Browser", { kind: "actor" }), node("b", "Writer", { rank: 1, kind: "service" }), { op: "link", from: "a", to: "b", label: "asks", step: 1 });
    await draw(call, "notes.md", "flow", node("x", "Plan"), node("y", "Ship", { order: 1 }), { op: "zone", id: "z", label: "Release", ids: ["x", "y"] });
    await draw(call, "other.md", "side", node("s", "Side node"));
    await draw(call, "other.md", "main", node("m", "Elsewhere main"));

    const p = await session(app.base + "/");
    await p.waitForFunction(() => window.vesselWriter && window.vesselBoardEmbed);
    expect(`${ui}: the embed module is on the page`, await p.evaluate(() => window.vesselBoardEmbed.available()), true);
    await p.evaluate(() => window.vesselWriter.openDoc("notes.md"));
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("A board of this document"));
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForSelector("#preview .board-embed");
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed")].every((f) => f.dataset.state !== "loading"), null, { timeout: 8000 });

    // --- the reading view ---
    const found = await embeds(p);
    expect(`${ui}: seven fences, seven embeds`, found.length, 7);
    expect(`${ui}: an empty body is this document's main`, [found[0].state, found[0].nodes, found[0].title], ["ready", 2, "board “main”"]);
    expect(`${ui}: a body that is a name`, [found[1].state, found[1].nodes, found[1].title], ["ready", 2, "board “flow”"]);
    expect(`${ui}: path#name on the fence line`, [found[2].state, found[2].nodes, found[2].title], ["ready", 1, "board “side” · other.md"]);
    expect(`${ui}: path#name in the body`, [found[3].state, found[3].nodes], ["ready", 1]);
    expect(`${ui}: a board not drawn yet is a note`, [found[4].state, found[4].note], ["note", "No board named “nothing yet” yet."]);
    expect(`${ui}: a document that is not there is a note`, [found[5].state, found[5].note], ["note", "There is no document “ghost.md”."]);
    expect(`${ui}: a path alone is that document's main`, [found[6].state, found[6].nodes], ["ready", 1]);
    expect(`${ui}: the code blocks are gone`, await p.evaluate(() => document.querySelectorAll("#preview code.language-board").length), 0);

    // the picture is the pane's own: same classes, text inside its boxes, tokens from the page
    const look = await drawn(p, () => {
      if (!window.__drawn()) return null;
      const f = document.querySelector("#preview .board-embed");
      const svg = f.querySelector("svg.board-svg");
      const clipped = [...svg.querySelectorAll(".bnode")].filter((g) => {
        const box = g.querySelector(".bn-box").getBBox();
        return [...g.querySelectorAll("text")].some((t) => { const b = t.getBBox(); return b.x < box.x - 0.5 || b.x + b.width > box.x + box.width + 0.5; });
      }).length;
      const box = svg.querySelector(".bnode.k-service .bn-box");
      return { classes: !!svg.querySelector(".bnode.k-actor .bn-box, .blink .bl-path, .btag .bn-llabel"), clipped,
        stroke: getComputedStyle(box).stroke, dia1: getComputedStyle(document.documentElement).getPropertyValue("--dia-1").trim(),
        interactive: svg.querySelectorAll("[tabindex], [role=button]").length, elements: svg.querySelectorAll("[data-element]").length,
        width: svg.getBoundingClientRect().width, host: f.querySelector(".board-embed-view").getBoundingClientRect().width };
    });
    truthy(`${ui}: drawn with board.js's classes`, look.classes);
    expect(`${ui}: no text spills out of its box`, look.clipped, 0);
    truthy(`${ui}: coloured by the page's tokens`, look.dia1 && look.stroke !== "none" && look.stroke !== "rgb(0, 0, 0)");
    expect(`${ui}: read-only: nothing in it takes focus or acts as a button`, look.interactive, 0);
    truthy(`${ui}: its elements carry their ids for the pane`, look.elements >= 4);
    truthy(`${ui}: it fits its column`, look.width <= look.host + 1);
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, `${ui}-reading-view.png`) });

    // the theme follows the page
    const fill = async (theme) => {
      await p.evaluate((theme) => document.documentElement.setAttribute("data-theme", theme), theme);
      await sleep(100);
      return drawn(p, () => window.__drawn() && getComputedStyle(document.querySelector("#preview .bnode .bn-label")).fill);
    };
    const dark = await fill("dark"), light = await fill("light");
    truthy(`${ui}: a theme change recolours it`, dark !== light);

    // --- live ---
    await draw(call, "notes.md", "main", node("c", "Qdrant", { rank: 2 }));
    await p.waitForFunction(() => document.querySelector("#preview .board-embed .board-embed-view").querySelectorAll(".bnode").length === 3, null, { timeout: 5000 });
    truthy(`${ui}: a drawing shows in the open document without a reload`, true);
    await call("POST", "/api/board/undo", { path: "notes.md", board: "main" });
    await p.waitForFunction(() => document.querySelector("#preview .board-embed .board-embed-view").querySelectorAll(".bnode").length === 2, null, { timeout: 5000 });
    truthy(`${ui}: an undo shows too`, true);
    // the owner's hand edits (update and remove), drawn by the same replay: the label changes, the node goes, a note is there
    // and none of it can be picked in a read-only embed
    const view = (p) => drawn(p, () => { if (!window.__drawn()) return null; const v = document.querySelector("#preview .board-embed .board-embed-view");
      return { labels: [...v.querySelectorAll(".bnode .bn-label")].map((t) => t.textContent), notes: [...v.querySelectorAll(".bn-note")].map((t) => t.textContent),
               pickable: v.querySelectorAll("[tabindex], [role=button]").length, links: document.querySelectorAll("#preview .board-embed .board-embed-view .blink").length }; });
    const first = (await call("GET", "/api/board?path=notes.md&board=main")).ops.find((o) => o.op === "node");
    await call("POST", "/api/board/append", { path: "notes.md", board: "main", by: "owner", batch: "you: edit by hand", ops: [
      { op: "update", id: first.id, label: "Renamed by hand" }, { op: "note", text: "a note by hand" }] });
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed .board-embed-view .bn-note")].some((t) => t.textContent === "a note by hand"), null, { timeout: 5000 });
    expect(`${ui}: an owner's edit and note show in the embed, read-only`, [(await view(p)).labels.includes("Renamed by hand"), (await view(p)).notes, (await view(p)).pickable], [true, ["a note by hand"], 0]);
    await call("POST", "/api/board/append", { path: "notes.md", board: "main", by: "owner", ops: [{ op: "remove", id: first.id }] });
    await p.waitForFunction(() => document.querySelector("#preview .board-embed .board-embed-view").querySelectorAll(".bnode").length === 1, null, { timeout: 5000 });
    expect(`${ui}: a removal takes the node and its links out of the embed`, [(await view(p)).labels.includes("Renamed by hand"), (await view(p)).links], [false, 0]);
    await call("POST", "/api/board/undo", { path: "notes.md", board: "main" });
    await call("POST", "/api/board/undo", { path: "notes.md", board: "main" });
    await p.waitForFunction(() => document.querySelector("#preview .board-embed .board-embed-view").querySelectorAll(".bnode").length === 2, null, { timeout: 5000 });
    truthy(`${ui}: undoing the edits puts the drawing back as it was`, true);
    await draw(call, "notes.md", "nothing yet", node("n", "Born"));
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed")][4].dataset.state === "ready", null, { timeout: 5000 });
    truthy(`${ui}: a board drawn for the first time replaces its note`, true);
    await call("POST", "/api/board/delete", { path: "notes.md", board: "nothing yet", confirm: true });
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed")][4].dataset.state === "note", null, { timeout: 5000 });
    truthy(`${ui}: a deleted board goes back to a note`, true);

    // rendering the view again keeps the embeds and does not pile up streams or fetches
    // An answer over 3 s old is rightly asked for again (STALE_MS in board-embed.js), and on a busy machine some are that old by
    // now: the page's clock is put back meanwhile, so that all of them are fresh
    const before = p.embedFetches.length;
    await p.evaluate(() => { const now = Date.now, then = now() - 60000; window.__now = now; Date.now = () => then; document.querySelector("#view-btn").click(); document.querySelector("#view-btn").click(); });
    await p.waitForSelector("#preview .board-embed[data-state=ready]");
    await sleep(300);
    await p.evaluate(() => { Date.now = window.__now; });
    expect(`${ui}: still seven embeds after the view is built again`, (await embeds(p)).length, 7);
    truthy(`${ui}: the view built again draws from what it knew (at most one fetch per board)`, p.embedFetches.length - before <= 0);

    // --- a click opens the board in the pane ---
    await reading(p);
    await p.locator("#preview .board-embed[data-state=ready]").nth(1).locator(".board-embed-view").click({ position: { x: 4, y: 4 } });
    await p.waitForFunction(() => document.body.classList.contains("mode-board") && window.vesselBoard.board() === "flow", null, { timeout: 8000 });
    expect(`${ui}: a click opens the board it shows`, await p.evaluate(() => [window.vesselBoard.path(), window.vesselBoard.board()]), ["notes.md", "flow"]);

    // an element, and another document
    await reading(p);
    await p.evaluate(() => { const g = document.querySelector("#preview .board-embed .bnode[data-element=a]"); g.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true })); });
    await p.waitForFunction(() => window.vesselBoard.selectedElement() === "a", null, { timeout: 8000 });
    expect(`${ui}: a click on an element opens the pane on it`, await p.evaluate(() => [window.vesselBoard.board(), window.vesselBoard.selectedElement()]), ["main", "a"]);
    await reading(p);
    await p.locator("#preview .board-embed[data-state=ready]").nth(2).locator(".board-embed-view").focus();
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => window.vesselBoard.path() === "other.md" && window.vesselBoard.board() === "side", null, { timeout: 8000 });
    expect(`${ui}: Enter on another document's board opens that document and board`, await p.evaluate(() => [window.vesselWriter.currentPath(), window.vesselBoard.board()]), ["other.md", "side"]);

    // --- the chat ---
    await p.evaluate(() => window.vesselWriter.setMode("writer"));
    await p.evaluate(() => window.vesselWriter.openDoc("notes.md"));
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("A board of this document"));
    await p.waitForSelector(".chat-dot.live", { timeout: 5000 });
    const n = await p.locator(".chat-body .msg.rodin").count();
    pushReply("Here is the flow:\n\n```board\nflow\n```\n\nand the other one:\n\n```board other.md#side\n```\n\nand one not drawn:\n\n```board\nnope\n```");
    await p.waitForFunction((n) => document.querySelectorAll(".chat-body .msg.rodin").length > n, n, { timeout: 4000 });
    await p.waitForFunction(() => { const f = [...document.querySelectorAll(".chat-body .board-embed")]; return f.length === 3 && f.every((x) => x.dataset.state !== "loading"); }, null, { timeout: 8000 });
    const chat = await embeds(p, ".chat-body");
    expect(`${ui}: the chat draws the fence`, chat.map((c) => [c.state, c.nodes]), [["ready", 2], ["ready", 1], ["note", 0]]);
    expect(`${ui}: its unknown board is a note`, chat[2].note, "No board named “nope” yet.");
    const shadow = await p.evaluate(() => {
      const view = document.querySelector(".chat-body .board-embed .board-embed-view");
      const root = view.shadowRoot;
      const svg = root && root.querySelector("svg.board-svg");
      const clipped = svg ? [...svg.querySelectorAll(".bnode")].filter((g) => {
        const box = g.querySelector(".bn-box").getBBox();
        return [...g.querySelectorAll("text")].some((t) => { const b = t.getBBox(); return b.x < box.x - 0.5 || b.x + b.width > box.x + box.width + 0.5; });
      }).length : -1;
      return { shadow: !!root, lightSvg: view.querySelectorAll("svg").length, sheets: root ? root.adoptedStyleSheets.length : 0, clipped,
        box: svg ? getComputedStyle(svg.querySelector(".bn-box")).strokeWidth : null, wide: document.querySelector(".chat-body .msg.chat-wide") !== null,
        scripts: document.querySelectorAll(".chat-body script, .chat-body style, .chat-body iframe").length };
    });
    expect(`${ui}: in a shadow root, none of it in the page`, [shadow.shadow, shadow.lightSvg, shadow.sheets], [true, 0, 1]);
    truthy(`${ui}: styled from its own copy of board.css`, shadow.box && shadow.box !== "0px");
    expect(`${ui}: no text spills out of its box in the chat`, shadow.clipped, 0);
    truthy(`${ui}: the reply gets the bubble's full width`, shadow.wide);
    expect(`${ui}: nothing active in the transcript`, shadow.scripts, 0);
    await p.locator(".chat-body .board-embed").first().scrollIntoViewIfNeeded();
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, `${ui}-chat.png`) });

    // your own message is text, never a board
    await p.locator(".chat-input textarea").fill("```board\nflow\n```");
    await p.keyboard.press("Enter");
    await sleep(300);
    expect(`${ui}: a fence you type is not drawn`, await p.evaluate(() => document.querySelectorAll(".chat-body .msg.user .board-embed").length), 0);

    // live in the chat
    await draw(call, "notes.md", "flow", node("w", "Watch", { order: 2 }));
    await p.waitForFunction(() => document.querySelector(".chat-body .board-embed .board-embed-view").shadowRoot.querySelectorAll(".bnode").length === 3, null, { timeout: 5000 });
    truthy(`${ui}: a drawing shows in the chat's picture too`, true);

    // full screen, then a click through to the pane
    await p.locator(".chat-body .board-embed-full").first().click();
    await p.waitForSelector(".diagram-viewer", { timeout: 3000 });
    expect(`${ui}: Full screen opens the diagram viewer on the board`, await p.evaluate(() => !!document.querySelector(".diagram-viewer-canvas").shadowRoot.querySelector(".bnode")), true);
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.querySelector(".diagram-viewer"));
    await p.locator(".chat-body .board-embed .board-embed-view").first().click({ position: { x: 4, y: 4 } });
    await p.waitForFunction(() => window.vesselBoard.board() === "flow" && document.body.classList.contains("mode-board"), null, { timeout: 8000 });
    truthy(`${ui}: a click on the chat's picture opens the board`, true);

    // --- hostile fences ---
    await p.evaluate(() => window.vesselWriter.setMode("writer"));
    const before2 = p.embedFetches.length;
    const hostile = ["https://evil.example/x.png", "javascript:alert(1)", "<img src=x onerror=alert(2)>", "../../etc/passwd", "a/b.md#<script>alert(3)</script>",
      "x".repeat(400) + ".md", "name with / slash#ok"];
    pushReply(hostile.map((h) => "```board\n" + h + "\n```").join("\n\n"));
    await p.waitForFunction((k) => document.querySelectorAll(".chat-body .board-embed").length >= k, 3 + hostile.length, { timeout: 5000 });
    await sleep(800);
    const states = await embeds(p, ".chat-body");
    expect(`${ui}: hostile fences are notes, never boards`, states.slice(3).map((s) => s.state), hostile.map(() => "note"));
    expect(`${ui}: nothing ran`, await p.evaluate(() => window.__hits), []);
    expect(`${ui}: nothing outside the writer was fetched`, outside, []);
    const asked = p.embedFetches.slice(before2);
    expect(`${ui}: a URL in a fence is only ever a value sent to the one route, and it asks nothing else`, [asked.length > 0, [...p.hosts].sort()], [true, [new URL(app.base).host, `127.0.0.1:${RELAY_PORT}`].sort()]);
    expect(`${ui}: no page errors`, p.errors, []);
    await p.context().close();
  } finally {
    app.stop();
  }
}

try {
  await scenario("plain");
  await scenario("wren");
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
  relayServer.close();
}
console.log(JSON.stringify({ checks, failed: failures.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
