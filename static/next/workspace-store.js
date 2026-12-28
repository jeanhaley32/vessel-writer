// Workspaces: named sets of folders, documents and links (backend/extensions/workspaces.py). The sets are the same on
// every device; which one is chosen is this browser's own, under the keys the current page uses. No page element here.
//
// Events: "changed" when the sets or the choice changed.
import { api } from "./api.js?v=n2";

const CHOSEN = "vw_ws", KEPT = "vw_ws_list";
const under = (path, folder) => path === folder || path.startsWith(folder + "/");
const same = (a, b) => a.kind === b.kind && (a.kind === "link" ? a.url === b.url : a.path === b.path);

export class Workspaces extends EventTarget {
  #made = new Map();      // folders made here a moment ago, which the list is about to have
  list = [];
  chosen = localStorage.getItem(CHOSEN) || "";
  usable = false;         // false on a server without workspaces, and for a guest

  constructor() {
    super();
    try { this.list = JSON.parse(localStorage.getItem(KEPT)) || []; } catch { /* none kept */ }
    document.addEventListener("visibilitychange", () => { if (!document.hidden && this.usable) this.refresh(); });      // another device may have changed them
  }

  get current() { return this.list.find((w) => w.id === this.chosen) || null; }
  #items(kind) { return (this.current?.items || []).filter((i) => i.kind === kind); }
  get links() { return this.#items("link"); }

  #keep(list) {
    const changed = JSON.stringify(list) !== JSON.stringify(this.list);
    this.list = list;
    localStorage.setItem(KEPT, JSON.stringify(list));
    if (changed) this.dispatchEvent(new Event("changed"));
  }

  async refresh() {
    try {
      const list = (await api("GET", "api/workspaces")).workspaces, first = !this.usable;
      this.usable = true;
      this.#keep(list);
      if (first) this.dispatchEvent(new Event("changed"));
    } catch { /* as it was: an older server, or a guest */ }
  }

  choose(id) {
    this.chosen = id;
    if (id) localStorage.setItem(CHOSEN, id); else localStorage.removeItem(CHOSEN);
    this.dispatchEvent(new Event("changed"));
  }

  async create(name, items = []) {
    const made = await api("POST", "api/workspaces", { name, items });
    this.#keep([...this.list, made]);
    return made;
  }

  // body: any of name, label, add (an item), remove (an item), open (a path)
  async change(body, id = this.chosen) {
    const now = await api("POST", "api/workspaces/" + id, body);
    this.#keep(this.list.map((w) => (w.id === id ? now : w)));
  }

  async remove(id) {
    await api("DELETE", "api/workspaces/" + id);
    if (this.chosen === id) this.choose("");
    this.#keep(this.list.filter((w) => w.id !== id));
  }

  has(item, workspace = this.current) { return !!workspace?.items.some((i) => same(i, item)); }
  contains(path) { return this.#items("folder").some((f) => under(path, f.path)) || this.#items("doc").some((d) => d.path === path); }

  // Where a new document or folder goes, and what to open on coming in.
  home() { return this.#items("folder")[0]?.path || ""; }
  opening() { const w = this.current; return w ? (w.open && this.contains(w.open) ? w.open : this.#items("doc")[0]?.path || "") : ""; }
  opened(path) { const w = this.current; if (w && w.open !== path && this.contains(path)) this.change({ open: path }).catch(() => {}); }

  // Something was made while a workspace is chosen: it belongs to it.
  created(path, folder) {
    if (folder) { this.#made.set(path, Date.now()); }
    if (this.current && !this.contains(path)) return this.change({ add: { kind: folder ? "folder" : "doc", path } });
  }

  // The list's top level in the chosen workspace: its folders and documents side by side, each once. `find(value)` gives
  // the list's own row for "d:<path>" or "f:<path>". A folder that is not in the list is shown as missing, unless it
  // was made here a moment ago.
  tops(all, find) {
    if (!this.current) return all;
    const folders = this.#items("folder").map((i) => i.path), tops = [];
    for (const item of this.current.items) {
      if (item.kind === "link" || folders.some((f) => f !== item.path && under(item.path, f))) continue;
      const row = find((item.kind === "folder" ? "d:" : "f:") + item.path);
      if (row) tops.push(row);
      else if (item.kind === "folder") {
        const fresh = Date.now() - (this.#made.get(item.path) || 0) < 10000;
        tops.push({ value: "d:" + item.path, label: item.path.slice(item.path.lastIndexOf("/") + 1), path: item.path, children: [], missing: !fresh });
      }
    }
    return tops;
  }
}
