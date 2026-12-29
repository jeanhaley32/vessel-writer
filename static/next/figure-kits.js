// The pieces of the open figure's kit, under its picture (figure-view.js, `tools`): a click adds one to the chart, "New
// piece" writes one into the kit, and the kit's text is a click away. Shown only for a figure that names a kit.
//
// For a drag editor to take over where a piece is put down:
//   palette.onPlace = (kind, x, y) => …    a piece was dropped at this point of the window. Return true when you have put
//                                          it there yourself; otherwise it is added as a click adds it
//   palette.onPick = (kind) => …           a piece was clicked. The same, for a place of your choosing
//   palette.onKit = (kit) => …             the figure's kit was read, or read again; null when it has none
//   palette.kit                            that kit, as GET api/typst/kit answers it
//   palette.nodeFor(kind)                  the box for that piece, as addAt of flow-editor.js and addNode of flow-model.js
//                                          take one: { label, keys: { kind } }
//   palette.add(kind)                      adds it with no arrow, as one edit to undo; false when it cannot
//   palette.refresh()                      the kits have changed: they are read and drawn again
import { api } from "./api.js?v=n2";
import { Picture } from "./figure-draw.js?v=n4J";
import { pieceForm } from "./figure-kit-form.js?v=n1K";
import { freshPieceId, withPiece } from "./figure-kit-text.js?v=n6T";
import { addNode, edit, quoted, readFlow } from "./flow-model.js?v=6T";

const NAMES_A_KIT = /\bkit\s*:\s*"([^"\\\n]*)"/;      // as the server finds it (typst_kits.py)
const DRAG_TYPE = "application/x-kit-piece";
const THUMB = "(34pt, 24pt)";

export const kitOf = (source) => NAMES_A_KIT.exec(source)?.[1] ?? null;
const said = (error) => { try { return JSON.parse(error.message).detail; } catch { return error.message; } };
const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};
// A piece on its own; one with its own drawing has its own size too.
const thumbSource = (kit, piece) =>
  `#flow(kit: ${quoted(kit)}, (("p", "", (kind: ${quoted(piece.id)}${piece.drawn ? "" : `, size: ${THUMB}`})),))`;

export class KitPalette {
  #view; #notice; #open; #saved; #newPiece;
  #el; #title; #edit; #new; #problem; #list;
  #name = null; #kit = null; #reading = 0;
  onPlace = null; onPick = null; onKit = null;

  // `view` is the FigureView, `dialog` the New piece form's, `open(path)` opens a document and `saved()` says a kit
  // document was written (and leads to refresh()).
  constructor({ view, dialog, notice, open, saved }) {
    this.#view = view; this.#notice = notice; this.#open = open; this.#saved = saved;
    this.#newPiece = pieceForm(dialog);
    this.#title = make("span", { className: "kit-name" });
    this.#edit = make("button", { type: "button", className: "tool boxed", onclick: () => this.#editKit() });
    this.#new = make("button", { type: "button", className: "tool boxed", textContent: "New piece", onclick: () => this.#addPiece() });
    this.#problem = make("p", { className: "kit-problem", role: "status" });
    this.#list = make("div", { className: "kit-pieces", role: "group", ariaLabel: "Pieces to add" });
    this.#el = make("div", { className: "kit-palette" }, this.#list, make("div", { className: "kit-head" }, this.#title, this.#edit, this.#new), this.#problem);
    view.addEventListener("source", () => this.#show(kitOf(view.source)));
    const stage = view.stage;
    stage.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault(); });
    stage.addEventListener("drop", (e) => this.#drop(e));
  }

  get kit() { return this.#kit; }

  nodeFor(kind) {
    const piece = this.#kit?.pieces.find((p) => p.id === kind);
    return { label: piece?.name ?? kind, keys: { kind } };
  }

  add(kind) {
    const source = this.#view.source, flow = readFlow(source);
    if (flow.reason) { this.#notice(`Cannot add it from here: ${flow.reason}.`); return false; }
    const change = edit(flow, addNode(flow, this.nodeFor(kind)));
    return this.#view.replace(change.from, change.to, change.insert);
  }

  refresh() {
    this.#name = null;
    this.#show(kitOf(this.#view.source));
  }

  async #show(name) {
    if (name === this.#name) return;
    this.#name = name;
    this.#take(null);
    const reading = ++this.#reading;
    if (name === null) { this.#el.remove(); return; }
    if (!this.#el.isConnected) this.#view.tools.prepend(this.#el);
    let kit = null, problem = "", broken = false;
    try { kit = await api("GET", "api/typst/kit?name=" + encodeURIComponent(name)); }
    catch (e) {
      problem = e.status === 404 ? `There is no kit called ${name}.` : `The kit ${name} cannot be read. ${said(e)}`;
      broken = e.status === 422;      // its text is there to be mended
    }
    if (reading !== this.#reading) return;      // another figure, or another kit, meanwhile
    this.#take(kit);
    this.#title.textContent = `${kit?.title ?? name} kit`;
    this.#edit.textContent = kit?.builtin ? "Copy to edit" : "Edit kit";
    this.#edit.title = kit?.builtin ? `Make ${kit.path}, a copy that is yours to change` : "Open the kit's text";
    this.#edit.hidden = !kit && !broken;
    this.#new.hidden = !kit;
    this.#problem.textContent = problem;
    this.#problem.hidden = !problem;
    this.#list.replaceChildren(...(kit?.pieces ?? []).map((piece) => this.#button(name, piece)));
  }

  #take(kit) {
    if (kit === this.#kit) return;
    this.#kit = kit;
    this.onKit?.(kit);
  }

  #button(kit, piece) {
    const thumb = make("span", { className: "kit-thumb", ariaHidden: "true" });
    const button = make("button", { type: "button", className: "kit-piece", title: `Add ${piece.name}: ${piece.meaning}`,
      onclick: () => { if (this.onPick?.(piece.id) !== true) this.add(piece.id); } }, thumb, make("span", { className: "kit-label", textContent: piece.name }));
    button.dataset.kind = piece.id;
    button.draggable = matchMedia("(pointer: fine)").matches;      // a finger scrolls the row, and taps
    button.ondragstart = (e) => { e.dataTransfer.setData(DRAG_TYPE, piece.id); e.dataTransfer.effectAllowed = "copy"; };
    new Picture(thumb, { onDrawn: fit }).draw(thumbSource(kit, piece));
    return button;
  }

  #drop(e) {
    const kind = e.dataTransfer.getData(DRAG_TYPE);
    if (!kind) return;
    e.preventDefault();
    if (this.onPlace?.(kind, e.clientX, e.clientY) !== true) this.add(kind);
  }

  async #editKit() {
    const kit = this.#kit, path = kit?.path ?? `kits/${this.#name}.typ`;
    if (kit?.builtin) {
      try { await api("PUT", "api/doc", { path, content: kit.text, create: true }); }
      catch (e) { if (e.status !== 409) { this.#notice(`The copy was not made: ${said(e)}`); return; } }
      await this.#saved();
    }
    this.#open(path);
  }

  async #addPiece() {
    const name = this.#name, piece = this.#kit && await this.#newPiece(this.#kit.title);
    if (!piece) return;
    try {
      await this.#writePiece(name, piece);
      await this.#saved();
    } catch (e) { this.#notice(`The piece was not added: ${said(e)}`); }
  }

  // The kit's text is read again, so that what was written to it since is kept, and checked before it is saved.
  async #writePiece(name, piece) {
    const kit = await api("GET", "api/typst/kit?name=" + encodeURIComponent(name));
    const id = freshPieceId(piece.name, kit.pieces.map((p) => p.id));
    const content = withPiece(kit.text, { id, ...piece });
    const byHand = new Error("this kit's text has to be added to by hand");
    if (content === null) throw byHand;
    const checked = await api("POST", "api/typst/kit", { text: content });
    if (!checked.pieces.some((p) => p.id === id)) throw byHand;
    await api("PUT", "api/doc", kit.builtin ? { path: kit.path, content, create: true }
      : { path: kit.path, content, external: true, base: kit.text, exact: true });
  }
}

// small enough for its button
function fit(figure) {
  const svg = figure.querySelector(".typst-figure-view")?.shadowRoot?.querySelector("svg");
  if (svg) Object.assign(svg.style, { maxWidth: "100%", width: "auto", height: "calc(var(--thumb-h, 30px) - 2px)" });
}
