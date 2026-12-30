// Panes beside each other and tabs in them, as VS Code has its editor groups. One pane is the page's own (`main`: a document,
// the Morning page or VS Code); each other is this same page in a frame with ?part=page, which shows a document and nothing
// else (next.js). A pane has a row of tabs (tab-list.js) and one document in it at a time. A tab is dragged along its row, into
// another pane's row or its middle, which takes it, or to a side of a pane, where it gets a pane of its own. A document
// dragged from the list goes the same ways, and what the list opens goes to the pane used last. With one tab there is no row.
//
// A frame that is moved in the document loads again, so no pane ever is: they lie over the stage side by side, each placed
// by where it is in the tree (split-tree.js). The layout is this browser's own.
import { insert, layout, move, panesOf, remove, resize, revive, sideAt, swap } from "./split-tree.js?v=sp1";
import { coverKey, keyOf, TabList } from "./tab-list.js?v=tl1";

const KEPT = "vwn_splits", HOME = "home", TAB_PX = 30;
const ROOMY = "(min-width: 900px) and (pointer: fine)";      // no room for two, or no mouse to move them with
const LEAST = { w: 260, h: 150 };      // a pane's least size; a split that would leave less is refused
const TWICE_MS = 450, MOVED_PX = 5, STEP = 0.03;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const percent = (share) => +(share * 100).toFixed(4) + "%";

export class Splits {
  #stage; #main; #home; #notice; #titleOf; #most; #onActive;
  #tree = { pane: HOME }; #panes = new Map(); #active = HOME; #count = 0;
  #over; #lit; #dividers = []; #dragged = null; #pressed = null; #quiet = false; #toasts = 0; #said = ""; #room = matchMedia(ROOMY);

  // `stage` holds `main`. `home` is main's side of things: { path(), open(path), back(path) opens one where it was left,
  // covered() → "Code", "Morning" or null, cover(name) and uncover() }.
  // `list` is where documents are dragged from, `most` how many panes there may be, and `onActive(path)` is told what the
  // pane in use shows. `events` are the comments' (comment-store.js), which the frames hear through this page.
  constructor({ stage, main, home, list, notice, titleOf, most, onActive, events, outer }) {
    this.#stage = stage; this.#main = main; this.#home = home; this.#notice = (text) => { this.#toasts++; this.#said = text; notice(text); }; this.#titleOf = titleOf; this.#most = most; this.#onActive = onActive;
    this.events = events; this.outer = outer;
    this.#panes.set(HOME, { body: main, row: this.#row(HOME), tabs: new TabList() });
    this.#lit = make("div", { className: "split-lit" });
    this.#over = make("div", { className: "split-over", hidden: true }, this.#lit);
    stage.append(this.#over);
    main.addEventListener("pointerdown", () => this.#use(HOME), true);
    main.addEventListener("focusin", () => this.#use(HOME));
    new MutationObserver(() => this.homeOpened()).observe(main, { attributeFilter: ["class"] });      // the Morning page or VS Code came or went
    this.#room.addEventListener("change", () => this.#lay());
    this.#fromList(list);
    events.addEventListener("stream", ({ detail }) => {
      if (detail.type !== "moved") return;
      for (const { tabs } of this.#panes.values()) tabs.moved(detail.old, detail.path);
      for (const id of this.#panes.keys()) this.#draw(id);
      this.#keep();
    });
  }

  get split() { return this.#panes.size > 1 && this.#room.matches; }
  get #tabbed() { return this.split || (this.#room.matches && this.#panes.get(HOME).tabs.list.length > 1); }
  get pane() { return this.split ? this.#panes.get(this.#active)?.page ?? null : null; }      // what the frame in use offers (next.js), if it is one
  get path() { return this.#pathOf(this.#active); }      // the document in the pane in use
  get roomy() { return this.#room.matches; }
  #of(win) { return [...this.#panes].find(([, pane]) => pane.frame?.contentWindow === win)?.[0]; }
  #pathOf(id) { return id === HOME ? this.#home.path() : this.#panes.get(id)?.path; }
  #tabs(id) { return this.#panes.get(id).tabs; }

  // ---- what the rest of the page asks for ----
  // A document in the pane used last.
  open(path) {
    if (this.#active === HOME || !this.split) return this.#home.open(path);
    return this.#show(this.#active, path);
  }

  // A document in a pane of its own at a side of another.
  beside(path, side = "right", target = this.#active) {
    if (!this.#room.matches) { this.#notice("There is only room for one document here."); return; }
    if (this.#panes.size >= this.#most) { this.#full(); return; }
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
    const there = (leaf) => (leaf.tabs || (leaf.path ? [{ path: leaf.path, kept: true }] : [])).filter(({ path }) => has(path));
    const tree = revive(kept, (leaf) => {
      const tabs = there(leaf), path = has(leaf.path) ? leaf.path : tabs[0]?.path;
      if (leaf.home) {
        if (homes++) return null;
        const { tabs: mine } = this.#panes.get(HOME), now = mine.now && mine.get(mine.now);
        mine.list = new TabList(tabs).list;
        if (now?.path) mine.show(now.path); else if (now) mine.cover(now.cover);      // what was asked for meanwhile
        return HOME;
      }
      return path && this.#panes.size < this.#most ? this.#add(path, tabs) : null;
    });
    if (tree && homes === 1) this.#tree = tree;
    else for (const id of [...this.#panes.keys()]) if (id !== HOME) this.#drop(id);
    this.#lay();
  }

  // Closes a tab, by default the one on show in the pane used last, once what is in it is stored. The pane shows the one
  // beside it, and goes with its last one.
  async close(id = this.#active, key = this.#tabs(id).now) {
    const tabs = this.#tabs(id), tab = tabs.get(key);
    if (!tab) return;
    if (tabs.now !== key) { tabs.take(key); this.#lay(); return; }
    const next = tabs.beside(key);
    if (next) {
      if (!await this.#select(id, next.key)) return;      // it could not be stored, and that has been said
      tabs.take(key);
      this.#lay();
    } else if (tab.cover) this.#home.uncover();
    else await this.#shut(id);
  }

  // Without this pane. The page's own takes in another's tabs in the place of that one.
  async #shut(id) {
    if (this.#panes.size < 2) return;
    if (id === HOME) {
      id = panesOf(this.#tree).find((other) => other !== HOME);
      const tabs = this.#tabs(id);
      if (!await this.#take(id)) return;
      this.#panes.get(HOME).tabs = tabs;
      this.#tree = swap(this.#tree, HOME, id);
    } else if (!await this.#stored(id)) return;
    this.#tree = remove(this.#tree, id);
    this.#drop(id);
    this.#use(HOME);
    this.#lay();
  }

  // ---- for the assistant (next.js, backend/extensions/panes.py) ----
  // The panes from the top left, each { pane, at: [x, y, width, height] in hundredths, in_use, tabs: [{ tab, on_show, kept }] }. A
  // pane is named "main" or as here; a tab by its document's path, or "Code" or "Morning".
  told() {
    const { panes } = layout(this.#tree), hundredth = (share) => Math.round(share * 100);
    return [...panes].sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id, { x, y, w, h }]) => {
      const { tabs } = this.#panes.get(id);
      return { pane: id === HOME ? "main" : id, at: [x, y, w, h].map(hundredth), in_use: id === this.#active,
        tabs: tabs.list.map((tab) => ({ tab: tab.path ?? tab.cover, on_show: tab.key === tabs.now, kept: tab.kept })) };
    });
  }
  // The page object of each pane in a frame, by its name.
  get frames() { return new Map([...this.#panes].filter(([, { page }]) => page).map(([id, { page }]) => [id, page])); }

  // Does one thing, and gives why it could not, or null: { do: "open", path, pane, side }, { do: "move", tab, pane, to, side },
  // { do: "close", tab, pane } or { do: "use", pane }.
  // The keyboard stays where it is.
  async act(asked) {
    this.#quiet = true;
    try { return await this.#act(asked); } finally { this.#quiet = false; }
  }
  async #act({ do: what, path, tab, pane, to, side }) {
    if (!this.#room.matches) return "that window has room for one pane only";
    const named = (name) => (name === "main" ? HOME : this.#panes.has(name) ? name : null), key = tab && (["Code", "Morning"].includes(tab) ? coverKey(tab) : keyOf(tab));
    const from = pane ? named(pane) : key ? [...this.#panes].find(([, { tabs }]) => tabs.has(key))?.[0] : this.#active;
    if (!from) return pane ? `there is no pane ${pane}` : `${tab} is not open in a tab`;
    const before = this.#toasts;
    if (what === "use") this.#use(from);
    else if (what === "open" && side && side !== "middle") { this.beside(path, side, from); if (this.#toasts !== before) return this.#said; await this.#loaded(this.#active); }
    else if (what === "open") {
      this.#use(from);
      const tabs = this.#tabs(from), wanted = keyOf(path);
      tabs.keep();      // what the owner was reading is not taken over by something they did not open
      if (tabs.has(wanted)) await this.#select(from, wanted); else { await this.#loaded(from); await this.#show(from, path); }
      if (this.#pathOf(from) !== path) return this.#toasts !== before ? this.#said : "it did not open";
    } else {
      if (!this.#tabs(from).has(key)) return `${tab} is not in that pane`;
      if (what === "close") { await this.close(from, key); if (this.#panes.get(from)?.tabs.has(key)) return "it could not be closed: it is the only one, or not saved yet"; }
      else {
        const target = named(to);
        if (!target) return `there is no pane ${to}`;
        await this.#land(from, key, { id: target, side });
        if (this.#toasts !== before) return this.#said;
      }
    }
    return null;
  }
  // A frame that is only loading is waited for.
  async #loaded(id) { for (let i = 0; i < 60 && id !== HOME && this.#panes.has(id) && !this.#panes.get(id).page; i++) await new Promise((ok) => setTimeout(ok, 100)); }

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
    if (this.#of(win) === this.#active) queueMicrotask(() => this.#onActive(pane.path));
    return pane.path;
  }
  use(win) { this.#use(this.#of(win)); }
  opened(win, path) {
    const id = this.#of(win), pane = this.#panes.get(id);
    if (!pane) return;
    pane.path = path;
    pane.tabs.show(path);
    this.#draw(id);
    if (id === this.#active) this.#onActive(path);
    this.#keep();
  }
  // Something was typed in it: its tab is kept.
  edited(win) {
    const id = win ? this.#of(win) : HOME, tabs = id && this.#tabs(id), tab = tabs?.get(tabs.now);
    if (!tab || tab.kept) return;
    tab.kept = true;
    this.#draw(id);
    this.#keep();
  }
  gone(win) {      // its document was deleted
    const id = this.#of(win);
    if (!id) return;
    const { tabs } = this.#panes.get(id), next = tabs.beside(tabs.now);
    tabs.take(tabs.now);
    if (next) { this.#show(id, next.path); this.#lay(); return; }
    this.#tree = remove(this.#tree, id);
    this.#use(HOME);
    this.#drop(id);
    this.#lay();
  }
  // What the page's own pane shows changed: a document, none, or something over it.
  homeOpened() {
    const { tabs } = this.#panes.get(HOME), cover = this.#home.covered(), path = this.#home.path(), was = this.#tabbed;
    if (cover) tabs.cover(cover);
    else if (path) tabs.show(path);
    else {
      const next = tabs.now && tabs.beside(tabs.now);
      tabs.take(tabs.now);
      if (next?.path) this.#home.open(next.path);
    }
    if (was !== this.#tabbed) this.#lay(); else { this.#draw(HOME); this.#keep(); }
    if (this.#active === HOME) this.#onActive(path);
  }

  // ---- the panes ----
  #add(path, tabs = [{ path, kept: true }]) {
    const id = "p" + ++this.#count;
    const frame = make("iframe", { className: "split-frame", title: this.#titleOf(path), src: `${location.pathname}?part=page&doc=${encodeURIComponent(path)}` });
    const pane = { path, frame, body: frame, row: this.#row(id), tabs: new TabList(tabs) };
    pane.tabs.show(path);
    this.#panes.set(id, pane);
    this.#stage.insertBefore(frame, this.#over);
    this.#draw(id);
    return id;
  }

  #drop(id) {
    const pane = this.#panes.get(id);
    this.#panes.delete(id);
    pane.row.remove();
    pane.frame.remove();
  }

  // `left`: where it was left, as a tab is gone back to.
  #show(id, path, left = false) {
    const pane = this.#panes.get(id);
    const page = id === HOME ? this.#home : pane.page, how = this.#quiet ? { quietly: true } : {};
    if (page) return left ? page.back(path, how) : page.open(path, how);
    pane.path = path;      // it is still loading, and asks for this when it is there
    pane.tabs.show(path);
    this.#draw(id);
  }

  // Shows a tab. False where it did not come: the one on show could not be stored, or this one did not open.
  async #select(id, key) {
    const tabs = this.#tabs(id), tab = tabs.get(key);
    if (!tab) return false;
    if (tab.key === tabs.now) return true;
    if (tab.cover) { this.#home.cover(tab.cover); return true; }
    if (id === HOME && this.#home.covered() && this.#home.path() === tab.path) { this.#home.uncover(); return true; }
    await this.#show(id, tab.path, true);
    return this.#pathOf(id) === tab.path;
  }

  // Whether what is open in the frames and matches is stored, which it is about to be deleted after: the tabs of those that
  // are not on show go now.
  async stored(match) {
    for (const [id, { path, frame, tabs }] of this.#panes) {
      if (frame && match(path) && !await this.#stored(id)) return false;
      for (const tab of [...tabs.list]) if (tab.path && tab.key !== tabs.now && match(tab.path)) tabs.take(tab.key);
    }
    this.#lay();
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
    await this.#show(HOME, path);
    return this.#home.path() === path;
  }

  #use(id) {
    if (!id || id === this.#active) return;
    this.#active = id;
    this.#mark();
    this.#onActive(this.#pathOf(id));
  }
  #mark() { for (const [id, { row }] of this.#panes) row.toggleAttribute("data-active", id === this.#active); }

  // ---- the tabs ----
  #row(id) {
    const row = make("div", { className: "split-row" });
    row.setAttribute("role", "tablist");
    row.addEventListener("pointerdown", (e) => {
      const tab = e.target.closest(".split-tab");
      if (!tab || e.target.closest("button")) return;
      if (e.button === 1) { e.preventDefault(); this.close(id, tab.dataset.key); }
      if (!e.button) this.#grab(e, id, tab);
    });
    row.addEventListener("click", (e) => {
      const tab = e.target.closest(".split-tab");
      if (tab && e.target.closest("button")) this.close(id, tab.dataset.key);
    });
    row.addEventListener("keydown", (e) => this.#key(e, id));
    row.addEventListener("wheel", (e) => { if (!e.deltaX) row.scrollLeft += e.deltaY; }, { passive: true });
    this.#stage.append(row);
    return row;
  }

  // On a tab: the arrows go along the row, Enter shows one, Delete closes it, and Alt with an arrow moves the pane to that
  // side of the one beside it.
  #key(e, id) {
    const tab = e.target.closest(".split-tab"), { row } = this.#panes.get(id);
    if (!tab || e.ctrlKey || e.metaKey) return;
    const side = e.altKey && this.split && { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" }[e.key];
    const along = !e.altKey && { ArrowLeft: tab.previousElementSibling, ArrowRight: tab.nextElementSibling, Home: row.firstElementChild, End: row.lastElementChild }[e.key];
    if (side) this.#put(id, this.#neighbour(id, side) ?? panesOf(this.#tree).find((other) => other !== id), side);
    else if (along) along.focus();
    else if (e.key === "Enter" || e.key === " ") { this.#use(id); this.#select(id, tab.dataset.key); }
    else if (e.key === "Delete") this.close(id, tab.dataset.key);
    else return;
    e.preventDefault();
    if (side) [...row.children].find((el) => el.dataset.key === tab.dataset.key)?.focus();
  }

  #draw(id) {
    const { row, tabs, frame } = this.#panes.get(id), held = row.contains(document.activeElement) && document.activeElement.closest(".split-tab")?.dataset.key;
    const old = new Map([...row.children].map((el) => [el.dataset.key, el]));
    row.replaceChildren(...tabs.list.map((tab) => {
      const name = tab.cover ?? this.#titleOf(tab.path), now = tab.key === tabs.now;
      const el = old.get(tab.key) ?? make("div", { className: "split-tab" }, make("span", { className: "split-name" }), make("button", { type: "button", className: "split-close", textContent: "×", tabIndex: -1 }));
      el.dataset.key = tab.key;
      el.tabIndex = now ? 0 : -1;
      el.setAttribute("role", "tab");
      el.setAttribute("aria-selected", String(now));
      el.classList.toggle("loose", !tab.kept);
      el.firstChild.textContent = name;
      el.title = (tab.path ?? name) + (tab.kept ? "" : ". The next document takes this tab. Double-click to keep it.");
      el.lastChild.setAttribute("aria-label", `Close ${name}`);
      if (now && frame) frame.title = name;
      return el;
    }));
    if (held) [...row.children].find((el) => el.dataset.key === held)?.focus({ preventScroll: true });
    if (this.#tabbed) row.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    const split = this.#tabbed;
    if (!this.split) this.#active = HOME;
    this.#stage.classList.toggle("split", split);
    const { panes, dividers } = layout(this.#tree);
    for (const [id, { body, row, frame }] of this.#panes) {
      const box = panes.get(id);
      row.hidden = !split;
      if (frame) frame.hidden = !split;
      const place = (el, top, height) => Object.assign(el.style, split ? { left: percent(box.x), top, width: percent(box.w), height } : { left: "", top: "", width: "", height: "" });
      place(row, percent(box.y), TAB_PX + "px");
      place(body, `calc(${percent(box.y)} + ${TAB_PX}px)`, `calc(${percent(box.h)} - ${TAB_PX}px)`);
      this.#draw(id);
    }
    this.#mark();
    this.#divide(split ? dividers : []);
    this.#onActive(this.#pathOf(this.#active));
    this.#keep();
  }

  #keep() {
    const leaf = (tree) => (tree.pane ? { ...(tree.pane === HOME && { home: true }), path: this.#pathOf(tree.pane), tabs: this.#tabs(tree.pane).toKeep() } : { ...tree, kids: tree.kids.map(leaf) });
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
      const { row } = this.#panes.get(id);
      if (this.#tabbed && y < row.getBoundingClientRect().bottom) {      // in the row: ahead of the tab whose first half it is over
        const at = [...row.children].findIndex((el) => { const r = el.getBoundingClientRect(); return x < r.left + r.width / 2; });
        return { id, side: "row", at: at < 0 ? row.children.length : at };
      }
      return { id, side: sideAt((px - box.x) * stage.width, (py - box.y) * stage.height, box.w * stage.width, box.h * stage.height) };
    }
    return null;
  }

  #light(at) {
    this.#lit.hidden = !at;
    if (!at) return;
    if (at.side === "row") {
      const { row } = this.#panes.get(at.id), stage = this.#stage.getBoundingClientRect(), next = row.children[at.at], last = row.lastElementChild;
      const x = (next ? next.getBoundingClientRect().left : last?.getBoundingClientRect().right ?? row.getBoundingClientRect().left) - stage.left;
      this.#lit.dataset.side = "row";
      Object.assign(this.#lit.style, { left: x - 1 + "px", top: row.offsetTop + "px", width: "3px", height: TAB_PX + "px" });
      return;
    }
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

  // A tab dropped at { id, side, at }.
  async #land(from, key, to) {
    const tabs = this.#tabs(from), tab = tabs.get(key), alone = tabs.list.length === 1;
    if (!tab) return;
    if (to.side === "row" && to.id === from) { tabs.put(tab, to.at); this.#lay(); return; }
    if (to.side === "row" || to.side === "middle") {
      if (to.id === from) return;
      if (tab.cover) { this.#put(from, to.id, "middle"); return; }      // only the page's own pane can have it: the two trade places
      if (!await this.#leave(from, key)) return;
      const id = this.#panes.has(to.id) ? to.id : HOME;      // the page's own, left empty, has taken that pane's tabs and place
      this.#tabs(id).put(tab, to.side === "row" ? to.at : undefined);
      this.#use(id);
      await this.#select(id, key);
      this.#lay();
      return;
    }
    if (alone) { this.#put(from, to.id, to.side); return; }
    if (this.#panes.size >= this.#most) { this.#full(); return; }
    if (!this.#fits(to.id, to.side)) return;
    if (tab.cover) {      // the page's own pane goes there with it, and its documents stay behind in a new one
      const rest = tabs.toKeep(), id = this.#add(this.#home.path() ?? rest[0].path, rest);
      tabs.list = [tab];
      this.#home.cover(tab.cover);
      this.#tree = insert(swap(this.#tree, HOME, id), to.id === HOME ? id : to.id, to.side, HOME);
    } else {
      if (!await this.#leave(from, key)) return;
      const id = this.#add(tab.path);
      this.#tree = insert(this.#tree, this.#panes.has(to.id) ? to.id : HOME, to.side, id);
      this.#use(id);
    }
    this.#lay();
  }

  // Takes a tab out of its pane, which shows the one beside it or goes. False where what is in it could not be stored.
  async #leave(id, key) {
    const tabs = this.#tabs(id), next = tabs.now === key && tabs.beside(key);
    if (next) { if (!await this.#select(id, next.key)) return false; }
    else if (tabs.now === key) { await this.#shut(id); return id === HOME ? this.#tabs(HOME) !== tabs : !this.#panes.has(id); }
    tabs.take(key);
    return true;
  }

  #full() { this.#notice(`There can be ${this.#most} panes at most here. Close one first.`); }

  #grab(down, id, tab) {
    const { key } = tab.dataset, row = tab.parentElement;
    row.setPointerCapture(down.pointerId);      // so that the frames under it do not take the pointer; the row stays when its tabs are drawn again
    let at = null, moving = false;
    const go = (e) => {
      if (!moving && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < MOVED_PX) return;
      moving = true;
      this.#over.hidden = false;
      tab.classList.add("moving");
      at = this.#under(e.clientX, e.clientY);
      if (at?.id === id && (at.side === "middle" || (at.side !== "row" && this.#tabs(id).list.length === 1))) at = null;
      this.#light(at);
    };
    const over = (put) => {
      row.removeEventListener("pointermove", go); row.removeEventListener("pointerup", drop); row.removeEventListener("pointercancel", leave);
      document.removeEventListener("keydown", esc, true);
      this.#over.hidden = true;
      tab.classList.remove("moving");
      if (put && moving && at) this.#land(id, key, at);
      else if (put && !moving) {
        const twice = this.#pressed?.key === key && Date.now() - this.#pressed.at < TWICE_MS;      // the row has the pointer, so the browser tells it of no double press on a tab
        this.#pressed = { key, at: Date.now() };
        if (twice) { this.#tabs(id).keep(key); this.#draw(id); this.#keep(); }
        this.#select(id, key);
      }
    };
    const drop = () => over(true), leave = () => over(false);
    const esc = (e) => { if (e.key === "Escape" && moving) { e.preventDefault(); e.stopPropagation(); over(false); } };
    row.addEventListener("pointermove", go); row.addEventListener("pointerup", drop); row.addEventListener("pointercancel", leave);
    document.addEventListener("keydown", esc, true);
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
      if (at.side !== "middle" && at.side !== "row") { this.beside(path, at.side, at.id); return; }
      this.#use(at.id);
      const tabs = this.#tabs(at.id), key = keyOf(path);
      if (at.side === "row" || !tabs.has(key)) tabs.put(tabs.get(key) ?? { key, path }, at.at);
      this.#select(at.id, key);
      this.#lay();
    });
  }
}
