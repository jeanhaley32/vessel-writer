// Where the comments are in the text: marks in the editor that follow every edit, and in the rendered view.
//
// Nothing here may take the focus, move the caret or reflow the text while the writer types. So a comment is a mark, which
// styles text already there, never a widget; a dispatch carries effects only; and what arrives waits for a pause.
import { Decoration, EditorView, StateEffect, StateField } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { placeIn } from "./rebase.js?v=n2";

const IDLE_MS = 700;       // how long typing must have stopped before an arrival is put in
const NEAR = 500;          // how far from where its text was a deleted passage is looked for
const FLASH_MS = 1600;
const RUN_LEAST = 3;       // a shorter piece of a selection is found almost anywhere, and would point nowhere

const setItems = StateEffect.define(), setFlash = StateEffect.define();
const kindClass = (kind) => "vw-comment-" + (/^[a-z]+$/.test(kind) ? kind : "note");

// Where `quote` is in `text`, at or after `start` if it is there. A quote taken from the rendered view has its line breaks
// as single spaces, so when the exact one is not found, one with any run of white space for another will do.
function findQuote(text, quote, start = 0) {
  const at = text.indexOf(quote, start);
  if (at >= 0) return { from: at, to: at + quote.length };
  if (start) return findQuote(text, quote);
  let flat = "";
  const places = [];
  for (let i = 0; i < text.length; i++) {
    const space = /\s/.test(text[i]);
    if (space && flat.endsWith(" ")) continue;
    flat += space ? " " : text[i];
    places.push(i);
  }
  const needle = quote.replace(/\s+/g, " ").trim(), found = needle ? flat.indexOf(needle) : -1;
  return found < 0 ? null : { from: places[found], to: places[found + needle.length - 1] + 1 };
}

// The longest piece of `quote` that is in `text`, any run of white space counting as one space; "" when none is long enough.
function longestRun(text, quote) {
  const flat = text.replace(/\s+/g, " "), needle = Array.from(quote.replace(/\s+/g, " "));      // by whole characters, never half an emoji
  let best = "";
  for (let from = 0, to = 1; to <= needle.length;) {
    const run = needle.slice(from, to).join("");
    if (flat.includes(run)) {
      if (run.trim().length > best.length) best = run.trim();
      to++;
    } else if (++from === to) to++;
  }
  return best.length < RUN_LEAST ? "" : best;
}

// What a comment on text selected in the rendered view is anchored by: { quote, line } in the document's source. A
// selection across formatting does not read that way there, so its longest run that does stands for it. Null with none.
export function inSource(text, selected) {
  let quote = selected, at = findQuote(text, quote);
  if (!at) {
    quote = longestRun(text, selected);
    at = quote ? findQuote(text, quote) : null;
  }
  return at && { quote, line: text.slice(0, at.from).split("\n").length };
}

// The span a comment is about when it arrives: its quote, from its line; without one, the line.
function anchorOf(doc, { quote, line }) {
  const at = line ? doc.line(Math.min(line, doc.lines)) : null;
  const span = (quote && findQuote(doc.toString(), quote, at?.from)) || (at && { from: at.from, to: at.to });
  return span && span.to > span.from ? span : null;
}

// The occurrence of `text` nearest to where it was.
function nearest(doc, text, around) {
  if (!text) return null;
  const low = Math.max(0, around - NEAR - text.length), near = doc.sliceString(low, Math.min(doc.length, around + NEAR + text.length));
  const far = (i) => Math.abs(low + i - around);
  let best = -1;
  for (let i = near.indexOf(text); i >= 0; i = near.indexOf(text, i + 1)) if (best < 0 || far(i) < far(best)) best = i;
  return best < 0 ? null : { from: low + best, to: low + best + text.length };
}

// A comment whose text was deleted is hidden, not lost: it looks for that text again, so an undo brings it back. One
// that was told of a rewording its span does not show yet takes the new words only where they overlap it.
function found(item, doc) {
  const at = nearest(doc, item.text, item.from);
  if (!at || (!item.hidden && (at.from >= item.to || at.to <= item.from))) return item;
  return { ...item, ...at, hidden: false, awaiting: false };
}

// An item whose span is now [from, to].
function movedTo(item, from, to, doc) {
  const hidden = item.hidden || to <= from, next = { ...item, from, to: hidden ? from : to, hidden };
  return hidden || next.awaiting ? found(next, doc) : next;
}

// A comment as the editor holds it. A `loose` one's text was not there when it came: it is about the document.
function itemOf(doc, comment, span) {
  return { id: comment.id, kind: comment.kind, quoted: comment.quote, text: span ? doc.sliceString(span.from, span.to) : "",
    from: span?.from ?? 0, to: span?.to ?? 0, loose: !span, hidden: false, awaiting: false };
}

// The server says the commented text reads differently now (reworded by the assistant, or in another tab).
function reworded(doc, item, comment) {
  if (item.loose) return itemOf(doc, comment, anchorOf(doc, comment));
  const next = { ...item, quoted: comment.quote, text: comment.quote ?? item.text };
  if (!next.hidden && doc.sliceString(next.from, next.to) === next.text) return { ...next, awaiting: false };
  return found({ ...next, awaiting: true }, doc);
}

function decorate(items, flash) {
  return Decoration.set(items.filter((c) => !c.hidden && !c.loose).map((c) => Decoration.mark({
    class: `cm-comment-mark ${kindClass(c.kind)}${c.id === flash ? " flash" : ""}`, attributes: { "data-comment": c.id }, inclusive: false,
  }).range(c.from, c.to)), true);
}

const field = StateField.define({
  create: () => ({ items: [], flash: null, decorations: Decoration.none }),
  update(value, tr) {
    let { items, flash } = value;
    if (tr.docChanged) {
      items = items.map((c) => {
        if (c.loose) return c;
        const from = tr.changes.mapPos(c.from, 1);
        return movedTo(c, from, Math.max(from, tr.changes.mapPos(c.to, -1)), tr.state.doc);
      });
    }
    for (const effect of tr.effects) {
      if (effect.is(setItems)) items = effect.value;
      if (effect.is(setFlash)) flash = effect.value;
    }
    return items === value.items && flash === value.flash ? value : { items, flash, decorations: decorate(items, flash) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

export class CommentMarks {
  #store; #onOpen; #onChange; #view = null;
  #typed = 0; #timer = null; #flashTimer = null; #shown = "";

  // `onOpen(id)` is a click on a mark; `onChange()` when which comments are on the page, or their order, changed.
  constructor(store, { onOpen, onChange }) {
    this.#store = store; this.#onOpen = onOpen; this.#onChange = onChange;
    store.addEventListener("change", () => this.#sync());
  }

  // For the editor's extensions.
  extension() {
    return [field,
      EditorView.updateListener.of((u) => this.#updated(u)),
      EditorView.domEventHandlers({ click: (e, view) => {
        const mark = e.target.closest?.("[data-comment]");
        if (mark && view.state.selection.main.empty && !(e.shiftKey || e.ctrlKey || e.metaKey || e.altKey)) this.#onOpen(mark.dataset.comment);
        return false;      // the click still puts the caret where it landed
      } })];
  }

  // The editor of the open document, or null. `reopened`: a new editor on the same document, which takes over the places
  // the old one knew, the hidden ones among them.
  attach(view, reopened = false) {
    if (view === this.#view) return;
    const old = this.#view;
    this.#view = view;
    this.#typed = 0;
    if (view && old && reopened) {
      const was = old.state.doc.toString(), doc = view.state.doc, now = doc.toString();
      const carried = old.state.field(field).items.map((c) => (c.loose ? c : movedTo(c, placeIn(was, now, c.from), placeIn(was, now, c.to), doc)));
      view.dispatch({ effects: setItems.of(carried) });
    }
    this.#sync();
    this.#tell();
  }

  // { id, from, to, hidden, loose } of each comment that is in the editor.
  get items() { return this.#view?.state.field(field).items ?? []; }

  // Brings the editor in step with the store, once nothing is being typed.
  #sync() {
    clearTimeout(this.#timer);
    const view = this.#view;
    if (!view) return;
    const wait = this.#typed + IDLE_MS - Date.now();
    if (wait > 0 || view.composing) { this.#timer = setTimeout(() => this.#sync(), Math.max(wait, 100)); return; }
    const doc = view.state.doc, had = new Map(view.state.field(field).items.map((c) => [c.id, c]));
    const items = [...this.#store.comments.values()].map((comment) => {
      const item = had.get(comment.id);
      if (!item) return this.#arrived(doc, comment);
      return comment.quote === item.quoted ? item : reworded(doc, item, comment);
    });
    view.dispatch({ effects: setItems.of(items) });
  }

  // One whose text was already gone when an earlier session ended, and still is, is put away (it can be restored).
  #arrived(doc, comment) {
    const span = anchorOf(doc, comment);
    if (!span && comment.detached_at && comment.backlog) {
      this.#store.resolve(comment.id).catch(() => {});
      return { ...itemOf(doc, comment, null), hidden: true };
    }
    if (span && comment.detached_at) this.#store.detach(comment.id, false);
    return itemOf(doc, comment, span);
  }

  #updated(u) {
    if (u.view !== this.#view) return;
    if (u.transactions.some((tr) => ["input", "delete", "undo", "redo"].some((event) => tr.isUserEvent(event)))) this.#typed = Date.now();
    const before = u.startState.field(field).items, after = u.state.field(field).items;
    if (before === after) return;
    const hidden = new Map(before.map((c) => [c.id, c.hidden]));
    for (const c of after) if (hidden.has(c.id) && hidden.get(c.id) !== c.hidden) this.#store.detach(c.id, c.hidden);
    this.#tell();
  }

  #tell() {
    const shown = this.items.filter((c) => !c.hidden).sort((a, b) => a.from - b.from).map((c) => `${c.id}${c.loose ? "?" : ""}`).join();
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#onChange();
  }

  // Scrolls the editor to a comment's text and lights it for a moment. The caret stays where it is.
  reveal(id) {
    const view = this.#view, item = this.items.find((c) => c.id === id);
    if (!item || item.hidden || item.loose) return;
    view.dispatch({ effects: [EditorView.scrollIntoView(item.from, { y: "center" }), setFlash.of(id)] });
    clearTimeout(this.#flashTimer);
    this.#flashTimer = setTimeout(() => view.dispatch({ effects: setFlash.of(null) }), FLASH_MS);
  }

  // What a comment on the selection is anchored by: { quote, line }, or null with nothing selected.
  selection() {
    if (!this.#view) return null;
    const { doc, selection: { main } } = this.#view.state, text = doc.sliceString(main.from, main.to), quote = text.trim().slice(0, 500);
    return quote ? { quote, line: doc.lineAt(main.from + text.length - text.trimStart().length).number } : null;
  }
}

// ---- the rendered view ----
// The quoted text of each comment, marked where it first reads that way; a match across elements is marked piece by piece.
export function markRendered(article, comments) {
  for (const mark of article.querySelectorAll("mark.next-comment-mark")) mark.replaceWith(...mark.childNodes);
  article.normalize();
  for (const { id, kind, quote } of comments) {
    if (!quote) continue;
    // a note drawn among them (preview-notes.js) is not the document's words
    const own = (n) => (n.parentElement.closest(".next-note, .note-box, .note-gap") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, own), nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const span = findQuote(nodes.map((n) => n.data).join(""), quote);
    if (!span) continue;
    let start = 0;
    for (let node of nodes) {
      const from = Math.max(0, span.from - start), to = Math.min(node.length, span.to - start);
      start += node.length;
      if (to <= from) continue;
      if (from) node = node.splitText(from);
      if (to - from < node.length) node.splitText(to - from);
      if (!node.data.trim() && node.data.includes("\n")) continue;      // the white space between blocks
      const mark = document.createElement("mark");
      mark.className = `next-comment-mark ${kindClass(kind)}`;
      mark.dataset.comment = id;
      node.replaceWith(mark);
      mark.append(node);
    }
  }
}
