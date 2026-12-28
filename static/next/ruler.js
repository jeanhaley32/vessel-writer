// The width ruler: two ticks over the top of the page where the text column ends, dragged to set how wide it is and
// double-clicked to go back to the usual width. They are always there, faint, as on the current writer.
import { NARROWEST, setColumn } from "./appearance.js?v=n4R";

const PAD = 24, FULL_SNAP = 16;      // a tick dragged this near the page's edge means full width
const FLASH_MS = 1600;
const TITLE = "Drag to set the text width. Double-click to reset.";

export class Ruler {
  #main; #editor; #preview; #watch = new ResizeObserver(() => this.#place()); #flashing = 0;
  #bar = document.createElement("div"); #ticks;      // the bar and ticks are styled by style.css, as the current writer's are

  constructor(main, { editor, preview }) {
    this.#main = main; this.#editor = editor; this.#preview = preview;
    this.#bar.id = "measure-ruler";
    this.#bar.hidden = true;
    this.#ticks = [-1, 1].map((side) => this.#tick(side));
    this.#bar.append(...this.#ticks);
    main.append(this.#bar);
    for (const el of [main, editor, preview]) this.#watch.observe(el);
    new MutationObserver(() => this.#place()).observe(editor, { childList: true });      // another document, another scroller
    // the Width choice and the kept width arrive as attributes of the root, from this page or the other
    new MutationObserver(() => this.#place()).observe(document.documentElement, { attributes: true });
  }

  // Points the ticks out.
  flash() {
    clearTimeout(this.#flashing);
    this.#bar.classList.add("flash");
    this.#flashing = setTimeout(() => this.#bar.classList.remove("flash"), FLASH_MS);
  }

  // The page under the ruler: the rendered view when it shows, else the editor. Its client box, so that a scrollbar does
  // not move the centre the text is centred on.
  #page() {
    const el = this.#preview.hidden ? this.#editor.querySelector(".cm-scroller") : this.#preview;
    if (!el) return null;      // no document
    const { left, top } = el.getBoundingClientRect(), width = el.clientWidth;
    return width ? { el, left: left + el.clientLeft, top: top + el.clientTop, width, clamp: Math.max(0, width / 2 - PAD) } : null;
  }

  #place() {
    const page = this.#page();
    this.#bar.hidden = !page;
    if (!page) return;
    this.#watch.observe(page.el);      // a newly opened document has a new scroller
    const css = getComputedStyle(document.documentElement), measure = css.getPropertyValue("--measure").trim();
    const px = parseFloat(measure) * (measure.endsWith("rem") ? parseFloat(css.fontSize) : 1);
    const half = document.documentElement.dataset.width === "full" ? page.clamp : Math.min(px / 2, page.clamp);
    const main = this.#main.getBoundingClientRect();
    Object.assign(this.#bar.style, { left: page.left - main.left + "px", top: page.top - main.top + "px", width: page.width + "px" });
    for (const tick of this.#ticks) tick.style.left = page.width / 2 + Number(tick.dataset.side) * half + "px";
  }

  #tick(side) {
    const tick = document.createElement("div");
    Object.assign(tick, { className: "measure-tick", title: TITLE });
    tick.dataset.side = side;
    tick.addEventListener("pointerdown", (e) => { e.preventDefault(); tick.setPointerCapture(e.pointerId); tick.classList.add("dragging"); });
    tick.addEventListener("pointermove", (e) => {
      const page = tick.hasPointerCapture(e.pointerId) && this.#page();
      if (!page) return;
      const half = Math.abs(e.clientX - (page.left + page.width / 2));
      if (half >= page.clamp - FULL_SNAP) setColumn("full");
      else setColumn("centered", Math.max(NARROWEST, Math.round(half * 2)));
      this.#place();
    });
    const release = () => tick.classList.remove("dragging");      // the capture ends by itself
    tick.addEventListener("pointerup", release);
    tick.addEventListener("pointercancel", release);
    tick.addEventListener("dblclick", () => { setColumn("centered", null); this.#place(); });
    return tick;
  }
}
