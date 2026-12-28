// The bullet journal's button. Today opens the day's page, journal/2026/2026-12-25.md, making it the first time, and
// offers to bring forward what the last page left open: those tasks are marked as moved there and written into today.
// The journal's marks are bujo.js's.
import { takeOpen } from "../bujo.js?v=cf1";
import { api } from "./api.js?v=n2";

const FOLDER = "journal", OFFER_MS = 20000;
const DAY = /^journal\/\d{4}\/(\d{4}-\d{2}-\d{2})\.md$/;
const EMPTY_TASK = /(^|\n)[-*+] \[ \][ \t]*\n*$/;
const pad = (n) => String(n).padStart(2, "0");
const read = (path) => api("GET", "api/doc?collab=1&path=" + encodeURIComponent(path));
const longDay = (date, more) => date.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", ...more });

// The change that puts `add` at the end of `text`, in place of an empty task if it ends with one.
function appending(text, add) {
  const tail = EMPTY_TASK.exec(text), from = tail ? tail.index + tail[1].length : text.length;
  const lead = tail || !text || text.endsWith("\n") ? "" : "\n";
  return { from, to: text.length, insert: lead + add };
}

export class Journal {
  #documents; #notice; #onOpen; #here; #busy = false;

  // `onOpen(path)` shows the page in the list. `here` is false in a window without an editor, where a document opens in
  // the writer's own window.
  constructor(button, { documents, notice, onOpen, here }) {
    this.#documents = documents; this.#notice = notice; this.#onOpen = onOpen; this.#here = here;
    button.onclick = () => this.today();
    // switched off with the writer's other features; a server that cannot say has it
    fetch("api/features").then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((state) => { button.hidden = state?.features?.some((f) => f.id === "journal" && !f.on) ?? false; });
  }

  async today() {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const now = new Date(), year = now.getFullYear(), date = `${year}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const path = `${FOLDER}/${year}/${date}.md`;
      const pages = (await api("GET", "api/structure?all=1")).documents.map((d) => d.path);
      if (!pages.includes(path)) await this.#make(path, `${FOLDER}/${year}`, longDay(now, { year: "numeric" }));
      await this.#documents.open(path);
      if (this.#here && this.#documents.path !== path) return;      // it did not open, and that has been said
      await this.#onOpen(path);
      const last = pages.filter((p) => DAY.test(p) && DAY.exec(p)[1] < date).sort().pop();
      if (last) await this.#offer(last, path);
    } catch (e) { this.#notice(`Could not open today's page: ${e.message}`); }
    finally { this.#busy = false; }
  }

  async #make(path, folder, heading) {
    await api("POST", "api/mkdir", { path: folder });
    // `create`: a page another device made a moment ago is opened, not written over
    await api("PUT", "api/doc", { path, title: heading, content: `# ${heading}\n\n- [ ] `, create: true })
      .catch((e) => { if (e.status !== 409) throw e; });
  }

  async #offer(last, path) {
    const open = takeOpen((await read(last)).content).moved.filter((line) => /^\s*[-*+] \[/.test(line)).length;
    if (!open) return;
    const day = longDay(new Date(DAY.exec(last)[1] + "T12:00"));
    this.#notice(`${open} unfinished ${open === 1 ? "task" : "tasks"} from ${day}.`, "Bring forward", () => this.#forward(last, path), OFFER_MS);
  }

  // Into today first, and stored there before the last page is marked, so that a failure leaves a task in both places and
  // never in neither.
  async #forward(last, path) {
    let added = false;
    try {
      const base = (await read(last)).content, { moved, left } = takeOpen(base);      // read again: it may have changed while the question was up
      if (!moved.length) return;
      const today = await this.#append(path, moved.join("\n") + "\n");
      if (today === "away") { this.#notice("Open today's page first, then try again."); return; }
      if (today === "unsaved") { this.#notice(`The tasks are in today, which is not saved yet, so ${last} was not marked.`); return; }
      added = true;
      await api("PUT", "api/doc", { path: last, content: left, base, external: true });
    } catch (e) { this.#notice(added ? `The tasks are in today, but ${last} was not marked: ${e.message}` : `The tasks were not moved: ${e.message}`); }
  }

  // Typed into the editor, or written through the server where this window has none: "stored", "unsaved" (typed, and the
  // server does not have it yet) or "away" (today's page is not the one in hand).
  async #append(path, text) {
    if (!this.#here) {
      const base = (await read(path)).content, { from, insert } = appending(base, text);
      await api("PUT", "api/doc", { path, content: base.slice(0, from) + insert, base, external: true });
      return "stored";
    }
    if (this.#documents.path !== path) return "away";
    const session = this.#documents.active, { view } = session, change = appending(view.state.doc.toString(), text);
    view.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, scrollIntoView: true, userEvent: "input" });
    return await session.settle() ? "stored" : "unsaved";
  }
}
