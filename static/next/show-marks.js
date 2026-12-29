// What the assistant is pointing at, as it is drawn (show.js says what and when): in the editor the lines that stay
// bright while the rest dims, the passages marked, numbered and with their notes, and the same in the rendered view. It
// follows its text through anybody's edits, a rewrite of it too, and goes when the text does. None of it is in the text.
import { Decoration, EditorView, StateEffect, StateField, WidgetType } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";

// ---- following ----
const TOKENS = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu, WORD = /^[\p{L}\p{N}_]/u;
const CELLS = 4e6;      // a rewrite larger than this many pairs of words is not compared word by word
const SAME = 4;         // fewer characters than this, alone among changes ("the", a full stop), are not the same words

const tokens = (text) => Array.from(text.matchAll(TOKENS), (m) => ({ word: m[0], from: m.index, to: m.index + m[0].length }));

// For each word of `a` that is still in `b`, its index there: the longest run of words they have in common, in order.
function kept(a, b) {
  const match = new Array(a.length), most = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < most && a[head].word === b[head].word) { match[head] = head; head++; }
  while (tail < most - head && a[a.length - 1 - tail].word === b[b.length - 1 - tail].word) { match[a.length - 1 - tail] = b.length - 1 - tail; tail++; }
  const m = a.length - head - tail, n = b.length - head - tail;
  if (!m || !n || m * n > CELLS) return match;
  const best = new Uint32Array((m + 1) * (n + 1)), at = (i, j) => i * (n + 1) + j, same = (i, j) => a[head + i].word === b[head + j].word;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) best[at(i, j)] = same(i, j) ? best[at(i + 1, j + 1)] + 1 : Math.max(best[at(i + 1, j)], best[at(i, j + 1)]);
  }
  const found = [];
  for (let i = 0, j = 0; i < m && j < n;) {
    if (same(i, j)) found.push([head + i++, head + j++]);
    else if (best[at(i + 1, j)] >= best[at(i, j + 1)]) i++;
    else j++;
  }
  for (let start = 0, end = 1; start < found.length; start = end++) {
    while (end < found.length && found[end][0] === found[end - 1][0] + 1 && found[end][1] === found[end - 1][1] + 1) end++;
    const run = found.slice(start, end);
    if (run.reduce((sum, [i]) => sum + a[i].word.length, 0) >= SAME) for (const [i, j] of run) match[i] = j;
  }
  return match;
}

// Where the words from `x` to `y` of `before` are in `after`, which was made of it: what took the place of some of them,
// or of all, counts as them. Null when nothing did. `open`: the end is new words.
function rewritten(before, after, x, y) {
  const a = tokens(before), b = tokens(after), match = kept(a, b);
  const first = a.findIndex((t) => t.to > x), last = a.findLastIndex((t) => t.from < y);
  if (first < 0 || last < first) return null;
  const known = (j) => j !== undefined;
  const from = known(match[first]) ? b[match[first]].from + Math.max(0, x - a[first].from) : b[(match.slice(0, first).findLast(known) ?? -1) + 1]?.from;
  const to = known(match[last]) ? b[match[last]].to - Math.max(0, a[last].to - y) : b[(match.slice(last + 1).find(known) ?? b.length) - 1]?.to;
  return from < to ? { from, to, open: !known(match[last]) } : null;
}

// Where `span` is after a transaction; null when its text is gone. `inclusive`: what is added at its end is part of it.
function follow(span, tr, inclusive) {
  const { changes } = tr, old = tr.startState.doc, doc = tr.state.doc, typed = tr.isUserEvent("input");
  const { from, to } = span;
  let low = from, high = to, touched = false, over = false, past = false;      // over and past: a change reaches its start, its end
  changes.iterChangedRanges((a, b) => {
    if (a >= to || b <= from) return;
    touched = true; over ||= a <= from; past ||= b >= to;
    low = Math.min(low, a); high = Math.max(high, b);
  });
  let next;
  if (!touched) {
    next = { ...span, from: changes.mapPos(from, 1), to: changes.mapPos(to, inclusive ? 1 : -1) };
    // typed on, by someone who is retyping it
    if (span.open && typed) changes.iterChanges((a, b, _, end) => { if (a === to && b === to) next.to = end; });
  } else {
    const word = (i) => i >= 0 && i < old.length && WORD.test(old.sliceString(i, i + 2));
    while (word(low - 1) && word(low)) low--;
    while (word(high - 1) && word(high)) high++;
    // what is put right beside a passage that was not changed up to there is no part of it
    const start = changes.mapPos(low, over ? -1 : 1), end = changes.mapPos(high, past || inclusive ? 1 : -1);
    const now = rewritten(old.sliceString(low, high), doc.sliceString(start, end), from - low, to - low);
    if (!now) return null;
    next = { ...span, from: start + now.from, to: start + now.to, open: now.open && typed };
  }
  if (next.open && tr.selection && tr.state.selection.main.head !== next.to) next.open = false;
  return next.to > next.from ? next : null;
}

// ---- in the editor ----
const setLights = StateEffect.define();
// { from, to, n, label, note } and { from, to }, as places in the text. `n` is the passage's number as it was asked for,
// `label` the number drawn: 0 for one alone, which needs none.
export const NONE = { passages: [], sections: [] };

// A number, a note or both, hung over the start of a passage. It takes no room and holds no text of the page's.
function tag(label, note) {
  const anchor = document.createElement("span"), el = document.createElement("span");
  anchor.className = "show-anchor";
  anchor.contentEditable = "false";
  el.className = "show-tag";
  if (label) el.dataset.n = label;
  if (note) el.dataset.note = note;
  anchor.append(el);
  return anchor;
}

class Tag extends WidgetType {
  constructor(label, note) { super(); this.label = label; this.note = note; }
  eq(other) { return other.label === this.label && other.note === this.note; }
  toDOM() { return tag(this.label, this.note); }
}

function decorate({ passages, sections }, doc) {
  const ranges = [], lines = new Set();
  for (const { from, to } of [...passages, ...sections]) {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.add(n);
  }
  for (const n of lines) ranges.push(Decoration.line({ class: "cm-shown-line" }).range(doc.line(n).from));
  for (const { from, to, label, note } of passages) {
    ranges.push(Decoration.mark({ class: "cm-shown", attributes: note ? { title: note } : {} }).range(from, to));
    if (label || note) ranges.push(Decoration.widget({ widget: new Tag(label, note), side: -1 }).range(from));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define({
  create: () => ({ ...NONE, decorations: Decoration.none }),
  update(value, tr) {
    let { passages, sections } = value;
    if (tr.docChanged || (tr.selection && passages.concat(sections).some((s) => s.open))) {
      const followed = (list, inclusive) => (list.length ? list.map((s) => follow(s, tr, inclusive)).filter(Boolean) : list);
      passages = followed(passages, false);
      sections = followed(sections, true);
    }
    for (const e of tr.effects) if (e.is(setLights)) ({ passages, sections } = e.value);
    if (!tr.docChanged && passages === value.passages && sections === value.sections) return value;
    return { passages, sections, decorations: decorate({ passages, sections }, tr.state.doc) };
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.decorations),
    EditorView.editorAttributes.from(f, (v) => ({ class: v.passages.length || v.sections.length ? "cm-showing" : "" }))],
});

export const showExtension = () => field;
export const lightsOf = (state) => state.field(field, false) ?? NONE;
export const lit = ({ passages, sections }) => !!(passages.length || sections.length);
export const lights = (value) => setLights.of(value);

// Cuts the notes off where there is no more room: at `right`, or at the next one along. Too little leaves the number.
export function fit(root, right) {
  const found = [...root.querySelectorAll(".show-tag")];
  for (const el of found) { el.style.maxWidth = ""; el.classList.remove("tight"); }
  const boxes = found.map((el) => el.getBoundingClientRect());
  found.forEach((el, i) => {
    const box = boxes[i], along = boxes.filter((b) => b.left > box.left && Math.abs(b.top - box.top) < box.height).map((b) => b.left - 4);
    const room = Math.min(right - 6, ...along) - box.left;
    if (box.width > room) el.style.maxWidth = Math.max(room, 14) + "px";
    el.classList.toggle("tight", room < 56);
  });
}

// ---- the rendered view ----
const bare = (text) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[ \t]*(#{1,6}|[-+*>]|\d+\.)[ \t]+/gm, "").replace(/[*_`~|]/g, "").replace(/\s+/g, "");
const APART = "p, li, ul, ol, table, tbody, thead, tr, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6, div";

function marked(contents) {
  const mark = Object.assign(document.createElement("mark"), { className: "next-shown" });
  mark.append(contents);
  return mark;
}

// One mark from (first, from) to (last, to), around the bold or the link in between; false where that cannot be one.
function markWhole([first, from], [last, to]) {
  const range = document.createRange();
  range.setStart(first, from);
  range.setEnd(last, to);
  const common = range.commonAncestorContainer;
  while (range.startContainer !== common && range.startOffset === 0) range.setStartBefore(range.startContainer);
  const length = (node) => (node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length);
  while (range.endContainer !== common && range.endOffset === length(range.endContainer)) range.setEndAfter(range.endContainer);
  // both ends in one element: what is between them goes into the mark whole, and the text at the ends is cut
  const holds = (node) => (node.nodeType === Node.TEXT_NODE ? node.parentNode : node);
  if (holds(range.startContainer) !== holds(range.endContainer) || range.cloneContents().querySelector(APART)) return false;
  const mark = marked(range.extractContents());
  range.insertNode(mark);
  return mark;
}

// The words of `quote` marked in `blocks`, white space and markdown's own signs apart. Where they cannot be told, the
// blocks are left bright without a mark.
function markIn(blocks, quote) {
  const chars = [];      // [node, offset] of each letter that is compared
  let text = "";
  for (const block of blocks) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, (node) => (node.parentElement.closest("svg, .next-note, .note-box") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    while (walker.nextNode()) {
      const node = walker.currentNode;
      for (let i = 0; i < node.length; i++) if (!/[\s*_`~|]/.test(node.data[i])) { text += node.data[i]; chars.push([node, i]); }
    }
  }
  const needle = bare(quote), at = needle ? text.indexOf(needle) : -1;
  if (at < 0) return null;
  const found = chars.slice(at, at + needle.length), [end, offset] = found.at(-1);
  const whole = markWhole(found[0], [end, offset + 1]);
  if (whole) return whole;
  const spans = new Map();      // node → [first, past the last]
  for (const [node, i] of found) spans.set(node, [spans.get(node)?.[0] ?? i, i + 1]);
  let first = null;
  for (let [node, [from, to]] of spans) {
    if (from) node = node.splitText(from);
    if (to - from < node.length) node.splitText(to - from);
    const mark = marked(node.cloneNode());
    node.replaceWith(mark);
    first ??= mark;
  }
  return first;
}

export function undraw(article) {
  for (const el of article.querySelectorAll(".show-anchor")) el.remove();
  for (const mark of article.querySelectorAll("mark.next-shown")) mark.replaceWith(...mark.childNodes);
  for (const el of article.querySelectorAll(".next-shown-block")) el.classList.remove("next-shown-block");
  article.classList.remove("next-showing");
  article.normalize();
}

// The same lights on the rendered view of `doc`, whose blocks carry the lines they were drawn from.
export function draw(article, doc, { passages, sections }) {
  const over = ({ from, to }) => {
    const first = doc.lineAt(from).number, last = doc.lineAt(to).number;
    return [...article.children].filter((el) => Number(el.dataset.to) >= first && Number(el.dataset.from) <= last);
  };
  for (const span of [...sections, ...passages]) for (const el of over(span)) el.classList.add("next-shown-block");
  // a view whose blocks cannot be matched to their lines is not dimmed
  article.classList.toggle("next-showing", !!article.querySelector(".next-shown-block"));
  for (const { from, to, n, label, note } of passages) {
    const blocks = over({ from, to }), mark = markIn(blocks.length ? blocks : [article], doc.sliceString(from, to));
    if (mark) mark.dataset.shown = n;
    if (mark && note) mark.title = note;
    if (!label && !note) continue;
    if (mark) mark.before(tag(label, note));
    else blocks[0]?.prepend(tag(label, note));      // the words could not be marked: it goes to their block
  }
}
