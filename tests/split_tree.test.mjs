// The panes' tree (static/next/split-tree.js).   node --test tests/split_tree.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { insert, layout, move, panesOf, remove, resize, revive, sideAt, swap } from "../static/next/split-tree.js";

const one = { pane: "a" };
const row = insert(one, "a", "right", "b");
const boxes = (tree) => Object.fromEntries([...layout(tree).panes].map(([pane, { x, y, w, h }]) => [pane, [x, y, w, h].map((n) => +n.toFixed(3))]));

test("a pane goes on each side of another and takes half", () => {
  assert.deepEqual(boxes(row), { a: [0, 0, 0.5, 1], b: [0.5, 0, 0.5, 1] });
  assert.deepEqual(boxes(insert(one, "a", "left", "b")), { b: [0, 0, 0.5, 1], a: [0.5, 0, 0.5, 1] });
  assert.deepEqual(boxes(insert(one, "a", "top", "b")), { b: [0, 0, 1, 0.5], a: [0, 0.5, 1, 0.5] });
  assert.deepEqual(boxes(insert(row, "b", "bottom", "c")), { a: [0, 0, 0.5, 1], b: [0.5, 0, 0.5, 0.5], c: [0.5, 0.5, 0.5, 0.5] });
});

test("a third in the same row is a kid of the same node, so each divider is between neighbours", () => {
  const three = insert(row, "b", "right", "c");
  assert.equal(three.kids.length, 3);
  assert.deepEqual(layout(three).dividers.map(({ path, at, x }) => [path, at, x]), [[[], 0, 0.5], [[], 1, 0.75]]);
});

test("one that goes gives its room to those beside it, and no empty node stays", () => {
  const nested = insert(row, "b", "bottom", "c");
  assert.deepEqual(boxes(remove(nested, "a")), { b: [0, 0, 1, 0.5], c: [0, 0.5, 1, 0.5] });
  assert.deepEqual(boxes(remove(nested, "c")), { a: [0, 0, 0.5, 1], b: [0.5, 0, 0.5, 1] });
  assert.equal(remove(one, "a"), null);
});

test("moved and swapped", () => {
  assert.deepEqual(boxes(move(row, "a", "b", "bottom")), { b: [0, 0, 1, 0.5], a: [0, 0.5, 1, 0.5] });
  assert.equal(move(row, "a", "a", "left"), row);
  assert.deepEqual(panesOf(swap(row, "a", "b")), ["b", "a"]);
});

test("a divider keeps to its two, with room left for each", () => {
  const three = insert(row, "b", "right", "c");
  assert.deepEqual(resize(three, [], 1, 0.1, 0.1).sizes.map((n) => +n.toFixed(2)), [0.5, 0.35, 0.15]);
  assert.deepEqual(resize(three, [], 1, 0.9, 0.1).sizes.map((n) => +n.toFixed(2)), [0.5, 0.4, 0.1]);
  assert.deepEqual(resize(resize(row, [], 0, 0.2, 0.1), [], 0, null, 0.1).sizes, [0.5, 0.5]);
  assert.deepEqual(resize(insert(row, "b", "bottom", "c"), [1], 0, 0.25, 0.1).kids[1].sizes, [0.75, 0.25]);
});

test("where a drop goes", () => {
  assert.deepEqual([[10, 200], [390, 200], [200, 20], [200, 390], [200, 200], [130, 190]].map(([x, y]) => sideAt(x, y, 400, 400)),
    ["left", "right", "top", "bottom", "middle", "middle"]);
});

test("a kept layout comes back without what is gone, and nonsense is no layout", () => {
  const leaf = ({ path }) => (path === "gone" ? null : path);
  assert.deepEqual(revive({ dir: "row", sizes: [0.3, 0.7], kids: [{ path: "a" }, { dir: "column", sizes: [0.5, 0.5], kids: [{ path: "gone" }, { path: "b" }] }] }, leaf),
    { dir: "row", kids: [{ pane: "a" }, { pane: "b" }], sizes: [0.3, 0.7] });
  for (const bad of [null, 7, { dir: "up", kids: [], sizes: [] }, { dir: "row", kids: [{ path: "gone" }], sizes: [1] }]) assert.equal(revive(bad, leaf), null);
});
