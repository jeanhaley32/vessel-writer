// The way back through the documents a page has shown, each at the place it was left: the arrow in the page's bar, and
// Backspace where nothing is being typed (Shift Backspace goes on again). Each pane has its own.
const LONGEST = 50, LATE_MS = 400;
const TYPED_IN = 'input, textarea, select, [contenteditable="true"], [contenteditable=""], .cm-content';

export class Trail {
  #documents; #reading; #button; #has; #titleOf; #blocked;
  #past = []; #ahead = []; #from = null; #going = null;      // each { path, top, preview }
  #left = new Map(); #back = null;      // path → where it was last left, and the one that is wanted there

  // `has(path)` says whether a document is still there, and `blocked()` whether something lies over the document.
  constructor(button, { documents, reading, has, titleOf, blocked }) {
    this.#button = button; this.#documents = documents; this.#reading = reading; this.#has = has; this.#titleOf = titleOf; this.#blocked = blocked;
    button.onclick = () => this.go();
    window.addEventListener("keydown", (e) => {      // last of all: whatever else has a use for the key has taken it
      if (e.key !== "Backspace" || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || blocked()) return;
      if (e.target.closest?.(TYPED_IN) || document.querySelector('[data-slot$="-content"][data-open], dialog[open]')) return;
      e.preventDefault();
      this.go(e.shiftKey);
    });
  }

  #place() {
    const session = this.#documents.active, preview = this.#reading.preview;
    return session ? { path: session.path, preview, top: (preview ? document.querySelector("#preview") : session.view.scrollDOM).scrollTop } : null;
  }

  // Another document was asked for; the one on show is still there.
  opening() { this.#from = this.#place(); if (this.#from) this.#left.set(this.#from.path, this.#from); }

  // Opens a document where it was left, as a tab is gone back to.
  back(path, how) { this.#back = path; return this.#documents.open(path, how); }

  opened(path) {
    const from = this.#from, going = this.#going;
    this.#from = this.#going = null;
    if (from && from.path !== path) {
      const to = going?.path === path && going.on ? this.#past : going?.path === path ? this.#ahead : this.#past;
      if (going?.path !== path) this.#ahead = [];
      to.push(from);
      if (to.length > LONGEST) to.shift();
    }
    if (going?.path === path) this.#return(going);
    else if (this.#back === path && this.#left.has(path)) this.#return(this.#left.get(path));
    this.#back = null;
    this.#show();
  }

  moved(old, path) { for (const place of [...this.#past, ...this.#ahead]) if (place.path === old) place.path = path; this.#left.delete(old); }

  async go(on = false) {
    const way = on ? this.#ahead : this.#past;
    let place = way.pop();
    while (place && (!this.#has(place.path) || place.path === this.#documents.path)) place = way.pop();
    this.#show();
    if (!place) return;
    this.#going = { ...place, on };
    await this.#documents.open(place.path);
    if (this.#going?.path === place.path) { this.#going = null; way.push(place); this.#show(); }      // it did not open: it can be tried again
  }

  #return({ path, preview, top }) {
    if (this.#reading.preview !== preview) this.#reading.setPreview(preview, false);
    const put = () => { if (this.#documents.path === path) (preview ? document.querySelector("#preview") : this.#documents.active.view.scrollDOM).scrollTop = top; };
    requestAnimationFrame(put);
    setTimeout(put, LATE_MS);      // pictures above it have taken their room by then
  }

  #show() {
    const last = this.#past.findLast(({ path }) => this.#has(path));
    this.#button.hidden = !last;
    if (last) this.#button.title = `Back to ${this.#titleOf(last.path)} (Backspace)`;
  }
}
