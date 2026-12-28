// The comments pane: the threads in document order, the box for a new comment, the resolved ones and the assistant's notes.
// What the comments are is in comment-store.js, where they are in the text in comment-marks.js. Comments, replies and notes
// are other people's text and go in as text. Only what you do here takes the focus; nothing that arrives does.
import { drawFigures } from "./figures.js?v=n4";
import { inSource, markRendered } from "./comment-marks.js?v=n5";

const KINDS = { note: "", praise: "Praise", flag: "Flag" };
const LIT_MS = 1600;
export const when = (at) => new Date(at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const short = (text, most) => (text.length > most ? text.slice(0, most) + "…" : text);

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

// Puts `nodes` in `box` in that order. The one with the focus is not moved, or it would lose it.
function arrange(box, nodes) {
  for (const child of [...box.children]) if (!nodes.includes(child)) child.remove();
  if (!nodes.length) return;
  const focused = nodes.findIndex((n) => n.contains(document.activeElement)), still = Math.max(0, focused);
  if (focused < 0 && box.firstChild !== nodes[0]) box.prepend(nodes[0]);
  for (let i = still - 1; i >= 0; i--) if (nodes[i].nextSibling !== nodes[i + 1]) nodes[i + 1].before(nodes[i]);
  for (let i = still + 1; i < nodes.length; i++) if (nodes[i - 1].nextSibling !== nodes[i]) nodes[i - 1].after(nodes[i]);
}

const THREADS = "vwn_comment_threads";
const REST_MS = 350;

// What was said, drawn as the chat draws a reply: markdown cleaned by markdown.js, with its diagrams and figures. Plain text
// where that is not to be had.
export function said(text) {
  const drawn = window.vesselMarkdown?.available() && window.vesselMarkdown.render(text);
  if (!drawn) return make("p", { textContent: text });
  for (const img of drawn.querySelectorAll("img")) img.className = "picture";
  const body = make("div", { className: "reply" }, drawn);
  drawFigures(body);
  return body;
}

export class CommentsPane {
  #root; #store; #marks; #reading; #documents; #preview; #options;
  #cards = new Map();        // comment id → its thread
  #drafts = new Map();       // comment id → a reply being written
  #path = null;
  #composing = null;         // the new comment being written: { quote, line, rendered, kind, text }
  #put = new Map();          // path → one left unfinished there
  #showResolved = false;
  #marked = "";              // which comments the rendered view was last marked with

  // `root` is the pane and `preview` the rendered view; `assistant` is its name; `onShow()` brings the pane into view and
  // `onCount(n)` is told how many comments are open on the page.
  constructor(root, { store, marks, reading, documents, preview, assistant, notice, onShow, onCount }) {
    this.#root = root; this.#store = store; this.#marks = marks; this.#reading = reading; this.#documents = documents; this.#preview = preview;
    this.#options = { assistant, notice, onShow, onCount };
    store.addEventListener("change", () => this.draw());
    store.addEventListener("renamed", ({ detail }) => this.#renamed(detail));
    root.querySelector(".notes h2").textContent = `${assistant}’s notes`;
    for (const button of root.querySelectorAll(".fold-all button")) button.onclick = () => this.foldAll(!!button.dataset.fold);
    root.querySelector(".show-resolved ui-switch").addEventListener("checkedchange", (e) => {
      this.#showResolved = e.detail.value;
      this.draw();
    });
    preview.addEventListener("click", (e) => {
      const mark = e.target.closest("mark.next-comment-mark");
      if (mark && !e.target.closest("a") && !getSelection().toString()) this.open(mark.dataset.comment);
    });
    this.#setUpComposer();
    this.draw();
  }

  // ---- the threads ----
  draw() {
    const store = this.#store;
    if (store.path !== this.#path) this.#switch(store.path);
    const places = new Map(this.#marks.items.map((c) => [c.id, c]));
    const at = (c) => (places.get(c.id).loose ? -1 : places.get(c.id).from);
    // One that is not placed yet has just arrived and waits for a pause in the typing; a hidden one's text is deleted.
    const onPage = [...store.comments.values()].filter((c) => places.get(c.id)?.hidden === false);
    const open = onPage.sort((a, b) => at(a) - at(b) || a.at - b.at);
    const cards = open.map((comment) => {
      const card = this.#cards.get(comment.id) ?? this.#card(comment.id);
      this.#fill(card, comment, places.get(comment.id).loose);
      return card;
    });
    this.#cards = new Map(cards.map((card) => [card.dataset.thread, card]));
    arrange(this.#root.querySelector(".threads"), cards);
    this.#drawNotes();
    this.#drawResolved();
    this.#root.querySelector(".none").hidden = !!(open.length || this.#composing);
    this.#root.querySelector(".fold-all").hidden = open.length < 2;
    const none = "No comments on this document. To write one, select some text and press Ctrl Alt M.";
    this.#root.querySelector(".none").textContent = store.path ? none : "No document is open.";
    this.#options.onCount(open.length);
    if (this.#signature() !== this.#marked) this.rendered();
  }

  // ---- folding: every thread is one line until it is asked for, with a dot when it holds a message that has not been read ----
  // Kept in this browser: which threads are unfolded, and up to when each has been read. A thread never unfolded here counts
  // as read up to the first time this was used, so that old threads do not all light up at once.
  #threads() {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(THREADS)); } catch { /* not ours, or broken: start again */ }
    if (!kept || typeof kept !== "object" || !kept.open || !kept.read) {
      kept = { open: {}, read: {}, since: Date.now() / 1000 };
      localStorage.setItem(THREADS, JSON.stringify(kept));
    }
    return kept;
  }

  #fold(id, fold) {
    const kept = this.#threads();
    if (fold) delete kept.open[id]; else kept.open[id] = 1;
    localStorage.setItem(THREADS, JSON.stringify(kept));
    this.draw();
  }

  foldAll(fold) {
    const kept = this.#threads();
    kept.open = fold ? {} : Object.fromEntries([...this.#store.comments.keys()].map((id) => [id, 1]));
    localStorage.setItem(THREADS, JSON.stringify(kept));
    this.draw();
  }

  #card(id) {
    const fold = make("button", { type: "button", className: "fold" });
    fold.onclick = (e) => { e.stopPropagation(); this.#fold(id, !card.classList.contains("folded")); };
    const card = make("article", { className: "thread" },
      make("div", { className: "about" }, fold, make("button", { type: "button", className: "quote", title: "Show this in the document" }), make("span", { className: "kind" }),
        make("span", { className: "unread", title: "A message here that you have not read", hidden: true })),
      make("p", { className: "folded-line" }),
      make("p", { className: "lost", textContent: "Its text is not in the document." }),
      make("div", { className: "messages" }));
    card.dataset.thread = id;
    const box = make("textarea", { rows: 1, placeholder: "Reply…", ariaLabel: "Reply to this comment", value: this.#drafts.get(id) ?? "" });
    const reply = make("button", { type: "button", className: "tool boxed reply", textContent: "Reply" });
    const resolve = make("button", { type: "button", className: "tool resolve", textContent: "Resolve", title: "It leaves the page and can be restored" });
    card.append(box, make("div", { className: "row" }, resolve, reply));
    box.addEventListener("input", () => this.#drafts.set(id, box.value));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.#reply(id, box); }
      else if (e.key === "Escape") { e.preventDefault(); this.#documents.active?.focus(); }
    });
    reply.onmousedown = (e) => e.preventDefault();      // the caret stays in the reply
    reply.onclick = () => this.#reply(id, box);
    resolve.onclick = () => this.#store.resolve(id).catch(() => this.#options.notice("Not resolved: the server could not be reached."));
    card.addEventListener("click", (e) => {
      if (!e.target.closest("button:not(.quote), textarea") && !getSelection().toString()) this.#reveal(id);
    });
    // Resting the mouse on a thread shows where it is in the document. Not at once, or the page would jump as the mouse crosses the list.
    let resting = 0;
    card.addEventListener("mouseenter", () => { resting = setTimeout(() => this.#reveal(id), REST_MS); });
    card.addEventListener("mouseleave", () => clearTimeout(resting));
    return card;
  }

  #fill(card, comment, loose) {
    card.dataset.kind = /^[a-z]+$/.test(comment.kind) ? comment.kind : "note";
    const quote = card.querySelector(".quote");
    quote.textContent = short(comment.quote || "", 160);
    quote.hidden = !comment.quote;
    card.querySelector(".kind").textContent = KINDS[comment.kind] ?? comment.kind ?? "";
    card.querySelector(".lost").hidden = !(loose && comment.quote);
    const fold = card.querySelector(".fold");
    if (fold) {      // a resolved one has no fold
      const kept = this.#threads(), messages = [comment, ...comment.replies], count = messages.length, folded = !kept.open[comment.id];
      const latest = Math.max(...messages.map((m) => m.at || 0));
      if (!folded && (kept.read[comment.id] || 0) < latest) {      // on show, it is read
        kept.read[comment.id] = latest;
        localStorage.setItem(THREADS, JSON.stringify(kept));
      }
      const readTo = kept.read[comment.id] ?? kept.since;
      card.classList.toggle("folded", folded);
      fold.textContent = folded ? "▸" : "▾";
      fold.title = folded ? "Unfold this thread" : "Fold this thread";
      fold.setAttribute("aria-expanded", String(!folded));
      card.querySelector(".folded-line").textContent = `${short(comment.text, 70)}  ·  ${count} ${count === 1 ? "message" : "messages"}`;
      card.querySelector(".unread").hidden = !(folded && messages.some((m) => m.author !== "jean" && (m.at || 0) > readTo));
    }
    const messages = card.querySelector(".messages"), there = new Set([...messages.children].map((m) => m.dataset.message));
    for (const message of [comment, ...comment.replies]) {
      if (there.has(message.id)) continue;
      const who = message.author === "jean" ? "You" : this.#options.assistant;
      const el = make("div", { className: `message ${message.author === "jean" ? "you" : "them"}` },
        make("div", { className: "who" }, make("b", { textContent: who }), make("time", { textContent: when(message.at) })),
        said(message.text));
      el.dataset.message = message.id;
      messages.append(el);
    }
  }

  async #reply(id, box) {
    const text = box.value.trim();
    if (!text) return;
    box.value = ""; this.#drafts.delete(id);      // before the answer: the stream may bring the reply first
    try { await this.#store.reply(id, text); } catch {
      this.#options.notice("The reply was not sent.");
      if (box.value) return;
      box.value = text; this.#drafts.set(id, text);
    }
  }

  #drawNotes() {
    const notes = this.#root.querySelector(".notes"), { summary, thinking } = this.#store.notes;
    notes.hidden = !(summary || thinking);
    notes.querySelector(".summary").textContent = summary;
    notes.querySelector(".thinking").textContent = thinking;
  }

  #drawResolved() {
    const resolved = [...this.#store.resolved.values()], label = this.#root.querySelector(".show-resolved"), list = this.#root.querySelector(".resolved");
    label.hidden = !resolved.length;
    label.querySelector("span").textContent = `Show resolved (${resolved.length})`;
    list.hidden = !(this.#showResolved && resolved.length);
    list.replaceChildren(...(list.hidden ? [] : resolved.map((comment) => this.#resolvedCard(comment))));
  }

  // A resolved comment, whole: what was said about which text, and a way back.
  #resolvedCard(comment) {
    const card = make("article", { className: "thread resolved-row" },
      make("div", { className: "about" }, make("span", { className: "quote" }), make("span", { className: "kind" })),
      make("p", { className: "lost" }), make("div", { className: "messages" }));
    card.dataset.resolved = comment.id;
    this.#fill(card, { ...comment, replies: comment.replies || [] }, false);
    const restore = make("button", { type: "button", className: "tool boxed", textContent: "Restore" });
    restore.onclick = () => this.#store.restore(comment.id).catch(() => this.#options.notice("Not restored: the server refused or could not be reached."));
    card.append(make("div", { className: "row" }, make("small", { textContent: "Resolved" }), restore));
    return card;
  }

  // ---- showing where ----
  // A click on a mark: the thread comes into view and is lit for a moment.
  // Asked for from its mark in the text: shown, and unfolded.
  open(id) {
    this.#options.onShow();
    if (this.#store.comments.has(id) && !this.#threads().open[id]) this.#fold(id, false);
    requestAnimationFrame(() => {
      const card = this.#cards.get(id);
      if (!card) return;
      const scroll = this.#root.querySelector(".scroll");
      scroll.scrollTop += card.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8;
      this.#light(card);
    });
  }

  #reveal(id) {
    if (this.#reading.version) return;
    if (!this.#reading.preview) { this.#marks.reveal(id); return; }
    const preview = this.#preview, marks = preview.querySelectorAll(`mark[data-comment="${id}"]`);
    if (!marks.length) return;
    preview.scrollTop += marks[0].getBoundingClientRect().top - preview.getBoundingClientRect().top - preview.clientHeight / 2;
    marks.forEach((mark) => this.#light(mark));
  }

  #light(el) {
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), LIT_MS);
  }

  // ---- the rendered view ----
  #signature() {
    if (!this.#reading.preview || this.#reading.version) return "";
    const hidden = new Set(this.#marks.items.filter((c) => c.hidden).map((c) => c.id));
    return JSON.stringify([...this.#store.comments.values()].filter((c) => !hidden.has(c.id)).map((c) => [c.id, c.quote]));
  }

  // The rendered view was drawn again, or the comments on it changed.
  rendered() {
    this.#marked = this.#signature();
    if (!this.#reading.preview || this.#reading.version) return;
    const shown = new Set(JSON.parse(this.#marked).map(([id]) => id));
    markRendered(this.#preview, [...this.#store.comments.values()].filter((c) => shown.has(c.id)));
  }

  // ---- a new comment ----
  // What is selected, to comment on: in the rendered view or in the editor. An earlier version takes no comments.
  selected() {
    if (this.#reading.version) return null;
    if (!this.#reading.preview) return this.#marks.selection();
    const selection = getSelection(), quote = selection.toString().trim().slice(0, 500);
    return quote && this.#preview.contains(selection.anchorNode) ? { quote, rendered: true } : null;      // compose() finds its line
  }

  compose({ quote, line, rendered = false }) {
    if (rendered) {
      const found = inSource(this.#documents.active.content, quote);
      if (!found) {
        this.#options.notice("No comment made: the selected text is not in the document as written, so it would point nowhere.");
        return;
      }
      ({ quote, line } = found);
    }
    const unfinished = this.#composing?.posting ? null : this.#composing;      // one on its way is not written again
    this.#composing = { kind: "note", text: "", ...unfinished, quote, line, rendered, posting: false };
    this.#fillComposer();
    this.draw();
    this.#options.onShow();
  }

  // The pane was asked for: a comment being written has the focus.
  focus() {
    if (this.#composing) this.#root.querySelector(".composer textarea").focus({ preventScroll: true });
  }

  #setUpComposer() {
    const form = this.#root.querySelector(".composer"), box = form.querySelector("textarea");
    box.addEventListener("input", () => { this.#composing.text = box.value; });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
      else if (e.key === "Escape") { e.preventDefault(); this.#cancel(); }
    });
    form.querySelector("ui-select").addEventListener("valuechange", (e) => { this.#composing.kind = e.detail.value; });
    form.querySelector(".cancel").onclick = () => this.#cancel();
    form.querySelector("[type=submit]").onmousedown = (e) => e.preventDefault();      // the focus stays in the box until it has gone
    form.addEventListener("submit", (e) => { e.preventDefault(); this.#post(); });
  }

  #fillComposer() {
    const form = this.#root.querySelector(".composer"), draft = this.#composing;
    form.hidden = !draft;
    form.querySelector(".failed").hidden = true;
    form.querySelector("[type=submit]").disabled = !!draft?.posting;
    if (!draft) return;
    form.querySelector("blockquote").textContent = short(draft.quote, 200);
    form.querySelector("textarea").value = draft.text;
    form.querySelector("ui-select").value = draft.kind;
    this.#root.querySelector(".scroll").scrollTop = 0;
  }

  #cancel() {
    const back = this.#root.querySelector(".composer").contains(document.activeElement), rendered = this.#composing.rendered;
    this.#composing = null;
    this.#fillComposer();
    this.draw();
    if (back && !rendered) this.#documents.active?.focus();      // back to writing, where the caret was left
  }

  async #post() {
    const draft = this.#composing, { quote, line, kind, text = "" } = draft ?? {};
    if (!text.trim() || draft.posting) return;
    draft.posting = true;
    this.#fillComposer();
    try {
      await this.#store.post({ quote, line, kind, text: text.trim() });
    } catch {
      draft.posting = false;
      if (this.#composing !== draft) return;
      this.#fillComposer();
      Object.assign(this.#root.querySelector(".composer .failed"), { hidden: false, textContent: "Not posted. Try again." });
      return;
    }
    if (this.#composing === draft) this.#cancel();
    else for (const [path, other] of this.#put) if (other === draft) this.#put.delete(path);
  }

  // Another document: what was being written stays with the one it was on.
  #switch(path) {
    if (this.#composing) this.#put.set(this.#path, this.#composing);
    this.#path = path;
    this.#composing = this.#put.get(path) ?? null;
    this.#put.delete(path);
    this.#fillComposer();
  }

  #renamed({ from, to }) {
    if (this.#path === from) { this.#path = to; return; }
    if (this.#put.has(from)) { this.#put.set(to, this.#put.get(from)); this.#put.delete(from); }
  }
}
