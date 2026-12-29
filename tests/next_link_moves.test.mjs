// Browser test: after a rename or a move on the next page, the question whether to update the links to it
// (static/next/link-moves.js, backend/extensions/linkmoves.py).
//   node tests/next_link_moves.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
// Reads until it gives what is wanted, or the time is up: what it last gave.
const becomes = async (read, want, ms = 15000) => {
  let got;
  for (const end = Date.now() + ms; ; await pause(100)) {
    try { got = await read(); } catch (e) { got = String(e); }
    if (JSON.stringify(got) === JSON.stringify(want) || Date.now() > end) return got;
  }
};
const soon = async (what, read, want = true, ms) => same(what, await becomes(read, want, ms), want);

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextlinks-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p))).content;
const write = (p, content) => send("PUT", "api/doc", { path: p, content, external: true });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await write("Plan.md", "# Plan\n\nThe plan.\n");
  await write("Page.md", "# Page\n\nRead [[Plan]] and [the plan](Plan.md \"it\"). `[[Plan]]` stays.\n");
  await write("notes/Daily.md", "See [[Plan|the words]].\n");
  await write("Lonely.md", "Nothing links here.\n");
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1400, height: 850 } });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = async (p) => { await page.evaluate((to) => window.vesselNext.documents.open(to), p); await page.waitForFunction((to) => window.vesselNext.documents.path === to, p); };
  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  const asked = () => page.locator("#link-moves ui-alert-dialog-content").isVisible();
  const title = () => page.locator("#link-moves ui-alert-dialog-title").innerText();
  const listed = () => page.locator("#link-moves li").allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, " ")));
  const answer = async (label) => { await page.click(`#link-moves button:text-is("${label}")`); await soon("the question closes", asked, false); };
  const toast = () => page.locator("#toast").innerText();
  const rename = async (value) => { await page.click("#title button"); await page.waitForSelector("#name input"); await page.fill("#name input", value); await page.click("#name [type=submit]"); };
  // as the row menu's "Move to…" and a drop do it
  const move = (value, to) => page.evaluate(([value, to]) => { window.vesselNext.files.move(value, to); }, [value, to]);
  const inList = (p) => soon(`the list has ${p}`, () => page.evaluate((p) => window.vesselNext.files.has(p), p));
  await inList("Plan.md");

  // ---- the question, and leaving them ----
  const before = await stored("Page.md");
  await open("Plan.md");
  await rename("Roadmap");
  await soon("a rename asks", asked);
  same("how many link to it, and which", [await title(), await listed()], ["2 documents link to this. Update them?", ["Page", "notes/Daily"]]);
  same("with the two answers", await page.locator("#link-moves button").allInnerTexts(), ["Leave them", "Update links"]);
  await shot("question");
  await answer("Leave them");
  same("nothing is rewritten without a yes", [await stored("Page.md"), await stored("notes/Daily.md")], [before, "See [[Plan|the words]].\n"]);

  // ---- nothing linking: nothing said ----
  await inList("Lonely.md");
  await open("Lonely.md");
  await rename("Alone");
  await soon("the rename happened", () => page.evaluate(() => window.vesselNext.documents.path), "Alone.md");
  await pause(1000);
  same("and nothing is asked or said", [await asked(), await page.locator("#toast").isVisible()], [false, false]);

  // ---- updating, with the linking document open ----
  await write("Guide.md", "# Guide\n");
  await write("Page.md", "# Page\n\nRead [[Guide]] and [the guide](Guide.md \"it\"). `[[Guide]]` stays.\n");
  await inList("Guide.md");
  await open("Page.md");
  const tab = await context.newPage();      // another window with the same document on show
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await tab.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  await move("f:Guide.md", "help/Field guide.md");
  await soon("a move asks too", asked);
  same("one is said as one", await title(), "1 document links to this. Update it?");
  await tab.click("#editor .cm-content");
  await tab.keyboard.press("Control+End");
  await tab.keyboard.type("Typed meanwhile.");
  await answer("Update links");
  const updated = "# Page\n\nRead [[Field guide]] and [the guide](<Field guide.md> \"it\"). `[[Guide]]` stays.\nTyped meanwhile.";
  await soon("the open editor gets it, with what was typed elsewhere", text, updated);
  await soon("and the other window", () => tab.evaluate(() => window.vesselWriter.getContent()), updated);
  await soon("and the server", () => stored("Page.md"), updated);
  await soon("and it says so", toast, "Updated links in 1 document.");
  await tab.close();

  // ---- the renamed document is the open one, with links of its own ----
  await write("box/Inside.md", "[up](../Page.md) and [[Beside]]\n");
  await write("box/Beside.md", "See [[box/Inside]].\n");
  await inList("box/Beside.md");
  await open("box/Inside.md");
  await move("f:box/Inside.md", "box/deeper/Inside.md");
  await soon("its own links are asked about too", asked);
  same("listed apart from those that link to it", [await title(), await listed()],
    ["1 document links to this. Update it?", ["box/Beside", "box/deeper/Inside moved, its own links"]]);
  await answer("Update links");
  await soon("the open document follows", text, "[up](../../Page.md) and [[Beside]]\n");
  await soon("and the one that links to it", () => stored("box/Beside.md"), "See [[box/deeper/Inside]].\n");

  // ---- a folder, and a figure in it ----
  await write("art/Map.typ", "#callout(\"note\")[One]\n");
  await write("Shows.md", "![The map](art/Map.typ)\n");
  await inList("Shows.md");
  await open("Shows.md");
  await move("d:art", "pictures/old art");
  await soon("a folder's move asks", asked);
  await answer("Update links");
  await soon("and the embed follows, caption and all", text, "![The map](<pictures/old art/Map.typ>)\n");

  // ---- one that cannot be updated is named ----
  await write("Target.md", "x\n");
  await write("Held.md", "See [[Target]].\n");
  await write("Free.md", "See [[Target]].\n");
  await send("POST", "api/comments", { path: "Held.md", text: "Or nothing?", quote: "See [[Target]].", proposal: "" });
  await inList("Free.md");
  await move("f:Target.md", "Goal.md");
  await soon("both are listed", listed, ["Free", "Held"]);
  await answer("Update links");
  await soon("the one left is named, with why", toast, "Not updated: Held, a proposed change quotes one of its links. Updated links in 1 document.");
  same("and the other is done", [await stored("Free.md"), await stored("Held.md")], ["See [[Goal]].\n", "See [[Target]].\n"]);

  // ---- a second rename before the answer ----
  await write("Draft.md", "x\n");
  await write("Uses.md", "[[Draft]]\n");
  await inList("Uses.md");
  await move("f:Draft.md", "Final.md");
  await soon("asked", asked);
  await send("POST", "api/move", { old: "Final.md", new: "Finally.md" });
  await answer("Update links");
  await soon("refused, and said", toast, "No links were updated: it has been moved again");
  same("with nothing written", await stored("Uses.md"), "[[Draft]]\n");

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
