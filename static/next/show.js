// The assistant pointing (backend/extensions/show.py): a document opened, its section or passages left bright while the
// rest of the text is dimmed, the passages numbered. Only while the focus is in the chat, which keeps it. Drawn only,
// never written into the text. Every page that hears a show tells the server what it did: shown, or not and why, by a
// name the server has words for.
import { Decoration, EditorView, StateEffect, StateField } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { api } from "./api.js?v=n2";

const PAGE = Math.random().toString(36).slice(2);      // this page, among those that answer
const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
const answer = (id, said) => { api("POST", "api/show/answer", { id, page: PAGE, ...said }).catch(() => {}); };      // one that is lost is "no answer"

// What has the focus, where that is not the chat: null in the chat.
function focusedIn() {
  const at = document.activeElement;
  if (!at || at === document.body) return "nowhere";
  if (at.closest(".chat")) return null;
  const parts = { '[data-slot$="-content"], dialog': "dialog", "#figure-view": "figure", "#editor, #preview": "document", ".comments": "comments",
    ".tickets": "tickets", ".figures": "figures", ".terminal": "terminal", ".docs": "list", ".top, .status, .page-bar, .tabbar": "toolbar", main: "document" };
  return Object.entries(parts).find(([selector]) => at.closest(selector))?.[1] ?? "elsewhere";
}

// A window that is one part alone has no document: it answers, so that what is in use can be told.
export function answerAsPart(stream) {
  stream.addEventListener("stream", ({ detail }) => { if (detail.type === "show") answer(detail.id, detail.clear ? { shown: true } : { shown: false, reason: "part" }); });
}

const setShown = StateEffect.define();
const NONE = { passages: [], sections: [] };      // { from, to, n, note } and { from, to }, as places in the text

const moved = (list, changes) => list.map((s) => ({ ...s, from: changes.mapPos(s.from, 1), to: changes.mapPos(s.to, -1) })).filter((s) => s.to > s.from);

function decorate({ passages, sections }, doc) {
  const ranges = [], lines = new Set();
  for (const { from, to } of [...passages, ...sections]) {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.add(n);
  }
  for (const n of lines) ranges.push(Decoration.line({ class: "cm-shown-line" }).range(doc.line(n).from));
  for (const { from, to, n, note } of passages) {
    if (!n) continue;
    ranges.push(Decoration.mark({ class: "cm-shown", attributes: note ? { title: note } : {} }).range(from, to));
    ranges.push(Decoration.mark({ class: "cm-shown-first", attributes: { "data-shown": String(n) } }).range(from, from + (doc.sliceString(from, from + 2).codePointAt(0) > 0xffff ? 2 : 1)));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define({
  create: () => ({ ...NONE, decorations: Decoration.none }),
  update(value, tr) {
    let { passages, sections } = value;
    if (tr.docChanged) { passages = moved(passages, tr.changes); sections = moved(sections, tr.changes); }
    for (const e of tr.effects) if (e.is(setShown)) ({ passages, sections } = e.value);
    if (!tr.docChanged && passages === value.passages && sections === value.sections) return value;
    return { passages, sections, decorations: decorate({ passages, sections }, tr.state.doc) };
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.decorations),
    EditorView.editorAttributes.from(f, (v) => ({ class: v.passages.length || v.sections.length ? "cm-showing" : "" }))],
});

export const showExtension = () => field;

// Where `place` ({ line, col, quote }) is now: the occurrence of its words nearest to where the server saw them.
function locate(doc, { line, col, quote }) {
  const text = doc.toString(), near = doc.line(Math.min(line, doc.lines)).from + col;
  let best = -1;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  return best < 0 ? null : { from: best, to: best + quote.length };
}

// ---- the rendered view ----
const bare = (text) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[ \t]*(#{1,6}|[-+*>]|\d+\.)[ \t]+/gm, "").replace(/[*_`~|]/g, "").replace(/\s+/g, "");

// The words of `quote` marked in `blocks`, white space and markdown's own signs apart. Where they cannot be told, the
// blocks are left bright without a mark.
function markIn(blocks, quote, n) {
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
  if (at < 0) return;
  const spans = new Map();      // node → [first, past the last]
  for (const [node, i] of chars.slice(at, at + needle.length)) spans.set(node, [spans.get(node)?.[0] ?? i, i + 1]);
  let first = true;
  for (let [node, [from, to]] of spans) {
    if (from) node = node.splitText(from);
    if (to - from < node.length) node.splitText(to - from);
    const mark = Object.assign(document.createElement("mark"), { className: "next-shown" });
    if (first) mark.dataset.shown = n;
    first = false;
    node.replaceWith(mark);
    mark.append(node);
  }
}

export class Show {
  #documents; #reading; #preview; #morning; #small; #asked = 0; #here = null;      // the path what is lit belongs to

  constructor({ stream, documents, reading, preview, morning, small }) {
    this.#documents = documents; this.#reading = reading; this.#preview = preview; this.#morning = morning; this.#small = small;
    stream.addEventListener("stream", ({ detail }) => { if (detail.type === "show") this.#receive(detail); });
    // Escape brings the rest back, when nothing nearer took the key
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.defaultPrevented && this.#lit && !document.querySelector('[data-slot$="-content"][data-open]')) this.clear();
    });
    window.addEventListener("popstate", (e) => { if (e.state?.vwnShow) documents.open(e.state.vwnShow); });
  }

  get #lit() {
    const value = this.#documents.active?.view.state.field(field, false);
    return !!value && !!(value.passages.length || value.sections.length);
  }

  get #inChat() { return document.hasFocus() && !focusedIn(); }

  // Why this page is not to act on a show, or null.
  #why(show) {
    const documents = this.#documents;
    if (!document.hasFocus()) return "away";
    if (this.#morning()?.shown) return "morning";
    const at = focusedIn();
    if (at) return at;
    if (this.#small()?.covered) return "covered";
    if (documents.opening) return "opening";
    if (documents.path !== show.path) return this.#reading.writing ? "writing" : null;
    return this.#reading.version ? "version" : null;
  }

  clear() {
    this.#documents.active?.view.dispatch({ effects: setShown.of(NONE) });
    this.rendered();
  }

  async #receive(show) {
    const asked = ++this.#asked, documents = this.#documents, reading = this.#reading;
    const not = (reason) => answer(show.id, { shown: false, reason });
    if (show.clear) { this.clear(); answer(show.id, { shown: true }); return; }
    const why = this.#why(show);
    if (why) { not(why); return; }
    const before = documents.path, preview = reading.preview;
    if (before !== show.path) {
      const url = location.search;
      answer(show.id, { opening: true });
      const failed = await documents.open(show.path, { quietly: true, unless: () => asked !== this.#asked || !this.#inChat });
      if (documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : failed || "left"); return; }
      if (before) {
        reading.setPreview(preview, false);      // the view they were in
        history.replaceState({ vwnShow: before }, "", url);      // Back goes where they were
        history.pushState(null, "", "?doc=" + encodeURIComponent(show.path));
      }
    }
    // what was just written may not have arrived yet
    const wanted = [...show.passages, ...(show.target ? [show.target] : [])];
    for (let i = 0; i < 20 && wanted.some((p) => !locate(documents.active.view.state.doc, p)); i++) await new Promise((ok) => setTimeout(ok, 100));
    if (asked !== this.#asked || documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : "opening"); return; }
    this.#light(show);
    await frame();      // "shown" is said of what is on the screen
    if (asked !== this.#asked || documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : "opening"); return; }
    answer(show.id, this.#report(show));
  }

  // What came of lighting it: { shown, reason?, view, lit, missed }.
  #report(show) {
    const { view } = this.#documents.active, preview = this.#reading.preview, box = preview ? this.#preview : view.scrollDOM;
    const located = view.state.field(field).passages.map((p) => p.n);
    const lit = preview ? [...box.querySelectorAll("mark[data-shown]")].map((el) => Number(el.dataset.shown)) : located;
    const missed = show.passages.filter((p) => !lit.includes(p.n)).map(({ n }) => ({ n, why: located.includes(n) ? "unmarked" : "missing" }));
    const said = { view: preview ? "preview" : "editor", lit, missed };
    const inSight = (el) => {
      const at = el.getBoundingClientRect(), within = box.getBoundingClientRect();
      return at.height > 0 && at.bottom > Math.max(0, within.top) && at.top < Math.min(innerHeight, within.bottom);
    };
    if (!box.clientHeight) return { ...said, shown: false, reason: "sight" };      // a figure whose source is not on show
    if (!(show.passages.length || show.heading || show.target)) return { ...said, shown: true };
    const found = box.querySelector(preview ? "mark.next-shown" : ".cm-shown") ?? box.querySelector(preview ? ".next-shown-block" : ".cm-shown-line");
    if (!found) return { ...said, shown: false, reason: this.#lit ? "sight" : "missing" };
    return inSight(found) ? { ...said, shown: true } : { ...said, shown: false, reason: "sight" };
  }

  #light(show) {
    const { view } = this.#documents.active, { doc } = view.state;
    const passages = show.passages.map((p) => { const at = locate(doc, p); return at && { ...at, n: p.n, note: p.note }; }).filter(Boolean);
    const sections = [];
    if (show.heading && !show.passages.length) sections.push({ from: doc.line(Math.min(show.heading.line, doc.lines)).from, to: doc.line(Math.min(show.heading.to, doc.lines)).to });
    const target = show.target && locate(doc, show.target);
    if (target && !show.passages.length && !show.heading) sections.push(target);
    const at = show.heading ? doc.line(Math.min(show.heading.line, doc.lines)).from : (target ?? passages[0])?.from;
    view.dispatch({ effects: [setShown.of({ passages, sections }), ...(at === undefined ? [] : [EditorView.scrollIntoView(at, { y: "start", yMargin: view.scrollDOM.clientHeight / 5 })])] });
    this.#here = show.path;
    this.#reading.freshen();      // the rendered view may not have been drawn from what was just written
    this.rendered();
    if (at === undefined || !this.#reading.preview) return;
    const line = doc.lineAt(at).number, article = this.#preview;
    const block = (!show.heading && article.querySelector("mark.next-shown")) || [...article.children].find((el) => Number(el.dataset.to) >= line);
    if (block) article.scrollTop += block.getBoundingClientRect().top - article.getBoundingClientRect().top - article.clientHeight / 5;
  }

  // The rendered view was drawn again, or what is lit changed.
  rendered() {
    const article = this.#preview, session = this.#documents.active;
    for (const mark of article.querySelectorAll("mark.next-shown")) mark.replaceWith(...mark.childNodes);
    for (const el of article.querySelectorAll(".next-shown-block")) el.classList.remove("next-shown-block");
    article.normalize();
    const lit = this.#reading.preview && !this.#reading.version && session?.path === this.#here && this.#lit;
    article.classList.toggle("next-showing", !!lit);
    if (!lit) return;
    const { doc } = session.view.state, { passages, sections } = session.view.state.field(field);
    const over = ({ from, to }) => {
      const first = doc.lineAt(from).number, last = doc.lineAt(to).number;
      return [...article.children].filter((el) => Number(el.dataset.to) >= first && Number(el.dataset.from) <= last);
    };
    for (const span of [...sections, ...passages]) for (const el of over(span)) el.classList.add("next-shown-block");
    // a view whose blocks cannot be matched to their lines is not dimmed
    if (!article.querySelector(".next-shown-block")) article.classList.remove("next-showing");
    for (const p of passages) { const blocks = over(p); markIn(blocks.length ? blocks : [article], doc.sliceString(p.from, p.to), p.n); }
  }
}
