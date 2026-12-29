// The Morning page as the server holds it, and the calls that change it. No page element is touched here.
//
// Events: "change" after anything in `latest`, `shown` or `failed` changed.
import { api, clientLog } from "./api.js?v=n2";

const AGAIN_MS = 5000;

// The things that need the owner: those listed, then those carried over, each with the owner's tick and notes.
export function things(page) {
  const own = (map, id) => (Object.hasOwn(map, id) ? map[id] : undefined);      // an id is the assistant's to choose
  return [...page.morning.needs, ...page.carried].map((item) => ({ item, mark: own(page.marks, item.id), notes: own(page.notes, item.id) ?? [] }));
}

const read = (date) => api("GET", "api/morning/" + date).catch((e) => { if (e.status !== 404) throw e; return null; });

export class MorningStore extends EventTarget {
  date = null;           // the day asked for, null for the latest
  latest = undefined;    // the latest morning, null when there is none, undefined until it is read
  shown = undefined;     // the morning of `date`, the same way
  failed = false;
  #asked = 0; #timer = null;

  // `stream` tells what the server says to every open page (comment-store.js): a "morning" event names a day that
  // changed, and after a break the stream has no replay, so "connected" reads again too.
  constructor(stream) {
    super();
    stream.addEventListener("stream", ({ detail }) => { if (detail.type === "morning") this.refresh(); });
    stream.addEventListener("connected", () => this.refresh());
    this.refresh();
  }

  ask(date) {
    if (date !== this.date) { this.date = date; this.shown = undefined; }
    return this.refresh();
  }

  async refresh() {
    clearTimeout(this.#timer);
    const asked = ++this.#asked, date = this.date;
    try {
      const latest = await read("latest");
      const shown = !date || date === latest?.date ? latest : await read(date);
      if (asked !== this.#asked) return;
      Object.assign(this, { latest, shown, failed: false });
    } catch (e) {
      if (asked !== this.#asked) return;
      this.failed = true;
      clientLog("warn", `next: the morning could not be read: ${e.message}`);
      this.#timer = setTimeout(() => this.refresh(), AGAIN_MS);
    }
    this.dispatchEvent(new Event("change"));
  }

  // Each is about the morning on show. The stream says it too, but not while it is down.
  async #post(what, body) {
    await api("POST", "api/morning/" + what, { date: this.shown.date, ...body });
    await this.refresh();
  }

  mark(id, mark) { return this.#post("mark", { id, mark }); }
  note(id, text) { return this.#post("note", { id, text }); }
}
