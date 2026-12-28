// Browser test: the next page's View menu (static/next/view.js, focus.js).
//   node tests/next_view.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextview-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Page.md", content: "First paragraph,\nstill the first.\n\nSecond paragraph.\n\nThird.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  const visible = (selector) => page.locator(selector).isVisible();
  const choose = async (value) => { await page.click("#view button"); await page.click(`#view [value="${value}"]`); if (value === "list") await page.keyboard.press("Escape"); await pause(250); };      // a tick leaves the menu open

  // the list
  await choose("list");
  same("the list can be hidden from the menu", await visible("#tree"), false);
  await page.keyboard.press("Control+\\"); await pause(250);
  same("and brought back with Ctrl \\", await visible("#tree"), true);

  // folded into the side: out when the mouse reaches the left edge, back when it leaves, and it still works out there
  await page.click("#view button"); await page.click('#view [value="slide"]'); await page.keyboard.press("Escape"); await pause(400);
  const drawerOut = () => page.evaluate(() => getComputedStyle(document.querySelector("#drawer")).visibility === "visible");
  const editorLeft = () => page.evaluate(() => Math.round(document.querySelector("main").getBoundingClientRect().left));
  same("folded, the list is away and the page has its room", [await drawerOut(), await editorLeft()], [false, 0]);
  await page.mouse.move(400, 300); await page.mouse.move(3, 300); await pause(350);
  same("the mouse at the left edge brings it out", await drawerOut(), true);
  await page.click('#drawer ui-tree-item[value="f:Page.md"] ui-tree-item-label', { button: "right" });
  await pause(250); await page.mouse.move(800, 300); await pause(700);
  same("it stays out while its menu is open", [await drawerOut(), await page.locator('#row-menu ui-menu-item[value="rename"]').isVisible()], [true, true]);
  await page.keyboard.press("Escape"); await pause(200);
  await page.mouse.move(820, 320); await pause(700);
  same("and goes back when the mouse has left", await drawerOut(), false);
  await page.click("#list-edge"); await pause(300);
  same("its tab brings it out too", await drawerOut(), true);
  // folded, it has a width of its own, set by dragging its inner edge
  const drawerWidth = () => page.evaluate(() => Math.round(document.querySelector("#drawer").getBoundingClientRect().width));
  same("folded, the list starts at its usual width", await drawerWidth(), 300);
  const grip = await page.locator("#drawer .drawer-grip").boundingBox();
  await page.mouse.move(grip.x + 3, 400); await page.mouse.down(); await page.mouse.move(460, 400, { steps: 4 }); await pause(600);
  same("dragging its edge widens it, and it stays out meanwhile", [await drawerWidth(), await drawerOut()], [460, true]);
  await page.mouse.up();
  await page.mouse.move(40, 400); await page.mouse.down(); await page.mouse.up();
  await page.focus("#drawer .drawer-grip"); await page.keyboard.press("ArrowLeft");
  same("an arrow key narrows it a step", await drawerWidth(), 436);
  await page.click('#drawer ui-tree-item[value="f:Page.md"] ui-tree-item-label'); await pause(300);
  await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  same("folding is kept through a reload", [await page.evaluate(() => document.body.classList.contains("slide")), await page.locator("#drawer ui-tree-item").count() > 0], [true, true]);
  await page.click("#list-edge"); await pause(300);
  same("and so is its width, until a double click puts the usual one back", await drawerWidth(), 436);
  await page.dblclick("#drawer .drawer-grip"); await pause(100);
  same("the usual width again", [await drawerWidth(), await page.evaluate(() => localStorage.getItem("vw_docs_auto_w"))], [300, null]);
  await page.mouse.move(700, 400); await pause(600);
  await page.click("#view button"); await page.click('#view [value="slide"]'); await page.keyboard.press("Escape"); await pause(400);
  same("unfolded, the list is back in its place", [await visible("#docs-pane #tree"), await editorLeft() > 100], [true, true]);

  // only the page
  await page.click(".cm-content");
  await page.keyboard.press("Control+Alt+f"); await pause(250);
  same("only the page: the bars and the list go", [await visible(".top"), await visible("#tree"), await visible(".status"), await visible(".cm-content")], [false, false, false, true]);
  same("and the page has the whole window", await page.evaluate(() => { const m = document.querySelector("main").getBoundingClientRect(); return [m.width >= innerWidth - 2, m.height >= innerHeight - 2]; }), [true, true]);
  await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  same("it is kept through a reload", await visible(".top"), false);
  same("with a button that says how to get out", await visible("#leave-full"), true);
  await page.click("#leave-full"); await pause(250);
  same("which leaves it", await visible(".top"), true);
  await page.keyboard.press("Control+Alt+f"); await pause(250);
  await page.keyboard.press("Escape"); await pause(250);
  same("Esc leaves it", [await visible(".top"), await visible("#tree")], [true, true]);

  // focus
  await page.locator(".cm-line", { hasText: "still the first" }).click();
  await page.keyboard.press("Control+Shift+f"); await pause(250);
  const lit = () => page.locator(".cm-content > .cm-line").evaluateAll((lines) => lines.map((l) => [l.textContent, getComputedStyle(l).opacity === "1"]).filter(([text]) => text));
  same("Focus keeps the paragraph in hand at full strength", await lit(), [["First paragraph,", true], ["still the first.", true], ["Second paragraph.", false], ["Third.", false]]);
  await page.locator(".cm-line", { hasText: "Second paragraph" }).click(); await pause(150);
  same("and follows the caret", (await lit()).map(([, on]) => on), [false, false, true, false]);
  if (shots) await page.screenshot({ path: path.join(shots, "focus.png") });
  await page.keyboard.press("Control+Shift+f"); await pause(250);
  same("off again, everything is at full strength", (await lit()).every(([, on]) => on), true);

  // shortcuts, download, features
  await choose("keys");
  same("the shortcuts are listed, without the chat's where there is none", [await visible("#keys dl"), await page.locator("#keys dt", { hasText: "Chat" }).count()], [true, 0]);
  await page.click("#keys ui-dialog-close button");
  const [download] = await Promise.all([page.waitForEvent("download"), choose("everything")]);
  same("everything downloads as a zip", download.suggestedFilename().endsWith(".zip"), true);
  const before = await send("GET", "api/features");
  await page.click("#view button"); await page.click('#view [value="features"]');
  await page.waitForSelector("#features .list label");
  same("each feature has a switch", await page.locator("#features ui-switch").count(), before.features.length + 1);
  const first = before.features[0];
  await page.click(`#features [data-feature="${first.id}"]`);
  await Promise.all([page.waitForNavigation({ waitUntil: "load" }), page.click("#features [type=submit]")]);
  same("a switch is saved by the server, and the page loads again", (await send("GET", "api/features")).features[0].on, !first.on);
  await page.waitForFunction(() => window.vesselNext);
  await page.click("#save-now");
  // Tools: what the server lists, Lessons among it
  await page.click("#tools-btn");
  await page.waitForSelector("#tools .grid a");
  const lessonsOn = (await send("GET", "api/features")).features.some((f) => f.id === "lessons" && f.on);
  const toolNames = await page.locator("#tools .grid a b").allInnerTexts();
  same("Tools lists what is hosted here, and Lessons while that is on", [toolNames.includes("Writer"), toolNames.includes("Lessons")], [true, lessonsOn]);
  console.log("   (lessons on in this run: " + lessonsOn + ")");
  same("and nothing in the list can run", await page.locator('#tools .grid a[href^="javascript"]').count(), 0);
  await page.click("#tools ui-dialog-close button");

  // the list's own text size, from Appearance
  const listSize = () => page.locator("#tree ui-tree-item-label").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const sizeBefore = await listSize();
  await page.click("#appearance button"); await page.click('#appearance [value="list-larger"]'); await page.keyboard.press("Escape"); await pause(200);
  same("the list's text can be made larger, and it is kept", [await listSize() > sizeBefore, await page.evaluate(() => localStorage.getItem("vw_docs_fs"))], [true, "115"]);

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
