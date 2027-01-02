// Browser test: what the next page's document list and Ctrl K do with a row: Move to (by mouse and by touch), rename that
// keeps a file's kind, F2, titles and recent documents in the palette, and downloads that never replace the page.
//   node tests/next_list.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextlist-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const paths = async () => (await send("GET", "api/structure")).documents.map((d) => d.path).sort();
// Waits for a document to be at `want` and gone from `from`, and answers which of the two the server has.
async function moved(from, want) {
  let listed = [];
  for (const end = Date.now() + 8000; Date.now() < end; await pause(200)) {
    listed = await paths();
    if (listed.includes(want) && !listed.includes(from)) break;
  }
  return listed.filter((p) => p === from || p === want);
}
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  for (const [p, content] of [["Loose.md", "# Loose\n"], ["box/In.md", "in\n"], ["box/deep/Down.md", "down\n"], ["shelf/On.md", "on\n"],
    ["a.py", "print(1)\n"], ["notes.md", "# notes\n"], ["README", "read\n"], ["qx7.md", "```\n# not this\n```\n# Zanzibar <img src=x onerror=window.pwned=1>\n"]]) {
    await send("PUT", "api/doc", { path: p, content });
  }
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  const start = async (options) => {
    const context = await browser.newContext(options), page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next", { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
    return page;
  };
  const page = await start({ viewport: { width: 1280, height: 820 } });
  const row = (value) => page.locator(`ui-tree-item[value="${value}"]`);
  const menu = async (value, entry) => {
    await row(value).locator(":scope > ui-tree-item-label").click({ button: "right" });
    await page.locator(`#row-menu ui-menu-item[value="${entry}"]`).click();
  };
  const choices = async () => { await page.waitForSelector("#move .choices button:focus"); return page.locator("#move .choices button").allInnerTexts(); };
  const answer = async (value) => { await page.waitForSelector("#name .fields input:focus"); await page.fill("#name .fields input", value); await page.keyboard.press("Enter"); };
  const shot = async (name, on = page) => { if (shots) await on.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = async (p) => { await page.evaluate((x) => { window.vesselNext.documents.open(x); }, p); await page.waitForFunction((x) => window.vesselNext.documents.path === x, p); };
  await row("d:box").waitFor();
  await page.evaluate(() => { for (const p of ["box/deep/x", "shelf/x"]) window.vesselNext.files.reveal(p); });

  // ---- Move to ----
  await menu("f:box/In.md", "move");
  same("a document is not offered the folder it is in", await choices(), ["Top level", "box / deep", "shelf"]);
  await shot("move-to");
  await page.keyboard.press("Escape");
  await menu("d:box", "move");
  same("a folder is not offered itself, what is in it, or where it is", await choices(), ["shelf"]);
  await page.locator("#move .row button").click();
  same("Cancel moves nothing", (await paths()).includes("box/In.md"), true);
  await open("box/In.md");
  await menu("f:box/In.md", "move");
  await page.locator("#move .choices button", { hasText: "shelf" }).click();
  same("a document moves to the folder chosen", await moved("box/In.md", "shelf/In.md"), ["shelf/In.md"]);
  same("and the open one is followed", await page.waitForFunction(() => window.vesselNext.documents.path === "shelf/In.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  await menu("d:box/deep", "move");
  await page.locator("#move .choices button", { hasText: "Top level" }).click();
  same("a folder moves to the top level with what is in it", await moved("box/deep/Down.md", "deep/Down.md"), ["deep/Down.md"]);

  // the dialog that was just closed gives the focus back a moment later, to the row it was opened from
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("value"));
  const choose = async (value) => {
    for (let settled = false; !settled;) {
      await row(value).focus();
      await pause(120);
      settled = await focused() === value;
    }
  };

  // ---- a list drawn again, as after a move or a change made elsewhere, leaves the focus where it is ----
  for (const value of ["f:a.py", "d:shelf", "f:shelf/On.md"]) {
    await choose(value);
    await page.evaluate(() => window.vesselNext.files.showDetails(false));      // off already: this only draws the list again
    await pause(300);
    same(`${value} keeps the focus when the list is drawn again`, await focused(), value);
  }

  // ---- a rename keeps the kind of file; F2 is how these are renamed ----
  const rename = async (from, typed, want) => {
    await choose("f:" + from);
    await page.keyboard.press("F2");
    await answer(typed);
    same(`${from} renamed to "${typed}" is ${want}`, await moved(from === want ? "" : from, want), [want]);
    await row("f:" + want).waitFor();
  };
  await rename("a.py", "b", "b.py");
  await rename("b.py", "b.go", "b.go");
  await rename("notes.md", "plan", "plan.md");
  await rename("plan.md", "Mr. Smith v1.2", "Mr. Smith v1.2.md");
  await rename("Mr. Smith v1.2.md", "plan.txt", "plan.txt");
  await rename("README", "NOTES", "NOTES");
  await rename("NOTES", "NOTES.md", "NOTES.md");
  await page.click("#new-doc");
  await answer("Fresh");
  same("a new document with no ending is markdown", await moved("", "Fresh.md"), ["Fresh.md"]);
  await page.waitForFunction(() => window.vesselNext.documents.path === "Fresh.md");      // its editor takes the focus as it opens
  await row("d:shelf").focus();
  await page.keyboard.press("F2");
  await answer("rack");
  same("F2 renames a folder", await moved("shelf/On.md", "rack/On.md"), ["rack/On.md"]);

  // ---- Ctrl K: titles, and what was opened lately ----
  const items = page.locator('#palette [data-slot="command-item"]:visible');
  const labels = async (n) => (await items.allTextContents()).slice(0, n);
  const palette = async () => { await page.keyboard.press("Control+k"); await page.waitForSelector("#palette input:focus"); };
  await open("Loose.md");
  await open("deep/Down.md");
  await palette();
  same("the documents opened last come first", await labels(2), ["Down  ·  deep", "Loose"]);
  await page.fill("#palette input", "zanzib");
  await page.waitForFunction(() => document.querySelector('#palette [data-slot="command-item"]')?.textContent.startsWith("qx7"));
  await shot("palette-title");
  same("a document is found by its first heading, shown as text", [(await labels(1))[0].startsWith("qx7  ·  Zanzibar <img"),
    await page.evaluate(() => !!window.pwned || !!document.querySelector("#palette img"))], [true, false]);
  await page.keyboard.press("Enter");
  same("and opens", await page.waitForFunction(() => window.vesselNext.documents.path === "qx7.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  for (const p of ["b.go", "plan.txt", "NOTES.md", "Fresh.md", "rack/On.md", "rack/In.md", "Loose.md", "deep/Down.md"]) await open(p);
  same("the last eight are kept", await page.evaluate(() => JSON.parse(localStorage.getItem("vwn_recent"))),
    ["deep/Down.md", "Loose.md", "rack/In.md", "rack/On.md", "Fresh.md", "NOTES.md", "plan.txt", "b.go"]);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "deep/Down.md");
  await palette();
  same("and survive a reload", await labels(3), ["Down  ·  deep", "Loose", "In  ·  rack"]);
  const lit = () => page.locator('#palette [data-slot="command-item"][data-highlighted]').allTextContents();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await open("b.go");
  await palette();
  await pause(200);
  same("Enter takes the one at the top, wherever the highlight was last time", await lit(), ["b.go"]);
  await page.keyboard.press("Escape");
  await open("deep/Down.md");

  // ---- downloads ----
  const address = page.url();
  await page.evaluate(() => { window.stillHere = true; });
  await page.evaluate(() => window.vesselNext.files.reveal("rack/x"));
  const view = async () => { await page.click("#view ui-menu-trigger button"); await page.locator('#view ui-menu-item[value="everything"]').click(); };
  const command = async () => { await palette(); await page.fill("#palette input", "Download everything"); await page.keyboard.press("Enter"); };
  const ways = [["a row's", () => menu("f:Loose.md", "download"), "Loose.md"], ["a folder's", () => menu("d:rack", "download"), "rack.zip"],
    ["the page bar's", () => page.click("#download"), "Down.md"], ["the View menu's", view, ".zip"], ["the palette's", command, ".zip"]];
  for (const [whose, run, name] of ways) {
    const got = page.waitForEvent("download", { timeout: 8000 });
    await run();
    same(`${whose} download saves the file`, (await got.then((d) => d.suggestedFilename(), (e) => e.message)).endsWith(name), true);
  }
  let saved = 0;
  page.on("download", () => saved++);
  for (const [status, detail] of [[404, "not found"], [500, null]]) {
    await page.route("**/api/export?*", (route) => route.fulfill({ status, contentType: detail ? "application/json" : "text/plain", body: detail ? JSON.stringify({ detail }) : "boom" }));
    for (const [whose, run] of ways) {
      await page.evaluate(() => { document.querySelector("#toast").hidden = true; });
      await run();
      await page.waitForSelector("#toast:not([hidden])", { timeout: 8000 }).catch(() => {});
      same(`${whose} download that answers ${status} is said, and the page stays`,
        [await page.locator("#toast").innerText(), page.url() === address, await page.evaluate(() => window.stillHere), saved],
        [`Could not download: ${detail ?? "error 500"}`, true, true, 0]);
    }
    await page.unroute("**/api/export?*");
  }

  // ---- by touch: the row's button, the menu and the folder are all taps ----
  const phone = await start({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await phone.locator('.tabbar [data-tab="documents"]').tap();
  await phone.locator('ui-tree-item[value="f:Loose.md"] .more').tap();
  await phone.locator('#row-menu ui-menu-item[value="move"]').tap();
  const rack = phone.locator("#move .choices button", { hasText: "rack" });
  await rack.waitFor();
  same("the folders are big enough to tap", (await rack.boundingBox()).height >= 44, true);
  await shot("move-to-phone", phone);
  await rack.tap();
  same("a document moves by touch", await moved("Loose.md", "rack/Loose.md"), ["rack/Loose.md"]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 2)); process.exit(1); }
