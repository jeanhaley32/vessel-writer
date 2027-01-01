// Browser test: the chat over the whole page, and the buttons for that and for its own window (static/next/chat-fill.js, parts.js). All invented.
//   node tests/next_chat_fill.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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

// A relay with forty long replies.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type,last-event-id" }, open = new Set();
const relay = http.createServer((req, res) => {
  if (!req.url.startsWith("/stream")) return res.writeHead(200, CORS).end("{}");
  res.writeHead(200, { "content-type": "text/event-stream", ...CORS }).write(": hello\n\n");
  open.add(res); req.on("close", () => open.delete(res));
});
await new Promise((ok) => relay.listen(0, "127.0.0.1", ok));
const say = (id) => { for (const res of open) res.write(`id: ${id}\ndata: ${JSON.stringify({ text: `Reply ${id}. ` + "These words are here to fill a few lines of a narrow pane. ".repeat(6), ts: new Date().toISOString() })}\n\n`); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextfill-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
    WRITER_RELAY_CHAT: `http://127.0.0.1:${relay.address().port}`, WRITER_ASSISTANT_NAME: "Helper", WRITER_OPENS_IN: "edit" } });
const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Long.md", content: "# Long\n\n" + Array.from({ length: 200 }, (_, i) => `Line ${i}.\n`).join("\n") });
  await send("PUT", "api/doc", { path: "Other.md", content: "# Other\n\nWords.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1400, height: 860 } }), errors = [];
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  await page.goto(base + "next?doc=Long.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Long.md");
  await page.waitForSelector('.chat[data-state="open"]');
  for (let i = 1; i <= 40; i++) say(i);
  await page.waitForFunction(() => document.querySelectorAll(".said.them").length === 40);
  const box = (selector) => page.locator(selector).evaluate((el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); });
  const fills = () => page.evaluate(() => document.body.classList.contains("chat-fills")), fill = () => page.click("#chat-fill");
  const wide = async () => { const [left, , right] = await box(".chat"); return left === 0 && right === 1400; };
  const scroller = ".cm-scroller", scrolled = () => page.locator(scroller).first().evaluate((el) => el.scrollTop);

  // ---- there and back ----
  await page.locator(scroller).first().evaluate((el) => { el.scrollTop = 900; });
  await pause(300);
  const before = { side: await box("#side"), scroll: await scrolled() };
  await page.fill(".chat textarea", "half a tho");
  same("its button says what it does", await page.getAttribute("#chat-fill", "title"), "Let the chat fill the page");
  await shot("beside");
  await fill();
  same("the chat fills the page between the two bars", [await wide(), await box("#side")], [true, [0, 44, 1400, (await box(".status"))[1]]]);
  same("the top bar is still there, and the tabs are not there twice", [await page.locator('.top [data-part="chat"]').isVisible(), await page.locator("#side > ui-tabs-list").isVisible()], [true, false]);
  const column = await box(".talk");
  same("its text keeps to a readable column in the middle", [column[2] - column[0], column[0] === 1400 - column[2]], [820, true]);
  same("the draft is there and so is the focus", [await page.inputValue(".chat textarea"), await page.evaluate(() => document.activeElement.matches(".chat textarea"))], ["half a tho", true]);
  same("what is under it cannot be reached", await page.evaluate(() => [document.querySelector("#stage").inert, document.querySelector("#docs-pane").inert]), [true, true]);
  same("the bottom bar is not covered", await page.evaluate(() => { const b = document.querySelector(".status").getBoundingClientRect(); return !!document.elementFromPoint(20, b.top + b.height / 2).closest(".status"); }), true);
  same("the newest message stays in view", await page.locator(".said.them").last().evaluate((el) => el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom), true);
  await shot("fills");
  await page.keyboard.press("Escape"); await pause(200);
  same("Escape is not for leaving it", await fills(), true);
  await fill();
  same("and back: the same pane, the document where it was, the draft kept", [await box("#side"), await scrolled(), await page.inputValue(".chat textarea"), await page.evaluate(() => document.querySelector("#stage").inert)],
    [before.side, before.scroll, "half a tho", false]);

  // ---- what was being read stays where it was ----
  const first = () => page.locator(".talk").evaluate((list) => { const from = list.getBoundingClientRect().top; return [...list.children].find((el) => el.getBoundingClientRect().bottom > from).textContent.match(/Reply (\d+)/)?.[1]; });
  await page.locator(".talk").evaluate((list) => { list.scrollTop = list.children[19].offsetTop - list.offsetTop + 20; }); await pause(200);
  const reading = await first();
  await fill(); await pause(200);
  const inFull = await first();
  await fill(); await pause(200);
  same("what was being read stays at the top, both ways", [inFull, await first()], [reading, reading]);

  // ---- what makes it give way ----
  await fill();
  await page.click('.top [data-part="comments"]'); await pause(200);
  same("another part: the chat gives the page back", [await fills(), await page.locator(".comments").first().isVisible(), (await box("#side"))[0] > 700], [false, true, true]);
  await page.click('.top [data-part="chat"]'); await fill();
  await page.keyboard.press("Control+k"); await page.keyboard.type("Other"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  same("so does opening a document", [await fills(), await page.locator("#stage .cm-editor").first().isVisible()], [false, true]);
  await page.click("#view button"); await page.click('#view [value="chat-fills"]'); await pause(200);
  same("the View menu has it too", [await fills(), await wide()], [true, true]);
  if (!await page.locator('#view [value="chat-fills"]').isVisible()) await page.click("#view button");      // a switch leaves the menu open
  await page.click('#view [value="chat-fills"]'); await pause(200);
  await page.keyboard.press("Escape");
  same("and takes it back", await fills(), false);

  // ---- with the right side folded away ----
  await page.evaluate(() => document.querySelector('#view [value="slide-right"]').dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } })));
  await page.waitForFunction(() => document.querySelector("#drawer-right #side"));
  await page.click('.top [data-part="chat"]'); await page.waitForFunction(() => document.body.classList.contains("slide-right-out"));
  await fill(); await pause(700);
  same("folded into the side, it fills the page as well", [await wide(), await page.locator(".chat textarea").isVisible()], [true, true]);
  await fill(); await pause(300);
  same("and goes back to its fold", [await fills(), (await box("#side"))[0] > 700], [false, true]);
  await page.evaluate(() => document.querySelector('#view [value="slide-right"]').dispatchEvent(new CustomEvent("checkedchange", { detail: { value: false } })));
  await page.waitForFunction(() => document.querySelector("#side-pane #side"));
  if (!await page.locator(".chat").isVisible()) await page.click('.top [data-part="chat"]');

  // ---- a window of its own ----
  await fill();
  const [own] = await Promise.all([context.waitForEvent("page"), page.click("#chat-window")]);
  await own.waitForSelector('.chat[data-state="open"]');
  same("its window has the draft, a way back, and nothing to fill", [await own.inputValue(".chat textarea"), await own.getAttribute("#chat-window", "title"), await own.locator("#chat-fill").isVisible()],
    ["half a tho", "Put the chat back into the writer", false]);
  await page.waitForFunction(() => document.querySelector('#side ui-tabs-tab[value="chat"]').hidden);
  same("and the writer has its page back", await fills(), false);
  await own.fill(".chat textarea", "half a thought");
  await Promise.all([own.waitForEvent("close"), own.click("#chat-window")]);
  await page.waitForFunction(() => !document.querySelector('#side ui-tabs-tab[value="chat"]').hidden);
  if (!await page.locator(".chat").isVisible()) await page.click('.top [data-part="chat"]');
  same("put back, with what was written there", await page.inputValue(".chat textarea"), "half a thought");

  // ---- a phone's chat has the page already ----
  await page.setViewportSize({ width: 390, height: 800 }); await pause(300);
  same("on a phone there is no button for either", [await page.locator("#chat-fill").isVisible(), await page.locator("#chat-window").isVisible()], [false, false]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relay.closeAllConnections(); relay.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
