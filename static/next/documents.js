// Which document is open, and going from one to the next. A document is left only once the server has its text; until
// then, and if the next one does not arrive, it stays as it was.
import { latestWins, wasAborted } from "../latest.js?v=slow1";
import { api, clientLog } from "./api.js?v=n2";
import { DocumentSession } from "./session.js?v=n2";

const REOPEN_AFTER_MS = 3000, LOAD_TIMEOUT_MS = 30000;

export class Documents {
  #navigation = latestWins();
  #options;
  #reopenTimer = null; #reopening = false;
  #handing = new Set();      // sessions that are off the page and still have text to give
  active = null;       // the DocumentSession on show
  opening = null;      // the path being opened

  // options: mount, extensions, and the callbacks onOpening(path), onOpened(path or null), onFailed(path, message),
  // onClosed(), onStatus(text, kind) and onNotice(text)
  constructor(options) {
    this.#options = options;
    const wake = () => { if (!document.hidden) this.active?.wake(); };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("beforeunload", (e) => {
      if (!this.active) return;
      if (this.active.unsaved || this.#handing.size) { e.preventDefault(); e.returnValue = ""; }      // typing the server has not stored would go with the tab
      this.active.settle();
    });
  }

  get path() { return this.opening ? null : this.active?.path ?? null; }

  open(path) {
    const { active } = this;
    if (active?.path !== path) return this.#switch(path);
    if (active.over) return this.#reopen(active);
    if (this.opening) this.#stay();      // back to the one that is still here
    active.focus();
  }

  // ---- to another document ----
  async #switch(path) {
    const leaving = this.active, ticket = this.#navigation.begin();
    const focused = leaving?.view.hasFocus;
    this.opening = path;
    leaving?.hold(true);
    this.#options.onOpening(path);
    try {
      const [loaded, settled] = await Promise.all([this.#load(path, ticket.signal), leaving ? leaving.settle() : true]);
      if (!ticket.isLatest()) return;
      if (!settled || (leaving?.unsaved && !await leaving.settle())) throw new Error(`“${leaving.path}” could not be saved, so it stays open.`);
      if (!ticket.isLatest()) return;
      this.#show(loaded).focus();
      this.#options.onOpened(path);
    } catch (e) {
      if (wasAborted(e) || !ticket.isLatest()) return;
      clientLog("warn", `next: open of ${path} failed: ${e.message}`);
      this.#stay();
      if (focused) leaving.focus();
      this.#options.onFailed(path, e.status === 404 ? "That document is not there any more." : e.status ? "The server could not open it." : e.message);
    }
  }

  // The switch under way is given up and the document that was open goes on. One whose session ended meanwhile is opened again.
  #stay() {
    this.#navigation.begin();
    this.opening = null;
    this.active?.hold(false);
    this.#options.onOpened(this.active?.path ?? null);
    if (this.active?.over) this.#reopen(this.active);
  }

  // ---- the same document, on a new session, because the one it had ended (a restart, a move, a deletion) ----
  // The editor takes typing throughout: what is typed while the text goes out and comes back is carried over at the end.
  async #reopen(session, maybeDeleted = false) {
    if (this.#reopening) return;
    this.#reopening = true;
    clearTimeout(this.#reopenTimer);
    const here = () => session === this.active && !this.opening;
    try {
      while (here()) {
        const path = session.path;
        if (maybeDeleted && !session.unsaved && !await this.#exists(path)) { if (here()) this.#gone(path); return; }
        if (!await session.settle()) return;      // the session tries again by itself, unless the server refused the text
        const sent = session.content, loaded = await this.#load(path);
        if (here() && session.path === path) { this.#swap(session, loaded, sent); return; }      // else left, or moved meanwhile
      }
    } catch (e) {
      clientLog("warn", `next: ${session.path} could not be opened again: ${e.message}`);
      if (e.status === 404 && here()) this.#gone(session.path);
      else this.#reopenTimer = setTimeout(() => { if (here()) this.#reopen(session); }, REOPEN_AFTER_MS);
    } finally { this.#reopening = false; }
  }

  #swap(before, loaded, sent) {
    const { state, scrollDOM, hasFocus } = before.view, { anchor, head } = state.selection.main, top = scrollDOM.scrollTop;
    this.active = null;      // #show closes what is open, and this one still has text to give
    const now = this.#show(loaded), end = () => now.view.state.doc.length;
    if (before.carryInto(now, sent)) before.close(); else this.#handOver(before);
    now.view.dispatch({ selection: { anchor: Math.min(anchor, end()), head: Math.min(head, end()) } });
    now.view.scrollDOM.scrollTop = top;
    if (hasFocus) now.focus();
    this.#options.onOpened(now.path);
  }

  // Typing that has no place in the new session as it is, because others wrote meanwhile. The server merges it in, and the
  // new session brings it here.
  async #handOver(before) {
    before.view.dom.remove();
    this.#handing.add(before);
    while (!await before.settle() && !before.refused) await new Promise((ok) => setTimeout(ok, REOPEN_AFTER_MS));
    this.#handing.delete(before);
    before.close();
  }

  #show(loaded) {
    this.active?.close();
    this.opening = null;
    const { mount, extensions, onStatus, onNotice } = this.#options;
    onStatus("saved", "saved");
    return this.active = new DocumentSession(loaded, { mount, extensions, onStatus, onNotice,
      onEnded: (session, maybeDeleted) => { if (session === this.active && !this.opening) this.#reopen(session, maybeDeleted); } });
  }

  #load(path, signal) { return api("GET", "api/doc?collab=1&path=" + encodeURIComponent(path), null, signal ?? AbortSignal.timeout(LOAD_TIMEOUT_MS)); }
  async #exists(path) { return (await api("GET", "api/structure")).documents.some((d) => d.path === path); }

  #gone(path) {
    this.#close();
    this.#options.onNotice(`“${path}” was deleted.`);
  }

  #close() {
    this.active.close();
    this.active = null;
    this.#options.onClosed();
  }

  // ---- for the list ----
  // Takes the documents `match` picks off the page, their text on the server first. False when it could not be saved.
  async leave(match) {
    if (this.opening && match(this.opening)) this.#stay();
    const session = this.active;
    if (!session || !match(session.path)) return true;
    if (!await session.settle()) return false;
    if (this.active !== session) return this.leave(match);
    const next = this.opening;
    this.#navigation.begin();
    this.opening = null;
    this.#close();
    if (next) this.open(next);
    return true;
  }

  // Runs a move, and takes the open document along if it was moved.
  async moving(newPath, work) {
    const session = this.active, to = session && newPath(session.path);
    if (!to) return work();
    await session.whileMoving(work);
    session.moved(to);
  }
}
