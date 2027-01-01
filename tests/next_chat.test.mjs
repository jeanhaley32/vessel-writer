// Browser test: the next page's chat (static/next/chat.js, conversation.js) against a stand-in relay.
//   node tests/next_chat.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextchat-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: `http://127.0.0.1:${relayServer.address().port}`, WRITER_ASSISTANT_NAME: "Rodin" };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "Note.md", content: "# Note\n\nThe quick brown fox.\n" }) });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  const errors = [], openPage = async () => {
    const p = await context.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(base + "next?doc=Note.md", { waitUntil: "load" });
    await p.waitForFunction(() => window.vesselNext?.documents.path);
    await p.waitForSelector('.chat[data-state="open"]');
    return p;
  };
  let page = await openPage();
  const said = () => page.locator(".said").count();
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  // a question and its answer
  await page.fill(".chat textarea", "hello there"); await page.press(".chat textarea", "Enter");
  await page.waitForSelector('.said.you[data-status="sent"]');
  same("a message goes out", relay.sent.map((m) => m.text), ["hello there"]);
  same("the box is empty after it", await page.inputValue(".chat textarea"), "");
  reply("Hi. **Bold**, `code` and https://example.com/a.\n\n| a | b |\n|---|---|\n| 1 | 2 |");
  await page.waitForSelector(".said.them table");
  same("a reply is drawn as markdown", await page.locator(".said.them strong").innerText(), "Bold");
  await page.fill(".chat textarea", "two"); await page.press(".chat textarea", "Shift+Enter"); await page.locator(".chat textarea").pressSequentially("lines"); await page.press(".chat textarea", "Enter");
  await pause(200);
  same("Shift Enter makes a line", relay.sent.at(-1).text, "two\nlines");

  // nothing in a reply runs, or fetches from elsewhere
  let fetched = 0;
  await context.route("**/evil.example/**", (r) => { fetched++; r.abort(); });
  reply('<img src="x" onerror="window.hit=1"><script>window.hit=1</script> ![pic](https://evil.example/p.png) [x](javascript:window.hit=1)');
  await pause(500);
  same("a reply cannot run or fetch anything", [await page.evaluate(() => window.hit), fetched], [undefined, 0]);

  // a diagram in a reply
  reply("Here:\n\n```mermaid\ngraph TD; A-->B;\n```");
  same("a diagram in a reply is drawn", await page.waitForSelector(".said.them .diagram", { timeout: 15000 }).then(() => true, () => false), true);
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  await page.locator(".said.them .diagram-actions button", { hasText: "Insert into document" }).last().click();
  await pause(300);
  same("its source can be put into the document", await page.evaluate(() => window.vesselWriter.getContent().endsWith("```mermaid\ngraph TD; A-->B;\n```\n")), true);
  await page.keyboard.press("Control+z");

  // answers
  reply("Which one do you want?\n\n1. The first\n2. The second");
  await page.waitForSelector(".answers button:enabled");
  await shot("chat");
  await page.click(".answers button:nth-child(2)");
  await page.waitForSelector(".answers button[aria-pressed]");
  same("an answer is sent by its number", relay.sent.at(-1).text, "2. The second");
  same("and then none can be picked", await page.locator(".answers button:enabled").count(), 0);

  // asking about a passage
  await page.locator(".cm-line", { hasText: "quick brown" }).click({ clickCount: 3 });
  await page.locator(".cm-line", { hasText: "quick brown" }).click({ button: "right" });
  await page.click('#passage-menu ui-menu-item[value="ask"]');
  await page.waitForSelector(".quoted:not([hidden])");
  await page.waitForFunction(() => document.activeElement?.matches(".chat textarea"));
  await page.keyboard.type("Is this right?"); await page.keyboard.press("Enter");
  await pause(200);
  same("a passage goes with its question", [relay.sent.at(-1).text, relay.sent.at(-1).quote], ["Is this right?", "The quick brown fox."]);
  same("and is not left behind", await page.locator(".quoted").isVisible(), false);

  // a reply that arrives while the chat is out of sight is announced, quietly, and a click opens the chat
  await page.click('.top [data-part="comments"]'); await pause(200);
  const typedAt = await page.evaluate(() => { document.querySelector(".cm-content").focus(); return document.activeElement.className; });
  reply("While you were **away**:\n\n```go\nx := 1\n```\nsecond line");
  await page.waitForSelector("#arrival:not([hidden])");
  same("an arrival says who and how it starts, without the markdown, and leaves the caret alone",
    [await page.locator("#arrival b").innerText(), (await page.locator("#arrival span").innerText()).startsWith("While you were away: [code]"), await page.evaluate(() => document.activeElement.className)],
    ["Rodin", true, typedAt]);
  reply("And another");
  await pause(200);
  same("two arrivals share the notice", await page.locator("#arrival b").innerText(), "2 new from Rodin");
  await page.click("#arrival .open"); await pause(300);
  same("a click opens the chat and puts the notice away", [await page.getAttribute('.top [data-part="chat"]', "aria-pressed"), await page.locator("#arrival").isVisible()], ["true", false]);
  reply("Seen at once"); await pause(300);
  same("nothing is announced while the chat is on screen", await page.locator("#arrival").isVisible(), false);

  // reading back is not interrupted
  for (let i = 0; i < 12; i++) reply(`Filler ${i}\n\nline\n\nline\n\nline`);
  await pause(400);
  const atEnd = () => page.evaluate(() => { const t = document.querySelector(".talk"); return t.scrollHeight - t.scrollTop - t.clientHeight < 40; });
  same("replies are followed", await atEnd(), true);
  await page.locator(".talk").hover(); await page.mouse.wheel(0, -900); await pause(300);
  reply("While you read"); await pause(300);
  same("unless you scrolled up", await atEnd(), false);
  await page.click(".to-end.news"); await pause(200);
  same("and the button goes to the end", await atEnd(), true);

  // hidden: a reply leaves a mark on the button; Ctrl J brings the chat back at its end
  await page.click(".status"); await page.keyboard.press("Control+j"); await pause(300);
  same("Ctrl J hides the chat", await page.getAttribute('.top [data-part="chat"]', "aria-pressed"), "false");
  reply("Anyone there?");
  same("a reply marks the button", await page.waitForSelector('.top [data-part="chat"] .unread:not([hidden])', { timeout: 3000 }).then(() => true, () => false), true);
  await page.keyboard.press("Control+j"); await pause(400);
  same("shown again, at the end and unmarked", [await atEnd(), await page.locator('.top [data-part="chat"] .unread').isVisible()], [true, false]);

  // the relay goes away: said so, nothing sent into nowhere, the draft kept, and what was missed arrives
  await page.fill(".chat textarea", "a draft");
  down();
  await page.waitForSelector('.chat[data-state="offline"]');
  await page.press(".chat textarea", "Enter"); await pause(200);
  same("offline, a message waits in the box", await page.inputValue(".chat textarea"), "a draft");
  same("the bottom bar says the connection is down", await page.locator("#connection").innerText(), "Disconnected. Retry");
  await shot("offline");
  relay.replies.push({ id: relay.replies.length + 1, text: "Sent while you were away", ts: new Date().toISOString() });
  relay.up = true;
  await page.waitForSelector('.chat[data-state="open"]', { timeout: 20000 });
  same("and that it is back", await page.locator("#connection").innerText(), "Rodin connected");
  same("what was missed arrives", await page.waitForSelector('.said.them:has-text("Sent while you were away")', { timeout: 4000 }).then(() => true, () => false), true);

  // a send whose answer was lost goes again under the same id
  relay.sends = "drop once";
  await page.press(".chat textarea", "Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".said.you")].at(-1).dataset.status === "sent", null, { timeout: 8000 });
  same("a lost send is repeated under one id", [relay.sent.at(-1).text, relay.sent.at(-1).id === relay.sent.at(-2).id], ["a draft", true]);

  // one that did not go still says so after a reload. "Send again" sends that message: the box is left alone, pictures keep
  // their files, and it is in the transcript once
  const reload = async () => { await page.reload({ waitUntil: "load" }); await page.waitForSelector('.chat[data-state="open"]'); };
  const state = (row) => row.evaluateAll((rows) => rows.map((r) => [r.dataset.status, r.querySelector(".failed")?.textContent ?? ""]));
  const again = async (row) => {
    const before = relay.sent.length;
    await row.locator(".failed button").click({ timeout: 3000 });
    await page.waitForFunction(([n]) => document.querySelectorAll(".said.you")[n].dataset.status === "sent",
      [await row.evaluate((r) => [...document.querySelectorAll(".said.you")].indexOf(r))], { timeout: 4000 });
    return relay.sent.slice(before).map(({ id, text, quote }) => ({ id, text, quote }));
  };
  const picture = () => page.evaluate(() => {
    const data = new DataTransfer(), png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" }));
    document.querySelector(".chat").dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  relay.sends = "refuse";
  await picture();
  await page.waitForSelector(".chat .images img");
  await page.fill(".chat textarea", "refused"); await page.press(".chat textarea", "Enter");
  await page.waitForSelector('.said.you[data-status="failed"]');
  const refused = page.locator('.said.you:has-text("refused")'), first = relay.unsent.at(-1);
  same("the picture was told as a file", first.text.includes("[image attached, file on this box: "), true);
  await reload();
  same("a refused one still says so after a reload", await state(refused), [["failed", "Not sent. Send again"]]);
  relay.sends = "ok";
  await page.fill(".chat textarea", "half typed");
  same("Send again sends that message, under its id, with its file", await again(refused), [{ id: first.id, text: first.text, quote: "" }]);
  same("and leaves what is being typed", await page.inputValue(".chat textarea"), "half typed");
  same("it is there once, as sent", await state(refused), [["sent", ""]]);
  await reload();
  same("and after a reload", await state(refused), [["sent", ""]]);

  // the messages sent before, with the arrows
  const box = page.locator(".chat textarea"), inBox = () => box.inputValue();
  for (const words of ["first thing", "two\nlines", "two\nlines", "last thing"]) { await box.fill(words); await box.press("Enter"); }
  await page.waitForFunction(() => [...document.querySelectorAll(".said.you")].at(-1).dataset.status === "sent" && !document.querySelector(".chat textarea").value);
  await box.fill("half a thought");
  const seen = [];
  for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"]) { await box.press(key); await pause(80); seen.push(await inBox()); }
  same("Up goes back through what was sent, each once, and Down comes back to the draft", seen, ["last thing", "two\nlines", "first thing", "two\nlines", "last thing", "half a thought", "half a thought"]);
  await box.fill("one\ntwo");
  await box.press("ArrowUp"); await pause(80);
  same("inside a text the arrow only moves", await inBox(), "one\ntwo");
  await box.fill("");
  await box.press("ArrowUp"); await pause(80); await box.press("!"); await box.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".said.you")].at(-1).textContent.includes("last thing!"));
  same("one that is changed is sent as a new message", relay.sent.at(-1).text, "last thing!");

  // a PDF: told as a file, shown as a link that downloads it. What the chat cannot take is said, and its name is not typed for it
  const give = (how, name, type, text) => page.evaluate(([how, name, type, text]) => {
    const data = new DataTransfer();
    data.items.add(new File([text], name, { type }));
    if (how === "paste") data.setData("text/plain", name);
    const init = { bubbles: true, cancelable: true }, to = document.querySelector(how === "paste" ? ".chat textarea" : ".chat");
    const event = how === "paste" ? new ClipboardEvent("paste", { ...init, clipboardData: data }) : new DragEvent("drop", { ...init, dataTransfer: data });
    return !to.dispatchEvent(event);
  }, [how, name, type, text]);
  await page.fill(".chat textarea", "");
  same("a copied PDF is taken, not its name", await give("paste", "my [tax] form.pdf", "application/pdf", "%PDF-1.7 one"), true);
  await page.waitForSelector(".chat .images .pdf");
  same("it waits under its name", await page.locator(".chat .images .pdf").innerText(), "my tax form.pdf");
  await page.fill(".chat textarea", "read this"); await page.press(".chat textarea", "Enter");
  await page.waitForSelector('.said.you[data-status="sent"]:has-text("read this")');
  same("the PDF was told as a file", /^read this\n\[PDF attached, my tax form\.pdf, file on this box: \/\S+\/[0-9a-f]{20}\.pdf\]$/.test(relay.sent.at(-1).text), true);
  const link = page.locator('.said.you:has-text("read this") a');
  same("and is a link in the transcript", [await link.innerText(), await link.getAttribute("download")], ["my tax form.pdf", "my tax form.pdf"]);
  same("any other file is not typed as its name", [await give("paste", "notes.docx", "application/msword", "x"), await page.inputValue(".chat textarea")], [true, ""]);
  await page.getByText("Not attached: notes.docx. The chat takes pictures and PDFs.").waitFor({ timeout: 3000 });
  await give("drop", "false.pdf", "application/pdf", "not one");
  await page.getByText("upload failed (415)").waitFor({ timeout: 3000 });
  same("and nothing waits", await page.locator(".chat .images > span").count(), 0);

  // one still on its way when the page was closed: not said to be sent, and not sent again unasked
  relay.sends = "hold";
  const unsent = relay.unsent.length;
  await page.fill(".chat textarea", "on its way"); await page.press(".chat textarea", "Enter");
  for (let i = 0; i < 40 && relay.unsent.length === unsent; i++) await pause(100);
  const held = relay.unsent.at(-1), onItsWay = page.locator('.said.you:has-text("on its way")'), sends = relay.sent.length;
  relay.sends = "ok";
  await reload();
  await pause(1500);      // past the first wait before a resend
  same("one cut off on its way says it may not have gone", await state(onItsWay), [["unsure", "May not have been sent. Send again"]]);
  same("and is not sent again by itself", relay.sent.length - sends, 0);
  await page.fill(".chat textarea", "refused");
  same("until asked", await again(onItsWay), [{ id: held.id, text: "on its way", quote: "" }]);
  same("once in the transcript", await state(onItsWay), [["sent", ""]]);

  // the terminal: its frame is there only while its tab is on show, and it says so when it cannot connect
  await context.route("**/term/", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<body style='background:#000;color:#fff'>terminal</body>" }));
  await page.click('.top [data-part="terminal"]');
  same("the terminal opens in its tab", await page.waitForSelector('.terminal[data-state="live"] iframe', { timeout: 5000 }).then(() => true, () => false), true);
  await page.click('.top [data-part="chat"]'); await pause(300);
  same("and lets go when the tab is left", await page.locator(".terminal iframe").count(), 0);
  await context.unroute("**/term/");
  await page.click('.top [data-part="terminal"]');
  same("a terminal that is not there says so", await page.waitForSelector('.terminal[data-state="unavailable"] .retry', { timeout: 5000 }).then(() => true, () => false), true);
  await page.click('.top [data-part="chat"]');

  // the right side folded away: out at the right edge, kept out while the chat is being typed in, back when the mouse has left
  await page.click("#view button"); await page.click('#view [value="slide-right"]'); await page.keyboard.press("Escape"); await pause(400);
  const sideOut = () => page.evaluate(() => getComputedStyle(document.querySelector("#drawer-right")).visibility === "visible");
  same("folded, the right side is away and the page is wider", [await sideOut(), await page.evaluate(() => Math.round(innerWidth - document.querySelector("main").getBoundingClientRect().right))], [false, 0]);
  await page.mouse.move(700, 400); await page.mouse.move(1437, 400); await pause(350);
  same("the mouse at the right edge brings it out", await sideOut(), true);
  await page.click("#drawer-right .chat textarea"); await page.mouse.move(500, 400); await pause(700);
  same("it stays while the chat is being typed in", await sideOut(), true);
  await page.click(".cm-content"); await page.mouse.move(520, 420); await pause(700);
  same("and goes back when the mouse has left", await sideOut(), false);
  await page.keyboard.press("Control+j"); await pause(300);
  same("Ctrl J brings the chat out", [await sideOut(), await page.evaluate(() => document.activeElement.matches(".chat textarea"))], [true, true]);
  reply("Folded reply"); await pause(300);
  await page.click("#view button"); await page.click('#view [value="slide-right"]'); await page.keyboard.press("Escape"); await pause(400);
  same("unfolded, it is back beside the page with what was said", [await page.locator('#side-pane .said:has-text("Folded reply")').count(), await sideOut()], [1, false]);

  // a second page on the same browser, then a reload: one transcript, nothing twice
  const second = await openPage();
  await pause(300);
  reply("Seen by both"); await pause(400);
  await second.close();
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector('.chat[data-state="open"]');
  same("the transcript survives a reload, once each", [await page.locator('.said:has-text("Seen by both")').count(), await page.locator('.said:has-text("hello there")').count()], [1, 1]);
  same("and so does the draft", await page.inputValue(".chat textarea"), "refused");
  same("in the same order", await page.locator(".said").first().innerText().then((t) => t.includes("hello there")), true);

  // a transcript kept before messages had a status
  const kept = await page.evaluate(() => localStorage.getItem("vw_chat_hist"));
  await page.evaluate(() => localStorage.setItem("vw_chat_hist", JSON.stringify([{ role: "user", text: "from before", quote: "", t: 1000 }, { role: "rodin", text: "an old reply", quote: "", t: 2000 }])));
  await reload();
  same("an old transcript loads as before", await page.locator(".said").evaluateAll((rows) => rows.map((r) => [r.dataset.status, r.textContent.trim()])),
    [["sent", "from before"], ["sent", "an old reply"]]);
  await page.evaluate((v) => localStorage.setItem("vw_chat_hist", v), kept);

  // the chat's own text size, under the current writer's key
  const sizes = (p = page) => p.evaluate(() => [".said.them", ".chat textarea", ".cm-scroller"].map((s) => {
    const el = document.querySelector(s); return el && getComputedStyle(el).fontSize;
  }));
  const usual = await sizes();
  const size = async (...values) => {
    await page.click("#appearance button");
    for (const value of values) await page.click(`#appearance [value="${value}"]`);
    await page.keyboard.press("Escape"); await pause(200);
  };
  same("the chat starts at its usual size", usual.slice(0, 2), ["15px", "15px"]);
  await size("chat-larger", "chat-larger");
  same("Larger text in the chat: the transcript and the box, not the document", await sizes(), ["17px", "17px", usual[2]]);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector('.chat[data-state="open"]');
  same("kept through a reload", [(await sizes()).slice(0, 2), await page.evaluate(() => localStorage.getItem("vw_chat_fs"))], [["17px", "17px"], "17"]);
  await size("chat-smaller");
  same("and smaller", (await sizes()).slice(0, 2), ["16px", "16px"]);
  const own = await context.newPage();
  await own.goto(base + "next?part=chat", { waitUntil: "load" });
  await own.waitForSelector("#solo .said.them");
  same("the chat's own window has it too", (await sizes(own)).slice(0, 2), ["16px", "16px"]);
  await own.evaluate(() => localStorage.setItem("vw_chat_fs", "40"));
  same("a size from the other writer is taken, within its limits", await page.waitForFunction(() => getComputedStyle(document.querySelector(".said.them")).fontSize === "22px", null,
    { timeout: 3000 }).then(() => true, () => false), true);
  await own.close();
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relayServer.closeAllConnections(); relayServer.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
