// Browser test: the list of deleted documents (View): found, read, brought back and opened, and it fits a phone.
//   node tests/next_deleted.test.mjs <playwright-core dir> <chromium> [folder for pictures]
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
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "deleted-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_OPENS_IN: "edit" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  browser = await chromium.launch({ executablePath: chromiumPath });
  for (const path of ["keep.md", "notes/plan.md", ...Array.from({ length: 8 }, (_, i) => `many/n${i}.md`)]) {
    await send("PUT", "api/doc", { path, content: `The text of ${path}.` });
    if (path !== "keep.md") await send("POST", "api/delete", { path });
  }
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } });
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "next?doc=keep.md");
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  const show = async () => { await page.click("#view button"); await page.click('#view [value="deleted"]'); await page.waitForSelector(".deleted .one"); };
  const names = () => page.$$eval(".deleted .one b", (all) => all.map((b) => b.textContent));
  await show();
  same("all nine, the latest first", await names(), ["n7", "n6", "n5", "n4", "n3", "n2", "n1", "n0", "plan"]);
  same("it says how long they stay", await page.textContent(".deleted .one small"), "Deleted today, 30 days left");
  await page.fill(".deleted .sought", "notes pl");
  same("found by folder and name", await names(), ["plan"]);
  await page.click(".deleted .one >> text=Read");
  await page.waitForSelector(".deleted pre:not([hidden])");
  same("its text can be read first", await page.textContent(".deleted pre"), "The text of notes/plan.md.");
  if (shots) await page.screenshot({ path: shots + "/deleted.png" });
  await page.click(".deleted .one >> text=Bring back");
  await page.click(".deleted .one >> text=Open");
  await page.waitForFunction(() => window.vesselNext.documents.path === "notes/plan.md");
  same("brought back and opened", (await send("GET", "api/structure")).documents.map((d) => d.path).sort(), ["keep.md", "notes/plan.md"]);
  await page.waitForSelector('ui-tree-item[value="f:notes/plan.md"]', { state: "attached" });
  await show();
  same("and it is off the list, which is whole again", (await names()).length, 8);
  await page.setViewportSize({ width: 390, height: 780 });
  same("on a phone nothing sticks out", await page.$eval(".deleted", (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth; }), true);
  if (shots) await page.screenshot({ path: shots + "/deleted-phone.png" });
  same("no errors", errors, []);
} finally { await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true }); }
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
