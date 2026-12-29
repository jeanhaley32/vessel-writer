// The Morning page in the writer's frame: the button beside Today, the page where a document shows, its address
// (?morning, ?morning=2026-12-29) and the way back. The document underneath stays open, its session saving what was
// typed; it is only covered, and made inert so that nothing is typed into it unseen. Loaded only where the part is on.
import { api } from "./api.js?v=n2";
import { button, drawMorning, el, isoDay, noon } from "./morning-draw.js?v=n4";
import { MorningStore, things } from "./morning-store.js?v=n2";

const STYLE = "static/next/morning.css?v=n4";
const REDRAW_MS = 60000, NOTE_CAP = 2000;      // redrawn for the time: the line at now, and a day that has ended

const dayIn = (text) => (/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null);      // it goes into the server's address
const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };

export async function setUpMorning(options) {
  await new Promise((ok) => document.head.append(Object.assign(el("link"), { rel: "stylesheet", href: STYLE, onload: ok, onerror: ok })));
  return new Morning(options);
}

class Morning {
  shown = false;
  #main; #root; #page; #button; #count; #store; #documents; #files; #notice; #assistant; #onShow; #onClose;
  #address = "?morning"; #timer = null;
  #writing = null; #drafts = new Map(); #sending = false;      // the id a note is being written on, and what was written
  #refocus = null;      // the control to give the focus back to once the page is drawn again

  // `bar` is the list's top row. `main` is where a document shows, null in a window that has none (the list's own),
  // where the button asks `elsewhere()`. `stream` is comment-store.js's. `keys` is the list of keyboard shortcuts.
  // `onShow()` clears what is over the page, and `onClose()` puts back what the page says of the document.
  constructor({ bar, main, stream, keys, documents, files, notice, assistant, elsewhere, onShow, onClose }) {
    this.#main = main; this.#documents = documents; this.#files = files; this.#notice = notice; this.#assistant = assistant;
    this.#onShow = onShow; this.#onClose = onClose;
    this.#count = el("b", "mo-count");
    this.#count.hidden = true;
    this.#button = button("Morning", "morning", () => (main ? this.#toggle() : elsewhere()), "ws-pick ws-today");
    this.#button.id = "morning-btn";
    this.#button.append(this.#count);
    bar.append(this.#button);
    this.#store = new MorningStore(stream);
    this.#store.addEventListener("change", () => this.#changed());
    if (!main) return;
    this.#page = el("div", "mo-page");
    this.#root = el("section", "mo", this.#page);
    this.#root.hidden = true;
    this.#root.tabIndex = -1;
    this.#root.setAttribute("aria-label", "Morning");
    main.append(this.#root);
    window.addEventListener("popstate", () => this.#followAddress());
    keys.append(el("dt", "", "Hide or show what is private (Morning)"), el("dd", "", el("kbd", "", "Ctrl"), " ", el("kbd", "", "Alt"), " ", el("kbd", "", "P")));
    document.addEventListener("keydown", (e) => {      // not AltGr, which types a letter with P on some layouts
      if (!(e.ctrlKey || e.metaKey) || !e.altKey || e.shiftKey || e.code !== "KeyP" || e.getModifierState("AltGraph")) return;
      e.preventDefault();
      this.togglePrivate();
    });
  }

  // For the palette and the shortcut. Said in a word where the page is not on show.
  async togglePrivate() {
    let hide;
    try { hide = !await this.#store.hidden(); }
    catch (e) { this.#notice(`Not changed: ${reason(e)}`); return; }
    if (await this.#hide(hide) && !this.shown) this.#notice(`What is private in the Morning page is now ${hide ? "hidden" : "shown"}.`);
  }

  async #hide(on) {
    try { await this.#store.hide(on); return true; }
    catch (e) { this.#notice(`${on ? "Not hidden" : "Still hidden"}: ${reason(e)}`); return false; }
  }

  // Asked for: by the button, the palette or the address.
  show(date = null, { push = true } = {}) {
    date = dayIn(date);
    this.#address = date ? "?morning=" + date : "?morning";
    if (push && location.search !== this.#address) history.pushState(null, "", this.#address);
    const was = this.shown;
    this.shown = true;
    if (!was) this.#cover(true);
    this.#onShow();
    this.#store.ask(date);
    this.still();
    this.#draw();
    if (!was) this.#root.focus({ preventScroll: true });
  }

  // A document was asked for: the page gets out of its way, and Back returns to it.
  opening(path) {
    if (!this.shown) return;
    history.pushState(null, "", "?doc=" + encodeURIComponent(path));
    this.#uncover();
  }

  // What is underneath changed by itself (opened again, renamed, deleted): the page, its address and its title stay.
  still() {
    if (!this.shown) return;
    history.replaceState(null, "", this.#address);
    this.#title();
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
    this.#root.hidden = !on;
    for (const child of this.#main.children) if (child !== this.#root) child.inert = on;
    this.#main.classList.toggle("mo-on", on);
    this.#button.setAttribute("aria-pressed", String(on));
    clearInterval(this.#timer);
    if (!on) return;
    this.#timer = setInterval(() => { if (document.activeElement?.tagName !== "TEXTAREA") this.#draw(); }, REDRAW_MS);
    if (this.#main.contains(document.activeElement)) document.activeElement.blur();
    const session = this.#documents.active;      // what was typed goes to the server now, as it does before any switch
    session?.settle().then((saved) => {
      if (!saved && session === this.#documents.active) this.#notice(`“${session.path}” is not saved yet. It stays open underneath, and is tried again.`);
    });
  }

  #followAddress() {
    const params = new URLSearchParams(location.search);
    if (params.has("morning")) { this.show(params.get("morning"), { push: false }); return; }
    if (this.shown) this.#uncover();
    const path = params.get("doc");
    if (path && path !== (this.#documents.path ?? this.#documents.opening) && this.#files.has(path)) this.#documents.open(path);
  }

  #changed() {
    const { latest } = this.#store;
    if (latest !== undefined) {
      const left = latest ? things(latest).filter((t) => !t.mark).length : 0;
      this.#count.textContent = left || "";
      this.#count.hidden = !left;
      this.#button.title = left ? `${left} ${left === 1 ? "thing" : "things"} left this morning` : "What needs you today";
    }
    if (this.shown) { this.#title(); this.#draw(); }
  }

  #title() {
    const date = this.#store.shown?.date;
    document.title = `Morning${date ? ", " + noon(date).toLocaleDateString([], { month: "short", day: "numeric" }) : ""} · Writer`;
  }

  #draw() {
    const { shown: page, failed, date } = this.#store;
    const active = this.#root.contains(document.activeElement) ? document.activeElement : null;
    const key = active?.dataset.key ?? this.#refocus, caret = active?.tagName === "TEXTAREA" ? [active.selectionStart, active.selectionEnd] : null;
    const say = (...words) => el("p", "mo-say", ...words);
    let content;
    if (this.#store.hiding === "failed") {
      content = [say("What is private could not be hidden, so nothing is shown here. ", button("Try again", "private", () => this.#press(true)))];
    } else if (page === undefined) content = [say(failed ? "The morning could not be read. Trying again." : "Loading the morning…")];
    else if (page === null) {
      content = date ? [say("There is no morning for that day. ", button("Show the latest", "latest", () => this.show(null, { push: false })))]
        : [el("h1", "", "Morning"), say(`A page of what needs you today, from your calendar, messages, tickets and alerts. ${this.#assistant} fills it in, and has not put anything here yet.`)];
    } else {
      content = drawMorning(page, { assistant: this.#assistant, today: isoDay(new Date()), writing: this.#writing,
        mark: (ids, mark) => this.#mark(ids, mark), write: (id) => this.#write(id), composer: (id, listed) => this.#composer(id, listed),
        openDoc: (path) => this.#openDoc(path), go: (to) => this.show(to === page.dates[0] ? null : to, { push: false }),
        hide: (on) => this.#press(on) });
      if (failed) content.unshift(el("p", "mo-stale", "The server could not be reached, so this may be out of date."));
    }
    this.#page.replaceChildren(...content);
    const again = key && this.#root.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (!again) return;
    this.#refocus = null;
    again.focus({ preventScroll: true });
    if (caret) again.setSelectionRange(...caret);
  }

  // The page's own button: it keeps the focus through the page being read again.
  #press(on) {
    this.#refocus = "private";
    this.#hide(on);
  }

  // ---- what can be done to a thing ----
  async #mark(ids, mark) {
    try { for (const id of ids) await this.#store.mark(id, mark); }
    catch (e) { this.#notice(`Not saved: ${reason(e)}`); this.#store.refresh(); }
  }

  #write(id) {
    this.#writing = this.#writing === id ? null : id;
    this.#draw();
    this.#root.querySelector(".mo-composer textarea")?.focus();
  }

  #composer(id, listed = true) {
    const box = el("textarea"), send = button("Send", "send:" + id, () => this.#send(id), "tool boxed primary");
    Object.assign(box, { rows: 2, maxLength: NOTE_CAP, value: this.#drafts.get(id) ?? "", placeholder: `A word for ${this.#assistant} on this` });
    box.dataset.key = "draft:" + id;
    box.setAttribute("aria-label", "Your note on this");
    box.oninput = () => this.#drafts.set(id, box.value);
    box.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); this.#write(id); }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.#send(id); }
    };
    send.disabled = !listed || this.#sending;
    return el("div", "mo-composer", box, el("div", "mo-row", send, button("Cancel", "cancel:" + id, () => this.#write(id))));
  }

  async #send(id) {
    const text = (this.#drafts.get(id) ?? "").trim();
    if (!text || this.#sending) return;
    this.#sending = true;
    try {
      await this.#store.note(id, text);
      if (this.#drafts.get(id)?.trim() === text) {      // not what was typed since
        this.#drafts.delete(id);
        if (this.#writing === id) this.#writing = null;
      }
    } catch (e) { this.#notice(`The note was not sent: ${reason(e)}`); }
    this.#sending = false;
    if (this.shown) this.#draw();
  }

  async #openDoc(path) {
    let found;
    try { found = await api("GET", "api/doc?path=" + encodeURIComponent(path)); }
    catch (e) { this.#notice(e.status === 404 ? `There is no document called “${path}” here.` : `“${path}” did not open: ${reason(e)}`); return; }
    this.#files.reveal(found.path);
    this.#documents.open(found.path);
  }
}
