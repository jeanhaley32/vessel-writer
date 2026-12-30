// One open document: its live Yjs session, its CodeMirror view, and getting what is typed to the server.
//
// Each open document is its own object, so while the next one loads the one being left keeps its view, its unsaved text
// and its retries. It is closed only after the server has its text (settle), which is why a switch that fails can put it
// back as it was. No page element is touched here but the `mount` the view is put in; everything said to the
// writer goes through onStatus and onNotice.
//
// The rules that keep text safe, the same as static/app.js:
// - a live update the network drops is sent again (youtbox.js), never written as text while its session is live, because
//   the server would merge the same typing twice;
// - when the session is over (server restarted, document moved), the text goes in as an external write that names the
//   text this tab last shared with the server as its base, and the document is opened again on the new session;
// - only what this tab wrote is handed over: a tab that merely watched has nothing to add, and must not bring back a
//   document that was deleted;
// - one write at a time, so an older text can never arrive after a newer one;
// - "saved" means the server stored the text, not only that it has the updates;
// - an empty text never replaces one that had content.
import { Y, EditorView, EditorState, keymap, defaultKeymap, history, historyKeymap, indentWithTab, yCollab, Awareness,
  encodeAwarenessUpdate, applyAwarenessUpdate } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { updateOutbox } from "../youtbox.js?v=yob6";
import { api, clientLog } from "./api.js?v=n2";

const SAVE_AFTER_MS = 1200, SETTLE_WAIT_MS = 5000, POST_TIMEOUT_MS = 10000, WRITE_TIMEOUT_MS = 30000, LAST_RETRY_MS = 30000;
const STREAM_AGAIN_MS = 2000, MOVE_WAIT_MS = 1000;
const COLORS = ["#c0392b", "#2980b9", "#27ae60", "#8e44ad", "#d35400", "#16a085"];
const color = COLORS[Math.floor(Math.random() * COLORS.length)];

const encode = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// Every tab seeds the same text from the same client id, so the seeds are one operation and the text is never doubled.
function seed(content) {
  const doc = new Y.Doc();
  doc.clientID = 0;
  doc.getText("content").insert(0, content);
  return Y.encodeStateAsUpdate(doc);
}

export class DocumentSession {
  #outbox; #stream; #awareness; #ydoc;
  #saveTimer = null; #retryTimer = null; #retryDelay = 0;
  #edits = 0;              // this tab's own changes, counted, to see whether a save is still current when it answers
  #applyingRemote = false;
  #behind = 0;             // goes up when the stored text may lack updates that were held back
  #storedBehind = 0;       // what it was when the last complete save began
  #writing = Promise.resolve(true);      // the write that is out, which the next one waits for
  #gate = null;            // the document is being moved from this page: writes wait to learn its new path
  #sends = 0;              // writes begun, so a reopen can tell that none went out while it read the document
  #streamTimer = null; #wentTo = null;
  #writeId = null;         // names one external write until it is known to be made, so a resend is not merged twice
  #emptied = false;        // all its text was taken out, and that was not saved
  #refused = false;        // the server will not take this text (too large, or a guest out of room)
  #closed = false;
  #settling = null;
  #failure = null;         // the error of the last write, until one succeeds
  #heldStatus = null;      // what the server said to the last update that is held back; null: the network

  // `loaded` is GET /api/doc?collab=1. `extensions(path, text, authorship)` are the editor's own, and
  // `onEnded(session, maybeDeleted)` asks for the document to be opened again.
  constructor(loaded, { mount, extensions, onStatus, onNotice, onEnded }) {
    this.path = loaded.path;
    this.synced = loaded.content;      // the text this tab last had in common with the server
    this.dirty = false;
    this.over = false;                 // the live session has ended; the text is this tab's own from there on
    this.storedAt = null;              // when this page last stored it
    this.changedAt = loaded.updated_at ? loaded.updated_at * 1000 : null;      // and when the server had last done, as it was opened
    this.onStatus = onStatus; this.onNotice = onNotice; this.onEnded = onEnded;
    this.id = loaded.ysession || null;

    this.#ydoc = new Y.Doc();
    this.text = this.#ydoc.getText("content");
    if (loaded.yseed) Y.applyUpdate(this.#ydoc, decode(loaded.yseed), "seed");
    else if (loaded.content) Y.applyUpdate(this.#ydoc, seed(loaded.content), "seed");
    this.#startOutbox();
    this.#startAwareness();
    this.view = new EditorView({
      parent: mount,
      state: EditorState.create({
        doc: this.text.toString(),
        extensions: [
          ...extensions(this.path, this.text.toString(), () => ({ ytext: this.text, client: loaded.ywriter ?? null })),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          yCollab(this.text, this.#awareness),
          EditorView.updateListener.of((u) => { if (u.docChanged && !this.#applyingRemote) this.#edited(); }),
        ],
      }),
    });
    this.#startStream();
  }

  get content() { return this.text.toString(); }
  get unsent() { return this.#outbox.pending(); }
  // Whether this tab wrote something the server may not have stored.
  get unsaved() { return this.dirty || (!this.over && this.unsent) || this.#behind !== this.#storedBehind; }
  get refused() { return this.#refused; }
  // What is in the way of storing the text, for the page to say: an error, or a status (null: the network). Nothing: null.
  get trouble() { return this.#failure ?? (this.#outbox.waiting() ? { status: this.#heldStatus } : null); }
  get sends() { return this.#sends; }
  // Resolves once no move of this document is under way.
  async ready() { while (this.#gate) await this.#gate; }
  focus() { this.view.focus(); }
  // A document waiting to be left takes no typing.
  hold(held) { this.view.dom.inert = held; }

  #startOutbox() {
    this.#outbox = updateOutbox({
      post: (update) => fetch("api/yupdate", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(POST_TIMEOUT_MS),
        body: JSON.stringify({ path: this.path, update: encode(update), v: 2, session: this.id }),
      }).then((r) => r.status),
      merge: Y.mergeUpdates,
      onRefused: (status) => {
        clientLog("warn", `next: a live update was refused (${status}) for ${this.path}`);
        this.#behind++;
        this.#end();
      },
      onWaiting: (status) => {
        this.#heldStatus = status;
        this.onStatus(status === null ? "offline, will resend…" : "server busy, will resend…", "waiting");
      },
      onDelivered: () => { this.#behind++; this.#edited(); },
    });
    this.#ydoc.on("update", (update, origin) => { if (origin !== "remote" && origin !== "seed") this.#outbox.push(update); });
  }

  #startAwareness() {
    this.#awareness = new Awareness(this.#ydoc);
    this.#awareness.setLocalStateField("user", { name: window.vesselConfig?.owner || "You", color, colorLight: color + "33" });
    this.#awareness.on("update", ({ added, updated, removed }, origin) => {
      if (origin === "remote" || this.#closed) return;
      const update = encode(encodeAwarenessUpdate(this.#awareness, [...added, ...updated, ...removed]));
      fetch("api/awareness", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: this.path, update }) })
        .catch(() => {});      // a cursor that is not shown is not worth a word
    });
  }

  // Peers' updates come untagged, their cursors as "a:", and the session's own name as "s:" ("s:moved:<path>" and
  // "s:ended" when the document went). A new stream brings the whole state, so one that broke is simply replaced: a
  // proxy's error page ends an EventSource for good.
  #startStream() {
    const stream = this.#stream = new EventSource("api/ysync?v=2&path=" + encodeURIComponent(this.path));
    stream.onopen = () => this.#outbox.retryNow();
    stream.onerror = () => {
      if (stream.readyState !== EventSource.CLOSED || this.#closed || this.over) return;
      clearTimeout(this.#streamTimer);
      this.#streamTimer = setTimeout(() => { if (!this.#closed && !this.over) this.#startStream(); }, STREAM_AGAIN_MS);
    };
    stream.onmessage = ({ data }) => {
      if (data.startsWith("s:moved:")) { this.#wentTo?.(data.slice(8)); this.moved(data.slice(8)); return; }
      if (this.over) return;      // what a new session sends would be put in a second time
      try {
        if (data.startsWith("s:")) { if (data.slice(2) !== this.id) this.#end(data === "s:ended"); }
        else if (data.startsWith("a:")) applyAwarenessUpdate(this.#awareness, decode(data.slice(2)), "remote");
        else {
          this.#applyingRemote = true;
          try { Y.applyUpdate(this.#ydoc, decode(data), "remote"); } finally { this.#applyingRemote = false; }
        }
      } catch (e) { clientLog("error", "next: ysync apply failed: " + e); }
    };
  }

  #end(maybeDeleted = false) {
    this.#leaveSession();
    this.onEnded(this, maybeDeleted);
  }

  #leaveSession() {
    if (this.over) return;
    if (this.unsent) this.#behind++;      // what was not delivered goes with the text
    this.over = true;
    this.#outbox.pause();
  }

  // The document has a new path, as the server or this page's own move says.
  moved(to) {
    if (this.path === to || this.#closed) return;
    this.path = to;
    this.#end();
  }

  // Runs a move of this document to `to`. No write goes out until it is known where the document is: the new path is
  // in place before the writes that waited go on.
  async whileMoving(to, work) {
    for (let last; last !== this.#writing;) { last = this.#writing; await last; }
    let open;
    this.#gate = new Promise((ok) => { open = ok; });
    try {
      const done = await work();
      this.path = to;
      this.#leaveSession();
      return done;
    } finally { this.#gate = null; open(); if (this.over && !this.#closed) this.onEnded(this); }
  }

  #edited() {
    this.#edits++;
    this.dirty = true;
    this.#refused = false;      // an edit may have made it small enough
    this.onStatus("editing…", "editing");
    clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => this.save(), SAVE_AFTER_MS);
  }

  #retrySoon() {
    clearTimeout(this.#retryTimer);
    this.#retryDelay = Math.min(this.#retryDelay ? this.#retryDelay * 2 : 2000, LAST_RETRY_MS);
    this.#retryTimer = setTimeout(() => { if (this.unsaved || this.over) this.save(); }, this.#retryDelay);
  }

  // The connection or the tab is back: whatever waits goes now.
  wake() {
    this.#outbox.retryNow();
    if (this.unsaved) this.save();
  }

  async save() {
    clearTimeout(this.#saveTimer);
    if (this.#closed || this.#refused) return;
    if (this.over) { this.onEnded(this); return; }
    if (this.#outbox.waiting()) return;      // its text goes when what is held back has gone
    this.onStatus("saving…", "saving");
    const stored = await this.#store();
    if (this.#closed) return;
    if (this.over) this.onEnded(this);
    else if (stored && this.dirty) this.#saveTimer = setTimeout(() => this.save(), SAVE_AFTER_MS);
    else if (stored && !this.#emptied) this.onStatus("saved", "saved");
  }

  // Whether the server has stored what this tab wrote. Used before the document is left or opened again; false means it
  // must stay.
  settle() {
    return this.#settling ??= this.#settle().finally(() => { this.#settling = null; });      // taps that follow each other share one
  }

  async #settle() {
    clearTimeout(this.#saveTimer);
    for (let i = 0; i < 4; i++) {      // text that arrives while a write is out is written too
      if (!await this.#store()) return false;
      if (!this.dirty) return true;
    }
    return false;
  }

  // One write at a time.
  #store() { return this.#writing = this.#writing.then(() => this.#write()); }

  async #write() {
    await this.ready();
    if (this.#closed || !this.unsaved) return !this.#closed;
    if (!this.over && this.unsent) {      // the server stores its own copy of the text, so that has to be complete first
      this.#behind++;
      this.#outbox.retryNow();
      if (!await this.#outbox.drained(SETTLE_WAIT_MS) && !this.over) {
        if (!this.#outbox.waiting()) { this.onStatus("slow connection, still sending…", "waiting"); this.#retrySoon(); }      // a failure retries by itself
        return false;
      }
      await this.ready();
      if (this.#closed) return false;
    }
    const content = this.content, edits = this.#edits;
    let behind = this.#behind;
    this.#emptied = !content.trim() && !!this.synced.trim();
    if (this.#emptied) {
      clientLog("warn", `next: BLOCKED empty-overwrite save of ${this.path} (it had ${this.synced.length} characters)`);
      this.onNotice("Not saved: the document is empty. Undo to get the text back, or delete the document from the list.");
      this.onStatus("not saved: empty", "failed");
      this.dirty = false;
      this.#storedBehind = behind;
      return true;
    }
    this.#sends++;
    try {
      if (this.over) await this.#writeOver(content);
      else {
        try { await api("PUT", "api/doc", { path: this.path, content, collab: true, session: this.id }, AbortSignal.timeout(WRITE_TIMEOUT_MS)); }
        catch (e) {
          if (!String(e.message).includes("live session")) throw e;
          await this.#awaitMove();      // the document may have gone somewhere, and the stream is about to say where
          this.#leaveSession();
          behind = this.#behind;
          await this.#writeOver(content);
        }
      }
    } catch (e) {
      if (this.#closed) return false;
      this.dirty = true;
      this.#failure = e;
      this.#refused = e.status === 413 || e.status === 507;
      this.onStatus("save failed", "failed");
      clientLog("warn", `next: save of ${this.path} failed: ${e.message}`);
      if (this.#refused) this.onNotice("The server will not take this text. It is still in the editor; copy it out before you reload.");
      else this.#retrySoon();
      return false;
    }
    clearTimeout(this.#retryTimer); this.#retryDelay = 0;
    this.#failure = null; this.storedAt = Date.now();
    this.synced = content;
    this.#storedBehind = behind;
    this.dirty = this.#edits !== edits;
    return true;
  }

  #awaitMove() {
    if (this.over || this.#stream.readyState !== EventSource.OPEN) return null;
    return new Promise((ok) => { this.#wentTo = ok; setTimeout(ok, MOVE_WAIT_MS); }).finally(() => { this.#wentTo = null; });
  }

  async #writeOver(content) {
    this.#writeId ??= Math.random().toString(36).slice(2) + Date.now().toString(36);
    await api("PUT", "api/doc", { path: this.path, content, external: true, base: this.synced, write_id: this.#writeId },
      AbortSignal.timeout(WRITE_TIMEOUT_MS));
    this.#writeId = null;
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#saveTimer); clearTimeout(this.#retryTimer); clearTimeout(this.#streamTimer);
    this.#stream.close();
    this.#outbox.close();
    this.view.destroy();
    this.#ydoc.destroy();
  }
}
