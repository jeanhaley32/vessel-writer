// Browser test: figures on the next page: documents of their own with a live picture (static/next/figure-view.js),
// embeds, the gallery, adding and saving them, and the EPUB.
//   node tests/next_figures.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push({ what, got, want }); };
// Reads until it gives what is wanted, or the time is up: what it last gave.
const becomes = async (read, want, ms = 15000) => {
  let got;
  for (const end = Date.now() + ms; ; await pause(100)) {
    try { got = await read(); } catch (e) { got = String(e); }
    if (JSON.stringify(got) === JSON.stringify(want) || Date.now() > end) return got;
  }
};
const soon = async (what, read, want = true, ms) => same(what, await becomes(read, want, ms), want);

// A stand-in relay, for a reply in the chat.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
const streams = new Set();
const relay = http.createServer((req, res) => {
  if (req.method === "OPTIONS") return res.writeHead(204, CORS).end();
  if (new URL(req.url, "http://x").pathname === "/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", ...CORS }).write(": hello\n\n");
    streams.add(res);
    req.on("close", () => streams.delete(res));
    return;
  }
  req.resume().on("end", () => res.writeHead(200, CORS).end("{}"));
});
await new Promise((ok) => relay.listen(0, "127.0.0.1", ok));

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextfig-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
    WRITER_TYPST_HOME: process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst"),
    WRITER_RELAY_CHAT: `http://127.0.0.1:${relay.address().port}`, WRITER_ASSISTANT_NAME: "Rodin" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p))).content;
const write = (p, content) => send("PUT", "api/doc", { path: p, content, external: true });
const CALLOUT = '#callout("note")[One]\n';
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await write("Page.md", "# Page\n\nFirst words.\n");
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const page = await context.newPage();
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");
  const shot = async (name, p = page) => { if (shots) await p.screenshot({ path: path.join(shots, name + ".png") }); };
  const open = async (p) => { await page.evaluate((to) => window.vesselNext.documents.open(to), p); await page.waitForFunction((to) => window.vesselNext.documents.path === to, p); };
  const text = () => page.evaluate(() => window.vesselWriter.getContent());
  const visible = (selector) => page.locator(selector).isVisible();
  // The viewBox of the picture on show in the figure view, or "".
  const picture = () => page.evaluate(() => document.querySelector("#figure-view .figure-layer:not(.waiting) .typst-figure-view")?.shadowRoot?.querySelector("svg")?.getAttribute("viewBox") ?? "");
  const redrawn = async (what, was) => soon(what, async () => { const now = await picture(); return !!now && now !== was; });
  const toPreview = async () => { await page.click("#preview-toggle button"); await page.waitForSelector("#preview:not([hidden])"); };
  const toWriting = async () => { if (await page.getAttribute("#preview-toggle button", "aria-pressed") === "true") await page.click("#preview-toggle button"); };
  const atEnd = async () => { if (await visible("#source-toggle button") && !await visible("#editor")) await page.click("#source-toggle button"); await page.click("#editor .cm-content"); await page.keyboard.press("Control+End"); };
  const name = async (value) => { await page.waitForSelector("#name input"); await page.fill("#name input", value); await page.click("#name [type=submit]"); };
  const pick = (label) => page.click(`#move .choices button:text-is("${label}")`);
  const card = (label) => page.locator(".figures .f-card", { has: page.locator(`.f-name:text-is("${label}")`) });

  // ---- a new figure from the gallery ----
  await page.click('.top [data-part="figures"]');
  await soon("the pane says there are none", () => page.locator(".f-none").innerText(), "No figures yet.");
  await page.click('.figures [data-do="new"]');
  await name("Marsh");
  await pick("Flowchart");
  await soon("it is made in figures/ and opened", () => page.evaluate(() => window.vesselNext.documents.path), "figures/Marsh.typ");
  await soon("and drawn", async () => !!await picture());
  same("as its picture, the source away", await visible("#editor .cm-content"), false);
  await page.click("#source-toggle button");      // the rest of this is about the two of them (the view by itself: next_figure_view.test.mjs)
  same("with its source beside the picture", [await visible("#editor .cm-content"), await visible("#figure-view"), await visible("#preview"),
    await page.locator("#editor.code .cm-lineNumbers").count()], [true, true, false, 1]);
  const boxes = () => page.evaluate(() => ["#editor", "#figure-view"].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y })));
  let [editor, view] = await boxes();
  same("side by side where there is room, the source on the left", [editor.y === view.y, editor.x < view.x], [true, true]);
  await shot("wide");
  await page.setViewportSize({ width: 1100, height: 900 });
  await soon("and the picture above the source where there is not", async () => { const [e, v] = await boxes(); return e.x === v.x && v.y < e.y; });
  await shot("narrow");
  await page.setViewportSize({ width: 1600, height: 900 });
  await soon("its card is drawn", () => card("Marsh").locator('.f-thumb .typst-figure[data-state="done"]').count(), 1);
  same("no search box for a few", await visible(".f-search"), false);

  // ---- typing redraws; an error keeps the last picture ----
  let was = await picture();
  await atEnd();
  await page.keyboard.type("#v(80pt)\n#line(length: 200pt)");
  await redrawn("typing draws it again", was);
  was = await picture();
  await page.keyboard.press("Enter");
  await page.keyboard.type("#nothing-by-this-name");
  await soon("an error is said under the picture, with its line", async () => [await visible(".figure-failure"),
    /line \d+:\d+: error: unknown variable/.test(await page.locator(".figure-failure p").innerText()), await page.locator(".figure-failure code").innerText()],
    [true, true, "#nothing-by-this-name"]);
  same("and the last good picture stays", await picture(), was);
  await shot("error");
  for (let i = 0; i < "#nothing-by-this-name".length + 1; i++) await page.keyboard.press("Backspace");
  await soon("the message goes with the mistake", () => visible(".figure-failure"), false);

  // ---- what is built over the picture gets the source, one undoable edit, and word of each drawing ----
  was = await picture();
  same("the view's surface", await page.evaluate(() => {
    const view = window.vesselNext.figureView;
    window.drawn = [];
    view.addEventListener("drawn", (e) => window.drawn.push({ source: e.detail.source, svg: e.detail.svg?.localName }));
    const source = view.source, at = source.indexOf("200pt");      // then wider than the flowchart over it
    return [view.tools.className, source === window.vesselWriter.getContent(), view.replace(at, at + 5, "600pt"), view.source.includes("600pt"), view.replace(-1, 0, "x")];
  }), ["figure-tools", true, true, true, false]);
  await redrawn("a replaced range is drawn", was);
  same("and told", await page.evaluate(() => [window.drawn.at(-1).source === window.vesselNext.figureView.source, window.drawn.at(-1).svg]), [true, "svg"]);
  await atEnd(); await page.keyboard.press("Control+z");
  same("one undo takes it back", (await text()).includes("200pt"), true);

  const dressed = () => page.evaluate(() => {
    const figure = document.querySelector("#figure-view .figure-layer:not(.waiting) .typst-figure");
    return [figure.dataset.theme, figure.querySelector(".typst-figure-view").shadowRoot.querySelector("svg").outerHTML];
  });
  const [theme, light] = await dressed();
  await page.evaluate(() => { window.drawn.length = 0; document.documentElement.dataset.theme = "dark"; });
  await soon("a new theme draws it again", async () => { const [now, svg] = await dressed(); return [now, svg !== light]; }, ["dark", true]);
  await soon("and says so", () => page.evaluate(() => window.drawn.length > 0));
  await page.evaluate((was) => { document.documentElement.dataset.theme = was; }, theme);
  await soon("and back", async () => (await dressed())[0], theme);

  await page.click("#source-toggle button");
  await soon("the source put away, there is the picture alone", async () => [await visible("#editor"), await visible("#figure-view"), await visible("#preview")], [false, true, false]);
  await page.click("#source-toggle button");
  same("and back to both", [await visible("#editor .cm-content"), await visible("#figure-view")], [true, true]);

  // ---- embeds ----
  await write("figures/Small.typ", CALLOUT);
  await write("figures/two words.typ", CALLOUT);
  await write("Embeds.md", "# Embeds\n\n![A map of it](figures/Small.typ)\n\n![spaced](<figures/two words.typ>)\n\n![encoded](figures/two%20words.typ)\n\n"
    + "![gone](figures/nothing.typ)\n\n![<img src=x onerror=\"window.hit=1\">](figures/Small.typ)\n\nLast words.\n");
  await soon("the list has them", () => page.evaluate(() => window.vesselNext.files.has("Embeds.md")));
  await open("Embeds.md");
  await toPreview();
  const embeds = page.locator("#preview .next-figure");
  await soon("embeds are drawn", () => page.locator('#preview .next-figure .typst-figure[data-state="done"]').count(), 4);
  same("with the alt text as the caption", await page.locator("#preview .figure-caption").allInnerTexts(),
    ["A map of it", "spaced", "encoded", "gone", '<img src=x onerror="window.hit=1">']);
  same("a missing one is named, with no broken image", [await embeds.nth(3).locator(".figure-note").innerText(), await page.locator("#preview img").count()],
    ["There is no figure figures/nothing.typ.", 0]);
  same("and nothing in a caption runs", await page.evaluate(() => window.hit), undefined);
  same("the Add button still has its places", await page.locator("#preview > .note-gap").count(), await page.locator("#preview > [data-from]").count() + 1);
  await shot("embeds");
  const embedded = () => page.evaluate(() => document.querySelector("#preview .next-figure .figure-layer:not(.waiting) .typst-figure-view")?.shadowRoot?.querySelector("svg")?.getAttribute("viewBox") ?? "");
  was = await embedded();
  await write("figures/Small.typ", "#v(90pt)\n" + CALLOUT);
  await soon("a figure changed elsewhere is drawn again", async () => { const now = await embedded(); return !!now && now !== was; });
  await write("figures/nothing.typ", CALLOUT);
  await soon("one that appears is drawn", () => embeds.nth(3).locator('.typst-figure[data-state="done"]').count(), 1);
  await send("POST", "api/delete", { path: "figures/nothing.typ" });
  await soon("and one deleted is missed", () => embeds.nth(3).locator(".figure-note").innerText(), "There is no figure figures/nothing.typ.");
  await write("Embeds.md", (await stored("Embeds.md")) + "\nMore.\n".repeat(40));
  await soon("the added text shows", () => page.locator("#preview > p").count().then((n) => n > 30), true);
  await soon("and the pictures with it", () => page.locator('#preview .next-figure .typst-figure[data-state="done"]').count(), 4);
  const scrolled = await page.evaluate(() => (document.querySelector("#preview").scrollTop = 600));
  await write("Embeds.md", (await stored("Embeds.md")) + "\nOne more line.\n");
  await soon("a view drawn again", () => page.locator('#preview > p:has-text("One more line.")').count(), 1);
  same("keeps its place among the embeds", await page.evaluate(() => document.querySelector("#preview").scrollTop), scrolled);
  await page.evaluate(() => { document.querySelector("#preview").scrollTop = 0; });
  await embeds.first().click();
  await soon("a click opens the figure", async () => [await page.evaluate(() => window.vesselNext.documents.path), !!await picture()], ["figures/Small.typ", true]);

  // ---- the panel a link opens draws them too ----
  await write("Linking.md", "See [[Embeds]].\n");
  await soon("the list has it", () => page.evaluate(() => window.vesselNext.files.has("Linking.md")));
  await open("Linking.md");
  await toPreview();
  await page.click("#preview a.doc-link");
  await soon("a document read over this one draws its figures", () => page.locator('#doc-peek .next-figure .typst-figure[data-state="done"]').count(), 4);
  await page.click('#doc-peek button:has-text("Close")');
  await toWriting();

  // ---- insert from the gallery ----
  await open("Page.md");
  await atEnd();
  await card("Marsh").locator("button").click();
  await soon("Insert puts the embed at the caret", text, "# Page\n\nFirst words.\n![Marsh](figures/Marsh.typ)\n");
  await open("figures/Marsh.typ");
  await card("Small").locator("button").click();
  await soon("but only into a markdown document", () => page.locator("#toast").innerText(), "Open a markdown document to put it into.");
  same("the figure is as it was", (await text()).includes("Small"), false);

  // ---- the Add menu ----
  await write("Add.md", "# Add\n\nAbove.\n\nBelow.\n");
  await soon("the list has it", () => page.evaluate(() => window.vesselNext.files.has("Add.md")));
  await open("Add.md");
  await toPreview();
  const addAt = async (n) => {      // the button under the nth block
    await page.locator("#preview > .note-gap button").nth(n).evaluate((b) => b.click());      // out of sight until pointed at
    await page.click('#add-menu [value="figure"]');
  };
  await addAt(2);
  await pick("Small");
  await soon("the menu's Figure writes the embed at that place", text, "# Add\n\nAbove.\n\n![Small](figures/Small.typ)\n\nBelow.\n");
  await soon("and it is drawn", () => page.locator('#preview .next-figure .typst-figure[data-state="done"]').count(), 1);
  await addAt(1);
  await pick("New figure…");
  await name("Made here");
  await pick("Timeline");
  await soon("New figure there makes it and embeds it", text, "# Add\n\n![Made here](<figures/Made here.typ>)\n\nAbove.\n\n![Small](figures/Small.typ)\n\nBelow.\n");
  await soon("and stays on the document, drawing both", async () => [await page.evaluate(() => window.vesselNext.documents.path),
    await page.locator('#preview .next-figure .typst-figure[data-state="done"]').count()], ["Add.md", 2]);
  same("the new figure is stored", (await stored("figures/Made here.typ")).startsWith("#timeline("), true);
  await toWriting();

  // ---- a block saved as a figure ----
  const fence = '```typst\n#callout("tip")[Kept.]\n```';
  const TWICE = `# Blocks\n\n${fence}\n\n- item\n\n  ${fence.replaceAll("\n", "\n  ")}\n`;
  await write("Blocks.md", TWICE);
  await soon("the list has it", () => page.evaluate(() => window.vesselNext.files.has("Blocks.md")));
  await open("Blocks.md");
  await toPreview();
  await soon("each drawn block offers it", () => page.locator("#preview .figure-save button").count(), 2);
  await page.locator("#preview .figure-save button").nth(1).click();
  await name("From a list");
  await soon("the block that was asked for becomes the embed", text, `# Blocks\n\n${fence}\n\n- item\n\n  ![From a list](<figures/From a list.typ>)\n`);
  same("the figure holds the block", await stored("figures/From a list.typ"), '#callout("tip")[Kept.]\n');
  await toWriting();
  await atEnd(); await page.keyboard.press("Control+z");
  await soon("and one undo brings the block back", text, TWICE);
  await toPreview();
  await page.locator("#preview .figure-save button").first().click();
  await name("From a list");
  await soon("a name that is taken is refused", () => page.locator("#toast").innerText(), "There is already a figure with that name.");
  same("with nothing replaced", await text(), TWICE);
  await toWriting();

  // ---- names are text ----
  const BAD = '<img src=x onerror=window.hit=1> [x](y)';
  await page.click('.figures [data-do="new"]');
  await name(BAD);
  await pick("Callout");
  await soon("a figure may be named anything", () => page.evaluate(() => window.vesselNext.documents.path), `figures/${BAD}.typ`);
  await soon("its card says so as text", async () => [await card(BAD).count(), await page.locator(".figures img").count()], [1, 0]);
  await open("Page.md");
  await atEnd();
  await card(BAD).locator("button").click();
  await toPreview();
  await soon("and its embed draws, captioned as text", async () => [await page.locator("#preview .figure-caption").last().innerText(),
    await page.locator('#preview .next-figure .typst-figure[data-state="done"]').count(), await page.locator("#preview img").count()], [BAD, 2, 0]);
  same("nothing ran", await page.evaluate(() => window.hit), undefined);
  await toWriting();

  // ---- search, past eight ----
  for (let i = 1; i <= 5; i++) await write(`figures/extra ${i}.typ`, CALLOUT);
  await soon("a search box comes with many", () => visible(".f-search"), true);
  await page.fill(".f-search", "extra 3");
  same("and narrows the cards", await page.locator(".figures .f-card:visible .f-name").allInnerTexts(), ["extra 3"]);
  await page.fill(".f-search", "");
  await shot("gallery");

  // ---- the chat ----
  await page.click('.top [data-part="chat"]');
  await page.waitForSelector('.chat[data-state="open"]');
  for (const res of streams) res.write(`id: 1\ndata: ${JSON.stringify({ text: `Here.\n\n${fence}\n`, ts: new Date().toISOString() })}\n\n`);
  await page.click('.chat .figure-save button:text-is("Save as a figure")');
  await name("From chat");
  await soon("a block in a reply is saved, and then offered", () => page.locator(".chat .figure-save button").innerText(), "Insert into document");
  same("without touching the document", [(await text()).includes("From chat"), await stored("figures/From chat.typ")], [false, '#callout("tip")[Kept.]\n']);
  await atEnd();
  await page.click(".chat .figure-save button");
  await soon("Insert puts it in", async () => (await text()).includes("![From chat](<figures/From chat.typ>)"));

  // ---- the EPUB draws an embedded figure ----
  await write("Book/One.md", "# One\n\n![In the book](figures/Small.typ)\n\n![no](figures/nowhere.typ)\n");
  const epub = await page.evaluate(async () => {
    const { makeBook } = await import("./static/next/book-epub.js?v=n3K");
    const bytes = new Uint8Array(await (await makeBook({ id: "", title: "Book", author: "" }, [{ path: "Book/One.md" }])).arrayBuffer());
    return new TextDecoder().decode(bytes);      // the files are stored as they are
  });
  same("as it draws a block, with its caption", [epub.includes('src="figure-1.svg" alt="Figure"'), epub.includes("<em>In the book</em>"),
    epub.includes("There is no figure figures/nowhere.typ."), epub.includes("#callout")], [true, true, true, false]);
  same("a markdown download keeps the line", (await (await fetch(base + "api/export?path=Book/One.md")).text()).includes("![In the book](figures/Small.typ)"), true);

  // ---- in a window of its own ----
  await page.click('.top [data-part="figures"]');
  const [alone] = await Promise.all([context.waitForEvent("page"), (async () => {
    await page.click("#view ui-menu-trigger > button");
    await page.click('#view ui-menu-sub-trigger');
    await page.click('#view [value="window:figures"]');
  })()]);
  await alone.waitForFunction(() => window.vesselNext);
  await soon("the figures have a window of their own", () => alone.locator('.f-card .f-thumb .typst-figure[data-state="done"]').count().then((n) => n > 0), true);
  await soon("and leave the writer's", () => visible('.top [data-part="figures"][data-out]'), true);
  await atEnd();
  await alone.locator(".f-card", { has: alone.locator('.f-name:text-is("extra 1")') }).locator("button").click();
  await soon("Insert there goes into the writer's document", async () => (await text()).includes("![extra 1](<figures/extra 1.typ>)"));
  await alone.close();

  // ---- a phone ----
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(base + "next?doc=figures%2FSmall.typ", { waitUntil: "load" });
  await phone.locator("#source-toggle button").tap();
  await soon("on a phone the picture is above its source", () => phone.evaluate(() => {
    const [e, v] = ["#editor", "#figure-view"].map((s) => document.querySelector(s).getBoundingClientRect());
    return !!document.querySelector('#figure-view .typst-figure[data-state="done"]') && v.y < e.y && v.width > 300;
  }));
  await shot("phone", phone);
  await phone.click('.tabbar [data-tab="figures"]');
  await soon("and the figures are a tab", () => phone.locator(".f-card:visible").count().then((n) => n > 0), true);
  await shot("phone-gallery", phone);

  // ---- switched off ----
  await send("POST", "api/features", { set: { figures: false } });
  await page.goto(base + "next?doc=Add.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Add.md");
  await toPreview().catch(() => {});
  await soon("switched off, embeds still draw", () => page.locator('#preview .next-figure .typst-figure[data-state="done"]').count(), 2);
  same("and what makes and lists figures is gone", [await visible('.top [data-part="figures"]'), await page.locator('#add-menu [value="figure"]').count(),
    await page.locator("#preview .figure-save").count()], [false, 0, 0]);

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  relay.closeAllConnections();
  relay.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
