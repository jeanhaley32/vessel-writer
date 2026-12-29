// Which part of a drawn flowchart is which box and which arrow. The words in the drawing are outlines, so nothing in it can be
// read back; a drawing asked for with `parts` instead carries the position of each node and edge in its list as a number in a
// stroke attribute (docs/typst-figures.md, "For whoever builds an editor on it"). Everything here is in the units and from the
// origin of a node's `at`, so it does not depend on how large the drawing is shown.
const BOX = 1, LEAST = 2, LABEL = 3, ORIGIN = 4, POINTS = 5, KIND = 100000;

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

// The boxes and arrows of `svg`, drawn from a chart of `boxes` boxes and `arrows` arrows; null when the two do not match, as
// when the drawing is of another source, or draws the chart twice.
//   nodes[i]  { x, y, w, h, least: [w, h], points: [[x, y], …] }   its middle and size, what its text needs, and where an
//             arrow can take hold, from the middle, in the order of POINTS in flow-model.js
//   edges[k]  { lines: [{ d, matrix }], from: [x, y], to: [x, y], label: { x, y, w, h } | null }, or null for one not drawn
//   view      { x, y, w, h } of the whole drawing by its top left corner
export function readPicture(svg, { boxes, arrows }) {
  const view = svg.viewBox.baseVal, found = { [BOX]: [], [LEAST]: [], [LABEL]: [], [POINTS]: [] }, strokes = [];
  let origin = null;
  for (const el of svg.querySelectorAll("path[stroke]")) {
    const code = Math.round(Number(el.getAttribute("stroke-miterlimit"))), d = el.getAttribute("d") ?? "";
    if (code >= KIND) {
      const kind = Math.floor(code / KIND), i = code % KIND, matrix = matrixOf(el, svg), points = cornersOf(d).map((p) => through(matrix, p));
      if (points.length < 2 || !points.flat().every(Number.isFinite)) return null;
      if (kind === ORIGIN) { if (origin) return null; origin = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))]; continue; }
      if (!found[kind] || i >= (kind === LABEL ? arrows : boxes) || found[kind][i]) return null;
      found[kind][i] = points;
      continue;
    }
    const extra = (Number(el.getAttribute("stroke-width")) * 1e6) % 10000, k = Math.round(extra) - 1;
    if (k >= 0 && k < arrows && Math.abs(extra - k - 1) < 0.01 && /^[\d\s.,eE+\-MmLlHhVvCcZz]+$/.test(d)) (strokes[k] ??= []).push(el);
  }
  const all = (kind) => Array.from({ length: boxes }, (_, i) => found[kind][i]);
  if (!origin || [BOX, LEAST, POINTS].some((kind) => all(kind).includes(undefined))) return null;
  const from = new DOMMatrix().translate(-origin[0], -origin[1]);
  const frame = (points) => frameOf(points.map((p) => through(from, p)));
  const nodes = all(BOX).map((points, i) => {
    const box = frame(points), least = frame(found[LEAST][i]);
    return { ...box, least: [least.w, least.h], points: found[POINTS][i].slice(0, 8).map((p) => { const [x, y] = through(from, p); return [x - box.x, y - box.y]; }) };
  });
  if (nodes.some((node) => node.points.length < 8)) return null;
  const edges = Array.from({ length: arrows }, (_, k) => {
    if (!strokes[k]) return null;
    const lines = strokes[k].map((el) => ({ el, d: el.getAttribute("d"), matrix: from.multiply(matrixOf(el, svg)) }));
    const line = lines.reduce((a, b) => (b.el.getTotalLength() > a.el.getTotalLength() ? b : a)), length = line.el.getTotalLength();      // the others are its heads
    // not at 0: Typst's paths begin with a move to nowhere
    const [start, middle, end] = [Math.min(0.01, length), length / 2, length].map((at) => { const p = line.el.getPointAtLength(at); return through(line.matrix, [p.x, p.y]); });
    return { lines: lines.map(({ d, matrix }) => ({ d, matrix })), from: start, middle, to: end, label: found[LABEL][k] ? frame(found[LABEL][k]) : null };
  });
  return { nodes, edges, view: { x: view.x - origin[0], y: view.y - origin[1], w: view.width, h: view.height } };
}
