// Browser test: a document opens in the rendered view, and the place to add from keeps out of the way of reading.
//   node tests/next_opens.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextopens-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "", WRITER_OPENS_IN: "" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const put = (p, content, more) => fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, content, ...more }) });
  await put("One.md", "# One\n\nFirst paragraph.\n\nSecond paragraph.\n"); await put("Two.md", "# Two\n\nText.\n"); await put("tool.py", "x = 1\n"); await put("Empty.md", "");
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } }), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=One.md", { waitUntil: "load" });
  const at = async (p) => { await page.waitForFunction((x) => window.vesselNext?.documents.path === x, p); await pause(300); return page.locator("#preview").isVisible(); };
  const go = async (p) => { await page.evaluate((x) => { window.vesselNext.documents.open(x); }, p); return at(p); };
  same("a document opens in the rendered view", await at("One.md"), true);
  await page.click("#preview-toggle button"); await pause(200);
  await put("One.md", "# One\n\nFirst paragraph.\n\nSecond paragraph.\n\nFrom elsewhere.\n", { external: true }); await pause(600);
  same("and does not go back to it while being written, whatever arrives", await page.locator("#preview").isVisible(), false);
  same("another one opens in it again", await go("Two.md"), true);
  same("code opens in the editor", await go("tool.py"), false);
  same("an empty one opens in the editor", await go("Empty.md"), false);

  await go("One.md");
  let block = null;      // drawn once the document is in, and again when its marks arrive: measured when it stands still
  for (let last = "", i = 0; i < 40; i++) {
    block = await page.locator("#preview > p[data-from]", { hasText: "First paragraph" }).first().boundingBox({ timeout: 8000 }).catch(() => null);
    const now = JSON.stringify(block);
    if (block && now === last) break;
    last = now; await pause(150);
  }
  const y = block.y + block.height / 2;
  const offered = () => page.locator("#preview > .note-gap").evaluateAll((all) => all.filter((g) => getComputedStyle(g).visibility === "visible").length);
  await page.mouse.move(block.x + block.width * 0.6, y); await pause(900);
  same("reading, with the pointer over the text, offers nothing", await offered(), 0);
  await page.mouse.move(block.x + 20, y); await pause(300);
  same("at the left of the text the place to add is offered", await offered(), 1);
  await page.mouse.move(block.x + block.width * 0.6, y); await pause(1000);
  same("and goes when the pointer leaves the left", await offered(), 0);
  same("no page errors", errors, []);
} catch (e) { failures.push({ what: "test run", got: String(e.stack || e) }); } finally {
  await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.log(JSON.stringify(failures, null, 1)); process.exit(1); }
