// Browser test: the next page on a phone and on an upright iPad (static/next/small.js, small.css), with a stand-in relay
// and a beads project of its own.
//   node tests/next_small.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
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
const BD = process.env.WRITER_BD || execFileSync("sh", ["-c", "command -v bd"]).toString().trim();
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got));
  if (!ok) failures.push({ what, got, want });
};

// ---- a beads project of its own, with a home of its own: bd sends usage metrics unless a config there says not to ----
const root = fs.mkdtempSync(path.join(tmpdir(), "nextsmall-")), project = root + "/beads", home = root + "/home";
fs.mkdirSync(home + "/.config/bd", { recursive: true });
fs.writeFileSync(home + "/.config/bd/config.yaml", "metrics:\n    disabled: true\n");
const own = { ...process.env, HOME: home, XDG_CONFIG_HOME: home + "/.config", XDG_DATA_HOME: home + "/.local/share", BD_NON_INTERACTIVE: "1" };
for (const name of ["BEADS_DIR", "BEADS_DB", "BD_DB", "WRITER_GUEST", "SCHOOL_MODE"]) delete own[name];
execFileSync("git", ["init", "-q", project], { env: own });
execFileSync(BD, ["init", "--prefix", "tk", "--non-interactive", "--quiet"], { cwd: project, env: own, stdio: "ignore", timeout: 120000 });
const title = "--title=A ticket with a rather long title, to see that it wraps on a narrow screen";
execFileSync(BD, ["create", title, "--priority=1", "--labels=goal:lab"], { cwd: project, env: own, timeout: 60000 });

// The relay: numbered replies to whoever listens.
const relay = { sent: [], replies: 0, open: new Set() };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
const relayServer = http.createServer((req, res) => {
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (new URL(req.url, "http://x").pathname === "/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", ...CORS }).write(": hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { relay.sent.push(JSON.parse(raw)); res.writeHead(200, CORS).end("{}"); });
});
await new Promise((ok) => relayServer.listen(0, "127.0.0.1", ok));
function reply(text) {
  const id = ++relay.replies;
  for (const res of relay.open) res.write(`id: ${id}\ndata: ${JSON.stringify({ text, ts: new Date().toISOString() })}\n\n`);
}

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}/`;
const env = { ...own, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_RELAY_CHAT: `http://127.0.0.1:${relayServer.address().port}`, WRITER_ASSISTANT_NAME: "Rodin", WRITER_TICKETS: "1", WRITER_TICKETS_DIR: project, WRITER_BD: BD };
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });

const put = (docPath, content) => fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: docPath, content }) });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const long = "a-word-with-no-space-in-it-".repeat(6);
  await put("Note.md", `# Note\n\nThe quick brown fox.\n\n${long}\n\n| one | two | three | four | five | six |\n|---|---|---|---|---|---|\n| ${long} | 2 | 3 | 4 | 5 | 6 |\n`);
  await put("A folder with quite a long name/Another document whose name does not fit across a phone.md", "# Other\n\nOther text.\n");
  await put("Other.md", "# Other\n\nOther text.\n");
  browser = await chromium.launch({ executablePath: chromiumPath });

  const errors = [];
  async function open(options, init) {
    const context = await browser.newContext(options);
    await context.route("**/term/", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<body style='background:#000;color:#fff'>terminal</body>" }));
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next?doc=Note.md", { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext?.documents.path === "Note.md");
    await page.waitForSelector('.chat[data-state="open"]', { state: "attached" });
    return page;
  }
  const phoneScreen = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  let page = await open(phoneScreen);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  const settle = () => pause(350);      // the drawers slide
  const tap = async (selector) => { await page.locator(selector).tap(); await settle(); };
  const tab = (name) => tap(`.tabbar [data-tab="${name}"]`);
  const visible = (selector) => page.locator(selector).isVisible();
  const box = (selector) => page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return Object.fromEntries(["x", "y", "width", "height", "right", "bottom"].map((key) => [key, Math.round(r[key])]));
  });
  // What sticks out sideways: the page itself, a bar that would scroll, or anything to press that is off the screen.
  const overflow = () => page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page ${document.documentElement.scrollWidth}`);
    for (const bar of document.querySelectorAll(".top, .page-bar, .status, .tabbar")) if (bar.scrollWidth > bar.clientWidth) out.push(`${bar.className} ${bar.scrollWidth}`);
    for (const el of document.querySelectorAll("button, a.tool, textarea, input")) {
      const r = el.getBoundingClientRect(), style = getComputedStyle(el);
      if (r.width && style.visibility === "visible" && !el.closest(".cm-scroller, .t-board") && (r.left < -1 || r.right > innerWidth + 1)) out.push(el.outerHTML.slice(0, 80));
    }
    return out;
  });
  // What is on show and too small for a finger.
  const small = (selector) => page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width && getComputedStyle(el).visibility === "visible" && (r.height < 39.5 || r.width < 39.5);
  }).map((el) => `${el.outerHTML.slice(0, 60)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`), selector);
  const pressed = () => page.locator('.tabbar button[aria-pressed="true"]').evaluateAll((tabs) => tabs.map((t) => t.dataset.tab));
  const drawer = () => page.evaluate(() => getComputedStyle(document.querySelector("#drawer")).visibility === "visible");
  const sheet = () => page.evaluate(() => getComputedStyle(document.querySelector("#drawer-right")).visibility === "visible");

  // ---- the page ----
  await shot("phone-page");
  same("the document has the whole width", await box("main").then((m) => [m.x, m.width]), [0, 390]);
  same("nothing sticks out sideways", await overflow(), []);
  const inTop = await page.locator(".top button:visible, .top a:visible").evaluateAll((all) => all.map((el) => el.getAttribute("aria-label") || el.textContent.trim().slice(0, 7)));
  same("the top bar is the search and a menu", inTop, ["Go to a", "Menu"]);
  same("the tabs", await page.locator(".tabbar button:visible").evaluateAll((tabs) => tabs.map((t) => t.textContent)), ["Documents", "Comments", "Tickets", "Figures", "Rodin", "Terminal"]);
  same("the list's tab stands for the page", await pressed(), ["documents"]);
  same("the list and the parts are away", [await drawer(), await sheet()], [false, false]);
  same("everything to press in the bars is big enough", await small(".top button, .tabbar button, .page-bar button, .page-bar a, .status button"), []);
  same("the page has the height between the bars", await page.evaluate(() => {
    const [top, main, status, tabs] = [".top", "main", ".status", ".tabbar"].map((s) => document.querySelector(s).getBoundingClientRect());
    return [top.bottom === main.top, main.bottom === status.top, status.bottom === tabs.top, tabs.bottom === innerHeight];
  }), [true, true, true, true]);

  // ---- the list ----
  await tab("documents");
  await page.waitForSelector("#drawer ui-tree-item");
  await shot("phone-list");
  same("its tab opens the list as a drawer", [await drawer(), await box("#drawer").then((d) => d.x), await visible(".scrim")], [true, 0, true]);
  same("rows and buttons in it are big enough", await small('#drawer button, #drawer [data-slot="tree-label"]'), []);
  same("nothing sticks out sideways with it", await overflow(), []);
  await page.locator(".scrim").tap({ position: { x: 370, y: 300 } }); await settle();
  same("a tap beside it closes it", await drawer(), false);
  await tab("documents");
  await tab("documents");
  same("and so does its tab", await drawer(), false);
  await tab("documents");
  await tap('#drawer ui-tree-item[value="f:Other.md"] ui-tree-item-label');
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  same("choosing a document closes the drawer and shows it", [await drawer(), await page.locator(".cm-content").innerText().then((t) => t.includes("Other text"))], [false, true]);
  await tab("documents");
  await tap('#drawer ui-tree-item[value="f:Other.md"] ui-tree-item-label');
  same("choosing the one already open closes it too", await drawer(), false);
  await tab("documents");
  await tap('#drawer ui-tree-item[value="f:Note.md"] .more');
  same("a row's menu opens in the drawer", [await visible('#row-menu [value="rename"]'), await drawer()], [true, true]);
  await page.keyboard.press("Escape"); await settle();
  await tap('#drawer ui-tree-item[value="f:Note.md"] ui-tree-item-label');
  await page.waitForFunction(() => window.vesselNext.documents.path === "Note.md");

  // ---- the chat ----
  await tab("chat");
  await shot("phone-chat");
  same("the chat's tab brings up its sheet", [await sheet(), await pressed()], [true, ["chat"]]);
  same("the sheet is the height of the page", await page.evaluate(() => {
    const [top, sheet, tabs] = [".top", "#drawer-right", ".tabbar"].map((s) => document.querySelector(s).getBoundingClientRect());
    return [sheet.top === top.bottom, sheet.bottom === tabs.top, sheet.width];
  }), [true, true, 390]);
  same("headed by whose it is", await page.locator(".sheet-head b").innerText(), "Chat with Rodin");
  same("without bringing the keyboard up", await page.evaluate(() => document.activeElement.matches("textarea")), false);
  same("the box to write in is on the screen", await box(".chat textarea").then((b) => [b.x >= 0 && b.right <= 390, b.height >= 40, b.bottom <= 844 - 56]), [true, true, true]);
  await page.locator(".chat textarea").tap(); await page.keyboard.type("hello from the phone");
  await tap('.chat button[type="submit"]');
  await page.waitForSelector('.said.you[data-status="sent"]');
  same("and can be used", relay.sent.map((m) => m.text), ["hello from the phone"]);
  reply("Hello. A long address: https://example.com/" + long + "\n\n```\n" + long + "\n```");
  await page.waitForSelector(".said.them pre");
  same("a long reply does not widen the page", await overflow(), []);
  same("the sheet's buttons are big enough", await small("#drawer-right button"), []);

  // the keyboard, as Android has it (the page gets shorter)
  await page.locator(".chat textarea").tap();
  await page.setViewportSize({ width: 390, height: 480 }); await settle();
  await shot("phone-keyboard");
  same("with the keyboard up the tabs step aside", [await visible(".tabbar"), await box(".chat textarea").then((b) => b.bottom <= 480 && b.y >= 0)], [false, true]);
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  same("and come back", await visible(".tabbar"), true);
  // and as iOS has it (the keyboard lies over the page)
  await page.evaluate(() => { Object.defineProperty(visualViewport, "height", { configurable: true, get: () => innerHeight - 320 }); visualViewport.dispatchEvent(new Event("resize")); });
  await settle();
  same("the box stays above a keyboard that covers the page", await box(".chat textarea").then((b) => b.bottom <= 844 - 320 && b.y >= 0), true);
  await page.evaluate(() => { delete visualViewport.height; document.activeElement.blur(); visualViewport.dispatchEvent(new Event("resize")); });
  await settle();
  same("and drops back with it", [await visible(".tabbar"), await box(".chat textarea").then((b) => b.bottom > 844 - 320)], [true, true]);

  await tab("chat");
  same("its tab again goes back to the page", [await sheet(), await pressed()], [false, ["documents"]]);
  await tab("chat"); await tab("documents");
  same("and so does the list's, without opening the list", [await sheet(), await drawer()], [false, false]);
  await tab("chat"); await tap(".sheet-head button");
  same("and Close", await sheet(), false);

  // unread
  reply("While you were on the page");
  await page.waitForSelector('.tabbar [data-tab="chat"] .unread:not([hidden])');
  await shot("phone-unread");
  same("a reply marks the chat's tab", await visible('.tabbar [data-tab="chat"] .unread'), true);
  await tab("chat");
  same("seeing it takes the mark away", [await visible('.tabbar [data-tab="chat"] .unread'), await visible('.said:has-text("While you were on the page")')], [false, true]);
  await tab("chat");

  // ---- comments ----
  await tap(".touch-comment");
  same("with nothing selected, it says what to do", await page.locator("#toast").innerText().then((t) => t.startsWith("Select some text first")), true);
  await page.locator(".cm-line", { hasText: "quick brown" }).click({ clickCount: 3 });
  await tap(".touch-comment");
  same("a selection can be commented on from the page's bar", [await sheet(), await pressed(), await page.locator(".composer blockquote").innerText()], [true, ["comments"], "The quick brown fox."]);
  await page.keyboard.type("Is it, though?");
  await tap('.composer button[type="submit"]');
  await page.waitForSelector(".threads .thread");
  await shot("phone-comments");
  same("nothing sticks out sideways in the comments", await overflow(), []);
  same("its buttons are big enough", await small("#drawer-right button, #drawer-right textarea"), []);
  await tap(".threads .quote");
  same("the quoted words are shown on the page", [await sheet(), await visible(".cm-comment-mark")], [false, true]);
  same("the tab counts it", await page.getAttribute('.tabbar [data-tab="comments"]', "data-count"), "1");
  // A mark opens its thread with nothing selected; a tap on selected text is Android's way to the passage menu.
  await page.evaluate(() => { window.vesselNext.documents.active.view.dispatch({ selection: { anchor: 0 } }); getSelection().removeAllRanges(); });
  await page.waitForSelector(".cm-comment-mark.flash", { state: "detached" });      // lit from the quote: its element is replaced when that ends
  await pause(400);
  await tap(".cm-comment-mark");
  same("a tap on the mark brings up its thread", [await sheet(), await pressed()], [true, ["comments"]]);
  await tab("comments");

  // what a long press offers: asking about the passage
  await page.locator(".cm-line", { hasText: "quick brown" }).click({ clickCount: 3 });
  await page.locator(".cm-line", { hasText: "quick brown" }).click({ button: "right" });
  await tap('#passage-menu [value="ask"]');
  same("a passage can be asked about", [await pressed(), await visible(".quoted"), await page.evaluate(() => document.activeElement.matches(".chat textarea"))], [["chat"], true, true]);
  await tap(".quoted button");
  await tab("chat");

  // ---- tickets ----
  await tab("tickets");
  await page.waitForSelector(".t-open");
  await shot("phone-tickets");
  same("tickets in their sheet", [await sheet(), await page.locator(".sheet-head b").innerText(), await overflow()], [true, "Tickets", []]);
  same("big enough to press", await small("#drawer-right button, #drawer-right input"), []);
  await tap(".t-open");
  await page.waitForSelector(".t-body:not([hidden])");
  await shot("phone-ticket");
  same("one ticket fits too", await overflow(), []);
  await tab("tickets");

  // ---- the terminal ----
  same("the terminal is not held while nobody looks", await page.locator(".terminal iframe").count(), 0);
  await tab("terminal");
  await page.waitForSelector('.terminal[data-state="live"] iframe');
  same("its sheet holds the terminal", await box(".terminal iframe").then((b) => [b.width, b.height > 500]), [390, true]);
  await tab("documents");
  same("and lets go after", await page.locator(".terminal iframe").count(), 0);

  // ---- Preview, History, the menu, the palette ----
  await tap("#preview-toggle button");
  await page.waitForSelector("#preview table");
  await shot("phone-preview");
  same("Preview from the page's bar", [await visible("#preview"), await overflow()], [true, []]);
  await tap("#preview-toggle button");
  same("and back to writing", await visible(".cm-content"), true);
  await tap("#versions ui-popover-trigger button");
  await page.waitForSelector(".versions button");
  same("History fits the screen", await box('#versions [data-slot="popover-content"]').then((b) => b.x >= 0 && b.right <= 390), true);
  await page.keyboard.press("Escape"); await settle();
  await tap("#view ui-menu-trigger button");
  await shot("phone-menu");
  same("the menu leaves out what a phone has no use for", await page.locator("#view [value]:visible").evaluateAll((items) => items.map((i) => i.getAttribute("value"))),
    ["details", "full", "focus", "follow", "screen", "deleted", "features", "assistants", "everything", "small:appearance", "small:tools", "small:classic"]);
  same("its items are big enough", await small('#view [data-slot^="menu"][data-slot$="item"]'), []);
  await tap('#view [value="small:appearance"]');
  same("Appearance opens from it", await visible("#appearance ui-menu-sub-trigger >> nth=0"), true);
  await tap("#appearance ui-menu-sub-trigger >> nth=0");
  await shot("phone-appearance");
  same("and its choices fit the screen", await page.locator('#appearance [data-slot="menu-radio-item"]:visible').evaluateAll((items) =>
    items.length > 0 && items.every((i) => { const r = i.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), true);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await settle();
  await tap("#view ui-menu-trigger button"); await tap('#view [value="full"]');
  await page.locator("main").tap({ position: { x: 200, y: 400 } }); await settle();      // the menu stays open after a tick; Esc would leave the mode too
  same("only the page: the bars go", [await visible(".tabbar"), await visible(".top"), await box("main").then((m) => [m.y, m.height])], [false, false, [0, 844]]);
  await tap("#leave-full");
  same("and come back", await visible(".tabbar"), true);
  await tap(".find");
  await page.waitForFunction(() => document.activeElement?.matches("#palette input"));
  await page.keyboard.type("fit across");
  await shot("phone-palette");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.vesselNext.documents.path?.startsWith("A folder"));
  await settle();
  await shot("phone-long-name");
  same("a long name does not push the page's bar off the screen", [await overflow(), await small(".page-bar button, .page-bar a")], [[], []]);

  // ---- turned, and back ----
  const computer = () => page.evaluate(() => ({
    list: !!document.querySelector("#docs-pane .docs"), side: !!document.querySelector("#side-pane #side"), tabs: getComputedStyle(document.querySelector(".tabbar")).display,
    widths: ["#docs-pane", "#side-pane"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().width)),
    stuck: [...document.body.classList].filter((c) => c.startsWith("slide") || c === "kb-open"),
  }));
  await tab("chat");
  await page.setViewportSize({ width: 1440, height: 860 }); await pause(600);
  await shot("phone-turned-wide");
  same("wide, the computer's layout: nothing left over from the phone", await computer(), { list: true, side: true, tabs: "none", widths: [240, 360], stuck: [] });
  const chatButton = await page.locator('.top [data-part="chat"]').getAttribute("aria-pressed");
  same("with the chat beside the page", [await visible("#side-pane .chat textarea"), await visible(".sheet-head"), chatButton], [true, false, "true"]);
  const kept = await page.evaluate(() => ["vw_docs_auto", "vwn_side_auto", "vwn_side_upright"].map((key) => localStorage.getItem(key)));
  same("and nothing was stored as a choice", kept, [null, null, null]);
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  same("narrow again, the page first", [await drawer(), await sheet(), await visible(".tabbar"), await overflow()], [false, false, true, []]);
  await page.context().close();

  // a computer's own sizes and folding come through a narrow spell as they were
  page = await open({ viewport: { width: 1440, height: 860 } });
  await page.evaluate(() => document.querySelector("#panes").api.setLayout([20, 50, 30]));
  await settle();
  const stored = () => page.evaluate(() => [localStorage.getItem("ui-sdk-resizable:vwn_panes"),
    ...["#docs-pane", "#side-pane"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().width))]);
  const before = await stored();
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  for (const name of ["documents", "chat", "chat"]) { await page.click(`.tabbar [data-tab="${name}"]`); await settle(); }      // this one has a mouse
  await page.setViewportSize({ width: 1440, height: 860 }); await pause(600);
  same("the panes keep their sizes through it", await stored(), before);
  await page.click("#view button"); await page.click('#view [value="slide"]'); await page.keyboard.press("Escape"); await settle();
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  await page.setViewportSize({ width: 1440, height: 860 }); await pause(600);
  same("and a list folded into the side stays folded", await page.evaluate(() => [document.body.classList.contains("slide"), !!document.querySelector("#drawer .docs"),
    localStorage.getItem("vw_docs_auto"), Math.round(document.querySelector("main").getBoundingClientRect().x)]), [true, true, "1", 0]);
  await page.context().close();

  // ---- an upright iPad ----
  page = await open({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  await shot("tablet");
  const side = () => page.evaluate(() => { const el = document.querySelector("#drawer-right"), r = el.getBoundingClientRect(); return r.width ? [Math.round(r.x), Math.round(r.right)] : null; });
  const main = () => box("main").then((m) => [m.x, m.right]);
  same("the list is away, one part stays beside the page", [await drawer(), await main(), await side()], [false, [0, 476], [476, 820]]);
  same("without the phone's tabs", await visible(".tabbar"), false);
  same("nothing sticks out sideways", await overflow(), []);
  same("big enough to press", await small(".top button, .top a, .page-bar button, .page-bar a, .status button, #side ui-tabs-tab > button, .chat button"), []);
  await tap("#side-btn");
  await page.waitForSelector("#drawer ui-tree-item");
  await shot("tablet-list");
  same("the list is a drawer over the page", [await drawer(), await main(), await visible(".scrim")], [true, [0, 476], true]);
  await tap("#side-btn");
  same("its button closes it", await drawer(), false);
  await tap("#side-btn");
  await tap('#drawer ui-tree-item[value="f:Other.md"] ui-tree-item-label');
  await page.waitForFunction(() => window.vesselNext.documents.path === "Other.md");
  same("choosing a document closes it, the part stays", [await drawer(), await side()], [false, [476, 820]]);
  await tap('.top [data-part="comments"]');
  same("another part takes the column", [await visible("#side .comments"), await visible("#side .chat"), await side()], [true, false, [476, 820]]);
  await tap('.top [data-part="comments"]');
  same("its button again gives the page the width", [await side(), await main()], [null, [0, 820]]);
  const again = await page.context().newPage();      // not reload(): the emulated touch screen drops out while a page unloads
  again.on("pageerror", (e) => errors.push(e.message));
  await page.close();
  page = again;
  await page.goto(base + "next?doc=Other.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  await page.waitForSelector('.chat[data-state="open"]', { state: "attached" });
  await settle();
  same("and that is kept", await side(), null);
  await tap('.top [data-part="chat"]');
  await page.setViewportSize({ width: 1180, height: 820 }); await pause(600);
  await shot("tablet-turned");
  const turned = await computer();      // the panes, first laid out upright and out of sight, get their usual widths
  same("turned, the computer's layout", { ...turned, widths: turned.widths.map((w) => Math.round(w / 10) * 10) }, { list: true, side: true, tabs: "none", widths: [240, 360], stuck: [] });
  same("and nothing sticks out there either", await overflow(), []);
  await page.setViewportSize({ width: 820, height: 1180 }); await settle();
  same("upright again, as before", [await drawer(), await side()], [false, [476, 820]]);
  await page.setViewportSize({ width: 844, height: 390 }); await settle();
  await shot("phone-landscape");
  same("a phone on its side fits too", await overflow(), []);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relayServer.closeAllConnections(); relayServer.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
