// Browser test: panes beside each other in the next page (static/next/splits.js), with a stand-in for VS Code.
//   node tests/next_splits.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
const listen = async (server) => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); return `http://127.0.0.1:${server.address().port}`; };
const vscode = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>stand-in</title>stand-in editor"));
const vscodeUrl = await listen(vscode) + "/";
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextsplits-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_VSCODE_URL: vscodeUrl, WRITER_FEATURES_ON: "code", WRITER_OPENS_IN: "edit" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN", "WRITER_RELAY_CHAT"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  for (const name of ["One", "Two", "Three"]) await send("PUT", "api/doc", { path: name + ".md", content: `# ${name}\n\nWords of ${name}.\n` });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1700, height: 900 } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => { errors.push(e.message); console.log("PAGE", e.message, (e.stack || "").split("\n")[1]); });
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  // The protocol decides how many panes there may be; this server only has the old one.
  await page.addInitScript(() => { const real = performance.getEntriesByType.bind(performance); performance.getEntriesByType = (type) => (type === "navigation" && !window.oldHttp ? [{ nextHopProtocol: "h2" }] : real(type)); });
  const go = async (url) => { await page.goto(base + url, { waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext); };
  await go("next?doc=One.md");
  await page.waitForFunction(() => window.vesselNext.documents.path === "One.md");

  const row = (name) => page.locator("#tree ui-tree-item-label", { hasText: name });
  // What is where: each pane's tab, and its place in hundredths of the stage.
  const panes = () => page.evaluate(() => {
    const stage = document.querySelector("#stage").getBoundingClientRect(), of = (n, all) => Math.round(n / all * 100);
    return Object.fromEntries([...document.querySelectorAll("#stage > .split-row")].filter((t) => t.offsetParent).map((t) => {
      const r = t.getBoundingClientRect(), under = document.elementFromPoint(r.left + r.width / 2, r.bottom + 40);
      const body = under?.closest(".split-frame, main")?.getBoundingClientRect();
      return [t.querySelector('[aria-selected="true"] .split-name').textContent, [of(r.left - stage.left, stage.width), of(r.top - stage.top, stage.height), of(r.width, stage.width), of(body.bottom - r.top, stage.height)]];
    }).sort());
  });
  const active = () => page.locator('.split-row[data-active] [aria-selected="true"] .split-name').innerText();
  // A pane's tabs, by the document it shows: * the one on show, ~ one that is not kept.
  const tabs = (name) => page.locator(".split-row", { has: page.locator('[aria-selected="true"]', { hasText: name }) }).locator(".split-tab")
    .evaluateAll((all) => all.map((t) => t.querySelector(".split-name").textContent + (t.classList.contains("loose") ? "~" : "") + (t.getAttribute("aria-selected") === "true" ? "*" : "")).join(" "));
  const frame = (name) => page.locator(`iframe.split-frame[title="${name}"]`).contentFrame();
  const tab = (name) => page.locator(".split-tab", { has: page.locator(".split-name", { hasText: name }) });
  const stored = async (name) => (await send("GET", "api/doc?path=" + encodeURIComponent(name + ".md"))).content;
  // A pane's tab, dragged to a point given in shares of the stage.
  const drag = async (name, x, y, { drop = true } = {}) => {
    const from = await tab(name).locator(".split-name").boundingBox(), stage = await page.locator("#stage").boundingBox();
    await page.mouse.move(from.x + 8, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 3 });
    await page.mouse.move(stage.x + x * stage.width, stage.y + y * stage.height, { steps: 6 });
    const lit = await page.evaluate(() => { const lit = document.querySelector(".split-lit"); return !lit.hidden && !lit.parentElement.hidden && lit.dataset.side; });
    if (drop) await page.mouse.up();
    return lit;
  };

  // ---- one, then two ----
  same("alone, the page has no tab", await page.locator(".split-tab:visible").count(), 0);
  await row("Two").click({ button: "right" });
  await page.locator("#row-menu").getByText("Open beside").click();
  same("Open beside puts a document at the right", await until(panes, { One: [0, 0, 50, 100], Two: [50, 0, 50, 100] }), { One: [0, 0, 50, 100], Two: [50, 0, 50, 100] });
  same("with its words, and nothing else of the writer", await until(async () => [await frame("Two").locator("#editor .cm-content").innerText().then((t) => t.includes("Words of Two.")), await frame("Two").locator(".top, .docs, #side, .status").filter({ visible: true }).count()], [true, 0]), [true, 0]);
  same("it is the one in use", await active(), "Two");
  await shot("two");

  // ---- both are written in, and stored ----
  await frame("Two").locator("#editor .cm-line").last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed at the right.");
  await page.locator("main #editor .cm-line").last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed at the left.");
  same("each stores its own", await until(async () => [(await stored("One")).includes("left"), (await stored("Two")).includes("right"), (await stored("One")).includes("right")], [true, true, false]), [true, true, false]);
  same("a press in a pane makes it the one in use", await active(), "One");

  // ---- the list opens in the pane used last ----
  await frame("Two").locator("#editor .cm-content").click();
  await until(active, "Two");
  await row("Three").click();
  same("a document chosen in the list opens in the pane used last", await until(async () => Object.keys(await panes()), ["One", "Three"]), ["One", "Three"]);
  same("in a tab after the one that was kept, not kept itself", await tabs("Three"), "Two Three~*");
  await tab("Two").locator(".split-close").click();
  same("a tab that is not on show closes without a word", await until(() => tabs("Three"), "Three~*"), "Three~*");
  same("the list marks it", await page.evaluate(() => document.querySelector("#tree").current), "f:Three.md");
  await page.keyboard.press("Control+k");
  await page.waitForSelector("#palette ui-dialog-content[data-open], #palette [data-open]");
  await page.keyboard.press("Escape");

  // ---- each document has its own width ----
  const wide = async (where) => Math.round(await where.locator("#editor .cm-line").first().evaluate((el) => el.getBoundingClientRect().width));
  const choose = async (value) => {
    await page.click("#appearance button");
    await page.locator("#appearance ui-menu-sub-trigger", { hasText: "Width" }).click();
    await page.click(`#appearance ui-menu-radio-item[value="${value}"]`);
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await pause(250);
  };
  const tick = async (where, by) => {
    const at = await where.locator(".measure-tick").nth(1).boundingBox();
    await page.mouse.move(at.x + 10, at.y + 6); await page.mouse.down(); await page.mouse.move(at.x + 10 + by, at.y + 6, { steps: 4 }); await page.mouse.up(); await pause(250);
  };
  const [oneWide, threeWide] = [await wide(page), await wide(frame("Three"))];
  await tick(frame("Three"), -120);
  const narrower = await wide(frame("Three"));
  same("a mark dragged in one pane leaves the other alone", [narrower < threeWide - 80, await wide(page)], [true, oneWide]);
  await tick(page.locator("main"), -60);
  same("and the other way round", [await wide(page) < oneWide - 30, await wide(frame("Three"))], [true, narrower]);
  await frame("Three").locator("#editor .cm-content").click();
  await until(active, "Three");
  await choose("full");
  same("Width in the Appearance menu is for the pane in use", [await wide(frame("Three")) > narrower + 80, await wide(page) < oneWide - 30], [true, true]);

  // ---- the way back ----
  same("a pane that has shown one document has no way back", await page.locator("main #go-back").isVisible(), false);
  same("one that has shown two has", await frame("Three").locator("#go-back").isVisible(), true);
  await frame("Three").locator("#go-back").focus();
  await page.keyboard.press("Backspace");
  same("Backspace goes back in that pane alone", await until(async () => Object.keys(await panes()), ["One", "Two"]), ["One", "Two"]);
  same("and has the document's own width again", await until(async () => (await wide(frame("Two"))) === threeWide, true), true);
  await frame("Two").locator("#preview, .page-bar").first().evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Shift+Backspace");
  same("with Shift it goes on again", await until(async () => Object.keys(await panes()), ["One", "Three"]), ["One", "Three"]);
  await frame("Three").locator("#editor .cm-line").last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("ab");
  await page.keyboard.press("Backspace");
  same("while typing it only deletes", await until(async () => [(await frame("Three").locator("#editor .cm-content").innerText()).trim().endsWith("a"), Object.keys(await panes())], [true, ["One", "Three"]]), [true, ["One", "Three"]]);

  // ---- a figure pressed by accident ----
  await send("PUT", "api/doc", { path: "figures/dot.typ", content: "#circle(radius: 1cm)\n" });
  await send("PUT", "api/doc", { path: "Drawn.md", content: `# Drawn\n\n${"A line of words.\n\n".repeat(60)}![A dot](figures/dot.typ)\n\n${"More words.\n\n".repeat(30)}` });
  await page.locator("main #editor .cm-content").click();
  await page.evaluate(() => window.vesselNext.files.sync().then(() => window.vesselNext.documents.open("Drawn.md")));
  await until(() => page.evaluate(() => window.vesselNext.documents.path), "Drawn.md");
  if (!await page.locator("main #preview").isVisible()) await page.click("main #preview-toggle button");
  const figure = page.locator("main .next-figure");
  await figure.scrollIntoViewIfNeeded();
  await pause(600);
  const top = await page.evaluate(() => document.querySelector("#preview").scrollTop);
  await figure.click();
  await until(() => page.evaluate(() => window.vesselNext.documents.path), "figures/dot.typ");
  await pause(500);
  await page.keyboard.press("Backspace");
  same("Backspace leaves a figure for the document it was pressed in", await until(() => page.evaluate(() => window.vesselNext.documents.path), "Drawn.md"), "Drawn.md");
  same("at the place it was, in Preview as it was", await until(() => page.evaluate((was) => [!document.querySelector("#preview").hidden, Math.abs(document.querySelector("#preview").scrollTop - was) < 60], top), [true, true]), [true, true]);
  if (top < 200) failures.push("the figure was not down the page: " + top);
  await page.keyboard.press("Backspace");
  same("and again for the one before", await until(() => page.evaluate(() => window.vesselNext.documents.path), "One.md"), "One.md");

  // ---- tabs are dragged ----
  same("near the bottom of the other pane its lower half lights up", await drag("Three", 0.25, 0.9), "bottom");
  same("and the pane goes there", await until(panes, { One: [0, 0, 100, 50], Three: [0, 50, 100, 50] }), { One: [0, 0, 100, 50], Three: [0, 50, 100, 50] });
  same("without loading again: the caret is where it was", await frame("Three").locator("#editor .cm-content").innerText().then((t) => t.includes("Words of Three.")), true);
  same("to the left of it", [await drag("Three", 0.05, 0.25), await until(panes, { One: [50, 0, 50, 100], Three: [0, 0, 50, 100] })], ["left", { One: [50, 0, 50, 100], Three: [0, 0, 50, 100] }]);
  // ---- stacked ----
  await tab("Drawn").locator(".split-close").click();
  same("dropped in the middle of the other pane a tab joins its row, and the pane it left goes", [await drag("Three", 0.75, 0.5), await until(async () => Object.keys(await panes()), ["Three"])], ["middle", ["Three"]]);
  same("one pane, two tabs", [await tabs("Three"), await page.locator(".split-frame").count()], ["One Three*", 0]);
  await shot("stacked");
  await tab("One").click();
  same("a press on a tab shows it", await until(() => tabs("One"), "One* Three"), "One* Three");
  const along = await tab("Three").boundingBox(), first = await tab("One").boundingBox();
  await page.mouse.move(along.x + 12, along.y + 12); await page.mouse.down(); await page.mouse.move(first.x + 20, first.y + 12, { steps: 4 }); await page.mouse.move(first.x + 4, first.y + 12, { steps: 3 }); await page.mouse.up();
  same("dragged along the row it changes places", await until(() => tabs("One"), "Three One*"), "Three One*");
  await row("Two").click();
  same("a document only looked at has a tab that leans", await until(() => tabs("Two"), "Three One Two~*"), "Three One Two~*");
  await row("Drawn").click();
  same("which the next one takes over", await until(() => tabs("Drawn"), "Three One Drawn~*"), "Three One Drawn~*");
  await tab("Drawn").dblclick();
  same("a double press keeps it", await until(() => tabs("Drawn"), "Three One Drawn*"), "Three One Drawn*");
  await page.locator('.split-tab[aria-selected="true"]').focus();
  await page.keyboard.press("Delete");
  same("Delete closes a tab, and the one beside it shows", await until(() => tabs("One"), "Three One*"), "Three One*");
  same("dragged to a side it has a pane of its own", [await drag("Three", 0.95, 0.5), await until(panes, { One: [0, 0, 50, 100], Three: [50, 0, 50, 100] })], ["right", { One: [0, 0, 50, 100], Three: [50, 0, 50, 100] }]);
  await drag("One", 0.95, 0.5, { drop: false });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  same("Escape leaves it where it was", await panes(), { One: [0, 0, 50, 100], Three: [50, 0, 50, 100] });

  // ---- a document dragged from the list ----
  const stage = await page.locator("#stage").boundingBox();
  const fromList = async (name, x, y) => {
    const from = await row(name).boundingBox();
    await page.mouse.move(from.x + 30, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 14, { steps: 4 });
    await pause(150);
    await page.mouse.move(stage.x + x * stage.width, stage.y + y * stage.height, { steps: 8 });
    await pause(100);
    await shot("list-drag");
    await page.mouse.up();
  };
  await fromList("Two", 0.75, 0.92);
  same("goes to the side it is dropped at", await until(panes, { One: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] }), { One: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] });
  await shot("three");

  // ---- the divider ----
  const divider = await page.locator('.split-divider[data-dir="row"]').boundingBox();
  await page.mouse.move(divider.x + 4, divider.y + 300);
  await page.mouse.down();
  await page.mouse.move(divider.x + 4 + stage.width * 0.2, divider.y + 300, { steps: 6 });
  await page.mouse.up();
  same("a divider sizes the panes", await panes(), { One: [0, 0, 70, 100], Three: [70, 0, 30, 50], Two: [70, 50, 30, 50] });
  await page.locator('.split-divider[data-dir="row"]').dblclick({ position: { x: 4, y: 120 } });
  same("and a double press makes them equal", (await panes()).One, [0, 0, 50, 100]);

  // ---- the layout is kept ----
  await go("next?doc=One.md");
  same("after a reload it is all there", await until(panes, { One: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] }), { One: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] });

  // ---- Code beside a document ----
  await page.click("#code-btn");
  same("Code takes the page's own pane, and the others stay", await until(panes, { Code: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] }), { Code: [0, 0, 50, 100], Three: [50, 0, 50, 50], Two: [50, 50, 50, 50] });
  same("with a tab of its own beside the document's", await tabs("Code"), "One Code*");
  await tab("One").click();
  same("and either is a press away", await until(() => tabs("One"), "One* Code"), "One* Code");
  await tab("Code").click();
  await until(() => tabs("Code"), "One Code*");
  same("Code dragged to a side leaves its documents where they were", [await drag("Code", 0.95, 0.75), await until(async () => { const now = await panes(); return [now.Code, now.One, now.Two]; }, [[75, 50, 25, 50], [0, 0, 50, 100], [50, 50, 25, 50]])],
    ["right", [[75, 50, 25, 50], [0, 0, 50, 100], [50, 50, 25, 50]]]);
  await shot("code");
  await tab("Code").locator(".split-close").click();
  same("closing it leaves the rest", await until(async () => Object.keys(await panes()).includes("Code"), false), false);
  // written as the page is left, or the page would write its own over it
  await Promise.all([page.waitForNavigation({ waitUntil: "load" }), page.evaluate(() => {
    window.addEventListener("pagehide", () => localStorage.setItem("vwn_splits", JSON.stringify({ dir: "row", sizes: [0.5, 0.5], kids: [{ home: true, path: "One.md" }, { dir: "column", sizes: [0.5, 0.5], kids: [{ path: "Three.md" }, { path: "Two.md" }] }] })));
    location.href = "next?doc=One.md";
  })]);
  await page.waitForFunction(() => window.vesselNext);
  same("a layout from before there were tabs comes back", await until(async () => Object.keys(await panes()), ["One", "Three", "Two"]), ["One", "Three", "Two"]);

  // ---- comments follow the pane in use ----
  const threads = () => page.locator(".comments:visible .threads > *").allInnerTexts().then((all) => all.map((t) => /about \w+/.exec(t)?.[0]));
  await until(() => frame("Three").locator("#editor .cm-line").count().then((n) => n > 0), true);
  const say = async (where, text, keys = "Control+Alt+m") => {
    await where.locator("#editor .cm-line").first().dblclick();
    await page.keyboard.press(keys);
    await page.locator(".comments:visible .composer textarea").first().fill(text);
    await page.locator('.comments:visible .composer [type="submit"]').click();
  };
  await say(frame("Three"), "Something about Three");
  same("a comment is written in any pane, and is on its document", await until(async () => (await send("GET", "api/comments?path=Three.md")).comments.map((c) => c.text), ["Something about Three"]), ["Something about Three"]);
  same("the side shows it", await until(threads, ["about Three"]), ["about Three"]);
  await page.locator("main #editor .cm-content").click();
  same("in another pane the side shows that one's", await until(async () => [await threads(), await page.locator('.top [data-part="comments"] .count').isVisible()], [[], false]), [[], false]);
  await say(page.locator("main"), "Something about One");
  same("each its own", await until(threads, ["about One"]), ["about One"]);
  await frame("Three").locator("#editor .cm-content").click();
  same("and back", await until(async () => [await threads(), await page.locator('.top [data-part="comments"] .count').innerText()], [["about Three"], "1"]), [["about Three"], "1"]);
  if (!await page.locator(".comments:visible .threads textarea").first().isVisible()) await page.locator(".comments:visible .threads .fold").first().click();
  await page.locator(".comments:visible .threads textarea").first().fill("An answer about it");
  await page.locator(".comments:visible .threads textarea").first().press("Control+Enter");
  await pause(300);
  if (!(await send("GET", "api/comments?path=Three.md")).comments[0].replies?.length) await page.locator(".comments:visible .threads textarea").first().press("Enter");
  same("a thread is answered there", await until(async () => (await send("GET", "api/comments?path=Three.md")).comments[0].replies?.length, 1), 1);
  await shot("comments");

  // ---- closing ----
  await tab("One").locator(".split-close").click();
  same("a pane that is closed gives its room away", await until(async () => Object.keys(await panes()), ["Three", "Two"]), ["Three", "Two"]);
  await tab("Three").locator(".split-close").click();
  same("closing the page's own takes the other in", await until(() => page.evaluate(() => [window.vesselNext.documents.path, document.querySelectorAll(".split-frame").length, document.querySelectorAll(".split-divider").length]), ["Two.md", 0, 0]), ["Two.md", 0, 0]);
  same("and alone again it has no tab and the whole stage", await page.evaluate(() => [document.querySelector("#stage").classList.contains("split"), document.querySelector("main").offsetWidth === document.querySelector("#stage").offsetWidth]), [false, true]);

  // ---- a deleted document, the most there may be, no room ----
  await page.evaluate(() => window.vesselSplits.beside("One.md"));
  await until(async () => Object.keys(await panes()), ["One", "Two"]);
  await until(() => frame("One").locator("#editor .cm-line").count().then((n) => n > 0), true);
  await frame("One").locator("#editor .cm-line").last().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed just before.");
  await page.evaluate(() => window.vesselNext.files.remove("f:One.md"));
  same("what was typed in it is stored first", await send("POST", "api/undelete", { path: "One.md" }).then(() => stored("One")).then((t) => t.includes("Typed just before.")), true);
  await send("POST", "api/delete", { path: "One.md" });
  same("the pane of a deleted document goes", await until(() => page.locator(".split-frame").count(), 0, 20000), 0);
  await page.addInitScript(() => { window.oldHttp = true; });
  await go("next?doc=Two.md");
  await page.evaluate(() => { window.vesselSplits.beside("Three.md"); window.vesselSplits.beside("Three.md"); });
  same("over plain HTTP there are two at most", [await page.locator(".split-frame").count(), await page.locator("#toast").innerText().then((t) => t.includes("2 panes at most"))], [1, true]);
  await page.setViewportSize({ width: 800, height: 900 });
  same("a narrow window shows the page alone", await until(() => page.locator(".split-row:visible, .split-frame:visible").count(), 0), 0);
  await page.setViewportSize({ width: 1700, height: 900 });
  same("and a wide one all of them again", await until(() => page.locator(".split-row:visible").count(), 2), 2);
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
  vscode.close();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
