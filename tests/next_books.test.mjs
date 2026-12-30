// Browser test: books on the next page (static/next/books.js, book-store.js, book-epub.js).
//   node tests/next_books.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextbooks-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/" } });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const books = async () => (await send("GET", "api/books")).books;

// The files of a zip whose entries are stored as they are, in the order they are in it: [[name, text]]. Null if it is not one.
function unzip(bytes) {
  const end = bytes.length - 22;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) return null;
  const files = [];
  for (let n = bytes.readUInt16LE(end + 10), at = bytes.readUInt32LE(end + 16); n; n--) {
    if (bytes.readUInt32LE(at) !== 0x02014b50 || bytes.readUInt16LE(at + 10) !== 0) return null;
    const size = bytes.readUInt32LE(at + 20), length = bytes.readUInt16LE(at + 28), local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + length), from = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    files.push([name, bytes.toString("utf8", from, from + size)]);
    at += 46 + length + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}
// The chapters' titles, as the contents page and the spine have them.
function chapters(files) {
  const held = Object.fromEntries(files), toc = [...held["OEBPS/nav.xhtml"].matchAll(/<li><a href="(page-\d+\.xhtml)">(.*?)<\/a>/g)];
  return { titles: toc.map((m) => m[2]), spine: [...held["OEBPS/content.opf"].matchAll(/<itemref idref="p(\d+)"/g)].map((m) => +m[1]),
    headings: toc.map((m) => /<h1[^>]*>(.*?)<\/h1>/.exec(held["OEBPS/" + m[1]])?.[1]) };
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const hostile = "<img src=x onerror=window.pwned=1>";
  for (const [p, content] of [["Loose.md", "# Loose\n"], ["tales/novel/10.md", "# Ten\n"], ["tales/novel/2.md", "# Two\n\n```mermaid\ngraph TD; A-->B\n```\n\n```board\nflow\n```\n"],
    ["tales/novel/1.md", "# One\n\n- [ ] a task\n\n[on](2.md) and [away](../../Loose.md)\n"], ["tales/novel/README.md", "# Front\n"], ["other/Note.md", "no heading here\n"]]) await send("PUT", "api/doc", { path: p, content });
  await send("POST", "api/features", { set: { board: true } });      // drawing on a board is off until asked for
  await send("POST", "api/board/append", { path: "tales/novel/2.md", board: "flow", ops: [{ op: "node", id: "a", label: "Alpha" }] });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => { if (origin !== "null") localStorage.setItem("vwn_expanded", JSON.stringify(["d:tales", "d:tales/novel"])); });      // a figure's frame has no storage
  await page.goto(base + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  await pause(500);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const menu = async (value) => { await page.click(`ui-tree-item[value="${value}"] > ui-tree-item-label`, { button: "right" }); await page.waitForSelector("#row-menu ui-menu-content[data-open]"); };
  const entries = () => page.locator("#row-menu .more-entries ui-menu-item:visible").allInnerTexts();
  const entry = (label) => page.locator("#row-menu .more-entries ui-menu-item", { hasText: label }).click();
  const esc = async () => { await page.keyboard.press("Escape"); await pause(250); };
  const open = (p) => page.waitForFunction((want) => window.vesselNext.documents.path === want, p, { timeout: 8000 }).then(() => p, () => page.evaluate(() => window.vesselNext.documents.path));
  const bar = async () => (await page.locator(".book-bar").isVisible()) ? page.locator(".book-bar > .tool:not(.read), .book-bar .where").allInnerTexts() : null;
  const listed = () => page.locator("#tree ui-tree-item").evaluateAll((els) => els.map((el) => el.getAttribute("value")));
  const contents = () => page.locator(".book-menu li .page").allInnerTexts();
  const exported = async (folder) => {
    await menu("d:" + folder);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), entry("Export as EPUB")]);
    const file = path.join(root, "book.epub");
    await download.saveAs(file);
    return { name: download.suggestedFilename(), files: unzip(fs.readFileSync(file)) };
  };

  // the row menu
  await menu("f:Loose.md");
  same("a document's menu says nothing of books", await entries(), ["Open beside"]);
  await esc();
  await menu("d:tales/novel");
  same("a folder's offers to make one, and to export it", await entries(), ["Make this a book", "Export as EPUB"]);
  await esc();
  const before = await listed();

  // marking
  await menu("d:tales/novel");
  await entry("Make this a book");
  same("making a book opens its first page, the README", await open("tales/novel/README.md"), "tales/novel/README.md");
  await page.waitForSelector(".book-bar", { state: "visible" });
  same("the server has it", Object.entries(await books()).map(([folder, b]) => [folder, b.title, b.order]), [["tales/novel", "novel", []]]);
  same("the bar: the page before, where this is, the page after", await bar(), ["‹ First page", "1 of 4", "1 ›"]);
  same("the list shows it as the folder it is, in name order", await listed(), before);
  await menu("d:tales/novel");
  same("its menu now", await entries(), ["Open the book", "Read it", "Title and author…", "Export as EPUB", "Stop being a book"]);
  await esc();
  await shot("book");

  // turning pages: by name, 2 before 10
  const turned = [];
  for (const want of ["tales/novel/1.md", "tales/novel/2.md", "tales/novel/10.md"]) { await page.click(".book-bar .after"); turned.push(await open(want)); }
  same("pages turn in order", turned, ["tales/novel/1.md", "tales/novel/2.md", "tales/novel/10.md"]);
  same("the last page has nothing after it", [await bar(), await page.locator(".book-bar .after").isDisabled()], [["‹ 2", "4 of 4", "Last page ›"], true]);
  await page.click(".book-bar .before");
  same("and back", await open("tales/novel/2.md"), "tales/novel/2.md");

  // the contents: order and new pages
  await page.click(".book-bar .where");
  await page.waitForSelector(".book-menu li");
  same("the contents list the pages", [await contents(), await page.locator(".book-menu li[aria-current] .page").innerText()], [["README", "1", "2", "10"], "2"]);
  await page.click('.book-menu button[aria-label="Move 10 up"]');
  await page.waitForFunction(() => document.querySelector(".book-bar .where").textContent === "4 of 4");
  same("a page can be moved, and the contents stay open", [await contents(), (await books())["tales/novel"].order.map((p) => p.slice(12))], [["README", "1", "10", "2"], ["README.md", "1.md", "10.md", "2.md"]]);
  await page.keyboard.press("Enter");      // the arrow pressed keeps the focus
  await page.waitForFunction(() => document.querySelector(".book-bar .where").textContent === "4 of 4" && document.querySelectorAll(".book-menu li .page")[1].textContent === "10");
  same("so it can be pressed again", await contents(), ["README", "10", "1", "2"]);
  await shot("contents");
  await page.keyboard.press("Escape");
  await page.click(".book-bar .where");
  await page.waitForSelector(".book-menu li .page:focus", { timeout: 3000 }).catch(() => {});
  same("opened again, the contents are on the page in hand", await page.evaluate(() => document.activeElement.closest("li")?.getAttribute("aria-current")), "page");
  await page.fill(".book-menu input", "1");
  await page.press(".book-menu input", "Enter");
  await pause(600);
  same("a name that is taken is not written over", [await page.locator("#toast").innerText(), (await send("GET", "api/doc?path=tales/novel/1.md")).content.slice(0, 5)], ["There is already a page with that name.", "# One"]);
  await page.fill(".book-menu input", "After: two");
  await page.press(".book-menu input", "Enter");
  same("a new page opens", await open("tales/novel/After- two.md"), "tales/novel/After- two.md");
  await page.waitForFunction(() => document.querySelector(".book-bar .where").textContent === "5 of 5", null, { timeout: 5000 }).catch(() => {});
  same("placed after the one it was made from", (await books())["tales/novel"].order.map((p) => p.slice(12)), ["README.md", "10.md", "1.md", "2.md", "After- two.md"]);
  same("with its heading in it", (await send("GET", "api/doc?path=" + encodeURIComponent("tales/novel/After- two.md"))).content, "# After: two\n\n");

  // title and author
  await menu("d:tales/novel");
  await entry("Title and author…");
  await page.waitForSelector("#name .fields input:focus");
  await page.locator("#name .fields input").nth(0).fill("The <Novel>");
  await page.locator("#name .fields input").nth(1).fill("A. Writer");
  await page.keyboard.press("Enter");
  await pause(500);
  same("title and author are kept", [(await books())["tales/novel"].title, (await books())["tales/novel"].author], ["The <Novel>", "A. Writer"]);

  // the file
  const book = await exported("tales/novel");
  same("the download is named for the book", book.name, "The -Novel-.epub");
  same("it is a zip, the mimetype first", book.files?.[0], ["mimetype", "application/epub+zip"]);
  same("the chapters are in the book's order", chapters(book.files), { titles: ["Front", "Ten", "One", "Two", "After: two"], spine: [1, 2, 3, 4, 5], headings: ["Front", "Ten", "One", "Two", "After: two"] });
  const held = Object.fromEntries(book.files);
  same("with its title and author", [/<dc:title>(.*?)<\/dc:title>/.exec(held["OEBPS/content.opf"])[1], /<dc:creator>(.*?)<\/dc:creator>/.exec(held["OEBPS/content.opf"])[1]], ["The &lt;Novel&gt;", "A. Writer"]);
  same("the diagram and the board are drawn", book.files.map(([n]) => n).filter((n) => n.endsWith(".svg")), ["OEBPS/figure-1.svg", "OEBPS/figure-2.svg"]);
  same("a link to a page goes to it, one out of the book is words", [/href="page-4.xhtml">on</.test(held["OEBPS/page-3.xhtml"]), held["OEBPS/page-3.xhtml"].includes("Loose.md")], [true, false]);
  same("and it says so", await page.locator("#toast").innerText(), "The <Novel>.epub is ready: 5 pages.");
  const plain = await exported("other");
  same("a folder that is not a book exports too", [plain.name, chapters(plain.files).titles], ["other.epub", ["Note"]]);

  // names are text
  await send("PUT", "api/doc", { path: `tales/novel/${hostile.replaceAll("/", "")}.md`, content: "x\n" });
  await page.evaluate(() => window.vesselNext.files.sync());
  await page.click(".book-bar .where");
  await page.waitForFunction(() => document.querySelectorAll(".book-menu li").length === 6, null, { timeout: 5000 }).catch(() => {});
  same("a name with markup in it is shown as its letters", [(await contents())[5], await page.evaluate(() => [window.pwned ?? null, document.querySelectorAll(".book-bar img, .book-menu img").length])], [hostile, [null, 0]]);
  await page.locator(".book-menu li .page", { hasText: "Ten" }).or(page.locator(".book-menu li .page", { hasText: /^10$/ })).first().click();
  same("a page in the contents opens", await open("tales/novel/10.md"), "tales/novel/10.md");

  // a renamed folder stays a book; a folder named like something every object has is not one
  await page.evaluate(() => window.vesselNext.files.move("d:tales/novel", "tales/constructor"));
  same("the open page moves with its folder", await open("tales/constructor/10.md"), "tales/constructor/10.md");
  await pause(600);
  same("and it is still a book", [Object.keys(await books()), (await bar())?.[1]], [["tales/constructor"], "2 of 6"]);
  await send("POST", "api/mkdir", { path: "constructor" });
  await page.evaluate(() => window.vesselNext.files.sync());
  await menu("d:constructor");
  same("a folder called constructor is not one until it is made one", await entries(), ["Make this a book", "Export as EPUB"]);
  await entry("Export as EPUB");
  await pause(500);
  same("an empty folder makes no file", await page.locator("#toast").innerText(), "There are no documents in that folder.");

  // a reload, the preview, and unmarking
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".book-bar", { state: "visible" });
  await page.click("#preview-toggle button");
  same("the bar stays under the preview", await bar() !== null, true);
  await page.click("#preview-toggle button");
  await menu("d:tales/constructor");
  await entry("Stop being a book");
  await page.waitForSelector(".book-bar", { state: "hidden" });
  same("unmarked, the bar goes and the documents stay", [await books(), (await send("GET", "api/structure")).documents.length], [{}, 8]);

  // switched off among the writer's features
  await send("POST", "api/features", { set: { books: false } });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.files.list.documents.length);
  await pause(400);
  await menu("d:other");
  same("with books switched off there is nothing about them", await entries(), []);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
