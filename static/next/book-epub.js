// A book's pages made into an EPUB file by the current page's own makers (epub.js, epub-figures.js), so both pages write
// the same chapters, marks and figures.
import { api } from "./api.js?v=n2";
import { pageTitle } from "./book-store.js?v=n1";
import { figureTarget } from "./figure-store.js?v=n1F";
import { withoutNotes } from "./notes.js?v=n2";

const AT_ONCE = 8;
const BOARD_FENCE = /^ {0,3}(```|~~~)board\b/m;

// board.js draws a ```board fence. This page does not otherwise have it, so it comes when a book holds one.
let boards = null;
function loadBoards() {
  const add = (tag, props) => new Promise((done) => {
    document.head.append(Object.assign(document.createElement(tag), props, { onload: done, onerror: done }));
  });
  return boards ??= add("link", { rel: "stylesheet", href: "static/board.css?v=brd19" })
    .then(() => add("script", { src: "static/board.js?v=brd16" }))
    .then(() => add("script", { src: "static/board-embed.js?v=be2" }));
}

async function picture(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error("no picture");
  return { type: r.headers.get("Content-Type").split(";")[0], bytes: new Uint8Array(await r.arrayBuffer()) };
}

const parsed = (md) => new DOMParser().parseFromString(window.vesselMarkdown.sanitize(window.marked.parse(md, { gfm: true })), "text/html");

// { path: source } of every figure the chapters embed, but those that are not there.
async function figureSources(chapters) {
  const images = chapters.flatMap((c) => [...parsed(c.md).querySelectorAll("img")]);
  const wanted = new Set(images.map((img) => figureTarget(img.getAttribute("src"))).filter(Boolean));
  if (!wanted.size) return new Map();
  const there = (await api("GET", "api/structure")).documents.map((d) => d.path).filter((path) => wanted.has(path));      // a deleted one still reads
  return new Map(await Promise.all(there.map(async (path) => [path, (await api("GET", "api/doc?collab=1&path=" + encodeURIComponent(path))).content])));
}

// An embedded figure becomes the ```typst block it holds, drawn as one is, with its caption under it.
function embedded(page, sources) {
  for (const img of page.querySelectorAll("img")) {
    const path = figureTarget(img.getAttribute("src"));
    if (!path) continue;
    const caption = img.getAttribute("alt"), block = page.createElement("pre"), code = block.appendChild(page.createElement("code"));
    if (!sources.has(path)) { img.replaceWith(`There is no figure ${path}.`); continue; }
    code.className = "language-typst";
    code.textContent = sources.get(path);
    const under = caption ? page.createElement("p") : null;
    if (under) under.appendChild(page.createElement("em")).textContent = caption;
    const alone = img.parentElement.tagName === "P" && img.parentElement.childNodes.length === 1;
    (alone ? img.parentElement : img).replaceWith(block, ...(under ? [under] : []));
  }
  return page;
}

// No comment reaches the file, not one the text left open either.
function uncommented(page) {
  const comments = page.createTreeWalker(page.body, NodeFilter.SHOW_COMMENT), found = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  found.forEach((node) => node.remove());
  return page.body.innerHTML;
}

// `book` is what the server keeps of it ({ id, title, author }; the id may be empty), `pages` its documents in order.
export async function makeBook(book, pages) {
  const [{ makeEpub, headingOf }, { drawMarks }, { plainLinks }, { figure }] = await Promise.all(
    [import("../epub.js?v=ep3"), import("../bujo.js?v=cf1"), import("../doclinks.js?v=cf1"), import("../epub-figures.js?v=ef2")]);
  const chapters = [];
  for (let i = 0; i < pages.length; i += AT_ONCE) {
    chapters.push(...await Promise.all(pages.slice(i, i + AT_ONCE).map(async (page) => {
      const md = withoutNotes((await api("GET", "api/doc?collab=1&path=" + encodeURIComponent(page.path))).content);      // notes are not the book's
      return { path: page.path, md, title: headingOf(md) || pageTitle(page) };
    })));
  }
  if (chapters.some((c) => BOARD_FENCE.test(c.md))) await loadBoards();
  const sources = await figureSources(chapters);
  // a folder that is not a book has no id of its own
  const random = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const id = book.id || "00000000-0000-4000-8000-" + random();
  return makeEpub({ ...book, id, chapters }, {
    parse: (md) => uncommented(embedded(parsed(md), sources)),
    marks: (root, path) => { drawMarks(root, path); plainLinks(root); },
    figure, fetchImage: picture,
  });
}
