// Browser test: what the current page and Wren cut short before sending it keeps no half of an emoji: the quote of a
// comment, and the label of a board edit. (The next page's quotes: next_comments.test.mjs.)
//   node tests/quote_cut.test.mjs <playwright-core dir> <chromium>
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
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "quotecut-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_PAGE: "classic", WRITER_FEATURES_ON: "board", WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log",
    LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_RELAY_CHAT: "" },
});
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function becomes(read, want, ms = 6000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
  return got;
}

const KEPT = "x".repeat(499);      // the emoji after it straddles the cut at 500
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  const open = async (address, doc) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + address, { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselWriter);
    await page.evaluate((d) => window.vesselWriter.openDoc(d), doc);
    await page.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.startsWith("x"));
    await pause(500);      // the comments attach once the editor has joined its session
    return page;
  };

  for (const [ui, address] of [["plain", ""], ["wren", "?ui=wren"]]) {
    for (const view of ["editor", "rendered view"]) {
      const doc = `${ui}-${view[0]}.md`;
      await send("PUT", "api/doc", { path: doc, content: KEPT + "😀 and after.\n" });
      const page = await open(address, doc);
      if (view === "editor") { await page.click("#editor .cm-content"); await page.keyboard.press("Control+a"); }
      else {
        await page.evaluate(() => document.querySelector("#view-btn").click());
        await page.waitForSelector("#preview p");
        await pause(700);      // past the reading view's first refresh
        await page.evaluate(() => getSelection().selectAllChildren(document.querySelector("#preview p")));
      }
      await page.keyboard.press("Control+Alt+m");
      const box = page.locator(ui === "wren" ? "textarea.m4-field[aria-label='Write your comment']" : ".vw-compose textarea");
      await box.fill("a comment"); await box.press(ui === "wren" ? "Tab" : "Control+Enter");
      if (ui === "wren") await page.locator("button.m4-btn.primary", { hasText: "Comment" }).click();
      const quotes = async () => (await send("GET", "api/comments?path=" + doc)).comments?.map((c) => c.quote);
      same(`${ui}, ${view}: the quote keeps no half of an emoji`, await becomes(quotes, [KEPT]), [KEPT]);
      if (view === "editor") {
        const marked = () => page.evaluate(() => [...document.querySelectorAll(".cm-content .cm-comment-mark")].map((n) => n.textContent).join(""));
        same(`${ui}: and it is found in the text`, await becomes(marked, KEPT), KEPT);
      }
      await page.context().close();
    }
  }

  // a move of a note on a board is labelled with its words, cut to the board's limit
  const NOTE = "a".repeat(43);      // "you: move note " and these leave one unit: half of the emoji
  await send("PUT", "api/doc", { path: "board.md", content: "x\n\n```board\n```\n" });
  await send("POST", "api/board/append", { path: "board.md", board: "main", batch: "drawn", ops: [{ op: "node", id: "a", label: "A" }, { op: "note", text: NOTE + "😀", rank: 1 }] });
  const page = await open("", "board.md");
  await page.evaluate(() => window.vesselWriter.setMode("board"));
  await page.locator("#board-pane .bnote").click({ force: true });
  await page.locator('#board-pane .board-tools [data-tool="down"]').click();
  const label = async () => (await send("GET", "api/board?path=board.md&board=main")).ops?.at(-1).batch_label;
  const want = `you: move note ${NOTE}…`;
  same("the label of a board edit keeps no half of an emoji", await becomes(label, want), want);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(failures.map((f) => JSON.stringify(f).replace(/x{20,}/g, "xxx…")).join("\n")); process.exit(1); }
