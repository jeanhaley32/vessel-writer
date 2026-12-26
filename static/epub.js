// An EPUB 3 book made in the page: chapters of markdown in, a file out. The markdown goes through the writer's own parser
// and cleaner, is written as XHTML, and is packed in a zip that stores its files as they are (an EPUB may be uncompressed).

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

// [[name, Uint8Array], ...] in order: an EPUB's first entry must be its mimetype
export function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  const fields = (list) => { const out = new Uint8Array(list.reduce((n, [, size]) => n + size, 0)), v = new DataView(out.buffer); let at = 0; for (const [value, size] of list) { size === 2 ? v.setUint16(at, value, true) : v.setUint32(at, value, true); at += size; } return out; };
  const DATE = (46 << 9) | (1 << 5) | 1;               // a fixed day: the same book makes the same file
  for (const [name, bytes] of files) {
    const label = new TextEncoder().encode(name), shared = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [DATE, 2], [crc(bytes), 4], [bytes.length, 4], [bytes.length, 4], [label.length, 2], [0, 2]];
    const head = fields([[0x04034b50, 4], ...shared]);
    directory.push(fields([[0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), label);
    parts.push(head, label, bytes); offset += head.length + label.length + bytes.length;
  }
  const size = directory.reduce((n, p) => n + p.length, 0);
  return new Blob([...parts, ...directory, fields([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]])], { type: "application/epub+zip" });
}

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "");
export const headingOf = (md) => /^ {0,3}#[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(md.replace(/^(```|~~~)[\s\S]*?^\1/gm, ""))?.[1].replace(/[*_`]/g, "") || "";
const page = (title, body, extra = "") => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">\n<head><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n<body${extra}>${body}</body>\n</html>\n`;
const STYLE = `body{line-height:1.5}h1,h2,h3{line-height:1.2;page-break-after:avoid}h1{margin:1em 0 .8em}blockquote{margin:1em 1.2em;font-style:italic}
pre{white-space:pre-wrap;font-size:.85em;border-left:2px solid #999;padding-left:.8em}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.3em .5em;text-align:left}
.bujo{display:inline-block;width:1.3em;font-weight:bold}.bujo-list{list-style:none;padding-left:.4em}.bujo-dropped{text-decoration:line-through}.title{text-align:center;margin-top:30%}`;

// chapters: [{ path, title, md }]. parse(md) gives cleaned HTML; marks(root, path) draws the journal's symbols;
// figure(kind, source, path) draws a diagram or a board as { svg, alt }, or null to leave its source as text.
export async function makeEpub({ id, title, author, chapters }, { parse, marks, fetchImage, figure }) {
  const fileOf = new Map(chapters.map((c, i) => [c.path, `page-${i + 1}.xhtml`])), images = new Map(), figures = [], pages = [];
  for (const [i, c] of chapters.entries()) {
    const body = new DOMParser().parseFromString(parse(c.md), "text/html").body;
    marks(body, c.path);
    for (const n of [...body.querySelectorAll("*")].reverse()) if (n instanceof HTMLUnknownElement) n.replaceWith(...n.childNodes);      // "<Middle>" in the text is not a tag a reader knows
    for (const box of body.querySelectorAll("input")) box.replaceWith(box.checked ? "☑" : "☐");
    for (const cell of body.querySelectorAll("[align]")) { cell.style.textAlign = cell.getAttribute("align"); cell.removeAttribute("align"); }
    for (const code of body.querySelectorAll("pre > code[class*='language-']")) {
      const kind = /language-(mermaid|typst|blueprint|board)\b/.exec(code.className)?.[1], drawn = kind && figure && await figure(kind, code.textContent, c.path);
      if (!drawn) continue;
      const name = `figure-${figures.length + 1}.svg`, img = body.ownerDocument.createElement("img");
      figures.push({ name, type: "image/svg+xml", bytes: new TextEncoder().encode(drawn.svg) });
      img.setAttribute("src", name); img.setAttribute("alt", drawn.alt); code.parentElement.replaceWith(img);
    }
    for (const n of body.querySelectorAll("*")) for (const a of [...n.attributes]) if (!/^(href|src|alt|title|class|style|start|colspan|rowspan)$/.test(a.name)) n.removeAttribute(a.name);
    for (const img of body.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      if (figures.some((f) => f.name === src)) continue;
      if (!images.has(src)) images.set(src, /^api\/upload\//.test(src) ? await fetchImage(src).then((f) => ({ ...f, name: `image-${images.size + 1}.${f.type.split("/")[1].replace("jpeg", "jpg")}` }), () => null) : null);
      const held = images.get(src);
      if (held) { img.setAttribute("src", held.name); if (!img.hasAttribute("alt")) img.setAttribute("alt", ""); } else img.replaceWith(img.alt || "");      // a picture on another site is not packed
    }
    for (const a of body.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href");
      if (/^(https?:|mailto:)/i.test(href)) continue;
      const target = new URL(href.split("#")[0], "http://x/" + c.path.split("/").map(encodeURIComponent).join("/")), file = fileOf.get(decodeURIComponent(target.pathname.slice(1)));
      file ? a.setAttribute("href", file) : a.replaceWith(...a.childNodes);                       // a link inside the writer means nothing in a reader, unless it is to another page
    }
    const inner = [...body.childNodes].map((n) => new XMLSerializer().serializeToString(n)).join("").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
    pages.push([`page-${i + 1}.xhtml`, page(c.title, (headingOf(c.md) ? "" : `<h1>${xml(c.title)}</h1>`) + inner)]);
  }
  const packed = [...images.values(), ...figures].filter(Boolean), by = author ? `<dc:creator>${xml(author)}</dc:creator>` : "";
  const nav = page("Contents", `<nav epub:type="toc"><h1>Contents</h1><ol>${chapters.map((c, i) => `<li><a href="page-${i + 1}.xhtml">${xml(c.title)}</a></li>`).join("")}</ol></nav>`);
  const cover = page(title, `<div class="title"><h1>${xml(title)}</h1>${author ? `<p>${xml(author)}</p>` : ""}</div>`);
  const ncx = `<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:${id}"/></head><docTitle><text>${xml(title)}</text></docTitle><navMap>${chapters.map((c, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="page-${i + 1}.xhtml"/></navPoint>`).join("")}</navMap></ncx>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="en"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${id}</dc:identifier><dc:title>${xml(title)}</dc:title><dc:language>en</dc:language>${by}<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/><item id="cover" href="title.xhtml" media-type="application/xhtml+xml"/>${pages.map((_, i) => `<item id="p${i + 1}" href="page-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("")}${packed.map((f, i) => `<item id="i${i + 1}" href="${f.name}" media-type="${f.type}"/>`).join("")}</manifest>
<spine toc="ncx"><itemref idref="cover"/><itemref idref="nav"/>${pages.map((_, i) => `<itemref idref="p${i + 1}"/>`).join("")}</spine></package>`;
  const text = (s) => new TextEncoder().encode(s);
  return zip([["mimetype", text("application/epub+zip")], ["META-INF/container.xml", text('<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')],
    ["OEBPS/content.opf", text(opf)], ["OEBPS/nav.xhtml", text(nav)], ["OEBPS/toc.ncx", text(ncx)], ["OEBPS/style.css", text(STYLE)], ["OEBPS/title.xhtml", text(cover)],
    ...pages.map(([name, body]) => ["OEBPS/" + name, text(body)]), ...packed.map((f) => ["OEBPS/" + f.name, f.bytes])]);
}
