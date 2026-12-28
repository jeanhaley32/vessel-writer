// The width ruler: two ticks over the top of the page where the text column ends, dragged to set how wide it is and
// double-clicked to go back to the usual width. Appearance asks for it; Escape or a click elsewhere puts it away.
import { NARROWEST, setColumn } from "./appearance.js?v=n3r";

const PAD = 24, FULL_SNAP = 16;      // a tick dragged this near the page's edge means full width
const TITLE = "Drag to set the text width. Double-click to reset.";

export class Ruler {
  #main; #editor; #preview; #watch = new ResizeObserver(() => this.#place());
  #bar = document.createElement("div"); #ticks;      // the bar and ticks are styled by style.css, as the current writer's are

  constructor(main, { editor, preview }) {
    this.#main = main; this.#editor = editor; this.#preview = preview;
    this.#bar.id = "measure-ruler";
    this.#bar.hidden = true;
    this.#ticks = [-1, 1].map((side) => this.#tick(side));
    this.#bar.append(...this.#ticks);
    main.append(this.#bar);
  }

  show() {
    this.#bar.hidden = false;
    for (const el of [this.#main, this.#editor, this.#preview]) this.#watch.observe(el);
    document.addEventListener("pointerdown", this.#elsewhere, true);
    window.addEventListener("keydown", this.#escape, true);      // ahead of the editor's keys and of leaving the full page
    window.addEventListener("storage", this.#again);
    this.#place();
  }

  hide() {
    this.#bar.hidden = true;
    this.#watch.disconnect();
    document.removeEventListener("pointerdown", this.#elsewhere, true);
    window.removeEventListener("keydown", this.#escape, true);
    window.removeEventListener("storage", this.#again);
  }

  #elsewhere = (e) => { if (!this.#bar.contains(e.target)) this.hide(); };
  #escape = (e) => {
    if (e.key !== "Escape" || document.querySelector('[data-slot$="-content"][data-open]')) return;      // an open menu closes first
    e.preventDefault(); e.stopPropagation();
    this.hide();
  };
  #again = () => this.#place();

  // The page under the ruler: the rendered view when it shows, else the editor. Its client box, so that a scrollbar does
  // not move the centre the text is centred on.
  #page() {
    const el = this.#preview.hidden ? this.#editor.querySelector(".cm-scroller") || this.#editor : this.#preview;
    const { left, top } = el.getBoundingClientRect(), width = el.clientWidth;
    return width ? { el, left: left + el.clientLeft, top: top + el.clientTop, width, clamp: Math.max(0, width / 2 - PAD) } : null;
  }

  #place() {
    const page = this.#page();
    if (!page || this.#bar.hidden) return;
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
