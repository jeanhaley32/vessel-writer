// Browser test: a flowchart being edited moves at once, with no wait for Typst (static/next/flow-scene.js, flow-route.js,
// flow-shape.js): frames before any render, many edits to one render, how far what the page draws is from what Typst then
// draws, edits from elsewhere in the middle of a drag, the picture held still, a phone, reduced motion, and the frame time.
//   node tests/next_flow_live.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { CHART, FAR, Host, base, errors, has, near, openBrowser, parts, pause, report, run, same, session } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

// The chart as the overlay has it, which goes by what is shown: boxes, the arrows' lines as points, and their words, in pixels
const geometry = (page) => page.evaluate(() => {
  const layer = document.querySelector(".flow-layer"), k = layer.getBoundingClientRect().width / layer.viewBox.baseVal.width, rect = (el) => ["x", "y", "width", "height"].map((side) => el.getAttribute(side) * k);
  return { boxes: Object.fromEntries([...document.querySelectorAll(".flow-box")].map((el) => [el.dataset.id, rect(el)])),
    arrows: Object.fromEntries([...document.querySelectorAll(".flow-arrow")].map((el) => {
      const line = el.querySelector(".hit"), length = line.getTotalLength(), words = el.querySelector("rect");
      return [el.dataset.arrow, { points: Array.from({ length: 41 }, (_, i) => { const p = line.getPointAtLength(length * i / 40); return [p.x * k, p.y * k]; }), words: words && rect(words) }];
    })) };
});
// The largest distances between two of them: of a box's edge, of an arrow's line or either end, of its words
function apart(a, b) {
  const off = { box: 0, line: 0, words: 0, missing: [] };
  for (const [id, box] of Object.entries(a.boxes)) off.box = Math.max(off.box, ...box.map((v, i) => Math.abs(v - (b.boxes[id]?.[i] ?? 1e6))));
  const toLine = (p, line) => Math.min(...line.slice(1).map((q, i) => {
    const o = line[i], dx = q[0] - o[0], dy = q[1] - o[1], t = Math.max(0, Math.min(1, ((p[0] - o[0]) * dx + (p[1] - o[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - o[0] - t * dx, p[1] - o[1] - t * dy);
  }));
  for (const [name, { points, words }] of Object.entries(a.arrows)) {
    const other = b.arrows[name];
    if (!other || !words !== !other.words) { off.missing.push(name); continue; }
    off.line = Math.max(off.line, ...points.map((p) => toLine(p, other.points)), ...[0, -1].map((end) => Math.hypot(points.at(end)[0] - other.points.at(end)[0], points.at(end)[1] - other.points.at(end)[1])));
    if (words) off.words = Math.max(off.words, ...[0, 1].map((i) => Math.abs(words[i] + words[i + 2] / 2 - other.words[i] - other.words[i + 2] / 2)));
  }
  if (Object.keys(b.arrows).length !== Object.keys(a.arrows).length) off.missing.push("another number of arrows");
  return off;
}
const LADDER = `#flow((("tick", "Cull tick", "pill"), ("small", "Library under 50 items?", "diamond"), ("fav", "Favourite, or played?", "hex"), ("keep", "Keep everything", "db"), ("drop", "Drop the oldest", "io", 6)),
  edges: (("tick", "small"), ("small", "keep", "yes"), ("small", "fav", "no"), ("fav", "keep", "yes"), ("fav", "drop", "no"), ("drop", "tick", "again", "dashed")))`;
const POINTED = `#flow((("a", "House", "house", (at: (0pt, 0pt))), ("b", "Chevron", "chevron", (at: (160pt, 70pt))), ("c", "Circle", "circle", (at: (40pt, 160pt))), ("t", "Words beside it", "text", (at: (250pt, 10pt)))),
  edges: (("a", "b", "one", (from: "right", to: "top")), ("b", "c", "two", (from: "bottom", to: "right", line: "dotted", colour: 3)), ("c", "a", "", "both"), ("a", "c", "back"), ("t", "b", "", "plain", (from: "bottom-left", width: 2.5pt))))`;

await run(async (h) => {
  const { page } = h, renders = () => page.evaluate(() => window.host.renders), set = (key, value) => page.evaluate(([key, value]) => { window.host[key] = value; }, [key, value]);
  // where the drawn outline of a box is: the first path of its colour in Typst's own drawing
  const drawnBox = (colour) => page.evaluate((colour) => { const r = document.querySelector("#picture").shadowRoot.querySelector(`path[stroke="${colour}"]:not([style*="none"])`)?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; }, colour);

  // ---- a drag, before anything is asked of the server ----
  await set("pause", 1200);
  await h.open(CHART);
  {
    const n = await renders(), start = await h.point("c"), was = await drawnBox("#1f5fa8");
    await h.drag(start, [start[0] + 60, start[1] - 40], { drop: false });
    await page.waitForFunction((y) => document.querySelector('.flow-box[data-id="c"]').getBoundingClientRect().y < y, start[1] - 40);
    const now = await drawnBox("#1f5fa8"), box = await h.box("c");
    near("the drawn box is where the pointer has it", now.slice(0, 2), box.slice(0, 2), 0.5);
    report(now[0] > was[0] + 40 && now[1] < was[1] - 25, "and that is not where it was", now, was);
    const line = await page.evaluate(() => { const el = document.querySelector("#picture").shadowRoot.querySelector("g.live path"); const p = el.getPointAtLength(el.getTotalLength()).matrixTransform(el.getScreenCTM()); return [p.x, p.y]; });
    report(Math.abs(line[0] - (box[0] - box[2] / 2)) < 6 && Math.abs(line[1] - box[1]) < box[3], "its arrow ends at it", line, box);
    same("and Typst has not been asked for anything", await renders(), n);
    await h.shot("live-drag");
    await pause(1500);
    same("nor while it is held, however long", await renders(), n);
    await page.mouse.up();
    const live = await geometry(page);
    same("letting go writes the source and still draws nothing", [await h.edits(), await renders()], [1, n]);
    await h.settled();
    same("then it is drawn once", await renders(), n + 1);
    const off = apart(live, await geometry(page));
    report(off.box < 0.5 && off.line < 2 && !off.missing.length, "and what was shown is what is drawn", off, "box < 0.5, line < 2");
  }
  await h.open(FAR);
  {
    const n = await renders(), was = await h.box("b");
    await h.click("b");
    const grip = await page.evaluate(() => { const r = document.querySelector('[data-side="1 1"] .dot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await h.drag(grip, [grip[0] + 50, grip[1] + 40], { drop: false });
    await page.waitForFunction((w) => document.querySelector('.flow-box[data-id="b"]').getBoundingClientRect().width > w + 30, was[2]);
    const shape = await page.evaluate(() => { const r = [...document.querySelector("#picture").shadowRoot.querySelectorAll("path")].find((el) => el.style.fill.includes("color-mix"))?.getBoundingClientRect(); return r && [r.width, r.height]; }), box = await h.box("b");
    near("a box is as large as the pointer makes it", shape, [box[2] - 4, box[3] - 4], 2);
    same("with nothing drawn by the server", await renders(), n);
    await page.mouse.up(); await h.settled();
  }

  // ---- many edits, one drawing ----
  await h.open(CHART);
  {
    const n = await renders();
    await h.click("c"); for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
    await page.mouse.dblclick(...await h.point("a")); await h.words("Begin here");
    await h.drag(await h.point("d"), [900, 330]);
    await h.drag(await h.hold("d", "top"), await h.point("c"));
    await h.pick("arrow", "colour", "5");
    await h.click("b"); await h.act("after"); await h.words("Then this");
    const edits = await h.edits(), live = await geometry(page), source = await h.source();
    report(edits >= 10 && await renders() - n <= 1, "ten edits in a row wait for nothing", [edits, await renders() - n], ">= 10 edits, <= 1 render");
    same("and each is shown", Object.keys(live.boxes), ["a", "b", "new-step", "c", "d"]);
    report(await page.evaluate(() => [...document.querySelector("#picture").shadowRoot.querySelectorAll("text")].map((t) => t.textContent)).then((all) => all.includes("Begin here") && all.includes("Then this")), "with their words", 0, 0);
    await h.shot("live-ten");
    await h.settled();
    report(await renders() - n <= 2, "and are drawn once or twice", await renders() - n, "<= 2");
    const off = apart(live, await geometry(page));
    report(off.box < 3 && off.line < 4 && !off.missing.length, "as they were shown", off, "box < 3, line < 4");
    await h.shot("live-ten-drawn");
    for (let i = 0; i < edits; i++) await page.keyboard.press("Control+z");
    same("each was a step of its own to undo", [await h.source(), source === CHART], [CHART, false]);
    await h.settled();
  }

  // ---- how far off, over a few charts ----
  const worst = { box: 0, line: 0, words: 0 };
  await set("pause", 250);
  for (const [name, source, a, b] of [["the first chart", CHART, "b", "d"], ["a ladder", LADDER, "keep", "fav"], ["a ladder going down", LADDER.replace(/\)$/, ', dir: "down")'), "small", "drop"], ["one going left", LADDER.replace(/\)$/, ', dir: "left")'), "fav", "keep"], ["points and bends", POINTED, "b", "c"]]) {
    for (const [what, act] of [
      ["a move", async () => { const p = await h.point(a); await h.drag(p, [p[0] + 47, p[1] + 58]); }],
      ["a resize", async () => { await h.click(b); const g = await page.evaluate(() => { const r = document.querySelector('[data-side="1 1"] .dot').getBoundingClientRect(); return [r.x + 3, r.y + 3]; }); await h.drag(g, [g[0] + 40, g[1] + 34]); }],
      ["an arrow", async () => h.drag(await h.hold(a, "left"), await h.point(b))],
      ["a deletion", async () => { await h.click(b); await page.keyboard.press("Delete"); }],
    ]) {
      await h.open(source);
      await act();
      const live = await geometry(page);
      await h.settled();
      const off = apart(live, await geometry(page));
      for (const key of ["box", "line", "words"]) worst[key] = Math.max(worst[key], off[key]);
      report(off.box < 1 && off.line < 4 && off.words < 4 && !off.missing.length, `${name}, ${what}: Typst draws what was shown`, off, "box < 1, line and words < 4, the same arrows");
    }
  }
  console.log("     largest shift when Typst's picture comes in, in pixels:", JSON.stringify(Object.fromEntries(Object.entries(worst).map(([key, v]) => [key, +v.toFixed(2)]))));

  // ---- from elsewhere, in the middle of a drag ----
  await h.open(CHART);
  {
    const p = await h.point("c");
    await h.drag(p, [p[0] + 40, p[1] + 90], { drop: false });
    await page.evaluate(() => { const box = document.querySelector("#source"); window.host.set("// hello from elsewhere\n" + box.value.replace("Stop", "Halt")); });
    await page.waitForFunction(() => [...document.querySelector("#picture").shadowRoot.querySelectorAll("text")].some((t) => t.textContent === "Halt"));
    same("a change from elsewhere shows during a drag", await h.chosen(), ["c"]);
    await page.mouse.move(p[0] + 44, p[1] + 96); await page.mouse.up();
    await h.settled();
    const source = await h.source();
    has("and is kept", source, '// hello from elsewhere\n'); has("all of it", source, '("d", "Halt", "pill", 6'); has("with the drag", source, '("c", "Carry on", (at: (');
    const q = await h.point("d");
    await h.drag(q, [q[0] + 30, q[1] + 30], { drop: false });
    await page.evaluate(() => { const box = document.querySelector("#source"); window.host.set(box.value.replace(/  \("d", "Halt"[^\n]*\n/, "").replace(/  \("b", "d"[^\n]*\n/, "")); });
    await page.mouse.move(q[0] + 50, q[1] + 60); await page.mouse.up();
    await h.settled();
    same("a box taken away while it was dragged stays away", [(await h.source()).includes('"d"'), await page.locator('.flow-box[data-id="d"]').count(), await page.evaluate(() => window.host.error)], [false, 0, null]);
  }

  // ---- the canvas holds still ----
  await h.open(CHART);
  for (const [id, dx, dy] of [["a", -120, -40], ["d", 150, 80], ["a", 90, 30]]) {
    const p = await h.point(id), others = async () => Object.fromEntries(await Promise.all(["a", "b", "c", "d"].map(async (i) => [i, await h.point(i)])));
    await h.drag(p, [p[0] + dx, p[1] + dy]);
    const live = await others(), scale = await h.scale();
    await h.settled();
    const now = await others();
    near(`moving an outermost box (${id}) leaves the picture where it is, at its size`, [...Object.values(now).flat(), await h.scale() * 100], [...Object.values(live).flat(), scale * 100], 1.2);
  }

  // ---- how long a frame takes ----
  {
    const ids = [...Array(30).keys()], many = `#flow((${ids.map((i) => `("n${i}", "Box ${i}", ${["\"rect\"", "\"pill\"", "\"diamond\"", "\"db\""][i % 4]}, (at: (${i % 6 * 110}pt, ${Math.floor(i / 6) * 80}pt)))`).join(", ")}), edges: (${ids.flatMap((i) => [i + 1, i + 6].filter((j) => j < 30).map((j) => `("n${i}", "n${j}", "${i % 3 ? "" : "to " + j}")`)).join(", ")}))`;
    await h.open(many);
    await page.evaluate(() => {
      const real = window.requestAnimationFrame.bind(window), took = window.took = [];
      window.requestAnimationFrame = (run) => real((t) => { const from = performance.now(); run(t); took.push(performance.now() - from); });
    });
    const p = await h.point("n14");
    await page.mouse.move(...p); await page.mouse.down();
    for (let i = 0; i < 120; i++) await page.mouse.move(p[0] + 90 * Math.sin(i / 12), p[1] + 60 * Math.cos(i / 9));
    await page.mouse.up();
    const took = (await page.evaluate(() => window.took)).sort((a, b) => a - b), at = (part) => +took[Math.floor((took.length - 1) * part)].toFixed(2);
    console.log(`     a frame of a drag in a chart of 30 boxes and 49 arrows: ${at(0.5)} ms at the middle, ${at(0.95)} ms at the 95th of 100, over ${took.length} frames`);
    report(took.length > 20 && at(0.5) < 8, "a frame of a drag leaves time to spare", [took.length, at(0.5)], "> 20 frames, < 8 ms");
    await h.settled();
  }
  await page.context().close();

  // ---- a phone, and no movement for its own sake ----
  {
    const t = await session({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 }, reducedMotion: "reduce" }), cdp = await t.page.context().newCDPSession(t.page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await t.open(CHART);
    await t.page.evaluate(() => { window.moved = 0; const real = Element.prototype.animate; Element.prototype.animate = function (...args) { window.moved++; return real.apply(this, args); }; });
    await t.page.touchscreen.tap(...await t.point("d"));
    const [x, y] = await t.point("d"), n = await t.page.evaluate(() => window.host.renders);
    await touch("touchStart", x, y);
    for (let i = 1; i <= 10; i++) { await touch("touchMove", x + 2 * i, y + 7 * i); await pause(16); }
    await t.page.waitForFunction((y) => document.querySelector('.flow-box[data-id="d"]').getBoundingClientRect().y > y + 30, y);
    const drawn = await t.page.evaluate(() => { const r = document.querySelector("#picture").shadowRoot.querySelector('path[stroke="#b23a3a"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    near("at 390 px a finger moves the box itself", drawn, (await t.box("d")).slice(0, 2), 0.6);
    same("with no drawing asked for", await t.page.evaluate(() => window.host.renders), n);
    await t.shot("live-phone");
    await touch("touchEnd");
    const live = await t.point("d");
    await t.settled();
    same("one edit, and nothing slides about under reduced motion", [await t.edits(), await t.page.evaluate(() => window.moved)], [1, 0]);
    near("and the box stays under the finger when it has been drawn", await t.point("d"), live, 1.5);
    report((await t.page.evaluate(() => { const r = document.querySelector(".flow-bar-box").getBoundingClientRect(); return [r.left, r.right]; })).every((v) => v >= 0 && v <= 390), "its bar is on the screen", 0, 0);
    await t.page.context().close();
  }

  // ---- in the writer's own page, with another person in the same figure ----
  {
    const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
    await send("PUT", "api/doc", { path: "Live.typ", content: CHART, external: true });
    const context = await openBrowser().newContext({ viewport: { width: 1500, height: 900 } }), page = await context.newPage(), other = await context.newPage(), w = new Host(page);
    let asked = 0;
    page.on("request", (r) => { if (r.url().endsWith("/api/typst/render")) asked++; });
    for (const p of [page, other]) { p.on("pageerror", (e) => errors.push(e.message)); await p.goto(base + "next?doc=Live.typ", { waitUntil: "load" }); await p.waitForFunction(() => window.vesselNext?.figureView?.drawn && document.querySelector(".flow-layer")?.checkVisibility(), null, { timeout: 60000 }); }
    await page.bringToFront();
    await page.evaluate(() => { const v = window.vesselNext.figureView; window.behind = 0; v.addEventListener("drawn", ({ detail }) => { if (detail.source !== v.source) window.behind++; }); });
    asked = 0;
    const source = () => page.evaluate(() => window.vesselNext.figureView.source);
    const p = await w.point("c");
    await w.drag(p, [p[0] - 10, p[1] + 150], { drop: false });
    await other.evaluate(() => { const v = window.vesselNext.figureView, at = v.source.indexOf('"Start"'); v.replace(at, at + 7, '"Set off"'); });
    await page.waitForFunction(() => window.vesselNext.figureView.source.includes("Set off"));
    await pause(1500);
    same("another's change comes in during a drag, and no new picture", [asked, await w.chosen()], [0, ["c"]]);
    await page.mouse.up();
    await page.waitForFunction(() => /"Carry on", \(at/.test(window.vesselNext.figureView.source));
    has("both are in the source", await source(), '("a", "Set off", "pill")');
    for (let i = 0; i < 10; i++) { await page.keyboard.press(i % 2 ? "ArrowRight" : "ArrowDown"); await pause(60); }
    await page.waitForFunction(() => { const v = window.vesselNext.figureView; return v.drawn.source === v.source; }, null, { timeout: 60000 });
    report(asked >= 1 && asked <= 2, "eleven edits, at most two drawings", asked, "1 or 2");
    same("none of them of an older source than the one there is", await page.evaluate(() => window.behind), 0);
    for (let i = 0; i < 60 && (await send("GET", "api/doc?path=Live.typ")).content !== await source(); i++) await pause(250);
    same("and it is all saved with no button", (await send("GET", "api/doc?path=Live.typ")).content, await source());
    await w.shot("live-writer");
    await context.close();
  }
});
