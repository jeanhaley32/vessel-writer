// A pane folded into its side of the window: it comes out when the mouse reaches that edge (or its tab there is
// pressed) and goes back when the mouse leaves it. It stays out while something in it is in use: a menu, something being
// typed, a row being dragged. The choice is this browser's own.
const NEAR_PX = 28, EDGE_PX = 10, IN_MS = 90, OUT_MS = 380;
const NARROWEST = 220, WIDEST = 0.8, STEP_PX = 24;      // a folded pane's own width: no narrower, no more of the window, a key's step

export class SlidingPane extends EventTarget {
  #list; #home; #drawer; #edge; #panes; #place; #right; #kept; #name; #timer = null; #going = null; #dragging = false; #grip;
  on = false;
  held = false;

  // `content` is what folds, `home` the pane it lives in (the `place`th of `panes`), `drawer` where it goes while folded
  // and `edge` its tab. `name` is the class the body carries while it is folded (and `name`-out while it is out), `kept`
  // the key the choice is kept under. Tells "change" when it folds, unfolds, comes out or goes back.
  constructor({ content, home, drawer, edge, panes, place, side = "left", name, kept }) {
    super();
    this.#list = content; this.#home = home; this.#drawer = drawer; this.#edge = edge; this.#panes = panes;
    this.#place = place; this.#right = side === "right"; this.#name = name; this.#kept = kept;
    edge.onclick = () => this.show(true);
    this.#sizing();
    document.addEventListener("pointermove", (e) => this.#moved(e), { passive: true });
    document.addEventListener("dragstart", (e) => { this.#dragging = drawer.contains(e.target); });
    document.addEventListener("dragend", () => { this.#dragging = false; });
    document.addEventListener("pointerdown", (e) => {
      const outside = !drawer.contains(e.target) && !edge.contains(e.target) && !e.target.closest('[data-slot$="-content"]');
      if (this.out && !this.held && e.pointerType === "touch" && outside) this.show(false);
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.out && !this.held && !this.#busy()) { this.show(false); edge.focus(); }
    });
  }

  // While folded the pane is as wide as it was last dragged, by the grip on its inner side. Kept apart from its width as a
  // column, which the panes keep themselves.
  #sizing() {
    const grip = this.#grip = Object.assign(document.createElement("div"), { className: "drawer-grip", tabIndex: 0, title: "Drag to set the width. Double-click for the usual one." });
    grip.setAttribute("role", "separator"); grip.setAttribute("aria-orientation", "vertical"); grip.setAttribute("aria-label", "Width of this pane while folded");
    this.#drawer.append(grip);
    const key = this.#kept + "_w";
    const apply = (px) => {
      if (px) this.#drawer.style.setProperty("--drawer-w", px + "px"); else this.#drawer.style.removeProperty("--drawer-w");
    };
    const keep = (px) => {
      const width = Math.round(Math.min(innerWidth * WIDEST, Math.max(NARROWEST, px)));
      localStorage.setItem(key, String(width));
      apply(width);
    };
    apply(Number(localStorage.getItem(key)) || 0);
    grip.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      this.#dragging = true;      // it stays out while it is being sized
      const move = (m) => keep(this.#right ? innerWidth - m.clientX : m.clientX);
      const done = () => { this.#dragging = false; grip.removeEventListener("pointermove", move); };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", done, { once: true });
      grip.addEventListener("pointercancel", done, { once: true });
    });
    grip.addEventListener("dblclick", () => { localStorage.removeItem(key); apply(0); });
    grip.addEventListener("keydown", (e) => {
      const wider = e.key === (this.#right ? "ArrowLeft" : "ArrowRight"), narrower = e.key === (this.#right ? "ArrowRight" : "ArrowLeft");
      if (!wider && !narrower) return;
      e.preventDefault();
      keep(this.#drawer.getBoundingClientRect().width + (wider ? STEP_PX : -STEP_PX));
    });
  }

  // Once the panes are ready: as it was left.
  start() { if (localStorage.getItem(this.#kept) === "1") this.set(true); }

  get out() { return document.body.classList.contains(this.#name + "-out"); }

  set(on) {
    if (on === this.on || this.held) return;
    localStorage.setItem(this.#kept, on ? "1" : "0");
    this.#fold(on, on ? "collapse" : "expand");
  }

  // A small screen has no room for the pane (small.js): while held it is folded and out only when asked, with none of what
  // follows a mouse. The panes are not collapsed, and the choice kept for a wide screen is neither changed nor lost.
  hold(held) {
    if (held === this.held) return;
    this.held = held;
    this.#grip.hidden = held;
    const on = held || localStorage.getItem(this.#kept) === "1";
    this.#fold(on, !held && on ? "collapse" : null);      // coming out of a hold, a pane that was closed here stays closed
  }

  #fold(on, pane) {
    this.on = on;
    this.#cancel();
    document.body.classList.toggle(this.#name, on);
    document.body.classList.remove(this.#name + "-out");
    (on ? this.#drawer : this.#home).append(this.#list);
    if (pane) this.#panes.api[pane](this.#place);
    this.dispatchEvent(new Event("change"));
  }

  show(yes) {
    this.#cancel();
    const was = this.out;
    document.body.classList.toggle(this.#name + "-out", yes && this.on);
    this.#edge.setAttribute("aria-expanded", String(this.out));
    if (was !== this.out) this.dispatchEvent(new Event("change"));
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
    if (!this.on || this.held || e.pointerType === "touch" || document.body.classList.contains("full")) return;
    const box = this.#drawer.getBoundingClientRect();
    const atEdge = this.#right ? e.clientX >= innerWidth - EDGE_PX : e.clientX <= EDGE_PX;
    const over = this.#right ? e.clientX >= box.left - NEAR_PX : e.clientX <= box.right + NEAR_PX;
    if (!this.out) {
      if (!e.buttons && atEdge) this.#soon(true); else if (this.#going === true) this.#cancel();
    } else if (over) { if (this.#going === false) this.#cancel(); }
    else if (!this.#busy()) this.#soon(false);
  }
}
