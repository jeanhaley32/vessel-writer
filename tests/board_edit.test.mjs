// Browser test of editing a board by hand, against the real app from this checkout (throwaway root and state), on the
// plain page and on Wren, as the owner and as a guest on a guest instance.
//
//   node tests/board_edit.test.mjs <playwright-core dir> <chromium>
//
// Checks: the toolbar is there with every button named and focusable; adding a node, a link (two clicks on nodes, Escape
// gives up), a zone (clicks on members) and a note; editing, clearing a field, moving a node or note by the buttons and by
// Shift+arrow; Delete takes an element, the links on it, and the Undo in the status line puts it back; Undo takes off the
// last batch, the owner's or the assistant's; every action is one batch labelled as the owner's and the Components list
// marks what is his; the assistant is told once for a burst of edits and not for its own drawing; an embed of the board
// shows the edits and stays read-only; on a guest instance all of it works on the guest's own board. Set SHOT_DIR to
// also write screenshots. Exits non-zero when any expectation fails.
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
const TEAM = "team", AUD = "aud-1", EMAIL = "guest@example.test", TOKEN = "board-edit-token";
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
  const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-boardedit-"));
  const root = path.join(tmp, "root"), state = path.join(tmp, "state");
  fs.mkdirSync(root); fs.mkdirSync(state);
  const secret = path.join(tmp, "guest.secret");
  fs.writeFileSync(secret, "s".repeat(40) + "\n");
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_FEATURES_ON: "board", WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: `http://127.0.0.1:${injectPort}/webhook/inject`, INGEST_QDRANT_URL: "http://127.0.0.1:9",
    WRITER_ASSISTANT_NAME: "Rodin", BOARD_TELL_QUIET_S: "1.2", BOARD_TELL_MAX_S: "30",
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
  await ctx.addInitScript(() => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.removeItem("vw_board_components"); } });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  await page.goto(app.base + "/");
  return page;
}

// the assistant's side (and the plain API): the bearer token on a guest instance, nothing where there is no token
const api = (app, guest) => async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: { "content-type": "application/json", ...(guest ? { authorization: "Bearer " + TOKEN } : {}) },
                                            body: body ? JSON.stringify(body) : undefined });
  return res.json().catch(() => ({}));
};
const node = (id, label, extra = {}) => ({ op: "node", id, label, ...extra });
const DOC = "notes.md";
const shot = async (p, name) => { if (SHOT_DIR) await p.screenshot({ path: path.join(SHOT_DIR, name + ".png") }); };

const tool = (p, name) => p.locator(`#board-pane .board-tools [data-tool="${name}"]`);
const box = (p, id) => p.locator(`#board-pane .board-canvas .bnode[data-id="${id}"] .bn-box`);
const status = (p) => p.locator("#board-pane .bt-status").innerText();
const drawnNodes = (p) => p.evaluate(() => [...document.querySelectorAll("#board-pane .board-canvas .bnode")].map((g) => [g.dataset.id, g.querySelector(".bn-label").textContent]));
const rowOrder = (p) => p.evaluate(() => [...document.querySelectorAll("#board-pane .board-canvas .bnode")]
  .map((g) => { const r = g.querySelector(".bn-box").getBoundingClientRect(); return { id: g.dataset.id, x: Math.round(r.x), y: Math.round(r.y) }; })
  .sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id));
const form = (p) => p.locator("#board-pane .bt-form");
const fill = async (p, name, value) => {
  const f = p.locator(`#board-pane .bt-form [name="${name}"]`);
  if ((await f.evaluate((n) => n.tagName)) === "SELECT") await f.selectOption(value); else await f.fill(value);
};
const waitDrawn = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 6000 });
const hasNode = (p, id) => waitDrawn(p, (id) => document.querySelector(`#board-pane .board-canvas .bnode[data-id="${id}"]`), id);
const noNode = (p, id) => waitDrawn(p, (id) => !document.querySelector(`#board-pane .board-canvas .bnode[data-id="${id}"]`), id);
const selectedId = (p) => p.evaluate(() => window.vesselBoard.selectedElement());
const settled = (p) => p.waitForFunction(() => !window.vesselBoard.busy(), null, { timeout: 6000 });
const idle = async (p) => { await p.waitForFunction(() => !document.querySelector("#board-pane .bt-form"), null, { timeout: 6000 }); await sleep(120); };

async function openPane(p, doc) {
  await p.waitForFunction(() => window.vesselWriter && window.vesselBoard);
  await p.evaluate((doc) => window.vesselWriter.openDoc(doc), doc);
  await p.evaluate(() => window.vesselWriter.setMode("board"));
  await p.waitForFunction((doc) => window.vesselBoard.path() === doc && document.querySelectorAll("#board-pane .bnode").length > 0, doc, { timeout: 8000 });
}

async function scenario(ui, guest) {
  const tag = `${ui}${guest ? "/guest" : ""}`, shotTag = tag.replace("/", "-");
  const app = await startApp(ui, guest);
  const call = api(app, guest);
  const log = async () => (await call("GET", `/api/board?path=${DOC}&board=main`)).ops || [];
  const owned = async () => (await log()).filter((o) => o.by === "owner");
  const last = async () => (await log()).at(-1);
  const guestCall = async (method, url, body) => { // the page's own request, from outside it: a guest login
    const res = await fetch(app.base + url, { method, headers: { "content-type": "application/json", "cf-access-jwt-assertion": accessJwt() }, body: body ? JSON.stringify(body) : undefined });
    return res.json().catch(() => ({}));
  };
  try {
    await call("PUT", "/api/doc", { path: DOC, content: "# Notes\n\nThe request path:\n\n```board\n```\n" });
    const drawn = await call("POST", "/api/board/append", { path: DOC, board: "main", batch: "step 1", ops: [
      node("a", "Browser", { kind: "actor" }), node("b", "Writer", { rank: 1, kind: "service", sub: "the app" }), node("c", "Disk", { rank: 2, kind: "state" }),
      { op: "link", from: "a", to: "b", label: "asks" }, { op: "link", from: "b", to: "c" }, { op: "note", text: "assistant's note", rank: 1 }] });
    const p = await session(app, guest);
    await openPane(p, DOC);

    // --- the toolbar ---
    const names = await p.evaluate(() => [...document.querySelectorAll("#board-pane .board-tools button")].map((b) => b.getAttribute("aria-label") + "|" + b.textContent));
    expect(`${tag}: every toolbar button has a name`, names, ["Add node|Add node", "Add link|Add link", "Add zone|Add zone", "Add note|Add note", "Edit the selected element|Edit",
      "Move left|←", "Move right|→", "Move up|↑", "Move down|↓", "Delete the selected element|Delete", "Undo the last change|Undo"]);
    expect(`${tag}: it is a toolbar, in groups`, await p.evaluate(() => [document.querySelector("#board-pane .bt-row").getAttribute("role"),
      [...document.querySelectorAll("#board-pane .bt-group")].map((g) => g.getAttribute("aria-label"))]), ["toolbar", ["Add to the board", "Change the selected element", "History"]]);
    expect(`${tag}: nothing selected, so nothing to edit, move or delete`, await p.evaluate(() => ["edit", "left", "right", "up", "down", "delete"].map((n) =>
      document.querySelector(`#board-pane [data-tool="${n}"]`).getAttribute("aria-disabled"))), Array(6).fill("true"));
    expect(`${tag}: adding and undo are available`, await p.evaluate(() => ["node", "link", "zone", "note", "undo"].map((n) => document.querySelector(`#board-pane [data-tool="${n}"]`).getAttribute("aria-disabled"))), Array(5).fill("false"));
    await tool(p, "node").focus();
    truthy(`${tag}: a focused button shows a focus ring`, await p.evaluate(() => { const b = document.activeElement; return b.matches(":focus-visible") || getComputedStyle(b).outlineStyle !== "none"; }));
    await shot(p, `${shotTag}-1-toolbar`);

    // --- add a node ---
    told.length = 0;
    await tool(p, "node").click();
    await form(p).waitFor();
    expect(`${tag}: the form's fields are labelled`, await p.locator("#board-pane .bt-form .bt-lab").allInnerTexts(), ["Label", "Sub-label", "Kind"]);
    await p.locator("#board-pane .bt-form [name=label]").press("Enter");        // a node needs a label: refused in the page, nothing sent
    expect(`${tag}: an empty label is refused where it is typed`, [(await log()).length, await p.evaluate(() => document.activeElement.name)], [6, "label"]);
    await fill(p, "label", "Cache"); await fill(p, "sub", "redis"); await fill(p, "kind", "service");
    await shot(p, `${shotTag}-2-add-node-form`);
    await p.locator("#board-pane .bt-form [name=label]").press("Enter");
    await hasNode(p, "cache"); await idle(p);
    let op = await last();
    expect(`${tag}: a node was added to the log as a batch of the owner's`, [op.op, op.id, op.label, op.sub, op.kind, op.by, op.batch_label, op.rank, op.order],
           ["node", "cache", "Cache", "redis", "service", "owner", "you: add node Cache", 2, 1]);
    expect(`${tag}: it is selected once drawn`, await selectedId(p), "cache");
    const marks = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#board-components .bcl-li")].map((li) => [li.dataset.comp, li.querySelector(".bcl-by")?.textContent || ""])));
    expect(`${tag}: the Components list marks it as yours, and not the assistant's`, [marks.a, marks.cache], ["", "you"]);
    expect(`${tag}: the status line says what is selected`, await status(p), "Selected node Cache");

    // --- add a link: two clicks, Escape gives up ---
    await tool(p, "link").click();
    expect(`${tag}: it asks for the first node`, await status(p), "Add link: click the node it starts at. Esc gives up.");
    await box(p, "a").click();
    expect(`${tag}: and then the second`, [await status(p), await p.locator("#board-pane .bnode.pending").count()], ["Link from Browser: now click the node it points to. Esc gives up.", 1]);
    await p.keyboard.press("Escape");
    expect(`${tag}: Escape gives the pick up, with no form and nothing sent`, [await p.locator("#board-pane .bnode.pending").count(), await form(p).count(), (await log()).length,
      await tool(p, "link").getAttribute("aria-pressed")], [0, 0, 7, "false"]);
    await tool(p, "link").click();
    await box(p, "a").click();
    await box(p, "a").click();
    expect(`${tag}: a link needs two different nodes`, await status(p), "A link needs two different nodes.");
    await box(p, "cache").click();
    await form(p).waitFor();
    expect(`${tag}: the form names the ends`, await p.locator("#board-pane .bt-title").innerText(), "Add link: Browser → Cache");
    await fill(p, "kind", "attempt"); await fill(p, "label", "warm"); await fill(p, "step", "2");
    await shot(p, `${shotTag}-3-add-link-form`);
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await idle(p);
    op = await last();
    expect(`${tag}: the link is in the log with its fields`, [op.op, op.from, op.to, op.kind, op.label, op.step, op.by, op.batch_label], ["link", "a", "cache", "attempt", "warm", 2, "owner", "you: add link Browser to Cache"]);
    expect(`${tag}: and selected, as link:<seq>`, await selectedId(p), "link:" + op.seq);

    // --- add a zone: click the members, one already in a zone is refused ---
    await tool(p, "zone").click();
    await form(p).waitFor();
    await p.locator("#board-pane .bt-form [name=label]").fill("Backend");
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    expect(`${tag}: a zone with nothing inside is refused`, await p.locator("#board-pane .bt-form .bc-error").innerText(), "Click at least one node on the drawing to put inside it.");
    await box(p, "b").click(); await box(p, "cache").click();
    expect(`${tag}: picked nodes are shown and listed`, [await p.locator("#board-pane .bnode.picked").count(), await p.locator("#board-pane .bt-hint").innerText()], [2, "Inside: Writer, Cache. Click a node again to take it out."]);
    await box(p, "cache").click();
    expect(`${tag}: a second click takes one out`, await p.locator("#board-pane .bnode.picked").count(), 1);
    await box(p, "cache").click();
    await fill(p, "kind", "trust");
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await idle(p);
    await waitDrawn(p, () => document.querySelector("#board-pane .bzone"));
    op = await last();
    expect(`${tag}: the zone holds the picked nodes`, [op.op, op.id, op.label, op.kind, op.ids, op.by, op.batch_label], ["zone", "backend", "Backend", "trust", ["b", "cache"], "owner", "you: add zone Backend"]);
    await tool(p, "zone").click();
    await form(p).waitFor();
    await box(p, "b").click();
    expect(`${tag}: a node already in a zone cannot join another`, [await status(p), await p.locator("#board-pane .bnode.picked").count()], ["Writer is already in a zone; a node sits in one.", 0]);
    await p.keyboard.press("Escape");
    expect(`${tag}: Escape closes the zone form too`, [await form(p).count(), await p.evaluate(() => window.vesselBoard.selectedElement())], [0, "backend"]);

    // --- add a note ---
    await tool(p, "note").click();
    await form(p).waitFor();
    await fill(p, "text", "owner's note"); await fill(p, "rank", "0");
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await idle(p);
    op = await last();
    expect(`${tag}: a note`, [op.op, op.text, op.rank, op.by], ["note", "owner's note", 0, "owner"]);
    expect(`${tag}: it is selected, drawn, and focusable`, [await selectedId(p), await p.locator(`#board-pane .bnote[data-element="note:${op.seq}"][tabindex="0"]`).count()], ["note:" + op.seq, 1]);
    const noteId = "note:" + op.seq;
    await shot(p, `${shotTag}-4-drawn`);

    // --- edit ---
    await box(p, "b").click();
    await tool(p, "edit").click();
    await form(p).waitFor();
    expect(`${tag}: the edit form holds what is there`, await p.locator("#board-pane .bt-form").evaluate((f) => [...f.querySelectorAll("input, select")].map((i) => i.value)), ["Writer", "the app", "service"]);
    await fill(p, "label", "Writer v2"); await fill(p, "sub", ""); await fill(p, "kind", "");
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await idle(p);
    op = await last();
    expect(`${tag}: an update with what changed, and null for what was taken off`, [op.op, op.id, op.label, op.sub, op.kind, op.by, op.batch_label, "rank" in op],
           ["update", "b", "Writer v2", null, null, "owner", "you: edit node Writer", false]);
    await waitDrawn(p, () => [...document.querySelectorAll("#board-pane .bnode .bn-label")].some((t) => t.textContent === "Writer v2"));
    expect(`${tag}: the drawing and the list follow, and the element is still the one the comments know`, await p.evaluate(() => [
      document.querySelector('#board-components .bcl-li[data-comp="b"] .bcl-name').textContent,
      document.querySelector('#board-components .bcl-li[data-comp="b"] .bcl-sub')?.textContent || "",
      document.querySelector('#board-pane .bnode[data-id="b"]').classList.contains("k-service"),
      document.querySelector('#board-components .bcl-li[data-comp="b"] .bcl-by')?.textContent]), ["Writer v2", "", false, "edited"]);
    await tool(p, "edit").click();
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    expect(`${tag}: saving with no change says so and sends nothing`, [await status(p), (await log()).at(-1).id], ["Nothing changed.", "b"]);
    // an edit is refused with the writer's words, the form stays
    await tool(p, "edit").click();
    await form(p).waitFor();
    await p.evaluate(() => { document.querySelector("#board-pane .bt-form [name=label]").removeAttribute("maxlength"); });
    await fill(p, "label", "x".repeat(40));
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await p.waitForFunction(() => document.querySelector("#board-pane .bt-form .bc-error")?.textContent);
    truthy(`${tag}: a refusal is shown in the writer's words, and the form stays`, /over the 28/.test(await p.locator("#board-pane .bt-form .bc-error").innerText()));
    await p.keyboard.press("Escape");

    // --- move ---
    await box(p, "b").click();
    await tool(p, "up").click();
    await settled(p);
    op = await last();
    expect(`${tag}: up is a rank change`, [op.op, op.id, op.rank, op.batch_label, op.by], ["update", "b", 0, "you: move node Writer v2 up", "owner"]);
    await tool(p, "down").click(); await settled(p);
    expect(`${tag}: and back down`, (await last()).rank, 1);
    // left and right swap with the neighbour in the row
    await call("POST", "/api/board/append", { path: DOC, board: "main", ops: [node("r1", "One", { rank: 5 }), node("r2", "Two", { rank: 5 }), node("r3", "Three", { rank: 5 })] });
    await hasNode(p, "r3");
    await box(p, "r2").click();
    const rowAt = (id) => p.evaluate((id) => [...document.querySelectorAll("#board-pane .bnode")].map((g) => [g.dataset.id, g.querySelector(".bn-box").getBoundingClientRect()])
      .filter(([, r]) => Math.abs(r.y - document.querySelector(`#board-pane .bnode[data-id="${id}"] .bn-box`).getBoundingClientRect().y) < 2).sort((a, b) => a[1].x - b[1].x).map(([i]) => i), id);
    expect(`${tag}: three nodes whose orders all tie are in drawn order`, await rowAt("r2"), ["r1", "r2", "r3"]);
    await tool(p, "left").click();
    await p.waitForFunction(() => document.querySelector('#board-pane .bnode[data-id="r2"] .bn-box').getBoundingClientRect().x < document.querySelector('#board-pane .bnode[data-id="r1"] .bn-box').getBoundingClientRect().x, null, { timeout: 6000 });
    expect(`${tag}: left puts it before its neighbour, whatever the orders were`, await rowAt("r2"), ["r2", "r1", "r3"]);
    expect(`${tag}: the move is one batch, labelled`, (await last()).batch_label, "you: move node Two left");
    await settled(p);
    await box(p, "r2").click();
    await tool(p, "right").click();
    await p.waitForFunction(() => document.querySelector('#board-pane .bnode[data-id="r1"] .bn-box').getBoundingClientRect().x < document.querySelector('#board-pane .bnode[data-id="r2"] .bn-box').getBoundingClientRect().x, null, { timeout: 6000 });
    expect(`${tag}: and right puts it back`, await rowAt("r2"), ["r1", "r2", "r3"]);
    // Shift+arrow on the focused node does the same
    await p.locator('#board-pane .bnode[data-id="r2"]').focus();
    await p.keyboard.press("Shift+ArrowRight");
    await p.waitForFunction(() => document.querySelector('#board-pane .bnode[data-id="r3"] .bn-box').getBoundingClientRect().x < document.querySelector('#board-pane .bnode[data-id="r2"] .bn-box').getBoundingClientRect().x, null, { timeout: 6000 });
    expect(`${tag}: Shift+Right on a focused node moves it`, await rowAt("r2"), ["r1", "r3", "r2"]);
    expect(`${tag}: at the end of the row Move right has nothing to do`, await tool(p, "right").getAttribute("aria-disabled"), "true");
    // a note moves by rank
    await p.locator(`#board-pane .bnote[data-element="${noteId}"]`).click({ force: true });
    expect(`${tag}: a note is selected, and can go up or down but not sideways`, [await selectedId(p), await tool(p, "left").getAttribute("aria-disabled"), await tool(p, "down").getAttribute("aria-disabled")], [noteId, "true", "false"]);
    await tool(p, "down").click(); await settled(p);
    op = await last();
    expect(`${tag}: a note's rank changed by an update`, [op.op, op.id, op.rank], ["update", noteId, 1]);
    await tool(p, "edit").click();
    await form(p).waitFor();
    await fill(p, "text", "owner's note, edited");
    await p.locator("#board-pane .bt-form button[type=submit]").click();
    await idle(p);
    await waitDrawn(p, () => [...document.querySelectorAll("#board-pane .bn-note")].some((t) => t.textContent === "owner's note, edited"));
    truthy(`${tag}: a note's text is edited`, true);

    // --- delete, and the undo in the status line ---
    await box(p, "cache").click();
    const linksBefore = await p.locator("#board-pane .blink").count();
    await p.keyboard.press("Delete");
    await noNode(p, "cache");
    op = await last();
    expect(`${tag}: Delete is a removal, labelled`, [op.op, op.id, op.by, op.batch_label], ["remove", "cache", "owner", "you: remove node Cache"]);
    expect(`${tag}: the links to it went with it, and the status says so`, [await p.locator("#board-pane .blink").count(), await status(p)], [linksBefore - 1, "Removed node Cache and its link.\nUndo"]);
    expect(`${tag}: nothing is selected`, await selectedId(p), null);
    expect(`${tag}: its zone is left holding what remains`, (await p.evaluate(() => window.__boardGeometry.zones.map((z) => z.members))), [["b"]]);
    await shot(p, `${shotTag}-5-deleted`);
    await p.locator("#board-pane .bt-status .bt-inline").click();
    await hasNode(p, "cache");
    expect(`${tag}: the Undo beside it puts it back with its link and its place in the zone`, [await p.locator("#board-pane .blink").count(), await p.evaluate(() => window.__boardGeometry.zones.map((z) => z.members))], [linksBefore, [["b", "cache"]]]);
    expect(`${tag}: and the log is as it was`, (await last()).op, "update");

    // Delete does nothing in a box being typed in, and with nothing selected
    await p.keyboard.press("Escape");
    expect(`${tag}: Delete with nothing selected does nothing`, await (async () => { await p.keyboard.press("Delete"); await sleep(250); return (await last()).op; })(), "update");

    // --- Undo takes off the last batch, whoever made it ---
    await call("POST", "/api/board/append", { path: DOC, board: "main", ops: [node("z", "Assistant drew this", { rank: 6 })] });
    await hasNode(p, "z");
    await tool(p, "undo").click();
    await noNode(p, "z");
    await p.waitForFunction(() => /^Undid the assistant's/.test(document.querySelector("#board-pane .bt-status").innerText), null, { timeout: 6000 });
    await settled(p);
    truthy(`${tag}: Undo takes the assistant's batch off, and says whose`, true);
    const count = (await log()).length;
    await tool(p, "undo").click();
    await p.waitForFunction(() => /^Undid your/.test(document.querySelector("#board-pane .bt-status").innerText), null, { timeout: 6000 });
    await settled(p);
    expect(`${tag}: and the next Undo is the owner's own batch`, [(await log()).length < count, /^Undid your last change: you: edit note/.test(await status(p))], [true, true]);

    // --- the assistant is told once per burst ---
    await sleep(1800); told.length = 0;
    await box(p, "r2").click();
    for (let i = 0; i < 4; i++) { await tool(p, i % 2 ? "up" : "down").click(); await settled(p); }
    expect(`${tag}: nothing is said while the edits go on`, told.filter((t) => t.includes("by hand")), []);
    const said = await (async () => { for (let i = 0; i < 40; i++) { const m = told.filter((t) => t.includes("by hand")); if (m.length) return m; await sleep(100); } return []; })();
    await sleep(1800);
    const all = told.filter((t) => t.includes("by hand"));
    expect(`${tag}: one message for the burst`, all.length, 1);
    truthy(`${tag}: it names the board and says how many edits`, /edited the board "main" of "notes.md" by hand \(4 edits\)/.test(all[0] || ""));
    truthy(`${tag}: and quotes the labels as his, with the way to read them`, /> you: move node Two (up|down)/.test(all[0] || "") && /by: "owner"/.test(all[0] || ""));
    told.length = 0;
    await call("POST", "/api/board/append", { path: DOC, board: "main", ops: [node("q", "The assistant's own", { rank: 7 })] });
    await sleep(2500);
    expect(`${tag}: the assistant's own drawing is not reported to it`, told.filter((t) => t.includes("by hand")), []);
    await tool(p, "undo").click();
    await noNode(p, "q");
    await sleep(2300);
    expect(`${tag}: an owner's Undo is`, told.filter((t) => t.includes("by hand")).length, 1);

    // --- the log: who made what ---
    const stored = await log();
    expect(`${tag}: the assistant's ops carry no author and the owner's all do`, [stored.slice(0, 6).every((o) => !("by" in o)),
      stored.slice(6).every((o) => o.by === "owner" || o.id === "r1" || o.id === "r2" || o.id === "r3")], [true, true]);
    if (guest) {
      // the guest instance holds no way to clear or delete a board, and the guest's page does not show them
      expect(`${tag}: Clear and Delete are hidden for the guest`, await p.evaluate(() => [".board-clear", ".board-delete"].map((s) => getComputedStyle(document.querySelector(s)).display)), ["none", "none"]);
      expect(`${tag}: the board's own routes beyond drawing and undo are closed to the guest`, (await Promise.all([
        guestCall("POST", "/api/board/clear", { path: DOC, confirm: true }), guestCall("POST", "/api/board/delete", { path: DOC, board: "x", confirm: true })])).map((r) => r.detail), ["not found", "not found"]);
    }

    // --- phone width, with the board still open ---
    await p.setViewportSize({ width: 390, height: 800 });
    await p.waitForFunction(() => document.querySelector("#board-pane .bt-row").getBoundingClientRect().width > 0 && document.querySelector("#board-pane .bt-row").getBoundingClientRect().width <= 390);
    await sleep(300);
    expect(`${tag}: on a phone the toolbar is on screen, wrapping rather than overflowing, every button inside it`, await p.evaluate(() => {
      const row = document.querySelector("#board-pane .bt-row"), r = row.getBoundingClientRect();
      return { fits: row.scrollWidth <= row.clientWidth + 1, onScreen: r.left >= -1 && r.right <= innerWidth + 1 && r.height > 20,
               buttonsInside: [...row.querySelectorAll("button")].every((b) => { const q = b.getBoundingClientRect(); return q.left >= -1 && q.right <= innerWidth + 1 && q.width > 20; }) };
    }), { fits: true, onScreen: true, buttonsInside: true });
    await box(p, "r1").click();
    await tool(p, "edit").click();
    truthy(`${tag}: and a form opens inside the screen`, await p.evaluate(() => { const r = document.querySelector("#board-pane .bt-form").getBoundingClientRect(); return r.width > 100 && r.right <= innerWidth + 1; }));
    await shot(p, `${shotTag}-6-phone`);
    await p.keyboard.press("Escape");
    await p.setViewportSize({ width: 1300, height: 900 });

    // --- an embed shows the edits and stays read-only ---
    await p.evaluate(() => window.vesselWriter.setMode("writer"));
    await p.waitForFunction(() => !document.body.classList.contains("mode-board"));
    if (!(await p.locator("#preview").isVisible())) await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForSelector("#preview .board-embed[data-state=ready]", { timeout: 8000 });
    await p.waitForFunction(() => [...document.querySelectorAll("#preview .board-embed .bn-label")].some((t) => t.textContent === "Writer v2"), null, { timeout: 5000 });
    expect(`${tag}: the embed draws the edited label and the owner's note, as the log leaves them`, await p.evaluate(() => [[...document.querySelectorAll("#preview .board-embed .bn-note")].map((t) => t.textContent),
      [...document.querySelectorAll("#preview .board-embed .bnode")].some((g) => g.dataset.id === "cache")]), [["assistant's note", "owner's note"], true]);
    expect(`${tag}: the embed has no toolbar and nothing in it can be picked`, await p.evaluate(() => [document.querySelectorAll("#preview .board-embed .board-tools, #preview .board-embed button[data-tool]").length,
      document.querySelectorAll("#preview .board-embed svg [tabindex], #preview .board-embed svg [role=button]").length, document.querySelectorAll("#preview .board-embed [data-element^='note:']").length]), [0, 0, 0]);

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
