// The Morning page as the server holds it, and the calls that change it. No page element is touched here.
//
// While private things are hidden the server does not send them, so what is held here has none. When the word to hide
// comes, what is held is dropped at once, before the page is read again.
//
// Events: "change" after anything in `latest`, `shown` or `failed` changed.
import { api, clientLog } from "./api.js?v=n2";

const AGAIN_MS = 5000;

const own = (map, id) => (map && Object.hasOwn(map, id) ? map[id] : undefined);      // an id is the assistant's to choose

// The conversation on a row, { messages, handled }, when it has one.
export const talkOf = (page, part, id) => own(own(page.talk, part), id);
export const unseen = (message) => message.by === "assistant" && !message.seen;

// The things that need the owner: those listed, then those carried over, each with its number, the owner's tick and its conversation.
export function things(page) {
  return [...page.morning.needs, ...page.carried].map((item) => ({ item, number: own(page.numbers, item.id), mark: own(page.marks, item.id), talk: talkOf(page, "needs", item.id) }));
}

// Today's three, above the list. One that is private has no id while those are hidden.
export const three = (page) => (page.three ?? []).filter((need) => need.id)
  .map((item) => ({ item, number: own(page.numbers, item.id), mark: own(page.marks, item.id), talk: talkOf(page, "needs", item.id) }));

export const isDone = (page, need) => (need.id ? own(page.marks, need.id) === "done" : need.done);
export const allDone = (page) => page.three.length > 0 && page.three.every((need) => isDone(page, need));

export const left = (page) => [...three(page), ...things(page)].filter((t) => !t.mark && !t.talk?.handled).length;

// A row's own words for itself, wherever it is on the page.
export function wordsOf(page, part, id) {
  const { morning } = page;
  const rows = { needs: [...morning.needs, ...page.carried, ...three(page).map((t) => t.item)], calendar: morning.calendar, alerts: morning.alerts.items, waiting: morning.waiting, handed: morning.handed ?? [], prs: morning.prs ?? [],
    tickets: [...morning.tickets.changed, ...morning.tickets.stuck] }[part] ?? [];
  const row = [...rows, ...(page.kept[part] ?? [])].find((r) => r.id === id);
  return row?.what ?? row?.name ?? row?.title ?? row?.from ?? "";
}

// What the assistant has said that the owner has not seen, on this page's day or on a day it does not show.
export function news(page) {
  const found = [];
  for (const [part, on] of Object.entries(page.talk)) {
    for (const [id, talk] of Object.entries(on)) {
      for (const m of talk.messages.filter(unseen)) found.push({ part, id, date: page.date, key: m.id, text: m.text, about: wordsOf(page, part, id) });
    }
  }
  for (const { date, part, id, what } of page.elsewhere) found.push({ part, id, date, key: `${date}/${part}/${id}`, text: what });
  return found;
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
  three(id, change = {}) { return this.#post("three", { id, ...change }); }
  nextThree() { return this.#post("three", { clear: true }); }
  notNow(id) { return this.#post("suggest", { not_now: id }); }
  link(change) { return this.#post("link", change); }
  say(part, id, text) { return this.#post("note", { part, id, text }); }
  unhandle(part, id) { return this.#post("handled", { part, id, handled: false }); }
  seen(part, id, messages) { return this.#post("seen", { part, id, messages }); }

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
