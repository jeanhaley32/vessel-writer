// The list of a flowchart's layers, the front one at the top: which are seen, which are locked, and which new things go into.
// It says what is wanted, `act(name, …)`; what that does to the source is flow-editor.js's.
import { make } from "./flow-bar.js?v=9VG";

const ICONS = {
  eye: "M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z",
  closed: "M2 6.5C3.2 8.6 5.4 10 8 10s4.8-1.4 6-3.5M8 10v2.4M4.3 9.2 3 11.2M11.7 9.2l1.3 2",
  locked: "M4 7.5h8v6H4zM5.5 7.5V5.2a2.5 2.5 0 0 1 5 0v2.3", open: "M4 7.5h8v6H4zM5.5 7.5V5.2a2.5 2.5 0 0 1 4.9-.7", grip: "M6 4v.1M10 4v.1M6 8v.1M10 8v.1M6 12v.1M10 12v.1", close: "M4 4l8 8M12 4l-8 8",
};
function icon(name) {
  const [svg, path] = ["svg", "path"].map((tag) => document.createElementNS("http://www.w3.org/2000/svg", tag));
  svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
const button = (name, label, run, props = {}) => {
  const el = make("button", { type: "button", className: "tool", title: label, ...props }, icon(name));
  el.setAttribute("aria-label", label);
  el.addEventListener("click", run);
  return el;
};

export class LayerList {
  #act; #list = make("ol"); #note = make("p"); #said = make("p", { role: "status" }); #add; #remove; #state = null; #drag = null; #renaming = null;

  // act("use" | "hide" | "lock" | "remove", name, on), act("rename", name, to), act("move", name, place from the back), act("add"), act("close")
  constructor(act) {
    this.#act = act;
    const head = make("header", {}, make("b", {}, "Layers"), button("close", "Close the layers", () => act("close")));
    this.#add = make("button", { type: "button", className: "tool boxed", onclick: () => act("add") }, "Add layer");
    this.#remove = make("button", { type: "button", className: "tool boxed", onclick: () => act("remove", this.#state.current) }, "Delete layer");
    this.el = make("section", { className: "flow-layers", hidden: true }, head, this.#list, make("div", { className: "row" }, this.#add, this.#remove), this.#note, this.#said);
    this.el.setAttribute("aria-label", "Layers");
    this.el.addEventListener("keydown", (e) => {
      if (!e.ctrlKey && !e.metaKey) e.stopPropagation();      // the letters and Delete are the picture's elsewhere
      if (e.key === "Escape") act("close");
    });
  }

  // `layers` from the back, [{ name, hidden, locked, count }], `current` the one in use, and `alone` when the chart has none of its own
  show(state, { rename = null, said = "" } = {}) {
    this.el.hidden = false;
    this.#state = state;
    const { layers, current, alone } = state, i = layers.findIndex((layer) => layer.name === current), focus = this.el.contains(document.activeElement) && document.activeElement.dataset.does;
    if (this.#drag || this.#renaming) return;
    this.#list.replaceChildren(...layers.map((layer) => this.#row(layer, layer.name === current, alone)).reverse());
    this.#remove.hidden = layers.length < 2;
    this.#remove.title = `Delete “${current}”`;
    const count = layers[i]?.count, below = layers[i ? i - 1 : 1]?.name;
    this.#note.textContent = layers.length < 2 ? "Put parts of the chart in a layer of their own to hide, show or lock them together."
      : `New things go into “${current}”.${count ? ` If you delete it, the ${count === 1 ? "one thing" : `${count} things`} in it will be in “${below}”.` : ""}`;
    this.#said.textContent = said;
    if (rename) this.#rename(this.#list.querySelector(`[data-layer="${CSS.escape(rename)}"]`)); else if (focus) this.#list.querySelector(`[data-does="${CSS.escape(focus)}"]`)?.focus();
  }
  hide() { this.el.hidden = true; }

  #row({ name, hidden, locked }, current, alone) {
    const use = make("button", { type: "button", className: "flow-layer-name", title: "New things go into this layer. Double click to rename" }, name);
    const row = make("li", { className: current ? "current" : "" }, button("grip", `Move ${name}`, () => {}, { className: "tool flow-layer-grip" }), use,
      button(hidden ? "closed" : "eye", hidden ? `Show ${name}` : `Hide ${name}`, () => this.#act("hide", name, !hidden)),
      button(locked ? "locked" : "open", locked ? `Unlock ${name}` : `Lock ${name}`, () => this.#act("lock", name, !locked)));
    const [grip, , eye, lock] = row.children;
    row.dataset.layer = name;
    row.classList.toggle("hidden-layer", hidden);
    if (current) use.setAttribute("aria-current", "true");
    eye.setAttribute("aria-pressed", String(hidden)); lock.setAttribute("aria-pressed", String(locked));
    [["grip", grip], ["use", use], ["hide", eye], ["lock", lock]].forEach(([does, el]) => { el.dataset.does = `${does}:${name}`; });
    grip.title = "Drag, or press the up and down arrow keys";
    for (const el of [eye, lock]) el.style.visibility = alone ? "hidden" : "";      // there is nothing to hide it from
    grip.style.visibility = this.#state.layers.length < 2 ? "hidden" : "";
    use.addEventListener("click", (e) => {      // the row is made anew by the first press, so a double one is not the browser's to tell
      const twice = this.#pressed?.name === name && e.timeStamp - this.#pressed.at < 400;
      this.#pressed = twice ? null : { name, at: e.timeStamp };
      if (twice && !alone) this.#rename(row); else this.#act("use", name);
    });
    use.addEventListener("keydown", (e) => { if (e.key === "F2" && !alone) { e.preventDefault(); this.#rename(row); } });
    grip.addEventListener("keydown", (e) => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (by) { e.preventDefault(); this.#act("move", name, this.#state.layers.findIndex((layer) => layer.name === name) + by); }
    });
    grip.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); grip.focus(); grip.setPointerCapture(e.pointerId); this.#drag = { row }; row.classList.add("dragged"); } });
    grip.addEventListener("pointermove", (e) => {
      if (this.#drag?.row !== row) return;
      const others = [...this.#list.children].filter((other) => other !== row), before = others.find((other) => { const r = other.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }) ?? null;
      if (row.nextElementSibling !== before) this.#list.insertBefore(row, before);      // which lets go of the pointer
      if (!grip.hasPointerCapture(e.pointerId)) grip.setPointerCapture(e.pointerId);
    });
    const drop = (keep) => {
      if (this.#drag?.row !== row) return;
      this.#drag = null;
      row.classList.remove("dragged");
      const to = this.#list.children.length - 1 - [...this.#list.children].indexOf(row);
      if (keep && this.#state.layers[to].name !== name) this.#act("move", name, to); else this.show(this.#state);
    };
    grip.addEventListener("pointerup", () => drop(true));
    grip.addEventListener("pointercancel", () => drop(false));
    return row;
  }
  #pressed = null;

  #rename(row) {
    if (!row) return;
    const name = row.dataset.layer, input = make("input", { type: "text", className: "flow-layer-name", maxLength: 60, spellcheck: false });
    input.value = name;
    input.setAttribute("aria-label", "Name of the layer");
    this.#renaming = input;
    row.children[1].replaceWith(input);
    const done = (keep) => {
      if (this.#renaming !== input) return;
      this.#renaming = null;
      const to = input.value.trim();
      if (keep && to && to !== name) this.#act("rename", name, to); else this.show(this.#state);
      if (keep !== "left") [to, name].map((name) => this.#list.querySelector(`[data-does="use:${CSS.escape(name)}"]`)).find(Boolean)?.focus();
    };
    input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return; e.preventDefault(); done(e.key === "Enter"); });      // or Enter would press the button that has the focus next
    input.addEventListener("blur", () => done("left"));
    input.focus();
    input.select();
  }
}
