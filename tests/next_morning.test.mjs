// Browser test: the next page's Morning page (static/next/morning.js), with a stand-in for the relay's inject webhook.
// Everything in the mornings is invented.
//   node tests/next_morning.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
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

// The writer and the browser both keep UTC here, so that "today" is one day to both.
const day = (back = 0) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const TODAY = day(), YESTERDAY = day(1), TOMORROW = day(-1);
const at = (date, h, m = 0) => `${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;
const HOSTILE = '<img src=x onerror="window.hit=1"><script>window.hit=1</script>';

function morning(date, more = {}) {
  const before = new Date(Date.parse(date + "T12:00Z") - 864e5).toISOString().slice(0, 10);
  const ok = (id, name) => ({ id, name, ok: true, checked: at(date, 8, 40) });
  return {
    date, generated: at(date, 8, 45),
    summary: "One alert is still going and a colleague is blocked on you. The afternoon is clear after two.",
    sources: [ok("calendar", "Calendar"), ok("email", "Email"), { id: "slack", name: "Slack", ok: false, note: "the sign-in expired" },
      ok("tickets", "Tickets"), ok("alerts", "Alerts")],
    needs: [
      { id: "disk", what: "Free up disk on the build runners", why: "The disk alert has been on since 3am, and at this rate the runners fill up at about 1pm.",
        due: "Before 1pm", urgent: true, source: "alerts", link: "https://example.com/alerts/1" },
      { id: "review", what: "Review the network change", why: "The staging move cannot start until it is approved, and it is booked for tomorrow.",
        due: "Today", source: "tickets", link: "doc:plans/network change.md" },
      { id: "quote", what: "Answer the storage quote", why: "The price holds until Thursday. They need the number of terabytes from you.",
        due: "Thursday", source: "email", link: "mailto:sales@example.com" },
      { id: "retro", what: "Pick one example for the 11:30 review", why: "You speak for five minutes and the notes have no example yet.",
        due: "11:30", source: "calendar", link: "doc:plans/not there.md" }],
    calendar: [
      { title: "Stand-up", start: at(date, 9, 30), end: at(date, 9, 45), prep: "Say that the runner disk is yours." },
      { title: "Platform planning", start: at(date, 10), end: at(date, 11), prep: "A date is wanted for the staging move." },
      { title: "Incident review", start: at(date, 11, 30), end: at(date, 12, 15), prep: "You speak for five minutes, third in line." },
      { title: "Lunch talk: tracing", start: at(date, 13), end: at(date, 14), optional: true },
      { title: "Office hours", start: at(date, 13, 15), end: at(date, 14, 30), optional: true }],
    alerts: { from: at(before, 9), to: at(date, 8, 43), items: [
      { id: "a1", name: "Build runner disk above 85%", severity: "critical", fired: [[at(date, 3, 5), null]], week: 1, note: "Rising about 1% an hour." },
      { id: "a2", name: "Queue delay above 5 minutes", severity: "warning", week: 11, note: "Clears by itself every time. The limit is probably too tight.",
        fired: [[at(before, 14, 10), at(before, 14, 32)], [at(before, 19), at(before, 19, 25)], [at(date, 2), at(date, 2, 20)], [at(date, 6, 40), at(date, 7, 5)]] },
      { id: "a3", name: "Certificate expires in 14 days", severity: "warning", fired: [[at(before, 16), at(before, 17, 45)]], note: "Renewed yesterday at 5:45pm." }] },
    waiting: [
      { from: "Bo Sample", where: "email", asks: "Is the 14th still right for the staging move?", since: at(before, 15, 20), link: "https://example.com/mail/4" },
      { from: "Ada Example", where: "email", asks: "Can you look at the network change today?", since: at(before, 9, 5) },
      { from: "Storage sales", where: "email", asks: "How many terabytes should the quote cover?", since: at(before, 18, 30) }],
    tickets: {
      changed: [{ id: "OPS-412", title: "Move staging to the new network", change: "Moved to review, and asks for you.", link: "https://example.com/t/412" },
        { id: "OPS-398", title: "Shorten the deploy", change: "Merged last night. Deploys went from 14 minutes to 9." }],
      stuck: [{ id: "OPS-377", title: "Move secrets to the new store", days: 9, why: "Waiting for access to be approved." }] },
    ...more,
  };
}

// The relay's inject webhook: keeps what it is sent, and refuses while `down`.
const relay = { got: [], down: false };
const sink = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => { if (!relay.down) relay.got.push(JSON.parse(raw).text); res.writeHead(relay.down ? 500 : 200).end("{}"); });
});
await new Promise((ok) => sink.listen(0, "127.0.0.1", ok));

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "nextmorning-")), base = `http://127.0.0.1:${port}/`;
const env = { ...process.env, TZ: "UTC", WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log",
  LISTEN_INJECT_URL: `http://127.0.0.1:${sink.address().port}/webhook/inject`, WRITER_ASSISTANT_NAME: "Helper" };
for (const name of ["WRITER_GUEST", "SCHOOL_MODE", "WRITER_FEATURES_ON", "WRITER_FEATURES_OFF", "WRITER_TOKEN"]) delete env[name];
const server = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], { cwd: REPO, stdio: "ignore", env });
const send = async (method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return r.ok ? r.json() : r.status; };
const put = async (m) => { const r = await send("PUT", "api/morning/" + m.date, m); if (!r.ok) throw new Error("the morning was refused: " + r); return r; };
const read = () => send("GET", "api/morning/latest");
const stored = async (p) => (await send("GET", "api/doc?path=" + encodeURIComponent(p)))?.content;
// Waits for a value, and answers with what there is in the end, so a failure shows it.
async function until(get, want, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (JSON.stringify(await get()) === JSON.stringify(want)) return want;
  return get();
}

let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await pause(250); }
  const NOTE = "# Note\n\nThe first line.\n", OTHER = "# Other\n\nOther text.\n";
  await send("PUT", "api/doc", { path: "Note.md", content: NOTE });
  await send("PUT", "api/doc", { path: "Other.md", content: OTHER });
  await send("PUT", "api/doc", { path: "plans/network change.md", content: "# The network change\n\nThe plan.\n" });
  browser = await chromium.launch({ executablePath: chromiumPath });
  const errors = [];
  async function context(options = {}) {
    const made = await browser.newContext({ timezoneId: "UTC", locale: "en-US", ...options });
    await made.addInitScript(() => { if (!localStorage.getItem("vwn.morning.showing")) localStorage.setItem("vwn.morning.showing", '["done","tomorrow"]'); });      // all in sight, unless a test says otherwise
    await made.clock.setFixedTime(new Date(at(TODAY, 8, 50)));
    // Stands in for a server that sends each need's number (`no`) on its row.
    await made.route(/\/api\/morning\/(latest|\d{4}-\d\d-\d\d)(\?|$)/, async (route) => {
      try {
        if (route.request().method() !== "GET") return await route.continue();
        const response = await route.fetch();
        if (!response.ok()) return await route.fulfill({ response });
        const body = await response.json();
        for (const row of [...body.morning.needs, ...body.carried, ...(body.three ?? [])]) row.no ??= body.numbers[row.id];
        await route.fulfill({ response, json: body });
      } catch { await route.abort().catch(() => {}); }      // the server is out of reach, or the page closed
    });
    return made;
  }
  async function open(made, url = "next", init) {
    const page = await made.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    const asked = [];
    page.on("request", (r) => asked.push(r.url()));
    if (init) await init(page);
    await page.goto(base + url, { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext);
    return Object.assign(page, { asked });
  }
  const wide = await context({ viewport: { width: 1600, height: 950 } });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };
  const address = (page) => page.evaluate(() => location.search);
  const onShow = (page) => page.locator("main > .mo").isVisible();
  const go = async (page, url) => { await page.goto(base + url, { waitUntil: "load" }); await page.waitForFunction(() => window.vesselNext); };
  const docOpen = (page, want) => page.waitForFunction((p) => window.vesselNext.documents.path === p, want, { timeout: 8000 })
    .then(() => want, () => page.evaluate(() => window.vesselNext.documents.path));
  const text = (page, selector) => page.locator(selector).allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, " ")));
  const whats = (page) => text(page, ".mo-things .mo-what");
  const badge = (page) => page.evaluate(() => { const c = document.querySelector("#morning-btn .mo-count"); return c.hidden ? "" : c.textContent; });
  const thing = (id) => `.mo-things li[data-id="${id}"]`;
  const act = (page, id, name) => page.click(`${thing(id)} [data-key="${name === "talk" ? "talk:needs" : name}:${id}"]`);
  const editorText = (page) => page.evaluate(() => window.vesselNext.documents.active.content);
  const row = (page, p) => page.click(`ui-tree-item[value="f:${p}"] ui-tree-item-label`);
  const toast = async (page) => { await page.waitForSelector("#toast:not([hidden])"); const t = await page.locator("#toast").innerText(); await page.evaluate(() => { document.querySelector("#toast").hidden = true; }); return t; };

  // ---- switched off: nothing of it is loaded or in the page ----
  let page = await open(wide, "next?morning");
  await pause(600);
  same("off, there is no button and no page", [await page.locator("#morning-btn").count(), await page.locator(".mo").count()], [0, 0]);
  same("nothing of it is asked for", page.asked.filter((u) => u.includes("morning") && !u.includes("next?morning")), []);
  await page.keyboard.press("Control+k");
  await page.locator("#palette input").fill("Morning");
  await pause(300);
  same("and the palette has no entry", await page.locator('#palette [data-slot="command-item"]:visible').count(), 0);
  await page.close();

  // ---- on, with nothing in it ----
  await send("POST", "api/features", { set: { morning: true } });
  page = await open(wide, "next?doc=Note.md");
  await page.waitForSelector("#morning-btn");
  same("Morning sits beside Today", await page.evaluate(() => { const a = document.querySelector("#today").getBoundingClientRect(), b = document.querySelector("#morning-btn").getBoundingClientRect();
    return [Math.abs(a.top - b.top) < 2, b.left > a.right]; }), [true, true]);
  same("and the workspace's name is not squeezed out", await page.evaluate(() => { const n = document.querySelector(".ws-name"); return n.scrollWidth <= n.clientWidth; }), true);
  await docOpen(page, "Note.md");
  await page.click("#morning-btn");
  await page.waitForSelector(".mo-say:has-text('fills it in')");
  same("with no morning, a sentence says what this is", await page.locator(".mo-page").innerText(),
    "Morning\n\nA page of what needs you today, from your calendar, messages, tickets and alerts. Helper fills it in, and has not put anything here yet.");
  same("it is at ?morning", await address(page), "?morning");
  same("the list, the top bar and the side pane stay", [await page.locator("#tree").isVisible(), await page.locator(".top").isVisible(), await page.locator("#side").isVisible()], [true, true, true]);

  // ---- yesterday's, then today's, without a reload ----
  await put(morning(YESTERDAY));
  await page.waitForSelector(".mo-stale");
  same("an old page says today is not filled in", (await page.locator(".mo-stale").innerText()).replace(/This is \w+'s/, "This is that day's"),
    "Today has not been filled in yet. This is that day's page.");
  same("and shows the last one, with its count on the button", [await whats(page).then((w) => w.length), await badge(page)], [4, "4"]);
  await put(morning(TODAY));
  await page.waitForSelector(".mo-stale", { state: "detached" });
  same("today's arrives by itself", await page.locator(".mo h1").innerText(), new Date(TODAY + "T12:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }));
  same("the page holds what was drawn and no stray text", await page.evaluate(() => [...document.querySelector(".mo-page").childNodes].filter((n) => n.nodeType !== 1).map((n) => n.textContent)), []);
  same("the things are ranked as they were sent", [await text(page, ".mo-things .mo-rank"), (await whats(page))[0]], [["1", "2", "3", "4"], "Free up disk on the build runners"]);
  same("a source that was not read is said to be", [await text(page, ".mo-sources .mo-failed"), await text(page, ".mo-waiting .mo-missing")],
    [["Slack not checked: the sign-in expired"], ["Slack is missing from this list: the sign-in expired."]]);
  same("who has waited longest is first", await text(page, ".mo-waiting .mo-head b"), ["Ada Example", "Bo Sample", "Storage sales"]);
  same("the day has its meetings, and the gap after them", [await page.locator(".mo-meet").count(), await text(page, ".mo-today h2 small")], [5, ["5 meetings, longest gap 2 h 30 min"]]);
  same("meetings that overlap stand side by side", await page.locator(".mo-meet.mo-maybe").evaluateAll((all) => { const [a, b] = all.map((e) => e.getBoundingClientRect()); return a.right <= b.left + 1; }), true);
  same("alerts still going on are apart from the cleared ones", [await text(page, ".mo-alerts h3"), await text(page, ".mo-alerts h2 small"), await page.locator(".mo-track i").count()],
    [["Still going on", "Fired and cleared"], ["1 going on, 2 cleared"], 6]);
  same("tickets changed and stuck", [await page.locator(".mo-tickets .mo-rows li").count(), await text(page, ".mo-tickets .mo-warning-text")], [3, ["9 days"]]);
  same("links go out in a new tab, and documents open here", await page.evaluate(() => [...document.querySelectorAll(".mo-things .mo-what a")].map((a) => [a.getAttribute("href"), a.target])),
    [["https://example.com/alerts/1", "_blank"], ["?doc=plans%2Fnetwork%20change.md", ""], ["mailto:sales@example.com", "_blank"], ["?doc=plans%2Fnot%20there.md", ""]]);
  const columns = (p) => p.evaluate(() => [".mo-three", ".mo-today"].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
  const [needsAt, todayAt] = await columns(page);
  same("with room, the calendar is beside what needs you", [todayAt[0] > needsAt[0], todayAt[1] === needsAt[1]], [true, true]);
  await shot(page, "morning-wide-light");

  // ---- waiting on others ----
  same("with nobody else's things there is no word of them", await page.locator(".mo-handed").count(), 0);
  await put(morning(TODAY, { handed: [{ id: "form", who: "Cy Sample", what: "The signed form.", since: at(YESTERDAY, 9), expected: "Thursday", link: "https://example.com/form" },
    { who: "Di Example", what: "A date for the move.", since: at(YESTERDAY, 8) }] }));
  await page.waitForSelector(".mo-handed");
  same("who has what, since when, and when it is expected", await text(page, ".mo-handed .mo-rows li"), ["Di Example 1 d 0 h A date for the move. Talk", "Cy Sample 23 h The signed form. (expected Thursday) Talk"]);
  await page.click('[data-key="talk:handed:form"]');
  same("with the same way to talk", await page.locator('.mo-handed [data-key="draft:handed:form"]').count(), 1);
  await page.click('[data-key="close:handed:form"]');
  await put(morning(TODAY));
  await page.waitForSelector(".mo-handed", { state: "detached" });

  // ---- the owner's open pull requests ----
  const pulls = await open(wide, "next?morning");
  await pulls.waitForSelector(".mo-things li");
  same("with no pull requests there is no word of them", await pulls.locator(".mo-prs").count(), 0);
  const pull = (number, repo = "example/widgets") => ({ repo, number, link: `https://example.com/${repo}/pull/${number}` });
  const pr = (id, group, title, more = {}) => ({ id, group, title, status: "Nobody has looked yet", next: "Ask for a look", ...(more.prs ? {} : pull(1)), ...more });
  const prs = [
    pr("d1", "draft", "Try a smaller image", { status: "Unfinished", next: "Measure the build again", ...pull(31), since: at(YESTERDAY, 9) }),
    pr("r2", "review", "Retry the upload when it drops", { status: "Waiting 1 day", next: "Nudge Bo on Thursday", who: "Bo Sample", ...pull(27), since: at(YESTERDAY, 8) }),
    pr("m1", "ready", "Pin the runner image", { status: "Approved, checks pass", next: "Merge it", who: "You", ...pull(19), since: at(YESTERDAY, 10), need: "retro" }),
    pr("c2", "comments", "Raise the queue limit", { status: "1 comment this morning", next: "Say why it is 500", who: "You", ...pull(22), since: at(TODAY, 7, 45) }),
    pr("c1", "comments", "Move staging to the new network", { status: "2 comments since yesterday", next: "Answer them, then ask again", who: "You",
      since: at(YESTERDAY, 9), need: "review", prs: [pull(14), pull(3, "example/levers")] }),
    pr("c3", "comments", "Tidy the alert names", { ...pull(8) }),
    pr("r1", "review", "Read the config once", { ...pull(9), since: at(YESTERDAY, 2), need: "quote" }),
    pr("d2", "draft", "Sketch of the new dashboard", { ...pull(33) })];
  await put(morning(TODAY, { prs }));
  await pulls.waitForSelector(".mo-prs");
  const prRow = (id) => `.mo-prs li[data-row="prs:${id}"]`;
  const inGroups = () => pulls.$$eval(".mo-prs h3", (all) => all.map((h) => [h.textContent, [...(h.nextElementSibling?.matches("ul") ? h.nextElementSibling.children : [])].map((li) => li.dataset.row.slice(4))]));
  same("directly under the needs", await pulls.evaluate(() => document.querySelector(".mo-needs").nextElementSibling.classList.contains("mo-prs")), true);
  same("in their groups, the oldest first, those with no time last, and the drafts folded", await inGroups(),
    [["Comments to address", ["c1", "c2", "c3"]], ["Ready to merge", ["m1"]], ["Waiting on review", ["r1", "r2"]], ["Drafts 2", []]]);
  same("a row says what it is, where, how it stands, what is next and whose move it is", (await text(pulls, prRow("c2")))[0],
    "Raise the queue limit 1 h example/widgets#22 1 comment this morning Next: Say why it is 500 Whose move: You Talk");
  same("each pull request is its own link, in a new tab", await pulls.$$eval(`${prRow("c1")} a`, (all) => all.map((a) => [a.textContent, a.getAttribute("href"), a.target])),
    [["example/widgets#14", "https://example.com/example/widgets/pull/14", "_blank"], ["example/levers#3", "https://example.com/example/levers/pull/3", "_blank"]]);

  // ---- the drafts ----
  const fold = '[data-key="fold:drafts"]';
  await pulls.focus(fold);
  await pulls.keyboard.press("Enter");
  await pulls.waitForSelector(prRow("d1"));
  same("the drafts open from the keyboard, which keeps the focus", [(await inGroups())[3], await pulls.getAttribute(fold, "aria-expanded"),
    await pulls.evaluate(() => document.activeElement.dataset.key)], [["Drafts 2", ["d1", "d2"]], "true", "fold:drafts"]);
  await pulls.reload({ waitUntil: "load" });
  await pulls.waitForSelector(prRow("d1"));
  await pulls.click(fold);
  await pulls.waitForSelector(prRow("d1"), { state: "detached" });
  await pulls.reload({ waitUntil: "load" });
  await pulls.waitForSelector(".mo-prs");
  same("the browser remembers them open and folded", [await pulls.locator(prRow("d1")).count(), await pulls.getAttribute(fold, "aria-expanded")], [0, "false"]);
  await send("POST", "api/morning/reply", { part: "prs", id: "d2", text: "Want me to finish it?" });
  await pulls.waitForSelector(`${fold}:has-text('1 new')`);
  await pulls.click(fold);
  await pulls.click(`${prRow("d2")} [data-key="count:prs:d2"]`);
  await pulls.click(fold);
  await pulls.waitForSelector(prRow("d1"), { state: "detached" });
  same("a draft with its conversation open stays in sight", [await pulls.locator(prRow("d2")).count(), await pulls.locator(".mo-orphan").count()], [1, 0]);
  await pulls.click(`${prRow("d2")} [data-key="close:prs:d2"]`);

  // ---- talking about one ----
  const got = relay.got.length;
  await pulls.click('[data-key="talk:prs:m1"]');
  await pulls.keyboard.type("merge it after lunch");
  await pulls.keyboard.press("Enter");
  await pulls.waitForSelector(`${prRow("m1")} .mo-msg`);
  same("a row can be talked about", [await text(pulls, `${prRow("m1")} .mo-msg`), await until(() => relay.got.length, got + 1)], [["You merge it after lunch"], got + 1]);
  await pulls.click('[data-key="close:prs:m1"]');

  // ---- one of today's three, from the row ----
  const pickOn = (id) => `${prRow(id)} [data-key="pr-pick:${id}"]`;
  const marked = (id) => text(pulls, `${prRow(id)} .mo-meta b`);
  same("only a row that names a need can make it one of the three",
    await pulls.$$eval(".mo-prs li", (all) => all.filter((li) => li.querySelector('[data-key^="pr-pick:"]')).map((li) => li.dataset.row.slice(4))), ["c1", "m1", "r1"]);
  await pulls.click(pickOn("c1"));
  await pulls.waitForSelector(`.mo-three li[data-row="needs:review"]`);
  same("picked from the row, it is the need that is one of them, and both say so",
    [await text(pulls, ".mo-chosen .mo-what"), await marked("c1"), await pulls.locator(pickOn("c1")).count(), (await read()).three.map((n) => n.id)],
    [["2Review the network change"], ["Whose move:", "Next:", "One of today's three"].slice(2), 0, ["review"]]);
  await pulls.click('.mo-three [data-key="done:review"]');
  await pulls.waitForSelector(`${prRow("c1")}.mo-is-done`);
  same("done there, the row is still listed and marked done", [await marked("c1"), await text(pulls, `${prRow("c1")} .mo-handled`), await pulls.locator(pickOn("c1")).count()],
    [["One of today's three"], ["Done"], 0]);
  await pulls.click('.mo-three [data-key="done:review"]');      // undone
  await pulls.waitForSelector(`${prRow("c1")}:not(.mo-is-done)`);
  await pulls.click('.mo-three [data-key="back:review"]');
  await pulls.waitForSelector(pickOn("c1"));
  same("back in the list, the row offers it again", [await marked("c1"), await pulls.locator(`.mo-three li[data-row="needs:review"]`).count()], [[], 0]);
  await act(pulls, "review", "done");
  await pulls.waitForSelector(`${prRow("c1")}.mo-is-done`);
  same("done in the list, the row says so too", [await marked("c1"), await text(pulls, `${prRow("c1")} .mo-handled`), await pulls.locator(pickOn("c1")).count()], [[], ["Done"], 0]);
  await act(pulls, "review", "done");
  await pulls.waitForSelector(pickOn("c1"));
  await act(pulls, "quote", "tomorrow");
  await pulls.waitForSelector(`${thing("quote")}.mo-off`);
  same("a need put off is said to be, on the row too", [await marked("r1"), await pulls.locator(pickOn("r1")).count()], [["Tomorrow"], 0]);
  await act(pulls, "quote", "tomorrow");
  await pulls.waitForSelector(pickOn("r1"));
  await pulls.click('[data-key="earlier"]');
  await pulls.waitForSelector(".mo-things button[disabled]");
  await pulls.click('[data-key="later"]');
  await pulls.waitForSelector(pickOn("r1"));
  await shot(pulls, "morning-prs");

  // ---- private ones ----
  const hush = morning(TODAY, { prs: [pr("open", "review", "An open change", { need: "SECRET-need" }), pr("SECRET-pr", "comments", "SECRET change", { private: true, ...pull(5, "SECRET/repo") }),
    pr("SECRET-d", "draft", "SECRET draft", { private: true })] });
  hush.needs.push({ id: "SECRET-need", what: "SECRET need", why: "SECRET why", source: "email", private: true });
  fs.rmSync(`${root}/state/mornings/${TODAY}.json`);
  await put(hush);
  await pulls.waitForSelector(prRow("open"));
  same("shown, a private need can be picked from its row", await pulls.locator(pickOn("open")).count(), 1);
  await pulls.click('.mo [data-key="private"]');
  await pulls.waitForSelector(".mo-hidden");
  await pulls.waitForSelector(prRow("open"));
  same("hidden, the private rows go and are counted, and no row gives the need away", [await text(pulls, ".mo-hidden"), await inGroups(), await pulls.locator(pickOn("open")).count(),
    await pulls.evaluate(() => document.documentElement.outerHTML.includes("SECRET"))], [["3 private hidden"], [["Waiting on review", ["open"]]], 0, false]);
  await pulls.click('.mo [data-key="private"]');
  await pulls.waitForSelector(prRow("SECRET-pr"));
  await pulls.close();

  // ---- on a phone ----
  await put(morning(TODAY, { prs: [...prs, pr("long", "comments", "a".repeat(120), { who: "b".repeat(80), prs: [pull(1, "example/" + "c".repeat(90)), pull(2, "example/" + "d".repeat(60))] })] }));
  const hand = await context({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const small = await open(hand, "next?morning");
  await small.waitForSelector(".mo-prs");
  await small.click(fold);
  await small.waitForSelector(prRow("d1"));
  same("on a phone they are under the needs, above the calendar", await small.evaluate(() => [".mo-needs", ".mo-prs", ".mo-today"]
    .map((s) => document.querySelector(s).getBoundingClientRect().top).every((top, i, all) => !i || top > all[i - 1])), true);
  same("and nothing of them is wider than the screen", await small.evaluate(() => { const mo = document.querySelector(".mo"); return [mo.scrollWidth <= mo.clientWidth,
    [...mo.querySelectorAll(".mo-prs, .mo-prs *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)]; }), [true, []]);
  await hand.close();
  await put(morning(TODAY));
  relay.got.length = 0;      // what follows counts what it is sent

  // ---- the links at the top ----
  const strip = () => page.$$eval(".mo-links a", (all) => all.map((a) => [a.textContent, a.getAttribute("href"), a.target]));
  same("with no links there is only a way to add one", await text(page, ".mo-links > *"), ["Add link"]);
  const fill = async (name, address) => { await page.locator("#name input").nth(0).fill(name); await page.locator("#name input").nth(1).fill(address); await page.keyboard.press("Enter"); };
  await page.click('[data-key="link-add"]');
  await page.locator("#name input").nth(1).waitFor();
  await fill("The app", "//example.com");
  await page.waitForSelector("#name .hint:has-text('Not saved')");
  same("an address that is refused is asked for again, with what was written", await page.locator("#name input").evaluateAll((all) => all.map((i) => i.value)), ["The app", "//example.com"]);
  await page.locator("#name input").nth(1).waitFor();
  await fill("The app", "/some-app/start");
  await page.waitForSelector(".mo-links a");
  await send("POST", "api/morning/link", { name: "The plan", link: "doc:plans/network change.md" });
  same("a path here opens in a new tab, and a document in the writer", await until(strip, [["The app", "/some-app/start", "_blank"], ["The plan", "?doc=plans%2Fnetwork%20change.md", ""]]),
    [["The app", "/some-app/start", "_blank"], ["The plan", "?doc=plans%2Fnetwork%20change.md", ""]]);
  await shot(page, "morning-links");
  await page.click('[data-key="link-edit"]');
  await page.click('[data-key^="link-change:"]');
  await page.locator("#name input").nth(1).waitFor();
  await fill("The other app", "/other");
  await until(async () => (await strip())[0][0], "The other app");
  await page.locator('[data-key^="link-remove:"]').nth(1).click();
  same("they can be changed and removed", await until(strip, [["The other app", "/other", "_blank"]]), [["The other app", "/other", "_blank"]]);
  await page.click('[data-key="link-edit"]');

  // ---- done and tomorrow ----
  const second = await open(wide, "next?morning");
  await second.waitForSelector(".mo-things li");
  await act(page, "disk", "done");
  await page.waitForSelector(`${thing("disk")}.mo-done`);
  same("done is struck through and no longer counted", [await badge(page), await page.locator(`${thing("disk")} .mo-why`).isVisible(), await text(page, ".mo-needs h2 small")], ["3", false, ["3 left"]]);
  same("a second tab sees it without a reload", [await until(() => second.locator(`${thing("disk")}.mo-done`).count(), 1), await until(() => badge(second), "3")], [1, "3"]);
  await act(page, "quote", "tomorrow");
  await page.waitForSelector(`${thing("quote")}.mo-off`);
  const lastOne = () => page.evaluate(() => { const li = document.querySelector(".mo-things").lastElementChild; return [li.dataset.id, li.querySelector(".mo-meta b")?.textContent, li.querySelector(".mo-rank").textContent]; });
  same("put off, it is last, says Tomorrow and has no number", [await badge(page), await lastOne()], ["2", ["quote", "Tomorrow", ""]]);
  same("the others keep theirs", await text(page, ".mo-things .mo-rank"), ["1", "2", "4", ""]);
  await shot(page, "morning-put-off");
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  same("both are kept after a reload", [await page.locator(`${thing("disk")}.mo-done`).count(), await page.locator(`${thing("quote")}.mo-off`).count(), await badge(page)], [1, 1, "2"]);
  // what is out of the list can be left out of sight
  const inList = () => page.$$eval(".mo-things li", (els) => els.map((e) => e.dataset.id)), filters = () => text(page, ".mo-filter button");
  const everything = await inList();
  same("each kind has its button, with how many", await filters(), ["Done 1", "Tomorrow 1"]);
  await page.click('[data-key="filter:done"]');
  await page.click('[data-key="filter:tomorrow"]');
  same("unpressed, only what is open is listed, and the buttons stay", [await inList(), await filters()], [everything.filter((id) => !["disk", "quote"].includes(id)), ["Done 1", "Tomorrow 1"]]);
  await shot(page, "morning-filtered");
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  same("it is remembered", (await inList()).length, everything.length - 2);
  await page.click('[data-key="filter:done"]');
  await page.click('[data-key="filter:tomorrow"]');
  same("pressed, they are all back", await inList(), everything);
  await act(page, "quote", "tomorrow");
  await page.waitForSelector(`${thing("quote")}:not(.mo-off)`);
  same("brought back, it has its place and its number", [await badge(page), await text(page, ".mo-things .mo-rank"), (await whats(page))[2]], ["3", ["1", "2", "3", "4"], "Answer the storage quote"]);
  await act(page, "disk", "done");
  await page.waitForSelector(`${thing("disk")}:not(.mo-done)`);
  same("done can be undone", (await read()).marks, {});

  // ---- a note and its answer ----
  await act(page, "review", "talk");
  await page.keyboard.type("tell them the 14th is fine");
  await put(morning(TODAY, { summary: "Read again at nine." }));      // the page is drawn anew under the typing
  await page.waitForSelector(".mo-top p:has-text('nine')");
  await page.keyboard.type(", and thanks");
  same("what is being typed survives a redraw", [await page.locator(".mo-composer textarea").inputValue(), await page.evaluate(() => document.activeElement.tagName)], ["tell them the 14th is fine, and thanks", "TEXTAREA"]);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".mo-msg");
  same("the message shows under the thing, the box emptied for the next", [await text(page, `${thing("review")} .mo-msg`), await page.locator(`${thing("review")} textarea`).inputValue()],
    [["You tell them the 14th is fine, and thanks"], ""]);
  same("and reached the assistant", await until(() => relay.got.length, 1), 1);
  const note = (await read()).talk.needs.review.messages[0];
  await send("POST", "api/morning/reply", { date: TODAY, id: "review", note: note.id, text: "Told them." });
  await page.waitForSelector(".mo-by-assistant");
  await act(second, "review", "talk");
  same("its answer arrives by itself, in the other tab too", [await text(page, `${thing("review")} .mo-by-assistant`), await until(() => text(second, ".mo-by-assistant"), ["Helper Told them."])], [["Helper Told them."], ["Helper Told them."]]);
  relay.down = true;
  await act(page, "quote", "talk");
  await page.keyboard.type("ask for twenty");
  await page.click(`${thing("quote")} [data-key="send:needs:quote"]`);
  await page.waitForSelector(".mo-undelivered");
  same("a message that was not delivered says so", await text(page, ".mo-undelivered"), ["Not delivered to Helper. It will be found when this morning is next read."]);
  relay.down = false;
  await second.close();

  // ---- hostile text is text ----
  const bad = morning(TODAY, { summary: HOSTILE });
  bad.needs.push({ id: "evil", what: HOSTILE, why: HOSTILE, due: HOSTILE, source: "email" });
  bad.sources[2].note = HOSTILE; bad.calendar[0].title = HOSTILE; bad.waiting[0].asks = HOSTILE; bad.alerts.items[0].name = HOSTILE; bad.tickets.stuck[0].why = HOSTILE;
  await put(bad);
  await page.waitForSelector(thing("evil"));
  same("hostile text is shown as text", [(await page.locator(`${thing("evil")} .mo-what`).innerText()), await page.locator(".mo img, .mo script").count(), await page.evaluate(() => window.hit ?? null)], [HOSTILE, 0, null]);
  // the server refuses such a link; the page does not follow one either
  const file = `${root}/state/mornings/${TODAY}.json`, record = JSON.parse(fs.readFileSync(file));
  record.morning.needs[0].link = "javascript:window.hit=2"; record.morning.needs[1].link = "data:text/html,x";
  fs.writeFileSync(file, JSON.stringify(record));
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(thing("evil"));
  same("a link of another kind is plain text", await page.locator(`${thing("disk")} .mo-what a, ${thing("review")} .mo-what a`).count(), 0);
  await put(morning(TODAY));

  // ---- the document underneath ----
  await go(page, "next?doc=Note.md");
  await docOpen(page, "Note.md");
  if (await page.locator("#preview").isVisible()) await page.click("#preview-toggle button");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("Typed and left.");
  await page.click("#morning-btn");      // at once, before the save that waits for a pause
  await page.waitForSelector(".mo-things li");
  same("the page covers the document, which is saved as it is", await until(() => stored("Note.md"), NOTE + "Typed and left."), NOTE + "Typed and left.");
  await page.keyboard.type("unseen");
  await page.keyboard.press("Tab");
  await page.keyboard.type("unseen");
  await page.keyboard.press("Control+Shift+P");
  same("nothing is typed into what is covered", [await editorText(page), await page.evaluate(() => !!document.activeElement.closest("#editor"))], [NOTE + "Typed and left.", false]);
  same("nothing from elsewhere is put in it either", await page.evaluate(() => window.vesselWriter.insertBlock("unseen")), false);
  same("its row is not the current one, and the title is the morning's", [await page.locator("ui-tree-item[data-current], ui-tree-item-label[data-current]").count(), (await page.title()).startsWith("Morning, ")], [0, true]);
  await page.goBack();
  await page.waitForSelector("main > .mo", { state: "hidden" });
  same("Back returns to the document", [await address(page), await editorText(page)], ["?doc=Note.md", NOTE + "Typed and left."]);
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" And on.");
  same("which takes typing again", await until(() => stored("Note.md"), NOTE + "Typed and left. And on."), NOTE + "Typed and left. And on.");
  await page.goForward();
  await page.waitForSelector("main > .mo", { state: "visible" });
  same("and Forward to the morning", await address(page), "?morning");

  // the server cannot be reached: the text stays, through the morning and to another document only once it is stored
  await page.click("#morning-btn");
  same("the button leaves it too", [await onShow(page), await address(page)], [false, "?doc=Note.md"]);
  const refused = (route) => (route.request().method() === "GET" ? route.continue() : route.abort());
  await page.route(/api\/(doc|yupdate)(\?|$)/, refused);
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Held.");
  await page.click("#morning-btn");
  await page.waitForSelector("main > .mo", { state: "visible" });
  await row(page, "Other.md");
  await pause(1500);
  const whole = NOTE + "Typed and left. And on. Held.";
  same("a document that cannot be saved stays open, as in any switch", [await onShow(page), await editorText(page)], [false, whole]);
  await page.unroute(/api\/(doc|yupdate)(\?|$)/, refused);
  same("and is stored once it can be", await until(() => stored("Note.md"), whole, 40000), whole);

  // opening another document from the morning, and back to it
  await page.click("#morning-btn");
  await page.waitForSelector("main > .mo", { state: "visible" });
  await row(page, "Other.md");
  same("opening a document leaves the morning", [await docOpen(page, "Other.md"), await onShow(page), await address(page)], ["Other.md", false, "?doc=Other.md"]);
  await page.goBack();
  await page.waitForSelector("main > .mo", { state: "visible" });
  same("and Back returns to it", await address(page), "?morning");
  await row(page, "Other.md");
  same("choosing the document underneath leaves it too", [await docOpen(page, "Other.md"), await onShow(page)], ["Other.md", false]);
  same("no document was changed by any of it", [await stored("Note.md"), await stored("Other.md")], [whole, OTHER]);

  // a document changed underneath does not take the page away
  await page.click("#morning-btn");
  await send("POST", "api/move", { old: "Other.md", new: "Renamed.md", kind: "document" });
  await page.waitForFunction(() => window.vesselNext.documents.active?.path === "Renamed.md" && window.vesselNext.documents.path);
  await pause(500);
  same("renamed underneath, the morning stays", [await onShow(page), await address(page), await page.evaluate(() => document.querySelector("#work").inert)], [true, "?morning", true]);

  // ---- a thing that links to a document ----
  await page.click(`${thing("retro")} .mo-what a`);
  same("a link to a document that is not there says so", [await toast(page), await onShow(page)], ["There is no document called “plans/not there.md” here.", true]);
  await page.click(`${thing("review")} .mo-what a`);
  same("a link to one opens it here", [await docOpen(page, "plans/network change.md"), await onShow(page)], ["plans/network change.md", false]);
  await page.goBack();
  await page.waitForSelector("main > .mo", { state: "visible" });

  // ---- days, addresses, the palette ----
  await page.click('[data-key="earlier"]');
  await page.waitForSelector(`.mo-things button[disabled]`);
  const ticks = '.mo-things .mo-acts button:not([data-key^="talk:"])';
  same("an earlier morning has its own address, cannot be ticked, and can be talked about",
    [await address(page), await page.locator(`${ticks}:not([disabled])`).count(), await page.locator('.mo-acts [data-key^="talk:"]:disabled').count(), await page.locator(".mo-stale").count()],
    [`?morning=${YESTERDAY}`, 0, 0, 0]);
  await page.click('[data-key="later"]');
  await page.waitForSelector(`${ticks}:not([disabled])`);
  same("and Later goes back to the latest", await address(page), "?morning");
  await page.goto(base + `next?morning=${YESTERDAY}`, { waitUntil: "load" });
  await page.waitForSelector(`.mo-things button[disabled]`);
  same("a day is reachable by its address", [await address(page), await page.locator(".mo h1").innerText()],
    [`?morning=${YESTERDAY}`, new Date(YESTERDAY + "T12:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })]);
  await page.goto(base + "next?morning=2001-01-01", { waitUntil: "load" });
  await page.waitForSelector(".mo-say:has-text('no morning')");
  same("a day with none says so", await page.locator(".mo-say").innerText(), "There is no morning for that day. Show the latest");
  await page.click('[data-key="latest"]');
  await page.waitForSelector(".mo-things li");
  await go(page, "next?doc=Note.md");
  await docOpen(page, "Note.md");
  await page.keyboard.press("Control+k");
  await page.locator("#palette input").fill("Morning");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".mo-things li");
  same("the palette has it", [await onShow(page), await address(page)], [true, "?morning"]);

  // ---- put off, it is back the next day ----
  await act(page, "quote", "tomorrow");
  await page.waitForSelector(`${thing("quote")}.mo-off`);
  const next = morning(TOMORROW);
  next.needs = next.needs.slice(0, 1);
  await put(next);
  await page.waitForSelector(`${thing("quote")}:not(.mo-off)`);
  same("a thing put off is on the next morning, listed or not", await whats(page), ["Free up disk on the build runners", "Answer the storage quote"]);
  fs.rmSync(`${root}/state/mornings/${TOMORROW}.json`);

  // ---- theme and typeface ----
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  const look = () => page.evaluate(() => [getComputedStyle(document.querySelector(".mo")).backgroundColor, getComputedStyle(document.querySelector(".mo-what")).fontFamily.split(",")[0]]);
  const light = await look();
  await page.evaluate(() => { localStorage.setItem("vw_theme", "dark"); localStorage.setItem("vw_font", "mono"); });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  const changed = await look();
  same("it follows the theme and the typeface", [changed[0] !== light[0], changed[1] !== light[1], changed[1]], [true, true, "ui-monospace"]);
  await page.evaluate(() => localStorage.removeItem("vw_font"));
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  await act(page, "disk", "done");
  await page.waitForSelector(`${thing("disk")}.mo-done`);
  await shot(page, "morning-wide-dark");

  // ---- the list in a window of its own ----
  await page.evaluate(() => localStorage.setItem("vw_theme", "light"));
  await go(page, "next?doc=Note.md");
  await docOpen(page, "Note.md");
  const [list] = await Promise.all([wide.waitForEvent("page"), page.evaluate(() => window.vesselNext.parts.open("documents"))]);
  list.on("pageerror", (e) => errors.push(e.message));
  await list.waitForSelector("#morning-btn");
  await list.click("#morning-btn");
  await page.waitForSelector("main > .mo", { state: "visible" });
  same("from the list's window, the morning shows in the writer's", [await onShow(page), await list.locator(".mo").count()], [true, 0]);
  await list.close();
  await page.close();

  // ---- hiding what is private ----
  // Every private thing says SECRET and nothing else does, so any trace of one, anywhere in the page, can be found.
  const secret = morning(TODAY);
  secret.needs = [{ id: "open", what: "An open thing", why: "Anyone may see it.", source: "tickets" },
    { id: "SECRET-need", what: "SECRET need", why: "SECRET why", due: "SECRET due", source: "email", link: "https://example.com/SECRET", private: true }];
  secret.calendar.push({ title: "SECRET appointment", start: at(TODAY, 15, 30), end: at(TODAY, 16, 30), prep: "SECRET prep", private: true });
  secret.alerts.items.push({ id: "SECRET-a", name: "SECRET alert", severity: "warning", note: "SECRET note", fired: [[at(TODAY, 4), null]], private: true });
  secret.waiting.push({ from: "SECRET person", where: "email", asks: "SECRET question", since: at(YESTERDAY, 8), private: true });
  secret.tickets.changed.push({ id: "SECRET-1", title: "SECRET change", change: "SECRET", private: true });
  secret.tickets.stuck.push({ id: "SECRET-2", title: "SECRET stuck", why: "SECRET", days: 3, private: true });
  fs.rmSync(`${root}/state/mornings/${TODAY}.json`);
  await put(secret);
  // From before the page's first element, whether a private word was ever in it.
  const watch = (p) => p.addInitScript(() => {
    window.sawSecret = false;
    new MutationObserver(() => { if (document.documentElement?.outerHTML.includes("SECRET")) window.sawSecret = true; })
      .observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const sent = [];
  const listen = (p) => p.on("response", async (r) => { if (/api\/morning(\/|\?|$)/.test(r.url())) sent.push(await r.text().catch(() => "")); });
  const trace = (p) => p.evaluate(() => document.documentElement.outerHTML.includes("SECRET") || document.title.includes("SECRET")
    || [...document.querySelectorAll("textarea, input")].some((f) => f.value.includes("SECRET")));
  const hideButton = (p) => p.locator('.mo [data-key="private"]');
  const pressed = async (p) => [await hideButton(p).innerText(), await hideButton(p).getAttribute("aria-pressed")];

  page = await open(wide, "next?morning", watch);
  await page.waitForSelector(".mo-things li");
  same("shown, the private things are on the page, and the watch sees them", [await trace(page), await page.evaluate(() => window.sawSecret), await pressed(page), await badge(page)],
    [true, true, ["Hide private", "false"], "2"]);
  const freeBefore = [await text(page, ".mo-today h2 small"), await text(page, ".mo-free")];
  const other = await open(wide, "next?morning");
  await other.waitForSelector(".mo-things li");
  // a message half written on a private thing, in the other tab
  await act(other, "SECRET-need", "talk");
  await other.keyboard.type("SECRET draft");

  listen(page); listen(other);
  await hideButton(page).click();
  await page.waitForSelector(".mo-hidden");
  same("hidden, no trace of them is in the page", [await trace(page), await page.locator(".mo-things li").count(), await badge(page)], [false, 1, "1"]);
  same("only how many, beside the button, which is pressed and keeps the focus", [await text(page, ".mo-hidden"), await pressed(page), await page.evaluate(() => document.activeElement.dataset.key)],
    [["6 private hidden"], ["Show private", "true"], "private"]);
  same("the private meeting keeps its time, and the gaps stay true",
    [await text(page, ".mo-meet.mo-private"), [await text(page, ".mo-today h2 small"), await text(page, ".mo-free")]], [["Private 3:30 PM"], freeBefore]);
  await other.waitForSelector(".mo-hidden");
  same("another tab follows at once, the half written note with it", [await trace(other), await other.locator(".mo-composer").count()], [false, 0]);
  await pause(500);
  same("and what the pages were sent has none of them", [sent.length > 2, sent.filter((body) => body.includes("SECRET"))], [true, []]);

  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".mo-things li");
  await pause(400);
  same("it is kept after a reload, and nothing private was there even before the first paint",
    [await trace(page), await page.evaluate(() => window.sawSecret), await pressed(page)], [false, false, ["Show private", "true"]]);
  const elsewhere = await context({ viewport: { width: 390, height: 844 } });
  const away = await open(elsewhere, "next?morning", watch);
  await away.waitForSelector(".mo-things li");
  await pause(400);
  same("and another device opens with it hidden", [await trace(away), await away.evaluate(() => window.sawSecret)], [false, false]);
  await elsewhere.close();

  await hideButton(page).click();
  await page.waitForSelector(".mo-what:has-text('SECRET need')");
  await other.waitForSelector(".mo-what:has-text('SECRET need')");
  same("Show private brings them back, in both", [await page.locator(".mo-things li").count(), await badge(page), await page.locator(".mo-hidden").count()], [2, "2", 0]);
  same("and the note that was being written", await other.locator(".mo-composer textarea").inputValue(), "SECRET draft");

  await page.keyboard.press("Control+Alt+p");
  await page.waitForSelector(".mo-hidden");
  same("Ctrl Alt P hides", await trace(page), false);
  await page.keyboard.press("Control+k");
  await page.locator("#palette input").fill("private");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".mo-what:has-text('SECRET need')");
  same("the palette has it too, and the shortcuts list the key", await page.locator("#keys dt", { hasText: "private" }).count(), 1);
  await other.close();

  // only private things: it is not said that there is nothing
  secret.needs = secret.needs.slice(1);
  fs.rmSync(`${root}/state/mornings/${TODAY}.json`);
  await put(secret);
  await page.waitForSelector(thing("open"), { state: "detached" });
  await hideButton(page).click();
  await page.waitForSelector(".mo-hidden");
  same("with only private things to do, the list is not said to be empty", [await text(page, ".mo-needs h2"), await page.locator(".mo-needs .mo-quiet").count()], [["Needs you"], 0]);
  await hideButton(page).click();
  await page.waitForSelector(".mo-things li");

  // the word does not reach the server: nothing is left on the screen
  const lost = (route) => route.abort();
  await page.route("**/api/morning/private", lost);
  await hideButton(page).click();
  await page.waitForSelector(".mo-say:has-text('could not be hidden')");
  await toast(page);
  await put(secret);      // and a new word of the morning does not bring them back
  await pause(600);
  same("when hiding fails, the page is left blank", [await trace(page), await page.locator(".mo-things").count()], [false, 0]);
  await page.unroute("**/api/morning/private", lost);
  await hideButton(page).click();
  await page.waitForSelector(".mo-hidden");
  same("and Try again hides", [await trace(page), await pressed(page)], [false, ["Show private", "true"]]);
  await hideButton(page).click();
  await page.waitForSelector(".mo-things li");
  await page.close();
  await put(morning(TODAY));

  // ---- a calendar that was not read ----
  const unread = morning(TODAY);
  unread.sources[0] = { id: "calendar", name: "Calendar", ok: false, note: "not connected yet" };
  await put({ ...unread, calendar: [] });
  page = await open(wide, "next?morning");
  await page.waitForSelector(".mo-today .mo-missing");
  same("no free time is claimed of a day that was not read", [await text(page, ".mo-today h2 small"), await page.locator(".mo-day, .mo-free").count(), await page.evaluate(() => document.querySelector(".mo-today").lastChild.className)], [["not checked"], 0, "mo-missing"]);
  await put(unread);
  await page.waitForSelector(".mo-meet");
  same("nor between the meetings that are known", await page.locator(".mo-free").count(), 0);
  await page.close();
  await put(morning(TODAY, { handed: [{ who: "Cy Sample", what: "The signed form for the move.", since: at(YESTERDAY, 9), expected: "Thursday" }] }));

  // ---- a narrow pane, and a phone ----
  const narrow = await context({ viewport: { width: 1100, height: 800 } });
  page = await open(narrow, "next?morning");
  await page.waitForSelector(".mo-things li");
  const [n1, t1] = await columns(page);
  same("narrowed by the panes, it is one column", [n1[0] === t1[0], t1[1] > n1[1]], [true, true]);
  await narrow.close();

  const phone = await context({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  page = await open(phone, "next?morning");
  await page.waitForSelector(".mo-things li");
  same("on a phone it is one column with the calendar second", await page.evaluate(() => [".mo-needs", ".mo-today", ".mo-alerts", ".mo-waiting", ".mo-tickets"]
    .map((s) => document.querySelector(s).getBoundingClientRect().top).every((top, i, all) => !i || top > all[i - 1])), true);
  same("and nothing is wider than the screen", await page.evaluate(() => { const mo = document.querySelector(".mo"); return [mo.scrollWidth <= mo.clientWidth, document.documentElement.scrollWidth <= innerWidth,
    [...mo.querySelectorAll(".mo-panel, .mo-panel *")].filter((e) => !e.closest(".mo-short") && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)]; }), [true, true, []]);
  await act(page, "quote", "tomorrow");
  await page.waitForSelector(`${thing("quote")}.mo-off`);
  same("a thing put off fits there too", await page.evaluate(() => [...document.querySelectorAll(".mo-off *")].every((e) => e.getBoundingClientRect().right <= innerWidth)), true);
  await shot(page, "morning-phone");
  await put(morning(TODAY, { needs: Array.from({ length: 100 }, (_, i) => ({ id: "many" + i, what: "Thing " + i, why: "One of many.", source: "email" })) }));
  await page.waitForSelector(thing("many99"));
  same("a long list is numbered to its end, and no number runs into the words", [await page.locator(`${thing("many99")} .mo-rank`).innerText(),
    await page.$$eval(".mo-things li", (all) => all.every((li) => li.querySelector(".mo-rank").getBoundingClientRect().right <= li.querySelector(".mo-body").getBoundingClientRect().left && li.getBoundingClientRect().right <= innerWidth))], ["100", true]);
  await page.click('.tabbar [data-tab="documents"]');
  await row(page, "Note.md");
  await page.waitForSelector("main > .mo", { state: "hidden" });
  same("a document chosen in the drawer leaves it", await docOpen(page, "Note.md"), "Note.md");
  await page.click('.tabbar [data-tab="documents"]');
  await page.click("#morning-btn");
  await page.waitForSelector("main > .mo", { state: "visible" });
  await pause(400);
  same("its button closes the drawer", await page.evaluate(() => document.body.classList.contains("slide-out")), false);
  await phone.close();

  // ---- switched off again ----
  await send("POST", "api/features", { set: { morning: false } });
  page = await open(wide, "next?morning");
  await pause(600);
  same("switched off, it is gone", [await page.locator("#morning-btn").count(), await page.locator(".mo").count()], [0, 0]);
  same("no page errors", errors, []);
} finally {
  await browser?.close();
  server.kill();
  sink.close();
  fs.rmSync(root, { recursive: true, force: true });
}
if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
