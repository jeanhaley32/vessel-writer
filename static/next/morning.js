// The Morning page in the writer's frame: the button beside Today, the page where a document shows, its address
// (?morning, ?morning=2026-12-29) and the way back. The document underneath stays open, its session saving what was
// typed; it is only covered, and made inert so that nothing is typed into it unseen. Loaded only where the part is on.
import { api } from "./api.js?v=n2";
import { button, drawMorning, el, isoDay, noon } from "./morning-draw.js?v=n21";
import { allDone, left, MorningStore, news, talkOf, things, three, unhandled, unseen, wordsOf } from "./morning-store.js?v=n14";

const SHOWING = "vwn.morning.showing";          // which kinds of things out of the list are in sight all the same
const STYLE = "static/next/morning.css?v=n20";
const REDRAW_MS = 60000, NOTE_CAP = 2000;      // redrawn for the time: the line at now, and a day that has ended
const MARKED_MS = 3000, SOON = 20;             // how long a row pointed at stays marked, and tenths of a second it is waited for
const JUST_SENT_MS = 120000;                   // how long after a message its row is still where the talking is

const dayIn = (text) => (/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null);      // it goes into the server's address
const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };
const rowOf = (ref) => [ref.slice(0, ref.indexOf(":")), ref.slice(ref.indexOf(":") + 1)];      // [part, id]

export async function setUpMorning(options) {
  await new Promise((ok) => document.head.append(Object.assign(el("link"), { rel: "stylesheet", href: STYLE, onload: ok, onerror: ok })));
  return new Morning(options);
}

function readShowing() { try { return JSON.parse(localStorage.getItem(SHOWING)) ?? []; } catch { return []; } }

class Morning {
  shown = false;
  #main; #root; #page; #button; #count; #dot; #store; #documents; #files; #notice; #assistant; #arrivals; #ask; #choose; #tell; #onShow; #onClose;
  #address = "?morning"; #timer = null;
  // by ref (morning-draw.js): the conversations unfolded, what is written in them, and those a message is leaving
  #open = new Set(); #drafts = new Map(); #sending = new Set();
  #had = new Map(); #held = new Set();      // rows remembered, and those handled that stay for what is written on them
  #before = null;      // the latest morning as it last was, for the words of a row that has since left it
  #told = new Set();      // messages the server has been told were seen
  #heard = new Set(); #listening = false;      // news already known of, and whether the first reading is done
  #refocus = null;      // the control to give the focus back to once the page is drawn again
  #sent = null;         // { ref, at }: the last message sent from a row
  #scroll = null;       // where the page is to be scrolled once it is drawn
  #showing = new Set(readShowing()); #brought = null;      // and the ref of one the assistant brought into sight
  #editing = false;     // whether the links at the top have their controls
  #marked = null; #unmark = null;      // the ref of the row the assistant points at, for a moment

  // `bar` is the list's top row. `main` is where a document shows, null in a window that has none (the list's own),
  // where the button asks `elsewhere()`. `stream` is comment-store.js's. `keys` is the list of keyboard shortcuts.
  // `onShow()` clears what is over the page, and `onClose()` puts back what the page says of the document.
  // `arrivals` says what came while the page is not on show. `ask` asks for a line or two and `choose` for one of a list (ask.js), and
  // `tell(text, quote)` sends a message in the chat and resolves with whether it went.
  constructor({ bar, main, stream, keys, documents, files, notice, arrivals, assistant, ask, choose, tell, elsewhere, onShow, onClose }) {
    this.#main = main; this.#documents = documents; this.#files = files; this.#notice = notice; this.#assistant = assistant;
    this.#arrivals = arrivals; this.#ask = ask; this.#choose = choose; this.#tell = tell; this.#onShow = onShow; this.#onClose = onClose;
    this.#count = el("b", "mo-count");
    this.#count.hidden = true;
    this.#dot = el("i", "mo-dot");
    this.#dot.hidden = true;
    this.#button = button("Morning", "morning", () => (main ? this.#toggle() : elsewhere()), "ws-pick ws-today");
    this.#button.id = "morning-btn";
    this.#button.append(this.#count, this.#dot);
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
    document.addEventListener("visibilitychange", () => this.#seen());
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

  // Asked for: by the button, the palette, the address or the assistant, who leaves the focus where it is.
  show(date = null, { push = true, focus = true } = {}) {
    date = dayIn(date);
    this.#address = date ? "?morning=" + date : "?morning";
    if (push && location.search !== this.#address) history.pushState(null, "", this.#address);
    const was = this.shown;
    this.shown = true;
    if (!was) this.#cover(true);
    this.#onShow();
    this.#arrivals.seen("morning");
    this.#store.ask(date);
    this.still();
    this.#draw();
    if (!was && focus) this.#root.focus({ preventScroll: true });
  }

  // ---- for show.js, which takes the owner from here to a document and back ----
  // Whether the focus says the owner is talking with the assistant on a row: in its box, or on its controls just after sending.
  get talking() {
    const at = document.activeElement;
    if (!this.shown || !this.#root.contains(at)) return false;
    if (at.closest(".mo-composer")) return true;
    const sent = this.#sent;
    return !!sent && Date.now() - sent.at < JUST_SENT_MS && ["talk:", "send:", "close:"].some((what) => at.dataset.key === what + sent.ref);
  }

  // Whether an open box holds words that have not been sent.
  get unsent() { return this.shown && [...this.#root.querySelectorAll(".mo-composer textarea")].some((box) => !!box.value.trim()); }

  // Where the page is, to be come back to.
  get place() { return { date: this.#store.shown?.date ?? this.#store.date, scroll: this.#root.scrollTop, open: [...this.#open] }; }

  get address() { return this.#address; }

  // The way back (show.js) is by the title, which this page covers: it stays in sight here instead.
  carry(back) { this.#root.prepend(back); }

  // Once the page is up: brings a row into sight and marks it for a moment. What stood in the way, or null.
  async reach({ date, part, row }) {
    const ref = part && `${part}:${row}`, there = () => this.#store.shown?.date === date;
    const found = () => this.#root.querySelector(`[data-row="${CSS.escape(ref)}"]`);
    this.#brought = ref || null;
    if (this.shown) this.#draw();
    for (let i = 0; i < SOON && !(there() && (!ref || found())); i++) await new Promise((ok) => setTimeout(ok, 100));
    if (!this.shown || !there()) return "unread";
    if (!ref) return null;
    const node = found();
    if (!node) return "row";
    clearTimeout(this.#unmark);
    this.#point(ref);
    this.#unmark = setTimeout(() => this.#point(null), MARKED_MS);
    const at = node.getBoundingClientRect(), within = this.#root.getBoundingClientRect();
    this.#root.scrollTop += at.top - within.top - Math.max(0, within.height - at.height) / 3;
    return null;
  }

  #sift(kind, on) {
    if (on) this.#showing.add(kind); else this.#showing.delete(kind);
    this.#brought = null;
    localStorage.setItem(SHOWING, JSON.stringify([...this.#showing]));
    this.#draw();
  }

  #point(ref) {
    this.#marked = ref;
    for (const node of this.#root.querySelectorAll("[data-row]")) node.classList.toggle("mo-shown", node.dataset.row === ref);
  }

  // Off show for a document that is already underneath. The address and its history are the caller's.
  leave() { if (this.shown) this.#uncover(); }

  // On show again as it was left, the address likewise the caller's.
  back({ date, scroll, open }) {
    this.#open = new Set(open);
    this.#scroll = scroll;
    this.show(date === this.#store.latest?.date ? null : date, { push: false });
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
    history.replaceState(history.state?.vwnShowTo ? history.state : null, "", this.#address);      // the way back (show.js) knows its entry by it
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
    // Off show, nothing of it stays in the page: what is private may be hidden while nobody is redrawing it.
    if (!on) { this.#page.replaceChildren(); return; }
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
    // dropped to be read again, with what is private perhaps to be hidden: its words leave the notice too
    if (latest === undefined) this.#arrivals?.seen("morning");
    else {
      const count = latest ? left(latest) : 0, fresh = latest ? news(latest) : [];
      this.#count.textContent = count || "";
      this.#count.hidden = !count;
      const marked = fresh.some((item) => !item.handled);
      this.#dot.hidden = !marked;
      this.#button.title = [count ? `${count} ${count === 1 ? "thing" : "things"} left this morning` : "What needs you today",
        marked && `new from ${this.#assistant}`].filter(Boolean).join(", ");
      this.#announce(fresh);
      this.#before = latest;
    }
    if (this.shown) { this.#title(); this.#draw(); }
  }

  // A word at the bottom of the page for what has just come, as for the chat and the comments. What was already there
  // when the page was opened is left to the dot.
  #announce(fresh) {
    for (const item of fresh) {
      if (this.#heard.has(item.key)) continue;
      this.#heard.add(item.key);
      if (this.#listening && !this.shown && this.#root) {
        this.#arrivals.tell({ from: "morning", who: this.#assistant, text: item.text, quote: item.about || (this.#before && wordsOf(this.#before, item.part, item.id)), open: () => this.#goTo(item.date, `${item.part}:${item.id}`) });
      }
    }
    this.#listening = true;
  }

  #goTo(date, ref) {
    this.#open.add(ref);
    this.show(date === this.#store.latest?.date ? null : date, { push: !this.shown });
  }

  #title() {
    const date = this.#store.shown?.date;
    document.title = `Morning${date ? ", " + noon(date).toLocaleDateString([], { month: "short", day: "numeric" }) : ""} · Writer`;
  }

  #draw() {
    const { shown: page, failed, date } = this.#store;
    const active = this.#root.contains(document.activeElement) ? document.activeElement : null;
    const key = this.#refocus ?? active?.dataset.key, caret = active?.tagName === "TEXTAREA" ? [active.selectionStart, active.selectionEnd] : null;
    const say = (...words) => el("p", "mo-say", ...words), drawn = new Set();
    const from = active?.closest("[data-row]"), panel = from?.closest(".mo-panel");
    const after = panel ? [...panel.querySelectorAll("[data-row]")] : [];
    let content;
    if (this.#store.hiding === "failed") {
      content = [say("What is private could not be hidden, so nothing is shown here. ", button("Try again", "private", () => this.#press(true)))];
    } else if (page === undefined) content = [say(failed ? "The morning could not be read. Trying again." : "Loading the morning…")];
    else if (page === null) {
      content = date ? [say("There is no morning for that day. ", button("Show the latest", "latest", () => this.show(null, { push: false })))]
        : [el("h1", "", "Morning"), say(`A page of what needs you today, from your calendar, messages, tickets and alerts. ${this.#assistant} fills it in, and has not put anything here yet.`)];
    } else {
      const writing = new Set([...this.#sending, ...[...this.#drafts].filter(([, text]) => text.trim()).map(([ref]) => ref)]);
      const view = unhandled(page, this.#open, writing, this.#had);
      this.#held = new Set([...writing].filter((ref) => talkOf(page, ...rowOf(ref))?.handled));
      content = drawMorning(view, { assistant: this.#assistant, today: isoDay(new Date()), open: this.#open, drawn, showing: this.#showing, brought: this.#brought, show: (kind, on) => this.#sift(kind, on),
        mark: (id, mark) => this.#save(this.#store.mark(id, mark)), work: (id) => this.#work(id),
        pick: (id) => this.#pick(id), back: (id) => this.#save(this.#store.three(id, { back: true })), nextThree: () => this.#save(this.#store.nextThree()), putDown: (id) => this.#save(this.#store.three(id, { focus: false })), notNow: (id) => this.#save(this.#store.notNow(id)),
        editing: this.#editing, edit: (on) => { this.#editing = on; this.#draw(); }, askLink: (one) => this.#askLink(one),
        removeLink: (id) => this.#save(this.#store.link({ id, remove: true })), toggle: (ref) => this.#toggleTalk(ref), composer: (ref, listed) => this.#composer(ref, listed),
        drafting: (ref) => !!this.#drafts.get(ref)?.trim(), unhandle: (ref) => this.#unhandle(ref), openDoc: (path) => this.#openDoc(path),
        go: (to, ref) => { if (ref) this.#open.add(ref); this.show(to === page.dates[0] ? null : to, { push: false }); },
        hide: (on) => this.#press(on) });
      if (failed) content.unshift(el("p", "mo-stale", "The server could not be reached, so this may be out of date."));
    }
    this.#page.replaceChildren(...content);
    for (const h of this.#root.querySelectorAll(".mo-panel > h2")) {      // where the focus goes when a part's rows are gone
      h.tabIndex = -1;
      h.dataset.key = "heading:" + h.parentElement.classList[1];
    }
    if (this.#marked) this.#point(this.#marked);
    const again = key && this.#root.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (page) this.#refocus = null;
    if (!again && page && from && talkOf(page, ...rowOf(from.dataset.row))?.handled) this.#moveOn(from, panel, after);
    if (again) {
      again.focus({ preventScroll: true });
      if (caret && key === active.dataset.key) again.setSelectionRange(...caret);
    }
    if (page && this.#scroll !== null) { this.#root.scrollTop = this.#scroll; this.#scroll = null; }
    this.#seen();
  }

  // The focus was on a handled row that has left: to the row after it, or the part's heading, and never to the body.
  #moveOn(from, panel, rows) {
    const control = (ref) => this.#root.querySelector(`[data-row="${CSS.escape(ref)}"] :is(button, a[href], textarea)`);
    let to = [from, ...rows.slice(rows.indexOf(from) + 1)].reduce((found, row) => found ?? control(row.dataset.row), null);
    to ??= this.#root.querySelector(`.${panel.classList[1]} > h2`);
    (to ?? this.#root).focus({ preventScroll: true });
  }

  // What an unfolded conversation shows, on a page that is on show in a window that is, has been seen.
  #seen() {
    const page = this.#store.shown;
    if (!this.shown || !page || document.visibilityState !== "visible") return;
    for (const box of this.#root.querySelectorAll("[data-thread]")) {
      const [part, id] = rowOf(box.dataset.thread);
      const ids = (talkOf(page, part, id)?.messages ?? []).filter(unseen).map((m) => m.id).filter((m) => !this.#told.has(m));
      if (!ids.length) continue;
      for (const m of ids) this.#told.add(m);
      this.#store.seen(part, id, ids).catch(() => { for (const m of ids) this.#told.delete(m); });      // told again at the next drawing
    }
  }

  // The page's own button: it keeps the focus through the page being read again.
  #press(on) {
    this.#refocus = "private";
    this.#hide(on);
  }

  // ---- what can be done to a thing ----
  async #save(saving) {
    try { await saving; return true; }
    catch (e) { this.#notice(`Not saved: ${reason(e)}`); this.#store.refresh(); return false; }
  }

  // Adds a link, or changes `one`. What the server will not take is asked for again, with its reason.
  async #askLink(one = {}) {
    let { name = "", link = "" } = one, hint = "A web address, slack: or mailto:, doc: and a document's path, or a path here such as /some-app/start.";
    for (;;) {
      const values = await this.#ask({ title: one.id ? "Change the link" : "Add a link", hint, action: one.id ? "Change" : "Add",
        fields: [{ label: "Name", value: name }, { label: "Address", value: link }] });
      if (!values) return;
      [name, link] = values;
      try { await this.#store.link({ ...(one.id && { id: one.id }), name, link }); return; }
      catch (e) { hint = `Not saved: ${reason(e)}`; }
    }
  }

  // One of the three to be done today. With three already, one of them goes back to the list, unless all are done.
  async #pick(id) {
    const page = this.#store.shown, chosen = page.three;
    let replace;
    if (chosen.length >= 3 && !allDone(page)) {
      replace = await this.#choose({ title: "There are three already. Which goes back to the list?",
        choices: chosen.map((need, i) => ({ value: i + 1, label: need.what ?? "Private" })) });
      if (!replace) return;
    }
    await this.#save(this.#store.three(id, replace && { replace }));
  }

  // Said to the assistant in the chat, and its document opened where it links to one. One of the three is then the one in hand. What the row says came from
  // elsewhere, so it goes as a quotation and not as the owner's own words.
  #work(id) {
    const page = this.#store.shown, { item, number } = [...three(page), ...things(page)].find((t) => t.item.id === id) ?? {};
    if (!item) return;
    this.#tell(`Let's work on this${number ? `: number ${number}` : ""} on the Morning page (id ${id}).`, [item.what, item.link].filter(Boolean).join("\n"))
      .then((went) => { if (!went) this.#notice(`${this.#assistant} was not told: the message did not go out.`); });
    if (page.three.some((need) => need.id === id)) this.#save(this.#store.three(id, { focus: true }));
    if (/^doc:/i.test(item.link ?? "")) this.#openDoc(item.link.slice(4));
  }

  #toggleTalk(ref) {
    if (this.#open.has(ref)) { this.#fold(ref); return; }
    this.#open.add(ref);
    this.#draw();
    this.#root.querySelector(`[data-key="${CSS.escape("draft:" + ref)}"]`)?.focus();
  }

  #fold(ref) {
    this.#open.delete(ref);      // what is written in it is kept
    this.#refocus = "talk:" + ref;
    this.#draw();
  }

  #composer(ref, listed = true) {
    const box = el("textarea"), send = button("Send", "send:" + ref, () => this.#send(ref), "tool boxed primary");
    Object.assign(box, { rows: 2, maxLength: NOTE_CAP, value: this.#drafts.get(ref) ?? "", placeholder: `Write to ${this.#assistant} about this` });
    box.dataset.key = "draft:" + ref;
    box.setAttribute("aria-label", "Your message");
    box.oninput = () => {
      this.#drafts.set(ref, box.value);
      if (this.#held.has(ref) && !box.value.trim()) this.#draw();      // handled, and nothing left to keep it for
    };
    box.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.#fold(ref); }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (listed) this.#send(ref); }
    };
    send.disabled = !listed || this.#sending.has(ref);
    send.onmousedown = (e) => e.preventDefault();      // the focus stays in the box
    return el("div", "mo-composer", box, el("div", "mo-row", send, button("Close", "close:" + ref, () => this.#fold(ref))));
  }

  async #send(ref) {
    const text = (this.#drafts.get(ref) ?? "").trim();
    if (!text || this.#sending.has(ref)) return;
    this.#sending.add(ref);
    this.#sent = { ref, at: Date.now() };
    if (document.activeElement?.dataset.key === "send:" + ref) this.#refocus = "draft:" + ref;      // sent by keyboard: the button is disabled meanwhile
    this.#drafts.delete(ref);      // the box is free for the next one while this is on its way
    this.#draw();
    try { await this.#store.say(...rowOf(ref), text); }
    catch (e) {
      this.#drafts.set(ref, [text, this.#drafts.get(ref)].filter(Boolean).join("\n"));
      this.#notice(`The message was not sent: ${reason(e)}`);
    }
    this.#sending.delete(ref);
    if (this.shown) this.#draw();
  }

  async #unhandle(ref) {
    try { await this.#store.unhandle(...rowOf(ref)); }
    catch (e) { this.#notice(`Not saved: ${reason(e)}`); this.#store.refresh(); }
  }

  async #openDoc(path) {
    let found;
    try { found = await api("GET", "api/doc?path=" + encodeURIComponent(path)); }
    catch (e) { this.#notice(e.status === 404 ? `There is no document called “${path}” here.` : `“${path}” did not open: ${reason(e)}`); return; }
    this.#files.reveal(found.path);
    this.#documents.open(found.path);
  }
}
