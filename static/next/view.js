// The View menu: how much of the writer is on the page (the list and its details, the whole page for the document, Focus,
// the whole screen), the features that are switched on, the keyboard shortcuts, and a download of everything.
import { download } from "./download.js?v=n1";

const KEPT = { full: "vwn_full", focus: "vwn_focus" };

export class View {
  #menu; #panes; #notice; #features = null;
  #kept = {};      // switches other parts keep: name → { is(), set(on) }

  // els: menu, features (the dialog), keys (the dialog). `settle()` resolves when what is typed is on the server.
  constructor(els, { panes, notice, settle, slide, slideRight, files }) {
    this.#menu = els.menu; this.#panes = panes; this.#notice = notice; this.slide = slide; this.slideRight = slideRight; this.files = files;
    this.features = els.features; this.settle = settle;
    for (const item of els.menu.querySelectorAll("ui-menu-checkbox-item")) {
      item.addEventListener("checkedchange", (e) => queueMicrotask(() => this.set(item.getAttribute("value"), e.detail.value === true)));
    }
    els.menu.addEventListener("openchange", (e) => { if (e.detail.value) this.#mark(); });
    els.menu.addEventListener("action", (e) => ({
      screen: () => this.wholeScreen(),
      features: () => this.#openFeatures(),
      keys: () => { els.keys.open = true; },
      assistants: () => this.onAssistants?.(),
      deleted: () => this.onDeleted?.(),
      everything: () => { download("all=1", notice); },
    })[e.detail.value]?.());
    els.menu.addEventListener("action", (e) => { if (e.detail.value.startsWith("window:")) this.onWindow(e.detail.value.slice(7)); });
    els.features.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); this.#saveFeatures(); });
    for (const kind of ["full", "focus"]) if (localStorage.getItem(KEPT[kind]) === "1") document.body.classList.add(kind);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.is("full") && !document.querySelector('[data-slot$="-content"][data-open]')) { e.preventDefault(); this.set("full", false); }
    });
    fetch("api/features").then((r) => (r.ok ? r.json() : null)).then((state) => {
      if (!state?.features) return;      // a guest, a student, an older server
      this.#features = state;
      els.menu.querySelector('[value="features"]').hidden = false;
    }).catch(() => {});
  }

  // A switch another part keeps. Its item is in next.html, hidden until now.
  add(what, { label, is, set }) {
    this.#kept[what] = { is, set };
    const item = this.#menu.querySelector(`[value="${what}"]`);
    item.append(label);
    item.hidden = false;
    this.#mark();
  }

  // While the list is folded into the side, showing it means sliding it out.
  is(what) {
    if (this.#kept[what]) return this.#kept[what].is();
    if (what === "slide") return this.slide.on;
    if (what === "slide-right") return this.slideRight.on;
    if (what === "details") return this.files.details;
    if (what === "list") return this.slide.on ? this.slide.out : !this.#panes.api.isCollapsed(0);
    return document.body.classList.contains(what);
  }

  set(what, on) {
    if (this.#kept[what]) this.#kept[what].set(on);
    else if (what === "slide") this.slide.set(on);
    else if (what === "slide-right") this.slideRight.set(on);
    else if (what === "details") this.files.showDetails(on);
    else if (what === "list" && this.slide.on) this.slide.show(on);
    else if (what === "list") { if (on) this.#panes.api.expand(0); else this.#panes.api.collapse(0); }
    else {
      document.body.classList.toggle(what, on);
      localStorage.setItem(KEPT[what], on ? "1" : "0");
    }
    this.#mark();
  }

  toggle(what) { this.set(what, !this.is(what)); }

  #mark() { for (const item of this.#menu.querySelectorAll("ui-menu-checkbox-item")) item.checked = this.is(item.getAttribute("value")); }

  // The browser's own full screen, without its bars. An iPhone gives no page that.
  async wholeScreen() {
    const root = document.documentElement, enter = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!enter) { this.#notice("This browser keeps its bars. To lose them, use Share, then Add to Home Screen, and open the writer from there."); return; }
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await enter.call(root, { navigationUI: "hide" });
    } catch (e) { this.#notice(`The browser refused full screen: ${e.message}`); }
  }

  // ---- features: a switch for each part of the writer, kept by the server for every device ----
  #openFeatures() {
    const dialog = this.features, row = (id, label, about, on) => {
      const line = document.createElement("label"), text = document.createElement("span"), toggle = document.createElement("ui-switch");
      text.append(Object.assign(document.createElement("b"), { textContent: label }), Object.assign(document.createElement("small"), { textContent: about }));
      toggle.append(document.createElement("ui-switch-thumb"));
      toggle.dataset.feature = id;
      toggle.checked = on;
      line.append(text, toggle);
      return line;
    };
    dialog.querySelector(".list").replaceChildren(...this.#features.features.map((f) => row(f.id, f.label, f.about, f.on)), document.createElement("hr"),
      row("new", "Turn on new features by themselves", "When an update adds something, it starts switched on.", this.#features.new));
    dialog.querySelector("[role=alert]").textContent = "";
    dialog.open = true;
  }

  async #saveFeatures() {
    const dialog = this.features, state = this.#features, on = (id) => dialog.querySelector(`[data-feature="${id}"]`).checked === true;
    const set = Object.fromEntries(state.features.filter((f) => on(f.id) !== f.on).map((f) => [f.id, on(f.id)]));
    const body = { set, ...(on("new") !== state.new && { new: on("new") }) };
    if (!Object.keys(set).length && body.new === undefined) { dialog.open = false; return; }
    try {
      const r = await fetch("api/features", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `error ${r.status}`);
      if (!Object.keys(set).length) { this.#features = await r.json(); dialog.open = false; return; }
      await this.settle();      // the page is loaded again, so what is typed goes to the server first
      location.reload();
    } catch (e) { dialog.querySelector("[role=alert]").textContent = `Not saved: ${e.message}`; }
  }
}
