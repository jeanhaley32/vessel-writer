// Unit tests of static/next/flow-model.js: reading a flowchart out of its Typst source, and the edits of it.
//   node tests/flow_model.test.mjs
// Every edit goes through `change`, which also checks what all of them promise: that it is one replacement, that the text
// around it is byte for byte what it was, and that the result reads as a chart again.
import * as M from "../static/next/flow-model.js";
import fs from "node:fs";

const failures = [];
let checks = 0;
const same = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };
const truthy = (what, got) => same(what, !!got, true);

const read = (source) => { const flow = M.readFlow(source); if (flow.reason) throw new Error(flow.reason + "\n" + source); return flow; };
const nodes = (source) => read(source).nodes.map(({ id, label, shape, colour, at, size }) => [id, label, shape, colour, at, size]);
const NORMAL = { label: "", leave: "auto", arrive: "auto", heads: "end", line: "solid", colour: null, width: 0.9 };
const edges = (source) => read(source).edges.map((edge) => [edge.from, edge.to, Object.fromEntries(Object.keys(NORMAL).filter((k) => edge[k] !== NORMAL[k]).map((k) => [k, edge[k]]))]);
function change(source, ...makes) {
  const flow = read(source), edit = M.edit(flow, makes.map((make) => make(flow)));
  if (!edit) return source;
  const after = M.applied(source, edit);
  same("the text around an edit is as it was", [after.slice(0, edit.from), after.slice(edit.from + edit.insert.length)], [source.slice(0, edit.from), source.slice(edit.to)]);
  read(after);
  return after;
}

// ---- reading ----
const CHART = `// the way in
#flow((
  ("a", "Start", "pill"), // first
  ("b", "Is it \\"fine\\"?", "diamond", 2,),
  ("c", "Two\\nlines \\u{e9}\\\\", 4, "db", (kind: "database", at: (120pt, -4cm), size: (9e1pt, 34pt))),
  /* the last, (with) "odd" things */ ("d", "Done"),
), edges: (
  ("a", "b"), ("b", "c", "yes", "dashed", "plain"),
  ("c", "d", none, (from: "right", to: "top-left", heads: "both", line: "dotted", colour: 3, width: 1.5pt, meaning: calls("x", [y]))),
), dir: "down", gap: (20pt, 1em), check: true)

And some words after it, "unclosed ( and https://example.org/a//b too.
`;
{
  const flow = read(CHART);
  same("the boxes", nodes(CHART), [["a", "Start", "pill", null, null, null], ["b", 'Is it "fine"?', "diamond", 2, null, null],
    ["c", "Two\nlines é\\", "db", 4, [120, -4 * 72 / 2.54], [90, 34]], ["d", "Done", "rect", null, null, null]]);
  same("the arrows", edges(CHART), [["a", "b", {}], ["b", "c", { label: "yes", heads: "none", line: "dashed" }],
    ["c", "d", { leave: "right", arrive: "top-left", heads: "both", line: "dotted", colour: 3, width: 1.5 }]]);
  same("the rest", [flow.dir, flow.chained], ["down", false]);
  same("ranges are exact", [CHART.slice(flow.nodes[1].parts.label.from, flow.nodes[1].parts.label.to), CHART.slice(flow.nodes[2].keys.kind.item.from, flow.nodes[2].keys.kind.item.to),
    CHART.slice(flow.nodes[3].list.from, flow.nodes[3].list.to)], ['"Is it \\"fine\\"?"', 'kind: "database"', '("d", "Done")']);
}
same("no `edges:` is a chain, all but text", edges('#flow((("a","A"),("t","words","text"),("b","B"),("c","C")))'), [["a", "b", {}], ["b", "c", {}]]);
same("and so is an empty one", edges('#flow((("a","A"),("b","B")), edges: ())'), [["a", "b", {}]]);
same("none is none", edges('#flow((("a","A"),("b","B")), edges: none)'), []);
same("an empty chart", nodes("#flow(())"), []);
same("colours", ['#flow((("a","A","db"),))', '#flow((("a","A",9),))', '#flow((("a","A","text"),))', '#flow((("a","A"),))'].map((s) => M.colourOf(read(s).nodes[0])), [5, 3, null, 1]);
for (const [what, source] of Object.entries({
  "in a figure": '#figure(flow((("a","A"),)), caption: [A flow of things])', "in content": '#align(center)[#flow((("a","A"),))]',
  "after statements": '#set text(size: 9pt)\n#let x = (1, [flow])\n#let f(y) = {\n  y + 1\n}\nSome flow here, a "quote.\n#flow((("a","A"),))',
  "beside code and a formula": '`#flow(` and ```typ #flow(()) ``` and $x "flow(" y$ then #flow((("a","A"),))',
  "with a comment that has one": '// #flow(\n/* #flow( /* nested */ */\n#flow((("a","A"),))', "with an address": 'https://example.org/#flow(x) #flow((("a","A"),))',
})) same("read " + what, nodes(source).length, 1);
for (const source of fs.readFileSync(new URL("../docs/typst-figures.md", import.meta.url), "utf8").matchAll(/```typst\n(#flow[\s\S]*?)```/g)) truthy("every flowchart in the docs is read", read(source[1]).nodes.length);

// ---- what cannot be read ----
for (const [source, why] of [
  ["#timeline((\"a\", \"b\"))", "no flowchart"], ["", "no flowchart"], ["the flow(x) of words", "no flowchart"],
  ['#flow((("a","A"),))\n#flow((("b","B"),))', "more than one"], ['#let ns = (("a","A"),)\n#flow(ns)', "boxes come from somewhere else"],
  ['#flow((("a","A"), ..more))', "boxes come from"], ['#flow(..args)', "comes from somewhere"], ['#flow((("a",[*A*]),))', "label that is not plain"],
  ['#flow((("a","A" + "B"),))', "label that is not plain"], ['#flow((("a","A", c),))', "cannot be read"], ['#flow((("a","A", (shape: "pill")),))', "cannot be read"],
  ['#flow((("a","A", (at: (x, 2pt))),))', "two plain lengths"], ['#flow((("a","A", (at: (1pt, 2pt + 3pt))),))', "two plain lengths"],
  ['#flow((("a","A"),("a","B")))', "both called"], ['#flow((("a","A"),), edges: (("a","z"),))', "“z”"], ['#flow((("a","A"),), edges: es)', "arrows come from"],
  ['#flow((("a","A"),("b","B")), edges: (("a","b",[x]),))', "label that is not plain"], ['#flow((("a","A"),("b","B")), edges: (("a","b","x",(heads: h)),))', "cannot be read"],
  ['#flow((("a","A")))', "comma"], ['#flow((("a","A"),("b","B")), edges: (("a","b")))', "comma"], ['#flow((("a","A"),), dir: d)', "direction"],
  ['#for i in range(3) { flow((("a","A"),)) }', "inside other code"], ['#let f = x => flow((("a","A"),))', "inside other code"], ['#{ flow((("a","A"),)) }', "inside other code"],
  ['#let flow(x) = x\n#flow((("a","A"),))', "more than one"], ['#import "x.typ": flow\n#flow((("a","A"),))', "cannot be read here"],
  ['#flow((("a","A"),)', "not closed"], ['#flow((("a","A),))', "not closed"], ['#flow((("a","A\\q"),))', "escape"], ["#flow(edges: ())", "no list of boxes"], ["#flow((), 3)", "more to it"],
]) {
  const flow = M.readFlow(source);
  truthy(`${source} says why (${flow.reason})`, flow.reason?.includes(why));
}
same("an odd text never throws", [..."\"([{`$#\\/*."].map((c) => typeof M.readFlow("#flow((" + c).reason), Array(11).fill("string"));

// ---- boxes ----
same("rename", change(CHART, (f) => M.rename(f, "a", 'Go "now" \\ {then}\n#x')).includes('("a", "Go \\"now\\" \\\\ {then}\\n#x", "pill"), // first'), true);
same("and it reads back", nodes(change(CHART, (f) => M.rename(f, "a", 'Go "now" \\ {then}\n#x\u0007')))[0][1], 'Go "now" \\ {then}\n#x\u0007');
const ONE = '#flow((("a", "A"), ("b", "B", "db", 3)))';
same("a shape", [change(ONE, (f) => M.setShape(f, "a", "pill")), change(ONE, (f) => M.setShape(f, "b", "hex")), change(ONE, (f) => M.setShape(f, "b", "rect")), change(ONE, (f) => M.setShape(f, "a", "rect"))],
  ['#flow((("a", "A", "pill"), ("b", "B", "db", 3)))', '#flow((("a", "A"), ("b", "B", "hex", 3)))', '#flow((("a", "A"), ("b", "B", 3)))', ONE]);
same("a colour", [change(ONE, (f) => M.setColour(f, "a", 4)), change(ONE, (f) => M.setColour(f, "b", 6)), change(ONE, (f) => M.setColour(f, "b", null))],
  ['#flow((("a", "A", 4), ("b", "B", "db", 3)))', '#flow((("a", "A"), ("b", "B", "db", 6)))', '#flow((("a", "A"), ("b", "B", "db")))']);
same("a colour goes after the shape and before the rest", change('#flow((("a", "A", "pill", (at: (1pt, 2pt)),),))', (f) => M.setColour(f, "a", 4)), '#flow((("a", "A", "pill", 4, (at: (1pt, 2pt)),),))');

same("a place", change(ONE, (f) => M.place(f, { a: { at: [119.6, -3.2] } })), '#flow((("a", "A", (at: (120pt, -3pt))), ("b", "B", "db", 3)))');
same("no minus nought", change(ONE, (f) => M.place(f, { a: { at: [-0.2, 0] } })).includes("(0pt, 0pt)"), true);
same("a place and a size of two at once is one edit", change(ONE, (f) => M.place(f, { a: { at: [1, 2] }, b: { at: [3, 4], size: [50, 60] } })),
  '#flow((("a", "A", (at: (1pt, 2pt))), ("b", "B", "db", 3, (at: (3pt, 4pt), size: (50pt, 60pt)))))');
const KIT = '#flow((("a", "A", (kind: "database", /* here */ at: (1cm, 2pt), note: [x, (y)])), ("b", "B", (size: (9pt, 9pt),)), ("c", "C", (:))))';
same("unknown keys and comments stay", [change(KIT, (f) => M.place(f, { a: { at: [5, 6], size: [7, 8] } })), change(KIT, (f) => M.release(f, ["a"])), change(KIT, (f) => M.release(f)),
  change(KIT, (f) => M.place(f, { b: { at: [1, 1], size: null }, c: { at: [2, 2] } }))],
  ['#flow((("a", "A", (kind: "database", /* here */ at: (5pt, 6pt), note: [x, (y)], size: (7pt, 8pt))), ("b", "B", (size: (9pt, 9pt),)), ("c", "C", (:))))',
    '#flow((("a", "A", (kind: "database", /* here */ note: [x, (y)])), ("b", "B", (size: (9pt, 9pt),)), ("c", "C", (:))))',
    '#flow((("a", "A", (kind: "database", /* here */ note: [x, (y)])), ("b", "B"), ("c", "C", (:))))',
    '#flow((("a", "A", (kind: "database", /* here */ at: (1cm, 2pt), note: [x, (y)])), ("b", "B", (at: (1pt, 1pt))), ("c", "C", (at: (2pt, 2pt)))))']);
same("several keys go from before one that stays", [change('#flow((("a", "A", (at: (1pt, 2pt), size: (3pt, 4pt), note: 1)),))', (f) => M.release(f)),
  change('#flow((("a", "A", (at: (1pt, 2pt), /* w */ size: (3pt, 4pt), note: 1)),))', (f) => M.release(f))],
  ['#flow((("a", "A", (note: 1)),))', '#flow((("a", "A", ( /* w */ note: 1)),))']);
{
  const placed = change(ONE, (f) => M.place(f, { a: { at: [1, 2] }, b: { size: [3, 4] } }));
  same("release gives back the source", change(placed, (f) => M.release(f)), ONE);
  same("there is nothing to release", M.edit(read(ONE), M.release(read(ONE))), null);
}

// ---- adding and taking out ----
const LINES = `#flow((
  ("a", "A"), // one
  ("b", "B"),
  ("c", "C")
), edges: (
  ("a", "b"),
  ("b", "c", "x"), // two
))`;
same("add after, on a line of its own, the comment left where it is", change(LINES, (f) => M.addNode(f, { label: "New step" }, { after: "a", edge: { from: "a" } })), `#flow((
  ("a", "A"), // one
  ("new-step", "New step"),
  ("b", "B"),
  ("c", "C")
), edges: (
  ("a", "b"),
  ("b", "c", "x"), // two
  ("a", "new-step"),
))`);
same("add after the last, which had no comma", change(LINES, (f) => M.addNode(f, { label: "B", colour: 2 }, { after: "c", edge: { from: "c", label: "go", heads: "none" } })), `#flow((
  ("a", "A"), // one
  ("b", "B"),
  ("c", "C"),
  ("b-2", "B", 2),
), edges: (
  ("a", "b"),
  ("b", "c", "x"), // two
  ("c", "b-2", "go", "plain"),
))`);
same("add after in a chain writes its arrows out", change(ONE, (f) => M.addNode(f, { label: "N" }, { after: "a", edge: { from: "a" } })),
  '#flow((("a", "A"), ("n", "N"), ("b", "B", "db", 3)), edges: (("a", "b"), ("a", "n"),))');
same("an empty edges is filled in", change('#flow(edges: (), (("a", "A"),),)', (f) => M.addNode(f, { label: "N" }, { after: "a", edge: { from: "a" } })), '#flow(edges: (("a", "n"),), (("a", "A"), ("n", "N"),),)');
{
  const full = { label: "Store", shape: "db", colour: 3, at: [10.4, 20], size: [80, 30], keys: { kind: "database", rank: 2 } };
  const first = change("#flow(())", (f) => M.addNode(f, full));
  same("a full description, on an empty chart", first, '#flow((("store", "Store", "db", 3, (kind: "database", rank: 2, at: (10pt, 20pt), size: (80pt, 30pt))),), edges: none)');
  const second = change(first, (f) => M.addNode(f, { ...full, id: "s2" }));
  same("and a second, joined to nothing", [nodes(second).length, edges(second)], [2, []]);
  same("connecting then starts the list", change(second, (f) => M.connect(f, "store", "s2")).endsWith('edges: (("store", "s2"),))'), true);
  same("a loose box in a chain leaves the chain as it was", edges(change(ONE, (f) => M.addNode(f, { label: "x" }))), [["a", "b", {}]]);
  same("text needs no arrows written out", change(ONE, (f) => M.addNode(f, { label: "hello", shape: "text", at: [1, 1] })), '#flow((("a", "A"), ("b", "B", "db", 3), ("hello", "hello", "text", (at: (1pt, 1pt)))))');
  same("a box that points at another", edges(change(ONE, (f) => M.addNode(f, { label: "x" }, { edge: { to: "a", arrive: "top" } }))).at(-1), ["x", "a", { arrive: "top" }]);
}
same("a long chain is written on lines", change(`#flow((${[..."abcdefghi"].map((c) => `("${c}", "${c}")`).join(", ")}))`, (f) => M.connect(f, "a", "i")).split("\n").length, 11);
same("a name is made of the label", ["Is it OK?", "Déjà vu", "Ünï", "日本", "a very long label that goes on and on"].map((label) => M.freshId(read(ONE), label)), ["is-it-ok", "deja-vu", "uni", "box", "a-very-long-label-th"]);

same("delete, with its arrows", change(LINES, (f) => M.removeNodes(f, ["a"])), `#flow((
  // one
  ("b", "B"),
  ("c", "C")
), edges: (
  ("b", "c", "x"), // two
))`);
same("delete the last line", change(LINES, (f) => M.removeNodes(f, ["c"])).replace(/\s+/g, " "), '#flow(( ("a", "A"), // one ("b", "B"), ), edges: ( ("a", "b"), // two ))');
same("one that is left keeps a comma", [change(ONE, (f) => M.removeNodes(f, ["b"])), change(ONE, (f) => M.removeNodes(f, ["a"]))], ['#flow((("a", "A"),))', '#flow((("b", "B", "db", 3),))']);
same("of three", change('#flow((("a","A"),("b","B"),("c","C")))', (f) => M.removeNodes(f, ["c"])), '#flow((("a","A"),("b","B")))');
same("a chain closes over it", edges(change('#flow((("a","A"),("b","B"),("c","C")))', (f) => M.removeNodes(f, ["b"]))), [["a", "c", {}]]);
same("all of them", [nodes(change(LINES, (f) => M.removeNodes(f, ["a", "b", "c"]))), edges(change(LINES, (f) => M.removeNodes(f, ["a", "b", "c"])))], [[], []]);
same("the last arrow of a box leaves none, not a chain", change('#flow((("a", "A"), ("b", "B"), ("c", "C")), edges: (("a", "b"),))', (f) => M.removeNodes(f, ["a"])), '#flow((("b", "B"), ("c", "C")), edges: none)');

// ---- copies ----
same("copies are the text over again, with the arrows between them", change(CHART, (f) => M.copyNodes(f, [{ id: "c", as: "c-2", at: [10, 20] }, { id: "d", as: "d-2", at: [30, 40] }])).split("\n").filter((line) => line.includes("-2")),
  ['  /* the last, (with) "odd" things */ ("d", "Done"), ("c-2", "Two\\nlines \\u{e9}\\\\", 4, "db", (kind: "database", at: (10pt, 20pt), size: (9e1pt, 34pt))), ("d-2", "Done", (at: (30pt, 40pt))),',
    '  ("c-2", "d-2", none, (from: "right", to: "top-left", heads: "both", line: "dotted", colour: 3, width: 1.5pt, meaning: calls("x", [y]))),']);
same("in a chain too", [edges(change(ONE, (f) => M.copyNodes(f, [{ id: "a", as: "x", at: [0, 0] }, { id: "b", as: "y", at: [9, 9] }]))), nodes(change(ONE, (f) => M.copyNodes(f, [{ id: "b", as: "y", at: [9, 9] }]))).at(-1)], [[["a", "b", {}], ["x", "y", {}]], ["y", "B", "db", 3, [9, 9], null]]);

// ---- arrows ----
const TWO = '#flow((("a", "A"), ("b", "B")), edges: (("a", "b"), ("b", "a", "back", "dashed", (note: 1, colour: 2))))';
const arrow = (i, what) => change(TWO, (f) => M.setEdge(f, i, what)).slice(TWO.indexOf("edges: (") + 8, -2);
const REST = ', ("b", "a", "back", "dashed", (note: 1, colour: 2))';
same("a label", arrow(0, { label: 'say "hi"' }), '("a", "b", "say \\"hi\\"")' + REST);
same("a flag brings an empty label", [arrow(0, { line: "dashed" }), arrow(0, { heads: "both" }), arrow(0, { heads: "none", line: "dashed", label: "x" })],
  ['("a", "b", "", "dashed")' + REST, '("a", "b", "", "both")' + REST, '("a", "b", "x", "plain", "dashed")' + REST]);
same("what no flag says is a key", [arrow(0, { line: "dotted" }), arrow(0, { heads: "start", colour: 3, width: 1.5 }), arrow(0, { leave: "right", arrive: "top" })],
  ['("a", "b", (line: "dotted"))' + REST, '("a", "b", (heads: "start", colour: 3, width: 1.5pt))' + REST, '("a", "b", (from: "right", to: "top"))' + REST]);
const second = (what) => arrow(1, what).slice('("a", "b"), '.length);
same("changing one that has both", [second({ line: "solid" }), second({ line: "dotted" }), second({ heads: "none" }), second({ colour: null }), second({ label: "" }), second({ label: "", line: "solid" }), second({ colour: 5, leave: "top" })], [
  '("b", "a", "back", (note: 1, colour: 2))', '("b", "a", "back", (note: 1, colour: 2, line: "dotted"))', '("b", "a", "back", "dashed", "plain", (note: 1, colour: 2))',
  '("b", "a", "back", "dashed", (note: 1))', '("b", "a", "", "dashed", (note: 1, colour: 2))', '("b", "a", (note: 1, colour: 2))', '("b", "a", "back", "dashed", (note: 1, colour: 5, from: "top"))']);
same("swap", second(M.swapped({ from: "b", to: "a", leave: "auto", arrive: "auto" })), '("a", "b", "back", "dashed", (note: 1, colour: 2))');
same("another box", arrow(0, { to: "a", from: "b", arrive: "left" }), '("b", "a", (to: "left"))' + REST);
{      // whatever an arrow is, it can be made anything else and back, and the unknown key stays
  const looks = [{}, { label: "l" }, { heads: "none" }, { heads: "both", line: "dashed" }, { heads: "start", line: "dotted", colour: 1 }, { leave: "top", arrive: "bottom-left", width: 2.5 }, { label: "x", line: "dashed", width: 1.5 }];
  const starts = ['("a", "b")', '("a", "b", "q", "plain", "dashed")', '("a", "b", none, (heads: "both", keep: 1, line: "dashed"))', '("a", "b", "both", "both", "plain", (line: "solid", keep: 1),)', '("a", "b", (from: "top"), "q", "dashed", (from: "left", keep: 1))'];
  for (const start of starts) for (const look of looks) {
    const source = `#flow((("a", "A"), ("b", "B")), edges: (${start},))`, after = change(source, (f) => M.setEdge(f, 0, { ...NORMAL, ...look }));
    same(`${start} made ${JSON.stringify(look)}`, [edges(after)[0][2], after.includes("keep: 1")], [Object.fromEntries(Object.keys(NORMAL).filter((k) => look[k] !== undefined).map((k) => [k, look[k]])), start.includes("keep")]);
  }
}
same("an arrow of a chain writes the rest out", change(ONE, (f) => M.setEdge(f, 0, { label: "x" })), '#flow((("a", "A"), ("b", "B", "db", 3)), edges: (("a", "b", "x"),))');
same("delete an arrow", [change(TWO, (f) => M.removeEdges(f, [1])), change(TWO, (f) => M.removeEdges(f, [0, 1])), change(ONE, (f) => M.removeEdges(f, [0]))],
  ['#flow((("a", "A"), ("b", "B")), edges: (("a", "b"),))', '#flow((("a", "A"), ("b", "B")), edges: none)', '#flow((("a", "A"), ("b", "B", "db", 3)), edges: none)']);

// ---- the chart ----
same("a direction", [change(ONE, (f) => M.setDirection(f, "down")), change(CHART, (f) => M.setDirection(f, "left")).includes('dir: "left", gap'), change('#flow(\n  (("a", "A"),), // x\n)', (f) => M.setDirection(f, "up"))],
  ['#flow((("a", "A"), ("b", "B", "db", 3)), dir: "down")', true, '#flow(\n  (("a", "A"),), dir: "up", // x\n)']);
same("the one it has is no edit", M.edit(read(ONE), M.setDirection(read(ONE), "right")), null);
same("an edit is as small as it can be", M.edit(read(ONE), M.rename(read(ONE), "b", "Bee")), { from: 27, to: 27, insert: "ee" });
same("several changes are one edit", change(LINES, (f) => M.addNode(f, { label: "N", at: [9, 9] }), (f) => M.place(f, { a: { at: [1, 1] } }), (f) => M.setDirection(f, "down")).split("\n").length, 9);
for (const id of ["a", "b", "c", "d"]) for (const make of [(f) => M.removeNodes(f, [id]), (f) => M.addNode(f, { label: "New" }, { after: id, edge: { from: id } }), (f) => M.place(f, { [id]: { at: [1, 2] } })]) {
  const after = change(CHART, make);      // `change` reads it again
  same("comments and the unknown key outlive any edit", [after.includes("// first"), after.includes('/* the last, (with) "odd" things */'), id === "c" || after.includes('meaning: calls("x", [y])') || id === "d"], [true, true, true]);
}

// ---- a kit ----
{
  const kit = { pieces: [{ id: "db", name: "Database", shape: "db", colour: 5, size: [80, 40], drawn: false }, { id: "sun", name: "Sun", shape: "rect", colour: null, size: null, drawn: true }, { id: "app", name: "App", shape: "pill", colour: 1, size: null, drawn: false }],
    arrows: [{ id: "request", line: "solid", heads: "end", colour: null, width: null }, { id: "message", line: "dashed", heads: "end", colour: 4, width: 1.5 }, { id: "cable", line: "solid", heads: "none", colour: null, width: 2 }] };
  const named = (name) => (name === "Mine" ? kit : null), withKit = (source, make) => { const flow = M.readFlow(source, named); if (flow.reason) throw new Error(flow.reason); const e = M.edit(flow, make(flow)); return e ? M.applied(source, e) : source; };
  const boxes = (inside) => `#flow(kit: "Mine", (${inside}), edges: none)`, look = ({ shape, colour, size, drawn }) => [shape, M.colourOf({ shape, colour }), size, drawn];
  const all = M.readFlow(boxes('("a", "A", (kind: "db")), ("b", "B", "hex", 2, (kind: "db", size: (90pt, 50pt))), ("c", "C", (kind: "sun")), ("d", "D", "pill", (kind: "sun")), ("e", "E", (kind: "none such")), ("f", "F")'), named);
  same("a box is what its piece is, but for what it says itself", all.nodes.map(look), [["db", 5, [80, 40], false], ["hex", 2, [90, 50], false], ["rect", 1, null, true], ["pill", 3, null, false], ["rect", 1, null, false], ["rect", 1, null, false]]);
  same("with no kit at hand it is what it says", look(M.readFlow(boxes('("a", "A", (kind: "db")),')).nodes[0]), ["rect", 1, null, false]);
  const one = boxes('("a", "A", (kind: "db"))' + ",");
  same("another shape is said, the piece's own is not", [withKit(one, (f) => M.setShape(f, "a", "rect")), withKit(boxes('("a", "A", "hex", 3, (kind: "db"))' + ","), (f) => [M.setShape(f, "a", "db"), M.setColour(f, "a", 5)]), withKit(one, (f) => M.setColour(f, "a", 5))],
    [boxes('("a", "A", "rect", (kind: "db"))' + ","), one, one]);
  same("a place leaves the kind", withKit(one, (f) => M.place(f, { a: { at: [1, 2], size: [90, 50] } })), boxes('("a", "A", (kind: "db", at: (1pt, 2pt), size: (90pt, 50pt)))' + ","));
  const line = (edges) => `#flow(kit: "Mine", (("a", "A"), ("b", "B")), edges: (${edges},))`, arrow = (text) => { const edge = M.readFlow(line(text), named).edges[0]; return [edge.kind, edge.heads, edge.line, edge.colour, edge.width]; };
  same("an arrow is what its kind is, but for what it says itself", ['("a", "b", (kind: "message"))', '("a", "b", "x", "plain", (kind: "message", line: "dotted"))', '("a", "b", "", "both", (kind: "cable"))', '("a", "b", (kind: "cable", colour: 2))'].map(arrow),
    [["message", "end", "dashed", 4, 1.5], ["message", "none", "dotted", 4, 1.5], ["cable", "both", "solid", null, 2], ["cable", "none", "solid", 2, 2]]);
  same("a new arrow of a kind", withKit(line('("a", "b")'), (f) => M.connect(f, "b", "a", { kind: "request", leave: "top" })), line('("a", "b"), ("b", "a", (kind: "request", from: "top"))'));
  const turned = (text, change) => withKit(line(text), (f) => M.setEdge(f, 0, change)).slice(line("").indexOf("edges: (") + 8, -3);
  same("another kind takes its look with it, and nothing else goes", [turned('("a", "b", "x", "dashed", (colour: 3, from: "top", note: 1))', { kind: "request" }), turned('("a", "b", (kind: "message"))', { kind: "cable" }), turned('("a", "b", (kind: "message"))', { kind: null })],
    ['("a", "b", "x", (from: "top", note: 1, kind: "request"))', '("a", "b", (kind: "cable"))', '("a", "b")']);
  same("what differs from the kind is said, what is the same again is not", [turned('("a", "b", (kind: "message"))', { line: "solid" }), turned('("a", "b", (kind: "message", line: "solid"))', { line: "dashed" }), turned('("a", "b", (kind: "cable"))', { heads: "end" }), turned('("a", "b", "", "plain", (kind: "message"))', { heads: "end" })],
    ['("a", "b", (kind: "message", line: "solid"))', '("a", "b", (kind: "message"))', '("a", "b", (kind: "cable", heads: "end"))', '("a", "b", (kind: "message"))']);
  same("the first box of a list on lines gets one", withKit("#flow(kit: \"Mine\", (\n), edges: (\n))", (f) => M.addNode(f, { label: "A", keys: { kind: "db" } })), '#flow(kit: "Mine", (\n  ("a", "A", (kind: "db")),\n), edges: none)');
}

// ---- areas and layers ----
{
  const MAP = `#flow((
  ("web", "Web"), // the front
  ("api", "API", (layer: "Planned")),
  ("db", "Store", "db"),
  ("pay", "Pay"),
), edges: (
  ("web", "api"), ("api", "db"), ("web", "cloud", "uses"),
), areas: (
  ("cloud", "In the cloud", ("web", "api", "inner"), (note: 1)), // ours
  ("inner", "Payments", ("pay",), (colour: 2, at: (10pt, 20pt), size: (90pt, 60pt), layer: "Planned")),
  ("spare", "Nothing yet", ()),
), layers: ("Today", ("Planned", (hidden: true, locked: true))))`;
  const flow = read(MAP);
  same("areas are read", flow.areas.map(({ id, title, holds, colour, at, size, layer }) => [id, title, holds, colour, at, size, layer]),
    [["cloud", "In the cloud", ["web", "api", "inner"], null, null, null, null], ["inner", "Payments", ["pay"], 2, [10, 20], [90, 60], "Planned"], ["spare", "Nothing yet", [], null, null, null, null]]);
  same("layers are read", flow.layers.map(({ name, hidden, locked }) => [name, hidden, locked]), [["Today", false, false], ["Planned", true, true]]);
  same("what says which layer", [flow.nodes.map((n) => n.layer), flow.edges.map((e) => e.layer), M.layerOf(flow, flow.nodes[1]), M.layerOf(flow, flow.nodes[0])],
    [[null, "Planned", null, null], [null, null, null], 1, 0]);
  same("who holds what", [M.holderOf(flow, "pay").id, M.holderOf(flow, "inner").id, M.holderOf(flow, "db"), M.heldBy(flow, "cloud")], ["inner", "cloud", null, ["web", "api", "inner", "pay"]]);
  same("what is not drawn", ["nodes", "edges", "areas"].map((list) => [...M.hiddenOf(flow)[list]]), [[1], [0, 1], [1]]);
  same("without layers a layer says nothing", read('#flow((("a", "A", (layer: "Q")),))').nodes[0].layer, null);
  same("a chart without them has none", [read(ONE).areas, read(ONE).layers], [[], []]);

  for (const [areas, why] of [
    ['(("m", "M", ("zz",)),)', "neither"], ['(("m", "M", ("m",)),)', "circle"], ['(("m", "M", ("n",)), ("n", "N", ("m",)))', "circle"],
    ['(("m", "M", ("a",)), ("n", "N", ("a",)))', "twice"], ['(("m", "M", ()), ("m", "N", ()))', "both called"], ['(("a", "M", ()),)', "both a box and an area"],
    ['(("m", "M", ("a")),)', "comma"], ['(("m", "M", ("a",)))', "comma"], ['(("m", [M], ()),)', "title"], ['(("m", "M", held),)', "holds"],
    ['(("m", "M", (), 3),)', "cannot be read"], ['(("m", "M", (), (at: (x, 1pt))),)', "plain lengths"], ["more", "come from"], ['(..more, ("m", "M", ()))', "come from"],
  ]) truthy(`areas ${areas}`, M.readFlow(`#flow((("a","A"),), areas: ${areas})`).reason?.includes(why));
  for (const [rest, why] of [['layers: ("A")', "comma"], ['layers: ("A", "A")', "one name"], ['layers: (("A", (hidden: h)),)', "hidden"], ['layers: names', "come from"]]) truthy(rest, M.readFlow(`#flow((("a","A"),), ${rest})`).reason?.includes(why));
  truthy("an unknown layer is said", M.readFlow('#flow((("a","A", (layer: "Z")),), layers: ("B",))').reason?.includes("no such layer"));

  const after = (make, source = MAP) => change(source, make);
  const areas = (source) => read(source).areas.map((a) => [a.id, a.holds]);
  const comments = (source) => ["// the front", "// ours", "note: 1"].every((text) => source.includes(text));

  const added = after((f) => M.addArea(f, { title: "Data", holds: ["db"] }));
  same("a new area", [areas(added).at(-1), comments(added), added.includes('("data", "Data", ("db",))')], [["data", ["db"]], true, true]);
  same("round things of one area, it goes in there, and they leave it", areas(after((f) => M.addArea(f, { id: "n", title: "N", holds: ["web", "api"], colour: 3 }))).filter(([id]) => ["cloud", "n"].includes(id)),
    [["cloud", ["inner", "n"]], ["n", ["web", "api"]]]);
  same("round things of two, it goes in none", areas(after((f) => M.addArea(f, { id: "n", title: "N", holds: ["pay", "db"] }))), [["cloud", ["web", "api", "inner"]], ["inner", []], ["spare", []], ["n", ["pay", "db"]]]);
  same("the first of a chart", after((f) => M.addArea(f, { title: "All", holds: ["a", "b"] }), ONE), '#flow((("a", "A"), ("b", "B", "db", 3)), areas: (("all", "All", ("a", "b")),))');
  same("an id of its own", [M.freshAreaId(flow, "Web"), M.freshAreaId(flow, "  ")], ["web-2", "area"]);
  same("a title", after((f) => M.renameArea(f, "cloud", 'Our "cloud"')).includes('("cloud", "Our \\"cloud\\"", ("web"'), true);

  const gone = after((f) => M.removeAreas(f, ["inner"]));
  same("delete keeps what it held, in the area around it", [areas(gone), comments(gone)], [[["cloud", ["web", "api", "pay"]], ["spare", []]], true]);
  const top = after((f) => M.removeAreas(f, ["cloud"]));
  same("with its arrows", [areas(top), read(top).edges.length, top.includes("// ours")], [[["inner", ["pay"]], ["spare", []]], 2, true]);
  same("several at once", areas(after((f) => M.removeAreas(f, ["cloud", "inner", "spare"]))), []);
  same("an empty one out of another", areas(after((f) => M.removeAreas(f, ["b"]), '#flow((), areas: (("a", "A", ("b",)), ("b", "B", ())))')), [["a", []]]);

  const into = after((f) => M.putIn(f, "spare", ["db", "pay"]));
  same("put in", [areas(into), comments(into)], [[["cloud", ["web", "api", "inner"]], ["inner", []], ["spare", ["db", "pay"]]], true]);
  same("from one into another", areas(after((f) => M.putIn(f, "inner", ["web"]))).slice(0, 2), [["cloud", ["api", "inner"]], ["inner", ["pay", "web"]]]);
  same("never into itself", [M.edit(flow, M.putIn(flow, "inner", ["cloud", "inner"])), M.edit(flow, M.putIn(flow, "cloud", ["web"]))], [null, null]);
  same("take out, one step", [areas(after((f) => M.takeOut(f, ["pay"]))).slice(0, 2), areas(after((f) => M.takeOut(f, ["web", "db"])))[0]],
    [[["cloud", ["web", "api", "inner", "pay"]], ["inner", []]], ["cloud", ["api", "inner"]]]);

  const moved = after((f) => M.moveArea(f, "cloud", [100, -10], { nodes: { web: [0, 0], api: [60, 0], pay: [120, 5] }, areas: { inner: [50, 50] } }));
  same("move with everything in it", [read(moved).nodes.map((n) => n.at), read(moved).areas.map((a) => a.at), comments(moved)],
    [[[100, -10], [160, -10], null, [220, -5]], [null, [150, 40], null], true]);
  same("a placed thing moves from its place", read(after((f) => M.moveArea(f, "inner", [1, 1], {}))).areas[1].at, [11, 21]);
  same("an empty one moves itself", read(after((f) => M.moveArea(f, "spare", [5, 5], { areas: { spare: [1, 2] } }))).areas[2].at, [6, 7]);

  same("frame and options", [read(after((f) => M.setArea(f, "spare", { at: [1, 2], size: [30, 40], colour: 5 }))).areas[2], read(after((f) => M.setArea(f, "inner", { at: null, size: null, colour: null }))).areas[1]]
    .map(({ at, size, colour }) => [at, size, colour]), [[[1, 2], [30, 40], 5], [null, null, null]]);
  same("no background, and one again", [after((f) => M.setArea(f, "inner", { filled: false })).includes("fill: none"), read(after((f) => M.setArea(f, "inner", { filled: false }))).areas[1].filled,
    M.applied(after((f) => M.setArea(f, "inner", { filled: false })), M.edit(read(after((f) => M.setArea(f, "inner", { filled: false }))), M.setArea(read(after((f) => M.setArea(f, "inner", { filled: false }))), "inner", { filled: true }))).includes("fill")], [true, false, false]);
  const kit = { pieces: [], arrows: [], areas: [{ id: "host", line: "solid", colour: null }, { id: "out", line: "dashed", colour: 2 }] };
  const kitted = M.readFlow('#flow(kit: "K", (), areas: (("m", "M", (), (kind: "out")),))', () => kit);
  same("a kind gives the look", [kitted.areas[0].colour, kitted.areas[0].line, kitted.areas[0].kind], [2, "dashed", "out"]);
  same("another kind takes the colour with it", M.applied(kitted.source, M.edit(kitted, M.setArea(kitted, "m", { kind: "host" }))), '#flow(kit: "K", (), areas: (("m", "M", (), (kind: "host")),))');

  const renamed = after((f) => M.renameId(f, "web", "front"));
  same("an id renamed is followed", [read(renamed).edges.map((e) => [e.from, e.to]), areas(renamed)[0][1]], [[["front", "api"], ["api", "db"], ["front", "cloud"]], ["front", "api", "inner"]]);
  same("an area's too", [read(after((f) => M.renameId(f, "cloud", "sky"))).edges[2].to, areas(after((f) => M.renameId(f, "inner", "in")))[0][1]], ["sky", ["web", "api", "in"]]);
  same("to one that is taken is no edit", [M.renameId(flow, "web", "db"), M.renameId(flow, "web", "cloud")], [[], []]);
  same("a deleted box leaves its area", [areas(after((f) => M.removeNodes(f, ["pay", "web"]))), comments(after((f) => M.removeNodes(f, ["api"])))], [[["cloud", ["api", "inner"]], ["inner", []], ["spare", []]], true]);
  const born = after((f) => M.addNode(f, { label: "New", layer: "Planned" }, { area: "spare" }));
  same("a new box in an area and a layer", [areas(born)[2], read(born).nodes.at(-1).layer], [["spare", ["new"]], "Planned"]);

  const layers = (source) => read(source).layers.map(({ name, hidden, locked }) => name + (hidden ? " hidden" : "") + (locked ? " locked" : ""));
  const inLayer = (source) => { const f = read(source); return [...f.nodes, ...f.areas, ...f.edges].map((thing) => f.layers[M.layerOf(f, thing)]?.name); };
  const was = inLayer(MAP);
  same("a new layer, in front", layers(after((f) => M.addLayer(f, "Later"))), ["Today", "Planned hidden locked", "Later"]);
  const behind = after((f) => M.addLayer(f, "Below", { at: 0 }));
  same("or at the back, and nothing changes layer", [layers(behind), inLayer(behind), comments(behind)], [["Below", "Today", "Planned hidden locked"], was, true]);
  same("between", layers(after((f) => M.addLayer(f, "Mid", { at: 1, locked: true }))), ["Today", "Mid locked", "Planned hidden locked"]);
  same("the first layers of a chart", after((f) => M.addLayer(f, "Next", { base: "Now" }), ONE), '#flow((("a", "A"), ("b", "B", "db", 3)), layers: ("Now", "Next",))');
  same("a name that is taken is no edit", [M.addLayer(flow, "Today"), M.renameLayer(flow, "Today", "Planned"), M.setLayer(flow, "No", { nodes: ["web"] })], [[], [], []]);
  const later = after((f) => M.renameLayer(f, "Planned", "Later"));
  same("renamed, with what is in it", [layers(later), read(later).nodes[1].layer, read(later).areas[1].layer], [["Today", "Later hidden locked"], "Later", "Later"]);
  const only = after((f) => M.removeLayer(f, "Planned"));
  same("deleted, its things go below", [layers(only), inLayer(only).every((name) => name === "Today"), comments(only)], [["Today"], true, true]);
  same("from the first they go above", inLayer(after((f) => M.removeLayer(f, "Today"))).every((name) => name === "Planned"), true);
  const none = after((f) => M.removeLayer(f, "Today"), only);
  same("with the last goes all talk of layers", [none.includes("layer"), comments(none)], [false, true]);
  const turned = after((f) => M.moveLayer(f, "Planned", 0));
  same("reordered, and everything stays where it was", [layers(turned), inLayer(turned), comments(turned)], [["Planned hidden locked", "Today"], was, true]);
  same("no further than the ends", M.edit(flow, M.moveLayer(flow, "Planned", 9)), null);
  same("shown, hidden, locked, unlocked", [after((f) => M.hideLayer(f, "Planned", false)), after((f) => M.lockLayer(f, "Today")), after((f) => M.hideLayer(f, "Today"))].map(layers),
    [["Today", "Planned locked"], ["Today locked", "Planned hidden locked"], ["Today hidden", "Planned hidden locked"]]);
  same("options that are done with go", after((f) => M.lockLayer(f, "Planned", false), after((f) => M.hideLayer(f, "Planned", false))).includes('layers: ("Today", "Planned"))'), true);
  same("unless there is something said about them", after((f) => M.hideLayer(f, "A", false), '#flow((), layers: (("A", (hidden: true /* why */)),))'), '#flow((), layers: (("A", (hidden: false /* why */)),))');

  const set = after((f) => M.setLayer(f, "Planned", { nodes: ["db"], areas: ["spare"], edges: [0] }));
  same("the layer of a box, an area and an arrow", [read(set).nodes[2].layer, read(set).areas[2].layer, read(set).edges[0].layer, comments(set)], ["Planned", "Planned", "Planned", true]);
  same("the first needs no saying", after((f) => M.setLayer(f, "Today", { nodes: ["db"], areas: ["spare"], edges: [0] }), set), MAP);
  same("an arrow of a chain writes the rest out", after((f) => M.setLayer(f, "B", { edges: [0] }), '#flow((("a", "A"), ("b", "B")), layers: ("A", "B"))'),
    '#flow((("a", "A"), ("b", "B")), layers: ("A", "B"), edges: (("a", "b", (layer: "B")),))');

  const LINES = `#flow((
  ("a", "A"), // first
  // between
  ("b", "B"), // second
  ("c", "C", (layer: "up"))
), edges: (("a", "b"), ("b", "c"), ("a", "c")), layers: ("down", "up"))`;
  same("to front in its layer, with what is beside it", after((f) => M.toFront(f, "node", "a"), LINES), `#flow((
  ("b", "B"), // second
  // between
  ("a", "A"), // first
  ("c", "C", (layer: "up"))
), edges: (("a", "b"), ("b", "c"), ("a", "c")), layers: ("down", "up"))`);
  same("and back again", after((f) => M.toBack(f, "node", "a"), after((f) => M.toFront(f, "node", "a"), LINES)), LINES);
  same("already there, or alone, is no edit", [M.toFront(read(LINES), "node", "b"), M.toBack(read(LINES), "node", "a"), M.toFront(read(LINES), "node", "c")], [[], [], []]);
  same("an arrow", read(after((f) => M.toFront(f, "edge", 0), LINES)).edges.map((e) => e.from + e.to), ["bc", "ac", "ab"]);
  same("the arrows of a chain stay as they were", edges(after((f) => M.toFront(f, "node", "a"), '#flow((("a", "A"), ("b", "B"), ("c", "C")))')).map(([x, y]) => x + y), ["ab", "bc"]);
  const SIBLINGS = '#flow((), areas: (("o", "O", ("i", "j")), ("p", "P", ()), ("i", "I", ()), ("j", "J", ())))';
  same("an area, among those in the same one", [areas(after((f) => M.toFront(f, "area", "i"), SIBLINGS)).map(([id]) => id), areas(after((f) => M.toBack(f, "area", "p"), SIBLINGS)).map(([id]) => id)],
    [["o", "p", "j", "i"], ["p", "o", "i", "j"]]);

  same("changes one after another are one edit", after((f) => M.inTurn(f, (now) => M.addArea(now, { id: "n", title: "N" }), (now) => M.putIn(now, "n", ["db"]))).includes('("n", "N", ("db",))'), true);
}
for (const source of fs.readFileSync(new URL("../docs/typst-figures.md", import.meta.url), "utf8").matchAll(/```typst\n(#flow[\s\S]*?)```/g)) same("a flowchart in the docs", M.readFlow(source[1]).reason, undefined);

for (const { what, got, want } of failures) console.log(`FAIL  ${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
console.log(failures.length ? `${failures.length} of ${checks} checks failed` : `ok    ${checks} checks`);
process.exit(failures.length ? 1 : 0);
