// Browser test: boundaries, the areas of a flowchart, edited on the picture (static/next/flow-editor.js, flow-scene.js): drawn, put
// round boxes, joined and left by a drag, moved, resized and deleted, with what is shown while Typst has not drawn yet held
// against what it then draws, and where things are and what is on top.
//   node tests/next_flow_boundaries.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { Host, base, errors, has, near, openBrowser, pause, report, run, same, session, until } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

const CLOUD = `#flow((
  ("a", "Alpha", (at: (0pt, 0pt), note: "kept")), // the way in
  ("b", "Beta", (at: (120pt, 0pt))),
  ("c", "Gamma", (at: (300pt, 0pt))),
  ("d", "Delta", (at: (300pt, 140pt))),
), edges: (
  ("a", "b"),
  ("b", "c", "asks"),
), areas: (
  ("cloud", "In the cloud", ("a", "b"), (colour: 2, owner: "us")), // ours
))`;
const NESTED = `#flow((("a", "Alpha", (at: (0pt, 0pt))), ("b", "Beta", (at: (120pt, 0pt))), ("c", "Gamma", (at: (0pt, 180pt))), ("d", "Delta", (at: (260pt, 180pt)))),
  edges: (("a", "b"), ("b", "d"), ("c", "in", "tells")), areas: (("in", "Inner", ("b",)), ("out", "Outer", ("a", "in"), (colour: 4)), ("lone", "Lone", ("d",))))`;

// The frames and titles that are painted in the picture, by Typst or by the page, in pixels: what is seen, not what the overlay says
const painted = (page) => page.evaluate(() => {
  const svg = document.querySelector("#picture").shadowRoot.querySelector("svg"), out = [];
  for (const el of svg.querySelectorAll("path[stroke-width='0.7'], .live rect[rx='7']")) {
    if (!el.checkVisibility()) continue;
    const r = el.getBoundingClientRect();
    if (r.width) out.push([r.x, r.y, r.width, r.height]);
  }
  return out;
});
const apart = (a, b) => (a.length !== b.length ? Infinity : Math.max(0, ...a.map((r) => Math.min(...b.map((q) => Math.max(...r.map((n, j) => Math.abs(n - q[j]))))))));

await run(async (h) => {
  const { page } = h, key = (k) => page.keyboard.press(k), scale = () => h.scale();
  const holds = async (id) => (await h.source()).match(new RegExp(`\\("${id}", "[^"]*", \\(([^)]*)\\)`))?.[1].match(/"[^"]*"/g)?.map((s) => s.slice(1, -1)) ?? [];
  const at = async (id) => (await h.source()).match(new RegExp(`"${id}", [^\\n]*?at: \\((-?\\d+)pt, (-?\\d+)pt\\)`))?.slice(1).map(Number);
  const said = () => page.evaluate(() => document.querySelector(".flow-said").textContent);
  // Like h.one, and what is painted right after it, before Typst has drawn anything, against what Typst then draws
  const live = async (what, act, check) => {
    let off;
    await h.one(what, async () => { await page.evaluate(() => { window.host.pause = 900; }); await act(); await until("an edit", page.waitForFunction((n) => window.host.edits.length > n, 0)); const was = await painted(page); await h.settled("after the edit"); off = [apart(was, await painted(page)), was]; await page.evaluate(() => { window.host.pause = 300; }); }, check);
    report(off[0] < 1.6, `${what}: the frames shown are those then drawn`, off, "< 1.6 px");
  };

  // ---- into one, and out of it ----
  await h.open(CLOUD);
  {
    const inside = await h.area("cloud"), k = await scale();
    same("the source and nothing else is what it goes by", [inside.chosen, inside.lit, (await painted(page)).length], [false, false, 1]);
    await live("a box is dropped in", async () => {
      const from = await h.point("c");
      await h.drag(from, [from[0] - 120 * k, from[1] + 30 * k], { drop: false });
      const far = await h.area("cloud");
      same("not lit while its middle is outside", far.lit, false);
      await page.mouse.move(from[0] - 175 * k, from[1] + 10 * k, { steps: 3 });
      await until("the area to light as the box comes in", page.waitForFunction(() => document.querySelector(".flow-area.target")));
      const lit = await h.area("cloud"), box = await h.box("c");
      report(lit.x + lit.w > box[0] + box[2] / 2 && lit.y + lit.h > box[1] + box[3] / 2, "before it is let go the area is lit and has room for it", [lit, box], "round it");
      near("and is painted there", (await painted(page))[0], [lit.x, lit.y, lit.w, lit.h], 1.5);
      same("and it is said", await said(), "Into In the cloud");
      await h.shot("boundary-into");
      await page.mouse.up();
    }, async (source) => {
      same("it is in", await holds("cloud"), ["a", "b", "c"]);
      has("what is not known here stays", source, '("cloud", "In the cloud", ("a", "b", "c"), (colour: 2, owner: "us")), // ours'); has("and so does the box's", source, 'note: "kept")), // the way in');
      same("nothing is lit any more", (await h.area("cloud")).lit, false);
    });
  }
  await live("a box is dragged out", async () => {
    const from = await h.point("b"), k = await scale();
    await h.drag(from, [from[0], from[1] + 100 * k], { drop: false });
    await pause(60);
    const small = await h.area("cloud"), box = await h.box("b");
    report(small.y + small.h < box[1] - box[3] / 2 && small.w < 130 * k, "it is no longer round it", [small, box], "above it");
    await page.mouse.up();
  }, async () => same("it is out", await holds("cloud"), ["a"]));
  await live("moved a little it stays in", async () => { const from = await h.point("b"), k = await scale(); await h.drag(from, [from[0] + 12 * k, from[1] + 12 * k]); }, async () => same("still in", [await holds("cloud"), await at("b")], [["a", "b"], [132, 12]]));
  await live("with Ctrl it is moved out and stays in", async () => { const from = await h.point("b"), k = await scale(); await h.drag(from, [from[0] + 20 * k, from[1] + 100 * k], { keys: ["Control"] }); }, async () => {
    same("held as before", await holds("cloud"), ["a", "b"]);
    const area = await h.area("cloud"), box = await h.box("b");
    report(area.y + area.h > box[1] + box[3] / 2, "and the area reaches round it", [area, box], "round it");
  });
  await live("the last one can leave", async () => { const from = await h.point("d"), k = await scale(); await h.drag(from, [from[0] - 130 * k, from[1] - 120 * k], { drop: false }); await page.mouse.move(from[0], from[1], { steps: 3 }); await page.mouse.move(from[0] - 240 * k, from[1] - 125 * k, { steps: 3 }); await page.mouse.up(); }, async () => same("several drags of mind are one edit", await holds("cloud"), ["a", "b", "d"]));
  await live("two at once", async () => {
    await h.click("c"); await page.keyboard.down("Shift"); await h.click("d"); await page.keyboard.up("Shift");
    const from = await h.point("c"), k = await scale(); await h.drag(from, [from[0] - 190 * k, from[1] + 5 * k]);
  }, async () => same("the one whose middle is in it joins", [await holds("cloud"), await h.chosen()], [["a", "b", "c"], ["c", "d"]]));

  // ---- the area itself ----
  await live("dragged by its title", async () => {
    const { title } = await h.area("cloud"), k = await scale(), was = await h.box("a"), line = () => page.evaluate(() => { const el = document.querySelector('.flow-arrow[data-arrow^=\'["b","c"\'] .hit'); const p = el.getPointAtLength(0).matrixTransform(el.getScreenCTM()); return [p.x, p.y]; });
    await h.drag(title, [title[0] + 20 * k, title[1] + 100 * k], { drop: false }); await pause(60);
    near("its boxes go along", (await h.box("a")).slice(0, 2), [was[0] + 20 * k, was[1] + 100 * k], 3);
    const now = await h.area("cloud"); near("and what is painted", (await painted(page))[0], [now.x, now.y, now.w, now.h], 1.5);
    await page.mouse.up(); const end = await line(), b = await h.box("b"); report(Math.abs(end[1] - b[1]) < b[3] && Math.abs(end[0] - b[0]) < b[2], "and their arrows", [end, b], "at b");
  }, async (source) => { same("they are written, and it is still round them", [await at("a"), await at("b"), await holds("cloud"), /"cloud"[^\n]*at:/.test(source)], [[20, 100], [140, 100], ["a", "b"], false]); same("it is chosen", await h.chosen(), ["cloud"]); });
  await live("and by its border", async () => { const { border } = await h.area("cloud"), k = await scale(); await h.drag(border, [border[0], border[1] + 60 * k]); }, async () => same("moved", await at("a"), [0, 60]));
  {
    const { x, y, w, h: tall } = await h.area("cloud"), k = await scale(), edits = await h.edits();
    await key("Escape");
    await page.mouse.click(x + w / 2, y + tall - 6 * k); same("a click in it, on nothing, chooses it", await h.chosen(), ["cloud"]);
    await key("Escape");
    await h.drag([x + w / 2, y + tall - 6 * k], [x + 6 * k, y + 22 * k]);
    same("a drag from there is a frame round boxes", await h.chosen(), ["a"]);
    await h.click("a"); same("and a box in it is chosen by a click", await h.chosen(), ["a"]);
    same("nothing of which writes anything", await h.edits() - edits, 0);
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest("[data-part]")?.dataset.part, await h.point("a")); same("the box is on top of it", top, "box");
  }
  await h.click("d"); await key("Escape");
  await live("resized by a corner", async () => {
    await page.mouse.click(...(await h.area("cloud")).title);
    const grip = await page.evaluate(() => { const r = document.querySelector('[data-side="1 1"] .dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), k = await scale();
    await h.drag(grip, [grip[0] + 40 * k, grip[1] + 60 * k]);
  }, async (source) => { has("a frame of its own", source, "size: ("); const area = await h.area("cloud"), box = await h.box("b"), k = await scale(); report(area.x + area.w > box[0] + box[2] / 2 + 45 * k, "wider than it needs", [area, box], "45 pt more"); });
  await h.one("never less than what is in it", async () => {
    await page.mouse.click(...(await h.area("cloud")).title);
    const grip = await page.evaluate(() => { const r = document.querySelector('[data-side="1 0"] .dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), was = await h.area("cloud");
    await h.drag(grip, [grip[0] - 150, grip[1]]); const now = await h.area("cloud"); near("by its side it goes no further than its boxes", [now.x, now.w], [was.x, was.w], 4);
  }, async () => {});

  // ---- areas in areas ----
  await h.open(NESTED);
  await live("an area is dropped in another", async () => {
    const { title } = await h.area("lone"), out = await h.area("out"), lone = await h.area("lone");
    await h.drag(title, [title[0] + out.x + out.w * 0.3 - lone.x - lone.w / 2, title[1] + out.y + out.h * 0.9 - lone.y - lone.h / 2], { drop: false });
    await until("the outer area to light", page.waitForFunction(() => document.querySelector('.flow-area.target')?.dataset.id === "out")); await page.mouse.up();
  }, async () => same("in the outer", [await holds("out"), await holds("lone"), await holds("in")], [["a", "in", "lone"], ["d"], ["b"]]));
  await live("into the inner of two", async () => { const from = await h.point("d"), to = await h.point("b"); await h.drag(from, [to[0] + 6, to[1] + 10]); }, async () => same("the inner has it", [await holds("in"), await holds("out"), await holds("lone")], [["b", "d"], ["a", "in"], []]));
  await live("the outer goes with all that is in it", async () => { const { title } = await h.area("out"), k = await scale(); await h.drag(title, [title[0] + 8 * k, title[1] - 60 * k]); }, async () => { const a = await at("a"), b = await at("b"); same("both boxes", [b[0] - a[0], b[1] - a[1], a[1], await holds("out")], [120, 0, -60, ["a", "in"]]); });
  await h.open(NESTED);
  {
    const was = await h.area("lone");
    await live("the last box of an area taken away", async () => { await h.click("d"); await key("Delete"); }, async () => {
      const now = await h.area("lone"), mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
      near("the empty area stays where it was", mid(now), mid(was), 4);
    });
  }

  // ---- made ----
  await h.open(CLOUD);
  await live("F with boxes chosen", async () => { await h.click("c"); await page.keyboard.down("Shift"); await h.click("d"); await page.keyboard.up("Shift"); await key("f"); await until("the field for the new boundary's title", page.waitForSelector(".flow-words")); await h.shot("boundary-new"); }, async (source) => {
    has("one round them", source, '("new-boundary", "New boundary", ("c", "d"))'); same("its title is being written", await page.evaluate(() => document.activeElement.className), "flow-words"); await key("Escape");
  });
  {
    const edits = await h.edits();
    await h.click("d"); await page.click('.flow-bar-box [data-act="area"]'); await h.words("The bank"); await h.settled("an area from the bar");
    has("the same from the bar, and the title typed", await h.source(), '"The bank", ("d",)'); same("two edits", await h.edits() - edits, 2); await h.undo(); await h.undo();
  }
  await live("F and a drag", async () => {
    await key("Escape"); await key("f"); const c = await h.point("c"), d = await h.point("d"), k = await scale();
    await h.drag([d[0] - 60 * k, d[1] + 40 * k], [c[0] + 60 * k, c[1] - 50 * k], { drop: false }); await pause(60);
    same("what it would hold is lit while it is drawn", await page.evaluate(() => [...document.querySelectorAll(".flow-box.target")].map((el) => el.dataset.id)), ["c", "d"]);
    await page.mouse.up(); await until("the field for the drawn area's title", page.waitForSelector(".flow-words")); await key("Escape");
  }, async (source) => report(/"New boundary", \("c", "d"\), \(at: \(300pt, \d+pt\), size: \(1\d\dpt, 2\d\dpt\)\)/.test(source), "it is as it was drawn, and holds them", source, "c and d, at and size"));
  await live("F and a press", async () => { await page.click('.flow-bar-chart [data-act="area"]'); const a = await h.point("a"), k = await scale(); await page.mouse.click(a[0] + 40 * k, a[1] + 140 * k); await until("the field for the pressed area's title", page.waitForSelector(".flow-words")); await key("Escape"); }, async (source) => { has("an empty one", source, '"New boundary", (), (at: ('); same("the arrow tool is not left on", await page.evaluate(() => document.querySelector(".flow-editor").dataset.mode), ""); });
  await h.open("#flow((), edges: none)");
  await h.one("in an empty chart", async () => { await key("f"); const r = await page.evaluate(() => { const b = document.querySelector(".flow-field").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); await page.mouse.click(...r); await until("the field for the title in an empty chart", page.waitForSelector(".flow-words")); await key("Escape"); }, async (source) => has("one is all there is", source, "areas: (("));

  // ---- the menu ----
  await h.open(CLOUD);
  const choose = async () => { await key("Escape"); await page.mouse.click(...(await h.area("cloud")).title); };
  await h.one("its colour", async () => { await choose(); await h.pick("area", "colour", "5"); }, async (source) => has("colour", source, '(colour: 5, owner: "us")'));
  await live("no background", async () => { await choose(); await h.pick("area", "colour", "none"); }, async (source) => { has("only the line", source, '(colour: 2, owner: "us", fill: none)'); });
  {
    const fills = () => page.evaluate(() => [...document.querySelector("#picture").shadowRoot.querySelectorAll("path[stroke-width='0.7']")].map((el) => el.previousElementSibling.getAttribute("fill")));
    const [red] = await fills(); await choose(); await h.pick("area", "colour", "5"); await h.settled("another colour"); const [green] = await fills();
    report(red !== green && red !== "none", "another colour is another background", [red, green], "two colours"); await h.undo();
  }
  await h.one("its title", async () => { await choose(); await key("Enter"); await h.words("Ours <b>"); }, async (source) => { has("title", source, '("cloud", "Ours <b>", ("a", "b")'); same("which is text", await page.evaluate(() => document.querySelector("#picture").shadowRoot.querySelectorAll("b").length), 0); });
  await live("deleted, what is in it stays", async () => { await choose(); await key("Delete"); }, async (source) => same("only the area is gone", [source.includes('"cloud"'), source.includes('"Alpha"'), source.includes('("b", "c", "asks")')], [false, true, true]));
  await live("deleted with contents", async () => { await choose(); await page.click('.flow-bar-area [data-menu="delete"] button'); await h.shot("boundary-menu"); await page.click('.flow-bar-area [value="delete-all"]'); }, async (source) => same("they go too", ["cloud", "Alpha", "Beta", "Gamma"].map((word) => source.includes(word)), [false, false, false, true]));

  // ---- what is added beside, copies, keys ----
  await live("a side arrow of a box in it", async () => { await page.mouse.click(...await h.hold("b", "bottom")); }, async () => {
    same("the new box joins", await holds("cloud"), ["a", "b", "new-step"]); const area = await h.area("cloud"), box = await h.box("new-step"); report(area.y + area.h > box[1] + box[3] / 2, "and the area has grown round it", [area, box], "round it");
  });
  await live("a box put down in it", async () => { await key("Escape"); await key("r"); const a = await h.point("a"), b = await h.point("b"); await page.mouse.click((a[0] + b[0]) / 2, a[1] + 14); await until("the field for the new box's words", page.waitForSelector(".flow-words")); await key("Escape"); }, async () => same("is in it", await holds("cloud"), ["a", "b", "new-step"]));
  await live("a side arrow of a box outside it keeps out of it", async () => { await page.mouse.click(...await h.hold("c", "left")); }, async () => {
    const area = await h.area("cloud"), box = await h.box("new-step"); same("it is not in it, and not on it", [await holds("cloud"), area.x + area.w < box[0] - box[2] / 2], [["a", "b"], true]);
  });
  await live("a copy of all of it", async () => { await choose(); await key("Control+d"); }, async (source) => { has("its text over again", source, '("cloud-2", "In the cloud", ("a-2", "b-2"), (colour: 2, owner: "us"))'); has("its arrows", source, '("a-2", "b-2")'); same("chosen", await h.chosen(), ["cloud-2"]); });
  await live("a copy by Alt", async () => { const { title } = await h.area("cloud"), k = await scale(); await h.drag(title, [title[0], title[1] + 130 * k], { keys: ["Alt"], drop: false }); await until("the copy under the pointer", page.waitForSelector(".flow-copy")); await page.keyboard.down("Alt"); await page.mouse.move(title[0], title[1] + 131 * k); await page.mouse.up(); await page.keyboard.up("Alt"); }, async (source) => { has("a second", source, '("cloud-2", '); same("the first is where it was", await at("a"), [0, 0]); });
  await live("the arrow keys move it", async () => { await choose(); await page.keyboard.down("ArrowDown"); await page.keyboard.down("ArrowDown"); await page.keyboard.up("ArrowDown"); }, async () => same("all of it, by one edit for as long as a key is held", [await at("a"), await at("b"), await holds("cloud")], [[0, 8], [120, 8], ["a", "b"]]));
  await live("an arrow to its border", async () => { const { border } = await h.area("cloud"); await h.drag(await h.hold("d", "left"), border); }, async (source) => has("joins it", source, '("d", "cloud"'));

  // ---- a chart the layout places ----
  const PLAIN = '#flow((("a", "One"), ("b", "Two"), ("c", "Three"), ("d", "Four")), edges: (("a", "b"), ("b", "c"), ("c", "d", "word"), ("host", "d")), areas: (("host", "A host with a long title", ("b",)),))';
  await h.open(PLAIN);
  await live("one that has no places", async () => { const { title } = await h.area("host"), k = await scale(); await h.drag(title, [title[0], title[1] + 90 * k]); }, async (source) => same("it holds what it held", [await holds("host"), !!(await at("b"))], [["b"], true]));
  await live("joined there, nothing else moves", async () => { const from = await h.point("c"), to = await h.point("b"), was = [await h.point("a"), await h.point("d")]; await h.drag(from, [to[0] + 12, to[1] + 12]); await h.settled("joined by a drag"); near("a and d", [await h.point("a"), await h.point("d")].flat(), was.flat(), 2); }, async () => same("in", await holds("host"), ["b", "c"]));
  await h.one("arranged again", async () => { await h.pick("chart", "chart", "arrange:down"); }, async (source) => has("down", source, 'dir: "down"'));
  await page.context().close();

  // ---- a finger ----
  {
    const t = await session({ hasTouch: true, isMobile: true, viewport: { width: 420, height: 800 } }), cdp = await t.page.context().newCDPSession(t.page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const swipe = async ([x, y], dx, dy) => { await touch("touchStart", x, y); for (let i = 1; i <= 8; i++) { await touch("touchMove", x + dx * i / 8, y + dy * i / 8); await pause(16); } await touch("touchEnd"); };
    await t.open(CLOUD);
    const area = await t.area("cloud"), a = await t.point("a"), b = await t.point("b");
    await t.page.touchscreen.tap((a[0] + b[0]) / 2, area.y + area.h - 3);
    same("a tap in it chooses it", await t.chosen(), ["cloud"]);
    await t.shot("boundary-touch");
    await swipe((await t.area("cloud")).title, 10, 60); await t.settled("an area dragged by a finger");
    report((await t.source()).includes("at: (") && !(await t.source()).includes('"Alpha", (at: (0pt, 0pt)'), "chosen, it is dragged by its title", await t.source(), "a moved");
    same("all of it", (await t.source()).includes('("cloud", "In the cloud", ("a", "b")'), true);
    await t.page.context().close();
  }

  // ---- in the writer, with a kit ----
  {
    const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
    await send("PUT", "api/doc", { path: "Shop.typ", content: `#flow(kit: "Architecture", key: true, (("web", "Web app", (kind: "app", at: (0pt, 0pt))), ("orders", "Orders", (kind: "service", at: (120pt, 0pt))), ("db", "Orders store", (kind: "db", at: (120pt, 110pt))), ("pay", "Payments", (kind: "outside", at: (270pt, 0pt)))),
  edges: (("web", "orders", (kind: "request")), ("orders", "db", (kind: "request")), ("orders", "pay", (kind: "request"))), areas: (("host", "One server", ("web", "orders"), (kind: "host")),))\n`, external: true });
    for (const theme of ["light", "dark"]) for (const [name, options] of [["1360", { viewport: { width: 1360, height: 800 } }], ["390", { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }]]) {
      const context = await openBrowser().newContext({ ...options, colorScheme: theme }), page = await context.newPage(), w = new Host(page);
      page.on("pageerror", (e) => errors.push(e.message));
      await until(`${name} ${theme}: the writer to load`, page.goto(base + "next?doc=Shop.typ", { waitUntil: "load" }));
      await until(`${name} ${theme}: the kit and the chart`, page.waitForFunction(() => window.vesselNext?.kits?.kit && document.querySelector(".flow-layer")?.checkVisibility(), null, { timeout: 150000 })); await pause(1500);
      const text = () => page.evaluate(() => window.vesselNext.figureView.source), from = await w.point("db"), to = await w.point("orders"), cdp = await context.newCDPSession(page);
      if (name === "1360") { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(to[0] + 20, to[1] + 20, { steps: 5 }); }
      else {
        const touch = (type, [x, y]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
        await page.touchscreen.tap(...from); await pause(500); await touch("touchStart", from); for (let i = 1; i <= 6; i++) { await touch("touchMove", from.map((n, j) => n + (to[j] + 16 - n) * i / 6)); await pause(16); }
      }
      await until(`${name} ${theme}: the area to light`, page.waitForFunction(() => document.querySelector(".flow-area.target"))); await pause(100);
      await w.shot(`boundary-${name}-${theme}`);
      if (name === "1360") await page.mouse.up(); else await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      has(`${name} ${theme}: dropped in`, await text(), '("web", "orders", "db"), (kind: "host")');
      if (name === "1360" && theme === "light") {
        await page.keyboard.press("Escape"); await page.mouse.click(...(await w.area("host")).title);
        await page.click('.flow-bar-area [data-menu="kind"] button'); await page.click('.flow-bar-area [value="external"]'); has("a kind of the kit's", await text(), '(kind: "external")');
        same("the tool says what it is, in the strip of tools", await page.evaluate(() => { const b = document.querySelector('.figure-tools [data-act="area"]'), r = b.getBoundingClientRect(), rail = document.querySelector(".figure-tools").getBoundingClientRect(); return [b.textContent, r.left >= rail.left && r.right <= rail.right && b.scrollWidth <= b.clientWidth, document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest("button") === b]; }), ["Boundary", true, true]);
        const rail = await page.evaluate(() => document.querySelector(".figure-tools").getBoundingClientRect().right);
        const grip = [rail, 400]; await page.mouse.move(...grip); await page.mouse.down(); await page.mouse.move(rail + 200, 400, { steps: 4 }); await page.mouse.up(); await pause(400); await w.shot("boundary-wide-rail");
      }
      await send("PUT", "api/doc", { path: "Shop.typ", content: (await text()).replace('"orders", "db"), (kind: "external")', '"orders"), (kind: "host")').replace('"orders", "db"), (kind: "host")', '"orders"), (kind: "host")').replace(/"Orders store", \(kind: "db", at: \([^)]*\)/, '"Orders store", (kind: "db", at: (120pt, 110pt)'), external: true });
      await pause(300); await context.close();
    }
  }
});
