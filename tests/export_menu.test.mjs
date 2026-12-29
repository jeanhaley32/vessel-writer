// Browser test of the download actions, in the Wren layout and in the plain one: the row menu's Download, a folder's
// "Download folder (.zip)", the list's "Download everything (.zip)" line (Wren), the classic list's buttons, and that the links
// follow the page's base path, which a small proxy puts under /sub/. It starts the app from this checkout on a free
// loopback port with a throwaway document root and state directory, and stops it by pid at the end.
//
//   node tests/export_menu.test.mjs <playwright-core dir> <chromium>
// Exits non-zero when any expectation fails.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || join(REPO, ".venv/bin/uvicorn");

const failures = [];
const expect = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

async function startServer(ui) {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), "vw-export-"));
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

// Serves the app under /sub/, as an install behind a prefix would.
async function prefixProxy(target) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const up = http.request(target + req.url.replace(/^\/sub/, "") || "/", { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => { res.statusCode = 502; res.end(); });
    req.pipe(up);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}/sub`, requests, stop: () => server.close() };
}

const put = (base, path, content) => fetch(base + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, content }) });
const mkdir = (base, path) => fetch(base + "/api/mkdir", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) });
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });

async function newPage(url) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.goto(url);
  await page.waitForSelector('#tree .node.file[data-path="idea.md"]');
  await page.waitForFunction(() => document.querySelector("#tree .node.file .more, #tree .node.file .row-actions"));
  return page;
}

async function downloaded(page, act) {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }), act()]);
  return { name: dl.suggestedFilename(), url: dl.url(), body: readFileSync(await dl.path()) };
}

const zipNames = (body) => {                   // names from the central directory, enough for ASCII entries
  const names = []; let i = body.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  for (let at = body.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); at >= 0 && at <= i; at = body.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), at + 4)) {
    const n = body.readUInt16LE(at + 28); names.push(body.toString("utf8", at + 46, at + 46 + n));
  }
  return names.sort();
};

async function suite(ui, prefixed) {
  const label = `${ui}${prefixed ? " under /sub" : ""}`;
  const srv = await startServer(ui);
  const proxy = prefixed ? await prefixProxy(srv.base) : null;
  try {
    await put(srv.base, "idea.md", "# Idea\n");
    await put(srv.base, "notes/a.md", "alpha\n");
    await mkdir(srv.base, "notes/hollow");
    const page = await newPage((proxy ? proxy.base : srv.base) + "/");
    const where = (p) => `#tree .node[data-path="${p}"]`;
    const origin = proxy ? proxy.base : srv.base;

    if (ui === "wren") {
      const pick = async (row, name) => { await page.hover(where(row)); await page.click(`${where(row)} .more`); return downloaded(page, () => page.getByRole("menuitem", { name, exact: true }).click()); };
      const doc = await pick("idea.md", "Download");
      expect(`${label}: document name`, doc.name, "idea.md");
      expect(`${label}: document text`, doc.body.toString(), "# Idea\n");
      truthy(`${label}: the link stays under the page's base`, doc.url.startsWith(origin + "/api/export?path=idea.md"));
      const folder = await pick("notes", "Download folder (.zip)");
      expect(`${label}: folder name`, folder.name, "notes.zip");
      expect(`${label}: folder entries`, zipNames(folder.body), ["notes/a.md", "notes/hollow/"]);
      const all = await downloaded(page, () => page.getByRole("button", { name: "Download everything (.zip)", exact: true }).click());
      truthy(`${label}: everything is a dated zip`, /^writer-export-\d{4}-\d{2}-\d{2}\.zip$/.test(all.name));
      expect(`${label}: everything's entries`, zipNames(all.body).map((n) => n.split("/").slice(1).join("/")), ["idea.md", "notes/a.md", "notes/hollow/"]);
      expect(`${label}: the row menu closes after a choice`, await page.locator("#m-row").isHidden(), true);
      await page.focus(".docs-download");
      const again = await downloaded(page, () => page.keyboard.press("Enter"));
      truthy(`${label}: the list's download works from the keyboard`, /\.zip$/.test(again.name));
    } else {
      await page.hover(where("idea.md"));
      const doc = await downloaded(page, () => page.click(`${where("idea.md")} .row-actions button[title="Download"]`));
      expect(`${label}: document name`, [doc.name, doc.body.toString()], ["idea.md", "# Idea\n"]);
      await page.hover(where("notes"));
      const folder = await downloaded(page, () => page.click(`${where("notes")} .row-actions button[title="Download folder (.zip)"]`));
      expect(`${label}: folder entries`, [folder.name, zipNames(folder.body)], ["notes.zip", ["notes/a.md", "notes/hollow/"]]);
      const all = await downloaded(page, () => page.click("#download-all"));
      truthy(`${label}: everything is a dated zip`, /^writer-export-\d{4}-\d{2}-\d{2}\.zip$/.test(all.name));
    }
    expect(`${label}: the page threw nothing`, page.errors, []);
    if (proxy) truthy(`${label}: every export went through the prefix`, proxy.requests.filter((u) => u.includes("api/export")).every((u) => u.startsWith("/sub/api/export")));
    await page.context().close();
  } finally {
    proxy?.stop();
    srv.stop();
  }
}
const truthy = (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); };

try {
  await suite("wren", false);
  await suite("wren", true);
  await suite("plain", false);
  await suite("plain", true);
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
}
console.log(JSON.stringify({ failures }, null, 2));
process.exit(failures.length ? 1 : 0);
