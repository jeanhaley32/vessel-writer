// A book read as an open book: two pages beside each other, turned and never scrolled. All of its documents are drawn into one
// flow of columns, each as high and as wide as a page, with every document beginning a new one. Each of the two leaves has the
// whole flow and shows one column of it, so either can be held while the other is moved: they follow each other and turn
// together until one is moved by itself. A pane with no room for two shows one. It covers the document it was opened from,
// and leaves on the one its left page is of. Nothing is changed from here.
import { codeBlock, codeLanguage } from "../code.js?v=cf1F";
import { drawMarks } from "../bujo.js?v=cf1";
import { drawLinks } from "../doclinks.js?v=cf1";
import { api } from "./api.js?v=n2";
import { pageTitle } from "./book-store.js?v=n1";
import { drawFigures } from "./figures.js?v=n4F";
import { isFigure } from "./figure-store.js?v=n1K";

const KEPT = "vwn_spread";      // where each book was left: { folder: { left, right } }, each a { path, part }, `right` only where it is by itself
const TWO_PX = 700, WIDEST = 620;      // the room two pages need, and the widest a page is
const ROOMY_PX = 1000, side = (room) => (room < ROOMY_PX ? 40 : 56), gutter = (room) => (room < ROOMY_PX ? 56 : 88);      // beside the two, and between them
const GAP = 40;      // between the columns of a flow, never on show
const AT_ONCE = 4, WHEEL_MS = 450, SETTLE_MS = 80;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

// One page of the two: a window on the flow, one column wide, with its contents and its own way on and back.
class Leaf {
  at = 0;      // the page on show, from 0
  held = null;      // { path, part }: what is being read there, kept through a new layout
  chapters = [];      // { page, el }, the same for both leaves

  constructor(name, { onMove, onWheel, onSettle }) {
    this.flow = make("div", { className: "spread-flow" });
    this.paper = make("div", { className: "spread-paper" }, this.flow);
    this.number = make("span", { className: "spread-number" });
    this.contents = make("select", { ariaLabel: `Document on the ${name} page`, title: "Go to another document on this page. The other page stays",
      onchange: () => onMove(this, { path: this.contents.value, part: 0 }) });
    const step = (by, sign, says) => make("button", { type: "button", className: "tool", textContent: sign, ariaLabel: `${says}, the ${name} page only`, title: "This page only", onclick: () => onMove(this, by) });
    this.back = step(-1, "‹", "Back"); this.on = step(1, "›", "On");
    this.el = make("div", { className: "spread-leaf" }, this.paper, make("div", { className: "spread-foot" }, this.back, this.contents, this.number, this.on));
    this.paper.addEventListener("wheel", (e) => onWheel(e, this), { passive: false });
    // the browser scrolls a flow to show what is found or focused in it; that is a page to turn to
    this.paper.addEventListener("scroll", () => {
      const by = Math.round(this.paper.scrollLeft / this.step);
      this.paper.scrollLeft = 0;
      if (by) onMove(this, by);
    });
    // figures and pictures take their room as they arrive
    new MutationObserver(onSettle).observe(this.flow, { childList: true, subtree: true });
    this.flow.addEventListener("load", onSettle, true);
  }

  // Lays the flow out in pages of that size, and says how many there are.
  lay(wide, high) {
    this.step = wide + GAP;
    this.paper.style.width = wide + "px";
    Object.assign(this.flow.style, { columnWidth: wide + "px", columnGap: GAP + "px", height: high + "px" });
    this.flow.style.setProperty("--page-h", high + "px");
    const from = this.flow.getBoundingClientRect().left, on = (box) => Math.round((box.left - from) / this.step);
    for (const chapter of this.chapters) {
      const boxes = [...chapter.el.getClientRects()];
      chapter.first = on(boxes[0]);
      chapter.pages = on(boxes.at(-1)) - chapter.first + 1;
    }
    const last = this.chapters.at(-1);
    this.pages = last.first + last.pages;
  }

  // The page that `held` is on.
  pageOf({ path, part }) {
    const chapter = this.chapters.find((c) => c.page.path === path) ?? this.chapters[0];
    return chapter.first + Math.floor(part * chapter.pages + 1e-6);
  }

  // Shows a page; one past the last is a blank one.
  show(at, keep = false) {
    this.at = at;
    this.flow.style.transform = `translateX(${-at * this.step}px)`;
    const blank = at >= this.pages, chapter = this.chapters.findLast((c) => c.first <= at);
    if (!keep) this.held = { path: chapter.page.path, part: (at - chapter.first) / chapter.pages };
    this.el.classList.toggle("blank", blank);
    this.contents.value = blank ? "" : chapter.page.path;
    this.number.textContent = blank ? "" : at + 1;
    this.back.disabled = at <= 0; this.on.disabled = at >= this.pages - 1;
    // what is on other pages is not reached by Tab, nor read out
    for (const c of this.chapters) c.el.inert = c.first > at || c.first + c.pages <= at;
  }
}

export class Spread {
  #store; #main; #documents; #embeds; #notice; #onLeave;
  #root = null; #left; #right; #count; #before; #after; #together;
  #folder = null; #asked = 0;
  #two = true;      // both leaves are on show
  #apart = false;      // the right leaf is by itself, not on the page after the left one's
  #used;      // the leaf used last, which the keys turn while they are apart
  #timer = null; #turned = 0;

  // `store` is book-store.js's and `main` where a document shows. `onLeave()` is told when the document is back.
  constructor(store, main, { documents, embeds, notice, onLeave }) {
    this.#store = store; this.#main = main; this.#documents = documents; this.#embeds = embeds; this.#notice = notice; this.#onLeave = onLeave;
    new ResizeObserver(() => { if (this.shown) this.#soon(); }).observe(main);
    new MutationObserver(() => { if (this.shown) this.#soon(); }).observe(document.documentElement, { attributes: true });      // typeface and text size
  }

  get shown() { return !!this.#folder; }

  // The book where it was left; with a `path`, at that document unless it was left in it.
  async open(folder, path = null) {
    const asked = ++this.#asked, book = this.#store.get(folder), pages = this.#store.pages(folder).filter((d) => !isFigure(d.path));
    if (!book || !pages.length) { this.#notice("There is nothing to read in that book."); return; }
    this.#notice(`Opening ${book.title}…`);
    const texts = [], waiting = pages.map((page, i) => async () => {
      try { texts[i] = { page, text: (await api("GET", "api/doc?path=" + encodeURIComponent(page.path))).content }; } catch { /* left out, and said below */ }
    });
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (waiting.length && asked === this.#asked) await waiting.shift()(); }));
    if (asked !== this.#asked) return;
    const read = texts.filter((t) => t?.text.trim()), failed = pages.length - texts.filter(Boolean).length;
    if (!read.length) { this.#notice(failed ? "The book could not be read." : "There is nothing written in that book yet."); return; }
    if (failed) this.#notice(`${failed} of its ${pages.length} documents could not be read, and are left out.`);
    else this.#notice("The arrow keys turn the pages, Escape closes the book.", null, null, 2500);
    this.#build();
    this.#folder = folder;
    this.#root.querySelector(".spread-title").textContent = book.title;
    const left = kept()[folder];
    this.#left.held = left?.left && (!path || left.left.path === path) ? left.left : { path: path ?? read[0].page.path, part: 0 };
    this.#right.held = left?.right ?? null;
    this.#apart = !!this.#right.held;
    this.#used = this.#left;
    for (const leaf of [this.#left, this.#right]) this.#fill(leaf, read);
    this.#cover(true);
    this.#lay();
    this.#root.focus({ preventScroll: true });
  }

  // Back to a document: the one the left page is of, or with `follow` false the one that is there.
  close({ follow = true } = {}) {
    this.#asked++;
    if (!this.shown) return;
    const { path } = this.#left.held;
    this.#folder = null;
    this.#cover(false);
    for (const leaf of [this.#left, this.#right]) { leaf.flow.replaceChildren(); leaf.chapters = []; }
    if (follow && path !== (this.#documents.path ?? this.#documents.opening)) this.#documents.open(path);
    if (follow) this.#onLeave();
  }

  #fill(leaf, read) {
    leaf.contents.replaceChildren(...read.map(({ page }) => make("option", { value: page.path, textContent: pageTitle(page) })));
    leaf.chapters = read.map(({ page, text }) => {
      const el = make("article", { className: "rendered spread-chapter" }), code = codeLanguage(page.path, text);
      if (code) el.append(make("h1", { textContent: pageTitle(page) }), codeBlock(text, code));
      else el.append(...this.#embeds.prepare(window.vesselMarkdown.sanitize(window.marked.parse(text, { gfm: true }))));
      return { page, el, code };
    });
    leaf.flow.replaceChildren(...leaf.chapters.map((c) => c.el));
    for (const { el, page, code } of leaf.chapters) {
      if (code) continue;
      drawMarks(el, page.path);
      drawLinks(el);
      this.#embeds.draw(el);
      drawFigures(el, { save: null });
    }
  }

  #build() {
    if (this.#root) return;
    const hooks = { onMove: (leaf, to) => this.#alone(leaf, to), onWheel: (e, leaf) => this.#wheel(e, leaf), onSettle: () => { if (this.shown) this.#soon(); } };
    this.#left = new Leaf("left", hooks); this.#right = new Leaf("right", hooks);
    const edge = (by, className, says, sign) => make("button", { type: "button", className: "spread-turn " + className, ariaLabel: says, title: says, textContent: sign, onclick: () => this.turn(by) });
    this.#before = edge(-1, "before", "Turn back", "‹"); this.#after = edge(1, "after", "Turn the page", "›");
    this.#count = make("span", { className: "spread-count" });
    this.#count.setAttribute("role", "status");
    const bar = (label, run) => make("button", { type: "button", className: "tool boxed", textContent: label, onclick: run });
    this.#together = bar("Back in order", () => { this.#apart = false; this.#show(); this.#root.focus({ preventScroll: true }); });
    this.#together.title = "The right page follows the left one again";
    this.#root = make("section", { className: "spread", tabIndex: -1, hidden: true },
      make("div", { className: "spread-bar" }, make("strong", { className: "spread-title" }), this.#count, this.#together, bar("Close", () => this.close())),
      make("div", { className: "spread-book" }, this.#before, this.#left.el, this.#right.el, this.#after));
    this.#root.setAttribute("aria-label", "The book, open");
    this.#root.addEventListener("keydown", (e) => this.#key(e));
    for (const leaf of [this.#left, this.#right]) for (const type of ["pointerdown", "focusin"]) leaf.el.addEventListener(type, () => { this.#used = leaf; });
    this.#main.append(this.#root);
  }

  #key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches("select, input, textarea")) return;
    if (e.key === " " && e.target.matches("button, [role=button]")) return;
    const go = { ArrowRight: () => this.turn(1), PageDown: () => this.turn(1), ArrowLeft: () => this.turn(-1), PageUp: () => this.turn(-1),
      " ": () => this.turn(e.shiftKey ? -1 : 1), Home: () => this.turn(-Infinity), End: () => this.turn(Infinity), Escape: () => this.close() }[e.key];
    if (!go) return;
    e.preventDefault(); e.stopPropagation();
    go();
  }

  #wheel(e, leaf) {
    const by = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (Math.abs(by) < 8 || Date.now() - this.#turned < WHEEL_MS) return;
    this.#turned = Date.now();
    this.#used = leaf;
    this.turn(Math.sign(by));
  }

  // ---- turning ----
  // On or back by what is on show: both pages, or while they are apart the one used last.
  turn(by) {
    const leaf = this.#two && this.#apart ? this.#used : this.#left, step = this.#two && !this.#apart ? 2 : 1, last = leaf.pages - 1;
    const at = Math.min(Math.max(0, leaf.at + by * step), last);
    leaf.show(at - (at % step));
    this.#show();
  }

  // One leaf by itself, on or back by pages or to a place, with the other held where it is.
  #alone(leaf, to) {
    if (this.#two && !this.#apart) {
      this.#apart = true;
      if (this.#right.at >= this.#right.pages) this.#right.show(this.#right.pages - 1);      // it was the blank one at the end
    }
    this.#used = leaf;
    leaf.show(typeof to === "number" ? Math.min(Math.max(0, leaf.at + to), leaf.pages - 1) : leaf.pageOf(to));
    this.#show();
  }

  // What follows from where the leaves are.
  #show() {
    const left = this.#left, right = this.#right, { pages } = left, apart = this.#two && this.#apart;
    if (this.#two && !apart) { if (left.at % 2) left.show(left.at - 1); right.show(left.at + 1); }
    const all = kept();
    all[this.#folder] = { left: left.held, ...(this.#apart && { right: right.held }) };
    localStorage.setItem(KEPT, JSON.stringify(all));
    this.#together.hidden = !apart;
    this.#count.textContent = `${this.#two && right.at < pages ? `Pages ${left.at + 1} and ${right.at + 1}` : `Page ${left.at + 1}`} of ${pages}`;
    this.#before.disabled = apart ? left.at <= 0 && right.at <= 0 : left.at <= 0;
    this.#after.disabled = apart ? left.at >= pages - 1 && right.at >= pages - 1 : left.at + (this.#two ? 2 : 1) >= pages;
  }

  // ---- the layout ----
  #soon() { clearTimeout(this.#timer); this.#timer = setTimeout(() => { if (this.shown) this.#lay(); }, SETTLE_MS); }

  // Everything where it was being read, wherever that now is.
  #lay() {
    const room = this.#before.parentElement.clientWidth, high = this.#left.paper.clientHeight;
    if (!room || !high) return;      // not on show
    this.#two = room >= TWO_PX;
    this.#root.classList.toggle("two", this.#two);
    this.#right.el.hidden = !this.#two;
    const wide = Math.floor(Math.min(WIDEST, this.#two ? (room - 2 * side(room) - gutter(room)) / 2 : room - 2 * side(room)));
    this.#before.parentElement.style.gap = gutter(room) + "px";
    for (const leaf of this.#two ? [this.#left, this.#right] : [this.#left]) leaf.lay(wide, high);
    this.#left.show(this.#left.pageOf(this.#left.held), true);
    if (this.#two && this.#apart) this.#right.show(this.#right.pageOf(this.#right.held), true);
    this.#show();
  }

  #cover(on) {
    this.#root.hidden = !on;
    this.#main.classList.toggle("spread-on", on);
    for (const child of this.#main.children) if (child !== this.#root && !child.matches(".mo, .tour")) child.inert = on;
  }
}

function kept() { try { return JSON.parse(localStorage.getItem(KEPT)) || {}; } catch { return {}; } }
