// What the page says about the open document: that it is slow to open or could not be, that something of it is not
// stored, and when it last was. It only shows; opening is documents.js's and storing is session.js's.
const SLOW_OPEN_MS = 4000, IDLE_MS = 5000, TICK_MS = 500;
const REFUSALS = { 413: "The server will not take it: it is too large.", 507: "The server has no room for it." };

function reason(trouble) {
  if (!trouble) return "The server has not taken them yet.";
  if (REFUSALS[trouble.status]) return REFUSALS[trouble.status];
  if (trouble.status) return `The server answered with an error (${trouble.status}).`;
  return trouble.name === "TimeoutError" ? "The server is not answering." : "The server cannot be reached.";
}

// "Saved 14:20", "Saved yesterday", then "Saved 12 Nov".
function savedLabel(at, now = new Date()) {
  const then = new Date(at), day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((day(now) - day(then)) / 86400000);
  if (ago <= 0) return "Saved " + then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (ago === 1) return "Saved yesterday";
  return "Saved " + then.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(then.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}

// Unchanged words are left alone, so a screen reader is not told them again.
function write(element, text) { if (element.textContent !== text) element.textContent = text; }
function say(box, text) {
  write(box.querySelector("span"), text);
  box.hidden = false;
}

export class DocumentState {
  #documents; #titleOf; #wait; #saved; #slow; #failed; #unsaved;
  #said = ["", "saved"];      // the status, as documents.js and session.js last put it
  #slowTimer = null; #openingPath = null; #failedPath = null;
  #watched = null; #since = null;      // the session with something unsaved, and since when
  #editedAt = 0;

  // `saved` is the status bar's word; the other three are hidden until there is something to say. `wait` is how long
  // something may stay unsaved before it is said.
  constructor({ saved, slow, failed, unsaved }, { documents, titleOf, wait = 10_000 }) {
    this.#saved = saved; this.#slow = slow; this.#failed = failed; this.#unsaved = unsaved;
    this.#documents = documents; this.#titleOf = titleOf; this.#wait = wait;
    slow.querySelector("button").onclick = () => documents.open(this.#openingPath);
    failed.querySelector("button").onclick = () => documents.open(this.#failedPath);
    // wake() is save(), after sending at once any update that is waiting for its next try, which save() alone waits for.
    unsaved.querySelector("button").onclick = () => documents.active?.wake();
    setInterval(() => this.#update(), TICK_MS);      // also turns "Saved 14:20" into "Saved yesterday" at midnight
  }

  status(text, kind) {
    if (kind === "editing") this.#editedAt = Date.now();
    this.#said = [text, kind];
    this.#update();
  }

  opening(path) {
    this.opened();
    this.chosen();
    this.#openingPath = path;
    this.#slowTimer = setTimeout(() => say(this.#slow, `Still opening “${this.#titleOf(path)}”…`), SLOW_OPEN_MS);
  }

  // The opening is over, however it went.
  opened() {
    clearTimeout(this.#slowTimer);
    this.#slow.hidden = true;
    this.#update();
  }

  failed(path, message) {
    this.#failedPath = path;
    say(this.#failed, `Could not open “${this.#titleOf(path)}”. ${message}`);
    if (!this.#documents.active) this.status("could not open", "failed");
  }

  // Another document was chosen: what was said about the one that failed is over.
  chosen() { this.#failed.hidden = true; }

  #update() {
    const session = this.#documents.active, now = Date.now();
    const [text, kind] = this.#said, at = session?.storedAt ?? session?.changedAt;
    write(this.#saved, text === "saved" && at ? savedLabel(at) : text);
    this.#saved.dataset.kind = kind;

    if (session !== this.#watched || !session?.unsaved) { this.#watched = session; this.#since = null; }
    if (!session?.unsaved) { this.#unsaved.hidden = true; return; }
    this.#since = Math.max(this.#since ?? now, session.storedAt ?? 0);
    const trouble = session.trouble, refusal = REFUSALS[trouble?.status];
    // A save waits for a pause in the typing, so age alone says nothing: it takes a failure too, or a pause long enough.
    const overdue = now - this.#since > this.#wait && (!!trouble || now - this.#editedAt > IDLE_MS);
    if (!refusal && !overdue) { this.#unsaved.hidden = true; return; }
    say(this.#unsaved, `Not saved: your latest changes to “${this.#titleOf(session.path)}” are only in this editor. ${reason(trouble)}`
      + (refusal ? " Copy them out before you reload." : ""));
    this.#unsaved.querySelector("button").hidden = session.refused;      // save() sends nothing until the text changes
  }
}
