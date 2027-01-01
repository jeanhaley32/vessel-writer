// The pane beside the document over the whole page, with whatever part it shows: the list and the documents stay as they are
// underneath, out of reach, until it goes back. It goes back by its button, when the pane is closed, and when a document is to be in
// front (next.js calls set(false) where a small screen's sheet makes way too). Not kept through a reload.
export class SideFill {
  #button; #behind; #side; #keepPlace;
  on = false;

  // `behind` is what gets covered and `side` the SidePane. `keepPlace(change)` runs the change of width for a part that minds it.
  constructor({ button, behind, side, keepPlace }) {
    this.#button = button; this.#behind = behind; this.#side = side; this.#keepPlace = keepPlace;
    button.onclick = () => { this.toggle(); if (side.showing) side.show(side.showing); };
    side.addEventListener("settled", () => { if (!side.open) this.set(false); });
    this.#label();
  }

  toggle() { this.set(!this.on); }

  set(on) {
    if (on === this.on) return;
    if (on) {
      document.body.classList.remove("full");      // with only the page on show there is no pane to grow
      if (!this.#side.open) this.#side.unfold();
    }
    this.on = on;
    this.#keepPlace(() => {
      document.body.classList.toggle("side-fills", on);
      for (const el of this.#behind) el.inert = on;
    });
    this.#label();
  }

  #label() {
    const says = this.on ? "Put it back beside the document" : "Let it fill the page";
    this.#button.title = says; this.#button.setAttribute("aria-label", says);
    this.#button.setAttribute("aria-pressed", String(this.on));
    this.#button.querySelector("use").setAttribute("href", this.on ? "#i-shrink" : "#i-grow");
  }
}
