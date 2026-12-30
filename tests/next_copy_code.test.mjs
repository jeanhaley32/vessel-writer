// Browser test: Copy on a block of code (static/next/copy-code.js).
//   node tests/next_copy_code.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextcopy-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_OPENS_IN: "preview" };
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
  const long = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n");
  await send("PUT", "api/doc", { path: "Code.md", content: "# Code\n\nWords.\n\n```go\nfunc main() {\n\tfmt.Println(\"<b>\")\n}\n```\n\nMore `inline` words.\n\n```\n" + long + "\n```\n\n" + "End.\n\n".repeat(40) });
  await send("PUT", "api/doc", { path: "main.go", content: "package main\n\nfunc main() {}\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  for (const how of ["the clipboard", "a copy event"]) {      // the second as over plain HTTP, where there is no clipboard to ask
    const context = await browser.newContext({ viewport: { width: 1400, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] }), page = await context.newPage(), errors = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((none) => { window.read = navigator.clipboard.readText.bind(navigator.clipboard); if (none) navigator.clipboard.writeText = () => Promise.reject(new Error("no")); }, how !== "the clipboard");
    await page.goto(base + "next?doc=Code.md", { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext?.documents.path);
    if (!await page.locator("#preview").isVisible()) await page.click("#preview-toggle button");
    const copy = page.locator(".copy-code"), read = () => page.evaluate(() => window.read());
    await page.locator("#preview p").first().hover();
    same(`${how}: no button on words`, await copy.isVisible(), false);
    await page.locator("#preview pre").first().hover();
    same("one on a block of code", await copy.isVisible(), true);
    await copy.click();
    same("which copies it as written", await read(), 'func main() {\n\tfmt.Println("<b>")\n}');
    same("with the other tabs of a document as they were", await page.evaluate(() => { const box = document.createElement("div");
      box.innerHTML = window.marked.parse("- a\n\t- b\n\n~~~\n\t\tx\ty\n~~~\n\n\tindented\n\nafter"); return [box.querySelectorAll("li li").length, ...[...box.querySelectorAll("pre")].map((p) => p.textContent), /\uE009/.test(box.innerHTML)]; }),
      [1, "\t\tx\ty\n", "indented\n", false]);
    same("and says so, for a moment", [await copy.innerText(), await until(() => copy.innerText(), "Copy")], ["Copied", "Copy"]);
    await page.locator("#preview p code").hover();
    same("not on code in a line", await copy.isVisible(), false);
    await page.locator("#preview pre").nth(1).evaluate((el) => { document.querySelector("#preview").scrollTop += el.getBoundingClientRect().top + 300; });
    await page.mouse.move(500, 400); await page.mouse.move(510, 410);
    const at = await copy.boundingBox();
    same("in a long block it stays in sight", !!at && at.y > 80 && at.y < 200, true);
    await copy.click();
    same("and copies all of it", (await read()).split("\n").length, 80);
    await page.evaluate(() => window.vesselNext.documents.open("main.go"));
    await until(() => page.evaluate(() => window.vesselNext.documents.path), "main.go");
    if (!await page.locator("#preview").isVisible()) await page.click("#preview-toggle button");
    await page.locator("#preview pre").hover();
    await copy.click();
    same("a file of code whole", await read(), "package main\n\nfunc main() {}");
    if (shots) await page.screenshot({ path: path.join(shots, "copy.png") });
    same("no errors", errors, []);
    await context.close();
  }
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
