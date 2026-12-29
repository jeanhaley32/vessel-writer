// What arrived while it was out of sight: a reply in the chat, a comment or a reply in a thread. One quiet notice above
// the bottom bar says who and how it starts; a click opens that exact thing. It never takes the caret, waits while the
// pointer is on it, and several arrivals share it. While the page is alone on the screen, or the paragraph in hand is all
// that is lit, it is a small mark at the edge instead, so that writing is not interrupted.
const SHOWN_MS = 8000, LINES = 180;

export class Arrivals {
  #el; #who; #text; #timer = null; #waiting = []; #over = false;

  constructor(el) {
    this.#el = el;
    this.#who = el.querySelector("b");
    this.#text = el.querySelector("span");
    el.querySelector(".open").onclick = () => this.#open();
    el.querySelector(".dismiss").onclick = (e) => { e.stopPropagation(); this.clear(); };
    el.onpointerenter = () => { this.#over = true; clearTimeout(this.#timer); };
    el.onpointerleave = () => { this.#over = false; this.#soon(); };
  }

  // { from: which part it is of ("chat", "comments"), who, text, quote?, open() }
  tell(arrival) {
    this.#waiting.push(arrival);
    this.#say();
    this.#el.classList.toggle("quiet", ["full", "focus"].some((c) => document.body.classList.contains(c)));
    this.#el.hidden = false;
    this.#soon();
  }

  // The part came into view by other means: what was waiting for it has been seen.
  seen(from) {
    this.#waiting = this.#waiting.filter((a) => a.from !== from);
    if (!this.#waiting.length) this.clear(); else this.#say();      // none of its words stay up
  }

  #say() {
    const [first] = this.#waiting, last = this.#waiting.at(-1), many = this.#waiting.length > 1;
    this.#who.textContent = many ? `${this.#waiting.length} new from ${last.who}` : last.who;
    const said = plain(last.text);
    this.#text.textContent = many ? said : (first.quote ? `“${short(first.quote, 60)}”  ${said}` : said);
  }

  clear() {
    this.#waiting = [];
    this.#el.hidden = true;
    this.#who.textContent = this.#text.textContent = "";      // and not left in the page, hidden
    clearTimeout(this.#timer);
  }

  #open() {
    const last = this.#waiting.at(-1);
    this.clear();
    last?.open();
  }

  #soon() {
    clearTimeout(this.#timer);
    if (!this.#over) this.#timer = setTimeout(() => { this.#el.hidden = true; this.#waiting = []; }, SHOWN_MS);
  }
}

const short = (text, most) => (text.length > most ? text.slice(0, most) + "…" : text);
// The start of what was said, without its markdown furniture.
const plain = (text) => short(String(text).replace(/```[\s\S]*?(```|$)/g, " [code] ").replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim(), LINES);
