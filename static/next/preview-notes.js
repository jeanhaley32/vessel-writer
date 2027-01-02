// Writing from the rendered view. Between any two blocks a line offers to add text or a note there; and while the Notes
// switch is on, each note is drawn where it is in the text and edited in place. Every change is an edit of the editor's
// own, made only where the text still reads as it did when the view was drawn.
import { change, noteSpans } from "./notes.js?v=n2";
import { placeIn } from "./rebase.js?v=n2";

const LEFT_PX = 96;      // how far into the text the place to add from is offered: about an inch
const QUOTE = /^[ \t]*(?:>[ \t]*)+/;
// How each kind of thing that can be added is written, from the words typed for it.
const each = (lead) => (text) => (text ? text.split("\n").map((line) => lead + line).join("\n") : "");
const WRITTEN = {
  text: (text) => text,
  h2: (text) => (text ? "## " + text.replace(/\n/g, " ") : ""), h3: (text) => (text ? "### " + text.replace(/\n/g, " ") : ""),
  bullet: each("- "), numbered: (text) => (text ? text.split("\n").map((line, n) => `${n + 1}. ${line}`).join("\n") : ""), task: each("- [ ] "),
  quote: each("> "), code: (text) => (text ? "```\n" + text + "\n```" : ""),
};
const LABEL = { text: "Add a paragraph here", h2: "Add a heading here", h3: "Add a smaller heading here", bullet: "Add bullets here, one a line",
  numbered: "Add numbered items here, one a line", task: "Add tasks here, one a line", quote: "Add a quote here", code: "Add a code block here",
  note: "Add a note here", like: "Add an item here", "like-task": "Add a task here" };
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
  #article; #documents; #notice; #redraw; #pick;
  #text = "";        // the text the view was drawn from
  #box = null;       // the box being typed in

  // `article` is the rendered view; `redraw()` draws it again from the document as it now is. `pick` has a function for
  // each thing in the menu that is chosen from a list (a figure, an action), which resolves with its markdown, or null.
  constructor(article, { documents, notice, redraw, pick }) {
    this.#article = article; this.#documents = documents; this.#notice = notice; this.#redraw = redraw; this.#pick = pick;
    article.addEventListener("pointermove", (e) => {
      const text = article.querySelector(":scope > [data-from]");
      article.classList.toggle("at-left", !!text && e.clientX < text.getBoundingClientRect().left + LEFT_PX);
      // under everything there is, or in a document with nothing in it, anywhere will do: there is no text to be in the way of
      const last = [...article.children].findLast((el) => !el.matches(".note-gap"));
      article.classList.toggle("at-end", !last || e.clientY > last.getBoundingClientRect().bottom);
    }, { passive: true });
    article.addEventListener("pointerleave", () => article.classList.remove("at-left", "at-end"));
    article.addEventListener("click", (e) => this.#tapped(e));
  }

  // A finger cannot point without pressing, so there the place to add on show is the one under what was tapped last
  // (notes.css): under a list's item or a block, or above the first block for a tap over it.
  #tapped(e) {
    if (e.target.closest(".note-gap, .note-box")) return;
    const article = this.#article, upTo = (all) => all.findLast((el) => el.getBoundingClientRect().top <= e.clientY);
    const block = upTo([...article.querySelectorAll(":scope > [data-from]")]);
    const item = block && upTo([...block.querySelectorAll(":scope > li[data-line]")]);
    let gap = item?.nextElementSibling ?? (block ? block.nextElementSibling : article.querySelector(":scope > .note-gap"));
    while (gap && !gap.matches(".note-gap")) gap = gap.nextElementSibling;      // notes may be drawn between
    article.querySelector(".note-gap.tapped")?.classList.remove("tapped");
    gap?.classList.add("tapped");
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
    // inside a list: a line between its items that adds one written as its neighbours are. After the last there is only the
    // line under the list, which offers such an item too: `tails` has where each list would take it.
    const tails = blocks.map((list) => {
      const items = [...list.children].filter((li) => li.dataset.line);
      items.forEach((li, n) => { if (n) list.insertBefore(this.#itemGap(starts[li.dataset.line - 1], li.dataset.line - 1), li); });
      return items.length ? { at: starts[list.dataset.to] ?? text.length, like: items.at(-1).dataset.line - 1, step: 1 } : undefined;
    });
    blocks.forEach((block, n) => article.insertBefore(this.#gap(starts[block.dataset.from - 1], tails[n - 1]), block));
    article.append(this.#gap(text.length, tails.at(-1)));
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

  // Where something can be added: one button, which asks what it is to be (the menu is next.html's #add-menu) and then
  // opens a box for it. `at` is where it would be written. For a list's item `like` is the line (from 0) of the item a new
  // one is written like, and `step` how far on its number is from that one's; `tail` is these three under a list.
  #gap(at, tail) { return this.#adder(make("div", "note-gap"), { at, tail }); }
  #itemGap(at, like) { return this.#adder(make("li", "note-gap item-gap"), { at, like, step: 0 }); }

  #adder(gap, place) {
    const add = make("button", "", { type: "button", "aria-label": "Add here", "aria-haspopup": "menu" });
    add.textContent = "+ Add";
    add.onclick = () => {
      const menu = document.querySelector("#add-menu"), inList = place.like !== undefined, list = inList ? place : place.tail;
      const tasks = !!list && !!MARKER.exec(this.#text.split("\n")[list.like] ?? "")?.[6];
      for (const item of menu.querySelectorAll("[data-for]")) {
        item.hidden = item.dataset.for === "list" ? !list : item.dataset.for === "tasks" ? !tasks : inList;
      }
      menu.onPicked = (kind) => {
        if (!this.#pick[kind]) { this.#begin(gap, kind.startsWith("like") ? list : place, kind); return; }
        // a dialog, which the menu would take the focus from until it has closed
        const was = this.#text;
        menu.addEventListener("openchangecomplete", () => this.#addPicked(kind, place.at, was), { once: true });
      };
      menu.api.open({ anchor: add });
    };
    gap.append(add);
    return gap;
  }

  // What was picked from the menu: a box for its words, or for a divider nothing more to ask.
  #begin(gap, place, kind) {
    if (kind === "divider") { this.#add(place.at, "---", false); this.#redraw(); return; }
    const inList = kind === "like" || kind === "like-task";
    let note = kind === "note";      // Ctrl / in the box makes what is being typed a note, and back, as it does in the editor
    const done = (value) => {
      if (inList) return this.#addItem(place.at, note && value.trim() ? `<!-- ${value.trim()} -->` : value, place.like, place.step, kind === "like-task" && !note);
      return this.#add(place.at, note ? value : WRITTEN[kind](value.replace(/\s+$/, "").replace(/^\s*\n/, "")), note);
    };
    const box = this.#open("", LABEL[kind], done, () => box.remove(), note ? "note" : "text");
    if (!box) return;
    const say = () => { box.classList.toggle("as-note", note); box.title = note ? "This will be a note. Ctrl / to make it text again." : "Ctrl / makes this a note."; };
    box.addEventListener("keydown", (e) => {
      if (e.key !== "/" || !(e.ctrlKey || e.metaKey) || kind === "note") return;
      e.preventDefault(); e.stopPropagation();
      note = !note;
      say();
    });
    say();
    gap.after(box);
    box.focus();
  }

  // `was`: the text `at` is a place in, for the view may be drawn again while it is chosen.
  async #addPicked(kind, at, was) {
    const path = this.#article.dataset.path, block = await this.#pick[kind]();
    if (!block || this.#article.dataset.path !== path) return;
    if (this.#add(at, block, false, was)) this.#redraw();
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
  #add(at, value, asNote, was = this.#text) {
    const view = this.#view, said = asNote ? value.trim() : value.replace(/\s+$/, "").replace(/^\s*\n/, "");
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
