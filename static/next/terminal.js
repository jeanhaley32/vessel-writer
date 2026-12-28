// The assistant's live terminal (ttyd at term/, behind the writer's login) in the side pane: for stepping in when it
// needs it. The frame is there only while the tab is on show, so leaving the tab lets go of the terminal.
const URL = "term/";

export class TerminalPane {
  #root; #frame = null; #asked = 0;

  constructor(root, { assistant }) {
    this.#root = root; this.assistant = assistant;
    root.querySelector(".retry").onclick = () => this.show();
  }

  #say(state, text = "") {
    this.#root.dataset.state = state;
    this.#root.querySelector(".note").textContent = text;
  }

  async show() {
    const asked = ++this.#asked;
    if (this.#frame) return;
    this.#say("connecting", "Connecting…");
    const status = await fetch(URL, { method: "HEAD", cache: "no-store" }).then((r) => (r.ok ? 0 : r.status), () => -1);
    if (asked !== this.#asked || this.#frame) return;
    if (status) { this.#say("unavailable", `The terminal did not connect (${status < 0 ? "no answer" : "error " + status}).`); return; }
    const frame = this.#frame = Object.assign(document.createElement("iframe"), { title: `${this.assistant}'s terminal`, src: URL });
    frame.addEventListener("load", () => { if (frame === this.#frame) this.#say("live"); });
    this.#root.append(frame);
  }

  hide() {
    this.#asked++;
    this.#frame?.remove();
    this.#frame = null;
  }

  focus() { this.#frame?.focus(); }
}
