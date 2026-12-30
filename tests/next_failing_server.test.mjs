// Browser test: what is typed while the server fails is stored once, not twice, when it is well again. A 500 is waited out; a 400
// ends the tab's session and hands the text over (backend/textdiff.py), into a server session that never ended.
//   node tests/next_failing_server.test.mjs <playwright-core dir> <chromium>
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
  for (const [how, status] of [["waited out", 500], ["handed over", 400], ["left meanwhile", 500]]) {
    const name = `${how}.md`, other = `${how} other.md`, before = "# Note\n\nThe first line.\n";
    await send("PUT", "api/doc", { path: name, content: before });
    await send("PUT", "api/doc", { path: other, content: "other\n" });
    const page = await browser.newPage({ viewport: { width: 1600, height: 950 } }), stored = async () => (await send("GET", "api/doc?path=" + encodeURIComponent(name))).content;
    const holds = async (want) => { for (let i = 0; i < 200 && await stored() !== want; i++) await pause(100); return stored(); };
    await page.goto(base + "next?doc=" + encodeURIComponent(name));
    await page.waitForFunction(() => window.vesselNext?.documents.path);
    await page.click(".cm-content"); await page.keyboard.press("Control+End");
    await page.keyboard.type("Typed and stored.");
    same(`${how}: stored while all is well`, await holds(before + "Typed and stored."), before + "Typed and stored.");
    await pause(1500);
    const refused = (route) => (route.request().method() === "GET" ? route.continue() : route.fulfill({ status, body: "no" }));
    await page.route(/api\/(doc|yupdate)(\?|$)/, refused);
    await page.keyboard.type(" Held.");
    if (how === "left meanwhile") await page.click(`ui-tree-item[value="f:${other}"] ui-tree-item-label`);
    await pause(1500);
    await page.unroute(/api\/(doc|yupdate)(\?|$)/, refused);
    const want = before + "Typed and stored. Held.";
    same(`${how}: what was typed meanwhile is stored, once`, await holds(want), want);
    await pause(1500);
    same(`${how}: and stays so`, await stored(), want);
    await page.close();
  }
} finally { await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true }); }
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
