// Browser test: an open page that is no longer the newest (static/next/updated.js).
//   node tests/next_updated.test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextupdated-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "ws://127.0.0.1:9/", WRITER_ASSISTANT_NAME: "Helper" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: "One line.\n" });
  same("the page is not kept by the browser", (await fetch(base + "next")).headers.get("cache-control"), "no-store");
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => { await page.goto(base + "next?doc=Note.md"); await page.waitForFunction(() => window.vesselNext?.documents.path === "Note.md"); await pause(600); };
  await open();
  same("nothing is said on the newest page", await page.isVisible("#updated"), false);

  const newer = (route) => route.fulfill({ json: { build: "something-newer" } });
  await page.route("**/api/build", newer);
  await open();
  same("an old copy says so", await page.textContent("#updated:visible"), "Updated: reload");
  if (await page.locator("#preview").isVisible()) await page.click("#preview-toggle button");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed just before.");
  await page.unroute("**/api/build", newer);
  await Promise.all([page.waitForEvent("load"), page.click("#updated")]);
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Note.md");
  same("what was typed is saved before the page goes", (await send("GET", "api/doc?path=Note.md")).content, "One line.\nTyped just before.");
  await pause(600);
  same("and the new page says nothing", await page.isVisible("#updated"), false);

  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.route(/api\/(doc|yupdate)(\?|$)/, (route) => (route.request().method() === "GET" ? route.continue() : route.abort()));
  await page.keyboard.type(" Not saved.");
  await page.evaluate(() => { document.querySelector("#updated").hidden = false; window.stillHere = true; });
  await page.click("#updated");
  await pause(6500);
  same("it does not reload over text that is not saved", await page.evaluate(() => window.stillHere === true), true);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? JSON.stringify(failures, null, 1) : "all passed");
process.exit(failures.length ? 1 : 0);
