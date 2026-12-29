// The figures a markdown document embeds, ![caption](figures/name.typ), drawn in its rendered view with the caption
// under the picture. A click opens the figure. Each follows its figure: when that is written to, it is drawn again.
import { Picture } from "./figure-draw.js?v=n4J";
import { figureTarget } from "./figure-store.js?v=n1K";

function make(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

export class FigureEmbeds {
  #store; #open;
  #embeds = new WeakMap();      // element → { path, at, picture, note }; only what was made here is drawn into

  // `onOpen(path)` opens the figure that was clicked.
  constructor(store, { onOpen }) {
    this.#store = store; this.#open = onOpen;
    store.addEventListener("changed", () => document.querySelectorAll(".next-figure").forEach((el) => this.#update(el)));
  }

  // The nodes of cleaned `html`, a figure's picture without its address, so that nothing is asked for under it. The
  // element stays what it was until draw(), for the source map to count.
  prepare(html) {
    const box = document.implementation.createHTMLDocument("").createElement("div");      // nothing in it loads
    box.innerHTML = html;
    for (const img of box.querySelectorAll("img")) {
      const path = figureTarget(img.getAttribute("src"));
      img.removeAttribute("data-figure");
      if (!path) continue;
      for (const name of ["src", "srcset"]) img.removeAttribute(name);
      img.dataset.figure = path;
    }
    return [...box.childNodes];
  }

  // Puts the pictures in under `root`: what prepare() left, and in the panel a link opens, pictures still with an address.
  draw(root) {
    for (const img of root.querySelectorAll("img")) {
      const path = img.dataset.figure ?? figureTarget(img.getAttribute("src"));
      if (!path) continue;
      const el = make("span", "next-figure"), host = make("span", "figure-host"), note = make("span", "figure-note");
      const caption = img.getAttribute("alt") || "";
      for (const [name, value] of Object.entries(img.dataset)) if (name !== "figure") el.dataset[name] = value;      // the source map's lines
      el.append(host, note, ...(caption ? [make("span", "figure-caption", caption)] : []));
      if (!img.closest("a")) {
        Object.assign(el, { tabIndex: 0, title: "Open the figure" });
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", `Figure: ${caption || path}. Open it`);
        const open = (e) => { e.preventDefault(); el.closest("dialog")?.close(); this.#open(path); };
        el.onclick = open;
        el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") open(e); };
      }
      const picture = new Picture(host, {
        onDrawn: () => { el.classList.remove("unmade"); note.textContent = ""; },
        onFailed: () => { el.classList.add("unmade"); note.textContent = `The figure ${path} could not be drawn.`; },
      });
      this.#embeds.set(el, { path, at: null, picture, note });
      img.replaceWith(el);
      this.#update(el);
    }
  }

  #update(el) {
    const embed = this.#embeds.get(el);
    if (!embed || !this.#store.loaded) return;
    const { path, picture, note } = embed, at = this.#store.at(path) ?? "missing";
    if (at === embed.at) return;
    embed.at = at;
    el.classList.toggle("unmade", at === "missing");
    note.textContent = at === "missing" ? `There is no figure ${path}.` : "";
    if (at === "missing") { picture.clear(); return; }
    // at once when it can be: a view that is drawn again keeps its height, and so its place
    const known = this.#store.held(path);
    if (known !== undefined) { picture.draw(known); return; }
    this.#store.source(path).then((source) => { if (embed.at === at) picture.draw(source); }, () => {
      embed.at = null;      // asked again with the next change
      el.classList.add("unmade");
      note.textContent = `The figure ${path} could not be read.`;
    });
  }
}
