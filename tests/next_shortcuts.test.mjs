// Browser test: a document shown in a second folder from the list's menu, opened from there, and taken out again.
//   node tests/next_shortcuts.test.mjs <playwright-core dir> <chromium> [folder for pictures]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "shortcut-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_OPENS_IN: "edit" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  browser = await chromium.launch({ executablePath: chromiumPath });
  await send("PUT", "api/doc", { path: "work/plan.md", content: "The plan." });
  await send("PUT", "api/doc", { path: "home/list.md", content: "A list." });
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } });
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "next?doc=home/list.md");
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  const row = (value) => page.locator(`ui-tree-item[value="${value}"]`), here = "s:home//work/plan.md";
  const shown = async () => (await send("GET", "api/structure")).shortcuts.map((s) => `${s.path} in ${s.folder}`);
  const pick = async (value, entry) => { await row(value).locator("> ui-tree-item-label").click({ button: "right" }); await page.click(`#row-menu [value="${entry}"]`); };
  await page.evaluate(() => { for (const f of ["work", "home"]) document.querySelector("#tree").api.expand("d:" + f); });
  await row("f:work/plan.md").waitFor();
  await pick("f:work/plan.md", "also");
  await page.click('#move >> text=home');
  const go = page.locator("#move button", { hasText: /Show|Move|OK|Choose/ }); if (await go.count() && await go.first().isVisible()) await go.first().click();
  await row(here).waitFor();
  same("it shows in the second folder", await shown(), ["work/plan.md in home"]);
  if (shots) await page.screenshot({ path: shots + "/shortcut.png" });
  await row(here).locator("> ui-tree-item-label").click();
  await page.waitForFunction(() => window.vesselNext.documents.path === "work/plan.md");
  same("a click there opens the one document", await page.evaluate(() => window.vesselNext.documents.active.content), "The plan.");
  await row(here).locator("> ui-tree-item-label").click({ button: "right" });
  same("its menu has nothing that would touch the document", await page.$$eval("#row-menu ui-menu-item:not([hidden])", (all) => all.map((el) => el.getAttribute("value")).filter((v) => ["rename", "move", "also", "delete", "unshow", "original", "open"].includes(v))), ["open", "original", "unshow"]);
  await page.click('#row-menu [value="original"]');
  await page.waitForFunction(() => document.activeElement?.getAttribute("value") === "f:work/plan.md");
  await pick(here, "unshow");
  await row(here).waitFor({ state: "detached" });
  same("taken out of there, the document stays", [await shown(), (await send("GET", "api/doc?path=work/plan.md")).content], [[], "The plan."]);
  await page.click("text=Undo");
  await row(here).waitFor();
  await pick("d:home", "delete");
  await row("d:home").waitFor({ state: "detached" });
  same("its folder deleted, the document stays", (await send("GET", "api/structure")).documents.map((d) => d.path), ["work/plan.md"]);
  await page.click("text=Undo");
  await row(here).waitFor();
  same("and Undo brings all of it back", [await shown(), (await send("GET", "api/structure")).documents.length], [["work/plan.md in home"], 2]);
  same("no errors", errors, []);
} finally { await browser?.close(); server.kill(); fs.rmSync(root, { recursive: true, force: true }); }
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
