// Reading the open document instead of writing it: the rendered view (Preview), and its earlier versions, each shown as
// it was and restorable. The editor stays as it is underneath; this only covers it.
import { codeBlock, codeLanguage } from "../code.js?v=cf1F";
import { drawMarks } from "../bujo.js?v=cf1";
import { drawLinks } from "../doclinks.js?v=cf1";
import { api } from "./api.js?v=n2";
import { drawFigures } from "./figures.js?v=n4F";
import { isFigure } from "./figure-store.js?v=n1K";
import { PreviewNotes } from "./preview-notes.js?v=n10F";
import { placeIn } from "./rebase.js?v=n2";
import { mapBlocks, stamp } from "./source-map.js?v=n2";
import { Tables } from "./tables.js?v=n1";
import { isTaskMark, taskMark } from "./tasks.js?v=n1";

const RENDER_AFTER_MS = 300;
const NOTES_KEY = "vwn_notes";
const when = (at) => new Date(at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export class Reading {
  #last; #first = window.vesselConfig?.opens !== "edit"; #article; #bar; #documents; #notice; #onChange; #tables; #notes;
  #embeds; #figures;
  #timer = null; #asked = 0;
  #drawn = "";       // the text the rendered view was drawn from
  preview = false;      // the rendered view is wanted
  version = null;       // the earlier version on show: { hash, at, content }
  notes = localStorage.getItem(NOTES_KEY) === "1";      // the Notes switch
  actions = null;      // draws action nodes (action-nodes.js), where the page has them

  // `article` shows what is read and `bar` names an earlier version; `onChange()` is told when what is on show changes.
  // `embeds` draws the figures a document embeds. `figures` is what can be done with them (figure-actions.js), null where
  // that part is switched off.
  constructor({ article, bar, documents, notice, onChange, embeds, figures, action }) {
    this.#article = article; this.#bar = bar; this.#documents = documents; this.#notice = notice; this.#onChange = onChange;
    this.#embeds = embeds; this.#figures = figures;
    this.#tables = new Tables(article);
    this.#notes = new PreviewNotes(article, { documents, notice, redraw: () => this.#draw(), pick: { figure: figures && (() => figures.pick()), action } });
    bar.querySelector(".back").onclick = () => this.back();
    bar.querySelector(".restore").onclick = () => this.restore();
    article.addEventListener("click", (e) => { if (e.target.matches("input[data-task]") && !this.#tick(e.target)) e.preventDefault(); });
  }

  get covering() { return this.preview || !!this.version; }
  // Whether what is on show can have notes: the rendered view of a markdown document.
  get notable() {
    const session = this.#documents.active;
    return this.preview && !this.version && !!session && !codeLanguage(session.path, session.content);
  }

  setNotes(on) {
    if (on === this.notes) return;
    this.notes = on;
    localStorage.setItem(NOTES_KEY, on ? "1" : "0");
    this.#notes.drop();
    this.#draw();
  }

  get writing() { return this.preview && this.#notes.busy; }      // a note's box that a switch would take away

  setPreview(on, focus = true) {
    const was = this.preview;
    this.preview = on && !!this.#documents.active && !isFigure(this.#documents.active.path);
    this.#draw();
    if (focus && was && !this.preview && !this.version) this.#documents.active?.focus();      // back to writing: the caret is where it was
  }

  // The document's text changed, here or elsewhere.
  changed() {
    if (!this.preview || this.version || isFigure(this.#documents.active?.path)) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#draw(), RENDER_AFTER_MS);
  }

  // Draws now what a change would have drawn in a moment.
  freshen() {
    if (this.preview && !this.version && this.#drawn !== this.#documents.active?.content) this.#draw();
  }

  // Another document is open, or none: an earlier version of the last one is not shown over it.
  // `anew`: another document was asked for, not the same one opened again under the writer's hands. It starts in the rendered
  // view, except code, which has none, and an empty one, which is there to be written.
  opened(anew = false) {
    this.version = null;
    this.#asked++;
    const session = this.#documents.active, changed = session?.path !== this.#last;
    this.#last = session?.path;
    if (!session || isFigure(session.path)) this.preview = false;      // a figure is its picture (figure-view.js)
    else if (anew && changed && this.#first) this.preview = !!session.content.trim() && !codeLanguage(session.path, session.content);
    this.#draw();
  }

  #draw() {
    clearTimeout(this.#timer);
    const session = this.#documents.active, article = this.#article;
    // A redraw would take the table from under a column being dragged, or a box from under its typing. It can wait.
    if (this.preview && !this.version && (this.#tables.dragging || this.#notes.busy || this.actions?.busy) && article.dataset.path === session?.path) {
      this.#timer = setTimeout(() => this.#draw(), RENDER_AFTER_MS);
      return;
    }
    this.#tables.leave();
    article.hidden = !this.covering || (!this.version && isFigure(session?.path));      // figure-view.js has a figure's picture
    this.#bar.hidden = !this.version;
    article.classList.toggle("raw", !!this.version);
    if (this.version) {
      article.textContent = this.version.content;
      this.#bar.querySelector("span").textContent = `The version from ${when(this.version.at)}. Read-only.`;
    } else if (this.preview && session && !isFigure(session.path)) this.#render(session.path, session.content);
    else article.replaceChildren();
    this.#onChange();
  }

  #render(path, text) {
    const article = this.#article, top = article.scrollTop, code = codeLanguage(path, text);
    const at = article.contains(document.activeElement) && document.activeElement, held = at && at.dataset.task;      // a box ticked by keyboard
    article.dataset.path = path;
    this.#drawn = text;
    if (code) article.replaceChildren(codeBlock(text, code));
    else {
      // others write these documents too
      article.replaceChildren(...this.#embeds.prepare(window.vesselMarkdown.sanitize(window.marked.parse(text, { gfm: true }))));
      const source = text.replace(/\r\n?/g, "\n"), blocks = mapBlocks(article, source);      // before more is drawn
      // markdown's own boxes arrive disabled and now work; one written as HTML has no line to tick
      article.querySelectorAll('input[type="checkbox"]').forEach((box, n) => { box.dataset.task = n; box.disabled = !box.disabled; });
      drawMarks(article, path);
      drawLinks(article);
      this.#tables.draw(path);
      this.#embeds.draw(article);
      drawFigures(article, { save: this.#figures && ((source, nth) => this.#figures.saveBlock(source, nth)) });
      // where the lines cannot be told, nothing is added from here and no note is shown
      if (blocks && stamp(article, blocks)) this.#notes.draw(source, { notes: this.notes });
      this.actions?.draw(article, path, source);
    }
    article.scrollTop = top;
    if (held) article.querySelector(`input[data-task="${held}"]`)?.focus({ preventScroll: true });
    else if (at && at !== document.activeElement) (at.isConnected ? at : at.id && document.getElementById(at.id))?.focus?.({ preventScroll: true });      // a node's field or button
  }

  // Writes what a box now shows into its line, as an edit of the editor's own. False when that line cannot be told for sure.
  #tick(box) {
    const session = this.#documents.active;
    if (this.version || this.#documents.opening || !session || this.#article.dataset.path !== session.path) return false;
    const was = this.#drawn.replace(/\r\n?/g, "\n"), at = taskMark(was, Number(box.dataset.task));      // the editor's line ends
    if (at === null) return false;
    // Others may have typed since the view was drawn: the line is followed, and must still be the one that was shown.
    const now = session.view.state.doc.toString(), here = placeIn(was, now, at);
    const rest = (text, mark) => text.slice(text.lastIndexOf("\n", mark) + 1, mark) + text.slice(mark + 1).split("\n", 1)[0];
    if (!isTaskMark(now, here) || rest(now, here) !== rest(was, at)) return false;
    if ((now[here] !== " ") !== box.checked) session.view.dispatch({ changes: { from: here, to: here + 1, insert: box.checked ? "x" : " " }, userEvent: "input" });
    return true;
  }

  // ---- earlier versions ----
  // [{ hash, at, words }], newest first; the first is the document as it is.
  async versions() {
    const path = this.#documents.path;
    return path ? (await api("GET", "api/history?path=" + encodeURIComponent(path))).versions : [];
  }

  async show(version) {
    const path = this.#documents.path, asked = ++this.#asked;
    try {
      const { content } = await api("GET", `api/version?path=${encodeURIComponent(path)}&hash=${version.hash}`);
      if (asked !== this.#asked || path !== this.#documents.path) return;      // the page moved on meanwhile
      this.version = { ...version, content };
      this.#draw();
    } catch (e) { this.#notice("That version could not be read: " + e.message); }
  }

  back(focus = true) {
    this.version = null;
    this.#draw();
    if (focus && !this.covering) this.#documents.active?.focus();
  }

  // The server puts the old text in as an edit of the live document, so everyone who has it open sees it, and what is
  // there now becomes a version to go back to. What was typed here goes to the server first, for the same reason.
  async restore() {
    const session = this.#documents.active, version = this.version;
    if (!session || !version) return;
    if (!await session.settle()) { this.#notice("The document has changes that are not saved yet, so nothing was restored."); return; }
    try {
      await api("POST", `api/restore?path=${encodeURIComponent(session.path)}&hash=${version.hash}`);
      this.#notice(`Restored the version from ${when(version.at)}.`);
      this.back();
    } catch (e) { this.#notice("Not restored: " + e.message); }
  }
}

// The list in the History popover: one row a version, the newest marked as the current one.
export function versionRows(versions, shown, pick) {
  if (!versions.length) return [Object.assign(document.createElement("p"), { textContent: "No saved versions yet." })];
  return versions.map((version, i) => {
    const row = document.createElement("button");
    row.type = "button";
    row.append(Object.assign(document.createElement("span"), { textContent: when(version.at) }),
      Object.assign(document.createElement("small"), { textContent: (version.who ? `with ${version.who} · ` : "") + (i === 0 ? "current" : shown?.hash === version.hash ? "on show" : `${version.words ?? "?"} words`) }));
    row.disabled = i === 0 && !shown;
    row.onclick = () => pick(i === 0 ? null : version);
    return row;
  });
}
