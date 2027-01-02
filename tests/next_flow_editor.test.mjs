// Browser test: editing a flowchart on its picture (static/next/flow-editor.js, flow-picture.js, flow-bar.js) in a small host
// page (tests/pages/flow_host.html), with the real renderer: every action's source, the picture drawn again, the choice
// kept and undo as one step. Skips when typst is not installed.
//   node tests/next_flow_editor.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { CHAIN, CHART, FAR, Host, base, errors, has, near, openBrowser, parts, pause, report, run, same, session, until } from "./flow_browser.mjs";

const argv = process.argv.slice(2);      // tools/browser_tests.sh looks for this: a playwright-core folder and a Chromium
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

await run(async (h) => {
  const { page } = h;

  // ---- what is where ----
  await h.open(CHART);
  for (const dir of ["right", "down", "left", "up"]) {
    await h.open(CHART.replace(/\)$/, `, dir: "${dir}")`));
    report((await parts(page)).length === 4 && (await parts(page)).every((off) => off < 1.2), `going ${dir}, each box of the overlay is on its box in the picture`, await parts(page), "all < 1.2");
  }
  await h.open(CHART);
  await page.evaluate(() => { document.querySelector("#stage").style.width = "240px"; });
  let offs;
  for (let i = 0; i < 100; i++) { offs = await parts(page); if (offs.every((off) => off < 1.2)) break; await pause(20); }      // the overlay hears of it a frame later
  report(offs.every((off) => off < 1.2) && (await h.scale()) < 1.1, "and in a narrow place", [offs, await h.scale()], "all < 1.2");
  await page.evaluate(() => { document.querySelector("#stage").style.width = ""; document.querySelector("#stage").style.transform = "scale(1.3)"; window.host.editor.refresh(); });
  report((await parts(page)).every((off) => off < 1.6), "and under a zoom", await parts(page), "all < 1.6");
  await page.evaluate(() => { document.querySelector("#stage").style.transform = ""; window.host.editor.refresh(); });

  // ---- a box ----
  await h.open(CHART);
  await h.click("b");
  same("a click chooses a box, and its bar comes", [await h.chosen(), await page.locator(".flow-bar-box").isVisible(), await page.locator(".flow-bar-arrow").isVisible()], [["b"], true, false]);
  await h.shot("chosen");
  await h.one("rename by double click", async () => { await page.mouse.dblclick(...await h.point("c")); await h.words('Go <b>on</b> "now"'); }, async (source) => {
    has("rename: the source", source, '("c", "Go <b>on</b> \\"now\\"")');
    same("rename: still chosen", await h.chosen(), ["c"]);
  });
  await h.one("rename by Enter", async () => { await h.click("a"); await page.keyboard.press("Enter"); await h.words("Begin"); }, async (source) => has("the comment beside it stays", source, '("a", "Begin", "pill"), // the way in'));
  await h.click("a"); await page.keyboard.press("Enter"); await until("the field for the words, before Escape", page.waitForSelector(".flow-words")); await page.keyboard.type("no"); await page.keyboard.press("Escape");
  same("Escape leaves the name as it was", [await h.source(), await page.locator(".flow-words").count(), await h.chosen()], [CHART, 0, ["a"]]);
  await h.one("shape", async () => { await h.click("c"); await h.pick("box", "shape", "db"); }, async (source) => { has("shape: the source", source, '("c", "Carry on", "db")'); same("shape: still chosen", await h.chosen(), ["c"]); });
  await h.one("colour", async () => { await h.click("b"); await h.pick("box", "colour", "4"); }, async (source) => has("colour: the source, and the key it does not know", source, '("b", "Is it fine?", "diamond", 4, (kind: "question"))'));
  await h.one("delete by key", async () => { await h.click("d"); await page.keyboard.press("Delete"); }, async (source) => {
    same("delete: the box and its arrow", [source.includes('"d"'), source.includes('("b", "c", "yes")')], [false, true]);
    same("delete: nothing is chosen", await h.chosen(), []);
  });
  await h.one("connect by the bar", async () => { await h.click("c"); await h.act("connect"); await h.click("d"); }, async (source) => { has("connect: the source", source, '("c", "d"),'); same("connect: the new arrow is chosen", await h.arrow(), "c>d"); });
  await h.click("c"); await h.act("connect"); await page.keyboard.press("Escape");
  same("Escape lets go of a connection", [await h.source(), await page.evaluate(() => document.querySelector(".flow-editor").dataset.mode), await h.chosen()], [CHART, "", ["c"]]);
  {
    await h.click("a");
    await h.act("after");
    await until("add after: the field to name the new box", page.waitForSelector(".flow-words"));
    has("add after: a box and its arrow", await h.source(), '("new-step", "New step", (at: (');
    has("add after: from the one chosen", await h.source(), '("a", "new-step"),');
    same("add after: the new one is chosen, and can be named at once", [await h.chosen(), await page.evaluate(() => document.activeElement.value)], [["new-step"], "New step"]);
    await h.words("Look first");
    await h.settled("add after: named");
    has("add after: named", await h.source(), '("new-step", "Look first", (at: (');
    await h.undo(); await h.undo();
    same("add after: two undos", await h.source(), CHART);
  }
  await h.open(CHAIN);
  await h.click("a"); await h.act("after"); await until("add after in a chain: the field to name the new box", page.waitForSelector(".flow-words", { timeout: 60000 })); await page.keyboard.press("Escape");
  has("in a chain the arrows are written out", await h.source(), 'edges: (("a", "b"), ("b", "c"), ("a", "new-step"),)');

  // the bar keeps off the other boxes where there is room beside them
  await h.open('#flow(dir: "down", (("a", "One row"), ("b", "Another row"), ("c", "The lowest row")))');
  for (const id of ["a", "b", "c"]) {
    await page.keyboard.press("Escape"); await h.click(id);
    same(`the bar of ${id} covers no box`, await page.evaluate(() => {
      const bar = document.querySelector(".flow-bar-box").getBoundingClientRect();
      return [...document.querySelectorAll(".flow-box")].filter((el) => { const r = el.getBoundingClientRect(); return r.left < bar.right && r.right > bar.left && r.top < bar.bottom && r.bottom > bar.top; }).map((el) => el.dataset.id);
    }), []);
  }

  // ---- an arrow ----
  await h.open(CHART);
  await h.clickArrow("b", "c");
  same("a click chooses an arrow", [await h.arrow(), await h.chosen(), await page.locator(".flow-bar-arrow").isVisible()], ["b>c", [], true]);
  await h.shot("arrow");
  await h.one("an arrow's text", async () => { await h.clickArrow("a", "b"); await page.keyboard.press("Enter"); await h.words("first"); }, async (source) => { has("text: the source", source, '("a", "b", "first"),'); same("text: still chosen", await h.arrow(), "a>b"); });
  await h.one("its text by double click", async () => { const at = await page.evaluate(() => { const r = document.querySelectorAll(".flow-arrow rect")[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await page.mouse.dblclick(...at); await h.words("never"); },
    async (source) => has("by double click: the source", source, '("b", "d", "never", "dashed")'));
  for (const [menu, value, want] of [["heads", "both", '("b", "c", "yes", "both")'], ["heads", "none", '("b", "c", "yes", "plain")'], ["heads", "start", '("b", "c", "yes", (heads: "start"))'], ["heads", "swap", '("c", "b", "yes")'],
    ["line", "dashed", '("b", "c", "yes", "dashed")'], ["line", "dotted", '("b", "c", "yes", (line: "dotted"))'], ["width", "thick", '("b", "c", "yes", (width: 2.5pt))'], ["colour", "3", '("b", "c", "yes", (colour: 3))']]) {
    await h.one(`arrow ${menu} ${value}`, async () => { await h.clickArrow("b", "c"); await h.pick("arrow", menu, value); }, async (source) => {
      has(`arrow ${menu} ${value}: the source`, source, want);
      same(`arrow ${menu} ${value}: still chosen`, await h.arrow(), value === "swap" ? "c>b" : "b>c");
    });
  }
  await h.one("delete an arrow", async () => { await h.clickArrow("b", "d"); await h.act("delete"); }, async (source) => same("delete an arrow: the source", [source.includes('"no"'), source.includes('("d", "Stop", "pill", 6')], [false, true]));
  await h.one("direction", async () => { await h.pick("chart", "chart", "arrange:down"); }, async (source) => has("direction: the source", source, '), dir: "down")'));

  // ---- moving ----
  await h.open(CHART);
  {
    const before = { a: await h.box("a"), c: await h.box("c"), d: await h.box("d") }, k = await h.scale(), start = await h.point("c"), renders = await page.evaluate(() => window.host.renders);
    const drawn = () => page.evaluate(() => { const r = [...document.querySelector("#picture").shadowRoot.querySelectorAll('path[stroke="#1f5fa8"]')][0].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await h.drag(start, [start[0] + 20 * k, start[1] - 63 * k], { drop: false });
    await until("the dragged box to follow the pointer", page.waitForFunction((y) => document.querySelector('.flow-box[data-id="c"]').getBoundingClientRect().y < y - 40, before.c[1] - before.c[3] / 2));
    near("while it is dragged the box itself is under the pointer", await drawn(), (await h.box("c")).slice(0, 2), 0.5);
    same("and there is no edit, no new drawing and no bar", await page.evaluate(() => [window.host.edits.length, window.host.renders, [...document.querySelectorAll(".flow-bar-box, .flow-bar-arrow")].some((el) => el.checkVisibility())]), [0, renders, false]);
    await h.shot("dragging");
    await page.mouse.up();
    const dropped = await h.box("c");
    same("on letting go there is one edit", await h.edits(), 1);
    has("the first drag places only the box that was dragged", (await h.source()).replace(/\(at: \(\d+pt, -\d+pt\)\)/, "PLACE"), '("c", "Carry on", PLACE),');
    same("on the grid of 4pt", (await h.source()).match(/at: \((\d+)pt, -(\d+)pt\)/).slice(1).map((n) => n % 4), [0, 0]);
    await h.settled("the first drag");
    same("it is still chosen when it has been drawn", await h.chosen(), ["c"]);
    const a = await h.box("a"), c = await h.box("c"), d = await h.box("d"), apart = (p, q) => [p[0] - q[0], p[1] - q[1]];
    near("the box is where it was let go, from the others", apart(c, a), [dropped[0] - before.a[0], dropped[1] - before.a[1]]);
    near("the others have not moved", apart(d, a), apart(before.d, before.a));
    await h.shot("moved");
    await h.undo();
    same("a drag is one undo", await h.source(), CHART);
  }
  await page.keyboard.press("Escape");
  await h.one("a drag that lets nothing snap", async () => { const at = await h.point("d"), k = await h.scale(); await h.drag(at, [at[0] + 33 * k, at[1] + 17 * k], { keys: ["Control"] }); }, async (source) => has("Ctrl: whole points, off the grid", source, '"pill", 6, (at: ('));
  await h.drag(await h.point("c"), [600, 500], { drop: false }); await page.keyboard.press("Escape"); await page.mouse.up();
  same("Escape gives a drag up", await h.source(), CHART);
  report((await parts(page)).every((off) => off < 1.6), "and the box is back", await parts(page), "all < 1.6");

  await h.open(FAR);
  {
    const k = await h.scale(), c = await h.point("c");
    await h.drag(c, [c[0] - 119.6 * k, c[1] + 20 * k], { drop: false });
    same("near another box's middle a guide line shows", (await page.locator(".flow-guide").count()) > 0, true);
    await h.shot("guides");
    await page.mouse.up();
    await h.settled("a drag to a guide line");
    has("and the box lines up with it", await h.source(), '("c", "Gamma", (at: (0pt, 180pt)))');
    const off = await h.point("c");
    await h.drag(off, [off[0] + 3 * k, off[1] + 5 * k], { keys: ["Control"] });
    await h.settled("a drag with Ctrl by the guide line");
    has("with Ctrl it does not", await h.source(), '("c", "Gamma", (at: (3pt, 185pt)))');
  }
  {      // a row of other shapes and odd sizes, let go a little off: level all the same
    await h.open('#flow((("gate", "Is it signed?", "diamond", (at: (34pt, 50pt))), ("orders", "Orders", (at: (188pt, 91pt))), ("queue", "Queue", "chevron", (at: (324pt, 87pt))), ("worker", "Worker", "hex", (at: (412pt, 95pt), size: (61pt, 23pt))), ("post", "Post office", "house", (at: (516pt, 99pt)))), edges: (("gate", "orders"), ("orders", "queue"), ("queue", "worker"), ("worker", "post")))');
    const k = await h.scale(), from = { orders: 91, queue: 87, worker: 95, post: 99 }, off = { orders: 1.2, queue: -1.4, worker: 2.1, post: -2.3 };
    for (const id of ["orders", "queue", "worker", "post"]) {
      await page.keyboard.press("Escape");
      const [x, y] = await h.point(id);
      await h.drag([x, y], [x + 0.5, y + (50 - from[id] + off[id]) * k]);
    }
    same("boxes lined up by hand have the very same number", [...(await h.source()).matchAll(/at: \(-?\d+pt, (-?\d+)pt\)/g)].map((m) => Number(m[1])), [50, 50, 50, 50, 50]);
    await h.settled("boxes lined up by hand");
  }
  await h.open(FAR);
  await h.one("a nudge", async () => { await h.click("b"); await page.keyboard.press("ArrowRight"); }, async (source) => { has("a nudge is 4pt", source, '("b", "Beta", (at: (204pt, 0pt)))'); same("a nudge: still chosen", await h.chosen(), ["b"]); });
  await h.one("a small one", async () => { await h.click("b"); await page.keyboard.press("Shift+ArrowUp"); }, async (source) => has("with Shift 1pt", source, '("b", "Beta", (at: (200pt, -1pt)))'));
  await h.one("a held key", async () => { await h.click("b"); for (let i = 0; i < 5; i++) await page.keyboard.down("ArrowDown"); await page.keyboard.up("ArrowDown"); }, async (source) => has("a held key is one edit", source, '("b", "Beta", (at: (200pt, 20pt)))'));

  // ---- the keyboard ----
  await h.open(CHART);
  await page.locator(".flow-layer").focus();
  const walk = [];
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab"]) { await page.keyboard.press(key); walk.push((await h.chosen())[0]); }
  same("Tab goes from box to box", walk, ["a", "b", "c", "b"]);
  same("and what is chosen is said", await page.textContent(".flow-said"), "Is it fine?, chosen");
  await page.keyboard.press("Escape");
  same("Escape lets go", await h.chosen(), []);
  await h.one("connect by the keys", async () => { await h.click("d"); await h.act("connect"); await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); }, async (source) => has("by the keys: the source", source, '("d", "a"),'));

  // ---- arrows from point to point ----
  await h.open(FAR);
  await h.one("pull an arrow to a point", async () => {
    const from = await h.hold("c", "top"), to = await h.point("b", 0, 1);
    await h.drag(from, to, { drop: false });
    same("a live arrow follows, and the points of the other box show", [await page.locator(".flow-pull").count(), await page.locator(".flow-hold").count()], [1, 8]);
    await h.shot("pull");
    await page.mouse.up();
  }, async (source) => { has("to a point: the source", source, '("c", "b", (from: "top", to: "bottom")),'); same("to a point: the arrow is chosen", await h.arrow(), "c>b"); await h.shot("points"); });
  await h.one("pull an arrow to a box", async () => { await h.drag(await h.hold("c", "left"), await h.point("a")); }, async (source) => has("to the box itself: auto", source, '("c", "a", (from: "left")),'));
  await h.one("pull an arrow to nothing, and add a box", async () => {
    const [x, y] = await h.point("c"), k = await h.scale();
    await h.drag(await h.hold("c", "right"), [x + 140 * k, y - 40 * k]);
    await page.click('.flow-drop [value="box"]');
  }, async (source) => {
    has("to nothing: a box there", source, '("new-step", "New step", (at: (260pt, 120pt)))');
    has("to nothing: joined", source, '("c", "new-step", (from: "right")),');
    await page.keyboard.press("Escape");
  });
  await h.drag(await h.hold("c", "right"), [900, 600]); await until("an arrow pulled to nothing: the offer of a box", page.waitForSelector('.flow-drop [value="box"]')); await page.keyboard.press("Escape");
  await until("the pulled arrow to go after Escape", page.waitForFunction(() => !document.querySelector(".flow-pull")));
  same("or nothing", await h.source(), FAR);
  const end = (which) => page.evaluate((which) => { const r = document.querySelector(`[data-end="${which}"] .dot`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, which);
  await h.one("an arrow's end to another box", async () => { await h.clickArrow("a", "b"); await h.drag(await end("to"), await h.point("c", -1, 0)); }, async (source) => { has("an end: the source", source, '("a", "c", (to: "left"))'); same("an end: still chosen", await h.arrow(), "a>c"); });
  await h.one("and its start to another point", async () => { await h.clickArrow("a", "b"); await h.drag(await end("from"), await h.point("a", 0, -1)); }, async (source) => has("a start: the source", source, '("a", "b", (from: "top"))'));

  // ---- the arrows at a box's sides ----
  {
    await h.open('#flow((("a", "Alpha", "hex", 3, (at: (0pt, 0pt))), ("b", "Beta", (at: (200pt, 0pt))), ("c", "Gamma", (at: (0pt, 90pt)))), edges: none)');
    await h.click("a");
    const seen = await page.evaluate(() => {
      const at = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }, apart = (p, q) => p.r <= q.l || q.r <= p.l || p.b <= q.t || q.b <= p.t;
      const sides = [...document.querySelectorAll(".flow-side")].map((el) => at(el.querySelector(".dot"))), boxes = [...document.querySelectorAll(".flow-box")].map(at), rest = [...document.querySelectorAll(".flow-hold:not(.flow-side) .dot, .flow-grip .dot")].map(at);
      const top = [...document.querySelectorAll(".flow-side")].map((el) => { const r = el.querySelector(".dot").getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".flow-side") === el; });
      return [sides.length, sides.every((s) => boxes.every((b) => apart(s, b)) && rest.every((o) => apart(s, o))), top.every(Boolean)];
    });
    same("there are four, clear of every box, grip and point, with nothing over them", seen, [4, true, true]);
    await h.shot("sides");
    await h.one("a click on one", async () => { await page.mouse.click(...await h.hold("b", "bottom")); }, async (source) => {
      has("adds a joined box there, level with it", source, '"New step", (at: (200pt, '); has("which is joined", source, 'edges: (("b", "new-step"),)'); same("and chosen, with its own arrows", [await h.chosen(), await page.locator(".flow-side").count() >= 4], [["new-step"], true]);
    });
    await h.one("of the same kind", async () => { await page.mouse.click(...await h.hold("a", "left")); }, async (source) => has("the same shape and colour", source, '("new-step", "New step", "hex", 3, (at: (-'));
    await h.one("where a box stands", async () => { await page.mouse.click(...await h.hold("a", "bottom")); }, async (source) => same("it is joined to that one", [source.includes("new-step"), source.includes('edges: (("a", "c"),)')], [false, true]));
    await h.one("and dragged", async () => { await h.drag(await h.hold("a", "bottom"), await h.point("b")); }, async (source) => has("it pulls an arrow as ever", source, '("a", "b", (from: "bottom"))'));
  }

  // ---- text, and things put at a point ----
  await h.open(FAR);
  await page.keyboard.press("Escape");
  await h.one("text at a point", async () => { await h.act("text"); const [x, y] = await h.point("a"), k = await h.scale(); await page.mouse.click(x + 40 * k, y + 100 * k); }, async (source) => {
    has("text: the source", source, '("some-words", "Some words", "text", (at: (40pt, 100pt)))');
    await page.keyboard.press("Escape");
  });
  {
    const [x, y] = await h.point("a"), k = await h.scale();
    const id = await page.evaluate(([x, y]) => window.host.editor.addAt(x, y, { label: "Users", shape: "db", colour: 3, size: [80, 40], keys: { kind: "database" } }), [x + 60 * k, y + 80 * k]);
    await h.settled("addAt");
    has("addAt puts a full description at a point", await h.source(), '("users", "Users", "db", 3, (kind: "database", at: (60pt, 80pt), size: (80pt, 40pt)))');
    same("and it is chosen, and joined to nothing", [id, await h.chosen(), (await h.source()).endsWith('edges: (("a", "b"),))')], ["users", ["users"], true]);
  }
  await h.open("#flow(())");
  await page.evaluate(() => { const r = document.querySelector(".flow-layer").getBoundingClientRect(); window.host.editor.addAt(r.x + 30, r.y + 30, { label: "One" }); });
  await h.settled("addAt on an empty chart");
  has("on an empty chart too", await h.source(), '#flow((("one", "One", (at: (');
  has("which then chains nothing", await h.source(), "edges: none)");
  await h.open("#flow(())");
  await h.act("add");
  { const r = await page.evaluate(() => { const r = document.querySelector(".flow-layer").getBoundingClientRect(); return [r.x, r.y]; }); await page.mouse.click(r[0] + 60, r[1] + 40); }
  await until("a first box from the bar: the field to name it", page.waitForSelector(".flow-words", { timeout: 60000 })); await h.words("First"); await h.settled("a first box from the bar");
  has("a first box from the bar", await h.source(), '("new-step", "First", (at: (');

  // ---- resizing ----
  const grip = (side) => page.evaluate((side) => { const r = document.querySelector(`[data-side="${side}"] .dot`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, side);
  await h.open(FAR);
  await h.one("resize by an edge", async () => {
    await h.click("c");
    const before = await h.box("c"), at = await grip("1 0"), k = await h.scale();
    await h.drag(at, [at[0] + 41 * k, at[1] + 3], { drop: false });
    const live = await h.box("c");
    near("the other edge stays", [live[0] - live[2] / 2], [before[0] - before[2] / 2], 1.5 * k);
    report(live[2] > before[2] + 35 * k, "and this one follows", live, before);
    await h.shot("resizing");
    await page.mouse.up();
  }, async (source) => {
    report(/\("c", "Gamma", \(at: \(1\d\dpt, 160pt\), size: \(\d+pt, \d+pt\)\)\)/.test(source), "resize: the source", source, "at and size of c");
    same("resize: still chosen", await h.chosen(), ["c"]);
  });
  await h.one("resize by a corner", async () => { await h.click("b"); const at = await grip("-1 -1"), k = await h.scale(); await h.drag(at, [at[0] - 30 * k, at[1] - 22 * k]); }, async (source) => {
    const [, x, y, w, height] = source.match(/"Beta", \(at: \((-?\d+)pt, (-?\d+)pt\), size: \((\d+)pt, (\d+)pt\)/)?.map(Number) ?? [];
    report(x < 190 && y < -5 && w > 55 && height > 36 && w % 2 === 0 && height % 2 === 0, "a corner: both ways", [x, y, w, height], "up and to the left");
  });
  await h.click("c");
  { const at = await grip("1 1"), k = await h.scale(), before = await h.box("c"); await h.drag(at, [at[0] - 200 * k, at[1] - 200 * k]); await h.settled("resized to less than its words"); const after = await h.box("c"); near("never smaller than its words", [after[2], after[3]], [before[2], before[3]], 3 * k); }

  // ---- several, and back to automatic ----
  await h.open(FAR);
  await h.one("move two together", async () => {
    await h.click("a");
    await page.keyboard.down("Shift"); await h.click("c"); await page.keyboard.up("Shift");
    same("Shift adds to the choice", await h.chosen(), ["a", "c"]);
    const at = await h.point("a"), k = await h.scale();
    await h.drag(at, [at[0] + 40 * k, at[1] + 28 * k], { keys: [] });
  }, async (source) => { 
    const [ax, ay, cx, cy] = [...source.matchAll(/"(?:Alpha|Gamma)", \(at: \((-?\d+)pt, (-?\d+)pt/g)].flatMap((m) => m.slice(1).map(Number));
    near("two: both by the same", [cx - ax, cy - ay], [120, 160], 0); near("two: to where they were taken", [ax, ay], [40, 28], 4); same("two: still chosen", await h.chosen(), ["a", "c"]); });
  {
    const a = await h.box("a"), b = await h.box("b");
    await page.keyboard.press("Escape");
    await h.drag([a[0] - a[2] / 2 - 4, a[1] + a[3] / 2 + 22], [b[0] + 4, b[1] - 2], { drop: false });
    await h.shot("band");
    await page.mouse.up();
    same("a rectangle on empty space chooses what it touches", await h.chosen(), ["a", "b"]);
  }
  await h.one("release two of them", async () => { await h.act("release"); }, async (source) => same("release: only theirs", (source.match(/at:/g) ?? []).length, 1));
  await h.one("arranged again the way it runs", async () => { await h.pick("chart", "chart", "arrange:right"); }, async (source) => same("arranged: all of them given back, and nothing else", source, '#flow((("a", "Alpha"), ("b", "Beta"), ("c", "Gamma")), edges: (("a", "b"),))'));
  await h.open(FAR.replace("(at: (200pt, 0pt))", "(at: (200pt, 0pt), size: (90pt, 50pt))"));
  const k = await h.scale();
  await h.one("arranged another way", async () => { await h.pick("chart", "chart", "arrange:down"); }, async (source) => {
    same("another way: every place goes, and the direction is there", [source.includes("at:"), source.includes('dir: "down")')], [false, true]);
    has("the size that was set stays", source, '("b", "Beta", (size: (90pt, 50pt)))'); near("and is the one it is drawn at", (await h.box("b")).slice(2).map((n) => n / k), [93, 53], 1);
    const [a, b] = [await h.box("a"), await h.box("b")];
    report(b[1] > a[1] + a[3] && Math.abs(a[0] - b[0]) < 3, "and it does run down", [a, b], "b under a");
    same("in sight", await page.evaluate(() => [...document.querySelectorAll(".flow-box")].every((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })), true);
  });
  await h.one("and up", async () => { await h.pick("chart", "chart", "arrange:up"); }, async () => { const [a, b] = [await h.box("a"), await h.box("b")]; report(b[1] < a[1] - a[3], "up: b over a", [a, b], "above"); });
  await h.open(FAR);
  await h.click("b");
  await h.one("release one", async () => { await h.act("release"); }, async (source) => has("release one: the source", source, '("b", "Beta"), ("c"'));

  // a chart that is partly placed keeps still when something is added
  await h.open('#flow((("a", "One"), ("b", "Two"), ("c", "Three", (at: (60pt, 90pt)))), edges: (("a", "b"),))');
  await h.one("an arrow between a placed box and an automatic one", async () => { await h.drag(await h.hold("c", "top"), await h.point("a")); }, async (source) => {
    same("the automatic ones are placed where they were", [(source.match(/at:/g) ?? []).length, source.includes('("a", "One", (at: (0pt, -20pt)))')], [3, true]);
  });

  // ---- what cannot be read, and what was not touched ----
  for (const [source, why] of [['#let ns = (("a", "A"), ("b", "B"))\n#flow(ns)', "its boxes come from somewhere else"], ['#timeline(("1", "a"), ("2", "b"))', "there is no flowchart in it"],
    ['#for i in (1, 2) { flow((("a", "A"), ("b", "B"))) }', "its flowchart is drawn from inside other code"]]) {
    await h.open(source);
    same("a figure it cannot read says so in a sentence, with no overlay", [await page.textContent(".flow-off"), await page.locator(".flow-off").isVisible(), await page.locator(".flow-editor").isVisible()],
      [`This figure is edited in its source: ${why}.`, true, false]);
  }
  await h.open('#let twice(x) = x + x\n#twice(flow((("a", "A"), ("b", "B"))))');
  same("nor one that is drawn twice", [await page.locator(".flow-editor").isVisible(), (await page.textContent(".flow-off")).includes("does not say which box is which")], [false, true]);
  await h.open(CHART);
  same("and the next one can be edited again", [await page.locator(".flow-off").isVisible(), await page.locator(".flow-editor").isVisible()], [false, true]);
  await page.fill("#source", CHART + " #oops(");
  await until("the editor to go from a source that does not parse", page.waitForFunction(() => !document.querySelector(".flow-editor").checkVisibility()));
  await page.fill("#source", CHART); await h.settled("the source mended");
  await h.click("a"); await h.clickArrow("a", "b"); await page.keyboard.press("Escape"); await page.mouse.move(5, 5);
  same("looking and choosing change nothing", [await h.source(), await h.edits()], [CHART, 0]);
  await h.open('#flow((("a", "<img src=x onerror=alert(1)>"), ("b", "<script>alert(2)</script>")))');
  await h.click("a"); await page.keyboard.press("Enter");
  same("a label is text and never markup", [await page.inputValue(".flow-words"), await page.locator(".flow-editor img, .flow-editor script").count()], ["<img src=x onerror=alert(1)>", 0]);
  await page.keyboard.press("Escape");

  // ---- a finger ----
  {
    const t = await session({ hasTouch: true, isMobile: true, viewport: { width: 420, height: 800 } }), cdp = await t.page.context().newCDPSession(t.page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const swipe = async ([x, y], dx, dy) => { await touch("touchStart", x, y); for (let i = 1; i <= 8; i++) { await touch("touchMove", x + dx * i / 8, y + dy * i / 8); await pause(16); } await touch("touchEnd"); };
    // a swipe goes on scrolling after the finger has left: where the page is once that has run out
    const atRest = () => t.page.evaluate(async () => { for (let last = -1, same = 0; same < 20;) { await new Promise(requestAnimationFrame); same = scrollY === last ? same + 1 : 0; last = scrollY; } return scrollY; });
    await t.open(FAR);
    await swipe(await t.point("c"), 0, -90);
    await until("the swipe to scroll the page", t.page.waitForFunction(() => scrollY > 30));
    same("a swipe over a box that is not chosen scrolls the page, and moves nothing", [await t.source(), await t.chosen()], [FAR, []]);
    await atRest();      // or it would carry the page off again
    await t.page.evaluate(() => scrollTo(0, 0));
    await until("the page to be back at the top", t.page.waitForFunction(() => scrollY === 0));
    await t.page.touchscreen.tap(...await t.point("c"));
    same("a tap chooses it", await t.chosen(), ["c"]);
    const sizes = await t.page.evaluate(() => [...document.querySelectorAll(".flow-hold .hit, .flow-grip .hit"), ...document.querySelectorAll(".flow-bar-box .tool")].filter((el) => el.checkVisibility()).map((el) => { const r = el.getBoundingClientRect(); return Math.min(r.width, r.height); }));
    report(sizes.length > 12 && sizes.every((size) => size >= 39.5), "what a finger is to hit is 40 px", sizes, ">= 40");
    await t.shot("touch");
    const from = await atRest();
    await swipe(await t.point("c"), 24, 60);
    await t.settled("a drag by a finger");
    same("then it can be dragged, and the page stays", [await t.source() === FAR, await t.edits(), await t.page.evaluate(() => scrollY)], [false, 1, from]);
    // boxes that stand close, on a small picture
    await t.open('#flow((("a", "Alpha", (at: (0pt, 0pt))), ("b", "Beta", (at: (75pt, 0pt))), ("c", "Gamma", (at: (150pt, 0pt)))), edges: none)');
    await t.page.touchscreen.tap(...await t.point("b"));
    await t.shot("touch-close");
    same("the arrows at its sides lie on no box, and each is what a finger there hits", await t.page.evaluate(() => {
      const at = (el) => el.getBoundingClientRect(), boxes = [...document.querySelectorAll(".flow-box")].map(at), sides = [...document.querySelectorAll(".flow-side")];
      return [sides.length, ...sides.map((el) => { const r = at(el.querySelector(".dot")), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return boxes.every((b) => r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom) && document.elementFromPoint(x, y)?.closest(".flow-side") === el; })];
    }), [4, true, true, true, true]);
    await t.page.touchscreen.tap(...await t.page.evaluate(() => { const r = document.querySelector('.flow-side[data-point="right"] .dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
    await t.settled("a tap on a side arrow");
    has("a tap on one joins the box to the next", await t.source(), 'edges: (("b", "c"),)');
    await t.page.touchscreen.tap(...await t.point("b"));
    await t.page.touchscreen.tap(...await t.page.evaluate(() => { const r = document.querySelector('.flow-side[data-point="bottom"] .dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
    await t.settled("a tap on a side arrow with no box beyond");
    has("or adds one where there is none", await t.source(), '("b", "new-step")');
  }
  // ---- in the writer's own figure view ----
  {
    const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
    await send("PUT", "api/doc", { path: "Way.typ", content: CHART, external: true });
    await send("PUT", "api/doc", { path: "Time.typ", content: '#timeline(("1", "a"), ("2", "b"))', external: true });
    const context = await openBrowser().newContext({ viewport: { width: 1500, height: 900 } }), page = await context.newPage(), w = new Host(page);
    page.on("pageerror", (e) => errors.push(e.message));
    await until("the writer to load", page.goto(base + "next", { waitUntil: "load" }));
    await until("the writer's documents and figure view", page.waitForFunction(() => window.vesselNext?.documents && window.vesselNext.figureView));
    await page.setViewportSize({ width: 1500, height: 880 });      // before there is any picture
    await page.evaluate(() => window.vesselNext.documents.open("Way.typ"));
    const text = () => page.evaluate(() => window.vesselNext.figureView.source);
    const drawn = (name) => until(`${name}: the figure view drawn`, page.waitForFunction(() => { const v = window.vesselNext?.figureView; return v?.drawn && v.drawn.source === v.source && document.querySelector(".flow-layer")?.checkVisibility(); }, null, { timeout: 60000 }));
    const changed = (name, was) => until(`${name}: the document to change`, page.waitForFunction((was) => window.vesselNext.figureView.source !== was, was));
    const back = (name, to) => until(`${name}: the document to be as it was`, page.waitForFunction((was) => window.vesselNext.figureView.source === was, to));
    const on = async (what) => { const offs = await parts(page, () => window.vesselNext.figureView.drawn.svg); report(offs.length > 3 && offs.every((off) => off < 1.6), what, offs, "all < 1.6"); };
    await drawn("opened");
    await on("in the figure view the overlay is on the picture");
    await w.click("c");
    await until("the bar of a box to come inside the view", page.waitForFunction(() => { const r = document.querySelector(".flow-bar-box"), s = document.querySelector(".figure-stage").getBoundingClientRect(), b = r.getBoundingClientRect(); return r.checkVisibility() && b.left >= s.left && b.right <= s.right && b.top >= s.top && b.bottom <= s.bottom; }));
    same("the bar of a box is inside the view, and the chart's own under the picture", await page.evaluate(() => !!document.querySelector(".figure-tools .flow-bar-chart")?.checkVisibility()), true);
    await w.shot("next");
    const from = await w.point("c");
    await w.drag(from, [from[0] + 40, from[1] - 44]);
    await changed("a drag in the figure view", CHART);
    await drawn("a drag in the figure view");
    await until("the picture to come to rest", page.waitForFunction(() => !document.querySelector(".flow-layer").getAnimations().length));
    has("a drag changes the document", await text(), '("c", "Carry on", (at: (');
    await on("and the overlay is on the new picture");
    same("which is another element, and the box is still chosen, and the keys still go to it", [await w.chosen(), await page.evaluate(() => document.activeElement.classList.contains("flow-layer"))], [["c"], true]);
    const placed = await text();
    await page.keyboard.press("ArrowUp"); await changed("a nudge", placed); await drawn("a nudge");
    await page.keyboard.press("Control+z"); await back("undo of the nudge", placed); await drawn("undo of the nudge");
    await page.keyboard.press("Control+z"); await back("undo of the drag", CHART);
    same("Ctrl Z on the picture undoes one step at a time", await text(), CHART);
    await page.keyboard.press("Control+y"); await back("redo of the drag", placed); await page.keyboard.press("Control+z"); await drawn("undo of the redo");
    await page.mouse.dblclick(...await w.point("a")); await w.words("In"); await changed("a new name", CHART);
    for (let i = 0; i < 60 && !(await send("GET", "api/doc?path=Way.typ")).content.includes('"In"'); i++) await pause(250);
    has("a new name is saved", (await send("GET", "api/doc?path=Way.typ")).content, '("a", "In", "pill"), // the way in');
    await drawn("the new name saved");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await until("a picture in the dark theme", page.waitForFunction(() => window.vesselNext.figureView.drawn.figure.dataset.theme === "dark")); await drawn("the dark theme");
    await on("another theme's picture too");
    same("with the same box chosen", await w.chosen(), ["a"]);
    await w.shot("next-dark");
    await page.evaluate(() => window.vesselNext.documents.open("Time.typ"));
    await until("a timeline to say it is no flowchart", page.waitForFunction(() => document.querySelector(".figure-says .flow-off")?.checkVisibility(), null, { timeout: 60000 }));
    has("a figure that is no flowchart says so under its picture", await page.textContent(".flow-off"), "there is no flowchart in it");
    await context.close();
  }
});
