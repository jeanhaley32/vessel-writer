// Browser test: in an open document a comment's mark follows text that is reworded from outside, through an edit or a
// whole new text, and typing in the tab meanwhile is kept.
//   node tests/comment_follow.test.mjs <playwright-core dir> <chromium>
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
const root = fs.mkdtempSync(path.join(tmpdir(), "follow-")), base = `http://127.0.0.1:${port}/`;
const app = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren", LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
});
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const failures = [];
const same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await new Promise((ok) => setTimeout(ok, 250)); }
  const doc = "a.md", get = () => send("GET", "api/doc?path=" + doc);
  await send("PUT", "api/doc", { path: doc, content: "# Title\n\nThe first remark is here.\n\nThe second one is there.\n" });
  const first = (await send("POST", "api/comments", { path: doc, text: "one", quote: "first remark", author: "rodin" })).id;
  const second = (await send("POST", "api/comments", { path: doc, text: "two", quote: "The second one is there.", author: "rodin" })).id;
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselWriter);
  await page.evaluate(() => window.vesselWriter.openDoc("a.md"));
  const marked = (id) => page.evaluate((i) => [...document.querySelectorAll(`.cm-content [data-comment="${i}"]`)].map((n) => n.textContent).join(""), id);
  const until = async (what, id, want) => {
    await page.waitForFunction(([i, w]) => [...document.querySelectorAll(`.cm-content [data-comment="${i}"]`)].map((n) => n.textContent).join("") === w, [id, want], { timeout: 6000 }).catch(() => {});
    same(what, await marked(id), want);
  };
  await until("marked when opened", first, "first remark");
  const edited = await send("POST", "api/doc/edit", { path: doc, ops: [{ op: "replace", anchor: "first remark", text: "opening thought" }] });
  same("the edit says where the comment went", edited.moved_comments, [{ id: first, quote: "opening thought" }]);
  await until("the mark is on the new words", first, "opening thought");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed here.");
  await page.waitForTimeout(2500);
  const read = await get();
  const replaced = await send("POST", "api/doc/replace", { path: doc, base_hash: read.hash, content: read.content.replace("opening thought", "beginning").replace("The second one is there.", "Another sentence entirely.") });
  same("replaced", replaced.changed, true);
  await until("the first mark follows a whole new text", first, "beginning");
  await until("so does the second", second, "Another sentence entirely.");
  await page.waitForTimeout(1500);
  same("the typing is still there", (await get()).content.includes("Typed here."), true);
  const kept = (await send("GET", "api/comments?path=" + doc)).comments;
  same("nothing is left marked as lost", kept.map((c) => [c.quote, "detached_at" in c]), [["beginning", false], ["Another sentence entirely.", false]]);
  await page.reload({ waitUntil: "load" });
  await until("both are there after a reload", second, "Another sentence entirely.");
  same("no page errors", errors, []);
} catch (e) { failures.push({ what: "ran to the end", got: String(e) }); }
finally { await browser?.close(); app.kill(); }
if (failures.length) { console.log(JSON.stringify(failures, null, 1)); process.exit(1); }
console.log("ok");
