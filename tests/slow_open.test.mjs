// Browser test of opening a document on a link that fails or is slow, in the Wren layout and the plain one. It starts
// the app from this checkout on a free loopback port with a throwaway document root and state directory, so nothing
// live is touched, and stops it by pid at the end, failure or not. What it holds the page to:
//   B1  a failed open never writes to the document that was being opened: Ctrl+S, Wren's "Try again", editing the path
//       field and closing the tab all leave it, and its history, exactly as they were, with or without a document open
//       before the failed one;
//   B2  text typed in a document is not lost by a switch that fails: the document comes back with its text, and the
//       text reaches the server once the network does, with the document requests failing and with only the next
//       document's failing;
//   N2  while a switch is under way nothing can be inserted into, typed into or read as the document being left, and
//       the page does not name it as the open one;
//   busy   a collaborator writing into the document being left does not keep the switch from happening;
//   lossy  a collaborator's edit is not deleted by this tab's saves when its own live updates are not getting through,
//          and the tab's own typing reaches the server, once, when they do again;
//   resend typing whose live updates fail holds a switch back, in its editor, until they get through: nothing is written
//          as text meanwhile, nothing is sent to the next document, and closing the tab with updates unsent asks first;
//   flight  a switch with a live update in flight waits for it, whether it fails or gets through, and the typing is on the
//          server once; afterfail  typing after a switch that gave up is kept with what was held; noext  none of this
//          needs an external write, which a student's login may not make; lostanswer  a live update whose answer is lost
//          is sent again, and the text is there once; full  a full guest's refused rejoin is not asked again until the
//          writer edits;
//   paused  a session change with updates held and a rejoin that cannot save does not leave saves refused for good;
//   a quick tap on A then on B ends on B, with no error and nothing from A shown late, whichever answers first;
//   the Retry that a failed open and a slow one offer opens the document.
//
//   node tests/slow_open.test.mjs <playwright-core dir> <chromium>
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
let checks = 0;
const expect = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => { checks++; if (!got) failures.push({ what, got, want: "truthy" }); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on("error", reject);
});

async function startServer(ui) {
  const port = await freePort();
  const tmp = mkdtempSync(join(tmpdir(), "vw-slowopen-"));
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
    try { if ((await fetch(base + "/")).ok) return { base, stop }; } catch (_) {}
    await sleep(150);
  }
  stop();
  throw new Error("server did not start:\n" + log);
}

const put = async (base, path, content) => {
  const r = await fetch(base + "/api/doc", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, content }) });
  if (!r.ok) throw new Error(`PUT ${path}: ${r.status}`);
};
const serverText = async (base, path) => (await (await fetch(`${base}/api/doc?path=${encodeURIComponent(path)}`)).json()).content;
const versionTexts = async (base, path) => {
  const h = await (await fetch(`${base}/api/history?path=${encodeURIComponent(path)}`)).json();
  const out = [];
  for (const v of h.versions || h) out.push((await (await fetch(`${base}/api/version?path=${encodeURIComponent(path)}&hash=${v.hash}`)).json()).content);
  return out;
};

// Polls a condition from here, not from the page: waitForFunction does not wait for a predicate that returns a promise.
const eventually = async (test, timeout = 60000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(500)) if (await test()) return true;
  return false;
};
const hasOnServer = (base, path, text) => async () => (await serverText(base, path)).includes(text);

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });

// Docs for one scenario: n-a (alpha), n-b (BRAVO), n-c (charlie). Returns the page, with every write the page sends recorded.
async function scenario(srv, n, { open = "a", goto = true, init } = {}) {
  const names = { a: `${n}-a.md`, b: `${n}-b.md`, c: `${n}-c.md` };
  await put(srv.base, names.a, "alpha text\n"); await put(srv.base, names.b, "BRAVO important content\n"); await put(srv.base, names.c, "charlie text\n");
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.names = names; page.base = srv.base; page.puts = []; page.errors = [];
  page.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("/api/doc")) page.puts.push(JSON.parse(r.postData() || "{}")); });
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  if (goto) {
    await page.goto(`${srv.base}/?doc=${names[open]}`);
    await page.waitForFunction((p) => document.querySelector("#path").value === p && document.querySelector("#status")?.textContent.includes("opened") && document.querySelector("#editor .cm-content"), names[open]);
  }
  return page;
}
const docUrl = (name) => new RegExp("api/doc\\?collab=1&path=" + name.replace(/[.]/g, "\\."));
const row = (page, name) => page.locator(`.node.file[data-path="${name}"]`);
const status = (page) => page.evaluate(() => document.querySelector("#status").textContent);
const editorText = (page) => page.evaluate(() => window.vesselWriter.getContent());
const pathField = (page) => page.inputValue("#path");
const writesTo = (page, name) => page.puts.filter((p) => p.path === name);
const settled = (page) => page.waitForFunction(() => !document.querySelector(".doc-loading[aria-busy=true]"));

async function suite(ui) {
  const srv = await startServer(ui);
  const L = (what) => `${ui}: ${what}`;
  try {
    // ---- B1 with a document open: the open of b fails ----
    {
      const page = await scenario(srv, "b1a");
      const { b } = page.names;
      const before = await versionTexts(srv.base, b);
      await page.route(docUrl(b), (r) => r.abort("internetdisconnected"));
      await row(page, b).click();
      await page.waitForFunction(() => /could not open/.test(document.querySelector("#status").textContent));
      expect(L("a failed open puts the document that was open back: path field"), await pathField(page), page.names.a);
      expect(L("a failed open puts the document that was open back: its text"), await editorText(page), "alpha text\n");
      expect(L("a failed open puts the document that was open back: its row"), await page.evaluate(() => document.querySelector(".node.file.active")?.dataset.path), page.names.a);
      expect(L("the skeleton is gone"), await page.locator(".doc-loading").count(), 0);
      await page.keyboard.press("Control+s");
      if (ui === "wren") await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })));   // what Wren's Try again sends
      await sleep(1200);
      expect(L("B1: no write goes to the document that failed to open"), writesTo(page, b), []);
      expect(L("B1: it is as it was on the server"), await serverText(srv.base, b), "BRAVO important content\n");
      expect(L("B1: and in its history"), await versionTexts(srv.base, b), before);
      expect(L("no page errors"), page.errors, []);
      await page.context().close();
    }

    // ---- B1 with nothing open: the first document will not load ----
    {
      const page = await scenario(srv, "b1b", { goto: false });
      const { a } = page.names;
      const before = await versionTexts(srv.base, a);
      await page.route(docUrl(a), (r) => r.abort("internetdisconnected"));
      await page.goto(`${srv.base}/?doc=${a}`);
      await page.waitForFunction(() => /could not open/.test(document.querySelector("#status").textContent));
      truthy(L("the pane says it could not open, and offers Retry"), await page.locator(".doc-loading-note button").count());
      await page.keyboard.press("Control+s");
      if (ui === "wren") await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })));
      for (const typed of [`${a}x`, a]) {                                                  // naming the document is not saving it (Wren hides the field, so it is set directly)
        await page.evaluate((v) => { const f = document.querySelector("#path"); f.value = v; f.dispatchEvent(new Event("change", { bubbles: true })); }, typed);
      }
      await sleep(1800);                                                                   // past the autosave delay
      expect(L("B1: with no document open, nothing is written at all"), page.puts, []);
      expect(L("B1: the document is as it was"), await serverText(srv.base, a), "alpha text\n");
      expect(L("B1: and its history"), await versionTexts(srv.base, a), before);
      await page.close({ runBeforeUnload: true });                                         // beforeunload saves too
      await sleep(300);
      expect(L("B1: closing the tab writes nothing either"), await serverText(srv.base, a), "alpha text\n");
      await page.context().close();
    }

    // ---- B2: the document endpoints fail (loads and saves), then a switch, then they come back ----
    {
      const page = await scenario(srv, "b2a");
      const { a, b } = page.names;
      await page.route(/api\/doc(\?|$)/, (r) => r.abort("internetdisconnected"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("UNSAVED PARAGRAPH");
      await row(page, b).click();
      await page.waitForFunction(() => document.querySelector("#status").textContent === "save failed" && !document.querySelector(".doc-loading"), null, { timeout: 15000 });   // retries pass through "saving…"
      truthy(L("B2: the text is still in the editor after the failed switch"), (await editorText(page)).includes("UNSAVED PARAGRAPH"));
      expect(L("B2: the path field names the document that holds it"), await pathField(page), a);
      if (ui === "wren") truthy(L("B2: Wren's banner is up, and it is true"), await page.evaluate(() => { const x = document.querySelector(".banner.save-fail"); return x && !x.hidden; }));
      await page.unroute(/api\/doc(\?|$)/);               // the network is back
      truthy(L("B2: the edit gets to the server once the network is back"), await eventually(hasOnServer(srv.base, a, "UNSAVED PARAGRAPH"), 60000));
      expect(L("B2: nothing was written to the document that was being opened"), writesTo(page, b).filter((p) => p.content === ""), []);
      expect(L("B2: and no save was a whole-text external write"), page.puts.filter((p) => p.external), []);
      await row(page, b).click();
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b);
      expect(L("B2: and the next switch works"), await editorText(page), "BRAVO important content\n");
      truthy(L("B2: with the edit still on the server"), (await serverText(srv.base, a)).includes("UNSAVED PARAGRAPH"));
      expect(L("no page errors"), page.errors, []);
      await page.context().close();
    }

    // ---- B2: typed with the network up, and only the next document fails ----
    {
      const page = await scenario(srv, "b2b");
      const { a, b } = page.names;
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("KEPT WORDS");
      await page.route(docUrl(b), (r) => r.abort("internetdisconnected"));
      await row(page, b).click();
      await page.waitForFunction(() => /could not open/.test(document.querySelector("#status").textContent) || /save failed/.test(document.querySelector("#status").textContent));
      truthy(L("B2: the edit is in the editor"), (await editorText(page)).includes("KEPT WORDS"));
      await eventually(hasOnServer(srv.base, a, "KEPT WORDS"), 15000);
      truthy(L("B2: and on the server"), (await serverText(srv.base, a)).includes("KEPT WORDS"));
      expect(L("B2: nothing was written to the document that failed to open"), writesTo(page, b), []);
      await page.context().close();
    }

    // ---- B2: the save of the document being left is refused: the switch does not go ahead ----
    {
      const page = await scenario(srv, "b2c");
      const { a, b } = page.names;
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("HELD BACK");
      await page.route(/api\/doc$/, (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 500, body: "boom" }) : r.continue()));
      await row(page, b).click();
      await page.waitForFunction(() => document.querySelector("#status").textContent === "save failed" && !document.querySelector(".doc-loading"), null, { timeout: 15000 });
      expect(L("B2: a refused save keeps the document open, with its text"), [await pathField(page), (await editorText(page)).includes("HELD BACK")], [a, true]);
      expect(L("B2: and the page says so"), await status(page), "save failed");
      await page.unroute(/api\/doc$/);
      await eventually(hasOnServer(srv.base, a, "HELD BACK"), 60000);
      truthy(L("B2: it is saved when the server takes it again"), (await serverText(srv.base, a)).includes("HELD BACK"));
      await page.context().close();
    }

    // ---- N2 and the held editor: during a switch nothing goes into, or is read from, the document being left ----
    {
      const page = await scenario(srv, "n2");
      const { a, b } = page.names;
      await page.route(docUrl(b), async (r) => { await sleep(2500); await r.continue(); });
      await page.click(".cm-content"); await page.keyboard.press("Control+End");
      await row(page, b).click();
      await sleep(200);
      const during = await page.evaluate(() => ({ canInsert: window.vesselWriter.canInsert(), current: window.vesselWriter.currentPath(), text: window.vesselWriter.getContent(),
        inserted: window.vesselWriter.insertBlock("```mermaid\ngraph TD; X-->Y\n```"), focused: document.activeElement?.closest?.(".cm-editor") !== null && document.activeElement?.closest?.(".cm-editor") !== undefined }));
      expect(L("N2: during a switch nothing can be inserted, and the page names no open document"), during, { canInsert: false, current: null, text: "", inserted: false, focused: false });
      await page.keyboard.type("TYPED DURING LOAD");
      await page.evaluate(() => document.querySelector(".cm-editor")?.querySelector(".cm-content")?.focus());   // and it cannot be focused by script either
      await page.keyboard.type("MORE");
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b, { timeout: 15000 });
      expect(L("A1: the new document is untouched by what was typed during the load"), await editorText(page), "BRAVO important content\n");
      const leftover = await Promise.all([serverText(srv.base, a), serverText(srv.base, b)]);
      expect(L("A1: and so are both on the server"), leftover, ["alpha text\n", "BRAVO important content\n"]);
      expect(L("N2: no write at all"), page.puts, []);
      expect(L("N2: once opened, the open document is the new one and takes inserts"), await page.evaluate(() => [window.vesselWriter.currentPath(), window.vesselWriter.canInsert()]), [b, true]);
      expect(L("no page errors"), page.errors, []);
      await page.context().close();
    }

    // ---- the same document reopened: typing while it loads goes nowhere ----
    {
      const page = await scenario(srv, "n2b");
      const { a } = page.names;
      await page.route(docUrl(a), async (r) => { await sleep(1500); await r.continue(); });
      await page.click(".cm-content"); await page.keyboard.press("Control+End");
      await page.evaluate((p) => { window.vesselWriter.openDoc(p); }, a);
      await sleep(200);
      await page.keyboard.type("TYPED WHILE HIDDEN");
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), a, { timeout: 15000 });
      expect(L("A1: a reopened document shows what the server has"), await editorText(page), "alpha text\n");
      expect(L("A1: and the server has not been given what was typed meanwhile"), [await serverText(srv.base, a), page.puts], ["alpha text\n", []]);
      await page.context().close();
    }

    // ---- a lossy link: a collaborator's edit is not deleted by this tab ----
    {
      const page = await scenario(srv, "lossy", { init: () => {
        // An EventSource a test can cut, as a dropped connection does.
        const Real = window.EventSource;
        window.EventSource = class { constructor(url) { this.url = url; this.onmessage = null; this.real = new Real(url); this.real.onmessage = (e) => this.onmessage && this.onmessage(e); window.__es = (window.__es || []).concat(this); }
          set onopen(f) { this.real.onopen = f; } cut() { this.real.close(); } close() { this.real.close(); } addEventListener(...a) { this.real.addEventListener(...a); } };
      } });
      const { a } = page.names;
      await page.click(".cm-content"); await page.keyboard.press("Control+End");
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.evaluate(() => window.__es.filter((e) => e.url.includes("ysync")).forEach((e) => e.cut()));
      const r = await fetch(`${srv.base}/api/doc`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a, content: (await serverText(srv.base, a)) + "RODIN LINE\n", external: true }) });
      expect(L("a collaborator can write to the document"), r.status, 200);
      await page.keyboard.type("MY LINE\n");
      await sleep(3500);                                     // past the autosave
      truthy(L("lossy: the tab says its typing is not sent yet"), /offline/.test(await status(page)));
      await page.unroute(/api\/yupdate/);                   // the link is back
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await sleep(1500);
      const healed = await serverText(srv.base, a);
      truthy(L("lossy: the collaborator's edit is still on the server"), healed.includes("RODIN LINE"));
      expect(L("lossy: so is the tab's own, once"), [healed.split("MY LINE").length - 1, healed.split("RODIN LINE").length - 1], [1, 1]);
      expect(L("lossy: the page shows what the server holds"), (await editorText(page)).split("MY LINE").length - 1, 1);
      expect(L("lossy: and this tab did not hand its whole text over as an external write"), page.puts.filter((p) => p.external), []);
      await page.context().close();
    }

    // ---- live updates that fail, then a switch: the typing is saved, and nothing goes to the other document ----
    {
      const page = await scenario(srv, "resend");
      const { a, b } = page.names;
      const posted = [];
      page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/yupdate")) posted.push(JSON.parse(r.postData()).path); });
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("TYPED OFFLINE\n");
      await sleep(2500);
      truthy(L("resend: the failed updates are tried again"), posted.length > 2);
      let closing = null;
      page.on("dialog", (d) => { closing = d.type(); d.dismiss(); });
      await page.close({ runBeforeUnload: true });
      await sleep(300);
      expect(L("resend: closing the tab with typing unsent asks first"), closing, "beforeunload");
      const second = await scenario(srv, "resend2");
      const names = second.names;
      const seen = [];
      second.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/yupdate")) seen.push(JSON.parse(r.postData()).path); });
      await second.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await second.click(".cm-content"); await second.keyboard.press("Control+End"); await second.keyboard.type("TYPED OFFLINE\n");
      await row(second, names.b).click();
      await sleep(1000);
      truthy(L("resend: the switch says it is waiting for the connection"), /resend|connection|offline/.test(await status(second)));
      await sleep(6000);                                     // past the wait for the held updates
      expect(L("resend: with the live link down the switch does not happen, and the text stays in the editor"), [await pathField(second), (await editorText(second)).includes("TYPED OFFLINE")], [names.a, true]);
      expect(L("resend: and no write of the text goes to the server meanwhile"), second.puts.filter((p) => p.external || p.content.includes("TYPED OFFLINE")), []);
      expect(L("resend: nothing is sent to the next document"), seen.filter((p) => p !== names.a), []);
      await second.unroute(/api\/yupdate/);                 // the link is back
      truthy(L("resend: the typing reaches the server by itself"), await eventually(hasOnServer(srv.base, names.a, "TYPED OFFLINE"), 30000));
      await row(second, names.b).click();
      await second.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), names.b);
      seen.length = 0;
      await sleep(4500);                                     // longer than every retry delay up to the fourth
      expect(L("resend: then the switch happens, and nothing is sent for the document that was left"), seen, []);
      expect(L("resend: the next document is as it was"), await serverText(srv.base, names.b), "BRAVO important content\n");
      expect(L("resend: the typing is on the server once"), (await serverText(srv.base, names.a)).split("TYPED OFFLINE").length - 1, 1);
      await second.context().close();
      await page.context().close().catch(() => {});
    }

    // ---- a switch with a live update in flight: the request is waited for, and the typing is on the server once ----
    for (const [label, ends] of [["the request fails", (r) => r.abort("connectionreset")], ["the request gets through", (r) => r.continue()]]) {
      const page = await scenario(srv, "flight" + (label.includes("fails") ? "f" : "s"));
      const { a, b } = page.names;
      const seen = [];
      page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/yupdate")) seen.push(JSON.parse(r.postData()).path); });
      let first = true;
      await page.route(/api\/yupdate/, async (r) => { if (first) { first = false; await sleep(900); await ends(r); } else await r.continue(); });
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("INFLIGHT7\n");
      await row(page, b).click();
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b, { timeout: 20000 });
      expect(L(`flight, ${label}: the typing is on the server once`), (await serverText(srv.base, a)).split("INFLIGHT7").length - 1, 1);
      seen.length = 0;
      await sleep(3000);
      expect(L(`flight, ${label}: nothing is sent for the document that was left afterwards`), seen, []);
      expect(L(`flight, ${label}: the next document is as it was`), [await serverText(srv.base, b), page.errors], ["BRAVO important content\n", []]);
      await page.context().close();
    }

    // ---- a switch that fails with updates held back: typing after it is kept too, and the text is never put in twice ----
    {
      const page = await scenario(srv, "afterfail");
      const { a, b } = page.names;
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("HELD1\n");
      await page.route(/\/api\/doc$/, (r) => r.abort("internetdisconnected"));
      await row(page, b).click();
      await sleep(6500);                                     // the switch waits for the held updates, and gives up
      expect(L("afterfail: the document is put back"), await pathField(page), a);
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("AFTER2\n");
      await sleep(1000);
      await page.unroute(/\/api\/doc$/); await page.unroute(/api\/yupdate/);
      truthy(L("afterfail: both reach the server once the link is back"), await eventually(async () => { const t = await serverText(srv.base, a); return t.includes("HELD1") && t.includes("AFTER2"); }, 30000));
      const server = await serverText(srv.base, a), tab = await editorText(page);
      expect(L("afterfail: once each, on the server and in the tab"), [server.split("HELD1").length - 1, server.split("AFTER2").length - 1, tab.split("HELD1").length - 1, tab.split("AFTER2").length - 1], [1, 1, 1, 1]);
      expect(L("afterfail: and no write was an external one"), page.puts.filter((p) => p.external), []);
      await page.context().close();
    }

    // ---- a student's login may not write externally: held updates never need it ----
    {
      const page = await scenario(srv, "noext");
      const { a, b } = page.names;
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("HELD3\n");
      await page.route(/\/api\/doc$/, (r) => { const body = JSON.parse(r.request().postData() || "{}"); if (body.external) r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ detail: "a student saves as himself" }) }); else r.continue(); });
      await row(page, b).click();
      await sleep(7000);
      await page.unroute(/api\/yupdate/);
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("LATER4\n");
      truthy(L("noext: the held typing and the later typing reach the server"), await eventually(async () => { const t = await serverText(srv.base, a); return t.includes("HELD3") && t.includes("LATER4"); }, 30000));
      expect(L("noext: with no external write attempted"), page.puts.filter((p) => p.external), []);
      await row(page, b).click();
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b);
      expect(L("noext: and the switch then happens"), await pathField(page), b);
      await page.context().close();
    }

    // ---- a switch while the session ends: the tab's text is written as text and the switch goes through, once ----
    for (const [label, tag] of [["the server answers 409", "409"], ["the stream names another session", "stream"]]) {
      const page = await scenario(srv, "ending" + tag, { init: () => {
        // An EventSource whose messages a test can send itself, and whose stream it can silence, as a server restart does.
        const Real = window.EventSource;
        window.EventSource = class { constructor(url) { this.url = url; this.onmessage = null; this.real = new Real(url); this.real.onmessage = (e) => !this.muted && this.onmessage && this.onmessage(e); window.__es = (window.__es || []).concat(this); }
          set onopen(f) { this.real.onopen = f; } close() { this.real.close(); } addEventListener(...x) { this.real.addEventListener(...x); } };
      } });
      const { a, b } = page.names;
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("ENDING5\n");
      await row(page, b).click();
      await sleep(800);                                      // the switch is waiting for the held updates
      expect(L(`ending, ${label}: the switch is waiting, not yet decided`), [await pathField(page), page.puts.filter((p) => p.external)], [b, []]);
      if (tag === "409") {                                   // a new session, as after a restart; the held updates meet it with a 409
        await page.evaluate(() => window.__es.forEach((e) => { e.muted = true; }));   // a restart tells the stream nothing
        await fetch(`${srv.base}/api/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a }) });
        await put(srv.base, a, "alpha text\n");
        await fetch(`${srv.base}/api/doc?collab=1&path=${a}`);
        await page.unroute(/api\/yupdate/);
      } else {
        await page.evaluate(() => window.__es.find((e) => e.url.includes("ysync")).onmessage({ data: "s:0000000000000000" }));
      }
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b, { timeout: 20000 }).catch(() => {});
      expect(L(`ending, ${label}: the switch goes through, with no refusal`), [await pathField(page), await editorText(page), await page.textContent("#toast")], [b, "BRAVO important content\n", ""]);
      expect(L(`ending, ${label}: the typing is on the server once`), (await serverText(srv.base, a)).split("ENDING5").length - 1, 1);
      expect(L(`ending, ${label}: it went in as one write of the text`), page.puts.filter((p) => p.external && p.path === a && p.content.includes("ENDING5")).length, 1);
      expect(L(`ending, ${label}: and nothing was left to retry`), page.errors, []);
      await page.context().close();
    }

    // ---- a restart: the session this tab joined is gone, a collaborator has written since, and the tab rejoins ----
    for (const [label, tag] of [["a new session exists", "live"], ["no session exists yet", "none"], ["the answer to the write is lost", "lost"]]) {
      const page = await scenario(srv, "restart" + tag, { init: () => {
        const Real = window.EventSource;
        window.EventSource = class { constructor(url) { this.url = url; this.onmessage = null; this.real = new Real(url); this.real.onmessage = (e) => !this.muted && this.onmessage && this.onmessage(e); window.__es = (window.__es || []).concat(this); }
          set onopen(f) { this.real.onopen = f; } close() { this.real.close(); } addEventListener(...x) { this.real.addEventListener(...x); } };
      } });
      const { a } = page.names;
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));                 // what the tab types is held back
      await page.click(".cm-content"); await page.keyboard.press("Control+Home"); await page.keyboard.type("TYPED6\n");
      await page.evaluate(() => window.__es.forEach((e) => { e.muted = true; }));            // a restart tells the stream nothing
      await fetch(`${srv.base}/api/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a }) });   // the session ends
      await put(srv.base, a, "alpha text\n");
      if (tag === "live" || tag === "lost") {
        const live = await (await fetch(`${srv.base}/api/doc?collab=1&path=${a}`)).json();
        const r = await fetch(`${srv.base}/api/doc`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a, content: live.content + "COLLAB LINE\n", external: true }) });
        expect(L(`restart, ${label}: a collaborator writes into the new session`), r.status, 200);
        if (tag === "lost") {                                                              // the server makes the first write; the tab is not told
          let first = true;
          await page.route(/\/api\/doc$/, async (r) => {
            if (r.request().method() === "PUT" && first && JSON.parse(r.request().postData()).external) { first = false; await r.fetch(); await r.abort("connectionreset"); } else await r.continue();
          });
        }
        await page.unroute(/api\/yupdate/);                                                // the held update meets the new session
      } else {
        await put(srv.base, a, "alpha text\nCOLLAB LINE\n");                                // written to the store, with no session
        await page.evaluate(() => window.__es.find((e) => e.url.includes("ysync")).onmessage({ data: "s:none" }));
      }
      truthy(L(`restart, ${label}: the tab rejoins`), await eventually(async () => (await serverText(srv.base, a)).includes("TYPED6"), 20000));
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content") && document.querySelector("#status")?.textContent.includes("opened"), a, { timeout: 20000 }).catch(() => {});
      const want = "TYPED6\nalpha text\nCOLLAB LINE\n";
      expect(L(`restart, ${label}: the collaborator's line and the tab's typing are on the server, once each`), await serverText(srv.base, a), want);
      await eventually(async () => (await editorText(page)) === want, 10000);              // the reopened tab is seeded, then caught up by the stream
      expect(L(`restart, ${label}: and in the tab`), await editorText(page), want);
      const external = page.puts.filter((p) => p.external);
      expect(L(`restart, ${label}: the tab's write named what it last had in common with the server`), external.map((p) => p.base), tag === "lost" ? ["alpha text\n", "alpha text\n"] : ["alpha text\n"]);
      expect(L(`restart, ${label}: a write sent again carries the name of the first`), [external.length === new Set(external.map((p) => p.write_id)).size + (tag === "lost" ? 1 : 0), !!external[0].write_id], [true, true]);
      expect(L(`restart, ${label}: no page errors`), page.errors, []);
      await page.context().close();
    }

    // ---- the session ends while updates are held back, and the rejoin cannot save: saves keep trying ----
    {
      const page = await scenario(srv, "paused");
      const { a } = page.names;
      await page.route(/api\/yupdate/, (r) => r.abort("connectionreset"));
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("PAUSED9\n");
      await page.route(/\/api\/doc$/, (r) => (r.request().method() === "PUT" ? r.abort("connectionreset") : r.continue()));
      await fetch(`${srv.base}/api/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a }) });   // ends the session
      await sleep(2500);
      expect(L("paused: the tab does not claim to be offline, it says the save failed"), await status(page), "save failed");
      await page.unroute(/\/api\/doc$/);
      await page.unroute(/api\/yupdate/);
      truthy(L("paused: the typing reaches the server once the link is back, without a keystroke or a reload"), await eventually(hasOnServer(srv.base, a, "PAUSED9"), 45000));
      expect(L("paused: once"), (await serverText(srv.base, a)).split("PAUSED9").length - 1, 1);
      await page.context().close();
    }

    // ---- a live update reaches the server and its answer is lost: it is sent again, and the text is there once ----
    {
      const page = await scenario(srv, "lostanswer");
      const { a, b } = page.names;
      let lost = 0;
      await page.route(/api\/yupdate/, async (r) => { if (lost++ === 0) { await r.fetch(); await r.abort("connectionreset"); } else await r.continue(); });   // the server applies it; the tab is not told
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("LOSTANSWER4\n");
      await row(page, b).click();
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b, { timeout: 20000 });
      truthy(L("lostanswer: the answer was lost"), lost > 1);
      expect(L("lostanswer: the server has the typing once"), (await serverText(srv.base, a)).split("LOSTANSWER4").length - 1, 1);
      expect(L("lostanswer: and no write was an external one"), [page.puts.filter((p) => p.external), page.errors], [[], []]);
      await page.context().close();
    }

    // ---- a full guest: a rejoin the server refuses (507) is not asked again until the writer edits ----
    {
      const page = await scenario(srv, "full");
      const { a } = page.names;
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("FULL1");
      await page.route(/\/api\/doc$/, (r) => {
        const body = r.request().method() === "PUT" ? JSON.parse(r.request().postData()) : {};
        if (body.external) r.fulfill({ status: 507, contentType: "application/json", body: JSON.stringify({ detail: "Deleting documents makes room" }) });
        else r.continue();
      });
      await page.route(/api\/yupdate/, (r) => r.fulfill({ status: 507, contentType: "application/json", body: "{}" }));
      await page.keyboard.type("MORE");                      // refused: the rejoin runs
      await sleep(16000);                                    // past the backoff and the save retries
      const asked = page.puts.filter((p) => p.external).length;
      expect(L("full: the rejoin asks once, and then stops"), asked, 1);
      await page.keyboard.type("!");
      await sleep(3000);
      truthy(L("full: it asks again after the writer edits"), page.puts.filter((p) => p.external).length > asked || (await status(page)) !== "save failed");
      await page.context().close();
    }

    // ---- a collaborator keeps writing into the document being left, on a slow link ----
    {
      const page = await scenario(srv, "busy");
      const { a, b } = page.names;
      await page.route(/\/api\/doc$/, async (r) => { if (r.request().method() === "PUT") await sleep(1500); await r.continue().catch(() => {}); });   // each save takes 1.5 s
      await page.click(".cm-content"); await page.keyboard.press("Control+End"); await page.keyboard.type("mine\n");
      // The collaborator reads the session's text and writes it back with a line added, as a whole-text write, so
      // it starts once the typing has reached the session; typing that lands between its read and its write is
      // overwritten by it, with or without batching.
      truthy(L("the typing reaches the session"), await eventually(async () => (await (await fetch(`${srv.base}/api/doc?collab=1&path=${a}`)).json()).content.includes("mine\n"), 5000));
      let stop = false, wrote = 0;
      const collaborator = (async () => {
        for (let i = 0; !stop; i++) {
          const text = (await (await fetch(`${srv.base}/api/doc?collab=1&path=${a}`)).json()).content + `rodin ${i}\n`;
          await fetch(`${srv.base}/api/doc`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: a, content: text, external: true }) });
          wrote++; await sleep(400);
        }
      })();
      await sleep(300);
      await row(page, b).click();
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), b, { timeout: 20000 });
      stop = true; await collaborator;
      expect(L("a collaborator's writing does not hold the switch: it ends on the next document"), [await pathField(page), await editorText(page)], [b, "BRAVO important content\n"]);
      expect(L("and no toast says the document could not be saved"), [await page.textContent("#toast"), await status(page)], ["", "opened"]);
      const left = await serverText(srv.base, a);
      truthy(L("the tab's own text is on the server"), left.includes("mine\n"));
      truthy(L("and so is the collaborator's"), left.includes("rodin 0\n") && wrote > 1);
      expect(L("with one save of its own, not a retry per edit"), writesTo(page, a).length, 1);
      await page.context().close();
    }

    // ---- quick taps: A then B ends on B ----
    for (const [label, slow, fast] of [["the earlier tap is the slow one", "b", "c"], ["the earlier tap is the fast one", "c", "b"]]) {
      const page = await scenario(srv, "tap" + slow);
      const names = page.names;
      await page.route(docUrl(names[slow]), async (r) => { await sleep(900); await r.continue(); });
      await row(page, names[slow]).click();
      await sleep(80);
      const mid = await page.evaluate(() => ({ path: document.querySelector("#path").value, active: document.querySelector(".node.file.active")?.dataset.path, skeleton: !!document.querySelector(".doc-loading[aria-busy=true]") }));
      expect(L(`${label}: the first tap is answered before the network is`), mid, { path: names[slow], active: names[slow], skeleton: true });
      await row(page, names[fast]).click();
      const want = fast === "b" ? "BRAVO important content\n" : "charlie text\n";
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), names[fast]);
      await sleep(1500);                                                                    // the slow one's answer, if it were to land
      expect(L(`${label}: it ends on the second`), { path: await pathField(page), text: await editorText(page), active: await page.evaluate(() => document.querySelector(".node.file.active")?.dataset.path), editors: await page.locator("#editor .cm-editor").count(), skeleton: await page.locator(".doc-loading").count(), current: await page.evaluate(() => window.vesselWriter.currentPath()), aria: await page.locator('.node.file[aria-current="page"]').count() },
        { path: names[fast], text: want, active: names[fast], editors: 1, skeleton: 0, current: names[fast], aria: 1 });
      expect(L(`${label}: with no error shown`), [await status(page), page.errors], ["opened", []]);
      expect(L(`${label}: and nothing written`), page.puts, []);
      await page.evaluate(async () => { await window.vesselWriter.openDoc(null); await window.vesselWriter.openDoc(""); });
      expect(L(`${label}: opening nothing is a no-op`), [await pathField(page), page.errors], [names[fast], []]);
      await page.context().close();
    }

    // ---- Retry ----
    {
      const page = await scenario(srv, "retry", { goto: false });
      const { a } = page.names;
      let failing = true;
      await page.route(docUrl(a), (r) => (failing ? r.abort("internetdisconnected") : r.continue()));
      await page.goto(`${srv.base}/?doc=${a}`);
      await page.waitForSelector(".doc-loading-note button");
      expect(L("a failed open says what failed"), await page.textContent(".doc-loading-note"), `Could not open ${a}. Retry`);
      failing = false;
      await page.click(".doc-loading-note button");
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), a);
      expect(L("Retry opens the document"), await editorText(page), "alpha text\n");
      expect(L("and writes nothing"), page.puts, []);
      await page.context().close();
    }
    if (ui === "plain") {   // the slow-load message after 10 s, then Retry
      const page = await scenario(srv, "slow", { goto: false });
      const { a } = page.names;
      let held = true; const waiting = [];
      await page.route(docUrl(a), (r) => { if (held) waiting.push(r); else r.continue(); });
      await page.goto(`${srv.base}/?doc=${a}`);
      await page.waitForSelector(".doc-loading[aria-busy=true]");
      await sleep(10400);
      expect(L("after 10 s the skeleton says it is still loading"), await page.textContent(".doc-loading-note"), "Still loading on a slow connection. Retry");
      held = false;
      await page.click(".doc-loading-note button");
      await page.waitForFunction((p) => document.querySelector("#path").value === p && !document.querySelector(".doc-loading") && document.querySelector("#editor .cm-content"), a);
      expect(L("Retry opens it"), await editorText(page), "alpha text\n");
      for (const r of waiting) r.abort().catch(() => {});
      await page.context().close();
    }
  } finally {
    srv.stop();
  }
}

try {
  await suite("plain");
  await suite("wren");
} catch (e) {
  failures.push({ what: "test run", got: String(e && e.stack || e), want: "no exception" });
} finally {
  await browser.close();
}
console.log(JSON.stringify({ checks, failed: failures.length, failures }, null, 2));
process.exit(failures.length ? 1 : 0);
