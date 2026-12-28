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
// - an empty text never replaces one that had content.
import { Y, EditorView, EditorState, keymap, defaultKeymap, history, historyKeymap, indentWithTab, yCollab, Awareness,
  encodeAwarenessUpdate, applyAwarenessUpdate } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { updateOutbox } from "../youtbox.js?v=yob5";
import { api, clientLog } from "./api.js?v=n1";

const SAVE_AFTER_MS = 1200, SETTLE_WAIT_MS = 5000, POST_TIMEOUT_MS = 10000, LAST_RETRY_MS = 30000;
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
  #storedBehind = false;   // the stored text may lack updates that were held back, whatever the last save said
  #writeId = null;         // names one external write until it is known to be made, so a resend is not merged twice
  #refused = false;        // the server will not take this text (too large, or a guest out of room)
  #closed = false;
  #settling = null;

  // `loaded` is GET /api/doc?collab=1. `extensions(path, text, authorship)` are the editor's own, and `onEnded(path)` asks
  // for the document to be opened again at `path`.
  constructor(loaded, { mount, extensions, onStatus, onNotice, onEnded }) {
    this.path = loaded.path;
    this.synced = loaded.content;      // the text this tab last had in common with the server
    this.dirty = false;
    this.over = false;                 // the live session has ended; the text is this tab's own from there on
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
        this.#storedBehind = true;
        this.#end();
      },
      onWaiting: (status) => this.onStatus(status === null ? "offline, will resend…" : "server busy, will resend…", "waiting"),
      onDelivered: () => { this.#storedBehind = true; this.#edited(); },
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

  // Peers' updates come untagged, their cursors as "a:", and the session's own name as "s:" (or "s:moved:<path>").
  #startStream() {
    this.#stream = new EventSource("api/ysync?v=2&path=" + encodeURIComponent(this.path));
    this.#stream.onopen = () => this.#outbox.retryNow();
    this.#stream.onmessage = ({ data }) => {
      if (this.over) return;      // what a new session sends would be put in a second time
      try {
        if (data.startsWith("s:moved:")) this.#end(data.slice(8));
        else if (data.startsWith("s:")) { if (data.slice(2) !== this.id) this.#end(); }
        else if (data.startsWith("a:")) applyAwarenessUpdate(this.#awareness, decode(data.slice(2)), "remote");
        else {
          this.#applyingRemote = true;
          try { Y.applyUpdate(this.#ydoc, decode(data), "remote"); } finally { this.#applyingRemote = false; }
        }
      } catch (e) { clientLog("error", "next: ysync apply failed: " + e); }
    };
  }

  #end(movedTo = null) {
    this.over = true;
    this.#outbox.pause();
    if (movedTo) this.path = movedTo;
    this.onEnded(this);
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
    this.#retryTimer = setTimeout(() => { if (this.dirty || this.over) this.save(); }, this.#retryDelay);
  }

  // The connection or the tab is back: whatever waits goes now.
  wake() {
    this.#outbox.retryNow();
    if (this.dirty) this.save();
  }

  async save() {
    clearTimeout(this.#saveTimer);
    if (this.#closed || this.#refused) return;
    if (this.over) { this.onEnded(this); return; }
    if (this.#outbox.waiting()) return;      // a save now would store the session's text without what is held back
    this.onStatus("saving…", "saving");
    if (await this.#store()) {
      if (this.over) this.onEnded(this);
      else if (this.dirty) this.#saveTimer = setTimeout(() => this.save(), SAVE_AFTER_MS);
      else this.onStatus("saved", "saved");
    }
  }

  // Whether the server has this tab's text. Used before the document is left or opened again; false means it must stay.
  settle() {
    return this.#settling ??= this.#settle().finally(() => { this.#settling = null; });      // taps that follow each other share one
  }

  async #settle() {
    clearTimeout(this.#saveTimer);
    if (!this.over && this.unsent) {
      this.#storedBehind = true;
      this.#outbox.retryNow();
      if (!await this.#outbox.drained(SETTLE_WAIT_MS) && !this.over) return false;
    }
    for (let i = 0; i < 4; i++) {      // text that arrives while a write is out is written too
      if (!await this.#store()) return false;
      if (!this.dirty) return true;
    }
    return false;
  }

  async #store() {
    const content = this.content, edits = this.#edits;
    if (content === this.synced && !this.#storedBehind) { this.dirty = false; return true; }
    if (!content.trim() && this.synced.trim()) {
      clientLog("warn", `next: BLOCKED empty-overwrite save of ${this.path} (it had ${this.synced.length} characters)`);
      this.onNotice("Not saved: the document is empty. Undo to get the text back, or delete the document from the list.");
      this.dirty = false;
      return true;
    }
    try {
      if (this.over) await this.#writeOver(content);
      else {
        try { await api("PUT", "api/doc", { path: this.path, content, collab: true, session: this.id }); }
        catch (e) {
          if (!String(e.message).includes("live session")) throw e;
          this.over = true;
          this.#outbox.pause();
          await this.#writeOver(content);
        }
      }
    } catch (e) {
      this.dirty = true;
      this.#refused = e.status === 413 || e.status === 507;
      this.onStatus("save failed", "failed");
      clientLog("warn", `next: save of ${this.path} failed: ${e.message}`);
      if (this.#refused) this.onNotice("The server will not take this text. It is still in the editor; copy it out before you reload.");
      else this.#retrySoon();
      return false;
    }
    clearTimeout(this.#retryTimer); this.#retryDelay = 0;
    const allDelivered = this.over || !this.unsent;
    if (allDelivered) { this.synced = content; this.#storedBehind = false; }      // else the server's text may be behind this tab's
    this.dirty = this.#edits !== edits || !allDelivered;
    return true;
  }

  async #writeOver(content) {
    this.#writeId ??= Math.random().toString(36).slice(2) + Date.now().toString(36);
    await api("PUT", "api/doc", { path: this.path, content, external: true, base: this.synced, write_id: this.#writeId });
    this.#writeId = null;
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#saveTimer); clearTimeout(this.#retryTimer);
    this.#stream.close();
    this.#outbox.close();
    this.view.destroy();
    this.#ydoc.destroy();
  }
}
