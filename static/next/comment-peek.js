// A pointer that rests on a comment's highlight, in the editor or in the rendered view, is shown the last message of its
// thread, under the change it proposes if it proposes one. It never takes the focus or the click, which opens the thread as before. A finger gets none of this.
import { changeOf, said, when } from "./comments.js?v=cq3";

const REST_MS = 500;
const LEAVE_MS = 250;      // long enough to cross from the highlight to the card
const GAP = 4, EDGE = 8;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

export class CommentPeek {
  #store; #assistant; #card = make("div", { className: "comment-peek", role: "tooltip", hidden: true });
  #rest = 0; #leave = 0;
  #id = null;      // the comment whose card is up

  // `places` are where the highlights are.
  constructor(places, { store, assistant }) {
    this.#store = store; this.#assistant = assistant;
    for (const place of places) {
      place.addEventListener("pointermove", (e) => this.#moved(e));
      place.addEventListener("pointerleave", () => this.#away());
      place.addEventListener("pointerdown", () => this.hide());
      place.addEventListener("scroll", () => this.hide(), true);
    }
    this.#card.addEventListener("pointerenter", () => this.#stay());
    this.#card.addEventListener("pointerleave", () => this.#away());
    document.addEventListener("keydown", () => this.hide(), true);
    store.addEventListener("change", () => { if (this.#id) this.#fill(this.#id); });
    document.body.append(this.#card);
  }

  hide() {
    clearTimeout(this.#rest);
    this.#stay();
    this.#id = null;
    this.#card.hidden = true;
  }

  #moved(e) {
    if (e.pointerType === "touch" || e.buttons) return;      // a drag is selecting text
    clearTimeout(this.#rest);      // it has to come to rest
    const mark = e.target.closest?.("[data-comment]");
    if (mark && mark.dataset.comment === this.#id) { this.#stay(); return; }
    this.#away();
    if (mark) this.#rest = setTimeout(() => this.#show(mark, e.clientX, e.clientY), REST_MS);
  }

  #stay() {
    clearTimeout(this.#leave);
    this.#leave = 0;
  }

  #away() {
    clearTimeout(this.#rest);
    if (this.#id) this.#leave ||= setTimeout(() => this.hide(), LEAVE_MS);
  }

  #fill(id) {
    const comment = this.#store.comments.get(id);
    if (!comment) { this.hide(); return false; }
    const messages = [comment, ...comment.replies], last = messages.at(-1), mine = last.author === "jean";
    this.#card.classList.toggle("them", !mine);
    this.#card.replaceChildren(make("div", { className: "who" }, make("b", { textContent: mine ? "You" : last.as ?? this.#assistant }), make("time", { textContent: when(last.at) })),
      ...(comment.proposal === undefined ? [] : [changeOf(comment)]), ...(last.text ? [said(last.text)] : []), ...(messages.length > 1 ? [make("small", { textContent: `${messages.length} messages` })] : []));
    return true;
  }

  // Under the line of the highlight the pointer is on, or over it where there is no room under.
  #show(mark, x, y) {
    if (!mark.isConnected || !this.#fill(mark.dataset.comment)) return;
    this.#stay();
    this.#id = mark.dataset.comment;
    const card = this.#card, lines = [...mark.getClientRects()], line = lines.find((r) => y >= r.top && y <= r.bottom) ?? lines.at(-1);
    card.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = card, under = line.bottom + GAP;
    card.style.left = Math.max(EDGE, Math.min(x - width / 4, innerWidth - width - EDGE)) + "px";
    card.style.top = (under + height <= innerHeight - EDGE ? under : Math.max(EDGE, line.top - GAP - height)) + "px";
  }
}
