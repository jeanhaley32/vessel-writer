// Browser test of ```blueprint figures: in the reading view (drawn beside a typst figure, an error naming its
// line, the download bar saving DXF and the ASCII map, remembered across a refresh, redrawn on a new theme, a
// hostile label inert), a plan with actors (paused under reduced motion, playing otherwise, the scrubber
// showing the moments the server says the player is seen, the page's timeline maths, a still SVG) and the chat
// pane (drawn from a reply, full-screen viewer). Like typst_figures.test.mjs
// it starts the app from this checkout with a throwaway root, state and cache (the real typst install is used),
// and a stub chat page beside a fake relay. Skips cleanly when typst is not installed.
//
//   node tests/blueprint_figures.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STATIC = path.join(REPO, "static");
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const TYPST_HOME = process.env.WRITER_TYPST_HOME || path.join(homedir(), ".local/share/vessel-writer/typst");
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const lock = JSON.parse(fs.readFileSync(path.join(REPO, "backend/extensions/typst/typst.lock"), "utf8"));
if (!fs.existsSync(path.join(TYPST_HOME, lock.typst.version, "typst")) || !fs.existsSync(path.join(TYPST_HOME, "packages/preview"))) {
  console.log("skipped: typst is not installed (python3 tools/typst_seed.py)");
  process.exit(0);
}

const failures = [];
let checks = 0;
const expect = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { checks++; if (!got) failures.push({ what, got, want: "truthy" }); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

// --- the app ---
const tmp = fs.mkdtempSync(path.join(tmpdir(), "vw-blueprint-"));
fs.mkdirSync(path.join(tmp, "root")); fs.mkdirSync(path.join(tmp, "state"));
const appPort = await freePort();
const app = spawn(UVICORN, ["app:app", "--app-dir", path.join(REPO, "backend"), "--host", "127.0.0.1", "--port", String(appPort), "--timeout-graceful-shutdown", "1"], {
  env: { WRITER_PAGE: "classic", PATH: process.env.PATH, HOME: tmp, WRITER_ROOT: path.join(tmp, "root"), WRITER_STATE_DIR: path.join(tmp, "state"),
    WRITER_HOST: "127.0.0.1", WRITER_TYPST_HOME: TYPST_HOME, WRITER_TYPST_CACHE: path.join(tmp, "cache"),
    LISTEN_INJECT_URL: "http://127.0.0.1:9/", INGEST_QDRANT_URL: "http://127.0.0.1:9" },
  cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
let appLog = "";
app.stdout.on("data", (d) => { appLog += d; }); app.stderr.on("data", (d) => { appLog += d; });
const APP = `http://127.0.0.1:${appPort}`;
const stopAll = () => { try { process.kill(app.pid, "SIGTERM"); } catch (_) {} setTimeout(() => { try { process.kill(app.pid, "SIGKILL"); } catch (_) {} }, 3000).unref(); fs.rmSync(tmp, { recursive: true, force: true }); };
for (let i = 0; ; i++) {
  try { if ((await fetch(APP + "/")).ok) break; } catch (_) {}
  if (i > 100) { stopAll(); throw new Error("app did not start:\n" + appLog); }
  await sleep(150);
}

// --- a stub chat page, a fake relay, and the render call forwarded to the app ---
const relay = { open: new Set() };
const pushReply = (text) => { for (const res of relay.open) res.write(`data: ${JSON.stringify({ text })}\n\n`); };
const CONFIG = { owner: "Tester", assistant: "Rodin", relay: "/relaychat" };
const stub = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>window.vesselConfig = ${JSON.stringify(CONFIG)};</script>
<link rel="stylesheet" href="/static/tokens.css"><link rel="stylesheet" href="/static/panel.css"></head>
<body style="margin:0;background:var(--paper)"><button id="chat-btn"></button>
<script src="/static/vendor/marked/marked.min.js"></script><script src="/static/markdown.js"></script>
<script src="/static/vendor/mermaid/mermaid.min.js"></script><script src="/static/diagrams.js"></script>
<script src="/static/typst-figures.js"></script><script src="/static/panel.js"></script></body></html>`;
const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png" };
const stubServer = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(stub);
  if (url.pathname === "/relaychat/stream") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write("retry: 100\n: hello\n\n");
    relay.open.add(res);
    req.on("close", () => relay.open.delete(res));
    return;
  }
  if (/^\/api\/(typst|blueprint)\/(render|export)$/.test(url.pathname) && req.method === "POST") {
    const parts = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", async () => {
      const r = await fetch(APP + url.pathname, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(parts) });
      const headers = { "content-type": r.headers.get("content-type") || "application/json" };
      if (r.headers.get("content-disposition")) headers["content-disposition"] = r.headers.get("content-disposition");
      res.writeHead(r.status, headers).end(Buffer.from(await r.arrayBuffer()));
    });
    return;
  }
  if (url.pathname.startsWith("/static/")) {
    const file = path.join(STATIC, path.normalize(url.pathname.slice("/static/".length)));
    if (!file.startsWith(STATIC) || !fs.existsSync(file)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  }
  res.writeHead(404).end();
});
const stubPort = await freePort();
await new Promise((ok) => stubServer.listen(stubPort, "127.0.0.1", ok));
const STUB = `http://127.0.0.1:${stubPort}`;

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
const outside = [];
async function session(url, { width = 1100, height = 900, reducedMotion = "no-preference" } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, reducedMotion });
  await ctx.addInitScript(() => {
    if (window.top === window && !sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("vw_chat_open", "true"); }
    window.__hits = [];
    window.alert = (x) => window.__hits.push(String(x));
  });
  await ctx.route((u) => u.hostname !== "127.0.0.1" && !/^(data|blob|about):/.test(u.protocol), (route) => { outside.push(route.request().url()); route.abort(); });
  const page = await ctx.newPage();
  page.errors = [];
  page.renders = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
  page.on("request", (r) => { if (/\/api\/(typst|blueprint)\/render$/.test(r.url())) page.renders.push(JSON.parse(r.postData()).theme); });
  await page.goto(url);
  return page;
}

const PLAN = ["title Test Yard", "map", "#########", "#...#,,,#", "#...D,,,#", "#...#,,,#", "####K####", "#.......#", "#########", "end",
  "zone , hatch 6 Office", "door D swing Office door", "door K slide keycard Gate", "room 2,2 Shop", "room 6,2 Office",
  "patrol 1,5 7,5", "sight 7,5 w 6 90"].join("\n");
const BAD = "map\n#Q#\nend";
const XSS = "title <script>window.__hits.push(1)</script>\nmap\n###\n#.#\n###\nend\nroom 1,1 <img src=x onerror=alert(1)>";
const TYPST = '#flow((("a", "Start", "pill"), ("b", "Done", "pill")))';
const md = ["# Plans", "", "Before.", "", "```blueprint", PLAN, "```", "", "```blueprint", BAD, "```", "", "```typst", TYPST, "```", "",
  "```blueprint", XSS, "```", "", "After.", ""].join("\n");

const figures = (p, scope) => p.evaluate((scope) => [...document.querySelectorAll(`${scope} .typst-figure`)].map((f) => {
  const root = f.querySelector(".typst-figure-view")?.shadowRoot;
  const svg = root && root.querySelector("svg");
  return { kind: f.classList.contains("blueprint-figure") ? "blueprint" : "typst", state: f.dataset.state, theme: f.dataset.theme, hasSvg: !!svg,
    markup: svg ? svg.outerHTML : "", exports: [...f.querySelectorAll(".blueprint-exports button")].map((b) => b.dataset.format),
    error: f.querySelector(".typst-error-msg")?.textContent || "", errorHead: f.querySelector(".typst-error-head")?.textContent || "",
    sourceClass: f.querySelector(".typst-error details code")?.className || "" };
}), scope);
// figures draw as they come near the screen, and a blueprint sheet is tall: bring each one in and wait for it
async function settled(p, scope, n, theme) {
  await p.waitForFunction(([scope, n]) => document.querySelectorAll(`${scope} .typst-figure`).length === n, [scope, n], { timeout: 30000 });
  for (let i = 0; i < n; i++) {
    await p.waitForFunction(([scope, i, theme]) => {     // the preview may rebuild meanwhile: look the figure up each time
      const f = document.querySelectorAll(`${scope} .typst-figure`)[i];
      if (!f) return false;
      f.scrollIntoView({ block: "center" });
      return /^(done|failed)$/.test(f.dataset.state) && (!theme || f.dataset.theme === theme);
    }, [scope, i, theme], { timeout: 30000, polling: 200 });
  }
}

try {
  await fetch(APP + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "plan.md", content: md }) });

  // ---- the reading view
  {
    const p = await session(`${APP}/?doc=plan.md`);
    await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Before."));
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await settled(p, "#preview", 4);
    let figs = await figures(p, "#preview");
    expect("reading view: kinds in order", figs.map((f) => f.kind), ["blueprint", "blueprint", "typst", "blueprint"]);
    expect("reading view: drawn, failed, drawn, drawn", figs.map((f) => f.state), ["done", "failed", "done", "done"]);
    truthy("reading view: the plan is an svg in a shadow root", figs[0].hasSvg && figs[0].markup.includes("<pattern"));
    truthy("reading view: the page's own tree holds no svg of it", await p.evaluate(() => !document.querySelector("#preview .blueprint-figure svg")));
    expect("reading view: a blueprint error has its own heading", figs[1].errorHead, "Blueprint not drawn");
    truthy("reading view: the error names the line and the character", /line 2:.*"Q"/.test(figs[1].error));
    expect("reading view: the folded source keeps its language", figs[1].sourceClass, "language-blueprint");
    expect("reading view: a drawn blueprint has the download bar", figs[0].exports, ["dxf", "json", "map"]);
    expect("reading view: a typst figure has none", figs[2].exports, []);
    expect("reading view: nothing in a hostile label ran", await p.evaluate(() => window.__hits), []);
    expect("reading view: no page errors", p.errors, []);
    truthy("reading view: the light palette's restricted colour (6) tints the plan", figs[0].markup.includes("#b23a3a"));

    // the download bar saves the same source as CAD and as the map rows
    for (const [format, name, check] of [["dxf", "test-yard.dxf", (t) => t.includes("AC1009") && t.trimEnd().endsWith("EOF")],
      ["map", "test-yard.txt", (t) => t.startsWith("#########\n#...#,,,#\n")]]) {
      const [download] = await Promise.all([p.waitForEvent("download"), p.locator(`#preview .blueprint-exports button[data-format="${format}"]`).first().click()]);
      expect(`download ${format}: named after the title`, download.suggestedFilename(), name);
      const file = await download.path();
      truthy(`download ${format}: the file holds the plan`, check(fs.readFileSync(file, "utf8")));
    }
    if (SHOT_DIR) { await p.locator("#preview .blueprint-figure").first().scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(SHOT_DIR, "test-reading-light.png") }); }

    const before = p.renders.length;
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await settled(p, "#preview", 4);
    expect("reading view: a rebuilt preview asks the server for nothing it already has", p.renders.length - before, 0);

    // a new theme redraws each figure as it comes near the screen (a blueprint sheet is tall, so scroll to each)
    await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await settled(p, "#preview", 4, "dark");
    figs = await figures(p, "#preview");
    truthy("dark theme: the plan is redrawn in the dark palette", !figs[0].markup.includes("#b23a3a") && figs[0].hasSvg);
    expect("dark theme: the download bar is still one bar", await p.evaluate(() => document.querySelectorAll("#preview .blueprint-figure:first-child .blueprint-exports").length <= 1), true);
    expect("reading view: no page errors after the theme change", p.errors, []);
    await p.context().close();
  }

  // ---- a plan that moves
  {
    const MOVING = ["title Moving", "map", "#########", "#.......#", "#...#...#", "#...D...#", "#########", "end", "door D slide Door",
      "actor g guard fov 90 range 8 route 1,3 turn e wait 9", "actor player speed 0.5 path 7,3 7,1", "event 1 door D open"].join("\n");
    await fetch(APP + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "moving.md", content: "# Moving\n\n```blueprint\n" + MOVING + "\n```\n\n```blueprint\n" + PLAN + "\n```\n" }) });
    const served = await (await fetch(APP + "/api/blueprint/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: MOVING, theme: "light" }) })).json();
    truthy("motion: the server sends the timeline with the drawing", served.motion && served.motion.actors.length === 2 && served.motion.seen.length >= 1);
    truthy("motion: the drawing itself has nothing that moves or runs", !/<(animate|animateMotion|animateTransform|set|script)\b/.test(served.svg));
    const still = await (await fetch(APP + "/api/blueprint/render", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: PLAN, theme: "light" }) })).json();
    expect("motion: a plan with no actors sends none", still.motion, null);

    const open = async (opts) => {
      const p = await session(`${APP}/?doc=moving.md`, opts);
      await p.waitForFunction(() => document.querySelector("#editor .cm-content")?.textContent.includes("Moving"));
      await p.evaluate(() => document.querySelector("#view-btn").click());
      await p.waitForFunction(() => { const f = document.querySelector("#preview .blueprint-figure"); if (!f) return false; f.scrollIntoView({ block: "center" }); return f.dataset.motion === "ready"; }, null, { timeout: 30000, polling: 200 });
      return p;
    };
    const state = (p) => p.evaluate(() => {
      const f = document.querySelector("#preview .blueprint-figure"), root = f.querySelector(".typst-figure-view").shadowRoot;
      const layer = root.querySelectorAll("svg")[1];
      return { play: f.querySelector(".bm-play").textContent, pressed: f.querySelector(".bm-play").getAttribute("aria-pressed"),
        t: Number(f.querySelector(".blueprint-motion input[type=range]").value), status: f.querySelector(".bm-status").textContent,
        marks: f.querySelectorAll(".bm-seen span").length, svgs: root.querySelectorAll("svg").length,
        halos: [...(layer?.querySelectorAll("circle[visibility=visible]") || [])].length, cones: layer?.querySelectorAll("polygon").length || 0,
        bars: document.querySelectorAll("#preview .blueprint-motion").length };
    });

    // reduced motion: paused at the start, and it stays there
    let p = await open({ reducedMotion: "reduce" });
    let s1 = await state(p);
    expect("reduced motion: starts paused", [s1.play, s1.pressed, s1.t], ["Play", "false", 0]);
    await sleep(600);
    expect("reduced motion: still at 0 s", (await state(p)).t, 0);
    expect("motion: one moving layer over the drawing, one bar, only the moving plan's", [s1.svgs, s1.bars], [2, 1]);
    expect("motion: a cone for the guard", s1.cones, 1);
    expect("motion: the scrubber is marked where the player is seen", s1.marks, served.motion.seen.length);
    // scrub into the first moment the server says the player is seen
    const first = served.motion.seen[0], mid = (first.from + first.to) / 2;
    await p.locator("#preview .blueprint-motion input[type=range]").evaluate((r, t) => { r.value = String(t); r.dispatchEvent(new Event("input", { bubbles: true })); }, mid);
    s1 = await state(p);
    expect("scrub: the line says who is seen", s1.status, "player seen by g");
    expect("scrub: the player is ringed", s1.halos, 1);
    await p.locator("#preview .blueprint-motion input[type=range]").evaluate((r) => { r.value = "0.5"; r.dispatchEvent(new Event("input", { bubbles: true })); });
    s1 = await state(p);
    truthy("scrub: before the door opens nobody is seen", !/seen by/.test(s1.status) && s1.halos === 0);
    if (SHOT_DIR) await p.locator("#preview .blueprint-figure").first().screenshot({ path: path.join(SHOT_DIR, "test-motion.png") });

    // the page's timeline maths, against the answers the server's tests pin
    const maths = await p.evaluate(() => {
      const M = window.vesselBlueprintMotion;
      const keys = [[0, 1.5, 1.5, 90], [2, 5.5, 1.5, 90], [3, 5.5, 1.5, 180]];
      const grid = ["#######", "#.....#", "#######"], doors = [{ x: 3, y: 1, closed: true, changes: [[2, true]] }];
      return { mid: M.at(keys, 1), turning: M.at(keys, 2.5), after: M.at(keys, 9), wrap: M.at([[0, 0, 0, 350], [1, 0, 0, 10]], 0.5)[2],
        wall: M.cast(1.5, 1.5, 1, 0, 20, M.blockedAt(grid, [], 0)), shut: M.cast(1.5, 1.5, 1, 0, 20, M.blockedAt(grid, doors, 1)),
        opened: M.cast(1.5, 1.5, 1, 0, 20, M.blockedAt(grid, doors, 2)), reach: M.cast(1.5, 1.5, 1, 0, 2, M.blockedAt(grid, [], 0)),
        door: [M.doorOpen(doors[0], 1.9), M.doorOpen(doors[0], 2)] };
    });
    expect("maths: position at t", maths.mid, [3.5, 1.5, 90]);
    expect("maths: turning on the spot", maths.turning, [5.5, 1.5, 135]);
    expect("maths: after the last keyframe it stays", maths.after, [5.5, 1.5, 180]);
    expect("maths: a heading turns the short way", Math.round(maths.wrap * 1000) / 1000 % 360, 0);
    expect("maths: a ray stops at the wall", maths.wall, 4.5);
    expect("maths: a closed door stops it", maths.shut, 1.5);
    expect("maths: an open one does not", maths.opened, 4.5);
    expect("maths: nor does a short reach end anywhere but its end", maths.reach, 2);
    expect("maths: a door opens at its time", maths.door, [false, true]);
    expect("motion: no page errors", p.errors, []);
    await p.context().close();

    // without reduced motion it plays, and a rebuilt preview keeps one bar
    p = await open({});
    await sleep(800);
    let s2 = await state(p);
    truthy("playing: time moves on its own", s2.play === "Pause" && s2.t > 0);
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.evaluate(() => document.querySelector("#view-btn").click());
    await p.waitForFunction(() => document.querySelector("#preview .blueprint-figure")?.dataset.motion === "ready", null, { timeout: 30000 });
    expect("playing: a rebuilt preview has one moving layer", (await state(p)).bars, 1);
    await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await p.waitForFunction(() => { const f = document.querySelector("#preview .blueprint-figure"); return f.dataset.theme === "dark" && f.dataset.motion === "ready" && f.querySelector(".typst-figure-view").shadowRoot.querySelectorAll("svg").length === 2; }, null, { timeout: 30000 });
    s2 = await state(p);
    expect("dark theme: the moving layer comes back once", [s2.bars, s2.svgs], [1, 2]);
    expect("playing: no page errors", p.errors, []);
    await p.context().close();
  }

  // ---- the chat pane
  {
    const p = await session(STUB + "/");
    await p.waitForSelector(".chat-dot.live", { timeout: 5000 });
    pushReply("Here is the yard.\n\n```blueprint\n" + PLAN + "\n```");
    await p.waitForSelector(".chat-body .msg.rodin");
    await settled(p, ".chat-body .msg.rodin", 1);
    const figs = await figures(p, ".chat-body .msg.rodin");
    expect("chat: drawn", figs.map((f) => f.state), ["done"]);
    truthy("chat: the bubble takes the full width", await p.evaluate(() => !!document.querySelector(".chat-body .chat-wide")));
    await p.locator(".chat-body .typst-figure-view[role='button']").first().click();
    await p.waitForSelector(".diagram-viewer");
    truthy("chat: a click opens the full-screen viewer with the plan", await p.evaluate(() => !!document.querySelector(".diagram-viewer-canvas")?.shadowRoot?.querySelector("svg")));
    await p.keyboard.press("Escape");
    expect("chat: no page errors", p.errors, []);
    await p.context().close();
  }
  expect("nothing fetched from outside the loopback", outside, []);
} finally {
  stopAll();
  stubServer.close();
  await browser.close();
}

if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  console.error(`${failures.length} of ${checks} expectations failed`);
  process.exit(1);
}
console.log(`ok: ${checks} expectations`);
process.exit(0);
