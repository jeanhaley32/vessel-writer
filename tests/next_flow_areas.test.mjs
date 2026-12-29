// Browser test: what static/next/flow-picture.js reads out of a drawing with areas and layers, and what an edit of
// static/next/flow-model.js made from that reading then draws. The drawings are the app's own.
//   node tests/next_flow_areas.test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const TYPST = process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst");
if (!fs.existsSync(path.join(TYPST, "packages/preview"))) { console.log("skipped: typst is not installed (python3 tools/typst_seed.py)"); process.exit(0); }
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got)); if (!ok) failures.push(what); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "flowareas-")), base = `http://127.0.0.1:${port}/`;
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", LISTEN_INJECT_URL: "http://127.0.0.1:9/",
    WRITER_TYPST_HOME: TYPST, WRITER_TYPST_CACHE: root + "/cache", WRITER_TYPST_TIMEOUT: "30" } });
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "api/tree");
  await page.evaluate(async () => {
    const M = await import("/static/next/flow-model.js"), { readPicture } = await import("/static/next/flow-picture.js");
    const draw = async (source) => {
      const answer = await fetch("/api/typst/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, theme: "light", parts: true }) });
      const body = await answer.json();
      if (!answer.ok) throw new Error(body.detail);
      document.body.innerHTML = body.svg;
      return document.querySelector("svg");
    };
    const counts = (flow) => ({ boxes: flow.nodes.length, arrows: flow.edges.length, areas: flow.areas.length });
    // the drawing of a source, read as the model says it should be
    window.seen = async (source, change = {}) => {
      const flow = M.readFlow(source);
      if (flow.reason) throw new Error(flow.reason);
      return { flow, picture: readPicture(await draw(source), { ...counts(flow), hidden: M.hiddenOf(flow), ...change }) };
    };
    window.M = M;
  });

  const CHART = `#flow((
  ("u", "User", 3),
  ("web", "Web", 1),
  ("api", "API", 2),
  ("db", "Store", "db", 5, (layer: "Planned")),
), edges: (
  ("u", "cloud", "uses"), ("web", "api"), ("api", "db"),
), areas: (
  ("cloud", "In the cloud", ("web", "inner"), (colour: 4)),
  ("inner", "Services", ("api",), (colour: 6)),
  ("later", "Later", ("db",), (layer: "Planned")),
), layers: ("Today", "Planned"))`;

  same("each box and area is read, and lies where it should", await page.evaluate(async (source) => {
    const { picture } = await window.seen(source);
    const inside = (a, b) => Math.abs(a.x - b.x) <= (b.w - a.w) / 2 + 0.01 && Math.abs(a.y - b.y) <= (b.h - a.h) / 2 + 0.01;
    const [cloud, inner, later] = picture.areas;
    return [picture.nodes.length, picture.areas.length, inside(picture.nodes[1], cloud), inside(inner, cloud), inside(picture.nodes[2], inner), inside(picture.nodes[3], later),
      inside(picture.nodes[0], cloud), picture.areas.every((area) => inside(area.title, area) && inside(area.least, area) && area.points.length === 8),
      picture.areas.map((area) => [Math.round(area.points[0][0]), Math.round(area.points[0][1] + area.h / 2)]), picture.edges.map((edge) => !!edge)];
  }, CHART), [4, 3, true, true, true, true, false, true, [[0, 0], [0, 0], [0, 0]], [true, true, true]]);

  same("the elements are each their own", await page.evaluate(async (source) => {
    const { picture } = await window.seen(source);
    const palette = (els) => els.map((el) => el.getAttribute("stroke"));
    return [picture.areas.map((area) => [area.els.frame.querySelectorAll("path[stroke]:not([stroke='#00000000'])").length, area.els.words.querySelectorAll("use").length > 0]),
      picture.nodes.map((node) => new Set(palette(node.els.outline)).size)];
  }, CHART), [[[1, true], [1, true], [1, true]], [1, 1, 1, 1]]);

  const HIDDEN = CHART.replace('("Today", "Planned")', '("Today", ("Planned", (hidden: true)))');
  same("what is hidden is null, not a mismatch", await page.evaluate(async (source) => {
    const { picture } = await window.seen(source);
    return picture && [picture.nodes.map((node) => !!node), picture.areas.map((area) => !!area), picture.edges.map((edge) => !!edge)];
  }, HIDDEN), [[true, true, true, false], [true, true, false], [true, true, false]]);

  same("a drawing that is not of the chart is still a mismatch", await page.evaluate(async ([source, hidden]) => {
    const all = async (change, of = source) => (await window.seen(of, change)).picture === null;
    return [await all({ areas: 0 }), await all({ areas: 2 }), await all({ boxes: 5 }), await all({ hidden: {} }, hidden), await all({ hidden: { nodes: new Set([0]) } })];
  }, [CHART, HIDDEN]), [true, true, true, true, true]);

  same("a chart with everything hidden reads", await page.evaluate(async () => {
    const { picture } = await window.seen('#flow((("a", "A"),), areas: (("m", "M", ("a",)),), layers: (("L", (hidden: true)),))');
    return picture && [picture.nodes, picture.areas];
  }), [[null], [null]]);

  same("an empty area alone reads", await page.evaluate(async () => {
    const { picture } = await window.seen('#flow((), areas: (("m", "", ()),))');
    return picture && [picture.areas.length, picture.areas[0].w >= 96, !!picture.areas[0].els.words];
  }), [1, true, true]);

  same("an area moved by what was read goes there with all in it, as large as it was", await page.evaluate(async (source) => {
    const { flow, picture } = await window.seen(source);
    const middles = (list, things) => Object.fromEntries(things.map((one, i) => [list[i].id, [one.x, one.y]]));
    const moved = window.M.applied(source, window.M.edit(flow, window.M.moveArea(flow, "cloud", [40, 300], { nodes: middles(flow.nodes, picture.nodes), areas: middles(flow.areas, picture.areas) })));
    const after = (await window.seen(moved)).picture;
    const by = (a, b) => [Math.round(b.x - a.x), Math.round(b.y - a.y), Math.round(b.w - a.w), Math.round(b.h - a.h)];
    return [by(picture.areas[0], after.areas[0]), by(picture.areas[1], after.areas[1]), by(picture.nodes[1], after.nodes[1]), by(picture.nodes[2], after.nodes[2]), by(picture.nodes[0], after.nodes[0])];
  }, CHART), [[40, 300, 0, 0], [40, 300, 0, 0], [40, 300, 0, 0], [40, 300, 0, 0], [0, 0, 0, 0]]);

  same("a kit's key takes nothing from the reading", await page.evaluate(async () => {
    const { picture } = await window.seen('#flow(kit: "Architecture", key: true, (("a", "A", (kind: "db")),), areas: (("m", "M", ("a",), (kind: "network")),))');
    return picture && [picture.nodes.length, picture.areas.length, picture.nodes[0].els.outline.length > 0];
  }), [1, 1, true]);

  same("no errors on the page", errors, []);
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? `${failures.length} failed` : "all passed");
process.exit(failures.length ? 1 : 0);
