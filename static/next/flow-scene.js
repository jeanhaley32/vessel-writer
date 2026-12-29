// The picture of a flowchart while it is being edited: Typst's own drawing, with what the source says differently by now shown
// in it at once. A box that moved is its drawn group moved; one that was resized, renamed or made is drawn here, by
// flow-shape.js and flow-route.js, close enough to what Typst will draw that taking its next drawing over is hardly seen.
// It is told what the chart is, not what changed: whatever is as it was drawn is left, or put back, as it was drawn.
import { colourOf } from "./flow-model.js?v=2J";
import { LABEL, LEADING, CAPS, TEXT_ROOM, WORDS, heightOf, leastFor, outline, roomIn, wordsBelow } from "./flow-shape.js?v=1E";
import { Routes, lengthOf, pointAt, trace } from "./flow-route.js?v=1E";

const SVG = "http://www.w3.org/2000/svg";
const FONT = '"Libertinus Serif", "Linux Libertine O", "Linux Libertine", "Crimson Text", Cambria, Georgia, serif';      // Typst's own comes first, if the reader has it
const draw = (tag, props = {}) => { const el = document.createElementNS(SVG, tag); for (const [key, value] of Object.entries(props)) el.setAttribute(key, value); return el; };
const close = (a, b) => Math.abs(a - b) < 0.05;
const tint = (colour) => `color-mix(in srgb, var(--dia-${colour}) 16%, var(--paper))`;      // house.typ's
const DASHES = { dashed: () => "3 3", dotted: (width) => `${width} 2` };

let pen = null;
function widthOf(text, size) {
  pen ??= document.createElement("canvas").getContext("2d");
  pen.font = `100px ${FONT}`;
  return pen.measureText(text).width * size / 100;
}

export class Scene {
  #blank;      // the picture of an empty chart
  #seen; #flow; #nodes = new Map(); #arrows = new Map(); #under; #over; #stretch;
  #made = new Map();      // what is drawn here: "node:id" or "edge:name" -> { key, el, … }

  // `seen` is readPicture's reading of the drawing, `flow` the chart it was drawn from, and `nameOf(edges, i)` an arrow's name.
  constructor(svg, seen, flow, nameOf) {
    this.svg = svg; this.#seen = seen; this.#flow = flow; this.nameOf = nameOf;
    flow.nodes.forEach((node, i) => this.#nodes.set(node.id, { ...seen.nodes[i], node }));
    flow.edges.forEach((edge, i) => this.#arrows.set(nameOf(flow.edges, i), { drawn: seen.edges[i], edge }));
    this.#blank = flow.nodes.length ? [] : [...svg.children].filter((el) => el.localName !== "defs");
    const at = `translate(${seen.origin.join(" ")})`, first = seen.nodes.find((node) => node.els.outline.length)?.els.outline[0];
    this.#under = draw("g", { transform: at, class: "live" });
    this.#over = draw("g", { transform: at, class: "live" });
    seen.main.insertBefore(this.#under, first ?? null);      // arrows end under the boxes
    seen.main.append(this.#over);
    svg.style.overflow = "visible";      // nothing is cut off where the old drawing ended
    // how much wider or narrower Typst's letters are than the ones here, over all the labels there are
    let theirs = 0, mine = 0;
    for (const { node, least } of this.#nodes.values()) {
      if (!node.label || node.drawn || node.label.includes("\n") || (node.shape === "text" && node.size)) continue;
      theirs += roomIn(node.shape, least)[0]; mine += widthOf(node.label, WORDS);
    }
    this.#stretch = mine && theirs / mine > 0.7 && theirs / mine < 1.4 ? theirs / mine : 1;
  }

  // Takes everything out of a drawing again, for it to be read as it came
  forget(svg) {
    if (svg !== this.svg) return;
    for (const el of this.#blank) el.style.display = "";
    this.#under.remove(); this.#over.remove();
    for (const { el } of this.#made.values()) el.remove();
    for (const { els } of this.#nodes.values()) for (const el of [...els.outline, els.words]) { this.#move(el, 0, 0); el.style.fill = el.style.stroke = ""; for (const use of el.querySelectorAll("use")) use.style.fill = ""; }
    for (const { drawn } of this.#arrows.values()) if (drawn) for (const el of [...drawn.els.strokes, drawn.els.words]) this.#move(el, 0, 0);
  }

  // Lets a box come from elsewhere
  glide(id, frames, how) {
    const base = this.#nodes.get(id);
    for (const el of [...base?.els.outline ?? [], base?.els.words, this.#made.get("box:" + id)?.el, this.#made.get("words:" + id)?.el]) el?.animate(frames, how);
  }

  #measure(text, size) { return widthOf(text, size) * this.#stretch; }

  // The lines of a box's words, and the room they take
  #setWords(node) {
    const base = this.#nodes.get(node.id), wraps = node.shape === "text" && !!node.size, lines = node.label.split("\n");
    if (base && base.node.label === node.label && !base.node.drawn && !wraps && !(base.node.shape === "text" && base.node.size)) {
      const [w, h] = base.node.shape === "circle" ? [this.#widest(lines, WORDS), heightOf(lines.length, WORDS)] : roomIn(base.node.shape, base.least);
      return { lines, size: [w, h] };
    }
    if (!wraps) return { lines, size: [this.#widest(lines, WORDS), heightOf(lines.length, WORDS)] };
    const longest = Math.max(0, ...node.label.split(/\s+/).map((word) => this.#measure(word, WORDS))), room = Math.max(node.size[0] - TEXT_ROOM, longest), out = [];
    for (const line of lines) {
      let now = "";
      for (const word of line.split(/\s+/)) { if (now && this.#measure(`${now} ${word}`, WORDS) > room + 0.01) { out.push(now); now = word; } else now = now ? `${now} ${word}` : word; }
      out.push(now);
    }
    return { lines: out, size: [longest + TEXT_ROOM, heightOf(out.length, WORDS)] };
  }
  #widest(lines, size) { return Math.max(0, ...lines.map((line) => this.#measure(line, size))); }

  // A box of the chart as it now is: its place, size and least size. `held` has it where a drag has it.
  box(node, held) {
    const shape = node.drawn ? "rect" : node.shape;      // a piece with a drawing of its own is as large as that, and arrows take it for a box
    const base = this.#nodes.get(node.id), like = base?.node, same = base && like.label === node.label && like.shape === node.shape && like.drawn === node.drawn;
    const wraps = node.shape === "text" && (node.size || like?.size), size = held ? [held.w, held.h] : node.size, shown = wraps && size ? { ...node, size } : node;
    // words that wrap are set here once their width is another; until then they are as they were drawn
    const words = same && (!wraps || (size && like.size && close(Math.max(size[0], base.least[0]), base.w))) ? null : this.#setWords(shown);
    const least = words ? leastFor(shape, words.size) : base.least;
    let [w, h] = size ? [Math.max(size[0], least[0]), Math.max(size[1], least[1])] : least;
    if (shape === "circle") w = h = Math.max(w, h);
    const [x, y] = held ? [held.x, held.y] : node.at ?? (base ? [base.x, base.y] : [0, 0]);
    return { x, y, w, h, size: [w, h], least, shape, sized: !!size, words, placed: !!held || node.placed || !!like?.placed || !base };
  }

  #named = null; #names = null;      // the arrows' names in the chart last shown
  // Shows the chart `flow`, with the boxes of `held` (id -> { x, y, w, h }) where a drag has them.
  show(flow, held = new Map()) {
    // a box written in the source with no place yet waits for the layout, and its arrows with it
    const nodes = flow.nodes.filter((node) => this.#nodes.has(node.id) || node.at || held.has(node.id));
    const used = new Set(), index = new Map(nodes.map((node, i) => [node.id, i])), boxes = nodes.map((node) => this.box(node, held.get(node.id)));
    nodes.forEach((node, i) => this.#showNode(node, boxes[i], used));
    for (const [id, base] of this.#nodes) if (!index.has(id)) { this.#hide([...base.els.outline, base.els.words]); this.#last.delete(id); }
    if (this.#named !== flow) { this.#named = flow; this.#names = new Map(flow.edges.map((edge, i) => [edge, this.nameOf(flow.edges, i)])); }
    for (const el of this.#blank) el.style.display = nodes.length ? "none" : "";
    const names = this.#names, edges = flow.edges.filter((edge) => index.has(edge.from) && index.has(edge.to));
    const chart = { dir: flow.dir, nodes: boxes, edges: edges.map((edge) => ({ a: index.get(edge.from), b: index.get(edge.to), leave: edge.leave, arrive: edge.arrive, tell: this.#tell(edge, names.get(edge)) })) };
    const routes = new Routes(chart);
    this.arrows = new Map(edges.map((edge, i) => [names.get(edge), this.#showArrow(names.get(edge), edge, i, routes, chart, used)]));
    for (const [name, { drawn }] of this.#arrows) if (drawn && !this.arrows.has(name)) this.#hide([...drawn.els.strokes, drawn.els.words]);
    for (const [name, { el }] of this.#made) if (!used.has(name)) { el.remove(); this.#made.delete(name); }
    for (const id of this.#last.keys()) if (!index.has(id)) this.#last.delete(id);
    this.boxes = new Map(nodes.map((node, i) => [node.id, boxes[i]]));
    return this;
  }

  #tell(edge, name) {
    if (!edge.label) return null;
    const base = this.#arrows.get(name);
    if (base?.drawn?.label && base.edge.label === edge.label) return [base.drawn.label.w, base.drawn.label.h];
    const lines = edge.label.split("\n");
    return [this.#widest(lines, LABEL), heightOf(lines.length, LABEL)];
  }

  // Something of the drawing, moved by so much, or as it was
  #move(el, dx, dy) {
    if (!el) return;
    if (el.flowAt === undefined) el.flowAt = el.getAttribute("transform");
    el.style.display = "";
    const still = close(dx, 0) && close(dy, 0), to = still ? el.flowAt : `translate(${dx} ${dy}) ${el.flowAt ?? ""}`;
    if (el.getAttribute("transform") !== to) { if (to === null) el.removeAttribute("transform"); else el.setAttribute("transform", to); }
  }
  #hide(els) { for (const el of els) if (el) el.style.display = "none"; }
  // An element made here, and whether it has to be drawn again because `key` is another. In the layer, or right before `before`.
  #own(name, key, used, layer, before = null) {
    used.add(name);
    let own = this.#made.get(name);
    if (!own) { own = { key: null, el: draw("g") }; layer.insertBefore(own.el, before); this.#made.set(name, own); }
    const fresh = own.key !== key;
    own.key = key;
    return [own.el, fresh];
  }

  #showNode(node, box, used) {
    // a drag shows the whole chart again for each frame, and most of it has not changed
    const key = [box.x, box.y, box.size, box.least, node.shape, node.drawn, node.colour, node.label, box.words?.lines.join("\n")].join("|"), last = this.#last.get(node.id);
    if (last?.key === key) { for (const name of last.names) used.add(name); return; }
    const names = new Set();
    this.#paintNode(node, box, names);
    for (const name of names) used.add(name);
    this.#last.set(node.id, { key, names });
  }
  #last = new Map();

  #paintNode(node, box, used) {
    const base = this.#nodes.get(node.id), { x, y, shape, least, size, words } = box, colour = colourOf(node), text = shape === "text";
    if (node.drawn && base?.node.drawn && base.node.label === node.label) { this.#move(base.els.words, x - base.x, y - base.y); return; }      // Typst's drawing of it, as it is
    const old = base && (base.node.drawn ? "rect" : base.node.shape), inked = base && colourOf(base.node) === colour && (base.node.shape === "text") === text;
    const shaped = base && !base.node.drawn && old === shape && close(base.w, size[0]) && close(base.h, size[1]) && close(base.least[0], least[0]) && close(base.least[1], least[1]);
    if (shaped) base.els.outline.forEach((el, i) => {
      this.#move(el, x - base.x, y - base.y);
      el.style.fill = inked || i ? "" : tint(colour);
      el.style.stroke = inked ? "" : `var(--dia-${colour})`;
    });
    else {
      if (base) this.#hide(base.els.outline);
      if (!text) {      // in the place of the drawn one, under its words
        const line = outline(shape, least, size), [ox, oy] = base ? this.#seen.origin : [0, 0];
        const [el, fresh] = this.#own("box:" + node.id, [line.d, line.ring, colour].join(), used, base ? this.#seen.main : this.#over, base?.els.words);
        el.setAttribute("transform", `translate(${ox + x} ${oy + y})`);
        if (fresh) el.replaceChildren(...[line.d, line.ring].filter(Boolean).map((d, i) => { const path = draw("path", { d }); path.style.cssText = `fill: ${i ? "none" : tint(colour)}; stroke: var(--dia-${colour}); stroke-width: 1`; return path; }));
      }
    }
    // the words as Typst drew them go along for as long as they say the same in the same lines
    const below = wordsBelow(shape, least, size), ink = text && colour ? `var(--dia-${colour})` : "var(--ink)";
    if (base && base.node.label === node.label && !base.node.drawn && (!words || !(text && node.size) && !(base.node.shape === "text" && base.node.size))) {
      this.#move(base.els.words, x - base.x, y + below - base.y - wordsBelow(base.node.shape, base.least, [base.w, base.h]));
      for (const use of base.els.words.querySelectorAll("use")) use.style.fill = inked ? "" : ink;
    } else {
      if (base) this.#hide([base.els.words]);
      this.#write("words:" + node.id, words.lines, WORDS, x, y + below, ink, used);
    }
  }

  #write(name, lines, size, x, y, fill, used) {
    const [el, fresh] = this.#own(name, JSON.stringify([lines, size, fill]), used, this.#over);
    el.setAttribute("transform", `translate(${x} ${y})`);
    if (!fresh) return;
    const top = -heightOf(lines.length, size) / 2 + size * CAPS;
    el.replaceChildren(...lines.map((line, i) => {
      const text = draw("text", { x: 0, y: top + i * size * (CAPS + LEADING), "text-anchor": "middle" });
      text.textContent = line;
      if (line.length > 1) { text.setAttribute("textLength", this.#measure(line, size)); text.setAttribute("lengthAdjust", "spacingAndGlyphs"); }
      text.style.cssText = `font: ${size}px ${FONT}; fill: ${fill}; white-space: pre`;
      return text;
    }));
  }

  // The arrow as it now is, { d, heads, path, middle, label } in points, or null for one that is not drawn
  #showArrow(name, edge, k, routes, chart, used) {
    const base = this.#arrows.get(name), drawn = base?.drawn, was = base?.edge, tell = chart.edges[k].tell;
    const { a, b } = chart.edges[k], from = chart.nodes[a], to = chart.nodes[b], look = { heads: edge.heads, width: edge.width, leave: edge.leave, arrive: edge.arrive, from, to, tell };
    const still = (box, id) => { const it = this.#nodes.get(id); return it && close(it.x, box.x) && close(it.y, box.y) && close(it.w, box.w) && close(it.h, box.h) && (it.node.drawn ? "rect" : it.node.shape) === box.shape; };
    let line = null, moved = true;
    if (drawn && was.leave === edge.leave && was.arrive === edge.arrive) {
      const full = drawn.full ??= this.#uncut(drawn.way, was), byHand = was.leave !== "auto" || was.arrive !== "auto" || [edge.from, edge.to].some((id) => this.#nodes.get(id)?.node.placed);
      moved = !still(from, edge.from) || !still(to, edge.to);
      const label = drawn.label && was.label === edge.label ? [drawn.label.x, drawn.label.y] : tell && this.#besideOf(full, tell, routes.across);
      if (byHand ? !moved && this.#sameWay(name, routes, k) : routes.keeps(k, full)) {
        // kept, but up to where a box now ends that has another size
        const key = [edge.heads, edge.width, label].join();
        if (moved) line = trace({ drawn: true, points: [[from.x, from.y], ...full, [to.x, to.y]], bend: 0, label }, look);
        else { if (drawn.kept?.key !== key) drawn.kept = { key, line: trace({ label }, look, full) }; line = drawn.kept.line; }
      }
    }
    const asDrawn = !!line && !moved && was.heads === edge.heads && was.width === edge.width && was.line === edge.line && was.colour === edge.colour;
    if (!line) { const way = routes.way(k); line = way && trace(way, look); }
    if (!line) { if (drawn) this.#hide([...drawn.els.strokes, drawn.els.words]); return null; }
    if (drawn) for (const el of drawn.els.strokes) el.style.display = asDrawn ? "" : "none";
    if (!asDrawn) {
      const [el, fresh] = this.#own("arrow:" + name, [line.d, line.heads, edge.line, edge.width, edge.colour].join(), used, this.#under);
      if (fresh) {
        const [shaft, heads] = el.childNodes.length ? el.childNodes : [draw("path"), draw("path")];
        if (!el.childNodes.length) el.append(shaft, heads);
        shaft.setAttribute("d", line.d); heads.setAttribute("d", line.heads);
        const paint = `fill: none; stroke: ${edge.colour === null ? "var(--ink-soft)" : `var(--dia-${((edge.colour - 1) % 6 + 6) % 6 + 1})`}; stroke-width: ${edge.width}; stroke-linecap: round; stroke-linejoin: round`;
        shaft.style.cssText = paint + (DASHES[edge.line] ? `; stroke-dasharray: ${DASHES[edge.line](edge.width)}` : "");
        heads.style.cssText = paint;
      }
    }
    if (drawn?.els.words && was.label === edge.label && line.label) this.#move(drawn.els.words, line.label[0] - drawn.label.x, line.label[1] - drawn.label.y);
    else {
      if (drawn) this.#hide([drawn.els.words]);
      if (tell) this.#write("word:" + name, edge.label.split("\n"), LABEL, ...line.label, "var(--ink-soft)", used);
    }
    return { ...line, middle: pointAt(line.path, lengthOf(line.path) / 2), label: tell && line.label ? { x: line.label[0], y: line.label[1], w: tell[0], h: tell[1] } : null };
  }
  // Whether an arrow between two boxes that stayed has the way it had: another box may have come into it, or left it
  #sameWay(name, routes, k) {
    const { nodes, edges, dir } = this.#flow, index = new Map(nodes.map((node, i) => [node.id, i]));
    this.#before ??= new Routes({ dir, nodes: nodes.map((node) => this.box(node)),
      edges: edges.map((edge, i) => ({ a: index.get(edge.from), b: index.get(edge.to), leave: edge.leave, arrive: edge.arrive, tell: this.#tell(edge, this.nameOf(edges, i)) })) });
    const points = (way) => way && [way.bend, ...way.points.flat().map((n) => Math.round(n * 20))].join();
    if (!this.#ways.has(name)) this.#ways.set(name, points(this.#before.way(edges.findIndex((_, i) => this.nameOf(edges, i) === name))));
    return this.#ways.get(name) === points(routes.way(k));
  }
  #before = null; #ways = new Map();      // the ways the arrows were drawn with

  // The drawn line with the half stroke back that it stops short of a head's tip
  #uncut(way, { heads, width }) {
    const longer = (path) => { const [p, q] = path, step = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; return [[p[0] + (p[0] - q[0]) / step * width / 2, p[1] + (p[1] - q[1]) / step * width / 2], ...path]; };
    if (heads === "start" || heads === "both") way = longer(way);
    if (heads === "end" || heads === "both") way = longer([...way].reverse()).reverse();
    return way;
  }
  #besideOf(path, tell, across) {      // words that are new on an arrow that keeps its way
    const half = lengthOf(path) / 2, [x, y] = pointAt(path, half), [px, py] = pointAt(path, half - 1), dx = Math.abs(x - px), dy = Math.abs(y - py);
    return dx >= dy ? [x, y - (tell[1] / 2 + 3 + dy / (dx || 1) * tell[0] / 2)] : [x + (tell[0] / 2 + 3 + dx / dy * tell[1] / 2), y];
  }
}
