// A figure open as a document. Its picture has the room, and is where it is worked on; its source is shown beside it, or
// under it where that is too narrow (figure.css), when it is asked for. The picture follows the source, whoever changes it.
//
//   sourceShown, showSource(on, { line, column })   whether the source is there, for the figure on show, as long as this page is
//                      open; shown, it has the caret, at that place of it if one is given. "layout" event: it was, or was not
//   wantSource(path)   that figure's source is shown when it is opened
//   fullScreen(from)   the picture to read and zoom, over the whole page; `from` has the focus again after it
//
// For what is built over the picture (a graphical editor):
//   tools              an empty element beside the picture, under it where that is narrow (`narrow`), for a toolbar
//   says               an empty element over the foot of the picture, for a line about it
//   source             the source as it now is, "" when no figure is on show
//   replace(from, to, text, { soon })  puts `text` in place of that range of `source`, as one edit to undo; false when it
//                      cannot. It is drawn when nothing has been done for a while, the editor showing it until then, or `soon`.
//                      Ctrl Z and Ctrl Y on the picture undo and redo in the source
//   busy               set while something on the picture is being dragged: no new picture comes in until it no longer is
//   "change" event     the source has changed, whoever did it
//   stage              the element the picture is drawn in
//   "source" event     another figure is on show, or none, or the source on show is about to be drawn
//   "drawn" event      { source, figure, svg } for each new picture, a new theme's too: what it was drawn from, the
//                      .typst-figure element, and the <svg> in its shadow root. `drawn` holds the last of them.
import { historyKeymap } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { Picture } from "./figure-draw.js?v=n4J";
import { change } from "./notes.js?v=n2";

const REDRAW_AFTER_MS = 600, EDITED_AFTER_MS = 1200, WIDE_PX = 760, NARROW_PX = 600;

export class FigureView extends EventTarget {
  #work; #root; #failure; #picture; #sourced = new Set();
  #session = null; #path = null; #timer = null;
  #asked = null; #failed = false; #busy = false;
  drawn = null;

  // `work` holds the editor and `root`, the view of the picture beside it (next.html's #work and #figure-view).
  constructor(work, root) {
    super();
    this.#work = work; this.#root = root;
    this.#failure = root.querySelector(".figure-failure");
    this.tools = root.querySelector(".figure-tools");
    this.stage = root.querySelector(".figure-stage");
    this.says = root.querySelector(".figure-says");
    this.#picture = new Picture(this.stage, {
      viewer: true,
      parts: true,
      // not in the middle of a drag, and not one that is behind the source: the next one is on its way
      wanted: (source) => { const wanted = !this.#busy && source === this.source; if (!wanted) { this.#asked = null; if (!this.#busy) this.#later(EDITED_AFTER_MS); } return wanted; },
      onDrawn: (figure, source) => {
        if (source === this.#asked) this.#say("", source);
        const svg = figure.querySelector(".typst-figure-view")?.shadowRoot?.querySelector("svg");
        this.drawn = { source, figure, svg };
        this.dispatchEvent(new CustomEvent("drawn", { detail: this.drawn }));
      },
      onFailed: (message, source) => this.#say(message, source),
    });
    root.addEventListener("keydown", (e) => this.#history(e));
    new ResizeObserver(() => { if (work.clientWidth) work.classList.toggle("wide", work.clientWidth >= WIDE_PX); }).observe(work);
    new ResizeObserver(() => { if (root.clientWidth) root.classList.toggle("narrow", root.clientWidth < NARROW_PX); }).observe(root);
  }

  get narrow() { return this.#root.classList.contains("narrow"); }
  get sourceShown() { return !!this.#session && this.#sourced.has(this.#session.path); }
  wantSource(path) { this.#sourced.add(path); }
  showSource(on, { line = 0, column = 1 } = {}) {
    if (!this.#session) return;
    const { path, view } = this.#session, was = this.sourceShown;
    if (on) this.#sourced.add(path); else this.#sourced.delete(path);
    if (was !== on) { this.#work.classList.toggle("sourced", on); this.dispatchEvent(new Event("layout")); }
    if (!on) {      // the caret is the editor's own to keep; what the page has selected would go on being selected, unseen
      if (view.hasFocus) view.contentDOM.blur();
      getSelection().removeAllRanges();
      return;
    }
    if (line) {
      const at = view.state.doc.line(Math.min(line, view.state.doc.lines));
      view.dispatch({ selection: { anchor: Math.min(at.from + column - 1, at.to) }, scrollIntoView: true });
    }
    view.focus();
  }

  fullScreen(from) {
    const svg = this.drawn?.svg?.cloneNode(true);
    if (!svg) return;
    svg.removeAttribute("style");      // where the editor had it
    window.vesselDiagrams.openViewer({ svg, sheet: new CSSStyleSheet() }, from);
  }

  // The session of the figure on show, or null for none.
  show(session) {
    this.#session = session;
    this.#root.hidden = !session;
    this.#work.classList.toggle("figure", !!session);
    this.#work.classList.toggle("sourced", this.sourceShown);
    if (session?.path !== this.#path) {
      clearTimeout(this.#timer);
      this.#path = session?.path ?? null;
      this.#asked = this.drawn = null;
      this.#picture.clear();
      this.#say("", "");
      if (session) this.#draw();
      else this.dispatchEvent(new Event("source"));
    } else if (session && this.source !== this.#asked) this.changed();
  }

  // The source changed, here or elsewhere.
  changed() {
    if (!this.#session) return;
    this.#later(REDRAW_AFTER_MS);
    this.dispatchEvent(new Event("change"));
  }
  #later(ms) {
    clearTimeout(this.#timer);
    if (!this.#busy) this.#timer = setTimeout(() => this.#draw(), ms);
  }
  set busy(on) {
    this.#busy = on;
    this.#later(EDITED_AFTER_MS);
  }

  get source() { return this.#session?.view.state.doc.toString() ?? ""; }

  // The same source draws otherwise now (a kit it names has changed).
  redraw() {
    this.#asked = null;
    this.changed();
  }

  replace(from, to, text, { soon = false } = {}) {
    const view = this.#session?.view;
    if (!view || view.dom.inert || !(from >= 0 && from <= to && to <= view.state.doc.length)) return false;
    change(view, { changes: { from, to, insert: text } });
    this.#later(soon ? 0 : EDITED_AFTER_MS);
    return true;
  }

  // As the editor has them, for keys pressed on the picture
  #history(e) {
    const view = this.#session?.view, key = e.key.toLowerCase();
    if (!view || view.dom.inert || e.altKey || !(e.ctrlKey || e.metaKey) || (key !== "z" && key !== "y")) return;
    e.preventDefault();
    historyKeymap[key === "y" || e.shiftKey ? 1 : 0].run(view);
    this.#later(EDITED_AFTER_MS);
  }

  #draw() {
    const source = this.source;
    if (!this.#session || (source === this.#asked && !this.#failed)) return;
    this.#asked = source;
    this.#failed = false;
    this.#picture.draw(source);
    this.dispatchEvent(new Event("source"));
  }

  // Typst's message, under it the line it is about, and the way there.
  #say(message, source) {
    this.#failed = !!message;
    this.#failure.hidden = !message;
    const [, line, column] = /^line (\d+):(\d+)/m.exec(message) ?? [], text = line && source.split("\n")[line - 1];
    this.#failure.replaceChildren(...(message ? [Object.assign(document.createElement("p"), { textContent: message })] : []),
      ...(message && text ? [Object.assign(document.createElement("code"), { textContent: text })] : []),
      ...(message ? [Object.assign(document.createElement("button"), { type: "button", className: "tool boxed", textContent: "Edit source", onclick: () => this.showSource(true, { line: Number(line), column: Number(column) }) })] : []));
  }
}
