// Wren m20-docs-auto: the document list's two settings, its text size (at the end) and folding into the left side. With "Slide sidebar in and out" ticked in the View menu,
// the list sits off the page until the mouse comes to the left edge (or the tab there is tapped), and goes back when the
// mouse leaves it. It stays out while something in it is in use: a menu, a name being typed, the width being dragged, a
// document being moved. The choice is this device's own. A phone and an upright tablet have a drawer already, and keep it.
(() => {
  const $ = (s) => document.querySelector(s), body = document.body, KEY = "vw_docs_auto", NEAR = 28, IN_MS = 90, OUT_MS = 380;
  const drawer = matchMedia("(max-width: 760px), (any-pointer: coarse) and (min-width: 761px) and (max-width: 1024px)");
  const sidebar = $("#sidebar"), full = $('#m-view [data-act="full"]');
  if (!sidebar || !full) return;
  let wanted = localStorage.getItem(KEY) === "1", timer = null, going = "", dragging = false;

  const edge = document.createElement("button");
  edge.type = "button"; edge.id = "wren-docs-edge"; edge.title = "Documents"; edge.setAttribute("aria-label", "Show the document list"); edge.setAttribute("aria-controls", "sidebar");
  sidebar.after(edge);
  const item = full.cloneNode(true);
  item.dataset.act = "auto"; item.querySelector("kbd")?.remove(); item.lastChild.data = "Slide sidebar in and out"; item.title = "The document list hides in the left side until the mouse comes near";
  full.before(item);

  const on = () => body.classList.contains("docs-auto"), out = () => body.classList.contains("docs-out");
  const cancel = () => { clearTimeout(timer); timer = null; going = ""; };
  function show(yes) { cancel(); if (yes !== out()) { body.classList.toggle("docs-out", yes); edge.setAttribute("aria-expanded", String(yes)); } }
  function soon(yes) {
    if (going === String(yes)) return;
    cancel(); if (yes === out()) return;
    going = String(yes); timer = setTimeout(() => { if (!yes && busy()) return cancel(); show(yes); }, yes ? IN_MS : OUT_MS);
  }
  const busy = () => dragging || body.classList.contains("col-resizing") || !!$(".row-menu:not([hidden]), .ws-menu:not([hidden])") || (sidebar.contains(document.activeElement) && document.activeElement.matches("input, textarea"));
  function apply() {
    const use = wanted && !drawer.matches;
    body.classList.toggle("docs-auto", use); item.setAttribute("aria-checked", String(wanted)); item.hidden = drawer.matches;
    if (!use) show(false);
  }

  item.addEventListener("click", () => {
    wanted = !wanted; localStorage.setItem(KEY, wanted ? "1" : "0");
    if (wanted) body.classList.remove("zen");               // "Hide sidebar" would hide the edge as well
    apply();
  });
  edge.addEventListener("click", () => show(true));         // a tap, or Enter
  document.addEventListener("pointermove", (e) => {
    if (!on() || e.pointerType === "touch" || body.classList.contains("zen") || body.classList.contains("writer-full")) return;
    const r = sidebar.getBoundingClientRect(), beside = e.clientY >= r.top && e.clientY <= r.bottom;
    if (!out()) { if (e.buttons || !beside || e.clientX > 10) { if (going === "true") cancel(); } else soon(true); }
    else if (e.clientX <= r.right + NEAR && beside) { if (going === "false") cancel(); }
    else if (!busy()) soon(false);
  }, { passive: true });
  document.addEventListener("dragstart", (e) => { dragging = sidebar.contains(e.target); });
  document.addEventListener("dragend", () => { dragging = false; });
  document.addEventListener("pointerdown", (e) => { if (on() && out() && e.pointerType === "touch" && !e.target.closest("#sidebar, #wren-docs-edge, .menu")) show(false); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && on() && out() && !busy()) { show(false); edge.focus(); } });
  drawer.addEventListener("change", apply);
  apply();

  // ---- the list's text size, in the Appearance menu: a share of the design's, so folders stay smaller than documents ----
  const SIZE = "vw_docs_fs", STEPS = [85, 100, 115, 130, 150, 175], shown = $("#fs-docs");
  let size = STEPS.includes(+localStorage.getItem(SIZE)) ? +localStorage.getItem(SIZE) : 100;
  const paint = () => { body.style.setProperty("--docs-scale", size / 100); if (shown) shown.textContent = size + "%"; };
  $("#m-appearance")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-docs-fs]"); if (!b) return;
    size = STEPS[Math.max(0, Math.min(STEPS.length - 1, STEPS.indexOf(size) + +b.dataset.docsFs))];
    localStorage.setItem(SIZE, size); paint();
  });
  paint();
})();
