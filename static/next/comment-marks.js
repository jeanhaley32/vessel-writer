// Where the comments are in the text: marks in the editor that follow every edit, and in the rendered view.
//
// Nothing here may take the focus, move the caret or reflow the text while the writer types. So a comment is a mark, which
// styles text already there; a dispatch carries effects only; and what arrives waits for a pause. A proposal also has its
// new words put beside the old, as a widget, and is the one thing here that changes the text: when it is accepted.
import { Decoration, EditorView, StateEffect, StateField, WidgetType } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { placeIn } from "./rebase.js?v=n2";

const IDLE_MS = 700;       // how long typing must have stopped before an arrival is put in
const NEAR = 500;          // how far from where its text was a deleted passage is looked for
const FLASH_MS = 1600;
const RUN_LEAST = 3;       // a shorter piece of a selection is found almost anywhere, and would point nowhere

const setItems = StateEffect.define(), setFlash = StateEffect.define(), dropItem = StateEffect.define();
const kindClass = (kind) => "vw-comment-" + (/^[a-z]+$/.test(kind) ? kind : "note");

// A quote as it is sent: at most 500 long, and no half of an emoji at its end.
export const cutQuote = (text) => text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, "");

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

// Whether the span still says what was quoted, so that a proposal made about it may take its place.
const spaced = (text) => text.replace(/\s+/g, " ");
const reads = (doc, from, to, quote) => to > from && !!quote && spaced(doc.sliceString(from, to)) === spaced(quote);

// The passage from `from` to `to`, widened by words until it reads that way nowhere else in `text`, or is longer than
// `most`. A proposal is stored by its quote and line, and one that could mean two places would be made in the wrong one.
function unmistakable(text, from, to, most = 2000) {
  const repeats = () => { const part = text.slice(from, to), first = text.indexOf(part); return text.indexOf(part, first + 1) >= 0; };
  const gap = (i) => /\s/.test(text[i]);
  while (to - from <= most && (from > 0 || to < text.length) && repeats()) {
    while (from > 0 && gap(from - 1)) from--;
    while (from > 0 && !gap(from - 1)) from--;
    while (to < text.length && gap(to)) to++;
    while (to < text.length && !gap(to)) to++;
  }
  return { from, to };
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

// The span a comment is about when it arrives: its quote, from its line; without one, the line. A proposal is about its
// quote and nothing else.
function anchorOf(doc, { quote, line, proposal }) {
  const at = line ? doc.line(Math.min(line, doc.lines)) : null;
  const span = (quote && findQuote(doc.toString(), quote, at?.from)) || (at && proposal === undefined && { from: at.from, to: at.to });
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
  return { id: comment.id, kind: comment.kind, quoted: comment.quote, proposal: comment.proposal, text: span ? doc.sliceString(span.from, span.to) : "",
    from: span?.from ?? 0, to: span?.to ?? 0, loose: !span, hidden: false, awaiting: false };
}

// The server says the commented text reads differently now (reworded by the assistant, or in another tab).
function reworded(doc, item, comment) {
  if (item.loose) return itemOf(doc, comment, anchorOf(doc, comment));
  const next = { ...item, quoted: comment.quote, text: comment.quote ?? item.text };
  if (!next.hidden && doc.sliceString(next.from, next.to) === next.text) return { ...next, awaiting: false };
  return found({ ...next, awaiting: true }, doc);
}

// The words a proposal would put there. Drawn as text, never as markup.
class Proposed extends WidgetType {
  constructor(id, text) { super(); this.id = id; this.text = text; }
  eq(other) { return other.id === this.id && other.text === this.text; }
  toDOM() {
    const el = Object.assign(document.createElement("span"), { className: "cm-proposal", textContent: this.text });
    el.dataset.comment = this.id;
    return el;
  }
  ignoreEvent() { return false; }      // a click on it opens the thread, as one on the mark does
}

function decorate(items, flash, doc) {
  const ranges = [];
  for (const c of items) {
    if (c.hidden || c.loose) continue;
    const proposed = c.proposal !== undefined && reads(doc, c.from, c.to, c.quoted);
    const struck = proposed ? ` cm-proposed${c.proposal ? "" : " cm-proposed-gone"}` : "";
    ranges.push(Decoration.mark({
      class: `cm-comment-mark ${kindClass(c.kind)}${struck}${c.id === flash ? " flash" : ""}`, attributes: { "data-comment": c.id }, inclusive: false,
    }).range(c.from, c.to));
    if (proposed && c.proposal) ranges.push(Decoration.widget({ widget: new Proposed(c.id, c.proposal), side: -1 }).range(c.to));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define({
  create: () => ({ items: [], flash: null, decorations: Decoration.none }),
  update(value, tr) {
    let { items, flash } = value;
    // one that is accepted goes before its own change can move it
    for (const effect of tr.effects) if (effect.is(dropItem)) items = items.filter((c) => c.id !== effect.value);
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
    return items === value.items && flash === value.flash ? value : { items, flash, decorations: decorate(items, flash, tr.state.doc) };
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

  // The line its text is on now, counted from 1; null for one that has no place.
  lineOf(id) {
    const item = this.items.find((c) => c.id === id);
    return !item || item.loose || item.hidden ? null : this.#view.state.doc.lineAt(item.from).number;
  }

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

  // What a comment on the selection is anchored by: { quote, line }, or null with nothing selected. `span` is where the
  // whole of it is, for a proposal.
  selection() {
    if (!this.#view) return null;
    const { doc, selection: { main } } = this.#view.state, text = doc.sliceString(main.from, main.to), whole = text.trim();
    if (!whole) return null;
    const from = main.from + text.length - text.trimStart().length;
    return { quote: cutQuote(whole), line: doc.lineAt(from).number, span: { from, to: from + whole.length } };
  }

  // What a proposal on that span would replace: { quote, line }.
  passage({ from, to }) {
    const { doc } = this.#view.state, wide = unmistakable(doc.toString(), from, to);
    return { quote: doc.sliceString(wide.from, wide.to), line: doc.lineAt(wide.from).number };
  }

  // Where an accepted proposal goes: where its mark is, if that still reads as quoted. One with no mark is only placed
  // where there is no mistaking it.
  #passageOf(id, quote) {
    const { doc } = this.#view.state, item = this.items.find((c) => c.id === id);
    if (item && !item.loose) return !item.hidden && reads(doc, item.from, item.to, quote) ? item : null;
    const text = doc.toString(), at = findQuote(text, quote);
    return at && !findQuote(text.slice(at.from + 1), quote) ? at : null;
  }

  // Puts a proposal in the place of its quote, as one edit of the editor's own. Null when the quoted text is not there to
  // replace; else a function that takes the change back, and answers false once something else has changed since.
  replace(id, quote, proposal) {
    const view = this.#view, span = view && this.#passageOf(id, quote);
    if (!span) return null;
    const { from, to } = span, old = view.state.sliceDoc(from, to), insert = view.state.toText(proposal);
    view.dispatch({ changes: { from, to, insert }, effects: dropItem.of(id), userEvent: "input.proposal" });
    const made = view.state.doc;
    return () => {
      if (this.#view !== view || view.state.doc !== made) return false;
      view.dispatch({ changes: { from, to: from + insert.length, insert: old }, userEvent: "input.proposal" });
      this.#sync();
      return true;
    };
  }
}

// ---- the rendered view ----
// How a piece of the source reads once it is drawn: without its asterisks, link addresses and list markers.
function asDrawn(quote) {
  const page = document.implementation.createHTMLDocument("");      // nothing in it loads
  page.body.innerHTML = window.vesselMarkdown.sanitize(window.marked.parse(quote, { gfm: true }));
  return page.body.textContent.trim();
}

// A proposal whose passage cannot be told in the drawn text is said at the end of its block, so that it is never unseen.
function sayAt(block, { id, proposal }) {
  const words = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, (n) => (n.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT));
  while (words.nextNode());
  const text = proposal ? `Proposed here: ${proposal}` : "Proposed here: a deletion";
  const said = Object.assign(document.createElement("ins"), { className: "next-proposal", textContent: text });
  said.dataset.comment = id;
  if (words.currentNode === block) block.append(said); else words.currentNode.after(said);
}

// The quoted text of each comment, marked where it first reads that way; a match across elements is marked piece by piece.
// A proposal's is struck out, with its new words after it, as they are written: not drawn as markdown, and never as markup.
export function markRendered(article, comments) {
  for (const added of article.querySelectorAll("ins.next-proposal")) added.remove();
  for (const el of article.querySelectorAll("del.next-struck, mark.next-comment-mark")) el.replaceWith(...el.childNodes);
  article.normalize();
  for (const { id, kind, quote, line, proposal } of comments) {
    if (!quote) continue;
    // a note drawn among them (preview-notes.js) is not the document's words, and nor are another proposal's
    const own = (n) => (n.parentElement.closest(".next-note, .note-box, .note-gap, ins.next-proposal") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, own), nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    // a proposal is looked for from its line's block, so that of two copies the one it would change is struck
    const block = proposal !== undefined && line && [...article.children].find((el) => Number(el.dataset.to) >= line);
    const before = block ? nodes.slice(0, Math.max(0, nodes.findIndex((n) => block.contains(n)))) : [];
    const text = nodes.map((n) => n.data).join(""), blockAt = before.reduce((sum, n) => sum + n.length, 0);
    const span = findQuote(text, quote, blockAt) ?? findQuote(text, asDrawn(quote), blockAt);
    if (!span) {
      if (block) sayAt(block, { id, proposal });
      continue;
    }
    let start = 0, last = null;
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
      if (proposal === undefined) mark.append(node);
      else {
        const struck = Object.assign(document.createElement("del"), { className: `next-struck${proposal ? "" : " gone"}` });
        struck.append(node);
        mark.append(struck);
      }
      last = mark;
    }
    if (proposal && last) {      // beside the mark, not in it, so that the strike does not reach the new words
      const added = Object.assign(document.createElement("ins"), { className: "next-proposal", textContent: proposal });
      added.dataset.comment = id;
      last.after(added);
    }
  }
}
