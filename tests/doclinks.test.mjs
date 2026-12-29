// node --test tests/doclinks.test.mjs — which links a line holds, and what each leads to.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../static/doclinks.js", import.meta.url), "utf8");
const stubs = "const Decoration = {}, WidgetType = class {}, ViewPlugin = { fromClass() {} }, EditorView = {}, drawMarks = () => {};\n";
const { linksIn, resolve } = await import("data:text/javascript," + encodeURIComponent(stubs + source.replace(/^import .*$/gm, "")));
const HERE = "http://writer.test/writer/?doc=a.md";
// the cases the server's reading is tried on too (tests/test_doclinks.py)
const cases = JSON.parse(readFileSync(new URL("doclinks_cases.json", import.meta.url), "utf8"));
const store = readFileSync(new URL("../static/next/figure-store.js", import.meta.url), "utf8");
const { figureTarget } = await import("data:text/javascript," + encodeURIComponent("const api = 0, noteSpans = 0;\n" + store.replace(/^import .*$/gm, "")));
const docs = [{ path: "journal/How to bullet journal.md", title: "How to bullet journal" }, { path: "a/README.md", title: "A" }, { path: "b/README.md", title: "Bee" }, { path: "b/two.md", title: "Second page" }];
const to = (target, from = "") => resolve(target, docs, from, HERE);

test("links in a line", () => {
  const seen = (s) => linksIn(s).map((l) => [l.label, l.target]);
  assert.deepEqual(seen("see [[two]] and [[b/two|the second]]"), [["two", "two"], ["the second", "b/two"]]);
  assert.deepEqual(seen("[x](<a b.md>) [y](https://e.test/a_(b)) https://e.test/c."), [["x", "a b.md"], ["y", "https://e.test/a_(b)"], ["https://e.test/c", "https://e.test/c"]]);
  assert.deepEqual(seen("![p](p.png) `[[code]]` - [ ] task - [x] done"), []);
});
test("a document by name, title, path or address", () => {
  for (const t of ["how to bullet journal", "journal/How to bullet journal.md", "/journal/How to bullet journal", "journal/How%20to%20bullet%20journal.md", "http://writer.test/writer/?doc=journal%2FHow%20to%20bullet%20journal.md"]) assert.equal(to(t).doc, docs[0].path, t);
  assert.equal(to("Second page").doc, "b/two.md");
  assert.equal(to("README", "b/two.md").doc, "b/README.md");
  assert.equal(to("../a/README.md", "b/two.md").doc, "a/README.md");
});
test("elsewhere, nowhere, and what may not be opened", () => {
  assert.equal(to("https://jean.test/work-writer/?doc=x.md").url, "https://jean.test/work-writer/?doc=x.md");
  assert.equal(to("Nothing").missing, "Nothing");
  assert.equal(to("javascript:alert(1)").missing, "javascript:alert(1)");
});

test("the cases shared with the server", () => {
  for (const [line, targets] of cases.lines) assert.deepEqual(linksIn(line).map((l) => l.target), targets, line);
  for (const [target, from, want] of cases.resolve) assert.equal(resolve(target, cases.docs, from, cases.here).doc ?? null, want, target);
  for (const [src, want] of cases.figures) assert.equal(figureTarget(src), want, src);
});
