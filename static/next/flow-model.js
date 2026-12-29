// A flowchart as its Typst source has it: where the `flow(` call is, its boxes, arrows and options with the ranges they
// were read from, and the changes a click can ask for, each the smallest edit of the text that makes it. The source is
// the truth and mostly written by hand, so nothing is ever written out anew: formatting, comments and keys unknown here
// stay as they are. A call that is not all plain literals is not guessed at; readFlow says why, and there is no editing it.
//
//   const flow = readFlow(source);                 { reason } or { nodes, edges, dir, chained, … }
//   const flow = readFlow(source, kitNamed);       a box or an arrow of a `kind` is then what its kit has it be, but for what it
//                                                  says itself. kitNamed(name) gives a kit as GET api/typst/kit does, or null
//   edit(flow, rename(flow, "a", "Start"))         { from, to, insert }, or null when there is nothing to change
//
// Every change is a list of patches, so that several make one edit: edit(flow, place(flow, …), connect(flow, …)).
// Where one change is made to what another has changed, inTurn(flow, …) makes them one after the other.
//
// Areas and layers: flow.areas, flow.layers (back to front) and `layer` on every box, arrow and area (a name, or null
// for the first). The changes of them are under "areas" and "layers" below.

export const SHAPES = ["rect", "pill", "diamond", "circle", "ellipse", "hex", "io", "db", "house", "chevron", "text"];
export const POINTS = ["top", "top-right", "right", "bottom-right", "bottom", "bottom-left", "left", "top-left"];
export const DIRECTIONS = ["right", "down", "left", "up"];
const SHAPE_COLOUR = { diamond: 2, pill: 3, circle: 3, db: 5, text: null };      // house.typ, _shape-kind
const EDGE_WIDTH = 0.9;
const NORMAL = { heads: "end", line: "solid", leave: "auto", arrive: "auto", colour: null, width: EDGE_WIDTH };      // an arrow that says nothing
const UNITS = { pt: 1, mm: 72 / 25.4, cm: 72 / 2.54, in: 72 };

class Unreadable extends Error {}
const refuse = (why) => { throw new Unreadable(why); };

// ---- Typst's text, as much of it as it takes to step over what is not ours ----
const WORD = /[\p{L}_][\p{L}\p{N}_-]*/uy;
const NUMBER = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(%|[a-z]+)?/iy;
const STATEMENTS = new Set(["let", "set", "show", "import", "include", "if", "for", "while", "context", "return"]);
const at = (pattern, text, i) => { pattern.lastIndex = i; return pattern.exec(text); };

function afterBlockComment(text, i) {      // they nest
  let depth = 0;
  for (; i < text.length; i++) {
    if (text.startsWith("/*", i)) { depth++; i++; } else if (text.startsWith("*/", i)) { i++; if (!--depth) return i + 1; }
  }
  return refuse("a comment in it is not closed");
}
const afterLineComment = (text, i) => { const end = text.indexOf("\n", i); return end < 0 ? text.length : end; };
function afterComment(text, i) {      // or i, where there is none
  return text.startsWith("//", i) ? afterLineComment(text, i) : text.startsWith("/*", i) ? afterBlockComment(text, i) : i;
}
function skip(text, i) {      // spaces and comments
  for (;;) {
    while (/\s/.test(text[i] ?? "")) i++;
    const next = afterComment(text, i);
    if (next === i) return i;
    i = next;
  }
}

function readString(text, from) {
  let value = "", i = from + 1;
  for (; i < text.length && text[i] !== '"'; i++) {
    if (text[i] !== "\\") { value += text[i]; continue; }
    const c = text[++i], code = c === "u" && /^\{([0-9a-f]{1,6})\}/i.exec(text.slice(i + 1, i + 10));
    if (code) {
      const point = parseInt(code[1], 16);
      if (point > 0x10ffff) refuse("a text in it has an escape that means no letter");
      value += String.fromCodePoint(point); i += code[0].length;
    }
    else if (c === "n") value += "\n";
    else if (c === "r") value += "\r";
    else if (c === "t") value += "\t";
    else if (c === '"' || c === "\\") value += c;
    else refuse("a text in it has an escape that is not known here");
  }
  if (i >= text.length) refuse("a quotation mark in it is not closed");
  return { type: "string", from, to: i + 1, value };
}

// Finds every use of `flow` in code. `plain` says that a place is reached through nothing but the arguments of calls, so
// that what stands there is drawn once.
class Scanner {
  calls = []; others = 0;
  constructor(text) { this.text = text; }

  markup(i, inside, plain) {
    const { text } = this;
    while (i < text.length) {
      const c = text[i];
      if (inside && c === "]") return i + 1;
      if (c === "\\") i += 2;
      else if (c === "`") i = this.raw(i);
      else if (c === "$") i = this.math(i);
      else if (c === "[") i = this.markup(i + 1, true, plain);
      else if (c === "#") i = this.hash(i + 1, plain);
      else if (/^https?:\/\//.test(text.slice(i, i + 8))) i = this.link(i);
      else { const next = afterComment(text, i); i = next === i ? i + 1 : next; }
    }
    if (inside) refuse("a bracket in it is not closed");
    return i;
  }

  link(i) {      // an address is no comment, for all its slashes
    let depth = 0;
    for (; i < this.text.length && /[\w!#$%&*+,\-./:;=?@~'()[\]]/.test(this.text[i]); i++) {
      if (/[([]/.test(this.text[i])) depth++;
      else if (/[)\]]/.test(this.text[i]) && --depth < 0) break;
    }
    return i;
  }

  raw(i) {
    const ticks = /^`+/.exec(this.text.slice(i))[0];
    if (ticks.length === 2) return i + 2;
    const end = this.text.indexOf(ticks, i + ticks.length);
    return end < 0 ? refuse("a run of code in it is not closed") : end + ticks.length;
  }

  math(i) {
    for (i++; i < this.text.length; i++) {
      const c = this.text[i];
      if (c === "$") return i + 1;
      if (c === "\\") i++;
      else if (c === '"') i = readString(this.text, i).to - 1;
      else if (c === "#") i = this.hash(i + 1, false) - 1;
    }
    return refuse("a formula in it is not closed");
  }

  hash(i, plain) {      // code in the middle of markup: one expression, or a statement to the end of its line
    const word = at(WORD, this.text, i)?.[0];
    if (word && STATEMENTS.has(word)) return this.code(i + word.length, "\n", false);
    if (word) return this.call(i, plain);
    const c = this.text[i];
    if (c === '"') return readString(this.text, i).to;
    if (c === "(") return this.code(i + 1, ")", plain);
    if (c === "{") return this.code(i + 1, "}", false);
    if (c === "[") return this.markup(i + 1, true, plain);
    return i;
  }

  call(i, plain) {      // a name with its fields and arguments; where it ends
    const from = i, { text } = this;
    const word = at(WORD, text, i)[0];
    i += word.length;
    const ours = word === "flow" && text[from - 1] !== ".";
    if (ours && text[i] === "(") this.calls.push({ open: i, plain }); else if (ours) this.others++;
    for (;;) {
      if (text[i] === "(") i = this.code(i + 1, ")", plain);
      else if (text[i] === "[") i = this.markup(i + 1, true, plain);
      else if (text[i] === "." && at(WORD, text, i + 1)) i += 1 + at(WORD, text, i + 1)[0].length;
      else return i;
    }
  }

  code(i, end, plain) {
    const { text } = this;
    for (;;) {
      if (end !== "\n") i = skip(text, i);
      if (i >= text.length) return end === "\n" ? i : refuse("a bracket in it is not closed");
      const c = text[i], word = at(WORD, text, i)?.[0];
      if (c === end) return i + 1;
      if (end === "\n" && (c === ";" || c === "]" || c === ")" || c === "}")) return i;      // the statement is over
      if (c === '"') i = readString(text, i).to;
      else if (word) {
        if (STATEMENTS.has(word)) plain = false;
        i = STATEMENTS.has(word) ? i + word.length : this.call(i, plain);
      }
      else if (c === "(") i = this.code(i + 1, ")", plain);
      else if (c === "{") i = this.code(i + 1, "}", false);
      else if (c === "[") i = this.markup(i + 1, true, plain);
      else if (c === "`") i = this.raw(i);
      else if (c === "$") i = this.math(i);
      else if (c === ")" || c === "}" || c === "]") refuse("its brackets do not match");
      else if (text.startsWith("=>", i)) { plain = false; i += 2; }      // a function: who knows how often it is called
      else { const next = afterComment(text, i); i = next === i ? i + 1 : next; }
    }
  }
}

// ---- literals, with their ranges ----
function readValue(text, from) {
  const c = text[from], done = (value) => { const next = skip(text, value.to); return text[next] === "," || text[next] === ")" ? value : null; };
  let value = null;
  if (c === '"') value = readString(text, from);
  else if (c === "(") value = readList(text, from);
  else {
    const number = at(NUMBER, text, from), word = at(WORD, text, from)?.[0];
    if (number) value = { type: "number", from, to: from + number[0].length, value: parseFloat(number[0]), unit: number[1] ?? "" };
    else if (word && /^(none|auto|true|false)$/.test(word)) value = { type: word, from, to: from + word.length };
  }
  if (value && done(value)) return value;
  // anything else, or a literal with more to it ("a" + "b"): as far as it goes
  let i = from;
  const scan = new Scanner(text);
  while (text[i] !== "," && text[i] !== ")") {
    if (i >= text.length) refuse("a bracket in it is not closed");
    const word = at(WORD, text, i);
    if (text[i] === '"') i = readString(text, i).to;
    else if (text[i] === "(") i = scan.code(i + 1, ")", false);
    else if (text[i] === "{") i = scan.code(i + 1, "}", false);
    else if (text[i] === "[") i = scan.markup(i + 1, true, false);
    else if (text[i] === "`") i = scan.raw(i);
    else if (text[i] === "$") i = scan.math(i);
    else if (word) i += word[0].length;
    else { const next = afterComment(text, i); i = next === i ? i + 1 : next; }
  }
  while (/\s/.test(text[i - 1])) i--;
  return { type: "other", from, to: i };
}

// (a, b), (key: a), (a): { type: "array" | "dict" | "group", items: [{ from, to, comma, name, value }] }. `comma` is
// where the one after an item is, or -1.
function readList(text, from) {
  const items = [];
  let i = skip(text, from + 1), type = "array";
  if (text[i] === ":" && text[skip(text, i + 1)] === ")") return { type: "dict", from, to: skip(text, i + 1) + 1, items, blank: [i, i + 1] };
  while (text[i] !== ")") {
    if (i >= text.length) refuse("a bracket in it is not closed");
    const item = { from: i, comma: -1 }, key = text[i] === '"' ? readString(text, i) : at(WORD, text, i) && { value: at(WORD, text, i)[0], to: i + at(WORD, text, i)[0].length };
    if (key && text[skip(text, key.to)] === ":") { item.name = key.value; i = skip(text, skip(text, key.to) + 1); }
    item.value = readValue(text, i);
    item.to = item.value.to;
    i = skip(text, item.to);
    if (text[i] === ",") { item.comma = i; i = skip(text, i + 1); }
    items.push(item);
  }
  if (items.some((item) => item.name !== undefined)) type = "dict";
  else if (items.length === 1 && items[0].comma < 0) type = "group";
  return { type, from, to: i + 1, items };
}

// ---- the chart ----
const inPoints = (value) => (value.type === "number" && UNITS[value.unit.toLowerCase()] ? value.value * UNITS[value.unit.toLowerCase()] : null);
const isSpread = (text, item) => text.startsWith("..", item.from);
const last = (list) => list[list.length - 1];

// The keys of the dictionaries among a node's or an edge's items, the later one counting: { key: { list, item } }
function keysOf(items) {
  const keys = {};
  for (const { value: list } of items) if (list.type === "dict") for (const item of list.items) if (item.name !== undefined) keys[item.name] = { list, item };
  return keys;
}

function readNode(text, { value: list }, kit) {
  if (list.type !== "array" || list.items.length < 2) refuse("its boxes are not all written out as (\"id\", \"Label\")");
  const [id, label, ...options] = list.items.map((item) => item.value);
  if (id.type !== "string") refuse("a box in it has a name that is not plain text");
  if (label.type !== "string") refuse(`the box “${id.value}” has a label that is not plain text`);
  const node = { id: id.value, label: label.value, shape: "rect", colour: null, at: null, size: null, placed: false, keys: keysOf(list.items), list, parts: { label } };
  for (const option of options) {
    if (option.type === "string" && SHAPES.includes(option.value)) { node.shape = option.value; node.parts.shape = option; }
    else if (option.type === "number" && !option.unit && Number.isInteger(option.value)) { node.colour = option.value; node.parts.colour = option; }
    else if (option.type !== "dict" || option.items.some((item) => item.name === undefined)) refuse(`the box “${node.id}” has something in its list that cannot be read here`);
  }
  const kind = node.keys.kind?.item.value;
  node.kind = kind?.type === "string" ? kind.value : null;
  const piece = kit?.pieces.find((p) => p.id === node.kind);
  // what it is when it does not say: its piece, or a plain box
  node.base = { shape: piece?.shape ?? "rect", colour: piece?.colour ?? null, size: piece?.size ?? null };
  node.drawn = !!piece?.drawn && !node.parts.shape;
  if (!node.parts.shape) node.shape = node.base.shape;
  if (!node.parts.colour) node.colour = node.base.colour;
  for (const [key, { item }] of Object.entries(node.keys)) {
    if (["id", "label", "shape"].includes(key) || key === "kind" && item.value.type === "number") refuse(`the box “${node.id}” is described in a way that cannot be read here`);
  }
  readFrame(node, `the box “${node.id}”`);
  node.size ??= node.base.size;
  return node;
}

// `at` and `size` of a box or an area, in points
function readFrame(thing, about) {
  for (const key of ["at", "size"]) {
    const value = thing.keys[key]?.item.value;
    if (!value || value.type === "none") continue;
    const pair = value.type === "array" && value.items.length === 2 ? value.items.map((part) => part.value) : [];
    if (pair.length !== 2 || pair.some((part) => part.type !== "number")) refuse(`the ${key === "at" ? "place" : "size"} of ${about} is not two plain lengths`);
    const lengths = pair.map(inPoints);
    if (key === "at") thing.placed = true;
    if (lengths.every((length) => length !== null)) thing[key] = lengths;      // in em, only the drawing knows
  }
}

// The name of the layer a thing says it is in, of those there are; without layers a `layer` means nothing
function readLayerName(keys, layers, about) {
  const value = keys.layer?.item.value;
  if (!value || !layers.length) return null;
  if (value.type !== "string") refuse(`the layer of ${about} is not a plain name`);
  if (!layers.some((layer) => layer.name === value.value)) refuse(`${about} is in a layer “${value.value}”, and there is no such layer`);
  return value.value;
}

function readLayer({ value }) {
  const [name, options] = value.type === "array" && value.items.length === 2 ? value.items.map((item) => item.value) : [value];
  if (name.type !== "string" || options && !(options.type === "dict" && options.items.every((item) => item.name !== undefined))) refuse("its layers are not all written out as a name, or a name with options");
  const flag = (key) => {
    const set = options?.items.filter((item) => item.name === key).at(-1)?.value;
    if (set && set.type !== "true" && set.type !== "false") refuse(`whether the layer “${name.value}” is ${key} is not plain true or false`);
    return set?.type === "true";
  };
  return { name: name.value, hidden: flag("hidden"), locked: flag("locked"), value, options: options ?? null };
}

function readArea(text, { value: list }, kit) {
  if (list.type !== "array" || list.items.length < 3) refuse("its areas are not all written out as (\"id\", \"Title\", (what it holds))");
  const [id, title, holds, ...options] = list.items.map((item) => item.value);
  if (id.type !== "string") refuse("an area in it has a name that is not plain text");
  const about = `the area “${id.value}”`;
  if (title.type !== "string") refuse(`${about} has a title that is not plain text`);
  if (holds.type === "group") refuse(`${about} holds one thing, which needs a comma after it`);
  if (holds.type !== "array" || holds.items.some((item) => item.value.type !== "string" || isSpread(text, item))) refuse(`what ${about} holds is not written out in plain names`);
  if (options.some((option) => option.type !== "dict" || option.items.some((item) => item.name === undefined))) refuse(`${about} has something in its list that cannot be read here`);
  const keys = keysOf(list.items), colour = keys.colour?.item.value, named = keys.kind?.item.value;
  if (colour && !(colour.type === "number" && !colour.unit && Number.isInteger(colour.value))) refuse(`the colour of ${about} is not a plain number`);
  const kind = named?.type === "string" ? named.value : null, base = kit?.areas?.find((one) => one.id === kind);
  const area = { id: id.value, title: title.value, holds: holds.items.map((item) => item.value.value), kind, colour: colour?.value ?? base?.colour ?? null,
    line: base?.line ?? "solid", filled: keys.fill?.item.value.type !== "none", at: null, size: null, placed: false, keys, list, parts: { id, title, holds } };
  readFrame(area, about);
  return area;
}

// As house.typ has it: ids of their own, each held once and by nothing it holds itself
function checkAreas(areas, ids) {
  const mine = new Set(), holder = new Map();
  for (const { id } of areas) {
    if (mine.has(id)) refuse(`two of its areas are both called “${id}”`);
    if (ids.has(id)) refuse(`“${id}” is both a box and an area`);
    mine.add(id);
  }
  for (const area of areas) {
    for (const id of area.holds) {
      if (!ids.has(id) && !mine.has(id)) refuse(`the area “${area.id}” holds “${id}”, which is neither a box nor an area`);
      if (holder.has(id)) refuse(`“${id}” is named twice by its areas`);
      holder.set(id, area.id);
    }
  }
  for (const { id } of areas) {
    const path = new Set([id]);
    for (let up = holder.get(id); up !== undefined; up = holder.get(up)) {
      if (path.has(up)) refuse(`its areas hold each other in a circle, at “${up}”`);
      path.add(up);
    }
  }
}

const lookOf = (arrow) => ({ ...NORMAL, ...(arrow && { heads: arrow.heads, line: arrow.line, colour: arrow.colour ?? null, width: arrow.width ?? EDGE_WIDTH }) });
const arrowNamed = (kit, kind) => kit?.arrows.find((arrow) => arrow.id === kind);

function readEdge(text, { value: list }, ids, kit) {
  if (list.type !== "array" || list.items.length < 2) refuse("its arrows are not all written out as (\"from\", \"to\")");
  const [from, to, ...options] = list.items.map((item) => item.value);
  if (from.type !== "string" || to.type !== "string") refuse("an arrow in it does not name its boxes in plain text");
  for (const end of [from, to]) if (!ids.has(end.value)) refuse(`an arrow in it names “${end.value}”, which is no box`);
  const about = `the arrow from “${from.value}” to “${to.value}”`;
  const keys = keysOf(list.items), named = keys.kind?.item.value, kind = named?.type === "string" ? named.value : null, base = lookOf(arrowNamed(kit, kind));
  const edge = { from: from.value, to: to.value, label: "", ...base, kind, base, keys, list, parts: { from, to, flags: [] } };
  if (base.heads === "none" && options.some((option) => option.type === "string" && option.value === "both")) edge.heads = "end";      // the flag is its own word
  let words = 0;
  for (const option of options) {
    if (option.type === "dict" && option.items.every((item) => item.name !== undefined)) {
      for (const { name, value } of option.items) {
        const text = value.type === "string" ? value.value : null;
        if (name === "from") edge.leave = text; else if (name === "to") edge.arrive = text;
        else if (name === "heads") edge.heads = text; else if (name === "line") edge.line = text;
        else if (name === "colour") edge.colour = value.type === "number" ? value.value : undefined;
        else if (name === "width") edge.width = inPoints(value) ?? undefined;
      }
      if ([edge.leave, edge.arrive, edge.heads, edge.line].includes(null) || edge.colour === undefined || edge.width === undefined) refuse(`${about} is described in a way that cannot be read here`);
    } else if (!words++) {
      if (option.type !== "string" && option.type !== "none") refuse(`${about} has a label that is not plain text`);
      edge.label = option.value ?? "";
      edge.parts.label = option;
    } else {
      if (option.type !== "string") refuse(`${about} has something in its list that cannot be read here`);
      edge.parts.flags.push(option);
      if (option.value === "dashed") edge.line = "dashed";
      else if (option.value === "plain") edge.heads = "none";
      else if (option.value === "both" && edge.heads !== "none") edge.heads = "both";
    }
  }
  return edge;
}

// What the arrows are when there is no `edges:`: the boxes in order, but for text (house.typ does the same)
function chain(nodes) {
  const boxes = nodes.filter((node) => node.shape !== "text");
  return boxes.slice(1).map((node, i) => ({ from: boxes[i].id, to: node.id, label: "", kind: null, layer: null, ...NORMAL, base: NORMAL }));
}

export function readFlow(source, kitNamed = () => null) {
  try {
    const scan = new Scanner(source);
    scan.markup(0, false, true);
    if (!scan.calls.length) refuse("there is no flowchart in it");
    if (scan.calls.length > 1) refuse("there is more than one flowchart in it");
    if (scan.others) refuse("`flow` is used in it in a way that cannot be read here");
    const [{ open, plain }] = scan.calls;
    if (!plain) refuse("its flowchart is drawn from inside other code");
    const args = readList(source, open), named = {};
    let nodeList = null;
    for (const item of args.items) {
      if (isSpread(source, item)) refuse("what is in its flowchart comes from somewhere else");
      if (item.name !== undefined) named[item.name] = item;
      else if (nodeList) refuse("its flowchart has more to it than boxes, arrows and options");
      else nodeList = item.value;
    }
    if (!nodeList) refuse("its flowchart has no list of boxes");
    if (nodeList.type === "group") refuse("a list with one box in it needs a comma after the box");
    if (nodeList.type !== "array") refuse("its boxes come from somewhere else");
    if (nodeList.items.some((item) => isSpread(source, item))) refuse("some of its boxes come from somewhere else");
    const kitName = named.kit?.value.type === "string" ? named.kit.value.value : null, kit = kitName === null ? null : kitNamed(kitName);
    const nodes = nodeList.items.map((item) => readNode(source, item, kit)), ids = new Set(nodes.map((node) => node.id));
    if (ids.size < nodes.length) refuse(`two of its boxes are both called “${nodes.find((node, i) => nodes.findIndex((other) => other.id === node.id) < i).id}”`);
    const [areas, layers] = ["areas", "layers"].map((name) => {
      const value = named[name]?.value;
      if (value?.type === "group") refuse(`a list with one of the ${name} in it needs a comma after it`);
      if (value && value.type !== "array") refuse(`its ${name} come from somewhere else`);
      if (value?.items.some((item) => isSpread(source, item))) refuse(`some of its ${name} come from somewhere else`);
      return value?.items ?? [];
    }).map((items, i) => items.map((item) => (i ? readLayer(item) : readArea(source, item, kit))));
    if (new Set(layers.map((layer) => layer.name)).size < layers.length) refuse("two of its layers have one name");
    checkAreas(areas, ids);
    for (const node of nodes) node.layer = readLayerName(node.keys, layers, `the box “${node.id}”`);
    for (const area of areas) area.layer = readLayerName(area.keys, layers, `the area “${area.id}”`);
    for (const area of areas) ids.add(area.id);      // an arrow may join an area as it does a box
    let edges = chain(nodes), chained = true;
    const edgeList = named.edges?.value;
    if (edgeList?.type === "group") refuse("a list with one arrow in it needs a comma after the arrow");
    if (edgeList && edgeList.type !== "none" && edgeList.type !== "array") refuse("its arrows come from somewhere else");
    if (edgeList?.items?.some((item) => isSpread(source, item))) refuse("some of its arrows come from somewhere else");
    if (edgeList && (edgeList.type === "none" || edgeList.items.length)) {
      chained = false;
      edges = (edgeList.items ?? []).map((item) => readEdge(source, item, ids, kit));
      for (const edge of edges) edge.layer = readLayerName(edge.keys, layers, `the arrow from “${edge.from}” to “${edge.to}”`);
    }
    const dir = named.dir?.value;
    if (dir && !(dir.type === "string" && DIRECTIONS.includes(dir.value))) refuse("its direction is not one of right, down, left and up");
    return { source, kitName, kit, args, nodeList, edgeList, nodes, edges, chained, dir: dir?.value ?? "right", dirValue: dir,
      areas, layers, areaList: named.areas?.value, layerList: named.layers?.value };
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e;
    return { source, reason: e.message };
  }
}

// ---- what a box and an arrow come to ----
export const nodeOf = (flow, id) => flow.nodes.find((node) => node.id === id) ?? null;
export const areaOf = (flow, id) => flow.areas.find((area) => area.id === id) ?? null;
// the area that holds a box or an area, or null
export const holderOf = (flow, id) => flow.areas.find((area) => area.holds.includes(id)) ?? null;
// every box and area in an area, however deep
export const heldBy = (flow, id) => areaOf(flow, id).holds.flatMap((one) => (areaOf(flow, one) ? [one, ...heldBy(flow, one)] : [one]));
// which layer a box, an arrow or an area is in, counted from the back
export const layerOf = (flow, thing) => Math.max(0, flow.layers.findIndex((layer) => layer.name === thing.layer));
// What is not drawn, by its place in its list: { nodes, edges, areas }, each a Set. A drawing has no marks for these.
export function hiddenOf(flow) {
  const gone = (thing) => !!flow.layers[layerOf(flow, thing)]?.hidden;
  const places = (list, test) => new Set(list.flatMap((one, i) => (test(one) ? [i] : [])));
  const end = (id) => gone(nodeOf(flow, id) ?? areaOf(flow, id));
  return { nodes: places(flow.nodes, gone), areas: places(flow.areas, gone), edges: places(flow.edges, (edge) => gone(edge) || end(edge.from) || end(edge.to)) };
}
export const colourOf = (node) => (node.colour === null ? (node.shape in SHAPE_COLOUR ? SHAPE_COLOUR[node.shape] : 1) : ((node.colour - 1) % 6 + 6) % 6 + 1);

// ---- writing Typst ----
export const quoted = (text) => '"' + text.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")
  .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`) + '"';
const lengths = (pair) => `(${pair.map((n) => Math.round(n) + 0 + "pt").join(", ")})`;
const literal = (value) => (typeof value === "string" ? quoted(value) : String(value));
const dict = (keys) => `(${Object.entries(keys).map(([key, text]) => `${key}: ${text}`).join(", ")})`;

function nodeText({ id, label, shape, colour, at: place, size, layer, keys = {} }) {
  const parts = [quoted(id), quoted(label)], more = Object.fromEntries(Object.entries(keys).map(([key, value]) => [key, literal(value)]));
  if (layer) more.layer = quoted(layer);
  if (shape && shape !== "rect") parts.push(quoted(shape));
  if (colour) parts.push(String(colour));
  if (place) more.at = lengths(place);
  if (size) more.size = lengths(size);
  if (Object.keys(more).length) parts.push(dict(more));
  return `(${parts.join(", ")})`;
}

const FLAGS = { heads: { none: "plain", both: "both" }, line: { dashed: "dashed" } };
const EDGE_KEY = { heads: "heads", line: "line", leave: "from", arrive: "to", colour: "colour", width: "width" };
const edgeValue = (name, value) => (name === "width" ? Math.round(value * 100) / 100 + "pt" : literal(value));

function edgeText(edge) {      // `edge.base`, if it has one, is what its kind makes of it
  const parts = [quoted(edge.from), quoted(edge.to)], flags = [], keys = edge.kind ? { kind: quoted(edge.kind) } : {};
  for (const [name, normal] of Object.entries(edge.base ?? NORMAL)) {
    const value = edge[name] ?? normal, flag = FLAGS[name]?.[value];
    if (value === normal) continue;
    if (flag) flags.push(quoted(flag)); else keys[EDGE_KEY[name]] = edgeValue(name, value);
  }
  if (edge.layer) keys.layer = quoted(edge.layer);
  if (edge.label || flags.length) parts.push(quoted(edge.label ?? ""));
  parts.push(...flags);
  if (Object.keys(keys).length) parts.push(dict(keys));
  return `(${parts.join(", ")})`;
}

// ---- patches ----
const patch = (from, to, insert) => ({ from, to, insert });
const replaced = (value, text) => patch(value.from, value.to, text);

// One edit out of patches: from the first to the last, with what is between them as it was. Two in one place go in the
// order they were asked for.
export function edit(flow, ...patches) {
  const sorted = patches.flat(Infinity).map((p, i) => ({ ...p, i })).sort((a, b) => a.from - b.from || a.to - b.to || a.i - b.i);
  if (!sorted.length) return null;
  let text = "", i = sorted[0].from;
  for (const { from, to, insert } of sorted) {
    if (from > i) { text += flow.source.slice(i, from); i = from; }
    text += insert;
    i = Math.max(i, to);
  }
  let from = sorted[0].from;
  const was = flow.source.slice(from, i);
  if (was === text) return null;
  // what both have at either end is not part of the change
  let start = 0, end = 0;
  const least = Math.min(was.length, text.length);
  while (start < least && was[start] === text[start]) start++;
  while (end < least - start && was[was.length - 1 - end] === text[text.length - 1 - end]) end++;
  from += start;
  return patch(from, i - end, text.slice(start, text.length - end));
}
export const applied = (source, { from, to, insert }) => source.slice(0, from) + insert + source.slice(to);

const startOfLine = (source, i) => source.lastIndexOf("\n", i - 1) + 1;
const blank = (text) => /^\s*$/.test(text);

// One more item on a list's own line, as in a node's or an edge's
function append(list, text) {
  const end = last(list.items);
  if (!end) return patch(list.from + 1, list.from + 1, text + ",");
  return end.comma < 0 ? patch(end.to, end.to, ", " + text) : patch(end.comma + 1, end.comma + 1, ` ${text},`);
}

// One more item after the i-th of the list of boxes or arrows, on a line of its own where they are
function insertAfter(source, list, i, text) {
  const item = list.items[i];
  if (!item) return [append(list, source[list.from + 1] === "\n" ? `\n  ${text}` : text)];
  const line = startOfLine(source, item.from), indent = source.slice(line, item.from);
  const own = line > list.from && blank(indent);
  if (!own) return [item.comma < 0 ? patch(item.to, item.to, `, ${text}`) : patch(item.comma + 1, item.comma + 1, ` ${text},`)];
  let end = item.comma < 0 ? item.to : item.comma + 1;
  const comma = item.comma < 0 ? [patch(item.to, item.to, ",")] : [];
  const rest = source.slice(end, afterLineComment(source, end)), note = /^[ \t]*(\/\/.*|\/\*[^\n]*\*\/[ \t]*)?$/.test(rest);
  if (note) end += rest.trimEnd().length;      // the item's own comment stays beside it
  return [...comma, patch(end, end, `\n${indent}${text},`)];
}

// Takes items out of the list of boxes or arrows, with the line they leave empty. Comments stay.
function removeItems(source, list, gone) {
  const patches = [], left = list.items.filter((_, i) => !gone.has(i));
  for (const i of gone) {
    const item = list.items[i], before = list.items[i - 1];
    let from = item.from, to = item.comma < 0 ? item.to : item.comma + 1;
    const line = startOfLine(source, from), own = line > list.from && blank(source.slice(line, from));
    let after = to;
    while (/[ \t]/.test(source[after] ?? "")) after++;
    if (own && source[after] === "\n") { from = line; to = after + 1; }
    else if (item.comma >= 0) { if (source[after] !== ")") to = after; }
    else if (before && blank(source.slice(before.comma + 1, from))) from = !gone.has(i - 1) && left.length > 1 ? before.comma : before.comma + 1;
    patches.push(patch(from, to, ""));
  }
  if (left.length === 1 && left[0].comma < 0) patches.push(patch(left[0].to, left[0].to, ","));      // ("a") would be no list
  return patches;
}

// Takes one item out of a node's or an edge's list, or a key out of a dictionary, with the comma before it
function removeOne(source, list, item) {
  const i = list.items.indexOf(item), before = list.items[i - 1], after = list.items[i + 1];
  if (before && blank(source.slice(before.comma + 1, item.from))) return patch(before.comma, item.to, "");
  if (after && blank(source.slice(item.comma + 1, after.from))) return patch(item.from, after.from, "");
  return patch(item.from, item.comma < 0 ? item.to : item.comma + 1, "");
}

// Takes some of the items out of a dictionary in which others stay
function removeSome(source, list, items) {
  return items.map((item) => {
    const i = list.items.indexOf(item), next = list.items[i + 1];
    // taken with the comma before them, as one alone is, two of them would leave the comma after the second
    if (items.length === 1 || list.items.slice(i + 1).every((other) => items.includes(other))) return removeOne(source, list, item);
    return patch(item.from, blank(source.slice(item.comma + 1, next.from)) ? next.from : item.comma + 1, "");
  });
}

// Sets keys in the dictionary of a node or an edge, { key: its Typst, or null for none }. A dictionary that is left with
// nothing goes, and one that is not there yet comes last.
function setKeys(source, { list, keys }, wanted) {
  const patches = [], fresh = {}, gone = new Map();
  for (const [key, text] of Object.entries(wanted)) {
    if (keys[key] && text !== null) patches.push(replaced(keys[key].item.value, text));
    else if (text !== null) fresh[key] = text;
    for (const { value } of list.items) {      // every one of that name, or an earlier one would count again
      if (value.type === "dict" && text === null) for (const item of value.items) if (item.name === key) gone.set(value, [...gone.get(value) ?? [], item]);
    }
  }
  const dicts = list.items.filter((item) => item.value.type === "dict");
  const home = Object.keys(fresh).length ? last(dicts)?.value : null;
  for (const [value, items] of gone) {
    const holder = list.items.find((item) => item.value === value);
    if (items.length < value.items.length) patches.push(...removeSome(source, value, items));
    else if (value === home) for (const item of items) patches.push(patch(item.from, item.comma < 0 ? item.to : item.comma + 1, ""));
    else patches.push(removeOne(source, list, holder));
  }
  if (!Object.keys(fresh).length) return patches;
  const text = Object.entries(fresh).map(([key, value]) => `${key}: ${value}`).join(", ");
  if (!home) patches.push(append(list, `(${text})`));
  else if (home.blank) patches.push(patch(...home.blank, text));
  else if (gone.get(home)?.length === home.items.length) patches.push(patch(home.to - 1, home.to - 1, text));
  else patches.push(append(home, text));
  return patches;
}

function setArgument(flow, name, value, text) {
  if (value) return [replaced(value, text)];
  return [append(flow.args, `${name}: ${text}`)];
}

// The list of arrows written out, for a chart that relied on its boxes being chained
function writeEdges(flow, texts) {
  if (!texts.length) return setArgument(flow, "edges", flow.edgeList, "none");
  const line = texts.join(", ");
  return setArgument(flow, "edges", flow.edgeList, line.length < 90 ? `(${line},)` : `(\n${texts.map((text) => `  ${text},\n`).join("")})`);
}
const added = (flow, text) => (flow.chained || !flow.edgeList?.items
  ? writeEdges(flow, [...flow.edges.map(edgeText), text])
  : insertAfter(flow.source, flow.edgeList, flow.edgeList.items.length - 1, text));

// ---- the changes ----
export function rename(flow, id, label) { return [replaced(nodeOf(flow, id).parts.label, quoted(label))]; }

function setOption(flow, node, name, text) {
  const value = node.parts[name], { list } = node;
  if (value && text !== null) return [replaced(value, text)];
  if (value) return [removeOne(flow.source, list, list.items.find((item) => item.value === value))];
  if (text === null) return [];
  // the shape after the label and the colour after the shape, where a hand would put them
  const before = (name === "colour" && node.parts.shape) || node.parts.label;
  return [patch(before.to, before.to, `, ${text}`)];
}
export function setShape(flow, id, shape) {
  const node = nodeOf(flow, id);
  if (node.shape === shape && !(node.parts.shape && shape === node.base.shape)) return [];
  return setOption(flow, node, "shape", shape === node.base.shape ? null : quoted(shape));      // its piece's own needs no saying
}
export function setColour(flow, id, colour) {
  const node = nodeOf(flow, id);
  return setOption(flow, node, "colour", colour === null || colour === node.base.colour ? null : String(colour));
}

// Places and sizes, { id: { at: [x, y] | null, size: [w, h] | null } } in points, whole ones. Null takes it away, and
// what is not named stays.
export function place(flow, places) {
  return Object.entries(places).map(([id, { at: spot, size }]) => {
    const wanted = {};
    if (spot !== undefined) wanted.at = spot && lengths(spot);
    if (size !== undefined) wanted.size = size && lengths(size);
    return setKeys(flow.source, nodeOf(flow, id), wanted);
  });
}
export const isPlaced = (node) => "at" in node.keys || "size" in node.keys;
export const release = (flow, ids = flow.nodes.map((node) => node.id)) =>
  place(flow, Object.fromEntries(ids.filter((id) => isPlaced(nodeOf(flow, id))).map((id) => [id, { at: null, size: null }])));

export function freshId(flow, label) {
  const base = label.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g)?.join("-").slice(0, 20).replace(/-$/, "") || "box";
  const taken = new Set([...flow.nodes, ...flow.areas].map((one) => one.id));
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}

// A new box, { id, label, shape, colour, at, size, layer, keys }: all but the label can be left out, and `keys` are more
// keys for its dictionary. After the box `after`, or at the end of the list, which may be empty. `edge` joins it to another
// box: { from } or { to } with whatever else an arrow can have; without one it is joined to nothing. `area` puts it in one.
export function addNode(flow, node, { after = null, edge = null, area = null } = {}) {
  const id = node.id ?? freshId(flow, node.label), at = after === null ? flow.nodes.length - 1 : flow.nodes.findIndex((other) => other.id === after);
  const patches = insertAfter(flow.source, flow.nodeList, at, nodeText({ ...node, id }));
  if (edge) patches.push(...added(flow, edgeText({ from: id, to: id, ...edge })));
  else if (flow.chained && node.shape !== "text") patches.push(...writeEdges(flow, flow.edges.map(edgeText)));
  if (area !== null) patches.push(append(areaOf(flow, area).parts.holds, quoted(id)));
  return patches;
}

// Copies of boxes, [{ id, as, at }], each its own text over again but for its name and place, and of the arrows between them.
// `areas` are areas to copy with all that is in them, the same way; without an `at` they go by what they hold.
export function copyNodes(flow, copies, areas = []) {
  const names = new Map([...copies, ...areas].map(({ id, as }) => [id, as])), { source, nodeList } = flow, item = last(nodeList.items) ?? nodeList;
  const anew = (list, ...patches) => { const { from, to, insert } = edit(flow, patches) ?? { from: list.to, to: list.to, insert: "" }; return source.slice(list.from, from) + insert + source.slice(to, list.to); };
  const texts = copies.map(({ id, as, at }) => { const { list, keys } = nodeOf(flow, id); return anew(list, replaced(list.items[0].value, quoted(as)), setKeys(source, { list, keys }, { at: lengths(at) })); });
  const line = startOfLine(source, item.from), indent = source.slice(line, item.from), between = line > nodeList.from && blank(indent) ? `,\n${indent}` : ", ";
  const inner = flow.edges.filter((edge) => names.has(edge.from) && names.has(edge.to)), patches = texts.length ? [insertAfter(source, nodeList, nodeList.items.length - 1, texts.join(between))] : [];
  const frames = areas.map(({ id, as, at }) => { const { list, keys, parts } = areaOf(flow, id);
    return anew(list, replaced(parts.id, quoted(as)), parts.holds.items.map((held) => replaced(held.value, quoted(names.get(held.value.value)))), at ? setKeys(source, { list, keys }, { at: lengths(at) }) : []); });
  if (frames.length) patches.push(insertAfter(source, flow.areaList, flow.areaList.items.length - 1, frames.join(", ")));
  const arrows = inner.map((edge) => (flow.chained ? edgeText({ ...edge, from: names.get(edge.from), to: names.get(edge.to) })
    : anew(edge.list, replaced(edge.parts.from, quoted(names.get(edge.from))), replaced(edge.parts.to, quoted(names.get(edge.to))))));
  if (flow.chained) patches.push(writeEdges(flow, [...flow.edges.map(edgeText), ...arrows]));
  else if (arrows.length) patches.push(insertAfter(source, flow.edgeList, flow.edgeList.items.length - 1, arrows.join(", ")));
  return patches;
}

export const connect = (flow, from, to, look = {}) => added(flow, edgeText({ ...look, from, to }));

// A chart that relies on its boxes being chained goes on doing so: what was on either side of the box is joined.
export function removeNodes(flow, ids) {
  const gone = new Set(ids), indexes = (list, test) => new Set(list.flatMap((item, i) => (test(item) ? [i] : [])));
  const patches = removeItems(flow.source, flow.nodeList, indexes(flow.nodes, (node) => gone.has(node.id)));
  if (!flow.chained) patches.push(...removeEdges(flow, indexes(flow.edges, (edge) => gone.has(edge.from) || gone.has(edge.to))));
  for (const area of flow.areas) patches.push(...unheld(flow, area, gone));
  return patches;
}

export function removeEdges(flow, gone) {
  gone = new Set(gone);
  if (!gone.size) return [];
  if (flow.chained) return writeEdges(flow, flow.edges.filter((_, i) => !gone.has(i)).map(edgeText));
  if (gone.size === flow.edges.length) return [replaced(flow.edgeList, "none")];      // () would chain the boxes
  return removeItems(flow.source, flow.edgeList, gone);
}

// Changes arrow i: any of from, to, label, leave, arrive, heads, line, colour and width, and `kind`, an arrow of the chart's kit
// or null, which takes with it what the arrow said of its look.
export function setEdge(flow, i, change) {
  const edge = flow.edges[i], { source } = flow, turned = "kind" in change;
  const base = turned ? lookOf(arrowNamed(flow.kit, change.kind)) : edge.base;
  if (turned) { const { heads, line, colour, width } = base; change = { heads, line, colour, width, ...change, base }; }
  if (flow.chained) return writeEdges(flow, flow.edges.map((other, j) => edgeText(j === i ? { ...other, ...change } : other)));
  const { list, parts } = edge, patches = [], keys = {}, flags = [], dropped = new Set();
  for (const end of ["from", "to"]) if (end in change && change[end] !== edge[end]) patches.push(replaced(parts[end], quoted(change[end])));
  for (const name of Object.keys(NORMAL)) {
    if (!(name in change) || (change[name] === edge[name] && !turned)) continue;
    const value = change[name], text = value === base[name] ? null : edgeValue(name, value), key = EDGE_KEY[name], flag = FLAGS[name]?.[value];
    const own = parts.flags.filter((f) => Object.values(FLAGS[name] ?? {}).includes(f.value));
    if (text === null) { keys[key] = null; own.forEach((f) => dropped.add(f)); continue; }
    if (edge.keys[key] || !FLAGS[name]) { keys[key] = text; own.forEach((f) => dropped.add(f)); continue; }
    if (flag && own.length) { patches.push(replaced(own[0], quoted(flag))); own.slice(1).forEach((f) => dropped.add(f)); continue; }
    own.forEach((f) => dropped.add(f));
    if (flag) flags.push(quoted(flag)); else if (text !== null) keys[key] = text;
  }
  if (turned && change.kind !== edge.kind) keys.kind = change.kind === null ? null : quoted(change.kind);
  const label = "label" in change && change.label !== edge.label ? change.label : null;
  const kept = parts.flags.length > dropped.size || flags.length > 0;      // a flag needs a label before it
  if (parts.label && (label === "" || label === null && !edge.label && dropped.size) && !kept) dropped.add(parts.label);
  else if (parts.label && label !== null) patches.push(replaced(parts.label, quoted(label)));
  for (const value of dropped) patches.push(removeOne(source, list, list.items.find((item) => item.value === value)));
  const words = [...(!parts.label && (label || flags.length) ? [quoted(label ?? "")] : []), ...flags];
  if (words.length) {
    const before = last(parts.flags) ?? parts.label ?? parts.to;
    patches.push(patch(before.to, before.to, words.map((word) => `, ${word}`).join("")));
  }
  return [...patches, ...setKeys(source, edge, keys)];
}
export const swapped = ({ from, to, leave, arrive }) => ({ from: to, to: from, leave: arrive, arrive: leave });

export function setDirection(flow, dir) { return flow.dir === dir ? [] : setArgument(flow, "dir", flow.dirValue, quoted(dir)); }

// Several changes, each made to the source as the ones before it left it: inTurn(flow, (f) => …, (f) => …).
export function inTurn(flow, ...makes) {
  let now = flow;
  for (const make of makes) {
    const change = edit(now, make(now));
    if (change) now = readFlow(applied(now.source, change), () => flow.kit);
  }
  return now === flow ? [] : [patch(0, flow.source.length, now.source)];      // `edit` trims it to what differs
}

// Another id for a box or an area, its arrows and its area following
export function renameId(flow, id, to) {
  if (id === to || nodeOf(flow, to) || areaOf(flow, to)) return [];
  const node = nodeOf(flow, id), text = quoted(to);
  return [
    replaced(node ? node.list.items[0].value : areaOf(flow, id).parts.id, text),
    ...flow.chained ? [] : flow.edges.flatMap((edge) => ["from", "to"].filter((end) => edge[end] === id).map((end) => replaced(edge.parts[end], text))),
    ...flow.areas.flatMap((area) => area.parts.holds.items.filter((item) => item.value.value === id).map((item) => replaced(item.value, text))),
  ];
}

// ---- areas ----
// The patches that take `gone` out of what an area holds
function unheld(flow, area, gone) {
  const found = new Set(area.holds.flatMap((id, i) => (gone.has(id) ? [i] : [])));
  return found.size ? removeItems(flow.source, area.parts.holds, found) : [];
}

function areaText({ id, title, holds, colour, kind, at: place, size, layer }) {
  const more = {};
  if (kind) more.kind = quoted(kind);
  if (colour) more.colour = String(colour);
  if (place) more.at = lengths(place);
  if (size) more.size = lengths(size);
  if (layer) more.layer = quoted(layer);
  const held = holds.length === 1 ? `(${quoted(holds[0])},)` : `(${holds.map(quoted).join(", ")})`;
  return `(${[quoted(id), quoted(title), held, ...Object.keys(more).length ? [dict(more)] : []].join(", ")})`;
}

export const freshAreaId = (flow, title) => freshId(flow, title.trim() ? title : "area");

// A new area, { id, title, holds, colour, kind, at, size, layer }, all but the title optional. What it is to hold leaves
// the areas it was in; where all of it was in one, the new area goes in there.
export function addArea(flow, area) {
  const id = area.id ?? freshAreaId(flow, area.title), holds = area.holds ?? [];
  const homes = new Set(holds.map((one) => holderOf(flow, one)?.id ?? null)), home = homes.size === 1 ? [...homes][0] : null;
  const gone = new Set(holds), text = areaText({ ...area, id, holds });
  return inTurn(flow,
    (now) => now.areas.flatMap((other) => unheld(now, other, gone)),
    (now) => (!now.areaList ? setArgument(now, "areas", null, `(${text},)`) : insertAfter(now.source, now.areaList, now.areaList.items.length - 1, text)),
    (now) => (home === null ? [] : [append(areaOf(now, home).parts.holds, quoted(id))]));
}

export const renameArea = (flow, id, title) => [replaced(areaOf(flow, id).parts.title, quoted(title))];

// The areas go and what they held stays, in the area that was around them if there is one. Their arrows go with them.
export function removeAreas(flow, ids) {
  return inTurn(flow, ...ids.map((id) => (now) => {
    const i = now.areas.findIndex((area) => area.id === id), area = now.areas[i], home = holderOf(now, id);
    if (!area) return [];
    const patches = removeItems(now.source, now.areaList, new Set([i]));
    if (home && !area.holds.length) patches.push(...unheld(now, home, new Set([id])));
    else if (home) patches.push(replaced(home.parts.holds.items[home.holds.indexOf(id)].value, area.holds.map(quoted).join(", ")));
    if (!now.chained) patches.push(...removeEdges(now, now.edges.flatMap((edge, k) => (edge.from === id || edge.to === id ? [k] : []))));
    return patches;
  }));
}

function moveInto(flow, home, ids) {
  return inTurn(flow, ...ids.map((id) => [
    (now) => now.areas.filter((area) => area.id !== home).flatMap((area) => unheld(now, area, new Set([id]))),
    (now) => (home === null || areaOf(now, home).holds.includes(id) ? [] : [append(areaOf(now, home).parts.holds, quoted(id))]),
  ]).flat());
}
// Boxes and areas become members of an area, leaving the one they were in, or with null of none. An area is never put inside itself.
export function putIn(flow, area, ids) {
  return moveInto(flow, area, ids.filter((id) => id !== area && !(areaOf(flow, id) && heldBy(flow, id).includes(area))));
}
// Out of the area that holds it, one step: into the area around that one, if there is one
export function takeOut(flow, ids) {
  return inTurn(flow, ...ids.map((id) => (now) => {
    const home = holderOf(now, id);
    return home ? moveInto(now, holderOf(now, home.id)?.id ?? null, [id]) : [];
  }));
}

// Moves an area and all it holds by [dx, dy] points, giving places. `seen` has the middles as the picture has them,
// { nodes: { id: [x, y] }, areas: { id: [x, y] } }, for what has no place of its own yet.
export function moveArea(flow, id, [dx, dy], seen = {}) {
  const moved = (at) => [at[0] + dx, at[1] + dy];
  const inside = heldBy(flow, id), patches = [];
  for (const node of flow.nodes.filter((one) => inside.includes(one.id))) {
    const from = seen.nodes?.[node.id] ?? node.at;
    if (from) patches.push(...place(flow, { [node.id]: { at: moved(from) } }));
  }
  // an area drawn round its members goes where they go; one with a frame of its own, or with nothing in it, is moved itself
  for (const area of [id, ...inside].map((one) => areaOf(flow, one)).filter(Boolean)) {
    const from = seen.areas?.[area.id] ?? area.at;
    if (from && (!area.holds.length || "at" in area.keys || "size" in area.keys)) patches.push(...setKeys(flow.source, area, { at: lengths(moved(from)) }));
  }
  return patches;
}

// An area's frame and options: any of at, size, colour and kind, null for none, and `filled`, whether it has a background. A kind
// takes the area's own colour with it.
export function setArea(flow, id, change) {
  const area = areaOf(flow, id), wanted = {};
  if ("kind" in change) {
    wanted.kind = change.kind === null ? null : quoted(change.kind);
    if (!("colour" in change)) wanted.colour = null;
  }
  if ("colour" in change) wanted.colour = change.colour === null ? null : String(change.colour);
  if ("filled" in change) wanted.fill = change.filled ? null : "none";
  for (const key of ["at", "size"]) if (key in change) wanted[key] = change[key] && lengths(change[key]);
  return setKeys(flow.source, area, wanted);
}

// ---- layers ----
const entryText = (name, { hidden, locked } = {}) => {
  const flags = Object.entries({ hidden, locked }).filter(([, on]) => on).map(([key]) => [key, "true"]);
  return flags.length ? `(${quoted(name)}, ${dict(Object.fromEntries(flags))})` : quoted(name);
};

// Sets what boxes, areas and arrows say their layer is, or with null takes it away
function sayLayer(flow, name, { nodes = [], areas = [], edges = [] }) {
  const text = name === null ? null : quoted(name);
  const patches = [...nodes.map((id) => nodeOf(flow, id)), ...areas.map((id) => areaOf(flow, id))].flatMap((thing) => setKeys(flow.source, thing, { layer: text }));
  if (!edges.length) return patches;
  if (!flow.chained) return [...patches, ...edges.flatMap((k) => setKeys(flow.source, flow.edges[k], { layer: text }))];
  return [...patches, ...writeEdges(flow, flow.edges.map((edge, k) => edgeText(edges.includes(k) ? { ...edge, layer: name } : edge)))];
}

// every box, area and arrow that says `name`, or that says nothing
function saying(flow, name) {
  const pick = (list, key) => list.flatMap((one, i) => (one.layer === name ? [key(one, i)] : []));
  return { nodes: pick(flow.nodes, (node) => node.id), areas: pick(flow.areas, (area) => area.id), edges: pick(flow.edges, (_, k) => k) };
}

// What says no layer is in the first one. Before another becomes the first, they have to say so.
const pinFirst = (flow) => sayLayer(flow, flow.layers[0].name, saying(flow, null));

// Puts boxes, areas (by id) and arrows (by place in the list) in a layer: setLayer(flow, "Planned", { nodes, areas, edges })
export function setLayer(flow, name, things) {
  const i = flow.layers.findIndex((layer) => layer.name === name);
  return i < 0 ? [] : sayLayer(flow, i ? name : null, things);      // the first needs no saying
}

// A new layer, at the front unless `at` says where. A chart with none gets `base` for what it has already.
export function addLayer(flow, name, { at = flow.layers.length || 1, hidden = false, locked = false, base = "Base" } = {}) {
  if (flow.layers.some((layer) => layer.name === name) || !flow.layers.length && name === base) return [];
  if (!flow.layers.length) return inTurn(flow, (now) => setArgument(now, "layers", now.layerList, `(${quoted(base)},)`), (now) => addLayer(now, name, { at, hidden, locked }));
  const text = entryText(name, { hidden, locked });
  return inTurn(flow, (now) => (at ? [] : pinFirst(now)), (now) => {
    const { items } = now.layerList, item = items[at];
    if (!item) return insertAfter(now.source, now.layerList, items.length - 1, text);
    const line = startOfLine(now.source, item.from), indent = now.source.slice(line, item.from);
    return [patch(item.from, item.from, blank(indent) && line > now.layerList.from ? `${text},\n${indent}` : `${text}, `)];
  });
}

export function renameLayer(flow, name, to) {
  const layer = flow.layers.find((one) => one.name === name);
  if (!layer || flow.layers.some((one) => one.name === to)) return [];
  return [replaced(layer.options ? layer.value.items[0].value : layer.value, quoted(to)), ...sayLayer(flow, to, saying(flow, name))];
}

// What was in it goes to the layer below, or from the first to the one above. With the last layer goes all talk of layers.
export function removeLayer(flow, name) {
  const i = flow.layers.findIndex((layer) => layer.name === name);
  if (i < 0) return [];
  if (flow.layers.length === 1) {
    return inTurn(flow, (now) => sayLayer(now, null, saying(now, name)), (now) => [removeOne(now.source, now.args, now.args.items.find((item) => item.name === "layers"))]);
  }
  const below = flow.layers[i ? i - 1 : 1].name;
  return inTurn(flow, (now) => sayLayer(now, below, saying(now, name)), (now) => removeItems(now.source, now.layerList, new Set([i])));
}

// Moves a layer to place `to`, counted from the back. Everything stays in the layer it was in.
export function moveLayer(flow, name, to) {
  const from = flow.layers.findIndex((layer) => layer.name === name);
  to = Math.max(0, Math.min(flow.layers.length - 1, to));
  if (from < 0 || from === to) return [];
  return inTurn(flow, (now) => (from && to ? [] : pinFirst(now)), (now) => reordered(now.source, now.layerList, from, to));
}

function setFlag(flow, name, key, on) {
  const layer = flow.layers.find((one) => one.name === name);
  if (!layer || layer[key] === on) return [];
  if (!layer.options) return [replaced(layer.value, entryText(name, { [key]: true }))];
  const keys = keysOf(layer.value.items), entry = { list: layer.value, keys };
  if (on) return setKeys(flow.source, entry, { [key]: "true" });
  if (layer.options.items.some((item) => item.name !== key)) return setKeys(flow.source, entry, { [key]: null });
  const text = flow.source.slice(layer.value.from, layer.value.to);
  return /\/[/*]/.test(text) ? setKeys(flow.source, entry, { [key]: "false" }) : [replaced(layer.value, quoted(name))];      // a comment in it stays
}
export const hideLayer = (flow, name, hidden = true) => setFlag(flow, name, "hidden", hidden);
export const lockLayer = (flow, name, locked = true) => setFlag(flow, name, "locked", locked);

// ---- order ----
// Moves item `from` of a list to place `to`. Items on lines of their own take their lines, with what is said beside them.
function reordered(source, list, from, to) {
  const order = list.items.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const lines = list.items.map((item) => {
    const start = startOfLine(source, item.from), after = item.comma < 0 ? item.to : item.comma + 1;
    let end = afterLineComment(source, after);
    const own = start > list.from && blank(source.slice(start, item.from)) && /^[ \t]*(\/\/.*)?$/.test(source.slice(after, end)) && source[end] === "\n";
    return own ? { start, end: end + 1, text: source.slice(start, item.to) + "," + source.slice(after, end + 1) } : null;
  });
  const moved = order.flatMap((i, k) => (i === k ? [] : [k]));
  if (moved.every((k) => lines[k])) return moved.map((k) => patch(lines[k].start, lines[k].end, lines[order[k]].text));
  return moved.map((k) => patch(list.items[k].from, list.items[k].to, source.slice(list.items[order[k]].from, list.items[order[k]].to)));
}

// In front of, or behind, the others of its layer: a box or an area by its id, an arrow by its place in the list. Areas
// are ordered among those in the same area. A box's place in the list also steers the automatic layout, so give the
// boxes their places first where they are to stay.
function toEnd(flow, what, id, front) {
  if (what === "edge" && flow.chained) return inTurn(flow, (now) => writeEdges(now, now.edges.map(edgeText)), (now) => toEnd(now, what, id, front));
  const [things, list] = { node: [flow.nodes, flow.nodeList], edge: [flow.edges, flow.edgeList], area: [flow.areas, flow.areaList] }[what];
  const i = what === "edge" ? id : things.findIndex((one) => one.id === id), thing = things[i];
  if (!thing) return [];
  const peers = things.flatMap((one, j) => (layerOf(flow, one) === layerOf(flow, thing) && (what !== "area" || holderOf(flow, one.id) === holderOf(flow, id)) ? [j] : []));
  const to = front ? peers.at(-1) : peers[0];
  if (to === i) return [];
  // the arrows of a chart without any written go by the order of the boxes, so they are written out before it changes
  return [...what === "node" && flow.chained ? writeEdges(flow, flow.edges.map(edgeText)) : [], ...reordered(flow.source, list, i, to)];
}
export const toFront = (flow, what, id) => toEnd(flow, what, id, true);
export const toBack = (flow, what, id) => toEnd(flow, what, id, false);
