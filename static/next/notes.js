// Notes: markdown's own comments, <!-- like this -->, which stay out of the rendered view. Here is where they are in a
// text, and what the editor does with them: Ctrl / puts one in or takes its marks off, and they are greyed.
import { Decoration, ViewPlugin, keymap } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";

const FENCE = /^([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}(?=[^`]*$)|~{3,})/;
const ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const BLOCK_START = /^[ \t]*(?:(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])[ \t]*)*$/;      // nothing but quote and list marks before it
const BLANK_LINE = /\n[ \t]*\n/;
const TOKEN = /\\.|`+|<!--/g;

// Where the backtick run that closes a code span opened by `ticks` ends, or null: the run is then only text.
function closingRun(text, at, ticks) {
  const next = new RegExp(`(?<!\`)${ticks}(?!\`)|\\n(?=[ \\t]*(?:\\n|#{1,6} |[-*+] |\\d{1,9}[.)] |<!--|\`\`\`|~~~))`, "g");
  next.lastIndex = at;
  const found = next.exec(text);
  return found && found[0] !== "\n" ? found.index + found[0].length : null;
}

// Every <!-- … --> in `text`, in order: { from, to, code }. `code` marks one inside a code block, which is no note there;
// one in a code span or after a backslash is only text, and is left out, as is one that is never closed.
export function noteSpans(text) {
  const spans = [];
  const inCode = (from, to) => {
    for (const m of text.slice(from, to).matchAll(/<!--[\s\S]*?-->/g)) {
      spans.push({ from: from + m.index, to: from + m.index + m[0].length, code: true });
    }
  };
  let taken = 0;      // how far a comment, a code span or a code block has reached
  let blank = true, indented = false, column = 0;      // where the text of the list item under way starts
  let ahead = null;      // the next token, kept until passed: looking again from every line would read the rest each time
  for (const { 0: line, index } of text.matchAll(/^.*$/gm)) {
    const end = index + line.length;
    if (index >= taken) {
      const fence = FENCE.exec(line), after = blank;
      blank = !line.trim();
      if (fence) {
        const [, lead, mark] = fence;
        // a fence in a quote also ends where the quote does
        const close = new RegExp(`${lead.includes(">") ? "^(?![ \\t]*>)|" : ""}^[ \\t]*(?:>[ \\t]*)*${mark[0]}{${mark.length},}[ \\t]*$`, "gm");
        close.lastIndex = end + 1;
        const found = close.exec(text);
        taken = found ? found.index + found[0].length : text.length;
        inCode(end, taken);
        continue;
      }
      if (!blank) {
        const width = /^[ \t]*/.exec(line)[0].replace(/\t/g, "    ").length, item = ITEM.exec(line);
        indented = (after || indented) && width >= column + 4;      // an indented code block
        if (indented) { inCode(index, end); continue; }
        if (item) column = item[0].length;
        else if (!width) column = 0;
      }
    }
    for (let at = Math.max(index, taken); ;) {
      if (!ahead || ahead.index < at) { TOKEN.lastIndex = at; ahead = TOKEN.exec(text) ?? { index: Infinity }; }
      const m = ahead;
      if (m.index >= end) break;
      at = m.index + m[0].length;
      if (m[0] === "<!--") {
        const close = text.indexOf("-->", m.index + 2);
        // one that starts within a line cannot run past its paragraph
        if (close < 0 || (!BLOCK_START.test(text.slice(index, m.index)) && BLANK_LINE.test(text.slice(m.index, close)))) continue;
        at = taken = close + 3;
        spans.push({ from: m.index, to: at, code: false });
      } else if (m[0][0] === "`") {
        const closed = closingRun(text, at, m[0]);
        if (closed !== null) at = taken = closed;
      }
    }
  }
  return spans;
}

// The text with its notes taken out, for what is made to be read.
export const withoutNotes = (text) => noteSpans(text).reduceRight((left, s) => (s.code ? left : left.slice(0, s.from) + left.slice(s.to)), text);

// The two ranges that are a note's marks, with the one space or line break that belongs to each.
function marksOf(text, { from, to }) {
  let open = from + 4, close = to - 3;
  if (text[open] === " " || (text[open] === "\n" && (from === 0 || text[from - 1] === "\n"))) open++;
  if (close > open && (text[close - 1] === " " || (text[close - 1] === "\n" && (to === text.length || text[to] === "\n")))) close--;
  return [{ from, to: open }, { from: Math.max(open, close), to }];
}

// One transaction, and one step to undo: the selection sent again closes the step, so typing that follows is its own.
export function change(view, spec) {
  view.dispatch({ ...spec, userEvent: "input" });
  view.dispatch({ selection: view.state.selection });
}

// Ctrl /: a new note at the caret, one around the selection, or the marks off the one the caret or selection is in.
function toggle(view, notice) {
  const { doc, selection: { main } } = view.state, text = doc.toString(), spans = noteSpans(text);
  let { from, to } = main;
  if (to > from && to === doc.lineAt(to).from) to--;      // whole lines, selected with their last line break
  const inside = spans.find((s) => (from === to ? s.from < from && from < s.to : s.from <= from && to <= s.to));
  if (inside) change(view, { changes: marksOf(text, inside), scrollIntoView: true });
  else if (main.empty) change(view, { changes: { from, insert: "<!--  -->" }, selection: { anchor: from + 5 }, scrollIntoView: true });
  else {
    // notes the selection reaches into become part of the new one: inside another, the first "-->" would end it early
    const within = spans.filter((s) => !s.code && s.from < to && s.to > from);
    for (const s of within) { from = Math.min(from, s.from); to = Math.max(to, s.to); }
    // a note that starts within a line cannot hold a blank line, so this one takes the whole lines
    if (BLANK_LINE.test(text.slice(from, to))) { from = doc.lineAt(from).from; to = doc.lineAt(to).to; }
    const marks = within.flatMap((s) => marksOf(text, s));
    const rest = marks.reduceRight((left, m) => left.slice(0, m.from - from) + left.slice(m.to - from), text.slice(from, to));
    if (rest.includes("-->")) { notice("Not made a note: the selection has --> in it, which would end the note there."); return true; }
    const changes = view.state.changes([{ from, insert: "<!-- " }, ...marks, { from: to, insert: " -->" }]);
    change(view, { changes, selection: { anchor: changes.mapPos(from, 1), head: changes.mapPos(to, -1) }, scrollIntoView: true });
  }
  return true;
}

// ---- greyed in the editor ----
const greyed = Decoration.mark({ class: "cm-note" });

// The whole text is read on a change, for a note may have begun far above; only what is on screen is decorated.
const grey = ViewPlugin.fromClass(class {
  constructor(view) { this.spans = noteSpans(view.state.doc.toString()); this.decorations = this.draw(view); }
  update(u) {
    if (u.docChanged) this.spans = noteSpans(u.state.doc.toString());
    if (u.docChanged || u.viewportChanged) this.decorations = this.draw(u.view);
  }
  draw(view) {
    const ranges = [];
    for (const { from, to } of view.visibleRanges) {
      for (const s of this.spans) {
        const a = Math.max(s.from, from), b = Math.min(s.to, to);
        if (!s.code && a < b) ranges.push(greyed.range(a, b));
      }
    }
    return Decoration.set(ranges, true);
  }
}, { decorations: (plugin) => plugin.decorations });

// For a markdown document's editor. `notice(text)` says why nothing was done.
export const noteExtensions = (notice) => [keymap.of([{ key: "Mod-/", run: (view) => toggle(view, notice) }]), grey];
