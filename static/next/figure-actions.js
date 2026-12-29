// What is done with figures: a new one, one put into a document, and a ```typst block saved as one. Names are asked for
// with the page's own dialogs; the figures themselves are figure-store.js's.
import { codeLanguage } from "../code.js?v=cf1F";
import { api } from "./api.js?v=n2";
import { embedOf, figureLabel, FOLDER, fromKit, SHAPES, typstFences } from "./figure-store.js?v=n1K";
import { change } from "./notes.js?v=n2";

const NEW = "+new";      // no path: a figure's ends in .typ
const FROM_KIT = "From a kit";

export class FigureActions {
  #store; #documents; #ask; #choose; #notice; #onMade; #held; #send;

  // `onMade(path)` puts a new one in the list; `held()` says an earlier version is on show; in the figures' own window
  // `send(path)` hands one to the writer's window to insert.
  constructor(store, { documents, ask, choose, notice, onMade, held, send = null }) {
    this.#store = store; this.#documents = documents; this.#ask = ask; this.#choose = choose; this.#notice = notice;
    this.#onMade = onMade; this.#held = held; this.#send = send;
  }

  // Asks for a name and what to start from, and makes it: its path, or null. With `open`, it is opened.
  async create({ open = true } = {}) {
    const name = await this.#name("New figure", "Create");
    if (!name) return null;
    const shape = await this.#choose({ title: "Start from", choices: [...Object.keys(SHAPES), FROM_KIT].map((s) => ({ value: s, label: s })) });
    const source = shape === FROM_KIT ? await this.#blankFromKit() : SHAPES[shape];
    if (!source) return null;
    const path = await this.#write(name, source);
    if (path && open) this.#documents.open(path);
    return path;
  }

  async #blankFromKit() {
    let kits;
    try { ({ kits } = await api("GET", "api/typst/kits")); }
    catch (e) { this.#notice(`The kits could not be read: ${e.message}`); return null; }
    const kit = await this.#choose({ title: "Which kit", choices: kits.map((k) => ({ value: k, label: k })) });
    return kit && fromKit(kit);
  }

  // For the rendered view's Add: one there is, or a new one. The markdown that draws it, or null.
  async pick() {
    const choices = [...this.#store.paths().map((path) => ({ value: path, label: figureLabel(path) })), { value: NEW, label: "New figure…" }];
    let path = await this.#choose({ title: "Add a figure", choices });
    if (path === NEW) path = await this.create({ open: false });
    return path && embedOf(path);
  }

  // Puts a figure at the caret of the markdown document that is open.
  insert(path) {
    if (this.#send) { this.#send(path); return true; }
    const open = this.#documents.path;
    if (open && !codeLanguage(open, this.#documents.active.content) && window.vesselWriter.insertBlock(embedOf(path))) return true;
    this.#notice("Open a markdown document to put it into.");
    return false;
  }

  // A block that was drawn somewhere else (the chat) becomes a figure: its path, or null.
  async save(source) {
    const name = await this.#name("Save as a figure", "Save");
    return name ? this.#write(name, source + "\n") : null;
  }

  // The open document's `nth` block with this source becomes a figure, and the document embeds it.
  async saveBlock(source, nth) {
    const from = this.#documents.path, path = await this.save(source);
    if (!path) return;
    if (!this.#replace(from, source, nth, path)) this.#notice("Saved as a figure. The block stays: the document changed meanwhile.");
  }

  #replace(document, source, nth, path) {
    const session = this.#documents.active;
    if (this.#documents.path !== document || this.#held() || session.view.dom.inert) return false;
    const text = session.view.state.doc.toString(), block = typstFences(text).filter((f) => f.source === source)[nth];
    if (!block) return false;
    let insert = embedOf(path);
    // an image line takes the text around it into its paragraph, where a fence did not
    if (block.from === 0 || text[block.from - 1] === "\n") {
      const above = text.slice(0, block.from), below = text.slice(block.to + 1);
      if (above && !/\n[ \t]*\n$/.test(above)) insert = "\n" + insert;
      if (below && !/^[ \t]*(\n|$)/.test(below)) insert += "\n";
    }
    change(session.view, { changes: { from: block.from, to: block.to, insert } });
    return true;
  }

  async #name(title, action) {
    const asked = await this.#ask({ title, action, hint: `In ${FOLDER}/`, fields: [{ label: "Name" }] });
    return asked?.[0].replace(/[/\\]/g, "-").replace(/\.typ$/i, "").trim() || null;
  }

  async #write(name, source) {
    try {
      const path = await this.#store.create(`${FOLDER}/${name}.typ`, source);
      await this.#onMade(path);
      return path;
    } catch (e) {
      this.#notice(e.status === 409 ? "There is already a figure with that name." : `The figure was not made: ${e.message}`);
      return null;
    }
  }
}
