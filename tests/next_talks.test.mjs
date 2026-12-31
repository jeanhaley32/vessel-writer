// Browser test: the chat with each named assistant (static/next/talks.js, backend/extensions/talks.py), beside the one over a stand-in relay. All invented.
//   node tests/next_talks.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

// The relay: numbered replies, kept for a stream that asks for those after a number.
const relay = { up: true, sends: "ok", sent: [], unsent: [], replies: [], open: new Set() };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
const event = ({ id, text, ts }) => `id: ${id}\ndata: ${JSON.stringify({ text, ts })}\n\n`;
const relayServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (!relay.up) return res.writeHead(502, CORS).end();
  if (url.pathname === "/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", ...CORS }).write(": hello\n\n");
    const after = Number(req.headers["last-event-id"] || url.searchParams.get("after"));      // as relayd does
    if (after) for (const r of relay.replies) if (r.id > after) res.write(event(r));
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (relay.sends === "refuse") { relay.unsent.push(JSON.parse(raw)); return res.writeHead(403, CORS).end(); }
    if (relay.sends === "hold") return relay.unsent.push(JSON.parse(raw));      // never answered
    if (relay.sends === "drop once") { relay.sends = "ok"; relay.sent.push(JSON.parse(raw)); return res.writeHead(503, CORS).end(); }
    relay.sent.push(JSON.parse(raw));
    res.writeHead(200, CORS).end("{}");
  });
});
await new Promise((ok) => relayServer.listen(0, "127.0.0.1", ok));
function reply(text) {
  const r = { id: relay.replies.length + 1, text, ts: new Date().toISOString() };
  relay.replies.push(r);
  for (const res of relay.open) res.write(event(r));
}
function down() { relay.up = false; for (const res of relay.open) res.destroy(); }

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nexttalks-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: `http://127.0.0.1:${relayServer.address().port}`, WRITER_ASSISTANT_NAME: "Helper", WRITER_OWNER_NAME: "Sam", WRITER_OPENS_IN: "edit" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body, key) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(key && { Authorization: "Bearer " + key }) }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Plan.md", content: "# Plan\n\nThe first line.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async (on) => { await on.goto(base + "next?doc=Plan.md", { waitUntil: "load" }); await on.waitForFunction(() => window.vesselNext?.documents.path); };
  await open(page);
  if (!await page.locator(".chat").isVisible()) await page.click('.top [data-part="chat"]');
  await until(() => page.locator(".chat .state").innerText(), "Connected");
  same("alone there is no switch", await page.locator(".chat-with").isVisible(), false);
  const ada = await send("POST", "api/personas", { name: "Ada" }), ident = ada.persona.id;
  const names = () => page.locator(".chat-with button").evaluateAll((all) => all.map((b) => [b.textContent, b.getAttribute("aria-pressed") === "true", !b.querySelector("i").hidden]));
  same("with another there is", await until(names, [["Helper", true, false], ["Ada", false, false]]), [["Helper", true, false], ["Ada", false, false]]);
  const box = page.locator(".chat textarea"), said = () => page.locator(".talk .said").evaluateAll((all) => all.map((el) => [el.classList.contains("you") ? "you" : getComputedStyle(el, "::before").content, el.innerText.trim()]));
  const pick = (name, on = page) => on.locator(".chat-with button", { hasText: name }).click();
  const answer = (text) => send("POST", "api/talks/" + ident, { text }, ada.key);

  // ---- one, then the other ----
  await box.fill("to the first");
  await page.keyboard.press("Enter");
  await box.fill("half for Helper");
  await pick("Ada");
  same("the other's is empty, and so is the box", [await said(), await box.inputValue()], [[], ""]);
  await page.keyboard.type("What is this?");
  await page.keyboard.press("Enter");
  same("it has gone to Ada alone", await until(async () => [(await send("GET", "api/inbox", undefined, ada.key)).waiting.map((w) => [w.kind, w.thread[0].text, w.thread[0].doc]), relay.sent.map((m) => m.text)],
    [[["chat", "What is this?", "Plan.md"]], ["to the first"]]), [[["chat", "What is this?", "Plan.md"]], ["to the first"]]);
  same("which is said", await until(() => page.locator(".chat .state").innerText(), "Ada has your message…"), "Ada has your message…");
  await answer("A **plan**.");
  same("the answer has Ada's name", await until(said, [["you", "What is this?"], ['"Ada"', "A plan."]]), [["you", "What is this?"], ['"Ada"', "A plan."]]);
  same("and was seen", [await until(async () => (await send("GET", "api/talks")).unseen, {}), await until(() => page.locator(".chat .state").innerText(), "Ada answers here")], [{}, "Ada answers here"]);
  if (shots) await page.screenshot({ path: path.join(shots, "talks.png") });

  // ---- the one that is not on show ----
  reply("From the first");
  same("a dot on the other's name", await until(names, [["Helper", false, true], ["Ada", true, false]]), [["Helper", false, true], ["Ada", true, false]]);
  await box.fill("Later?");
  await page.keyboard.press("Enter");
  await pick("Helper");
  same("back, with what was half written", [await said(), await box.inputValue(), (await names())[0]], [[["you", "to the first"], ['"Helper"', "From the first"]], "half for Helper", ["Helper", true, false]]);
  await until(async () => (await send("GET", "api/inbox", undefined, ada.key)).waiting.length, 1);
  await answer("Yes.");
  same("Ada's answer is a dot", await until(names, [["Helper", true, false], ["Ada", false, true]]), [["Helper", true, false], ["Ada", false, true]]);
  same("and not in this conversation", (await said()).length, 2);
  await page.reload();
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("which stays after a reload", await until(names, [["Helper", true, false], ["Ada", false, true]]), [["Helper", true, false], ["Ada", false, true]]);
  await pick("Ada");
  same("until it is seen", await until(async () => [(await said()).length, (await names())[1][2], (await send("GET", "api/talks")).unseen], [4, false, {}]), [4, false, {}]);
  await page.reload();
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("the one chosen stays chosen", await until(async () => [(await names())[1], (await said()).length], [["Ada", true, false], 4]), [["Ada", true, false], 4]);

  // ---- a message that does not go ----
  await page.route("**/api/talks/" + ident, (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await box.fill("Lost?");
  await page.keyboard.press("Enter");
  await page.locator(".talk .failed button").waitFor();
  await page.reload();
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("it is still there after a reload, and said not to have gone", await until(async () => [(await said()).at(-1)[1].startsWith("Lost?"), await page.locator(".talk .failed").innerText()], [true, "Not sent. Send again"]), [true, "Not sent. Send again"]);
  await page.unroute("**/api/talks/" + ident);
  await page.locator(".talk .failed button").click();
  same("goes when it is sent again, once", await until(async () => (await send("GET", "api/talks/" + ident)).messages.filter((m) => m.text === "Lost?").length, 1), 1);
  same("with nothing left to press", await until(() => page.locator(".talk .failed").count(), 0), 0);
  same("or kept", await until(() => page.evaluate(() => localStorage.getItem("vwn_talk_unsent")), "{}"), "{}");

  // ---- one whose page went while it was under way, and that did arrive ----
  await page.evaluate(([id, m]) => localStorage.setItem("vwn_talk_unsent", JSON.stringify({ [id]: [m] })), [ident, { role: "user", text: "Arrived", quote: "", t: Date.now(), status: "sending", id: "arrived1" }]);
  await send("POST", "api/talks/" + ident, { id: "arrived1", text: "Arrived" });
  await page.reload();
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  same("is there once, as sent", await until(async () => [(await said()).filter(([, text]) => text.startsWith("Arrived")).length, await page.locator(".talk .failed").count(), await page.evaluate(() => localStorage.getItem("vwn_talk_unsent"))], [1, 0, "{}"]), [1, 0, "{}"]);

  // ---- on a phone ----
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  phone.on("pageerror", (e) => errors.push(e.message));
  await open(phone);
  await phone.locator('.tabbar [data-tab="chat"]').tap();
  await phone.locator(".chat-with button", { hasText: "Ada" }).tap();
  same("the phone's bar says who it is with", await until(() => phone.locator('.tabbar [data-tab="chat"] span').innerText(), "Ada"), "Ada");
  same("with the same conversation", await until(() => phone.locator(".talk .said").count(), 6), 6);
  if (shots) { await pause(500); await phone.screenshot({ path: path.join(shots, "talks-phone.png") }); }

  await send("POST", "api/personas/" + ident, { off: true });
  same("switched off, the chat is the first one's again", await until(async () => [await page.locator(".chat-with").isVisible(), (await said()).length], [false, 2]), [false, 2]);
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
