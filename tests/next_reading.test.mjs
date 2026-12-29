// Browser test: the next page's rendered view and earlier versions (static/next/reading.js).
//   node tests/next_reading.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextread-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", VERSION_CADENCE_S: "0" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p))).content;
const PAGE = "# Title\n\nSome **bold** text, a [[Other]] link and <script>window.hit=1</script><img src=x onerror=\"window.hit=1\">.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```mermaid\ngraph TD; A-->B;\n```\n";
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Other.md", content: "# Other\n" });
  await send("PUT", "api/doc", { path: "tool.py", content: "def f():\n    return 1\n" });
  await send("PUT", "api/doc", { path: "Page.md", content: "first version\n" });
  await send("POST", "api/doc/replace", { path: "Page.md", content: PAGE, base_hash: createHash("sha256").update("first version\n").digest("hex") });      // keeps what it replaces
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  // the rendered view
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview h1");
  same("preview renders markdown", [await page.locator("#preview h1").innerText(), await page.locator("#preview strong").innerText(), await page.locator("#preview table").count()], ["Title", "bold", 1]);
  same("and covers the editor", [await page.locator("#editor").isVisible(), await page.getAttribute("#preview-toggle button", "aria-pressed")], [false, "true"]);
  same("nothing in a document runs", await page.evaluate(() => window.hit), undefined);
  same("a diagram is drawn", await page.waitForSelector("#preview .diagram", { timeout: 15000 }).then(() => true, () => false), true);
  await page.locator("#preview .diagram svg, #preview .diagram").first().click();
  await page.waitForSelector(".diagram-viewer");
  same("a click on it shows it over the whole page, which stays where it was", await page.evaluate(() => {
    const over = document.querySelector(".diagram-viewer").getBoundingClientRect(), panes = document.querySelector("#panes").getBoundingClientRect();
    const bar = document.querySelector(".diagram-viewer-bar").getBoundingClientRect();
    return [[over.x, over.y, over.width, over.height], panes.height > innerHeight * 0.75, bar.top < 60];
  }), [[0, 0, page.viewportSize().width, page.viewportSize().height], true, true]);
  await page.keyboard.press("Escape");
  await page.waitForSelector(".diagram-viewer", { state: "detached" });
  await shot("preview");
  await send("PUT", "api/doc", { path: "Page.md", content: PAGE + "\nAdded elsewhere.\n", external: true });
  same("what others write shows up", await page.waitForSelector('#preview p:has-text("Added elsewhere.")', { timeout: 5000 }).then(() => true, () => false), true);
  await page.click("#preview a.doc-link");
  await page.click('#doc-peek button:has-text("Go to document")');
  same("a link between documents shows it, and goes to it, still as preview", [await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md", null, { timeout: 5000 }).then(() => true, () => false),
    await page.locator("#preview h1").innerText()], [true, "Other"]);
  await page.evaluate(() => window.vesselNext.documents.open("tool.py"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "tool.py");
  same("a code file reads as code", await page.locator("#preview .code-file").count(), 1);
  await page.keyboard.press("Control+Shift+P");
  same("Ctrl Shift P goes back to writing", [await page.locator("#editor").isVisible(), await page.locator("#preview").isVisible()], [true, false]);

  // earlier versions
  await page.evaluate(() => window.vesselNext.documents.open("Page.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Page.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("typed before restoring");
  await page.click("#versions button");
  await page.waitForSelector(".versions button");
  same("the versions are listed, the current one first", [await page.locator(".versions button").count() >= 2, await page.locator(".versions button").first().isDisabled()], [true, true]);
  await shot("versions");
  await page.locator(".versions button").last().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  same("an earlier version is shown as it was", [(await page.locator("#preview").innerText()).trim(), await page.locator("#editor").isVisible()], ["first version", false]);
  await page.keyboard.press("Escape");
  same("Escape leaves an earlier version", [await page.locator("#editor").isVisible(), await page.locator("#version-bar").isVisible()], [true, false]);
  await page.click("#versions button"); await page.locator(".versions button").last().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  await page.click("#version-bar .back");
  same("back to current shows the editor", [await page.locator("#editor").isVisible(), await page.locator("#version-bar").isVisible()], [true, false]);
  await page.click("#versions button"); await page.locator(".versions button").last().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  await page.click("#version-bar .restore");
  await page.waitForFunction(() => window.vesselWriter.getContent() === "first version\n", null, { timeout: 8000 }).catch(() => {});
  same("restore puts the old text in the editor and the store", [await page.evaluate(() => window.vesselWriter.getContent()), await stored("Page.md")], ["first version\n", "first version\n"]);
  const after = (await send("GET", "api/history?path=Page.md")).versions;
  const kept = await Promise.all(after.map((v) => send("GET", `api/version?path=Page.md&hash=${v.hash}`).then((r) => r.content)));
  same("and what was typed just before is a version to go back to", kept.some((text) => text.endsWith("typed before restoring")), true);
  // ---- task boxes can be ticked ----
  const becomes = async (read, want, ms = 6000) => {
    let got;
    for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
    return got;
  };
  const TASKS = "- [ ] first\n\n```\n- [ ] in a fence\n```\n\n    - [ ] indented code\n\n- [ ] second\n\n> 1. [X] quoted\n\n<input type=\"checkbox\">\n";
  await send("PUT", "api/doc", { path: "Tasks.md", content: "- [ ] as it was\n" });
  await send("POST", "api/doc/replace", { path: "Tasks.md", content: TASKS, base_hash: createHash("sha256").update("- [ ] as it was\n").digest("hex") });      // keeps what it replaces
  await page.evaluate(() => window.vesselNext.documents.open("Tasks.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Tasks.md");
  await page.click("#preview-toggle button");
  await page.waitForSelector("#preview input[data-task]");
  const box = (n) => page.locator("#preview input[type=checkbox]").nth(n);
  const states = () => page.locator("#preview input[type=checkbox]").evaluateAll((all) => all.map((b) => (b.disabled ? "off" : b.checked)));
  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  same("markdown's boxes can be ticked, one written as HTML cannot", await states(), [false, false, true, "off"]);
  const second = TASKS.replace("- [ ] second", "- [x] second");
  await box(1).click();
  same("the second box ticks the second task, not the marker in the fence", await text(), second);
  same("and it is stored", await becomes(() => stored("Tasks.md"), second), second);
  same("and drawn so", await states(), [false, true, true, "off"]);
  await box(1).click();
  same("and unticks", [await text(), await becomes(() => stored("Tasks.md"), TASKS)], [TASKS, TASKS]);
  await box(2).click();
  same("one in a quoted, numbered list too", await becomes(() => stored("Tasks.md"), TASKS.replace("[X]", "[ ]")), TASKS.replace("[X]", "[ ]"));
  await pause(500);
  await box(0).focus(); await page.keyboard.press("Space"); await pause(600);
  same("by keyboard, the focus stays on the box", [(await text()).startsWith("- [x] first"), await page.evaluate(() => document.activeElement.dataset.task)], [true, "0"]);
  const tickAfter = (change, n) => page.evaluate(([c, i]) => {      // the text changes, and the box is ticked before the view is drawn again
    const view = window.vesselNext.documents.active.view, at = view.state.doc.toString().indexOf(c.at);
    view.dispatch({ changes: { from: at, to: at + (c.take || 0), insert: c.insert } });
    const b = document.querySelectorAll("#preview input[data-task]")[i];
    b.click();
    return b.checked;
  }, [change, n]);
  await tickAfter({ at: "- [x] first", insert: "- [ ] new on top\n" }, 1);
  same("a line added above since it was drawn: the same task is ticked", [(await text()).includes("- [x] second"), (await text()).startsWith("- [ ] new on top\n- [x] first")], [true, true]);
  await page.waitForFunction(() => document.querySelectorAll("#preview input[data-task]").length === 5);      // drawn again
  const without = (await text()).replace("- [x] second", "plain words");
  const ticked = await tickAfter({ at: "- [x] second", take: 12, insert: "plain words" }, 2);
  same("a task that is no longer there: nothing is written, and the box stays as it was", [await text(), ticked], [without, true]);
  await page.click("#preview-toggle button");
  await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("x");
  await page.click("#preview-toggle button"); await page.waitForSelector("#preview input[data-task]");
  await box(0).click();
  await page.click("#preview-toggle button");
  await page.keyboard.press("Control+z");
  same("a tick is an edit like any other: Ctrl Z takes it back", (await text()).split("\n")[0], "- [ ] new on top");
  await pause(1600);

  // not on an earlier version
  await page.click("#preview-toggle button");
  await page.click("#versions button"); await page.locator(".versions button").last().click();
  await page.waitForSelector("#version-bar:not([hidden])");
  const before = await text();
  await page.locator("#preview").click({ position: { x: 40, y: 50 } });
  same("an earlier version has no boxes to tick", [await page.locator("#preview input").count(), await text()], [0, before]);
  await page.click("#version-bar .back");
  await page.click("#preview-toggle button");
  await page.evaluate(() => window.vesselNext.documents.open("Page.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Page.md");

  same("the download link names the document", await page.getAttribute("#download", "href"), "api/export?path=Page.md");
  same("without a relay the side pane has the comments and the figures only", await page.locator("#side-pane ui-tabs-tab:not([hidden])").allTextContents(), ["Comments", "Figures"]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
