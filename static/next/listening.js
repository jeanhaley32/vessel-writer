// Whether the assistant sees your edits, and what it is doing with the latest of them. The server owns the mode: it is
// only ever what an answer from the server said, and unknown (null) when the server cannot be asked. No page element is
// touched here.
//
// Events: "change".
import { api } from "./api.js?v=n2";

const POLL_MS = 15000, BUSY_POLL_MS = 2000, ANSWER_MS = 8000;
const BUSY_CEILING_MS = 180000;      // so that a lost end of turn does not read for ever

// Activity events carry the server's HH:MM:SS; anchored to today.
function timeOf(ts) {
  const m = /^(\d\d):(\d\d):(\d\d)$/.exec(ts || "");
  if (!m) return Date.now();
  const at = new Date().setHours(+m[1], +m[2], +m[3], 0);
  return at > Date.now() + 60000 ? at - 86400000 : at;
}

export class Listening extends EventTarget {
  #saidAt = 0; #workAt = 0;      // the latest "says" event, and the latest of any other kind
  #asked = 0; #answered = 0;     // so that an older answer never overwrites a newer one
  state = null;                  // the server's last answer
  offered = false;               // false until there is something to show
  setting = false;

  constructor(activity) {
    super();
    activity.addEventListener("event", ({ detail: { event } }) => {
      const at = timeOf(event.ts);
      if (event.kind === "say") this.#saidAt = Math.max(this.#saidAt, at); else this.#workAt = Math.max(this.#workAt, at);
      this.#tell();
    });
  }

  start() {
    this.refresh();
    setInterval(() => { if (!document.hidden) this.refresh(); }, POLL_MS);
    setInterval(() => { if (this.state?.listening && !document.hidden) this.refresh(); }, BUSY_POLL_MS);      // a tab nobody is looking at asks nothing
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.refresh(); });
  }

  // "reading" from the moment your edits reach the assistant until its turn ends, "queued" while the server waits for you
  // to pause, else "idle".
  get doing() {
    if (!this.state?.listening) return "idle";
    const sent = (this.state.last_sent_at || 0) * 1000;
    // still working: nothing said since the edits arrived, or tools ran after the last thing said
    if (sent && Date.now() - sent < BUSY_CEILING_MS && (this.#saidAt < sent || this.#workAt > this.#saidAt)) return "reading";
    return this.state.pending > 0 ? "queued" : "idle";
  }

  async refresh() {
    if (this.setting) return;
    const turn = ++this.#asked, answer = await this.#ask("GET");
    if (turn > this.#answered) this.#take(turn, answer);
  }

  async set(listening) {
    if (this.setting) return;
    this.setting = true; this.#tell();
    const answer = await this.#ask("PUT", { listening });
    this.setting = false;
    this.#take(++this.#asked, answer);
  }

  #ask(method, body) {
    return api(method, "api/listening", body, AbortSignal.timeout(ANSWER_MS)).catch((e) => (e.status === 404 ? "off" : null));
  }

  #take(turn, answer) {
    this.#answered = turn;
    this.offered = answer !== "off";      // 404: the part is switched off here
    this.state = this.offered ? answer : null;
    this.#tell();
  }

  #tell() { this.dispatchEvent(new CustomEvent("change")); }
}
