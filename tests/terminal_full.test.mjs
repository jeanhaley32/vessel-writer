// Browser test of the docked terminal's enlarge button: the whole window, the same connection, and back. Starts the app from this
// checkout on a free loopback port with a throwaway root and state, as preview_tables.test.mjs does.
//
//   node tests/terminal_full.test.mjs <playwright-core dir> <chromium>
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
  const tmp = mkdtempSync(join(tmpdir(), "vw-term-"));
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
  for (const [name, width, height] of [["laptop", 1440, 900], ["tablet", 1180, 820], ["upright tablet", 820, 1180]]) {
    const p = await session(srv.base, { width, height });
    let loads = 0;
    await p.route("**/term/", (route) => { if (route.request().isNavigationRequest()) loads++; route.fulfill({ contentType: "text/html", body: "<body style='background:#123'><input id=x autofocus>" }); });
    await p.goto(srv.base + "/");
    await p.waitForFunction(() => window.vesselDock);
    await p.evaluate(() => { if (!window.vesselDock.isOn("terminal")) window.vesselDock.toggle("terminal"); });
    await p.waitForSelector("#wren-term-frame"); await p.waitForTimeout(300);
    const box = () => p.evaluate(() => { const r = document.querySelector("#wren-terminal").getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
    const docked = await box();
    truthy(`${name}: opens in the dock on the right`, docked[0] > width / 3 && docked[2] < width * 0.61);
    await p.click("#wren-term-full"); await p.waitForTimeout(200);
    expect(`${name}: enlarged is the whole window`, await box(), [0, 0, width, height]);
    expect(`${name}: nothing draws over it`, await p.evaluate(([w, h]) => [[3, 3], [w - 3, 3], [3, h - 3], [w - 3, h - 3], [w / 2, h / 2]].every(([x, y]) => document.elementFromPoint(x, y)?.closest("#wren-terminal")), [width, height]), true);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name.replace(" ", "-")}-full.png` });
    await p.click("#wren-term-full"); await p.waitForTimeout(200);
    expect(`${name}: the button puts it back`, await box(), docked);
    await p.click("#wren-term-full"); await p.focus("#wren-term-full"); await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    expect(`${name}: so does Escape outside the terminal`, await box(), docked);
    expect(`${name}: one connection throughout`, loads, 1);
    await p.click("#wren-term-full"); await p.reload(); await p.waitForSelector("#wren-term-frame"); await p.waitForTimeout(300);
    expect(`${name}: a reload opens it in the dock`, await box(), docked);
    await p.click("#wren-term-full"); await p.evaluate(() => window.vesselDock.toggle("terminal")); await p.waitForTimeout(200);
    expect(`${name}: closing it leaves the page`, await p.evaluate(() => document.body.classList.contains("term-full")), false);
    expect(`${name}: no page errors`, p.errors, []);
    await p.context().close();
  }
} catch (e) { failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" }); }
finally { srv.stop(); await browser.close(); }
console.log(JSON.stringify({ failures }, null, 2));
process.exit(failures.length ? 1 : 0);
