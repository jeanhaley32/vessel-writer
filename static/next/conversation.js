// The conversation with the assistant over the relay: the stream of replies, sending, and the transcript this browser
// keeps (the relay holds only what came while the browser was away). No page element is touched here.
//
// Events: "message" { message }, "changed" { message } when a sent one is on its way or through, and "state" { state },
// one of "connecting", "open" and "offline". A message of yours has a status: "sending", "retrying", "sent", "failed", or
// "unsure" for one whose page went away before the answer came.
import { clientLog } from "./api.js?v=n2";

const RECONNECT_MS = [1000, 2000, 5000, 10000, 30000], RESEND_MS = [1000, 3000, 8000];
const KEPT = 200;
// The current page's keys: both pages show one transcript, and neither shows again what the other has seen.
const HISTORY = "vw_chat_hist", SEEN = "vw_chat_seen";

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const ASLEEP_MS = 15000;
const same = (a, b) => a.role === b.role && a.text === b.text && a.t === b.t;
const UNDER_WAY = ["sending", "retrying"];

export class Conversation extends EventTarget {
  #relay; #paused = false; #stream = null; #timer = null; #failures = 0; #seen = Number(read(SEEN, 0)) || 0;
  #sending = new Map();      // id → a message this page is sending
  state = "connecting";
  retryAt = 0;

  constructor(relay) {
    super();
    this.#relay = relay;
    window.addEventListener("online", () => { if (this.state !== "open" && !document.hidden && !this.#paused) this.connect(); });
    // A tablet that slept can still call its stream open when the other end is long gone: after that long out of sight it
    // is opened again whatever it says, and what was missed comes with it.
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (!this.#paused && (this.state !== "open" || (hiddenAt && Date.now() - hiddenAt > ASLEEP_MS))) this.connect();
    });
  }

  // Two open pages each keep a reply, so the same one can be in there twice. One that this page is sending is given as
  // itself, to be told of again; one kept as under way that it is not sending may or may not have arrived.
  history() {
    return read(HISTORY, []).filter((m, i, all) => !all.slice(Math.max(0, i - 4), i).some((before) => m.t && same(before, m)))
      .map((m) => this.#sending.get(m.id) || (UNDER_WAY.includes(m.status) ? { ...m, status: "unsure" } : m));
  }

  // `told` is what the assistant gets where that is not the text: a picture as its file. It is kept until it has gone.
  #keep(message) {
    const { role, text, quote, t, id, status, told } = message, all = read(HISTORY, []);
    if (t && all.slice(-4).some((m) => same(m, message))) return;
    localStorage.setItem(HISTORY, JSON.stringify([...all, { role, text, quote, t, id, status, told }].slice(-KEPT)));
  }

  #mark(message, status) {
    message.status = status;
    if (status === "sent") delete message.told;
    const { id, told } = message;
    localStorage.setItem(HISTORY, JSON.stringify(read(HISTORY, []).map((m) => (m.id === id ? { ...m, status, told } : m))));
    this.#tell("changed", { message });
  }

  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #become(state) { this.state = state; this.#tell("state", { state }); }

  // ---- receiving ----
  // The browser reconnects a stream by itself, but gives one up for good on an error page; that one is replaced here.
  connect() {
    this.#paused = false;
    clearTimeout(this.#timer);
    this.#stream?.close();
    const stream = this.#stream = new EventSource(`${this.#relay}/stream${this.#seen ? "?after=" + this.#seen : ""}`);
    stream.onopen = () => { this.#failures = 0; this.#become("open"); };
    stream.onerror = () => {
      if (stream !== this.#stream) return;
      if (stream.readyState === EventSource.CLOSED) {
        const wait = RECONNECT_MS[Math.min(this.#failures++, RECONNECT_MS.length - 1)];
        this.retryAt = Date.now() + wait;
        this.#timer = setTimeout(() => this.connect(), wait);
      }
      this.#become("offline");
    };
    stream.addEventListener("at", (e) => this.#sawUpTo(Number(e.data) || 0));      // where a browser that has seen nothing starts
    stream.onmessage = (e) => {
      const id = Number(e.lastEventId) || 0;
      if (id && id <= this.#seen) return;
      this.#sawUpTo(id);
      let text = e.data, t = Date.now();
      try { const reply = JSON.parse(e.data); if (typeof reply.text === "string") { text = reply.text; t = Date.parse(reply.ts) || t; } } catch { /* plain text */ }
      this.#add({ role: "rodin", text, quote: "", t });
    };
  }

  // The chat is in a window of its own, which has the stream; this one lets go of it until connect() is called again.
  pause() {
    this.#paused = true;
    clearTimeout(this.#timer);
    this.#stream?.close();
    this.#stream = null;
    this.#seen = Math.max(this.#seen, Number(read(SEEN, 0)) || 0);
  }

  #sawUpTo(id) {
    if (id <= this.#seen) return;
    this.#seen = id;
    localStorage.setItem(SEEN, JSON.stringify(Math.max(id, Number(read(SEEN, 0)) || 0)));
  }

  #add(message) {
    this.#keep(message);
    this.#tell("message", { message });
  }

  // A line of the page's own in the transcript: nobody is sent it.
  note(text) { this.#add({ role: "note", text, quote: "", t: Date.now() }); }

  // ---- sending ----
  // `images` are uploads ({ url, path, name }, and for a PDF `pdf`, what it was called): the transcript shows the picture or
  // a link, the assistant is told the file. A send
  // that fails on the way is made again under the same id, which the relay takes once.
  async send(text, { quote = "", images = [] } = {}) {
    text = text.trim();
    if (this.state !== "open" || (!text && !images.length)) return false;
    const lines = (picture) => [text, ...images.map(picture)].filter(Boolean).join("\n");
    const message = { role: "user", text: lines((i) => (i.pdf ? `[${i.pdf}](${i.url})` : `![](${i.url})`)), quote, t: Date.now(), status: "sending",
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8) };
    if (images.length) message.told = lines((i) => {
      const what = i.pdf ? `PDF attached, ${i.pdf}` : "image attached";
      return i.path ? `[${what}, file on this box: ${i.path}]` : `[${what}: ${i.name} in this writer's uploads]`;
    });
    this.#add(message);
    return this.#deliver(message);
  }

  // One that did not go, or may not have: the same message under the same id, so that the relay, if it did take it a
  // little while ago, does not pass it on twice.
  async resend(message) {
    if (this.state !== "open" || !message.id || this.#sending.has(message.id)) return false;
    return this.#deliver(message);
  }

  async #deliver(message) {
    const { id, quote, text, told = text } = message, body = JSON.stringify({ quote, id, text: told });
    this.#sending.set(id, message);
    if (message.status !== "sending") this.#mark(message, "sending");
    for (let attempt = 0; ; attempt++) {
      const status = await fetch(this.#relay + "/send", { method: "POST", headers: { "Content-Type": "application/json" }, body }).then((r) => r.status, () => 0);
      const passing = !status || status >= 500 || status === 408 || status === 429;
      this.#mark(message, status >= 200 && status < 300 ? "sent" : passing && attempt < RESEND_MS.length ? "retrying" : "failed");
      if (message.status === "failed") clientLog("warn", `next: a chat message was not sent (${status || "no connection"})`);
      if (message.status !== "retrying") {
        this.#sending.delete(id);
        return message.status === "sent";
      }
      await new Promise((ok) => setTimeout(ok, RESEND_MS[attempt]));
    }
  }
}
