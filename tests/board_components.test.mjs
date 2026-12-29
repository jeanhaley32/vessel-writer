// Browser test of the board pane's Components section, against the real app from this checkout (throwaway root and
// state), on the plain page and on Wren, as the owner and as a guest on a guest instance.
//
//   node tests/board_components.test.mjs <playwright-core dir> <chromium>
//
// Checks: the list holds every node, link and zone of the active board, by kind, with markers drawn like the drawing's;
// a count of open threads per element, and the same state on the drawing's dots; selecting in the list or on the drawing
// lights both and opens the thread, with its replies, a box to reply, Resolve and Restore; a comment typed there is
// posted anchored to the element and the assistant is told; comments, replies and resolves made elsewhere arrive without
// a reload and leave a box being typed in alone; the pane takes one comment stream and one board stream between them;
// a read-only embed in the reading view (and in a shadow root) shows the dots and a click on one opens the pane on its
// element. Set SHOT_DIR to also write screenshots. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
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
const listen = async (server) => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); return server.address().port; };

// --- stand-ins: the relay's inject webhook (what the assistant is told), and the Access keys for a guest ---
const told = [];
const injectPort = await listen(http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => { try { told.push(JSON.parse(body).text); } catch (_) { /* not ours */ } res.writeHead(200).end("{}"); });
}));
const TEAM = "team", AUD = "aud-1", EMAIL = "guest@example.test", TOKEN = "board-components-token";
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const keysPort = await listen(http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] }));
}));
const b64 = (x) => Buffer.from(x).toString("base64url");
const accessJwt = () => {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const body = b64(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}.cloudflareaccess.com`, email: EMAIL, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${crypto.createSign("RSA-SHA256").update(head + "." + body).sign(privateKey).toString("base64url")}`;
};

async function startApp(ui, guest) {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-boardcomp-"));
  const root = path.join(tmp, "root"), state = path.join(tmp, "state");
  fs.mkdirSync(root); fs.mkdirSync(state);
  const secret = path.join(tmp, "guest.secret");
  fs.writeFileSync(secret, "s".repeat(40) + "\n");
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_FEATURES_ON: "board", WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: `http://127.0.0.1:${injectPort}/webhook/inject`, INGEST_QDRANT_URL: "http://127.0.0.1:9",
    WRITER_ASSISTANT_NAME: "Rodin",
  };
  if (ui === "wren") env.WRITER_UI = "wren";
  if (guest) Object.assign(env, { WRITER_GUEST: "1", WRITER_TOKEN: TOKEN, ACCESS_TEAM: TEAM, ACCESS_AUD: AUD, ACCESS_EMAILS: EMAIL,
    ACCESS_CERTS_URL: `http://127.0.0.1:${keysPort}/certs`, LISTEN_CONV_ID: "web-guest", LISTEN_GUEST_SECRET_FILE: secret });
  const bin = fs.existsSync(UVICORN) ? UVICORN : PYTHON_UVICORN;
  const child = spawn(bin, ["app:app", "--app-dir", path.join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
    { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { try { process.kill(child.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(child.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); fs.rmSync(tmp, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/", { headers: guest ? { "cf-access-jwt-assertion": accessJwt() } : {} })).ok) return { base, stop }; } catch (_) {}
    await sleep(150);
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
const outside = [];
async function session(app, guest, { width = 1300, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  if (guest) await ctx.setExtraHTTPHeaders({ "cf-access-jwt-assertion": accessJwt() });
  await ctx.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.removeItem("vw_board_components");
    // the streams the page holds open, to count what the pane and the embeds ask for
    const Real = window.EventSource;
    window.__streams = new Set();
    window.EventSource = class extends Real {
      constructor(url, init) {
        super(url, init);
        this.__url = String(url);
        this.__shared = /\/static\/board\.js/.test(new Error().stack || "");   // opened by board.js's hubs, not by another module
        window.__streams.add(this);
      }
      close() { window.__streams.delete(this); super.close(); }
    };
  });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  await page.goto(app.base + "/");
  return page;
}
// the streams board.js holds open (the pane's and the embeds' share them); other modules' own are not counted
const streams = (p, what) => p.evaluate((what) => [...window.__streams].filter((s) => s.__shared && s.__url.includes(what)).length, what);

// the assistant's side (and the plain API): the bearer token on a guest instance, nothing where there is no token
const api = (app, guest) => async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: { "content-type": "application/json", ...(guest ? { authorization: "Bearer " + TOKEN } : {}) },
                                            body: body ? JSON.stringify(body) : undefined });
  return res.json().catch(() => ({}));
};
const node = (id, label, extra = {}) => ({ op: "node", id, label, ...extra });
const waitTold = async (needle) => {
  for (let i = 0; i < 60; i++) { const m = told.find((t) => t.includes(needle)); if (m) return m; await sleep(100); }
  return null;
};

// what the list shows now: groups with their rows
const listing = (p) => p.evaluate(() => [...document.querySelectorAll("#board-components .bcl-group")].map((g) => ({
  kind: g.dataset.kind, title: g.querySelector(".bcl-ghead").firstChild.textContent,
  rows: [...g.querySelectorAll(".bcl-li")].map((li) => ({ id: li.dataset.comp, name: li.querySelector(".bcl-name").textContent,
    sub: li.querySelector(".bcl-sub")?.textContent || "", mark: li.querySelector(".bcl-mark").className.replace("bcl-mark ", ""),
    count: +(li.querySelector(".bcl-badge")?.textContent || 0), answered: !!li.querySelector(".bcl-badge.answered") })) })));
const rowOf = async (p, id) => (await listing(p)).flatMap((g) => g.rows).find((r) => r.id === id);
const dots = (p, where = ".board-canvas") => p.evaluate((where) => [...document.querySelectorAll(where + " .bmark")].map((d) =>
  d.dataset.element + (d.classList.contains("answered") ? ":answered" : ":waiting")).sort(), where);
const item = (p, id) => p.locator(`#board-components .bcl-li[data-comp="${id}"] > .bcl-item`);
const messages = (p) => p.evaluate(() => [...document.querySelectorAll("#board-components .bcl-panel .vw-thread-msg")].map((m) =>
  [m.querySelector(".vw-thread-who").textContent, m.querySelector(".vw-thread-text").textContent]));
const comments = async (call, doc, extra = "") => (await call("GET", `/api/comments?path=${doc}&board=main${extra}`)).comments || [];

async function openPane(p, doc) {
  await p.waitForFunction(() => window.vesselWriter && window.vesselBoard);
  await p.evaluate((doc) => window.vesselWriter.openDoc(doc), doc);
  await p.evaluate(() => window.vesselWriter.setMode("board"));
  await p.waitForFunction((doc) => window.vesselBoard.path() === doc && document.querySelectorAll("#board-components .bcl-li").length > 0, doc, { timeout: 8000 });
}

async function scenario(ui, guest) {
  const tag = `${ui}${guest ? "/guest" : ""}`;
  const app = await startApp(ui, guest);
  const call = api(app, guest);
  try {
    await call("PUT", "/api/doc", { path: "notes.md", content: "# Notes\n\nThe request path:\n\n```board\n```\n" });
    const drawn = await call("POST", "/api/board/append", { path: "notes.md", board: "main", ops: [
      node("a", "Browser", { kind: "actor", sub: "the owner" }), node("b", "Writer", { rank: 1, kind: "service" }), node("c", "Disk", { rank: 2, kind: "state" }),
      { op: "link", from: "a", to: "b", label: "asks", step: 1 }, { op: "link", from: "b", to: "c", kind: "state" },
      { op: "zone", id: "z", label: "Release", ids: ["b", "c"] }] });
    const [, , , linkAsks, linkSaves] = drawn.seqs;
    const asks = "link:" + linkAsks, saves = "link:" + linkSaves;
    await call("POST", "/api/board/append", { path: "notes.md", board: "side", ops: [node("s", "Side")] });

    const p = await session(app, guest);
    await p.waitForFunction(() => window.vesselWriter && window.vesselBoard);
    expect(`${tag}: no stream is held before the board is wanted`, [await streams(p, "api/board/stream"), await streams(p, "api/comments/stream")], [0, 1]);      // the one comment stream is the document's own, shared
    await openPane(p, "notes.md");

    // --- the list ---
    const first = await listing(p);
    expect(`${tag}: the list is grouped by kind`, first.map((g) => [g.kind, g.title, g.rows.length]), [["node", "Nodes", 3], ["link", "Links", 2], ["zone", "Zones", 1]]);
    expect(`${tag}: every node, with its sub text`, first[0].rows.map((r) => [r.id, r.name, r.sub]), [["a", "Browser", "the owner"], ["b", "Writer", ""], ["c", "Disk", ""]]);
    expect(`${tag}: a link by its label, or by its ends, and a zone`, [first[1].rows.map((r) => [r.id, r.name, r.sub]), first[2].rows.map((r) => [r.id, r.name, r.sub])],
           [[[asks, "1. asks", "Browser → Writer"], [saves, "Writer → Disk", ""]], [["z", "Release", "2 inside"]]]);
    expect(`${tag}: a marker per kind of thing`, [first[0].rows[0].mark, first[0].rows[1].mark, first[0].rows[2].mark, first[1].rows[1].mark, first[2].rows[0].mark],
           ["node k-actor", "node k-service", "node k-state", "link k-state", "zone"]);
    expect(`${tag}: nothing is asked yet`, [first.flatMap((g) => g.rows).filter((r) => r.count).length, await dots(p)], [0, []]);
    expect(`${tag}: the head counts the components`, await p.evaluate(() => document.querySelector("#board-components .bcl-toggle .bcl-n").textContent), "6");
    const colours = await p.evaluate(() => {
      const mark = (sel) => getComputedStyle(document.querySelector(sel));
      return { list: mark('[data-comp="a"] .bcl-mark').borderTopColor, drawn: mark('.board-canvas .bnode[data-id="a"] .bn-box').stroke,
               listLink: mark('[data-comp^="link:"][data-comp] .bcl-mark.k-state').borderTopColor, drawnLink: mark('.board-canvas .blink.k-state').color };
    });
    truthy(`${tag}: a marker is the colour of what it stands for`, colours.list === colours.drawn && colours.listLink === colours.drawnLink && colours.list !== colours.listLink);
    expect(`${tag}: the pane takes one board stream and one comment stream`, [await streams(p, "api/board/stream"), await streams(p, "api/comments/stream")], [1, 1]);

    // --- counts and dots, live ---
    const ask = await call("POST", "/api/comments", { path: "notes.md", board: "main", element: "a", text: "who is the browser?", kind: "note", author: "jean" });
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="a"] .bcl-badge'), null, { timeout: 5000 });
    expect(`${tag}: a comment made elsewhere shows at once, waiting`, [await rowOf(p, "a"), await dots(p)], [{ id: "a", name: "Browser", sub: "the owner", mark: "node k-actor", count: 1, answered: false }, ["a:waiting"]]);
    expect(`${tag}: the head counts open threads`, await p.evaluate(() => document.querySelector("#board-components .bcl-open").textContent), "1 open thread");
    await call("POST", "/api/comments/reply", { path: "notes.md", id: ask.id, text: "The owner's browser tab.", author: "rodin" });
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="a"] .bcl-badge.answered'), null, { timeout: 5000 });
    expect(`${tag}: an answer fills the dot and the badge`, await dots(p), ["a:answered"]);

    // --- selecting in the list opens the thread ---
    await item(p, "a").click();
    expect(`${tag}: a click in the list selects it`, await p.evaluate(() => window.vesselBoard.selectedElement()), "a");
    truthy(`${tag}: and lights it on the drawing`, await p.evaluate(() => document.querySelector('.board-canvas .bnode[data-id="a"]').classList.contains("selected")));
    expect(`${tag}: and shows its thread, the replies in order`, await messages(p), [["You", "who is the browser?"], ["Rodin", "The owner's browser tab."]]);
    expect(`${tag}: the facts the row does not say are under it`, await p.evaluate(() => [...document.querySelectorAll("#board-components .bc-facts dt")].map((d) => d.textContent)), ["type"]);
    expect(`${tag}: a thread offers Resolve`, await p.locator("#board-components .bcl-panel .vw-thread-dismiss").allTextContents(), ["Resolve"]);
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, `${tag.replace("/", "-")}-pane-thread.png`) });

    // a reply from the panel reaches the thread, the assistant and the dot
    const box = p.locator("#board-components .bcl-panel textarea");
    await box.fill("and the cache?");
    await box.press("Enter");
    await p.waitForFunction(() => document.querySelectorAll("#board-components .bcl-panel .vw-thread-msg").length === 3, null, { timeout: 5000 });
    expect(`${tag}: a reply from the list joins the thread`, (await comments(call, "notes.md"))[0].replies.map((r) => [r.author, r.text]),
           [["rodin", "The owner's browser tab."], ["jean", "and the cache?"]]);
    expect(`${tag}: and the dot is hollow again`, await dots(p), ["a:waiting"]);
    if (!guest) truthy(`${tag}: the assistant is told, with the element`, (await waitTold("and the cache?"))?.includes('"a"'));

    // --- selecting on the drawing, and a first comment from the panel ---
    await p.locator('.board-canvas .bnode[data-id="b"]').click();
    expect(`${tag}: a click on the drawing selects it in the list`, await p.evaluate(() => [window.vesselBoard.selectedElement(),
      document.querySelector('#board-components [data-comp="b"]').classList.contains("selected"), document.querySelectorAll("#board-components .bcl-li.selected").length]), ["b", true, 1]);
    expect(`${tag}: an element with no thread offers a box to comment`, await p.evaluate(() => [document.querySelectorAll("#board-components .bcl-panel .bcp-thread").length,
      document.querySelector("#board-components .bcl-panel textarea").placeholder]), [0, "Comment on this…"]);
    await p.locator("#board-components .bcl-panel textarea").fill("Why is this a service?");
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="b"] .bcl-badge'), null, { timeout: 5000 });
    const made = (await comments(call, "notes.md")).find((c) => c.anchor.element === "b");
    expect(`${tag}: the comment is anchored to the element, as the owner`, made && [made.author, made.text, made.anchor.board, made.anchor.kind, made.anchor.seq, made.quote],
           ["jean", "Why is this a service?", "main", "node", drawn.seqs[1], null]);
    expect(`${tag}: it is not one of the document's own`, (await call("GET", "/api/comments?path=notes.md")).comments, []);
    if (!guest) truthy(`${tag}: the assistant is told which element`, (await waitTold("Why is this a service?"))?.includes('"b"'));
    expect(`${tag}: the thread shows in place of the box`, await messages(p), [["You", "Why is this a service?"]]);

    // a link, from the list and from the drawing; its label is on the drawing as a tag
    await item(p, asks).click();
    expect(`${tag}: a link selected in the list lights it, tag and all`, await p.evaluate(() => [window.vesselBoard.selectedElement(),
      document.querySelectorAll(".board-canvas .blink.selected").length, document.querySelectorAll(".board-canvas .btag.selected").length]), [asks, 1, 1]);
    await p.locator(`.board-canvas .blink[data-element="${saves}"] .bl-hit`).click({ force: true });
    expect(`${tag}: a link clicked on the drawing is selected in the list`, await p.evaluate(() => [window.vesselBoard.selectedElement(),
      document.querySelector("#board-components .bcl-li.selected")?.dataset.comp]), [saves, saves]);
    await p.locator("#board-components .bcl-panel textarea").fill("What does this write?");
    await p.keyboard.press("Enter");
    await p.waitForFunction((id) => document.querySelector(`#board-components [data-comp="${id}"] .bcl-badge`), saves, { timeout: 5000 });
    const linkComment = (await comments(call, "notes.md")).find((c) => c.anchor.element === saves);
    expect(`${tag}: a link's comment is anchored by the seq that drew it`, linkComment && [linkComment.anchor.kind, linkComment.anchor.seq], ["link", linkSaves]);

    // a zone
    await item(p, "z").click();
    expect(`${tag}: a zone is selected by its id`, await p.evaluate(() => [window.vesselBoard.selectedElement(), document.querySelectorAll(".board-canvas .bzone.selected").length]), ["z", 1]);
    expect(`${tag}: a zone's facts name its members`, await p.evaluate(() => [...document.querySelectorAll("#board-components .bc-facts dd")].map((d) => d.textContent).pop()), "Writer, Disk");

    // --- resolve and restore ---
    await item(p, "b").click();
    await p.locator("#board-components .bcl-panel .vw-thread-dismiss", { hasText: "Resolve" }).click();
    await p.waitForFunction(() => !document.querySelector('#board-components [data-comp="b"] .bcl-badge'), null, { timeout: 5000 });
    expect(`${tag}: resolving takes the count and the dot off`, [(await rowOf(p, "b")).count, (await dots(p)).filter((d) => d.startsWith("b:"))], [0, []]);
    expect(`${tag}: and leaves the thread to restore`, await p.evaluate(() => document.querySelector("#board-components .bcp-resolved summary")?.textContent), "Resolved (1)");
    expect(`${tag}: it is archived, not deleted`, [(await comments(call, "notes.md")).filter((c) => c.anchor.element === "b").length, (await comments(call, "notes.md", "&archived=1")).length], [0, 1]);
    await p.locator("#board-components .bcp-resolved summary").click();
    await p.locator("#board-components .bcp-resolved button", { hasText: "Restore" }).click();
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="b"] .bcl-badge'), null, { timeout: 5000 });
    expect(`${tag}: restoring brings it back, with its text`, [(await rowOf(p, "b")).count, await messages(p)], [1, [["You", "Why is this a service?"]]]);
    expect(`${tag}: the dot is back too`, (await dots(p)).includes("b:waiting"), true);

    // resolved and restored from the other side
    await call("POST", "/api/comments/resolve", { path: "notes.md", id: ask.id });
    await p.waitForFunction(() => !document.querySelector('#board-components [data-comp="a"] .bcl-badge'), null, { timeout: 5000 });
    expect(`${tag}: a resolve made elsewhere takes the count off`, [(await rowOf(p, "a")).count, (await dots(p)).filter((d) => d.startsWith("a:"))], [0, []]);
    await call("POST", "/api/comments/restore", { path: "notes.md", id: ask.id });
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="a"] .bcl-badge'), null, { timeout: 5000 });
    expect(`${tag}: and a restore puts it back`, (await rowOf(p, "a")).count, 1);

    // a box being typed in is left alone by what arrives
    await item(p, "c").click();
    const typing = p.locator("#board-components .bcl-panel textarea");
    await typing.fill("half a thou");
    await typing.focus();
    await call("POST", "/api/comments", { path: "notes.md", board: "main", element: "z", text: "zone note", author: "rodin" });
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="z"] .bcl-badge'), null, { timeout: 5000 });
    await call("POST", "/api/board/append", { path: "notes.md", board: "main", ops: [node("d", "Cache", { rank: 3 })] });
    await p.waitForFunction(() => document.querySelector('#board-components [data-comp="d"]'), null, { timeout: 5000 });
    expect(`${tag}: what is typed survives a comment and a drawing arriving, and keeps the focus`,
           await p.evaluate(() => [document.activeElement.tagName, document.activeElement.value]), ["TEXTAREA", "half a thou"]);
    expect(`${tag}: a new element joins its group`, (await listing(p))[0].rows.map((r) => r.id), ["a", "b", "c", "d"]);
    await typing.fill("");

    // --- other boards, Escape, folding ---
    await p.locator(".board-tab", { hasText: "side" }).click();
    await p.waitForFunction(() => window.vesselBoard.board() === "side");
    await p.waitForFunction(() => document.querySelectorAll("#board-components .bcl-li").length === 1);
    expect(`${tag}: another board has its own list, and no selection`, [(await listing(p)).flatMap((g) => g.rows).map((r) => r.id), await p.evaluate(() => window.vesselBoard.selectedElement())], [["s"], null]);
    await p.locator(".board-tab", { hasText: "main" }).click();
    await p.waitForFunction(() => document.querySelectorAll("#board-components .bcl-li").length === 7);
    await item(p, "b").click();
    await p.keyboard.press("Escape");
    expect(`${tag}: Escape lets go of the selection`, await p.evaluate(() => [window.vesselBoard.selectedElement(), document.querySelectorAll("#board-components .bcl-panel").length,
      document.querySelectorAll(".board-canvas .selected").length]), [null, 0, 0]);
    await p.locator("#board-components .bcl-toggle").click();
    expect(`${tag}: the list folds away`, await p.evaluate(() => [document.querySelector("#board-components .bcl-body").hidden, document.querySelector("#board-components .bcl-toggle").getAttribute("aria-expanded")]), [true, "false"]);
    await p.locator('.board-canvas .bnode[data-id="c"]').click();
    expect(`${tag}: selecting on the drawing opens it again`, await p.evaluate(() => [document.querySelector("#board-components .bcl-body").hidden,
      document.querySelector("#board-components .bcl-li.selected")?.dataset.comp]), [false, "c"]);

    // --- a phone ---
    await p.setViewportSize({ width: 390, height: 800 });
    await p.waitForFunction(() => document.querySelector("#board-components").getBoundingClientRect().width > 0);
    const phone = await p.evaluate(() => { const r = document.querySelector("#board-components").getBoundingClientRect();
      return { visible: r.width > 100 && r.height > 40, inside: r.right <= innerWidth + 1 && r.left >= -1 }; });
    expect(`${tag}: on a phone the list is on screen and inside it`, phone, { visible: true, inside: true });
    await item(p, "a").click();
    await p.locator("#board-components .bcl-panel textarea").scrollIntoViewIfNeeded();
    truthy(`${tag}: and its thread can be reached`, await p.locator("#board-components .bcl-panel textarea").isVisible());
    if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, `${tag.replace("/", "-")}-phone.png`) });
    await p.setViewportSize({ width: 1300, height: 900 });

    // --- an embed: dots from the same threads, read-only, a click on one opens the pane there ---
    await p.evaluate(() => window.vesselWriter.setMode("writer"));
    await p.waitForFunction(() => !document.body.classList.contains("mode-board"));
    expect(`${tag}: closing the pane lets its streams go`, [await streams(p, "api/board/stream"), await streams(p, "api/comments/stream")], [0, 1]);      // the one comment stream is the document's own, shared
    if (!(await p.locator("#preview").isVisible())) await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForSelector("#preview .board-embed[data-state=ready]", { timeout: 8000 });
    await p.waitForFunction(() => document.querySelectorAll("#preview .board-embed .bmark").length > 0, null, { timeout: 5000 });
    expect(`${tag}: an embed carries the dots of the open threads`, await dots(p, "#preview .board-embed"), ["a:waiting", "b:waiting", `${saves}:waiting`, "z:answered"].sort());
    expect(`${tag}: it stays read-only`, await p.evaluate(() => document.querySelectorAll("#preview .board-embed svg [tabindex], #preview .board-embed svg [role=button]").length), 0);
    expect(`${tag}: embeds share a stream of each kind with nothing else`, [await streams(p, "api/board/stream"), await streams(p, "api/comments/stream")], [1, 1]);
    if (SHOT_DIR) { await p.locator("#preview .board-embed").scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(SHOT_DIR, `${tag.replace("/", "-")}-embed.png`) }); }

    await call("POST", "/api/comments", { path: "notes.md", board: "main", element: "c", text: "and the disk?", author: "jean" });
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed .bmark")].some((d) => d.dataset.element === "c"), null, { timeout: 5000 });
    truthy(`${tag}: a comment made now shows on the embed without a reload`, true);
    await call("POST", "/api/comments/resolve", { path: "notes.md", id: (await comments(call, "notes.md")).find((c) => c.anchor.element === "c").id });
    await p.waitForFunction(() => ![...document.querySelectorAll("#preview .board-embed .bmark")].some((d) => d.dataset.element === "c"), null, { timeout: 5000 });
    truthy(`${tag}: and a resolve takes it off`, true);

    // a figure in a shadow root, as the chat draws them
    expect(`${tag}: in a shadow root too`, await p.evaluate(async () => {
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:600px;z-index:9999";
      document.body.append(host);
      host.append(window.vesselBoardEmbed.figure("main", { doc: "notes.md", shadow: true }));
      for (let i = 0; i < 60 && !host.querySelector(".board-embed-view").shadowRoot?.querySelector(".bmark"); i++) await new Promise((r) => setTimeout(r, 100));
      const dotsIn = [...host.querySelector(".board-embed-view").shadowRoot.querySelectorAll(".bmark")].map((d) => d.dataset.element).sort();
      host.remove();
      return dotsIn;
    }), ["a", "b", saves, "z"].sort());

    const dotOnB = p.locator('#preview .board-embed .bmark[data-element="b"] circle').first();
    await dotOnB.click({ force: true });
    await p.waitForFunction(() => document.body.classList.contains("mode-board") && window.vesselBoard.selectedElement() === "b", null, { timeout: 8000 });
    await p.waitForFunction(() => document.querySelectorAll("#board-components .bcl-li.selected .vw-thread-msg").length === 1, null, { timeout: 5000 });
    expect(`${tag}: a click on an embedded dot opens the pane on that element and its thread`, [await p.evaluate(() => window.vesselBoard.selectedElement()),
      await p.evaluate(() => document.querySelector("#board-components .bcl-li.selected")?.dataset.comp), await messages(p)], ["b", "b", [["You", "Why is this a service?"]]]);

    expect(`${tag}: no page errors, nothing fetched from outside`, [p.errors, outside], [[], []]);
    await p.context().close();
  } finally {
    app.stop();
  }
}

try {
  await scenario("plain", false);
  await scenario("wren", false);
  await scenario("plain", true);
  await scenario("wren", true);
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
}
console.log(JSON.stringify({ checks, failed: failures.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
