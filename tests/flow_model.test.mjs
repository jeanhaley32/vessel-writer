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

for (const { what, got, want } of failures) console.log(`FAIL  ${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
console.log(failures.length ? `${failures.length} of ${checks} checks failed` : `ok    ${checks} checks`);
process.exit(failures.length ? 1 : 0);
