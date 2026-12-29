// The picture of a flowchart while it is being edited: Typst's own drawing, with what the source says differently by now shown
// in it at once. A box that moved is its drawn group moved; one that was resized, renamed or made is drawn here, by
// flow-shape.js and flow-route.js, close enough to what Typst will draw that taking its next drawing over is hardly seen.
// It is told what the chart is, not what changed: whatever is as it was drawn is left, or put back, as it was drawn.
import { colourOf, heldBy, hiddenOf, holderOf, layerOf } from "./flow-model.js?v=6T";
import { LABEL, LEADING, CAPS, TEXT_ROOM, WORDS, frameFor, heightOf, heldIn, leastFor, outline, roomIn, titleSpot, wordsBelow } from "./flow-shape.js?v=3S";
import { Routes, lengthOf, passes, pointAt, trace } from "./flow-route.js?v=3S";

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

const byHandOf = (edge, areas) => edge.leave !== "auto" || edge.arrive !== "auto" || areas.has(edge.from) || areas.has(edge.to);

export class Scene {
  #blank;      // the picture of an empty chart
  #seen; #flow; #nodes = new Map(); #arrows = new Map(); #areas = new Map(); #stretch; #bold;
  #made = new Map();      // what is drawn here: "box:id", "words:id", "frame:id", "title:id", "arrow:name" or "word:name" -> { key, el, wrap }
  #children;      // of the drawing's main group, in the order they came
  #sorted; #loose = false;      // the order they are in by now, and whether something made here is not in its place in it

  // `seen` is readPicture's reading of the drawing, `flow` the chart it was drawn from, and `nameOf(edges, i)` an arrow's name.
  constructor(svg, seen, flow, nameOf) {
    this.svg = svg; this.#seen = seen; this.#flow = flow; this.nameOf = nameOf;
    // what is in a hidden layer is not in the drawing, and as good as new when it is shown
    flow.nodes.forEach((node, i) => seen.nodes[i] && this.#nodes.set(node.id, { ...seen.nodes[i], node }));
    flow.edges.forEach((edge, i) => this.#arrows.set(nameOf(flow.edges, i), { drawn: seen.edges[i], edge }));
    flow.areas.forEach((area, i) => seen.areas[i] && this.#areas.set(area.id, { ...seen.areas[i], area }));
    this.#blank = this.#nodes.size || this.#areas.size ? [] : [...svg.children].filter((el) => el.localName !== "defs");
    this.#children = [...seen.main.children];
    this.#sorted = this.#order(flow).join("\n");
    svg.style.overflow = "visible";      // nothing is cut off where the old drawing ended
    // how much wider or narrower Typst's letters are than the ones here, over all the labels there are
    let theirs = 0, mine = 0;
    for (const { node, least } of this.#nodes.values()) {
      if (!node.label || node.drawn || node.label.includes("\n") || (node.shape === "text" && node.size)) continue;
      theirs += roomIn(node.shape, least)[0]; mine += widthOf(node.label, WORDS);
    }
    this.#stretch = mine && theirs / mine > 0.7 && theirs / mine < 1.4 ? theirs / mine : 1;
    // and its bold ones, than its plain ones: the reader's font has a bold of its own, if any
    const titles = [...this.#areas.values()].filter(({ area }) => area.title && !area.title.includes("\n")), sum = (of) => titles.reduce((all, one) => all + of(one), 0);
    this.#bold = titles.length ? sum(({ title }) => title.w) / sum(({ area }) => widthOf(area.title, LABEL) * this.#stretch) : 1.025;
    if (flow.areas.length) {      // which corner each title is in, by the same reckoning that will move it
      this.show(flow);
      for (const [id, base] of this.#areas) base.corner = this.areas.get(id).corner;
      this.#last.clear();
    }
  }

  // Takes everything out of a drawing again, for it to be read as it came
  forget(svg) {
    if (svg !== this.svg) return;
    for (const el of this.#blank) el.style.display = "";
    for (const { wrap } of this.#made.values()) wrap.remove();
    this.#seen.main.append(...this.#children);
    for (const { els } of this.#areas.values()) { this.#move(els.frame, 0, 0); this.#move(els.words, 0, 0); }
    for (const { els } of this.#nodes.values()) for (const el of [...els.outline, els.words]) { this.#move(el, 0, 0); el.style.fill = el.style.stroke = ""; for (const use of el.querySelectorAll("use")) use.style.fill = ""; }
    for (const { drawn } of this.#arrows.values()) if (drawn) for (const el of [...drawn.els.strokes, drawn.els.words]) this.#move(el, 0, 0);
  }

  // Lets a box come from elsewhere
  glide(id, frames, how) {
    const base = this.#nodes.get(id) ?? this.#areas.get(id);
    for (const el of [...base?.els.outline ?? [], base?.els.frame, base?.els.words, ...["box:", "words:", "frame:", "title:"].map((what) => this.#made.get(what + id)?.el)]) el?.animate(frames, how);
  }

  #measure(text, size, weight = 400) { return widthOf(text, size) * this.#stretch * (weight > 400 ? this.#bold : 1); }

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
  #widest(lines, size, weight) { return Math.max(0, ...lines.map((line) => this.#measure(line, size, weight))); }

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
  // Shows the chart `flow`, with the boxes of `held` (id -> { x, y, w, h }) where a drag has them, and the areas in it with the
  // `at` and `size` it has for them.
  show(flow, held = new Map()) {
    const hidden = hiddenOf(flow), shown = (list, gone) => new Set(list.filter((_, i) => !gone.has(i)));
    const [seenNodes, seenAreas, seenEdges] = [shown(flow.nodes, hidden.nodes), shown(flow.areas, hidden.areas), shown(flow.edges, hidden.edges)];
    // a box written in the source with no place yet waits for the layout, and its arrows with it
    const known = flow.nodes.filter((node) => this.#nodes.has(node.id) || node.at || held.has(node.id));
    this.all = new Map(known.map((node) => [node.id, this.box(node, held.get(node.id))]));
    const nodes = known.filter((node) => seenNodes.has(node)), boxes = nodes.map((node) => this.all.get(node.id));
    const used = new Set(), index = new Map(nodes.map((node, i) => [node.id, i]));
    nodes.forEach((node, i) => this.#showNode(node, boxes[i], used));
    for (const [id, base] of this.#nodes) if (!index.has(id)) { this.#hide([...base.els.outline, base.els.words]); this.#last.delete(id); }
    const frames = this.#frames(flow, held), areas = flow.areas.filter((area) => seenAreas.has(area));
    areas.forEach((area, i) => index.set(area.id, nodes.length + i));
    for (const el of this.#blank) el.style.display = nodes.length || areas.length ? "none" : "";
    const names = this.#namesOf(flow), edges = flow.edges.filter((edge) => seenEdges.has(edge) && index.has(edge.from) && index.has(edge.to));
    const frameNodes = areas.map((area) => { const { x, y, w, h } = frames.get(area.id); return { x, y, size: [w, h], w, h, least: [w, h], shape: "area", sized: true, placed: true, holds: new Set(heldBy(flow, area.id).map((id) => index.get(id)).filter((i) => i !== undefined)) }; });
    const chart = { dir: flow.dir, nodes: [...boxes, ...frameNodes], edges: edges.map((edge) => ({ a: index.get(edge.from), b: index.get(edge.to), leave: edge.leave, arrive: edge.arrive, tell: this.#tell(edge, names.get(edge)) })) };
    const routes = new Routes(chart);
    this.arrows = new Map(edges.map((edge, i) => [names.get(edge), this.#showArrow(names.get(edge), edge, i, routes, chart, used)]));
    for (const [name, { drawn }] of this.#arrows) if (drawn && !this.arrows.has(name)) this.#hide([...drawn.els.strokes, drawn.els.words]);
    this.boxes = new Map(nodes.map((node, i) => [node.id, boxes[i]]));
    this.areas = this.#showAreas(flow, areas, frames, used);
    for (const [name, { wrap }] of this.#made) if (!used.has(name)) { wrap.remove(); this.#made.delete(name); }
    for (const id of this.#last.keys()) if (!index.has(id)) this.#last.delete(id);
    this.#sort(flow);
    return this;
  }

  // ---- areas ----
  #outerFirst(flow, up = null) { return flow.areas.filter((area) => holderOf(flow, area.id) === up).flatMap((area) => [area, ...this.#outerFirst(flow, area)]); }
  #titleOf(area) {
    const base = this.#areas.get(area.id), lines = area.title.split("\n");
    if (base && base.area.title === area.title) return [base.title.w, base.title.h];
    return area.title ? [this.#widest(lines, LABEL, 600), heightOf(lines.length, LABEL)] : [0, 0];
  }
  // The frame of every area, hidden or not, from what it holds outwards: { x, y, w, h, need, title: its size }
  #frames(flow, held) {
    const frames = new Map();
    const frame = (area) => {
      if (frames.has(area.id)) return frames.get(area.id);
      const base = this.#areas.get(area.id), title = this.#titleOf(area), mine = held.get(area.id) ?? area;
      const inner = area.holds.map((id) => { const other = flow.areas.find((one) => one.id === id); return other ? frame(other) : this.all.get(id); });
      // something hidden that has no place of its own is where the drawing left room for it
      if (inner.includes(undefined) && base) inner.push(heldIn(base.least, [base.title.w, base.title.h]));
      const out = { ...frameFor(inner.filter(Boolean), title, mine, base && [base.x, base.y]), title };
      frames.set(area.id, out);
      return out;
    };
    flow.areas.forEach(frame);
    return frames;
  }
  // Those that are seen: { x, y, w, h, need, shape, least, title: { x, y, w, h }, corner }
  #showAreas(flow, areas, frames, used) {
    const out = new Map(), taken = [...this.boxes.values()].map((box) => [box.x - box.w / 2, box.x + box.w / 2, box.y - box.h / 2, box.y + box.h / 2]), lines = [];
    if (!areas.length && !this.#areas.size) return out;
    for (const part of this.arrows.values()) {
      if (!part) continue;
      lines.push(part.course);
      if (part.label) taken.push([part.label.x - part.label.w / 2, part.label.x + part.label.w / 2, part.label.y - part.label.h / 2, part.label.y + part.label.h / 2]);
    }
    const free = (room) => !lines.some((line) => line.some((p, i) => i > 0 && passes(line[i - 1], p, room))) && !taken.some(([l, r, t, b]) => room[1] > l && room[0] < r && room[3] > t && room[2] < b);
    for (const area of this.#outerFirst(flow).filter((one) => areas.includes(one))) {
      const { title: [w, h], ...frame } = frames.get(area.id), { corner, at, room } = titleSpot(frame, [w, h], free), base = this.#areas.get(area.id);
      taken.push(room);
      this.#paintArea(area, frame, { at, w, h, corner }, base, used);
      out.set(area.id, { ...frame, shape: "area", least: [frame.w, frame.h], title: { x: at[0], y: at[1], w, h }, corner });
    }
    for (const [id, { els }] of this.#areas) if (!out.has(id)) this.#hide([els.frame, els.words]);
    return out;
  }
  #paintArea(area, { x, y, w, h }, title, base, used) {
    const paint = area.colour === null ? "var(--ink-soft)" : `var(--dia-${((area.colour - 1) % 6 + 6) % 6 + 1})`;
    const inked = base && base.area.colour === area.colour && base.area.line === area.line && base.area.filled === area.filled, tint = area.colour === null ? 15 : 22;      // per cent, house.typ's
    if (inked && close(base.w, w) && close(base.h, h)) this.#move(base.els.frame, x - base.x, y - base.y);
    else {
      if (base) this.#hide([base.els.frame]);
      const [el, fresh] = this.#own("frame:" + area.id, [w, h, paint, area.line, area.filled].join(), used, base?.els.frame);
      el.setAttribute("transform", `translate(${x} ${y})`);
      if (fresh) {
        const rect = draw("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 7 });
        rect.style.cssText = `fill: ${area.filled ? paint : "none"}; fill-opacity: ${tint / 100}; stroke: ${paint}; stroke-opacity: .8; stroke-width: .7` + (DASHES[area.line] ? `; stroke-dasharray: ${DASHES[area.line](0.7)}` : "");
        el.replaceChildren(rect);
      }
    }
    if (inked && base.area.title === area.title && (base.corner === undefined || base.corner === title.corner || title.corner >= 0)) {
      const was = base.corner === undefined ? title.at : titleSpot(base, [title.w, title.h], (() => { let i = 0; return () => i++ === Math.max(0, base.corner); })()).at;
      this.#move(base.els.words, title.at[0] - was[0], title.at[1] - was[1]);
      return;
    }
    if (base) this.#hide([base.els.words]);
    if (!title.w) return;
    this.#write("title:" + area.id, area.title.split("\n"), LABEL, ...title.at, paint, used, 600, title.corner < 0 ? { size: [title.w, title.h], fill: area.filled ? `color-mix(in srgb, ${paint} ${tint}%, var(--paper))` : "var(--paper)" } : null);
  }

  // ---- back to front ----
  // Layer by layer, and in each the areas, the outer first, the arrows and the boxes, as house.typ paints them
  #order(flow) {
    const names = this.#namesOf(flow), parts = (flow.layers.length ? flow.layers : [null]).map(() => [[], [], []]);
    for (const area of this.#outerFirst(flow)) parts[layerOf(flow, area)][0].push("area:" + area.id);
    for (const edge of flow.edges) parts[layerOf(flow, edge)][1].push("edge:" + names.get(edge));
    for (const node of flow.nodes) parts[layerOf(flow, node)][2].push("node:" + node.id);
    return parts.flat(2);
  }
  #namesOf(flow) {
    if (this.#named !== flow) { this.#named = flow; this.#names = new Map(flow.edges.map((edge, i) => [edge, this.nameOf(flow.edges, i)])); }
    return this.#names;
  }
  #direct(el) { while (el && el.parentElement !== this.#seen.main) el = el.parentElement; return el; }
  #sort(flow) {
    if (this.#ordered === flow && !this.#loose) return;
    this.#ordered = flow;
    const order = this.#order(flow), said = order.join("\n");
    if (said === this.#sorted && !this.#loose) return;
    this.#sorted = said;
    this.#loose = false;
    const made = (...names) => names.map((name) => this.#made.get(name)?.wrap), parts = {
      area: (id) => { const els = this.#areas.get(id)?.els; return [...made("frame:" + id), els?.frame, ...made("title:" + id), els?.words]; },
      edge: (name) => { const els = this.#arrows.get(name)?.drawn?.els; return [...made("arrow:" + name), ...els?.strokes ?? [], ...made("word:" + name), els?.words]; },
      node: (id) => { const els = this.#nodes.get(id)?.els; return [...made("box:" + id), ...els?.outline ?? [], ...made("words:" + id), els?.words]; },
    };
    const els = order.flatMap((name) => { const at = name.indexOf(":"); return parts[name.slice(0, at)](name.slice(at + 1)); });
    this.#seen.main.append(...new Set(els.map((el) => this.#direct(el)).filter(Boolean)));
  }
  #ordered = null;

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
  // An element made here, and whether it has to be drawn again because `key` is another. It is where the drawn one it stands for
  // is, `instead`; where there is none it waits to be put in order.
  #own(name, key, used, instead = null) {
    used.add(name);
    let own = this.#made.get(name);
    if (!own) {
      own = { key: null, el: draw("g"), wrap: draw("g", { transform: `translate(${this.#seen.origin.join(" ")})`, class: "live" }) };
      own.wrap.append(own.el);
      this.#seen.main.insertBefore(own.wrap, this.#direct(instead) ?? null);
      this.#loose ||= !instead;
      this.#made.set(name, own);
    }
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
        const line = outline(shape, least, size), [el, fresh] = this.#own("box:" + node.id, [line.d, line.ring, colour].join(), used, base?.els.words);
        el.setAttribute("transform", `translate(${x} ${y})`);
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

  // `patch`: the size and colour of what is put behind them, for words that lie over something
  #write(name, lines, size, x, y, fill, used, weight = 400, patch = null) {
    const id = name.slice(name.indexOf(":") + 1), drawn = { words: this.#nodes, word: this.#arrows, title: this.#areas }[name.slice(0, name.indexOf(":"))].get(id);
    const [el, fresh] = this.#own(name, JSON.stringify([lines, size, fill, patch]), used, drawn?.els?.words ?? drawn?.drawn?.els.words);
    el.setAttribute("transform", `translate(${x} ${y})`);
    if (!fresh) return;
    const top = -heightOf(lines.length, size) / 2 + size * CAPS;
    el.replaceChildren(...lines.map((line, i) => {
      const text = draw("text", { x: 0, y: top + i * size * (CAPS + LEADING), "text-anchor": "middle" });
      text.textContent = line;
      if (line.length > 1) { text.setAttribute("textLength", this.#measure(line, size, weight)); text.setAttribute("lengthAdjust", "spacingAndGlyphs"); }
      text.style.cssText = `font: ${weight} ${size}px ${FONT}; fill: ${fill}; white-space: pre`;
      return text;
    }));
    if (!patch) return;
    const back = draw("rect", { x: -patch.size[0] / 2 - 2, y: -patch.size[1] / 2 - 2, width: patch.size[0] + 4, height: patch.size[1] + 4, rx: 2 });
    back.style.fill = patch.fill;
    el.prepend(back);
  }

  // The arrow as it now is, { d, heads, path, middle, label } in points, or null for one that is not drawn
  #showArrow(name, edge, k, routes, chart, used) {
    const base = this.#arrows.get(name), drawn = base?.drawn, was = base?.edge, tell = chart.edges[k].tell;
    const { a, b } = chart.edges[k], from = chart.nodes[a], to = chart.nodes[b], look = { heads: edge.heads, width: edge.width, leave: edge.leave, arrive: edge.arrive, from, to, tell };
    const still = (box, id) => { const it = this.#nodes.get(id) ?? this.#areas.get(id); return it && close(it.x, box.x) && close(it.y, box.y) && close(it.w, box.w) && close(it.h, box.h) && (it.area ? "area" : it.node.drawn ? "rect" : it.node.shape) === box.shape; };
    let line = null, moved = true, course = null;
    if (drawn && was.leave === edge.leave && was.arrive === edge.arrive) {
      const full = drawn.full ??= this.#uncut(drawn.way, was), byHand = was.leave !== "auto" || was.arrive !== "auto" || [edge.from, edge.to].some((id) => this.#areas.has(id) || this.#nodes.get(id)?.node.placed);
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
    if (line && !byHandOf(edge, this.#areas)) course = [[from.x, from.y], ...line.path, [to.x, to.y]];
    if (!line) { const way = routes.way(k); line = way && trace(way, look); if (way && !way.bend) course = way.points; }
    else if (!course) { const way = routes.way(k); course = way && !way.bend ? way.points : null; }
    if (!line) { if (drawn) this.#hide([...drawn.els.strokes, drawn.els.words]); return null; }
    if (drawn) for (const el of drawn.els.strokes) el.style.display = asDrawn ? "" : "none";
    if (!asDrawn) {
      const [el, fresh] = this.#own("arrow:" + name, [line.d, line.heads, edge.line, edge.width, edge.colour].join(), used, drawn?.els.strokes[0]);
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
    return { ...line, course: course ?? line.path, middle: pointAt(line.path, lengthOf(line.path) / 2), label: tell && line.label ? { x: line.label[0], y: line.label[1], w: tell[0], h: tell[1] } : null };
  }
  // Whether an arrow between two boxes that stayed has the way it had: another box may have come into it, or left it
  #sameWay(name, routes, k) {
    if (!this.#before) {
      const { dir } = this.#flow, nodes = this.#flow.nodes.filter((node) => this.#nodes.has(node.id)), areas = this.#flow.areas.filter((area) => this.#areas.has(area.id));
      const index = new Map([...nodes, ...areas].map((one, i) => [one.id, i])), edges = this.#flow.edges.filter((edge) => this.#arrows.get(this.nameOf(this.#flow.edges, this.#flow.edges.indexOf(edge))).drawn);
      const frames = areas.map((area) => { const { x, y, w, h } = this.#areas.get(area.id); return { x, y, size: [w, h], least: [w, h], shape: "area", sized: true, placed: true, holds: new Set(heldBy(this.#flow, area.id).map((id) => index.get(id)).filter((i) => i !== undefined)) }; });
      this.#drawnNames = edges.map((edge) => this.nameOf(this.#flow.edges, this.#flow.edges.indexOf(edge)));
      this.#before = new Routes({ dir, nodes: [...nodes.map((node) => this.box(node)), ...frames],
        edges: edges.map((edge, i) => ({ a: index.get(edge.from), b: index.get(edge.to), leave: edge.leave, arrive: edge.arrive, tell: this.#tell(edge, this.#drawnNames[i]) })) });
    }
    const points = (way) => way && [way.bend, ...way.points.flat().map((n) => Math.round(n * 20))].join();
    if (!this.#ways.has(name)) this.#ways.set(name, points(this.#before.way(this.#drawnNames.indexOf(name))));
    return this.#ways.get(name) === points(routes.way(k));
  }
  #before = null; #drawnNames; #ways = new Map();      // the ways the arrows were drawn with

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
