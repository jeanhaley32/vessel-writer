// Editing a flowchart on its picture. An overlay over the drawing knows where each box and arrow is (flow-picture.js) and
// where each is in the source (flow-model.js); a click, a drag or a key becomes one small edit of the source, which the host
// applies. The source is the only state. What it says and the drawing does not yet is shown in the drawing at once
// (flow-scene.js), so nothing here waits for Typst, and its next drawing takes the place of what is there already.
//
//   const editor = new FlowEditor({
//     source: () => text,       the figure's source as it is now
//     apply: ({ from, to, insert }, { soon }) => …,      changes it, as one step of undo; source() has the change when this
//                               returns. False when it cannot be changed. The drawing can wait until nothing has been done for
//                               a second or so, unless `soon`: then only Typst knows how the chart looks
//     busy: (on) => …,          something is being dragged, or no longer: until then, no new drawing
//     tools,                    where the chart's own buttons go; left out, they are above the picture
//     dock: () => …,            an element over the foot of the picture for the bar of what is chosen, on a small screen, where
//                               it would be in the way beside it; null where there is room
//     says,                     where it is said that a figure cannot be edited here; left out, under the picture
//     panel: () => …,           the element the list of layers stands in, at its end; null for over the picture
//     onSource: () => …,        shows the source. With it, there is a button for that where it is said
//   });
//   editor.drawn(picture, text) there is a new drawing, of this source (the first one as well). `picture` is the element whose
//                               child, or whose shadow root's child, is the <svg>, made with `parts`; it can be another each time
//   editor.changed()            the source has changed, whoever did it
//   editor.addAt(x, y, node)    puts a box at a point of the window; what a node can have is at addNode in flow-model.js
//   editor.add(node)            puts one at a free place near the middle of what is in view. Both give its id, or null
//   editor.kit = kit            the kit the figure names, as GET api/typst/kit answers it, or null: what its boxes and arrows
//                               with a `kind` look like, and the kinds there are
//   editor.refresh()            the picture has another size or place and no resize of it said so (a zoom by transform)
//   editor.destroy()
import * as M from "./flow-model.js?v=6T";
import { readPicture } from "./flow-picture.js?v=4S";
import { FlowBar, FlowDrop, WIDTHS, make } from "./flow-bar.js?v=9VG";
import { KeyList, commandOf } from "./flow-keys.js?v=8VG";
import { LayerList } from "./flow-layers.js?v=7VG";
import { Scene } from "./flow-scene.js?v=8VG";
import { FACES, touch } from "./flow-shape.js?v=3S";

const SVG = "http://www.w3.org/2000/svg";
const PT = 4 / 3;      // pixels to a point, at the size a picture is drawn
const GRID = 4, STEP = 4;      // points
const START = { mouse: 3, touch: 8 };      // pixels before a press is a drag
const TWICE_MS = 400;
const LOCKED_MS = 6000;      // how long it is said that what was pressed is locked
const CLEAR = 5;      // points: a box the layout places gives way to one placed by hand that comes this near (house.typ)
const FITTED = { width: "", maxWidth: "", margin: "" };
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const GRIPS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const AHEAD = { right: "right", left: "left", down: "bottom", up: "top" };      // the side a chart runs to
const GAPS = [44, 28], SIZE = [70, 24];      // points between boxes, along the chart and across it, with room for an arrow's words; a box not drawn yet
const MARGIN = 28;      // pixels round what is brought into sight
const NEW = { box: "New step", ellipse: "New step", diamond: "New step", text: "Some words", area: "New boundary" };
const AREA_SIZE = [180, 112];      // of a boundary put down with a press
const TYPED = "input, textarea, select, [contenteditable='true'], .cm-editor";      // where letters are letters
const BUSY = "[data-slot$='-content'][data-open], .diagram-viewer";      // a menu or a dialog has the keys

const draw = (tag, props = {}, ...children) => {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(props)) if (value !== undefined) el.setAttribute(key, value);
  el.append(...children);
  return el;
};
const even = (n) => Math.round(n / 2) * 2, evenUp = (n) => Math.ceil(n / 2 - 1e-6) * 2;
const frameOf = (boxes) => {
  const left = Math.min(...boxes.map((b) => b.x - b.w / 2)), right = Math.max(...boxes.map((b) => b.x + b.w / 2));
  const top = Math.min(...boxes.map((b) => b.y - b.h / 2)), bottom = Math.max(...boxes.map((b) => b.y + b.h / 2));
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
};
const rectOf = (box, room = 0) => ({ x: box.x - box.w / 2 - room, y: box.y - box.h / 2 - room, width: box.w + 2 * room, height: box.h + 2 * room });
const inside = (box, [x, y], room = 0) => Math.abs(x - box.x) <= box.w / 2 + room && Math.abs(y - box.y) <= box.h / 2 + room;
const holdsPoint = (box, [x, y]) => Math.abs(x - box.x) < box.w / 2 && Math.abs(y - box.y) < box.h / 2;
const nothing = new Map();
// How far a point is from a line through points
const offLine = (path, [x, y]) => Math.min(...path.slice(1).map(([bx, by], i) => {
  const [ax, ay] = path[i], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}));
// An arrow by its ends and which of those between the two it is, as an index would name another after an edit
const nameOf = (edges, i) => JSON.stringify([edges[i].from, edges[i].to, edges.slice(0, i).filter((e) => e.from === edges[i].from && e.to === edges[i].to).length]);

export class FlowEditor {
  #picture = null; #source; #apply; #busy; #tools; #docks; #says; #stop = new AbortController(); #resized;
  #root = make("div", { className: "flow-editor", hidden: true });
  #layer = draw("svg", { class: "flow-layer", tabindex: "0", role: "application", preserveAspectRatio: "none", "aria-label": "Flowchart. Tab goes from box to box, Enter renames, the arrow keys move." });
  #groups = Object.fromEntries(["field", "areas", "arrows", "boxes", "marks"].map((name) => [name, draw("g", { class: "flow-" + name + "-group" })]));
  #off = make("p", { className: "flow-off", hidden: true });
  #said = make("p", { className: "flow-said", role: "status" });
  #room = make("div", { className: "flow-room" });      // as far as the chart goes by now, so that all of it can be scrolled to
  #words = null;      // the box over a label while it is being written
  #locked = make("div", { className: "flow-locked", hidden: true });      // why a press did nothing
  #lockedName = null; #lockedFor = 0;      // the layer it names, and its timer
  #bars; #drop = new FlowDrop();

  #kit = null;
  #flow = null;       // the source as last read
  #drawn = null;      // { flow, view } of the drawing on show
  #scene = null;      // what is shown in it
  #scale = 1;         // pixels to a point
  #where = null;      // the picture's place in the window, kept so that a drag has none of the page to measure
  #space = "";        // the size of the place it is shown in
  #arranged = false;  // whether the next drawing is of a chart laid out anew, which can be anywhere
  #touched = false;   // whether it has been edited here, and keeps the size it is shown at
  #coarse = matchMedia("(pointer: coarse)").matches;
  #chosen = new Set(); #arrow = null;      // ids of boxes, or the name of an arrow
  // What the next press is for: null to choose and move, { kind: "place", what }, { kind: "pan" }, { kind: "arrow" }, or
  // { kind: "connect", from, target } once an arrow has its first box
  #mode = null;
  #spaced = false;    // Space is held, which moves the canvas for as long
  #keys = new KeyList();
  #gesture = null;
  #live = new Map();      // what a drag has elsewhere: a box's id -> { x, y, w, h }, an area's -> the { at, size } it is to have
  #layers; #panel; #layersOpen = false; #using = null;      // the list of them, and the name of the one that new things go into
  #glide = null;      // the animation that takes up a shift of the picture
  #frame = 0; #latest = null;      // the next frame of a drag, and where the pointer has got to
  #told = false;      // what the host was last told of `busy`
  #guides = [];
  #line = null;       // the arrow being drawn: { from: [x, y], to: [x, y], target: { id, point } | null }
  #hover = null;
  #inHand = false;    // the picture had the focus last
  #last = null;       // the last press that was no drag, to know a double one
  #nudge = 0;

  constructor({ source, apply, busy = () => {}, tools = null, dock = () => null, says = null, panel = () => null, onSource = null }) {
    this.#docks = dock; this.#says = says;
    this.#off.append(make("span"), ...(onSource ? [make("button", { type: "button", className: "tool boxed", textContent: "Edit source", onclick: onSource })] : []));
    this.#source = source; this.#apply = apply; this.#busy = busy; this.#tools = tools;
    this.#bars = { box: new FlowBar("box", "The chosen box", (name, value) => this.#act(name, value)), arrow: new FlowBar("arrow", "The chosen arrow", (name, value) => this.#act(name, value)),
      area: new FlowBar("area", "The chosen boundary", (name, value) => this.#act(name, value)),
      chart: new FlowBar("chart", "The whole chart", (name, value) => this.#act(name, value)) };
    this.#layer.append(...Object.values(this.#groups));
    this.#locked.append(make("span"), make("button", { type: "button", className: "tool boxed", textContent: "Unlock", onclick: () => this.#unlock() }));
    this.#root.append(this.#room, this.#layer, this.#bars.box.el, this.#bars.arrow.el, this.#bars.area.el, this.#drop.el, this.#locked, this.#said);
    says?.append(this.#off);
    if (tools) tools.append(this.#bars.chart.el); else this.#root.append(this.#bars.chart.el);
    this.#layers = new LayerList((...what) => this.#onLayers(...what));
    this.#panel = panel;
    this.#root.append(this.#layers.el);
    this.#root.classList.toggle("coarse", this.#coarse);
    const { signal } = this.#stop;

    const on = (target, type, run, options = {}) => target.addEventListener(type, run, { signal, ...options });
    on(this.#layer, "pointerdown", (e) => this.#down(e));
    on(this.#layer, "pointermove", (e) => this.#move(e));
    on(this.#layer, "pointerup", (e) => this.#up(e));
    on(this.#layer, "pointercancel", () => this.#cancel());
    on(this.#layer, "pointerleave", () => { if (this.#hover && !this.#gesture) { this.#hover = null; this.#mark(); } });
    on(this.#layer, "mousedown", (e) => e.preventDefault());      // which would select the page's text on a drag
    // a finger scrolls the page as ever, unless it is on something that can be dragged
    on(this.#layer, "touchstart", (e) => { if (this.#gesture && this.#gesture.kind !== "tap") e.preventDefault(); }, { passive: false });
    on(this.#layer, "click", (e) => e.stopPropagation());
    on(document, "focusin", (e) => { this.#inHand = this.#root.contains(e.target); });
    on(document, "pointerdown", (e) => { if (!this.#root.contains(e.target)) this.#inHand = false; }, { capture: true });
    on(this.#root, "keydown", (e) => this.#key(e));
    // the picture is in use too when nothing else on the page has the keys, and while its tools have them
    on(document, "keydown", (e) => { if (!this.#root.contains(e.target) && (e.target === document.body || tools?.contains(e.target))) this.#key(e); });
    for (const type of ["keydown", "keyup"]) on(document, type, (e) => this.#held(e));
    on(window, "blur", () => this.#setSpace(false));
    on(this.#layer, "keyup", (e) => { if (e.key.startsWith("Arrow")) this.#nudged(); });
    on(this.#layer, "blur", () => this.#nudged());
    on(window, "resize", () => this.refresh());
    on(document, "scroll", () => { if (this.#drawn) { this.#measure(); this.#mark(); } }, { capture: true, passive: true });
    this.#resized = new ResizeObserver(() => this.refresh());
  }

  // Beside the picture, in the same scroller. A host may have made a new element for the new picture, and taken the old one
  // out with the overlay in it, and the focus with that.
  #attach(picture) {
    if (this.#picture === picture && this.#root.isConnected) return;
    this.#detach();
    this.#picture = picture;
    picture.after(this.#root);
    picture.classList.add("flow-picture");
    if (!this.#says) this.#root.after(this.#off);
    const parent = picture.parentElement;
    if (getComputedStyle(parent).position === "static") parent.classList.add("flow-host");
    this.#resized.observe(picture);
    this.#resized.observe(parent);
    if (this.#focused && document.activeElement === document.body) this.#focused.focus({ preventScroll: true });
  }
  #detach() {
    this.#resized.disconnect();
    this.#picture?.classList.remove("flow-picture", "held");
    this.#picture?.parentElement?.classList.remove("flow-host");
  }

  destroy() {
    this.#stop.abort();
    clearTimeout(this.#lockedFor);
    this.#detach();
    this.#keys.remove();
    for (const el of [this.#root, this.#off, this.#layers.el, ...Object.values(this.#bars).map((bar) => bar.el)]) el.remove();
  }

  get #focused() { return this.#words?.el ?? (this.#inHand ? this.#layer : null); }
  get #svg() { return this.#picture.localName === "svg" ? this.#picture : (this.#picture.shadowRoot ?? this.#picture).querySelector("svg"); }

  #read(source) { return M.readFlow(source, (name) => (this.#kit?.name === name ? this.#kit : null)); }
  set kit(kit) {
    if (kit === this.#kit) return;
    this.#kit = kit;
    if (this.#drawn && this.#picture.isConnected && this.#svg) this.drawn(this.#picture, this.#drawn.flow.source);      // the same picture, better understood
  }

  // ---- a new drawing ----
  drawn(picture, source = this.#source()) {
    this.#attach(picture);
    const svg = this.#svg, now = this.#read(this.#source());
    const flow = source === now.source ? now : this.#read(source);
    const reason = now.reason ?? flow.reason;
    this.#scene?.forget(svg);
    const seen = svg && !reason ? readPicture(svg, { boxes: flow.nodes.length, arrows: flow.edges.length, areas: flow.areas.length, hidden: M.hiddenOf(flow) }) : null;
    if (!seen) {      // with no svg the host is saying why
      this.#turnOff(!svg ? null : reason ?? "its picture does not say which box is which");
      return;
    }
    const before = this.#touched && this.#where && this.#scene ? { where: this.#where, view: this.#drawn.view, scale: this.#scale, boxes: new Map([...this.#scene.boxes, ...this.#scene.areas]) } : null;
    this.#flow = now;
    this.#drawn = { flow, view: seen.view };
    this.#scene = new Scene(svg, seen, flow, nameOf);
    picture.classList.toggle("held", !!before);
    // edited here, it goes on at the size it had: cut to another size, it would be fitted into its place at another
    Object.assign(svg.style, before ? { width: `${seen.view.w * this.#zoom}px`, maxWidth: "none" } : FITTED);
    this.#resized.observe(svg);
    this.#root.hidden = false;
    this.#off.hidden = true;
    this.#render();
    if (before) this.#settle(before, svg);
    if (this.#arranged && source === now.source) { this.#arranged = false; const [id] = this.#scene.boxes.keys(); if (id) this.#reveal(id); }
  }
  get #all() { return [...this.#scene.boxes.values(), ...this.#scene.areas.values()]; }
  // points to the picture's own pixels, before any zoom of the host's
  get #zoom() { return this.#root.offsetWidth / (this.#layer.viewBox.baseVal.width || 1); }

  #turnOff(reason) {
    this.#cancel();
    this.#words?.close(false);
    this.#unsay();
    this.#root.hidden = true;
    this.#bars.chart.hide();
    this.#layers.hide();
    this.#drawn = this.#scene = null;
    this.#off.hidden = !reason;
    this.#off.firstChild.textContent = reason ? `This figure is edited in its source: ${reason}.` : "";
  }

  // The picture is cut to what is drawn, so a box that moved out of it would shift where all of it is. It is kept where it was by
  // the room at its left and top, and by scrolling where there is no more of that; what neither can take up glides, and so does a
  // box that the layout has put elsewhere.
  #settle({ where, view, scale, boxes }, svg) {
    const was = ([x, y]) => [where.left + (x - view.x) * scale, where.top + (y - view.y) * scale], ids = [...this.#scene.boxes.keys(), ...this.#scene.areas.keys()].filter((id) => boxes.has(id));
    const off = (id) => { const box = boxes.get(id), now = this.#onScreen(this.#box(id)), then = was([box.x, box.y]); return [then[0] - now[0], then[1] - now[1]]; };
    const id = ids.find((id) => this.#chosen.has(id)) ?? ids[0];
    if (!id) return;
    let by = off(id);
    this.#shift(by);
    by = off(id);
    if (Math.hypot(...by) > 0.5) { this.#scroll(by); by = off(id); }
    if (still()) return;
    const ease = { duration: 180, easing: "ease-out" };
    for (const other of ids) {
      const [x, y] = off(other).map((far, i) => (far - by[i]) / this.#scale);
      if (Math.hypot(x, y) * this.#scale > 1.5) this.#scene.glide(other, [{ translate: `${x}px ${y}px` }, { translate: "0 0" }], ease);
    }
    if (Math.hypot(...by) < 1.5) return;
    for (const el of [svg, this.#layer]) this.#glide = el.animate([{ translate: `${by[0]}px ${by[1]}px` }, { translate: "0 0" }], ease);
    this.#glide.onfinish = () => { this.#glide = null; this.refresh(); };
  }
  // Moves the picture in its place by so many pixels, by the room at its left and top, up to the edge of what can be seen
  #shift(by) {
    const svg = this.#svg, from = this.#picture.getBoundingClientRect(), room = [this.#where.left - from.left, this.#where.top - from.top], zoom = this.#scale / this.#zoom || 1;
    const seen = this.#window(), least = [seen.left + 4 - from.left, seen.top + 4 - from.top];
    const [left, top] = room.map((length, i) => Math.max(Math.min(0, least[i]), length + by[i]) / zoom);
    if (!svg.style.width) Object.assign(svg.style, { width: `${this.#drawn.view.w * this.#zoom}px`, maxWidth: "none" });
    this.#picture.classList.add("held");
    svg.style.margin = `${top}px 0 0 ${left}px`;
    this.refresh();
  }
  get #scroller() {
    let el = this.#root.parentElement;
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflow)) el = el.parentElement;
    return el;
  }
  #scroll(by) {
    const el = this.#scroller;
    if (!el) return;
    el.scrollLeft -= by[0]; el.scrollTop -= by[1];
    this.#measure();
  }
  // Whether a part of the chart could all be in sight, across and down
  #fits({ w, h }) { const seen = this.#window(); return [w * this.#scale + 2 * MARGIN <= seen.right - seen.left, h * this.#scale + 2 * MARGIN <= seen.bottom - seen.top]; }
  // Brings a box into sight, with all of the chart where there is room for that: by scrolling, and by moving the picture where there is nothing to scroll to
  #reveal(id) {
    const all = frameOf(this.#all), box = this.#fits(all).every(Boolean) ? all : this.#box(id);
    const off = () => {
      const seen = this.#window(), at = this.#onScreen(box), half = [box.w, box.h].map((length) => length / 2 * this.#scale + MARGIN);
      return [[seen.left, seen.right], [seen.top, seen.bottom]].map(([low, high], i) => (at[i] - half[i] < low ? low - at[i] + half[i] : Math.min(0, high - at[i] - half[i])));
    };
    let by = off();
    if (!by.some(Boolean)) return;
    this.#scroll(by);
    by = off();
    if (by.some((far) => Math.abs(far) > 1)) this.#shift(by);
    this.#mark();
  }

  #onScreen({ x, y }) { const { view } = this.#drawn; return [this.#where.left + (x - view.x) * this.#scale, this.#where.top + (y - view.y) * this.#scale]; }
  #measure() {
    const { left, top, width } = this.#layer.getBoundingClientRect();
    this.#where = { left, top };
    this.#scale = width / this.#drawn.view.w || 1;
  }

  // Over the picture, to the pixel, whatever the host has around it
  refresh() {
    const svg = this.#drawn && this.#svg;
    if (!svg) return;
    this.#homeLayers();
    if (this.#glide?.playState === "running" && this.#glide.effect.target.isConnected) { this.#mark(); return; }      // measured now, it would be off by the rest of the way
    if (!this.#root.offsetParent) { Object.assign(svg.style, FITTED); this.#picture.classList.remove("held"); this.#touched = false; }      // put away: shown again, it is fitted as any picture is
    // in a place of another size, as with the source beside it, it is fitted anew: held where it was it could be out of sight
    const scroller = this.#scroller, space = !scroller || scroller === document.body ? `${innerWidth} ${innerHeight}` : `${scroller.offsetWidth} ${scroller.offsetHeight}`;
    if (this.#space && space !== this.#space && this.#touched && !this.#gesture) { Object.assign(svg.style, FITTED); this.#picture.classList.remove("held"); this.#touched = false; }
    this.#space = space;
    const root = this.#root.style, scrolled = scroller && [scroller.scrollLeft, scroller.scrollTop];
    Object.assign(root, { left: "0px", top: "0px", width: "100px", height: "100px" });
    const mine = this.#root.getBoundingClientRect(), its = svg.getBoundingClientRect(), zoom = mine.width / 100 || 1;      // the host may show both through a transform
    Object.assign(root, { left: (its.left - mine.left) / zoom + "px", top: (its.top - mine.top) / zoom + "px", width: its.width / zoom + "px", height: its.height / zoom + "px" });
    if (scroller) [scroller.scrollLeft, scroller.scrollTop] = scrolled;      // which had less to scroll for a moment
    this.#measure();
    this.#layer.style.setProperty("--px", 1 / this.#scale);
    const { view } = this.#drawn, boxes = this.#all, end = (side, length, low, least) => (Math.max(least, ...boxes.map((box) => box[side] + box[length] / 2 - low + 8)) * this.#scale) / zoom + "px";
    Object.assign(this.#room.style, { width: end("x", "w", view.x, view.w), height: end("y", "h", view.y, view.h) });
    this.#mark();
  }

  // ---- what is where ----
  // A box or an area as it is shown, in points: as the source has it, or where a drag has it
  #box(id) { const live = this.#live.get(id); return (live && "x" in live ? live : null) ?? this.#scene?.boxes.get(id) ?? this.#scene?.areas.get(id) ?? null; }
  #thing(id) { return M.nodeOf(this.#flow, id) ?? M.areaOf(this.#flow, id); }
  #called(id) { const thing = this.#thing(id); return thing.label ?? thing.title; }
  #isArea(id) { return !!M.areaOf(this.#flow, id); }
  // Not in a layer that is hidden or locked
  #isFree(thing) { const layer = this.#flow.layers[M.layerOf(this.#flow, thing)]; return !layer?.hidden && !layer?.locked; }
  #free(id) { const thing = this.#thing(id); return !!thing && this.#isFree(thing); }
  // The layer of what lies locked at a point, or null. What is locked is not in the overlay, so that no press is its own: it
  // is looked for in the chart, a box before an arrow before an area, and of each the one in front.
  #lockedAt(spot) {
    const flow = this.#flow, { boxes, arrows, areas } = this.#scene, near = (this.#coarse ? 20 : 7) / this.#scale;
    const pressed = [
      [...boxes.keys()].filter((id) => inside(this.#box(id), spot)).map((id) => M.nodeOf(flow, id)),
      flow.edges.filter((_, i, edges) => { const part = arrows.get(nameOf(edges, i)); return part && (offLine(part.path, spot) <= near || (part.label && inside(part.label, spot))); }),
      [...areas].filter(([, frame]) => holdsPoint(frame, spot)).reverse().map(([id]) => M.areaOf(flow, id)),      // the innermost first
    ];
    const front = (things) => things.sort((a, b) => M.layerOf(flow, b) - M.layerOf(flow, a)), [box, arrow, area] = pressed;
    const thing = front(box)[0] ?? front(arrow)[0] ?? area[0];
    return thing && !this.#isFree(thing) ? flow.layers[M.layerOf(flow, thing)].name : null;
  }
  #sayLocked(name, spot) {
    this.#lockedName = name;
    this.#locked.firstChild.textContent = this.#said.textContent = `In the locked layer “${name}”`;
    this.#locked.hidden = false;
    this.#beside(this.#locked, { x: spot[0], y: spot[1], w: 0, h: 0 }, 12);
    clearTimeout(this.#lockedFor);
    // not from under a pointer or the keys that are on their way to its button
    const leave = () => { if (this.#locked.matches(":hover, :focus-within")) this.#lockedFor = setTimeout(leave, LOCKED_MS); else this.#unsay(); };
    this.#lockedFor = setTimeout(leave, LOCKED_MS);
  }
  #unsay() {
    clearTimeout(this.#lockedFor);
    this.#locked.hidden = true;
    this.#lockedName = null;
  }
  #unlock() {
    const name = this.#lockedName;
    this.#unsay();
    this.#layer.focus({ preventScroll: true });
    this.#change((flow) => M.lockLayer(flow, name, false));
  }
  // The innermost area at a point
  #areaAt(spot) { return [...this.#scene.areas].filter(([id, frame]) => this.#free(id) && holdsPoint(frame, spot)).at(-1)?.[0] ?? null; }
  // Those of some boxes and areas that are in no other of them
  #outermost(ids) {
    const all = new Set(ids);
    return [...all].filter((id) => { for (let up = M.holderOf(this.#flow, id); up; up = M.holderOf(this.#flow, up.id)) if (all.has(up.id)) return false; return true; });
  }
  #withContents(ids) { return new Set(ids.flatMap((id) => (this.#isArea(id) ? [id, ...M.heldBy(this.#flow, id)] : [id]))); }
  // A point of a box, or where a line from its middle to `toward` leaves it
  #hold(id, point, toward) {
    const box = this.#box(id);
    if (point !== "auto") {
      const { shape, least } = this.#scene.boxes.get(id) ?? this.#scene.areas.get(id), [x, y] = touch(shape, least, [box.w, box.h], point);
      return [box.x + x, box.y + y];
    }
    const [dx, dy] = [toward[0] - box.x, toward[1] - box.y], t = Math.min(1, box.w / 2 / Math.abs(dx || 1e-9), box.h / 2 / Math.abs(dy || 1e-9));
    return [box.x + dx * t, box.y + dy * t];
  }
  #middle(id) { const { x, y } = this.#box(id); return [x, y]; }
  #at(e) { const { view } = this.#drawn; return [(e.clientX - this.#where.left) / this.#scale + view.x, (e.clientY - this.#where.top) / this.#scale + view.y]; }
  get #arrowIndex() { return this.#arrow === null ? -1 : this.#flow.edges.findIndex((_, i, edges) => nameOf(edges, i) === this.#arrow); }

  // The box, and its point if one is near, that an arrow let go at `spot` would take hold of
  #target(spot, not) {
    let best = null;
    const near = (this.#coarse ? 24 : 12) / this.#scale;
    for (const id of this.#scene.boxes.keys()) {
      const box = id !== not && this.#box(id);
      if (!box || !inside(box, spot, near)) continue;
      for (const point of M.POINTS) {
        const [x, y] = this.#hold(id, point), far = Math.hypot(x - spot[0], y - spot[1]);
        if (far <= near && far < (best?.far ?? Infinity)) best = { id, point, far };
      }
      // the middle of a small box is near all its points, and means the box
      if (inside(box, spot) && (!best || Math.hypot((spot[0] - box.x) / box.w, (spot[1] - box.y) / box.h) < 0.25)) best = { id, point: "auto", far: near };
    }
    if (best) return best;
    // an area by its border or its title: in it there is room for other things
    for (const [id, area] of this.#scene.areas) {
      if (id === not || (not && (this.#isArea(not) && M.heldBy(this.#flow, not).includes(id) || M.heldBy(this.#flow, id).includes(not)))) continue;
      const edge = inside(area, spot, near) && !(Math.abs(spot[0] - area.x) < area.w / 2 - near && Math.abs(spot[1] - area.y) < area.h / 2 - near);
      if (!edge && !inside(area.title, spot, 2)) continue;
      const point = M.POINTS.find((name) => { const [x, y] = this.#hold(id, name); return Math.hypot(x - spot[0], y - spot[1]) <= near; });
      best = { id, point: point ?? "auto", far: near };
    }
    return best;
  }

  // ---- drawing the overlay ----
  #render() {
    const { view } = this.#drawn, flow = this.#flow;
    this.#scene.show(flow, this.#live);
    this.#layer.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    for (const id of this.#chosen) if (!this.#free(id)) this.#chosen.delete(id);
    if (this.#arrowIndex < 0 || !this.#isFree(flow.edges[this.#arrowIndex])) this.#arrow = null;
    const locked = new Set(flow.edges.flatMap((edge, i, edges) => (this.#isFree(edge) ? [] : [nameOf(edges, i)])));
    this.#groups.arrows.replaceChildren(...[...this.#scene.arrows].flatMap(([name, part]) => {
      if (!part || locked.has(name)) return [];
      const group = draw("g", { class: "flow-arrow", "data-part": "arrow", "data-arrow": name }, draw("path", { class: "line", d: part.d + part.heads }), draw("path", { class: "hit", d: part.d }));
      if (part.label) group.append(draw("rect", rectOf(part.label, 2)));
      return [group];
    }));
    const front = [...this.#scene.boxes.keys()].filter((id) => this.#free(id)).map((id) => [M.layerOf(flow, M.nodeOf(flow, id)), id]).sort((a, b) => a[0] - b[0]);      // what is on top is what is pressed
    this.#groups.boxes.replaceChildren(...front.map(([, id]) => draw("rect", { class: "flow-box", rx: 3, "data-part": "box", "data-id": id })));
    this.#groups.areas.replaceChildren(...[...this.#scene.areas.keys()].filter((id) => this.#free(id)).map((id) => draw("g", { class: "flow-area", "data-part": "area", "data-id": id },
      draw("rect", { class: "line", rx: 7 }), draw("rect", { class: "hit" }), draw("rect", { class: "grab", rx: 3 }))));
    if (this.#lockedName && !flow.layers.some((layer) => layer.name === this.#lockedName && layer.locked)) this.#unsay();
    if (this.#layersOpen) this.#showLayers(); else this.#layers.hide();
    this.refresh();
  }
  // The areas of the overlay, over those of the picture: pressed by the border and the title, as what is in them is not theirs
  #layAreas(px, target) {
    for (const el of this.#groups.areas.children) {
      const { id } = el.dataset, area = this.#scene.areas.get(id), [line, hit, name] = el.children;
      if (!area) { el.style.display = "none"; continue; }
      const set = (el, rect) => { for (const [key, value] of Object.entries(rect)) el.setAttribute(key, value); };
      set(line, rectOf(area)); set(hit, rectOf(area));
      const { title } = area, tall = Math.max(title.h + 8 * px, (this.#coarse ? 40 : 18) * px);
      name.style.display = title.w ? "" : "none";
      set(name, rectOf({ ...title, w: title.w + 10 * px, h: tall }));
      el.classList.toggle("chosen", this.#chosen.has(id));
      el.classList.toggle("target", target === id || !!target?.has?.(id));
    }
  }

  // One frame of a drag: the boxes in hand and their arrows, in the drawing and in the overlay, and nothing that is measured
  #follow() {
    const g = this.#gesture, moves = g?.moves ?? nothing;
    if (this.#copy) this.#scene.show(...this.#withCopies(moves)); else this.#scene.show(this.#rehomed(this.#flow, moves), this.#live);
    const px = 1 / this.#scale;
    this.#layAreas(px, new Set(g?.into));
    for (const el of this.#groups.boxes.children) {
      const box = this.#copy ? g.boxes.get(el.dataset.id) : this.#live.get(el.dataset.id);
      if (box) for (const [key, value] of Object.entries(rectOf(box, 2 * px))) el.setAttribute(key, value);
    }
    this.#groups.arrows.style.display = "none";
    this.#groups.marks.replaceChildren(...this.#guides.map(([x1, y1, x2, y2]) => draw("line", { class: "flow-guide", x1, y1, x2, y2 })),
      ...(this.#copy ? [...this.#live.values()].filter((box) => "x" in box).map((box) => draw("rect", { class: "flow-copy", rx: 3, ...rectOf(box, 2 * px) })) : []));
    for (const bar of [this.#bars.box, this.#bars.arrow, this.#bars.area]) if (this.#root.contains(bar.el)) bar.hide();
    if (!this.#tools) this.#bars.chart.hide();
    this.#tell(true);
  }
  #tell(on) { if (on !== this.#told) { this.#told = on; this.#busy(on); } }

  // What changes with the choice and the pointer
  #mark() {
    if (!this.#drawn || !this.#where) return;
    const { view } = this.#drawn, px = 1 / this.#scale, marks = [], only = this.#chosen.size === 1 && !this.#arrow ? [...this.#chosen][0] : null;
    const placing = this.#mode?.kind === "place", room = placing || !this.#flow.nodes.length ? 120 * px : 0;
    this.#root.dataset.mode = this.#spaced ? "pan" : this.#mode?.kind ?? "";
    this.#groups.arrows.style.display = "";
    this.#groups.field.replaceChildren(draw("rect", { class: "flow-field", "data-part": "field", x: view.x - room, y: view.y - room, width: view.w + 2 * room, height: view.h + 2 * room }));
    for (const el of [...this.#groups.boxes.children]) {
      const box = this.#box(el.dataset.id);
      if (!box) { el.remove(); continue; }
      for (const [key, value] of Object.entries(rectOf(box, 2 * px))) el.setAttribute(key, value);
      el.classList.toggle("chosen", this.#chosen.has(el.dataset.id));
      el.classList.toggle("target", (this.#line?.target?.id ?? this.#mode?.target) === el.dataset.id || !!this.#gesture?.holds?.includes(el.dataset.id));
    }
    this.#layAreas(px, new Set([this.#line?.target?.id ?? this.#mode?.target, ...this.#gesture?.holds ?? []]));
    for (const el of this.#groups.arrows.children) el.classList.toggle("chosen", el.dataset.arrow === this.#arrow);
    if (this.#line) marks.push(this.#arrowMark(this.#line, px));
    for (const [x1, y1, x2, y2] of this.#guides) marks.push(draw("line", { class: "flow-guide", x1, y1, x2, y2 }));
    if (this.#gesture?.band) marks.push(draw("rect", { class: "flow-band", ...rectOf(this.#gesture.band) }));

    const idle = !this.#gesture?.moved && !this.#mode && !this.#words && !this.#line;
    const holder = this.#line || this.#mode?.kind === "connect" || (only && this.#isArea(only)) ? null : only ?? null;
    if (idle) {
      const holds = [...new Set([holder, this.#coarse ? null : this.#hover])].flatMap((id) => (id && this.#box(id) ? this.#holds(id, px) : []));
      const grips = only && this.#box(only) ? this.#grips(this.#box(only), px) : [];
      marks.push(...(this.#coarse ? [...grips, ...holds] : [...holds, ...grips]));      // a finger's reach over one another
      const part = this.#arrow !== null && this.#scene.arrows.get(this.#arrow);
      if (part) for (const end of ["from", "to"]) marks.push(this.#dot("flow-grip", part.path.at(end === "from" ? 0 : -1), 5 * px, (this.#coarse ? 20 : 9) * px, { "data-part": "end", "data-end": end }));
    }
    const target = this.#line?.target;
    if (target && this.#box(target.id)) for (const point of M.POINTS) marks.push(this.#dot("flow-hold" + (point === target.point ? " target" : ""), this.#hold(target.id, point), 4 * px, 0));
    this.#groups.marks.replaceChildren(...marks);
    this.#showBars(idle);
    this.#tell(!!this.#gesture?.moved || !!this.#line || this.#live.size > 0);
  }

  #dot(name, [cx, cy], r, reach, data = {}) {
    return draw("g", { class: name, ...data }, draw("circle", { class: "hit", cx, cy, r: reach }), draw("circle", { class: "dot", cx, cy, r }));
  }
  // Where an arrow can be pulled out of a box: clear of it and of the grips, so that a small box can still be taken hold of.
  // Those at its sides are arrows, and a press on one that is no drag adds a joined box there. One handle for both leaves nothing
  // to mix up, and room: on a small picture a finger's eight would lie over the boxes beside it, so it has the four, and one
  // that would lie on the next box is halfway to it.
  #holds(id, px) {
    const box = this.#box(id), far = (this.#coarse ? 44 : 17) * px, others = [...this.#scene.boxes].filter(([other]) => other !== id).map(([, other]) => other);
    const room = (fx, fy, r) => Math.min(Infinity, ...others.filter((o) => (fx ? Math.abs(o.y - box.y) < o.h / 2 + r : Math.abs(o.x - box.x) < o.w / 2 + r))
      .map((o) => (fx ? fx * (o.x - box.x) - (o.w + box.w) / 2 : fy * (o.y - box.y) - (o.h + box.h) / 2)).filter((gap) => gap > 0));
    return M.POINTS.filter((point) => !this.#coarse || !point.includes("-")).map((point) => {
      const [fx, fy] = FACES[point], side = !point.includes("-"), r = (this.#coarse ? 11 : 7.5) * px, gap = side ? room(fx, fy, r) : Infinity;
      const off = gap < far + r ? Math.max(gap / 2, r + 2 * px) : far, x = box.x + fx * (box.w / 2 + off), y = box.y + fy * (box.h / 2 + off);
      const el = this.#dot("flow-hold" + (side ? " flow-side" : ""), [x, y], side ? r : 3 * px, Math.min(this.#coarse ? 20 * px : 9 * px, Math.max(off, r)), { "data-part": "hold", "data-id": id, "data-point": point });
      if (side) el.append(draw("path", { d: "M" + [[-0.25, -0.45], [0.3, 0], [-0.25, 0.45]].map(([a, b]) => [x + (fx * a - fy * b) * r, y + (fy * a + fx * b) * r].join(" ")).join("L") }),
        Object.assign(draw("title"), { textContent: "Click: a joined box on this side. Drag: an arrow from here" }));
      return el;
    });
  }
  #grips(box, px) {
    return GRIPS.filter(([sx, sy]) => !this.#coarse || (sx && sy)).map(([sx, sy]) => {
      const off = (this.#coarse ? 14 : 2) * px, r = (this.#coarse ? 6 : 3.5) * px, reach = (this.#coarse ? 20 : 6) * px, x = box.x + sx * (box.w / 2 + off), y = box.y + sy * (box.h / 2 + off);
      const cursor = sx && sy ? (sx === sy ? "nwse-resize" : "nesw-resize") : sx ? "ew-resize" : "ns-resize";
      return draw("g", { class: "flow-grip", "data-part": "grip", "data-side": `${sx} ${sy}`, style: `cursor: ${cursor}` },
        draw("rect", { class: "hit", x: x - reach, y: y - reach, width: 2 * reach, height: 2 * reach }), draw("rect", { class: "dot", x: x - r, y: y - r, width: 2 * r, height: 2 * r }));
    });
  }
  #arrowMark({ from, to }, px) {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]), head = [2.7, -2.7].map((turn) => [to[0] + 9 * px * Math.cos(angle + turn), to[1] + 9 * px * Math.sin(angle + turn)]);
    return draw("path", { class: "flow-live flow-pull", d: `M${from}L${to}M${head[0]}L${to}L${head[1]}` });
  }

  // Beside what is chosen, or where the host has a place for it
  #dock(el) {
    const home = this.#docks() ?? this.#root;
    if (el.parentElement !== home) { home.append(el); el.removeAttribute("style"); }
    return home !== this.#root;
  }
  #showBars(idle) {
    for (const bar of Object.values(this.#bars)) bar.el.classList.toggle("coarse", this.#coarse);
    const boxes = [...this.#chosen].map((id) => this.#box(id)).filter(Boolean), nodes = [...this.#chosen].map((id) => M.nodeOf(this.#flow, id)).filter(Boolean), index = this.#arrowIndex;
    const areas = nodes.length ? [] : [...this.#chosen].map((id) => M.areaOf(this.#flow, id)), layers = this.#flow.layers.length > 1 ? this.#flow.layers.map(({ name }) => [name, name]) : [];
    for (const bar of [this.#bars.box, this.#bars.arrow, this.#bars.area]) bar.offer("layer", layers);
    const layer = (things) => same(things.map((thing) => this.#flow.layers[M.layerOf(this.#flow, thing)]?.name ?? ""));
    const same = (values) => (new Set(values).size === 1 ? String(values[0]) : null);
    const stays = (bar) => idle || (!bar.el.hidden && !this.#root.contains(bar.el));      // one under the picture is in nobody's way, and its going would move things
    if (stays(this.#bars.area) && areas.length) {
      const kinds = this.#flow.kit?.areas ?? [];
      this.#bars.area.offer("kind", kinds.length ? [...kinds.map((kind) => [kind.id, kind.meaning ?? kind.name]), ["", "None of these"]] : []);
      this.#bars.area.show({ count: areas.length, placed: areas.some((area) => area.holds.length && M.isPlaced(area)), colour: same(areas.map((area) => (area.filled ? area.colour ?? "auto" : "none"))), kind: same(areas.map((area) => area.kind ?? "")), layer: layer(areas) });
      if (!this.#dock(this.#bars.area.el)) this.#beside(this.#bars.area.el, frameOf(boxes), (this.#coarse ? 34 : 8) + 4);
    } else this.#bars.area.hide();
    if (stays(this.#bars.box) && nodes.length) {
      this.#bars.box.show({ count: this.#chosen.size, layer: layer([...this.#chosen].map((id) => this.#thing(id))), placed: nodes.some(M.isPlaced), shape: same(nodes.map((node) => node.shape)), colour: same(nodes.map((node) => node.colour === null ? "auto" : M.colourOf(node))) });
      if (!this.#dock(this.#bars.box.el)) this.#beside(this.#bars.box.el, frameOf(boxes), (this.#coarse ? 44 + 20 : 17 + 8) + 6);
    } else this.#bars.box.hide();
    const part = index >= 0 && this.#scene.arrows.get(this.#arrow);
    if (stays(this.#bars.arrow) && part) {
      const edge = this.#flow.edges[index], kinds = this.#flow.kit?.arrows ?? [];
      this.#bars.arrow.offer("kind", kinds.length ? [...kinds.map((arrow) => [arrow.id, arrow.meaning ?? arrow.name]), ["", "None of these"]] : []);
      this.#bars.arrow.show({ count: 1, layer: layer([edge]), kind: edge.kind ?? "", heads: edge.heads, line: edge.line, colour: edge.colour === null ? "auto" : String(edge.colour), width: Object.keys(WIDTHS).find((name) => WIDTHS[name] === edge.width) });
      if (!this.#dock(this.#bars.arrow.el)) this.#beside(this.#bars.arrow.el, part.label ? frameOf([part.label, { x: part.middle[0], y: part.middle[1], w: 0, h: 0 }]) : { x: part.middle[0], y: part.middle[1], w: 0, h: 0 }, this.#coarse ? 30 : 16);
    } else this.#bars.arrow.hide();
    // above the picture the chart's own is there when nothing is chosen, and out of the way when something is
    if (this.#tools || ((idle && !boxes.length && !part) || (this.#mode && this.#mode.kind !== "connect"))) this.#bars.chart.show({ count: 0, layers: this.#layersOpen, tool: { place: { box: "add" }[this.#mode?.what] ?? this.#mode?.what, pan: "pan", arrow: "arrow", connect: "arrow" }[this.#mode?.kind] ?? "select" }); else this.#bars.chart.hide();
  }
  // What of the window the picture can be seen in: its scroller, or all of it
  #window() {
    let [left, top, right, bottom] = [0, 0, document.documentElement.clientWidth, innerHeight];
    for (let el = this.#root.parentElement; el && el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).overflow === "visible") continue;
      const at = el.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, at.left), Math.max(top, at.top), Math.min(right, at.left + el.clientWidth), Math.min(bottom, at.top + el.clientHeight)];
    }
    for (const { el } of [this.#bars.box, this.#bars.arrow, this.#bars.area]) if (!el.hidden && !this.#root.contains(el)) bottom = Math.min(bottom, el.getBoundingClientRect().top);
    const { el: list } = this.#layers;      // a sheet over the foot of a small view
    if (!list.hidden && !this.#root.contains(list) && getComputedStyle(list).position === "absolute") bottom = Math.min(bottom, list.getBoundingClientRect().top);
    return { left, top, right, bottom };
  }
  // By a part of the picture, on the side where it is in sight and covers least of the boxes: above, if it is all the same
  #beside(el, box, gap) {
    const zoom = this.#scale / this.#zoom || 1, [x, y] = this.#onScreen(box), half = box.h / 2 * this.#scale, room = this.#window();
    el.style.maxWidth = Math.max(160, Math.min(640, room.right - room.left - 8)) / zoom + "px";
    const mine = this.#root.getBoundingClientRect(), width = el.offsetWidth * zoom, height = el.offsetHeight * zoom;
    const across = box.w / 2 * this.#scale, within = (at, low, high, length) => Math.max(low + 4, Math.min(at, high - length - 4));
    const boxes = [...this.#scene.boxes.keys()].map((id) => this.#box(id)).filter(Boolean).map((other) => ({ at: this.#onScreen(other), w: other.w * this.#scale, h: other.h * this.#scale }));
    const own = { at: [x, y], w: 2 * (across + gap) - 2, h: 2 * (half + gap) - 2 };      // with its points and grips, which it must leave free before anything
    const covers = (left, top, { at, w, h }) => Math.max(0, Math.min(left + width, at[0] + w / 2) - Math.max(left, at[0] - w / 2)) * Math.max(0, Math.min(top + height, at[1] + h / 2) - Math.max(top, at[1] - h / 2));
    // a little further off where that leaves a neighbour free, and no further than that
    const [{ left, top }] = [0, 14, 28].flatMap((more) => [[x - width / 2, y - half - gap - more - height], [x - width / 2, y + half + gap + more], [x + across + gap + more, y - height / 2], [x - across - gap - more - width, y - height / 2]].map(([left, top]) => {
      left = within(left, room.left, room.right, width); top = within(top, room.top, room.bottom, height);
      return { left, top, cost: boxes.reduce((sum, other) => sum + covers(left, top, other), 0) + 20 * covers(left, top, own) + more };
    })).sort((a, b) => a.cost - b.cost);
    Object.assign(el.style, { left: (left - mine.left) / zoom + "px", top: (top - mine.top) / zoom + "px" });
  }

  // ---- choosing ----
  #choose(ids, arrow = null) {
    this.#unsay();
    this.#chosen = new Set(ids);
    this.#arrow = arrow;
    this.#hover = null;      // what the pointer rests on has its handles again when the pointer next moves: until then only what is chosen has any
    const one = this.#chosen.size === 1 && this.#thing(ids[0]) ? this.#called(ids[0]) : null, edge = this.#flow.edges[this.#arrowIndex];
    this.#said.textContent = one !== null ? `${this.#isArea(ids[0]) ? `The boundary ${one}` : one || "A box"}, chosen` : edge ? `The arrow from ${this.#called(edge.from)} to ${this.#called(edge.to)}, chosen` : ids.length ? `${ids.length} things chosen` : "";
    this.#mark();
  }

  // ---- changing the source ----
  // The source may have been typed in since; what is chosen is known by name, not by place.
  #now() {
    const source = this.#source();
    if (!this.#drawn || !this.#root.isConnected) return false;
    if (this.#flow.source !== source) {
      const flow = this.#read(source);
      if (flow.reason) return false;      // half typed, most likely; if it stays so, the next drawing says it
      this.#flow = flow;
      this.#render();
    }
    return true;
  }
  changed() { this.#now(); }

  // `make` is given the source as it is now and returns patches (flow-model.js); all of them are one edit.
  #change(make, how = {}) {
    if (!this.#now()) return false;
    const edit = M.edit(this.#flow, make(this.#flow));
    this.#touched ||= !!edit;
    const done = !!edit && this.#apply(edit, how) !== false;
    if (!this.#now()) return false;
    this.#render();
    return done;
  }
  // Another box or arrow would have the layout put the boxes it still places elsewhere. They are placed where they are in the
  // same edit, so that nothing moves but what is moved.
  #pins(flow, not = []) {
    const loose = flow.nodes.filter((node) => !node.placed && !not.includes(node.id) && this.#scene.boxes.has(node.id));
    const empty = flow.areas.filter((area) => !area.placed && !area.holds.length && !not.includes(area.id) && this.#scene.areas.has(area.id));      // which the layout places too
    return [...M.place(flow, Object.fromEntries(loose.map((node) => [node.id, { at: this.#middle(node.id) }]))), ...empty.map((area) => M.setArea(flow, area.id, { at: this.#middle(area.id) }))];
  }

  #act(name, value) {
    if (!this.#now()) return;
    this.#last = null;
    const ids = [...this.#chosen], i = this.#arrowIndex, id = ids[0];
    if (this.#command(name, value)) return;
    if (name.startsWith("arrange:")) { this.#arrange(name.slice(8)); return; }
    if (name === "layer") { this.#toLayer(value); return; }
    if (i >= 0) {
      if (name === "rename") this.#write();
      else if (name === "delete") this.#delete();
      else if (name === "swap") this.#setArrow(i, M.swapped(this.#flow.edges[i]));
      else if (name === "kind") this.#setArrow(i, { kind: value || null });
      else this.#setArrow(i, { [name]: name === "colour" ? (value === "auto" ? null : Number(value)) : name === "width" ? WIDTHS[value] : value });
      return;
    }
    if (!id) return;
    const boxes = ids.filter((id) => !this.#isArea(id)), areas = ids.filter((id) => this.#isArea(id));
    if (name === "rename") this.#write();
    else if (name === "shape") this.#change((flow) => boxes.map((id) => M.setShape(flow, id, value)));
    else if (name === "colour") { const colour = value === "auto" ? null : Number(value); this.#change((flow) => [...boxes.map((id) => M.setColour(flow, id, colour)), ...areas.map((id) => M.setArea(flow, id, value === "none" ? { filled: false } : { colour, filled: true }))]); }
    else if (name === "kind") this.#change((flow) => areas.map((id) => M.setArea(flow, id, { kind: value || null })));
    else if (name === "release" && boxes.length) this.#change((flow) => M.release(flow, boxes), { soon: true });
    else if (name === "release") this.#change((flow) => areas.filter((id) => M.areaOf(flow, id).holds.length).map((id) => M.setArea(flow, id, { at: null, size: null })));
    else if (name === "delete-all") this.#delete(true);
    else if (name === "after") this.#addAfter(id);
    else if (name === "connect") { this.#mode = { kind: "connect", from: id, target: null }; this.#layer.focus({ preventScroll: true }); this.#mark(); }
    else if (name === "delete") this.#delete();
  }

  #setArrow(i, change) {
    this.#change((flow) => ["from", "to", "leave", "arrive"].some((key) => key in change) ? [...M.setEdge(flow, i, change), ...this.#pins(flow)] : M.setEdge(flow, i, change));
    if (this.#flow.edges?.[i]) this.#choose([], nameOf(this.#flow.edges, i));
  }

  // An area alone, and what was in it stays; or with `contents` all of it
  #delete(contents = false) {
    const i = this.#arrowIndex, ids = [...(contents ? this.#withContents([...this.#chosen]) : this.#chosen)], areas = ids.filter((id) => this.#isArea(id)), boxes = ids.filter((id) => !this.#isArea(id));
    if (i >= 0) this.#change((flow) => [...M.removeEdges(flow, [i]), ...this.#pins(flow)]);
    else if (areas.length) this.#change((flow) => M.inTurn(flow, (now) => this.#pins(now, ids), (now) => M.removeNodes(now, boxes), (now) => M.removeAreas(now, areas), (now) => this.#pins(now, ids)));
    else if (ids.length) this.#change((flow) => M.inTurn(flow, (now) => this.#pins(now, ids), (now) => M.removeNodes(now, ids), (now) => this.#pins(now, ids)));
    this.#layer.focus({ preventScroll: true });
  }

  // A new arrow is of the kit's first kind, where there is a kit, and so is in its key. It is in the front one of the layer in
  // use and those of its ends: one that says none is in the first, and would go when that is hidden.
  #kindly(look, ...ends) {
    const [first] = this.#flow.kit?.arrows ?? [], { layers } = this.#flow, places = ends.map((id) => M.layerOf(this.#flow, this.#thing(id))), using = layers.findIndex(({ name }) => name === this.#into);
    const front = Math.max(0, using, ...places);
    return { ...(first && { kind: first.id }), ...(front && { layer: layers[front].name }), ...look };
  }

  #connect(from, to, look) {
    if (this.#into === false) return;
    const known = this.#flow.edges.findIndex((edge) => edge.from === from && edge.to === to && edge.leave === (look.leave ?? "auto") && edge.arrive === (look.arrive ?? "auto"));
    if (known < 0) this.#change((flow) => [...M.connect(flow, from, to, this.#kindly(look, from, to)), ...this.#pins(flow)]);
    if (this.#flow.edges?.length) this.#choose([], nameOf(this.#flow.edges, known < 0 ? this.#flow.edges.length - 1 : known));
  }

  // The next free place along the way the chart runs
  #addAfter(after) {
    const label = NEW.box, id = M.freshId(this.#flow, label), size = { w: 70, h: 24 };
    const box = this.#box(after), [dx, dy] = FACES[AHEAD[this.#flow.dir]];
    const spot = { ...size, x: box.x + dx * (box.w / 2 + size.w / 2 + 40), y: box.y + dy * (box.h / 2 + size.h / 2 + 30) }, others = [...this.#scene.boxes.values()];
    const taken = () => others.some((other) => Math.abs(other.x - spot.x) < (other.w + spot.w) / 2 + 8 && Math.abs(other.y - spot.y) < (other.h + spot.h) / 2 + 8);
    for (let i = 0; i < 100 && taken(); i++) { spot.x += Math.abs(dy) * 20; spot.y += Math.abs(dx) * 12; }
    const at = [spot.x, spot.y].map((n) => Math.round(n / GRID) * GRID);
    if (this.#into === false) return;
    this.#change((flow) => [...M.addNode(flow, { id, label, at, layer: this.#into }, { after, edge: this.#kindly({ from: after }, after), area: M.holderOf(flow, after)?.id ?? null }), ...this.#pins(flow)]);
    this.#choose([id]);
    this.#reveal(id);
    this.#write();
  }

  addAt(clientX, clientY, node, edge = null) {
    if (!this.#now()) return null;
    return this.#put(this.#at({ clientX, clientY }), node, edge);
  }
  add(node) {
    if (!this.#now()) return null;
    if (!this.#flow.nodes.length) return this.#put([0, 0], node);
    const piece = this.#flow.kit?.pieces.find((p) => p.id === node.keys?.kind), [w, h] = node.size ?? piece?.size ?? SIZE, others = [...this.#scene.boxes.values()];
    // beside what is chosen; in an area that is chosen, beside the last of what is in it
    const chosen = [...this.#chosen].at(-1), area = chosen && this.#isArea(chosen) ? chosen : null, held = area && M.heldBy(this.#flow, area).filter((id) => this.#scene.boxes.has(id));
    if (area && !held.length) return this.#put(this.#middle(area), node, null, area);
    const by = area ? held.at(-1) : chosen ?? [...this.#scene.boxes.keys()].at(-1), last = this.#box(by) ?? { ...this.#window(), x: 0, y: 0, w: 0, h: 0 }, [dx, dy] = FACES[AHEAD[this.#flow.dir]], [along, across] = GAPS;
    const free = ([x, y]) => others.every((other) => Math.abs(other.x - x) >= (other.w + w) / 2 + 12 || Math.abs(other.y - y) >= (other.h + h) / 2 + 12);
    // in line with the last one, as long as the chart fits across what is in view, then where another row begins
    const step = (x, y) => [last.x + x * ((last.w + w) / 2 + (dx ? along : across)), last.y + y * ((last.h + h) / 2 + (dy ? along : across))], all = frameOf(this.#all), first = others[0] ?? last;
    const row = dx ? [first.x, all.y + all.h / 2 + across + h / 2] : [all.x + all.w / 2 + across + w / 2, first.y];
    const fits = ([x, y]) => this.#fits(frameOf([...others, { x, y, w, h }]))[dx ? 0 : 1];
    const ahead = step(dx, dy), home = area ?? (by ? M.holderOf(this.#flow, by)?.id ?? null : null);
    if (area) for (const across = dx ? 1 : 0; !free(ahead) && ahead[across] < 1e4;) ahead[across] += 3 * GRID;
    return area || (free(ahead) && fits(ahead) && !this.#strange(ahead, [w, h], home)) ? this.#put(ahead, node, null, home) : this.#put(row, node, null, null);
  }
  // Whether a box here would lie in an area it is not in
  #strange([x, y], [w, h], home) {
    return [...this.#scene.areas].some(([id, area]) => id !== home && !(home && M.heldBy(this.#flow, id).includes(home))
      && Math.abs(area.x - x) < (area.w + w) / 2 + 4 && Math.abs(area.y - y) < (area.h + h) / 2 + 4);
  }
  // `area` is the one it goes into, null for none; not said, it is the one it is put down in
  #put(spot, node, edge = null, area = this.#areaAt(spot)) {
    if (this.#into === false) return null;
    const id = node.id ?? M.freshId(this.#flow, node.label), at = node.at ?? spot.map((n) => Math.round(n / GRID) * GRID), free = node.shape === "text" && !edge;      // which the layout leaves out
    this.#change((flow) => [...M.addNode(flow, { layer: this.#into, ...node, id, at }, { edge: edge && this.#kindly(edge, ...[edge.from, edge.to].filter(Boolean)), area }), ...(free ? [] : this.#pins(flow))]);
    this.#choose([id]);
    this.#reveal(id);
    return id;
  }

  // Puts boxes where a drag or the keys have them: { id: { at, size } }, areas as #live has them, and in and out of areas what
  // `moves` says, id -> area or null. That moves no other, but for one that the layout places
  // and that would give way, and for words with no arrow, which have a place in the layout only until they are given one.
  #place(places, moves = nothing) {
    const held = this.#live, frames = [...held].filter(([, own]) => !("x" in own)), here = Object.keys(places).filter((id) => M.nodeOf(this.#flow, id));
    const loose = here.map((id) => M.nodeOf(this.#flow, id)).some((node) => node.shape === "text" && !node.placed && !this.#flow.edges.some((edge) => edge.from === node.id || edge.to === node.id));
    const near = (id) => { const box = this.#scene.boxes.get(id); return here.some((other) => { const by = held.get(other); return by && Math.abs(by.x - box.x) < (by.w + box.w) / 2 + CLEAR && Math.abs(by.y - box.y) < (by.h + box.h) / 2 + CLEAR; }); };
    const stay = loose ? here : [...this.#scene.boxes.keys()].filter((id) => here.includes(id) || !near(id));
    // who is in what has a say in the layout, so then everything is given its place
    const not = moves.size ? [...here, ...frames.map(([id]) => id)] : [...stay, ...this.#scene.areas.keys()];
    this.#change((flow) => {
      const put = (now) => [M.place(now, Object.fromEntries(here.map((id) => [id, places[id]]))), frames.map(([id, own]) => M.setArea(now, id, own.size ? own : { at: own.at })), this.#pins(now, not)].flat(3);
      const make = moves.size ? M.inTurn(flow, put, ...[...moves].map(([id, area]) => (now) => M.putIn(now, area, [id])), (now) => this.#pins(now, not)) : put(flow);      // and an area that lost its last box stays
      this.#live = new Map();
      return make;
    });
    this.#live = new Map();
    this.#render();
  }

  // ---- the pointer ----
  #down(e) {
    if (e.button !== 0 || this.#gesture || !this.#now()) return;
    const coarse = e.pointerType === "touch";
    if (coarse !== this.#coarse) { this.#coarse = coarse; this.#root.classList.toggle("coarse", coarse); }
    const el = e.target.closest("[data-part]"), { part = "field", id, point, side, end, arrow } = el?.dataset ?? {}, start = this.#at(e);
    const base = { start, from: [e.clientX, e.clientY], pointer: e.pointerId, moved: false, need: START[coarse ? "touch" : "mouse"], id, arrow };
    this.#nudged();
    this.#unsay();
    this.#layer.focus({ preventScroll: true });
    if (this.#spaced || this.#mode?.kind === "pan") this.#gesture = { ...base, kind: "pan", last: base.from };
    else if (this.#mode?.kind === "place") this.#gesture = { ...base, kind: "draw" };
    else if (this.#mode?.kind === "arrow") { const from = this.#target(start, null); this.#gesture = from ? { ...base, kind: "pull", id: from.id, leave: from.point } : { ...base, kind: "tap" }; }
    else if (this.#mode) this.#gesture = { ...base, kind: "tap" };
    else if (part === "hold") this.#gesture = { ...base, kind: "pull", leave: point };
    else if (part === "end") this.#gesture = { ...base, kind: "end", end };
    else if (part === "grip") { const only = [...this.#chosen][0]; this.#gesture = { ...base, kind: "size", id: only, side: side.split(" ").map(Number), box: this.#box(only) }; }
    else if ((part === "box" || part === "area") && e.shiftKey) { this.#choose(this.#chosen.has(id) ? [...this.#chosen].filter((other) => other !== id) : [...this.#chosen, id]); return; }
    else if ((part === "box" || part === "area") && (!coarse || this.#chosen.has(id))) {
      if (!this.#chosen.has(id)) this.#choose([id]);
      this.#gesture = { ...base, kind: "move", ...this.#inHandOf([...this.#chosen]), first: this.#box(this.#isArea(id) ? M.heldBy(this.#flow, id).find((held) => this.#scene.boxes.has(held)) ?? id : id) };      // which is put on the grid
    } else if (part === "field" && !coarse) this.#gesture = { ...base, kind: "band", before: e.shiftKey ? [...this.#chosen] : [] };
    else this.#gesture = { ...base, kind: "tap" };
    if (this.#gesture.kind !== "tap") this.#layer.setPointerCapture(e.pointerId);
  }

  #move(e) {
    if (!this.#drawn) return;
    const g = this.#gesture, spot = this.#at(e);
    if (!g) {
      if (this.#mode?.kind === "connect") { this.#pull(this.#mode.from, "auto", spot); this.#mark(); return; }
      if (e.pointerType === "touch") return;
      const under = e.target.closest?.("[data-id]")?.dataset.id ?? null, over = under && !this.#isArea(under) ? under : null, hovered = this.#hover && this.#box(this.#hover);
      const hover = over ?? (hovered && inside(hovered, spot, 28 / this.#scale) ? this.#hover : null);
      if (hover !== this.#hover) { this.#hover = hover; this.#mark(); }
      return;
    }
    if (e.pointerId !== g.pointer || g.kind === "tap") return;
    if (!g.moved && Math.hypot(e.clientX - g.from[0], e.clientY - g.from[1]) < g.need) return;
    g.moved = true;
    this.#latest = { clientX: e.clientX, clientY: e.clientY, copy: e.altKey, free: e.ctrlKey || e.metaKey };
    this.#frame ||= requestAnimationFrame(() => this.#step());
  }
  // Alt and Ctrl count from when they are pressed, not from when the pointer next moves
  #held(e) {
    if (e.type === "keyup" && e.key === " ") this.#setSpace(false);
    if (!this.#gesture?.moved || !this.#latest) return;
    if (e.key === "Alt") e.preventDefault();      // which would go to the browser's menu
    Object.assign(this.#latest, { copy: e.altKey, free: e.ctrlKey || e.metaKey });
    this.#frame ||= requestAnimationFrame(() => this.#step());
  }
  #setSpace(on) {
    if (on === this.#spaced) return;
    this.#spaced = on;
    if (this.#drawn) this.#mark();
  }

  // Where the pointer has got to, once a frame however often it is heard of
  #step() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    const g = this.#gesture, e = this.#latest;
    if (!g?.moved || !e || !this.#drawn) return;
    const spot = this.#at(e), by = [spot[0] - g.start[0], spot[1] - g.start[1]];
    if (g.kind === "move" || g.kind === "size") {
      if (g.kind === "move") this.#drag(g, by, !e.free); else if (this.#isArea(g.id)) this.#resizeArea(g, by, !e.free); else this.#resize(g, by, !e.free);
      this.#copy = g.kind === "move" && e.copy ? this.#copied(g) : null;
      this.#follow();
      return;
    }
    if (g.kind === "pan") { this.#pan([e.clientX - g.last[0], e.clientY - g.last[1]]); g.last = [e.clientX, e.clientY]; return; }
    if (g.kind === "draw") { g.band = { x: (g.start[0] + spot[0]) / 2, y: (g.start[1] + spot[1]) / 2, w: Math.abs(by[0]), h: Math.abs(by[1]) }; g.holds = this.#mode?.what === "area" ? this.#within(g.band) : []; this.#mark(); return; }
    if (g.kind === "pull") this.#pull(g.id, g.leave, spot);
    else if (g.kind === "end") {
      const edge = this.#flow.edges[this.#arrowIndex], other = g.end === "from" ? edge.to : edge.from, target = this.#target(spot, other);
      const free = target ? this.#hold(target.id, target.point, this.#middle(other)) : spot, fixed = this.#hold(other, g.end === "from" ? edge.arrive : edge.leave, free);
      this.#line = { from: g.end === "from" ? free : fixed, to: g.end === "from" ? fixed : free, target };
    } else if (g.kind === "band") {
      g.band = { x: (g.start[0] + spot[0]) / 2, y: (g.start[1] + spot[1]) / 2, w: Math.abs(by[0]), h: Math.abs(by[1]) };
      const touched = [...this.#scene.boxes.keys()].filter((id) => { const box = this.#box(id); return box && this.#free(id) && Math.abs(box.x - g.band.x) < (box.w + g.band.w) / 2 && Math.abs(box.y - g.band.y) < (box.h + g.band.h) / 2; });
      this.#chosen = new Set([...g.before, ...touched, ...this.#enclosed(g.band)]);
      this.#arrow = null;
    }
    this.#mark();
  }

  // The areas that are all in a frame, and what a boundary drawn there would hold: those, and the boxes whose middle is in it
  #enclosed(frame) { return [...this.#scene.areas].filter(([id, { x, y, w, h }]) => this.#free(id) && Math.abs(x - frame.x) <= (frame.w - w) / 2 && Math.abs(y - frame.y) <= (frame.h - h) / 2).map(([id]) => id); }
  #within(frame) { return this.#outermost([...this.#enclosed(frame), ...[...this.#scene.boxes].filter(([id, { x, y }]) => this.#free(id) && holdsPoint(frame, [x, y])).map(([id]) => id)]); }

  #pull(from, leave, spot) {
    const target = this.#target(spot, from), to = target ? this.#hold(target.id, target.point, this.#middle(from)) : spot;
    this.#line = { from: this.#hold(from, leave, to), to, target };
  }

  // Lines to other boxes' middles, then to their edges, and then to the grid: an arrow between two middles that are a point
  // apart is not level, so a middle in reach wins over an edge however near. `mine` is what may meet them on one axis, and where the
  // grid is measured; the answer is how much to add.
  #snap(axis, mine, grid, others) {
    const side = axis === "x" ? "w" : "h", near = 5 / this.#scale;
    let best = null, level = null;
    for (const other of others) for (const theirs of [other[axis], other[axis] - other[side] / 2, other[axis] + other[side] / 2]) for (const own of mine) {
      const middle = theirs === other[axis];
      if (own.middle !== undefined && own.middle !== middle) continue;
      const far = theirs - own.at;
      if (Math.abs(far) > near) continue;
      if (own.middle && Math.abs(far) < Math.abs(level ?? Infinity)) level = far;
      if (Math.abs(far) < Math.abs(best ?? Infinity)) best = far;
    }
    return level ?? best ?? Math.round(grid / GRID) * GRID - grid;
  }
  #linesUp(boxes, others) {      // a thin line through each middle or edge two boxes share
    const lines = new Map();
    for (const box of boxes) for (const other of others) for (const [axis, side, across, length] of [["x", "w", "y", "h"], ["y", "h", "x", "w"]]) {
      for (const [mine, theirs] of [[box[axis], other[axis]], ...[-1, 1].flatMap((s) => [-1, 1].map((t) => [box[axis] + s * box[side] / 2, other[axis] + t * other[side] / 2]))]) {
        if (Math.abs(mine - theirs) > 0.55) continue;
        const [low, high] = [Math.min(box[across] - box[length] / 2, other[across] - other[length] / 2) - 6, Math.max(box[across] + box[length] / 2, other[across] + other[length] / 2) + 6];
        lines.set(axis + Math.round(theirs), axis === "x" ? [theirs, low, theirs, high] : [low, theirs, high, theirs]);
      }
    }
    return [...lines.values()];
  }
  #others(ids) { return [...this.#scene.boxes.keys()].filter((id) => !ids.has(id)).map((id) => this.#box(id)).filter(Boolean); }

  // What goes along when these are moved: { boxes: id -> box, frames: id -> the place and size an area has of its own, items: what is
  // moved as one thing each, whole: their frame, homes: the areas to be dropped in, inner ones last, as they are now }
  #inHandOf(ids) {
    const flow = this.#flow, taken = this.#withContents(ids);
    // an area all of whose boxes are chosen, and others besides, goes along whole. Alone, its boxes can be dragged out of it
    for (const id of this.#scene.areas.keys()) {
      const held = M.heldBy(flow, id);
      if (!taken.has(id) && held.length && taken.size > held.length && held.every((one) => taken.has(one))) taken.add(id);
    }
    const items = this.#outermost([...taken]), areas = [...taken].filter((id) => this.#isArea(id)), frames = new Map();
    for (const id of areas) {
      const area = M.areaOf(flow, id), frame = this.#scene.areas.get(id);
      if (area.at || frame && (area.size || !area.holds.length)) frames.set(id, { at: area.at ?? [frame.x, frame.y], size: area.size });
    }
    return { boxes: new Map([...taken].map((id) => [id, this.#scene.all.get(id)]).filter(([, box]) => box)), frames, items, whole: frameOf(items.map((id) => this.#box(id)).filter(Boolean)),
      starts: new Map(items.map((id) => [id, this.#box(id)]).filter(([, box]) => box)), homes: [...this.#scene.areas].filter(([id]) => !taken.has(id) && this.#free(id)) };
  }
  // All that is in hand, so far from where it was. Whole points.
  #shifted({ boxes, frames }, [dx, dy]) {
    return new Map([...[...boxes].map(([id, box]) => [id, { ...box, x: Math.round(box.x + dx), y: Math.round(box.y + dy) }]),
      ...[...frames].map(([id, { at, size }]) => [id, { at: [Math.round(at[0] + dx), Math.round(at[1] + dy)], size }])]);
  }
  // Which of them have come into another area, or out of the one they were in: by their middles, and by where the frames were when
  // the drag began, as those of areas that give way to what is dragged could never be left
  #homesOf({ starts, homes }, [dx, dy]) {
    const moves = new Map();
    for (const [id, { x, y }] of starts) {
      const home = homes.filter(([, frame]) => holdsPoint(frame, [x + dx, y + dy])).at(-1)?.[0] ?? null, now = M.holderOf(this.#flow, id)?.id ?? null;
      if (home !== now && (home !== null || homes.some(([other]) => other === now))) moves.set(id, home);
    }
    return moves;
  }
  // The chart with some of its things in other areas, for the picture
  #rehomed(flow, moves) {
    if (!moves.size) return flow;
    const key = JSON.stringify([...moves]), last = this.#moved;
    if (last?.flow === flow && last.key === key) return last.now;
    const now = { ...flow, areas: flow.areas.map((area) => ({ ...area, holds: [...area.holds.filter((id) => !moves.has(id)), ...[...moves].filter(([, home]) => home === area.id).map(([id]) => id)] })) };
    this.#moved = { flow, key, now };
    return now;
  }
  #moved = null;

  #drag(g, by, snapping) {
    const others = this.#others(g.boxes), all = { ...g.whole, x: g.whole.x + by[0], y: g.whole.y + by[1] }, { first } = g;
    const delta = { x: by[0], y: by[1] };
    if (snapping) for (const [axis, side] of [["x", "w"], ["y", "h"]]) {
      delta[axis] += this.#snap(axis, [{ at: all[axis], middle: true }, { at: all[axis] - all[side] / 2, middle: false }, { at: all[axis] + all[side] / 2, middle: false }], first[axis] + delta[axis], others);
    }
    this.#live = this.#shifted(g, [delta.x, delta.y]);
    const drawn = g.frames.size || g.items.some((id) => this.#isArea(id)) ? { ...g.whole, x: g.whole.x + delta.x, y: g.whole.y + delta.y } : frameOf([...this.#live.values()]);
    this.#guides = snapping ? this.#linesUp([drawn], others) : [];
    g.moves = snapping ? this.#homesOf(g, [delta.x, delta.y]) : nothing;
    g.into = [...g.moves.values()].filter(Boolean);
    const said = g.into.length ? `Into ${this.#called(g.into[0])}` : g.moves.size ? "Out of its boundary" : "";
    if (this.#said.textContent !== said) this.#said.textContent = said;
  }

  // The frame of an area by a side or a corner: whole points, an even size, and never less than what is in it needs
  #resizeArea(g, by, snapping) {
    const { box, id, side } = g, { need, ...frame } = box, holds = M.areaOf(this.#flow, id).holds.length > 0, at = [], size = [];
    [["x", "w"], ["y", "h"]].forEach(([axis, length], i) => {
      const s = side[i], ends = [Math.floor(frame[axis] - frame[length] / 2 + 0.01), Math.ceil(frame[axis] + frame[length] / 2 - 0.01)];
      if (s) {
        let edge = frame[axis] + s * frame[length] / 2 + by[i];
        if (snapping) edge += this.#snap(axis, [{ at: edge }], edge, this.#others(this.#withContents([id])));
        const least = holds ? need[axis] + s * need[length] / 2 : ends[s < 0 ? 1 : 0] + s * need[length], to = s < 0 ? Math.floor(Math.min(edge, least) + 0.01) : Math.ceil(Math.max(edge, least) - 0.01);
        ends[s < 0 ? 0 : 1] = to;
      }
      if ((ends[1] - ends[0]) % 2) ends[s < 0 ? 0 : 1] += s < 0 ? -1 : 1;
      at.push((ends[0] + ends[1]) / 2); size.push(ends[1] - ends[0]);
    });
    this.#live = new Map([[id, { at, size }]]);
    this.#guides = [];
  }

  // The side across from the one in hand stays. Whole points: with an even size and a whole middle both edges are whole too.
  #resize(g, by, snapping) {
    const { box, id, side } = g, node = M.nodeOf(this.#flow, id), { least } = this.#scene.boxes.get(id), others = this.#others(new Set([id])), next = { ...box };
    ["x", "y"].forEach((axis, i) => {
      const length = i ? "h" : "w", s = side[i], floor = node.shape === "text" && i ? 0 : least[i];
      if (!s) { next[length] = node.size ? Math.max(node.size[i], least[i]) : evenUp(box[length]); next[axis] = Math.round(box[axis]); return; }
      const fixed = box[axis] - s * box[length] / 2;
      let edge = box[axis] + s * box[length] / 2 + by[i];
      if (snapping) edge += this.#snap(axis, [{ at: edge }], edge, others);
      next[length] = Math.max(evenUp(floor), even(s * (edge - fixed)), 2);
      next[axis] = Math.round(fixed + s * next[length] / 2);
    });
    if (node.shape === "circle") {
      const length = Math.max(side[0] ? next.w : 0, side[1] ? next.h : 0);
      next.w = next.h = length;
      if (side[0]) next.x = Math.round(box.x - side[0] * box.w / 2 + side[0] * length / 2);
      if (side[1]) next.y = Math.round(box.y - side[1] * box.h / 2 + side[1] * length / 2);
    }
    this.#live = new Map([[id, next]]);
    this.#guides = snapping ? this.#linesUp([next], others) : [];
  }

  #up(e) {
    const g = this.#gesture;
    if (!g || e.pointerId !== g.pointer) return;
    if (this.#frame) this.#step();
    const copy = this.#copy;
    this.#gesture = this.#latest = this.#copy = null;
    this.#guides = [];
    const line = this.#line, live = [...this.#live];
    if (!g.moved) { this.#line = null; this.#live.clear(); this.#tap(g, e); return; }
    if (!this.#now()) return;
    const spots = Object.fromEntries(live.filter(([, box]) => "x" in box).map(([id, { x, y }]) => [id, { at: [x, y] }]));
    if (copy) { this.#live = new Map(); this.#duplicate(copy, new Map(live), g); }
    else if (g.kind === "pan") { this.#mark(); return; }
    else if (g.kind === "draw") this.#putDrawn(g.band);
    else if (g.kind === "move") this.#place(spots, g.moves);
    else if (g.kind === "size" && this.#isArea(g.id)) this.#place({});
    else if (g.kind === "size") this.#place(Object.fromEntries(live.map(([id, { x, y, w, h }]) => [id, { at: [x, y], size: [w, h] }])));
    else if (g.kind === "end") {
      this.#line = null;
      if (line.target) this.#setArrow(this.#arrowIndex, g.end === "from" ? { from: line.target.id, leave: line.target.point } : { to: line.target.id, arrive: line.target.point });
    } else if (g.kind === "pull") {
      if (this.#mode?.kind === "arrow") this.#mode = null;
      const spot = this.#at(e), look = g.leave === "auto" ? {} : { leave: g.leave };
      if (line.target) { this.#line = null; this.#connect(g.id, line.target.id, { ...look, arrive: line.target.point }); }
      else if (inside(this.#box(g.id), spot, 6 / this.#scale)) this.#line = null;      // back where it came from
      else this.#offer(spot, e, { from: g.id, ...look });
    } else if (g.kind === "band") this.#choose([...this.#chosen]);
    this.#mark();
  }

  async #offer(spot, { clientX, clientY }, edge) {
    const what = await this.#drop.ask(clientX, clientY);
    this.#line = null;
    this.#layer.focus({ preventScroll: true });
    this.#mark();
    if (what && this.#now()) { this.#put(spot, { label: NEW[what], shape: what === "text" ? "text" : undefined }, edge); this.#write(); }
  }

  // A press that was no drag
  #tap({ kind, id, arrow, start, leave }, e) {
    if (kind === "pan") { this.#mark(); return; }
    if (this.#mode?.kind === "place") { this.#putNew(start); return; }
    if (this.#mode?.kind === "arrow") {      // from this box, to the next one that is pressed
      this.#mode = id === undefined && kind !== "pull" ? null : { kind: "connect", from: id, target: null };
      if (this.#mode) this.#choose([id]); else this.#mark();
      return;
    }
    if (this.#mode?.kind === "connect") {
      const { from } = this.#mode, target = this.#target(start, from);
      this.#mode = null;
      if (target) this.#connect(from, target.id, { arrive: target.point }); else this.#mark();
      return;
    }
    if (kind === "pull" && FACES[leave] && !leave.includes("-")) { this.#grow(id, leave); return; }
    if (kind === "pull" || kind === "size" || kind === "end") { this.#mark(); return; }
    const locked = id === undefined && arrow === undefined && this.#lockedAt(start);
    if (locked) {
      this.#last = null;
      if (!e.shiftKey) this.#choose([]);
      this.#sayLocked(locked, start);
      return;
    }
    if (id === undefined && arrow === undefined && !e.shiftKey) id = this.#areaAt(start) ?? undefined;      // in an area, and on nothing in it
    const what = id ?? arrow ?? null, twice = what !== null && this.#last?.what === what && e.timeStamp - this.#last.when < TWICE_MS;
    this.#last = { what, when: e.timeStamp };
    if (id !== undefined) this.#choose([id]); else if (arrow !== undefined) this.#choose([], arrow); else if (kind !== "band" || !e.shiftKey) this.#choose([]);
    if (twice) { this.#last = null; this.#write(); }
  }

  // What the chosen tool adds, at a point or over what was drawn with it
  #putNew(spot, size) {
    const { what } = this.#mode, shape = what === "box" ? undefined : what;
    this.#mode = null;
    if (what === "area") { this.#putArea(spot, size ?? AREA_SIZE, size ? this.#within({ x: spot[0], y: spot[1], w: size[0], h: size[1] }) : []); return; }
    if (this.#put(spot, { label: NEW[what], shape, size })) this.#write();
  }
  #putDrawn({ x, y, w, h }) {
    const [width, height] = [w, h].map((length) => Math.max(Math.round(length / GRID) * GRID, 16));
    this.#putNew([x, y], this.#mode.what === "text" ? [width, 10] : [width, height]);
  }

  // ---- areas ----
  // A new one, round what it holds or as it was drawn, and its title to be written
  #putArea(spot, size, holds) {
    const layer = this.#into, title = NEW.area, id = M.freshAreaId(this.#flow, title);
    if (layer === false) { this.#mark(); return; }
    const own = spot ? { at: spot.map((n) => Math.round(n)), size: size.map(even) } : {}, home = holds.length ? null : this.#areaAt(spot);
    this.#change((flow) => M.inTurn(flow, (now) => this.#pins(now), (now) => M.addArea(now, { id, title, holds, layer, ...own }), (now) => (home ? M.putIn(now, home, [id]) : [])));
    this.#choose([id]);
    this.#reveal(id);
    this.#write();
  }

  // ---- layers ----
  // The layer new things go into, as a thing says it: nothing for the first. The one in use, or the nearest that is seen and not
  // locked; false where there is none.
  get #into() {
    const { layers } = this.#flow, at = Math.max(0, layers.findIndex(({ name }) => name === this.#using));
    if (!layers.length) return undefined;
    const open = layers.flatMap((layer, i) => (layer.hidden || layer.locked ? [] : [i])).sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
    if (!open.length) { this.#layersOpen = true; this.#showLayers({ said: "Every layer is hidden or locked. Show or unlock one, and new things can go into it." }); return false; }
    return open[0] ? layers[open[0]].name : undefined;
  }
  // `said` stays until something else is done in the list, however often the chart is drawn anew
  #showLayers({ rename = null, said = this.#layersSaid } = {}) {
    this.#layersSaid = said;
    const flow = this.#flow, alone = !flow.layers.length, layers = alone ? [{ name: "Base", hidden: false, locked: false }] : flow.layers;
    const usable = flow.layers.some((layer) => !layer.hidden && !layer.locked), into = usable && this.#into;
    const things = [...flow.nodes, ...flow.areas, ...flow.edges].map((thing) => M.layerOf(flow, thing));
    this.#homeLayers();
    this.#layers.show({ alone, current: into || layers[usable || alone ? 0 : Math.max(0, layers.findIndex(({ name }) => name === this.#using))].name,
      layers: layers.map(({ name, hidden, locked }, i) => ({ name, hidden, locked, count: things.filter((at) => at === i).length })) }, { rename, said });
  }
  #layersSaid = "";
  #homeLayers() {
    const home = this.#panel() ?? this.#root, { el } = this.#layers;
    if (el.parentElement !== home && !el.contains(document.activeElement)) home.append(el);
  }
  #onLayers(what, name, value) {
    if (what === "close") { this.#layersOpen = false; this.#layers.hide(); this.#layer.focus({ preventScroll: true }); this.#mark(); return; }
    if (!this.#now()) return;
    const { layers } = this.#flow, i = layers.findIndex((layer) => layer.name === name);
    const how = { said: "" };
    if (what === "use") { if (!layers.length) return; if (layers[i] && !layers[i].hidden && !layers[i].locked) this.#using = name; else how.said = `“${name}” is ${layers[i]?.hidden ? "hidden" : "locked"}, so nothing new can go into it.`; }
    else if (what === "add") {
      let n = Math.max(1, layers.length) + 1;
      while (layers.some((layer) => layer.name === `Layer ${n}`)) n++;
      this.#using = how.rename = `Layer ${n}`;
      this.#change((flow) => M.addLayer(flow, `Layer ${n}`));
    } else if (what === "rename") {
      if (layers.some((layer) => layer.name === value)) how.said = `There is a layer called “${value}” already.`;
      else { if (this.#using === name) this.#using = value; this.#change((flow) => M.renameLayer(flow, name, value)); }
    } else if (what === "remove") {
      const below = layers[i ? i - 1 : 1].name;
      if (this.#using === name) this.#using = below;
      this.#change((flow) => M.removeLayer(flow, name));
      how.said = `“${name}” is deleted. What was in it is in “${below}” now.`;
    } else if (what === "move") {
      this.#using = (this.#into || layers[0].name);      // which the first may no longer be
      this.#change((flow) => M.moveLayer(flow, name, value));
    }
    else if (what === "hide") this.#change((flow) => M.hideLayer(flow, name, value), { soon: true });      // only Typst knows the key without it
    else if (what === "lock") this.#change((flow) => M.lockLayer(flow, name, value));
    this.#showLayers(how);
  }
  // What is chosen, and with an area what is in it, to a layer. An arrow that is in the front layer of its two ends, as a new one is,
  // goes on being that.
  #toLayer(name) {
    const i = this.#arrowIndex, ids = [...this.#withContents([...this.#chosen])];
    if (i >= 0) { this.#change((flow) => M.setLayer(flow, name, { edges: [i] })); return; }
    const flow = this.#flow, to = flow.layers.findIndex((layer) => layer.name === name), was = (id) => M.layerOf(flow, this.#thing(id)), now = (id) => (ids.includes(id) ? to : was(id)), follow = new Map();
    flow.edges.forEach((edge, k) => {
      const at = Math.max(was(edge.from), was(edge.to)), next = Math.max(now(edge.from), now(edge.to));
      if (next !== at && M.layerOf(flow, edge) === at) follow.set(next, [...follow.get(next) ?? [], k]);
    });
    this.#change((flow) => M.inTurn(flow, (now) => M.setLayer(now, name, { nodes: ids.filter((id) => !this.#isArea(id)), areas: ids.filter((id) => this.#isArea(id)) }),
      ...[...follow].map(([layer, edges]) => (now) => M.setLayer(now, flow.layers[layer].name, { edges }))));
  }
  // In front of the others of its layer, or behind them. A box's place in the list is one in the layout too, so they are all given theirs.
  #reorder(front) {
    const move = front ? M.toFront : M.toBack, i = this.#arrowIndex;
    if (i >= 0) { this.#change((flow) => move(flow, "edge", i)); return; }
    const things = [...this.#flow.nodes, ...this.#flow.areas].map(({ id }) => id).filter((id) => this.#chosen.has(id));
    this.#change((flow) => M.inTurn(flow, (now) => this.#pins(now), ...(front ? things : things.reverse()).map((id) => (now) => move(now, M.areaOf(now, id) ? "area" : "node", id))));
  }

  #cancel() {
    this.#copy = null;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#gesture = this.#mode = this.#line = null;
    this.#guides = [];
    this.#live.clear();
    this.#pushed = null;
    if (this.#drawn) this.#render();
  }

  // ---- the keyboard ----
  #key(e) {
    if (e.defaultPrevented || e.isComposing || !this.#drawn || !this.#root.checkVisibility() || e.target.closest(TYPED) || document.querySelector(BUSY)) return;
    const command = commandOf(e), { key } = e, bar = e.target !== this.#layer && e.target !== document.body;
    let done = false;
    if (command) done = this.#command(...command);
    else if (e.ctrlKey || e.metaKey || e.altKey) return;      // the host's, undo among them
    else if (key === " " && !bar) { this.#setSpace(true); done = true; }
    // a bar's own buttons have the arrows and Enter, and the page has Tab when the picture has not
    else if (bar ? ["Delete", "Escape"].includes(key) : e.target === this.#layer || key !== "Tab") done = this.#handle(key, e.shiftKey);
    if (done) { e.preventDefault(); e.stopPropagation(); }
  }

  // A command by its name, from a key or a button of the chart's: whether there was anything for it to do.
  #command(name, value) {
    if (this.#gesture || this.#words || !this.#now()) return false;
    const ids = [...this.#chosen], what = { add: "box", ellipse: "ellipse", diamond: "diamond", text: "text", area: "area" }[name];
    const enter = (mode) => { this.#nudged(); this.#line = null; this.#mode = mode; this.#layer.focus({ preventScroll: true }); if (mode?.kind === "place") this.#choose([]); else this.#mark(); return true; };
    if (what === "area" && ids.length) { this.#nudged(); this.#mode = null; this.#putArea(null, null, this.#outermost(ids)); return true; }
    if (what) return enter({ kind: "place", what });
    if (name === "layers") { this.#layersOpen = !this.#layersOpen; if (this.#layersOpen) this.#showLayers(); else this.#layers.hide(); this.#mark(); return true; }
    if ((name === "front" || name === "back") && (ids.length || this.#arrow !== null)) { this.#nudged(); this.#reorder(name === "front"); return true; }
    if (name === "select") return enter(null);
    if (name === "pan") return enter({ kind: "pan" });
    if (name === "arrow") return enter(ids.length === 1 ? { kind: "connect", from: ids[0], target: null } : { kind: "arrow" });
    if (name === "keys") { this.#keys.show(document.body); return true; }
    if (name === "all") { const all = [...this.#scene.areas.keys(), ...this.#scene.boxes.keys()].filter((id) => this.#free(id)); if (all.length) this.#choose(all); return all.length > 0; }
    if (name === "fit") { this.#fit(this.#drawn.view, 1, true); return true; }
    if (!ids.length) return false;
    this.#nudged();
    if (name === "fit-chosen") this.#fit(frameOf(ids.map((id) => this.#box(id))), 2);
    else if (name === "duplicate") { const hand = this.#inHandOf(ids); this.#duplicate(this.#copied(hand), this.#shifted(hand, [4 * GRID, 4 * GRID]), hand); }
    else if (name === "align" && ids.length > 1) this.#align(value);
    else if (name === "grow" && ids.length === 1 && !this.#isArea(ids[0])) this.#grow(ids[0], value);
    else return false;
    return true;
  }

  // ---- copies ----
  #copy = null;      // [{ id, as }] while what is dragged is a copy, and what it was taken from stays
  #copied(g) {      // a copy's name is that of what it was taken from, and the next number
    if (g.copies) return g.copies;
    const taken = new Set([...this.#flow.nodes, ...this.#flow.areas].map((one) => one.id));
    return g.copies = [...this.#withContents(g.items)].filter((id) => g.boxes.has(id) || this.#isArea(id)).map((id) => {
      const base = id.replace(/-\d+$/, "");
      let i = 2;
      while (taken.has(`${base}-${i}`)) i++;
      taken.add(`${base}-${i}`);
      return { id, as: `${base}-${i}` };
    });
  }
  #withCopies(moves) {      // the chart as it would be with them, for the picture
    const g = this.#gesture, names = new Map(this.#copy.map(({ id, as }) => [id, as])), { nodes, edges, areas } = this.#flow, twins = (list) => list.filter((one) => names.has(one.id)).map((one) => ({ ...one, id: names.get(one.id) }));
    const held = (id) => g.items.some((item) => this.#isArea(item) && M.heldBy(this.#flow, item).includes(id));
    g.flow ??= { ...this.#flow, nodes: [...nodes, ...twins(nodes).map((node) => ({ ...node, placed: true }))],
      areas: [...areas, ...twins(areas).map((area) => ({ ...area, holds: area.holds.filter((id) => names.has(id)).map((id) => names.get(id)) }))].map((area) => ({ ...area, holds: [...area.holds, ...g.items.filter((id) => names.has(id) && !held(id) && area.holds.includes(id)).map((id) => names.get(id))] })),
      edges: [...edges, ...edges.filter((edge) => names.has(edge.from) && names.has(edge.to)).map((edge) => ({ ...edge, from: names.get(edge.from), to: names.get(edge.to) }))] };
    return [this.#rehomed(g.flow, new Map([...moves].filter(([id]) => names.has(id)).map(([id, home]) => [names.get(id), home]))), new Map([...this.#live].map(([id, box]) => [names.get(id), box]))];
  }
  // Copies of what is in hand, where `places` has them, each in the area of what it is a copy of, or where `moves` says
  #duplicate(copies, places, { items, moves = nothing }) {
    const names = new Map(copies.map(({ id, as }) => [id, as])), at = (id) => { const own = places.get(id); return own && ("x" in own ? [own.x, own.y] : own.at); };
    const [areas, boxes] = [true, false].map((area) => copies.filter(({ id }) => this.#isArea(id) === area).map((copy) => ({ ...copy, at: at(copy.id) })));
    const homes = items.filter((id) => names.has(id)).map((id) => [names.get(id), moves.has(id) ? moves.get(id) : M.holderOf(this.#flow, id)?.id ?? null]).filter(([, home]) => home !== null);
    this.#change((flow) => (areas.length || homes.length
      ? M.inTurn(flow, (now) => [...M.copyNodes(now, boxes, areas), ...this.#pins(now)], ...homes.map(([as, home]) => (now) => M.putIn(now, home, [as]))) : [...M.copyNodes(flow, boxes), ...this.#pins(flow)]));
    this.#choose(items.filter((id) => names.has(id)).map((id) => names.get(id)));
  }

  // The layout lays it out, that way: a place given by hand would go on standing, and the direction change nothing. Sizes stay.
  #arrange(dir) {
    const placed = (list) => list.filter((one) => one.placed).map(({ id }) => id);
    this.#arranged = this.#change((flow) => [...M.place(flow, Object.fromEntries(placed(flow.nodes).map((id) => [id, { at: null }]))), ...placed(flow.areas).map((id) => M.setArea(flow, id, { at: null })), ...M.setDirection(flow, dir)], { soon: true });
  }

  // Boxes in line by an edge or their middles, by what they are together. Whole points, and one number for all of them.
  #align(how) {
    const boxes = new Map(this.#outermost([...this.#chosen]).map((id) => [id, this.#box(id)])), { x, y, w, h } = frameOf([...boxes.values()]);
    const to = { left: (box) => [x - w / 2 + box.w / 2, box.y], centre: (box) => [x, box.y], top: (box) => [box.x, y - h / 2 + box.h / 2], middle: (box) => [box.x, y] }[how];
    this.#live = new Map([...boxes].flatMap(([id, box]) => {      // an area with what is in it
      const [left, top] = to(box);
      return this.#isArea(id) ? [...this.#shifted(this.#inHandOf([id]), [left - box.x, top - box.y])] : [[id, { ...box, x: left, y: top }]];
    }));
    this.#place(Object.fromEntries([...this.#live].filter(([, box]) => "x" in box).map(([id, box]) => [id, { at: [box.x, box.y] }])));
  }

  // A box like this one on a side of it, joined to it, or an arrow to the box that is there already
  #grow(id, side) {
    const box = this.#box(id), [dx, dy] = FACES[side], node = M.nodeOf(this.#flow, id), others = [...this.#scene.boxes].filter(([other]) => other !== id);
    const gap = GAPS[(this.#flow.dir === "right" || this.#flow.dir === "left") === !!dx ? 0 : 1], axis = dx ? "x" : "y", side1 = dx ? "w" : "h", across = dx ? "y" : "x", side2 = dx ? "h" : "w";
    const away = ([, other]) => (other[axis] - box[axis]) * (dx || dy) - (other[side1] + box[side1]) / 2;      // from edge to edge
    const [there] = others.filter((other) => Math.abs(other[1][across] - box[across]) < (other[1][side2] + box[side2]) / 2 && away(other) > -1 && away(other) < 2 * gap + box[side1]).sort((a, b) => away(a) - away(b));
    if (there) { this.#connect(id, there[0], {}); return; }
    const piece = this.#flow.kit?.pieces.find((p) => p.id === node.kind), spot = { ...box, x: box.x + dx * (box.w + gap), y: box.y + dy * (box.h + gap) };
    const home = M.holderOf(this.#flow, id)?.id ?? null;
    const taken = () => this.#strange([spot.x, spot.y], [spot.w, spot.h], home) || others.some(([, other]) => Math.abs(other.x - spot.x) < (other.w + spot.w) / 2 + 8 && Math.abs(other.y - spot.y) < (other.h + spot.h) / 2 + 8);
    for (let i = 0; i < 100 && taken(); i++) spot[across] += GRID * 3;
    const own = { label: piece?.name ?? (node.shape === "text" ? NEW.text : NEW.box), ...(node.parts.shape && { shape: node.shape }), ...(node.parts.colour && { colour: node.colour }), ...("size" in node.keys && { size: node.size }), keys: node.kind ? { kind: node.kind } : {} };
    this.#put([spot.x, spot.y], { ...own, at: [Math.round(spot.x), Math.round(spot.y)] }, { from: id }, home);
  }

  // ---- what is in view ----
  // Moves what is seen by so many pixels: by scrolling, and by moving the picture in its place where that is at its end
  #pan(by) {
    const was = this.#where;
    this.#scroll(by);
    const left = [by[0] - this.#where.left + was.left, by[1] - this.#where.top + was.top];
    if (left.some((far) => Math.abs(far) > 0.5)) this.#shift(left); else this.#mark();
  }
  // Brings a part of the chart to the middle of the view, as large as it can be there but for `most` times its own size.
  // `corner`: the part is given by its corner, as the whole picture is.
  #fit(part, most, corner = false) {
    const frame = corner ? { x: part.x + part.w / 2, y: part.y + part.h / 2, w: part.w, h: part.h } : part, seen = this.#window(), svg = this.#svg, zoom = this.#scale / this.#zoom || 1;
    const scale = Math.max(0.2, Math.min(most * PT, (seen.right - seen.left - 2 * MARGIN) / frame.w, (seen.bottom - seen.top - 2 * MARGIN) / frame.h));
    this.#touched = true;
    this.#picture.classList.add("held");
    Object.assign(svg.style, { width: `${this.#drawn.view.w * scale / zoom}px`, maxWidth: "none", margin: svg.style.margin || "0" });
    this.refresh();
    for (let i = 0; i < 2; i++) {
      const at = this.#onScreen(frame);
      this.#pan([(seen.left + seen.right) / 2 - at[0], (seen.top + seen.bottom) / 2 - at[1]]);
    }
  }

  #handle(key, shift) {      // whether it was one of ours
    this.#last = null;
    if (key === "Escape") {
      if (this.#gesture || this.#mode || this.#line || this.#live.size) { this.#cancel(); return true; }
      if (!this.#chosen.size && this.#arrow === null && this.#locked.hidden) return false;
      this.#choose([]);
      this.#layer.focus({ preventScroll: true });
      return true;
    }
    if (this.#gesture || !this.#now()) return false;
    if (key === "Tab") {
      const connecting = this.#mode?.kind === "connect", ids = [...this.#flow.nodes, ...this.#flow.areas].map(({ id }) => id).filter((id) => this.#box(id) && (connecting ? id !== this.#mode.from : this.#free(id)));
      const at = ids.indexOf(connecting ? this.#mode.target : [...this.#chosen].at(-1)), next = at < 0 ? (shift ? ids.length - 1 : 0) : at + (shift ? -1 : 1);
      if (!ids[next]) return false;      // past the last box, on to what comes after the picture
      this.#nudged();
      if (connecting) { this.#mode.target = ids[next]; this.#pull(this.#mode.from, "auto", this.#middle(ids[next])); this.#said.textContent = `To ${this.#called(ids[next])}: Enter`; this.#mark(); } else this.#choose([ids[next]]);
      return true;
    }
    if (key === "Enter" && this.#mode?.kind === "connect") {
      const { from, target } = this.#mode;
      this.#mode = this.#line = null;
      if (target) this.#connect(from, target, {}); else this.#mark();
      return true;
    }
    if (this.#mode) return false;
    if ((key === "Enter" || key === "F2") && (this.#chosen.size === 1 || this.#arrow !== null)) { this.#nudged(); this.#write(); return true; }
    if ((key === "Delete" || key === "Backspace") && (this.#chosen.size || this.#arrow !== null)) { this.#nudged(); this.#delete(); return true; }
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (!way || !this.#chosen.size) return false;
    const step = shift ? 1 : STEP;
    this.#pushed ??= { hand: this.#inHandOf([...this.#chosen]), by: [0, 0] };
    this.#pushed.by = this.#pushed.by.map((far, i) => far + way[i] * step);
    this.#live = this.#shifted(this.#pushed.hand, this.#pushed.by);
    clearTimeout(this.#nudge);
    this.#nudge = setTimeout(() => this.#nudged(), 600);
    this.#follow();
    return true;
  }
  #pushed = null;      // what the arrow keys move, and how far they have
  // The keys let go: however long one was held, it is one edit
  #nudged() {
    clearTimeout(this.#nudge);
    this.#pushed = null;
    if (this.#gesture || !this.#live.size || !this.#now()) return;
    this.#place(Object.fromEntries([...this.#live].filter(([, box]) => "x" in box).map(([id, { x, y }]) => [id, { at: [x, y] }])));
  }

  // ---- writing a label where it stands ----
  #write() {
    const i = this.#arrowIndex, id = i < 0 ? [...this.#chosen][0] : null;
    if (this.#words || (i < 0 && !id)) return;
    const node = id && this.#thing(id), area = !!id && this.#isArea(id), was = node ? this.#called(id) : this.#flow.edges[i].label, name = this.#arrow, el = make("textarea", { className: "flow-words", value: "", rows: 1, spellcheck: true });
    el.setAttribute("aria-label", area ? "Title of the boundary" : node ? "Name of the box" : "Words on the arrow");
    el.value = was;
    let open = true;
    const close = (keep) => {
      if (!open) return;
      open = false;
      this.#words = null;
      el.remove();
      const text = el.value.trim();
      if (keep && text !== was && (text || node?.shape !== "text")) {      // empty text could not be clicked on again
        this.#change((flow) => {
          if (area) return M.areaOf(flow, id) ? M.renameArea(flow, id, text) : [];
          if (node) return M.nodeOf(flow, id) ? M.rename(flow, id, text) : [];
          const at = flow.edges.findIndex((_, i, edges) => nameOf(edges, i) === name);
          return at < 0 ? [] : M.setEdge(flow, at, { label: text });
        });
      } else this.#mark();
    };
    el.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape") || (e.key === "Enter" && e.shiftKey)) return;
      e.preventDefault();
      close(e.key === "Enter");
      this.#layer.focus({ preventScroll: true });
    });
    // done when the focus is elsewhere, but not when the host has only put the picture and this with it in a new element
    el.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== el) close(true); }));
    const part = area ? this.#scene.areas.get(id)?.title : node ? this.#box(id) : (() => { const { label, middle } = this.#scene.arrows.get(name) ?? {}; return label ?? (middle && { x: middle[0], y: middle[1], w: 0, h: 0 }); })();
    if (!part) return;
    this.#words = { el, close };
    this.#root.append(el);
    const { view } = this.#drawn, zoom = this.#root.offsetWidth / view.w, width = Math.max(part.w * zoom, 120), height = Math.max(part.h * zoom, 28);
    Object.assign(el.style, { left: (part.x - view.x) * zoom - width / 2 + "px", top: (part.y - view.y) * zoom - height / 2 + "px", width: width + "px", minHeight: height + "px" });
    if (area) Object.assign(el.style, { left: (part.x - part.w / 2 - view.x) * zoom - 5 + "px", textAlign: "left" });
    this.#mark();
    el.focus({ preventScroll: true });
    el.select();
  }
}
