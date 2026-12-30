// Panes beside each other, moved about as VS Code's editor groups are. One pane is the page's own (`main`: a document, the
// Morning page or VS Code); each other is this same page in a frame with ?part=page, which shows a document and nothing
// else (next.js). Once there are two, each has a tab: dragged onto another pane it goes to the side of it that lights up, or
// in the middle trades places with it. A document dragged from the list goes to a side, or in the middle opens there. What
// the list opens goes to the pane used last.
//
// A frame that is moved in the document loads again, so no pane ever is: they lie over the stage side by side, each placed
// by where it is in the tree (split-tree.js). The layout is this browser's own.
import { insert, layout, move, panesOf, remove, resize, revive, sideAt, swap } from "./split-tree.js?v=sp1";

const KEPT = "vwn_splits", HOME = "home", TAB_PX = 30;
const ROOMY = "(min-width: 900px) and (pointer: fine)";      // no room for two, or no mouse to move them with
const LEAST = { w: 260, h: 150 };      // a pane's least size; a split that would leave less is refused
const MOVED_PX = 5, STEP = 0.03;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const percent = (share) => +(share * 100).toFixed(4) + "%";

export class Splits {
  #stage; #main; #home; #notice; #titleOf; #most; #onActive;
  #tree = { pane: HOME }; #panes = new Map(); #active = HOME; #count = 0;
  #over; #lit; #dividers = []; #dragged = null; #room = matchMedia(ROOMY);

  // `stage` holds `main`. `home` is main's side of things: { path(), open(path), covered() → "Code", "Morning" or null }.
  // `list` is where documents are dragged from, `most` how many panes there may be, and `onActive(path)` is told what the
  // pane in use shows. `events` are the comments' (comment-store.js), which the frames hear through this page.
  constructor({ stage, main, home, list, notice, titleOf, most, onActive, events, outer }) {
    this.#stage = stage; this.#main = main; this.#home = home; this.#notice = notice; this.#titleOf = titleOf; this.#most = most; this.#onActive = onActive;
    this.events = events; this.outer = outer;
    this.#panes.set(HOME, { body: main, tab: this.#tab(HOME) });
    this.#lit = make("div", { className: "split-lit" });
    this.#over = make("div", { className: "split-over", hidden: true }, this.#lit);
    stage.append(this.#over);
    main.addEventListener("pointerdown", () => this.#use(HOME), true);
    main.addEventListener("focusin", () => this.#use(HOME));
    new MutationObserver(() => this.#name(HOME)).observe(main, { attributeFilter: ["class"] });      // the Morning page or VS Code came or went
    this.#room.addEventListener("change", () => this.#lay());
    this.#fromList(list);
  }

  get split() { return this.#panes.size > 1 && this.#room.matches; }
  get pane() { return this.split ? this.#panes.get(this.#active)?.page ?? null : null; }      // what the frame in use offers (next.js), if it is one
  get roomy() { return this.#room.matches; }
  #of(win) { return [...this.#panes].find(([, pane]) => pane.frame?.contentWindow === win)?.[0]; }
  #pathOf(id) { return id === HOME ? this.#home.path() : this.#panes.get(id)?.path; }

  // ---- what the rest of the page asks for ----
  // A document in the pane used last.
  open(path) {
    if (this.#active === HOME || !this.split) return this.#home.open(path);
    return this.#show(this.#active, path);
  }

  // A document in a pane of its own at a side of another.
  beside(path, side = "right", target = this.#active) {
    if (!this.#room.matches) { this.#notice("There is only room for one document here."); return; }
    if (this.#panes.size >= this.#most) { this.#notice(`There can be ${this.#most} panes at most here. Close one first.`); return; }
    if (!this.#fits(target, side)) return;
    const id = this.#add(path);
    this.#tree = insert(this.#tree, target, side, id);
    this.#use(id);
    this.#lay();
  }

  // The layout that was kept, once the list of documents is there.
  start(has) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEPT)); } catch { /* none */ }
    let homes = 0;
    const tree = revive(kept, (leaf) => (leaf.home ? (homes++ ? null : HOME) : has(leaf.path) && this.#panes.size < this.#most ? this.#add(leaf.path) : null));
    if (tree && homes === 1) this.#tree = tree;
    else for (const id of [...this.#panes.keys()]) if (id !== HOME) this.#drop(id);
    this.#lay();
  }

  // Closes a pane once what is in it is stored. Closing the page's own takes the document of another in its place.
  async close(id = this.#active) {
    if (this.#panes.size < 2) return;
    if (id === HOME) {
      if (this.#home.covered()) { this.#home.uncover(); return; }
      id = panesOf(this.#tree).find((other) => other !== HOME);
      if (!await this.#take(id)) return;
      this.#tree = swap(this.#tree, HOME, id);
    } else if (!await this.#stored(id)) return;
    this.#tree = remove(this.#tree, id);
    this.#drop(id);
    this.#use(HOME);
    this.#lay();
  }

  // The page's own pane trades documents with the frame `win`, and places too, so nothing moves on the screen: comments, and
  // what the assistant points at, are the page's own pane's.
  async bring(win) {
    const id = this.#of(win), was = this.#home.path();
    if (!id || !await this.#take(id)) return false;
    this.#tree = swap(this.#tree, HOME, id);
    if (was) this.#show(id, was);
    else { this.#tree = remove(this.#tree, id); this.#drop(id); }
    this.#use(HOME);
    this.#lay();
    return true;
  }

  // ---- what a frame says of itself (next.js) ----
  here(win, page) {
    const pane = this.#panes.get(this.#of(win));
    if (!pane) return null;
    pane.page = page;
    win.addEventListener("focus", () => this.#use(this.#of(win)));
    win.addEventListener("pointerdown", () => this.#use(this.#of(win)), true);
    // a pane folded into the side of the window comes and goes by where the mouse is, which this page is not told over a frame
    win.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      const at = pane.frame.getBoundingClientRect();
      document.dispatchEvent(new PointerEvent("pointermove", { clientX: at.left + e.clientX, clientY: at.top + e.clientY, buttons: e.buttons, pointerType: e.pointerType, bubbles: true }));
    }, { passive: true });
    return pane.path;
  }
  opened(win, path) {
    const id = this.#of(win);
    if (!id) return;
    this.#panes.get(id).path = path;
    this.#name(id);
    if (id === this.#active) this.#onActive(path);
    this.#keep();
  }
  gone(win) {      // its document was deleted
    const id = this.#of(win);
    if (!id) return;
    this.#tree = remove(this.#tree, id);
    this.#use(HOME);
    this.#drop(id);
    this.#lay();
  }
  homeOpened() { this.#name(HOME); if (this.#active === HOME) this.#onActive(this.#home.path()); }

  // ---- the panes ----
  #add(path) {
    const id = "p" + ++this.#count;
    const frame = make("iframe", { className: "split-frame", title: this.#titleOf(path), src: `${location.pathname}?part=page&doc=${encodeURIComponent(path)}` });
    this.#panes.set(id, { path, frame, body: frame, tab: this.#tab(id) });
    this.#stage.insertBefore(frame, this.#over);
    this.#name(id);
    return id;
  }

  #drop(id) {
    const pane = this.#panes.get(id);
    this.#panes.delete(id);
    pane.tab.remove();
    pane.frame.remove();
  }

  #show(id, path) {
    const pane = this.#panes.get(id);
    if (pane.page) return pane.page.open(path);
    pane.path = path;      // it is still loading, and asks for this when it is there
    this.#name(id);
  }

  // Whether what is open in the frames and matches is stored.
  async stored(match) {
    for (const [id, { path, frame }] of this.#panes) if (frame && match(path) && !await this.#stored(id)) return false;
    return true;
  }

  async #stored(id) {
    const { page } = this.#panes.get(id);
    if (!page || await page.settle().catch(() => false)) return true;
    this.#notice(`“${this.#titleOf(this.#pathOf(id))}” is not saved yet, so its pane stays.`);
    return false;
  }

  // The page's own pane opens what the pane `id` has. False where either could not be stored or it did not open.
  async #take(id) {
    if (!await this.#stored(id)) return false;
    const path = this.#pathOf(id);
    await this.#home.open(path);
    return this.#home.path() === path;
  }

  #use(id) {
    if (!id || id === this.#active) return;
    this.#active = id;
    this.#mark();
    this.#onActive(this.#pathOf(id));
  }
  #mark() { for (const [id, { tab }] of this.#panes) tab.toggleAttribute("data-active", id === this.#active); }

  // ---- the tabs ----
  #tab(id) {
    const close = make("button", { type: "button", className: "split-close", textContent: "×", onclick: () => this.close(id) });
    const name = make("span", { className: "split-name" }), tab = make("div", { className: "split-tab", tabIndex: 0 }, make("span", { className: "split-handle" }, name, close));
    tab.setAttribute("role", "group");
    tab.addEventListener("pointerdown", (e) => { if (!e.button && !e.target.closest("button")) this.#grab(e, id, tab); });
    tab.addEventListener("focus", () => this.#use(id));
    tab.addEventListener("keydown", (e) => {      // Alt and an arrow: to that side of the pane beside it there, as a drag would
      const side = e.altKey && { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" }[e.key];
      if (!side || !this.split) return;
      e.preventDefault();
      const others = panesOf(this.#tree).filter((other) => other !== id), beside = this.#neighbour(id, side) ?? others[0];
      this.#put(id, beside, side);
      tab.focus();
    });
    this.#stage.append(tab);
    return tab;
  }

  #name(id) {
    const { tab, frame } = this.#panes.get(id), path = this.#pathOf(id);
    const name = (id === HOME && this.#home.covered()) || (path ? this.#titleOf(path) : "No document");
    tab.querySelector(".split-name").textContent = name;
    tab.title = `${path && !(id === HOME && this.#home.covered()) ? path : name}. Drag it to move this pane.`;
    tab.setAttribute("aria-label", `${name}. Alt and an arrow moves this pane.`);
    tab.querySelector("button").setAttribute("aria-label", `Close ${name}`);
    if (frame) frame.title = name;
  }

  #neighbour(id, side) {
    const { panes } = layout(this.#tree), me = panes.get(id), row = side === "left" || side === "right", back = side === "left" || side === "top";
    const [at, size, cross, wide] = row ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
    return [...panes].filter(([other, box]) => other !== id && box[cross] < me[cross] + me[wide] - 1e-6 && me[cross] < box[cross] + box[wide] - 1e-6
      && (back ? box[at] + box[size] <= me[at] + 1e-6 : box[at] >= me[at] + me[size] - 1e-6))
      .sort(([, a], [, b]) => (back ? b[at] - a[at] : a[at] - b[at]))[0]?.[0];
  }

  // ---- where they are ----
  #lay() {
    const split = this.split;
    if (!split) this.#active = HOME;
    this.#stage.classList.toggle("split", split);
    const { panes, dividers } = layout(this.#tree);
    for (const [id, { body, tab, frame }] of this.#panes) {
      const box = panes.get(id);
      tab.hidden = !split;
      if (frame) frame.hidden = !split;
      const place = (el, top, height) => Object.assign(el.style, split ? { left: percent(box.x), top, width: percent(box.w), height } : { left: "", top: "", width: "", height: "" });
      place(tab, percent(box.y), TAB_PX + "px");
      place(body, `calc(${percent(box.y)} + ${TAB_PX}px)`, `calc(${percent(box.h)} - ${TAB_PX}px)`);
      this.#name(id);
    }
    this.#mark();
    this.#divide(split ? dividers : []);
    this.#onActive(this.#pathOf(this.#active));
    this.#keep();
  }

  #keep() {
    if (this.#panes.size < 2) { localStorage.removeItem(KEPT); return; }
    const leaf = (tree) => (tree.pane === HOME ? { home: true } : tree.pane ? { path: this.#pathOf(tree.pane) } : { ...tree, kids: tree.kids.map(leaf) });
    localStorage.setItem(KEPT, JSON.stringify(leaf(this.#tree)));
  }

  #divide(wanted) {
    while (this.#dividers.length > wanted.length) this.#dividers.pop().remove();
    while (this.#dividers.length < wanted.length) this.#dividers.push(this.#divider());
    wanted.forEach((divider, i) => {
      const el = this.#dividers[i], row = divider.dir === "row";
      el.at = divider;
      el.dataset.dir = divider.dir;
      el.setAttribute("aria-orientation", row ? "vertical" : "horizontal");
      Object.assign(el.style, { left: percent(divider.x), top: percent(divider.y), width: row ? "" : percent(divider.w), height: row ? percent(divider.h) : "" });
    });
  }

  #divider() {
    const el = make("div", { className: "split-divider", tabIndex: 0, title: "Drag to size the panes. Double-click to make them equal." });
    el.setAttribute("role", "separator"); el.setAttribute("aria-label", "Size of the panes");
    const by = (share) => {
      const { path, at, dir, span } = el.at, room = (dir === "row" ? this.#stage.clientWidth : this.#stage.clientHeight) * span;
      this.#tree = resize(this.#tree, path, at, share, (dir === "row" ? LEAST.w : LEAST.h) / room);
      this.#lay();
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const { path, at, dir, span } = el.at, was = this.#tree, row = dir === "row", from = row ? e.clientX : e.clientY;
      const room = (row ? this.#stage.clientWidth : this.#stage.clientHeight) * span;
      const go = (m) => { this.#tree = resize(was, path, at, ((row ? m.clientX : m.clientY) - from) / room, (row ? LEAST.w : LEAST.h) / room); this.#lay(); };
      el.addEventListener("pointermove", go);
      el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", go), { once: true });
    });
    el.addEventListener("dblclick", () => by(null));
    el.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -STEP, ArrowUp: -STEP, ArrowRight: STEP, ArrowDown: STEP }[e.key];
      if (!step) return;
      e.preventDefault();
      by(step);
    });
    this.#stage.append(el);
    return el;
  }

  // ---- dragging ----
  // The pane under the pointer and the side of it: { id, side }, or null off the stage.
  #under(x, y) {
    const stage = this.#stage.getBoundingClientRect(), px = (x - stage.left) / stage.width, py = (y - stage.top) / stage.height;
    for (const [id, box] of layout(this.#tree).panes) {
      if (px < box.x || px > box.x + box.w || py < box.y || py > box.y + box.h) continue;
      return { id, side: sideAt((px - box.x) * stage.width, (py - box.y) * stage.height, box.w * stage.width, box.h * stage.height) };
    }
    return null;
  }

  #light(at) {
    this.#lit.hidden = !at;
    if (!at) return;
    const box = layout(this.#tree).panes.get(at.id), half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5], middle: [0, 0, 1, 1] }[at.side];
    this.#lit.dataset.side = at.side;
    Object.assign(this.#lit.style, { left: percent(box.x + half[0] * box.w), top: percent(box.y + half[1] * box.h), width: percent(half[2] * box.w), height: percent(half[3] * box.h) });
  }

  #fits(id, side, tree = this.#tree) {
    const box = layout(tree).panes.get(id), across = side === "left" || side === "right";
    const ok = across ? box.w * this.#stage.clientWidth / 2 >= LEAST.w : box.h * this.#stage.clientHeight / 2 >= LEAST.h;
    if (!ok) this.#notice("There is no room to split that pane. Make it larger, or drop it in the middle.");
    return ok;
  }

  #put(id, target, side) {
    if (id === target) return;
    if (side === "middle") this.#tree = swap(this.#tree, id, target);
    else {
      if (!this.#fits(target, side, remove(this.#tree, id))) return;
      this.#tree = move(this.#tree, id, target, side);
    }
    this.#lay();
  }

  #grab(down, id, tab) {
    tab.setPointerCapture(down.pointerId);      // so that the frames under it do not take the pointer
    let at = null, moving = false;
    const go = (e) => {
      if (!moving && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < MOVED_PX) return;
      moving = true;
      this.#over.hidden = false;
      tab.classList.add("moving");
      at = this.#under(e.clientX, e.clientY);
      if (at?.id === id) at = null;
      this.#light(at);
    };
    const over = (put) => {
      tab.removeEventListener("pointermove", go); tab.removeEventListener("pointerup", drop); tab.removeEventListener("pointercancel", leave);
      document.removeEventListener("keydown", key, true);
      this.#over.hidden = true;
      tab.classList.remove("moving");
      if (put && moving && at) this.#put(id, at.id, at.side);
    };
    const drop = () => over(true), leave = () => over(false);
    const key = (e) => { if (e.key === "Escape" && moving) { e.preventDefault(); e.stopPropagation(); over(false); } };
    tab.addEventListener("pointermove", go); tab.addEventListener("pointerup", drop); tab.addEventListener("pointercancel", leave);
    document.addEventListener("keydown", key, true);
    this.#use(id);
  }

  // A document dragged out of the list. The browser ends a drag whose page changes as it starts, so the cover waits a moment.
  #fromList(list) {
    list.addEventListener("dragstart", (e) => {
      const value = e.target.closest?.("ui-tree-item")?.getAttribute("value");
      this.#dragged = value?.startsWith("f:") && this.#room.matches ? value.slice(2) : null;
      if (this.#dragged) setTimeout(() => { if (this.#dragged) { this.#light(null); this.#over.hidden = false; } });
    });
    const over = () => { this.#dragged = null; this.#over.hidden = true; };
    document.addEventListener("dragend", over);
    this.#over.addEventListener("dragover", (e) => {
      if (!this.#dragged) return;
      e.preventDefault();
      this.#light(this.#under(e.clientX, e.clientY));
    });
    this.#over.addEventListener("dragleave", () => this.#light(null));
    this.#over.addEventListener("drop", (e) => {
      const path = this.#dragged, at = this.#under(e.clientX, e.clientY);
      if (!path || !at) return;
      e.preventDefault();
      over();
      if (at.side !== "middle") { this.beside(path, at.side, at.id); return; }
      this.#use(at.id);
      this.open(path);
    });
  }
}
