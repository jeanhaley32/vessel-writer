// Browser test: the next page's bottom bar: what the assistant runs on (assistant-status.js), the "sees your edits"
// switch (listening-switch.js) and what it is doing (activity-line.js), with scratch files for what the server reads and
// a stand-in for tmux.
//   node tests/next_status.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
// Waits for what `read` answers to be `want`, and checks what it was in the end.
async function becomes(what, read, want, ms = 20000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(got = await read()) === JSON.stringify(want)) break;
  same(what, got, want);
}

// The chat relay (only its stream is wanted here) and the hook listening sends to.
const injected = [];
const other = http.createServer((req, res) => {
  if (req.url.startsWith("/stream")) return void res.writeHead(200, { "content-type": "text/event-stream", "access-control-allow-origin": "*" }).write(": hello\n\n");
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { injected.push(raw); res.writeHead(200).end("{}"); });
});
await new Promise((ok) => other.listen(0, "127.0.0.1", ok));
const elsewhere = `http://127.0.0.1:${other.address().port}`;

// What the server reads about the assistant, and a tmux that takes what is typed and answers as the terminal would.
const root = fs.mkdtempSync(path.join(tmpdir(), "nextstatus-"));
const file = (name) => path.join(root, name);
fs.mkdirSync(file("session")); fs.mkdirSync(file("bin"));
const RULE = "─".repeat(40), terminal = (prompt = "", under = "") => fs.writeFileSync(file("pane"), `${RULE}\n❯ ${prompt}\n${RULE}\n${under}`);
terminal();
fs.writeFileSync(file("typed"), "");
fs.writeFileSync(file("bin/tmux"), `#!/bin/sh
case "$1" in
  capture-pane) cat "${file("pane")}" ;;
  send-keys) if [ "$4" = "Escape" ]; then echo Escape >> "${file("typed")}"; elif [ "$4" = "-l" ]; then echo "$5" >> "${file("typed")}"; else
      last=$(tail -n 1 "${file("typed")}"); kind=\${last%% *}; sed -i "1i Set \${kind#/} to \${last#* }" "${file("pane")}"; fi ;;
esac
`, { mode: 0o755 });
const typed = () => fs.readFileSync(file("typed"), "utf8").split("\n").filter(Boolean);
const record = (content, more = {}) => fs.appendFileSync(file("session/t.jsonl"), JSON.stringify({ type: "assistant", ...more, message: { ...more.message, content } }) + "\n");
record([], { effort: "high", message: { model: "claude-opus-5-6" } });
const week = new Date(Date.now() + 3 * 86400e3).toISOString();
fs.writeFileSync(file("usage.json"), JSON.stringify({ week: { used: 43, resets_at: week }, session: { used: 90 }, context: { used: 30, at: Date.now() / 1000 }, at: Date.now() / 1000 }));
const all = ["low", "medium", "high", "xhigh", "max"];
fs.writeFileSync(file("models.json"), JSON.stringify({ models: [
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", created: "2026-12-21", efforts: all },
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", created: "2026-12-01", efforts: all },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", created: "2026-09-01", efforts: ["low", "high"] }] }));

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const servers = new Set();
async function start(port, more = {}) {
  const env = { ...process.env, PATH: `${file("bin")}:${process.env.PATH}`, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log",
    WRITER_ASSISTANT_NAME: "Rodin", WRITER_RELAY_CHAT: elsewhere, LISTEN_INJECT_URL: elsewhere + "/inject", LISTEN_SETTLE_S: "5", LISTEN_MIN_INTERVAL_S: "0",
    ACTIVITY_ENABLED: "1", ACTIVITY_PROJECT_DIR: file("session"), WRITER_USAGE_FILE: file("usage.json"), WRITER_MODELS_FILE: file("models.json"),
    WRITER_ASSISTANT_TMUX: "scratch", WRITER_ASSISTANT_TMUX_SOCKET: "", ...more };
  const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
  servers.add(server);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/tree`)).ok) return server; } catch {} await pause(250); }
  throw new Error("the server did not start");
}
const stop = (server) => new Promise((ok) => { servers.delete(server); server.once("exit", ok); server.kill("SIGKILL"); });

const port = await freePort(), base = `http://127.0.0.1:${port}/`;
const send = async (method, url, body) => (await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
const listening = async () => (await send("GET", "api/listening")).listening;
let browser;
try {
  let server = await start(port);
  await send("PUT", "api/doc", { path: "Note.md", content: "# Note\n\nThe quick brown fox.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  const errors = [], page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => {
    await page.waitForFunction(() => window.vesselNext?.documents.path);
    await page.waitForSelector(".status .listening:not([hidden])");
    await page.waitForSelector("#assistant:not([hidden])", { state: "attached" });
    await page.waitForSelector(".status .activity:not([hidden]) #feed:not([hidden])", { state: "attached" });
  };
  await page.goto(base + "next?doc=Note.md", { waitUntil: "load" });
  await open();
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const text = (selector) => page.locator(selector).innerText().then((t) => t.replace(/\s+/g, " ").trim());

  // ---- what it runs on ----
  const button = () => page.locator(".assistant-btn span").allInnerTexts();
  await becomes("the figures in the bar", button, ["Opus 5.6", "High", "57% left", "70% context left"]);
  same("little left of the session's usage is marked", await page.locator(".assistant-btn.low").count(), 1);
  await page.click(".assistant-btn");
  await page.waitForSelector(".assistant-menu ui-meter");
  same("a meter for each", await page.locator(".assistant-menu .meter").evaluateAll((all) => all.map((m) => [m.querySelector("ui-meter-label").textContent,
    m.querySelector("ui-meter-value").textContent, m.querySelector("ui-meter").getAttribute("aria-valuenow"), m.classList.contains("low")])),
  [["This conversation's context", "70% left", "70", false], ["This week", "57% left", "57", false], ["This session (5 hours)", "10% left", "10", true]]);
  same("and when the week renews", (await text(".assistant-menu .meter:nth-of-type(2) small")).startsWith("Renews "), true);
  const radio = (name) => page.getByRole("radio", { name, exact: true });
  const choice = (name) => page.locator(".assistant-menu .choice", { hasText: new RegExp(`^${name}$`) });
  same("what is in use is checked", [await radio("Opus 5.6").getAttribute("aria-checked"), await radio("High").getAttribute("aria-checked")], ["true", "true"]);
  same("older models apart", await text('.assistant-menu ui-radio-group[aria-label="Earlier models"]'), "Sonnet 5.5");
  await shot("assistant");
  same("the popover's words wrap", await page.locator(".assistant-menu").evaluate((menu) => menu.scrollWidth <= menu.clientWidth), true);

  await radio("Opus 5.6").focus(); await page.keyboard.press("ArrowRight"); await pause(600);
  same("arrow keys only move, nothing is typed", [typed(), await radio("Opus 5.6").getAttribute("aria-checked")], [[], "true"]);
  await page.keyboard.press("Space");      // the arrow left the focus on the next one
  await becomes("a model chosen reaches the terminal", async () => typed(), ["/model claude-sonnet-5-6"]);
  await becomes("and is said", () => text(".assistant-menu .note"), "Sonnet 5.6 from Rodin's next step on.");
  same("and shown, before the transcript names it", [(await button())[0], await radio("Sonnet 5.6").getAttribute("aria-checked")], ["Sonnet 5.6", "true"]);
  await choice("Low").click();
  await becomes("an effort too", async () => typed().at(-1), "/effort low");
  await becomes("and is said", () => text(".assistant-menu .note"), "Low effort from Rodin's next step on.");
  same("both stay shown", (await button()).slice(0, 2), ["Sonnet 5.6", "Low"]);
  terminal("half a thought");
  await choice("Max").click();
  await becomes("a refusal is said", () => text(".assistant-menu .note"), "Not changed: something is typed or being asked in the terminal; finish that first.");
  same("and nothing changes", [(await button())[1], await radio("Low").getAttribute("aria-checked"), typed().length], ["Low", "true", 2]);
  same("the popover is still open", await page.locator(".assistant-menu").isVisible(), true);
  terminal();
  await page.keyboard.press("Escape");
  await becomes("Escape closes it", () => page.locator(".assistant-menu").isVisible(), false);

  // ---- the switch ----
  const shown = async () => [await page.locator(".listening b").innerText(), await page.locator(".listening ui-switch").getAttribute("aria-checked")];
  const look = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await becomes("off to begin with", shown, ["Off", "false"]);
  same("by the assistant's name", await text(".listening .who"), "Rodin sees your edits:");
  await send("PUT", "api/listening", { listening: true }); await look();
  await becomes("changed elsewhere, it follows", shown, ["On", "true"]);
  await page.click(".listening ui-switch");
  await becomes("a press reaches the server", listening, false);
  await becomes("and is shown", shown, ["Off", "false"]);

  let release;
  const held = new Promise((ok) => { release = ok; });
  await page.route("**/api/listening", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await held;
    await route.fulfill({ json: await send("GET", "api/listening") });      // the server did not take it
  });
  await page.click(".listening .who");
  await pause(400);
  same("a press alone moves nothing", await shown(), ["Off", "false"]);
  release(); await pause(400);
  same("and it shows what the server answered", await shown(), ["Off", "false"]);
  await page.unroute("**/api/listening");

  await stop(server);
  await look();
  await becomes("unknown while the server cannot be asked", shown, ["Unknown", "false"]);
  same("and marked so", await page.locator(".listening").getAttribute("data-state"), "unknown");
  await shot("unknown");
  server = await start(port);
  await look();
  await becomes("and known again after", shown, ["Off", "false"]);

  // ---- what it is doing ----
  const doing = () => page.locator(".activity .doing").innerText();
  await becomes("idle", doing, "Rodin is idle");
  await becomes("the stream is back", () => page.locator(".feed .conn").textContent(), "live");
  await page.click(".listening ui-switch");
  await becomes("on again", listening, true);
  await page.locator(".cm-line", { hasText: "quick brown" }).click();
  await page.keyboard.press("End"); await page.keyboard.type(" It jumps.");
  await becomes("edits waiting for a pause are queued", doing, "Rodin: queued, waiting for you to pause");
  await becomes("once sent, it is reading", doing, "Rodin is reading");
  same("they were sent", injected.map((body) => JSON.parse(body).text.includes("It jumps.")), [true]);
  await pause(1500);      // activity times are whole seconds
  record([{ type: "text", text: "Read it." }]);
  await becomes("until it says something", doing, "Rodin is idle");

  await page.locator(".cm-line", { hasText: "quick brown" }).click();
  await page.click("#feed ui-popover-trigger button");
  await page.waitForSelector(".feed .rows");
  same("opening the feed leaves the cursor in the document", await page.evaluate(() => !!document.activeElement.closest(".cm-content")), true);
  record([{ type: "thinking", thinking: "Let me look." }, { type: "tool_use", name: "Bash", input: { command: "ls <img src=x onerror=window.hit=1>" } },
    { type: "text", text: "<b>Done</b>" }]);
  const rows = () => page.locator(".feed .row").evaluateAll((all) => all.map((r) => [r.querySelector(".tag").textContent, r.querySelector(".text").textContent]));
  await becomes("events show in the feed", async () => (await rows()).slice(-3),
    [["thinks", "Let me look."], ["Bash", "ls <img src=x onerror=window.hit=1>"], ["says", "<b>Done</b>"]]);
  same("as text", [await page.locator(".feed .rows :is(img, b)").count(), await page.evaluate(() => window.hit)], [0, undefined]);
  await page.keyboard.type("x");
  await page.click("#words");
  same("it stays open while you write", await page.locator(".feed").isVisible(), true);
  await page.keyboard.press("Control+k");
  await page.waitForSelector(".palette", { state: "visible" });
  await page.keyboard.press("Escape");
  await becomes("the palette opens and closes over it", async () => [await page.locator(".palette").isVisible(), await page.locator(".feed").isVisible()], [false, true]);
  await page.click(".assistant-btn");
  await page.waitForSelector(".assistant-menu ui-meter");
  same("beside the other popover", [await page.locator(".feed").isVisible(), await page.locator(".assistant-menu").isVisible()], [true, true]);
  await shot("feed");
  await page.keyboard.press("Escape");
  await becomes("Escape closes only the one on top", async () => [await page.locator(".assistant-menu").isVisible(), await page.locator(".feed").isVisible()], [false, true]);
  await page.reload({ waitUntil: "load" });
  await open();
  await becomes("and is open again after a reload", () => page.locator(".feed").isVisible(), true);
  await page.click(".feed ui-popover-close button");
  await becomes("closed by its button", () => page.locator(".feed").isVisible(), false);
  same("and remembered so", await page.evaluate(() => localStorage.getItem("vw_rail_open")), "false");
  await page.click("#feed ui-popover-trigger button");
  await page.locator(".feed .rows").focus(); await page.keyboard.press("Escape");
  await becomes("or by Escape from inside it", () => page.locator(".feed").isVisible(), false);

  // a phone's width: the bar stays on its line
  await page.setViewportSize({ width: 390, height: 780 });
  await pause(500);
  same("narrow, the bar holds what is in it and the switch keeps its words", await page.locator(".status").evaluate((bar) =>
    [bar.scrollWidth <= bar.clientWidth, bar.querySelector(".who").offsetWidth > 0, bar.querySelector("ui-switch").getBoundingClientRect().right <= innerWidth]),
  [true, true, true]);
  await shot("narrow");
  await page.setViewportSize({ width: 1440, height: 860 });

  // ---- Escape in the chat ----
  if (!await page.locator(".chat textarea").isVisible()) await page.keyboard.press("Control+j");
  await page.evaluate(() => { window.escapes = 0; document.addEventListener("keydown", (e) => { if (e.key === "Escape") window.escapes++; }); });
  const before = typed().length, escape = async () => { await page.focus(".chat textarea"); await page.keyboard.press("Escape"); };
  await page.fill(".chat textarea", "half typed");
  terminal("", "  bypass permissions on · esc to interrupt\n");
  await escape();
  await page.locator(".said.note", { hasText: "You pressed Esc. Stopped." }).waitFor({ timeout: 4000 });
  same("Escape in the chat stops the assistant, and nothing else hears it", [typed().slice(before), await page.evaluate(() => window.escapes), await page.inputValue(".chat textarea")], [["Escape"], 0, "half typed"]);
  await pause(2100);
  terminal();
  await escape();
  await becomes("an idle one is left alone, and the page has the key", () => page.evaluate(() => window.escapes), 1, 4000);
  same("nothing was typed, and that is said", [typed().length, await page.locator(".chat .send span").innerText(), await page.locator(".said.note").count()], [before + 1, "Nothing to stop", 1]);
  await becomes("for a moment", () => page.locator(".chat .send span").innerText(), "Shift Enter for a new line", 4000);
  await shot("escape");

  // ---- switched off, and no relay ----
  await send("POST", "api/features", { set: { listening: false, status: false, activity: false } });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  await pause(1500);
  same("parts switched off are not shown", await page.locator(".status .parts > :visible").count(), 0);

  const bare = await freePort();
  await start(bare, { WRITER_RELAY_CHAT: "" });
  const asked = [];
  page.on("request", (r) => { if (/api\/(assistant|listening|activity)/.test(r.url())) asked.push(r.url()); });
  await page.goto(`http://127.0.0.1:${bare}/next`, { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext);
  await pause(1500);
  same("without a relay nothing shows, and nothing is asked", [await page.locator(".status .parts > :visible").count(), asked], [0, []]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  for (const server of servers) server.kill("SIGKILL");
  other.closeAllConnections(); other.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
