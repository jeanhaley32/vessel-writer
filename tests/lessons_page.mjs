// Shared by the lessons page tests (lessons_desk.test.mjs, lessons_card.test.mjs, lessons_card_shots.mjs): it serves the
// page from this checkout on a free loopback port and answers the lessons API from a stub in the browser (page.route), so no
// lesson, script or database is involved and nothing live is touched. The server is stopped by pid at the end.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || "/home/jeanh/vessel-writer/.venv/bin/uvicorn";

export function playwright(pwDir) {
  return createRequire(pwDir + "/")("playwright-core").chromium;
}

export function checks() {
  const failures = [];
  return {
    failures,
    expect: (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); },
    truthy: (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); },
    near: (what, got, want, tol) => { if (!(Math.abs(got - want) <= tol)) failures.push({ what, got, want: `${want} +-${tol}` }); },
    finish(name) {
      if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
      console.log(`${name}: all expectations held`);
    },
  };
}

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

export async function startServer() {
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

export const CARD = { id: "q1", by: "marlow", type: "number", ask: "How many minutes may it be down?", options: [], unit: "minutes", tries_used: 0,
  can_explain: false, can_similar: false, hints: [], hints_more: false, position: 1, of: 1, result: null };
export const TOPIC = { id: "talk:marlow/hours", label: "When do you shut?" };
export const line = (choices) => ({ seq: 2, from: "them", speaker: "Mr. Marlow", style: "dialogue", text: "Hello.", ...(choices ? { choices } : {}) });
export const refuse = (status, detail) => ({ __status: status, detail });

// One page against a stub of the lessons API. `world` says what the stub holds:
//   world.questions            the open cards the state holds
//   world.posts                the bodies posted to talk
//   world.calls                every other post as { path, body }
//   world.api[path]            a function (body, world) returning the reply (or refuse(status, detail)); no entry answers {}
//   world.ask(card) / world.set(cards)   push the cards down the event stream, which the page picks up on its next reconnect
//     (the stub ends each stream at once, with a short retry)
// `threads` replaces the conversations; `theme` is the stored theme; `storage: false` makes localStorage throw.
export async function open(browser, base, { width, height = 800, topics = true, questions = [], init, context, threads, theme, storage = true, talking = "marlow", reducedMotion } = {}) {
  const ctx = context || await browser.newContext({ viewport: { width, height }, ...(reducedMotion ? { reducedMotion } : {}) });
  const page = await ctx.newPage();
  const world = { questions, posts: [], calls: [], api: {}, streams: [], threads };
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.addInitScript(([who, extra, themeName, usable]) => {
    if (!usable) {
      Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } });
      return;
    }
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      if (who) localStorage.setItem("lessons_talk", JSON.stringify(who));
      if (themeName) localStorage.setItem("vw_theme", themeName);
      for (const [k, v] of Object.entries(extra || {})) localStorage.setItem(k, JSON.stringify(v));
    }
  }, [talking, init, theme, storage]);
  await page.route("**/api/lessons/**", (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/^.*\/api\/lessons\//, "");
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "state") return json({ session: { id: "L1", status: "active", title: "T", world: "", objective: "", character: "Jean" }, look: "plain",
      atlas: { places: [], here: null, goal: null }, threads: world.threads || { marlow: [line(topics ? [TOPIC] : null)] }, questions: world.questions, panels: [], events: [], seq: 5,
      sheet: { sheet: {}, skills: [] }, commons: [], presence: [] });
    if (path.startsWith("stream")) return route.fulfill({ contentType: "text/event-stream", body: `retry: 100\n\n${world.streams.shift() || ": idle\n\n"}` });
    const body = JSON.parse(req.postData() || "{}");
    if (path === "talk") { world.posts.push(body); return json({ ok: true, seq: 6, topics: topics ? [TOPIC] : [] }); }
    world.calls.push({ path, body });
    const reply = world.api[path] ? world.api[path](body, world) : {};
    return reply && reply.__status ? json({ detail: reply.detail }, reply.__status) : json(reply);
  });
  let seq = 5;
  const push = (cards) => { world.streams.push(`data: ${JSON.stringify({ type: "event", session: "L1", prev: seq, event: { seq: seq + 1, ts: "t", kind: "questions", actor: "assistant", body: "", data: { questions: cards } } })}\n\n`); seq += 1; };
  world.set = (cards) => { world.questions = cards; push(cards); };
  world.ask = (card) => world.set([card]);
  await page.goto(`${base}/lessons`);
  await page.waitForSelector(talking ? "#talk:not([hidden])" : "#story", { timeout: 8000 });
  await page.waitForTimeout(150);
  return { page, ctx, world };
}

export const box = (page, sel) => page.locator(sel).first().boundingBox();
export const visible = (page, sel) => page.locator(sel).first().isVisible();
export const tabs = (page, strip) => page.locator(`${strip} [role="tab"]`).evaluateAll((els) => els.map((e) => ({ id: e.dataset.tab, label: e.querySelector(".desk-label").textContent, selected: e.getAttribute("aria-selected"), dot: !!e.querySelector(".desk-dot") })));
