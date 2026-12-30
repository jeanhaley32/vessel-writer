// Browser test: the next page's width ruler (static/next/ruler.js) and the list's details (files.js).
//   node tests/next_ruler.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextruler-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Page.md", content: "A paragraph long enough to fill the column from one side to the other, whatever it is set to. ".repeat(3) + "\n" });
  await send("POST", "api/mkdir", { path: "Notes" });
  await send("PUT", "api/doc", { path: "Notes/A document with quite a long name that the list cannot hold.md", content: "one two three four five" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1800, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const opened = () => page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md" && document.querySelector(".cm-line"));
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await opened();
  const reload = async () => { await page.reload({ waitUntil: "load" }); await opened(); await pause(300); };
  // what is kept; of a width, the open document's own
  const kept = (key) => page.evaluate((k) => {
    const own = JSON.parse(localStorage.getItem("vw_widths") || "{}")[window.vesselNext.documents.path];
    return k === "vw_measure" && own ? own.measure ?? null : k === "vw_width" && own ? own.width : localStorage.getItem(k);
  }, key);
  const shown = () => page.locator("#measure-ruler").isVisible();
  const near = (a, b) => Math.abs(a - b) <= 3;

  // the text column: a line of the editor, or a paragraph of Preview
  const column = (selector) => page.locator(selector).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, width: r.width, right: r.right }; });
  const editorColumn = () => column(".cm-content .cm-line"), previewColumn = () => column("#preview p");
  const appearance = async (...values) => {
    await page.click("#appearance button");
    for (const value of values) await page.click(`#appearance [value="${value}"]`);
    await pause(200);
  };
  const byHand = () => appearance("by-hand");
  const faint = () => page.locator(".measure-tick").nth(1).evaluate((el) => Number(getComputedStyle(el).opacity) < 0.5);
  const widthChoice = async (value) => {
    await page.click("#appearance button");
    await page.locator("#appearance ui-menu-sub-trigger", { hasText: "Width" }).click();
    await page.click(`#appearance ui-menu-radio-item[value="${value}"]`);
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await pause(200);
  };
  const choiceTicked = () => page.locator('#appearance ui-menu-radio-group[data-kind="width"] ui-menu-radio-item[aria-checked="true"], '
    + '#appearance ui-menu-radio-group[data-kind="width"] ui-menu-radio-item [aria-checked="true"]').evaluateAll((els) => els.map((el) => el.closest("ui-menu-radio-item").getAttribute("value")));
  const ticks = () => page.locator(".measure-tick").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; }));
  // drags the right-hand tick, both alike, until it is `half` from the middle of the column
  const drag = async (half, col = editorColumn) => {
    const at = await col(), tick = await page.locator(".measure-tick").nth(1).boundingBox(), y = tick.y + tick.height / 2;
    await page.mouse.move(tick.x + tick.width / 2, y); await page.keyboard.down("Shift"); await page.mouse.down();
    await page.mouse.move(at.left + at.width / 2 + half, y, { steps: 5 }); await page.mouse.up(); await page.keyboard.up("Shift"); await pause(200);
  };

  await page.mouse.move(5, 500); await pause(400);
  same("the ruler is there without being asked for, and faint", [await shown(), await faint()], [true, true]);
  const usual = (await editorColumn()).width;
  let at = await editorColumn(), [a, b] = await ticks();
  same("its ticks stand at the two edges of the text", [near(a, at.left), near(b, at.right)], [true, true]);
  const tickBox = await page.locator(".measure-tick").nth(1).boundingBox();
  await page.mouse.move(tickBox.x + tickBox.width / 2, tickBox.y + tickBox.height / 2); await pause(450);
  same("plain under the pointer", await faint(), false);
  await page.mouse.move(5, 500); await pause(400);
  await byHand();
  await pause(300);
  same("Appearance points the ticks out", await faint(), false);
  await pause(1800);
  same("for a moment", await faint(), true);
  if (shots) await page.screenshot({ path: path.join(shots, "ruler.png") });
  await drag(220);
  same("dragging a tick sets the editor's column", near((await editorColumn()).width, 440), true);
  same("kept, for this document", [near(Number(await kept("vw_measure")), 440), await kept("vw_width")], [true, "centered"]);
  await page.keyboard.press("Escape"); await page.click(".cm-content"); await pause(150);
  same("neither Escape nor a click elsewhere puts it away", await shown(), true);
  await page.keyboard.press("Control+Alt+f"); await pause(250);
  same("only the page has none", await shown(), false);
  await page.keyboard.press("Escape"); await pause(250);
  same("and it is back with the rest", await shown(), true);
  await page.setViewportSize({ width: 620, height: 900 }); await pause(300);
  same("none at 640 px and below", await shown(), false);
  await page.setViewportSize({ width: 1800, height: 900 }); await pause(300);
  same("back on a wide window", await shown(), true);
  const part = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await part.goto(base + "next?part=documents", { waitUntil: "load" });
  await part.waitForSelector("body.part #tree");
  same("none in a part's own window", await part.locator("#measure-ruler").isVisible(), false);
  await part.close();

  await reload();
  same("the width is kept through a reload", near((await editorColumn()).width, 440), true);

  // Preview
  await page.click("#preview-toggle button"); await page.waitForSelector("#preview p"); await pause(200);
  same("Preview has the same width", near((await previewColumn()).width, 440), true);
  at = await previewColumn(); [a, b] = await ticks();
  same("the ticks stand at the edges there too", [near(a, at.left), near(b, at.right)], [true, true]);
  await drag(300, previewColumn);
  same("and dragging sets Preview's column", near((await previewColumn()).width, 600), true);

  // with the Width choice
  await drag(2000, previewColumn);
  const wide = (await previewColumn()).width;
  same("dragged to the edge it is full width", [await kept("vw_width"), wide > 900], ["full", true]);
  await page.click("#appearance button");
  same("which the Appearance menu ticks", await choiceTicked(), ["full"]);
  await page.keyboard.press("Escape"); await pause(150);
  await widthChoice("centered");
  same("Centred column brings back the width set by hand", near((await previewColumn()).width, 600), true);
  await page.click("#appearance button");
  same("and is ticked", await choiceTicked(), ["centered"]);
  await page.keyboard.press("Escape"); await pause(150);
  await widthChoice("full");
  const pane = await page.locator("#preview").boundingBox();
  [a, b] = await ticks();
  same("with Full width chosen the ticks are out at the page's edges", b - a > pane.width - 80, true);

  await page.locator(".measure-tick").nth(1).dblclick(); await pause(200);
  same("a double click goes back to the usual width", [await kept("vw_measure"), await kept("vw_width"), near((await previewColumn()).width, usual)], [null, "centered", true]);
  await page.click("#preview-toggle button"); await pause(300);
  same("in the editor too", near((await editorColumn()).width, usual), true);

  // one side by itself
  const one = async (n, x) => {      // the tick `n` to `x` from the page's own left (or, below zero, right) edge
    const box = await page.locator(".cm-scroller").evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, width: el.clientWidth }; });
    const tick = await page.locator(".measure-tick").nth(n).boundingBox(), y = tick.y + tick.height / 2;
    await page.mouse.move(tick.x + tick.width / 2, y); await page.mouse.down();
    await page.mouse.move(box.left + (x < 0 ? box.width + x : x), y, { steps: 5 }); await page.mouse.up(); await pause(200);
    return box;
  };
  await widthChoice("full");
  const before = await editorColumn(), box = await one(1, -500);
  let now = await editorColumn();
  same("from full width the right side comes in by itself", [near(now.left, before.left), near(now.right, box.left + box.width - 500), await kept("vw_width")], [true, true, "sides"]);
  [a, b] = await ticks();
  same("with the ticks at the text's two ends", [near(a, now.left), near(b, now.right)], [true, true]);
  if (shots) await page.screenshot({ path: path.join(shots, "sides.png") });
  await page.click("#preview-toggle button"); await page.waitForSelector("#preview p"); await pause(200);
  const drawn = await previewColumn();
  same("Preview has the same two sides", [Math.abs(drawn.left - now.left) <= 6, Math.abs(drawn.right - now.right) <= 12], [true, true]);
  await page.click("#preview-toggle button"); await pause(300);
  await one(0, 200);
  now = await editorColumn();
  same("then the left, with the right where it was", [near(now.left, box.left + 200), near(now.right, box.left + box.width - 500)], [true, true]);
  await page.click("#appearance button");
  same("the Appearance menu has it as a choice", await choiceTicked(), ["sides"]);
  await page.keyboard.press("Escape"); await pause(150);
  await one(0, box.width - 60);
  same("a side stops where the text would be too narrow to read", near((await editorColumn()).width, 320), true);
  await one(0, 0); await one(1, -1);
  same("both out at the edges are full width", await kept("vw_width"), "full");
  await widthChoice("centered");
  await one(1, -300);
  now = await editorColumn();
  same("from the centred column one side moves and the other stays", [near(now.right, box.left + box.width - 300), near(now.left, box.left + (box.width - usual) / 2)], [true, true]);
  await page.locator(".measure-tick").nth(1).dblclick(); await pause(200);
  same("and a double click centres it again", near((await editorColumn()).width, usual), true);

  // details in the list
  const details = () => page.locator("#tree .row-details").allInnerTexts();
  const choose = async () => { await page.click("#view button"); await page.click('#view [value="details"]'); await page.keyboard.press("Escape"); await pause(200); };
  const folder = '#tree ui-tree-item[value="d:Notes"]', long = `${folder} ui-tree-group ui-tree-item`;
  await page.click(`${folder} > ui-tree-item-label`); await pause(250);
  same("no details until asked for", await details(), []);
  await choose();
  await page.waitForFunction(() => /words/.test(document.querySelector("#tree .row-details")?.textContent));
  same("each document says when it changed and how long it is", (await details()).map((t) => t.replace(/^\d\d:\d\d/, "TIME")), ["TIME · 5 words", "TIME · 57 words"]);
  same("a folder says nothing", await page.locator(`${folder} > ui-tree-item-label .row-details`).count(), 0);
  const layout = await page.locator(`${long} > ui-tree-item-label`).evaluate((label) => {
    const box = (s) => label.querySelector(s).getBoundingClientRect(), name = box(".row-name"), more = box(".row-details"), all = label.getBoundingClientRect();
    return { under: more.top >= name.bottom - 1, inside: more.bottom <= all.bottom + 1, name: name.width > all.width * 0.6 };
  });
  same("they go under the name, which keeps the row", layout, { under: true, inside: true, name: true });
  if (shots) await page.screenshot({ path: path.join(shots, "details.png") });
  await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("three more words"); await page.keyboard.press("Control+s");
  await page.waitForFunction(() => [...document.querySelectorAll("#tree .row-details")].some((el) => el.textContent.endsWith("60 words")), null, { timeout: 10000 }).catch(() => {});
  same("the count follows what is written", (await details()).at(-1).endsWith("60 words"), true);
  await reload();
  await page.waitForSelector("#tree .row-details");
  await page.click("#view button");
  same("kept through a reload, and ticked in the menu", [await kept("vwn_details"), await page.locator('#view [value="details"]').evaluate((el) => el.checked)], ["1", true]);
  await page.keyboard.press("Escape"); await pause(150);
  await choose();
  same("and off again", [await details(), await kept("vwn_details")], [[], "0"]);
  await reload();
  same("which is kept too", await details(), []);

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
