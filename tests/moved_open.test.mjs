// Browser test: a document moved from outside while a tab has it open takes the tab, and its typing, along.
//   node tests/moved_open.test.mjs <playwright-core dir> <chromium>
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
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "moved-")), base = `http://127.0.0.1:${port}/`;
const app = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren", LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
});
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const failures = [];
const same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await new Promise((ok) => setTimeout(ok, 250)); }
  await send("PUT", "api/doc", { path: "notes/one.md", content: "first\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage();
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselWriter);
  await page.evaluate(() => window.vesselWriter.openDoc("notes/one.md"));
  await page.waitForFunction(() => window.vesselWriter.currentPath() === "notes/one.md");
  for (const [kind, from, to, doc] of [["document", "notes/one.md", "notes/two.md", "notes/two.md"], ["folder", "notes", "archive", "archive/two.md"]]) {
    await page.click(".cm-content");
    await page.keyboard.press("Control+End");
    await page.keyboard.type(`typed before the ${kind} moved `);
    same(`${kind}: moved`, (await send("POST", "api/move", { old: from, new: to, kind })).path, to);
    await page.waitForFunction((p) => window.vesselWriter.currentPath() === p, doc, { timeout: 8000 }).catch(() => {});
    same(`${kind}: the tab follows`, await page.evaluate(() => window.vesselWriter.currentPath()), doc);
    await page.waitForTimeout(1500);
    await page.click(".cm-content");
    await page.keyboard.press("Control+End");
    await page.keyboard.type("and after\n");
    await page.waitForTimeout(2500);
    const text = (await send("GET", "api/doc?collab=1&path=" + doc)).content;
    same(`${kind}: typing is kept once`, [text.split(`before the ${kind} moved`).length, text.includes("and after")], [2, true]);
    same(`${kind}: nothing is left at the old path`, (await send("GET", "api/structure?all=1")).documents.map((d) => d.path), [doc]);
  }
} catch (e) { failures.push({ what: "ran to the end", got: String(e) }); }
finally { await browser?.close(); app.kill(); }
if (failures.length) { console.log(JSON.stringify(failures, null, 1)); process.exit(1); }
console.log("ok");
