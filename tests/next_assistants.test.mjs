// Browser test: several assistants (static/next/assistants.js, backend/personas.py): the owner's list, and names. All invented.
//   node tests/next_assistants.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextassist-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_OWNER_NAME: "Sam", WRITER_OPENS_IN: "edit" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN", "WRITER_RELAY_CHAT"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body, key) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(key && { Authorization: "Bearer " + key }) }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Plan.md", content: "# Plan\n\nThe first line.\n\nThe second line.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Plan.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  const people = () => page.locator(".assistants .person").evaluateAll((all) => all.map((el) => [el.querySelector("b").textContent, el.querySelector(".who span").textContent]));
  const open = async () => { await page.click("#view button"); await page.click('#view [value="assistants"]'); await page.waitForSelector(".assistants .people > *"); };
  const press = (label) => page.locator(".assistants .person").first().getByRole("button", { name: label, exact: true }).click();

  // ---- the list ----
  await open();
  same("nobody yet", await page.locator(".assistants .none").isVisible(), true);
  await page.fill('.assistants [aria-label="Name"]', "Ada");
  await page.fill('.assistants [aria-label="What it is for"]', "Reviews plans");
  await page.keyboard.press("Enter");
  same("one is added", await until(people, [["Ada", "has not signed in yet"]]), [["Ada", "has not signed in yet"]]);
  const key = await page.locator(".assistants .key").innerText();
  same("with its key, which is good", [key.startsWith("vwp_"), (await send("GET", "api/me", undefined, key)).name], [true, "Ada"]);
  if (shots) await page.screenshot({ path: path.join(shots, "assistants.png") });
  await page.fill('.assistants [aria-label="Name"]', "ada");
  await page.keyboard.press("Enter");
  same("a name is there once", await until(() => page.locator(".assistants [role=alert]").innerText(), "there is an assistant with that name already"), "there is an assistant with that name already");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".assistants", { state: "hidden" });
  same("the key does not stay in the page", await page.locator(".assistants .key").count(), 0);

  // ---- its name, and an answer to it ----
  await send("POST", "api/comments", { path: "Plan.md", quote: "The first line.", text: "Is this the first?" }, key);
  await send("POST", "api/comments", { path: "Plan.md", quote: "The second line.", text: "From the first assistant." });
  const names = () => page.locator(".comments:visible .thread .message .who b").allTextContents();
  await page.locator(".comments:visible .fold-all button").first().waitFor();
  await page.locator('.comments:visible .fold-all [data-fold=""]').click();
  same("a comment has the name of who wrote it", await until(names, ["Ada", "Helper"]), ["Ada", "Helper"]);
  await page.locator(".comments:visible .thread textarea").first().fill("It is.");
  await page.locator(".comments:visible .thread").first().getByRole("button", { name: "Reply" }).click();
  same("the answer waits for it", await until(async () => (await send("GET", "api/inbox", undefined, key)).waiting.map((w) => w.thread.map((m) => [m.who, m.text])), [[["Ada", "Is this the first?"], ["Sam", "It is."]]]), [[["Ada", "Is this the first?"], ["Sam", "It is."]]]);
  await open();
  same("which the list says", (await people())[0][1], "here now · 1 waiting for an answer");
  await page.keyboard.press("Escape");
  await send("PUT", "api/doc", { path: "Plan.md", content: "# Plan\n\nThe first line.\n\nThe second line.\n\nA third.\n", external: true }, key);
  await page.click("#versions button");
  same("an earlier version says who wrote in it", await until(() => page.locator(".versions small").first().innerText(), "with Ada · current"), "with Ada · current");
  await page.keyboard.press("Escape");

  // ---- off, a new key, gone ----
  await open();
  await press("Switch off");
  same("switched off, its key is refused", await until(() => send("GET", "api/me", undefined, key), 401), 401);
  await press("Switch on");
  await until(() => send("GET", "api/me", undefined, key).then((r) => r.name), "Ada");
  await press("New key");
  const second = await until(async () => (await page.locator(".assistants .key").innerText()) !== key, true) && await page.locator(".assistants .key").innerText();
  same("a new key takes the place of the old", [await send("GET", "api/me", undefined, key), (await send("GET", "api/me", undefined, second)).name], [401, "Ada"]);
  await press("Remove");
  same("removing asks once more", [(await people()).length, await page.locator(".assistants .danger").innerText()], [1, "Yes, remove"]);
  await press("Yes, remove");
  same("and then it is gone", await until(async () => [await page.locator(".assistants .none").isVisible(), await send("GET", "api/me", undefined, second)], [true, 401]), [true, 401]);
  await page.keyboard.press("Escape");
  same("but not its name on what it wrote", (await names())[0], "Ada");
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
