// Browser test: the conversations on the rows of the next page's Morning page (static/next/morning*.js), with a stand-in
// for the relay's inject webhook. The assistant's side is played through the server's own routes. Everything is invented.
//   node tests/next_morning_talk.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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
const same = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "ok" : "FAIL", what, ok ? "" : JSON.stringify(got));
  if (!ok) failures.push({ what, got, want });
};

const day = (back = 0) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const TODAY = day(), YESTERDAY = day(1), TOMORROW = day(-1), ASKED = day(3);
const at = (date, h, m = 0) => `${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;
const HOSTILE = '<img src=x onerror="window.hit=1">';

function morning(date) {
  const before = new Date(Date.parse(date + "T12:00Z") - 864e5).toISOString().slice(0, 10);
  const ok = (id, name) => ({ id, name, ok: true, checked: at(date, 8, 40) });
  return {
    date, generated: at(date, 8, 45), summary: "One alert is still going and a colleague is blocked on you.",
    sources: [ok("calendar", "Calendar"), ok("email", "Email"), ok("tickets", "Tickets"), ok("alerts", "Alerts")],
    needs: [
      { id: "disk", what: "Free up disk on the build runners", why: "The disk alert has been on since 3am.", due: "Before 1pm", urgent: true, source: "alerts" },
      { id: "review", what: "Review the network change", why: "The staging move cannot start until it is approved.", due: "Today", source: "tickets" }],
    calendar: [
      { title: "Stand-up", start: at(date, 9, 30), end: at(date, 9, 45), prep: "Say that the runner disk is yours." },
      { title: "Platform planning", start: at(date, 10), end: at(date, 11), prep: "A date is wanted for the staging move." },
      { title: "Incident review", start: at(date, 11, 30), end: at(date, 12, 15) }],
    alerts: { from: at(before, 9), to: at(date, 8, 43), items: [
      { id: "runner-disk", name: "Build runner disk above 85%", severity: "critical", fired: [[at(date, 3, 5), null]], note: "Rising about 1% an hour." },
      { id: "queue", name: "Queue delay above 5 minutes", severity: "warning", fired: [[at(date, 2), at(date, 2, 20)]], note: "Clears by itself." }] },
    waiting: [{ from: "Bo Sample", where: "email", asks: "Is the 14th still right for the staging move?", since: at(ASKED, 15, 20) }],
    tickets: { changed: [{ id: "OPS-412", title: "Move staging to the new network", change: "Moved to review." }],
      stuck: [{ id: "OPS-377", title: "Move secrets to the new store", days: 9, why: "Waiting for access." }] },
  };
}

const relay = { got: [] };
const sink = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { relay.got.push(JSON.parse(raw).text); res.writeHead(200).end("{}"); });
});
await new Promise((ok) => sink.listen(0, "127.0.0.1", ok));
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nexttalk-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, TZ: "UTC", WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log",
  LISTEN_INJECT_URL: `http://127.0.0.1:${sink.address().port}/webhook/inject`, WRITER_ASSISTANT_NAME: "Helper", WRITER_FEATURES_ON: "morning" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_OFF", "WRITER_TOKEN"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const put = async (m) => { const r = await send("PUT", "api/morning/" + m.date, m); if (!r.ok) throw new Error("the morning was refused: " + r); return r; };
const read = () => send("GET", "api/morning/latest?all=1");
const assistant = async (part, id, text, more = {}) => { const r = await send("POST", "api/morning/reply", { part, id, text, ...more }); if (!r.ok) throw new Error("reply refused: " + r); return r; };
const seen = async (part, id) => ((await read()).talk[part]?.[id]?.messages ?? []).filter((m) => m.by === "assistant").map((m) => m.seen);
async function until(get, want, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(await get()) === JSON.stringify(want)) return want;
  return get();
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  await send("PUT", "api/doc", { path: "Note.md", content: "# Note\n\nThe first line.\n" });
  await put(morning(YESTERDAY));
  await put(morning(TODAY));
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  async function context(options) {
    const made = await browser.newContext({ timezoneId: "UTC", locale: "en-US", ...options });
    await made.addInitScript(() => { if (!localStorage.getItem("vwn.morning.showing")) localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'); });      // all in sight, unless a test says otherwise
    await made.clock.setFixedTime(new Date(at(TODAY, 8, 50)));
    // Stands in for a server that no longer lists a handled row, today's three aside.
    await made.route(/\/api\/morning\/(latest|\d{4}-\d\d-\d\d)(\?|$)/, async (route) => {
      try {
        const response = await route.fetch();
        if (route.request().method() !== "GET" || !response.ok()) return await route.fulfill({ response });
        const body = await response.json(), m = body.morning;
        const listed = (part, rows = []) => rows.filter((row) => !body.talk[part]?.[row.id]?.handled);
        m.needs = listed("needs", m.needs);
        body.carried = listed("needs", body.carried);
        for (const part of ["calendar", "waiting"]) m[part] = listed(part, m[part]);
        m.alerts.items = listed("alerts", m.alerts.items);
        for (const list of ["changed", "stuck"]) m.tickets[list] = listed("tickets", m.tickets[list]);
        await route.fulfill({ response, json: body });
      } catch { await route.abort().catch(() => {}); }
    });
    return made;
  }
  async function open(made, url = "next?morning") {
    const page = await made.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + url, { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext);
    return page;
  }
  const wide = await context({ viewport: { width: 1600, height: 1000 } });
  const shot = async (page, name, selector) => {
    if (!shots) return;
    if (selector) await page.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(shots, name + ".png") });
  };
  const text = (page, selector) => page.locator(selector).allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, " ").trim()));
  const key = (page, k) => page.locator(`.mo [data-key="${k}"]`);
  const opacity = (page, k) => key(page, k).evaluate((el) => new Promise((ok) => setTimeout(() => ok(getComputedStyle(el).opacity), 50)));
  const threads = (page) => page.locator(".mo-thread").evaluateAll((all) => all.map((t) => t.dataset.thread));
  const msgs = (page, ref) => text(page, `[data-thread="${ref}"] .mo-msg`);
  const dot = (page) => page.evaluate(() => !document.querySelector("#morning-btn .mo-dot").hidden);
  const badge = (page) => page.evaluate(() => { const c = document.querySelector("#morning-btn .mo-count"); return c.hidden ? "" : c.textContent; });

  const page = await open(wide);
  await page.waitForSelector(".mo-things li");
  const start = await read(), [standUp, planning] = start.morning.calendar.map((e) => e.id), bo = start.morning.waiting[0].id;

  // ---- a quiet control on the rows of the other panels ----
  same("no note button is left, Talk is where it was", [await text(page, '.mo-things .mo-acts [data-key^="talk:"]'), await page.locator('.mo [data-key^="note:"]').count()], [["Talk", "Talk"], 0]);
  await page.mouse.move(0, 0);
  const alertKey = "talk:alerts:runner-disk";
  same("the alert's control is quiet until wanted", [await opacity(page, alertKey), await page.locator(".mo-thread, .mo-line").count()], ["0.6", 0]);
  await page.hover(".mo-tape:has-text('runner disk') .mo-name");
  same("shows on hover", await opacity(page, alertKey), "1");
  await page.mouse.move(0, 0);
  await key(page, alertKey).focus();
  same("and on keyboard focus, and says what it is about", [await opacity(page, alertKey), await key(page, alertKey).getAttribute("aria-label")], ["1", "Talk about Build runner disk above 85%"]);

  // ---- a conversation on an alert ----
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-thread="alerts:runner-disk"] textarea');
  same("it opens under its row, ready to write", await page.evaluate(() => [!!document.activeElement.closest('.mo-tape [data-thread="alerts:runner-disk"]'), document.activeElement.tagName]), [true, "TEXTAREA"]);
  await page.keyboard.type("Is this the old images again?");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("If so, clear them.");
  same("Shift Enter makes a line", [await page.locator('[data-thread="alerts:runner-disk"] textarea').inputValue(), relay.got.length], ["Is this the old images again?\nIf so, clear them.", 0]);
  await page.keyboard.press("Escape");
  same("Escape folds it, and the focus goes back to its control", [await threads(page), await page.evaluate(() => document.activeElement.dataset.key)], [[], alertKey]);
  await put({ ...morning(TODAY), summary: "Read again." });
  await page.waitForSelector(".mo-top p:has-text('Read again')");
  await key(page, alertKey).click();
  same("what was written is still there after a redraw", await page.locator('[data-thread="alerts:runner-disk"] textarea').inputValue(), "Is this the old images again?\nIf so, clear them.");
  await page.locator('[data-thread="alerts:runner-disk"] textarea').press("Enter");
  await page.waitForSelector('[data-thread="alerts:runner-disk"] .mo-msg');
  same("Enter sends it, and the box is free for the next", [await msgs(page, "alerts:runner-disk"), await page.locator('[data-thread="alerts:runner-disk"] textarea').inputValue()],
    [["You Is this the old images again? If so, clear them."], ""]);
  same("the assistant is told which row, with the row's own words",
    [await until(() => relay.got.length, 1), ['part "alerts", id "runner-disk"', "> Build runner disk above 85%", "> Rising about 1% an hour.", "It is still going on.", "> If so, clear them."].filter((w) => !relay.got[0]?.includes(w))],
    [1, []]);
  same("the row says how much has been said", await text(page, ".mo-tape .mo-line"), ["1 message"]);

  // ---- the assistant's answer, on show ----
  await assistant("alerts", "runner-disk", "Yes. Clearing them now.");
  await page.waitForSelector('[data-thread="alerts:runner-disk"] .mo-by-assistant');
  same("it arrives by itself", await msgs(page, "alerts:runner-disk").then((m) => m[1]), "Helper Yes. Clearing them now.");
  await assistant("tickets", "OPS-412", HOSTILE);
  await key(page, "count:tickets:OPS-412").click();
  same("what is said is text, whatever it looks like", [await msgs(page, "tickets:OPS-412"), await page.locator(".mo img").count(), await page.evaluate(() => window.hit ?? null)],
    [[`Helper ${HOSTILE}`], 0, null]);
  await until(() => seen("tickets", "OPS-412"), [true]);
  await key(page, "close:tickets:OPS-412").click();
  same("read in an open conversation, it is seen", await until(() => seen("alerts", "runner-disk"), [true]), [true]);
  await assistant("alerts", "runner-disk", "Done: 40 GB freed. The alert should clear within the hour.");
  await page.waitForSelector('[data-thread="alerts:runner-disk"] .mo-msg:nth-child(3)');
  await until(() => seen("alerts", "runner-disk"), [true, true]);
  await pause(300);
  await shot(page, "morning-talk-alert", '[data-thread="alerts:runner-disk"]');
  await key(page, "close:alerts:runner-disk").click();
  same("folded, the line is left", [await threads(page), await text(page, ".mo-tape .mo-line")], [[], ["3 messages"]]);

  // ---- something new, on a row that is folded ----
  const other = await open(wide);
  await other.waitForSelector(".mo-things li");
  await assistant("waiting", bo, "Bo asked again this morning.");
  await page.waitForSelector(".mo-waiting .mo-dot");
  same("the row is marked, and so is the button, in both tabs", [await text(page, ".mo-waiting .mo-line"), await dot(page), await until(() => dot(other), true)], [["1 message 1 new"], true, true]);
  await pause(600);
  same("shown but folded, it is not yet seen", await seen("waiting", bo), [false]);
  await key(other, "count:waiting:" + bo).click();
  await other.waitForSelector(`[data-thread="waiting:${bo}"]`);
  same("unfolded, it is", await until(() => seen("waiting", bo), [true]), [true]);
  await page.waitForSelector(".mo-waiting .mo-dot", { state: "detached" });
  same("and no longer new anywhere", [await dot(page), await text(page, ".mo-waiting .mo-line")], [false, ["1 message"]]);

  // ---- a meeting: under the timeline, with its name ----
  const boxKey = "talk:calendar:" + planning;
  await page.mouse.move(0, 0);
  same("a meeting box keeps its control out of sight", await opacity(page, boxKey), "0");
  await page.hover(".mo-meet:has-text('Platform planning')");
  same("until the box is pointed at", await opacity(page, boxKey), "1");
  await key(page, boxKey).click();
  await page.waitForSelector(`[data-thread="calendar:${planning}"] textarea`);
  same("its conversation opens under the timeline, named", [await text(page, ".mo-talks .mo-meeting"), await page.locator(".mo-meet .mo-thread").count()], [["Platform planning 10:00 AM"], 0]);
  await page.keyboard.type("Can you get me a date to propose?");
  await page.keyboard.press("Enter");
  await assistant("calendar", planning, "The 14th works for everyone who has answered. Say it unless you hear otherwise.");
  await page.waitForSelector(`[data-thread="calendar:${planning}"] .mo-by-assistant`);
  same("both sides, in order", await msgs(page, "calendar:" + planning), ["You Can you get me a date to propose?", "Helper The 14th works for everyone who has answered. Say it unless you hear otherwise."]);
  same("and the box shows there is one, always", [await page.locator(".mo-meet.mo-talked").count(), await opacity(page, boxKey)], [1, "1"]);
  await until(() => seen("calendar", planning), [true]);
  await shot(page, "morning-talk-meeting", `[data-thread="calendar:${planning}"]`);
  await key(page, "close:calendar:" + planning).click();

  // ---- handled: the row leaves at once ----
  const rowAt = (ref) => page.locator(`.mo [data-row="${ref}"]`);
  const gone = (ref) => page.waitForSelector(`.mo [data-row="${ref}"]`, { state: "detached" });
  const focused = () => page.evaluate(() => { const at = document.activeElement;
    return at.closest("[data-row]")?.dataset.row ?? (at.tagName === "H2" ? `heading of ${at.closest(".mo-panel").classList[1]}` : at.tagName); });
  const undo = (id, part = "needs") => send("POST", "api/morning/handled", { date: TODAY, part, id, handled: false });
  same("two things left", await badge(page), "2");
  await key(page, "talk:needs:disk").click();
  await assistant("needs", "disk", "I cleared the old images. The disk is at 61% and the alert has stopped.", { handled: true });
  await gone("needs:disk");
  same("a handled row goes, its open conversation with it, and counts nowhere",
    [await badge(page), await text(page, ".mo-needs h2 small"), await dot(page), await threads(page), await page.locator(".mo-handled").count()], ["1", ["1 left"], false, [], 0]);
  same("the focus goes to the next row", await focused(), "needs:review");
  await undo("disk");
  await rowAt("needs:disk").waitFor();
  await key(page, "talk:needs:review").click();
  await page.keyboard.type("Wait, one thing");
  await assistant("needs", "review", "Approved it for you.", { handled: true });
  await page.waitForSelector('[data-thread="needs:review"] .mo-by-assistant');
  same("a half-written message keeps its row, which is not counted",
    [await page.locator('[data-thread="needs:review"] textarea').inputValue(), await badge(page), await text(page, ".mo-needs h2 small")], ["Wait, one thing", "1", ["1 left"]]);
  await page.locator('[data-thread="needs:review"] textarea').fill("");
  await gone("needs:review");
  same("emptied, the row goes, and the focus to the heading", await focused(), "heading of mo-needs");
  await undo("review");
  await rowAt("needs:review").waitFor();
  if (await page.locator('[data-thread="needs:review"]').count()) await key(page, "close:needs:review").click();
  await key(page, "talk:needs:review").click();
  await page.keyboard.type("Thanks");
  await assistant("needs", "review", "Merged too.", { handled: true });
  await page.waitForSelector('[data-thread="needs:review"] .mo-msg:has-text("Merged too")');
  await page.keyboard.press("Enter");
  await gone("needs:review");
  same("sent, the row goes", [(await read()).talk.needs.review.messages.at(-1).text, await badge(page)], ["Thanks", "1"]);
  await undo("review");
  await rowAt("needs:review").waitFor();
  await assistant("alerts", "queue", "Raised the limit.", { handled: true });
  await gone("alerts:queue");
  same("other rows leave too, and out of their part's count", await text(page, ".mo-alerts h2 small"), ["1 going on, 0 cleared"]);
  await undo("queue", "alerts");
  await rowAt("alerts:queue").waitFor();
  await send("POST", "api/morning/three", { date: TODAY, id: "disk" });
  await page.waitForSelector('.mo-three li[data-row="needs:disk"]');
  await assistant("needs", "disk", "Cleared again.", { handled: true });
  await page.waitForSelector(".mo-three li.mo-done");
  same("one of today's three stays, done, with no dead Done or Undo on the card",
    [await text(page, ".mo-three h2 small"), await key(page, "done:disk").count(), await key(page, "unhandle:needs:disk").count(), await badge(page)], [["1 of 1 done"], 0, 1, "1"]);
  await undo("disk");
  await send("POST", "api/morning/three", { date: TODAY, id: "disk", back: true });
  await page.waitForSelector('.mo-things li[data-row="needs:disk"]');
  await other.close();

  // ---- numbers: the server's answer is stubbed to carry one on every row, pull requests and handed over included ----
  const numbering = await context({ viewport: { width: 1600, height: 1000 } });
  await numbering.route(/\/api\/morning\/latest/, async (route) => {
    try {
      const response = await route.fetch(), body = await response.json(), m = body.morning;
      m.prs = [{ id: "p1", group: "comments", title: "Several", prs: [{ repo: "example/widgets", number: 7 }] },
        { id: "p2", group: "comments", title: "Single", repo: "example/widgets", number: 8 }];
      m.handed = [{ id: "h1", who: "Cy Sample", what: "Send the notes", since: at(YESTERDAY, 9) }];
      let n = 40;
      for (const row of [...m.needs, ...m.prs, ...m.calendar, ...m.alerts.items, ...m.waiting, ...m.handed, ...m.tickets.changed, ...m.tickets.stuck]) row.no = n++;
      await route.fulfill({ response, json: body });
    } catch { /* closed meanwhile */ }
  });
  const counted = await open(numbering);
  await counted.waitForSelector(".mo-id");
  same("every row of every part shows its number", await counted.locator(".mo [role=img][aria-label^=Number]").evaluateAll((all) => all.map((e) => Number(e.textContent))).then((all) => [...new Set(all)].sort()),
    Array.from({ length: 13 }, (_, i) => 40 + i));
  same("before the title, with a label", [await text(counted, ".mo-rank"), await counted.locator(".mo-meet .mo-id").first().evaluate((e) => [e.nextElementSibling.tagName, e.getAttribute("aria-label")])],
    [["40", "41"], ["B", "Number 44"]]);
  same("a pull request's own number stays its own", [await text(counted, '[data-row="prs:p2"] .mo-id'), await text(counted, '[data-row="prs:p2"] .mo-pulls')], [["43"], ["example/widgets#8"]]);
  await numbering.close();

  // ---- while the page is not on show ----
  await page.goto(base + "next?doc=Note.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  await page.waitForSelector("#morning-btn");
  await pause(500);
  same("off show, the morning page holds nothing", await page.locator(".mo-page > *").count(), 0);
  same("what was there already is left to the dot", [await dot(page), await page.locator("#arrival").isVisible()], [true, false]);
  await assistant("tickets", "OPS-377", "Access was granted a minute ago.");
  await page.waitForSelector("#arrival:not([hidden])");
  same("what comes now is said at the foot of the page", await text(page, "#arrival .open"), ["Helper “Move secrets to the new store” Access was granted a minute ago."]);
  same("and is not seen for being said", await seen("tickets", "OPS-377"), [false]);
  await page.click("#arrival .open");
  await page.waitForSelector('[data-thread="tickets:OPS-377"]');
  same("a click opens the page with that conversation unfolded", [await msgs(page, "tickets:OPS-377"), await until(() => seen("tickets", "OPS-377"), [true])],
    [["Helper Access was granted a minute ago."], [true]]);

  // a tab in the background sees nothing
  await key(page, "close:tickets:OPS-377").click();
  await key(page, "count:tickets:OPS-377").click();
  await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await assistant("tickets", "OPS-377", "And the store is ready.");
  await page.waitForSelector('[data-thread="tickets:OPS-377"] .mo-msg:nth-child(2)');
  await pause(500);
  same("in a window that is not on show it stays new", await seen("tickets", "OPS-377"), [true, false]);
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });
  same("until it is", await until(() => seen("tickets", "OPS-377"), [true, true]), [true, true]);

  // ---- hiding what is private ----
  const secret = morning(TODAY);
  secret.alerts.items.push({ id: "SECRET-alert", name: "SECRET alert", severity: "warning", note: "SECRET note", fired: [[at(TODAY, 4), null]], private: true });
  await put(secret);
  await page.waitForSelector('[data-key="talk:alerts:SECRET-alert"]', { state: "attached" });
  await key(page, "talk:alerts:SECRET-alert").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("SECRET draft");
  await assistant("alerts", "SECRET-alert", "SECRET answer");
  await page.waitForSelector('[data-thread="alerts:SECRET-alert"] .mo-by-assistant');
  const trace = () => page.evaluate(() => document.documentElement.outerHTML.includes("SECRET")
    || [...document.querySelectorAll("textarea, input")].some((f) => f.value.includes("SECRET")));
  await key(page, "private").click();
  await page.waitForSelector(".mo-hidden");
  same("hidden, the conversation leaves the screen with its row, its draft too", [await trace(), await threads(page), await page.locator(".mo-orphan").count()], [false, ["tickets:OPS-377"], 0]);
  await assistant("alerts", "SECRET-alert", "SECRET later");
  await pause(600);
  same("and what comes for it marks nothing", [await trace(), await dot(page)], [false, true]);      // the dot is the queue alert's
  await page.click("#arrival .dismiss").catch(() => {});
  await page.goto(base + "next?doc=Note.md", { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselNext?.documents.path);
  await assistant("alerts", "SECRET-alert", "SECRET while away");
  await pause(700);
  same("nor is it said at the foot of the page", [await page.locator("#arrival").isVisible(), await trace()], [false, false]);
  await page.click("#morning-btn");
  await page.waitForSelector(".mo-things li");
  await key(page, "private").click();
  await page.waitForSelector('[data-key="talk:alerts:SECRET-alert"]', { state: "attached" });
  same("shown again, the conversation is whole", await text(page, ".mo-tape:has-text('SECRET alert') .mo-line"), ["3 messages 2 new"]);
  // the draft lived in the tab that was reloaded above; one written now is kept through hiding and showing
  await key(page, "count:alerts:SECRET-alert").click();
  await page.locator('[data-thread="alerts:SECRET-alert"] textarea').fill("SECRET second draft");
  await assistant("tickets", "OPS-377", "One more.");      // said while the draft is there
  await key(page, "private").click();
  await page.waitForSelector(".mo-hidden");
  same("gone from the screen again", await trace(), false);
  await key(page, "private").click();
  await page.waitForSelector('[data-thread="alerts:SECRET-alert"] textarea');
  same("and the draft is not lost", await page.locator('[data-thread="alerts:SECRET-alert"] textarea').inputValue(), "SECRET second draft");

  // a notice on screen with a private row's words goes when they are hidden
  await page.click("#morning-btn");
  await assistant("alerts", "SECRET-alert", "SECRET in a notice");
  await page.waitForSelector("#arrival:not([hidden])");
  await send("POST", "api/morning/private", { hide: true });
  await page.waitForSelector("#arrival", { state: "hidden" });
  same("hiding takes the notice down", await trace(), false);
  await send("POST", "api/morning/private", { hide: false });
  await page.click("#arrival .dismiss").catch(() => {});

  // ---- the next morning ----
  await page.click("#morning-btn");
  await page.waitForSelector(".mo-things li");
  const next = morning(TOMORROW);
  next.alerts.items = next.alerts.items.slice(0, 1);      // the queue alert is not listed again
  await put(next);
  await page.waitForSelector('[data-key="count:alerts:runner-disk"]');
  await page.waitForSelector(".mo-tape:has-text('Queue')", { state: "detached" });
  same("the conversations follow their rows, once", [await text(page, ".mo-tape .mo-line"), await text(page, ".mo-talks .mo-meeting")], [["3 messages"], ["Platform planning 10:00 AM"]]);
  await assistant("alerts", "queue", "It fired again overnight.", { date: TODAY });
  await page.waitForSelector(".mo-elsewhere");
  same("something new on a row the morning no longer has is pointed to",
    [await text(page, ".mo-elsewhere").then((t) => t.map((s) => s.replace(/page of .*?, about/, "page of that day, about"))), await dot(page)],
    [["New from Helper on the page of that day, about Queue delay above 5 minutes"], true]);
  await key(page, "elsewhere:alerts:queue").click();
  await page.waitForSelector('[data-thread="alerts:queue"]');
  same("and leads there", [await msgs(page, "alerts:queue"), await until(async () => (await read()).elsewhere.length, 0)], [["Helper Raised the limit.", "Helper It fired again overnight."], 0]);
  await page.close();

  // ---- on a phone ----
  const phone = await context({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const small = await open(phone);
  await small.waitForSelector(".mo-things li");
  const phoneKey = "talk:alerts:runner-disk";
  same("with a finger the control is always there, and big enough", [await opacity(small, phoneKey), await key(small, phoneKey).evaluate((el) => el.getBoundingClientRect().height >= 40)], ["1", true]);
  await key(small, phoneKey).tap();
  await small.waitForSelector('[data-thread="alerts:runner-disk"] textarea');
  same("nothing is wider than the screen", await small.evaluate(() => { const mo = document.querySelector(".mo");
    return [mo.scrollWidth <= mo.clientWidth, [...mo.querySelectorAll(".mo-panel *")].filter((e) => !e.closest(".mo-short") && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)]; }), [true, []]);
  await shot(small, "morning-talk-phone", '[data-thread="alerts:runner-disk"]');
  await phone.close();
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  sink.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
