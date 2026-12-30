// Books on the page: what a folder's row menu offers about them, the bar under a book's documents (the page before, the
// page after, and the contents, where pages are put in order and new ones added), and the EPUB download. What a book is
// and in what order its pages come is in book-store.js; the file is made by book-epub.js.
import { api } from "./api.js?v=n2";
import { makeBook } from "./book-epub.js?v=cq1";
import { dirOf, nameOf, pageTitle } from "./book-store.js?v=n1";

const count = (pages) => `${pages.length} ${pages.length === 1 ? "page" : "pages"}`;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

export class BookBar {
  #store; #bar; #contents; #documents; #ask; #notice; #onAdded; #read;
  #path = null;      // the open document

  // `bar` is the nav under the document; `onAdded()` is told that a page was made, for the list to show it, and
  // `read(folder, path)` opens a book to be read (spread.js), at a document or where it was left.
  constructor(store, bar, { documents, ask, notice, onAdded, read }) {
    this.#read = read;
    bar.querySelector(".read").onclick = () => read(this.#here().folder, this.#path);
    this.#store = store; this.#bar = bar; this.#documents = documents;
    this.#ask = ask; this.#notice = notice; this.#onAdded = onAdded;
    this.#contents = bar.querySelector("ui-popover");
    store.addEventListener("changed", () => this.#draw());
    bar.querySelector(".before").onclick = () => this.#turn(-1);
    bar.querySelector(".after").onclick = () => this.#turn(1);
    this.#contents.addEventListener("openchange", (e) => { if (e.detail.value) this.#fill(); });
    bar.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); this.#add(e.target.querySelector("input")); });
  }

  // Another document is open, or none.
  show(path) {
    this.#path = path;
    this.#draw();
    this.#store.load().catch(() => {});
  }

  // The open document's book: its folder, its pages in order and where among them this one is (-1 when in none).
  #here() {
    const folder = this.#path ? this.#store.of(this.#path) : "", pages = folder ? this.#store.pages(folder) : [];
    return { folder, pages, at: pages.findIndex((d) => d.path === this.#path) };
  }

  #draw() {
    const { folder, pages, at } = this.#here(), bar = this.#bar;
    bar.hidden = at < 0;
    if (at < 0) { this.#contents.open = false; return; }
    const before = bar.querySelector(".before"), after = bar.querySelector(".after"), where = bar.querySelector(".where");
    before.textContent = "‹ " + (pages[at - 1] ? pageTitle(pages[at - 1]) : "First page");
    before.disabled = !pages[at - 1];
    after.textContent = (pages[at + 1] ? pageTitle(pages[at + 1]) : "Last page") + " ›";
    after.disabled = !pages[at + 1];
    where.textContent = `${at + 1} of ${pages.length}`;
    where.setAttribute("aria-label", `Page ${at + 1} of ${pages.length} of ${this.#store.get(folder).title}. Contents`);
    if (this.#contents.api?.isOpen()) this.#fill();
  }

  #turn(by) {
    const { pages, at } = this.#here(), page = pages[at + by];
    if (page) this.#documents.open(page.path);
  }

  // ---- the contents ----
  #fill() {
    const { folder, pages, at } = this.#here();
    if (at < 0) return;
    const content = this.#contents.querySelector("ui-popover-content"), list = content.querySelector("ol");
    const held = list.contains(document.activeElement) && [document.activeElement.closest("li").dataset.path, document.activeElement.dataset.move];
    if (held) content.focus();      // taking the focused element away would take focus out of the popover, and close it
    content.querySelector("ui-popover-title").textContent = this.#store.get(folder).title;
    list.replaceChildren(...pages.map((page, i) => {
      const title = pageTitle(page), arrow = (by, sign, way, off) => {
        const b = make("button", { type: "button", className: "move", textContent: sign, disabled: off, ariaLabel: `Move ${title} ${way}` });
        b.dataset.move = way;
        b.onclick = () => this.#move(i, by);
        return b;
      };
      const open = make("button", { type: "button", className: "page", textContent: title });
      open.onclick = () => { this.#contents.open = false; this.#documents.open(page.path); };
      const row = make("li", {}, make("span", { className: "n", textContent: i + 1 }), open,
        arrow(-1, "↑", "up", i === 0), arrow(1, "↓", "down", i === pages.length - 1));
      row.dataset.path = page.path;
      if (i === at) row.setAttribute("aria-current", "page");
      return row;
    }));
    if (!held) return;      // opening: the popover puts the focus on the page in hand (next.html), which scrolls to it
    const row = [...list.children].find((li) => li.dataset.path === held[0]);
    (row?.querySelector(`[data-move="${held[1]}"]:enabled`) ?? row?.querySelector(".page"))?.focus();
  }

  async #move(i, by) {
    const { folder, pages } = this.#here(), order = pages.map((d) => d.path), [page] = order.splice(i, 1);
    order.splice(i + by, 0, page);
    try { await this.#store.keep({ folder, order }); } catch (e) { this.#notice(`Not moved: ${reason(e)}`); }
  }

  // A new page, placed after the open one.
  async #add(input) {
    const title = input.value.trim(), at = this.#path, { folder, pages } = this.#here();
    if (!title || !folder) return;
    try {
      const wanted = `${dirOf(at)}/${title.replace(/[/\\:*?"<>|]/g, "-")}.md`;
      const { path } = await api("PUT", "api/doc", { path: wanted, title, content: `# ${title}\n\n`, create: true });
      const order = pages.map((d) => d.path);
      order.splice(order.indexOf(at) + 1, 0, path);
      await this.#store.keep({ folder, order });
      input.value = "";
      this.#contents.open = false;
      this.#documents.open(path);
      this.#onAdded();
    } catch (e) { this.#notice(e.status === 409 ? "There is already a page with that name." : `Page not added: ${reason(e)}`); }
  }

  // ---- for the list's row menu ----
  // [{ label, run() }] for a folder, nothing for a document or where there are no books.
  entries({ kind, path: folder }) {
    if (kind !== "folder" || !this.#store.usable) return [];
    const changing = (label, work) => ({ label, run: () => work().catch((e) => this.#notice(`Not changed: ${reason(e)}`)) });
    const exporting = { label: "Export as EPUB", run: () => this.export(folder) };
    if (!this.#store.get(folder)) return [changing("Make this a book", () => this.#makeBook(folder)), exporting];
    return [
      changing("Open the book", async () => { const [first] = this.#store.pages(folder); if (first) await this.#documents.open(first.path); }),
      { label: "Read it", run: () => this.#read(folder) },
      changing("Title and author…", () => this.#details(folder)),
      exporting,
      changing("Stop being a book", () => this.#store.remove(folder)),
    ];
  }

  async #makeBook(folder) {
    await this.#store.keep({ folder });
    const [first] = this.#store.pages(folder);
    if (first && this.#store.of(this.#documents.path || "") !== folder) this.#documents.open(first.path);
    this.#notice("It's a book now. Turn pages at the bottom of each document.");
  }

  async #details(folder) {
    const book = this.#store.get(folder);
    const fields = [{ label: "Title", value: book.title }, { label: "Author", value: book.author }];
    const asked = await this.#ask({ title: "Title and author", action: "Save", fields });
    if (asked) await this.#store.keep({ folder, title: asked[0], author: asked[1] });
  }

  // Any folder can be exported, a book or not.
  async export(folder) {
    try {
      await this.#store.load();
      const pages = this.#store.pages(folder), book = this.#store.get(folder) || { title: nameOf(folder), author: "", id: "" };
      if (!pages.length) { this.#notice("There are no documents in that folder."); return; }
      this.#notice(`Making the book: ${count(pages)}…`);
      const file = await makeBook(book, pages);
      const link = make("a", { href: URL.createObjectURL(file), download: book.title.replace(/[/\\:*?"<>|]/g, "-") + ".epub" });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      this.#notice(`${book.title}.epub is ready: ${count(pages)}.`);
    } catch (e) { this.#notice(`The book was not made: ${reason(e)}`); }
  }
}

function reason(e) {
  try { return JSON.parse(e.message).detail; } catch { return e.message; }
}
