// Browser test of a person's conversation window: two panes (the conversation, and the desk with its Ask and Question tabs),
// the fold to a rail, and the single-pane views on a narrow window. It serves the page from this checkout on a free
// loopback port and answers the lessons API from a stub in the browser (page.route), so no lesson, script or database is
// involved and nothing live is touched. The server is stopped by pid at the end, failure or not.
//
//   node tests/lessons_desk.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || "/home/jeanh/vessel-writer/.venv/bin/uvicorn";
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

const failures = [];
const expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); };
const near = (what, got, want, tol) => { if (!(Math.abs(got - want) <= tol)) failures.push({ what, got, want: `${want} +-${tol}` }); };

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

async function startServer() {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), "vw-desk-"));
  const root = join(tmp, "root"), state = join(tmp, "state");
  mkdirSync(root); mkdirSync(state);
  const env = { PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9" };
  const child = spawn(UVICORN, ["app:app", "--app-dir", join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
    { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { try { process.kill(child.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(child.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); rmSync(tmp, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/lessons")).ok) return { base, stop }; } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

const CARD = { id: "q1", by: "marlow", type: "number", ask: "How many minutes may it be down?", options: [], unit: "minutes", tries_used: 0,
  can_explain: false, can_similar: false, hints: [], hints_more: false, position: 1, of: 1, result: null };
const TOPIC = { id: "talk:marlow/hours", label: "When do you shut?" };
const line = (choices) => ({ seq: 2, from: "them", speaker: "Mr. Marlow", style: "dialogue", text: "Hello.", ...(choices ? { choices } : {}) });

// One page against a stub of the lessons API. `world` says what the stub holds; `ask(card)` pushes a card down the event
// stream, which the page picks up on its next reconnect (the stub ends each stream at once, with a short retry).
async function open(browser, base, { width, height = 800, topics = true, questions = [], init, context } = {}) {
  const ctx = context || await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  const world = { questions, posts: [], streams: [] };
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.addInitScript(([key, extra]) => {
    if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("lessons_talk", JSON.stringify("marlow")); for (const [k, v] of Object.entries(extra || {})) localStorage.setItem(k, JSON.stringify(v)); }
  }, ["", init]);
  await page.route("**/api/lessons/**", (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/^.*\/api\/lessons\//, "");
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (path === "state") return json({ session: { id: "L1", status: "active", title: "T", world: "", objective: "", character: "Jean" }, look: "plain",
      atlas: { places: [], here: null, goal: null }, threads: { marlow: [line(topics ? [TOPIC] : null)] }, questions: world.questions, panels: [], events: [], seq: 5,
      sheet: { sheet: {}, skills: [] }, commons: [], presence: [] });
    if (path.startsWith("stream")) return route.fulfill({ contentType: "text/event-stream", body: `retry: 100\n\n${world.streams.shift() || ": idle\n\n"}` });
    if (path === "talk") { world.posts.push(JSON.parse(req.postData() || "{}")); return json({ ok: true, seq: 6, topics: topics ? [TOPIC] : [] }); }
    return json({});
  });
  world.ask = (card) => { world.questions = [card]; world.streams.push(`data: ${JSON.stringify({ type: "event", session: "L1", prev: 5, event: { seq: 6, ts: "t", kind: "questions", actor: "assistant", body: "", data: { questions: [card] } } })}\n\n`); };
  await page.goto(`${base}/lessons`);
  await page.waitForSelector("#talk:not([hidden])");
  await page.waitForTimeout(150);
  return { page, ctx, world };
}

const box = (page, sel) => page.locator(sel).first().boundingBox();
const visible = (page, sel) => page.locator(sel).isVisible();
const tabs = (page, strip) => page.locator(`${strip} [role="tab"]`).evaluateAll((els) => els.map((e) => ({ id: e.dataset.tab, label: e.querySelector(".desk-label").textContent, selected: e.getAttribute("aria-selected"), dot: !!e.querySelector(".desk-dot") })));
const shot = async (page, name) => { if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, name) }); };

const server = await startServer();
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
try {
  // --- wide: two panes, the Ask tab, the same request as before ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400 });
    truthy("wide: both panes are there", (await visible(page, "#talk-convo")) && (await visible(page, "#talk-desk-pane")));
    const convo = await box(page, "#talk-convo"), desk = await box(page, "#talk-desk-pane"), win = await box(page, "#talk");
    near("wide: the window is about 44rem", win.width, 704, 24);
    near("wide: the split is near 55/45", convo.width / (convo.width + desk.width), 0.55, 0.04);
    truthy("wide: each pane has a sensible width", convo.width >= 14 * 16 && desk.width >= 12 * 16);
    expect("wide: only the Ask tab with no question", (await tabs(page, "#talk-tabs")).map((t) => [t.id, t.selected]), [["ask", "true"]]);
    expect("wide: the switch for narrow windows is not shown", await visible(page, "#talk-views"), false);
    expect("wide: the topic is listed on the Ask tab", await page.locator("#talk-choices button").allInnerTexts(), [TOPIC.label]);
    await page.click("#talk-choices button");
    await page.waitForTimeout(100);
    expect("wide: picking a topic sends the request it always did", world.posts, [{ to: "marlow", choose: TOPIC.id, label: TOPIC.label }]);
    expect("wide: the conversation keeps the whole height", Math.round((await box(page, "#talk-convo")).height), Math.round((await box(page, "#talk-desk-pane")).height));

    // a question opens: the desk goes to Question and marks it
    world.ask(CARD);
    await page.waitForSelector("#talk-desk .q-card", { timeout: 5000 });
    expect("wide: the Question tab is selected and marked, Ask is not", (await tabs(page, "#talk-tabs")).map((t) => [t.id, t.selected, t.dot]), [["ask", "false", false], ["question", "true", true]]);
    expect("wide: the card is in the desk, the topics are tucked behind Ask", [await visible(page, "#talk-desk"), await visible(page, "#talk-choices")], [true, false]);
    expect("wide: the conversation is still there", await visible(page, "#talk-log"), true);
    expect("wide: the conversation's input is usable", await page.locator("#talk-input").isEnabled(), true);
    await shot(page, "desk-wide.png");

    // arrow keys move between tabs
    await page.focus("#talk-tabs [data-tab=question]");
    await page.keyboard.press("ArrowLeft");
    expect("wide: ArrowLeft moves to Ask and focuses it", [(await tabs(page, "#talk-tabs")).map((t) => t.selected), await page.evaluate(() => document.activeElement.dataset.tab)], [["true", "false"], "ask"]);
    expect("wide: the Ask tab panel shows the topics", await visible(page, "#talk-choices"), true);
    await page.keyboard.press("End");
    expect("wide: End moves to the last tab", await page.evaluate(() => document.activeElement.dataset.tab), "question");

    // fold to a rail, remembered
    await page.click("#talk-fold");
    const rail = await box(page, "#talk-desk-pane");
    truthy("fold: the desk is a narrow rail", rail.width < 60);
    expect("fold: the rail still shows the marker", await page.locator("#talk-tabs .desk-dot").count(), 1);
    expect("fold: the choice is stored", await page.evaluate(() => localStorage.getItem("lessons_desk_folded")), "true");
    truthy("fold: the conversation takes the room", (await box(page, "#talk-convo")).width > convo.width + 150);
    await shot(page, "desk-folded.png");
    await page.reload();
    await page.waitForSelector("#talk:not([hidden])");
    truthy("fold: still a rail after a reload", (await box(page, "#talk-desk-pane")).width < 60);
    await page.click("#talk-fold");
    truthy("fold: unfolds again", (await box(page, "#talk-desk-pane")).width > 150);
    expect("fold: and the choice is stored again", await page.evaluate(() => localStorage.getItem("lessons_desk_folded")), "false");
    expect("wide: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- wide with nothing to put on a desk ---
  {
    const { page } = await open(browser, server.base, { width: 1400, topics: false });
    expect("empty: the desk is hidden", await visible(page, "#talk-desk-pane"), false);
    const win = await box(page, "#talk"), convo = await box(page, "#talk-convo");
    truthy("empty: the conversation takes the full width", convo.width >= win.width - 4);
    expect("empty: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- a question already open when the page loads ---
  {
    const { page } = await open(browser, server.base, { width: 1400, questions: [CARD] });
    expect("loaded with a question: the desk is on Question", (await tabs(page, "#talk-tabs")).filter((t) => t.selected === "true").map((t) => t.id), ["question"]);
    await page.context().close();
  }

  // --- narrow window: the panes become views behind a switch ---
  {
    const { page, world } = await open(browser, server.base, { width: 500 });
    truthy("narrow: the switch is shown", await visible(page, "#talk-views"));
    expect("narrow: Talk and Ask", (await tabs(page, "#talk-views")).map((t) => [t.label, t.selected]), [["Talk", "true"], ["Ask", "false"]]);
    expect("narrow: the conversation shows, the desk does not", [await visible(page, "#talk-convo"), await visible(page, "#talk-desk-pane")], [true, false]);
    truthy("narrow: the switch's targets are at least 44px", (await box(page, "#talk-views button")).height >= 44);
    await page.click("#talk-views [data-tab=ask]");
    expect("narrow: Ask shows the topics and hides the conversation", [await visible(page, "#talk-choices"), await visible(page, "#talk-convo")], [true, false]);
    await page.click("#talk-views [data-tab=talk]");
    expect("narrow: Talk brings the conversation back", [await visible(page, "#talk-convo"), await visible(page, "#talk-desk-pane")], [true, false]);
    await page.click("#talk-views [data-tab=ask]");
    world.ask(CARD);
    await page.waitForSelector("#talk-desk .q-card", { timeout: 5000 });
    expect("narrow: an open question switches to Question and marks it", (await tabs(page, "#talk-views")).map((t) => [t.id, t.selected, t.dot]), [["talk", "false", false], ["ask", "false", false], ["question", "true", true]]);
    await shot(page, "desk-narrow.png");
    await page.evaluate(() => { const i = document.getElementById("talk-input"); i.value = "hello"; document.getElementById("talk-form").requestSubmit(); });
    await page.waitForTimeout(150);
    expect("narrow: sending a line goes back to Talk", (await tabs(page, "#talk-views")).filter((t) => t.selected === "true").map((t) => t.id), ["talk"]);
    expect("narrow: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- the phone layout fills the screen ---
  {
    const { page } = await open(browser, server.base, { width: 390, height: 780 });
    await page.click("#phone-toggle");
    await page.waitForTimeout(200);
    const win = await box(page, "#talk");
    near("phone: the window is as wide as the screen", win.width, 390, 2);
    truthy("phone: and nearly as tall", win.height > 780 - 120);
    truthy("phone: the switch is shown", await visible(page, "#talk-views"));
    await shot(page, "desk-phone.png");
    await page.context().close();
  }

  // --- a size remembered from the one-pane window is widened once ---
  {
    const { page } = await open(browser, server.base, { width: 1400, init: { lessons_float_talk: { x: 40, y: 80, w: 352, h: 420 } } });
    near("remembered size: widened to two panes", (await box(page, "#talk")).width, 704, 24);
    expect("remembered size: and marked as widened", await page.evaluate(() => JSON.parse(localStorage.getItem("lessons_float_talk")).panes), true);
    await page.context().close();
  }
} finally {
  await browser.close();
  server.stop();
}

if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
console.log("lessons desk: all expectations held");
