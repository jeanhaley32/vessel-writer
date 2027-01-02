// Browser test: the layers of a flowchart in its editor (static/next/flow-layers.js, flow-editor.js, flow-scene.js): the list, what
// is hidden and locked, which layer things go into, the order from back to front, all of it shown before Typst has drawn it.
//   node tests/next_flow_layers.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { FAR, Host, base, errors, has, openBrowser, pause, report, run, same } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

// two boxes that lie half on one another, in two layers, and a third
const TWO = `#flow((
  ("top", "Topmost", 2, (at: (30pt, 10pt), layer: "Planned")),
  ("low", "Lowest", 1, (at: (0pt, 0pt))), // today
  ("far", "Faraway", (at: (200pt, 0pt))),
), edges: (
  ("low", "far"),
  ("top", "far", "later", (layer: "Planned")),
), areas: (
  ("host", "A host", ("far",)),
), layers: ("Today", ("Planned", (note: "kept"))))`;

await run(async (h) => {
  const { page } = h, key = (k) => page.keyboard.press(k);
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".flow-layers li")].map((li) => li.dataset.layer + (li.matches(".current") ? "*" : "") + (li.matches(".hidden-layer") ? " hidden" : "") + (li.querySelector('[data-does^="lock"]').getAttribute("aria-pressed") === "true" ? " locked" : "")));
  const text = (what) => page.evaluate((what) => document.querySelector(`.flow-layers > ${what}`).textContent, what);
  // and back to the picture, as Escape in the list puts it away
  const does = async (what, name) => { await page.click(`.flow-layers [data-does="${what}:${name}"]`); await page.locator(".flow-layer").focus(); };
  // the left edge of the box that is painted on top at a point, by the page or by Typst
  const over = (at) => page.evaluate(([x, y]) => { const svg = document.querySelector("#picture").shadowRoot.querySelector("svg"); return [...svg.querySelectorAll("path")].filter((el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return el.checkVisibility() && x > r.left && x < r.right && y > r.top && y < r.bottom && s.fill !== "none" && r.width > 30 && r.width < 200; }).map((el) => Math.round(el.getBoundingClientRect().x)).at(-1); }, at);

  // ---- a chart with none ----
  await h.open(FAR);
  same("closed at first", await page.locator(".flow-layers").isVisible(), false);
  await page.click('.flow-bar-chart [data-act="layers"]');
  same("one layer, and a line on what they are for", [await rows(), (await text("p")).startsWith("Put parts of the chart in a layer of their own")], [["Base*"], true]);
  same("with nothing to press but Add layer", await page.evaluate(() => [...document.querySelectorAll(".flow-layers button")].filter((el) => el.checkVisibility({ visibilityProperty: true })).map((el) => el.textContent || el.title)), ["Close the layers", "Base", "Add layer"]);
  await h.one("a second one", async () => { await page.click('.flow-layers .row .tool >> text=Add layer'); }, async (source) => {
    has("written", source, 'layers: ("Base", "Layer 2",)'); same("in front, in use, and being named", [await page.inputValue(".flow-layers input"), await page.evaluate(() => document.activeElement.matches(".flow-layers input"))], ["Layer 2", true]);
    await key("Escape"); same("in front is at the top", await rows(), ["Layer 2*", "Base"]);
  });
  same("undone, there is one again", await rows(), ["Base*"]);
  await page.click('.flow-layers .row .tool >> text=Add layer'); await page.keyboard.type("Planned"); await key("Enter"); await h.settled();
  has("its name", await h.source(), 'layers: ("Base", "Planned",)');
  same("and it says where new things go", [await rows(), await text("p")], [["Planned*", "Base"], "New things go into “Planned”."]);
  await h.one("a new box", async () => { await page.locator(".flow-layer").focus(); await key("Escape"); await key("r"); const [x, y] = await h.point("a"), k = await h.scale(); await page.mouse.click(x, y + 100 * k); await page.waitForSelector(".flow-words"); await key("Escape"); }, async (source) => has("goes into the one in use", source, '"New step", (layer: "Planned", at: ('));
  await h.one("a new boundary", async () => { await key("Escape"); await h.click("a"); await key("f"); await page.waitForSelector(".flow-words"); await key("Escape"); }, async (source) => has("and so does that", source, '("a",), (layer: "Planned"))'));
  await does("use", "Base");
  same("a press puts another in use", await rows(), ["Planned", "Base*"]);
  await h.one("a new box in the first", async () => { await h.click("c"); await key("Alt+Shift+ArrowRight"); }, async (source) => same("says nothing of layers", source.includes("layer:"), false));

  // ---- hidden and locked ----
  await h.open(TWO);
  same("the list is open still, for this chart", await rows(), ["Planned", "Today*"]);
  const mid = async () => { const a = await h.point("top"), b = await h.point("low"); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  {
    const at = await mid(); await page.mouse.click(...at); same("the front layer's is what is pressed, whatever the order of the list", await h.chosen(), ["top"]);
    same("and the one that is seen there", await over(at), Math.round((await h.box("top"))[0] - (await h.box("top"))[2] / 2 + 2));
  }
  await h.one("hidden", async () => {
    await page.evaluate(() => { window.host.hold = new Promise((ok) => { window.go = ok; }); });
    await does("hide", "Planned"); await pause(80);
    same("gone at once, with its arrow, and no longer chosen", [await page.locator('.flow-box[data-id="top"]').count(), await page.locator(".flow-arrow").count(), await h.chosen()], [0, 1, []]);
    await page.mouse.click(...await h.point("low")); same("and what was under it can be chosen", await h.chosen(), ["low"]);
    await page.evaluate(() => { window.go(); window.host.hold = null; });
  }, async (source) => { has("what is not known here stays", source, '("Planned", (note: "kept", hidden: true))'); same("the list says so", await rows(), ["Planned hidden", "Today*"]); });
  await h.one("locked", async () => { await does("lock", "Today"); }, async (source) => {
    has("written", source, '("Today", (locked: true))'); same("another is in use", await rows(), ["Planned*", "Today locked"]);
    const far = await h.box("top"), low = await page.evaluate(() => document.querySelectorAll(".flow-box").length); same("only the other layer's are to be taken hold of", low, 1);
    const k = await h.scale(), spot = [far[0] + 170 * k, far[1] - 10 * k], was = await h.source();
    await h.drag(spot, [spot[0] + 40, spot[1] + 40]); same("a locked box is seen, not moved and not chosen", [await h.source() === was, await h.chosen()], [true, []]);
    await key("Control+a"); same("nor by Ctrl A", await h.chosen(), ["top"]);
    await does("use", "Today"); has("and it is said why nothing goes into it", await text("[role=status]"), "“Today” is locked"); await key("Escape");
  });
  {
    const note = () => page.evaluate(() => { const el = document.querySelector(".flow-locked"); return el?.checkVisibility() ? el.querySelector("span").textContent : null; });
    const LOCKED = "In the locked layer “Today”", k = await h.scale(), [x, y] = await h.box("top");
    await does("lock", "Today"); await h.settled();
    const was = await h.source();
    await page.mouse.click(x + 170 * k, y - 10 * k); same("a press on a locked box says which layer has it", await note(), LOCKED);
    same("by the press, and in sight", await page.evaluate(() => { const r = document.querySelector(".flow-locked").getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.top >= 0, r.bottom <= innerHeight]; }), [true, true, true, true]);
    await h.shot("locked");
    await key("Escape"); same("Escape puts that away", await note(), null);
    await page.mouse.click(x + 50 * k, y - 12 * k); same("on a locked arrow too", await note(), LOCKED);
    const { title } = await page.evaluate(() => { const r = [...document.querySelector("#picture").shadowRoot.querySelectorAll('path[stroke-miterlimit="800000"]')][0].getBoundingClientRect(); return { title: [r.x + r.width / 2, r.y + 3] }; });
    await page.mouse.click(...title); same("and on a locked boundary", await note(), LOCKED);
    await page.mouse.click(x, y); same("a press on what is not locked says nothing", [await note(), await h.chosen()], [null, ["top"]]);
    await page.mouse.click(x + 60 * k, y + 10 * k); same("nor one on nothing", [await note(), await h.chosen()], [null, []]);
    await page.mouse.click(x + 170 * k, y - 10 * k);
    await h.one("unlocked from there", async () => { await page.click(".flow-locked button"); }, async (source) => {
      same("the layer is locked no longer, and the note is gone", [source.includes("locked: true"), await note()], [false, null]);
      await page.mouse.click(x + 170 * k, y - 10 * k); same("and what was pressed can be", await h.chosen(), ["far"]);
    });
    same("and one undo locks it again", await h.source(), was);
    await h.undo();
  }
  {
    await does("lock", "Today"); await does("hide", "Planned"); await h.settled();
    const was = await h.source(); await page.locator(".flow-layer").focus(); await key("r"); const [x, y] = await h.point("far").catch(() => [600, 260]); await page.mouse.click(x, y + 60); await pause(200);
    same("with nowhere for it to go a new box is not made, and that is said", [await h.source() === was, (await text("[role=status]")).startsWith("Every layer is hidden or locked")], [true, true]);
    await h.undo(); await h.undo();
  }

  // ---- from layer to layer, and back to front ----
  await h.open(TWO);
  await h.one("moved to another layer", async () => { await key("Escape"); await h.click("far"); await h.pick("box", "layer", "Planned"); }, async (source) => {
    has("the box", source, '("far", "Faraway", (at: (200pt, 0pt), layer: "Planned"))'); has("and its arrow, as it was in the front layer of its ends", source, '("low", "far", (layer: "Planned"))');
  });
  await h.one("a boundary takes what is in it along", async () => { await key("Escape"); await page.mouse.click(...(await h.area("host")).title); await h.pick("area", "layer", "Planned"); }, async (source) => { has("the boundary", source, '("host", "A host", ("far",), (layer: "Planned"))'); has("the box", source, '("far", "Faraway", (at: (200pt, 0pt), layer: "Planned"))'); });
  await h.one("back to the first", async () => { await key("Escape"); await h.click("top"); await h.pick("box", "layer", "Today"); }, async (source) => { has("which needs no saying", source, '("top", "Topmost", 2, (at: (30pt, 10pt)))'); same("the later in the list is in front", await over(await mid()), Math.round((await h.box("low"))[0] - (await h.box("low"))[2] / 2 + 2)); });
  const FLAT = TWO.replace(', layer: "Planned"', "").replace('(layer: "Planned")', '(note: "x")').replace(', layers: ("Today", ("Planned", (note: "kept")))', "");
  const left = async (id) => { const [x, , w] = await h.box(id); return Math.round(x - w / 2 + 2); };
  await h.open(FLAT);
  await h.one("] to the front", async () => {
    await page.evaluate(() => { window.host.hold = new Promise((ok) => { window.go = ok; }); });
    same("low is in front at first", await over(await mid()), await left("low")); const [x, y, w] = await h.box("top"); await page.mouse.click(x + w / 2 - 4, y); await key("]"); await pause(80);
    same("shown at once", await over(await mid()), await left("top")); await page.evaluate(() => { window.go(); window.host.hold = null; });
  }, async (source) => { same("and drawn", await over(await mid()), await left("top")); report(source.indexOf('"top"') > source.indexOf('"low"'), "it is later in the list", source, "after low"); });
  await h.one("[ to the back", async () => { await key("Escape"); const [x, y, w] = await h.box("low"); await page.mouse.click(x - w / 2 + 4, y); await key("["); }, async () => same("the other is in front", await over(await mid()), await left("top")));

  // ---- the list itself ----
  await h.open(TWO.replace('"Today", (', '"Today", "Between", ('));
  await h.one("dragged to another place", async () => {
    const at = (name) => page.evaluate((name) => { const r = document.querySelector(`.flow-layers [data-does="grip:${name}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, name);
    const from = await at("Today"), to = await at("Planned"); await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(to[0], to[1] - 8, { steps: 5 });
    same("the row goes along", (await rows())[0], "Today*"); await page.mouse.up();
  }, async (source) => { has("the order", source, 'layers: ("Between", ("Planned", (note: "kept")), "Today")'); has("and everything is in the layer it was in", source, '("low", "Lowest", 1, (at: (0pt, 0pt), layer: "Today"))'); same("top first", await rows(), ["Today*", "Planned", "Between"]); });
  await h.one("by the arrow keys", async () => { await page.locator('.flow-layers [data-does="grip:Planned"]').focus(); await key("ArrowDown"); }, async () => { same("one down", await rows(), ["Between", "Planned", "Today*"]); same("the focus stays on it", await page.evaluate(() => document.activeElement.dataset.does), "grip:Planned"); });
  await h.one("renamed by a double click", async () => { await page.dblclick('.flow-layers [data-does="use:Planned"]'); await page.waitForSelector(".flow-layers input"); await page.keyboard.type("Next <i>"); await key("Enter"); }, async (source) => { has("its name", source, '("Next <i>", (note: "kept"))'); has("wherever it is said", source, 'layer: "Next <i>"'); same("as text", await page.locator(".flow-layers i").count(), 0); });
  await page.dblclick('.flow-layers [data-does="use:Planned"]'); await page.keyboard.type("Today"); await key("Enter"); await page.locator(".flow-layer").focus(); has("not to a name that is taken", await text("[role=status]"), "There is a layer called “Today” already");
  await h.one("deleted", async () => { await does("use", "Planned"); has("what will come of it is said", await text("p"), "the 2 things in it will be in “Between”"); await page.click('.flow-layers .row .tool >> text=Delete layer'); }, async (source) => {
    has("its things are in the one below", source, '("top", "Topmost", 2, (at: (30pt, 10pt), layer: "Between"))'); same("and it is gone", [await rows(), await text("[role=status]")], [["Between*", "Today"], "“Planned” is deleted. What was in it is in “Between” now."]);
  });
  { const was = await h.source(); await h.click("low"); await page.locator('.flow-layers [data-does="use:Today"]').focus(); await key("Delete"); await key("r"); same("Delete and letters there are not the picture's", [await h.source() === was, await page.evaluate(() => document.querySelector(".flow-editor").dataset.mode)], [true, ""]); }
  await key("Escape"); same("Escape puts it away", await page.locator(".flow-layers").isVisible(), false);
  await page.context().close();

  // ---- in the writer ----
  await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "Shop.typ", external: true, content: `#flow(kit: "Architecture", key: true, (("web", "Web app", (kind: "app", at: (0pt, 0pt))), ("orders", "Orders", (kind: "service", at: (120pt, 0pt))), ("db", "Orders store", (kind: "db", at: (120pt, 110pt))), ("cache", "Fast store", (kind: "cache", at: (270pt, 0pt), layer: "Planned"))),
  edges: (("web", "orders", (kind: "request")), ("orders", "db", (kind: "request")), ("orders", "cache", (kind: "message", layer: "Planned"))), areas: (("host", "One server", ("web", "orders"), (kind: "host", colour: 2)),), layers: ("Today", "Planned", "Ideas for the year after next"))
` }) });
  const seen = (page) => page.evaluate(() => { const list = document.querySelector(".flow-layers"), r = list.getBoundingClientRect(), on = [...list.querySelectorAll("button")].filter((el) => el.checkVisibility({ visibilityProperty: true })).every((el) => { const b = el.getBoundingClientRect(); return b.left >= r.left && b.right <= r.right + 0.5 && el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); });
    const boxes = [...document.querySelectorAll(".flow-box")].map((el) => el.getBoundingClientRect()).every((b) => b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom); return [list.parentElement.className.split(" ")[0], on, boxes]; });
  for (const theme of ["light", "dark"]) for (const [name, options] of [["1360", { viewport: { width: 1360, height: 800 } }], ["390", { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }]]) {
    const context = await openBrowser().newContext({ ...options, colorScheme: theme }), page = await context.newPage(), w = new Host(page);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next?doc=Shop.typ", { waitUntil: "load" });
    await page.waitForFunction(() => window.vesselNext?.kits?.kit && document.querySelector(".flow-layer")?.checkVisibility(), null, { timeout: 150000 }); await pause(800);
    await page.locator('[data-act="layers"]')[name === "390" ? "tap" : "click"](); await pause(500);
    same(`${name} ${theme}: it is beside the picture, all of it can be pressed, and it covers no box`, await seen(page), ["figure-view", true, true]);
    await pause(1200); await w.shot(`layers-${name}-${theme}`);
    if (name === "390") {
      const sizes = await page.evaluate(() => [...document.querySelectorAll(".flow-layers button")].map((el) => Math.min(el.getBoundingClientRect().height)));
      report(sizes.every((size) => size >= 43.5), "44 px for a finger", sizes, ">= 44");
      await page.locator('[data-does="hide:Planned"]').tap(); await pause(300); same("a tap hides", await page.locator('.flow-box[data-id="cache"]').count(), 0); await page.locator('[data-does="hide:Planned"]').tap(); await pause(300);
    } else if (theme === "light") {
      const rail = await page.evaluate(() => document.querySelector(".figure-tools").getBoundingClientRect().right);
      await page.mouse.move(rail, 400); await page.mouse.down(); await page.mouse.move(rail + 170, 400, { steps: 4 }); await page.mouse.up(); await pause(500);
      same("in a wide strip of tools it stands there", await seen(page), ["figure-tools", true, true]); await pause(1200); await w.shot("layers-rail");
      await page.click('[data-does="hide:Planned"]'); await page.waitForFunction(() => !document.querySelector(".typst-figure-view").shadowRoot?.querySelector("svg")?.textContent.includes("nothing") && window.vesselNext.figureView.drawn.source === window.vesselNext.figureView.source, null, { timeout: 60000 });
      same("hidden, it is gone from the picture", await page.locator('.flow-box[data-id="cache"]').count(), 0); await page.click('[data-does="hide:Planned"]'); await pause(300);
    }
    await context.close();
  }
});
