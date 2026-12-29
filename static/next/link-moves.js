// After a rename or a move: the documents whose links it left behind, and the question whether to update them. The
// server finds and writes them (backend/extensions/linkmoves.py); this asks and says how it went.
import { api } from "./api.js?v=n2";

const SAY_MS = 20000;
const nameIn = (path) => path.replace(/\.md$/, "");
const reason = (e) => { try { return JSON.parse(e.message).detail; } catch { return e.message; } };
const count = (n) => `${n} ${n === 1 ? "document" : "documents"}`;

// What is asked: the documents that link to what moved are counted; what moved is only listed.
function question(documents) {
  const others = documents.filter((d) => !d.own).length;
  if (!others) return "Links in what you moved would no longer work. Update them?";
  return `${count(others)} ${others === 1 ? "links" : "link"} to this. Update ${others === 1 ? "it" : "them"}?`;
}

function row({ path, own }) {
  const item = document.createElement("li");
  item.textContent = nameIn(path);
  if (own) item.append(" ", Object.assign(document.createElement("small"), { textContent: "moved, its own links" }));
  return item;
}

export class LinkMoves {
  #dialog; #notice; #answer = null; #turn = Promise.resolve();

  constructor(dialog, { notice }) {
    this.#dialog = dialog; this.#notice = notice;
    dialog.addEventListener("openchange", ({ detail }) => {
      if (!detail.value) { this.#answer?.(detail.returnValue === "confirm"); this.#answer = null; }
    });
  }

  // `old` was moved to `new`; `kind` is "document" or "folder". One question at a time.
  moved(move) {
    return this.#turn = this.#turn.then(() => this.#offer(move));
  }

  async #offer(move) {
    const about = { ...move, here: location.origin + location.pathname };
    let found;
    try { found = await api("GET", "api/move/links?" + new URLSearchParams(about)); }
    catch (e) { this.#notice(`Could not look for links to it: ${reason(e)}`); return; }
    const { documents, seen } = found;
    if (!documents.length || !await this.#ask(documents)) return;
    try { this.#tell(await api("POST", "api/move/links", { ...about, seen, documents: documents.map((d) => d.path) })); }
    catch (e) { this.#notice(`No links were updated: ${reason(e)}`, undefined, undefined, SAY_MS); }
  }

  #ask(documents) {
    this.#dialog.querySelector("ui-alert-dialog-title").textContent = question(documents);
    this.#dialog.querySelector("ul").replaceChildren(...documents.map(row));
    this.#dialog.open = true;
    return new Promise((ok) => { this.#answer = ok; });
  }

  #tell({ updated, failed }) {
    const done = updated.length ? `Updated links in ${count(updated.length)}.` : "";
    const not = failed.map(({ path, reason }) => `Not updated: ${nameIn(path)}, ${reason}.`);
    const words = [...not, done].filter(Boolean).join(" ");
    if (words) this.#notice(words, undefined, undefined, not.length ? SAY_MS : undefined);
  }
}
