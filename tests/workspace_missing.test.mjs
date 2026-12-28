// Browser test: a folder that went away with its last document is marked missing in a workspace and can be taken out;
// deleting a folder takes it out of the workspace, and Undo puts it back.
//   node tests/workspace_missing.test.mjs <playwright-core dir> <chromium>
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
const root = fs.mkdtempSync(path.join(tmpdir(), "wsgone-")), base = `http://127.0.0.1:${port}/`;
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
  for (const p of ["alpha/a.md", "beta/b.md", "other/o.md"]) await send("PUT", "api/doc", { path: p, content: "x\n" });
  const w = await send("POST", "api/workspaces", { name: "Work", items: ["alpha", "beta"].map((p) => ({ kind: "folder", path: p })) });
  const held = async () => (await send("GET", "api/workspaces")).workspaces[0].items.map((i) => i.path);
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on("pageerror", (e) => failures.push({ what: "page error", got: e.message }));
  await page.addInitScript((id) => localStorage.setItem("vw_ws", id), w.id);
  await page.goto(base, { waitUntil: "load" });
  const row = (p) => page.locator(`#tree .node.folder[data-path="${p}"]`);
  const menu = async (p) => { await row(p).hover(); await row(p).locator(".more").click(); return page.locator("#m-row button").allTextContents(); };
  await row("alpha").waitFor({ timeout: 10000 });
  same("both are there", [await row("alpha").count(), await row("beta").count(), await page.locator(".node.missing").count()], [1, 1, 0]);

  await send("POST", "api/move", { old: "alpha/a.md", new: "other/a.md" });
  await page.locator('.node.missing[data-path="alpha"]').waitFor({ timeout: 15000 });
  same("only the way out is offered", await menu("alpha"), ["Remove from Work"]);
  await page.locator("#m-row button").click();
  await row("alpha").waitFor({ state: "detached", timeout: 5000 });
  same("it left the workspace", await held(), ["beta"]);

  await menu("beta");
  await page.locator("#m-row button", { hasText: "Delete" }).click();
  await row("beta").waitFor({ state: "detached", timeout: 5000 });
  same("a deleted folder leaves", await held(), []);
  await page.locator("#toast button", { hasText: "Undo" }).click();
  await row("beta").waitFor({ timeout: 8000 });
  await page.waitForTimeout(600);
  same("Undo puts it back", [await held(), await page.locator(".node.missing").count()], [["beta"], 0]);

  await send("POST", "api/move", { old: "beta", new: "gamma" });
  await row("gamma").waitFor({ timeout: 15000 });
  same("a folder renamed elsewhere is followed", [await held(), await page.locator(".node.missing").count()], [["gamma"], 0]);
} catch (e) { failures.push({ what: "ran to the end", got: String(e) }); }
finally { await browser?.close(); app.kill(); }
if (failures.length) { console.log(JSON.stringify(failures, null, 1)); process.exit(1); }
console.log("ok");
