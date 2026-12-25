// node --test tests/bujo.test.mjs — what "Bring forward" takes from a day, and what it leaves behind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../static/bujo.js", import.meta.url), "utf8");
const pure = source.replace(/^import .*$/m, "const Decoration = { line: () => ({}) }, WidgetType = class {}, ViewPlugin = { fromClass() {} }, EditorView = {}; const document = { addEventListener() {} };");
const { takeOpen } = await import("data:text/javascript," + encodeURIComponent(pure));

test("open tasks go with their notes, and are marked where they were", () => {
  const { moved, left } = takeOpen("# Day\n\n- [x] a\n- [ ] b\n    - about b\n    - [ ] c\n- [o] d\n- [!] e\n- note\n- [ ] \n");
  assert.deepEqual(moved, ["- [ ] b", "    - about b", "    - [ ] c", "- [!] e"]);
  assert.equal(left, "# Day\n\n- [x] a\n- [>] b\n    - about b\n    - [>] c\n- [o] d\n- [>] e\n- note\n- [ ] \n");
});
test("a list in a code block is not a task", () => assert.deepEqual(takeOpen("```\n- [ ] no\n```\n").moved, []));
