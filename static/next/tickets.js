// The tickets pane: the list or board with its filters, one ticket, and the form for a new one, each in turn. What is
// known and how it changes is in tickets-data.js. Ticket text only ever goes in as text.
import { PRIORITY_LABEL, SORTS, STATUSES, STATUS_LABEL, TYPES } from "./tickets-data.js?v=n4";

const POLL_MS = 30000, CLOSED_SHOWN = 30;      // the board's closed column shows that many

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const valued = (tag, value, ...children) => { const el = make(tag, {}, ...children); el.setAttribute("value", value); return el; };

// A ui-select's choices, as [value, label]: the items show them, and the trigger reads its label from `items`.
function fill(select, choices) {
  select.querySelector("ui-select-content").replaceChildren(...choices.map(([value, label]) => valued("ui-select-item", value, label)));
  select.items = choices.map(([value, label]) => ({ value, label }));
}

const stamp = (iso) => (iso ? iso.replace("T", " ").replace(/\.\d+Z?$|Z$/, " UTC") : "");
function ago(iso) {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!(s >= 0)) return iso.slice(0, 10);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)}d`;
  return iso.slice(0, 10);
}

function priority(p) {
  const el = make("span", { className: "t-pri", textContent: `P${p}`, title: PRIORITY_LABEL[p] || "" });
  el.dataset.p = p;
  return el;
}
function statusMark(s) {
  const el = make("span", { className: "t-status", textContent: STATUS_LABEL[s] || s });
  el.dataset.status = s;
  return el;
}

export class TicketsPane {
  #root; #tickets; #dialog; #answer = null;
  #making = false;            // the new ticket's form is open
  #showing = null;            // the id the boxes of the ticket view belong to
  #renaming = null;           // { id, was } while the title is being typed
  #drafts = new Map();        // id → what is typed and not yet sent, box by box
  #labels = null;

  // `root` is the pane, `dialog` asks before closing a blocked ticket, `shown()` says whether the pane is on show.
  constructor(root, tickets, { dialog, notice, shown }) {
    this.#root = root; this.#tickets = tickets; this.#dialog = dialog;
    this.#setUpList();
    this.#setUpTicket();
    this.#setUpForm();
    dialog.addEventListener("openchange", ({ detail }) => {
      if (!detail.value) { this.#answer?.(detail.returnValue === "confirm"); this.#answer = null; }
    });
    tickets.addEventListener("list", () => this.#list());
    tickets.addEventListener("ticket", () => this.#ticket());
    tickets.addEventListener("failed", ({ detail: { message } }) => notice(message));
    const poll = () => { if (shown() && !document.hidden) tickets.refresh(); };
    setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    this.#list();
  }

  #$(selector) { return this.#root.querySelector(selector); }

  show() { this.#tickets.refresh(); }
  focus() {
    this.#$(this.#making ? '.t-new [name="title"]' : this.#tickets.selected ? '[data-do="back"]' : ".t-search").focus();
  }

  open(id) {
    this.#making = false;
    this.#tickets.open(id);
  }

  startCreate() {
    this.#making = true;
    this.#view();
    const labels = this.#$('.t-new [name="labels"]');
    if (!labels.value.trim() && this.#tickets.workspaceLabel) labels.value = this.#tickets.workspaceLabel;      // or it is made outside the list being looked at
    this.#$('.t-new [name="title"]').focus();
  }

  #view() {
    const view = this.#making ? "new" : this.#tickets.selected ? "ticket" : "list";
    this.#$(".t-browse").hidden = view !== "list";
    this.#$(".t-ticket").hidden = view !== "ticket";
    this.#$(".t-new").hidden = view !== "new";
  }

  // ---- the list and the board ----
  #setUpList() {
    const tickets = this.#tickets, pick = (name) => this.#$(`[data-pick="${name}"]`);
    const picked = (el, run) => el.addEventListener("valuechange", (e) => run(e.detail.value));
    this.#$(".t-statuses").append(...STATUSES.map((s) => valued("ui-toggle", s, make("button", { type: "button", textContent: STATUS_LABEL[s] }))));
    fill(pick("priority"), [["any", "Any priority"], ...PRIORITY_LABEL.map((label, i) => [String(i), label])]);
    fill(pick("sort"), Object.entries(SORTS).map(([key, label]) => [key, "Sort: " + label]));
    picked(this.#$(".t-statuses"), (statuses) => tickets.setPrefs({ statuses }));
    picked(pick("priority"), (value) => tickets.narrow({ priority: value === "any" ? "" : value }));
    picked(pick("label"), (value) => tickets.narrow({ label: value.startsWith("l:") ? value.slice(2) : "" }));
    picked(pick("sort"), (sort) => tickets.setPrefs({ sort }));
    picked(this.#$(".t-layout"), (layout) => tickets.setPrefs({ layout }));
    this.#$('[data-do="dir"]').onclick = () => tickets.setPrefs({ dir: tickets.prefs.dir === "asc" ? "desc" : "asc" });
    this.#$(".t-search").addEventListener("input", (e) => tickets.narrow({ q: e.target.value }));
    this.#$('[data-do="reload"]').onclick = () => tickets.refresh();
    this.#$('[data-do="new"]').onclick = () => this.startCreate();
  }

  #list() {
    const tickets = this.#tickets, prefs = tickets.prefs, rows = tickets.visible(), main = this.#$(".t-main");
    this.#$(".t-count").textContent = tickets.loaded ? `${rows.length} of ${tickets.rows.length}${tickets.truncated ? "+" : ""}` : "";
    const labels = tickets.labels(), pick = (name) => this.#$(`[data-pick="${name}"]`);
    if (JSON.stringify(labels) !== this.#labels) {
      this.#labels = JSON.stringify(labels);
      fill(pick("label"), [["any", "Any label"], ...labels.map((label) => ["l:" + label, label])]);
    }
    pick("label").value = tickets.filter.label ? "l:" + tickets.filter.label : "any";
    pick("priority").value = tickets.filter.priority || "any";
    pick("sort").value = prefs.sort;
    this.#$(".t-statuses").value = prefs.statuses;
    this.#$(".t-layout").value = prefs.layout;
    const dir = this.#$('[data-do="dir"]');
    dir.textContent = prefs.dir === "asc" ? "↑" : "↓";
    dir.title = prefs.dir === "asc" ? "Ascending. Reverse the order" : "Descending. Reverse the order";

    const focused = main.contains(document.activeElement) ? document.activeElement.dataset.id : null;      // redrawn under the keyboard
    const empty = (text) => make("p", { className: "t-empty", textContent: text });
    main.replaceChildren(!tickets.loaded ? empty(tickets.unreachable ? "Could not load the tickets." : "Loading…")
      : !rows.length ? empty(tickets.rows.length ? "Nothing matches these filters." : "No tickets yet.")
        : prefs.layout === "board" ? this.#board(rows, prefs) : this.#rows(rows));
    if (focused) this.#card(focused)?.focus();
  }

  #card(id) { return this.#root.querySelector(`.t-main [data-id="${CSS.escape(id)}"]`); }

  #rows(rows) {
    return make("ul", { className: "t-rows" }, ...rows.map((t) => {
      const when = make("span", { textContent: ago(t.updated_at), title: "Updated " + stamp(t.updated_at) });
      const open = make("button", { type: "button", className: "t-open", onclick: () => this.open(t.id) },
        make("span", { className: "t-name", textContent: t.title }),
        make("span", { className: "t-meta" }, priority(t.priority), statusMark(t.status), when, make("span", { className: "t-ref", textContent: t.id })));
      open.dataset.id = t.id;
      const labels = t.labels.map((label) => make("button", { type: "button", className: "t-label", textContent: label, title: "Only " + label,
        onclick: () => this.#tickets.narrow({ label }) }));
      return make("li", {}, open, make("div", { className: "t-labels" }, ...labels));
    }));
  }

  #board(rows, prefs) {
    const shown = STATUSES.filter((s) => prefs.statuses.includes(s));
    return make("div", { className: "t-board" }, ...shown.map((status) => {
      const all = rows.filter((t) => t.status === status), cards = status === "closed" ? all.slice(0, CLOSED_SHOWN) : all;
      const column = make("section", { className: "t-col", ariaLabel: STATUS_LABEL[status] },
        make("h3", {}, make("span", { textContent: STATUS_LABEL[status] }), make("span", { textContent: String(all.length) })),
        ...cards.map((t) => this.#cardOf(t)));
      column.dataset.status = status;
      if (all.length > cards.length) column.append(make("p", { className: "t-empty", textContent: `${all.length - cards.length} older not shown` }));
      column.ondragover = (e) => { e.preventDefault(); column.classList.add("over"); };
      column.ondragleave = (e) => { if (!column.contains(e.relatedTarget)) column.classList.remove("over"); };
      column.ondrop = (e) => {
        e.preventDefault();
        column.classList.remove("over");
        this.#tickets.move(e.dataTransfer.getData("text/plain"), status, (id, message) => this.#ask(id, message));
      };
      return column;
    }));
  }

  // A div, not a button: Firefox will not drag a button.
  #cardOf(t) {
    const card = make("div", { className: "t-card", draggable: true, tabIndex: 0, role: "button", onclick: () => this.open(t.id) },
      make("span", { className: "t-meta" }, priority(t.priority), make("span", { className: "t-ref", textContent: t.id })),
      make("span", { className: "t-name", textContent: t.title }),
      make("span", { className: "t-labels" }, ...t.labels.map((label) => make("span", { className: "t-label", textContent: label }))));
    card.dataset.id = t.id;
    card.ondragstart = (e) => e.dataTransfer.setData("text/plain", t.id);
    card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.open(t.id); } };
    return card;
  }

  // ---- one ticket ----
  #boxes() { return [...this.#root.querySelectorAll(".t-ticket :is([data-verb], .t-reason, .t-add-label)")]; }

  #setUpTicket() {
    const tickets = this.#tickets, title = this.#$(".t-title"), rename = this.#$(".t-rename");
    this.#$('[data-do="back"]').onclick = () => {
      const id = tickets.selected;
      tickets.select(null);
      this.#card(id)?.focus();
    };
    fill(this.#$('[data-set="status"]'), STATUSES.filter((s) => s !== "closed").map((s) => [s, STATUS_LABEL[s]]));
    fill(this.#$('[data-set="priority"]'), PRIORITY_LABEL.map((label, i) => [String(i), label]));
    this.#$('[data-set="status"]').addEventListener("valuechange", (e) => tickets.change(this.#showing, { status: e.detail.value }));
    this.#$('[data-set="priority"]').addEventListener("valuechange", (e) => tickets.change(this.#showing, { priority: Number(e.detail.value) }));

    const edit = () => {
      this.#renaming = { id: this.#showing, was: title.textContent };
      rename.value = title.textContent;
      title.hidden = true; rename.hidden = false;
      rename.focus(); rename.select();
    };
    title.onclick = edit;
    title.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); edit(); } };
    rename.onkeydown = (e) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.preventDefault();
      this.#renamed(e.key === "Enter");
    };
    rename.onblur = () => this.#renamed(true);

    for (const verb of ["note", "comment"]) {
      const box = this.#$(`[data-verb="${verb}"]`), button = this.#$(`[data-add="${verb}"]`);
      button.onclick = () => this.#send(box, button, (id, text) => tickets.add(id, verb, text));
    }
    const label = this.#$(".t-add-label");
    label.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) this.#send(label, null, (id, text) => tickets.change(id, { add_labels: [text] }));
    };
    const reason = this.#$(".t-reason"), close = this.#$('[data-do="close"]');
    close.onclick = () => this.#send(reason, close, (id, text) => tickets.close(id, text, (of, message) => this.#ask(of, message)), true);
    this.#$('[data-do="reopen"]').onclick = () => tickets.reopen(this.#showing);
  }

  // What is in a box, sent; it is emptied only once that has arrived, and only if nothing was typed since.
  async #send(box, button, call, emptyToo = false) {
    const id = this.#showing, typed = box.value, text = typed.trim();
    if (!text && !emptyToo) return;
    if (button) button.disabled = true;
    const sent = await call(id, text);
    if (button) button.disabled = false;
    if (!sent) return;
    if (this.#showing === id) { if (box.value === typed) box.value = ""; return; }
    const kept = this.#drafts.get(id), at = this.#boxes().indexOf(box);
    if (kept?.[at] === typed) kept[at] = "";
  }

  async #renamed(save) {
    const renaming = this.#renaming, title = this.#$(".t-title"), input = this.#$(".t-rename");
    if (!renaming) return;
    this.#renaming = null;
    const value = input.value.trim();
    if (save && value && value !== renaming.was && !(await this.#tickets.change(renaming.id, { title: value }))) {
      if (this.#showing === renaming.id) this.#renaming = renaming;      // left open, with what was typed
      return;
    }
    if (this.#showing !== renaming.id || this.#renaming) return;
    const focused = document.activeElement === input;
    input.hidden = true; title.hidden = false;
    if (focused) title.focus();
  }

  // Another ticket in the view: what was typed for the last one waits for it.
  #turnTo(id) {
    const boxes = this.#boxes();
    if (this.#showing) this.#drafts.set(this.#showing, boxes.map((box) => box.value));
    const kept = this.#drafts.get(id);
    boxes.forEach((box, i) => { box.value = kept?.[i] || ""; });
    this.#showing = id;
    this.#renaming = null;
    this.#$(".t-rename").hidden = true;
    this.#$(".t-title").hidden = false;
    this.#$(".t-ticket").scrollTop = 0;
  }

  #ticket() {
    const { selected, detail: d } = this.#tickets;
    this.#view();
    if (!selected) return;
    const ready = d?.id === selected;
    this.#$(".t-loading").hidden = ready;
    this.#$(".t-body").hidden = !ready;
    if (!ready) return;
    if (this.#showing !== d.id) this.#turnTo(d.id);
    const closed = d.status === "closed", text = (selector, value) => { this.#$(selector).textContent = value; };

    text('[data-field="id"]', d.id);
    text('[data-field="issue_type"]', d.issue_type || "");
    text(".t-title", d.title);
    this.#$('[data-set="status"]').value = closed ? null : d.status;
    this.#$('[data-set="status"]').hidden = closed;
    this.#$(".t-field .t-status").hidden = !closed;
    this.#$('[data-set="priority"]').value = String(d.priority);
    const facts = [["Assignee", d.assignee], ["Created", stamp(d.created_at)], ["Updated", stamp(d.updated_at)], ["Closed", closed && stamp(d.closed_at)]];
    this.#$(".t-facts").replaceChildren(...facts.filter(([, value]) => value).flatMap(([name, value]) =>
      [make("dt", { textContent: name }), make("dd", { textContent: value })]));

    this.#$(".t-has").replaceChildren(...d.labels.map((label) => {
      const remove = make("button", { type: "button", textContent: "×", title: `Remove ${label}`, ariaLabel: `Remove label ${label}` });
      remove.onclick = () => this.#tickets.change(d.id, { remove_labels: [label] });
      return make("span", { className: "t-label" }, label, remove);
    }));
    this.#$('[data-when="open"]').hidden = closed;
    this.#$('[data-when="closed"]').hidden = !closed;
    text(".t-why", d.close_reason ? "Closed: " + d.close_reason : "");

    for (const box of this.#root.querySelectorAll("[data-text]")) {
      box.textContent = d[box.dataset.text] || "none";
      box.classList.toggle("none", !d[box.dataset.text]);
    }
    for (const section of this.#root.querySelectorAll("[data-if]")) section.hidden = !d[section.dataset.if];
    for (const section of this.#root.querySelectorAll("[data-links]")) {
      const linked = d[section.dataset.links];
      section.hidden = !linked.length;
      section.querySelector("ul").replaceChildren(...linked.map((t) => make("li", {},
        make("button", { type: "button", className: "t-link", onclick: () => this.open(t.id) },
          make("span", { className: "t-ref", textContent: t.id }), " " + (t.title || "")), " ", statusMark(t.status))));
    }
    text('[data-field="comments"]', String(d.comments.length));
    this.#$(".t-comments").replaceChildren(...d.comments.map((c) => make("article", {},
      make("p", { textContent: `${c.author || "?"} · ${stamp(c.created_at)}` }), make("div", { className: "t-text", textContent: c.text || "" }))));
  }

  #ask(id, message) {
    this.#answer?.(false);
    this.#dialog.querySelector("ui-alert-dialog-title").textContent = `Close ${id} anyway?`;
    this.#dialog.querySelector("ui-alert-dialog-description").textContent = message;
    this.#dialog.open = true;
    return new Promise((ok) => { this.#answer = ok; });
  }

  // ---- a new ticket ----
  #setUpForm() {
    const form = this.#$(".t-new"), { title, description, labels } = form.elements, submit = form.querySelector('[type="submit"]');
    const level = form.querySelector('[data-new="priority"]'), kind = form.querySelector('[data-new="type"]');
    const reset = () => { form.reset(); level.value = "2"; kind.value = "task"; };
    fill(level, PRIORITY_LABEL.map((label, i) => [String(i), label]));
    fill(kind, TYPES.map((type) => [type, type]));
    reset();
    form.querySelector('[data-do="cancel"]').onclick = () => { this.#making = false; this.#view(); };
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!title.value.trim() || submit.disabled) return;
      submit.disabled = true;
      const id = await this.#tickets.create({ title: title.value.trim(), priority: Number(level.value), type: kind.value,
        labels: labels.value.split(",").map((s) => s.trim()).filter(Boolean), ...(description.value.trim() && { description: description.value }) });
      submit.disabled = false;
      if (!id) return;      // the form keeps what was typed
      reset();
      this.#making = false;
      this.#view();
    });
  }
}
