// Books: folders read as books. The server keeps each one's title, author and the pages placed by hand
// (backend/extensions/books.py); the order the pages are read in comes from that and the documents. No page element here.
//
// Events: "changed" when the books or their documents were read.
import { api } from "./api.js?v=n2";

export const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
export const dirOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const pageTitle = ({ path, title }) => (title && !/\.md$/.test(title) ? title : nameOf(path).replace(/\.md$/, ""));

export class Books extends EventTarget {
  #books = {}; #documents = []; #asked = 0; #latest = null;
  usable = false;      // false where books are switched off, and on a server without them

  constructor() {
    super();
    window.addEventListener("focus", () => { if (this.usable) this.load().catch(() => {}); });      // another window or device may have changed them
  }

  // Folder names are anyone's: "constructor" is a folder like any other.
  get(folder) { return Object.hasOwn(this.#books, folder) ? this.#books[folder] : null; }
  // The book a document is a page of, the innermost one, or "".
  of(path) { return Object.keys(this.#books).filter((f) => path.startsWith(f + "/")).sort((a, b) => b.length - a.length)[0] || ""; }

  // The pages placed by hand, then the rest by name (2 before 10), with a README or index first.
  pages(folder) {
    const inside = this.#documents.filter((d) => d.path.startsWith(folder + "/"));
    const placed = (this.get(folder)?.order || []).map((p) => inside.find((d) => d.path === p)).filter(Boolean);
    const front = (d) => (/^(readme|index)\.md$/i.test(d.path.slice(folder.length + 1)) ? 0 : 1);
    const byName = (a, b) => front(a) - front(b) || a.path.localeCompare(b.path, undefined, { numeric: true });
    const rest = inside.filter((d) => !placed.includes(d)).sort(byName);
    return [...placed, ...rest];
  }

  // Resolves once the newest read is in: an answer that a later one has overtaken is dropped.
  load() { return this.#latest = this.#read(++this.#asked); }

  async #read(asked) {
    let answers;
    try {
      answers = await Promise.all([api("GET", "api/books"), api("GET", "api/structure")]);
    } catch (e) {
      if (e.status === 404) this.usable = false;
      throw e;
    }
    if (asked !== this.#asked) return this.#latest;
    [{ books: this.#books }, { documents: this.#documents }] = answers;
    this.usable = true;
    this.dispatchEvent(new Event("changed"));
  }

  // body: folder, and any of title, author, order (its documents' paths). Makes the folder a book if it is not one.
  async keep(body) {
    await api("POST", "api/books", body);
    await this.load();
  }

  async remove(folder) {
    await api("POST", "api/books/remove", { folder });
    await this.load();
  }
}
