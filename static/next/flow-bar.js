// The small bar beside what is chosen in a flowchart, and the one for the whole chart: buttons and menus that say what is
// wanted, `act(name, value)`. What it does to the source is flow-editor.js's.
import { SHAPES, DIRECTIONS } from "./flow-model.js?v=2J";

export function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) if (key in el && key !== "value") el[key] = value; else el.setAttribute(key, value);
  el.append(...children);
  return el;
}

const COLOURS = [["1", "Colour 1"], ["2", "Colour 2"], ["3", "Colour 3"], ["4", "Colour 4"], ["5", "Colour 5"], ["6", "Colour 6"]];
const NAMES = { rect: "Box", pill: "Pill", diamond: "Diamond", circle: "Circle", ellipse: "Ellipse", hex: "Hexagon", io: "Slanted", db: "Database", house: "House", chevron: "Chevron", text: "Only text" };
export const WIDTHS = { thin: 0.9, medium: 1.5, thick: 2.5 };

const BARS = {
  box: [
    { act: "rename", label: "Rename", title: "Rename (Enter, or double click)", one: true },
    { menu: "shape", label: "Shape", options: SHAPES.map((shape) => [shape, NAMES[shape]]) },
    { menu: "colour", label: "Colour", options: [["auto", "As its shape has it"], ...COLOURS] },
    { act: "after", label: "Add after", title: "Add a box after this one", one: true },
    { act: "connect", label: "Connect", title: "Draw an arrow from here: click the box it goes to", one: true },
    { act: "release", label: "Release to automatic", title: "Give its place and size back to the layout", placed: true },
    { act: "delete", label: "Delete", title: "Delete (Del)" },
  ],
  arrow: [
    { act: "rename", label: "Text", title: "The words on the arrow (Enter, or double click)" },
    { menu: "kind", label: "Kind", options: [], kit: true },
    { menu: "heads", label: "Direction", options: [["end", "Forward"], ["start", "Back"], ["both", "Both ways"], ["none", "No arrowhead"]], more: [["swap", "Swap its ends"]] },
    { menu: "line", label: "Line", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] },
    { menu: "width", label: "Thickness", options: [["thin", "Thin"], ["medium", "Medium"], ["thick", "Thick"]] },
    { menu: "colour", label: "Colour", options: [["auto", "Grey"], ...COLOURS] },
    { act: "delete", label: "Delete", title: "Delete (Del)" },
  ],
  chart: [
    { act: "add", label: "Box", title: "Add a box: click where it goes" },
    { act: "text", label: "Text", title: "Add text: click where it goes" },
    { menu: "dir", label: "Chart", options: DIRECTIONS.map((dir) => [dir, { right: "Runs to the right", down: "Runs down", left: "Runs to the left", up: "Runs up" }[dir]]), more: [["tidy", "Tidy: release all"]] },
  ],
};

export class FlowBar {
  #entries; #waiting = null;
  constructor(kind, label, act) {
    this.el = make("div", { className: `flow-bar flow-bar-${kind}`, hidden: true });
    this.#entries = BARS[kind].map((entry) => ({ ...entry, el: entry.menu ? this.#menu(entry, act) : this.#button(entry, act) }));
    const bar = make("ui-toolbar", {}, ...this.#entries.map((entry) => entry.el));
    bar.setAttribute("aria-label", label);
    this.el.append(bar);
    for (const type of ["pointerdown", "dblclick"]) this.el.addEventListener(type, (e) => e.stopPropagation());      // not a press on the picture
  }

  #button({ act: name, label, title }, act) {
    const button = make("button", { type: "button", className: "tool", title }, label);
    button.dataset.act = name;
    button.addEventListener("click", () => act(name));
    return make("ui-toolbar-button", {}, button);
  }

  #item(name, value, text) {
    const item = make("ui-menu-radio-item", {}, make("ui-menu-item-indicator"), text);
    item.setAttribute("value", value);
    item.setAttribute("close-on-select", "true");
    if (name === "colour" && value !== "auto") { item.classList.add("flow-swatch"); item.style.setProperty("--swatch", `var(--dia-${value})`); }
    return item;
  }

  // What a menu has to choose from, [[value, text], …], where that depends on the chart
  offer(name, options) {
    const entry = this.#entries.find((entry) => entry.menu === name), said = JSON.stringify(options);
    if (entry.said === said) return;
    entry.said = said;
    entry.options = options;
    entry.el.querySelector("ui-menu-radio-group").replaceChildren(...options.map(([value, text]) => this.#item(name, value, text)));
  }

  #menu({ menu: name, label, options, more = [] }, act) {
    const group = make("ui-menu-radio-group", {}, ...options.map(([value, text]) => this.#item(name, value, text)));
    group.setAttribute("aria-label", label);
    group.addEventListener("valuechange", (e) => act(name, e.detail.value));
    const others = more.map(([value, text]) => { const item = make("ui-menu-item", {}, text); item.setAttribute("value", value); return item; });
    const button = make("button", { type: "button", className: "tool" }, label);
    const menu = make("ui-menu", {}, make("ui-menu-trigger", {}, button), make("ui-menu-content", {}, group, ...(others.length ? [make("ui-menu-separator"), ...others] : [])));
    menu.dataset.menu = name;
    menu.addEventListener("action", (e) => { if (more.some(([value]) => value === e.detail.value)) act(e.detail.value); });
    return menu;
  }

  // `state` has the chosen value of each menu, how many are chosen, and whether one of them is placed by hand
  show(state) {
    this.el.hidden = false;
    // the elements are fetched when the first of them is in the page, and take a value only from then on
    const ready = !!customElements.get("ui-menu");
    if (!ready) { if (!this.#waiting) customElements.whenDefined("ui-menu").then(() => this.show(this.#waiting)); this.#waiting = state; }
    for (const { el, menu, one, placed, kit, options } of this.#entries) {
      el.hidden = !!((one && state.count > 1) || (placed && !state.placed) || (kit && !options.length));
      if (menu && ready) el.querySelector("ui-menu-radio-group").value = state[menu] ?? null;
    }
  }
  hide() { this.el.hidden = true; }
}

// What to do where an arrow was let go over nothing
export class FlowDrop {
  #menu; #then = null;
  constructor() {
    this.#menu = make("ui-menu", { className: "flow-drop" }, make("ui-menu-content", {}, ...[["box", "Add a box here"], ["text", "Add text here"]]
      .map(([value, text]) => { const item = make("ui-menu-item", {}, text); item.setAttribute("value", value); return item; })));
    this.#menu.addEventListener("action", (e) => this.#done(e.detail.value));
    this.#menu.addEventListener("openchange", (e) => { if (!e.detail.value) queueMicrotask(() => this.#done(null)); });
    this.el = this.#menu;
  }
  #done(value) { const then = this.#then; this.#then = null; then?.(value); }
  ask(x, y) {      // "box", "text", or null for neither
    this.#done(null);
    this.#menu.api.open({ anchor: { x, y } });
    return new Promise((ok) => { this.#then = ok; });
  }
}
