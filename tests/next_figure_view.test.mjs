// Browser test: a figure open as a document is its picture (static/next/figure-view.js), worked on there, with its Typst source
// shown when it is asked for: the button, what is remembered, an error's way to its line, comments, one undo for both,
// another person's change while the source is away, the room the picture has, and a phone.
//   node tests/next_figure_view.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { CHART, Host, base, errors, has, openBrowser, report, run, same } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

await run(async (h) => {
  await h.page.context().close();
  const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
  const write = (path, content) => send("PUT", "api/doc", { path, content, external: true });
  for (const [path, text] of [["Way.typ", CHART + "\n"], ["Other.typ", '#flow((("a", "A"), ("b", "B")))\n'], ["Time.typ", '#timeline(("1", "a"), ("2", "b"))\n'], ["Shop.typ", '#flow(kit: "Architecture", key: true, edges: none, (\n))\n'],
    ["Plain.md", "# Plain\n\nWords.\n"]]) await write(path, text);

  async function open(path, options) {
    const context = await openBrowser().newContext(options), page = await context.newPage(), w = new Host(page);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "next?doc=" + path, { waitUntil: "load" });
    w.go = async (to) => { await page.evaluate((to) => window.vesselNext.documents.open(to), to); await page.waitForFunction((to) => window.vesselNext.documents.path === to, to); await w.drawn(); };
    w.text = () => page.evaluate(() => window.vesselNext.figureView.source);
    w.drawn = () => page.waitForFunction(() => { const v = window.vesselNext?.figureView; return v?.drawn && v.drawn.source === v.source; }, null, { timeout: 150000 });
    w.shows = () => page.evaluate(() => ["#editor", ".figure-stage", "#preview", "#preview-toggle button", "#source-toggle button"].map((s) => document.querySelector(s).checkVisibility()));
    // the picture fits itself to a pane of another size a frame later
    w.still = () => page.evaluate(async () => { for (let last = "", same = 0; same < 5;) { await new Promise(requestAnimationFrame); const r = document.querySelector(".flow-box")?.getBoundingClientRect(), now = r && [r.x, r.y].join(); same = now === last ? same + 1 : 0; last = now; } });
    await w.drawn();
    return w;
  }
  const PICTURE = [false, true, false, false, true], BOTH = [true, true, false, false, true];

  const w = await open("Way.typ", { viewport: { width: 1360, height: 800 } }), { page } = w;
  same("a figure opens as its picture, with no source and no Preview", await w.shows(), PICTURE);
  const room = () => page.evaluate(() => { const [work, canvas] = ["#work", ".figure-canvas"].map((s) => document.querySelector(s).getBoundingClientRect()); return [canvas.width / work.width, canvas.height / work.height]; });
  report((await room()).every((part) => part > 0.85), "and the picture has the room", await room(), "> 0.85");

  // ---- the source, asked for ----
  await page.click("#source-toggle button");
  same("Edit source shows it", await w.shows(), BOTH);
  same("with the caret in it", await page.evaluate(() => !!document.activeElement.closest("#editor")), true);
  await page.keyboard.press("Control+Home"); await page.keyboard.type("// mine\n");
  const caret = () => page.evaluate(() => window.vesselNext.documents.active.view.state.selection.main.head);
  const at = await caret();
  await page.click("#source-toggle button");
  same("and puts it away", await w.shows(), PICTURE);
  same("with nothing lost, not even the caret", [(await w.text()).startsWith("// mine\n#flow("), await caret()], [true, at]);
  await page.keyboard.press("Control+Shift+P");
  same("Ctrl Shift P is the same button", await w.shows(), BOTH);
  await w.go("Other.typ");
  same("another figure starts without", await w.shows(), PICTURE);
  await w.go("Way.typ");
  same("and this one still has it, as long as the page is open", await w.shows(), BOTH);
  await page.evaluate(() => window.vesselNext.documents.open("Plain.md")); await page.waitForFunction(() => window.vesselNext.documents.path === "Plain.md" && document.querySelector("#preview-toggle button").checkVisibility());
  same("a document has its Preview, and none of a figure's buttons", (await w.shows()).slice(3), [true, false]);
  await w.go("Way.typ"); await page.click("#source-toggle button");

  // ---- one history for both ----
  const before = await w.text();
  await page.waitForFunction(() => document.querySelector(".flow-layer")?.checkVisibility());
  await w.still();
  await page.mouse.dblclick(...await w.point("c")); await w.words("Go on");
  has("a change on the picture", await w.text(), '("c", "Go on")');
  await page.click("#source-toggle button"); await page.keyboard.press("Control+End"); await page.keyboard.type("// end");
  await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
  same("is undone after what was typed since", await w.text(), before);
  await page.keyboard.press("Control+y");
  has("and done again", await w.text(), '("c", "Go on")');
  await page.click("#source-toggle button");
  await page.locator(".flow-layer").focus(); await page.keyboard.press("Control+z");
  same("from the picture too", await w.text(), before);
  await w.drawn();

  // ---- a mistake in the source ----
  const svg = () => page.evaluate(() => window.vesselNext.figureView.drawn.svg.outerHTML.length);
  const good = await svg();
  await page.evaluate(() => { const v = window.vesselNext.figureView, at = v.source.indexOf('("c"'); v.replace(at, at, "#nothing "); });
  await page.waitForSelector(".figure-failure:not([hidden])", { timeout: 150000 });
  same("the last good picture stays, with what is wrong on it", [await svg(), await page.evaluate(() => { const f = document.querySelector(".figure-failure").getBoundingClientRect(), s = document.querySelector(".figure-stage").getBoundingClientRect(); return f.top > s.top && f.bottom <= s.bottom; })], [good, true]);
  await w.shot("view-error");
  await page.click(".figure-failure button");
  same("its button opens the source at that line", [(await w.shows())[0], await page.evaluate(() => { const { doc, selection } = window.vesselNext.documents.active.view.state; return doc.lineAt(selection.main.head).text.includes("#nothing"); })], [true, true]);
  await page.evaluate(() => { const v = window.vesselNext.figureView, at = v.source.indexOf("#nothing "); v.replace(at, at + 9, ""); });
  await page.waitForSelector(".figure-failure", { state: "hidden", timeout: 150000 });
  await page.click("#source-toggle button");

  // ---- a comment on the source ----
  await page.click("#source-toggle button");
  await page.evaluate(() => { const { view } = window.vesselNext.documents.active, at = view.state.doc.toString().indexOf("Is it fine?"); view.dispatch({ selection: { anchor: at, head: at + 11 } }); });
  await page.keyboard.press("Control+Alt+m");
  await page.waitForSelector(".comments form textarea"); await page.locator(".comments form textarea").first().fill("Is this the right question?"); await page.keyboard.press("Control+Enter");
  await page.waitForSelector(".comments :text('Is this the right question?')");
  await page.click("#source-toggle button");
  same("the source is away again", (await w.shows())[0], false);
  await page.locator(".comments :text('Is this the right question?')").first().click();
  await page.waitForFunction(() => document.querySelector("#editor").checkVisibility());
  same("a click on its comment shows the source, at the words", await page.waitForFunction(() => { const m = document.querySelector("#editor [data-comment]"); return m && m.getBoundingClientRect().height > 0; }, null, { timeout: 10000 }).then(() => true, () => false), true);
  await page.click("#source-toggle button");

  // ---- another person, while the source is away ----
  {
    const other = await open("Way.typ", { viewport: { width: 1360, height: 800 } });
    await other.page.evaluate(() => { const v = window.vesselNext.figureView, at = v.source.indexOf('"Stop"'); v.replace(at, at + 6, '"Halt"'); });
    await page.waitForFunction(() => window.vesselNext.figureView.source.includes("Halt"), null, { timeout: 15000 });
    await w.drawn();
    await page.click("#source-toggle button");
    has("another's change is in the source when it is shown", await page.locator("#editor .cm-content").innerText(), '"Halt"');
    await page.click("#source-toggle button");
    await other.page.context().close();
  }

  // ---- figures with nothing to take hold of ----
  await w.go("Time.typ");
  await page.waitForFunction(() => document.querySelector(".flow-off")?.checkVisibility());
  same("a timeline says in a line where it is edited, and has the button", [await page.textContent(".flow-off span"), await page.textContent(".flow-off button"), await page.locator(".figure-tools").isVisible()],
    ["This figure is edited in its source: there is no flowchart in it.", "Edit source", false]);
  await page.click(".flow-off button");
  same("which shows it", await w.shows(), BOTH);
  await page.click("#source-toggle button");

  // ---- pieces clicked in ----
  await w.go("Shop.typ");
  await page.waitForFunction(() => window.vesselNext.kits.kit);
  report((await room()).every((part) => part > 0.85), "with a kit's pieces beside it the picture still has most of it", await room(), "> 0.85");
  for (const name of ["App", "Service", "Database", "Queue", "Cache", "Worker"]) await page.locator(".kit-piece", { hasText: name }).first().click();
  const spots = [...(await w.text()).matchAll(/at: \((-?\d+)pt, (-?\d+)pt\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  report(spots.length === 6 && new Set(spots.map((p) => p[1])).size <= 2 && spots.slice(1, 3).every((p, i) => p[1] === spots[0][1] && p[0] - spots[i][0] >= 80), "pieces that are clicked stand in rows, with room for arrows between them", spots, "one or two rows, 80pt or more apart");
  const seen = await page.evaluate(() => { const s = document.querySelector(".figure-stage").getBoundingClientRect(); return [...document.querySelectorAll(".flow-box")].map((el) => { const r = el.getBoundingClientRect(); return r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom; }); });
  same("and all of them in sight", seen, [true, true, true, true, true, true]);
  await w.shot("view-kit");
  await w.drawn();

  // ---- the strip of tools is as wide as it is dragged ----
  {
  const strip = () => page.evaluate(() => { const rail = document.querySelector(".figure-tools"), stage = document.querySelector(".figure-stage").getBoundingClientRect(), r = rail.getBoundingClientRect();
    const tops = [...rail.querySelectorAll(".kit-piece")].map((p) => Math.round(p.getBoundingClientRect().top)); return { width: Math.round(r.width), columns: tops.filter((top) => top === tops[0]).length, across: rail.scrollWidth - rail.clientWidth,
      icons: [rail.querySelector(".flow-tool svg"), rail.querySelector(".kit-thumb .typst-figure-view").shadowRoot.querySelector("svg")].map((el) => Math.round(el.getBoundingClientRect().height)), apart: stage.left >= r.right - 1 }; });
  const narrow = await strip(), grip = await page.locator(".rail-grip").boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200);
  await page.mouse.down(); await page.mouse.move(grip.x + grip.width / 2 + 160, grip.y + 200, { steps: 6 }); await page.mouse.up();
  const wide = await strip();
  report(Math.abs(wide.width - narrow.width - 160) <= 2 && narrow.columns === 1 && wide.columns === 2 && wide.apart, "dragged wider, its pieces stand in columns and the picture is beside it", [narrow, wide], "160 wider, 1 then 2 columns");
  report(wide.icons.every((size, i) => size >= narrow.icons[i] * 1.25), "the tools and the drawings of the pieces grow with it", [narrow.icons, wide.icons], "a quarter larger at least");
  same("nothing in it is cut off at either width", [narrow.across, wide.across], [0, 0]);
  await w.shot("view-rail-wide");
  await page.locator(".rail-grip").focus();
  const text = await w.text();
  await page.keyboard.press("ArrowLeft");
  same("its arrow keys size it, and move no box", [(await strip()).width, await w.text() === text], [wide.width - 24, true]);
  await page.reload(); await page.waitForFunction(() => window.vesselNext?.kits?.kit);
  await page.waitForFunction(() => document.querySelector(".kit-thumb .typst-figure-view")?.shadowRoot?.querySelector("svg"));
  same("it is remembered", (await strip()).width, wide.width - 24);
  await page.locator(".rail-grip").dblclick();
  same("and a double click gives the usual width", (await strip()).width, narrow.width);
  }
  await page.context().close();

  // ---- a phone ----
  {
    const p = await open("Shop.typ", { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    same("on a phone the same: the picture", (await p.shows()).slice(0, 2), [false, true]);
    const parts = await p.page.evaluate(() => { const [c, t] = [".figure-canvas", ".figure-tools"].map((s) => document.querySelector(s).getBoundingClientRect()); return [c.height / document.querySelector("#work").clientHeight > 0.8, t.top >= c.bottom - 1, document.documentElement.scrollWidth <= 390]; });
    same("with the pieces in a strip under it", parts, [true, true, true]);
    await p.page.locator("#source-toggle button").tap();
    same("and the source under that when it is asked for", await p.page.evaluate(() => { const [v, e] = ["#figure-view", "#editor"].map((s) => document.querySelector(s).getBoundingClientRect()); return e.height > 100 && e.top >= v.bottom - 1; }), true);
    await p.page.context().close();
  }
});
