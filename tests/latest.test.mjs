// Test of the "latest tap wins" rule that opening a document relies on (static/latest.js): a new round aborts the
// one before it, a stale round can tell it is stale, and when responses arrive out of order the page ends on the
// document that was tapped last. No browser and no server.
//
//   node tests/latest.test.mjs
// Exits non-zero when any expectation fails.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const { latestWins, wasAborted } = await import(join(HERE, "..", "static", "latest.js"));

const failures = [];
let checks = 0;
const expect = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// A stand-in for fetch: answers after `delay` ms, or rejects with an AbortError when the signal fires first.
const fakeFetch = (what, delay, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => resolve(what), delay);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("aborted", "AbortError")); });
});

// What openDoc does with a ticket: load, drop the answer if stale, otherwise show it. Returns what is on screen.
function opener() {
  const latest = latestWins();
  const screen = { shown: null, errors: [] };
  const open = async (what, delay) => {
    const ticket = latest.begin();
    try {
      const doc = await fakeFetch(what, delay, ticket.signal);
      if (!ticket.isLatest()) return;
      screen.shown = doc;
    } catch (e) {
      if (wasAborted(e) || !ticket.isLatest()) return;
      screen.errors.push(e.message);
    }
  };
  return { open, screen };
}

{
  const latest = latestWins();
  const a = latest.begin();
  expect("the first round is the latest", a.isLatest(), true);
  expect("and its request is live", a.signal.aborted, false);
  const b = latest.begin();
  expect("a new round aborts the one before", a.signal.aborted, true);
  expect("the old round knows it is stale", a.isLatest(), false);
  expect("the new round is the latest and live", [b.isLatest(), b.signal.aborted], [true, false]);
}

{
  const { open, screen } = opener();
  await Promise.all([open("A", 80), open("B", 10)]);   // B, the later tap, answers first; A's answer comes after and is dropped
  expect("A then B, B quicker: ends on B", screen, { shown: "B", errors: [] });
}

{
  const { open, screen } = opener();
  await Promise.all([open("A", 10), open("B", 80)]);   // A answers first but was already superseded (and aborted)
  expect("A then B, A quicker: still ends on B, and A's abort is not an error", screen, { shown: "B", errors: [] });
}

{
  const { open, screen } = opener();
  const pending = [open("A", 60), open("B", 40), open("C", 20)];
  await Promise.all(pending);
  expect("three taps: ends on the last", screen, { shown: "C", errors: [] });
}

{
  const { open, screen } = opener();
  await open("A", 5);
  await sleep(5);
  await open("B", 5);
  expect("taps that do not overlap each show in turn", screen, { shown: "B", errors: [] });
}

{
  const latest = latestWins();
  const shown = [];
  const open = async (what, fail) => {
    const ticket = latest.begin();
    try { await sleep(5); if (fail) throw new Error("boom " + what); if (ticket.isLatest()) shown.push(what); }
    catch (e) { if (wasAborted(e) || !ticket.isLatest()) return; shown.push("error:" + e.message); }
  };
  await Promise.all([open("A", true), open("B", false)]);
  expect("a failure of a superseded round is not reported", shown, ["B"]);
  await open("C", true);
  expect("a failure of the latest round is reported", shown, ["B", "error:boom C"]);
}

expect("an AbortError is recognised", wasAborted(new DOMException("x", "AbortError")), true);
expect("other errors are not", [wasAborted(new Error("x")), wasAborted(null), wasAborted(undefined)], [false, false, false]);

if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  console.error(`${failures.length} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`ok: ${checks} checks`);
