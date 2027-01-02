// The deleted documents that can still be brought back (View, Deleted documents…): what each was, when it went and how long it is
// kept, with its text to read first. The clean-up takes them away for good after that (backend/app.py, reap).
import { api } from "./api.js?v=n2";
import { titleOf } from "./files.js?v=n12L";

const DAY = 86400, READ_CHARS = 6000, SEARCH_FROM = 8;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const button = (label, name, run, more = "") => {
  const el = make("button", { type: "button", className: "tool boxed " + more, textContent: label, onclick: run });
  el.setAttribute("aria-label", `${label}: ${name}`);
  return el;
};
const reason = (e) => { try { return JSON.parse(e.message).detail || e.message; } catch { return e.message; } };
const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;

// "today", "yesterday", "5 days ago"
export function when(at, now = Date.now() / 1000) {
  const midnight = (s) => { const d = new Date(s * 1000); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000; };
  const ago = Math.round((midnight(now) - midnight(at)) / DAY);
  return ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${days(ago)} ago`;
}
export function left(at, keepDays, now = Date.now() / 1000) {
  const n = Math.ceil((at + keepDays * DAY - now) / DAY);
  return n < 1 ? "goes at the next clean-up" : `${days(n)} left`;
}

export class DeletedDocuments {
  #dialog; #about; #list; #says; #sought; #open; #changed; #documents = []; #keepDays = 0; #round = 0;

  // `open(path)` shows a document; `changed()` has the list of documents read again.
  constructor(dialog, { open, changed }) {
    this.#dialog = dialog; this.#open = open; this.#changed = changed;
    this.#about = dialog.querySelector("ui-dialog-description"); this.#list = dialog.querySelector(".gone");
    this.#says = dialog.querySelector("[role=status]"); this.#sought = dialog.querySelector(".sought");
    this.#sought.addEventListener("input", () => this.#draw());
  }

  async show() {
    this.#says.textContent = ""; this.#sought.value = ""; this.#about.textContent = ""; this.#list.replaceChildren();
    this.#dialog.open = true;
    const round = ++this.#round;
    try {
      const { documents, keep_days: keepDays } = await api("GET", "api/deleted");
      if (round !== this.#round) return;
      this.#documents = documents; this.#keepDays = keepDays;
    } catch (e) { this.#says.textContent = `Could not read the list: ${reason(e)}`; return; }
    this.#about.textContent = `A deleted document is kept for ${days(this.#keepDays)}. Bring one back and it is where it was, with its history.`;
    this.#sought.hidden = this.#documents.length < SEARCH_FROM;
    this.#draw();
  }

  #draw() {
    const words = this.#sought.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = this.#documents.filter(({ path }) => words.every((w) => path.toLowerCase().includes(w)));
    this.#list.replaceChildren(...shown.map((d) => this.#row(d)));
    if (!shown.length) this.#list.append(make("p", { className: "none", textContent: this.#documents.length ? "None with that name." : "Nothing has been deleted lately." }));
  }

  #row({ path, deleted_at: at }) {
    const name = titleOf(path), folder = path.slice(0, Math.max(0, path.lastIndexOf("/"))).replaceAll("/", " / ");
    const text = make("pre", { hidden: true, tabIndex: 0 }), row = make("div", { className: "one" });
    const read = button("Read", name, async () => {
      if (text.hidden && !text.textContent) {
        try {
          const { content } = await api("GET", "api/doc?path=" + encodeURIComponent(path));
          text.textContent = content.length > READ_CHARS ? content.slice(0, READ_CHARS) + "\n…" : content || "(empty)";
        } catch (e) { this.#says.textContent = `Could not read “${name}”: ${reason(e)}`; return; }
      }
      text.hidden = !text.hidden;
      read.setAttribute("aria-expanded", String(!text.hidden));
    });
    read.setAttribute("aria-expanded", "false");
    const back = button("Bring back", name, async () => {
      back.disabled = true; this.#says.textContent = "";
      try { await api("POST", "api/undelete", { path }); }
      catch (e) { back.disabled = false; this.#says.textContent = `Could not bring back “${name}”: ${reason(e)}`; return; }
      this.#documents = this.#documents.filter((d) => d.path !== path);
      const open = button("Open", name, () => { this.#dialog.open = false; this.#open(path); }, "primary");
      const focused = row.contains(document.activeElement) || document.activeElement === document.body;
      row.classList.add("back");
      row.querySelector("small").textContent = "Brought back";
      row.querySelector(".do").replaceChildren(open);
      if (focused) open.focus();
      this.#says.textContent = `“${name}” is back.`;
      this.#changed();
    });
    row.append(make("div", { className: "what" }, make("b", { textContent: name }), folder && make("span", { textContent: folder }),
      make("small", { textContent: `Deleted ${when(at)}, ${left(at, this.#keepDays)}` })), make("div", { className: "do" }, read, back), text);
    return row;
  }
}
