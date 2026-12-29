// Which part of a drawn flowchart is which box and which arrow. The words in the drawing are outlines, so nothing in it can be
// read back; a drawing asked for with `parts` instead carries the position of each node and edge in its list as a number in a
// stroke attribute (docs/typst-figures.md, "For whoever builds an editor on it"). Everything here is in the units and from the
// origin of a node's `at`, so it does not depend on how large the drawing is shown.
const BOX = 1, LEAST = 2, LABEL = 3, ORIGIN = 4, POINTS = 5, WORDS = 6, WORD = 7, KIND = 100000;
const AREA = 8, AREA_LEAST = 9, AREA_TITLE = 10, AREA_POINTS = 11, AREA_WORDS = 12, AREA_FRAME = 13;

function matrixOf(el, svg) {      // to the drawing's own units; from the attributes, so a hidden drawing can be read too
  let matrix = new DOMMatrix();
  for (; el && el !== svg; el = el.parentElement) {
    const own = el.transform?.baseVal?.consolidate()?.matrix;
    if (own) matrix = DOMMatrix.fromMatrix(own).multiply(matrix);
  }
  return matrix;
}

function cornersOf(d) {      // of a path of straight lines
  const out = [];
  let x = 0, y = 0;
  for (const [, step, rest] of d.matchAll(/([MmLlHhVv])([^A-Za-z]*)/g)) {
    const [a = 0, b = 0] = (rest.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number), whole = step === step.toUpperCase();
    const [dx, dy] = /h/i.test(step) ? [a, whole ? y : 0] : /v/i.test(step) ? [whole ? x : 0, a] : [a, b];
    [x, y] = whole ? [dx, dy] : [x + dx, y + dy];
    if (/m/i.test(step) && out.length) out[out.length - 1] = [x, y]; else out.push([x, y]);
  }
  return out;
}

const through = (matrix, [x, y]) => { const p = matrix.transformPoint({ x, y }); return [p.x, p.y]; };
function frameOf(points) {      // the box around them, by its middle
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}

// The boxes, arrows and areas of `svg`, drawn from a chart of `boxes` boxes, `arrows` arrows and `areas` areas; null when the
// two do not match, as when the drawing is of another source, or draws the chart twice. `hidden` is what is in a hidden
// layer, as hiddenOf in flow-model.js gives it: { nodes, areas }, Sets of places in the lists. Those have no marks and are
// null here, and so is an arrow that is not drawn.
//   nodes[i]  { x, y, w, h, least: [w, h], points: [[x, y], …] }   its middle and size, what its text needs, and where an
//             arrow can take hold, from the middle, in the order of POINTS in flow-model.js
//             els: { outline: [its paths], words: the group of its label or null }
//   areas[j]  { x, y, w, h, least: { x, y, w, h }, title: { x, y, w, h }, points }   its frame, the frame what it holds needs
//             (which need not share its middle), where its title is, and where an arrow can take hold, as a box's
//             els: { frame: the group of its frame, words: the group of its title }
//   edges[k]  { way: its line as points, label: { x, y, w, h } | null, els: { strokes: [its line and heads], words } }, or null
//             for one not drawn
//   view      { x, y, w, h } of the whole drawing by its top left corner
//   main      the group all of that is directly in, and `origin`, where [0, 0] is in it
export function readPicture(svg, { boxes, arrows, areas = 0, hidden = {} }) {
  const view = svg.viewBox.baseVal, strokes = [];
  const counts = { [BOX]: boxes, [LEAST]: boxes, [LABEL]: arrows, [POINTS]: boxes, [AREA]: areas, [AREA_LEAST]: areas, [AREA_TITLE]: areas, [AREA_POINTS]: areas };
  const found = Object.fromEntries(Object.keys(counts).map((kind) => [kind, []]));
  const inside = { [WORDS]: [], [WORD]: [], [AREA_WORDS]: [], [AREA_FRAME]: [] }, marks = [];
  let origin = null;
  for (const el of svg.querySelectorAll("path[stroke]")) {
    const code = Math.round(Number(el.getAttribute("stroke-miterlimit"))), d = el.getAttribute("d") ?? "";
    if (code >= KIND) {
      marks.push(el);
      if (Math.floor(code / KIND) in inside) { inside[Math.floor(code / KIND)][code % KIND] = el; continue; }
      const kind = Math.floor(code / KIND), i = code % KIND, matrix = matrixOf(el, svg), points = cornersOf(d).map((p) => through(matrix, p));
      if (points.length < 2 || !points.flat().every(Number.isFinite)) return null;
      if (kind === ORIGIN) { if (origin) return null; origin = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))]; continue; }
      if (!found[kind] || i >= counts[kind] || found[kind][i]) return null;
      found[kind][i] = points;
      continue;
    }
    const extra = (Number(el.getAttribute("stroke-width")) * 1e6) % 10000, k = Math.round(extra) - 1;
    if (k >= 0 && k < arrows && Math.abs(extra - k - 1) < 0.01 && /^[\d\s.,eE+\-MmLlHhVvCcZz]+$/.test(d)) (strokes[k] ??= []).push(el);
  }
  // each box and area that is seen has all of its marks, and one that is not has none
  const complete = (count, gone, kinds) => Array.from({ length: count }, (_, i) => kinds.every((kind) => !found[kind][i] === !!gone?.has(i))).every(Boolean);
  if (!origin || !complete(boxes, hidden.nodes, [BOX, LEAST, POINTS]) || !complete(areas, hidden.areas, [AREA, AREA_LEAST, AREA_TITLE, AREA_POINTS])) return null;
  // the group everything is directly in: the nearest that holds every mark
  let main = marks[0].parentElement;
  while (main !== svg && !marks.every((el) => main.contains(el))) main = main.parentElement;
  if (!found[BOX].length && !found[AREA].length) main = svg;      // an empty chart's picture is no part of it, and goes when there is one
  // lines outside of it are no arrows, whatever their width: a kit's key has some
  strokes.forEach((lines, k) => { const own = lines.filter((el) => main.contains(el)); if (own.length) strokes[k] = own; else delete strokes[k]; });
  const direct = (el) => { while (el && el.parentElement !== main) el = el.parentElement; return el ?? null; };
  const away = strokes.flat(), from = new DOMMatrix().translate(-origin[0], -origin[1]);
  const frame = (points) => frameOf(points.map((p) => through(from, p)));
  const holds = (kind, i, box) => found[kind][i].slice(0, 8).map((p) => { const [x, y] = through(from, p); return [x - box.x, y - box.y]; });
  const nodes = Array.from({ length: boxes }, (_, i) => {
    const points = found[BOX][i];
    if (!points) return null;
    const box = frame(points), least = frame(found[LEAST][i]), words = direct(inside[WORDS][i]), outline = [];
    // right before a box's words is the room for them, which is not seen, and before that its outline
    for (let el = words?.previousElementSibling; el?.localName === "path" && !away.includes(el); el = el.previousElementSibling) if (el.hasAttribute("stroke")) outline.unshift(el);
    return { ...box, least: [least.w, least.h], els: { outline, words }, points: holds(POINTS, i, box) };
  });
  if (nodes.some((node) => node && (node.points.length < 8 || !node.els.words))) return null;
  const frames = Array.from({ length: areas }, (_, j) => {
    if (!found[AREA][j]) return null;
    const box = frame(found[AREA][j]);
    return { ...box, least: frame(found[AREA_LEAST][j]), title: frame(found[AREA_TITLE][j]), points: holds(AREA_POINTS, j, box),
      els: { frame: direct(inside[AREA_FRAME][j]), words: direct(inside[AREA_WORDS][j]) } };
  });
  if (frames.some((area) => area && (area.points.length < 8 || !area.els.frame || !area.els.words))) return null;
  const edges = Array.from({ length: arrows }, (_, k) => {
    if (!strokes[k]) return null;
    const line = strokes[k].reduce((a, b) => (b.getTotalLength() > a.getTotalLength() ? b : a)), length = line.getTotalLength(), matrix = from.multiply(matrixOf(line, svg));      // the others are its heads
    // from a little on: Typst's paths begin with a move to nowhere
    const way = Array.from({ length: 65 }, (_, i) => { const p = line.getPointAtLength(Math.max(0.01, length * i / 64)); return through(matrix, [p.x, p.y]); });
    return { way, label: found[LABEL][k] ? frame(found[LABEL][k]) : null, els: { strokes: [line, ...strokes[k].filter((el) => el !== line)], words: direct(inside[WORD][k]) } };
  });
  const inMain = matrixOf(main, svg).inverse().transformPoint({ x: origin[0], y: origin[1] });
  return { nodes, edges, areas: frames, view: { x: view.x - origin[0], y: view.y - origin[1], w: view.width, h: view.height }, main, origin: [inMain.x, inMain.y] };
}
