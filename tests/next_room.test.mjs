// Browser test: the assistants' room (static/next/room.js, backend/extensions/room.py). All invented.
//   node tests/next_room.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextroom-")), base = `http://127.0.0.1:${port}/`;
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
  const lines = Array.from({ length: 80 }, (_, n) => `Paragraph ${n + 1} of the long one.\n`).join("\n");
  await send("PUT", "api/doc", { path: "notes/Long.md", content: "# Long\n\n" + lines });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "next?doc=Plan.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  const button = '.top [data-part="room"]', said = () => page.locator(".room-said").evaluateAll((all) => all.map((el) => [el.querySelector("b").textContent, el.querySelector(":scope > p, .reply").innerText.trim()]));
  const inbox = async () => (await send("GET", "api/inbox", undefined, ada.key)).waiting.map((w) => w.thread.map((m) => m.text));
  await pause(500);
  same("there is no room while there is nobody", await page.locator(button).isVisible(), false);
  const ada = await send("POST", "api/personas", { name: "Ada", about: "Reviews" });
  same("with an assistant there is", await until(() => page.locator(button).isVisible(), true), true);

  // ---- something is found ----
  await send("POST", "api/room", { text: "Two **things** do not fit.", places: [{ path: "notes/Long.md", quote: "Paragraph 70 of the long one." }, { path: "Plan.md" }] }, ada.key);
  same("it is said, with a number", await until(async () => [await page.locator(button + " .count").innerText(), await page.locator(".arrival:visible b, #arrival:visible b").first().innerText()], ["1", "Ada"]), ["1", "Ada"]);
  await page.click(button);
  same("it is there under its name", await until(said, [["Ada", "Two things do not fit."]]), [["Ada", "Two things do not fit."]]);
  same("and has been seen", await until(async () => [await page.locator(button + " .count").isVisible(), (await send("GET", "api/room")).unseen], [false, 0]), [false, 0]);
  if (shots) await page.screenshot({ path: path.join(shots, "room.png") });
  await page.locator(".room .places button").first().click();
  same("a press goes to the words", await until(() => page.evaluate(() => { const r = document.querySelector("#editor .cm-content").getRootNode().getSelection && [...document.querySelectorAll("#editor .cm-line")].find((l) => l.textContent.includes("Paragraph 70 ")); const b = r?.getBoundingClientRect(); return [window.vesselNext.documents.path, !!b && b.top > 0 && b.bottom < innerHeight]; }), ["notes/Long.md", true]), ["notes/Long.md", true]);
  if (shots) { await pause(400); await page.screenshot({ path: path.join(shots, "room-place.png") }); }
  same("the room stays where it was", await page.locator(".room").isVisible(), true);

  // ---- the owner's answers ----
  await page.locator(".room-said .tool").click();
  same("the answer is to that", await page.locator(".room .answering blockquote").innerText(), "Ada: Two things do not fit.");
  await page.keyboard.type("Which two?");
  await page.keyboard.press("Enter");
  same("it waits for Ada", await until(inbox, [["Two **things** do not fit.", "Which two?"]]), [["Two **things** do not fit.", "Which two?"]]);
  same("and says so here", await until(() => page.locator(".room-said.waiting").count(), 1), 1);
  const asked = (await send("GET", "api/room")).messages.at(-1).id;
  await send("POST", "api/room", { text: "The first and the last.", answers: asked }, ada.key);
  same("until it is answered", await until(async () => [(await said()).length, await page.locator(".room-said.waiting").count()], [3, 0]), [3, 0]);
  await page.locator(".room textarea").fill("@Ada read the long one");
  await page.keyboard.press("Enter");
  same("by name, without an answer", await until(inbox, [["@Ada read the long one"]]), [["@Ada read the long one"]]);
  // a slow line: what is typed meanwhile is not wiped when the answer comes
  await page.route("**/api/room", async (route) => { if (route.request().method() === "POST") await pause(700); await route.continue(); });
  await page.locator(".room textarea").fill("Sent slowly.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("half a tho");
  same("what is typed while one is sent stays", await until(async () => [(await said()).length, await page.locator(".room textarea").inputValue()], [5, "half a tho"]), [5, "half a tho"]);
  await page.unroute("**/api/room");
  await page.route("**/api/room", (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await page.locator(".room textarea").fill("Not now");
  await page.keyboard.press("Enter");
  same("what was not sent is put back, and said", await until(async () => [await page.locator(".room .failed").isVisible(), await page.locator(".room textarea").inputValue()], [true, "Not now"]), [true, "Not now"]);
  await page.unroute("**/api/room");
  await page.locator(".room textarea").fill("half a tho");
  await page.reload();
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("a draft is kept, and the room is where it was", await until(async () => [await page.locator(".room textarea").inputValue(), (await said()).length], ["half a tho", 5]), ["half a tho", 5]);

  // ---- on a phone ----
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(base + "next?doc=Plan.md", { waitUntil: "load" });
  await phone.waitForSelector('.tabbar [data-tab="room"]');
  await phone.locator('.tabbar [data-tab="room"]').tap();
  await phone.locator(".room .places button").first().waitFor();
  if (shots) { await pause(500); await phone.screenshot({ path: path.join(shots, "room-phone.png") }); }
  same("no wider than the screen", await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await phone.locator(".room .places button").first().tap();
  same("a press shows the document", await until(() => phone.evaluate(() => [window.vesselNext.documents.path, document.querySelector(".tabbar [data-tab=room]").getAttribute("aria-pressed")]), ["notes/Long.md", "false"]), ["notes/Long.md", "false"]);
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
