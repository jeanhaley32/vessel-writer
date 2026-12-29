// A figure's picture: a Typst source drawn into `host` by typst-figures.js, as a ```typst block is, so it is cleaned,
// cached and redrawn for a new theme the same way. The picture on show stays until the next one has been drawn, and
// when the next one cannot be.
export class Picture {
  #host; #options;
  #shown = null; #waiting = null;      // layers, each holding one figure

  // `onDrawn(figure, source)` hears of each new drawing, `onFailed(message, source)` of one that could not be made.
  // With `viewer`, a click opens the full-screen view; with `parts`, the drawing says which box and arrow is which.
  // `wanted(source)` is asked when a drawing is ready: false, and it is dropped, the one on show staying.
  constructor(host, { viewer = false, parts = false, wanted = () => true, onDrawn = () => {}, onFailed = () => {} } = {}) {
    this.#host = host; this.#options = { viewer, parts, wanted, onDrawn, onFailed };
  }

  draw(source) {
    const { viewer, parts, wanted, onDrawn, onFailed } = this.#options;
    this.#waiting?.remove();
    const layer = this.#waiting = document.createElement("div"), pre = document.createElement("pre"), code = document.createElement("code");
    layer.className = this.#shown ? "figure-layer waiting" : "figure-layer";      // waiting: laid over the one on show, unseen
    code.className = "language-typst";
    code.textContent = source;
    pre.append(code);
    layer.append(pre);
    this.#host.append(layer);      // in the page first: it is drawn when it can be seen
    window.vesselTypst?.renderIn(layer, { viewer, parts });
    const figure = layer.querySelector(".typst-figure");
    const settle = () => {
      const state = figure?.dataset.state;
      if (layer === this.#waiting && state && state !== "pending" && !wanted(source)) {
        this.#waiting = null;
        layer.remove();
      } else if (layer === this.#waiting && state === "done") {
        const old = this.#shown, top = old?.scrollTop ?? 0, left = old?.scrollLeft ?? 0;
        this.#waiting = null;
        this.#shown = layer;
        layer.classList.remove("waiting");
        old?.remove();
        layer.scrollTop = top;
        layer.scrollLeft = left;
        onDrawn(figure, source);
      } else if (layer === this.#waiting && (state === "failed" || !figure)) {
        this.#waiting = null;
        layer.remove();
        onFailed(figure?.querySelector(".typst-error-msg")?.textContent ?? "figures cannot be drawn on this page", source);
      } else if (layer === this.#shown && state === "done") onDrawn(figure, source);      // drawn again, for another theme
    };
    if (figure) new MutationObserver(settle).observe(figure, { attributes: true, attributeFilter: ["data-state", "data-theme"] });
    settle();
  }

  clear() {
    this.#waiting?.remove();
    this.#shown?.remove();
    this.#waiting = this.#shown = null;
  }
}
