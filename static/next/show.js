// The assistant pointing (backend/extensions/show.py): a document opened, its section or passages left bright while the
// rest of the text is dimmed (show-marks.js draws that). Only while the focus is in the chat, which keeps it, or in a
// conversation on a row of the Morning page, which makes way; on a phone also while the chat is the sheet over the page,
// which the show takes away, and the chat's tab brings back. The
// Morning page and a row of it can be pointed at too: it comes over the document, or goes to the row where it is up. Every page
// that hears a show tells the server what it did: shown, or not and why, by a name the server has words for. After a move
// there is a way back: the button by the title, and the browser's Back.
import { EditorView } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { api } from "./api.js?v=n2";
import { placeIn } from "./rebase.js?v=n2";
import { draw, fit, lights, lightsOf, lit, NONE, undraw } from "./show-marks.js?v=n3";

const PAGE = Math.random().toString(36).slice(2);      // this page, among those that answer
const MOVED_PX = 40;      // a scroll smaller than this has not taken anyone anywhere
const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
export const answer = (id, said) => { if (!id) return; api("POST", "api/show/answer", { id, page: PAGE, ...said }).catch(() => {}); };      // one that is lost is "no answer"

// What has the focus, where that is not the chat: null in the chat.
export function focusedIn() {
  const at = document.activeElement;
  if (!at || at === document.body) return "nowhere";
  if (at.closest(".chat")) return null;
  const parts = { '[data-slot$="-content"], dialog': "dialog", ".mo": "morning", "#figure-view": "figure", "#editor, #preview": "document", ".comments": "comments",
    ".tickets": "tickets", ".figures": "figures", ".terminal": "terminal", ".docs": "list", ".top, .status, .page-bar, .tabbar": "toolbar", main: "document" };
  return Object.entries(parts).find(([selector]) => at.closest(selector))?.[1] ?? "elsewhere";
}

// A window that is one part alone has no document: it answers, so that what is in use can be told.
export function answerAsPart(stream) {
  stream.addEventListener("stream", ({ detail }) => { if (["show", "show_morning", "show_code", "code_ask"].includes(detail.type)) answer(detail.id, detail.clear ? { shown: true } : { shown: false, reason: "part" }); });
}

// Where `place` ({ line, col, quote }) is now: the occurrence of its words nearest to where the server saw them.
function locate(doc, { line, col, quote }) {
  const text = doc.toString(), near = doc.line(Math.min(line, doc.lines)).from + col;
  let best = -1;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
  return best < 0 ? null : { from: best, to: best + quote.length };
}

export class Show {
  #documents; #reading; #preview; #button; #title; #morning; #small; #figure; #toChat; #notice; #elsewhere; #hosted; #asked = 0; #here = null;      // the path what is lit belongs to
  #view = null;          // the editor of the open document
  #follow = true;        // the owner's switch, kept by the server, which tells no page to move while it is off
  #target = null;        // where this is taking the page, so that it is not taken for the owner's own switch
  #touched = 0;          // counts what the owner does in the document
  #leaving = null;       // where the page was before a move that is not finished
  #back = null;          // and where they were before it was moved, while the way back is offered
  #spots = new Map();    // those places, by the number the browser's history has
  #count = 0;

  // `button` is the way back. `small()` and `morning()` are those parts, where there are. `figure(path)` asks for a
  // figure's source to be on show, and `toChat()` gives the chat's box the focus where the chat is on show. `ready`
  // resolves true where this instance has the server's side of it. `elsewhere(path)` gives the Show of another pane where the
  // document is to be shown there; that one is `hosted`: this page has the chat and its rules, and hands it what passed them.
  constructor({ stream, documents, reading, preview, button, morning, small, figure, toChat, notice, elsewhere = () => null, hosted = false }) {
    this.#elsewhere = elsewhere; this.#hosted = hosted;
    this.#documents = documents; this.#reading = reading; this.#preview = preview; this.#button = button;
    this.#morning = morning; this.#small = small; this.#figure = figure; this.#toChat = toChat; this.#notice = notice;
    this.#title = button.previousElementSibling;
    if (!hosted) stream.addEventListener("stream", ({ detail }) => this.#heard(detail));
    for (const type of ["keydown", "pointerdown", "wheel", "touchstart"]) {
      preview.parentElement.addEventListener(type, (e) => { if (e.key !== "Escape") this.#touched++; }, { capture: true, passive: true });
    }
    if (hosted) { this.#escape(); this.ready = Promise.resolve(false); return; }      // its pane has a way back of its own (trail.js)
    button.onclick = () => this.goBack();
    this.#escape();
    // An entry of a way back is taken here alone: in the capture phase, ahead of the Morning page's own reading of the
    // address, which would show the page or open a document a second time.
    window.addEventListener("popstate", (e) => {
      const spot = this.#spots.get(e.state?.vwnShow);
      if (!spot) return;
      e.stopImmediatePropagation();
      this.#restore(spot);
    }, true);
    this.ready = this.#read();
    stream.addEventListener("connected", () => this.#read());      // it may have been switched elsewhere meanwhile
  }

  get follows() { return this.#follow; }

  // Where this is taking the page: the Morning page stays over it until it is there (next.js).
  get taking() { return this.#target; }

  async setFollow(on) {
    this.#follow = on;
    try { await api("POST", "api/show/follow", { follow: on }); }
    catch { this.#follow = !on; this.#notice("Not changed: the server could not be reached."); }
  }

  async #read() {
    try { this.#follow = (await api("GET", "api/show")).follow; return true; }
    catch { return false; }
  }

  #heard(event) {
    if (event.type === "show" || event.type === "show_morning") this.#receive(event);
    else if (event.type === "show_follow") this.#follow = event.follow;
    else if (event.type === "moved") {
      for (const spot of this.#spots.values()) if (spot.path === event.old) spot.path = event.path;
      if (this.#here === event.old) this.#here = event.path;
    }
  }

  // Escape brings the rest back, and puts the way back away, when nothing nearer took the key.
  #escape() {
    const over = () => !!document.querySelector('[data-slot$="-content"][data-open]');
    let was = null;
    document.addEventListener("keydown", () => { was = { page: document.body.className, over: over() }; }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || was?.over || document.body.className !== was?.page) return;
      if (this.#lit) this.clear();
      this.#forget();
    });
  }

  get #lit() { const view = this.#documents.active?.view; return !!view && lit(lightsOf(view.state)); }

  // Why this page is not to act on a show, or null. With `there`, it is for another pane, so what covers this one is no matter.
  #why(show, there = false) {
    const documents = this.#documents;
    if (show.own) return this.#reading.writing && documents.path !== show.path ? "writing" : null;
    if (this.#hosted) return documents.path !== show.path && this.#reading.writing ? "writing" : documents.path === show.path && this.#reading.version ? "version" : null;
    if (!document.hasFocus()) return "away";
    if (there) return focusedIn();
    if (document.querySelector("main.tour-on")) return "code";      // VS Code is over the document (code-tour.js)
    if (document.querySelector("main.spread-on")) return "reading";      // an open book is (spread.js)
    const small = this.#small(), morning = this.#morning();
    if (!small?.chatInFront && !morning?.talking) {      // a phone with its chat up: nothing is under anyone's hands
      if (small?.covered) return "covered";
      const at = focusedIn();
      if (at) return at;
    }
    if (morning?.unsent) return "writing";
    if (documents.opening && documents.opening !== this.#target) return "opening";      // the owner's choice; a show's own gives way
    if (show.type === "show_morning") return !morning ? "unloaded" : !morning.shown && this.#reading.writing ? "writing" : null;
    if (documents.path !== show.path) return this.#reading.writing ? "writing" : null;
    return this.#reading.version && !morning?.shown ? "version" : null;      // under the Morning page it is not on show
  }

  clear() {
    this.#documents.active?.view.dispatch({ effects: lights(NONE) });
    this.rendered();
  }

  // Another document is being opened: unless this is doing it, the owner is, and the way back is no longer wanted.
  opening(path) { if (path !== this.#target && path !== this.#documents.active?.path) this.#forget(); }

  // The Morning page was closed: by the owner, the way back from it is no longer wanted.
  left() { if (this.#back?.over && !this.#target) this.#forget(); }

  // `view` is the open document's editor, or null. `reopened`: a new one for the same document (a restart, a rename),
  // which takes the lights.
  attach(view, reopened = false) {
    const old = this.#view;
    this.#view = view;
    if (!view) this.#forget();
    if (!view || !reopened || !old || old === view || !lit(lightsOf(old.state))) return;
    const was = old.state.doc.toString(), now = view.state.doc.toString(), { passages, sections } = lightsOf(old.state);
    const carried = (list) => list.map((s) => ({ ...s, from: placeIn(was, now, s.from), to: placeIn(was, now, s.to) })).filter((s) => s.to > s.from);
    this.#here = this.#documents.path;
    view.dispatch({ effects: lights({ passages: carried(passages), sections: carried(sections) }) });
    this.rendered();
  }

  // The owner's own press on a place: { path, quote? }.
  go({ path, quote }) { return this.#receive({ type: "show", own: true, path, of: quote ? 1 : 0, passages: quote ? [{ n: 1, line: 1, col: 0, quote }] : [] }); }

  // One that passed the rules of the page around this pane.
  take(show) { return this.#receive(show); }

  // A show that is acted on overtakes the one before; one that is not changes nothing.
  async #receive(show) {
    if (show.clear) {
      this.#asked++;
      this.#leaving = this.#target = null;
      this.clear();
      if (!this.#hosted) for (const other of this.#elsewhere(null) ?? []) other.clear();
      answer(show.id, { shown: true });
      return;
    }
    const other = !this.#hosted && show.type === "show" && this.#elsewhere(show.path);
    const why = this.#why(show, !!other);
    if (!why && other) { this.#asked++; this.clear(); await other.take(show); return; }
    if (why) { answer(show.id, { shown: false, reason: why }); return; }
    const asked = ++this.#asked;
    // the first place, where a newer show overtakes one on its way; the Morning page is always a place of its own
    const spot = (!this.#morning()?.shown && this.#leaving) || this.#where();
    if (show.type === "show_morning") { await this.#toMorning(show, asked, spot); return; }
    this.#leaving = spot;
    this.#target = show.path;
    try {
      await this.#go(show, asked, spot);
    } finally {
      if (asked === this.#asked) this.#target = this.#leaving = null;
    }
  }

  // Up already, the Morning page only goes to the day and the row; else it comes over the document, with a way back to it.
  async #toMorning(show, asked, spot) {
    const morning = this.#morning(), over = !morning.shown;
    this.#leaving = this.#target = null;
    morning.show(show.latest ? null : show.date, { push: over && !spot, focus: false });
    if (over && spot) this.#offer(spot, morning);
    const wrong = await morning.reach(show), reason = asked !== this.#asked ? "replaced" : wrong;
    answer(show.id, reason ? { shown: false, reason } : { shown: true });
  }

  async #go(show, asked, spot) {
    const documents = this.#documents, reading = this.#reading;
    const not = (reason) => answer(show.id, { shown: false, reason });
    if (documents.path !== show.path) {
      const touched = this.#touched;
      if (show.passages.length || show.target || show.heading) this.#figure(show.path);
      answer(show.id, { opening: true });
      // a phone's sheet closes as the document opens, and the focus goes to nothing
      // left: the focus has gone somewhere else since (on a phone it may have been on the chat's tab all along)
      const was = document.activeElement;
      const left = () => !this.#hosted && !show.own && (!document.hasFocus() || this.#morning()?.unsent
        || (document.activeElement !== was && !this.#morning()?.talking && !["nowhere", null].includes(focusedIn())));
      const failed = await documents.open(show.path, { quietly: true, unless: () => asked !== this.#asked || touched !== this.#touched || left() });
      if (documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : failed || "left"); return; }
      if (spot?.path) reading.setPreview(spot.preview, false);      // the view they were in
    }
    this.#small()?.away();      // the document in front, the chat's draft kept
    const morning = this.#morning();
    if (morning?.shown) {      // only now that the document is there to be seen
      morning.leave();
      if (reading.version) reading.back(false);
      if (document.activeElement === document.body) this.#toChat();
      if (spot?.morning) {      // the way back is there from this moment
        this.#offer(spot);
        spot = this.#leaving = null;
      }
    }
    // what was just written may not have arrived yet
    const wanted = [...show.passages, ...(show.target ? [show.target] : [])];
    for (let i = 0; i < 20 && wanted.some((p) => !locate(documents.active.view.state.doc, p)); i++) await new Promise((ok) => setTimeout(ok, 100));
    if (asked !== this.#asked || documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : "opening"); return; }
    this.#light(show);
    await frame();      // "shown" is said of what is on the screen, and the notes are fitted to it
    const scroller = documents.active?.view.scrollDOM;
    if (scroller) fit(scroller, scroller.getBoundingClientRect().right);
    if (asked !== this.#asked || documents.path !== show.path) { not(asked !== this.#asked ? "replaced" : "opening"); return; }
    if (spot) this.#offer(spot);
    answer(show.id, this.#report(show));
  }

  // What came of lighting it: { shown, reason?, view, lit, missed }.
  #report(show) {
    const { view } = this.#documents.active, preview = this.#reading.preview, box = preview ? this.#preview : view.scrollDOM;
    const located = lightsOf(view.state).passages.map((p) => p.n);
    const lit = preview ? [...box.querySelectorAll("mark[data-shown]")].map((el) => Number(el.dataset.shown)) : located;
    const missed = show.passages.filter((p) => !lit.includes(p.n)).map(({ n }) => ({ n, why: located.includes(n) ? "unmarked" : "missing" }));
    const said = { view: preview ? "preview" : "editor", lit, missed };
    const inSight = (el) => {
      const at = el.getBoundingClientRect(), within = box.getBoundingClientRect();
      return at.height > 0 && at.bottom > Math.max(0, within.top) && at.top < Math.min(innerHeight, within.bottom);
    };
    if (!box.clientHeight) return { ...said, shown: false, reason: "sight" };      // a figure whose source is not on show
    if (!(show.passages.length || show.heading || show.target)) return { ...said, shown: true };
    const found = box.querySelector(preview ? "mark.next-shown" : ".cm-shown") ?? box.querySelector(preview ? ".next-shown-block" : ".cm-shown-line");
    if (!found) return { ...said, shown: false, reason: this.#lit ? "sight" : "missing" };
    return inSight(found) ? { ...said, shown: true } : { ...said, shown: false, reason: "sight" };
  }

  #light(show) {
    const { view } = this.#documents.active, { doc } = view.state;
    const passages = show.passages.map((p) => { const at = locate(doc, p); return at && { ...at, n: p.n, label: show.of > 1 ? p.n : 0, note: p.note }; }).filter(Boolean);
    const sections = [];
    if (show.heading && !show.passages.length) sections.push({ from: doc.line(Math.min(show.heading.line, doc.lines)).from, to: doc.line(Math.min(show.heading.to, doc.lines)).to });
    const target = show.target && locate(doc, show.target);
    if (target && !show.passages.length && !show.heading) sections.push(target);
    const at = show.heading ? doc.line(Math.min(show.heading.line, doc.lines)).from : (target ?? passages[0])?.from;
    view.dispatch({ effects: [lights({ passages, sections }), ...(at === undefined ? [] : [EditorView.scrollIntoView(at, { y: "start", yMargin: view.scrollDOM.clientHeight / 5 })])] });
    this.#here = show.path;
    this.#reading.freshen();      // the rendered view may not have been drawn from what was just written
    this.rendered();
    if (at === undefined || !this.#reading.preview) return;
    const line = doc.lineAt(at).number, article = this.#preview;
    const block = (!show.heading && article.querySelector("mark.next-shown")) || [...article.children].find((el) => Number(el.dataset.to) >= line);
    if (block) article.scrollTop += block.getBoundingClientRect().top - article.getBoundingClientRect().top - article.clientHeight / 5;
  }

  // The rendered view was drawn again, or what is lit changed.
  rendered() {
    const article = this.#preview, session = this.#documents.active;
    undraw(article);
    if (!this.#reading.preview || this.#reading.version || !session || session.path !== this.#here || !this.#lit) return;
    draw(article, session.view.state.doc, lightsOf(session.view.state));
    fit(article, article.getBoundingClientRect().right);
  }

  // ---- the way back ----
  #where() {
    const session = this.#documents.active, morning = this.#morning()?.shown ? this.#morning().place : null;
    if (!session && !morning) return null;
    const place = { url: location.pathname + location.search, morning, path: session?.path ?? null };
    if (!session) return place;
    const { view } = session, { anchor, head } = view.state.selection.main;
    return { ...place, preview: this.#reading.preview, version: this.#reading.version, anchor, head, text: view.state.doc.toString(),
      focused: view.hasFocus, top: view.scrollDOM.scrollTop, snapshot: view.scrollSnapshot(), read: this.#preview.scrollTop };
  }

  // Offered where the page was in fact moved. The first place is kept while the owner has done nothing in the document
  // since: several shows in a row are one trip away from it. `over` is the Morning page, when that is where it went.
  #offer(spot, over = null) {
    if (this.#hosted) return;
    const view = this.#documents.active?.view, now = this.#reading.preview ? this.#preview.scrollTop : view?.scrollDOM.scrollTop;
    if (!over && !spot.morning && spot.path === this.#documents.path && Math.abs(now - (spot.preview ? spot.read : spot.top)) <= MOVED_PX) return;
    const kept = !spot.morning && this.#back?.touched === this.#touched && (!over || history.state?.vwnShowTo === this.#back.n) ? this.#back : null;
    if (over) over.carry(this.#button); else this.#title.after(this.#button);
    if (kept) { kept.over = !!over; history.replaceState({ vwnShowTo: kept.n }, ""); return; }
    const here = location.pathname + (over?.address ?? "?doc=" + encodeURIComponent(this.#documents.path));
    this.#back = { ...spot, over: !!over, n: ++this.#count, touched: this.#touched };
    this.#spots.set(this.#back.n, this.#back);
    history.replaceState({ vwnShow: this.#back.n }, "", spot.url);
    history.pushState({ vwnShowTo: this.#back.n }, "", here);
    this.#button.hidden = false;
  }

  #forget() {
    this.#back = null;
    this.#button.hidden = true;
    this.#title.after(this.#button);
  }

  goBack() {
    const back = this.#back;
    if (!back) return;
    if (history.state?.vwnShowTo === back.n) history.back(); else this.#restore(back);      // the browser's own Back, where that is it
  }

  // Document, view, caret and scroll, as they were; and the Morning page over them, where it was.
  async #restore(spot) {
    const documents = this.#documents, reading = this.#reading, elsewhere = !!spot.path && documents.path !== spot.path;
    if (elsewhere && reading.writing) { this.#notice("Finish the note you are writing first."); return; }
    this.#asked++;      // a show on its way is given up
    this.#leaving = null;
    this.clear();
    this.#forget();
    this.#target = spot.path;
    // the Morning page first, so that the document under it is not seen on the way
    if (spot.morning) this.#morning()?.back(spot.morning); else this.#morning()?.leave();
    if (!spot.morning && new URLSearchParams(location.search).has("morning")) history.replaceState(null, "", spot.url);
    try {
      if (elsewhere) {
        await documents.open(spot.path, { quietly: !spot.focused });
        if (documents.path !== spot.path) return;
      }
      this.#small()?.away();
      if (!spot.path) return;
      if (reading.preview !== spot.preview) reading.setPreview(spot.preview, false);
      const { view } = documents.active, now = view.state.doc.toString();
      view.dispatch({ selection: { anchor: placeIn(spot.text, now, spot.anchor), head: placeIn(spot.text, now, spot.head) } });
      if (spot.version) await reading.show(spot.version);
      if (spot.preview || spot.version) this.#preview.scrollTop = spot.read;
      else if (now === spot.text) view.dispatch({ effects: spot.snapshot });
      else view.scrollDOM.scrollTop = spot.top;
      if (spot.focused && !reading.covering) view.focus();
    } finally { this.#target = null; }
  }
}
