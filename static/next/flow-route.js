// The way of an arrow between two boxes that have a place, and what is drawn of it: house.typ's `flow` from "way-round" to
// "wire", and fletcher's corners, bends, ends and heads. Like flow-shape.js it is held against Typst by next_flow_live.test.mjs.
//
// A chart is { dir, nodes: [{ x, y, size: [w, h], least: [w, h], shape, sized, placed }], edges: [{ a, b, leave, arrive, tell }] },
// a and b being indexes and `tell` the size of the arrow's words or null; x to the right and y down, in points.
// Areas are nodes too, after the boxes, of shape "area" and with `holds`: a Set of the indexes of all that is in it.
import { FACES, edgeOf, meets, touch } from "./flow-shape.js?v=3S";

const LANE = 11, SEP = 3, CORNER = 5, TWIN = 12;
const hypot = ([x, y], [u, v]) => Math.hypot(u - x, v - y);

export class Routes {
  // (u, m): across the way the chart runs, and along it, as house.typ counts
  constructor(chart) {
    this.chart = chart;
    this.across = chart.dir === "right" || chart.dir === "left";
    const { nodes, dir } = chart;
    this.um = ({ right: (x, y) => [y, x], left: (x, y) => [y, -x], down: (x, y) => [x, y], up: (x, y) => [x, -y] })[dir];
    this.xy = ({ right: (u, m) => [m, u], left: (u, m) => [-m, u], down: (u, m) => [u, m], up: (u, m) => [u, -m] })[dir];
    this.spot = nodes.map((node) => this.um(node.x, node.y));
    this.ext = nodes.map(({ size: [w, h], shape }) => { const line = shape === "area" ? 0 : 1; return this.across ? [h + line, w + line] : [w + line, h + line]; });
    this.ways = new Map();
  }
  #area(v) { return this.chart.nodes[v].shape === "area"; }
  #holds(v, other) { return !!this.chart.nodes[v].holds?.has(other); }

  #around(v, room) {
    const [u, m] = this.spot[v], [w, h] = this.ext[v];
    return [u - w / 2 - room, u + w / 2 + room, m - h / 2 - room, m + h / 2 + room];
  }
  #others(a, b) { return this.spot.map((_, v) => v).filter((v) => v !== a && v !== b && !this.#area(v) && !this.#holds(a, v) && !this.#holds(b, v)); }
  crosses(points, others) {
    return others.some((v) => { const box = this.#around(v, 4); return points.some((p, j) => j > 0 && passes(points[j - 1], p, box)); });
  }
  #pointed(edge) { return edge.leave !== "auto" || edge.arrive !== "auto" || this.#area(edge.a) || this.#area(edge.b); }
  #same(k, j) { const p = this.chart.edges[k], q = this.chart.edges[j]; return (p.a === q.a && p.b === q.b) || (p.a === q.b && p.b === q.a); }
  #say({ tell }) { return tell && (this.across ? { u: tell[1], m: tell[0] } : { u: tell[0], m: tell[1] }); }

  // Which arrows keep the way the automatic layout gave them: `drawn` is that way as points, or null
  keeps(k, drawn) {
    const { nodes, edges } = this.chart, edge = edges[k], { a, b } = edge;
    if (!drawn || this.#pointed(edge) || nodes[a].placed || nodes[b].placed) return false;
    const placed = this.#others(a, b).filter((v) => nodes[v].placed), way = drawn.map(([x, y]) => this.um(x, y));
    if (!nodes.some((node) => node.placed)) return true;
    if (this.crosses(way, placed)) return false;
    const steps = this.#ranks(), d = steps[b] - steps[a], long = d < -1 || (d > 1 && !straight(way));
    return !(long && !this.crosses([this.spot[a], this.spot[b]], this.#others(a, b)));
  }
  #ranks() {
    if (this.ranks) return this.ranks;
    const { nodes } = this.chart, rank = nodes.map(() => 0), first = (v) => (this.#area(v) ? Math.min(...nodes[v].holds, v) : v);
    const on = this.chart.edges.map(({ a, b }) => ({ a: first(a), b: first(b) })).filter(({ a, b }) => a < b);
    nodes.forEach((_, v) => { for (const { a, b } of on) if (b === v) rank[v] = Math.max(rank[v], rank[a] + 1); });
    return this.ranks = rank;
  }

  // { points, bend, label: the middle of its words or null for beside the bend, turns }, or null for an arrow that is not drawn
  way(k) {
    if (!this.ways.has(k)) this.ways.set(k, this.#find(k));
    return this.ways.get(k);
  }
  #find(k) {
    const edge = this.chart.edges[k], { a, b } = edge;
    if (a === b || this.#holds(a, b) || this.#holds(b, a)) return null;
    if (this.#pointed(edge)) return this.#wire(k);
    const ends = [this.spot[a], this.spot[b]], tell = this.#say(edge), others = this.#others(a, b);
    if ([0, 1].every((z) => Math.abs(ends[0][z] - ends[1][z]) < this.#reach(a, b, z))) return null;
    const twins = [...Array(k).keys()].filter((j) => !this.#pointed(this.chart.edges[j]) && this.#same(k, j)).length;
    const round = this.crosses(ends, others) ? this.#round(a, b, twins, tell, others) : null;
    if (round) return this.#done([ends[0], ...round.turns, ends[1]], 0, round.word);
    if (twins) return this.#done(ends, 35 * twins * (this.across ? -1 : 1), null);
    return this.#done(ends, 0, tell && this.#beside(this.#rim(a, ends[1]), this.#rim(b, ends[0]), tell));
  }
  #done(points, bend, label) { return { points: points.map((p) => this.xy(...p)), bend, label: label && this.xy(...label) }; }
  #reach(a, b, z) { return (this.ext[a][z] + this.ext[b][z]) / 2; }

  #round(a, b, taken, tell, others) {
    const { spot, ext } = this;
    for (const z of [1, 0]) {
      const y = 1 - z, [lo, hi] = spot[a][z] <= spot[b][z] ? [a, b] : [b, a];
      const s = spot[lo][z] + ext[lo][z] / 2 + LANE, e = spot[hi][z] - ext[hi][z] / 2 - LANE;
      if (e - s < LANE) continue;
      const between = others.map((v) => this.#around(v, 10)).filter((r) => r[2 * z] < e + 10 && r[2 * z + 1] > s - 10);
      if (!between.length) continue;
      const centre = (spot[a][y] + spot[b][y]) / 2;
      const lanes = [[Math.min(...between.map((r) => r[2 * y])) - taken * 9, -1], [Math.max(...between.map((r) => r[2 * y + 1])) + taken * 9, 1]];
      for (const [c, side] of lanes.sort((p, q) => Math.abs(p[0] - centre) - Math.abs(q[0] - centre))) {
        const off = (v) => {
          const here = spot[v][y], half = ext[v][y] / 2, most = Math.min(half / 2 + taken * 10, Math.max(half - 4, 0), Math.abs(c - here));
          return c < here ? here - most : here + most;
        };
        let turns = [[off(lo), s], [c, s], [c, e], [off(hi), e]], word = tell && [c + side * ((z === 1 ? tell.u : tell.m) / 2 + SEP), (s + e) / 2];
        if (z === 0) { turns = turns.map(([p, q]) => [q, p]); word = word && [word[1], word[0]]; }
        if (lo !== a) turns.reverse();
        if (!this.crosses([spot[a], ...turns, spot[b]], others)) return { turns, word };
      }
    }
    return null;
  }

  #beside(p, q, tell) {
    const dc = q[0] - p[0], dm = q[1] - p[1], c = (p[0] + q[0]) / 2, m = (p[1] + q[1]) / 2;
    if (Math.abs(dm) >= Math.abs(dc)) return [c + (this.across ? -1 : 1) * (tell.u / 2 + SEP + (dm === 0 ? 0 : Math.abs(dc / dm)) * tell.m / 2), m];
    return [c, m + (this.across ? 1 : -1) * (tell.m / 2 + SEP + Math.abs(dm / dc) * tell.u / 2)];
  }
  #rim(v, p) {
    const c = this.spot[v], d = [p[0] - c[0], p[1] - c[1]], t = Math.min(0.5, ...[0, 1].filter((z) => d[z] !== 0).map((z) => this.ext[v][z] / 2 / Math.abs(d[z])));
    return [c[0] + d[0] * t, c[1] + d[1] * t];
  }

  #leaving(v, from, p) {      // where the line from a point in an area to p leaves its frame
    const d = [p[0] - from[0], p[1] - from[1]], t = Math.min(1, ...[0, 1].filter((z) => d[z] !== 0).map((z) => (this.spot[v][z] + Math.sign(d[z]) * this.ext[v][z] / 2 - from[z]) / d[z]));
    return [from[0] + d[0] * t, from[1] + d[1] * t];
  }

  #wire(k) {
    const { nodes, edges } = this.chart, edge = edges[k], { a, b } = edge, tell = this.#say(edge);
    const twins = [...Array(k).keys()].filter((j) => this.#pointed(edges[j]) && this.#same(k, j)).length, stub = LANE + Math.min(twins, 3) * TWIN;
    const square = (v, room) => { const { x, y, size: [w, h] } = nodes[v]; return [x - w / 2 - room, x + w / 2 + room, y - h / 2 - room, y + h / 2 + room]; };
    // an arrow of an area that says no point starts level with the other end where it can, else from the middle
    const facing = (v, other) => {
      const mine = square(v, 0), its = square(other, 0), middle = [nodes[v].x, nodes[v].y], its0 = [nodes[other].x, nodes[other].y];
      return middle.map((here, z) => {
        const low = Math.max(mine[2 * z] + 7, its[2 * z]), high = Math.min(mine[2 * z + 1] - 7, its[2 * z + 1]);
        return low >= high ? here : this.#area(other) ? (low + high) / 2 : Math.max(low, Math.min(its0[z], high));
      });
    };
    const end = (v, point, other) => {
      const { x, y, shape, least, size } = nodes[v];
      if (point === "auto") { const at = this.#area(v) ? facing(v, other) : [x, y]; return { at, out: at, face: null }; }
      const [tx, ty] = touch(shape, least, size, point), [fx, fy] = FACES[point], far = stub / Math.hypot(fx, fy);
      return { at: [x + tx, y + ty], out: [x + tx + fx * far, y + ty + fy * far], face: [fx, fy] };
    };
    const { at: p, out: p1, face: from } = end(a, edge.leave, b), { at: q, out: q1, face: to } = end(b, edge.arrive, a);
    if (hypot(p, q) < 2) return null;
    const faces = (face, p, q) => !face || face[0] * (q[0] - p[0]) + face[1] * (q[1] - p[1]) >= 0.7 * hypot(p, q) * Math.hypot(...face);
    const others = this.#others(a, b).map((v) => square(v, 4)), hits = (pts, boxes) => pts.reduce((sum, z, j) => sum + (j ? boxes.filter((r) => passes(pts[j - 1], z, r)).length : 0), 0);
    let points = null, line = false;
    if (faces(from, p, q) && faces(to, q, p) && !hits([p, q], others)) { points = [p, q]; line = true; }
    else {
      const [px, py] = p1, [qx, qy] = q1, ra = square(a, 0), rb = square(b, 0), all = [ra, rb, ...others.filter((r) => passes(p, q, r))];
      const left = Math.min(...all.map((r) => r[0])) - stub, right = Math.max(...all.map((r) => r[1])) + stub, top = Math.min(...all.map((r) => r[2])) - stub, bottom = Math.max(...all.map((r) => r[3])) + stub;
      const mx = (px + qx) / 2, my = (py + qy) / 2;
      const weigh = (turns) => {
        const pts = [];
        for (const z of [p, ...(from ? [p1] : []), ...turns, ...(to ? [q1] : []), q]) {
          const one = pts.at(-1), two = pts.at(-2);
          if (one && hypot(one, z) < 0.5) continue;
          if (two) {
            const [ax, ay, bx, by] = [one[0] - two[0], one[1] - two[1], z[0] - one[0], z[1] - one[1]];
            if (Math.abs(ax * by - ay * bx) < 0.5 && ax * bx + ay * by > 0) pts.pop();
          }
          pts.push(z);
        }
        let cost = 0;
        for (let j = 0; j < pts.length - 1; j++) {
          const s = pts[j], e = pts[j + 1], o = pts[j - 1];
          cost += hypot(s, e) + 15;
          if (Math.abs(s[0] - e[0]) > 0.5 && Math.abs(s[1] - e[1]) > 0.5) cost += 60;
          if (o && (s[0] - o[0]) * (e[0] - s[0]) + (s[1] - o[1]) * (e[1] - s[1]) < -0.5) cost += 1000;
        }
        cost += 1000 * hits(from ? pts : pts.slice(1), [square(a, -1)]) + 1000 * hits(to ? pts : pts.slice(0, -1), [square(b, -1)]);
        return { cost, pts };
      };
      const few = [[], [[qx, py]], [[px, qy]], [[mx, py], [mx, qy]], [[px, my], [qx, my]], [[left, py], [left, qy]], [[right, py], [right, qy]], [[px, top], [qx, top]], [[px, bottom], [qx, bottom]]];
      const more = [left, right].flatMap((x) => [top, bottom].flatMap((y) => [[[px, y], [x, y], [x, qy]], [[x, py], [x, y], [qx, y]]]));
      let best = null;
      for (const turns of [few, more]) {
        const ways = turns.map(weigh).sort((v, w) => v.cost - w.cost);
        points = ways.find((w) => w.cost < 1000 && !hits(w.pts, others))?.pts ?? null;
        best ??= ways[0].pts;
        if (points) break;
      }
      points ??= best;
    }
    const holds = (j) => (edges[j].a === a ? [edges[j].leave, edges[j].arrive] : [edges[j].arrive, edges[j].leave]).join();
    if (line && edges.some((other, j) => j !== k && this.#same(k, j) && (!this.#pointed(other) || (j < k && holds(j) === holds(k))))) return { points, bend: 25, label: null };
    if (!tell) return { points, bend: 0, label: null };
    const corners = points.map((z) => this.um(...z));
    if (!from) corners[0] = this.#area(a) ? this.#leaving(a, corners[0], corners[1]) : this.#rim(a, corners[1]);
    if (!to) corners[corners.length - 1] = this.#area(b) ? this.#leaving(b, corners.at(-1), corners.at(-2)) : this.#rim(b, corners.at(-2));
    let long = 0, most = -1;
    for (let j = 0; j < corners.length - 1; j++) {
      const length = Math.abs(corners[j][0] - corners[j + 1][0]) + Math.abs(corners[j][1] - corners[j + 1][1]);
      if (length > most + 1e-9) { most = length; long = j; }
    }
    return { points, bend: 0, label: this.xy(...this.#beside(corners[long], corners[long + 1], tell)) };
  }
}

export function passes(p, q, box) {      // does the segment run through the inside of the box? (Liang-Barsky)
  let [t0, t1] = [0, 1];
  for (const i of [0, 1]) {
    const lo = box[2 * i], hi = box[2 * i + 1], a = p[i], d = q[i] - p[i];
    if (d === 0) { if (a <= lo || a >= hi) return false; continue; }
    const x = (lo - a) / d, y = (hi - a) / d;
    t0 = Math.max(t0, Math.min(x, y));
    t1 = Math.min(t1, Math.max(x, y));
  }
  return t0 < t1;
}
function straight(points) {
  const [ax, ay] = points[0], [bx, by] = points.at(-1), length = Math.hypot(bx - ax, by - ay) || 1;
  return points.every(([x, y]) => Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / length < 0.5);
}

// ---- what is drawn of a way ----
function rounded(points) {      // corners of 5pt, less for a sharp turn, as small steps
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, q] = [points[i - 1], points[i], points[i + 1]], before = hypot(p, c), after = hypot(c, q);
    const u = [(p[0] - c[0]) / before, (p[1] - c[1]) / before], v = [(q[0] - c[0]) / after, (q[1] - c[1]) / after];
    const inner = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))), turn = Math.PI - inner, radius = CORNER * (1 - (turn - Math.PI / 2) / (Math.PI / 2));
    const back = Math.min(radius / Math.tan(inner / 2), before, after);
    if (!(back > 0.05) || turn < 0.01) { out.push(c); continue; }
    const r = back * Math.tan(inner / 2), s = [c[0] + u[0] * back, c[1] + u[1] * back], half = [u[0] + v[0], u[1] + v[1]], far = r / Math.sin(inner / 2) / Math.hypot(...half);
    const o = [c[0] + half[0] * far, c[1] + half[1] * far], a0 = Math.atan2(s[1] - o[1], s[0] - o[0]), sweep = Math.sign(u[1] * v[0] - u[0] * v[1]) * turn;
    for (let j = 0; j <= 10; j++) out.push([o[0] + r * Math.cos(a0 + sweep * j / 10), o[1] + r * Math.sin(a0 + sweep * j / 10)]);
  }
  out.push(points.at(-1));
  return out;
}
function bent([p, q], bend) {      // an arc whose ends make this angle with the straight line, to the left of the way for a positive one
  const angle = bend * Math.PI / 180, chord = hypot(p, q), r = chord / 2 / Math.sin(Math.abs(angle)), side = Math.sign(angle);
  const left = [(q[1] - p[1]) / chord * side, -(q[0] - p[0]) / chord * side], rise = r * Math.cos(angle);
  const o = [(p[0] + q[0]) / 2 - left[0] * rise, (p[1] + q[1]) / 2 - left[1] * rise], a0 = Math.atan2(p[1] - o[1], p[0] - o[0]), sweep = 2 * Math.abs(angle) * side;
  const steps = 48;
  return { path: Array.from({ length: steps + 1 }, (_, i) => [o[0] + r * Math.cos(a0 + sweep * i / steps), o[1] + r * Math.sin(a0 + sweep * i / steps)]), out: left };
}
function cut(path, { x, y }, corners) {      // from where it leaves the box
  const local = path.map(([px, py]) => [px - x, py - y]);
  for (let i = 1; i < path.length; i++) {
    const t = meets(corners, local[i - 1], local[i]);
    if (t !== null) return [[path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t], ...path.slice(i)];
  }
  return path;
}
export const lengthOf = (path) => path.reduce((sum, p, i) => sum + (i ? hypot(path[i - 1], p) : 0), 0);
export function pointAt(path, far) {
  for (let i = 1; i < path.length; i++) {
    const step = hypot(path[i - 1], path[i]);
    if (far <= step && step > 0) return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * far / step, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * far / step];
    far -= step;
  }
  return path.at(-1);
}
function shorter(path, far) {      // by this much at its start
  let i = 1;
  while (i < path.length - 1 && hypot(path[i - 1], path[i]) <= far) { far -= hypot(path[i - 1], path[i]); i++; }
  const step = hypot(path[i - 1], path[i]) || 1, t = Math.min(1, far / step);
  return [[path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t], ...path.slice(i)];
}

const f = (value) => Math.round(value * 100) / 100;
const HALF = [[-2.01617, 0.92734], [-3.47319, 2.75578], [-3.92701, 4.92809]];      // one side of fletcher's "head", for a line 1 wide
function head(path, width) {      // at the end of the path, which stops where the head's own middle is
  const tip = path.at(-1), hang = pointAt([...path].reverse(), 2.656 * width), length = hypot(hang, tip) || 1, [c, s] = [(tip[0] - hang[0]) / length, (tip[1] - hang[1]) / length];
  const at = ([x, y]) => `${f(tip[0] + (x * c - y * s) * width)} ${f(tip[1] + (x * s + y * c) * width)}`;
  return [1, -1].map((side) => `M${f(tip[0])} ${f(tip[1])}C${HALF.map(([x, y]) => at([x, y * side])).join(" ")}`).join("");
}

// { d, heads: d, path: its points, label: the middle of its words }. `path` can be given, already cut: an arrow kept as drawn.
export function trace(way, { heads, width, tell, from, to, leave, arrive }, path = null) {
  let out = null, label = way?.label ?? null;
  if (!path) {
    if (way.bend) ({ path, out } = bent(way.points, way.bend)); else path = way.drawn ? way.points : rounded(way.points);
    if (leave === "auto") path = cut(path, from, edgeOf(from));
    if (arrive === "auto") path = cut([...path].reverse(), to, edgeOf(to)).reverse();
  }
  if (out && tell) {
    // held by the side or the corner that faces the arrow, whichever of the eight is nearest
    const middle = pointAt(path, lengthOf(path) / 2), turn = Math.round(Math.atan2(out[1], out[0]) / (Math.PI / 4)) * Math.PI / 4, side = (v) => (Math.abs(v) < 0.1 ? 0 : Math.sign(v));
    label = [middle[0] + side(Math.cos(turn)) * (tell[0] / 2 + SEP), middle[1] + side(Math.sin(turn)) * (tell[1] / 2 + SEP)];
  }
  const full = path;
  if (heads === "end" || heads === "both") path = shorter([...path].reverse(), width / 2).reverse();
  if (heads === "start" || heads === "both") path = shorter(path, width / 2);
  return { d: "M" + path.map(([x, y]) => `${f(x)} ${f(y)}`).join("L"), label, path: full,
    heads: (heads === "end" || heads === "both" ? head(path, width) : "") + (heads === "start" || heads === "both" ? head([...path].reverse(), width) : "") };
}
