// The tables of the rendered view, as on the current writer: each top-level table gets a row of controls (cell text wrapped,
// or clipped to one line that opens the whole of it; widen; reset) and columns a reader can drag. The choices are kept under
// the current writer's keys, by document and table position, so a table looks the same in both. Nothing here puts text in the
// article (labels are CSS content, names are attributes): comments are placed by its text.

const key = (kind, path, n) => `vw_${kind}:${path}:${n}`;
const unstored = new Map();      // what could not be stored, so a re-render still finds it
function read(k) {
  try { return localStorage.getItem(k); } catch { return unstored.get(k) ?? null; }
}
function write(k, value) {
  try { if (value == null) localStorage.removeItem(k); else localStorage.setItem(k, value); }
  catch { if (value == null) unstored.delete(k); else unstored.set(k, value); }
}

const COL_MIN = 48, COL_MAX = 4000, COL_STEP = 16;
const within = (width) => Math.min(COL_MAX, Math.max(COL_MIN, Math.round(width)));
// A width for each column, null for one left automatic; null altogether when none was dragged.
function storedWidths(k, count) {
  try {
    const cols = JSON.parse(read(k));
    if (!Array.isArray(cols) || cols.length !== count) return null;
    const widths = cols.map((w) => (typeof w === "number" && isFinite(w) ? within(w) : null));
    return widths.some((w) => w != null) ? widths : null;
  } catch { return null; }
}
const storeWidths = (k, cols) => write(k, cols?.some((w) => w != null) ? JSON.stringify(cols) : null);

const headCells = (table) => [...(table.tHead?.rows[0] || table.rows[0] || { cells: [] }).cells];
const columnName = (table, index) => (headCells(table)[index]?.textContent || "").trim().slice(0, 60);
const widthOf = (cell) => Math.round(cell.getBoundingClientRect().width);
const isClipped = (cell) => cell.scrollWidth > cell.clientWidth + 1;

// The widths each column would take on its own, measured with the set ones lifted.
function naturalWidths(table) {
  const heads = headCells(table), set = heads.map((th) => th.style.width), fixed = table.classList.contains("fixed"), width = table.style.width;
  table.classList.remove("fixed"); table.style.width = ""; heads.forEach((th) => { th.style.width = ""; });
  const natural = heads.map(widthOf);
  heads.forEach((th, i) => { th.style.width = set[i]; });
  table.classList.toggle("fixed", fixed); table.style.width = width;
  return natural;
}

// Fixed layout takes its column widths from the head row; a column left automatic keeps the width it has on its own.
function applyWidths(table, cols) {
  const heads = headCells(table);
  if (!cols?.some((w) => w != null) || cols.length !== heads.length) {
    table.classList.remove("fixed"); table.style.width = "";
    heads.forEach((th) => { th.style.width = ""; });
    return;
  }
  const own = cols.some((w) => w == null) ? naturalWidths(table) : [];
  const widths = cols.map((w, i) => w ?? Math.max(COL_MIN, own[i]));
  heads.forEach((th, i) => { th.style.width = widths[i] + "px"; });
  table.style.width = widths.reduce((a, b) => a + b, 0) + "px";
  table.classList.add("fixed");
}

function make(tag, className, attributes = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

export class Tables {
  #article; #popover; #content;
  #cell = null;            // the cell whose whole text is on show
  #at = null;              // and where on the screen it was then
  #drag = null;            // the column being dragged: { grip, x, from, cols }
  #watch; #toFit = new Set(); #scrolled = null;

  // `article` is the rendered view. Everything that is listened for once is set up here, however often it is drawn.
  constructor(article) {
    this.#article = article;
    this.#watch = new ResizeObserver((entries) => entries.forEach(({ target }) => this.#queueFit(target.closest(".table-wrap"))));
    this.#setUpPopover();
    article.addEventListener("click", (e) => {
      const cell = this.#cellAt(e.target);
      if (!cell || e.target.closest("a, .col-grip")) return;
      const selection = getSelection();
      if (!selection.isCollapsed && cell.contains(selection.anchorNode)) return;      // a drag that selected text
      this.#press(cell);
    });
    article.addEventListener("keydown", (e) => {
      if ((e.key !== "Enter" && e.key !== " ") || this.#cellAt(e.target) !== e.target) return;
      e.preventDefault();
      this.#press(e.target);
    });
    // It goes when its cell moves. A scroll that ended before the press is only heard of after it, so the place is compared.
    document.addEventListener("scroll", () => {
      if (!this.#cell) return;
      const { left, top } = this.#cell.getBoundingClientRect();
      if (Math.abs(left - this.#at.left) > 1 || Math.abs(top - this.#at.top) > 1) this.close();
    }, { capture: true, passive: true });
    window.addEventListener("resize", () => this.close());
  }

  // A column is being dragged. A grip that left the page no longer counts: its release will never be heard.
  get dragging() { return !!this.#drag?.grip.isConnected; }

  // The article is about to be drawn again, with these tables or without.
  leave() {
    this.close();
    this.#watch.disconnect();
    const scrolled = [...this.#article.querySelectorAll(":scope > .table-wrap > .table-scroll")].map((s) => [s.scrollLeft, s.scrollTop]);
    this.#scrolled = { path: this.#article.dataset.path, at: scrolled };
  }

  // The article holds the document at `path` as markdown just drawn.
  draw(path) {
    const wraps = [...this.#article.querySelectorAll(":scope > table")].map((table, n) => this.#wrap(table, path, n));
    for (const wrap of wraps) {
      this.#fit(wrap);
      this.#watch.observe(wrap);
      this.#watch.observe(wrap.querySelector("table"));
    }
    if (this.#scrolled?.path !== path) return;
    wraps.forEach((wrap, i) => {
      const scroller = wrap.querySelector(".table-scroll"), [left, top] = this.#scrolled.at[i] ?? [0, 0];
      scroller.scrollLeft = left; scroller.scrollTop = top;
    });
  }

  // ---- one table ----
  #wrap(table, path, n) {
    const wideKey = key("wide_table", path, n), modeKey = key("table_mode", path, n), colsKey = key("table_cols", path, n);
    const wrap = make("div", "table-wrap"), scroller = make("div", "table-scroll");
    const controls = make("div", "table-ctl", { role: "group", "aria-label": "Table display" });
    const clip = read(modeKey) === "clip", wide = read(wideKey) === "1";
    wrap.classList.toggle("clip", clip);
    wrap.classList.toggle("wide", wide);

    const modes = make("ui-segmented-control", "table-modes", { "aria-label": "Cell text", "default-value": clip ? "clip" : "wrap" });
    for (const [value, label] of [["wrap", "Wrap cell text"], ["clip", "Clip cell text to one line"]]) {
      modes.append(make("ui-segmented-control-item", `table-mode-btn table-${value}-btn`, { value, "aria-label": label }));
    }
    modes.addEventListener("valuechange", (e) => {
      const clipped = e.detail.value === "clip";
      wrap.classList.toggle("clip", clipped);
      write(modeKey, clipped ? "clip" : null);
      this.close();
      this.#fit(wrap);
    });

    const widen = make("ui-toggle", "", wide ? { "default-pressed": "" } : {});
    const widenButton = make("button", "table-wide-btn", { type: "button", "aria-label": "Widen table" });
    const titleWiden = (on) => { widenButton.title = on ? "Fit this table to the text column" : "Show this table at full width"; };
    titleWiden(wide);
    widen.append(widenButton);
    widen.addEventListener("pressedchange", (e) => {
      const on = e.detail.value === true;
      wrap.classList.toggle("wide", on);
      write(wideKey, on ? "1" : null);
      titleWiden(on);
      this.#fit(wrap);
    });

    const reset = make("button", "table-reset-btn", { type: "button", "aria-label": "Reset column widths" });
    reset.hidden = true;
    controls.append(modes, widen, reset);

    let cols = storedWidths(colsKey, headCells(table).length);
    const setWidths = (next) => {
      cols = next;
      applyWidths(table, cols);
      storeWidths(colsKey, cols);
      this.#fit(wrap);
    };
    reset.onclick = () => setWidths(null);
    table.replaceWith(wrap);
    scroller.append(table);
    wrap.append(controls, scroller);
    headCells(table).forEach((th, i) => this.#addGrip(table, th, i, () => cols, setWidths));
    if (cols) applyWidths(table, cols);
    return wrap;
  }

  // The handle at a column's right edge: empty, so it adds nothing to the text.
  #addGrip(table, th, i, widths, setWidths) {
    const label = `Resize column ${columnName(table, i) || i + 1}`;
    const grip = make("span", "col-grip", { role: "separator", "aria-orientation": "vertical", "aria-label": label });
    grip.tabIndex = 0;
    th.append(grip);
    const tell = () => { grip.setAttribute("aria-valuenow", widthOf(th)); grip.setAttribute("aria-valuemin", COL_MIN); };
    // The first change fixes every column at the width it has now, so the others stay where they are.
    const current = () => (widths()?.every((w) => w != null) ? widths().slice() : headCells(table).map(widthOf));
    const resize = (all, width) => { all[i] = within(width); setWidths(all); tell(); };
    const move = (e) => { if (this.#drag?.grip === grip) resize(this.#drag.cols, this.#drag.from + e.clientX - this.#drag.x); };
    grip.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      this.close();
      grip.setPointerCapture(e.pointerId);
      this.#drag = { grip, x: e.clientX, from: widthOf(th), cols: current() };
      grip.classList.add("dragging");
    });
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", move);
    grip.addEventListener("lostpointercapture", () => { this.#drag = null; grip.classList.remove("dragging"); });      // released or cancelled
    grip.addEventListener("click", (e) => e.stopPropagation());
    grip.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const cols = widths()?.slice();
      if (!cols) return;
      cols[i] = null;
      setWidths(cols);
    });
    grip.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? COL_STEP : e.key === "ArrowLeft" ? -COL_STEP : 0;
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      resize(current(), widthOf(th) + step);
    });
    grip.addEventListener("focus", tell);
  }

  // What depends on the size it came out: whether it scrolls, and which cells are cut off (only those can be focused).
  #fit(wrap) {
    if (!wrap.isConnected) return;
    const table = wrap.querySelector("table"), size = table.getBoundingClientRect();
    const tall = size.height > innerHeight * (wrap.classList.contains("tall") ? 0.62 : 0.7);      // two marks, so it cannot flicker between them
    wrap.classList.toggle("hscroll", size.width > wrap.clientWidth + 1);
    wrap.classList.toggle("tall", tall);
    const clip = wrap.classList.contains("clip");
    for (const cell of table.querySelectorAll("td, th")) {
      if (clip && isClipped(cell)) { if (!cell.hasAttribute("tabindex")) cell.tabIndex = 0; }
      else if (cell.hasAttribute("tabindex")) { cell.removeAttribute("tabindex"); if (cell === this.#cell) this.close(); }
    }
    wrap.querySelector(".table-reset-btn").hidden = !table.classList.contains("fixed");
  }

  // Once a frame: fitting inside the observer's own call would set it off again.
  #queueFit(wrap) {
    if (!wrap) return;
    this.#toFit.add(wrap);
    if (this.#toFit.size > 1) return;
    requestAnimationFrame(() => { const all = [...this.#toFit]; this.#toFit.clear(); all.forEach((w) => this.#fit(w)); });
  }

  // ---- a clipped cell's whole text ----
  #setUpPopover() {
    this.#popover = make("ui-popover");
    this.#content = make("ui-popover-content", "table-pop", { align: "start", "final-focus": "none" });
    this.#content.hidden = true;
    this.#content.tabIndex = -1;
    this.#popover.append(this.#content);
    document.body.append(this.#popover);
    this.#popover.addEventListener("openchange", (e) => {
      if (e.detail.value) return;
      // A press on the cell it hangs from is that cell's click, which closes it: dismissed here, the click would open it again.
      if (this.#cell?.contains(e.detail.event?.target)) e.preventDefault();
      else this.#closed(this.#content.contains(document.activeElement));
    });
    // Escape closes this and nothing more: left to travel, it would also leave the full page.
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !this.#cell) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.close();
    }, true);
  }

  #cellAt(target) {
    const cell = target.closest?.(".table-wrap.clip :is(td, th)");
    return cell && this.#article.contains(cell) ? cell : null;
  }

  #press(cell) {
    if (cell === this.#cell) this.close();
    else if (isClipped(cell)) this.#open(cell);
  }

  // Others write these documents, so only the cell's text goes in, none of its elements.
  #open(cell) {
    this.close();
    const name = columnName(cell.closest("table"), cell.cellIndex);
    this.#content.textContent = cell.innerText.trim();
    this.#content.setAttribute("aria-label", name ? `Cell text, ${name}` : "Cell text");
    cell.setAttribute("aria-expanded", "true");
    this.#cell = cell;
    this.#at = cell.getBoundingClientRect();
    this.#popover.api.open({ anchor: cell });
  }

  close() {
    if (!this.#cell) return;
    const focused = this.#content.contains(document.activeElement);      // asked first: hiding it loses the focus
    this.#popover.open = false;
    this.#closed(focused);
  }

  // Focus that was in the popover goes back to the cell it hung from.
  #closed(focused) {
    const cell = this.#cell;
    if (!cell) return;
    this.#cell = null;
    cell.removeAttribute("aria-expanded");
    if (focused && cell.isConnected) cell.focus({ preventScroll: true });
  }
}
