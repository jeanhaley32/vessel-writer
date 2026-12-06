// Browser test of the question card and what it does to the conversation window: the states a card goes through (wrong try,
// right answer, explained, similar, moved on), a card under the story, text that must stay inert, storage that is not there,
// a question opening for someone whose window is closed or on another person, focus and staleness, the ARIA of the tabs, and
// the layout promises (nothing already on screen moves when a hint or a note appears, no page scroll). It uses the stub of
// lessons_page.mjs, so no lesson, script or database is involved and nothing live is touched.
//
//   node tests/lessons_card.test.mjs <playwright-core dir> <chromium>
import { playwright, checks, startServer, open, box, visible, tabs, CARD, TOPIC, line, refuse } from "./lessons_page.mjs";

const [pwDir, chromiumPath] = process.argv.slice(2);
const chromium = playwright(pwDir);
const { expect, truthy, near, finish } = checks();

const TOOL = { ...CARD, id: "tool", type: "choice", unit: "", ask: "Which tool lists a folder?", options: ["cd", "ls", "rm"], hints_more: true };
const resolved = (card, correct, explained, extra = {}) => ({ ...card, can_explain: false, result: { correct, explained, working: "ls lists a folder.\n\n```\nls -l\n```", answer: ["ls"], why: null }, ...extra });
const text = (page, sel) => page.locator(sel).first().innerText().then((t) => t.replace(/\s+/g, " ").trim());
const raw = (page, sel) => page.locator(sel).first().textContent();
const count = (page, sel) => page.locator(sel).count();
const active = (page) => page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.dataset.focus || a.tagName) : null; });
const pick = async (page, value) => { await page.check(`input[value="${value}"]`); await page.click("#talk-desk .q-go.primary"); await page.waitForTimeout(120); };

const server = await startServer();
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
try {
  // --- a wrong try, then a right one ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [TOOL] });
    world.api.answer = (body) => body.close ? (world.questions = [], { ok: true })
      : body.answer === "ls" ? { correct: true, tries_used: 2, can_explain: false, why: "", result: resolved(TOOL, true, false).result, next: null }
        : { correct: false, tries_used: 1, can_explain: false, why: "cd changes folder; it does not list one.", result: null, next: null };
    expect("wrong: one primary button on an open card", await count(page, "#talk-desk .q-go.primary"), 1);
    const submit = await box(page, "#talk-desk .q-go.primary");
    const row = await box(page, "#talk-desk .q-opt"), options = await box(page, "#talk-desk .q-set");
    truthy("wrong: an option row is at least 44px tall and as wide as the list", row.height >= 43.5 && row.width >= options.width - 1);
    await pick(page, "cd");
    expect("wrong: the answer is posted as picked", world.calls.map((c) => c.body), [{ id: "tool", answer: "cd" }]);
    expect("wrong: it says Not yet and why", await text(page, "#talk-desk .q-note"), "Not yet. cd changes folder; it does not list one.");
    expect("wrong: no answer is given away", await count(page, "#talk-desk .q-result"), 0);
    near("wrong: the Submit button did not move when the note appeared", (await box(page, "#talk-desk .q-go.primary")).y, submit.y, 0.5);
    expect("wrong: the pick is still ticked", await page.locator('input[value="cd"]').isChecked(), true);
    expect("wrong: the note is a status region", await page.locator("#talk-desk .q-note").getAttribute("role"), "status");
    expect("wrong: focus is back on the first option, in this card", await active(page), "primary");

    await pick(page, "ls");
    expect("right: it says Correct", (await text(page, "#talk-desk .q-verdict")), "Correct.");
    expect("right: with Close, the set being over, and nothing else but that primary", await page.locator("#talk-desk .q-next .q-go").allInnerTexts(), ["Close"]);
    expect("right: one primary button", await count(page, "#talk-desk .q-go.primary"), 1);
    expect("right: the form is gone", await count(page, "#talk-desk .q-form"), 0);
    expect("right: the working is rendered with its code", [await text(page, "#talk-desk .q-working"), await count(page, "#talk-desk .q-working pre")], ["ls lists a folder. ls -l", 1]);
    await page.click("#talk-desk .q-next .q-go");
    await page.waitForTimeout(150);
    expect("right: Close puts the card away", [await count(page, "#talk-desk .q-card"), world.calls.at(-1).body], [0, { id: "tool", close: true }]);
    expect("right: and the desk has no Question tab left", (await tabs(page, "#talk-tabs")).map((t) => t.id), ["ask"]);
    expect("wrong: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- right answer, and another card follows: Next, with no request ---
  {
    const NEXT = { ...TOOL, id: "tool2", ask: "Which tool removes a file?" };
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [TOOL] });
    world.api.answer = (body) => { world.questions = [NEXT]; return { correct: true, tries_used: 1, can_explain: false, why: "", result: resolved(TOOL, true, false).result, next: "tool2" }; };
    await pick(page, "ls");
    expect("next: the page asked for the cards again before drawing the buttons, so it says Next", await page.locator("#talk-desk .q-next .q-go").allInnerTexts(), ["Next"]);
    const before = world.calls.length;
    await page.click("#talk-desk .q-next .q-go");
    await page.waitForTimeout(100);
    expect("next: the next card shows without a request", [await text(page, "#talk-desk .q-ask"), world.calls.length], ["Which tool removes a file?", before]);
    expect("next: the first option has the focus", await active(page), "primary");
    await page.context().close();
  }

  // --- explain, a similar one, move on ---
  {
    const STUCK = { ...CARD, tries_used: 3, can_explain: true, hints_more: true, hints: ["Start with the part not promised."] };
    const SIMILAR = { ...CARD, id: "q1b", ask: "98% of 1,500 minutes?", can_explain: false };
    const NEXT = { ...CARD, id: "q2", ask: "The second question." };
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [STUCK] });
    world.api.explain = () => resolved({ ...STUCK, can_similar: true }, false, true, { can_similar: true, result: { correct: false, explained: true, working: "2% of 600 is **12**.", answer: 12, why: null } });
    world.api.similar = () => { world.questions = [SIMILAR]; return SIMILAR; };
    world.api.skip = () => { world.questions = [NEXT]; return { ok: true, next: "q2" }; };
    expect("explain: Explain this is offered, after Submit and Hint", await page.locator("#talk-desk .q-actions .q-go").allInnerTexts(), ["Submit", "Hint", "Explain this"]);
    await page.click("text=Explain this");
    await page.waitForSelector("#talk-desk .q-result");
    expect("explain: the working is shown", await text(page, "#talk-desk .q-working"), "2% of 600 is 12.");
    expect("explain: with the answer", await text(page, "#talk-desk .q-key"), "The answer: 12 minutes");
    expect("explain: and the verdict", await text(page, "#talk-desk .q-verdict"), "Here is how it works.");
    expect("explain: Try a similar one is the primary, Move on is the other", await page.locator("#talk-desk .q-next .q-go").evaluateAll((els) => els.map((e) => [e.textContent, e.classList.contains("primary")])), [["Try a similar one", true], ["Move on", false]]);
    expect("explain: the hints are not kept over the working", await count(page, "#talk-desk .q-hints"), 0);
    await page.click("text=Try a similar one");
    await page.waitForSelector("#talk-desk .q-form");
    expect("similar: the similar question takes the place", await text(page, "#talk-desk .q-ask"), "98% of 1,500 minutes?");
    await page.context().close();

    const again = await open(browser, server.base, { width: 1400, questions: [{ ...STUCK }] });
    again.world.api.explain = () => resolved({ ...STUCK, can_similar: false }, false, true, { result: { correct: false, explained: true, working: "Work.", answer: 12, why: null } });
    again.world.api.skip = () => { again.world.questions = [NEXT]; return { ok: true, next: "q2" }; };
    await again.page.click("text=Explain this");
    await again.page.waitForSelector("#talk-desk .q-result");
    await again.page.click("text=Move on");
    await again.page.waitForSelector("#talk-desk .q-form");
    expect("move on: skip is posted and the next card opens", [again.world.calls.at(-1), await text(again.page, "#talk-desk .q-ask")], [{ path: "skip", body: { id: "q1" } }, "The second question."]);
    expect("move on: no error is shown", await count(again.page, "#talk-desk .q-note"), 0);
    await again.page.context().close();
  }

  // --- a card under the story, and storage that is not there ---
  {
    const STORY = { ...CARD, by: null, id: "story", type: "text", unit: "", ask: "Name a shell." };
    const { page, world } = await open(browser, server.base, { width: 1200, questions: [STORY], talking: null, storage: false });
    await page.waitForSelector("#story-question .q-card");
    expect("story: the card sits under the story and the window is not opened", [await visible(page, "#story-question"), await visible(page, "#talk")], [true, false]);
    expect("story: the header is just Question", await raw(page, "#story-question .q-head h3"), "Question");
    world.api.answer = () => ({ correct: true, tries_used: 0, can_explain: false, why: "", result: { correct: true, explained: false, working: "", answer: "bash", why: null }, next: null });
    await page.fill("#story-question input", "bash");
    await page.press("#story-question input", "Enter");
    await page.waitForSelector("#story-question .q-result");
    expect("story: Enter submits, and Correct shows", [await text(page, "#story-question .q-verdict"), world.calls[0].body], ["Correct.", { id: "story", answer: "bash" }]);
    expect("story: no page errors with storage unavailable", page.errors, []);
    await page.context().close();
  }

  // --- text that must stay inert ---
  {
    const EVIL = { ...CARD, id: "evil", type: "choice", unit: "", ask: "<script>window.__x = 1</script> Say \"hi\" & <img src=x onerror=\"window.__x = 1\"> 'now'", options: ["<b>bold</b>", "a \"quoted\" <i>one</i>"],
      hints_more: false, hints: ["<img src=x onerror=\"window.__x = 2\"> and <script>window.__x = 3</script>"] };
    const { page } = await open(browser, server.base, { width: 1400, questions: [EVIL] });
    await page.waitForTimeout(200);
    expect("inert: nothing ran", await page.evaluate(() => window.__x), undefined);
    expect("inert: no script, image or element came from the text", await count(page, "#talk-desk script, #talk-desk img, #talk-desk .q-opt b, #talk-desk .q-opt i"), 0);
    truthy("inert: the question shows the tags as text", (await text(page, "#talk-desk .q-ask")).includes("<script>window.__x = 1</script>"));
    expect("inert: so do the options", await page.locator("#talk-desk .q-opt").allInnerTexts(), ["<b>bold</b>", 'a "quoted" <i>one</i>']);
    truthy("inert: and the hint", (await text(page, "#talk-desk .q-hints")).includes("<script>window.__x = 3</script>"));
    expect("inert: no page errors", page.errors, []);
    await page.context().close();
  }

  // --- tables in the text of a question ---
  {
    const TABLE = { ...CARD, id: "tbl", type: "text", unit: "", ask: "Read the table.\n\n| Job | Starts | Averyveryverylongunbrokencolumnheadingthatkeepsgoing | Another wide column heading | And a last one |\n|:--|:-:|--:|---|---|\n| backup | 02:30 | 25 | `x` <b>no</b> | y \\| z |\n| rotate | 03:00 | 10 | | |\n\nThen answer." };
    const { page } = await open(browser, server.base, { width: 700, questions: [TABLE] });
    expect("table: a header row and two body rows", [await count(page, "#talk-desk .q-ask table th"), await count(page, "#talk-desk .q-ask table tbody tr")], [5, 2]);
    expect("table: alignment from the separator row", await page.locator("#talk-desk .q-ask table th").evaluateAll((els) => els.map((e) => e.className)), ["al-l", "al-c", "al-r", "", ""]);
    expect("table: cells are inline text, escaped, with an escaped pipe kept", [await count(page, "#talk-desk .q-ask table b"), await count(page, "#talk-desk .q-ask table code"), (await page.locator("#talk-desk .q-ask table td").nth(4).innerText())], [0, 1, "y | z"]);
    expect("table: the text around it stays paragraphs", await page.locator("#talk-desk .q-ask > p").allInnerTexts(), ["Read the table.", "Then answer."]);
    const wide = await page.locator("#talk-desk .q-ask table").evaluate((t) => ({ scrolls: t.scrollWidth > t.clientWidth, over: getComputedStyle(t).overflowX }));
    expect("table: a wide one scrolls sideways inside the question", wide, { scrolls: true, over: "auto" });
    expect("table: and the page does not", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.context().close();
  }

  // --- a table that is too big is plain text; a small one is a table wherever the text is shown ---
  {
    const grid = (cols, rows) => [`| ${Array.from({ length: cols }, (_, i) => `h${i}`).join(" | ")} |`, `|${"---|".repeat(cols)}`,
      ...Array.from({ length: rows }, (_, r) => `| ${Array.from({ length: cols }, (_, i) => `${r}.${i}`).join(" | ")} |`)].join("\n");
    const ask = (id, body) => ({ ...CARD, id, type: "text", unit: "", ask: `Before.\n\n${body}\n\nAfter.` });
    const shape = (page) => page.evaluate(() => ({ tables: document.querySelectorAll("#talk-desk .q-ask table").length, paragraphs: document.querySelectorAll("#talk-desk .q-ask > p").length,
      cls: document.querySelector("#talk-desk .q-ask table")?.className ?? null }));
    for (const [what, body, want] of [
      ["3x3", grid(3, 3), { tables: 1, paragraphs: 2, cls: "md-table" }],
      ["20 columns", grid(20, 2), { tables: 1, paragraphs: 2, cls: "md-table" }],
      ["21 columns", grid(21, 2), { tables: 0, paragraphs: 3, cls: null }],
      ["400 columns", grid(400, 2), { tables: 0, paragraphs: 3, cls: null }],
      ["200 rows", grid(3, 200), { tables: 1, paragraphs: 2, cls: "md-table" }],
      ["201 rows", grid(3, 201), { tables: 0, paragraphs: 3, cls: null }],
    ]) {
      const { page } = await open(browser, server.base, { width: 700, questions: [ask("big", body)] });
      expect(`table size: ${what}`, await shape(page), want);
      if (!want.tables) truthy(`table size: ${what} keeps its text`, (await text(page, "#talk-desk .q-ask")).includes("h0"));
      await page.context().close();
    }

    const message = { seq: 3, from: "them", speaker: "Mr. Marlow", style: "dialogue", text: `Here:\n\n${grid(3, 3)}` };
    const { page } = await open(browser, server.base, { width: 700, threads: { marlow: [line(null), message] } });
    const look = await page.evaluate(() => { const t = document.querySelector("#talk-log table, #talk table"); if (!t) return null;
      const td = t.querySelector("td"), cs = getComputedStyle(td); return { cls: t.className, rows: t.querySelectorAll("tr").length, border: cs.borderTopWidth, collapse: getComputedStyle(t).borderCollapse, over: getComputedStyle(t).overflowX, inCard: !!t.closest(".q-card") }; });
    expect("table elsewhere: a conversation line gets the same table and its styling", look, { cls: "md-table", rows: 4, border: "1px", collapse: "collapse", over: "auto", inCard: false });
    await page.context().close();
  }

  // --- the 429 message and the typed answer ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [CARD] });
    let rush = true;
    world.api.answer = () => rush ? refuse(429, "one at a time, please") : { correct: false, tries_used: 1, can_explain: false, why: "", result: null, next: null };
    await page.fill("#talk-desk input", "7.5");
    await page.press("#talk-desk input", "Enter");
    await page.waitForSelector("#talk-desk .q-note");
    expect("429: the page says so in its own words", await text(page, "#talk-desk .q-note"), "One at a time, please.");
    expect("429: the typed answer is still in the box", await page.inputValue("#talk-desk input"), "7.5");
    expect("429: and it is not styled as an error", await count(page, "#talk-desk .q-note.error"), 0);
    rush = false;
    await page.press("#talk-desk input", "Enter");
    await page.waitForFunction(() => document.querySelector("#talk-desk .q-note strong")?.textContent === "Not yet.");
    expect("429: trying again goes through", await page.inputValue("#talk-desk input"), "7.5");
    await page.context().close();
  }

  // --- a card that is no longer open: refresh, no error ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [TOOL] });
    world.api.answer = (body) => body.close ? (world.questions = [], refuse(404, "that question is not open")) : { correct: true, tries_used: 1, can_explain: false, why: "", result: resolved(TOOL, true, false).result, next: null };
    await pick(page, "ls");
    await page.click("#talk-desk .q-next .q-go");
    await page.waitForTimeout(250);
    expect("stale: a 404 on Close shows no error", [await count(page, ".q-note"), await count(page, "#talk-desk .q-card")], [0, 0]);
    await page.context().close();
  }

  // --- the card under test lays out: nothing moves when a hint comes, and no page scroll ---
  {
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [{ ...CARD, hints_more: true }] });
    world.api.hint = () => ({ ...CARD, hints: ["First hint, with `code`."], hints_more: true });
    const before = await box(page, "#talk-desk .q-go.primary");
    await page.click("text=Hint");
    await page.waitForSelector("#talk-desk .q-hints li");
    await page.waitForTimeout(350);
    near("layout: the Submit button did not move when a hint appeared", (await box(page, "#talk-desk .q-go.primary")).y, before.y, 0.5);
    expect("layout: the hint list is numbered and labelled", [await text(page, "#talk-desk .q-hints h4"), await page.locator("#talk-desk .q-hints ol").count()], ["HINTS", 1]);
    expect("layout: focus stays on the Hint button", await active(page), "hint");
    expect("layout: no page scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1), true);
    await page.context().close();
  }

  // --- motion: a hint eases in, and not at all when motion is reduced ---
  for (const [motion, want] of [["no-preference", "q-in"], ["reduce", "none"]]) {
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [{ ...CARD, hints_more: true, hints: ["one"] }], reducedMotion: motion });
    world.api.hint = () => ({ ...CARD, hints: ["one", "two"], hints_more: false });
    await page.click("text=Hint");
    await page.waitForSelector("#talk-desk .q-hints li.q-enter");
    expect(`motion (${motion}): the new hint's animation`, await page.locator("#talk-desk .q-hints li.q-enter").evaluate((e) => getComputedStyle(e).animationName), want);
    expect(`motion (${motion}): only the new hint is marked`, await count(page, "#talk-desk .q-hints li.q-enter"), 1);
    await page.context().close();
  }

  // --- focus goes to the card that changed ---
  {
    const STORY = { ...CARD, by: null, id: "story", type: "text", unit: "", ask: "Name a shell.", hints_more: true };
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [STORY, { ...CARD, hints_more: true }] });
    world.api.hint = () => ({ ...CARD, hints: ["h"], hints_more: true });
    await page.waitForSelector("#story-question .q-card");
    await page.click("#talk-desk >> text=Hint");
    await page.waitForSelector("#talk-desk .q-hints");
    expect("focus: the card that changed takes it", await page.evaluate(() => document.activeElement.closest(".q-host")?.id), "talk-desk");
    await page.click("#story-question >> text=Hint");
    await page.waitForTimeout(150);
    expect("focus: the other card did not pull it away and the story's does not either, it stays where he clicked", await page.evaluate(() => document.activeElement.closest(".q-host")?.id), "story-question");
    await page.context().close();
  }

  // --- ARIA of the tabs ---
  {
    const labelled = (page, sel) => page.locator(sel).evaluate((p) => { const t = document.getElementById(p.getAttribute("aria-labelledby")); return { role: p.getAttribute("role"), tab: !!t, visible: !!t && t.getClientRects().length > 0, controls: t ? t.getAttribute("aria-controls") === p.id : false }; });
    const { page } = await open(browser, server.base, { width: 1400, questions: [CARD] });
    expect("aria wide: the Question panel is a tabpanel labelled by a visible tab", await labelled(page, "#desk-question"), { role: "tabpanel", tab: true, visible: true, controls: true });
    expect("aria wide: the conversation is not a tabpanel there", await page.locator("#talk-convo").getAttribute("role"), null);
    await page.click("#talk-fold");
    expect("aria folded: no tab is selected while its panel is hidden", (await tabs(page, "#talk-tabs")).map((t) => t.selected), ["false", "false"]);
    expect("aria folded: the panel's label is still a tab on screen", (await labelled(page, "#desk-question")).visible, true);
    expect("aria folded: one tab keeps the tab stop", await page.locator("#talk-tabs [role=tab][tabindex='0']").count(), 1);
    await page.click("#talk-tabs [data-tab=question]");
    expect("aria folded: a tab opens the desk again with it selected", (await tabs(page, "#talk-tabs")).map((t) => t.selected), ["false", "true"]);
    await page.context().close();

    const narrow = await open(browser, server.base, { width: 500, questions: [CARD] });
    expect("aria narrow: the Talk tab controls a tabpanel", [await narrow.page.locator("#talk-views-talk").getAttribute("aria-controls"), await narrow.page.locator("#talk-convo").getAttribute("role")], ["talk-convo", "tabpanel"]);
    expect("aria narrow: the conversation is labelled by the Talk tab, which is on screen", await labelled(narrow.page, "#talk-convo"), { role: "tabpanel", tab: true, visible: true, controls: true });
    expect("aria narrow: the Question panel is labelled by the switch, not by the hidden strip", await labelled(narrow.page, "#desk-question"), { role: "tabpanel", tab: true, visible: true, controls: true });
    expect("aria narrow: Question view is selected", (await tabs(narrow.page, "#talk-views")).map((t) => [t.id, t.selected]), [["talk", "false"], ["ask", "false"], ["question", "true"]]);
    await narrow.page.context().close();
  }

  // --- status regions are not made again when their text has not changed ---
  {
    const done = resolved({ ...CARD, can_similar: true }, false, true, { result: { correct: false, explained: true, working: "Work.", answer: 12, why: null } });
    const { page, world } = await open(browser, server.base, { width: 1400, questions: [done] });
    await page.evaluate(() => { document.querySelector("#talk-desk .q-result").__mine = true; });
    world.set([{ ...done, tries_used: 9 }]);
    await page.waitForFunction(() => document.querySelector("#talk-desk .q-card") && /"tries_used":9/.test(document.getElementById("talk-desk").dataset.sig || ""), null, { timeout: 4000 });
    expect("status: the result is the same element after a redraw with the same text", await page.evaluate(() => document.querySelector("#talk-desk .q-result").__mine === true), true);
    world.set([{ ...done, result: { ...done.result, working: "Other work." } }]);
    await page.waitForFunction(() => /Other work/.test(document.querySelector("#talk-desk .q-working")?.textContent || ""), null, { timeout: 4000 });
    expect("status: and a new one when the text changed", await page.evaluate(() => document.querySelector("#talk-desk .q-result").__mine === true), false);
    await page.context().close();

    const wrong = await open(browser, server.base, { width: 1400, questions: [TOOL] });
    wrong.world.api.answer = () => ({ correct: false, tries_used: 1, can_explain: false, why: "cd changes folder.", result: null, next: null });
    await pick(wrong.page, "cd");
    await wrong.page.evaluate(() => { document.querySelector("#talk-desk .q-note").__mine = true; });
    wrong.world.set([{ ...TOOL, tries_used: 1 }]);
    await wrong.page.waitForFunction(() => /"tries_used":1/.test(document.getElementById("talk-desk").dataset.sig || ""), null, { timeout: 4000 });
    expect("status: the note is the same element after a redraw with the same text", await wrong.page.evaluate(() => document.querySelector("#talk-desk .q-note").__mine === true), true);
    await wrong.page.context().close();
  }

  // --- the marker is on the tab, and in the title only when the tab is out of sight ---
  {
    const { page } = await open(browser, server.base, { width: 1400, questions: [CARD] });
    expect("marker: on the Question tab, the title does not repeat it", [(await tabs(page, "#talk-tabs"))[1].dot, await visible(page, "#talk-wait")], [true, false]);
    await page.click("#talk-tabs [data-tab=ask]");
    expect("marker: on the Ask tab, the title says it", [(await tabs(page, "#talk-tabs"))[1].dot, await visible(page, "#talk-wait")], [true, true]);
    await page.click("#talk-tabs [data-tab=question]");
    await page.click("#talk-fold");
    expect("marker: folded, the title says it", [(await tabs(page, "#talk-tabs"))[1].dot, await visible(page, "#talk-wait")], [true, true]);
    await page.context().close();
  }

  // --- a question opens for someone whose window is closed or on another person ---
  {
    const threads = { marlow: [line(null)], okoro: [{ seq: 3, from: "them", speaker: "Ms. Okoro", style: "dialogue", text: "Hello." }] };
    const asked = { ...CARD, by: "marlow" };
    const raised = async (page) => ({ name: await text(page, "#talk-name"), shown: await visible(page, "#talk"), selected: (await tabs(page, "#talk-tabs")).filter((t) => t.selected === "true").map((t) => t.id) });

    // showing someone else: it comes to Marlow on Question, and the keys stay where they were
    let o = await open(browser, server.base, { width: 1400, threads, talking: "okoro" });
    expect("open for another: the window starts on Ms. Okoro", await text(o.page, "#talk-name"), "Ms. Okoro");
    await o.page.focus("#act-input");
    o.world.ask(asked);
    await o.page.waitForFunction(() => document.getElementById("talk-name").textContent === "Mr. Marlow", null, { timeout: 5000 });
    expect("open for another: Marlow's window is up on Question", await raised(o.page), { name: "Mr. Marlow", shown: true, selected: ["question"] });
    expect("open for another: the keys stayed in the story's input", await active(o.page), "act-input");
    await o.page.context().close();

    // a line half typed to someone else is not carried to Marlow
    o = await open(browser, server.base, { width: 1400, threads, talking: "okoro" });
    await o.page.fill("#talk-input", "half a line for Ms. Okoro");
    o.world.ask(asked);
    await o.page.waitForTimeout(700);
    expect("half typed: the window stays with Ms. Okoro, so the line goes to her", [await text(o.page, "#talk-name"), await o.page.inputValue("#talk-input")], ["Ms. Okoro", "half a line for Ms. Okoro"]);
    expect("half typed: and her list shows who is asking", await o.page.locator("#talk-people button.asking").allInnerTexts(), ["Mr. Marlow"]);
    await o.page.context().close();

    // closed: the window opens, raised, on Question
    o = await open(browser, server.base, { width: 1400, threads, talking: "marlow" });
    await o.page.click("#talk .float-close");
    expect("closed: the window is closed", await visible(o.page, "#talk"), false);
    await o.page.focus("#act-input");
    o.world.ask(asked);
    await o.page.waitForSelector("#talk:not([hidden])", { timeout: 5000 });
    expect("closed: the window opens on Question", await raised(o.page), { name: "Mr. Marlow", shown: true, selected: ["question"] });
    expect("closed: it is in front", await o.page.evaluate(() => document.getElementById("talk").classList.contains("front")), true);
    expect("closed: and the keys are where they were", await active(o.page), "act-input");
    await o.page.context().close();

    // folded: it opens, the desk stays folded and the marker shows
    o = await open(browser, server.base, { width: 1400, threads, talking: "marlow", init: { lessons_desk_folded: true } });
    await o.page.click("#talk .float-close");
    o.world.ask(asked);
    await o.page.waitForSelector("#talk:not([hidden])", { timeout: 5000 });
    await o.page.waitForTimeout(200);
    expect("folded: the desk stays a rail", (await box(o.page, "#talk-desk-pane")).width < 60, true);
    expect("folded: the marker shows on the rail and in the title", [(await tabs(o.page, "#talk-tabs")).filter((t) => t.dot).map((t) => t.id), await visible(o.page, "#talk-wait")], [["question"], true]);
    await o.page.context().close();

    // narrow: the Question view is selected and the marker is on the switch
    o = await open(browser, server.base, { width: 500, threads, talking: "okoro" });
    o.world.ask(asked);
    await o.page.waitForFunction(() => document.getElementById("talk-name").textContent === "Mr. Marlow", null, { timeout: 5000 });
    expect("narrow: the Question view is selected, marked", (await tabs(o.page, "#talk-views")).filter((t) => t.selected === "true" || t.dot).map((t) => [t.id, t.selected, t.dot]), [["question", "true", true]]);
    expect("narrow: the card is on screen", await visible(o.page, "#talk-desk .q-card"), true);
    await o.page.context().close();

    // narrow: a player typing in the story, the side chat or the conversation box is not put in another window
    for (const field of ["act-input", "ooc-input", "talk-input"]) {
      o = await open(browser, server.base, { width: 500, threads, talking: "okoro" });
      await o.page.evaluate((id) => { const e = document.getElementById(id); e.disabled = false; e.focus(); }, field);
      o.world.ask(asked);
      await o.page.waitForTimeout(700);
      expect(`narrow typing in ${field}: the window stays with Ms. Okoro`, [await text(o.page, "#talk-name"), await active(o.page)], ["Ms. Okoro", field]);
      expect(`narrow typing in ${field}: only the marker shows`, await o.page.locator("#talk-people button.asking").allInnerTexts(), ["Mr. Marlow"]);
      await o.page.context().close();
    }
    // and on the person who is asking, the view stays on the conversation
    o = await open(browser, server.base, { width: 500, threads, talking: "marlow" });
    await o.page.evaluate(() => { const e = document.getElementById("act-input"); e.disabled = false; e.focus(); });
    o.world.ask(asked);
    await o.page.waitForTimeout(700);
    const views = await tabs(o.page, "#talk-views");
    expect("narrow typing in the story: the conversation stays up, the marker is on Question", [views.filter((t) => t.selected === "true").map((t) => t.id), views.filter((t) => t.dot).map((t) => t.id)], [["talk"], ["question"]]);
    await o.page.context().close();

    // a card that was already open when the page loaded does not pop a window up
    o = await open(browser, server.base, { width: 1400, threads, talking: null, questions: [asked] });
    await o.page.waitForTimeout(300);
    expect("loaded: a question open before the page was does not open a window", await visible(o.page, "#talk"), false);
    await o.page.context().close();
  }

  // --- on a narrow window with a question waiting, choosing a person does not try to type in a hidden input ---
  {
    const threads = { marlow: [line(null)], okoro: [{ seq: 3, from: "them", speaker: "Ms. Okoro", style: "dialogue", text: "Hello." }] };
    const { page, ctx } = await open(browser, server.base, { width: 500, threads, talking: "okoro", questions: [CARD] });
    await page.evaluate(() => { window.__focused = []; const f = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function (...a) { window.__focused.push(this.id); return f.apply(this, a); }; });
    await page.click("#talk-people button");
    await page.waitForFunction(() => document.getElementById("talk-name").textContent === "Mr. Marlow");
    expect("narrow focus: the Question view is up and the hidden input was not focused", [(await tabs(page, "#talk-views")).filter((t) => t.selected === "true").map((t) => t.id), await page.evaluate(() => window.__focused.includes("talk-input"))], [["question"], false]);
    await ctx.close();
  }

  // --- the phone: the card fills the view and scrolls its question, nothing scrolls sideways ---
  {
    const LONG = { ...CARD, id: "long", type: "text", unit: "", ask: Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of a long question.`).join("\n\n") + "\n\n```\n" + "x".repeat(200) + "\n```" };
    const { page } = await open(browser, server.base, { width: 390, height: 780, questions: [LONG] });
    await page.click("#phone-toggle");
    await page.waitForTimeout(250);
    const win = await box(page, "#talk"), card = await box(page, "#talk-desk .q-card"), ask = await page.locator("#talk-desk .q-ask").evaluate((e) => ({ scrolls: e.scrollHeight > e.clientHeight, over: getComputedStyle(e).overflowY }));
    expect("phone: the card fills the view's height", card.height > win.height * 0.6, true);
    expect("phone: the question scrolls on its own, the form stays on screen", [ask, (await box(page, "#talk-desk .q-go.primary")).y + 36 <= 780], [{ scrolls: true, over: "auto" }, true]);
    expect("phone: the switch has 44px targets", (await box(page, "#talk-views button")).height >= 44, true);
    expect("phone: the page does not scroll sideways", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.context().close();
  }
} finally {
  await browser.close();
  server.stop();
}

finish("lessons card");
