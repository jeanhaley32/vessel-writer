// The pane beside the document. Each part in it (the chat, tickets, …) is a tab with a button in the top bar: the button
// shows the part, or hides the pane when the part is already on show, and carries a mark for news while it is not.
export class SidePane {
  #panes; #place; #tabs; #parts = new Map();

  // `panes` is the ui-resizable the pane is in and `place` its index there.
  constructor(panes, place, tabs) {
    this.#panes = panes; this.#place = place; this.#tabs = tabs;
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

  get open() { return !this.#panes.api.isCollapsed(this.#place); }
  shows(name) { return this.open && this.#tabs.value === name; }

  show(name) {
    this.#tabs.value = name;
    if (!this.open) this.#panes.api.expand(this.#place);
    this.#settle();
    requestAnimationFrame(() => this.#parts.get(name).focus());
  }

  hide() { this.#panes.api.collapse(this.#place); }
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
    });
  }
}
