// Headless check of every toolkit widget in a stub of the lesson page's widget frame: same
// content-security-policy, a `lesson` object whose act() records instead of posting.
// Prints one JSON report; "failures" lists every expectation that did not hold.
//
//   node lesson-widgets/test.mjs <playwright-core dir> <chromium>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const HERE = dirname(fileURLToPath(import.meta.url));
// The explorer carries its art kits and its table of stamp sizes, which lw.py puts in when it builds the widget; do the same here.
const load = (n) => {
  let html = readFileSync(join(HERE, "widgets", `${n}.html`), "utf8");
  html = html.replace("/*STYLE_PIXEL16*/", () => readFileSync(join(HERE, "styles", "pixel16.js"), "utf8"))
    .replace("/*STYLE_VGA*/", () => readFileSync(join(HERE, "styles", "vga.js"), "utf8"))
    .replace('"__STAMPS__"', () => readFileSync(join(HERE, "stamps.json"), "utf8").trim());
  return html;
};
const example = (n) => JSON.parse(readFileSync(join(HERE, "examples", `${n}.json`), "utf8"));
const failures = [];
const expect = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want });
};
const truthy = (what, got) => { if (!got) failures.push({ what, got, want: "truthy" }); };

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const doc = (name, data) => `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>:root{--paper:#111;--ink:#eee;--ink-soft:#999;--hair:#333;--accent:#e9a23b;--side:#1a1a1a;--sel:#2a2a2a;--ok:#4a4;--bad:#d44}
html,body{margin:0;background:transparent;color:var(--ink);font:13px/1.4 system-ui,sans-serif}
button{font:inherit;color:inherit;background:var(--side);border:1px solid var(--hair);border-radius:4px;padding:.25rem .5rem;cursor:pointer}</style>
<script>window.__acts=[];window.lesson={data:${JSON.stringify(data).replace(/</g, "\\u003c")},onData:null,act:function(v){__acts.push(v)}};</script>
</head><body>${load("_base")}${load(name)}</body></html>`;

const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
async function open(name, data, width = 320) {
  const ctx = await browser.newContext({ viewport: { width, height: 700 } });
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error") p.errors.push(m.text()); });
  await p.setContent(doc(name, data));
  p.acts = () => p.evaluate(() => window.__acts);
  p.push = (d) => p.evaluate((d) => { lesson.data = d; lesson.onData(d); }, d);
  return p;
}
const noErrors = (what, p) => expect(`${what}: no page errors`, p.errors, []);

// sorter
{
  const data = example("sorter");
  const p = await open("sorter", data);
  expect("sorter: submit starts disabled", await p.locator("#go").isDisabled(), true);
  await p.locator(".card").nth(0).getByRole("button", { name: "Symptom" }).click();
  await p.locator(".card").nth(1).getByRole("button", { name: "Cause" }).click();
  await p.locator(".card").nth(1).locator("input").fill("a machine fault");
  expect("sorter: count text", await p.locator("#cnt").textContent(), "2 of 3 sorted");
  await p.locator(".card").nth(2).getByRole("button", { name: "ask" }).click();
  await p.locator("#go").click();
  expect("sorter: acts", await p.acts(), [{ ask: "a3" }, { submit: { a1: { lane: "symptom", why: "" }, a2: { lane: "cause", why: "a machine fault" } } }]);
  expect("sorter: locked after submit", await p.locator(".card button").first().isDisabled(), true);
  await p.push({ ...data, nonce: 1 });
  expect("sorter: nonce resets", await p.locator("#cnt").textContent(), "0 of 3 sorted");
  await p.locator(".card").nth(0).locator("input").fill("x".repeat(80));
  const big = { ...data, nonce: 2, cards: Array.from({ length: 12 }, (_, i) => ({ id: "c" + i, text: "t" + i })) };
  await p.push(big);
  for (let i = 0; i < 12; i++) {
    await p.locator(".card").nth(i).getByRole("button", { name: "Symptom" }).click();
    await p.locator(".card").nth(i).locator("input").fill("w".repeat(80));
  }
  await p.locator("#go").click();
  const acts = await p.acts();
  const last = acts[acts.length - 1];
  truthy("sorter: oversize submit still sent, trimmed under 2000 bytes", last.submit && JSON.stringify(last).length <= 1900);
  noErrors("sorter", p);
}

// ranker
{
  const p = await open("ranker", example("ranker"));
  await p.locator(".card").nth(0).getByRole("button", { name: "\u25BC" }).click();
  await p.locator("#why").fill("money first");
  await p.locator("#go").click();
  expect("ranker: order and why", await p.acts(), [{ submit: { order: ["p2", "p1", "p3", "p4"], why: "money first" } }]);
  expect("ranker: top label", await p.locator("#top").textContent(), "top: wake someone now");
  noErrors("ranker", p);
}

// estimate
{
  const p = await open("estimate", example("estimate"));
  expect("estimate: disabled until complete", await p.locator("#go").isDisabled(), true);
  const cards = p.locator(".card");
  await cards.nth(0).locator("input").fill("201.6");
  await cards.nth(0).getByRole("button", { name: "70%" }).click();
  await cards.nth(1).locator("input").fill("25");
  await cards.nth(1).getByRole("button", { name: "50%" }).click();
  expect("estimate: enabled when complete", await p.locator("#go").isDisabled(), false);
  await p.locator("#go").click();
  expect("estimate: submit", await p.acts(), [{ submit: { q1: { value: 201.6, conf: 70 }, q2: { value: 25, conf: 50 } } }]);
  noErrors("estimate", p);
}

// shift (sped up 100x so the whole shift runs in seconds)
{
  const data = { ...example("shift"), speed: 100, window: 25 };
  const p = await open("shift", data);
  await p.locator("#go").click();
  await p.waitForFunction(() => document.querySelectorAll(".card").length >= 1, null, { timeout: 4000 });
  await p.locator(".card").first().getByRole("button", { name: "Page" }).click();
  await p.waitForFunction(() => window.__acts.length === 1, null, { timeout: 15000 });
  const [a] = await p.acts();
  const rows = a.submit.shift;
  expect("shift: three results", rows.map((r) => r.id), ["e1", "e2", "e3"]);
  truthy("shift: first answer recorded as page", rows.some((r) => r.c === "page"));
  truthy("shift: unanswered events are missed", rows.filter((r) => r.c === "missed").length >= 2);
  truthy("shift: response time is a number", rows.every((r) => typeof r.rt === "number"));
  expect("shift: ends", await p.locator("#go").textContent(), "Shift over");
  noErrors("shift", p);
}

// tuner (known series, so pages, catches and time to page can be worked out by hand)
{
  const series = Array(40).fill(1);
  for (let i = 0; i < 40; i += 10) series[i] = 8;       // one-minute spikes at 0, 10, 20, 30
  for (let i = 25; i < 33; i++) series[i] = 9;           // the incident, 25..32
  series[10] = 8; series[20] = 8;
  const data = { series, unit: "%", step: "min", incidents: [[25, 32]], window: { min: 1, max: 10, value: 1 },
                 threshold: { min: 0, max: 10, step: 0.5, value: 5 }, recovery: false, aggs: ["avg", "max", "min"] };
  const p = await open("tuner", data);
  const out = () => p.locator("#out").textContent();
  // window 1, avg, threshold 5: false pages at 0, 10 and 20, then the incident at 25 (the spike at 30 is inside it)
  const ranges = await p.locator("input[type=range]").count();
  expect("tuner: two sliders without recovery", ranges, 2);
  expect("tuner: window 1 pages", (await out()).replace(/\s+/g, " "), "pages sent: 4   caught: 1 of 1   time to page: 0 min   false pages: 3".replace(/\s+/g, " "));
  // widen to 5-minute average: a lone 8 averages to 2.4, below 5, so false pages go; the incident still crosses
  await p.evaluate(() => { const e = document.querySelectorAll("input[type=range]")[0]; e.value = 5; e.dispatchEvent(new Event("input", { bubbles: true })); });
  const t5 = (await out()).replace(/\s+/g, " ");
  truthy("tuner: a 5-minute average removes the false pages", /false pages: 0/.test(t5));
  truthy("tuner: and still catches the incident, two minutes in", /caught: 1 of 1/.test(t5) && /time to page: 2 min/.test(t5));
  await p.selectOption("select", "min");
  await p.evaluate(() => { const e = document.querySelectorAll("input[type=range]")[0]; e.value = 8; e.dispatchEvent(new Event("input", { bubbles: true })); });
  truthy("tuner: min over 8 minutes needs a full run of bad minutes, so it is slower or never", /time to page: (never|[3-9]) /.test((await out()).replace(/\s+/g, " ")));
  await p.locator("#go").click();
  const [a] = await p.acts();
  truthy("tuner: submit carries settings and results", a.submit && a.submit.agg === "min" && a.submit.window === 8 && typeof a.submit.pages === "number");
  noErrors("tuner", p);
  const p2 = await open("tuner", { ...data, recovery: true });
  expect("tuner: recovery adds a slider", await p2.locator("input[type=range]").count(), 3);
  noErrors("tuner recovery", p2);
}

// evidence
{
  const p = await open("evidence", example("evidence"));
  expect("evidence: disabled before opening", await p.locator("#go").isDisabled(), true);
  await p.getByRole("button", { name: /Tickets issued per minute/ }).click();
  await p.getByRole("button", { name: "blind spot" }).click();
  await p.getByRole("button", { name: /Error rate/ }).click();
  await p.locator("#concl").fill("tickets were never measured");
  await p.locator("#go").click();
  expect("evidence: submit", await p.acts(), [{ submit: { opened: ["d4", "d2"], marks: { d4: "blind" }, conclusion: "tickets were never measured" } }]);
  noErrors("evidence", p);
}

// scrubber
{
  const p = await open("scrubber", example("scrubber"));
  await p.evaluate(() => { const e = document.querySelector("#t"); e.value = 11; e.dispatchEvent(new Event("input", { bubbles: true })); });
  expect("scrubber: time", await p.locator("#when").textContent(), "t = 11 min");
  truthy("scrubber: only events up to now show", (await p.locator("#log").textContent()).includes("Error rate starts climbing") && !(await p.locator("#log").textContent()).includes("customer complaint"));
  await p.getByRole("button", { name: /my fast monitor fires/ }).click();
  await p.evaluate(() => { const e = document.querySelector("#t"); e.value = 25; e.dispatchEvent(new Event("input", { bubbles: true })); });
  await p.getByRole("button", { name: /my slow monitor fires/ }).click();
  await p.locator("#go").click();
  expect("scrubber: marks", await p.acts(), [{ submit: { marks: { fast: 11, slow: 25 } } }]);
  noErrors("scrubber", p);
}

// The explorer also reports which room the player stands in ({room}); these cases are about the other acts.
const acts = async (p) => (await p.acts()).filter((a) => !("room" in a));

// quests (append to test.mjs before the explorer cases; uses open/example/expect/truthy/noErrors defined there)
{
  const data = example("quests");
  const p = await open("quests", data);
  const text = () => p.locator("#q").textContent();
  const heads = () => p.locator(".qh").allTextContents();
  expect("quests: sections and done heading", await heads(), ["Main quests", "Side quests", "Done"]);
  expect("quests: open quests are cards, done ones are not", await p.locator(".card").count(), 3);
  truthy("quests: the done quest is one line", (await text()).includes("Tea for the dean") && (await p.locator(".dn").count()) === 1);
  const first = p.locator(".card").nth(0);
  truthy("quests: title, giver, progress and text show", (await first.textContent()).includes("The flyer") && (await first.textContent()).includes("from Dutch")
    && (await first.locator(".pill").textContent()) === "1 of 3" && (await first.textContent()).includes("pinned a flyer"));
  expect("quests: ticks and the next marker", await first.locator(".mk").allTextContents(), ["✓", "▶", "○"]);
  expect("quests: only the first undone objective is next", await first.locator(".obj.next").count(), 1);
  expect("quests: a quest with no place has no map button", await p.locator(".card").nth(1).locator("button").count(), 0);
  await first.getByRole("button", { name: "Show on map" }).click();
  expect("quests: one act per click, and the button waits", await p.acts(), [{ show: "ep1" }]);
  expect("quests: the button is off while it waits", await first.locator("button").isDisabled(), true);
  await p.waitForTimeout(1300);
  await p.locator(".card").nth(2).getByRole("button", { name: "Show on map" }).click();
  expect("quests: the next click goes out after the pause", await p.acts(), [{ show: "ep1" }, { show: "sq_cat" }]);
  await p.push({ ...data, side: [] });
  expect("quests: an empty section is hidden", await heads(), ["Main quests"]);          // the only done quest was a side quest
  await p.push({ ...data, nonce: 2, main: [], side: data.side.filter((q) => q.status === "done") });
  expect("quests: only done quests left, so only the Done heading", await heads(), ["Done"]);
  await p.push({ nonce: 3, main: [], side: [] });
  truthy("quests: empty state", (await text()).includes("No quests yet"));
  // card text is data, never markup
  await p.push({ nonce: 4, main: [{ id: "x", title: "<img src=x onerror=window.__pwned=1>", giver: "", status: "open", progress: "0 of 1", text: "<b>bold</b>",
    objectives: [{ text: "<i>t</i>", done: false, at: null }], next: { text: "t", at: null } }], side: [] });
  expect("quests: markup stays text", await p.locator("#q img, #q b, #q i").count(), 0);
  expect("quests: nothing ran", await p.evaluate(() => window.__pwned || 0), 0);
  noErrors("quests", p);
}

// explorer
{
  const ex = example("explorer");
  const data = { ...ex, things: [...ex.things, { id: "west", ch: "?", x: 10, y: 12, kind: "frontier", name: "A door nobody has opened" }] };
  const p = await open("explorer", data, 360);
  const loc = () => p.locator("#loc").textContent();
  const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await p.keyboard.press(k); };
  truthy("explorer: starts in the lobby", (await loc()).includes("The Institute lobby") && (await loc()).includes("(20,10)"));
  await press("ArrowDown");
  truthy("explorer: the counter blocks", (await loc()).includes("(20,10)"));
  await press("ArrowLeft", 3); await press("ArrowDown", 2); await press("ArrowRight", 2);
  truthy("explorer: walks around the counter", (await loc()).includes("(19,12)"));
  truthy("explorer: a stranger shows by description, not name", (await p.locator("#look").textContent()).includes("grey cardigan") && !(await p.locator("#look").textContent()).includes("Dean"));
  await press("ArrowRight");
  expect("explorer: bumping a person talks", await acts(p), [{ talk: "dean", at: [19, 12] }]);
  expect("explorer: a bump does not move", (await loc()).includes("(19,12)"), true);
  truthy("explorer: after the bump the name is known", (await p.locator("#look").textContent()).includes("Dean Holloway"));
  await p.waitForTimeout(1200);
  await press("ArrowLeft", 9);
  truthy("explorer: stands on the frontier", (await loc()).includes("(10,12)"));
  await p.waitForTimeout(1300);
  expect("explorer: frontier asked once", (await acts(p)).slice(1), [{ frontier: "west", at: [10, 12] }]);
  truthy("explorer: says the door sticks", (await p.locator("#look").textContent()).includes("sticks"));
  const grown = { ...data, map: [...data.map, "#".repeat(data.map[0].length)], things: data.things.filter((t) => t.id !== "west") };
  await p.push(grown);
  truthy("explorer: growth keeps the player", (await loc()).includes("(10,12)"));
  await p.push({ ...grown, nonce: 9, player: { x: 15, y: 7 } });
  truthy("explorer: a new nonce resets", (await loc()).includes("(15,7)"));
  await press("ArrowUp");
  await p.waitForTimeout(2600);       // acts go out at least a second apart, and the room report takes a slot too
  expect("explorer: a course door reports enter", (await acts(p)).slice(2), [{ enter: "c102", at: [15, 6] }]);
  noErrors("explorer", p);
}

// explorer: people and objects. A click on a person asks the page for their conversation window; right-click or a long
// press on a thing shows its menu; a thing with text is read on a card, from the menu or by walking into it.
{
  const ex = example("explorer");
  const data = { ...ex, things: [...ex.things, { id: "plaque", kind: "npc", x: 23, y: 10, name: "The brass plaque", text: "Founded 1911.\nMind the step." }] };
  const p = await open("explorer", data, 360);
  await p.evaluate(() => { window.__msgs = []; addEventListener("message", (e) => { if (e.data && e.data.lesson && e.data.lesson !== "pos") window.__msgs.push(e.data); }); });
  // The map fills the frame, as it does on the page. Messages arrive as tasks of their own and the map draws on the next frame,
  // so wait for the stage to be taken and for two frames, rather than for a guessed time.
  await p.evaluate(() => postMessage({ lesson: "stage", on: true }, "*"));
  await p.waitForFunction(() => document.documentElement.classList.contains("stage"));
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const message = (kind, withSrc = false) => p.waitForFunction(([k, w]) => window.__msgs.find((m) => m.lesson === k && (!w || "src" in m)),
    [kind, withSrc], { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => null);
  const msgs = () => p.evaluate(() => window.__msgs);
  const loc = () => p.locator("#loc").textContent();
  const at = (x, y) => ({ x: 180 + (x - 20) * 32, y: 350 + (y - 10) * 32 });      // the player at (20,10) is in the middle; a pixel tile is 32 px here
  await p.mouse.click(at(20, 12).x, at(20, 12).y);
  const talk = await message("talkto");
  expect("explorer: a click on a person opens their window", talk && [talk.id, talk.name], ["dean", "Dean Holloway"]);
  truthy("explorer: with their sprite as a portrait", talk && /^data:image\/png;base64,/.test(talk.portrait));
  truthy("explorer: the click does not walk", (await loc()).includes("(20,10)"));
  await p.mouse.click(at(23, 10).x, at(23, 10).y, { button: "right" });
  expect("explorer: a sign's menu", await p.locator("#ctx button").allTextContents(), ["Read", "Look", "Walk here"]);
  await p.locator("#ctx button", { hasText: "Read" }).click();
  truthy("explorer: Read shows its text on a card", !(await p.locator("#note").isHidden()) && (await p.locator("#nt").textContent()) === "Founded 1911.\nMind the step.");
  await p.keyboard.press("Escape");
  truthy("explorer: Escape puts the card away", await p.locator("#note").isHidden());
  await p.waitForFunction(() => window.__acts.some((a) => a.read), null, { timeout: 5000 }).catch(() => null);      // acts go out a second apart
  expect("explorer: reading tells the page, once", (await acts(p)).filter((a) => a.read), [{ read: "plaque", at: [20, 10] }]);
  await p.mouse.click(at(20, 12).x, at(20, 12).y, { button: "right" });
  expect("explorer: a person's menu", await p.locator("#ctx button").allTextContents(), ["Talk to Dean Holloway", "Look", "Walk here"]);
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("Enter");
  truthy("explorer: Look shows what they are", (await p.locator("#nt").textContent()).includes("Keeps the ledger"));
  await p.locator("#nx").click();
  await p.evaluate(({ x, y }) => { const c = document.getElementById("cv"), r = c.getBoundingClientRect();
    c.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", clientX: r.left + x, clientY: r.top + y, bubbles: true })); }, at(23, 10));
  await p.locator("#ctx").waitFor({ state: "visible", timeout: 5000 }).catch(() => null);
  truthy("explorer: a long press shows the menu", !(await p.locator("#ctx").isHidden()) && (await p.locator("#ctx .nm").textContent()).includes("plaque"));
  await p.mouse.click(5, 300);
  truthy("explorer: a tap elsewhere closes it", await p.locator("#ctx").isHidden());
  await p.evaluate(() => postMessage({ lesson: "portrait", id: "dean" }, "*"));
  const drawn = await message("portrait", true);
  truthy("explorer: draws a portrait when the page asks", drawn && drawn.id === "dean" && /^data:image/.test(drawn.src));
  await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await p.locator("#note").waitFor({ state: "visible", timeout: 5000 }).catch(() => null);
  truthy("explorer: walking into a sign reads it", !(await p.locator("#note").isHidden()) && (await loc()).includes("(22,10)"));
  noErrors("explorer people", p);
}

// explorer with floors: stairs move the player, and the other floor is its own map
{
  const row = (n, c) => c.repeat(n);
  const room = (mid) => ["#######", "#" + mid + "#", "#.....#", "#######"];
  const data = {
    nonce: 1, name: "T", glyph: "@", player: { x: 1, y: 1 }, floor: "ground",
    floors: [
      { id: "ground", name: "Ground", map: room("...^."), rooms: [{ id: "g", name: "The ground room", x: 1, y: 1, w: 5, h: 2, desc: "" }],
        things: [{ id: "up", kind: "stairs", x: 4, y: 1, name: "Stairs up", ch: "^", to: { floor: "top", x: 1, y: 2 } }] },
      { id: "top", name: "Top", map: room("....."), rooms: [{ id: "t", name: "The top room", x: 1, y: 1, w: 5, h: 2, desc: "" }],
        things: [] }]
  };
  const p = await open("explorer", data, 360);
  const loc = () => p.locator("#loc").textContent();
  truthy("floors: starts on the ground floor", (await loc()).includes("The ground room") && (await loc()).includes("Ground"));
  await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight");
  await p.waitForTimeout(300);
  truthy("floors: stairs move the player to the other floor", (await loc()).includes("The top room") && (await loc()).includes("(1,2)"));
  expect("floors: the stairs are reported", (await acts(p)).some((a) => a.stairs === "up"), true);
  noErrors("floors", p);
}

await browser.close();
console.log(JSON.stringify({ ok: failures.length === 0, failures }, null, 1));
process.exit(failures.length ? 1 : 0);
