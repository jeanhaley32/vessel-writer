// What the browser tests of the flowchart editor share: a server, a browser, the small host page (tests/pages/flow_host.html)
// and a hand on it. `run(body)` skips when typst is not installed, and ends the process.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const TYPST_HOME = process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst");
const lock = JSON.parse(fs.readFileSync(path.join(REPO, "backend/extensions/typst/typst.lock"), "utf8"));
if (!fs.existsSync(path.join(TYPST_HOME, lock.typst.version, "typst"))) { console.log("skipped: typst is not installed (python3 tools/typst_seed.py)"); process.exit(0); }

export const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
export const report = (ok, what, got, want) => { console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };
export const same = (what, got, want) => report(JSON.stringify(got) === JSON.stringify(want), what, got, want);
export const near = (what, got, want, tol = 1.5) => report(got.length === want.length && got.every((n, i) => Math.abs(n - want[i]) <= tol), what, got, `${want} +-${tol}`);
export const has = (what, text, part) => report(text.includes(part), what, text, "has " + part);
// A wait, or a step with waits in it, by name: one that gives up says where it was, the outermost name first
export const until = async (name, waiting) => {
  try { return await waiting; } catch (e) { e.steps = [name, ...e.steps ?? []]; throw e; }
};

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextflow-")); export const base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_TYPST_HOME: TYPST_HOME,
    WRITER_TYPST_CACHE: root + "/cache", WRITER_TYPST_TIMEOUT: "120" } });      // the machine may be busy with other tests

export const CHART = `#flow((
  ("a", "Start", "pill"), // the way in
  ("b", "Is it fine?", "diamond", (kind: "question")),
  ("c", "Carry on"),
  ("d", "Stop", "pill", 6),
), edges: (
  ("a", "b"),
  ("b", "c", "yes"),
  ("b", "d", "no", "dashed"),
))`;
export const CHAIN = '#flow((("a", "One"), ("b", "Two"), ("c", "Three")))';
export const FAR = '#flow((("a", "Alpha", (at: (0pt, 0pt))), ("b", "Beta", (at: (200pt, 0pt))), ("c", "Gamma", (at: (120pt, 160pt)))), edges: (("a", "b"),))';

// how far each box and area of the overlay is from the one drawn
export const parts = async (page, find = () => document.querySelector("#picture").shadowRoot.querySelector("svg")) => (await page.evaluateHandle(find)).evaluate(async (svg) => {
  const M = await import("/static/next/flow-model.js"), flow = M.readFlow(document.querySelector("#source")?.value ?? window.vesselNext.figureView.source);
  const at = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
  const mark = (code) => at(svg.querySelector(`path[stroke-miterlimit="${code}"]`));
  const off = (el, [x, y, w, h], line) => { const [a, b, c, d] = at(el); return Math.max(Math.abs(a + c / 2 - x - w / 2), Math.abs(b + d / 2 - y - h / 2), Math.abs(c - w - line), Math.abs(d - h - line)); };
  return [...[...document.querySelectorAll(".flow-box")].map((el) => off(el, mark(100000 + flow.nodes.findIndex((node) => node.id === el.dataset.id)), 4)),
    ...[...document.querySelectorAll(".flow-area")].map((el) => off(el.querySelector(".line"), mark(800000 + flow.areas.findIndex((area) => area.id === el.dataset.id)), 0))];
});

export const errors = [];
let browser;
export const openBrowser = () => browser;
export async function session(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, ...options });
  await context.route(base + "flow-host", (route) => route.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(REPO, "tests/pages/flow_host.html"), "utf8") }));
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push("dialog"); d.dismiss(); });
  await until("the host page to load", page.goto(base + "flow-host"));
  await until("the host page's script", page.waitForFunction(() => window.host));
  const host = new Host(page);
  await host.open("#flow(())");
  await until("the menus and toolbars of the page", page.waitForFunction(() => customElements.get("ui-menu") && customElements.get("ui-toolbar")));
  return host;
}

export class Host {
  constructor(page) { this.page = page; }
  async open(source) { await this.page.keyboard.press("Escape"); await this.page.evaluate((s) => { window.host.open(s); }, source); await this.settled(`opening ${source.replace(/\s+/g, " ").slice(0, 60)}`); }
  source() { return this.page.inputValue("#source"); }
  edits() { return this.page.evaluate(() => window.host.edits.length); }
  // drawn from the source as it is now, and at rest
  settled(name = "the picture") {
    return until(`${name}: drawn and at rest`, this.page.waitForFunction(() => window.host.drew === document.querySelector("#source").value && !window.host.waiting && !document.querySelector(".flow-layer").getAnimations().length, null, { timeout: 150000 }));
  }
  // the box as drawn: its middle and size on the screen
  box(id) {
    return this.page.evaluate((id) => { const r = document.querySelector(`.flow-box[data-id="${id}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; }, id);
  }
  async point(id, fx = 0, fy = 0) { const [x, y, w, h] = await this.box(id); return [x + fx * w / 2, y + fy * h / 2]; }
  // an area as the overlay has it, and where it can be taken hold of: its title, and a point of its border a fifth of the way along the foot
  area(id) {
    return this.page.evaluate((id) => {
      const [line, , name] = document.querySelector(`.flow-area[data-id="${id}"]`).children, r = line.getBoundingClientRect(), t = name.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, title: [t.x + t.width / 2, t.y + t.height / 2], border: [r.x + r.width / 5, r.bottom], chosen: line.parentElement.matches(".chosen"), lit: line.parentElement.matches(".target") };
    }, id);
  }
  chosen() { return this.page.evaluate(() => [...document.querySelectorAll(".flow-box.chosen, .flow-area.chosen")].map((el) => el.dataset.id)); }
  arrow() { return this.page.evaluate(() => { const el = document.querySelector(".flow-arrow.chosen"); return el && JSON.parse(el.dataset.arrow).slice(0, 2).join(">"); }); }
  scale() { return this.page.evaluate(() => { const svg = document.querySelector(".flow-layer"); return svg.getBoundingClientRect().width / svg.viewBox.baseVal.width; }); }
  async click(id, options) { await this.page.mouse.click(...await this.point(id), options); }
  async clickArrow(from, to) {
    await this.page.keyboard.press("Escape");      // the bar of what was chosen may lie over it
    const spot = await this.page.evaluate((name) => {
      const el = [...document.querySelectorAll(".flow-arrow")].find((g) => JSON.parse(g.dataset.arrow).slice(0, 2).join(">") === name).querySelector(".line");
      const p = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM());
      return [p.x, p.y];
    }, `${from}>${to}`);
    await this.page.mouse.click(...spot);
  }
  async drag([x, y], [tx, ty], { keys = [], drop = true, steps = 6 } = {}) {
    await this.page.mouse.move(x, y); await this.page.mouse.down();
    for (const key of keys) await this.page.keyboard.down(key);
    await this.page.mouse.move(tx, ty, { steps });
    if (drop) { await this.page.mouse.up(); }
    for (const key of keys) await this.page.keyboard.up(key);
  }
  async hold(id, point) {
    await this.page.mouse.move(...await this.point(id));
    return this.page.evaluate(([id, point]) => { const r = document.querySelector(`.flow-hold[data-id="${id}"][data-point="${point}"] .dot`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [id, point]);
  }
  // Presses the button of the menu a thing is in, where that is shut: More, or a menu with two choices in it
  async #reach(selector) {
    const shut = await this.page.evaluate((selector) => { const content = document.querySelector(selector)?.closest("ui-menu-content"); return !!content && !content.hasAttribute("data-open"); }, selector);
    if (shut) await this.page.locator(selector).locator("xpath=ancestor::ui-menu[1]/ui-menu-trigger/button").click();
  }
  async act(name) { const button = `.flow-bar:not([hidden]) [data-act="${name}"]`; await this.#reach(button); await this.page.click(button); }
  async pick(bar, menu, value) {
    if (bar === "chart") await this.page.keyboard.press("Escape");      // its bar is there when nothing is chosen
    const item = `.flow-bar-${bar} [data-menu="${menu}"] [value="${value}"]`;
    await this.#reach(item);
    await this.page.click(item);
  }
  async words(text) { await until(`the field to write "${text}" in`, this.page.waitForSelector(".flow-words")); await this.page.keyboard.press("Control+a"); await this.page.keyboard.type(text); await this.page.keyboard.press("Enter"); }
  async undo() { await this.page.locator(".flow-layer").focus(); await this.page.keyboard.press("Control+z"); await this.settled("after an undo"); }
  shot(name) { return shots ? this.page.screenshot({ path: path.join(shots, `flow-${name}.png`) }) : null; }
  // `run` once: the source it makes is one edit, drawn, and one undo gives the old one back
  one(what, run, check) {
    return until(what, (async () => {
      const before = await this.source(), edits = await this.edits();
      await run();
      await this.page.waitForFunction((n) => window.host.edits.length > n, edits, { timeout: 10000 }).catch(() => {});
      await this.settled("after the edit");
      const offs = await parts(this.page);
      report(offs.every((off) => off < 1.6), `${what}: the overlay is on the picture`, offs, "all < 1.6");
      same(`${what}: one edit, and it draws`, [await this.edits() - edits, await this.page.evaluate(() => window.host.error)], [1, null]);
      await check(await this.source());
      await this.undo();
      same(`${what}: one undo`, await this.source(), before);
    })());
  }
}

export async function run(body) {
  let stopped = "";
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
    browser = await chromium.launch({ executablePath: chromiumPath });
    await body(await session());
    same("nothing went wrong in the page", errors, []);
  } catch (e) {
    stopped = e.steps ? `, stopped at ${e.steps.join(" > ")}` : "";
    failures.push({ what: "the test ran", got: String(e.stack), want: "no exception" });
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
  for (const { what, got, want } of failures) console.log(`FAIL  ${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  console.log(failures.length ? `${failures.length} failed${stopped}` : "all passed");      // last, where tools/browser_tests.sh shows it
  process.exit(failures.length ? 1 : 0);
}
