// The chat over the whole page: the list, the documents and what is beside them stay as they are underneath, out of reach, until
// it goes back beside the document. It goes back by its button, when another part is chosen, and when a document is opened
// (next.js calls set(false) where a small screen's sheet makes way too). Not kept through a reload.
export class ChatFill {
  #button; #behind; #side; #chat; #onChange;
  on = false;

  // `behind` is what the chat covers, `side` the SidePane and `chat` the ChatPane.
  constructor({ button, behind, side, chat, onChange = () => {} }) {
    this.#button = button; this.#behind = behind; this.#side = side; this.#chat = chat; this.#onChange = onChange;
    button.onclick = () => { this.toggle(); chat.focus(); };
    this.#label();
  }

  toggle() { this.set(!this.on); }

  set(on) {
    if (on === this.on) return;
    if (on) {
      document.body.classList.remove("full");      // with only the page on show there is no side pane to grow
      this.#side.show("chat", false);
    }
    this.on = on;
    this.#chat.keepPlace(() => {
      document.body.classList.toggle("chat-fills", on);
      for (const el of this.#behind) el.inert = on;
    });
    this.#label();
    this.#onChange();
  }

  #label() {
    const says = this.on ? "Put the chat back beside the document" : "Let the chat fill the page";
    this.#button.title = says; this.#button.setAttribute("aria-label", says);
    this.#button.setAttribute("aria-pressed", String(this.on));
    this.#button.querySelector("use").setAttribute("href", this.on ? "#i-shrink" : "#i-grow");
  }
}
