// Browser test: the earlier page (static/app.js) neither brings back a document that was deleted elsewhere, nor empties one by
// making a new one of its name.
//   node tests/classic_loss.test.mjs <playwright-core dir> <chromium>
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
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "repro-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_OPENS_IN: "edit" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const failures = [];
const same = (what, got, want) => { const ok = got === want; console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  browser = await chromium.launch({ executablePath: chromiumPath });
  const text = "# Note\n\nThe first line.\n";
  await send("PUT", "api/doc", { path: "Watched.md", content: text });
  await send("PUT", "api/doc", { path: "There.md", content: "words\n" });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(base + "classic?doc=Watched.md");
  await page.waitForFunction(() => window.vesselWriter?.currentPath() === "Watched.md");
  await page.waitForSelector(".cm-content");
  await send("PUT", "api/doc", { path: "Watched.md", content: text + "Written elsewhere.\n", external: true });      // the tab has it, and has not saved it itself
  await page.waitForFunction(() => window.vesselWriter.getContent().includes("elsewhere"));
  await send("POST", "api/delete", { path: "Watched.md" });
  await pause(5000);
  same("a document deleted elsewhere stays deleted", await send("GET", "api/doc?live=1&path=Watched.md"), 410);
  same("and is closed here", await page.evaluate(() => window.vesselWriter.currentPath() ?? null), null);
  const said = await page.evaluate(async () => { await window.vesselWriter.createFile("There.md"); return document.body.innerText.includes("already a document with that name"); });
  same("a new document of a name that is taken says so", said, true);
  same("and the one that has it keeps its text", (await send("GET", "api/doc?path=There.md")).content, "words\n");
} finally { await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true }); }
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
