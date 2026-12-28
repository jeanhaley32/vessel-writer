// Browser test: the tables of the next page's rendered view (static/next/tables.js): the controls, their choices under the
// current page's keys, the popover of a clipped cell, and that nothing in a cell runs.
//   node tests/next_tables.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const report = (ok, what, got, want) => { console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };
const same = (what, got, want) => report(JSON.stringify(got) === JSON.stringify(want), what, got, want);
const near = (what, got, want, tol = 4) => report(Math.abs(got - want) <= tol, what, got, `${want} +-${tol}`);

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nexttables-")), base = `http://127.0.0.1:${port}/`;
const ARGS = ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"];
const ENV = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" };
const server = spawn(UVICORN, ARGS, { cwd: REPO, stdio: "ignore", env: ENV });
const send = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return r.ok ? r.json() : r.status;
};

const LONG = "This cell holds a long run of ordinary words that would sit on several lines at a normal column width, so it is cut off when clipped.";
const HOSTILE = "<img src=x onerror=\"window.hit=1\"><script>window.hit=2</script>" +
  "<a href=\"javascript:window.hit=3\">a link whose words go on long enough to be cut off in a clipped column, and on and on</a> " +
  "<b onmouseover=\"window.hit=4\">bold</b> `<img src=x onerror=window.hit=5>`";
const PAGE = ["# Tables", "", "Before the table.", "",
  "| Name | Notes | Link | Code |", "|---|---|---|---|",
  ...["Alpha", "Bravo", "Charlie"].map((n, i) =>
    `| ${n} | ${LONG} (${i}) | [a rather long link label, long enough that the cell cannot show all of it](#cell-link) | \`value ${i}\` |`),
  `| Delta | ${HOSTILE} | x | y |`,
  "", "Between.", "",
  "| Row | Value |", "|---|---|", "| 1 | 2 |",
  "", "> | Quoted | Table |", "> |---|---|", "> | 1 | 2 |", "", "The end.", ""].join("\n");

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Other.md", content: "# Other\n" });
  await send("PUT", "api/doc", { path: "Tables.md", content: PAGE });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  const watch = (page) => page.on("pageerror", (e) => errors.push(e.message));
  const page = await context.newPage();
  watch(page);

  const preview = async (on = page) => {
    await on.waitForFunction(() => window.vesselNext?.documents.path === "Tables.md");
    await on.click("#preview-toggle button");
    await on.waitForSelector("#preview .table-wrap .table-mode-btn[role]");      // the controls' elements have loaded
    await pause(500);      // past the draw that follows joining the editing session
  };
  const open = async () => { await page.goto(base + "next?doc=Tables.md", { waitUntil: "load" }); await preview(); };
  const reload = async () => { await page.reload({ waitUntil: "load" }); await preview(); };
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const first = page.locator("#preview .table-wrap").first();
  const stored = (kind) => page.evaluate((kind) => localStorage.getItem(`vw_${kind}:Tables.md:0`), kind);
  const state = () => first.evaluate((w) => ({
    clip: w.classList.contains("clip"), wide: w.classList.contains("wide"), fixed: w.querySelector("table").classList.contains("fixed"),
    modes: [...w.querySelectorAll(".table-mode-btn")].map((b) => b.getAttribute("aria-checked")),
    widen: w.querySelector(".table-wide-btn").getAttribute("aria-pressed") }));
  const widths = () => first.evaluate((w) => [...w.querySelectorAll("thead th")].map((th) => th.getBoundingClientRect().width));
  const wrapWidth = () => first.evaluate((w) => w.getBoundingClientRect().width);
  const rowHeights = () => first.evaluate((w) => [...w.querySelectorAll("tbody tr")].slice(0, 3).map((r) => r.getBoundingClientRect().height));
  const popover = () => page.evaluate(() => { const p = document.querySelector(".table-pop"); return p?.checkVisibility() ? p.textContent : null; });
  const cell = (row, column) => first.locator("tbody tr").nth(row).locator("td").nth(column);
  const startDrag = async (column, dx) => {
    const box = await first.locator("thead th").nth(column).locator(".col-grip").boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 5 });
  };

  // the controls
  await open();
  same("each top-level table gets controls, one in a quotation does not", await page.evaluate(() => [
    document.querySelectorAll("#preview > .table-wrap > .table-ctl + .table-scroll > table").length, document.querySelectorAll("#preview table").length]), [2, 3]);
  same("a table starts wrapped, in the column, at its own widths", await state(), { clip: false, wide: false, fixed: false, modes: ["true", "false"], widen: "false" });
  same("the controls and grips add no text", await page.evaluate(() => [...document.querySelectorAll("#preview :is(.table-ctl, .col-grip)")].map((n) => n.textContent).join("")), "");
  same("and are labelled by their styles", await page.evaluate(() => [".table-wrap-btn", ".table-clip-btn", ".table-wide-btn"]
    .map((c) => getComputedStyle(document.querySelector(c), "::before").content)), ['"Wrap"', '"Clip"', '"Widen table"']);
  same("the table is a table, not a block that scrolls", await first.evaluate((w) => getComputedStyle(w.querySelector("table")).display), "table");
  await shot("tables-wrap");

  // wide
  const narrow = await wrapWidth();
  await first.locator(".table-wide-btn").click();
  same("widening takes the pane, and is stored under the current page's key", [await wrapWidth() > narrow + 40, await stored("wide_table"), (await state()).widen], [true, "1", "true"]);
  await reload();
  same("a widened table is still wide after a reload", [await wrapWidth() > narrow + 40, (await state()).widen], [true, "true"]);
  await first.locator(".table-wide-btn").click();
  near("and goes back into the column", await wrapWidth(), narrow);
  same("which forgets the key", await stored("wide_table"), null);
  await reload();
  same("narrow after a reload too", (await state()).wide, false);

  // wrap and clip
  same("wrapped rows are several lines", (await rowHeights()).every((h) => h > 45), true);
  await first.locator(".table-clip-btn").click();
  same("clip cuts each row to one line, and is stored",
    [(await rowHeights()).every((h) => h < 45), await stored("table_mode"), (await state()).modes], [true, "clip", ["false", "true"]]);
  same("only cut-off cells take focus",
    await first.evaluate((w) => [...w.querySelectorAll("td")].filter((c) => c.hasAttribute("tabindex") !== c.scrollWidth > c.clientWidth + 1).length), 0);
  await reload();
  same("clip is kept through a reload", [(await state()).clip, (await state()).modes], [true, ["false", "true"]]);
  await shot("tables-clip");

  // the popover
  await cell(1, 1).click();
  await page.waitForSelector(".table-pop", { state: "visible" });
  same("a cut-off cell opens its whole text", await popover(), `${LONG} (1)`);
  same("as a dialog named by its column", await page.locator(".table-pop").evaluate((p) => [p.getAttribute("role"), p.getAttribute("aria-label")]),
    ["dialog", "Cell text, Notes"]);
  const placed = await page.evaluate(() => {
    const p = document.querySelector(".table-pop").getBoundingClientRect(), c = document.querySelector("#preview [aria-expanded]").getBoundingClientRect();
    return { under: Math.abs(p.top - c.bottom), left: Math.abs(p.left - c.left), width: p.width };
  });
  same("beside its cell, no wider than 32rem", [placed.under < 12, placed.left < 12, placed.width <= 513], [true, true, true]);
  await shot("tables-popover");
  await page.keyboard.press("Escape");
  same("Escape closes it and focus returns to the cell",
    [await popover(), await page.evaluate(() => [document.activeElement.tagName, document.activeElement.cellIndex])], [null, ["TD", 1]]);
  await page.keyboard.press("Enter");
  same("Enter on the cell opens it", await popover(), `${LONG} (1)`);
  await page.mouse.click(5, 450);
  same("a press elsewhere closes it", await popover(), null);
  await cell(1, 1).click();
  await cell(1, 1).click();
  await pause(150);
  same("a second click on the cell closes it", await popover(), null);
  await cell(2, 1).click(); await cell(1, 1).click();      // the one above: a popover covers what is under its cell
  same("another cell takes it over", [await popover(), await page.locator("#preview [aria-expanded]").count()], [`${LONG} (1)`, 1]);
  await page.evaluate(() => { document.querySelector("#preview").scrollTop += 20; });
  await pause(100);
  same("scrolling closes it", await popover(), null);
  await cell(1, 2).locator("a").click();
  same("a click on a link is the link's, not the cell's", await popover(), null);
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+Alt+F");      // only the page, which Escape also leaves
  await cell(1, 1).click();
  await page.keyboard.press("Escape");
  same("Escape closes the popover before it leaves the full page", [await popover(), await page.evaluate(() => document.body.classList.contains("full"))], [null, true]);
  await page.keyboard.press("Escape");

  // nothing in a cell runs
  await cell(3, 1).click({ position: { x: 4, y: 4 } });
  if (await popover() === null) { await cell(3, 1).focus(); await page.keyboard.press("Enter"); }
  same("the popover of a hostile cell holds text only", [await popover() !== null, await page.locator(".table-pop").evaluate((p) => p.childElementCount)], [true, 0]);
  await page.keyboard.press("Escape");
  await cell(3, 1).locator("b").hover();
  await page.evaluate(() => document.querySelectorAll("#preview td a").forEach((a) => { if (a.textContent.startsWith("a link whose")) a.click(); }));
  await pause(200);
  same("nothing in a cell runs",
    await page.evaluate(() => [window.hit, document.querySelectorAll("#preview td :is(script, [onerror], [onmouseover])").length]), [undefined, 0]);

  // column widths
  await first.locator(".table-wrap-btn").click();
  same("wrap again forgets the mode", [(await state()).clip, await stored("table_mode")], [false, null]);
  const before = await widths();
  await startDrag(1, 90); await page.mouse.up();
  const after = await widths();
  near("a dragged column grows by the drag", after[1], before[1] + 90);
  near("and the others keep their width", after[0] + after[2] + after[3], before[0] + before[2] + before[3]);
  const cols = JSON.parse(await stored("table_cols"));
  same("every column's width is stored under the current page's key", [cols.length, cols.every((w) => typeof w === "number")], [4, true]);
  same("Reset shows", await first.locator(".table-reset-btn").isVisible(), true);
  await reload();
  near("the width is kept through a reload", (await widths())[1], after[1]);

  // shared with the current page, both ways
  await first.locator(".table-clip-btn").click();
  await first.locator(".table-wide-btn").click();
  const current = await context.newPage();
  watch(current);
  await current.goto(base + "?doc=Tables.md", { waitUntil: "load" });
  await current.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Before the table"));
  await current.evaluate(() => document.querySelector("#view-btn").click());
  await current.waitForSelector("#preview .table-wrap");
  const there = current.locator("#preview .table-wrap").first();
  same("the current page shows the table as it was set here",
    await there.evaluate((w) => [w.classList.contains("clip"), w.classList.contains("wide"), w.querySelector("table").classList.contains("fixed")]), [true, true, true]);
  near("at the same width", await there.locator("thead th").nth(1).evaluate((th) => th.getBoundingClientRect().width), after[1]);
  await there.locator(".table-wide-btn").click();
  await there.locator(".table-reset-btn").click();
  await current.close();
  await reload();
  same("and what is set there shows here", await state(), { clip: true, wide: false, fixed: false, modes: ["false", "true"], widen: "false" });
  await first.locator(".table-wrap-btn").click();

  // keyboard, one column back to automatic, all of them
  const grip = first.locator("thead th").nth(2).locator(".col-grip");
  const own = (await widths())[2];
  await grip.focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowLeft");
  near("the arrow keys move a column's edge", (await widths())[2], own + 16, 2);
  await grip.dblclick();
  same("a double click leaves that column automatic", JSON.parse(await stored("table_cols"))[2], null);
  await first.locator(".table-reset-btn").click();
  same("Reset clears the widths and itself",
    [await stored("table_cols"), (await state()).fixed, await first.locator(".table-reset-btn").isVisible()], [null, false, false]);

  // what others write while a column is dragged waits for the drag to end
  await startDrag(1, 60);
  await first.evaluate((w) => { window.dragged = w; });
  await send("PUT", "api/doc", { path: "Tables.md", content: PAGE + "\nAdded during the drag.\n", external: true });
  await page.waitForFunction(() => window.vesselWriter.getContent().includes("Added during the drag."));
  await pause(900);
  same("the view is not redrawn under the drag",
    await page.evaluate(() => [window.dragged.isConnected, document.querySelector("#preview").textContent.includes("Added during")]), [true, false]);
  await page.mouse.up();
  const redrawn = await page.waitForSelector('#preview p:has-text("Added during the drag.")', { timeout: 4000 }).then(() => true, () => false);
  same("and is once it ends, with the dragged width", [redrawn, (await state()).fixed], [true, true]);

  // a table too wide and too tall scrolls in its own box, its head row at the top of it, and stays there over a redraw
  const tall = PAGE + "\n| Row | Value |\n|---|---|\n" + Array.from({ length: 70 }, (_, i) => `| r${i} | v${i} |`).join("\n") + "\n";
  await page.evaluate(() => localStorage.setItem("vw_table_cols:Tables.md:2", JSON.stringify([1500, 300])));
  await send("PUT", "api/doc", { path: "Tables.md", content: tall, external: true });
  const long = page.locator("#preview .table-wrap").nth(2);
  await long.waitFor();
  same("it scrolls in its box, the page does not scroll sideways", await long.evaluate((w) => [w.classList.contains("hscroll"), w.classList.contains("tall"),
    document.querySelector("#preview").scrollWidth <= document.querySelector("#preview").clientWidth]), [true, true, true]);
  await long.evaluate((w) => { w.querySelector(".table-scroll").scrollTop = 400; w.querySelector(".table-scroll").scrollLeft = 200; });
  const top = (selector) => long.evaluate((w, selector) => w.querySelector(selector).getBoundingClientRect().top, selector);
  near("its head row holds at the top of the box", await top("th") - await top(".table-scroll"), 0, 2);
  await send("PUT", "api/doc", { path: "Tables.md", content: tall + "\nMore.\n", external: true });
  await page.waitForSelector('#preview p:has-text("More.")');
  same("where it was scrolled to is kept over a redraw",
    await long.locator(".table-scroll").evaluate((s) => [s.scrollLeft, s.scrollTop]), [200, 400]);

  // a comment in a cell is still marked
  await send("POST", "api/comments", { path: "Tables.md", author: "jean", text: "a note", quote: "value 2" });
  const marked = await page.waitForSelector("#preview .table-wrap td mark.next-comment-mark", { timeout: 6000 }).then((m) => m.textContent(), () => null);
  same("a comment on a cell's text is marked there", marked, "value 2");

  // leaving the preview takes the popover with it
  await first.locator(".table-clip-btn").click();
  await cell(1, 1).click();
  await page.keyboard.press("Control+Shift+P");
  same("leaving the preview closes the popover", [await popover(), await page.locator("#preview").isVisible()], [null, false]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
