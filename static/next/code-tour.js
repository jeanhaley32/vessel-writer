// Guided tours of code changes (backend/extensions/tour.py): the Code button beside Morning, and where a document shows,
// a strip with the tour's stops over VS Code in a frame. Its address is ?code. The document underneath stays open and is
// only covered and made inert, as under the Morning page. Without a tour it is a place to work, in the workspace's folder of code. While a tour is open the frame is loaded once the page has settled, out
// of sight, so that it is ready when Code is pressed; otherwise when first opened. It is kept when hidden; it
// is loaded again only for a tour of another folder, never for another stop, which VS Code's extension sees to.
// Loaded only where the part is on.
import { api } from "./api.js?v=n2";
import { answer, focusedIn } from "./show.js?v=n13";

const STYLE = "static/next/code-tour.css?v=ct3";
const NO_ROOT = "This workspace has no code folder yet.";
const STARTING_MS = 15000;     // as long as the server waits for VS Code to show some lines
const SETTLED_MS = 1500;      // after the page's own loading, before VS Code is started out of sight
const SMALL = "(max-width: 899px), (pointer: coarse)";      // no room for VS Code, or no keys and mouse for it

const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const button = (label, run, className = "tool boxed") => make("button", { type: "button", className, textContent: label, onclick: run });

export async function setUpCode(options) {
  await new Promise((ok) => document.head.append(make("link", { rel: "stylesheet", href: STYLE, onload: ok, onerror: ok })));
  return new CodeTour(options);
}

class CodeTour {
  shown = false;
  #workspaces; #setRoot; #rootButton; #ask; #letGo = null;
  #main; #url; #documents; #files; #notice; #onShow; #onClose;
  #small = matchMedia(SMALL);
  #button; #root; #strip; #title; #count; #stop; #prev; #next; #popover; #list; #says; #away;
  #frame = null; #folder = null;      // VS Code, and the folder it was last given
  #tour;      // as the server last had it: undefined before the first reading, null when there is none
  #reads = 0; #asked = 0;
  #early = false;      // VS Code may start before the view is opened
  #why = null;      // { at, text }: why VS Code is not known to be showing that stop

  // `bar` is the list's top row, `main` where a document shows and `url` where the browser finds VS Code. `stream` is
  // comment-store.js's, `workspaces` workspace-store.js's and `setRoot()` asks for the folder of the one chosen. `ask(quote)` puts
  // lines above the chat's box and goes there, and says whether there is a chat. `onShow()` clears what is over the page, and `onClose()` puts back what the page says of the document.
  constructor({ bar, main, url, stream, documents, files, notice, workspaces, setRoot, ask, onShow, onClose }) {
    this.#ask = ask;
    this.#workspaces = workspaces; this.#setRoot = setRoot;
    workspaces.addEventListener("changed", () => { if (this.shown || this.#frame) this.#draw(); });
    this.#main = main; this.#url = url; this.#documents = documents; this.#files = files; this.#notice = notice;
    this.#onShow = onShow; this.#onClose = onClose;
    this.#button = button("Code", () => this.#toggle(), "ws-pick ws-today");
    this.#button.id = "code-btn";
    this.#button.title = "VS Code, and the tour of a change";
    this.#button.setAttribute("aria-pressed", "false");
    this.#button.hidden = this.#small.matches;
    bar.append(this.#button);
    this.#build();
    main.append(this.#root);
    stream.addEventListener("stream", ({ detail }) => { if (detail.type === "tour") this.#follow(); else this.#heard(detail); });
    stream.addEventListener("connected", () => this.#follow());      // what changed while it was down
    window.addEventListener("popstate", () => this.#followAddress());
    setTimeout(() => { this.#early = true; this.#follow(); }, SETTLED_MS);
    this.#small.addEventListener("change", () => {
      this.#button.hidden = this.#small.matches;
      if (this.shown) this.#read();
    });
  }

  #build() {
    this.#title = make("strong", { className: "tour-title" });
    this.#count = make("span", { className: "tour-count" });
    this.#stop = make("span", { className: "tour-stop" });
    this.#stop.setAttribute("aria-live", "polite");
    this.#prev = button("Back", () => this.#go("back", this.#prev));
    this.#next = button("Next", () => this.#go("next", this.#next));
    this.#popover = document.createElement("ui-popover");
    this.#popover.innerHTML = `<ui-popover-trigger><button type="button" class="tool boxed" title="Every stop of this tour">Stops</button></ui-popover-trigger>
      <ui-popover-content class="tour-stops" align="end" side-offset="6" tabindex="-1" initial-focus="li [aria-current]" hidden><ui-popover-title>Stops</ui-popover-title><ol></ol></ui-popover-content>`;
    this.#list = this.#popover.querySelector("ol");
    this.#strip = make("div", { className: "tour-strip", hidden: true }, this.#title, this.#count, this.#stop, this.#prev, this.#next,
      this.#popover, button("End", () => this.#end()));
    this.#says = make("span");
    this.#says.setAttribute("role", "status");
    this.#away = button("Back to the document", () => this.#toggle());
    this.#rootButton = button("Choose its folder", () => this.#setRoot());
    this.#root = make("section", { className: "tour", hidden: true, tabIndex: -1 }, this.#strip,
      make("p", { className: "tour-says" }, this.#says, this.#rootButton, this.#away));
    this.#root.setAttribute("aria-label", "Code");
  }

  // `say(there)` hears, now and at each change, whether there is room for VS Code.
  offered(say) {
    say(!this.#small.matches);
    this.#small.addEventListener("change", () => say(!this.#small.matches));
  }

  // Code in the conversation (backend/extensions/codeview.py): lines the owner asks about, from VS Code to the chat's box; and
  // the assistant pointing at lines, for which the view comes up while the owner is in the chat, and keeps the focus there.
  #heard({ type, id, quote }) {
    if (type === "code_ask") {
      const mine = this.shown && !this.#small.matches && document.hasFocus();
      answer(id, mine && this.#ask(quote) ? { shown: true } : { shown: false, reason: mine ? "elsewhere" : "away" });
    } else if (type === "show_code") {
      const reason = !document.hasFocus() ? "away" : this.#small.matches ? "no_code" : document.activeElement === this.#frame && this.#frame ? "editor" : focusedIn();
      if (reason) { answer(id, { shown: false, reason }); return; }
      this.#keepFocus(document.activeElement);
      if (!this.shown) this.show({ focus: false });
      answer(id, { shown: true });
    }
  }

  // VS Code takes the focus as it starts, and may as it opens a file. For as long as that can last it goes back to `el`,
  // unless the pointer is on VS Code: then the owner went there.
  #keepFocus(el) {
    this.#letGo?.();
    const back = () => setTimeout(() => { if (this.shown && document.activeElement === this.#frame && !this.#frame.matches(":hover")) el.focus(); });
    window.addEventListener("blur", back);      // what a page hears when a frame in it takes the focus
    const over = setTimeout(() => this.#letGo?.(), STARTING_MS);
    this.#letGo = () => { window.removeEventListener("blur", back); clearTimeout(over); this.#letGo = null; };
  }

  show({ push = true, focus = true } = {}) {
    if (push && location.search !== "?code") history.pushState(null, "", "?code");
    const was = this.shown;
    this.shown = true;
    this.#onShow();      // first: the Morning page leaving lets go of everything under it
    if (!was) this.#cover(true);
    this.still();
    this.#draw();
    if (!was && focus) this.#root.focus({ preventScroll: true });
    this.#read().then(() => {      // and on to Next, where there is a tour and nothing else was reached for
      if (!was && this.shown && document.activeElement === this.#root && !this.#strip.hidden) this.#next.focus();
    });
  }

  // Off show for something that is already there. The address and its history are the caller's.
  leave() { if (this.shown) this.#uncover(); }

  // A document was asked for: the view gets out of its way, and Back returns to it.
  opening(path) {
    if (!this.shown) return;
    history.pushState(null, "", "?doc=" + encodeURIComponent(path));
    this.#uncover();
  }

  // What is underneath changed by itself: the view, its address and its title stay.
  still() {
    if (!this.shown) return;
    history.replaceState(null, "", "?code");
    document.title = "Code · Writer";
    this.#files.showCurrent(null);
  }

  #toggle() {
    if (!this.shown) { this.show(); return; }
    const path = this.#documents.path ?? this.#documents.opening;
    history.pushState(null, "", path ? "?doc=" + encodeURIComponent(path) : location.pathname);
    this.#uncover();
    this.#documents.active?.focus();
  }

  #uncover() {
    this.shown = false;
    this.#cover(false);
    this.#onClose();
  }

  #cover(on) {
    this.#hide(!on);
    // The Morning page has covered everything itself by the time it makes this one leave. It is never made inert here.
    if (on || !this.#main.classList.contains("mo-on")) {
      for (const child of this.#main.children) if (child !== this.#root && !child.matches(".mo")) child.inert = on;
    }
    this.#main.classList.toggle("tour-on", on);
    this.#button.setAttribute("aria-pressed", String(on));
    if (!on) return;
    if (this.#main.contains(document.activeElement)) document.activeElement.blur();
    const session = this.#documents.active;      // what was typed goes to the server now, as it does before any switch
    session?.settle().then((saved) => {
      if (!saved && session === this.#documents.active) this.#notice(`“${session.path}” is not saved yet. It stays open underneath, and is tried again.`);
    });
  }

  // Out of sight with VS Code in it, the view keeps its size and is not drawn: a frame that is not laid out starts blank.
  #hide(off) {
    this.#root.hidden = off && !this.#frame;
    this.#root.inert = off;
    this.#root.classList.toggle("tour-off", off);
  }

  #followAddress() {
    const params = new URLSearchParams(location.search);
    if (params.has("code")) { this.show({ push: false }); return; }
    if (this.shown) this.#uncover();
    const path = params.get("doc");
    if (path && path !== (this.#documents.path ?? this.#documents.opening) && this.#files.has(path)) this.#documents.open(path);
  }

  #follow() { if (this.shown || this.#frame || this.#early) this.#read(); }

  async #read() {
    const n = ++this.#reads;
    let tour;
    try { ({ tour } = await api("GET", "api/tour")); }
    catch (e) {
      if (n !== this.#reads) return;
      if (this.shown) this.#notice(`The tour could not be read: ${reason(e)}`);
      tour = this.#tour ?? null;
    }
    if (n !== this.#reads) return;      // a later reading is on its way or in
    if (tour?.id !== this.#tour?.id || tour?.at !== this.#why?.at) this.#why = null;
    this.#tour = tour;
    this.#draw();
  }

  #draw() {
    const small = this.#small.matches, tour = this.#tour, open = !small && tour?.state === "open";
    const held = this.#strip.contains(document.activeElement);
    this.#strip.hidden = !open;
    if (held && !open) this.#root.focus({ preventScroll: true });
    if (open) {
      const stop = tour.stops[tour.at - 1];
      this.#title.textContent = this.#title.title = tour.title;
      this.#count.textContent = `${tour.at} of ${tour.stops.length}`;
      this.#stop.textContent = this.#stop.title = stop.title;
      // not `disabled`, which would drop the focus from the button just pressed
      this.#prev.setAttribute("aria-disabled", String(tour.at <= 1));
      this.#next.setAttribute("aria-disabled", String(tour.at >= tour.stops.length));
      this.#drawStops();
    } else this.#popover.open = false;
    let says = "";
    if (small) says = "VS Code and its tours need a bigger screen, with a mouse and keyboard.";
    else if (tour !== undefined && !open) says = this.#workspaces.current && !this.#workspaces.current.root ? NO_ROOT : "";
    else if (this.#why) says = /VS Code/.test(this.#why.text) ? this.#why.text : "VS Code: " + this.#why.text;
    this.#says.textContent = says;
    this.#away.hidden = !small;
    this.#rootButton.hidden = says !== NO_ROOT;
    this.#says.parentElement.hidden = !says;
    this.#load();
  }

  #drawStops() {
    const { stops, at } = this.#tour, held = this.#list.contains(document.activeElement);
    if (held) this.#list.closest("ui-popover-content").focus();      // taking the focused element away would close the popover
    this.#list.replaceChildren(...stops.map((stop, i) => {
      const go = button("", () => { this.#popover.open = false; this.#go(i + 1); }, "");
      go.append(make("span", { className: "n", textContent: i + 1 }), stop.title);
      if (i + 1 === at) go.setAttribute("aria-current", "step");
      return make("li", {}, go);
    }));
    if (held) this.#list.querySelector("[aria-current]")?.focus();
  }

  // VS Code: made when the view is first on show, and given another address only for another folder: a tour's while it is
  // open, else the chosen workspace's, else the one it has.
  #load() {
    if (this.#small.matches) { if (this.#frame) this.#frame.hidden = true; return; }
    if (this.#frame) this.#frame.hidden = false;
    const early = this.#early && this.#tour?.state === "open";
    if (this.#tour === undefined || (!this.#frame && !this.shown && !early)) return;
    const folder = this.#tour?.state === "open" ? this.#tour.repo : this.#workspaces.current?.root ?? this.#folder;
    if (this.#frame && folder === this.#folder) return;
    this.#folder = folder;
    const src = folder ? `${this.#url}${this.#url.includes("?") ? "&" : "?"}folder=${encodeURIComponent(folder)}` : this.#url;
    // by replace: a new `src` would be a step in the browser's history, and Back is for the writer's own pages
    if (this.#frame) { this.#frame.contentWindow.location.replace(new URL(src, location.href)); return; }
    this.#frame = make("iframe", { className: "tour-frame", title: "VS Code", allow: "clipboard-read; clipboard-write", src });
    this.#root.append(this.#frame);
    if (!this.shown) this.#hide(true);
  }

  // `to` is "next", "back" or a stop's number. The strip follows the server at once; the answer, which waits for VS Code,
  // only says whether it showed it.
  async #go(to, pressed) {
    if (pressed?.getAttribute("aria-disabled") === "true") return;
    const asked = ++this.#asked;
    this.#why = null;
    this.#draw();
    try {
      const said = await api("POST", "api/tour/go", typeof to === "number" ? { n: to } : { to });
      if (asked !== this.#asked) return;
      this.#why = said.shown ? null : { at: said.at, text: said.why };
    } catch (e) {
      if (e.status !== 409) this.#notice(`Not moved: ${reason(e)}`);      // past an end, by a press that was quicker than the news
    }
    // VS Code takes the focus when it opens a file: it goes back to the button, for the next press.
    if (this.shown && pressed && document.activeElement === this.#frame) pressed.focus();
    await this.#read();
  }

  async #end() {
    try { await api("POST", "api/tour/end"); }
    catch (e) { this.#notice(`Not ended: ${reason(e)}`); return; }
    await this.#read();
  }
}
