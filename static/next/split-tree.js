// Where panes are (splits.js), as VS Code has its editor groups: a tree whose leaves are panes and whose other nodes lay their
// kids out in a row or a column. Nothing here touches the page. A tree is { pane } or { dir, kids, sizes }, the sizes shares of
// 1; every function gives a new tree and leaves the one it was given alone.
const EDGE = 0.3;      // this near an edge a drop splits the pane there; further in it is the middle

const isPane = (tree) => tree.pane !== undefined;
export const panesOf = (tree) => (isPane(tree) ? [tree.pane] : tree.kids.flatMap(panesOf));

// A node with one kid is that kid, and one whose kid runs the same way takes its kids in.
function tidy(tree) {
  if (isPane(tree)) return tree;
  const kids = [], sizes = [], whole = tree.sizes.reduce((sum, size) => sum + size, 0);
  tree.kids.forEach((kid, i) => {
    const size = tree.sizes[i] / whole;
    if (kid.dir === tree.dir) kid.kids.forEach((inner, j) => { kids.push(inner); sizes.push(size * kid.sizes[j]); });
    else { kids.push(kid); sizes.push(size); }
  });
  return kids.length === 1 ? kids[0] : { dir: tree.dir, kids, sizes };
}

const mapped = (tree, change) => (isPane(tree) ? change(tree) : tidy({ ...tree, kids: tree.kids.map((kid) => mapped(kid, change)) }));

// `pane` goes on that side ("left", "right", "top" or "bottom") of `target`, which gives up half its room.
export function insert(tree, target, side, pane) {
  const dir = side === "left" || side === "right" ? "row" : "column", first = side === "left" || side === "top";
  return mapped(tree, (leaf) => (leaf.pane !== target ? leaf : { dir, kids: first ? [{ pane }, leaf] : [leaf, { pane }], sizes: [0.5, 0.5] }));
}

// Without `pane`; its room goes to the ones beside it. Null when it was the only one.
export function remove(tree, pane) {
  if (isPane(tree)) return tree.pane === pane ? null : tree;
  const kept = tree.kids.map((kid, i) => [remove(kid, pane), tree.sizes[i]]).filter(([kid]) => kid);
  return kept.length ? tidy({ dir: tree.dir, kids: kept.map(([kid]) => kid), sizes: kept.map(([, size]) => size) }) : null;
}

export const move = (tree, pane, target, side) => (pane === target ? tree : insert(remove(tree, pane), target, side, pane));
export const swap = (tree, a, b) => mapped(tree, (leaf) => (leaf.pane === a ? { pane: b } : leaf.pane === b ? { pane: a } : leaf));

// { panes: Map(pane → { x, y, w, h }), dividers: [{ path, at, dir, x, y, w, h, span }] }, all shares of the whole. A divider is
// between the `at`th kid and the next of the node at `path` (the way to it from the top, by index), which is `span` long.
export function layout(tree, box = { x: 0, y: 0, w: 1, h: 1 }, path = [], out = { panes: new Map(), dividers: [] }) {
  if (isPane(tree)) { out.panes.set(tree.pane, box); return out; }
  const row = tree.dir === "row";
  let at = 0;
  tree.kids.forEach((kid, i) => {
    const size = tree.sizes[i];
    layout(kid, row ? { ...box, x: box.x + at * box.w, w: size * box.w } : { ...box, y: box.y + at * box.h, h: size * box.h }, [...path, i], out);
    at += size;
    if (i < tree.kids.length - 1) {
      out.dividers.push({ path, at: i, dir: tree.dir, span: row ? box.w : box.h, ...(row ? { x: box.x + at * box.w, y: box.y, w: 0, h: box.h } : { x: box.x, y: box.y + at * box.h, w: box.w, h: 0 }) });
    }
  });
  return out;
}

// The divider moved by `by` (a share of its node), leaving each of the two at least `least`; `by` null makes them equal.
export function resize(tree, path, at, by, least) {
  if (path.length) return { ...tree, kids: tree.kids.map((kid, i) => (i === path[0] ? resize(kid, path.slice(1), at, by, least) : kid)) };
  const sizes = [...tree.sizes], both = sizes[at] + sizes[at + 1], floor = Math.min(least, both / 2);
  sizes[at] = by === null ? both / 2 : Math.min(both - floor, Math.max(floor, sizes[at] + by));
  sizes[at + 1] = both - sizes[at];
  return { ...tree, sizes };
}

// Where in a pane of that size a drop at (x, y) goes: a side, or "middle".
export function sideAt(x, y, w, h) {
  const near = [["left", x / w], ["right", 1 - x / w], ["top", y / h], ["bottom", 1 - y / h]].sort((a, b) => a[1] - b[1])[0];
  return near[1] < EDGE ? near[0] : "middle";
}

// A kept tree, where it is one: `leaf(kept)` gives the pane for a leaf, or null to leave it out.
export function revive(kept, leaf) {
  if (!kept || typeof kept !== "object") return null;
  if (!Array.isArray(kept.kids)) { const pane = leaf(kept); return pane === null ? null : { pane }; }
  if (!["row", "column"].includes(kept.dir) || !Array.isArray(kept.sizes)) return null;
  const kids = [], sizes = [];
  kept.kids.forEach((kid, i) => { const back = revive(kid, leaf); if (back) { kids.push(back); sizes.push(kept.sizes[i] > 0 ? kept.sizes[i] : 1 / kept.kids.length); } });
  return kids.length ? tidy({ dir: kept.dir, kids, sizes }) : null;
}
