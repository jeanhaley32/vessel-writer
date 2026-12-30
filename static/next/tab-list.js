// The tabs of one pane (splits.js), as VS Code has them: at most one is not kept, and it is the one that the next document takes
// over. A tab is { key, path, cover, kept }: a document by its path, or what covers one ("Code", "Morning") by its name.
export const keyOf = (path) => "f:" + path;
export const coverKey = (name) => "c:" + name;

export class TabList {
  list = [];
  now = null;      // the key of the one on show

  constructor(list = []) { for (const { path, kept } of list) if (typeof path === "string" && !this.has(keyOf(path))) this.list.push({ key: keyOf(path), path, kept: !!kept }); }

  has(key) { return this.list.some((tab) => tab.key === key); }
  get(key) { return this.list.find((tab) => tab.key === key) ?? null; }
  at(key) { return this.list.findIndex((tab) => tab.key === key); }

  // `path` is on show: in its tab, else in the one that is not kept, else in a new one after the one that was on show.
  show(path, kept = false) {
    const key = keyOf(path), loose = this.list.findIndex((tab) => !tab.kept);
    if (this.has(key)) { if (kept) this.keep(key); }
    else if (loose >= 0 && !kept) this.list[loose] = { key, path, kept };
    else this.list.splice(this.at(this.now) + 1 || this.list.length, 0, { key, path, kept });
    this.now = key;
  }

  cover(name) {
    const key = coverKey(name);
    if (!this.has(key)) this.list.splice(this.at(this.now) + 1 || this.list.length, 0, { key, cover: name, kept: true });
    this.now = key;
  }

  keep(key = this.now) { const tab = this.get(key); if (tab) tab.kept = true; }

  // Takes a tab out and gives it.
  take(key) {
    const at = this.at(key);
    if (at < 0) return null;
    if (this.now === key) this.now = null;
    return this.list.splice(at, 1)[0];
  }

  // Puts one in ahead of the `at`th, or last, or moves the one that is here there.
  put(tab, at = this.list.length) {
    const was = this.at(tab.key);
    if (was >= 0) { this.list.splice(was, 1); if (was < at) at--; }
    this.list.splice(at, 0, { ...tab, kept: true });
  }

  // What to show in the place of `key`: the one after it, else the one before.
  beside(key) { const at = this.at(key); return this.list[at + 1] ?? this.list[at - 1] ?? null; }

  moved(from, to) {
    const tab = this.get(keyOf(from));
    if (!tab) return;
    if (this.has(keyOf(to))) { this.take(keyOf(from)); if (this.now === null) this.now = keyOf(to); return; }
    if (this.now === tab.key) this.now = keyOf(to);
    Object.assign(tab, { key: keyOf(to), path: to });
  }

  toKeep() { return this.list.filter((tab) => tab.path).map(({ path, kept }) => ({ path, kept })); }
}
