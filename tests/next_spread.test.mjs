// Browser test: a book read as an open book (static/next/spread.js).
//   node tests/next_spread.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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
const root = fs.mkdtempSync(path.join(tmpdir(), "nextspread-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
  WRITER_ASSISTANT_NAME: "Helper", WRITER_OPENS_IN: "edit" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN", "WRITER_RELAY_CHAT"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
async function until(get, want, ms = 10000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { got = await get().catch((e) => String(e).slice(0, 200)); if (JSON.stringify(got) === JSON.stringify(want)) return want; }
  return got;
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const words = (n) => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a long chapter that runs on over several pages of the book.`).join(" ");
  for (const [name, content] of [["1 Short", "# Short\n\nThe first document.\n"], ["2 Next", "# Next\n\nThe second document.\n"], ["3 Long", `# Long\n\n${words(160)}\n\nThe very end of Long.\n`],
    ["4 Last", "# Last\n\nThe last document, with [[1 Short]].\n"], ["5 Empty", ""]]) await send("PUT", "api/doc", { path: `tale/${name}.md`, content, create: !content });
  await send("POST", "api/books", { folder: "tale", title: "A Tale" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1800, height: 900 } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const go = async (url) => { await page.goto(base + url, { waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext?.documents.path); };
  // The words that stand in each of the two windows, as the eye finds them.
  const seen = () => page.evaluate(() => [...document.querySelectorAll(".spread-leaf")].filter((l) => !l.hidden && !l.classList.contains("blank")).map((leaf) => {
    const box = leaf.querySelector(".spread-paper").getBoundingClientRect(), found = [];
    for (const el of leaf.querySelectorAll("h1, p")) for (const r of el.getClientRects()) if (r.left >= box.left - 2 && r.right <= box.right + 2) { found.push(el.tagName === "H1" ? el.textContent : el.textContent.slice(0, 10)); break; }
    return found.join("|");
  }));
  const count = () => page.locator(".spread-count").innerText();
  const settled = async (want) => until(seen, want);
  const leaf = (n) => page.locator(".spread-leaf").nth(n);

  // ---- opened, in order ----
  await go("next?doc=" + encodeURIComponent("tale/1 Short.md"));
  await page.locator(".book-bar .read").click();
  await page.waitForSelector(".spread", { state: "visible" });
  same("two documents side by side, each on a page of its own", await settled(["Short|The first ", "Next|The second"]), ["Short|The first ", "Next|The second"]);
  await shot("open");
  same("an empty document is left out", await leaf(0).locator("option").allInnerTexts(), ["1 Short", "2 Next", "3 Long", "4 Last"]);
  same("nothing is wider or higher than its page", await page.evaluate(() => [...document.querySelectorAll(".spread-paper")].map((p) => [p.scrollLeft, p.scrollTop, p.scrollHeight <= p.clientHeight + 1])), [[0, 0, true], [0, 0, true]]);
  await page.keyboard.press("ArrowRight");
  same("the arrow turns both, and a long document runs on from page to page", await settled(["Long|Sentence 1", "Sentence 1"]), ["Long|Sentence 1", "Sentence 1"]);
  await pause(400);
  // the words on either side of the fold follow each other
  const edges = await page.evaluate(() => { const ends = []; for (const paper of document.querySelectorAll(".spread-paper")) { const b = paper.getBoundingClientRect();
    const at = (x, y) => { const r = document.caretRangeFromPoint(x, y); return r.startOffset; }; const line = parseFloat(getComputedStyle(paper.firstChild).lineHeight);
    const text = [...paper.querySelectorAll("p")].find((p) => p.textContent.length > 500), rects = [...text.getClientRects()].filter((r) => r.left >= b.left - 2 && r.right <= b.right + 2)[0];
    ends.push([at(rects.left + 1, rects.top + line / 2), at(rects.right - 1, rects.bottom - line / 2)]); } return ends; });
  same("the right page goes on where the left one ends", Math.abs(edges[1][0] - edges[0][1]) < 12 && edges[0][1] > edges[0][0], true);
  await page.keyboard.press("End");
  const total = Number((await count()).match(/(\d+)$/)[1]);
  same("the end is the last document", await until(async () => (await seen()).join().includes("The last d"), true), true);
  same("there are more pages than documents", total > 5, true);
  same("and there is nothing after it", await page.locator(".spread-turn.after").isDisabled(), true);
  await page.keyboard.press("Home");
  same("the start again", [await settled(["Short|The first ", "Next|The second"]), await page.locator(".spread-turn.before").isDisabled()], [["Short|The first ", "Next|The second"], true]);

  // ---- one page held while the other moves ----
  await leaf(1).locator("select").selectOption({ label: "4 Last" });
  same("the right page goes to another document and the left stays", await settled(["Short|The first ", "Last|The last d"]), ["Short|The first ", "Last|The last d"]);
  await leaf(1).getByRole("button", { name: "Back, the right page only" }).click();
  same("its own arrows move it alone", (await until(async () => (await seen())[0], "Short|The first ")), "Short|The first ");
  same("back in the long one", await until(async () => /^Sent|^The very/.test((await seen())[1]), true), true);
  await leaf(0).locator("select").selectOption({ label: "2 Next" });
  same("and the left one alone", (await until(async () => (await seen())[0], "Next|The second")), "Next|The second");
  await shot("apart");
  const right = await leaf(1).locator(".spread-number").innerText();
  await page.keyboard.press("Escape");
  same("Escape leaves on the left page's document", await until(() => page.evaluate(() => [window.vesselNext.documents.path, document.querySelector(".spread").hidden]), ["tale/2 Next.md", true]), ["tale/2 Next.md", true]);
  same("which can be read and written again", await page.evaluate(() => [document.querySelector("#preview").hidden, document.querySelector("#work").inert, document.querySelector("#preview").inert]), [false, false, false]);

  // ---- where it was left ----
  await go("next?doc=" + encodeURIComponent("tale/2 Next.md"));
  await page.locator(".book-bar .read").click();
  same("opened again both pages are where they were", [await until(async () => (await seen())[0], "Next|The second"), await leaf(1).locator(".spread-number").innerText()], ["Next|The second", right]);
  await page.getByRole("button", { name: "Back in order" }).click();
  same("Back in order puts the right page after the left", await until(count, `Pages 1 and 2 of ${total}`), `Pages 1 and 2 of ${total}`);
  same("and is gone itself", await page.getByRole("button", { name: "Back in order" }).isVisible(), false);

  // ---- a narrow window, another document ----
  await page.keyboard.press("ArrowRight");
  await page.setViewportSize({ width: 1100, height: 900 });
  same("with no room for two there is one, still in the same document", await until(async () => [(await seen()).length, await leaf(0).locator("select").inputValue()], [1, "tale/3 Long.md"]), [1, "tale/3 Long.md"]);
  await page.setViewportSize({ width: 1800, height: 900 });
  await until(async () => (await seen()).length, 2);
  await page.locator("#tree ui-tree-item-label", { hasText: "Short" }).click().catch(() => page.evaluate(() => window.vesselNext.documents.open("tale/1 Short.md")));
  same("a document from the list closes the book", await until(() => page.evaluate(() => [window.vesselNext.documents.path, document.querySelector(".spread").hidden]), ["tale/1 Short.md", true]), ["tale/1 Short.md", true]);
  same("nothing was written", (await send("GET", "api/doc?path=" + encodeURIComponent("tale/1 Short.md"))).content, "# Short\n\nThe first document.\n");
  same("no errors", errors, []);
} catch (e) {
  failures.push(String(e).slice(0, 900));
} finally {
  await browser?.close();
  server.kill();
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
process.exit(0);
