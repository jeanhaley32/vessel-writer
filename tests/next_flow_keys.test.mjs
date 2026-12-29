// Browser test: the keys of the flowchart editor (static/next/flow-keys.js) and the tools they choose: what each does, that
// letters typed in a field or in the source are only letters, that the browser keeps the keys nothing was done with, and that
// the page's own keys go on working.
//   node tests/next_flow_keys.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { CHAIN, CHART, FAR, Host, base, errors, has, near, openBrowser, pause, report, run, same } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

await run(async (h) => {
  const { page } = h, key = (k) => page.keyboard.press(k);
  const mode = () => page.evaluate(() => document.querySelector(".flow-editor").dataset.mode), tool = () => page.evaluate(() => document.querySelector('.flow-bar-chart [aria-pressed="true"]')?.dataset.act);
  const at = async (id) => (await h.source()).match(new RegExp(`"${id}", [^\\n]*?at: \\((-?\\d+)pt, (-?\\d+)pt\\)`))?.slice(1).map(Number);
  // the last key press, and whether the page kept the browser from acting on it
  await page.evaluate(() => { addEventListener("keydown", (e) => { window.kept = null; setTimeout(() => { window.kept = e.defaultPrevented; }); }, true); });
  const kept = () => page.waitForFunction(() => window.kept !== null).then(() => page.evaluate(() => window.kept));

  // ---- the tools ----
  await h.open(FAR);
  await page.mouse.click(5, 5);      // nowhere in particular
  const walk = [];
  for (const k of ["r", "o", "d", "t", "h", "a", "v"]) { await key(k); walk.push(await tool()); }
  same("a letter chooses a tool, with the picture on show and nothing being typed", walk, ["add", "ellipse", "diamond", "text", "pan", "arrow", "select"]);
  const spot = async (x, y) => { const [ax, ay] = await h.point("a"), k = await h.scale(); return [ax + x * k, ay + y * k]; };
  for (const [k, shape] of [["r", ""], ["o", '"ellipse", '], ["d", '"diamond", '], ["t", '"text", ']]) {
    await h.one(`${k} and a click`, async () => { await key(k); await page.mouse.click(...await spot(60, 80)); await page.waitForSelector(".flow-words"); }, async (source) => {
      has(`${k}: the shape`, source, `", "${k === "t" ? "Some words" : "New step"}", ${shape}(at: (60pt, 80pt)))`);
      same(`${k}: back to choosing`, await tool(), "select");
      await key("Escape");
    });
  }
  await h.one("a box that is drawn", async () => { await key("r"); await h.drag(await spot(20, 60), await spot(100, 100)); await page.waitForSelector(".flow-words"); }, async (source) => { has("drawn: its size", source, '"New step", (at: (60pt, 80pt), size: (80pt, 40pt)))'); await key("Escape"); });
  await h.one("a, a press on a box and a drag to another", async () => { await key("Escape"); await key("a"); await h.drag(await h.point("c"), await h.point("b")); }, async (source) => has("a: the arrow", source, '("c", "b")'));
  await h.one("a, one box and then the other", async () => { await key("Escape"); await key("a"); await h.click("c"); await h.click("a"); }, async (source) => has("a: by two presses", source, '("c", "a")'));
  await h.one("a with a box chosen starts from it", async () => { await h.click("c"); await key("a"); await key("Tab"); await key("Enter"); }, async (source) => has("a: by keys alone", source, '("c", "a")'));

  // ---- moving the canvas ----
  await h.open(FAR); await key("Escape");
  {
    const was = await h.point("a"), source = await h.source();
    await page.mouse.move(...await spot(100, 60)); await page.keyboard.down("Space");
    same("Space, held, is for moving the canvas, and does not scroll the page", [await mode(), await kept()], ["pan", true]);
    await h.drag(await spot(100, 60), await spot(130, 90));
    await page.keyboard.up("Space");
    const now = await h.point("a"), k = await h.scale();
    near("the picture goes along", [now[0] - was[0], now[1] - was[1]], [30 * k, 30 * k], 2);
    same("and nothing in it changes", [await h.source(), await mode()], [source, ""]);
    await key("h"); await h.drag(await h.point("c"), await spot(100, 120)); same("nor with h, on a box", await h.source(), source); await key("v");
  }

  // ---- words, copies, choosing ----
  await h.open(CHART);
  await h.one("Enter edits the words", async () => { await h.click("c"); await key("Enter"); await h.words("vrodtah"); }, async (source) => has("and the letters are letters there", source, '("c", "vrodtah")'));
  await page.locator("#source").focus(); await key("Control+End"); await page.keyboard.type("// ro?");
  same("and so in the source", [await tool(), (await h.source()).endsWith("// ro?"), await page.locator("ui-dialog-content.flow-keys").count()], ["select", true, 0]);
  await h.open(CHART);
  await h.one("Ctrl D", async () => { await h.click("b"); await page.keyboard.down("Shift"); await h.click("c"); await page.keyboard.up("Shift"); await key("Control+d"); }, async (source) => {
    same("Ctrl D keeps the browser from its bookmark", await kept(), true);
    has("a copy with what is not known here", source, '("b-2", "Is it fine?", "diamond", (kind: "question", at: ('); has("and the arrow between the two", source, '("b-2", "c-2", "yes")');
    same("the copies are chosen", (await h.chosen()).sort(), ["b-2", "c-2"]);
  });
  await key("Escape"); await key("Control+d");
  same("with nothing chosen Ctrl D is the browser's", await kept(), false);
  await h.open(FAR);
  await h.one("Alt and a drag", async () => { const from = await h.point("c"), k = await h.scale(); await h.drag(from, [from[0] + 100 * k, from[1] - 40 * k], { keys: ["Alt"], drop: false }); await page.keyboard.down("Alt"); await page.mouse.move(from[0] + 101 * k, from[1] - 40 * k);
    await page.waitForSelector(".flow-copy"); await h.shot("alt-copy"); await page.mouse.up(); await page.keyboard.up("Alt"); }, async (source) => {
    has("Alt: the first stays", source, '("c", "Gamma", (at: (120pt, 160pt)))'); has("Alt: a copy is put down", source, '("c-2", "Gamma", (at: (220pt, 120pt)))');
  });
  await key("Control+a");
  same("Ctrl A chooses all of it", await h.chosen(), ["a", "b", "c"]);

  // ---- in line ----
  await h.open('#flow((("a", "A", (at: (0pt, 0pt), size: (40pt, 30pt))), ("b", "Bee", "diamond", (at: (91pt, 57pt), size: (81pt, 45pt))), ("c", "C", (at: (13pt, 143pt), size: (60pt, 20pt)))), edges: none)');
  for (const [k, want] of [["Alt+a", { a: [0, 0], b: [21, 57], c: [10, 143] }], ["Alt+h", { a: [56, 0], b: [56, 57], c: [56, 143] }], ["Alt+w", { a: [0, 0], b: [91, 8], c: [13, -5] }], ["Alt+v", { a: [0, 69], b: [91, 69], c: [13, 69] }]]) {
    await h.one(k, async () => { await key("Control+a"); await key(k); }, async () => {
      const got = {}; for (const id of ["a", "b", "c"]) got[id] = await at(id);
      report(["a", "b", "c"].every((id) => got[id].every((n, i) => Math.abs(n - want[id][i]) <= 1)) && (k !== "Alt+h" || new Set(Object.values(got).map((p) => p[0])).size === 1), `${k}: where they are put`, got, want);
    });
  }
  await h.one("the key counts, not the letter a Mac makes of it with Option", async () => { await key("Control+a"); await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "√", code: "KeyV", altKey: true, bubbles: true, cancelable: true }))); },
    async () => same("√ is Alt V", new Set([(await at("a"))[1], (await at("b"))[1], (await at("c"))[1]]).size, 1));
  await h.click("a"); await key("Alt+a");
  same("one box has nothing to line up with, and the key is the browser's", await kept(), false);

  // ---- a joined box on a side ----
  await h.open(FAR);
  await h.one("Alt Shift and an arrow key", async () => { await h.click("c"); await key("Alt+Shift+ArrowRight"); }, async (source) => {
    report(/\("new-step", "New step", \(at: \((1[89]\d|2\d\d)pt, 160pt\)\)\)/.test(source), "a box beside it, level", source, "at the right of c"); has("joined", source, '("c", "new-step")'); same("and chosen", await h.chosen(), ["new-step"]);
  });
  await h.open('#flow((("a", "A", (at: (0pt, 0pt))), ("b", "B", (at: (90pt, 4pt)))), edges: none)');
  await h.one("where a box stands already", async () => { await h.click("a"); await key("Alt+Shift+ArrowRight"); }, async (source) => same("an arrow goes to that", [source.includes("new-step"), source.includes('edges: (("a", "b"),)')], [false, true]));

  // ---- in view ----
  await h.open(FAR); await key("Escape");
  {
    const size = async (id) => (await h.box(id))[2], was = await size("a");
    await h.click("a"); await key("Shift+Digit2");
    report(await size("a") > was * 1.5, "Shift 2 brings what is chosen near", await size("a"), was);
    await key("Shift+Digit1");
    near("and Shift 1 all of it", [await size("a")], [was], 3);
    const inView = await page.evaluate(() => [...document.querySelectorAll(".flow-box")].every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }));
    same("in sight", inView, true);
    await key("Escape");
  }

  // ---- the list ----
  await key("?");
  await page.waitForSelector("ui-dialog-content.flow-keys", { state: "visible" });
  report((await page.locator(".flow-keys dt").count()) >= 15, "? shows the keys", await page.locator(".flow-keys dt").count(), ">= 15");
  await h.shot("keys");
  await key("r");
  same("which has the keys while it is open", await tool(), "select");
  await key("Escape"); await page.waitForSelector("ui-dialog-content.flow-keys", { state: "hidden" });
  await h.click("a"); await key("Delete"); same("Delete", (await h.source()).includes('"Alpha"'), false);
  await page.context().close();

  // ---- in the writer, beside the page's own keys ----
  {
    await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "Keys.typ", content: CHAIN + "\n", external: true }) });
    await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "Kit.typ", content: '#flow(kit: "Architecture", key: true, edges: none, (\n))\n', external: true }) });
    const context = await openBrowser().newContext({ viewport: { width: 1360, height: 800 } }), page = await context.newPage(), w = new Host(page), key = (k) => page.keyboard.press(k);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next?doc=Keys.typ", { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext?.figureView?.drawn && document.querySelector(".flow-layer")?.checkVisibility(), null, { timeout: 150000 });
    const tool = () => page.evaluate(() => document.querySelector('.flow-bar-chart [aria-pressed="true"]')?.dataset.act), text = () => page.evaluate(() => window.vesselNext.figureView.source);
    await key("d"); same("a figure that was just opened has the keys", await tool(), "diamond"); await key("Escape");
    await key("Control+k"); await page.waitForSelector(".palette", { state: "visible" }); await page.keyboard.type("rad");
    same("not while the palette is open", await tool(), "select"); await key("Escape"); if (await page.locator(".palette").isVisible()) await key("Escape"); await page.waitForSelector(".palette", { state: "hidden" });
    await page.click("#source-toggle button"); await key("Control+End"); await page.keyboard.type("// road");
    same("nor in the source", [await tool(), (await text()).endsWith("// road")], ["select", true]);
    await key("Control+a"); same("where Ctrl A is the text's", await w.chosen(), []);
    await page.click("#source-toggle button"); await pause(200);
    await page.mouse.click(...await w.point("a")); await key("Control+\\"); await page.waitForFunction(() => document.querySelector("#docs-pane").getBoundingClientRect().width < 20);
    same("the page's own keys go on working", await w.chosen(), ["a"]); await key("Control+\\");
    await page.evaluate(() => { const box = document.createElement("textarea"); box.id = "field"; document.querySelector(".page-bar").append(box); box.focus(); }); await page.keyboard.type("hot?");
    same("nor in any other field", [await page.inputValue("#field"), await tool()], ["hot?", "select"]);
    await page.evaluate(() => document.querySelector("#field").remove());
    await page.evaluate(() => window.vesselNext.documents.open("Kit.typ")); await page.waitForFunction(() => window.vesselNext.kits.kit && document.querySelectorAll(".kit-piece").length === 9);
    same("the kit's own buttons are in sight without scrolling", await page.evaluate(() => { const rail = document.querySelector(".figure-tools").getBoundingClientRect(); return [...document.querySelectorAll(".kit-head button")].map((b) => { const r = b.getBoundingClientRect(); return r.top >= rail.top && r.bottom <= rail.bottom && r.right <= rail.right && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }); }), [true, true]);
    await pause(2500); await w.shot("rail");
    await context.close();
  }
});
