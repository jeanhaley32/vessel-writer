// Browser test: the next page (static/next) opens, edits, moves and deletes documents without losing text, through a
// server restart, a lost connection and a second tab on the current page.
//   node tests/next_page.test.mjs <playwright-core dir> <chromium>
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
const root = fs.mkdtempSync(path.join(tmpdir(), "next-")), base = `http://127.0.0.1:${port}/`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

let server;
async function start() {
  server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], {
    cwd: REPO, stdio: "ignore",
    env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren", LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
  });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) return; } catch {} await pause(250); }
  throw new Error("the server did not start");
}
const stop = () => new Promise((ok) => { server.once("exit", ok); server.kill("SIGKILL"); });

const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p)))?.content;
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };
// Waits for a stored text, and answers with what is there in the end, so a failure shows it.
async function storedAs(p, want, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (await stored(p).catch(() => null) === want) break;
  return stored(p);
}

let browser;
try {
  await start();
  for (const [p, content] of [["One.md", "# One\n"], ["Two.md", "# Two\n"], ["folder/Three.md", "# Three\n"], ["Shared.md", "shared\n"], ["Restart.md", "before\n"], ["Offline.md", "start\n"],
    ["Blank.md", "keep me\n"], ["Gone.md", "gone\n"], ["code/main.go", "package main\n"]]) await send("PUT", "api/doc", { path: p, content });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext);
  const open = async (p) => { await page.evaluate((x) => { window.vesselNext.documents.open(x); }, p); await page.waitForFunction((x) => window.vesselNext.documents.path === x, p, { timeout: 15000 }); };
  const type = async (text, on = page) => { await on.click(".cm-content"); await on.keyboard.press("Control+End"); await on.keyboard.type(text); };
  const text = (on = page) => on.evaluate(() => window.vesselWriter.getContent());

  // typing is stored, and a click on a row opens it
  await page.click('ui-tree-item[value="f:One.md"] .row-name');
  await page.waitForFunction(() => window.vesselNext.documents.path === "One.md");
  await type("typed");
  same("typing is stored", await storedAs("One.md", "# One\ntyped"), "# One\ntyped");

  // a switch right after typing takes the text along
  await type(" and more");
  await open("Two.md");
  same("a quick switch saves first", await storedAs("One.md", "# One\ntyped and more"), "# One\ntyped and more");

  // the current page and this one, on the same document
  const other = await context.newPage();
  await other.goto(base + "?doc=Shared.md", { waitUntil: "load" });
  await other.waitForFunction(() => window.vesselWriter?.currentPath() === "Shared.md");
  await open("Shared.md");
  await type("from next\n");
  await other.waitForFunction(() => window.vesselWriter.getContent() === "shared\nfrom next\n", null, { timeout: 8000 }).catch(() => {});
  same("the current page sees it", await text(other), "shared\nfrom next\n");
  await type("from current\n", other);
  await page.waitForFunction(() => window.vesselWriter.getContent().endsWith("from current\n"), null, { timeout: 8000 }).catch(() => {});
  same("and the other way", await text(), "shared\nfrom next\nfrom current\n");
  same("both are stored once", await storedAs("Shared.md", "shared\nfrom next\nfrom current\n"), "shared\nfrom next\nfrom current\n");
  await other.close();

  // the server goes away in the middle of typing and comes back with a new session
  await open("Restart.md");
  await type("one ");
  await stop();
  await type("two ");
  await start();
  await type("three");
  same("a restart keeps every word once", await storedAs("Restart.md", "before\none two three", 40000), "before\none two three");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Restart.md" && !window.vesselNext.documents.active.over, null, { timeout: 20000 }).catch(() => {});
  await type(" four");
  same("and typing goes on after it", await storedAs("Restart.md", "before\none two three four"), "before\none two three four");

  // no connection: the document stays, says so, and its text arrives when the connection is back
  await open("Offline.md");
  await context.setOffline(true);
  await type("written offline");
  await page.evaluate(() => { window.vesselNext.documents.open("Two.md"); });
  await page.waitForFunction(() => !window.vesselNext.documents.opening, null, { timeout: 15000 });
  same("offline, the document stays open", await page.evaluate(() => window.vesselNext.documents.path), "Offline.md");
  same("with its text", await text(), "start\nwritten offline");
  await type("!");
  await context.setOffline(false);
  same("which arrives when back online", await storedAs("Offline.md", "start\nwritten offline!", 40000), "start\nwritten offline!");

  // an emptied document is not saved over its text
  await open("Blank.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+a"); await page.keyboard.press("Delete");
  await pause(2500);
  same("an emptied document keeps its stored text", await stored("Blank.md"), "keep me\n");
  await page.keyboard.press("Control+z");
  await pause(1800);

  // renaming the open document from its row menu; typing goes to the new name
  await open("One.md");
  await page.click('ui-tree-item[value="f:One.md"] ui-tree-item-label', { button: "right" });
  await page.click('#row-menu ui-menu-item[value="rename"]');
  await page.waitForSelector("#name input:focus");
  await page.keyboard.press("Control+a"); await page.keyboard.type("First"); await page.keyboard.press("Enter");
  same("the page follows a rename", await page.waitForFunction(() => window.vesselNext.documents.path === "First.md", null, { timeout: 10000 }).then(() => true, () => false), true);
  await type("!");
  same("typing goes to the new name", await storedAs("First.md", "# One\ntyped and more!"), "# One\ntyped and more!");
  same("and the old name is gone", await send("GET", "api/doc?path=One.md"), 404);

  // dragging a row into a folder
  await page.dragAndDrop('ui-tree-item[value="f:Two.md"] ui-tree-item-label', 'ui-tree-item[value="d:folder"] > ui-tree-item-label');
  same("a drag moves a document", await storedAs("folder/Two.md", "# Two\n", 6000), "# Two\n");

  // deleting the open document right after typing in it, and taking it back
  await open("Gone.md");
  await type("last words");
  await page.click('ui-tree-item[value="f:Gone.md"] ui-tree-item-label', { button: "right" });
  await page.click('#row-menu ui-menu-item[value="delete"]');
  await page.waitForSelector("#toast button:text-is(\"Undo\")");
  same("a delete takes it off the list", (await send("GET", "api/structure")).documents.some((d) => d.path === "Gone.md"), false);
  await page.click("#toast button:text-is(\"Undo\")");
  same("undo brings back the last words", await storedAs("Gone.md", "gone\nlast words"), "gone\nlast words");

  // a new document, by name
  await page.click("#new-doc");
  await page.waitForSelector("#name input:focus");
  await page.keyboard.type("Fresh"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Fresh.md", null, { timeout: 8000 }).catch(() => {});
  await type("new");
  same("a new document takes text", await storedAs("Fresh.md", "new"), "new");
  await page.click("#new-doc"); await page.waitForSelector("#name input:focus");
  await page.keyboard.type("Fresh"); await page.keyboard.press("Enter"); await pause(800);
  same("a taken name does not replace the document", await stored("Fresh.md"), "new");

  // the palette
  await page.keyboard.press("Control+k");
  await page.waitForSelector("#palette input:focus");
  await page.keyboard.type("three"); await pause(300); await page.keyboard.press("Enter");
  same("the palette opens a document", await page.waitForFunction(() => window.vesselNext.documents.path === "folder/Three.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  await open("code/main.go");
  same("a code file opens as code", await page.locator("#editor.code .cm-lineNumbers").count(), 1);

  // a stream of switches ends on the last one, with nothing lost
  await open("Fresh.md");
  await type("er");
  await page.evaluate(() => { for (const p of ["First.md", "Shared.md", "Restart.md", "folder/Three.md"]) window.vesselNext.documents.open(p); });
  await page.waitForFunction(() => window.vesselNext.documents.path === "folder/Three.md", null, { timeout: 10000 }).catch(() => {});
  same("the last switch wins", await page.evaluate(() => window.vesselNext.documents.path), "folder/Three.md");
  same("one editor is left", await page.locator("#editor .cm-editor").count(), 1);
  same("and the text left behind is stored", await storedAs("Fresh.md", "newer"), "newer");
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server?.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
