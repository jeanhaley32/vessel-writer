// Bullet journal marks, for the editor and the reading view.
//
// A bullet is a markdown list item with one character in brackets, "- [>] call the bank", the notation Obsidian and
// others share, so the file reads the same anywhere. The editor draws the brackets as the journal's symbol; put the
// cursor on them and they are plain text again. A tap on an open task finishes it, a tap on anything else (or a long
// press, or a right click) offers every mark. In a journal page a bullet can be typed as ". " for a task, "o " for an
// event or "! " for something important, and Enter starts the next one.

import { Decoration, EditorView, ViewPlugin, WidgetType } from "./vendor/editor/vessel-editor.bundle.mjs?v=ed2";

export const MARKS = {
  " ": { name: "Task", sign: "•", open: true }, x: { name: "Done", sign: "×" }, ">": { name: "Moved forward", sign: "›" }, "<": { name: "Scheduled", sign: "‹" },
  o: { name: "Event", sign: "○" }, "-": { name: "Dropped", sign: "•" }, "!": { name: "Important", sign: "!", open: true },
};
const markOf = (c) => MARKS[c === "X" ? "x" : c];
const BULLET = /^(\s*)([-*+] )\[(.)\](?=\s|$)/;
export const JOURNAL = "journal/";

function sign(char) {
  const s = document.createElement("span"), c = char === "X" ? "x" : char;
  s.className = "bujo"; s.dataset.mark = c === " " ? "task" : c; s.textContent = MARKS[c].sign; s.title = MARKS[c].name;
  return s;
}

// ---- the editor ----
class Mark extends WidgetType {
  constructor(char) { super(); this.char = char; }
  eq(other) { return other.char === this.char; }
  toDOM() { const s = sign(this.char); s.setAttribute("role", "button"); s.setAttribute("aria-label", MARKS[this.char === "X" ? "x" : this.char].name + ". Tap to change"); return s; }
  ignoreEvent() { return false; }
}
const DROPPED = Decoration.line({ class: "bujo-dropped" }), DONE = Decoration.line({ class: "bujo-done" });

function draw(view) {
  const found = [], doc = view.state.doc, { from: a, to: b } = view.state.selection.main;
  let fenced = false;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (/^ {0,3}(```|~~~)/.test(line.text)) { fenced = !fenced; continue; }
    const m = !fenced && BULLET.exec(line.text);
    if (!m || !markOf(m[3])) continue;
    if (m[3] === "-") found.push(DROPPED.range(line.from));
    else if (/[xX<>]/.test(m[3])) found.push(DONE.range(line.from));
    const from = line.from + m[1].length, to = line.from + m[0].length;
    if (!(view.hasFocus && a < to && b >= from)) found.push(Decoration.replace({ widget: new Mark(m[3]) }).range(from, to));
  }
  return Decoration.set(found);
}
function setMark(view, pos, char) {
  const line = view.state.doc.lineAt(pos), m = BULLET.exec(line.text);
  if (!m) return;
  const at = line.from + m[1].length;
  view.dispatch({ changes: char === null ? { from: at + m[2].length, to: at + m[2].length + 4, insert: "" } : { from: at + m[2].length + 1, to: at + m[2].length + 2, insert: char } });
}

let menu = null;
const closeMenu = () => { menu?.remove(); menu = null; };
function openMenu(view, pos, target) {
  closeMenu();
  menu = document.createElement("div"); menu.className = "menu row-menu bujo-menu"; menu.setAttribute("role", "menu");
  const item = (label, char) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "menu-item"; b.setAttribute("role", "menuitem");
    if (char === null) { const n = document.createElement("span"); n.className = "bujo"; n.textContent = "–"; b.append(n); } else b.append(sign(char));
    b.append(label); b.addEventListener("click", () => { closeMenu(); setMark(view, pos, char); }); menu.append(b);
  };
  for (const [char, { name }] of Object.entries(MARKS)) item(name, char);
  item("Note", null);
  document.body.append(menu);
  const r = target.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)) + "px";
}
document.addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
document.addEventListener("keydown", (e) => { if (menu && e.key === "Escape") { closeMenu(); e.stopImmediatePropagation(); } }, true);

const plugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = draw(view); }
  update(u) { if (u.docChanged || u.selectionSet || u.focusChanged) this.decorations = draw(u.view); }
}, { decorations: (p) => p.decorations });

export function bujoExtensions(path) {
  let held = null, opened = false;
  const markAt = (e) => e.target.closest?.(".cm-content .bujo");
  const taps = EditorView.domEventHandlers({
    pointerdown(e, view) {
      const s = markAt(e); if (!s) return false;
      opened = false; clearTimeout(held);
      held = setTimeout(() => { opened = true; openMenu(view, view.posAtDOM(s), s); }, 450);
      return false;
    },
    pointercancel() { clearTimeout(held); return false; },
    mousedown(e) { return !!markAt(e) && (e.preventDefault(), true); },      // the cursor stays where it was, and the keyboard down
    contextmenu(e, view) { const s = markAt(e); if (!s) return false; e.preventDefault(); clearTimeout(held); opened = true; openMenu(view, view.posAtDOM(s), s); return true; },
    click(e, view) {
      const s = markAt(e); if (!s) return false;
      clearTimeout(held); e.preventDefault();
      if (opened) return true;
      const pos = view.posAtDOM(s);
      s.dataset.mark === "task" || s.dataset.mark === "!" ? setMark(view, pos, "x") : openMenu(view, pos, s);
      return true;
    },
  });
  if (!path.startsWith(JOURNAL)) return [taps, plugin];

  // ---- writing in a journal page ----
  const quick = EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== " " || from !== to) return false;
    const line = view.state.doc.lineAt(from), m = /^(\s*)([.o!])$/.exec(line.text.slice(0, from - line.from));
    if (!m) return false;
    const insert = `${m[1]}- [${m[2] === "." ? " " : m[2]}] `;
    view.dispatch({ changes: { from: line.from, to: from, insert }, selection: { anchor: line.from + insert.length }, userEvent: "input.type" });
    return true;
  });
  const enter = EditorView.domEventHandlers({
    keydown(e, view) {
      if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
      const { from, to } = view.state.selection.main, line = view.state.doc.lineAt(from), m = BULLET.exec(line.text);
      if (!m || !markOf(m[3]) || from !== to || from < line.from + m[0].length) return false;
      e.preventDefault();
      if (!line.text.slice(m[0].length).trim()) { view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } }); return true; }      // Enter on an empty bullet ends the list
      const next = `\n${m[1]}${m[2]}[${m[3] === "o" ? "o" : " "}] `;
      view.dispatch({ changes: { from, insert: next }, selection: { anchor: from + next.length }, scrollIntoView: true, userEvent: "input" });
      return true;
    },
  });
  return [enter, quick, taps, plugin];
}

// ---- the reading view: the same symbols; the plain checkbox stays a checkbox outside the journal ----
export function drawMarks(root, path) {
  const journal = (path || "").startsWith(JOURNAL);
  for (const li of root.querySelectorAll("li")) {
    const box = li.querySelector(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]');
    let char = null;
    if (box) { if (!journal) continue; char = box.checked ? "x" : " "; if (box.nextSibling?.nodeType === 3) box.nextSibling.data = box.nextSibling.data.trimStart(); box.replaceWith(sign(char)); }
    else {
      const first = li.firstElementChild?.tagName === "P" && !li.firstChild.textContent.trim() ? li.firstElementChild : li.firstChild?.nodeName === "P" ? li.firstChild : li;
      const text = first.firstChild, m = text?.nodeType === 3 && /^\s*\[([><o!-])\]\s/.exec(text.data);
      if (!m) continue;
      char = m[1]; text.data = text.data.slice(m[0].length); text.before(sign(char));
    }
    li.classList.add("bujo-item"); li.parentElement.classList.add("bujo-list");
    if (char === "-") li.classList.add("bujo-dropped"); else if (/[x<>]/.test(char)) li.classList.add("bujo-done");
  }
  for (const li of root.querySelectorAll(".bujo-list > li:not(.bujo-item)")) {      // a plain bullet among them is a note
    const s = document.createElement("span"); s.className = "bujo"; s.textContent = "–"; li.prepend(s); li.classList.add("bujo-item");
  }
}

// ---- moving open tasks from one day to the next ----
// { moved, left }: the open bullets with what is indented under them, and the text they came from with each marked as moved.
export function takeOpen(text) {
  const moved = [], left = [];
  let fenced = false, under = -1;
  for (const line of text.split("\n")) {
    if (/^ {0,3}(```|~~~)/.test(line)) fenced = !fenced;
    const m = !fenced && BULLET.exec(line), indent = /^\s*/.exec(line)[0].length;
    if (under >= 0 && line.trim() && indent <= under) under = -1;
    if (m && markOf(m[3])?.open && line.slice(m[0].length).trim()) {
      if (under < 0) under = indent;
      moved.push(line.slice(Math.min(under, indent))); left.push(line.slice(0, m[1].length + m[2].length) + "[>]" + line.slice(m[0].length));
    } else { if (under >= 0 && line.trim() && !m) moved.push(line.slice(Math.min(under, indent))); left.push(line); }
  }
  return { moved, left: left.join("\n") };
}
