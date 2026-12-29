// Browser test of the Wren Chat view's width switch (Column, Wide, Full, remembered). Starts the app from this
// checkout on a free loopback port with a throwaway root and state, as preview_tables.test.mjs does.
//
//   node tests/chat_width.test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const UVICORN = process.env.UVICORN || join(REPO, ".venv/bin/uvicorn");

const failures = [];
const expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); };
const near = (what, got, want, tol = 3) => { if (!(Math.abs(got - want) <= tol)) failures.push({ what, got, want: `${want} +-${tol}` }); };

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});


async function startServer(ui) {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), "vw-tables-"));
  const root = join(tmp, "root"), state = join(tmp, "state");
  mkdirSync(root); mkdirSync(state);
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", WRITER_RELAY_CHAT: "/relaychat", WRITER_OWNER_NAME: "Jean", WRITER_ASSISTANT_NAME: "Rodin", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9",
  };
  if (ui === "wren") env.WRITER_UI = "wren";
  const child = spawn(UVICORN, ["app:app", "--app-dir", join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
    { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { try { process.kill(child.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(child.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); rmSync(tmp, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/")).ok) return { base, stop, log: () => log }; } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });

async function session(base, { width = 1400, height = 900, init, colorScheme } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.base = base;
  return page;
}

const srv = await startServer("wren");
try {
  const p = await session(srv.base, { width: 1800 });
  await p.goto(srv.base + "/");
  await p.waitForSelector(".wren-expand", { state: "attached", timeout: 15000 });
  const read = () => p.evaluate(() => { const b = document.querySelector(".wren-chat-width");
    return { label: b.textContent, shown: getComputedStyle(b).display, w: Math.round(document.querySelector("#chat-panel .chat-body").getBoundingClientRect().width), area: Math.round(document.querySelector(".right").getBoundingClientRect().width) }; });
  expect("the width switch is hidden outside the Chat view", await p.evaluate(() => getComputedStyle(document.querySelector(".wren-chat-width")).display), "none");
  await p.evaluate(() => document.querySelector(".wren-expand").click()); await p.waitForTimeout(300);
  let r = await read(); expect("Column is the default", [r.label, r.shown], ["Column", "flex"]); near("Column is 720px", r.w, 720, 1);
  await p.click(".wren-chat-width"); r = await read(); expect("then Wide", r.label, "Wide"); near("Wide is 1100px", r.w, 1100, 1);
  await p.click(".wren-chat-width"); r = await read(); expect("then Full", r.label, "Full"); near("Full is the whole area", r.w, r.area, 1);
  await p.reload(); await p.waitForSelector(".wren-chat-width", { state: "attached" });
  await p.evaluate(() => { if (!document.body.classList.contains("mode-chat")) document.querySelector(".wren-expand").click(); }); await p.waitForTimeout(300);
  r = await read(); expect("the choice survives a reload", r.label, "Full");
  expect("no page errors", p.errors, []);
} catch (e) { failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" }); }
finally { srv.stop(); await browser.close(); }
console.log(JSON.stringify({ failures }, null, 2));
process.exit(failures.length ? 1 : 0);
