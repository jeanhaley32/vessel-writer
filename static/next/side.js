// The pane beside the document. Each part in it (the chat, tickets, …) is a tab with a button in the top bar: the button
// shows the part, or hides the pane when the part is already on show, and carries a mark for news while it is not.
export class SidePane extends EventTarget {
  #panes; #place; #tabs; #parts = new Map(); #whenOut;

  // `panes` is the ui-resizable the pane is in and `place` its index there. `whenOut(name)` runs when a part that is in a
  // window of its own is asked for.
  // Tells "settled" when what it shows may have changed.
  constructor(panes, place, tabs, whenOut = () => {}) {
    super();
    this.#panes = panes; this.#place = place; this.#tabs = tabs; this.#whenOut = whenOut;
    this.fold = null;      // the SlidingPane that folds this pane into the side, once there is one
    panes.addEventListener("layoutchange", () => this.#settle());
    tabs.addEventListener("valuechange", () => this.#settle());
  }

  // Takes a part in. `onShow` runs each time it comes into view, `onHide` when it leaves it, `focus` when it was asked for. Its tab, panel and button
  // are in next.html, hidden until now.
  add(name, { onShow = () => {}, onHide = () => {}, focus = () => {} } = {}) {
    const button = document.querySelector(`.top [data-part="${name}"]`);
    this.#parts.set(name, { button, onShow, onHide, focus, shown: false });
    this.#tabs.querySelector(`ui-tabs-tab[value="${name}"]`).hidden = false;
    button.hidden = false;
    button.onclick = () => this.toggle(name);
    if (this.#parts.size === 1 || localStorage.getItem("vwn_side") === name) this.#tabs.value = name;
    this.#settle();
  }

  // Every part that is going to be there has been added: with none, the pane and its handle go.
  finish() {
    if (this.#parts.size) return;
    const pane = this.#tabs.closest("ui-resizable-panel");
    pane.previousElementSibling.remove();
    pane.remove();
  }

  // Folded into the side, it is open while it is out.
  get open() { return this.fold?.on ? this.fold.out : !this.#panes.api.isCollapsed(this.#place); }
  foldWith(fold) { this.fold = fold; fold.addEventListener("change", () => this.#settle()); }
  get showing() { return [...this.#parts.keys()].find((name) => this.shows(name)) ?? null; }
  shows(name) { return this.open && this.#tabs.value === name && !this.#parts.get(name)?.out; }

  // The part went to a window of its own, or came back.
  setOut(name, out) {
    const part = this.#parts.get(name);
    if (!part || part.out === out) return;
    part.out = out;
    this.#tabs.querySelector(`ui-tabs-tab[value="${name}"]`).hidden = out;
    part.button.toggleAttribute("data-out", out);
    if (out && this.#tabs.value === name) {
      const other = [...this.#parts].find(([, p]) => !p.out);
      if (other) this.#tabs.value = other[0]; else this.hide();
    }
    this.#settle();
  }

  // `take`: whether the part is given the focus too, which on a touch screen brings the keyboard up.
  show(name, take = true) {
    if (this.#parts.get(name).out) { this.#whenOut(name); return; }
    this.#tabs.value = name;
    this.unfold();
    this.#settle();
    if (take) requestAnimationFrame(() => this.#parts.get(name).focus());
  }

  // Open, with the part it had.
  unfold() { if (this.fold?.on) this.fold.show(true); else if (!this.open) this.#panes.api.expand(this.#place); }
  hide() { if (this.fold?.on) this.fold.show(false); else this.#panes.api.collapse(this.#place); }
  toggle(name) { if (this.shows(name)) this.hide(); else this.show(name); }

  // Something new in a part that is not on show.
  mark(name) { if (!this.shows(name)) this.#parts.get(name).button.querySelector(".unread").hidden = false; }

  #settle() {
    queueMicrotask(() => {      // the events come before the change
      for (const [name, part] of this.#parts) {
        const shown = this.shows(name);
        part.button.setAttribute("aria-pressed", String(shown));
        if (shown && !part.shown) {
          part.button.querySelector(".unread").hidden = true;
          localStorage.setItem("vwn_side", name);
          part.onShow();
        }
        if (!shown && part.shown) part.onHide();
        part.shown = shown;
      }
      this.dispatchEvent(new Event("settled"));
    });
  }
}
