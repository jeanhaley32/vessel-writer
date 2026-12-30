// The comments on the open document: what the server holds, the stream of what changes, and the calls that change them.
// No page element is touched here.
//
// Events: "change" after anything in `comments`, `resolved` or `notes` changed, "renamed" { from, to } when the document
// went to a new path, and "news" when the assistant said something new. The stream is the one the page always holds, so
// other parts hear it here (morning-store.js): "stream" with each thing it says, "connected" when it is (back) up.
import { api, clientLog } from "./api.js?v=n2";

const AGAIN_MS = 3000;
const NO_NOTES = { thinking: "", summary: "" };
const UNDECIDED = { decision: undefined, decided_by: undefined, decided_at: undefined };
const listed = (comments) => new Map((comments || []).map((c) => [c.id, { replies: [], ...c }]));

export class CommentStore extends EventTarget {
  path = null;
  comments = new Map();      // id → an open comment; `backlog` marks one that was there when the document was opened
  resolved = new Map();
  notes = NO_NOTES;
  #fresh = false;            // the document was opened and its comments have not been read yet
  #held = null;              // events that arrive while they are read, to be applied over what was read
  #asked = 0; #timer = null; #lost = true;
  #flags = Promise.resolve();

  // `from`: another page's store, whose stream this one hears instead of holding one (a pane in a frame, splits.js).
  constructor(from = null) {
    super();
    if (!from) { this.#connect(); return; }
    this.#lost = false;
    const heard = ({ detail }) => { this.#tell("stream", detail); this.#receive(detail); };
    const back = () => { this.#load(); this.#tell("connected"); };
    from.addEventListener("stream", heard); from.addEventListener("connected", back);
    window.addEventListener("pagehide", () => { from.removeEventListener("stream", heard); from.removeEventListener("connected", back); });
  }

  // `reopened`: the same document on a new session (a restart, a rename), so what is here stays until it is read again.
  open(path, reopened = false) {
    if (path === this.path && !reopened) return;
    if (reopened && path) this.#rename(path);
    else {
      this.path = path;
      this.#fresh = true;
      this.comments = new Map(); this.resolved = new Map(); this.notes = NO_NOTES;
      this.#changed();
    }
    this.#load();
  }

  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #changed() { this.#tell("change"); }

  #rename(to) {
    const from = this.path;
    if (from === to) return;
    this.path = to;
    this.#tell("renamed", { from, to });
  }

  async #load() {
    clearTimeout(this.#timer);
    const asked = ++this.#asked, path = this.path;
    this.#held = path ? [] : null;
    if (!path) return;
    const url = "api/comments?path=" + encodeURIComponent(path);
    try {
      const [open, old] = await Promise.all([api("GET", url), api("GET", url + "&archived=1")]);
      if (asked !== this.#asked) return;
      const known = this.comments, fresh = this.#fresh, held = this.#held;
      this.comments = listed(open.comments);
      this.resolved = listed(old.comments);
      this.notes = { ...NO_NOTES, ...open.meta };
      for (const [id, c] of this.comments) c.backlog = fresh || !!known.get(id)?.backlog;
      this.#fresh = false; this.#held = null;
      held.forEach((event) => this.#receive(event));
      this.#changed();
      if (!fresh && [...this.comments.values()].some((c) => c.author === "rodin" && !known.has(c.id))) this.#tell("news");
    } catch (e) {
      if (asked !== this.#asked) return;
      clientLog("warn", `next: the comments on ${path} could not be read: ${e.message}`);
      this.#timer = setTimeout(() => this.#load(), AGAIN_MS);
    }
  }

  // ---- the stream ----
  // It has no replay, so after a break the document's comments are read again.
  #connect() {
    const stream = new EventSource("api/comments/stream");
    stream.onopen = () => { if (this.#lost) { this.#load(); this.#tell("connected"); } this.#lost = false; };
    stream.onerror = () => {
      this.#lost = true;
      if (stream.readyState === EventSource.CLOSED) setTimeout(() => this.#connect(), AGAIN_MS);
    };
    stream.onmessage = ({ data }) => {
      try {
        const event = JSON.parse(data);
        this.#tell("stream", event);
        this.#receive(event);
      } catch (e) { clientLog("error", "next: comment event failed: " + e); }
    };
  }

  #receive(event) {
    if (event.type === "moved") {
      if (event.old === this.path) { this.#rename(event.path); this.#load(); }
      return;
    }
    if (!this.path || (event.path ?? event.comment?.path) !== this.path) return;
    if (this.#held) { this.#held.push(event); return; }
    let news = false, arrived = null;      // what arrived from the assistant, for the notice of it
    if (event.type === "comment") {
      const { comment } = event;
      news = !event.restored && comment.author === "rodin" && !this.comments.has(comment.id);
      arrived = { id: comment.id, text: comment.text, quote: comment.quote, proposal: comment.proposal, as: comment.as };
      this.resolved.delete(comment.id);
      this.comments.set(comment.id, { replies: [], ...this.comments.get(comment.id), ...comment });
    } else if (event.type === "reply") {
      news = this.#addReply(event.id, event.reply) && event.reply.author === "rodin";
      arrived = { id: event.id, text: event.reply.text, as: event.reply.as, quote: this.comments.get(event.id)?.quote };
    } else if (event.type === "anchor") {
      const comment = this.comments.get(event.id);
      if (comment) this.comments.set(event.id, { ...comment, quote: event.quote, line: event.line, detached_at: undefined });
    } else if (event.type === "resolve") {
      const { decision, decided_by, decided_at } = event;      // a proposal's, when it was decided
      for (const id of event.id ? [event.id] : [...this.comments.keys()]) this.#putAway(id, decision && { decision, decided_by, decided_at });
      if (!event.id) this.notes = NO_NOTES;
    } else if (event.type === "meta") {
      this.notes = { ...NO_NOTES, ...event.meta };
      news = !!(this.notes.summary || this.notes.thinking);
    } else return;
    this.#changed();
    if (news) this.#tell("news", arrived);
  }

  #addReply(id, reply) {
    const comment = this.comments.get(id);
    if (!comment || comment.replies.some((r) => r.id === reply.id)) return false;      // our own, back from the stream
    comment.replies = [...comment.replies, reply];
    return true;
  }

  #putAway(id, decided) {
    const comment = this.comments.get(id) ?? (decided && this.resolved.get(id));
    if (!comment) return;
    this.comments.delete(id);
    this.resolved.set(id, decided ? { ...comment, ...decided } : comment);
  }

  // ---- calls ----
  // Each shows its own result at once; the stream says the same a moment later, or not at all while it is down.
  async post({ quote, line, kind, text, proposal }) {
    const path = this.path, said = { quote, line, kind, text, ...(proposal !== undefined && { proposal }) };
    const { id } = await api("POST", "api/comments", { path, ...said, author: "jean" });
    if (path !== this.path || this.comments.has(id) || this.resolved.has(id)) return;
    this.comments.set(id, { id, path, ...said, author: "jean", at: Date.now() / 1000, replies: [] });
    this.#changed();
  }

  // A proposal accepted or rejected here. An accepted one's change is already in the editor.
  async decide(id, decision) {
    const path = this.path;
    await api("POST", "api/comments/decide", { path, id, decision, by: "jean" });
    if (path !== this.path) return;
    this.#putAway(id, { decision, decided_by: "jean", decided_at: Date.now() / 1000 });
    this.#changed();
  }

  async reply(id, text) {
    const path = this.path;
    const made = await api("POST", "api/comments/reply", { path, id, text, author: "jean" });
    if (path === this.path && this.#addReply(id, { id: made.id, author: "jean", text, at: Date.now() / 1000 })) this.#changed();
  }

  async resolve(id) {
    const path = this.path;
    await api("POST", "api/comments/resolve", { path, id });
    if (path !== this.path) return;
    this.#putAway(id);
    this.#changed();
  }

  async restore(id) {
    const path = this.path;
    await api("POST", "api/comments/restore", { path, id });
    await this.detach(id, false);      // asked back by hand: it is not to be put away again for having no text
    const comment = this.resolved.get(id);
    if (path !== this.path || !comment) return;
    this.resolved.delete(id);
    this.comments.set(id, { ...comment, ...UNDECIDED, archived: false, detached_at: undefined, backlog: false });
    this.#changed();
  }

  // The commented text was deleted, or is back. In the order it happened here; a lost one only matters to a later session.
  detach(id, detached) {
    const path = this.path;
    return this.#flags = this.#flags.then(() => api("POST", "api/comments/detach", { path, id, detached })).catch(() => {});
  }
}
