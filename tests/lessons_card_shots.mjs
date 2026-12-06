// Screenshots of the question card in every state, for looking at. It uses the same stub as the page tests (lessons_page.mjs):
// a person's window with a card on its desk, and one card under the story, at desktop and phone width, in the light theme and a
// dark one. Not a test: nothing is asserted, the PNGs are the output.
//
//   node tests/lessons_card_shots.mjs <playwright-core dir> <chromium> [out dir] [only]
// With no out dir the PNGs go in a fresh temporary folder, whose path is printed at the end.
// `only` is a substring of a state name, a viewport name or a theme to limit what is drawn (for example "phone" or "explained").
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { playwright, startServer, open, CARD } from "./lessons_page.mjs";

const [pwDir, chromiumPath, outArg, only = ""] = process.argv.slice(2);
const OUT = outArg || mkdtempSync(join(tmpdir(), "qcards-"));
mkdirSync(OUT, { recursive: true });
const chromium = playwright(pwDir);

const base = { ...CARD, by: "marlow" };
const CHOICE = { ...base, id: "tool", type: "choice", unit: "", ask: "Which tool lists the files in a folder?", options: ["cd", "ls", "rm", "cat"], position: 2, of: 4 };
const CHOICES = { ...base, id: "read", type: "choices", unit: "", ask: "Which of these only **read** a file and never change it?", options: ["cat", "rm", "less", "mv", "head"] };
const TEXT = { ...base, id: "where", type: "text", unit: "", ask: "Which command shows the folder you are in?" };
const LONG = { ...base, id: "long", type: "text", unit: "",
  ask: "A script runs every night at 02:30 and writes its output to a log. Read the crontab below, then say what is wrong with it.\n\n```\n30 2 * * * /usr/local/bin/backup.sh >> /var/log/backup.log 2>&1\n0 3 * * * /usr/local/bin/rotate-the-logs-and-compress-them-for-the-archive --keep 14 --verbose\n```\n\nThese are the limits it has:\n\n| Job | Starts | Minutes allowed |\n|---|:-:|--:|\n| backup | 02:30 | 25 |\n| rotate | 03:00 | 10 |\n\nName the one job that can overlap the next, and why: the log is **shared** and `rotate` moves it while `backup` may still be writing." };
const WORKING = "The part not promised is 2%.\n\n$0.02 \\times 600 = 12$\n\n```\necho $((600 * 2 / 100))\n```";
const resolved = (card, correct, explained) => ({ ...card, result: { correct, explained, working: WORKING, answer: card.type === "number" ? 12 : ["ls"], why: null } });

const STATES = {
  "1-number": { cards: [base] },
  "2-choice": { cards: [CHOICE] },
  "3-choices": { cards: [CHOICES] },
  "4-text": { cards: [TEXT] },
  "5-wrong-with-why": { cards: [CHOICE], act: async (page, world) => {
    world.api.answer = () => ({ correct: false, tries_used: 1, can_explain: false, why: "cd changes folder; it does not list one.", result: null, next: null });
    await page.check('input[value="cd"]');
    await page.click(".q-go.primary");
    await page.waitForSelector(".q-note");
  } },
  "6-two-hints": { cards: [{ ...base, hints: ["Work out the part you did not promise first.", "On other numbers: 90% of 100 minutes leaves 10 minutes."], hints_more: false }] },
  "7-correct": { cards: [resolved({ ...base, of: 2, held: false }, true, false)] },
  "8-explained": { cards: [{ ...resolved(base, false, true), tries_used: 3, can_similar: true, hints: ["Work out the part you did not promise first."] }] },
  "9-long": { cards: [LONG] },
  "10-story": { cards: [{ ...TEXT, by: null, id: "story", ask: "Which command shows the folder you are in? Type it as you would at the prompt." }], story: true },
  "12-people-chips": { cards: [base], open: { threads: { marlow: [{ seq: 2, from: "them", speaker: "Mr. Marlow", style: "dialogue", text: "Hello." }],
    okoro: [{ seq: 3, from: "them", speaker: "Ms. Okoro", style: "dialogue", text: "Hi." }], pell: [{ seq: 4, from: "them", speaker: "Mr. Pell", style: "dialogue", text: "Morning." }],
    bedel: [{ seq: 5, from: "them", speaker: "Mrs. Bedel-Hartwell", style: "dialogue", text: "Ah." }], dean: [{ seq: 6, from: "them", speaker: "The Dean", style: "dialogue", text: "Yes." }] } } },
  "13-folded": { cards: [base], keepTab: true, open: { init: { lessons_desk_folded: true } } },
  "11-explain-offered": { cards: [{ ...base, tries_used: 3, can_explain: true, hints: ["Work out the part you did not promise first."], hints_more: true }] },
};
const VIEWS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 800 } };
const THEMES = { light: "light", dark: "dark" };

const server = await startServer();
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox"] });
const written = [];
try {
  for (const [vname, vp] of Object.entries(VIEWS)) for (const [tname, theme] of Object.entries(THEMES)) for (const [sname, st] of Object.entries(STATES)) {
    const name = `${sname}-${vname}-${tname}`;
    if (only && !name.includes(only)) continue;
    const { page, world, ctx } = await open(browser, server.base, { ...vp, theme, questions: st.cards, talking: st.story ? null : "marlow", ...(st.open || {}) });
    if (vname === "phone") { await page.click("#phone-toggle").catch(() => {}); await page.waitForTimeout(250); }
    if (st.story && vname === "phone") await page.evaluate(() => { document.body.dataset.screen = "story"; });
    if (!st.story && !st.keepTab) await page.click(vname === "phone" ? "#talk-views [data-tab=question]" : "#talk-tabs [data-tab=question]").catch(() => {});
    await page.waitForSelector(st.story ? "#story-question .q-card" : "#talk-desk .q-card", { timeout: 5000, state: st.keepTab ? "attached" : "visible" }).catch(async (e) => { console.error(name, await page.evaluate(() => document.getElementById("talk").dataset.view + " " + document.getElementById("talk").className + " " + document.getElementById("desk-question").hidden + document.getElementById("talk-desk-pane").className)); throw e; });
    if (st.act) await st.act(page, world);
    await page.waitForTimeout(450);
    // desktop: the window (or, for the story's card, the story column) is the picture; a phone's is the whole screen
    const target = vname === "phone" ? page : page.locator(st.story ? "#story" : "#talk");
    await target.screenshot({ path: join(OUT, `${name}.png`) });
    written.push(name);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.stop();
}
console.log(written.join("\n"));
console.log(`written to ${OUT}`);
