// Browser test: the flowchart editor with a component kit, in the writer's own page: a piece dropped on an empty chart and
// clicked into it, dragged, resized, renamed and joined before Typst draws; the kit's shapes, colours and arrow kinds in the
// bars; the key when it has been drawn; and a piece with a drawing of its own.
//   node tests/next_flow_kits.test.mjs <playwright-core dir> <chromium> [folder for screenshots]
import { Host, base, errors, has, near, openBrowser, pause, report, run, same } from "./flow_browser.mjs";

const argv = process.argv.slice(2);
if (argv.length < 2) throw new Error("say where playwright-core and a Chromium are");

const BLANK = '#flow(kit: "Architecture", key: true, edges: none, (\n))\n';
const OWN = `#kit(name: "Own", pieces: (
  (id: "disk", name: "Disk", colour: 5, draw: (label, colour) => box(inset: 8pt, radius: 12pt, stroke: (paint: colour, thickness: 2pt), label)),
  (id: "sun", name: "Sun", draw: circle(radius: 10pt, fill: tint(dia(2)))),
), arrows: ((id: "radio", name: "Radio", line: "dotted", colour: 4, meaning: "Over the air"),))`;

await run(async (h) => {
  await h.page.context().close();
  const send = (method, url, body) => fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
  const write = (path, content) => send("PUT", "api/doc", { path, content, external: true });
  await write("Blank.typ", BLANK); await write("kits/Own.typ", OWN); await write("Drawn.typ", '#flow(kit: "Own", key: true, (("d", "Disk one", (kind: "disk")), ("s", "Sun", (kind: "sun"))), edges: none)\n');

  async function open(path, options) {
    const context = await openBrowser().newContext(options), page = await context.newPage(), w = new Host(page);
    page.on("pageerror", (e) => errors.push(e.message));
    w.asked = 0;
    page.on("request", (r) => { if (r.url().endsWith("/api/typst/render") && JSON.parse(r.postData()).parts) w.asked++; });
    await page.goto(base + "next?doc=" + path, { waitUntil: "load" });
    w.text = () => page.evaluate(() => window.vesselNext.figureView.source);
    w.done = () => page.waitForFunction(() => { const v = window.vesselNext?.figureView; return v?.drawn && v.drawn.source === v.source && window.vesselNext.kits.kit && document.querySelector(".flow-layer")?.checkVisibility(); }, null, { timeout: 150000 });
    w.svg = (run, arg) => page.evaluateHandle(() => window.vesselNext.figureView.drawn.svg).then((svg) => svg.evaluate(run, arg));
    w.visible = (selector) => w.svg((svg, selector) => [...svg.querySelectorAll(selector)].filter((el) => el.checkVisibility()).length, selector);
    w.view = () => w.svg((svg) => svg.viewBox.baseVal.height);
    await w.done();
    return w;
  }
  const drop = (w, kind, [x, y]) => w.page.evaluate(([kind, x, y]) => {
    const { stage } = window.vesselNext.figureView, data = new DataTransfer();
    data.setData("application/x-kit-piece", kind);
    for (const type of ["dragover", "drop"]) stage.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, [kind, x, y]);
  const piece = (w, name) => w.page.locator(".kit-piece", { hasText: name }).first();
  const checked = (w, bar, menu) => w.page.evaluate(([bar, menu]) => document.querySelector(`.flow-bar-${bar} [data-menu="${menu}"] ui-menu-radio-group`).value, [bar, menu]);

  const w = await open("Blank.typ", { viewport: { width: 1360, height: 800 } }), { page } = w;
  await w.page.locator(".figure-stage").scrollIntoViewIfNeeded();

  // ---- onto an empty chart ----
  {
    const asked = w.asked, stage = await page.locator(".figure-stage").boundingBox(), at = [stage.x + stage.width / 2 - 30, stage.y + 150];
    same("an empty chart has nothing in it to take hold of", await page.locator(".flow-box").count(), 0);
    await drop(w, "db", at);
    has("a piece dropped on it is put there", await w.text(), '(\n  ("database", "Database", (kind: "db", at: (');
    near("under the pointer", await w.point("database"), at, 4);
    same("at once, as the database it is, and the empty chart's box is gone", [w.asked - asked, await w.visible("g.live path"), await w.svg((svg) => [...svg.children].filter((el) => el.localName === "g" && !el.classList.contains("live")).every((el) => el.style.display === "none"))], [0, 2, true]);
    same("the bar has its shape and its colour as the ones it has", [await w.chosen(), await checked(w, "box", "shape"), await checked(w, "box", "colour")], [["database"], "db", "5"]);
    await w.shot("kit-first");
    await w.done();
    near("and it stays there when Typst has drawn it", await w.point("database"), at, 5);
  }

  // ---- one clicked, moved, renamed, joined, all before a drawing ----
  {
    const asked = w.asked, height = await w.view();
    await piece(w, "Service").click();
    has("a click on a piece adds it at a free place", await w.text(), '("service", "Service", (kind: "service", at: (');
    const [a, b] = [await w.box("database"), await w.box("service")];
    report(Math.abs(a[0] - b[0]) > (a[2] + b[2]) / 2 || Math.abs(a[1] - b[1]) > (a[3] + b[3]) / 2, "beside what is there", [a, b], "apart");
    const [x, y] = await w.point("service");
    await w.drag([x, y], [x + 90, y + 24]);
    await page.mouse.dblclick(...await w.point("service")); await w.words("Orders");
    await w.drag(await w.hold("service", "top"), await w.point("database"));
    has("a pulled arrow is of the kit's first kind", await w.text(), '("service", "database", (kind: "request", from: "top"))');
    same("all of it with nothing asked of the server", w.asked - asked, 0);
    same("the arrow's kinds are offered by what they mean", [await page.evaluate(() => [...document.querySelectorAll('.flow-bar-arrow [data-menu="kind"] ui-menu-radio-item')].map((el) => el.textContent.trim())), await checked(w, "arrow", "kind")],
      [["Request", "Message or event", "None of these"], "request"]);
    await w.pick("arrow", "kind", "message");
    has("another is a choice away", await w.text(), '("service", "database", (kind: "message", from: "top"))');
    same("and shows as what it is, in the bar and in the picture", [await checked(w, "arrow", "line"), await w.svg((svg) => [...svg.querySelectorAll("g.live path")].some((el) => el.checkVisibility() && getComputedStyle(el).strokeDasharray !== "none"))], ["dashed", true]);
    await w.done();
    report(await w.view() > height, "and the key has them when it is drawn", await w.view(), height);
    await w.shot("kit-key");
    same("no part of the key is a box or an arrow", [await page.locator(".flow-box").count(), await page.locator(".flow-arrow").count()], [2, 1]);
  }

  // ---- the piece's own shape, another, and back ----
  await w.click("database"); await w.pick("box", "shape", "hex");
  has("another shape is said", await w.text(), '("database", "Database", "hex", (kind: "db"');
  await w.pick("box", "shape", "db");
  has("the piece's own takes it off again", await w.text(), '("database", "Database", (kind: "db"');
  await w.pick("box", "colour", "2"); await w.pick("box", "colour", "auto");
  has("and so with the colour", await w.text(), '("database", "Database", (kind: "db"');
  same("which is again the piece's", await checked(w, "box", "colour"), "5");
  await w.done();

  // ---- a database under the pointer, in both themes ----
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForFunction((t) => window.vesselNext.figureView.drawn.figure.dataset.theme === t, theme); await w.done();
    const asked = w.asked, from = await w.point("database"), key = () => w.svg((svg) => { const all = [...svg.querySelectorAll("use")].at(-1).getBoundingClientRect(); return [all.x, all.y]; }), was = await key();
    await w.drag(from, [from[0] + 70, from[1] + 30], { drop: false });
    await page.waitForFunction((x) => document.querySelector('.flow-box[data-id="database"]').getBoundingClientRect().x > x, from[0]);
    await w.shot(`kit-drag-1360-${theme}`);
    near(`${theme}: the key keeps its place during a drag`, await key(), was, 0.1);
    same(`${theme}: and nothing is asked for`, w.asked, asked);
    await page.keyboard.press("Escape"); await page.mouse.up();
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.waitForFunction(() => window.vesselNext.figureView.drawn.figure.dataset.theme === "light"); await w.done();
  {
    await w.click("database");
    const grip = await page.evaluate(() => { const r = document.querySelector('[data-side="1 1"] .dot').getBoundingClientRect(); return [r.x + 3, r.y + 3]; }), size = await w.box("database");
    await w.drag(grip, [grip[0] + 40, grip[1] + 30]);
    const live = await w.box("database");
    report(live[2] > size[2] + 25 && await w.visible("g.live path") >= 2, "it is a database while it is resized", live, size);
    await w.done();
    near("and when it is drawn", await w.box("database"), live, 1.5);
    same("nothing the matter with the figure", await page.locator(".figure-failure").isVisible(), false);
  }
  await page.context().close();

  // ---- a piece with a drawing of its own ----
  {
    const w = await open("Drawn.typ", { viewport: { width: 1360, height: 800 } }), { page } = w;
    const ring = () => w.svg((svg) => { const r = [...svg.querySelectorAll('path[stroke-width="2"]')][0].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const from = await w.point("d"), was = await ring();
    await w.drag(from, [from[0] - 40, from[1] + 60], { drop: false });
    await page.waitForFunction((y) => document.querySelector('.flow-box[data-id="d"]').getBoundingClientRect().y > y, from[1]);
    const to = await w.point("d"), now = await ring();
    near("its own drawing goes along as it is", [now[0] - was[0], now[1] - was[1]], [to[0] - from[0], to[1] - from[1]], 0.6);
    await page.mouse.up(); await w.done();
    near("and is drawn there", await ring(), now, 1.5);
    await piece(w, "Sun").click();
    same("a new one is a plain box with its name until then", await w.svg((svg) => [...svg.querySelectorAll("text")].map((t) => t.textContent)), ["Sun"]);
    await w.shot("kit-drawn-new");
    await w.done();
    same("and then its drawing", [await w.svg((svg) => svg.querySelectorAll("text").length), await page.locator(".flow-box").count(), await page.locator(".figure-failure").isVisible()], [0, 3, false]);
    await w.click("d");
    const grip = await page.evaluate(() => { const r = document.querySelector('[data-side="1 1"] .dot').getBoundingClientRect(); return [r.x + 3, r.y + 3]; });
    await w.drag(grip, [grip[0] + 40, grip[1] + 30]); await w.done();
    same("given a size, it still draws", await page.locator(".figure-failure").isVisible(), false);
    await w.drag(await w.hold("d", "bottom"), await w.point("s"));
    has("this kit's own first kind", await w.text(), '("d", "s", (kind: "radio", from: "bottom"))');
    await w.done();
    await page.context().close();
  }

  // ---- a phone ----
  for (const colorScheme of ["light", "dark"]) {
    const w = await open("Blank.typ", { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, colorScheme }), { page } = w, cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await page.touchscreen.tap(...await w.point("database"));
    same(`390 px, ${colorScheme}: a tap chooses the database`, await w.chosen(), ["database"]);
    const bars = () => page.evaluate(() => [...document.querySelectorAll(".figure-says .flow-bar")].filter((el) => el.checkVisibility()).map((el) => el.className.replace(/.*flow-bar-(\w+).*/, "$1"))), stage = () => page.evaluate(() => document.querySelector(".figure-stage").clientHeight);
    same("its bar is at the foot of the picture, not beside the box", await bars(), ["box"]);
    const [x, y] = await w.point("database"), height = await stage();
    await touch("touchStart", x, y);
    for (let i = 1; i <= 8; i++) { await touch("touchMove", x + 4 * i, y + 4 * i); await pause(16); }
    await page.waitForFunction((x) => { const r = document.querySelector('.flow-box[data-id="database"]').getBoundingClientRect(); return r.x + r.width / 2 > x + 12; }, x);
    same("and stays there during a drag, so that nothing else moves", [await bars(), await stage()], [["box"], height]);
    await w.shot(`kit-drag-390-${colorScheme}`);
    await touch("touchEnd");
    await page.keyboard.press("Control+z");
    await w.done();
    await page.context().close();
  }
});
