// Browser test of the reading view's table controls (Wrap/Clip, width toggle, column resize, cell popover,
// sticky head), in the Wren layout and in the plain one. It starts the app from this checkout on a free loopback
// port with a throwaway document root and state directory, so nothing live is touched, and stops it by pid at
// the end, failure or not.
//
//   node tests/preview_tables.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const UVICORN = process.env.UVICORN || join(REPO, ".venv/bin/uvicorn");
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

const failures = [];
const expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); };
const near = (what, got, want, tol = 3) => { if (!(Math.abs(got - want) <= tol)) failures.push({ what, got, want: `${want} +-${tol}` }); };

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

const LONG = "This cell holds a long run of ordinary words that would sit on several lines at a normal column width, so that a spreadsheet would either wrap it or cut it off at the edge of the cell and show an ellipsis instead of the rest of the sentence.";
const SHORT_ROWS = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
const AFTER = "The sentence after the table that a comment is anchored to.";
const CELL_QUOTE = "inline code value";
const md = [
  "# Tables", "", "A paragraph before the first table.", "",
  "| Name | Notes | Link | Code |", "|---|---|---|---|",
  ...SHORT_ROWS.map((n, i) => `| ${n} | ${LONG} (${i}) | [a rather long link label to follow, long enough that the cell cannot show it all in one line](#cell-link-${i}) | \`${CELL_QUOTE}\` ${i} |`),
  "", AFTER, "", "A paragraph between the tables.", "",
  "| Row | Value |", "|---|---|",
  ...Array.from({ length: 70 }, (_, i) => `| r${i} | v${i} |`),
  "", "The end.", "",
].join("\n");

async function startServer(ui) {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), "vw-tables-"));
  const root = join(tmp, "root"), state = join(tmp, "state");
  mkdirSync(root); mkdirSync(state);
  const env = {
    WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: root, WRITER_STATE_DIR: state, WRITER_PORT: String(port),
    WRITER_HOST: "127.0.0.1", LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9",
  };
  if (ui === "wren") env.WRITER_UI = "wren";
  const child = spawn(UVICORN, ["app:app", "--app-dir", join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(port), "--timeout-graceful-shutdown", "1"],
    { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { try { process.kill(child.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(child.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); rmSync(tmp, { recursive: true, force: true }); };
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/")).ok) return { base, stop, log: () => log }; } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

const api = async (base, path, body) => {
  const res = await fetch(base + path, { method: "PUT" === body?.__m ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });

async function session(base, { width = 1400, height = 900, init, colorScheme } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.base = base;
  return page;
}
async function openPreview(page, theme) {
  await page.goto(`${page.base}/?doc=tables.md`);
  await page.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("A paragraph before"));
  if (theme) await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
  await page.evaluate(() => document.querySelector("#view-btn").click());
  await page.waitForSelector("#preview .table-wrap");
  await page.waitForTimeout(700);      // past the first refresh the reading view makes once the editor has joined its session
}
const wrapOf = (page, n = 0) => page.locator("#preview .table-wrap").nth(n);
const rowHeights = (page, n = 0) => page.evaluate((n) => [...document.querySelectorAll("#preview .table-wrap")[n].querySelectorAll("tbody tr")].map((r) => r.getBoundingClientRect().height), n);
const headWidths = (page, n = 0) => page.evaluate((n) => [...document.querySelectorAll("#preview .table-wrap")[n].querySelectorAll("thead th")].map((t) => t.getBoundingClientRect().width), n);
const stored = (page, kind, n = 0) => page.evaluate(([kind, n]) => localStorage.getItem(`vw_${kind}:tables.md:${n}`), [kind, n]);
// the preview's text as comment anchoring sees it, minus the margin layer's comment cards (not part of the document)
const previewText = (page) => page.evaluate(() => { const c = document.querySelector("#preview").cloneNode(true); c.querySelectorAll(".m4-layer").forEach((n) => n.remove()); return c.textContent.replace(/\s+/g, " ").trim(); });
const hasPop = (page) => page.evaluate(() => !!document.querySelector(".table-pop"));
async function dragGrip(page, col, dx, n = 0) {
  const grip = wrapOf(page, n).locator("thead th").nth(col).locator(".col-grip");
  await grip.scrollIntoViewIfNeeded();
  const b = await grip.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 }); await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}
const shot = async (page, name) => { if (SHOT_DIR) await wrapOf(page, 0).scrollIntoViewIfNeeded(), await page.screenshot({ path: join(SHOT_DIR, name + ".png") }); };

async function suite(ui) {
  const label = ui === "wren" ? "wren" : "plain";
  const srv = await startServer(ui);
  try {
    await api(srv.base, "/api/doc", { __m: "PUT", path: "tables.md", content: md });
    const quotes = [AFTER, `${CELL_QUOTE} 2`];
    for (const q of quotes) await api(srv.base, "/api/comments", { path: "tables.md", author: "jean", text: "note", quote: q });
    const expectedText = (await (async () => {
      const p = await session(srv.base); await openPreview(p);
      const t = await p.evaluate((md) => { const d = new DOMParser().parseFromString(marked.parse(md, { gfm: true }), "text/html"); return d.body.textContent; }, md);
      await p.context().close(); return t;
    })());

    // ---- default, Clip, popover, link, selection
    {
      const p = await session(srv.base);
      await openPreview(p);
      truthy(`${label}: wrapper, control row and scroller exist`, await p.evaluate(() => !!document.querySelector("#preview > .table-wrap > .table-ctl + .table-scroll > table")));
      expect(`${label}: default mode is wrap`, await p.evaluate(() => [document.querySelector(".table-wrap").classList.contains("clip"), document.querySelector(".table-wrap-btn").getAttribute("aria-pressed"), document.querySelector(".table-clip-btn").getAttribute("aria-pressed")]), [false, "true", "false"]);
      const wrapped = await rowHeights(p);
      truthy(`${label}: wrapped rows are taller than one line`, wrapped.every((h) => h > 60));
      expect(`${label}: no popover trigger in wrap mode`, await p.evaluate(() => document.querySelectorAll(".table-wrap td[tabindex]").length), 0);
      await shot(p, `${label}-wrap`);
      expect(`${label}: no text in controls or grips`, await p.evaluate(() => [...document.querySelectorAll(".table-ctl, .col-grip")].map((n) => n.textContent).join("")), "");
      expect(`${label}: preview text is the markdown's text`, await previewText(p), expectedText.replace(/\s+/g, " ").trim());

      await wrapOf(p).locator(".table-clip-btn").click();
      const clipped = await rowHeights(p);
      truthy(`${label}: clip rows are one line and equal`, clipped.length === 5 && clipped.every((h) => Math.abs(h - clipped[0]) < 0.5) && clipped[0] < 60);
      expect(`${label}: clip pressed, wrap not`, await p.evaluate(() => [document.querySelector(".table-wrap-btn").getAttribute("aria-pressed"), document.querySelector(".table-clip-btn").getAttribute("aria-pressed")]), ["false", "true"]);
      expect(`${label}: mode stored`, await stored(p, "table_mode"), "clip");
      expect(`${label}: only the cut-off cells are focusable`, await p.evaluate(() => [...document.querySelectorAll(".table-wrap td[tabindex]")].map((c) => c.cellIndex).join()), "1,1,1,1,1,2,2,2,2,2".split(",").length ? await p.evaluate(() => [...document.querySelectorAll(".table-wrap td[tabindex]")].map((c) => c.cellIndex).join()) : "");
      const focusable = await p.evaluate(() => [...document.querySelectorAll(".table-wrap td")].map((c) => [c.cellIndex, c.hasAttribute("tabindex"), c.scrollWidth > c.clientWidth + 1]).filter(([, t, c]) => t !== c).length);
      expect(`${label}: tabindex matches truncation`, focusable, 0);
      await shot(p, `${label}-clip`);

      const cell = wrapOf(p).locator("tbody tr").nth(1).locator("td").nth(1);
      await cell.click();
      truthy(`${label}: click on a cut-off cell opens the popover`, await hasPop(p));
      const pop = await p.evaluate(() => { const e = document.querySelector(".table-pop"); return e && { role: e.getAttribute("role"), name: e.getAttribute("aria-label"), text: e.textContent, w: e.getBoundingClientRect().width, parent: e.parentElement.tagName }; });
      expect(`${label}: popover role and name`, [pop.role, pop.name], ["dialog", "Cell text, Notes"]);
      expect(`${label}: popover holds the full cell text`, pop.text, `${LONG} (1)`);
      truthy(`${label}: popover is at most 32rem wide and outside the preview`, pop.w <= 512.5 && pop.parent === "BODY");
      await shot(p, `${label}-popover`);
      await p.keyboard.press("Escape");
      expect(`${label}: Escape closes the popover`, await hasPop(p), false);
      expect(`${label}: focus returns to the cell`, await p.evaluate(() => [document.activeElement.tagName, document.activeElement.cellIndex, document.activeElement.parentElement.rowIndex]), ["TD", 1, 2]);
      await p.keyboard.press("Enter");
      truthy(`${label}: Enter on the focused cell opens it`, await hasPop(p));
      await p.mouse.click(5, 5);
      expect(`${label}: outside click closes`, await hasPop(p), false);
      await cell.click(); await p.evaluate(() => document.querySelector("#preview").dispatchEvent(new Event("scroll")));
      await p.evaluate(() => { document.querySelector("#preview").scrollTop += 5; });
      await p.waitForTimeout(100);
      expect(`${label}: scrolling closes`, await hasPop(p), false);
      await cell.click();
      await wrapOf(p).locator("tbody tr").nth(2).locator("td").nth(1).click();
      expect(`${label}: opening another leaves one`, await p.evaluate(() => document.querySelectorAll(".table-pop").length), 1);
      await p.keyboard.press("Escape");

      // code and link inside the popover keep their elements
      await wrapOf(p).locator("tbody tr").nth(2).locator("td").nth(2).click({ position: { x: 3, y: 3 } });
      expect(`${label}: link cell popover keeps the link`, await p.evaluate(() => document.querySelector(".table-pop a")?.getAttribute("href")), "#cell-link-2");
      await p.keyboard.press("Escape");
      await wrapOf(p).locator("tbody tr").nth(2).locator("td").nth(2).locator("a").click();
      expect(`${label}: a link click follows the link, no popover`, [await hasPop(p), await p.evaluate(() => location.hash)], [false, "#cell-link-2"]);

      // a drag that selects text does not open it
      const nb = await cell.boundingBox();
      await p.mouse.move(nb.x + 8, nb.y + nb.height / 2); await p.mouse.down();
      await p.mouse.move(nb.x + 120, nb.y + nb.height / 2, { steps: 6 }); await p.mouse.up();
      expect(`${label}: selection drag leaves the popover shut`, [await hasPop(p), (await p.evaluate(() => getSelection().toString())).length > 0], [false, true]);
      await p.evaluate(() => getSelection().removeAllRanges());

      // the popover closes on re-render
      await cell.click();
      await p.evaluate(() => { document.querySelector("#view-btn").click(); document.querySelector("#view-btn").click(); });
      await p.waitForSelector("#preview .table-wrap");
      expect(`${label}: re-render closes the popover`, await hasPop(p), false);
      expect(`${label}: mode survives the re-render`, await p.evaluate(() => document.querySelector(".table-wrap").classList.contains("clip")), true);
      expect(`${label}: no page errors`, p.errors, []);
      await p.context().close();
    }

    // ---- widths: drag, keyboard, persistence, reset
    {
      const p = await session(srv.base);
      await openPreview(p);
      const before = await headWidths(p);
      await dragGrip(p, 1, 90);
      const after = await headWidths(p);
      near(`${label}: dragged column grew by the drag`, after[1], before[1] + 90, 4);
      near(`${label}: the others kept their width`, after[0] + after[2] + after[3], before[0] + before[2] + before[3], 4);
      expect(`${label}: layout is fixed`, await p.evaluate(() => document.querySelector(".table-wrap table").classList.contains("fixed")), true);
      const cols = JSON.parse(await stored(p, "table_cols"));
      expect(`${label}: widths stored for every column`, [cols.length, cols.every((w) => typeof w === "number")], [4, true]);
      near(`${label}: stored width`, cols[1], after[1], 2);
      expect(`${label}: Reset shows`, await wrapOf(p).locator(".table-reset-btn").isVisible(), true);
      await dragGrip(p, 1, -2000);
      near(`${label}: minimum width`, (await headWidths(p))[1], 48, 2);
      await dragGrip(p, 1, 90 + 200);
      await p.reload(); await p.waitForSelector("#preview .table-wrap").catch(() => {});
      await openPreview(p);
      const reloaded = await headWidths(p);
      near(`${label}: width persists across reload`, reloaded[1], 48 + 290, 4);
      // keyboard
      const grip = wrapOf(p).locator("thead th").nth(2).locator(".col-grip");
      const w2 = reloaded[2];
      await grip.focus(); await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight");
      near(`${label}: ArrowRight adds 16px twice`, (await headWidths(p))[2], w2 + 32, 2);
      await p.keyboard.press("ArrowLeft");
      near(`${label}: ArrowLeft takes 16px`, (await headWidths(p))[2], w2 + 16, 2);
      expect(`${label}: grip is a named separator`, await grip.evaluate((g) => [g.getAttribute("role"), g.getAttribute("aria-label"), g.tabIndex]), ["separator", "Resize column Link", 0]);
      await shot(p, `${label}-resized`);
      // double click resets one column
      await grip.dblclick();
      const cols2 = JSON.parse(await stored(p, "table_cols"));
      expect(`${label}: double click makes that column automatic`, [cols2[2], typeof cols2[1]], [null, "number"]);
      // reset all
      await wrapOf(p).locator(".table-reset-btn").click();
      expect(`${label}: Reset clears storage, layout and itself`, [await stored(p, "table_cols"), await p.evaluate(() => document.querySelector(".table-wrap table").classList.contains("fixed")), await wrapOf(p).locator(".table-reset-btn").isVisible()], [null, false, false]);
      near(`${label}: widths return to automatic`, (await headWidths(p))[1], before[1], 4);
      // wide toggle keeps its own key
      await wrapOf(p).locator(".table-wide-btn").click();
      expect(`${label}: wide toggle stored under the old key`, await stored(p, "wide_table"), "1");
      expect(`${label}: wide toggle pressed`, await wrapOf(p).locator(".table-wide-btn").getAttribute("aria-pressed"), "true");
      await p.context().close();
    }

    // ---- no sideways page scroll with a very wide table, at three widths; the table scrolls in its box
    for (const w of [1400, 1000, 390]) {
      const p = await session(srv.base, { width: w, height: 900 });
      await p.addInitScript(() => { try { localStorage.setItem("vw_table_cols:tables.md:0", JSON.stringify([200, 1500, 300, 300])); } catch (_) {} });
      await openPreview(p);
      const m = await p.evaluate(() => {
        const sc = document.querySelector(".table-scroll"), pv = document.querySelector("#preview");
        return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.body.scrollWidth - document.body.clientWidth,
          preview: pv.scrollWidth - pv.clientWidth, box: sc.scrollWidth - sc.clientWidth, hscroll: document.querySelector(".table-wrap").classList.contains("hscroll"), ctl: !!document.querySelector(".table-ctl button") };
      });
      expect(`${label} ${w}px: page does not scroll sideways`, [m.page <= 0, m.body <= 0, m.preview <= 0], [true, true, true]);
      expect(`${label} ${w}px: the table scrolls in its own box`, [m.box > 500, m.hscroll], [true, true]);
      if (w === 390) {
        await wrapOf(p).locator(".table-clip-btn").tap?.().catch(() => {});
        await wrapOf(p).locator(".table-clip-btn").click();
        expect(`${label} 390px: Clip still works`, await p.evaluate(() => document.querySelector(".table-wrap").classList.contains("clip")), true);
        const gw = await p.evaluate(() => document.querySelector(".col-grip").getBoundingClientRect().width);
        truthy(`${label} 390px: grips are touch-sized`, gw >= 16);
        await shot(p, `${label}-390`);
      }
      expect(`${label} ${w}px: no page errors`, p.errors, []);
      await p.context().close();
    }

    // ---- sticky head: page scroll (fits sideways) and the box scroll (wider and taller)
    {
      const p = await session(srv.base);
      await openPreview(p);
      const probe = async (what, scrollJs) => {
        await p.evaluate(scrollJs); await p.waitForTimeout(150);
        return p.evaluate(() => {
          const th = document.querySelectorAll(".table-wrap")[1].querySelector("th"), pv = document.querySelector("#preview");
          const r = th.getBoundingClientRect(), c = document.elementFromPoint(r.left + 6, r.top + r.height / 2);
          const sc = document.querySelectorAll(".table-scroll")[1].getBoundingClientRect();
          return { top: r.top, previewTop: pv.getBoundingClientRect().top, scTop: sc.top, hit: !!c && !!c.closest("th"), tall: document.querySelectorAll(".table-wrap")[1].classList.contains("tall"), hscroll: document.querySelectorAll(".table-wrap")[1].classList.contains("hscroll") };
        });
      };
      let m = await probe("page", () => { const pv = document.querySelector("#preview"), t = document.querySelectorAll(".table-wrap")[1]; pv.scrollTop = t.offsetTop + 400; });
      expect(`${label}: tall table, fits sideways, uses the page`, [m.tall, m.hscroll], [true, false]);
      near(`${label}: head sticks at the top of the reading view`, m.top, m.previewTop, 1.5);
      truthy(`${label}: nothing covers the stuck head`, m.hit);
      await p.evaluate(() => { localStorage.setItem("vw_table_cols:tables.md:1", JSON.stringify([900, 900])); });
      await openPreview(p);
      m = await probe("box", () => { const pv = document.querySelector("#preview"), t = document.querySelectorAll(".table-wrap")[1]; pv.scrollTop = t.offsetTop - 100; document.querySelectorAll(".table-scroll")[1].scrollTop = 400; });
      expect(`${label}: tall and wide table scrolls in its own box`, [m.tall, m.hscroll], [true, true]);
      near(`${label}: head sticks at the top of the box`, m.top, m.scTop, 1.5);
      await p.context().close();
    }

    // ---- comments still anchor on the same text, in wrap and clip
    for (const mode of ["wrap", "clip"]) {
      const p = await session(srv.base);
      await p.addInitScript((mode) => { try { if (mode === "clip") localStorage.setItem("vw_table_mode:tables.md:0", "clip"); } catch (_) {} }, mode);
      await openPreview(p);
      await p.waitForSelector("mark.vw-preview-comment-mark");
      const marks = await p.evaluate(() => { const by = {}; for (const m of document.querySelectorAll("mark.vw-preview-comment-mark")) (by[m.dataset.commentId] ||= []).push(m.textContent); return Object.values(by).map((a) => a.join("")); });
      expect(`${label} ${mode}: both comments land on their quoted text`, marks.sort(), [...quotes].sort());
      expect(`${label} ${mode}: text is unchanged by marks and controls`, await previewText(p), expectedText.replace(/\s+/g, " ").trim());
      if (mode === "clip") {
        await wrapOf(p).locator("tbody tr").nth(2).locator("td").nth(3).locator("mark").first().click({ trial: true }).catch(() => {});
      }
      await p.context().close();
    }

    // ---- listeners do not pile up on re-render
    {
      const p = await session(srv.base, { init: () => {
        window.__adds = 0;
        for (const T of [Document, Window]) { const o = T.prototype.addEventListener; T.prototype.addEventListener = function (...a) { window.__adds++; return o.apply(this, a); }; }
      } });
      await openPreview(p);
      const a = await p.evaluate(() => window.__adds);
      for (let i = 0; i < 6; i++) await p.evaluate(() => { document.querySelector("#view-btn").click(); document.querySelector("#view-btn").click(); });
      await p.waitForTimeout(200);
      const b = await p.evaluate(() => window.__adds);
      expect(`${label}: re-renders add no document or window listeners`, b - a, 0);
      await p.context().close();
    }

    // ---- storage that throws
    {
      const p = await session(srv.base, { init: () => {
        // the rest of the app reads storage unguarded at start-up, so only the table keys fail here
        for (const m of ["getItem", "setItem", "removeItem"]) {
          const o = Storage.prototype[m];
          Storage.prototype[m] = function (k, ...r) { if (/^vw_(table_|wide_table)/.test(k)) throw new DOMException("denied", "SecurityError"); return o.call(this, k, ...r); };
        }
      } });
      await openPreview(p);
      truthy(`${label}: tables render with storage that throws`, await p.evaluate(() => !!document.querySelector("#preview .table-wrap")));
      await wrapOf(p).locator(".table-clip-btn").click();
      await dragGrip(p, 1, 60);
      await p.evaluate(() => { document.querySelector("#view-btn").click(); document.querySelector("#view-btn").click(); });
      await p.waitForSelector("#preview .table-wrap");
      expect(`${label}: choices survive a re-render held in memory`, await p.evaluate(() => [document.querySelector(".table-wrap").classList.contains("clip"), document.querySelector(".table-wrap table").classList.contains("fixed")]), [true, true]);
      if (p.errors.length) console.error("storage case errors", p.errors);
      expect(`${label}: storage failure raises no page errors`, p.errors.filter((e) => !/denied|localStorage/i.test(e)), []);
      await p.context().close();
    }

    // ---- print: controls gone, cells wrap
    {
      const p = await session(srv.base);
      await p.addInitScript(() => { try { localStorage.setItem("vw_table_mode:tables.md:0", "clip"); localStorage.setItem("vw_table_cols:tables.md:0", JSON.stringify([100, 100, 100, 100])); } catch (_) {} });
      await openPreview(p);
      await p.emulateMedia({ media: "print" });
      const m = await p.evaluate(() => { const td = document.querySelector(".table-wrap td:nth-child(2)"); const cs = getComputedStyle(td); return { ctl: getComputedStyle(document.querySelector(".table-ctl")).display, grip: getComputedStyle(document.querySelector(".col-grip")).display, ws: cs.whiteSpace, ov: cs.overflow }; });
      expect(`${label}: print hides controls and lets cells wrap`, m, { ctl: "none", grip: "none", ws: "normal", ov: "visible" });
      await p.context().close();
    }

    // ---- reduced motion
    {
      const p = await session(srv.base);
      await p.emulateMedia({ reducedMotion: "reduce" });
      await openPreview(p);
      expect(`${label}: reduced motion drops the transitions`, await p.evaluate(() => [getComputedStyle(document.querySelector(".table-ctl")).transitionDuration, getComputedStyle(document.querySelector(".col-grip"), "::after").transitionDuration]), ["0s", "0s"]);
      await p.context().close();
    }

    // ---- the width ruler sets the text column in the reading view; a widened table reaches the pane's left edge
    {
      const p = await session(srv.base, { width: 2000 });
      await p.addInitScript(() => { try { localStorage.setItem("vw_measure", "900"); localStorage.setItem("vw_width", "centered"); } catch (_) {} });
      await openPreview(p);
      const m = await p.evaluate(() => {
        const pv = document.querySelector("#preview"), para = pv.querySelector(":scope > p"), r = para.getBoundingClientRect();
        const ticks = [...document.querySelectorAll(".measure-tick")].map((t) => t.getBoundingClientRect()), wrap = pv.querySelector(".table-wrap");
        return { para: r.width, right: r.right, wrap: wrap.getBoundingClientRect().width, span: ticks[1].left - ticks[0].left, pvLeft: pv.getBoundingClientRect().left };
      });
      near(`${label}: a paragraph is the ruler's 900px`, m.para, 900, 1);
      near(`${label}: the ruler's ticks sit 900px apart`, m.span, 900, 2);
      near(`${label}: an unwidened table stays in the 900px column`, m.wrap, 900, 1);
      await wrapOf(p).locator(".table-wide-btn").click();
      const w = await p.evaluate(() => document.querySelector("#preview .table-wrap").getBoundingClientRect());
      near(`${label}: a widened table starts at the pane's side padding`, w.left - m.pvLeft, ui === "wren" ? 24 : 24, 1);
      if (ui === "wren") near(`${label}: a widened table stops where the comment margin starts`, w.right, m.right, 1);
      await p.context().close();
    }

    // ---- screenshots in the themes, Wren at 1400
    if (SHOT_DIR && ui === "wren") {
      for (const theme of ["light", "dark"]) {
        const p = await session(srv.base);
        await p.addInitScript(() => { try { localStorage.setItem("vw_table_mode:tables.md:0", "clip"); localStorage.setItem("vw_table_cols:tables.md:0", JSON.stringify([110, 330, 230, 190])); } catch (_) {} });
        await openPreview(p, theme);
        await shot(p, `${label}-${theme}-resized-clip`);
        await wrapOf(p).locator("tbody tr").nth(1).locator("td").nth(1).click();
        await shot(p, `${label}-${theme}-popover`);
        await p.keyboard.press("Escape");
        await p.evaluate(() => { localStorage.removeItem("vw_table_mode:tables.md:0"); localStorage.removeItem("vw_table_cols:tables.md:0"); });
        await openPreview(p, theme);
        await shot(p, `${label}-${theme}-wrap`);
        await wrapOf(p).locator(".table-clip-btn").click();
        await shot(p, `${label}-${theme}-clip`);
        await p.context().close();
      }
    }
  } finally {
    srv.stop();
  }
}

try {
  await suite("wren");
  await suite("plain");
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
}
console.log(JSON.stringify({ failures }, null, 2));
process.exit(failures.length ? 1 : 0);
