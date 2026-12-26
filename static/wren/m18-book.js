// Wren m18-book: a folder read and written as a book. "Make this a book" in a folder's row menu puts a page bar under its
// documents: the page before, the page after, and the contents, where pages are put in order and new ones added. "Export as
// EPUB" is in the same menu, for any folder. The order is kept by backend/extensions/books.py; the file is made by epub.js.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (label, cls, run) => { const b = make("button", cls, label); b.type = "button"; b.addEventListener("click", (e) => { e.stopPropagation(); run(b); }); return b; };
  const json = async (url, body) => { const r = await fetch(url, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `error ${r.status}`); return r.json(); };
  const say = (text) => window.vesselWriter?.notify?.(text);
  const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1), dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
  let books = {}, documents = [], path = "", usable = false;

  const titleOf = (d) => { const name = nameOf(d.path).replace(/\.md$/, ""); return d.title && !/\.md$/.test(d.title) ? d.title : name; };
  // the pages placed by hand, then the rest by name (2 before 10), with a README or index first
  function pagesOf(folder) {
    const inside = documents.filter((d) => d.path.startsWith(folder + "/")), placed = (books[folder]?.order || []).map((p) => inside.find((d) => d.path === p)).filter(Boolean);
    const front = (d) => (/^(readme|index)\.md$/i.test(d.path.slice(folder.length + 1)) ? 0 : 1);
    const rest = inside.filter((d) => !placed.includes(d)).sort((a, b) => front(a) - front(b) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    return [...placed, ...rest];
  }
  const bookOf = (p) => Object.keys(books).filter((f) => p.startsWith(f + "/")).sort((a, b) => b.length - a.length)[0] || "";
  async function load() {
    const [b, s] = await Promise.all([json("api/books"), json("api/structure")]);
    books = b.books; documents = s.documents || []; usable = true;
  }
  async function keep(body) { books[body.folder] = await json("api/books", body); draw(); }

  // ---- the page bar ----
  const bar = make("nav", "book-bar"); bar.id = "wren-bookbar"; bar.hidden = true; bar.setAttribute("aria-label", "Pages of this book");
  const before = button("", "btn plain", () => turn(-1)), where = button("", "btn plain book-where", () => (menu.hidden ? contents() : close())), after = button("", "btn plain", () => turn(1));
  before.title = "Previous page"; after.title = "Next page"; where.title = "Contents"; where.setAttribute("aria-haspopup", "menu");
  bar.append(before, where, after);
  function draw() {
    const folder = path && bookOf(path), pages = folder ? pagesOf(folder) : [], at = pages.findIndex((d) => d.path === path);
    bar.hidden = at < 0;
    if (at < 0) return close();
    before.textContent = "‹ " + (pages[at - 1] ? titleOf(pages[at - 1]) : "First page"); before.disabled = !pages[at - 1];
    after.textContent = (pages[at + 1] ? titleOf(pages[at + 1]) : "Last page") + " ›"; after.disabled = !pages[at + 1];
    where.textContent = `${at + 1} of ${pages.length}`;
    where.setAttribute("aria-label", `Page ${at + 1} of ${pages.length} of ${books[folder].title}. Contents`);
  }
  function turn(by) { const pages = pagesOf(bookOf(path)), next = pages[pages.findIndex((d) => d.path === path) + by]; if (next) window.vesselWriter.openDoc(next.path); }

  // ---- contents: open a page, move it, add one ----
  const menu = make("div", "menu book-menu"); menu.hidden = true;
  const close = () => { menu.hidden = true; };
  function show(...parts) {
    menu.replaceChildren(...parts); menu.hidden = false;
    const r = bar.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left + r.width / 2 - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, r.top - menu.offsetHeight - 4) + "px";
  }
  function contents() {
    const folder = bookOf(path), pages = pagesOf(folder), list = make("ol", "book-list");
    const move = async (i, by) => { const order = pages.map((d) => d.path), [p] = order.splice(i, 1); order.splice(i + by, 0, p); try { await keep({ folder, order }); contents(); } catch (e) { say(`Not moved: ${e.message}`); } };
    pages.forEach((d, i) => {
      const li = make("li", d.path === path ? "here" : ""), up = button("↑", "book-move", () => move(i, -1)), down = button("↓", "book-move", () => move(i, 1));
      up.disabled = i === 0; down.disabled = i === pages.length - 1; up.setAttribute("aria-label", `Move ${titleOf(d)} up`); down.setAttribute("aria-label", `Move ${titleOf(d)} down`);
      li.append(make("span", "book-n", String(i + 1)), button(titleOf(d), "menu-item", () => { close(); window.vesselWriter.openDoc(d.path); }), up, down); list.append(li);
    });
    const form = make("form", "ws-form book-new"), input = make("input"); input.placeholder = "New page after this one"; input.setAttribute("aria-label", input.placeholder); input.maxLength = 120;
    const add = make("button", "btn primary", "Add"); add.type = "submit"; form.append(input, add);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = input.value.trim(), at = path, made = `${dirOf(at)}/${title.replace(/[/\\:*?"<>|]/g, "-")}.md`;
      if (!title) return;
      if (documents.some((d) => d.path === made)) return say("There is already a page with that name.");
      try {
        const r = await fetch("api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: made, title, content: `# ${title}\n\n` }) });
        if (!r.ok) throw new Error(`error ${r.status}`);
        const order = pages.map((d) => d.path); order.splice(order.indexOf(at) + 1, 0, made);
        await load(); await keep({ folder, order }); close(); window.vesselWriter.openDoc(made);
      } catch (e) { say(`Page not added: ${e.message}`); }
    });
    show(make("div", "menu-h", books[folder].title), list, form);
    $(".here", list)?.scrollIntoView({ block: "center" });
  }

  // ---- title and author, and the file ----
  function details(folder) {
    const b = books[folder] || {}, form = make("form", "ws-form"), title = make("input"), author = make("input"), save = make("button", "btn primary", "Save");
    title.value = b.title || nameOf(folder); author.value = b.author || ""; title.placeholder = "Title"; author.placeholder = "Author"; for (const i of [title, author]) { i.maxLength = 200; i.setAttribute("aria-label", i.placeholder); }
    save.type = "submit"; form.append(make("div", "menu-h", "Title and author"), title, author, save);
    form.addEventListener("submit", async (e) => { e.preventDefault(); try { await keep({ folder, title: title.value, author: author.value }); close(); } catch (x) { say(`Not saved: ${x.message}`); } });
    show(form); menu.style.top = "80px"; menu.style.left = Math.max(8, (innerWidth - menu.offsetWidth) / 2) + "px"; title.focus();
  }
  async function exportBook(folder) {
    try {
      await load();
      const pages = pagesOf(folder), book = books[folder] || { title: nameOf(folder), author: "", id: "" };
      if (!pages.length) return say("There are no documents in that folder.");
      say(`Making the book: ${pages.length} ${pages.length === 1 ? "page" : "pages"}…`);
      const [{ makeEpub, headingOf }, { drawMarks }, { plainLinks }, { figure }] = await Promise.all([import("../epub.js?v=ep3"), import("../bujo.js?v=bj2"), import("../doclinks.js?v=dl1"), import("../epub-figures.js?v=ef2")]);
      const chapters = [];
      for (let i = 0; i < pages.length; i += 8) chapters.push(...await Promise.all(pages.slice(i, i + 8).map(async (d) => { const md = (await json("api/doc?collab=1&path=" + encodeURIComponent(d.path))).content; return { path: d.path, md, title: headingOf(md) || titleOf(d) }; })));
      const id = book.id || "00000000-0000-4000-8000-" + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const file = await makeEpub({ ...book, id, chapters }, {
        parse: (md) => window.vesselMarkdown.sanitize(window.marked.parse(md, { gfm: true })), marks: (root, path) => { drawMarks(root, path); plainLinks(root); }, figure,
        fetchImage: async (src) => { const r = await fetch(src); if (!r.ok) throw new Error("no picture"); return { type: r.headers.get("Content-Type").split(";")[0], bytes: new Uint8Array(await r.arrayBuffer()) }; },
      });
      const a = make("a"); a.href = URL.createObjectURL(file); a.download = book.title.replace(/[/\\:*?"<>|]/g, "-") + ".epub"; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      say(`${book.title}.epub is ready: ${pages.length} ${pages.length === 1 ? "page" : "pages"}.`);
    } catch (e) { say(`The book was not made: ${e.message}`); }
  }

  window.vesselBooks = {
    pagesOf, exportBook,
    menuFor(folder) {                                                    // the row menu's entries for a folder
      if (!usable) return [];
      const run = (fn) => () => fn().catch((e) => say(`Not changed: ${e.message}`)), is = !!books[folder];
      return [
        ...(is ? [{ label: "Open the book", run: () => { const first = pagesOf(folder)[0]; if (first) window.vesselWriter.openDoc(first.path); } }, { label: "Title and author…", run: () => details(folder) }]
          : [{ label: "Make this a book", run: run(async () => { await load(); await keep({ folder }); const first = pagesOf(folder)[0]; if (first && bookOf(path) !== folder) window.vesselWriter.openDoc(first.path); say("It's a book now. Turn pages at the bottom of each document."); }) }]),
        { label: "Export as EPUB", run: () => exportBook(folder) },
        ...(is ? [{ label: "Stop being a book", run: run(async () => { await json("api/books/remove", { folder }); delete books[folder]; draw(); }) }] : []),
      ];
    },
  };

  function mount() {
    const writer = window.vesselWriter, doc = $("#wren-doc"); if (!writer || !doc) return;
    doc.append(bar); document.body.append(menu);
    document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { close(); e.stopImmediatePropagation(); } }, true);
    const opened = () => { path = writer.currentPath() || $("#path").value; load().then(draw, () => {}); };
    writer.onDocOpened(opened); opened();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
