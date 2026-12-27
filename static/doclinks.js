// Links between documents, and out of them, for the editor and the reading view.
//
// [[Name]] links to another document in this writer, by its file name, title or path; [[Name|words]] shows other words.
// Typing [[ offers the documents. A markdown link or a web address works too. The editor draws a link as its words; put
// the cursor on it and it is plain text again. A document opens in a panel over the page, a web address in a new tab.

import { Decoration, EditorView, ViewPlugin, WidgetType } from "./vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { drawMarks } from "./bujo.js?v=cf1";

const LINK = /(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]|(!?)\[([^[\]\n]+)\]\((<[^<>\n]+>|[^()\s]+(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"\n]*")?\)|https?:\/\/[^\s<>()[\]]*[^\s<>()[\].,;:!?'"]/g;
const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1), bare = (p) => p.replace(/\.md$/i, ""), dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));

// [{ from, to, label, target }] for one line; pictures and what is in `code` are left alone.
export function linksIn(line) {
  const text = line.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, (c) => " ".repeat(c.length)), found = [];
  for (const m of text.matchAll(LINK)) {
    if (m[1] || m[4]) continue;
    const target = (m[2] ?? m[6] ?? m[0]).trim().replace(/^<(.*)>$/, "$1");
    found.push({ from: m.index, to: m.index + m[0].length, target, label: (m[3] ?? m[2] ?? m[5] ?? m[0]).trim() });
  }
  return found;
}

// What a link leads to: { doc }, { url }, or { missing }. `docs` is the document list, `from` the page the link is on.
export function resolve(target, docs, from = "", here = location.href) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("?")) {
    let url; try { url = new URL(target, here); } catch { return { missing: target }; }
    if (!/^(https?|mailto):$/.test(url.protocol)) return { missing: target };
    const page = new URL(here), doc = url.origin === page.origin && url.pathname === page.pathname && url.searchParams.get("doc");
    if (!doc) return { url: url.href };
    return docs.some((d) => d.path === doc) ? { doc } : { missing: doc };
  }
  let want = target; try { want = decodeURIComponent(target); } catch {}
  want = want.replace(/#.*$/, "").trim();
  const near = [];
  for (const part of (dirOf(from) + "/" + want).split("/")) { if (part === "..") near.pop(); else if (part && part !== ".") near.push(part); }
  const same = (a, b) => bare(a).toLowerCase() === bare(b).toLowerCase();
  const byPath = (p) => docs.find((d) => same(d.path, p));
  const named = docs.filter((d) => same(nameOf(d.path), want)), titled = docs.filter((d) => d.title && same(d.title, want));
  const closest = (list) => list.find((d) => dirOf(d.path) === dirOf(from)) || list[0];
  const hit = byPath(near.join("/")) || byPath(want.replace(/^\/+/, "")) || closest(named) || closest(titled);
  return hit ? { doc: hit.path } : { missing: want };
}

// ---- the document list ----
let docs = [], read = 0;
async function list() {
  if (Date.now() - read > 5000) {
    const r = await fetch("api/structure"); if (!r.ok) throw new Error(`error ${r.status}`);
    docs = (await r.json()).documents || []; read = Date.now();
  }
  return docs;
}

// ---- following a link ----
async function follow(target, from) {
  const say = window.vesselWriter.notify;
  if (/^(https?|mailto):/i.test(target)) {                // opened before anything is awaited, or the browser takes it for a pop-up
    const to = resolve(target, [], from);
    if (to.url) { open(to.url, "_blank", "noopener"); return; }
  }
  try {
    const to = resolve(target, await list(), from);
    if (to.doc) return await peek(to.doc);
    const name = bare(to.missing);
    if (/[\\:*?"<>|]/.test(name) || name.includes("..")) return say(`There is no document called “${name}”.`);
    const path = `${name.includes("/") || !dirOf(from) ? "" : dirOf(from) + "/"}${name}.md`;
    say(`There is no document called “${name}”.`, "Create it", () => window.vesselWriter.createFile(path));
  } catch (e) { say(`The link did not open: ${e.message}`); }
}

// ---- the panel: a document read over the one being written ----
let panel = null, trail = [], asked = 0;
const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
function button(label, cls, run) { const b = make("button", cls, label); b.type = "button"; b.addEventListener("click", run); return b; }
function build() {
  panel = make("dialog", "doc-peek"); panel.id = "doc-peek"; panel.setAttribute("aria-labelledby", "doc-peek-title");
  const head = make("div", "doc-peek-head"), title = make("div", "doc-peek-title"); title.id = "doc-peek-title";
  const back = button("Back", "btn", () => { trail.pop(); peek(trail.pop()); }); back.dataset.back = "";
  head.append(back, title, button("Go to document", "btn", () => { const path = trail.at(-1); panel.close(); window.vesselWriter.openDoc(path); }), button("Close", "btn primary", () => panel.close()));
  const body = make("div", "doc-peek-body rendered"); body.tabIndex = -1;
  panel.append(head, body);
  panel.addEventListener("click", (e) => { if (e.target === panel) panel.close(); });      // the shade around it
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
  panel.addEventListener("close", () => { trail = []; asked++; });
  document.body.append(panel);
}
async function peek(path) {
  const ask = ++asked, r = await fetch("api/doc?collab=1&path=" + encodeURIComponent(path));
  if (!r.ok) throw new Error(`error ${r.status}`);
  const doc = await r.json();
  if (ask !== asked) return;
  if (!panel) build();
  trail.push(path);
  const body = panel.querySelector(".doc-peek-body");
  body.innerHTML = window.vesselMarkdown.sanitize(window.marked.parse(doc.content, { gfm: true }));
  body.dataset.path = path;
  drawMarks(body, path); drawLinks(body);
  panel.querySelector(".doc-peek-title").textContent = bare(nameOf(path));
  panel.querySelector("[data-back]").hidden = trail.length < 2;
  if (!panel.open) panel.showModal();
  body.scrollTop = 0; body.focus({ preventScroll: true });
}

// ---- the reading view, and the chat ----
function eachWikiLink(root, draw) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), texts = [];
  while (walk.nextNode()) if (walk.currentNode.data.includes("[[") && !walk.currentNode.parentElement.closest("code, pre, a")) texts.push(walk.currentNode);
  for (const t of texts) {
    const parts = []; let at = 0;
    for (const l of linksIn(t.data)) { if (!t.data.startsWith("[[", l.from)) continue; parts.push(t.data.slice(at, l.from), draw(l)); at = l.to; }
    if (at) t.replaceWith(...parts, t.data.slice(at));
  }
}
export const drawLinks = (root) => eachWikiLink(root, (l) => { const a = make("a", "doc-link", l.label); a.href = "#"; a.dataset.target = l.target; return a; });
export const plainLinks = (root) => eachWikiLink(root, (l) => l.label);      // for a file read elsewhere

function clicked(e) {
  const a = e.target.closest?.("a[href]");
  if (!a || e.defaultPrevented || e.button || (!a.dataset.target && (e.metaKey || e.ctrlKey || e.shiftKey))) return;
  const page = a.closest("#preview, #doc-peek .doc-peek-body"), href = a.dataset.target || a.getAttribute("href");
  if (!a.dataset.target && (href.startsWith("#") || /^\/?(api|static)\//.test(href))) return;
  const ours = /^(\?|https?:)/i.test(href) && new URL(href, location.href).searchParams.has("doc") && !resolve(href, []).url;
  if (!page && !ours) return;
  e.preventDefault();
  follow(href, page?.dataset.path || window.vesselWriter.currentPath() || "");
}

// ---- the editor ----
class Link extends WidgetType {
  constructor(link) { super(); this.link = link; }
  eq(o) { return o.link.label === this.link.label && o.link.target === this.link.target; }
  toDOM() { const s = make("span", "doc-link", this.link.label); s.dataset.target = this.link.target; s.setAttribute("role", "link"); s.title = this.link.target; return s; }
  ignoreEvent() { return false; }
}
function draw(view) {
  const found = [], doc = view.state.doc, { from: a, to: b } = view.state.selection.main;
  let fenced = false;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (line.from > view.viewport.to) break;
    if (/^ {0,3}(```|~~~)/.test(line.text)) { fenced = !fenced; continue; }
    if (fenced || line.to < view.viewport.from) continue;
    for (const l of linksIn(line.text)) {
      const from = line.from + l.from, to = line.from + l.to;
      if (!(view.hasFocus && a <= to && b >= from)) found.push(Decoration.replace({ widget: new Link(l) }).range(from, to));
    }
  }
  return Decoration.set(found);
}
const drawn = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = draw(view); }
  update(u) { if (u.docChanged || u.selectionSet || u.focusChanged || u.viewportChanged) this.decorations = draw(u.view); }
}, { decorations: (p) => p.decorations });

// the documents offered after [[
let menu = null;
const closeMenu = () => { menu?.box.remove(); menu = null; };
const typed = (state) => {
  const { from, to } = state.selection.main; if (from !== to) return null;
  const line = state.doc.lineAt(from), m = /\[\[([^[\]|\n]{0,80})$/.exec(line.text.slice(0, from - line.from));
  return m && { from: from - m[0].length, to: from + (/^\]{1,2}/.exec(line.text.slice(from - line.from))?.[0].length || 0), at: from, words: m[1].toLowerCase().trim() };
};
function choose(view, d) {
  const t = typed(view.state); closeMenu(); if (!t) return;
  const name = bare(nameOf(d.path)), alone = docs.filter((x) => bare(nameOf(x.path)).toLowerCase() === name.toLowerCase()).length === 1;
  const insert = alone ? `[[${name}]]` : `[[${bare(d.path)}|${name}]]`;
  view.dispatch({ changes: { from: t.from, to: t.to, insert }, selection: { anchor: t.from + insert.length }, userEvent: "input.complete" });
  view.focus();
}
async function offer(view, path) {
  if (!typed(view.state)) return closeMenu();
  try { await list(); } catch { return; }
  const t = typed(view.state); if (!t || !view.hasFocus) return closeMenu();
  const score = (d) => { const n = bare(nameOf(d.path)).toLowerCase(); return n.startsWith(t.words) ? 0 : n.includes(t.words) ? 1 : (d.title || "").toLowerCase().includes(t.words) ? 2 : d.path.toLowerCase().includes(t.words) ? 3 : 9; };
  const hits = docs.filter((d) => d.path !== path).map((d) => [score(d), d]).filter(([s]) => s < 9).sort((x, y) => x[0] - y[0] || (y[1].updated_at || 0) - (x[1].updated_at || 0)).slice(0, 8).map(([, d]) => d);
  closeMenu(); if (!hits.length) return;
  const box = make("div", "menu row-menu link-menu"); box.setAttribute("role", "listbox");
  for (const d of hits) {
    const b = button("", "menu-item", () => choose(view, d)); b.setAttribute("role", "option");
    b.append(make("span", "", bare(nameOf(d.path))), make("small", "", dirOf(d.path)));
    b.addEventListener("mousedown", (e) => e.preventDefault());       // the keyboard stays up
    box.append(b);
  }
  document.body.append(box); menu = { box, hits, at: 0 }; mark();
  const r = view.coordsAtPos(t.at); if (!r) return closeMenu();
  const space = window.visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight;      // above the iPad's keyboard
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + "px";
  box.style.top = Math.max(8, r.bottom + 4 + box.offsetHeight > space - 8 ? r.top - box.offsetHeight - 4 : r.bottom + 4) + "px";
}
const mark = () => [...menu.box.children].forEach((b, i) => { b.setAttribute("aria-selected", String(i === menu.at)); if (i === menu.at) b.scrollIntoView({ block: "nearest" }); });

export function linkExtensions(path) {
  const linkAt = (e) => e.target.closest?.(".cm-content .doc-link");
  return [
    EditorView.domEventHandlers({
      mousedown(e) { return !!linkAt(e) && (e.preventDefault(), true); },
      click(e) { const s = linkAt(e); if (!s) return false; e.preventDefault(); follow(s.dataset.target, path); return true; },
      keydown(e, view) {
        if (!menu || e.isComposing) return false;
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) { menu.at = (menu.at + step + menu.hits.length) % menu.hits.length; mark(); }
        else if (e.key === "Enter" || e.key === "Tab") choose(view, menu.hits[menu.at]);
        else if (e.key === "Escape") closeMenu();
        else return false;
        e.preventDefault(); e.stopPropagation(); return true;
      },
      blur() { setTimeout(closeMenu, 150); return false; },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete"))) setTimeout(() => offer(u.view, path));
      else if (u.selectionSet) closeMenu();
    }),
    drawn,
  ];
}
if (typeof window !== "undefined" && window.vesselConfig !== undefined) document.addEventListener("click", clicked);
