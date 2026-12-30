// Browser test: the next page (static/next) opens, edits, moves and deletes documents without losing text, through a
// server restart, a lost connection and a second tab on the current page.
//   node tests/next_page.test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "next-")), base = `http://127.0.0.1:${port}/`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

let server;
async function start() {
  server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning", "--timeout-graceful-shutdown", "1"], {
    cwd: REPO, stdio: "ignore",
    env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: "wren", LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
  });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) return; } catch {} await pause(250); }
  throw new Error("the server did not start");
}
const stop = () => new Promise((ok) => { server.once("exit", ok); server.kill("SIGKILL"); });

// What stands in front of the server in use: it answers 502 while the server is down, and `rule(req)` can hold a request
// back ({ before: ms }), its answer ({ after: ms }), or refuse it ({ status }).
let rule = () => null;
const front = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks), what = rule(req, body.toString()) || {};
  if (what.status) { res.writeHead(what.status).end("no"); return; }
  if (what.before) await pause(what.before);
  const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: req.headers }, async (r) => {
    if (what.after) await pause(what.after);
    res.writeHead(r.statusCode, r.headers); r.pipe(res);
    r.on("error", () => res.destroy());
  });
  up.on("error", () => { if (res.headersSent) res.destroy(); else res.writeHead(502).end("bad gateway"); });
  res.on("close", () => up.destroy());
  up.end(body);
});
await new Promise((ok) => front.listen(0, "127.0.0.1", ok));
const page0 = `http://127.0.0.1:${front.address().port}/`;
const isWrite = (req) => req.method === "PUT" && req.url.startsWith("/api/doc");

const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p)))?.content;
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };
// Waits for a stored text, and answers with what is there in the end, so a failure shows it.
async function storedAs(p, want, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (await stored(p).catch(() => null) === want) break;
  return stored(p);
}

let browser;
try {
  await start();
  for (const [p, content] of [["One.md", "# One\n"], ["Two.md", "# Two\n"], ["folder/Three.md", "# Three\n"], ["Shared.md", "shared\n"], ["Restart.md", "before\n"], ["Offline.md", "start\n"],
    ["Blank.md", "keep me\n"], ["Gone.md", "gone\n"], ["Idle.md", "idle\n"], ["Slow.md", "slow\n"], ["Race.md", "race\n"], ["Twice.md", "twice\n"],
    ["Watched.md", "watched\n"], ["box/In.md", "in\n"], ["Busy.md", "busy\n"], ["Del.md", "del\n"], ["Dbl.md", "dbl\n"], ["Split.md", "split\n"], ["Early.md", "early\n"], ["Words.md", "words\n"],
    ["Caret.md", "alpha beta gamma"], ["Above.md", "first line\nlast line"], ["code/main.go", "package main\n"]]) await send("PUT", "api/doc", { path: p, content });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(page0 + "next", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext);
  const open = async (p) => { await page.evaluate((x) => { window.vesselNext.documents.open(x); }, p); await page.waitForFunction((x) => window.vesselNext.documents.path === x, p, { timeout: 15000 }); };
  const type = async (text, on = page) => { await on.click(".cm-content"); await on.keyboard.press("Control+End"); await on.keyboard.type(text); };
  const text = (on = page) => on.evaluate(() => window.vesselWriter.getContent());

  // typing is stored, and a click on a row opens it
  await page.click('ui-tree-item[value="f:One.md"] .row-name');
  await page.waitForFunction(() => window.vesselNext.documents.path === "One.md");
  await type("typed");
  same("typing is stored", await storedAs("One.md", "# One\ntyped"), "# One\ntyped");

  // a switch right after typing takes the text along
  await type(" and more");
  await open("Two.md");
  same("a quick switch saves first", await storedAs("One.md", "# One\ntyped and more"), "# One\ntyped and more");

  // the current page and this one, on the same document
  const other = await context.newPage();
  await other.goto(page0 + "?doc=Shared.md", { waitUntil: "load" });
  await other.waitForFunction(() => window.vesselWriter?.currentPath() === "Shared.md");
  await open("Shared.md");
  await type("from next\n");
  await other.waitForFunction(() => window.vesselWriter.getContent() === "shared\nfrom next\n", null, { timeout: 8000 }).catch(() => {});
  same("the current page sees it", await text(other), "shared\nfrom next\n");
  await type("from current\n", other);
  await page.waitForFunction(() => window.vesselWriter.getContent().endsWith("from current\n"), null, { timeout: 8000 }).catch(() => {});
  same("and the other way", await text(), "shared\nfrom next\nfrom current\n");
  same("both are stored once", await storedAs("Shared.md", "shared\nfrom next\nfrom current\n"), "shared\nfrom next\nfrom current\n");
  await other.close();

  // the server goes away in the middle of typing and comes back with a new session
  await open("Restart.md");
  await type("one ");
  await stop();
  await type("two ");
  await start();
  await type("three");
  same("a restart keeps every word once", await storedAs("Restart.md", "before\none two three", 40000), "before\none two three");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Restart.md" && !window.vesselNext.documents.active.over, null, { timeout: 20000 }).catch(() => {});
  await type(" four");
  same("and typing goes on after it", await storedAs("Restart.md", "before\none two three four"), "before\none two three four");

  // no connection: the document stays, says so, and its text arrives when the connection is back
  await open("Offline.md");
  await context.setOffline(true);
  await type("written offline");
  await page.evaluate(() => { window.vesselNext.documents.open("Two.md"); });
  await page.waitForFunction(() => !window.vesselNext.documents.opening, null, { timeout: 15000 });
  same("offline, the document stays open", await page.evaluate(() => window.vesselNext.documents.path), "Offline.md");
  same("with its text", await text(), "start\nwritten offline");
  await type("!");
  await context.setOffline(false);
  same("which arrives when back online", await storedAs("Offline.md", "start\nwritten offline!", 40000), "start\nwritten offline!");

  const active = (f) => page.evaluate(`(() => { const a = window.vesselNext.documents.active; return ${f}; })()`);
  const live = () => page.waitForFunction(() => { const d = window.vesselNext.documents; return d.active && !d.opening && !d.active.over && !d.active.unsaved; }, null, { timeout: 30000 }).then(() => true, () => false);
  const listed = async () => (await send("GET", "api/structure")).documents.map((d) => d.path);

  // renamed here while its stream is dead: a restart behind a proxy, whose 502 ends an EventSource for good
  await open("Idle.md");
  await stop(); await pause(4500); await start();
  await page.evaluate(() => window.vesselNext.files.move("f:Idle.md", "Renamed.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "Renamed.md", null, { timeout: 8000 }).catch(() => {});
  await type("after");
  same("a rename with a dead stream keeps one document", [await storedAs("Renamed.md", "idle\nafter"), (await listed()).includes("Idle.md")], ["idle\nafter", false]);
  await open("box/In.md");
  await page.evaluate(() => window.vesselNext.files.move("d:box", "crate"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "crate/In.md", null, { timeout: 8000 }).catch(() => {});
  await type("x");
  same("and so does moving its folder", [await storedAs("crate/In.md", "in\nx"), (await listed()).includes("box/In.md")], ["in\nx", false]);

  // every key typed while the hand-over after a restart keeps failing, and while it is slow
  const long = Array.from({ length: 30 }, (_, i) => `w${i} `).join("");
  await open("Busy.md");
  await stop(); await start();
  rule = (req) => (isWrite(req) ? { status: 503 } : null);
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  await page.keyboard.type(long, { delay: 60 });
  rule = (req) => (req.url.startsWith("/api/doc") ? { before: 300 } : null);
  await page.keyboard.type(long, { delay: 60 });
  same("typing through a failing and a slow hand-over loses nothing", await storedAs("Busy.md", "busy\n" + long + long, 40000), "busy\n" + long + long);
  rule = () => null;
  await live();

  // a text the server will not take is not sent over and over, and stays in the editor
  await open("Slow.md");
  await stop(); await start();
  let refusals = 0;
  rule = (req) => (isWrite(req) ? (refusals++, { status: 413 }) : null);
  await type("too much");
  await pause(9000);
  same("a refused text is asked for a few times at most", refusals <= 3, true);
  same("and stays", await text(), "slow\ntoo much");
  rule = () => null;
  await type("!");
  same("until an edit is taken", await storedAs("Slow.md", "slow\ntoo much!"), "slow\ntoo much!");
  await live();

  // "saved" while an update is still on its way: the save has to wait for it
  await open("Race.md");
  rule = (req) => (req.url === "/api/yupdate" ? { before: 900 } : isWrite(req) ? { after: 1500 } : null);
  await type("last");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => document.querySelector("#save").textContent.startsWith("Saved "), null, { timeout: 20000 });
  same("saved means stored", await stored("Race.md"), "race\nlast");
  rule = () => null;

  // two hand-overs: the first stalls, and must not arrive after the second
  await open("Twice.md");
  let first = true;
  rule = (req, body) => { if (isWrite(req) && body.includes('"external":true') && first) { first = false; return { before: 4000 }; } return null; };
  await stop(); await start();
  await type("one");
  await pause(1800);
  await page.keyboard.type(" two");
  same("an older text never wins", await storedAs("Twice.md", "twice\none two", 25000), "twice\none two");
  await pause(4500);
  same("nor later", await stored("Twice.md"), "twice\none two");
  rule = () => null;
  await live();

  // a tab that only watched does not bring back a deleted document
  const writer = await context.newPage();
  await writer.goto(page0 + "?doc=Watched.md", { waitUntil: "load" });
  await writer.waitForFunction(() => window.vesselWriter?.currentPath() === "Watched.md");
  await open("Watched.md");
  await type("theirs", writer);
  await storedAs("Watched.md", "watched\ntheirs");
  await writer.close();
  await send("POST", "api/delete", { path: "Watched.md" });
  await page.waitForFunction(() => window.vesselNext.documents.active?.path !== "Watched.md", null, { timeout: 8000 }).catch(() => {});
  await pause(2500);
  same("a deletion elsewhere stays, and closes it here, where the tab beside it shows", [(await listed()).includes("Watched.md"), await active("a?.path === 'Watched.md'")], [false, false]);

  // typed while the page was finding out that the document was deleted elsewhere: the words are kept, and it with them
  await open("Del.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  rule = (req) => (req.url.startsWith("/api/structure") ? { before: 1500 } : null);
  await send("POST", "api/delete", { path: "Del.md" });
  await pause(400);
  await page.keyboard.type("precious", { delay: 30 });
  same("typing while a deletion is looked into is kept", [await storedAs("Del.md", "del\nprecious"), (await listed()).includes("Del.md"), await text()], ["del\nprecious", true, "del\nprecious"]);
  rule = () => null;
  await live();

  // a second write goes out while the document is being read again: what it carried is not put in twice
  await open("Dbl.md");
  await stop(); await start();
  rule = (req) => (req.method === "GET" && req.url.startsWith("/api/doc") ? { before: 1500 } : null);
  await type("abc");
  await pause(1700);
  await page.keyboard.type("def");
  await page.evaluate(() => { window.vesselNext.documents.open("Nope.md"); });
  same("typing is never doubled by a write during the read", [await storedAs("Dbl.md", "dbl\nabcdef", 25000), await live(), await text()], ["dbl\nabcdef", true, "dbl\nabcdef"]);
  rule = () => null;

  // renamed here while its hand-over is failing and the move's answer is slow: one document, under the new name
  await open("Split.md");
  await stop(); await start();
  rule = (req) => (isWrite(req) ? { status: 503 } : null);
  await type("words");
  await pause(3000);
  rule = (req) => (isWrite(req) ? { status: 503 } : req.url.startsWith("/api/move") ? { after: 1500 } : null);
  await page.evaluate(() => { window.vesselNext.files.move("f:Split.md", "Whole.md"); });
  await pause(500);
  rule = (req) => (req.url.startsWith("/api/move") ? { after: 1500 } : null);
  same("a rename during a failing hand-over keeps one document", [await storedAs("Whole.md", "split\nwords", 30000), (await listed()).includes("Split.md")], ["split\nwords", false]);
  rule = () => null;
  await live();

  // renamed here just as the document is being read again, whose answer still has the old name: it stays open under the
  // new one, and what is typed meanwhile goes there
  for (const [old, now, words] of [["Early.md", "Late.md", ""], ["Words.md", "Kept.md", "typed"]]) {
    await open(old);
    await page.click(".cm-content"); await page.keyboard.press("Control+End");
    let reading;
    const read = new Promise((ok) => { reading = ok; });
    rule = (req) => {
      if (req.method === "GET" && req.url.startsWith("/api/doc?") && req.url.endsWith("path=" + old)) { reading(); return { after: 300 }; }
      return req.url.startsWith("/api/move") ? { before: 600 } : req.url.startsWith("/api/ysync") ? { before: 900 } : null;
    };
    await stop(); await start();
    await read;
    await page.evaluate(([from, to]) => { window.vesselNext.files.move("f:" + from, to); }, [old, now]);
    await pause(450);
    if (words) await page.keyboard.type(words);
    const followed = await page.waitForFunction((p) => window.vesselNext.documents.path === p, now, { timeout: 8000 }).then(() => true, () => false);
    const want = old.toLowerCase().replace(".md", "\n") + words;
    same(`a rename while it is read again keeps it open${words && ", with what is typed"}`, [followed, await storedAs(now, want), (await listed()).includes(old), await text()], [true, want, false, want]);
    rule = () => null;
    await live();
  }

  // others wrote above while the session was away: the caret stays where it was in the text
  await open("Caret.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  await stop(); await start();
  await send("PUT", "api/doc", { path: "Caret.md", content: "NEW\nalpha beta gamma", external: true });
  await page.waitForFunction(() => window.vesselWriter.getContent().startsWith("NEW"), null, { timeout: 15000 }).catch(() => {});
  await page.keyboard.type(" two");
  same("the caret follows the text", await storedAs("Caret.md", "NEW\nalpha beta gamma two"), "NEW\nalpha beta gamma two");
  // and with typing going on at the same time, elsewhere in the text
  await open("Above.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+End");
  await stop(); await start();
  await send("PUT", "api/doc", { path: "Above.md", content: "NEW first line\nlast line", external: true });
  await page.keyboard.type(" 0123456789", { delay: 250 });
  same("typing straight through a change elsewhere stays whole", await storedAs("Above.md", "NEW first line\nlast line 0123456789", 25000), "NEW first line\nlast line 0123456789");
  await live();

  // a name written another way, and one made since the list was read, are still taken
  await page.evaluate(() => window.vesselNext.files.make("document", "folder//Three.md"));
  same("a new document never empties one", await stored("folder/Three.md"), "# Three\n");

  // an emptied document is not saved over its text
  await open("Blank.md");
  await page.click(".cm-content"); await page.keyboard.press("Control+a"); await page.keyboard.press("Delete");
  await pause(2500);
  same("an emptied document keeps its stored text", await stored("Blank.md"), "keep me\n");
  await page.keyboard.press("Control+z");
  await pause(1800);

  // renaming the open document from its row menu; typing goes to the new name
  await open("One.md");
  await page.click('ui-tree-item[value="f:One.md"] ui-tree-item-label', { button: "right" });
  await page.click('#row-menu ui-menu-item[value="rename"]');
  await page.waitForSelector("#name .fields input:focus");
  await page.keyboard.press("Control+a"); await page.keyboard.type("First"); await page.keyboard.press("Enter");
  same("the page follows a rename", await page.waitForFunction(() => window.vesselNext.documents.path === "First.md", null, { timeout: 10000 }).then(() => true, () => false), true);
  await type("!");
  same("typing goes to the new name", await storedAs("First.md", "# One\ntyped and more!"), "# One\ntyped and more!");
  same("and the old name is gone", await send("GET", "api/doc?path=One.md"), 404);

  // the title in the bar renames too
  await page.click("#title button");
  await page.waitForSelector("#name .fields input:focus");
  await page.keyboard.press("Control+a"); await page.keyboard.type("Premier"); await page.keyboard.press("Enter");
  same("the title in the bar renames the document", await page.waitForFunction(() => window.vesselNext.documents.path === "Premier.md", null, { timeout: 10000 }).then(() => true, () => false), true);
  await page.evaluate(() => window.vesselNext.files.move("f:Premier.md", "First.md"));
  await page.waitForFunction(() => window.vesselNext.documents.path === "First.md", null, { timeout: 10000 }).catch(() => {});

  // a name typed the moment the dialog takes focus is kept whole
  await page.evaluate(() => {
    document.addEventListener("focusin", ({ target }) => queueMicrotask(() => { target.select(); document.execCommand("insertText", false, "Sec"); }), { once: true });
    document.querySelector("#title button").click();
  });
  await page.waitForFunction(() => document.querySelector("#name .fields input")?.value === "Sec");
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  await page.keyboard.type("ond");
  same("a name typed at once is kept whole", await page.inputValue("#name .fields input"), "Second");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#name .fields input", { state: "hidden" });

  // dragging a row into a folder
  await page.dragAndDrop('ui-tree-item[value="f:Two.md"] ui-tree-item-label', 'ui-tree-item[value="d:folder"] > ui-tree-item-label');
  same("a drag moves a document", await storedAs("folder/Two.md", "# Two\n", 6000), "# Two\n");

  // deleting the open document right after typing in it, and taking it back
  await open("Gone.md");
  await type("last words");
  await page.click('ui-tree-item[value="f:Gone.md"] ui-tree-item-label', { button: "right" });
  await page.click('#row-menu ui-menu-item[value="delete"]');
  await page.waitForSelector("#toast button:text-is(\"Undo\")");
  same("a delete takes it off the list", (await send("GET", "api/structure")).documents.some((d) => d.path === "Gone.md"), false);
  await page.click("#toast button:text-is(\"Undo\")");
  same("undo brings back the last words", await storedAs("Gone.md", "gone\nlast words"), "gone\nlast words");

  // a new document, by name
  await page.click("#new-doc");
  await page.waitForSelector("#name .fields input:focus");
  await page.keyboard.type("Fresh"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.vesselNext.documents.path === "Fresh.md", null, { timeout: 8000 }).catch(() => {});
  await type("new");
  same("a new document takes text", await storedAs("Fresh.md", "new"), "new");
  await page.click("#new-doc"); await page.waitForSelector("#name .fields input:focus");
  await page.keyboard.type("Fresh"); await page.keyboard.press("Enter"); await pause(800);
  same("a taken name does not replace the document", await stored("Fresh.md"), "new");

  // the palette
  await page.keyboard.press("Control+k");
  await page.waitForSelector("#palette input:focus");
  await page.keyboard.type("three"); await pause(300); await page.keyboard.press("Enter");
  same("the palette opens a document", await page.waitForFunction(() => window.vesselNext.documents.path === "folder/Three.md", null, { timeout: 8000 }).then(() => true, () => false), true);
  await open("code/main.go");
  same("a code file opens as code", await page.locator("#editor.code .cm-lineNumbers").count(), 1);

  // a stream of switches ends on the last one, with nothing lost
  await open("Fresh.md");
  await type("er");
  await page.evaluate(() => { for (const p of ["First.md", "Shared.md", "Restart.md", "folder/Three.md"]) window.vesselNext.documents.open(p); });
  await page.waitForFunction(() => window.vesselNext.documents.path === "folder/Three.md", null, { timeout: 10000 }).catch(() => {});
  same("the last switch wins", await page.evaluate(() => window.vesselNext.documents.path), "folder/Three.md");
  same("one editor is left", await page.locator("#editor .cm-editor").count(), 1);
  same("and the text left behind is stored", await storedAs("Fresh.md", "newer"), "newer");
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  front.close();
  server?.kill("SIGKILL");
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
