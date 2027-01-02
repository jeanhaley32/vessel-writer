// Browser test: two pages are typed into without a pause while the server is stopped and started again: nothing is lost, nothing is
// there twice, and both pages stay on the same session. And what was typed into a page that is closed at once is stored.
//   node tests/next_restart.test.mjs <playwright-core dir> <chromium>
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
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "restart-")), base = `http://127.0.0.1:${port}/`;
let server;
const start = async () => {
  server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "2"], { cwd: REPO, stdio: "ignore",
    env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_OPENS_IN: "edit" } });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + "api/tree")).ok) return; } catch {} await pause(250); }
  throw new Error("the server did not start");
};
const stop = (signal) => new Promise((ok) => { server.once("exit", ok); server.kill(signal); });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (name) => (await send("GET", "api/doc?path=" + encodeURIComponent(name))).content;
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
let browser;
try {
  await start();
  browser = await chromium.launch({ executablePath: chromiumPath });
  const open = async (name) => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(base + "next?doc=" + encodeURIComponent(name));
    await page.waitForFunction(() => window.vesselNext?.documents.path && document.querySelector(".cm-content"));
    return page;
  };
  await send("PUT", "api/doc", { path: "two.md", content: "Top: \n\nmiddle\n\nEnd: " });
  const pages = [await open("two.md"), await open("two.md")], words = [[], []];
  await pages[0].click(".cm-line >> nth=0"); await pages[0].keyboard.press("End");
  await pages[1].click(".cm-content"); await pages[1].keyboard.press("Control+End");
  const ids = []; for (const page of pages) ids.push(await page.evaluate(() => window.vesselNext.documents.active.id));
  let typing = true;
  const typist = async (k) => {
    for (let n = 0; typing; n++) { const word = `${"ab"[k]}${n}. `; await pages[k].keyboard.type(word, { delay: 25 }); words[k].push(word.trim()); }
  };
  const typed = Promise.all([typist(0), typist(1)]);
  for (let n = 0; n < 3; n++) { await pause(2500); await stop("SIGTERM"); await pause(700); await start(); }
  await pause(1500); typing = false; await typed;
  const want = `Top: ${words[0].join(" ")} \n\nmiddle\n\nEnd: ${words[1].join(" ")} `;
  for (let i = 0; i < 300 && await stored("two.md") !== want; i++) await pause(100);
  same("two people typing through three restarts: everything once, in its place", await stored("two.md"), want);
  const active = (page, what) => page.evaluate((w) => window.vesselNext.documents.active[w], what);
  for (const page of pages) same("and the page shows the same", await active(page, "content"), want);
  same("on the sessions they had", [await active(pages[0], "id"), await active(pages[1], "id")], ids);
  same("the kept sessions are gone once read", fs.existsSync(root + "/state/live-sessions.json"), false);

  await send("PUT", "api/doc", { path: "shut.md", content: "start" });
  const page = await open("shut.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  await page.keyboard.type(" and the last words");
  await pause(150);
  await page.close();
  for (let i = 0; i < 100 && await stored("shut.md") !== "start and the last words"; i++) await pause(100);
  same("typed, and the page closed at once: the server stores it", await stored("shut.md"), "start and the last words");
} finally { await browser?.close(); server.kill("SIGKILL"); fs.rmSync(root, { recursive: true, force: true }); }
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
