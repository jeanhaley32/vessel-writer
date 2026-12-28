// The document list folded into the left side: it comes out when the mouse reaches the left edge (or its tab there is
// pressed) and goes back when the mouse leaves it. It stays out while something in it is in use: a menu, a name being
// typed, a row being dragged. The choice is this browser's own, under the current page's key.
const KEPT = "vw_docs_auto", NEAR_PX = 28, EDGE_PX = 10, IN_MS = 90, OUT_MS = 380;

export class SlidingList {
  #list; #home; #drawer; #edge; #panes; #timer = null; #going = null; #dragging = false;
  on = false;

  // `list` is the list itself, `home` the pane it lives in, `drawer` where it goes while folded, `edge` its tab.
  constructor({ list, home, drawer, edge, panes }) {
    this.#list = list; this.#home = home; this.#drawer = drawer; this.#edge = edge; this.#panes = panes;
    edge.onclick = () => this.show(true);
    document.addEventListener("pointermove", (e) => this.#moved(e), { passive: true });
    document.addEventListener("dragstart", (e) => { this.#dragging = drawer.contains(e.target); });
    document.addEventListener("dragend", () => { this.#dragging = false; });
    document.addEventListener("pointerdown", (e) => { if (this.out && e.pointerType === "touch" && !e.target.closest('#drawer, #list-edge, [data-slot$="-content"]')) this.show(false); }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && this.out && !this.#busy()) { this.show(false); edge.focus(); } });
  }

  // Once the panes are ready: as it was left.
  start() { if (localStorage.getItem(KEPT) === "1") this.set(true); }

  get out() { return document.body.classList.contains("slide-out"); }

  set(on) {
    if (on === this.on) return;
    this.on = on;
    localStorage.setItem(KEPT, on ? "1" : "0");
    this.#cancel();
    document.body.classList.toggle("slide", on);
    document.body.classList.remove("slide-out");
    (on ? this.#drawer : this.#home).append(this.#list);
    if (on) this.#panes.api.collapse(0); else this.#panes.api.expand(0);
  }

  show(yes) {
    this.#cancel();
    document.body.classList.toggle("slide-out", yes && this.on);
    this.#edge.setAttribute("aria-expanded", String(this.out));
  }

  #cancel() { clearTimeout(this.#timer); this.#timer = null; this.#going = null; }

  #soon(yes) {
    if (this.#going === yes || yes === this.out) return;
    this.#cancel();
    this.#going = yes;
    this.#timer = setTimeout(() => { if (!yes && this.#busy()) this.#cancel(); else this.show(yes); }, yes ? IN_MS : OUT_MS);
  }

  // Something of the list's is in use: an open menu or dialog, a row being dragged, a field being typed in.
  #busy() {
    return this.#dragging || !!document.querySelector('[data-slot$="-content"][data-open]')
      || (this.#drawer.contains(document.activeElement) && document.activeElement.matches("input, textarea"));
  }

  #moved(e) {
    if (!this.on || e.pointerType === "touch" || document.body.classList.contains("full")) return;
    if (!this.out) {
      if (!e.buttons && e.clientX <= EDGE_PX) this.#soon(true); else if (this.#going === true) this.#cancel();
    } else if (e.clientX <= this.#drawer.getBoundingClientRect().right + NEAR_PX) { if (this.#going === false) this.#cancel(); }
    else if (!this.#busy()) this.#soon(false);
  }
}
