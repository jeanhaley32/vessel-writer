// Browser test of a person's conversation window: two panes (the conversation, and the desk with its Ask and Question tabs),
// the fold to a rail, and the single-pane views on a narrow window. It serves the page from this checkout on a free
// loopback port and answers the lessons API from a stub in the browser (page.route), so no lesson, script or database is
// involved and nothing live is touched (the harness is lessons_page.mjs). The server is stopped by pid at the end, failure or not.
//
//   node tests/lessons_desk.test.mjs <playwright-core dir> <chromium>
// Set SHOT_DIR to also write screenshots there. Exits non-zero when any expectation fails.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { playwright, checks, startServer, open, box, visible, tabs, CARD, TOPIC } from "./lessons_page.mjs";

const [pwDir, chromiumPath] = process.argv.slice(2);
const chromium = playwright(pwDir);
const SHOT_DIR = process.env.SHOT_DIR || "";
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });
const { expect, truthy, near, finish } = checks();
const shot = async (page, name) => { if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, name) }); };

const server = await startServer();
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
try {
  // --- wide: two panes, the Ask tab, the same request as before ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400 });
    truthy("wide: both panes are there", (await visible(page, "#talk-convo")) && (await visible(page, "#talk-desk-pane")));
    const convo = await box(page, "#talk-convo"), desk = await box(page, "#talk-desk-pane"), win = await box(page, "#talk");
    near("wide: the window is about 44rem", win.width, 704, 24);
    near("wide: the split is near 55/45", convo.width / (convo.width + desk.width), 0.55, 0.04);
    truthy("wide: each pane has a sensible width", convo.width >= 14 * 16 && desk.width >= 12 * 16);
    expect("wide: only the Ask tab with no question", (await tabs(page, "#talk-tabs")).map((t) => [t.id, t.selected]), [["ask", "true"]]);
    expect("wide: the switch for narrow windows is not shown", await visible(page, "#talk-views"), false);
    expect("wide: the topic is listed on the Ask tab", await page.locator("#talk-choices button").allInnerTexts(), [TOPIC.label]);
    await page.click("#talk-choices button");
    await page.waitForTimeout(100);
    expect("wide: picking a topic sends the request it always did", world.posts, [{ to: "marlow", choose: TOPIC.id, label: TOPIC.label }]);
    expect("wide: the conversation keeps the whole height", Math.round((await box(page, "#talk-convo")).height), Math.round((await box(page, "#talk-desk-pane")).height));

    // a question opens: the desk goes to Question and marks it
    world.ask(CARD);
    await page.waitForSelector("#talk-desk .q-card", { timeout: 5000 });
    expect("wide: the Question tab is selected and marked, Ask is not", (await tabs(page, "#talk-tabs")).map((t) => [t.id, t.selected, t.dot]), [["ask", "false", false], ["question", "true", true]]);
    expect("wide: the card is in the desk, the topics are tucked behind Ask", [await visible(page, "#talk-desk"), await visible(page, "#talk-choices")], [true, false]);
    expect("wide: the conversation is still there", await visible(page, "#talk-log"), true);
    expect("wide: the conversation's input is usable", await page.locator("#talk-input").isEnabled(), true);
    await shot(page, "desk-wide.png");

    // arrow keys move between tabs
    await page.focus("#talk-tabs [data-tab=question]");
    await page.keyboard.press("ArrowLeft");
    expect("wide: ArrowLeft moves to Ask and focuses it", [(await tabs(page, "#talk-tabs")).map((t) => t.selected), await page.evaluate(() => document.activeElement.dataset.tab)], [["true", "false"], "ask"]);
    expect("wide: the Ask tab panel shows the topics", await visible(page, "#talk-choices"), true);
    await page.keyboard.press("End");
    expect("wide: End moves to the last tab", await page.evaluate(() => document.activeElement.dataset.tab), "question");

    // fold to a rail, remembered
    await page.click("#talk-fold");
    const rail = await box(page, "#talk-desk-pane");
    truthy("fold: the desk is a narrow rail", rail.width < 60);
    expect("fold: the rail still shows the marker", await page.locator("#talk-tabs .desk-dot").count(), 1);
    expect("fold: the choice is stored", await page.evaluate(() => localStorage.getItem("lessons_desk_folded")), "true");
    truthy("fold: the conversation takes the room", (await box(page, "#talk-convo")).width > convo.width + 150);
    await shot(page, "desk-folded.png");
    await page.reload();
    await page.waitForSelector("#talk:not([hidden])");
    truthy("fold: still a rail after a reload", (await box(page, "#talk-desk-pane")).width < 60);
    await page.click("#talk-fold");
    truthy("fold: unfolds again", (await box(page, "#talk-desk-pane")).width > 150);
    expect("fold: and the choice is stored again", await page.evaluate(() => localStorage.getItem("lessons_desk_folded")), "false");
    expect("wide: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- a question opens for a person whose window is closed: it opens on Question, and the keys stay where they were ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400 });
    await page.click("#talk .float-close");
    expect("closed window: closed", await visible(page, "#talk"), false);
    await page.focus("#act-input");
    world.ask(CARD);
    await page.waitForSelector("#talk:not([hidden]) #talk-desk .q-card", { timeout: 5000 });
    expect("closed window: it opens on the Question tab", (await tabs(page, "#talk-tabs")).filter((t) => t.selected === "true").map((t) => t.id), ["question"]);
    expect("closed window: and the keys were not taken", await page.evaluate(() => document.activeElement.id), "act-input");
    await page.context().close();
  }

  // --- wide with nothing to put on a desk ---
  {
    const { page } = await open(browser, server.base, { width: 1400, topics: false });
    expect("empty: the desk is hidden", await visible(page, "#talk-desk-pane"), false);
    const win = await box(page, "#talk"), convo = await box(page, "#talk-convo");
    truthy("empty: the conversation takes the full width", convo.width >= win.width - 4);
    expect("empty: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- a question already open when the page loads ---
  {
    const { page } = await open(browser, server.base, { width: 1400, questions: [CARD] });
    expect("loaded with a question: the desk is on Question", (await tabs(page, "#talk-tabs")).filter((t) => t.selected === "true").map((t) => t.id), ["question"]);
    await page.context().close();
  }

  // --- narrow window: the panes become views behind a switch ---
  {
    const { page, world } = await open(browser, server.base, { width: 500 });
    truthy("narrow: the switch is shown", await visible(page, "#talk-views"));
    expect("narrow: Talk and Ask", (await tabs(page, "#talk-views")).map((t) => [t.label, t.selected]), [["Talk", "true"], ["Ask", "false"]]);
    expect("narrow: the conversation shows, the desk does not", [await visible(page, "#talk-convo"), await visible(page, "#talk-desk-pane")], [true, false]);
    truthy("narrow: the switch's targets are at least 44px", (await box(page, "#talk-views button")).height >= 44);
    await page.click("#talk-views [data-tab=ask]");
    expect("narrow: Ask shows the topics and hides the conversation", [await visible(page, "#talk-choices"), await visible(page, "#talk-convo")], [true, false]);
    await page.click("#talk-views [data-tab=talk]");
    expect("narrow: Talk brings the conversation back", [await visible(page, "#talk-convo"), await visible(page, "#talk-desk-pane")], [true, false]);
    await page.click("#talk-views [data-tab=ask]");
    world.ask(CARD);
    await page.waitForSelector("#talk-desk .q-card", { timeout: 5000 });
    expect("narrow: an open question switches to Question and marks it", (await tabs(page, "#talk-views")).map((t) => [t.id, t.selected, t.dot]), [["talk", "false", false], ["ask", "false", false], ["question", "true", true]]);
    await shot(page, "desk-narrow.png");
    await page.evaluate(() => { const i = document.getElementById("talk-input"); i.value = "hello"; document.getElementById("talk-form").requestSubmit(); });
    await page.waitForTimeout(150);
    expect("narrow: sending a line goes back to Talk", (await tabs(page, "#talk-views")).filter((t) => t.selected === "true").map((t) => t.id), ["talk"]);
    expect("narrow: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- the phone layout fills the screen ---
  {
    const { page } = await open(browser, server.base, { width: 390, height: 780 });
    await page.click("#phone-toggle");
    await page.waitForTimeout(200);
    const win = await box(page, "#talk");
    near("phone: the window is as wide as the screen", win.width, 390, 2);
    truthy("phone: and nearly as tall", win.height > 780 - 120);
    truthy("phone: the switch is shown", await visible(page, "#talk-views"));
    await shot(page, "desk-phone.png");
    await page.context().close();
  }

  // --- a size remembered from the one-pane window is widened once ---
  {
    const { page } = await open(browser, server.base, { width: 1400, init: { lessons_float_talk: { x: 40, y: 80, w: 352, h: 420 } } });
    near("remembered size: widened to two panes", (await box(page, "#talk")).width, 704, 24);
    expect("remembered size: and marked as widened", await page.evaluate(() => JSON.parse(localStorage.getItem("lessons_float_talk")).panes), true);
    await page.context().close();
  }
} finally {
  await browser.close();
  server.stop();
}

finish("lessons desk");
