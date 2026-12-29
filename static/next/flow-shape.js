// The boxes of a flowchart as house.typ draws them, worked out in the page, so that one being moved, resized or changed can be
// shown before Typst has drawn it. The rules and their numbers are house.typ's (_slant, _outline, _touch) and fletcher's shapes;
// tests/next_flow_live.test.mjs holds the two against each other. A box is about its own middle, x to the right, y down, in points.
export const FACES = { top: [0, -1], "top-right": [1, -1], right: [1, 0], "bottom-right": [1, 1], bottom: [0, 1], "bottom-left": [-1, 1], left: [-1, 0], "top-left": [-1, -1] };
export const CAPS = 0.658;      // the height of a line of words, of its size: from the baseline to the top of a capital
export const LEADING = 0.5;     // from there to the baseline above
export const WORDS = 10, LABEL = 8;      // the sizes of a box's words and an arrow's
const INSET = 7, TEXT_INSET = 3, ROUND = 4;
const tan = (degrees) => Math.tan(degrees * Math.PI / 180), sin = (degrees) => Math.sin(degrees * Math.PI / 180);

export const heightOf = (lines, size) => size * (CAPS + (lines - 1) * (CAPS + LEADING));

// What a shape takes to hold words of a size, and the words a shape of a least size holds
export function leastFor(shape, [w, h]) {
  if (shape === "text") return [w, h];
  w += 2 * INSET; h += 2 * INSET;
  switch (shape) {
    case "pill": return w >= h ? [w + h / 4, h] : [w, h + w / 4];
    case "diamond": return [w * 1.75, h * 1.75];
    case "circle": return [Math.max(w, h), Math.max(w, h)];
    case "ellipse": { const f = 1 + 0.5 * (Math.SQRT2 - 1); return [w * f, h * f]; }
    case "io": return [w + 1.5 * h * tan(20), h];
    case "hex": return [w + 0.8 * h * tan(30), h];
    case "house": return [w, h + w / 2 * tan(10)];
    case "chevron": return [w, h + 0.8 * w * tan(10)];
    case "db": return [w, h + 0.75 * w * sin(8)];
    default: return [w, h];
  }
}

export function roomIn(shape, [w, h]) {
  if (shape === "text") return [w, h];
  switch (shape) {
    case "pill": if (w - h / 4 >= h) w -= h / 4; else h -= w / 4; break;
    case "diamond": w /= 1.75; h /= 1.75; break;
    case "ellipse": { const f = 1 + 0.5 * (Math.SQRT2 - 1); w /= f; h /= f; break; }
    case "io": w -= 1.5 * h * tan(20); break;
    case "hex": w -= 0.8 * h * tan(30); break;
    case "house": h -= w / 2 * tan(10); break;
    case "chevron": h -= 0.8 * w * tan(10); break;
    case "db": h -= 0.75 * w * sin(8); break;
  }
  return [w - 2 * INSET, h - 2 * INSET];
}

// How far the slanted part reaches: a skewed side, a point, a roof, a lid
export function slant(shape, [lw, lh], [w, h]) {
  switch (shape) {
    case "io": return Math.min(h * tan(20), (w - lw) / 1.5 + lh * tan(20));
    case "hex": return Math.min(h * tan(30), (w - lw) / 0.8 + lh * tan(30));
    case "house": return Math.min(w / 2 * tan(10), h - lh + lw / 2 * tan(10));
    case "chevron": return Math.min(w / 2 * tan(10), (h - lh) / 1.6 + lw / 2 * tan(10));
    case "db": return Math.min(w / 2 * sin(8), (h - lh) / 1.5 + lw / 2 * sin(8));
    default: return 0;
  }
}

// How far below the middle of the box its words are
export const wordsBelow = (shape, least, size) => slant(shape, least, size) * ({ house: 0.5, db: 0.75 }[shape] ?? 0);

const n = (value) => Math.round(value * 1000) / 1000;
const arc = (cx, cy, rx, ry, from, to, steps = 24) => Array.from({ length: steps + 1 }, (_, i) => { const t = from + (to - from) * i / steps; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; });
const PI = Math.PI;

// The outline: { d, ring: the front of a database's lid or null, corners: the same as straight steps, small enough to look round }
export function outline(shape, least, size) {
  const [a, b] = [size[0] / 2, size[1] / 2], s = slant(shape, least, size);
  const straight = (corners) => ({ d: "M" + corners.map(([x, y]) => `${n(x)} ${n(y)}`).join("L") + "Z", ring: null, corners });
  switch (shape) {
    case "diamond": return straight([[-a, 0], [0, -b], [a, 0], [0, b]]);
    case "io": return straight([[-a, b], [-a + s, -b], [a, -b], [a - s, b]]);
    case "hex": return straight([[-a, 0], [-a + s / 2, -b], [a - s / 2, -b], [a, 0], [a - s / 2, b], [-a + s / 2, b]]);
    case "house": return straight([[-a, b], [-a, s - b], [0, -b], [a, s - b], [a, b]]);
    case "chevron": return straight([[-a, b], [-a, s - b], [0, -b], [a, s - b], [a, b], [0, b - s]]);
    case "circle": case "ellipse":
      return { d: `M${n(-a)} 0A${n(a)} ${n(b)} 0 1 1 ${n(a)} 0A${n(a)} ${n(b)} 0 1 1 ${n(-a)} 0Z`, ring: null, corners: arc(0, 0, a, b, 0, 2 * PI, 96).slice(1) };
    case "db": return { d: `M${n(-a)} ${n(s - b)}A${n(a)} ${n(s)} 0 0 1 ${n(a)} ${n(s - b)}V${n(b - s)}A${n(a)} ${n(s)} 0 0 1 ${n(-a)} ${n(b - s)}Z`,
      ring: `M${n(a)} ${n(s - b)}A${n(a)} ${n(s)} 0 0 1 ${n(-a)} ${n(s - b)}`, corners: [...arc(0, s - b, a, s, PI, 2 * PI, 48), ...arc(0, b - s, a, s, 0, PI, 48)] };
    default: {
      const r = shape === "pill" ? Math.min(a, b) : shape === "text" ? 0 : Math.min(ROUND, a, b);
      if (!r) return straight([[-a, -b], [a, -b], [a, b], [-a, b]]);
      const q = `A${n(r)} ${n(r)} 0 0 1 `;
      return { d: `M${n(r - a)} ${n(-b)}H${n(a - r)}${q}${n(a)} ${n(r - b)}V${n(b - r)}${q}${n(a - r)} ${n(b)}H${n(r - a)}${q}${n(-a)} ${n(b - r)}V${n(r - b)}${q}${n(r - a)} ${n(-b)}Z`, ring: null,
        corners: [...arc(a - r, r - b, r, r, -PI / 2, 0, 12), ...arc(a - r, b - r, r, r, 0, PI / 2, 12), ...arc(r - a, b - r, r, r, PI / 2, PI, 12), ...arc(r - a, r - b, r, r, PI, 1.5 * PI, 12)] };
    }
  }
}
// What an arrow is cut at. Words with no size of their own are cut a little clear of.
export const edgeOf = ({ shape, least, size, sized }) => outline(shape, least, shape === "text" && !sized ? size.map((length) => length + 2 * TEXT_INSET) : size).corners;

// Where the segment p to q first meets the outline, as a part of the way, or null
export function meets(corners, [px, py], [qx, qy]) {
  let first = null;
  const [dx, dy] = [qx - px, qy - py];
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % corners.length], [ex, ey] = [bx - ax, by - ay], cross = dx * ey - dy * ex;
    if (Math.abs(cross) < 1e-12) continue;
    const t = ((ax - px) * ey - (ay - py) * ex) / cross, u = ((ax - px) * dy - (ay - py) * dx) / cross;
    if (t >= 0 && t <= 1 && u >= -1e-9 && u <= 1 + 1e-9 && (first === null || t < first)) first = t;
  }
  return first;
}

// Where a point of the box is: on the way from the middle to that side or corner of the box around it
export function touch(shape, least, size, point) {
  const [fx, fy] = FACES[point], to = [fx * size[0] / 2, fy * size[1] / 2];
  const part = meets(outline(shape, least, size).corners, [0, 0], to.map((length) => length * 1.001));
  return part === null ? to : to.map((length) => length * 1.001 * part);
}
export const TEXT_ROOM = 2 * TEXT_INSET;
