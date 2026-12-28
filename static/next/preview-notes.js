// Writing from the rendered view. Between any two blocks a line offers to add text or a note there; and while the Notes
// switch is on, each note is drawn where it is in the text and edited in place. Every change is an edit of the editor's
// own, made only where the text still reads as it did when the view was drawn.
import { change, noteSpans } from "./notes.js?v=n2";
import { placeIn } from "./rebase.js?v=n2";

const QUOTE = /^[ \t]*(?:>[ \t]*)+/;
const MARKER = /^([ \t]*)(?:([-*+])|(\d+)([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;      // how an item of a list begins: its indent, bullet or number, and task box
const squash = (text) => text.replace(/[\s>]/g, "");      // a note reads so both in the source and in the drawn page
const firstLine = (text) => text.split("\n", 1)[0];
const lastWritten = (text) => text.trimEnd().slice(text.trimEnd().lastIndexOf("\n") + 1);

function make(tag, className, attributes = {}) {
  const el = document.createElement(tag);
  el.className = className;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

// How deep in quotes the note at `from` is, and what it says, without their marks.
function wordsOf(text, { from, to }) {
  const lead = QUOTE.exec(text.slice(text.lastIndexOf("\n", from - 1) + 1, from))?.[0] ?? "", depth = lead.split(">").length - 1;
  const inner = text.slice(from + 4, to - 3);
  return { depth, said: (depth ? inner.replace(new RegExp(`\n(?:[ \t]*>[ \t]?){0,${depth}}`, "g"), "\n") : inner).trim() };
}

// The stretch to take out for a note: its own lines with one of the blank ones that set it off, or it and one space.
function without(text, from, to) {
  const start = text.lastIndexOf("\n", from - 1) + 1, next = text.indexOf("\n", to), end = next < 0 ? text.length : next;
  if (text.slice(start, from).trim() || text.slice(to, end).trim()) {
    return { from: text[from - 1] === " " && (to === end || text[to] === " ") ? from - 1 : from, to };
  }
  const above = start === 0 || /(^|\n)[ \t]*\n$/.test(text.slice(0, start));
  let cut = next < 0 ? end : end + 1;
  const below = /^[ \t]*\n/.exec(text.slice(cut));
  if (above && below) cut += below[0].length;
  return { from: above && start > 0 && cut === text.length ? start - 1 : start, to: cut };
}

export class PreviewNotes {
  #article; #documents; #notice; #redraw;
  #text = "";        // the text the view was drawn from
  #box = null;       // the box being typed in

  // `article` is the rendered view; `redraw()` draws it again from the document as it now is.
  constructor(article, { documents, notice, redraw }) {
    this.#article = article; this.#documents = documents; this.#notice = notice; this.#redraw = redraw;
  }

  // A box is in use, which a redraw would take away.
  get busy() {
    const box = this.#box;
    return !!box?.isConnected && (document.activeElement === box || box.value !== box.defaultValue);
  }

  // The box is given up, with what is in it: the notes are being switched off.
  drop() { this.#box = null; }

  // The article holds `text` as just drawn, its blocks stamped with their lines. The notes are drawn only when asked for.
  draw(text, { notes = true } = {}) {
    this.#text = text;
    this.#box = null;
    const article = this.#article, blocks = [...article.children];
    let line = 1, counted = 0;
    for (const span of notes ? noteSpans(text) : []) {
      if (span.code) continue;
      line += text.slice(counted, span.from).split("\n").length - 1;
      counted = span.from;
      this.#place(span, line, blocks);
    }
    const starts = [0];
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    for (const block of blocks) article.insertBefore(this.#gap(starts[block.dataset.from - 1]), block);
    article.append(this.#gap(text.length));
    // inside a list: a line between its items, and after the last, that adds an item written as its neighbours are
    for (const list of blocks) {
      const items = [...list.children].filter((li) => li.dataset.line);
      items.forEach((li, n) => { if (n) list.insertBefore(this.#itemGap(starts[li.dataset.line - 1], li.dataset.line - 1), li); });
      if (items.length) list.append(this.#itemGap(starts[list.dataset.to] ?? text.length, items.at(-1).dataset.line - 1, 1));
    }
  }

  // Within a block, where the parser left the comment; otherwise between the blocks around it.
  #place(span, line, blocks) {
    const chip = make("button", "next-note", { type: "button", title: "Edit this note" });
    chip.textContent = wordsOf(this.#text, span).said;
    if (!chip.textContent) chip.dataset.empty = "";
    chip.onclick = (e) => { e.preventDefault(); e.stopPropagation(); this.#edit(chip, span); };      // it may sit in a link or a cell
    const host = blocks.find((b) => b.dataset.from <= line && line <= +b.dataset.to);
    if (host) {
      const says = squash(this.#text.slice(span.from + 4, span.to - 3)), comments = document.createTreeWalker(host, NodeFilter.SHOW_COMMENT);
      while (comments.nextNode()) {
        const node = comments.currentNode;
        if (squash(node.data) !== says || node.used) continue;
        node.used = true;
        node.before(chip);
        return;
      }
    }
    chip.classList.add("block");
    this.#article.insertBefore(chip, blocks.find((b) => +b.dataset.from > line) ?? null);
  }

  // The line between two blocks that a click turns into a box. `at` is where what is typed would be written: text of the
  // document's own, as markdown, or a note.
  #gap(at) {
    const gap = make("div", "note-gap");
    const offer = (words, label, kind, done) => {
      const add = make("button", "", { type: "button", "aria-label": label });
      add.textContent = words;
      add.onclick = () => {
        const box = this.#open("", label, done, () => box.remove(), kind);
        if (box) { gap.after(box); box.focus(); }
      };
      return add;
    };
    gap.append(offer("+ text", "Add text here", "text", (value) => this.#add(at, value, false)), offer("+ note", "Add a note here", "note", (value) => this.#add(at, value, true)));
    return gap;
  }

  // `at` is the start of the line the new item goes on; `like` the line (from 0) of the item it is written like, and
  // `step` how far on its number is from that one's.
  #itemGap(at, like, step = 0) {
    const gap = make("li", "note-gap item-gap"), tasks = !!MARKER.exec(this.#text.split("\n")[like] ?? "")?.[6];
    const offer = (words, label, boxed) => {
      const add = make("button", "", { type: "button", "aria-label": label });
      add.textContent = words;
      add.onclick = () => {
        const box = this.#open("", label, (value) => this.#addItem(at, value, like, step, boxed), () => box.remove(), "text");
        if (box) { gap.after(box); box.focus(); }
      };
      return add;
    };
    // among tasks, the new one need not be a task
    if (tasks) gap.append(offer("+ task", "Add a task here", true), offer("+ plain item", "Add an item here", false));
    else gap.append(offer("+ item", "Add an item here", false));
    return gap;
  }

  #addItem(at, value, like, step, boxed) {
    const view = this.#view, said = value.trim(), was = this.#text;
    if (!said) return true;
    if (!view) return this.#refuse("Not written: the document is not ready.");
    const mark = MARKER.exec(was.split("\n")[like] ?? "");
    if (!mark) return this.#refuse("Not written: the list is not written the way it looked.");
    const [, indent, bullet, number, stop, space, task] = mark;
    const lead = indent + (bullet ?? `${+number + step}${stop}`) + space + (boxed && task ? "[ ] " : "");
    const item = lead + said.replace(/\n/g, "\n" + " ".repeat(lead.length - (boxed && task ? 4 : 0)));
    const now = view.state.doc.toString(), here = at >= was.length ? now.length : placeIn(was, now, at);
    const same = firstLine(now.slice(here)) === firstLine(was.slice(at)) && lastWritten(now.slice(0, here)) === lastWritten(was.slice(0, at));
    if (!same || (here > 0 && here < now.length && now[here - 1] !== "\n")) {
      return this.#refuse("Not written: the document changed there. Copy what you wrote, press Escape and add it again.");
    }
    const before = here > 0 && now[here - 1] !== "\n" ? "\n" : "";      // the last line of a text with no line end
    change(view, { changes: { from: here, insert: before + item + "\n" } });
    return true;
  }

  #edit(chip, span) {
    const { said } = wordsOf(this.#text, span);
    const box = this.#open(said, "Edit the note", (value) => this.#save(span, value), () => box.replaceWith(chip));
    if (!box) return;
    chip.replaceWith(box);
    box.focus();
  }

  // A box for a note's words: Enter hands them to `done`, which says whether it is finished with it; Escape leaves. There
  // is one at a time: an untouched one gives way (`leave` takes it out), one with something typed stays, and this is null.
  #open(value, label, done, leave, kind = "note") {
    const old = this.#box;
    if (old?.isConnected) {
      if (old.value !== old.defaultValue) { old.focus(); return null; }
      old.leave();
    }
    const text = kind === "text";      // the document's own words run to several lines: Shift Enter for the next one
    const box = make(text || value.includes("\n") ? "textarea" : "input", text ? "note-box text-box" : "note-box",
      { "aria-label": label, placeholder: text ? "Write here, in markdown. Enter adds it, Shift Enter makes a new line." : "Note", autocomplete: "off" });
    box.defaultValue = value;
    if (box.tagName === "TEXTAREA") {
      box.rows = Math.max(text ? 2 : 1, value.split("\n").length);
      box.oninput = () => { box.rows = Math.max(2, box.value.split("\n").length); };
    }
    box.onclick = (e) => { e.preventDefault(); e.stopPropagation(); };
    box.onkeydown = (e) => {
      if (e.isComposing || (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey))) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Enter" && !done(box.value)) return;
      this.#box = null;
      this.#redraw();
    };
    box.leave = leave;
    return this.#box = box;
  }

  // The editor of the document on show, or null when nothing may be written to it.
  get #view() {
    const session = this.#documents.active;
    return session && !this.#documents.opening && !session.view.dom.inert && this.#article.dataset.path === session.path ? session.view : null;
  }

  #refuse(why) {
    this.#notice(why);
    return false;
  }

  // Writes `changes` if `note` then reads as a note from `from`.
  #write(view, changes, from, note) {
    const next = view.state.changes(changes).apply(view.state.doc).toString();
    if (note && !noteSpans(next).some((s) => !s.code && s.from === from && s.to === from + note.length)) {
      return this.#refuse(note.indexOf("-->") < note.length - 3 ? "A note cannot hold -->, which is where it ends." : "Not written: it would not be a note there.");
    }
    change(view, { changes });
    return true;
  }

  // `value` goes in at `at`, set off by blank lines: as a note, or as it was typed.
  #add(at, value, asNote) {
    const view = this.#view, said = asNote ? value.trim() : value.replace(/\s+$/, "").replace(/^\s*\n/, ""), was = this.#text;
    if (!said) return true;
    if (!view) return this.#refuse("Not written: the document is not ready.");
    // Others may have typed since the view was drawn: the place is followed, and must still be between the same lines.
    const now = view.state.doc.toString(), here = at === was.length ? now.length : placeIn(was, now, at);
    const same = firstLine(now.slice(here)) === firstLine(was.slice(at)) && lastWritten(now.slice(0, here)) === lastWritten(was.slice(0, at));
    if (!same || (at < was.length && here > 0 && now[here - 1] !== "\n")) {
      return this.#refuse("Not written: the document changed there. Copy what you wrote, press Escape and add it again.");
    }
    const head = now.slice(0, here), lead = !head || /(^|\n)[ \t]*\n$/.test(head) ? "" : head.endsWith("\n") ? "\n" : "\n\n";
    const written = asNote ? `<!-- ${said} -->` : said;
    return this.#write(view, { from: here, insert: lead + written + (here === now.length ? "\n" : "\n\n") }, here + lead.length, asNote ? written : "");
  }

  // Writes what the box holds into the note's place; emptied, the note goes.
  #save(span, value) {
    const view = this.#view, was = this.#text, old = was.slice(span.from, span.to), { depth, said } = wordsOf(was, span);
    const typed = value.trim();
    if (typed === said) return true;
    if (!view) return this.#refuse("Not written: the document is not ready.");
    const now = view.state.doc.toString(), here = placeIn(was, now, span.from), to = here + old.length;
    if (now.slice(here, to) !== old || !noteSpans(now).some((s) => !s.code && s.from === here && s.to === to)) {
      return this.#refuse("Not written: the note changed meanwhile. Copy your words, press Escape and edit it again.");
    }
    if (!typed) return this.#write(view, without(now, here, to), here, "");
    // the space or lines between the marks and the words stay as they were
    const inner = old.slice(4, -3), asItWas = inner.trim() && !depth;
    const [lead, trail] = asItWas ? [/^\s*/.exec(inner)[0], /\s*$/.exec(inner)[0]] : [" ", " "];
    const note = `<!--${lead}${typed.replace(/\n/g, "\n" + "> ".repeat(depth))}${trail}-->`;
    return this.#write(view, { from: here, to, insert: note }, here, note);
  }
}
