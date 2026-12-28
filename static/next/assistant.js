// What the assistant runs on: its model, its effort, what is left of the plan's usage and of the session's context, and
// changing the first two. No page element is touched here.
//
// Events: "change".
import { api } from "./api.js?v=n2";

const POLL_MS = 30000, ANSWER_MS = 8000;
const HOLD_MS = 120000;      // the transcript names what the last answer used, so a change shows there only once there is a new one

function why(error) {
  if (!error.status) return error.message;
  try { return JSON.parse(error.message).detail || `error ${error.status}`; } catch { return `error ${error.status}`; }
}

export class Assistant extends EventTarget {
  #held = {};            // kind → { value, until }, a change the transcript does not name yet
  status = null;         // the server's last answer, null where there is none to show
  asked = null;          // { kind, value } while a change is on its way
  outcome = null;        // { kind, value, error } of the last change

  start() {
    this.refresh();
    setInterval(() => { if (!document.hidden) this.refresh(); }, POLL_MS);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.refresh(); });
  }

  async refresh() {
    let next = null;
    try {
      next = await api("GET", "api/assistant/status", undefined, AbortSignal.timeout(ANSWER_MS));
      for (const [kind, { value, until }] of Object.entries(this.#held)) {
        if (next[kind] === value || Date.now() > until) delete this.#held[kind]; else next[kind] = value;
      }
    } catch (e) {
      if (e.status !== 404) return;      // out of reach for a moment: what was last said stays
    }
    this.status = next;
    this.#tell();
  }

  // `kind` is "model" or "effort". The server types it into the assistant's terminal and answers once that took it.
  async change(kind, value) {
    if (this.asked) return;
    this.asked = { kind, value }; this.outcome = null; this.#tell();
    try {
      await api("POST", "api/assistant/settings", { [kind]: value });
      this.#held[kind] = { value, until: Date.now() + HOLD_MS };
      this.status = { ...this.status, [kind]: value };
      this.outcome = { kind, value };
    } catch (e) {
      this.outcome = { kind, value, error: why(e) };
    }
    this.asked = null; this.#tell();
  }

  forgetOutcome() { this.outcome = null; }

  #tell() { this.dispatchEvent(new CustomEvent("change")); }
}
