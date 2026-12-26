// The figures of a book: a ```mermaid, ```typst, ```blueprint or ```board fence drawn as the page draws it, then written as
// an SVG that stands alone. A reader has none of the page's styles, so each element carries its own, and the HTML labels
// mermaid makes become lines of SVG text. figure(kind, source, path) gives { svg, alt }, or null when it cannot be drawn.

const NS = "http://www.w3.org/2000/svg", WIDTH = 700;
const PAINT = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "marker-start", "marker-mid", "marker-end"];
const TYPE = ["font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing"];
const PLAIN = { "fill-opacity": "1", "fill-rule": "nonzero", stroke: "none", "stroke-opacity": "1", "stroke-dasharray": "none", "stroke-linecap": "butt", "stroke-linejoin": "miter", opacity: "1",
  "marker-start": "none", "marker-mid": "none", "marker-end": "none", "font-style": "normal", "text-anchor": "start", "dominant-baseline": "auto", "letter-spacing": "normal" };
const clear = (colour) => !colour || colour === "transparent" || /^rgba\(.*, 0\)$/.test(colour);
const measure = document.createElement("canvas").getContext("2d");
const make = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
const round = (n) => String(+n.toFixed(2));

// the HTML in a foreignObject, as text lines where the browser put them
function labelOf(box) {
  const g = make("g", {}), back = box.parentNode.getScreenCTM().inverse();
  const at = (x, y) => new DOMPoint(x, y).matrixTransform(back);
  for (const el of box.querySelectorAll("*")) {
    const colour = getComputedStyle(el).backgroundColor, r = el.getBoundingClientRect();
    if (clear(colour) || !r.width) continue;
    const a = at(r.left, r.top), b = at(r.right, r.bottom);
    g.append(make("rect", { x: round(a.x), y: round(a.y), width: round(b.x - a.x), height: round(b.y - a.y), fill: colour }));
  }
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), range = document.createRange();
  while (walk.nextNode()) {
    const text = walk.currentNode, style = getComputedStyle(text.parentElement);
    let line = null;
    const lines = [];
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i); range.setEnd(text, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      if (!line || Math.abs(r.top - line.top) > r.height / 2) lines.push(line = { top: r.top, left: r.left, right: r.right, height: r.height, text: "" });
      line.text += text.data[i]; line.right = Math.max(line.right, r.right);
    }
    measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const m = measure.measureText("x"), rise = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    for (const l of lines) {
      if (!l.text.trim()) continue;
      const a = at((l.left + l.right) / 2, l.top + l.height * rise);      // centred on where it was, so another font stays in its box
      const t = make("text", { x: round(a.x), y: round(a.y), fill: style.color, "text-anchor": "middle" }, l.text.replace(/\s+/g, " ").trim());
      for (const p of ["font-family", "font-size", "font-weight", "font-style"]) t.setAttribute(p, style.getPropertyValue(p));
      g.append(t);
    }
  }
  return g;
}

function copy(live) {
  if (live.nodeType === 3) return document.createTextNode(live.data);
  if (live.nodeType !== 1 || live.localName === "style") return null;
  if (live.localName === "foreignObject") return labelOf(live);
  const style = getComputedStyle(live), out = live.cloneNode(false), written = /^(text|tspan)$/.test(live.localName);
  if (style.display === "none" && !live.closest("defs, marker, symbol, clipPath, mask, pattern")) return null;
  for (const name of ["class", "style", "tabindex", "role"]) out.removeAttribute(name);
  for (const a of [...out.attributes]) if (/^(data|aria)-/.test(a.name)) out.removeAttribute(a.name);
  if (!/^(svg|defs|marker|symbol|clipPath|mask|pattern|linearGradient|radialGradient|stop|title|desc|image|use)$/.test(live.localName)) {
    const above = getComputedStyle(live.parentElement);
    for (const p of written ? [...PAINT, ...TYPE] : live.localName === "g" ? ["opacity"] : PAINT) {
      const value = style.getPropertyValue(p).replace(/url\("?[^)"]*#([^)"]+)"?\)/g, "url(#$1)");
      // a plain value is left out, unless what is above it is not plain and would be inherited
      value && (value !== PLAIN[p] || (p !== "opacity" && above.getPropertyValue(p) !== value)) ? out.setAttribute(p, value) : out.removeAttribute(p);
    }
    if (style.visibility === "hidden") out.setAttribute("visibility", "hidden");
  }
  for (const child of live.childNodes) { const c = copy(child); if (c) out.append(c); }
  if (live.localName === "text" && /^stroke/.test(style.paintOrder) && style.stroke !== "none") {      // a halo: few readers know paint-order, so it is its own copy, behind
    const halo = out.cloneNode(true), both = make("g", {});
    for (const n of [out, ...out.querySelectorAll("*")]) n.setAttribute("stroke", "none");
    both.append(halo, out);
    return both;
  }
  return out;
}

export function standAlone(svg, paper) {
  const out = copy(svg), drawn = svg.getBoundingClientRect(), given = svg.viewBox.baseVal;
  const [x, y, w, h] = given && given.width ? [given.x, given.y, given.width, given.height] : [0, 0, drawn.width, drawn.height];
  if (!(w > 0 && h > 0)) return null;
  for (const [k, v] of Object.entries({ viewBox: `${x} ${y} ${w} ${h}`, width: round(w), height: round(h) })) out.setAttribute(k, v);
  if (!clear(paper)) out.prepend(make("rect", { x, y, width: w, height: h, fill: paper }));      // a dark theme's figure keeps its ground
  return '<?xml version="1.0" encoding="utf-8"?>\n' + new XMLSerializer().serializeToString(out);
}

const post = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`error ${r.status}`); return r.json(); };
const theme = () => document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

async function draw(kind, source, path, host) {
  const D = window.vesselDiagrams;
  if (kind === "mermaid") {
    await D.loadMermaid();
    const drawn = await D.render(source);
    if (drawn.error) return null;
    D.mount(host, drawn);
    return { svg: drawn.svg, alt: "Diagram" };
  }
  if (kind === "typst" || kind === "blueprint") {
    const drawn = D.cleanSvg((await post(`api/${kind}/render`, { source, theme: theme() })).svg);
    D.mount(host, drawn);
    return { svg: drawn.svg, alt: kind === "typst" ? "Figure" : "Blueprint" };
  }
  const ref = window.vesselBoardEmbed.parse(source);
  if (ref.error) return null;
  const r = await fetch(`api/board/embed?path=${encodeURIComponent(ref.path || path)}&board=${encodeURIComponent(ref.board)}`), board = r.ok && await r.json();
  if (!board || !board.exists || !board.ops.length) return null;
  return { svg: window.vesselBoardRender.renderInto(host, board.ops, WIDTH).svg, alt: `Board: ${ref.board}` };
}

export async function figure(kind, source, path) {
  const host = document.createElement("div");
  host.className = "board-embed-view"; host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${WIDTH}px`;
  document.body.append(host);                    // it has to be laid out to be measured
  try {
    const drawn = await draw(kind, source, path, host);
    const svg = drawn && standAlone(drawn.svg, getComputedStyle(document.getElementById("editor") || document.body).backgroundColor);
    return svg && { svg, alt: drawn.alt };
  } catch (e) { console.warn("a figure was left as text:", e); return null; }
  finally { host.remove(); }
}
