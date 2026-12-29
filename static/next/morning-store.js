// The Morning page as the server holds it, and the calls that change it. No page element is touched here.
//
// While private things are hidden the server does not send them, so what is held here has none. When the word to hide
// comes, what is held is dropped at once, before the page is read again.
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
  hiding = null;         // "asked" while a hide is on its way and "failed" when it did not arrive: nothing is read meanwhile
  #asked = 0; #timer = null;

  // `stream` tells what the server says to every open page (comment-store.js): a "morning" event names a day that
  // changed, and after a break the stream has no replay, so "connected" reads again too.
  constructor(stream) {
    super();
    stream.addEventListener("stream", ({ detail }) => {
      if (detail.type !== "morning") return;
      if (detail.hide_private) { this.hiding = null; this.#forget(); }      // the server has it
      this.refresh();
    });
    stream.addEventListener("connected", () => this.refresh());
    this.refresh();
  }

  ask(date) {
    if (date !== this.date) { this.date = date; this.shown = undefined; }
    return this.refresh();
  }

  // Drops what is held, and whatever is being read: it may have private things in it.
  #forget() {
    this.#asked++;
    this.latest = this.shown = undefined;
    this.dispatchEvent(new Event("change"));
  }

  async refresh() {
    clearTimeout(this.#timer);
    if (this.hiding) return;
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

  // Hides what is private, or shows it, on every device.
  async hide(on) {
    if (on) { this.hiding = "asked"; this.#forget(); }      // off this screen now, not when the server has answered
    try { await api("POST", "api/morning/private", { hide: on }); }
    catch (e) {
      if (on) { this.hiding = "failed"; this.dispatchEvent(new Event("change")); }
      throw e;
    }
    this.hiding = null;
    await this.refresh();
  }

  // Whether private things are hidden now.
  async hidden() { return (this.latest ?? this.shown)?.hide_private ?? (await api("GET", "api/morning")).hide_private; }
}
