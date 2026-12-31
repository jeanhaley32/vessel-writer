// Action nodes in the rendered view: a block that names an action is drawn with its inputs, a Run button and what it prints, and a block of
// variables as fields for the whole page. What is changed in a field is written into the block, as an edit of the document. The blocks
// themselves are read and written by action-text.js; what there is to run, and the runs, are action-store.js's.
import { blocksIn, changeValue, freeId, readBlock, writeBlock } from "./action-text.js?v=an1";
import { reason } from "./action-store.js?v=an2";
import { placeIn } from "./rebase.js?v=n2";

const NEAR_PX = 40;
const clock = (at) => new Date(at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const seconds = (n) => (n < 90 ? `${Math.max(1, Math.round(n))} s` : `${Math.round(n / 60)} min`);
const oneLine = (value) => value.replace(/[\r\n]+/g, " ").trim();

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c !== null));
  return el;
}

export class ActionNodes {
  #store; #documents; #notice; #choose; #drawn = new Map(); #text = ""; #pageAt = null; #adding = { name: "", value: "" };      // "document\nnode" → Node

  constructor(store, { documents, notice, choose }) {
    this.#store = store; this.#documents = documents; this.#notice = notice; this.#choose = choose;
    let was = false;
    store.addEventListener("changed", ({ detail: { doc, node } }) => {
      if (!was && store.offered) { was = true; this.onOffered?.(); }
      for (const drawn of this.#drawn.values()) if (drawn.el.isConnected && (!node || (drawn.doc === doc && drawn.id === node))) drawn.update();
    });
  }

  // Set by the page: `onOffered()` when it turns out that there are actions here, `settle()` draws at once what is still to be drawn.
  onOffered = null; settle = null;
  get offered() { return this.#store.offered; }

  // A field is being typed in, which a redraw would take away.
  get busy() {
    const field = document.activeElement;
    return !!field?.matches?.(".action-node input, .action-variables input") && field.value !== field.defaultValue;
  }

  // Draws the blocks in `article`, just drawn from the open document's text. A node that was there before stays the same element, so
  // that what is open in it, and where its output was scrolled to, is kept.
  // `text` is what it was drawn from, with "\n" line ends.
  draw(article, path, text) {
    this.#text = text;
    if (!this.offered) return;
    const found = [...article.querySelectorAll("pre > code.language-action, pre > code.language-variables")].map((code) => {
      const kind = code.classList.contains("language-action") ? "action" : "variables";
      return { kind, pre: code.parentElement, source: code.textContent, ...readBlock(kind, code.textContent) };
    });
    const pages = found.filter((b) => b.kind === "variables"), page = pages[0]?.wrong ? new Map() : pages[0]?.values ?? new Map(), count = new Map();
    for (const { kind, values } of found) if (kind === "action") count.set(values.get("id"), (count.get(values.get("id")) ?? 0) + 1);
    const kept = new Map();
    for (const block of found) {
      const { kind, pre, values } = block;
      const at = pre.dataset.from ? { from: +pre.dataset.from, to: +pre.dataset.to, source: block.source } : null;      // its lines; none within a list or a quote
      let { wrong } = block, el;
      if (kind === "variables") {
        if (pages.length > 1) wrong ??= "There are two blocks of variables on this page. Keep one.";
        this.#pageAt = at;
        el = this.#variables(path, values, wrong);
      } else {
        const id = values.get("id"), key = `${path}\n${id}`;
        if (count.get(id) > 1) wrong ??= `Two nodes on this page have the id ${id}. Give one another.`;
        const node = !wrong && (this.#drawn.get(key) ?? new Node(this.#store, path, id, { settle: () => this.settle?.(), write: (at, name, value) => this.#write(path, at, name, value) }));
        if (node) { node.set(values, page, at); kept.set(key, node); el = node.el; } else el = make("section", { className: "action-node broken" }, make("p", { className: "says bad", textContent: wrong }), pre.cloneNode(true));
      }
      for (const name of Object.keys(el.dataset)) delete el.dataset[name];
      Object.assign(el.dataset, pre.dataset);      // the source map's lines
      pre.replaceWith(el);
    }
    this.#drawn = kept;
  }

  #variables(path, values, wrong) {
    const el = make("section", { className: "action-variables", ariaLabel: "Variables for this page" }), fields = make("div", { className: "fields" });
    el.append(make("header", {}, make("strong", { textContent: "Variables for this page" })), wrong ? make("p", { className: "says bad", textContent: wrong }) : fields);
    if (wrong) return el;
    for (const [name, value] of values) {
      const id = "page-variable:" + name, field = make("input", { id, value });
      field.defaultValue = value;
      field.onchange = () => { keep(field, value, (said) => { this.settle?.(); return this.#write(path, this.#pageAt, name, said); }); };
      fields.append(make("label", { htmlFor: id, textContent: name }), make("span", {}, field, make("button", { type: "button", className: "quiet", textContent: "Remove", ariaLabel: `Remove ${name}`, onclick: () => this.#write(path, this.#pageAt, name, null) })));
    }
    const name = make("input", { id: "page-variable-new", value: this.#adding.name, oninput: () => { this.#adding.name = name.value; }, placeholder: "name", ariaLabel: "Name of a new variable" }), value = make("input", { id: "page-variable-new-value", value: this.#adding.value, oninput: () => { this.#adding.value = value.value; }, placeholder: "value", ariaLabel: "Its value" });
    const add = () => {
      const called = oneLine(name.value).toLowerCase();
      if (!/^[a-z][a-z0-9 _-]{0,29}$/.test(called)) { this.#notice("A variable's name is small letters, digits and spaces, and begins with a letter."); name.focus(); return; }
      if (values.has(called)) { this.#notice(`${called} is there already.`); return; }
      const said = oneLine(value.value);
      if (this.#write(path, this.#pageAt, called, said)) name.value = value.value = this.#adding.name = this.#adding.value = "";
    };
    const form = make("form", { className: "adds", onsubmit: (e) => { e.preventDefault(); add(); } }, name, value, make("button", { className: "btn", textContent: "Add" }));
    el.append(form);
    return el;
  }

  // As an edit of the editor's own, so that it is saved, undone and seen by others as one.
  #write(path, at, name, value) {
    const session = this.#documents.active, view = session?.view;
    if (!view || this.#documents.opening || session.path !== path || view.dom.inert) { this.#notice("Not written: the document is not ready."); return false; }
    const now = view.state.doc.toString(), change = at && this.#change(now, at, name, value);
    if (!change) { this.#notice("Not written: that block can only be changed in the text itself."); return false; }
    view.dispatch({ changes: change, userEvent: "input" });
    return true;
  }

  // The block's lines are those of the text it was drawn from: they are followed to where they are now, and must read the same there.
  #change(now, { from, to, source }, name, value) {
    const starts = [0];
    for (let i = this.#text.indexOf("\n"); i >= 0; i = this.#text.indexOf("\n", i + 1)) starts.push(i + 1);
    const start = starts[from - 1], end = to < starts.length ? starts[to] - 1 : this.#text.length, block = this.#text.slice(start, end), here = placeIn(this.#text, now, start);
    if (now.slice(here, here + block.length) !== block || (here > 0 && now[here - 1] !== "\n") || !["\n", undefined].includes(now[here + block.length])) return undefined;
    return changeValue(now, { start: here, end: here + block.length, source }, name, value);
  }

  // For the rendered view's Add and the palette: which action, then the block for it. Null when nothing was picked.
  async pick() {
    const text = this.#documents.active?.view.state.doc.toString() ?? "", choices = this.#store.all.map((a) => ({ value: a.id, label: `${a.title}  ·  ${a.id}${a.state === "approved" ? "" : "  ·  " + STATES[a.state].toLowerCase()}` }));
    if (!blocksIn(text).some((b) => b.kind === "variables")) choices.push({ value: " variables", label: "Variables for this page" });
    if (!choices.length) { this.#notice("There are no actions yet. Ask the assistant to write one."); return null; }
    const picked = await this.#choose({ title: "Add an action", choices });
    if (!picked) return null;
    if (picked === " variables") return writeBlock("variables", []);
    return writeBlock("action", [["id", freeId(text, picked)], ["run", picked]]);      // its inputs start as the page or the action has them
  }
}

// What was put in a field goes into the document; where it cannot, the field shows again what the document has, which is what would run.
function keep(field, was, write) {
  const said = oneLine(field.value);
  if (field.defaultValue !== undefined) field.defaultValue = field.value;
  if (!write(said)) { field.value = was; if (field.defaultValue !== undefined) field.defaultValue = was; }
}

const STATES = { approved: "Ready", changed: "Changed", new: "Not approved", broken: "Broken" };

class Node {
  #store; #write; #settle; #values = new Map(); #page = new Map(); #at = null; #shown = ""; #more = null; #failed = ""; #busy = false;
  #title = make("strong"); #name = make("code"); #chip = make("span", { className: "chip" }); #press = make("button", { type: "button", className: "btn" });
  #waits = make("div", { className: "waits" }); #fields = make("div", { className: "fields" }); #out = make("pre", { className: "out", tabIndex: 0, ariaLabel: "What it printed" });
  #says = make("p", { className: "says", role: "status" }); #last = make("span"); #script = make("button", { type: "button", className: "quiet", textContent: "Script and runs" }); #about = make("div", { className: "about" });
  #line = make("input", { autocomplete: "off", autocapitalize: "off", spellcheck: false }); #yes = make("button", { className: "btn primary", textContent: "Approve" }); #asked = make("label", { textContent: "To let it run, type: approve" }); #form = make("form", { className: "approves", hidden: true }, this.#asked, make("div", {}, this.#line, this.#yes)); #reading = "";      // to approve it: a word that is typed

  constructor(store, doc, id, { write, settle }) {
    this.#store = store; this.doc = doc; this.id = id; this.#write = write; this.#settle = settle;
    this.el = make("section", { className: "action-node" }, make("header", {}, make("div", {}, this.#title, this.#name), this.#chip, this.#press),
      this.#waits, this.#fields, this.#out, this.#says, make("footer", {}, this.#last, this.#script), this.#about, this.#form);
    this.#asked.htmlFor = this.#line.id = `action:${id}:approve`;
    this.#line.oninput = () => { this.#yes.disabled = !this.#typed; };
    this.#form.onsubmit = (e) => { e.preventDefault(); if (this.#typed) this.#approves(); };
    this.#press.onclick = () => this.#pressed();
    this.#script.onclick = () => { this.#more = this.#more ? null : { loading: true }; this.update(); if (this.#more) this.#read(); };
    this.#script.setAttribute("aria-expanded", "false");
  }

  get #action() { return this.#store.get(this.#values.get("run")); }
  get #run() { return this.#store.runs(this.doc, this.id)[0]; }

  // `values` as the block has them, `page` the variables of the page.
  set(values, page, at) { this.#values = values; this.#page = page; this.#at = at; this.update(); }

  // { value, from }: the node's own value, else the page's, else what the action starts with.
  #input({ name, default: start }) {
    if (this.#values.has(name)) return { value: this.#values.get(name), from: "node" };
    return this.#page.has(name) ? { value: this.#page.get(name), from: "page" } : { value: start, from: "action" };
  }

  async #pressed() {
    this.#settle();      // a field just left is in the document, and is drawn into here first
    const action = this.#action, run = this.#run;
    this.#failed = ""; this.#busy = true;
    this.update();
    try {
      if (run?.state === "running") await this.#store.stop(run.id);
      else await this.#store.run(this.doc, this.id, action, Object.fromEntries(action.inputs.map((i) => [i.name, this.#input(i).value])));
    } catch (e) { this.#failed = reason(e); if (e.status === 409) this.#store.load(); }
    this.#busy = false;
    this.update();
  }

  get #typed() { return this.#line.value.trim().toLowerCase() === "approve"; }

  async #approves() {
    this.#failed = ""; this.#yes.disabled = true;
    try { await this.#store.approve(this.#values.get("run"), this.#more.hash, this.#line.value); this.#line.value = ""; this.#more = null; }
    catch (e) { this.#failed = reason(e); if (e.status === 409) this.#store.load(); }
    this.update();
  }

  // Under the script, and only for the one that is shown: with another, what was typed is gone.
  #drawForm() {
    const action = this.#action, shown = this.#store.onPage && ["new", "changed"].includes(action?.state) && this.#more?.files && this.#more.hash === action.hash;
    this.#form.hidden = !shown;
    if (!shown || this.#reading !== action.hash) this.#line.value = "";
    this.#reading = shown ? action.hash : "";
    this.#yes.disabled = !this.#typed;
  }

  async #read() {
    const id = this.#values.get("run");
    let read;
    try { read = await this.#store.one(id); } catch (e) { read = { wrong: reason(e) }; }
    if (!this.#more || id !== this.#values.get("run")) return;
    this.#more = read;
    this.#drawAbout();
  }

  update() {
    const action = this.#action, run = this.#run, running = run?.state === "running", unknown = !action;
    const extra = action ? [...this.#values.keys()].filter((name) => !["id", "run"].includes(name) && !action.inputs.some((i) => i.name === name)) : [];
    const state = unknown ? "broken" : action.state, ready = state === "approved" && !extra.length;
    this.el.dataset.state = running ? "running" : !ready ? state === "approved" ? "broken" : state : run ? run.state : "ready";
    this.#title.textContent = action?.title ?? this.#values.get("run");
    this.#name.textContent = this.#values.get("run");
    this.el.setAttribute("aria-label", "Action: " + this.#title.textContent);
    this.#chip.textContent = { running: "Running", passed: "Passed", failed: "Failed", ready: "Ready" }[this.el.dataset.state] ?? STATES[this.el.dataset.state];
    this.#press.textContent = running ? "Stop" : run ? "Run again" : "Run";
    this.#press.classList.toggle("primary", !running && !run && ready);
    this.#press.disabled = this.#busy || (!running && !ready);
    this.#drawWaits(action, state, unknown, extra);
    this.#drawFields(action);
    const near = this.#out.scrollHeight - this.#out.scrollTop - this.#out.clientHeight < NEAR_PX;
    if (this.#out.textContent !== (run?.output ?? "")) this.#out.textContent = run?.output ?? "";
    this.#out.hidden = !run?.output;
    if (near) this.#out.scrollTop = this.#out.scrollHeight;
    const outcome = run?.state === "passed" ? action?.good : run?.state === "failed" ? run.why || action?.bad || `It ended with status ${run.status}.` : "";
    this.#says.textContent = this.#failed || outcome || "";
    this.#says.hidden = !this.#says.textContent;
    this.#says.classList.toggle("bad", !!this.#failed || run?.state === "failed");
    this.#last.textContent = !run ? "Not run yet" : running ? `Started ${clock(run.at)}` : `${clock(run.at)}, ${run.state}, ${seconds(run.took ?? 0)}${action && run.hash !== action.hash ? ", with an earlier script" : ""}`;
    this.#script.hidden = unknown;
    this.#script.setAttribute("aria-expanded", String(!!this.#more));
    if (this.#more?.hash && action && this.#more.hash !== action.hash) this.#read();
    this.#drawAbout();
  }

  // Why it cannot run, and what to do about it.
  #drawWaits(action, state, unknown, extra) {
    const says = unknown ? "There is no such action." : state === "broken" ? action.why : extra.length ? `It does not ask for ${extra.join(", ")}. Take that line out of the block.`
      : state === "changed" ? "Its script or settings changed after you approved it. It can't run until you have seen the change and approved it." : state === "new" ? this.#store.onPage ? "You have not approved this one yet." : "You have not approved this one yet. Read what it does under Script and runs." : "";
    this.#waits.hidden = !says;
    if (!says) { this.#waits.replaceChildren(); return; }
    const asks = action && (state === "changed" || state === "new"), read = asks && this.#store.onPage && !this.#more;
    const how = asks && !this.#store.onPage ? this.#store.howToApprove(action) : "";
    this.#waits.replaceChildren(make("p", { textContent: says }), how ? make("p", {}, make("code", { textContent: how })) : "", read ? make("button", { type: "button", className: "btn", textContent: "Read and approve", onclick: () => this.#script.click() }) : "");
    if (state === "changed" && !this.#more) { this.#more = { loading: true }; this.#read(); }
  }

  #drawFields(action) {
    const inputs = action?.inputs ?? [], now = JSON.stringify([this.doc, inputs, inputs.map((i) => this.#input(i))]);
    if (now === this.#shown) return;      // nothing changed: a field in use is left alone
    this.#shown = now;
    this.#fields.replaceChildren(...inputs.flatMap((input) => {
      const { name, choices, about, kind } = input, { value, from } = this.#input(input), id = `action:${this.id}:${name}`;
      const field = choices ? make("select", { id }, ...[...new Set([...choices, value])].map((c) => make("option", { value: c, textContent: c, selected: c === value }))) : make("input", { id, value, title: about ?? "" });
      if (!choices) { field.defaultValue = value; if (kind === "number") field.inputMode = "decimal"; }
      field.onchange = () => keep(field, value, (said) => { this.#settle(); return this.#write(this.#at, name, said); });      // an earlier field's value is drawn first
      field.onkeydown = (e) => { if (e.key === "Enter" && !choices) field.blur(); };
      const note = from === "page" ? make("small", { textContent: "from the page" })
        : from === "node" && this.#page.has(name) ? make("button", { type: "button", className: "quiet", textContent: "Use the page's", title: `The page has: ${this.#page.get(name)}`, onclick: () => this.#write(this.#at, name, null) }) : null;
      return [make("label", { htmlFor: id, textContent: name, title: about ?? "" }), make("span", {}, field, note)];
    }));
    this.#fields.hidden = !inputs.length;
  }

  #drawAbout() {
    this.#drawForm();
    const more = this.#more, runs = this.#store.runs(this.doc, this.id);
    this.#about.hidden = !more;
    if (!more) { this.#about.replaceChildren(); return; }
    if (more.loading || more.wrong || !more.files) { this.#about.replaceChildren(make("p", { textContent: more.wrong ?? more.why ?? "Reading…" })); return; }
    const script = make("pre", {});
    if (more.diff) for (const line of more.diff) script.append(make(line[0] === "+" ? "ins" : line[0] === "-" ? "del" : "span", { textContent: line + "\n" }));
    else script.textContent = more.files["run.sh"];
    this.#about.replaceChildren(...(more.about ? [make("p", { textContent: more.about })] : []), make("p", { className: "small", textContent: more.diff ? "What changed since you approved it:" : more.approved_at ? `The script, as you approved it ${clock(more.approved_at)}. It runs for at most ${seconds(more.timeout_s)}, with no network.` : `The script. It would run for at most ${seconds(more.timeout_s)}, with no network.` }), script,
      ...(runs.length ? [make("ul", {}, ...runs.map((r) => make("li", { textContent: `${clock(r.at)}, ${r.state}${r.took ? `, ${seconds(r.took)}` : ""}` })))] : []));
  }
}
