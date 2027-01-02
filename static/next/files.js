// The document list: the server's folders and documents as a ui-sdk tree, kept up to date by polling, with the row
// menu, moving into folders (by dragging or from the menu), and the operations behind them.
import { codeLanguage } from "../code.js?v=cf1F";
import { api } from "./api.js?v=n2";
import { download } from "./download.js?v=n1";

const POLL_MS = 3000;
const DETAILS = "vwn_details";      // "1": each document's row says when it changed and how many words it has
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
export const titleOf = (path) => nameOf(path).replace(/\.md$/, "");
const join = (folder, name) => (folder ? folder + "/" : "") + name;
const isFolder = (value) => value.startsWith("d:");      // a folder and a document may share a path, so values say which
// A document that shows in a second folder has a row there too: "s:<folder>//<path>". No path has an empty part.
const isShortcut = (value) => value.startsWith("s:");
const pathOf = (value) => (isShortcut(value) ? value.slice(value.indexOf("//") + 2) : value.slice(2));
const placeOf = (value) => (isShortcut(value) ? value.slice(2, value.indexOf("//")) : parentOf(value.slice(2)));

function make(tag, attributes = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  el.append(...children);
  return el;
}

const icon = (id) => {
  const holder = document.createElement("template");
  holder.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  return holder.content;
};

// "14:20", "Yesterday", "Tue", then "12 Nov", as the current writer's list dates them (wren/m9-docbar.js).
function shortDate(seconds, now = new Date()) {
  const then = new Date(seconds * 1000);
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((day(now) - day(then)) / 86400000);
  if (ago <= 0) return then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (ago === 1) return "Yesterday";
  if (ago < 7) return then.toLocaleDateString("en-GB", { weekday: "short" });
  const date = then.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return then.getFullYear() === now.getFullYear() ? date : `${date} ${then.getFullYear()}`;
}

const detailsOf = ({ updated_at, words }) => [updated_at && shortDate(updated_at),
  words != null && `${words.toLocaleString("en-GB")} ${words === 1 ? "word" : "words"}`].filter(Boolean).join(" · ");

// A renamed document stays the kind of file it was: it keeps its ending unless one is typed, or the name is one that code
// goes by (Makefile). One without an ending stays without.
function renamed(name, old) {
  if (name === titleOf(old)) return old;
  if (/\.(?=\w*[a-z])\w{1,12}$/i.test(name) || codeLanguage(name)) return name;
  return name + (/.(\.(?=[^.\s]*[a-z])[^.\s]+)$/i.exec(old)?.[1] ?? "");
}

// [{ value, label, path, children }], folders first, each in name order.
export function treeItems({ folders, documents, shortcuts = [] }) {
  const roots = [], byPath = new Map([["", roots]]);
  const folder = (path) => {
    if (byPath.has(path)) return byPath.get(path);
    const children = [];
    byPath.set(path, children);
    folder(parentOf(path)).push({ value: "d:" + path, label: nameOf(path), path, children });
    return children;
  };
  for (const path of folders) folder(path);
  for (const { path } of documents) folder(parentOf(path)).push({ value: "f:" + path, label: titleOf(path), path });
  for (const { path, folder: place } of shortcuts) folder(place).push({ value: `s:${place}//${path}`, label: titleOf(path), path, shortcut: true });
  const order = (a, b) => (!!b.children - !!a.children) || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
  for (const children of byPath.values()) children.sort(order);
  return roots;
}

// The row with this value ("d:<path>" or "f:<path>") in a tree of items.
function find(items, value) {
  for (const item of items) {
    if (item.value === value) return item;
    const below = item.children && value.slice(2).startsWith(item.path + "/") && find(item.children, value);
    if (below) return below;
  }
  return null;
}

export class Files {
  #open; #leave; #tree; #menu; #documents; #askName; #choose; #notice; #workspaces; #entry; #more; #moved;
  #etag = null; #busy = false; #dragged = null; #waiting = null;
  #noted = {};      // path → how many open comments it has
  #details = localStorage.getItem(DETAILS) === "1"; #dated = null; #day = "";      // #dated: path → document, while details show
  list = { folders: [], documents: [] };

  // askName({ title, value, action }) resolves with a name or null, and choose({ title, choices }) with one of the choices'
  // values or null; notice(text, action, run) offers an undo. `workspaces` is the store, `entry(row)` what the row menu offers
  // about them ({ label, run(anchor) } or null), and `more(row)` the other parts' entries for a row ([{ label, run() }]).
  // `open(path)` opens a document chosen in the list, and `leave(match)` stores what else is open and matches, before it is
  // deleted: false where it could not. onMoved({ old, new, kind }) is told of each rename and move that was made.
  constructor({ tree, menu, documents, askName, choose, notice, onList, onMoved, workspaces, entry, more = () => [], open = (path) => documents.open(path), leave = async () => true }) {
    this.#open = open; this.#leave = leave;
    this.#tree = tree; this.#menu = menu; this.#documents = documents; this.#askName = askName; this.#choose = choose; this.#notice = notice;
    this.#workspaces = workspaces; this.#entry = entry; this.#more = more;
    workspaces.addEventListener("changed", () => this.#draw());
    this.onList = onList;
    this.#moved = onMoved;
    tree.addEventListener("action", (e) => { if (!isFolder(e.detail.value)) open(pathOf(e.detail.value)); });
    tree.addEventListener("expandedchange", () => queueMicrotask(() => this.#remember()));
    tree.addEventListener("contextmenu", (e) => {
      const item = e.target.closest("ui-tree-item");
      if (!item) return;
      e.preventDefault();
      this.#openMenu(item, { x: e.clientX, y: e.clientY });
    });
    tree.addEventListener("keydown", (e) => {
      const item = e.key === "F2" && e.target.closest("ui-tree-item");
      if (!item || item.hasAttribute("data-missing")) return;
      e.preventDefault();
      const value = item.getAttribute("value");
      this.rename(isShortcut(value) ? "f:" + pathOf(value) : value);
    });
    tree.addEventListener("click", (e) => {
      const more = e.target.closest(".more");
      if (more) { e.stopPropagation(); e.preventDefault(); this.#openMenu(more.closest("ui-tree-item"), more); }
    }, true);
    menu.addEventListener("action", (e) => this.#run(e.detail.value, menu.api.getPayload()));
    menu.addEventListener("openchangecomplete", (e) => { if (!e.detail.value && this.#then) { const then = this.#then; this.#then = null; then(); } });
    this.#acceptDrops();
    setInterval(() => { if (!document.hidden) this.sync(); }, POLL_MS);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.sync(); });
    window.addEventListener("storage", (e) => { if (e.key === DETAILS) this.showDetails(e.newValue === "1"); });      // a list in its own window
  }

  async sync() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const r = await fetch("api/structure?headings=1" + (this.#details ? "&words=1" : ""), { headers: this.#etag ? { "If-None-Match": this.#etag } : {} });
      if (r.status === 200) {
        this.#etag = r.headers.get("ETag");
        this.list = await r.json();
        this.#draw();
        this.onList(this.list);
        this.countComments();
      } else if (this.#details && this.#day !== new Date().toDateString()) this.#draw();      // "14:20" becomes "Yesterday"
    } catch { /* the next poll asks again */ } finally { this.#busy = false; }
  }

  get details() { return this.#details; }

  showDetails(on) {
    this.#details = on;
    localStorage.setItem(DETAILS, on ? "1" : "0");
    this.#draw();
    if (on) this.sync();      // for the word counts
  }

  has(path) { return this.list.documents.some((d) => d.path === path); }

  // How many open comments each document has, for the mark on its row. Asked again when the comments of the open one change.
  async countComments() {
    const counts = await api("GET", "api/comments/counts").then((r) => r.counts, () => null);
    if (!counts || JSON.stringify(counts) === JSON.stringify(this.#noted)) return;
    this.#noted = counts;
    this.#draw();
  }

  showCurrent(path) { this.#tree.current = path ? "f:" + path : null; }

  // Opens the folders over a document, so that its row shows.
  reveal(path) { for (let p = parentOf(path); p; p = parentOf(p)) this.#tree.api.expand("d:" + p); }

  // ---- the rows ----
  #draw() {
    // The tree's element may not be defined yet when the first list, or a count of comments, arrives: draw once it is.
    if (!this.#tree.api) {
      if (!this.#waiting) this.#waiting = customElements.whenDefined("ui-tree").then(() => { this.#waiting = null; this.#draw(); });
      return;
    }
    const all = treeItems(this.list), items = this.#workspaces.tops(all, (value) => find(all, value));
    const open = this.#tree.children.length ? this.#tree.api.getExpanded() : this.#remembered();
    const focused = document.activeElement?.closest?.("ui-tree-item")?.getAttribute("value");
    this.#dated = this.#details ? new Map(this.list.documents.map((d) => [d.path, d])) : null;
    this.#day = new Date().toDateString();
    this.#tree.replaceChildren(...items.map((item) => this.#row(item)));
    this.#tree.items = items;
    this.#tree.api.setExpanded(open);
    const row = focused && [...this.#tree.querySelectorAll("ui-tree-item")].find((el) => el.getAttribute("value") === focused);
    if (!row) return;
    // The tree gives a new row its tabindex only later. Until then focus() does nothing, and the tree, finding the focused
    // row gone, moves the focus to a folder: F2 would then rename the wrong thing.
    row.tabIndex = -1;
    row.focus();
  }

  #row(item) {
    const label = make("ui-tree-item-label", { draggable: "true", title: item.shortcut ? `${item.path}, which shows here as well` : item.path });
    if (item.children) label.append(make("ui-tree-item-indicator"));
    if (item.missing) label.classList.add("missing");
    const noted = !item.children && this.#noted[item.path];
    const name = make("span", { class: "row-name" }, item.label), dated = !item.children && this.#dated?.get(item.path);
    label.append(dated ? make("span", { class: "row-text" }, name, make("span", { class: "row-details" }, detailsOf(dated))) : name, ...(item.missing ? [make("small", {}, "missing")] : []), ...(item.shortcut ? [make("span", { class: "shortcut", role: "img", "aria-label": "also in another folder" }, icon("shortcut"))] : []),
      ...(noted ? [make("span", { class: "noted", title: `${noted} open ${noted === 1 ? "comment" : "comments"}` }, String(noted))] : []), make("button", { type: "button", class: "more", tabindex: "-1", "aria-label": `Actions for ${item.label}${item.shortcut ? " here" : ""}` }, icon("dots")));
    const row = make("ui-tree-item", { value: item.value, label: item.label, ...(item.missing && { "data-missing": "" }) }, label);
    if (item.children) row.append(make("ui-tree-group", {}, ...item.children.map((child) => this.#row(child))));
    return row;
  }

  #remember() { localStorage.setItem("vwn_expanded", JSON.stringify(this.#tree.api.getExpanded())); }
  #remembered() { try { return JSON.parse(localStorage.getItem("vwn_expanded")) || []; } catch { return []; } }

  // ---- the row menu ----
  #openMenu(item, anchor) {
    const value = item.getAttribute("value"), missing = item.hasAttribute("data-missing");
    const row = { kind: isFolder(value) ? "folder" : "doc", path: pathOf(value) }, about = this.#entry(row), entry = this.#menu.querySelector('[value="workspace"]');
    for (const el of this.#menu.querySelectorAll("ui-menu-item, ui-menu-separator")) el.hidden = missing || (!!el.dataset.for && !el.dataset.for.split(" ").includes(isFolder(value) ? "folder" : isShortcut(value) ? "shortcut" : "document"));
    entry.hidden = !about;
    entry.textContent = about?.label ?? "";
    const more = missing ? [] : this.#more(row);
    const group = this.#menu.querySelector(".more-entries");
    group.hidden = !more.length;
    group.replaceChildren(make("ui-menu-separator"), ...more.map(({ label }, i) => make("ui-menu-item", { value: "more:" + i }, label)));
    this.#menu.api.open({ payload: { value, anchor, about, more }, anchor });
  }

  #then = null;      // what waits for the row menu to have closed, so that a second menu can open where it was
  #run(action, { value, anchor, about, more }) {
    const path = pathOf(value);
    if (action.startsWith("more:")) { this.#then = more[action.slice(5)].run; return; }      // it may ask something, which the menu would take focus from
    return {
      workspace: () => { this.#then = () => about.run(anchor); },
      open: () => this.#open(path),
      rename: () => this.rename(value),
      move: () => { this.#then = () => this.moveTo(value); },
      also: () => { this.#then = () => this.alsoIn(path); },
      original: () => { this.reveal(path); [...this.#tree.querySelectorAll("ui-tree-item")].find((el) => el.getAttribute("value") === "f:" + path)?.focus(); },
      unshow: () => this.#unshow(path, placeOf(value)),
      download: () => { download(`${isFolder(value) ? "folder" : "path"}=${encodeURIComponent(path)}`, this.#notice); },
      "new-document": () => this.create("document", path),
      "new-folder": () => this.create("folder", path),
      delete: () => this.remove(value),
    }[action]();
  }

  // ---- operations ----
  async #attempt(what, work) {
    try { await work(); } catch (e) { this.#notice(`Could not ${what}: ${reason(e)}`); }
    await this.sync();
  }

  async create(kind, folder = "") {
    folder ||= this.#workspaces.home();      // in a workspace, new things go into it
    const name = await this.#askName({ title: kind === "folder" ? "New folder" : "New document", value: "", action: "Create", where: folder });
    if (!name) return;
    const path = join(folder, kind === "folder" ? name : window.vesselWriter.documentName(name));
    if (await this.make(kind, path)) await this.#workspaces.created(path, kind === "folder")?.catch(() => {});
    if (folder) this.#tree.api.expand("d:" + folder);
  }

  // The server refuses a name that is taken; the list here may be a few seconds old.
  async make(kind, path) {
    let made = null;
    await this.#attempt(`create “${nameOf(path)}”`, async () => {
      if (kind === "folder") made = (await api("POST", "api/mkdir", { path })).path ?? path;
      else made = (await api("PUT", "api/doc", { path, content: "", create: true })).path;
    });
    if (made && kind === "document") this.#open(made);
    return made;
  }

  async rename(value) {
    const path = value.slice(2), folder = isFolder(value);
    const name = await this.#askName({ title: "Rename", value: folder ? nameOf(path) : titleOf(path), action: "Rename", where: parentOf(path) });
    if (name) await this.move(value, join(parentOf(path), folder ? name : renamed(name, nameOf(path))));
  }

  // What a drop does, with the folder chosen from a list: for a touch screen and the keyboard.
  async moveTo(value) {
    const path = value.slice(2), choices = this.#folders((folder) => this.#fits(value, folder));
    const title = `Move “${isFolder(value) ? nameOf(path) : titleOf(path)}” to`;
    const to = await this.#choose({ title, choices, none: "There is no other folder to move it to." });
    if (to !== null) await this.#moveInto(value, to);
  }

  #folders(fits) {
    const folders = [""];
    const walk = (items) => { for (const item of items) if (item.children) { folders.push(item.path); walk(item.children); } };
    walk(treeItems(this.list));
    return folders.filter(fits).map((folder) => ({ value: folder, label: folder.replaceAll("/", " / ") || "Top level" }));
  }

  // The document shows in a second folder. It stays one document, where it is.
  async alsoIn(path) {
    const there = new Set((this.list.shortcuts ?? []).filter((s) => s.path === path).map((s) => s.folder)).add(parentOf(path));
    const folder = await this.#choose({ title: `Show “${titleOf(path)}” in`, choices: this.#folders((f) => !there.has(f)), none: "It shows in every folder there is." });
    if (folder === null) return;
    await this.#attempt(`show “${titleOf(path)}” there`, async () => {
      await api("POST", "api/shortcut", { path, folder });
      this.#notice(`“${titleOf(path)}” shows in ${folder || "the top level"} too. It is still one document.`, "Undo", () => this.#unshow(path, folder, false));
    });
    if (folder) this.#tree.api.expand("d:" + folder);
  }

  async #unshow(path, folder, undo = true) {
    await this.#attempt(`take “${titleOf(path)}” out of there`, async () => {
      await api("POST", "api/shortcut/remove", { path, folder });
      if (undo) this.#notice(`“${titleOf(path)}” no longer shows in ${folder || "the top level"}. The document is still in ${parentOf(path) || "the top level"}.`, "Undo",
        () => this.#attempt("undo", () => api("POST", "api/shortcut", { path, folder })));
    });
  }

  // Whether a row can go into a folder: not the one it is in, and a folder not into itself.
  #fits(value, folder) {
    const path = value.slice(2);
    return !isShortcut(value) && parentOf(path) !== folder && !(isFolder(value) && (folder + "/").startsWith(path + "/"));
  }

  #moveInto(value, folder) { return this.move(value, join(folder, nameOf(value.slice(2)))); }

  async move(value, to) {
    const from = value.slice(2);
    if (from === to) return;
    const newPath = (path) => (path === from ? to : isFolder(value) && path.startsWith(from + "/") ? to + path.slice(from.length) : null);
    const kind = isFolder(value) ? "folder" : "document";
    let made = null;
    await this.#attempt(`move “${nameOf(from)}”`, async () => {
      made = await this.#documents.moving(newPath, () => api("POST", "api/move", { old: from, new: to, kind }));
    });
    this.#workspaces.refresh();      // a workspace follows what is renamed
    if (made && made.path !== from) this.#moved({ old: from, new: made.path, kind });
  }

  async remove(value) {
    const path = value.slice(2), folder = isFolder(value);
    const inIt = (open) => open === path || (folder && open.startsWith(path + "/"));
    if (!await this.#leave(inIt) || !await this.#documents.leave(inIt)) {
      this.#notice("The open document has changes that are not saved yet, so nothing was deleted.");
      return;
    }
    await this.#attempt(`delete “${nameOf(path)}”`, async () => {
      if (!folder) {
        await api("POST", "api/delete", { path });
        this.#notice(`Deleted “${titleOf(path)}”`, "Undo", () => this.#attempt("undo", () => api("POST", "api/undelete", { path })));
        return;
      }
      const { deleted_docs: documents = [], workspace_items: places = [], shortcuts = [] } = await api("POST", "api/rmdir", { path, recursive: true });
      this.#workspaces.refresh();
      this.#notice(`Deleted folder “${nameOf(path)}”`, "Undo", () => this.#attempt("undo", async () => {
        await api("POST", "api/mkdir", { path });
        for (const document of documents) await api("POST", "api/undelete", { path: document });
        for (const shortcut of shortcuts) await api("POST", "api/shortcut", shortcut);
        for (const { id, add, at } of places) await api("POST", "api/workspaces/" + id, { add, at });
        this.#workspaces.refresh();
      }));
    });
  }

  // ---- dragging a row into a folder, or onto the empty part of the list for the top level ----
  #acceptDrops() {
    const zone = this.#tree.parentElement;
    const folderAt = (target) => {
      const item = target.closest("ui-tree-item");
      if (!item) return "";
      const value = item.getAttribute("value");
      return isFolder(value) ? value.slice(2) : placeOf(value);
    };
    const allowed = (folder) => this.#dragged && this.#fits(this.#dragged, folder);
    const light = (el) => { zone.querySelector(".drop")?.classList.remove("drop"); el?.classList.add("drop"); };
    zone.addEventListener("dragstart", (e) => { this.#dragged = e.target.closest?.("ui-tree-item")?.getAttribute("value") ?? null; });
    zone.addEventListener("dragover", (e) => {
      const folder = folderAt(e.target);
      if (!allowed(folder)) { light(null); return; }
      e.preventDefault();
      light(folder ? [...zone.querySelectorAll("ui-tree-item")].find((el) => el.getAttribute("value") === "d:" + folder)?.firstElementChild : null);
    });
    zone.addEventListener("drop", (e) => {
      const folder = folderAt(e.target), value = this.#dragged;
      if (!allowed(folder)) return;
      e.preventDefault();
      this.#dragged = null; light(null);
      this.#moveInto(value, folder);
    });
    zone.addEventListener("dragend", () => { this.#dragged = null; light(null); });
  }
}

// FastAPI's errors are {"detail": "..."}.
function reason(e) {
  try { return JSON.parse(e.message).detail; } catch { return e.message; }
}
