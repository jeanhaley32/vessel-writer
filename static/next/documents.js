// Which document is open, and going from one to the next. A document is left only once the server has its text; until
// then, and if the next one does not arrive, it stays as it was.
import { latestWins, wasAborted } from "../latest.js?v=slow1";
import { api, clientLog } from "./api.js?v=n2";
import { carry, placeIn } from "./rebase.js?v=n2";
import { DocumentSession } from "./session.js?v=n5";

const REOPEN_AFTER_MS = 3000, LOAD_TIMEOUT_MS = 30000;
const nothingFocused = () => !document.activeElement || document.activeElement === document.body;      // focus is given back only where nothing took it
const CARRY_TRIES = 3;      // rounds a reopen makes with the editor free before it holds it for one

export class Documents {
  #navigation = latestWins();
  #options;
  #reopenTimer = null; #reopening = false;
  active = null;       // the DocumentSession on show
  opening = null;      // the path being opened

  // options: mount, extensions, and the callbacks onOpening(path), onOpened(path or null, reopened), onFailed(path, message),
  // onChosen() (the one already here was asked for), onClosed(), onStatus(text, kind) and onNotice(text)
  constructor(options) {
    this.#options = options;
    const wake = () => { if (!document.hidden) this.active?.wake(); };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("beforeunload", (e) => {
      if (!this.active) return;
      if (this.active.unsaved) { e.preventDefault(); e.returnValue = ""; }      // typing the server has not stored would go with the tab
      this.active.settle();
    });
  }

  get path() { return this.opening ? null : this.active?.path ?? null; }

  // `quietly`: the keyboard stays where it is. `unless()` is asked at the last moment before the document on show is let
  // go, and true keeps it; it takes typing meanwhile. Where the document is not opened it resolves to why: "left" (unless),
  // "opening" (another was asked for), "save_failed" or "open_failed".
  open(path, how = {}) {
    const { active } = this;
    if (active?.path !== path) return this.#switch(path, how);
    this.#options.onChosen?.();
    if (this.opening) this.#stay();      // back to the one that is still here
    else if (active.over) this.#reopen(active);
    if (!how.quietly) active.focus();
  }

  // ---- to another document ----
  async #switch(path, { quietly = false, unless = null }) {
    const leaving = this.active, ticket = this.#navigation.begin();
    const focused = leaving?.view.hasFocus;
    this.opening = path;
    if (!unless) leaving?.hold(true);
    this.#options.onOpening(path);
    try {
      const [loaded, settled] = await Promise.all([this.#load(path, ticket.signal), leaving ? leaving.settle() : true]);
      if (!ticket.isLatest()) return "opening";
      if (!settled || (leaving?.unsaved && !await leaving.settle())) throw Object.assign(new Error(`“${leaving.path}” could not be saved, so it stays open.`), { unsaved: true });
      if (!ticket.isLatest()) return "opening";
      if (unless?.()) { this.#stay(); return "left"; }
      const shown = this.#show(loaded);
      if (!quietly) shown.focus();
      this.#options.onOpened(path);
    } catch (e) {
      if (wasAborted(e) || !ticket.isLatest()) return "opening";
      clientLog("warn", `next: open of ${path} failed: ${e.message}`);
      this.#stay();
      if (focused) leaving.focus();
      this.#options.onFailed(path, e.status === 404 ? "That document is not there any more." : e.status ? "The server could not open it."
        : e.name === "TypeError" ? "The server could not be reached." : e.message);
      return e.unsaved ? "save_failed" : "open_failed";
    }
  }

  // The switch under way is given up and the document that was open goes on. One whose session ended meanwhile is opened again.
  #stay() {
    this.#navigation.begin();
    this.opening = null;
    this.active?.hold(false);
    this.#options.onOpened(this.active?.path ?? null);
    if (this.active) this.#options.onStatus(...(this.active.unsaved ? ["editing…", "editing"] : ["saved", "saved"]));
    if (this.active?.over) this.#reopen(this.active);
  }

  // ---- the same document, on a new session, because the one it had ended (a restart, a move, a deletion) ----
  // The editor takes typing throughout. Each round hands the text over, notes it (`sent`), and reads the document; if no
  // write began meanwhile, what was typed since `sent` is exactly what the server lacks, and it is put into the new
  // session as typing. Where others changed the same part, the next round lets the server merge it; after a few such
  // rounds the editor is held for one, so that it ends.
  async #reopen(session, maybeDeleted = false) {
    if (this.#reopening) return;
    this.#reopening = true;
    clearTimeout(this.#reopenTimer);
    const here = () => session === this.active && !this.opening;
    let held = false, focused = false;
    try {
      for (let round = 1; here(); round++) {
        await session.ready();
        const path = session.path;
        if (maybeDeleted && !session.unsaved && !await this.#exists(path)) {
          if (here() && !session.unsaved && session.path === path) { this.#gone(path); return; }
          continue;      // typed meanwhile: its text is kept, which brings the document back
        }
        maybeDeleted = false;
        if (round > CARRY_TRIES && !held) { focused = session.view.hasFocus; session.hold(held = true); }
        if (!await session.settle()) return;      // the session tries again by itself, unless the server refused the text
        const sent = session.content, sends = session.sends;
        const loaded = await this.#load(path).catch((e) => { if (e.status !== 404) throw e; return null; });
        await session.ready();      // a move begun while it was read: what was read may be from before it, under the old name
        if (!here()) return;
        if (session.path !== path || session.sends !== sends) continue;      // moved, or a write went out while it was read
        if (!loaded) {
          if (!session.unsaved) { this.#gone(path); return; }
          continue;
        }
        const typed = carry(sent, session.content, loaded.content);
        if (typed === false) continue;
        this.#swap(session, loaded, typed, focused);
        return;
      }
    } catch (e) {
      clientLog("warn", `next: ${session.path} could not be opened again: ${e.message}`);
      this.#reopenTimer = setTimeout(() => { if (here()) this.#reopen(session); }, REOPEN_AFTER_MS);
    } finally {
      this.#reopening = false;
      if (held && session === this.active) { session.hold(false); if (focused && nothingFocused()) session.focus(); }
    }
  }

  // The new session takes the old one's place: what was typed and not yet sent, the caret and the scroll go along.
  #swap(before, loaded, typed, focused) {
    const { state, scrollDOM } = before.view, hasFocus = before.view.hasFocus || (focused && nothingFocused()), { anchor, head } = state.selection.main, top = scrollDOM.scrollTop;
    const was = before.content;
    this.active = null;      // #show closes what is open; this one is closed here
    before.close();
    const now = this.#show(loaded);
    if (typed) now.view.dispatch({ changes: typed });
    now.view.dispatch({ selection: { anchor: placeIn(was, now.content, anchor), head: placeIn(was, now.content, head) } });
    now.view.scrollDOM.scrollTop = top;
    if (hasFocus) now.focus();
    this.#options.onOpened(now.path, true);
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
    this.#options.onNotice(`“${path}” is not there any more: it was deleted, or moved while this page could not follow.`);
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

  // Runs a move, and takes the open document along if it was moved. One move at a time: each has to know where the last
  // one left the document.
  #moves = Promise.resolve();
  moving(newPath, work) {
    const run = () => {
      const session = this.active, to = session && newPath(session.path);
      return to ? session.whileMoving(to, work) : work();
    };
    const done = this.#moves.then(run, run);
    this.#moves = done.catch(() => {});
    return done;
  }
}
