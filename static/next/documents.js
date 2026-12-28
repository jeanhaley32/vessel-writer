// Which document is open, and going from one to the next. A document is left only once the server has its text; until
// then, and if the next one does not arrive, it stays as it was.
import { latestWins, wasAborted } from "../latest.js?v=slow1";
import { api, clientLog } from "./api.js?v=n1";
import { DocumentSession } from "./session.js?v=n1";

const REOPEN_AFTER_MS = 3000;

export class Documents {
  #navigation = latestWins();
  #options;
  #reopenTimer = null;
  active = null;       // the DocumentSession on show
  opening = null;      // the path being opened

  // options: mount, extensions, and the callbacks onOpening(path), onOpened(path), onFailed(path, message, stillOpen),
  // onClosed(), onStatus(text, kind) and onNotice(text)
  constructor(options) {
    this.#options = options;
    const wake = () => { if (!document.hidden) this.active?.wake(); };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("beforeunload", (e) => {
      if (!this.active) return;
      if (this.active.unsent) { e.preventDefault(); e.returnValue = ""; }      // typing the server has not got would go with the tab
      this.active.settle();
    });
  }

  get path() { return this.opening ? null : this.active?.path ?? null; }

  async open(path) {
    const leaving = this.active;
    if (leaving && leaving.path === path && !leaving.over && !this.opening) { leaving.focus(); return; }
    const ticket = this.#navigation.begin(), again = leaving?.path === path;
    clearTimeout(this.#reopenTimer);
    this.opening = path;
    leaving?.hold(true);
    if (!again) this.#options.onOpening(path);
    try {
      const settling = leaving ? leaving.settle() : Promise.resolve(true);
      if (again) await settling;      // read back only once it is written
      const [loaded, settled] = await Promise.all([
        api("GET", "api/doc?collab=1&path=" + encodeURIComponent(path), null, ticket.signal), settling]);
      if (!ticket.isLatest()) return;
      if (!settled || (leaving?.dirty && !await leaving.settle())) throw new Error(`“${leaving.path}” could not be saved, so it stays open.`);
      if (!ticket.isLatest()) return;
      this.#show(loaded, again ? leaving : null);
    } catch (e) {
      if (wasAborted(e) || !ticket.isLatest()) return;
      this.opening = null;
      leaving?.hold(false);
      clientLog("warn", `next: open of ${path} failed: ${e.message}`);
      this.#options.onFailed(path, e.status === 404 ? "That document is not there any more." : e.status ? "The server could not open it." : e.message, !!leaving);
      if (leaving?.over && e.status !== 404) this.#reopenTimer = setTimeout(() => this.#ended(leaving), REOPEN_AFTER_MS);
    }
  }

  #show(loaded, same) {
    const at = same && { head: same.view.state.selection.main.head, top: same.view.scrollDOM.scrollTop };
    this.active?.close();
    this.opening = null;
    const { mount, extensions, onStatus, onNotice } = this.#options;
    this.active = new DocumentSession(loaded, { mount, extensions, onStatus, onNotice, onEnded: (session) => this.#ended(session) });
    onStatus("saved", "saved");
    if (at) {
      const { view } = this.active;
      view.dispatch({ selection: { anchor: Math.min(at.head, view.state.doc.length) } });
      view.scrollDOM.scrollTop = at.top;
    }
    this.active.focus();
    this.#options.onOpened(this.active.path);
  }

  // The live session of a document ended (a restart, a move): the text goes to the server and the document is opened again.
  // While another document is being opened that switch settles this one itself.
  #ended(session) {
    if (session === this.active && !this.opening) this.open(session.path);
  }

  // Takes the open document off the page, its text on the server first. False when it could not be saved.
  async leave() {
    if (!this.active) return true;
    if (!await this.active.settle()) return false;
    this.active.close();
    this.active = null;
    this.#options.onClosed();
    return true;
  }
}
