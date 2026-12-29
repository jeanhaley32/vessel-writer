// The width of the strip of tools beside a figure's picture: dragged by its edge, or set with the arrow keys there. This
// browser remembers it.
const KEPT = "vwn_figure_rail_w", NARROWEST = 96, WIDEST = 380, MOST = 0.45, STEP_PX = 24;

// `rail` is the strip and `view` what it stands in, beside the picture.
export function sizeRail(rail, view) {
  const grip = Object.assign(document.createElement("div"), { className: "rail-grip", tabIndex: 0, title: "Drag to set the width. Double-click for the usual one." });
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-label", "Width of the tools");
  rail.after(grip);
  const show = (px) => { if (px) view.style.setProperty("--rail-w", px + "px"); else view.style.removeProperty("--rail-w"); };
  const keep = (px) => {
    const width = Math.round(Math.max(NARROWEST, Math.min(WIDEST, view.clientWidth * MOST, px)));
    localStorage.setItem(KEPT, String(width));
    show(width);
  };
  show(Number(localStorage.getItem(KEPT)) || 0);

  grip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const off = rail.getBoundingClientRect().right - e.clientX;      // so that it does not jump to the pointer
    const move = (m) => keep(m.clientX + off - rail.getBoundingClientRect().left);
    grip.addEventListener("pointermove", move);
    for (const end of ["pointerup", "pointercancel"]) grip.addEventListener(end, () => grip.removeEventListener("pointermove", move), { once: true });
  });
  grip.addEventListener("dblclick", () => { localStorage.removeItem(KEPT); show(0); });
  grip.addEventListener("keydown", (e) => {
    const by = { ArrowRight: STEP_PX, ArrowLeft: -STEP_PX }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();      // the arrow keys move boxes elsewhere in the view
    keep(rail.getBoundingClientRect().width + by);
  });
}
