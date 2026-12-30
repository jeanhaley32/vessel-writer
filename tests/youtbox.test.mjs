// Test of the outbox that carries a tab's live updates to the server (static/youtbox.js): an update the network
// drops is kept and sent again, later ones go together as one merged update, a server that refuses an update is told
// of, and a closed or paused outbox sends nothing. The last case runs real Yjs documents through a link that drops
// requests and answers, and holds the server's text to the tab's. No browser and no server.
//
//   node tests/youtbox.test.mjs
// Exits non-zero when any expectation fails.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const { updateOutbox } = await import(join(HERE, "..", "static", "youtbox.js"));
const { Y } = await import(join(HERE, "..", "static", "vendor", "editor", "vessel-editor.bundle.mjs"));

const failures = [];
let checks = 0;
const expect = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const settle = () => new Promise((ok) => setImmediate(ok));

// A clock a test winds by hand, so backoff is checked by what was asked for and not by waiting.
function clock() {
  const timers = [];
  return {
    schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    cancel: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    waits: () => timers.map((t) => t.ms),
    async fireAt(ms) { const t = timers.splice(timers.findIndex((x) => x.ms === ms), 1)[0]; t.fn(); await settle(); },
    async fire() { const t = timers.splice(timers.indexOf(timers.reduce((a, b) => (b.ms < a.ms ? b : a))), 1)[0]; t.fn(); await settle(); },   // the one that is due first
  };
}

// A link whose answers a test scripts: each request takes the next of `script` ("fail", "drop", or an HTTP status).
// "drop" is a request the server got and applied but whose answer was lost.
function link(script, server = []) {
  const sent = [];
  return {
    sent, server,
    async post(update) {
      sent.push(update);
      const answer = script.length ? script.shift() : 200;
      if (answer === "fail") throw new TypeError("Failed to fetch");
      server.push(update);
      if (answer === "drop") throw new TypeError("Failed to fetch");
      return answer;
    },
  };
}
const concat = (list) => list.join("+");

function outboxOver(l, extra = {}) {
  const events = [];
  const clk = extra.clock || clock();
  const box = updateOutbox({
    post: l.post, merge: extra.merge || concat, schedule: clk.schedule, cancel: clk.cancel,
    maxBatchBytes: extra.maxBatchBytes,
    onRefused: (s) => events.push("refused " + s), onWaiting: (s) => events.push(s === null ? "waiting" : "waiting " + s), onDelivered: () => events.push("delivered"),
  });
  return { box, events, clk };
}

// ---- an update that gets through is sent at once, and nothing is left behind ----
{
  const l = link([]);
  const { box, events, clk } = outboxOver(l);
  box.push("a"); await settle();
  expect("an update goes out at once", l.sent, ["a"]);
  expect("and nothing waits afterwards", [box.pending(), clk.waits(), events], [false, [], []]);
}

// ---- updates typed while a request is out go together afterwards ----
{
  const l = link([]);
  const { box } = outboxOver(l);
  box.push("a"); box.push("b"); box.push("c"); await settle();
  expect("the ones typed behind a request in flight are one request", l.sent, ["a", "b+c"]);
  expect("in order", l.server, ["a", "b+c"]);
}

// ---- a dropped request is kept and sent again, a little later each time ----
{
  const l = link(["fail", "fail", "fail", "fail", "fail", "fail", "fail"]);
  const { box, events, clk } = outboxOver(l);
  box.push("a"); await settle();
  expect("a failed update is kept", [box.pending(), clk.waits(), events], [true, [500], ["waiting"]]);
  box.push("b"); box.push("c"); await settle();
  expect("typing during the wait sends nothing yet", l.sent, ["a"]);
  const delays = [];
  for (let i = 0; i < 6; i++) { await clk.fire(); delays.push(clk.waits()[0]); }
  expect("each retry waits longer, up to a ceiling", delays, [1000, 2000, 4000, 8000, 8000, 8000]);
  expect("what was held goes as one merged update", l.sent.slice(1, 3), ["a+b+c", "a+b+c"]);
  await clk.fire();
  expect("the next retry gets through", [box.pending(), clk.waits(), l.server], [false, [], ["a+b+c"]]);
  expect("and the tab is told once that it has", events.filter((e) => e !== "waiting"), ["delivered"]);
  box.push("d"); await settle();
  expect("sending is back to one request per update, with the delay forgotten", [l.sent.at(-1), clk.waits()], ["d", []]);
}

// ---- an answer that was lost does not lose the update, and sending it twice is harmless ----
{
  const l = link(["drop"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle();
  await clk.fire();
  expect("the update is sent again when its answer never came", l.sent, ["a", "a"]);
  expect("and is done with when the second answer comes", box.pending(), false);
}

// ---- retryNow does not wait out the delay ----
{
  const l = link(["fail", "fail"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle(); await clk.fire();
  expect("two failures leave a longer wait", clk.waits(), [1000]);
  box.retryNow(); await settle();
  expect("the connection coming back sends what is held at once", [l.sent.length, box.pending(), clk.waits()], [3, false, []]);
}

// ---- server trouble is retried; a refusal is not ----
{
  for (const status of [500, 502, 503, 504, 520, 408, 429]) {
    const l = link([status]);
    const { box, events, clk } = outboxOver(l);
    box.push("a"); await settle();
    expect(`${status} is waited out, and the tab is told which kind of wait it is`, [box.pending(), clk.waits(), events], [true, [500], ["waiting " + status]]);
  }
  // a 500 may be the update's own fault: a few times, and then it is handed over another way
  const l = link([500, 500, 500, 500, 500, 500]), { box, events, clk } = outboxOver(l);
  box.push("a"); await settle();
  for (let i = 0; i < 5; i++) await clk.fire();
  expect("a 500 is not tried for ever", [l.sent.length, box.pending(), events.at(-1), clk.waits()], [6, false, "refused 500", []]);
  // 507 is a full guest, which only a rejoin settles; the rest are the server saying no to this update
  for (const status of [400, 401, 409, 413, 507]) {
    const l = link([status]);
    const { box, events, clk } = outboxOver(l);
    box.push("a"); await settle();
    expect(`${status} is reported and the update dropped, not retried`, [box.pending(), box.waiting(), clk.waits(), events], [false, false, [], ["refused " + status]]);
    box.push("b"); await settle();
    expect(`${status}: updates after a refusal are still sent`, l.sent, ["a", "b"]);
  }
}

// ---- a session that is over: nothing more goes to it ----
{
  const l = link(["fail"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle();
  box.pause();
  expect("pausing stops the retry timer and holds the update for the caller", [clk.waits(), box.pending()], [[], true]);
  expect("a paused outbox is not waiting on the network, so a save may go ahead", [box.waiting(), box.isPaused()], [false, true]);
  box.push("b"); box.retryNow(); await settle();
  expect("a paused outbox sends nothing", l.sent, ["a"]);
  for (let i = 0; i < 40; i++) box.push("x");
  expect("and does not grow without bound", box.pending(), true);
  box.close();
  expect("closing drops what was held", box.pending(), false);
}

// A link whose requests a test answers by hand, one at a time.
function manualLink() {
  const sent = [], pendingAnswers = [];
  return { sent, answer: (status) => pendingAnswers.shift()(status), fail: () => pendingAnswers.shift()(null),
    post: (update) => new Promise((ok, no) => { sent.push(update); pendingAnswers.push((status) => (status === null ? no(new TypeError("Failed to fetch")) : ok(status))); }) };
}

// ---- paused with a request out: what it answers changes the queue and calls nothing ----
{
  const l = manualLink();
  const { box, events, clk } = outboxOver(l);
  box.push("a"); box.push("b"); await settle();
  box.pause();
  l.fail(); await settle();
  expect("a failure while paused is kept, with no retry and no event", [box.pending(), clk.waits(), events, box.waiting()], [true, [], [], false]);
  box.retryNow(); await settle();
  expect("a paused outbox does not send on a retry", l.sent, ["a"]);
}
{
  const l = manualLink();
  const { box, events } = outboxOver(l);
  box.push("a"); box.push("b"); await settle();
  box.pause();
  l.answer(200); await settle();
  expect("a success while paused takes that update off the queue, and tells nobody", [box.pending(), events, l.sent], [true, [], ["a"]]);
}
{
  const l = manualLink();
  const { box, events } = outboxOver(l);
  box.push("a"); await settle();
  box.pause();
  l.answer(413); await settle();
  expect("a refusal while paused is not called back, and the update stays held", [box.pending(), events], [true, []]);
}

// ---- drained: a switch waits for the held updates, and gives up if they do not come ----
{
  const l = link([]);
  const { box } = outboxOver(l);
  expect("nothing held is drained at once", await box.drained(1000), true);
}
{
  const l = link(["fail", "fail"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle();
  let answer = "waiting";
  box.drained(5000).then((a) => { answer = a; });
  await settle();
  expect("a held update is waited for", answer, "waiting");
  box.retryNow(); await settle();
  expect("a retry that fails does not release it", answer, "waiting");
  await clk.fire(); await settle();
  expect("and one that gets through does, with the update delivered", [answer, box.pending(), l.server], [true, false, ["a"]]);
}
{
  const l = link(["fail", "fail", "fail"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle();
  let answer = "waiting";
  box.drained(5000).then((a) => { answer = a; });
  await settle();
  expect("the wait has a limit of its own, besides the retry", clk.waits().sort((a, b) => a - b), [500, 5000]);
  await clk.fireAt(5000);
  expect("which gives up without dropping what is held", [answer, box.pending()], [false, true]);
}
{
  const l = link(["fail"]);
  const { box } = outboxOver(l);
  box.push("a"); await settle();
  let answer = "waiting";
  box.drained(5000).then((a) => { answer = a; });
  box.pause(); await settle();
  expect("pausing (the session is over) releases it unmet, and the update stays held", [answer, box.pending()], [false, true]);
  expect("a paused outbox is not waited for", await box.drained(5000), false);
}
{
  let answer = "waiting";
  const l2 = manualLink();
  const second = outboxOver(l2);
  second.box.push("a"); second.box.push("b"); await settle();
  second.box.drained(5000).then((a) => { answer = a; });
  l2.answer(507); await settle();
  expect("a refusal releases it unmet: the update is not on the server", answer, false);
}
{
  const l = manualLink();
  const { box } = outboxOver(l);
  box.push("a"); await settle();
  let answer = "waiting";
  box.drained(5000).then((a) => { answer = a; });
  box.close(); await settle();
  expect("closing releases it unmet", answer, false);
}

// ---- a batch stays under the size a request may have ----
{
  const l = link([]);
  const { box } = outboxOver(l, { maxBatchBytes: 10 });
  for (const part of ["first", "aaaa", "bbbb", "cccc", "dddddddddddd"]) box.push(part);
  await settle();
  expect("a merged request is kept under the limit, and one update over it goes alone", l.sent, ["first", "aaaa+bbbb", "cccc", "dddddddddddd"]);
}

// ---- closed: no timers left and nothing sent, even by a request that was out ----
{
  const l = link(["fail"]);
  const { box, clk } = outboxOver(l);
  box.push("a"); await settle();
  box.close();
  expect("closing cancels the retry", clk.waits(), []);
  box.push("b"); box.retryNow(); await settle();
  expect("a closed outbox sends nothing", l.sent, ["a"]);

  let release;
  const slow = { async post() { await new Promise((ok) => { release = ok; }); throw new TypeError("Failed to fetch"); } };
  const second = outboxOver(slow);
  second.box.push("a"); await settle();
  second.box.close(); release(); await settle();
  expect("a request that fails after the close leaves no timer and no event", [second.clk.waits(), second.events], [[], []]);
}

// ---- real documents over a link that loses requests and answers: the server ends up with every keystroke ----
{
  const server = new Y.Doc();
  const tab = new Y.Doc();
  const text = tab.getText("content");
  let n = 0;
  const post = async (update) => {
    n++;
    const lose = n % 3 === 1 ? "fail" : n % 3 === 2 ? "drop" : "ok";
    if (lose === "fail") throw new TypeError("Failed to fetch");
    Y.applyUpdate(server, update);
    if (lose === "drop") throw new TypeError("Failed to fetch");
    return 200;
  };
  const clk = clock();
  const box = updateOutbox({ post, merge: Y.mergeUpdates, schedule: clk.schedule, cancel: clk.cancel, onRefused() {}, onWaiting() {}, onDelivered() {} });
  tab.on("update", (u) => box.push(u));
  const typed = "The quick brown fox jumps over the lazy dog.";
  for (const [i, ch] of [...typed].entries()) {
    text.insert(i, ch);
    if (i % 5 === 0) await settle();
  }
  text.delete(4, 6);
  await settle();
  for (let guard = 0; box.pending() && guard < 100; guard++) { if (clk.waits().length) await clk.fire(); else await settle(); }
  expect("the server has every keystroke of the tab, once", server.getText("content").toString(), text.toString());
  expect("and the tab has nothing left to send", [box.pending(), clk.waits()], [false, []]);
}

if (failures.length) {
  for (const f of failures) console.error("FAIL", f.what, "\n  got ", JSON.stringify(f.got), "\n  want", JSON.stringify(f.want));
  console.error(`${failures.length} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`ok: ${checks} checks`);
