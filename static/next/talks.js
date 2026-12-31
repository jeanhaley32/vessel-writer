// The chat's other conversations: one with each assistant that has a name (backend/extensions/talks.py), kept by the server. A Talk
// can stand where a Conversation (conversation.js) does in the chat's pane; Talks has them all, and which one was chosen.
import { api } from "./api.js?v=n2";

const CHOSEN = "vwn_chat_with", LOOK_MS = 8000;
// What was written and has not arrived is kept in this browser, by assistant, until the server has it.
const UNSENT = "vwn_talk_unsent", UNSENT_MOST = 50;
const unsent = () => { try { return JSON.parse(localStorage.getItem(UNSENT)) ?? {}; } catch { return {}; } };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Events: "message" { message } and "changed" { message } as a Conversation's, "state", and "reset" when what was said was read again.
class Talk extends EventTarget {
  #messages = []; #seen = 0; #doc; #sending = Promise.resolve(); #look = null;
  state = "connecting"; retryAt = 0; waiting = false; here = true; unseen = 0;

  constructor(persona, doc) {
    super();
    this.id = persona.id; this.name = persona.name; this.#doc = doc;
    // one that was under way when its page went may have arrived: connect() finds out
    this.#messages = (unsent()[this.id] ?? []).map((m) => ({ ...m, status: m.status === "failed" ? "failed" : "unsure" }));
  }

  get says() {
    return this.state !== "open" ? "" : !this.waiting ? `${this.name} answers here` : this.here ? `${this.name} has your message…` : `${this.name} is not here now. Your message waits.`;
  }

  history() { return this.#messages; }

  async connect() {
    let talk;
    try { talk = await api("GET", "api/talks/" + this.id); } catch { this.#become("offline"); return; }
    const mine = this.#messages.filter((m) => m.status && m.status !== "sent" && !talk.messages.some((t) => t.id === m.id));
    this.#messages = [...talk.messages.map((m) => this.#from(m)), ...mine];
    for (const m of mine) if (m.status === "unsure") m.status = "failed";
    this.#keep(talk.messages.map((m) => m.id));
    this.#seen = talk.seen; this.waiting = talk.waiting; this.here = talk.here;
    this.#count();
    this.#tell("reset");
    this.#become("open");
  }

  // From the stream: { message, waiting }.
  take({ message, waiting }) {
    this.waiting = waiting;
    const mine = this.#messages.find((m) => m.id === message.id);
    if (mine) { if (["failed", "unsure"].includes(mine.status)) this.#mark(mine, "sent"); this.#become(this.state); return; }
    const taken = this.#from(message);
    this.#messages.push(taken);
    this.#count();
    this.#tell("message", { message: taken });
    this.#become(this.state);
  }

  sawUpTo(n) { this.#seen = Math.max(this.#seen, n); this.#count(); }

  // It is on show.
  see() {
    const last = this.#messages.findLast((m) => m.n)?.n ?? 0;
    if (!this.unseen) return;
    this.sawUpTo(last);
    api("POST", `api/talks/${this.id}/seen`, { n: last }).catch(() => {});
  }

  async send(text, { quote = "", images = [] } = {}) {
    text = [text.trim(), ...images.map((i) => `![](${i.url})`)].filter(Boolean).join("\n");
    if (!text) return false;
    const message = { role: "user", text, quote, t: Date.now(), status: "sending", id: newId(), doc: this.#doc() };
    this.#messages.push(message);
    this.#keep();
    this.#tell("message", { message });
    return this.#deliver(message);
  }

  async resend(message) { this.#mark(message, "sending"); return this.#deliver(message); }

  // One after the other, so that they arrive as they were written.
  #deliver(message) {
    return this.#sending = this.#sending.then(async () => {
      try {
        const { waiting, here } = await api("POST", "api/talks/" + this.id, { id: message.id, text: message.text, quote: message.quote, doc: message.doc });
        this.waiting = waiting; this.here = here;
        this.#mark(message, "sent");
        this.#become("open");
        return true;
      } catch { this.#mark(message, "failed"); return false; }
    });
  }

  #from(m) { return { id: m.id, n: m.n, role: m.author === "jean" ? "user" : "rodin", text: m.text, quote: m.quote ?? "", t: m.at * 1000 }; }
  // This page's own that have not arrived, with those of another page of this browser, less the ones in `arrived`.
  #keep(arrived = []) {
    const all = unsent(), here = this.#messages.filter((m) => m.status);
    const waiting = here.filter((m) => m.status !== "sent").map(({ role, text, quote, t, status, id, doc }) => ({ role, text, quote, t, status, id, doc }));
    const others = (all[this.id] ?? []).filter((m) => !arrived.includes(m.id) && !here.some((h) => h.id === m.id));
    const kept = [...others, ...waiting].sort((a, b) => a.t - b.t).slice(-UNSENT_MOST);
    if (kept.length) all[this.id] = kept; else delete all[this.id];
    localStorage.setItem(UNSENT, JSON.stringify(all));
  }
  #mark(message, status) { message.status = status; this.#keep(); this.#tell("changed", { message }); }
  #count() { this.unseen = this.#messages.filter((m) => m.role !== "user" && m.n > this.#seen).length; }
  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #become(state) {
    this.state = state;
    this.#tell("state", { state });
    // whether it came for what waits: nothing on the stream says so
    clearTimeout(this.#look);
    if (this.waiting) this.#look = setTimeout(async () => {
      try { const { waiting, here } = await api("GET", "api/talks/" + this.id); this.waiting = waiting; this.here = here; } catch { /* asked again below */ }
      this.#become(this.state);
    }, LOOK_MS);
  }
}

// Events: "changed" when there are others, other names or something unseen, and "news" { talk, message } for an answer.
export class Talks extends EventTarget {
  #all = new Map();
  chosen = null;      // a Talk, or null for the first assistant

  // `doc()` is the path of the document that is open: what "this" is in a message.
  constructor(stream, doc) {
    super();
    stream.addEventListener("connected", () => this.#load(doc));
    stream.addEventListener("stream", ({ detail }) => {
      const talk = this.#all.get(detail.persona);
      if (detail.type === "personas") this.#load(doc);
      else if (detail.type === "talk" && talk) {
        talk.take(detail);
        if (detail.message.author !== "jean") this.#tell("news", { talk, message: detail.message });
        this.#tell("changed");
      } else if (detail.type === "talk_seen" && talk) { talk.sawUpTo(detail.n); this.#tell("changed"); }
    });
    this.#load(doc);
  }

  get all() { return [...this.#all.values()]; }

  choose(talk) {
    this.chosen = talk;
    if (talk) localStorage.setItem(CHOSEN, talk.id); else localStorage.removeItem(CHOSEN);
    this.#tell("changed");
  }

  async #load(doc) {
    let people;
    try { ({ personas: people } = await api("GET", "api/personas")); } catch { return; }      // the server has none
    const before = this.#all;
    this.#all = new Map(people.filter((p) => !p.off).map((p) => {
      const talk = before.get(p.id) ?? new Talk(p, doc);
      talk.name = p.name;
      return [p.id, talk];
    }));
    this.chosen = this.#all.get(localStorage.getItem(CHOSEN)) ?? null;
    this.#tell("changed");
    await Promise.all(this.all.map((talk) => talk.connect()));
    this.#tell("changed");
  }

  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}
