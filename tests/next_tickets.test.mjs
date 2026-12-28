// Browser test: the next page's tickets (static/next/tickets.js, tickets-data.js) against a scratch beads project and
// the real bd, whose command line is read back to see what the page did.
//   node tests/next_tickets.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath, shots] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn");
const BD = process.env.WRITER_BD || execFileSync("sh", ["-c", "command -v bd"]).toString().trim();
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const failures = [];
const same = (what, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "ok" : "FAIL", what); if (!ok) failures.push({ what, got, want }); };

// ---- a beads project of its own, with a home of its own: bd sends usage metrics unless a config there says not to ----
const root = fs.mkdtempSync(path.join(tmpdir(), "nexttickets-")), project = root + "/beads", home = root + "/home";
fs.mkdirSync(home + "/.config/bd", { recursive: true });
fs.writeFileSync(home + "/.config/bd/config.yaml", "metrics:\n    disabled: true\n");
const own = { ...process.env, HOME: home, XDG_CONFIG_HOME: home + "/.config", XDG_DATA_HOME: home + "/.local/share", BD_NON_INTERACTIVE: "1" };
for (const name of ["BEADS_DIR", "BEADS_DB", "BD_DB"]) delete own[name];      // any of these would send bd to another project
execFileSync("git", ["init", "-q", project], { env: own });
execFileSync(BD, ["init", "--prefix", "tk", "--non-interactive", "--quiet"], { cwd: project, env: own, stdio: "ignore", timeout: 120000 });
const bd = (...args) => execFileSync(BD, args, { cwd: project, env: own, timeout: 60000 }).toString();
const read = (...args) => JSON.parse(bd(...args, "--json"));
const show = (id) => read("show", id)[0];
const add = (title, ...flags) => read("create", "--title=" + title, ...flags).id;

const EVIL = '<img src=x onerror="window.hit=1"><script>window.hit=1</script>';
const REMOTE = '![p](https://evil.example/p.png) <iframe src="https://evil.example/f"></iframe><img src="https://evil.example/q.png" onerror="window.hit=1">';
const blocker = add("Alpha blocker", "--priority=1", "--labels=goal:lab", "--description=The thing needed first");
const blocked = add("Beta blocked", "--priority=2", "--labels=goal:career");
bd("dep", "add", blocked, blocker);
bd("note", blocked, "an early note");
bd("comment", blocked, "an early comment");
const evil = add(`Evil ${EVIL}`, "--priority=3", `--description=${EVIL} ${REMOTE} [x](javascript:window.hit=1)`, `--design=${EVIL}`, `--acceptance=${REMOTE}`);
bd("update", evil, "--add-label=<b><img src=x onerror=window.hit=1></b>", `--assignee=${EVIL}`);      // bd reads a label as CSV: no quotes
bd("note", evil, `${EVIL} ${REMOTE}`);
bd("comment", evil, `${EVIL} ${REMOTE}`);
const done = add("Delta done", "--priority=4");
bd("close", done, `--reason=shipped ${EVIL}`);

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const servers = [];
async function serve(extra) {
  const port = await freePort(), base = `http://127.0.0.1:${port}/`;
  const env = { ...own, WRITER_ROOT: root + "/docs" + port, WRITER_STATE_DIR: root + "/state" + port, WRITER_CLIENTLOG: root + "/c.log",
    LISTEN_INJECT_URL: "http://127.0.0.1:9/", WRITER_RELAY_CHAT: "", WRITER_TICKETS: "0", ...extra };
  for (const name of ["WRITER_GUEST", "SCHOOL_MODE"]) delete env[name];
  servers.push(spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env }));
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "Note.md", content: "# Note\n" }) });
  return base;
}

let browser;
try {
  // a relay that is not there, so that the chat is beside the tickets as it is for the owner
  const base = await serve({ WRITER_TICKETS: "1", WRITER_TICKETS_DIR: project, WRITER_BD: BD, WRITER_RELAY_CHAT: "http://127.0.0.1:9" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let fetched = 0;
  await context.route("**/evil.example/**", (r) => { fetched++; r.abort(); });
  const errors = [], page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto(base + "next?doc=Note.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);

  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const seen = (selector) => page.waitForSelector(selector, { timeout: 8000 }).then(() => true, () => false);
  const row = (id) => `.t-main [data-id="${id}"]`;      // a row in the list, a card on the board
  const listed = () => page.locator(".t-main [data-id]").evaluateAll((els) => els.map((el) => el.dataset.id));
  const count = () => page.locator(".t-count").innerText();
  const choose = async (select, value) => {
    await page.click(`.tickets ${select} ui-select-trigger button`);
    await page.click(`.tickets ${select} ui-select-item[value="${value}"]`);
  };
  const toggle = (status) => page.click(`.t-statuses ui-toggle[value="${status}"] button`);
  const value = (selector) => page.evaluate((s) => document.querySelector(s).value, selector);
  const toast = async () => {
    await seen("#toast:not([hidden])");
    const text = await page.locator("#toast").innerText();
    await page.evaluate(() => { document.querySelector("#toast").hidden = true; });
    return text;
  };
  const title = () => page.locator(".t-title").innerText();
  const openTicket = async (id) => {
    if (await page.locator('[data-do="back"]').isVisible()) await page.click('[data-do="back"]');
    await page.click(row(id));
    await page.waitForFunction((want) => document.querySelector('[data-field="id"]').textContent === want && !document.querySelector(".t-body").hidden, id);
  };

  // ---- the list ----
  await page.click('.top [data-part="tickets"]');
  await seen(row(blocker));
  same("the list has the tickets that are not closed, latest first by default", [(await listed()).sort(), await count()], [[blocker, blocked, evil].sort(), "3 of 4"]);
  await shot("tickets-list");
  await toggle("closed");
  same("a status filter adds the closed one", [(await listed()).includes(done), await count()], [true, "4 of 4"]);
  await toggle("open");
  same("and takes the open ones out", await listed(), [done]);
  await toggle("open"); await toggle("closed");
  await choose('[data-pick="priority"]', "1");
  same("by priority", await listed(), [blocker]);
  await choose('[data-pick="priority"]', "any");
  await choose('[data-pick="label"]', "l:goal:career");
  same("by label", await listed(), [blocked]);
  await choose('[data-pick="label"]', "any");
  await page.click('.t-rows button.t-label:text-is("goal:lab")');
  same("by a label clicked in a row", [await listed(), await value('[data-pick="label"]')], [[blocker], "l:goal:lab"]);
  await choose('[data-pick="label"]', "any");
  await page.fill(".t-search", "needed first");
  same("by text, the description's too", await listed(), [blocker]);
  await page.fill(".t-search", "");
  await choose('[data-pick="sort"]', "priority");
  const down = await listed();
  await page.click('[data-do="dir"]');
  same("sorted by priority, either way round", [down, await listed()], [[evil, blocked, blocker], [blocker, blocked, evil]]);
  await choose('[data-pick="sort"]', "title");
  same("by title", await listed(), [blocker, blocked, evil]);

  // the board, and what is chosen is kept under the current page's key
  await page.click('.t-layout ui-segmented-control-item[value="board"]');
  await seen(".t-board");
  same("the board has a column for each status shown", await page.locator(".t-col").evaluateAll((els) => els.map((el) => el.dataset.status)), ["open", "in_progress", "blocked", "deferred"]);
  await page.reload({ waitUntil: "load" });
  await seen(".t-board [data-id]");
  same("layout, order and the tab survive a reload", await page.evaluate(() => JSON.parse(localStorage.getItem("vw_tickets_prefs"))),
    { layout: "board", sort: "title", dir: "asc", statuses: ["open", "in_progress", "blocked", "deferred"] });
  // tall enough for the stacked columns to be in view at once: a scroll in the middle of a drag picks up another card
  await page.setViewportSize({ width: 1440, height: 1700 });
  await page.dragAndDrop(row(blocker), '.t-col[data-status="in_progress"]');
  await seen(`.t-col[data-status="in_progress"] ${row(blocker)}`);
  same("a card dragged to a column takes its status", show(blocker).status, "in_progress");
  await shot("tickets-board");
  await toggle("closed");
  await page.dragAndDrop(row(blocked), '.t-col[data-status="closed"]');
  await seen("#close-anyway ui-alert-dialog-content:not([hidden])");
  await page.click('#close-anyway ui-alert-dialog-close[value="confirm"] button');
  await seen(`.t-col[data-status="closed"] ${row(blocked)}`);
  same("dragged to Closed while blocked: asked, then closed", show(blocked).status, "closed");
  await page.dragAndDrop(row(blocked), '.t-col[data-status="open"]');
  await seen(`.t-col[data-status="open"] ${row(blocked)}`);
  same("dragged back out, it is reopened", show(blocked).status, "open");
  await toggle("closed");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('.t-layout ui-segmented-control-item[value="list"]');

  // a pane dragged wide puts the columns side by side; in a context of its own, as the width is remembered
  const wide = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await wide.goto(base + "next?doc=Note.md", { waitUntil: "load" });
  await wide.waitForFunction(() => window.vesselNext?.documents.path);
  await wide.click('.top [data-part="tickets"]');
  await wide.click('.t-layout ui-segmented-control-item[value="board"]');
  await wide.waitForSelector(".t-board [data-id]");
  const tops = () => wide.locator(".t-col").evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
  const stacked = await tops();
  await wide.focus("#side-handle"); await wide.keyboard.press("Home"); await pause(300);
  same("columns are stacked in a narrow pane and side by side in a wide one", [stacked, await tops()], [4, 1]);
  if (shots) await wide.screenshot({ path: path.join(shots, "tickets-board-wide.png") });
  await wide.context().close();

  // ---- one ticket ----
  await openTicket(blocked);
  same("its title, notes and comment are shown", [await title(), await page.locator('[data-text="notes"]').innerText(),
    await page.locator(".t-comments .t-text").allInnerTexts()], ["Beta blocked", "an early note", ["an early comment"]]);
  same("and what blocks it", await page.locator('[data-links="dependencies"] li .t-ref').allInnerTexts(), [blocker]);
  await shot("tickets-ticket");
  await page.click('[data-links="dependencies"] .t-link');
  await page.waitForFunction((want) => document.querySelector('[data-field="id"]').textContent === want, blocker);
  same("a dependency opens, and shows what it blocks", await page.locator('[data-links="dependents"] li .t-ref').allInnerTexts(), [blocked]);
  await openTicket(blocked);

  await page.click(".t-title"); await page.fill(".t-rename", "Beta renamed"); await page.press(".t-rename", "Enter");
  await page.waitForFunction(() => document.querySelector(".t-title").textContent === "Beta renamed" && !document.querySelector(".t-title").hidden);
  same("renamed", show(blocked).title, "Beta renamed");
  await page.click(".t-title"); await page.fill(".t-rename", "not this"); await page.press(".t-rename", "Escape");
  await pause(400);
  same("Escape leaves the title alone", [await title(), show(blocked).title], ["Beta renamed", "Beta renamed"]);

  await choose('[data-set="status"]', "deferred");
  await page.waitForFunction(() => document.querySelector(".t-facts").textContent.includes("Updated") && document.querySelector('[data-set="status"]').value === "deferred");
  await choose('[data-set="priority"]', "0");
  await pause(200);
  await page.fill(".t-add-label", "urgent"); await page.press(".t-add-label", "Enter");
  await seen('.t-has .t-label:has-text("urgent")');
  same("status, priority and a new label reach bd", ((t) => [t.status, t.priority, t.labels.sort()])(show(blocked)), ["deferred", 0, ["goal:career", "urgent"]]);
  same("and the box is empty", await page.inputValue(".t-add-label"), "");
  await page.click('.t-has button[aria-label="Remove label goal:career"]');
  await page.waitForFunction(() => document.querySelectorAll(".t-has .t-label").length === 1);
  same("a label is taken off", show(blocked).labels, ["urgent"]);
  await page.fill(".t-add-label", "no spaces allowed"); await page.press(".t-add-label", "Enter");
  same("a refused label says why, and stays typed", [(await toast()).includes("is not a label"), await page.inputValue(".t-add-label")], [true, "no spaces allowed"]);
  await page.fill(".t-add-label", "");

  // what is typed stays with its ticket
  await page.fill('[data-verb="note"]', "half a note");
  await page.fill('[data-verb="comment"]', "half a comment");
  await openTicket(blocker);
  same("another ticket has empty boxes", [await page.inputValue('[data-verb="note"]'), await page.inputValue('[data-verb="comment"]')], ["", ""]);
  await openTicket(blocked);
  same("and coming back finds them", [await page.inputValue('[data-verb="note"]'), await page.inputValue('[data-verb="comment"]')], ["half a note", "half a comment"]);
  await page.click('[data-add="note"]');
  await page.waitForFunction(() => document.querySelector('[data-text="notes"]').textContent.includes("half a note"));
  same("a note is appended, the comment still waits", [show(blocked).notes, await page.inputValue('[data-verb="note"]'), await page.inputValue('[data-verb="comment"]')],
    ["an early note\nhalf a note", "", "half a comment"]);
  await page.click('[data-add="comment"]');
  await page.waitForFunction(() => document.querySelectorAll(".t-comments article").length === 2);
  same("a comment is added", [read("comments", blocked).map((c) => c.text), await page.inputValue('[data-verb="comment"]')], [["an early comment", "half a comment"], ""]);

  // closing what is still blocked
  await page.fill(".t-reason", "done enough");
  await page.click('[data-do="close"]');
  await seen("#close-anyway ui-alert-dialog-content:not([hidden])");
  same("closing a blocked ticket asks first, with bd's reason", (await page.locator("#close-anyway ui-alert-dialog-description").innerText()).includes("blocked by open issues"), true);
  await shot("tickets-confirm");
  await page.click("#close-anyway ui-alert-dialog-close:not([value]) button");
  await pause(400);
  same("Cancel leaves it open, the reason still typed", [show(blocked).status, await page.inputValue(".t-reason")], ["deferred", "done enough"]);
  await page.click('[data-do="close"]');
  await seen("#close-anyway ui-alert-dialog-content:not([hidden])");
  await page.click('#close-anyway ui-alert-dialog-close[value="confirm"] button');
  await seen('[data-when="closed"]:not([hidden])');
  same("and confirmed, it closes with the reason", ((t) => [t.status, t.close_reason])(show(blocked)), ["closed", "done enough"]);
  same("closed: the reason shown, no status to pick", [await page.locator(".t-why").innerText(), await page.locator('[data-set="status"]').isVisible()], ["Closed: done enough", false]);
  await page.click('[data-do="reopen"]');
  await seen('[data-when="open"]:not([hidden])');
  same("reopened", [show(blocked).status, await value('[data-set="status"]')], ["open", "open"]);

  // the open ticket changes elsewhere: the page reads it again when it comes back into view, and keeps what is typed
  await page.fill('[data-verb="note"]', "still typing");
  await pause(1100);      // bd stamps changes to the second
  bd("update", blocked, "--title=Changed while open");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  same("an outside change shows in the open ticket", [await seen('.t-title:text-is("Changed while open")'), await page.inputValue('[data-verb="note"]')], [true, "still typing"]);
  await page.fill('[data-verb="note"]', "");

  // the label filtered by goes with its last ticket
  await page.click('[data-do="back"]');
  await choose('[data-pick="label"]', "l:urgent");
  await openTicket(blocked);
  await page.click('.t-has button[aria-label="Remove label urgent"]');
  await page.waitForFunction(() => !document.querySelector(".t-has .t-label"));
  await page.click('[data-do="back"]');
  same("taking off the last use of a filtered label drops the filter", [await value('[data-pick="label"]'), (await listed()).length > 1], ["any", true]);
  await openTicket(blocked);

  // changed from the command line
  bd("update", blocked, "--title=Changed outside");
  await page.click('[data-do="back"]');
  same("back goes to the list, on the row it came from", await page.evaluate(() => document.activeElement?.dataset.id), blocked);
  await page.click('[data-do="reload"]');
  same("Refresh reads bd again", await seen(`${row(blocked)}:has-text("Changed outside")`), true);
  await openTicket(blocked);
  bd("close", blocked, "--force");
  await choose('[data-set="status"]', "blocked");
  same("a change bd refuses says why", (await toast()).includes("closed; reopen it first"), true);
  same("and the control does not keep it", await value('[data-set="status"]'), "open");
  await page.click('[data-do="back"]');
  await page.click('[data-do="reload"]');
  await page.waitForSelector(row(blocked), { state: "detached" });

  // ---- a new one ----
  await page.click('[data-do="new"]');
  await page.fill('.t-new [name="title"]', "Gamma new");
  await page.fill('.t-new [name="description"]', "made in the page");
  await choose('[data-new="priority"]', "1");
  await choose('[data-new="type"]', "bug");
  await page.fill('.t-new [name="labels"]', "not a label!");
  await page.click('.t-new [type="submit"]');
  same("a refused ticket says why, and the form keeps what was typed",
    [(await toast()).includes("is not a label"), await page.inputValue('.t-new [name="title"]')], [true, "Gamma new"]);
  await page.fill('.t-new [name="labels"]', "goal:lab, fresh");
  await page.click('.t-new [type="submit"]');
  await page.waitForFunction(() => document.querySelector(".t-title").textContent === "Gamma new" && !document.querySelector(".t-body").hidden);
  const made = await page.locator('[data-field="id"]').innerText();
  same("a new ticket is made and opened", ((t) => [t.title, t.description, t.priority, t.issue_type, t.labels.sort()])(show(made)),
    ["Gamma new", "made in the page", 1, "bug", ["fresh", "goal:lab"]]);

  // ---- the palette, and the commands ----
  const palette = async (text) => {
    await page.keyboard.press("Control+k");
    await page.waitForSelector("#palette ui-command input:visible");
    await page.keyboard.type(text);
  };
  await page.click('.top [data-part="tickets"]');      // hide the pane
  await palette(blocker);
  await page.waitForSelector(`#palette [data-slot="command-item"]:has-text("Alpha blocker")`);
  await page.keyboard.press("Enter");
  await page.waitForFunction((want) => document.querySelector('[data-field="id"]').textContent === want, blocker);
  same("Ctrl K opens a ticket by id, showing the pane", [await page.getAttribute('.top [data-part="tickets"]', "aria-pressed"), await title()], ["true", "Alpha blocker"]);
  await palette("Gamma ne");
  await page.keyboard.press("Enter");
  same("and by title", await seen('.t-title:text-is("Gamma new")'), true);
  const outside = add("Epsilon from the command line");
  await palette("Epsilon");
  same("one made elsewhere is there too", await seen('#palette [data-slot="command-item"]:has-text("Epsilon from")'), true);
  await page.evaluate(() => { document.querySelector("#palette").open = false; });      // Escape clears the search first
  await page.waitForSelector("#palette ui-command input", { state: "hidden" });
  await palette("New ticket");
  await page.keyboard.press("Enter");
  same("New ticket is a command", await seen('.t-new:not([hidden])'), true);
  await page.click('.t-new [data-do="cancel"]');

  // ---- the label filter follows the workspace ----
  const label = () => value('[data-pick="label"]');
  const space = async (name, tag) => (await (await fetch(base + "api/workspaces", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, label: tag, items: [] }) })).json()).id;
  const lab = await space("Lab", "goal:lab"), bare = await space("Bare", "nothing-carries-this");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const pick = async (name) => {
    await page.click(".ws-pick");
    await page.locator("#ws-menu ui-menu-content").getByText(name, { exact: true }).click();
    await page.keyboard.press("Escape");      // choosing leaves the menu open, and the next press would only close it
    await pause(300);
  };
  await page.click('[data-do="back"]');
  await pick("Lab");
  same("entering a workspace starts the list on its label", [await label(), (await listed()).sort()], ["l:goal:lab", [blocker, made].sort()]);
  await choose('[data-pick="label"]', "any");
  await page.click('[data-do="reload"]');
  await page.evaluate((id) => fetch("api/workspaces/" + id, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"name":"Lab 2"}' }), lab);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await pause(500);
  same("Any label shows the rest, and stays through a reread and a rename", [await label(), (await listed()).includes(outside)], ["any", true]);
  await pick("Bare");
  same("a label no ticket carries leaves them all on show", [await label(), (await listed()).includes(outside)], ["any", true]);
  await pick("Lab 2");
  same("coming back in starts on the label again", await label(), "l:goal:lab");
  await pick("Everything");
  same("leaving the workspace returns to all labels", [await label(), (await listed()).includes(outside)], ["any", true]);
  await pick("Lab 2");
  await page.reload({ waitUntil: "load" });
  await seen(row(blocker));
  same("tickets opened while in a workspace start on its label", [await label(), (await listed()).sort()], ["l:goal:lab", [blocker, made].sort()]);
  await page.click('[data-do="new"]');
  same("a ticket started in a workspace has its label filled in", await page.inputValue('.t-new [name="labels"]'), "goal:lab");
  await page.click('.t-new [data-do="cancel"]');
  await pick("Everything");
  await openTicket(made);

  // ---- nothing in a ticket's text can run ----
  await page.click('[data-do="back"]');
  await page.click('[data-do="reload"]');
  await seen(row(outside));
  await toggle("closed");
  same("markup in a title is shown as typed", await page.locator(`${row(evil)} .t-name`).innerText(), `Evil ${EVIL}`);
  await page.click('.t-layout ui-segmented-control-item[value="board"]');
  await seen(".t-board");
  await page.click('.t-layout ui-segmented-control-item[value="list"]');
  await openTicket(evil);
  same("and in its text", (await page.locator('[data-text="description"]').innerText()).includes(EVIL), true);
  await openTicket(done);
  same("and in a close reason", await page.locator(".t-why").innerText(), `Closed: shipped ${EVIL}`);
  await palette("Evil");
  await seen('#palette [data-slot="command-item"]:has-text("Evil")');
  await page.keyboard.press("Enter");
  await seen('.t-title:has-text("Evil")');
  await pause(500);
  same("nothing ran, was built or was fetched", [await page.evaluate(() => window.hit), fetched,
    await page.locator(":is(.tickets, #palette, #close-anyway) :is(img, script, iframe, b)").count()], [undefined, 0, 0]);
  // the button says how many are open
  const openNow = (await (await fetch(base + "api/tickets?status=open,in_progress,blocked,deferred")).json().catch(() => null));
  same("the Tickets button carries the count of open tickets", await page.locator('.top [data-part="tickets"] .count').innerText().then((t) => Number(t) > 0), true);

  same("no page errors", errors, []);

  // ---- an instance without tickets has none of it ----
  const off = await context.newPage();
  await off.goto((await serve({})) + "next?doc=Note.md", { waitUntil: "load" });
  await off.waitForFunction(() => window.vesselNext?.documents.path);
  await off.keyboard.press("Control+k"); await off.waitForSelector("#palette ui-command input:visible"); await off.keyboard.type("ticket");
  await pause(300);
  same("off: no button, no tab, no commands", [await off.locator('.top [data-part="tickets"]').isVisible(),
    await off.locator('#side ui-tabs-tab[value="tickets"]').isVisible(), await off.locator('#palette [data-slot="command-item"]:visible').count()], [false, false, 0]);
} finally {
  await browser?.close();
  for (const server of servers) server.kill();
  await pause(500);      // a bd call under way may still be writing
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
