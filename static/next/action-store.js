// The actions there are and what came of the runs on each document's nodes (backend/extensions/actionnodes.py), kept up to date by the
// server's stream. Where the server has none, `offered` stays false and the blocks in a document stay as they are written.
import { api } from "./api.js?v=n2";

export const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };

const WORD = 32;      // as in backend/actions.py
const long = (text) => [...text].length;      // as the server counts: an emoji is one

export class ActionStore extends EventTarget {
  offered = false; onPage = false; keeper = false; #secrets = null; #actions = new Map(); #approve = ""; #runs = new Map(); #asked = 0;      // document → Map of node → runs
  #reads = 0; #newest = new Map();       // document → which of the reads was answered last
  #missed = new Set();
  #told = 0; #heard = new WeakMap();      // run → when the stream told of it, counted in runs

  // `stream`: what hears the server's stream (comment-store.js).
  constructor(stream) {
    super();
    stream.addEventListener("stream", ({ detail }) => {
      if (["actions_changed", "secrets_changed"].includes(detail.type)) this.load();
      else if (detail.type === "action_run") this.#run(detail.run);
      else if (detail.type === "action_output") this.#output(detail);
    });
    stream.addEventListener("connected", () => this.load());
    document.addEventListener("visibilitychange", () => { if (!document.hidden && this.offered) this.load(); });      // approved elsewhere since
  }

  async load() {
    const asked = ++this.#asked;
    try {
      const { actions, approve, on_page: onPage, secrets: keeper } = await api("GET", "api/actions");
      if (asked !== this.#asked) return;
      this.#actions = new Map(actions.map((a) => [a.id, a]));
      this.#approve = approve;
      this.onPage = onPage;      // whether one is approved here, with a word that is typed
      this.keeper = keeper;      // whether there is somewhere to keep secrets
      this.offered = true;
    } catch { return; }      // the server has none
    if (this.keeper && this.all.some((a) => a.inputs.some((i) => i.kind === "secret"))) await api("GET", "api/secrets").then(({ secrets }) => { if (asked === this.#asked) this.#secrets = new Map(secrets.map((s) => [s.name, s])); }, () => { if (asked === this.#asked) this.#secrets = null; });
    await Promise.all([...this.#runs.keys()].map((doc) => this.#read(doc)));
    this.#changed();
  }

  get all() { return [...this.#actions.values()]; }
  get(id) { return this.#actions.get(id); }
  howToApprove(action) { return this.#approve.replaceAll("{id}", action.id).replaceAll("{hash}", action.hash.slice(0, WORD)); }
  one(id) { return api("GET", "api/actions/one?id=" + encodeURIComponent(id)); }

  // The runs of a node, the newest first. A document's are asked for the first time one of its nodes is drawn.
  runs(doc, node) {
    if (!this.#runs.has(doc)) { this.#runs.set(doc, new Map()); this.#read(doc).then(() => this.#changed()); }
    return this.#runs.get(doc).get(node) ?? [];
  }

  async run(doc, node, action, inputs, needs = []) {
    const { run } = await api("POST", "api/actions/run", { doc, node, action: action.id, hash: action.hash, inputs, needs });
    this.#run({ ...run, length: 0 });
  }
  // name → { for: the actions that may have it, at: when it was kept }, or null while the keeper has not answered. What a secret is, is never known here.
  get secrets() { return this.#secrets; }
  async secret(does, body) { await api("POST", "api/secrets/" + does, body); await this.load(); }
  async approve(id, hash, said) { await api("POST", "api/actions/approve", { id, hash, said }); await this.load(); }
  stop(id) { return api("POST", "api/actions/stop", { id }); }

  async #read(doc) {
    let read;
    const nth = ++this.#reads, told = this.#told;
    try { read = new Map(Object.entries((await api("GET", "api/actions/runs?doc=" + encodeURIComponent(doc))).runs)); } catch { return; }      // asked again when the stream is back
    if (this.#newest.get(doc) > nth) return;      // one that was asked later has been answered
    this.#newest.set(doc, nth);
    for (const [node, runs] of this.#runs.get(doc) ?? []) {      // the stream may have said more since the answer was made
      const now = read.get(node) ?? [], [newest] = runs, same = now.find((r) => r.id === newest?.id);
      if (same && same.state === "running" && (newest.state !== "running" || newest.output.length > same.output.length)) Object.assign(same, newest);
      else if (!same && this.#heard.get(newest) > told) read.set(node, [newest, ...now]);
    }
    this.#runs.set(doc, read);
  }

  #run(run) {
    const nodes = this.#runs.get(run.doc);
    if (!nodes) return;
    const runs = nodes.get(run.node) ?? [], known = runs.find((r) => r.id === run.id);
    if (known) Object.assign(known, known.state === "running" ? run : {});
    else {
      const first = { output: "", ...run };
      this.#heard.set(first, ++this.#told);
      nodes.set(run.node, [first, ...runs]);
    }
    if (known && known.state !== "running" && run.length !== long(known.output)) this.#read(run.doc).then(() => this.#changed());      // some of it was missed
    this.#changed(run.doc, run.node);
  }

  #output({ id, doc, node, from, text }) {
    const run = this.#runs.get(doc)?.get(node)?.find((r) => r.id === id);
    if (!run) return;
    const more = [...text], known = long(run.output);
    if (from > known) return void this.#again(doc);
    if (from + more.length <= known) return;
    run.output += more.slice(known - from).join("");      // a read may have been ahead of the stream
    this.#changed(doc, node);
  }

  // Some of an output was missed. What is told while it is read again is in the answer, or asks for another.
  async #again(doc) {
    if (this.#missed.has(doc)) return;
    this.#missed.add(doc);
    await this.#read(doc);
    this.#missed.delete(doc);
    this.#changed();
  }

  #changed(doc, node) { this.dispatchEvent(new CustomEvent("changed", { detail: { doc, node } })); }
}
