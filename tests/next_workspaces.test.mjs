// Browser test: workspaces on the next page (static/next/workspaces.js, workspace-store.js).
//   node tests/next_workspaces.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextws-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const spaces = async () => (await send("GET", "api/workspaces")).workspaces;
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  for (const p of ["Loose.md", "book/One.md", "book/Two.md", "notes/A.md", "notes/deep/B.md", "old/Gone.md"]) await send("PUT", "api/doc", { path: p, content: "# " + p + "\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  const rows = () => page.locator("#tree > ui-tree-item").evaluateAll((els) => els.map((el) => el.getAttribute("value")));
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const pick = async (label) => { await page.click(".ws-pick"); await page.locator("#ws-menu ui-menu-content").getByText(label, { exact: true }).click(); };
  const answer = async (...values) => { await page.waitForSelector("#name .fields input:focus"); for (const [i, v] of values.entries()) await page.locator("#name .fields input").nth(i).fill(v); await page.keyboard.press("Enter"); };

  // a new workspace, and what is in it
  await pick("New workspace…");
  await answer("Book");
  await page.waitForSelector("#ws-choose .choices label");
  await page.locator("#ws-choose label", { hasText: "book /" }).locator("input").check();
  await page.fill("#ws-choose input[type=search]", "deep / B");
  await page.locator("#ws-choose label", { hasText: "notes / deep / B" }).locator("input").check();
  await page.click("#ws-choose ui-dialog-close button");
  await pause(300);
  same("a workspace shows only what is in it, side by side", await rows(), ["d:book", "f:notes/deep/B.md"]);
  same("the picker names it", await page.locator(".ws-name").innerText(), "Book");
  same("and the server has it", (await spaces()).map((w) => [w.name, w.items.map((i) => i.path)]), [["Book", ["book", "notes/deep/B.md"]]]);
  await shot("workspace");

  // new things go into it
  await page.click("#new-doc");
  await answer("Three");
  await page.waitForFunction(() => window.vesselNext.documents.path === "book/Three.md", null, { timeout: 8000 }).catch(() => {});
  same("a new document goes into the workspace's folder", await page.evaluate(() => window.vesselNext.documents.path), "book/Three.md");

  // the row menu: remove, and add
  await page.click('ui-tree-item[value="f:notes/deep/B.md"] ui-tree-item-label', { button: "right" });
  await page.locator('#row-menu ui-menu-item[value="workspace"]', { hasText: "Remove from Book" }).click();
  await pause(400);
  same("a row can be taken out", await rows(), ["d:book"]);
  await pick("Everything");
  await pause(300);
  same("Everything shows it all again", (await rows()).length, 4);
  await page.click('ui-tree-item[value="f:Loose.md"] ui-tree-item-label', { button: "right" });
  await page.locator('#row-menu ui-menu-item[value="workspace"]', { hasText: "Add to workspace…" }).click();
  await page.locator("#ws-add ui-menu-item", { hasText: "Book" }).click();
  await pause(400);
  same("and a row can be added from there", (await spaces())[0].items.map((i) => i.path), ["book", "Loose.md"]);

  // coming back in opens where it was left; the choice and the place survive a reload
  await page.evaluate(() => window.vesselNext.documents.open("notes/A.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "notes/A.md");
  await pick("Book");
  same("coming in opens the document it was on", await page.waitForFunction(() => window.vesselNext.documents.path === "book/Three.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  await page.goto(base + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("a reload keeps the workspace and its document", [await page.locator(".ws-name").innerText(), await page.evaluate(() => window.vesselNext.documents.path)], ["Book", "book/Three.md"]);

  // a link, a rename, a folder that is renamed, and one that is gone
  await pick("Add a link…"); await answer("example.com/x", "Example");
  await pause(300);
  same("a link is shown over the list", await page.locator(".ws-links a").evaluateAll((els) => els.map((a) => [a.textContent, a.href])), [["Example", "https://example.com/x"]]);
  await pick("Rename…"); await answer("Novel");
  await pause(300);
  same("a workspace can be renamed", await page.locator(".ws-name").innerText(), "Novel");
  await page.evaluate(() => window.vesselNext.files.move("d:book", "novel"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "novel/Three.md", null, { timeout: 8000 }).catch(() => {});
  await pause(600);
  same("a renamed folder stays in it, with the open document", [(await rows())[0], await page.evaluate(() => window.vesselNext.documents.path)], ["d:novel", "novel/Three.md"]);
  await send("POST", "api/workspaces/" + (await spaces())[0].id, { add: { kind: "folder", path: "nowhere" } });
  await page.evaluate(() => window.vesselNext.files.sync()); await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector('ui-tree-item[data-missing]', { timeout: 5000 }).catch(() => {});
  same("a folder that is gone says so", await page.locator('ui-tree-item[data-missing] ui-tree-item-label').innerText().then((t) => t.replace(/\s+/g, " ").trim()), "nowhere missing");
  await page.click('ui-tree-item[data-missing] ui-tree-item-label', { button: "right" });
  same("and only offers to be taken out", await page.locator("#row-menu ui-menu-item:visible").allInnerTexts(), ["Remove from Novel"]);
  await page.click('#row-menu ui-menu-item[value="workspace"]');
  await pause(400);
  same("which takes it out", (await spaces())[0].items.some((i) => i.path === "nowhere"), false);

  // deleting the workspace leaves the documents
  await pick("Delete workspace…");
  await page.click('#ws-delete ui-alert-dialog-close[value="confirm"] button');
  await pause(500);
  same("a deleted workspace is gone, and its documents are not", [(await spaces()).length, await page.locator(".ws-name").innerText(), (await send("GET", "api/structure")).documents.length], [0, "Everything", 7]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
