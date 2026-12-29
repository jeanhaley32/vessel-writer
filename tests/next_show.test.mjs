// Browser test: the assistant showing a passage in the next page (static/next/show.js).
//   node tests/next_show.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextshow-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: "ws://127.0.0.1:9/", WRITER_ASSISTANT_NAME: "Helper" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };

const FILLER = Array.from({ length: 60 }, (_, i) => `Filler paragraph ${i}.`).join("\n\n");
const TEXT = `# Note\n\n${FILLER}\n\n## Far part\n\nThe quick **brown** fox.\n\n- first item\n- second item to see\n\n## After\n\n${FILLER}\n\nThe end.\n`;
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: TEXT });
  await send("PUT", "api/doc", { path: "Other.md", content: "Another document.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Other.md");
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Other.md");
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = () => page.evaluate(() => window.vesselNext.documents.path);
  const box = page.locator(".chat textarea");
  const chat = async () => { if (!await box.isVisible()) await page.click('.top [data-part="chat"]'); await box.click(); };
  const inChat = () => page.evaluate(() => !!document.activeElement?.closest(".chat"));
  const numbers = (where) => page.$$eval(`${where} [data-shown]`, (els) => els.map((e) => e.dataset.shown));
  const onScreen = (selector) => page.$eval(selector, (e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight / 2; });
  const passages = [{ quote: "brown** fox" }, { quote: "second item" }, { quote: "no such words" }];
  const show = async (body) => { const out = await send("POST", "api/show", body); await pause(900); return out; };

  // ---- not in the chat: nothing happens ----
  await page.click(".cm-content");
  await show({ path: "Note.md", passages });
  same("with the focus in the document nothing moves", [await open(), await page.locator("[data-shown]").count()], ["Other.md", 0]);

  // ---- in the chat ----
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  await chat();
  await box.fill("half a message");
  const out = await show({ path: "Note.md", passages });
  same("what was found is said", out.passages.map((p) => p.found), [true, true, false]);
  same("the document opens", await open(), "Note.md");
  same("the chat keeps its focus and its text", [await inChat(), await box.inputValue()], [true, "half a message"]);
  same("what was typed in the document left is saved", (await send("GET", "api/doc?path=Other.md")).content, "Another document.\n typed");
  if (await page.locator("#preview").isHidden()) await page.click("#preview-toggle button");
  await chat();
  await show({ path: "Note.md", passages });
  same("two numbered in the rendered view", await numbers("#preview"), ["1", "2"]);
  same("and in sight", await onScreen("#preview mark.next-shown"), true);
  same("the rest is dimmed and theirs is not", await page.$$eval("#preview > *", (els) => [getComputedStyle(els[0]).opacity, getComputedStyle(els.find((e) => e.querySelector("[data-shown]"))).opacity]), ["0.38", "1"]);
  await shot("rendered-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("rendered-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.click("#preview-toggle button");
  await chat();
  await show({ path: "Note.md", passages });
  same("two numbered in the editor", await numbers(".cm-content"), ["1", "2"]);
  same("in sight there too", await onScreen(".cm-shown"), true);
  same("the text is as it was", await page.evaluate(() => window.vesselNext.documents.active.content), TEXT);
  await shot("editor");
  await page.click(".cm-line >> text=quick");
  same("it stays when the document is clicked", await numbers(".cm-content"), ["1", "2"]);
  await page.keyboard.press("Escape");
  same("Escape brings the rest back", await page.locator("[data-shown], .cm-showing").count(), 0);
  await chat();
  await show({ path: "Note.md", heading: "far part" });
  same("a heading leaves its section bright", await page.$$eval(".cm-shown-line", (els) => [els[0].textContent, els.some((e) => e.textContent === "## After")]), ["## Far part", false]);
  await page.goBack();
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md").catch(() => {});
  same("Back goes where they were", await open(), "Other.md");
  await page.evaluate(() => window.vesselNext.documents.open("Note.md"));
  await page.click(".cm-content");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Control+Alt+m");
  await page.locator(".comments .composer textarea").fill("half a comment");
  await show({ path: "Other.md" });
  same("a half-written comment keeps the page where it is", [await open(), await page.locator(".comments .composer textarea").inputValue()], ["Note.md", "half a comment"]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? JSON.stringify(failures, null, 1) : "all passed");
process.exit(failures.length ? 1 : 0);
