// The room beside the document: what the assistants found, each under its name, with places a press goes to; and the owner's answers
// (backend/extensions/room.py). A message is answered with Reply, one assistant is addressed with @ and its name, and what is for
// nobody by name goes to the first assistant. Its tab is there once there is another assistant or something was said.
import { api } from "./api.js?v=n2";
import { said, when } from "./comments.js?v=cq3";

const DRAFT = "vwn_room_draft";
const near = (list) => list.scrollHeight - list.scrollTop - list.clientHeight < 60;
const bare = (text) => text.replace(/[*`]/g, "");      // quoted in one line, without its marks
const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

export class Room {
  #root; #list; #box; #to; #failed; #assistant; #open; #titleOf; #onNews; #shown;
  #messages = []; #seen = 0; #rows = new Map(); #answers = null; #asked = 0; #sending = Promise.resolve();
  unseen = 0;
  wanted = false;      // whether there is somebody to have a room for, or something in it

  // `open(place)` takes the owner to a place, `shown()` says whether the room is on show, and `onNews(message)` is told of what an
  // assistant said, and with none that what is here changed.
  constructor(root, { stream, assistant, titleOf, open, shown, onNews }) {
    this.#root = root; this.#assistant = assistant; this.#titleOf = titleOf; this.#open = open; this.#shown = shown; this.#onNews = onNews;
    this.#list = root.querySelector(".room-list"); this.#to = root.querySelector(".answering"); this.#failed = root.querySelector(".failed");
    this.#box = root.querySelector("textarea");
    this.#box.value = localStorage.getItem(DRAFT) || "";
    this.#box.oninput = () => localStorage.setItem(DRAFT, this.#box.value);
    this.#box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.#say(); } };
    root.querySelector("form").onsubmit = (e) => { e.preventDefault(); this.#say(); };
    this.#to.querySelector("button").onclick = () => this.#answer(null);
    stream.addEventListener("stream", ({ detail }) => {
      if (detail.type === "room") this.#add(detail.message);
      else if (detail.type === "room_seen") { this.#seen = Math.max(this.#seen, detail.n); this.#count(); }
      else if (detail.type === "room_changed" || detail.type === "personas") this.load();
    });
    stream.addEventListener("connected", () => this.load());
    document.addEventListener("visibilitychange", () => this.#see());
  }

  async load() {
    const asked = ++this.#asked;
    let room, people;
    try { [room, { personas: people }] = await Promise.all([api("GET", "api/room"), api("GET", "api/personas")]); } catch { return; }      // the server has none
    if (asked !== this.#asked) return;
    this.wanted ||= room.messages.length > 0 || people.length > 0;
    this.#messages = room.messages; this.#seen = room.seen;
    this.#names(people.filter((p) => !p.off).map((p) => p.name));
    this.#draw();
  }

  // On show: what is there has been seen.
  show() { this.#list.scrollTop = this.#list.scrollHeight; this.#see(); }
  focus() { this.#box.focus(); }

  #names(names) {
    this.#box.placeholder = names.length ? `Write to the room. Begin with @${names[0]} for one of them` : "Write to the room";
  }

  #add(message) {
    if (this.#messages.some((m) => m.id === message.id)) return;
    this.#messages.push(message);
    this.#draw();
    if (message.author !== "jean") this.#onNews(message);
    this.#see();
  }

  #draw() {
    const end = near(this.#list);
    this.#rows = new Map(this.#messages.map((m) => [m.id, this.#rows.get(m.id) ?? this.#row(m)]));
    for (const m of this.#messages) this.#rows.get(m.id).classList.toggle("waiting", !!m.to && !m.answered);
    this.#list.replaceChildren(...(this.#messages.length ? this.#rows.values() : [make("p", { className: "none", textContent: "Nothing yet. What the assistants find for you to look at comes here." })]));
    if (end) this.#list.scrollTop = this.#list.scrollHeight;
    this.#count();
  }

  #name(m) { return m.author === "jean" ? "You" : m.as ?? this.#assistant; }

  #row(m) {
    const mine = m.author === "jean", about = this.#messages.find((o) => o.id === m.to_message);
    const answer = make("button", { type: "button", className: "tool", textContent: "Reply", onclick: () => this.#answer(m) });
    return make("article", { className: "room-said" + (mine ? "" : " them") },
      make("div", { className: "who" }, make("b", { textContent: this.#name(m) }), make("time", { textContent: when(m.at) }), ...(mine ? [] : [answer])),
      ...(about ? [make("blockquote", { textContent: `${this.#name(about)}: ${bare(about.text)}` })] : []),
      mine ? make("p", { textContent: m.text }) : said(m.text),
      ...(m.places.length ? [make("div", { className: "places" }, ...m.places.map((place) => this.#place(place)))] : []));
  }

  #place(place) {
    const go = make("button", { type: "button", title: place.path + (place.quote ? `: “${place.quote}”` : "") }, make("b", { textContent: this.#titleOf(place.path) }),
      ...(place.quote ? [make("span", { textContent: `“${place.quote}”` })] : []));
    go.onclick = () => this.#open(place);
    return go;
  }

  #answer(message) {
    this.#answers = message;
    this.#to.hidden = !message;
    this.#to.querySelector("blockquote").textContent = message ? `${this.#name(message)}: ${bare(message.text)}` : "";
    if (message) this.focus();
  }

  // The box is free at once, for the next one; one after the other they are sent, and what was not sent is put back.
  #say() {
    const text = this.#box.value.trim(), about = this.#answers;
    if (!text) return;
    this.#write("");
    this.#answer(null);
    this.#failed.hidden = true;
    this.#sending = this.#sending.then(async () => {
      try {
        await api("POST", "api/room", { text, author: "jean", ...(about && { answers: about.id }) });
        this.#list.scrollTop = this.#list.scrollHeight;
      } catch (e) {
        this.#write([text, this.#box.value].filter(Boolean).join("\n"));
        if (about && !this.#answers) this.#answer(about);
        Object.assign(this.#failed, { hidden: false, textContent: `Not sent: ${reason(e)}` });
      }
    });
  }

  #write(text) {
    this.#box.value = text;
    if (text) localStorage.setItem(DRAFT, text); else localStorage.removeItem(DRAFT);
  }

  #see() {
    const last = this.#messages.at(-1)?.n ?? 0;
    if (!this.#shown() || document.hidden || last <= this.#seen) return;
    this.#seen = last;
    this.#count();
    api("POST", "api/room/seen", { n: last }).catch(() => {});
  }

  #count() {
    this.unseen = this.#messages.filter((m) => m.author !== "jean" && m.n > this.#seen).length;
    this.#onNews(null);
  }
}
