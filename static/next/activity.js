// What the assistant is doing, as the server reads it off the session (api/activity/stream), which never carries what a
// command printed. No page element is touched here.
//
// Events: "event" { event } for one not seen before, and "state" when the connection changes.
const RECONNECT_MS = 2000, RECONNECT_MAX_MS = 30000;
const SEEN_CAP = 800;      // a stream that reconnects is sent the server's backlog again

export class Activity extends EventTarget {
  #stream = null; #timer = null; #wait = RECONNECT_MS; #seen = new Set();
  state = "connecting";      // then "live" or "reconnecting"
  offered = false;           // stays false where there is no feed to be had: the stream never opens

  connect() {
    clearTimeout(this.#timer);
    this.#stream?.close();
    const stream = this.#stream = new EventSource("api/activity/stream");
    stream.onopen = () => { this.#wait = RECONNECT_MS; this.offered = true; this.#become("live"); };
    stream.onmessage = (e) => {
      let event;
      try { event = JSON.parse(e.data); } catch { return; }
      this.#take(event);
    };
    // the browser retries by itself, but not once it has given a stream up (CLOSED)
    stream.onerror = () => {
      this.#become("reconnecting");
      if (stream.readyState !== EventSource.CLOSED) return;
      this.#timer = setTimeout(() => this.connect(), this.#wait);
      this.#wait = Math.min(this.#wait * 2, RECONNECT_MAX_MS);
    };
  }

  #become(state) { this.state = state; this.dispatchEvent(new CustomEvent("state")); }

  #take(event) {
    if (typeof event?.kind !== "string") return;
    const key = JSON.stringify([event.ts, event.kind, event.name, event.text]);
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    if (this.#seen.size > SEEN_CAP) this.#seen.delete(this.#seen.values().next().value);
    this.dispatchEvent(new CustomEvent("event", { detail: { event } }));
  }
}
