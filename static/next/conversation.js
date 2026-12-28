// The conversation with the assistant over the relay: the stream of replies, sending, and the transcript this browser
// keeps (the relay holds only what came while the browser was away). No page element is touched here.
//
// Events: "message" { message }, "changed" { message } when a sent one is on its way or through, and "state" { state },
// one of "connecting", "open" and "offline".
import { clientLog } from "./api.js?v=n2";

const RECONNECT_MS = [1000, 2000, 5000, 10000, 30000], RESEND_MS = [1000, 3000, 8000];
const KEPT = 200;
// The current page's keys: both pages show one transcript, and neither shows again what the other has seen.
const HISTORY = "vw_chat_hist", SEEN = "vw_chat_seen";

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const ASLEEP_MS = 15000;
const same = (a, b) => a.role === b.role && a.text === b.text && a.t === b.t;

export class Conversation extends EventTarget {
  #relay; #paused = false; #stream = null; #timer = null; #failures = 0; #seen = Number(read(SEEN, 0)) || 0;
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

  // Two open pages each keep a reply, so the same one can be in there twice.
  history() { return read(HISTORY, []).filter((m, i, all) => !all.slice(Math.max(0, i - 4), i).some((before) => m.t && same(before, m))); }

  #keep(message) {
    const { role, text, quote, t } = message, all = read(HISTORY, []);
    if (t && all.slice(-4).some((m) => same(m, message))) return;
    localStorage.setItem(HISTORY, JSON.stringify([...all, { role, text, quote, t }].slice(-KEPT)));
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

  // ---- sending ----
  // `images` are uploads ({ url, path, name }): the transcript shows the picture, the assistant is told the file. A send
  // that fails on the way is made again under the same id, which the relay takes once.
  async send(text, { quote = "", images = [] } = {}) {
    text = text.trim();
    if (this.state !== "open" || (!text && !images.length)) return false;
    const lines = (picture) => [text, ...images.map(picture)].filter(Boolean).join("\n");
    const message = { role: "user", text: lines((i) => `![](${i.url})`), quote, t: Date.now(), status: "sending" };
    const body = JSON.stringify({ quote, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      text: lines((i) => (i.path ? `[image attached, file on this box: ${i.path}]` : `[image attached: ${i.name} in this writer's uploads]`)) });
    this.#add(message);
    for (let attempt = 0; ; attempt++) {
      const status = await fetch(this.#relay + "/send", { method: "POST", headers: { "Content-Type": "application/json" }, body }).then((r) => r.status, () => 0);
      const passing = !status || status >= 500 || status === 408 || status === 429;
      message.status = status >= 200 && status < 300 ? "sent" : passing && attempt < RESEND_MS.length ? "retrying" : "failed";
      this.#tell("changed", { message });
      if (message.status === "failed") clientLog("warn", `next: a chat message was not sent (${status || "no connection"})`);
      if (message.status !== "retrying") return message.status === "sent";
      await new Promise((ok) => setTimeout(ok, RESEND_MS[attempt]));
    }
  }
}
