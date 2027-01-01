// Unit tests of static/next/action-store.js: what the server answers and what its stream tells, in whatever order they come.
//   node tests/action_store.test.mjs
const failures = [];
const same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const tick = () => new Promise((ok) => setTimeout(ok, 5));

let runs = {}, asked = [], held = false;      // `held`: answers wait until the test lets them go
globalThis.document = { addEventListener() {}, hidden: false };
globalThis.fetch = async (url) => {
  const answer = url.startsWith("api/actions/runs") ? { runs: structuredClone(runs) } : { actions: [], approve: "", on_page: false, secrets: false };
  if (url.startsWith("api/actions/runs")) await new Promise((ok) => { asked.push(ok); if (!held) ok(); });
  return { ok: true, json: async () => answer };
};
const { ActionStore } = await import("../static/next/action-store.js");

const stream = new EventTarget(), store = new ActionStore(stream);
const say = (detail) => stream.dispatchEvent(new CustomEvent("stream", { detail }));
const printed = (id, from, text) => say({ type: "action_output", id, doc: id, node: "n", from, text });
const run = (id, more) => ({ id, doc: id, node: "n", state: "running", output: "", at: 1, ...more });
const shown = (doc) => store.runs(doc, "n").map((r) => `${r.id} ${r.state} ${r.output}`);
const open = async (doc) => { store.runs(doc, "n"); await tick(); };
await tick();

// ---- a page that reads a run while it prints ----
runs = { n: [run("a", { output: "one\ntwo\n" })] };
await open("a");
printed("a", 0, "one\n");
same("what it has already is not added again", shown("a"), ["a running one\ntwo\n"]);
printed("a", 4, "two\n😀\n");
printed("a", 10, "four\n");
same("the rest of a piece is", shown("a"), ["a running one\ntwo\n😀\nfour\n"]);

// ---- a piece that was missed ----
runs = { n: [run("b", { output: "one\n" })] };
await open("b");
asked = [];
runs = { n: [run("b", { output: "one\ntwo\nthree\n" })] };
printed("b", 8, "three\n");
printed("b", 14, "four\n");
same("is asked for once", asked.length, 1);
runs = { n: [run("b", { output: "one\ntwo\nthree\nfour\n" })] };
await tick();
printed("b", 19, "five\n");
await tick();
printed("b", 19, "five\n");
same("and the output goes on", shown("b"), ["b running one\ntwo\nthree\nfour\nfive\n"]);

// ---- a document that was purged or renamed, and another made under its name ----
runs = { n: [run("c", { state: "passed", output: "ok" })] };
await open("c");
runs = {};
await store.load();
same("its runs are not the new one's", shown("c"), []);

// ---- a run told of while the runs are read ----
held = true;
runs = {};
const loading = store.load();
await tick();
say({ type: "action_run", run: run("c", { at: 2 }) });
held = false;
asked.forEach((ok) => ok());
await loading;
same("is kept", shown("c"), ["c running "]);

// ---- two reads answered the wrong way round ----
held = true; asked = [];
const older = store.load();
await tick();
const first = asked; asked = [];
runs = { n: [run("c", { state: "passed", output: "done", at: 2 })] };
const newer = store.load();
await tick();
asked.forEach((ok) => ok());
await newer;
first.forEach((ok) => ok());
await older;
same("the one asked last counts", shown("c"), ["c passed done"]);

if (failures.length) { console.error(JSON.stringify(failures, null, 1)); process.exit(1); }
console.log("action store: all well");
