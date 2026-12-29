// The figures pane: every figure as a card with its picture, drawn when it is scrolled into view, a search once there
// are many, a new one, and putting one into the open document. Names are only ever text.
import { Picture } from "./figure-draw.js?v=n2E";
import { figureLabel } from "./figure-store.js?v=n1F";

const SEARCH_ABOVE = 8, THUMB_PX = 160;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

export class FigureGallery {
  #root; #store; #actions; #open;
  #cards = new Map();      // path → { el, picture, seen, at }
  #watch = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { this.#watch.unobserve(e.target); this.#seen(e.target.dataset.path); }
  });

  // `onOpen(path)` opens the figure a card is of.
  constructor(root, store, actions, { onOpen }) {
    this.#root = root; this.#store = store; this.#actions = actions; this.#open = onOpen;
    root.querySelector('[data-do="new"]').onclick = () => actions.create();
    root.querySelector(".f-search").addEventListener("input", () => this.#filter());
    store.addEventListener("changed", () => this.#draw());
    this.#draw();
  }

  focus() {
    const search = this.#root.querySelector(".f-search");
    (search.hidden ? this.#root.querySelector('[data-do="new"]') : search).focus();
  }

  #draw() {
    const paths = this.#store.paths(), list = this.#root.querySelector(".f-cards");
    for (const [path, card] of this.#cards) {
      if (this.#store.at(path) !== undefined) continue;
      this.#watch.unobserve(card.el);
      card.el.remove();
      this.#cards.delete(path);
    }
    paths.forEach((path, n) => {
      let card = this.#cards.get(path);
      if (!card) this.#cards.set(path, card = this.#card(path));
      if (list.children[n] !== card.el) list.insertBefore(card.el, list.children[n] ?? null);      // one in place is not moved: the focus stays
      if (card.seen && card.at !== this.#store.at(path)) this.#picture(path);
    });
    this.#root.querySelector(".f-count").textContent = paths.length ? `${paths.length} ${paths.length === 1 ? "figure" : "figures"}` : "";
    this.#root.querySelector(".f-search").hidden = paths.length <= SEARCH_ABOVE;
    this.#filter();
  }

  #card(path) {
    const thumb = make("div", { className: "f-thumb" }), note = make("span", { className: "f-note" });
    const open = make("div", { className: "f-open", tabIndex: 0, role: "button", title: path, onclick: () => this.#open(path) },
      thumb, make("span", { className: "f-name", textContent: figureLabel(path) }), note);
    open.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.#open(path); } };
    const insert = make("button", { type: "button", className: "tool boxed", textContent: "Insert into document" });
    insert.onmousedown = (e) => e.preventDefault();      // the caret stays where it is
    insert.onclick = () => this.#actions.insert(path);
    const el = make("li", { className: "f-card" }, open, insert);
    el.dataset.path = path;
    const picture = new Picture(thumb, {
      onDrawn: (figure) => {      // small enough to see whole
        note.textContent = "";
        const svg = figure.querySelector(".typst-figure-view")?.shadowRoot?.querySelector("svg");
        if (svg) Object.assign(svg.style, { maxHeight: THUMB_PX + "px", width: "auto" });
      },
      onFailed: () => { note.textContent = "Not drawn: open it to see why."; },
    });
    this.#watch.observe(el);
    return { el, picture, seen: false, at: null };
  }

  #seen(path) {
    const card = this.#cards.get(path);
    if (!card) return;
    card.seen = true;
    this.#picture(path);
  }

  #picture(path) {
    const card = this.#cards.get(path), at = card.at = this.#store.at(path);
    this.#store.source(path).then((source) => { if (card.at === at) card.picture.draw(source); }, () => { card.at = null; });
  }

  #filter() {
    const search = this.#root.querySelector(".f-search"), words = search.hidden ? "" : search.value.trim().toLowerCase();
    let shown = 0;
    for (const [path, { el }] of this.#cards) {
      el.hidden = !path.toLowerCase().includes(words);
      if (!el.hidden) shown++;
    }
    const none = this.#root.querySelector(".f-none");
    none.hidden = shown > 0 || !this.#store.loaded;
    none.textContent = this.#cards.size ? "No figure by that name." : "No figures yet.";
  }
}
