// The small bar beside what is chosen in a flowchart, and the one for the whole chart: buttons and menus that say what is
// wanted, `act(name, value)`. What it does to the source is flow-editor.js's.
import { SHAPES, DIRECTIONS } from "./flow-model.js?v=6T";

export function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) if (key in el && key !== "value") el[key] = value; else el.setAttribute(key, value);
  el.append(...children);
  return el;
}

function drawn(d) {
  const [svg, path] = ["svg", "path"].map((tag) => document.createElementNS("http://www.w3.org/2000/svg", tag));
  svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("class", "i"); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

const LAYER = { menu: "layer", label: "Move to layer", options: [], kit: true };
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
    { act: "area", label: "Boundary", title: "Put a boundary round what is chosen (F)" },
    LAYER,
    { act: "release", label: "Release to automatic", title: "Give its place and size back to the layout", placed: true },
    { act: "delete", label: "Delete", title: "Delete (Del)" },
  ],
  area: [
    { act: "rename", label: "Rename", title: "Rename (Enter, or double click)", one: true },
    { menu: "kind", label: "Kind", options: [], kit: true },
    { menu: "colour", label: "Background", options: [["none", "None, only the line"], ["auto", "Grey"], ...COLOURS] },
    { act: "connect", label: "Connect", title: "Draw an arrow from its border: click what it goes to", one: true },
    LAYER,
    { act: "release", label: "Fit to contents", title: "Let it be as large as what is in it", placed: true },
    { menu: "delete", label: "Delete", options: [], more: [["delete", "Delete, keep what is inside"], ["delete-all", "Delete with contents"]] },
  ],
  arrow: [
    { act: "rename", label: "Text", title: "The words on the arrow (Enter, or double click)" },
    { menu: "kind", label: "Kind", options: [], kit: true },
    { menu: "heads", label: "Direction", options: [["end", "Forward"], ["start", "Back"], ["both", "Both ways"], ["none", "No arrowhead"]], more: [["swap", "Swap its ends"]] },
    { menu: "line", label: "Line", options: [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] },
    { menu: "width", label: "Thickness", options: [["thin", "Thin"], ["medium", "Medium"], ["thick", "Thick"]] },
    { menu: "colour", label: "Colour", options: [["auto", "Grey"], ...COLOURS] },
    LAYER,
    { act: "delete", label: "Delete", title: "Delete (Del)" },
  ],
  chart: [
    { act: "select", icon: "M4 2.5 12.5 8 8.6 9.1 6.6 13z", label: "Select", title: "Select (V)", tool: true },
    { act: "pan", icon: "M5 9V4.2a1 1 0 0 1 2 0V7.5M7 7V3.4a1 1 0 0 1 2 0V7.5M9 7V4.2a1 1 0 0 1 2 0V9.5c0 2.6-1.4 4-3.6 4-2 0-3-1-4.2-3.8-.5-1.1.8-1.7 1.4-.8L5 9.6", label: "Move the canvas", title: "Move the canvas (H, or hold Space)", tool: true },
    { act: "add", icon: "M2.5 4h11v8h-11z", label: "Box", title: "Add a box: click where it goes, or draw it (R)", tool: true },
    { act: "ellipse", icon: "M2 8a6 4.3 0 1 0 12 0a6 4.3 0 1 0-12 0z", label: "Ellipse", title: "Add an ellipse (O)", tool: true },
    { act: "diamond", icon: "M8 2.5 13.5 8 8 13.5 2.5 8z", label: "Diamond", title: "Add a diamond (D)", tool: true },
    { act: "text", icon: "M3.5 5.5V4h9v1.5M8 4v8.5M6.5 12.5h3", label: "Text", title: "Add text: click where it goes (T)", tool: true },
    { act: "arrow", icon: "M3 13 13 3M7.5 3H13v5.5", label: "Arrow", title: "Draw an arrow from one box to another (A)", tool: true },
    { act: "keys", icon: "M5.8 6a2.2 2.2 0 1 1 3.3 1.9C8.3 8.4 8 8.8 8 9.7M8 12.2v.1", label: "Keys", title: "The keys (?)" },
    { act: "area", icon: "M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M5.5 6.5h5v3h-5z", label: "Boundary", words: "Boundary", title: "A titled frame round some of the boxes: draw it, or choose the boxes first (F)", tool: true },
    { act: "layers", icon: "M8 2.5 14 6 8 9.5 2 6zM2.5 9 8 12.2 13.5 9", label: "Layers", words: "Layers", title: "The layers of the chart: hide, show and lock parts of it", tool: true },
    { menu: "chart", label: "Chart", options: [], more: DIRECTIONS.map((dir) => ["arrange:" + dir, { right: "Arrange again, to the right", down: "Arrange again, down", left: "Arrange again, to the left", up: "Arrange again, up" }[dir]]) },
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

  #button({ act: name, label, words, title, icon, tool }, act) {
    const button = make("button", { type: "button", className: icon ? "tool flow-tool" : "tool", title }, icon ? drawn(icon) : label, ...(words ? [make("span", {}, words)] : []));
    if (words) button.classList.add("flow-worded");
    if (icon) button.setAttribute("aria-label", label);
    if (tool) button.setAttribute("aria-pressed", "false");
    button.dataset.act = name;
    button.addEventListener("click", () => act(name));
    return make("ui-toolbar-button", {}, button);
  }

  #item(name, value, text) {
    const item = make("ui-menu-radio-item", {}, make("ui-menu-item-indicator"), text);
    item.setAttribute("value", value);
    item.setAttribute("close-on-select", "true");
    if (name === "colour" && /^\d$/.test(value)) { item.classList.add("flow-swatch"); item.style.setProperty("--swatch", `var(--dia-${value})`); }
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
    const menu = make("ui-menu", {}, make("ui-menu-trigger", {}, button), make("ui-menu-content", {}, group, ...(others.length ? [...(options.length ? [make("ui-menu-separator")] : []), ...others] : [])));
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
    for (const { el, act, tool, menu, one, placed, kit, options } of this.#entries) {
      el.hidden = !!((one && state.count > 1) || (placed && !state.placed) || (kit && !options.length));
      if (tool) el.firstElementChild.setAttribute("aria-pressed", String(state.tool === act || !!state[act]));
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
