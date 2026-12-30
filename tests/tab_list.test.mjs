// A pane's tabs (static/next/tab-list.js).   node --test tests/tab_list.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { TabList } from "../static/next/tab-list.js";

const says = (tabs) => tabs.list.map((t) => (t.path ?? t.cover) + (t.kept ? "" : "~") + (t.key === tabs.now ? "*" : "")).join(" ");
const opened = (...paths) => { const tabs = new TabList(); for (const p of paths) tabs.show(p); return tabs; };

test("documents only looked at take turns in one tab, and one that is kept has its own", () => {
  const tabs = opened("a", "b");
  assert.equal(says(tabs), "b~*");
  tabs.keep();
  tabs.show("c"); tabs.show("d");
  assert.equal(says(tabs), "b d~*");
  tabs.show("b"); tabs.show("e");
  assert.equal(says(tabs), "b e~*");
  tabs.show("f", true);
  assert.equal(says(tabs), "b e~ f*");
});

test("a new one goes after the one on show", () => {
  const tabs = new TabList([{ path: "a", kept: true }, { path: "b", kept: true }]);
  tabs.show("a"); tabs.show("c");
  assert.equal(says(tabs), "a c~* b");
});

test("what covers the page has a tab, which nothing takes over", () => {
  const tabs = opened("a");
  tabs.cover("Code"); tabs.show("b"); tabs.cover("Code");
  assert.equal(says(tabs), "b~ Code*");
  assert.deepEqual(tabs.toKeep(), [{ path: "b", kept: false }]);
});

test("taken out, put in and moved along", () => {
  const tabs = new TabList(["a", "b", "c"].map((path) => ({ path, kept: true })));
  tabs.show("b");
  assert.equal(tabs.beside("f:b").path, "c");
  assert.equal(tabs.beside("f:c").path, "b");
  tabs.put(tabs.get("f:a"), 3);
  assert.equal(says(tabs), "b* c a");
  tabs.put(tabs.get("f:a"), 0);
  assert.equal(says(tabs), "a b* c");
  tabs.put(tabs.get("f:b"), 1);
  assert.equal(says(tabs), "a b* c");
  const out = tabs.take("f:b");
  assert.equal(tabs.now, null);
  tabs.put({ ...out, kept: false }, 1);
  assert.equal(says(tabs), "a b c");
  assert.equal(tabs.beside("f:x")?.path, "a");
});

test("a rename keeps the tab, and one that is there already is not there twice", () => {
  const tabs = new TabList(["a", "b"].map((path) => ({ path, kept: true })));
  tabs.show("a");
  tabs.moved("a", "z");
  assert.equal(says(tabs), "z* b");
  tabs.moved("z", "b");
  assert.equal(says(tabs), "b*");
});
