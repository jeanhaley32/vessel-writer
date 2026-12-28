// Reading the open document instead of writing it: the rendered view (Preview), and its earlier versions, each shown as
// it was and restorable. The editor stays as it is underneath; this only covers it.
import { codeBlock, codeLanguage } from "../code.js?v=cf1";
import { drawMarks } from "../bujo.js?v=cf1";
import { drawLinks } from "../doclinks.js?v=cf1";
import { api } from "./api.js?v=n2";
import { drawFigures } from "./figures.js?v=n2";
import { Tables } from "./tables.js?v=n1";

const RENDER_AFTER_MS = 300;
const when = (at) => new Date(at * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export class Reading {
  #article; #bar; #documents; #notice; #onChange; #tables;
  #timer = null; #asked = 0;
  preview = false;      // the rendered view is wanted
  version = null;       // the earlier version on show: { hash, at, content }

  // `article` shows what is read and `bar` names an earlier version; `onChange()` is told when what is on show changes.
  constructor({ article, bar, documents, notice, onChange }) {
    this.#article = article; this.#bar = bar; this.#documents = documents; this.#notice = notice; this.#onChange = onChange;
    this.#tables = new Tables(article);
    bar.querySelector(".back").onclick = () => this.back();
    bar.querySelector(".restore").onclick = () => this.restore();
  }

  get covering() { return this.preview || !!this.version; }

  setPreview(on) {
    const was = this.preview;
    this.preview = on && !!this.#documents.active;
    this.#draw();
    if (was && !this.preview && !this.version) this.#documents.active?.focus();      // back to writing: the caret is where it was
  }

  // The document's text changed, here or elsewhere.
  changed() {
    if (!this.preview || this.version) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#draw(), RENDER_AFTER_MS);
  }

  // Another document is open, or none: an earlier version of the last one is not shown over it.
  opened() {
    this.version = null;
    this.#asked++;
    if (!this.#documents.active) this.preview = false;
    this.#draw();
  }

  #draw() {
    clearTimeout(this.#timer);
    const session = this.#documents.active, article = this.#article;
    // A redraw would take the table from under a column being dragged. It can wait: the width is kept as it moves.
    if (this.preview && !this.version && this.#tables.dragging && article.dataset.path === session?.path) {
      this.#timer = setTimeout(() => this.#draw(), RENDER_AFTER_MS);
      return;
    }
    this.#tables.leave();
    article.hidden = !this.covering;
    this.#bar.hidden = !this.version;
    article.classList.toggle("raw", !!this.version);
    if (this.version) {
      article.textContent = this.version.content;
      this.#bar.querySelector("span").textContent = `The version from ${when(this.version.at)}. Read-only.`;
    } else if (this.preview && session) this.#render(session.path, session.content);
    else article.replaceChildren();
    this.#onChange();
  }

  #render(path, text) {
    const article = this.#article, top = article.scrollTop, code = codeLanguage(path, text);
    article.dataset.path = path;
    if (code) article.replaceChildren(codeBlock(text, code));
    else {
      article.innerHTML = window.vesselMarkdown.sanitize(window.marked.parse(text, { gfm: true }));      // others write these documents too
      drawMarks(article, path);
      drawLinks(article);
      this.#tables.draw(path);
      drawFigures(article);
    }
    article.scrollTop = top;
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

  back() {
    this.version = null;
    this.#draw();
    if (!this.covering) this.#documents.active?.focus();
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
      Object.assign(document.createElement("small"), { textContent: i === 0 ? "current" : shown?.hash === version.hash ? "on show" : `${version.words ?? "?"} words` }));
    row.disabled = i === 0 && !shown;
    row.onclick = () => pick(i === 0 ? null : version);
    return row;
  });
}
