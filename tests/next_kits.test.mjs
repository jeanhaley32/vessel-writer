// Browser test: component kits on the next page: a figure begun from a kit, the palette of its pieces
// (static/next/figure-kits.js), adding, dropping and undoing them, "New piece", and a changed kit drawn again.
//   node tests/next_kits.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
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
const becomes = async (read, want, ms = 30000) => {
  let got;
  for (const end = Date.now() + ms; ; await pause(100)) {
    try { got = await read(); } catch (e) { got = String(e); }
    if (JSON.stringify(got) === JSON.stringify(want) || Date.now() > end) return got;
  }
};
const soon = async (what, read, want = true, ms) => same(what, await becomes(read, want, ms), want);

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextkits-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
    WRITER_TYPST_HOME: process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst"), WRITER_TYPST_TIMEOUT: "20" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p))).content;
const write = (p, content) => send("PUT", "api/doc", { path: p, content, external: true });
const BLANK = '#flow(kit: "Architecture", key: true, edges: none, (\n))\n';
const NINE = ["Person", "App", "Service", "Worker", "Database", "Queue", "Cache", "Gateway", "Outside system"];
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await write("Page.md", "# Page\n\nFirst words.\n");
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const errors = [];
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const page = await context.newPage();
  await page.goto(base + "next?doc=Page.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path === "Page.md");

  const open = async (p, on = page) => { await on.evaluate((to) => window.vesselNext.documents.open(to), p); await on.waitForFunction((to) => window.vesselNext.documents.path === to, p); };
  const at = () => page.evaluate(() => window.vesselNext.documents.path);
  const text = (on = page) => on.evaluate(() => window.vesselWriter.getContent());
  const visible = (selector) => page.locator(selector).isVisible();
  const name = async (value) => { await page.waitForSelector("#name input"); await page.fill("#name input", value); await page.click("#name [type=submit]"); };
  const pick = (label) => page.click(`#move .choices button:text-is("${label}")`);
  const labels = (on = page) => on.locator(".kit-piece .kit-label").allInnerTexts();
  const piece = (label, on = page) => on.locator(".kit-piece", { has: on.locator(`.kit-label:text-is("${label}")`) });
  const thumbs = (on = page) => on.locator('.kit-thumb .typst-figure[data-state="done"]').count();
  // The viewBox of the picture on show, or "".
  const picture = (on = page) => on.evaluate(() => document.querySelector("#figure-view .figure-stage .figure-layer:not(.waiting) .typst-figure-view")?.shadowRoot?.querySelector("svg")?.getAttribute("viewBox") ?? "");
  const height = (box) => Number(box.split(" ")[3]);
  // Drawn from the source as it now is.
  const settled = (on = page) => becomes(() => on.evaluate(() => window.vesselNext.figureView.drawn?.source === window.vesselNext.figureView.source
    && !document.querySelector("#figure-view .figure-stage .waiting")), true);
  const theme = (value, on = page) => on.evaluate((t) => { document.documentElement.dataset.theme = t; }, value);
  const shot = async (nameOf, on = page) => {      // in both themes
    if (!shots) return;
    for (const t of ["light", "dark"]) {
      await theme(t, on);
      await becomes(() => on.evaluate((t) => [...document.querySelectorAll("#figure-view .typst-figure")].every((f) => f.dataset.theme === t && f.dataset.state !== "pending"), t), true);
      await pause(200);
      await on.screenshot({ path: path.join(shots, `${nameOf}-${t}.png`) });
    }
    await theme("light", on);
  };

  // ---- begun from a kit ----
  await page.click('.top [data-part="figures"]');
  await page.click('.figures [data-do="new"]');
  await name("Shop");
  await pick("From a kit");
  await pick("Architecture");
  await soon("a blank figure that names the kit, with its key on", async () => [await at(), await text()], ["figures/Shop.typ", BLANK]);
  await soon("drawn, though it has nothing yet", async () => !!await picture() && !await visible(".figure-failure"));
  await soon("the kit's pieces are under it", () => labels(), NINE);
  await soon("each with its drawing", () => thumbs(), 9);
  same("a built-in kit is copied before it is edited", [await page.locator(".kit-name").innerText(), await page.locator(".kit-head button").allInnerTexts()],
    ["Architecture kit", ["Copy to edit", "New piece"]]);
  await shot("blank-1360");

  // ---- a click adds a piece ----
  const blank = await picture();
  await piece("Database").click();
  const unplaced = async () => (await text()).replace(/, at: \(-?\d+pt, -?\d+pt\)/g, "");      // the editor over the picture gives each a place (next_flow_kits.test.mjs)
  await soon("a click adds the piece", unplaced, '#flow(kit: "Architecture", key: true, edges: none, (\n  ("database", "Database", (kind: "db")),\n))\n');
  await soon("and it is drawn", async () => await settled() && await picture() !== blank);
  await piece("Database").click();
  await soon("another of it has an id of its own", async () => (await unplaced()).split("\n").slice(1, 3),
    ['  ("database", "Database", (kind: "db")),', '  ("database-2", "Database", (kind: "db")),']);
  if (!await page.locator("#editor").isVisible()) await page.click("#source-toggle button");
  await page.click("#editor .cm-content");
  await page.keyboard.press("Control+z");
  await soon("one undo takes one back", async () => (await text()).includes("database-2"), false);
  await page.keyboard.press("Control+z");
  await soon("and another the other", () => text(), BLANK);

  for (const label of ["Person", "App", "Service", "Database", "Queue", "Gateway"]) await piece(label).click();
  await soon("six pieces", async () => (await text()).match(/kind:/g)?.length, 6);
  await page.evaluate(() => {
    const view = window.vesselNext.figureView, end = view.source.indexOf("edges: none");
    view.replace(end, end + "edges: none".length, 'edges: (("person", "app", (kind: "request")), ("app", "gateway", (kind: "request")), ("gateway", "service", (kind: "request")),\n  ("service", "database", (kind: "request")), ("service", "queue", "order", (kind: "message")))');
  });
  await soon("joined by the kit's arrows", async () => await settled() && !await visible(".figure-failure"));
  const keyed = await picture();
  await page.evaluate(() => { const v = window.vesselNext.figureView, i = v.source.indexOf("key: true"); v.replace(i, i + 9, "key: false"); });
  await soon("the key is under the chart, and goes with key: false", async () => await settled() && height(await picture()) < height(keyed) - 20);
  await page.evaluate(() => { const v = window.vesselNext.figureView, i = v.source.indexOf("key: false"); v.replace(i, i + 10, "key: true"); });
  await soon("and back", async () => await settled() && await picture() === keyed);
  await shot("six-1360");

  // ---- what a drag editor takes over ----
  const before = await text();
  const drop = (kind) => page.evaluate((kind) => {
    const stage = window.vesselNext.figureView.stage, data = new DataTransfer();
    data.setData("application/x-kit-piece", kind);
    for (const type of ["dragover", "drop"]) stage.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: 120, clientY: 140, bubbles: true, cancelable: true }));
  }, kind);
  await page.evaluate(() => { window.vesselNext.kits.onPlace = (...args) => { window.placed = args; return true; }; });
  await drop("cache");
  same("a drop is offered to onPlace", [await page.evaluate(() => window.placed), await text() === before], [["cache", 120, 140], true]);
  same("which has the node to add", await page.evaluate(() => window.vesselNext.kits.nodeFor("db")), { label: "Database", keys: { kind: "db" } });
  await page.evaluate(() => { window.vesselNext.kits.onPlace = null; });
  await drop("cache");
  await soon("and with none it is added", async () => (await text()).includes('("cache", "Cache", (kind: "cache"))'));
  if (!await page.locator("#editor").isVisible()) await page.click("#source-toggle button");
  await page.click("#editor .cm-content");
  await page.keyboard.press("Control+z");
  await piece("Person").dragTo(page.locator("#figure-view .figure-stage"));
  await soon("a piece can be dragged onto the picture", async () => (await text()).includes('("person-2", "Person", (kind: "person"))'));
  if (!await page.locator("#editor").isVisible()) await page.click("#source-toggle button");
  await page.click("#editor .cm-content");
  await page.keyboard.press("Control+z");

  // ---- no kit, no palette ----
  await write("figures/Plain.typ", '#flow((("a", "A"), ("b", "B")))\n');
  await soon("the list has it", () => page.evaluate(() => window.vesselNext.files.has("figures/Plain.typ")));
  await open("figures/Plain.typ");
  await soon("a figure without a kit has no palette", async () => [await page.locator(".kit-palette").count(), await visible(".figure-tools .flow-bar-chart")], [0, true]);
  await open("figures/Shop.typ");
  await soon("and it is back with the one that has", () => labels(), NINE);
  await write("figures/Lost.typ", '#flow(kit: "Nowhere", ())\n');
  await soon("the list has that too", () => page.evaluate(() => window.vesselNext.files.has("figures/Lost.typ")));
  await open("figures/Lost.typ");
  await soon("a kit there is not is said", async () => [await page.locator(".kit-problem").innerText(), await page.locator(".kit-piece").count()], ["There is no kit called Nowhere.", 0]);

  // ---- a new piece, which makes the document of a built-in kit ----
  await open("figures/Shop.typ");
  await soon("the pieces again", () => labels(), NINE);
  await page.click('.kit-head button:text-is("New piece")');
  await page.waitForSelector("#piece input[name=piece]");
  const BAD = 'Fire "wall" <img src=x onerror=window.hit=1>';
  await page.fill("#piece input[name=piece]", BAD);
  await page.selectOption("#piece select[name=shape]", "hex");
  await page.locator("#piece .swatch").nth(5).click();
  await page.fill("#piece input[name=meaning]", "Lets the right traffic in");
  await shot("new-piece-1360");
  await page.click("#piece [type=submit]");
  await soon("the palette has it", () => labels(), [...NINE, BAD]);
  const kit = await stored("kits/Architecture.typ");
  same("it is in the kit's text, after the others", [kit.includes('meaning: "A system we do not run"),\n    (id: "fire-wall-img-src-x", name: "Fire \\"wall\\" <img src=x onerror=window.hit=1>", shape: "hex", colour: 6, meaning: "Lets the right traffic in"),\n  ),'),
    kit.startsWith("// The pieces of a software system.")], [true, true]);
  same("as text on the page", [await page.locator(".kit-piece img").count(), await page.evaluate(() => window.hit)], [0, undefined]);
  same("and the kit is now a document to edit", await page.locator(".kit-head button").allInnerTexts(), ["Edit kit", "New piece"]);
  await page.click(`.kit-piece[data-kind="fire-wall-img-src-x"]`);
  await soon("the new piece is added as any other", async () => (await unplaced()).includes('(kind: "fire-wall-img-src-x"))'));
  await soon("and drawn", async () => [await settled(), await visible(".figure-failure") ? await page.locator(".figure-failure").innerText() : ""], [true, ""]);
  await page.click('.kit-head button:text-is("New piece")');
  await page.click('#piece button:text-is("Cancel")');
  same("cancelling adds nothing", await stored("kits/Architecture.typ"), kit);
  await page.click('.kit-head button:text-is("New piece")');
  await page.fill("#piece input[name=piece]", "Scheduler");
  await page.click("#piece [type=submit]");
  await soon("a second goes into the document there now is", () => labels(), [...NINE, BAD, "Scheduler"]);
  await soon("beside the first", async () => { const now = await stored("kits/Architecture.typ"); return [now.includes("Lets the right traffic in"), now.includes('name: "Scheduler", shape: "rect", colour: 1, meaning: "Scheduler"),\n  ),')]; }, [true, true]);

  // ---- a changed kit is drawn again ----
  const was = await picture();
  await write("kits/Architecture.typ", kit.replace('meaning: "A person"', 'meaning: "Somebody at a keyboard, reading what is on the screen in front of them, all day"'));
  await soon("a changed kit redraws the figure that uses it", async () => { const now = await picture(); return !!now && now !== was; });
  await write("kits/Architecture.typ", kit.replace('shape: "pill"', 'shape: "star"'));
  await soon("a broken kit is said in the palette, with a way to it", async () => [/The kit Architecture cannot be read\. .*shape is one of/.test(await page.locator(".kit-problem").innerText()),
    await page.locator('.kit-head button:text-is("Edit kit")').isVisible()], [true, true]);
  await write("kits/Architecture.typ", kit);
  await soon("and mended it is back", async () => (await labels()).length, 10);
  await page.click('.kit-head button:text-is("Edit kit")');
  await soon("Edit kit opens its text, which draws as a sheet", async () => [await at(), !!await picture(), await page.locator(".kit-palette").count()],
    ["kits/Architecture.typ", true, 0]);
  await settled();
  await shot("kit-sheet-1360");

  // ---- a kit's text a piece cannot be written into ----
  await write("kits/Made.typ", '#let all = ((id: "one"),)\n#kit(name: "Made", pieces: all)\n');
  await write("figures/Made.typ", '#flow(kit: "Made", edges: none, ())\n');
  await soon("the list has it", () => page.evaluate(() => window.vesselNext.files.has("figures/Made.typ")));
  await open("figures/Made.typ");
  await soon("a kit made any way lists its pieces", () => labels(), ["one"]);
  await page.click('.kit-head button:text-is("New piece")');
  await page.fill("#piece input[name=piece]", "Two");
  await page.click("#piece [type=submit]");
  await soon("one that cannot be added to says so", () => page.locator("#toast").innerText(), "The piece was not added: this kit's text has to be added to by hand");
  same("and is left as it was", await stored("kits/Made.typ"), '#let all = ((id: "one"),)\n#kit(name: "Made", pieces: all)\n');

  // ---- writing a piece into the text ----
  same("a piece goes into any way of writing the list", await page.evaluate(async () => {
    const { withPiece } = await import("./static/next/figure-kit-text.js?v=n1K");
    const piece = { id: "n", name: "N", shape: "rect", colour: 1, meaning: "" }, item = '(id: "n", name: "N", shape: "rect", colour: 1, meaning: "N")';
    const into = (text) => withPiece(text, piece)?.replace(item, "+") ?? null;
    return [
      into('#kit(name: "k")'),
      into('#kit(name: "k", pieces: ())'),
      into('#kit(name: "k", pieces: ((id: "a"),), arrows: ())'),
      into('#kit(name: "a ) pieces: (", pieces: ((id: "a")))'),
      into('A note (with a parenthesis.\n#kit(name: "k", pieces: (\n  (id: "a"), // the first )\n  /* ) */\n))'),
      into('#kit(name: "k", pieces: (\n  (id: "a", draw: [a ) and "]),\n  (id: "b", draw: (l, c) => rect(l))\n))'),
      into('// #kit(pieces: ())\n#kit(name: "k", pieces: (\n))'),
    ];
  }), [
    null,
    '#kit(name: "k", pieces: (+,))',
    '#kit(name: "k", pieces: ((id: "a"), +,), arrows: ())',
    '#kit(name: "a ) pieces: (", pieces: ((id: "a"), +,))',
    'A note (with a parenthesis.\n#kit(name: "k", pieces: (\n  (id: "a"), // the first )\n  /* ) */\n  +,\n))',
    '#kit(name: "k", pieces: (\n  (id: "a", draw: [a ) and "]),\n  (id: "b", draw: (l, c) => rect(l)),\n  +,\n))',
    '// #kit(pieces: ())\n#kit(name: "k", pieces: (\n  +,\n))',
  ]);

  // ---- as one file ----
  await open("Page.md");
  await soon("a document that is no figure has no .typ download", () => visible("#download-typst"), false);
  await open("figures/Shop.typ");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download-typst")]);
  const file = fs.readFileSync(await download.path(), "utf8");
  same("a figure downloads with the helpers and its kit", [download.suggestedFilename(), file.includes("#let flow("), file.includes('#kit(\n  name: "Architecture"'),
    file.endsWith(await text())], ["Shop.typ", true, true, true]);

  // ---- a phone ----
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await write("figures/Phone.typ", BLANK);
  await phone.goto(base + "next?doc=figures%2FPhone.typ", { waitUntil: "load" });
  await soon("on a phone the pieces are under the picture", () => labels(phone).then((l) => l.length), 10);
  await soon("with the drawings of those on show", () => thumbs(phone).then((n) => n >= 2));
  same("in one row that is swiped, the page no wider than the screen", await phone.evaluate(() => {
    const row = document.querySelector(".kit-pieces"), strip = document.querySelector(".figure-tools"), tops = new Set([...row.children].map((el) => el.offsetTop));
    return [tops.size, strip.scrollWidth > strip.clientWidth, document.documentElement.scrollWidth <= window.innerWidth, row.children[0].getBoundingClientRect().height >= 44];
  }), [1, true, true, true]);
  await shot("blank-390", phone);
  await phone.evaluate(async () => { const row = document.querySelector(".figure-tools"); for (let x = 0; x < row.scrollWidth; x += 150) { row.scrollLeft = x; await new Promise((ok) => setTimeout(ok, 120)); } });
  await soon("and the others' as they are swiped to", () => thumbs(phone), 10);
  await phone.evaluate(() => { document.querySelector(".figure-tools").scrollLeft = 0; });
  await piece("Database", phone).tap();
  await soon("a tap adds a piece", async () => (await text(phone)).includes('(kind: "db", at: ('));
  for (const label of ["Person", "App", "Service", "Queue", "Gateway"]) await piece(label, phone).tap();
  await soon("six there too", async () => (await text(phone)).match(/kind:/g)?.length, 6);
  await settled(phone);
  await shot("six-390", phone);
  await phone.locator('.kit-head button:text-is("New piece")').tap();
  await phone.waitForSelector("#piece input[name=piece]");
  same("the form fits the screen", await phone.evaluate(() => { const r = document.querySelector("#piece ui-dialog-content").getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.bottom <= 844; }), true);
  await shot("new-piece-390", phone);
  await phone.locator('#piece button:text-is("Cancel")').tap();

  // ---- switched off ----
  await send("POST", "api/features", { set: { figures: false } });
  await page.goto(base + "next?doc=figures%2FShop.typ", { waitUntil: "load" });
  await soon("with figures switched off the figure still draws", async () => !!await picture());
  same("and offers no pieces", await page.locator(".kit-palette").count(), 0);

  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
