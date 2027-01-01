// The chat pane: the transcript, the box to write in, and pictures and PDFs to send along. What is said and how it travels is in
// conversation.js. Replies are markdown, cleaned by markdown.js; what you write is plain text.
import { imageFiles, uploadImage } from "../images.js?v=cf1";
import { drawFigures } from "./figures.js?v=n4F";

const NEAR_END_PX = 40, HINT_MS = 2500, DRAFT = "vwn_chat_draft";
const PICTURE_LINE = /^!\[\]\((api\/upload\/[0-9a-f]{20}\.(?:png|jpg|gif|webp))\)$/;
const PDF_LINE = /^\[([^\]\n]+)\]\((api\/upload\/[0-9a-f]{20}\.pdf)\)$/;
const UPLOAD_MAX = 12 * 1024 * 1024;      // backend/extensions/uploads.py
const isPdf = (file) => file.type === "application/pdf";
const LINK = /\bhttps?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?]/g;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

function linked(text) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    parts.push(text.slice(last, m.index), make("a", { href: m[0], textContent: m[0], target: "_blank", rel: "noopener noreferrer" }));
    last = m.index + m[0].length;
  }
  return [...parts, text.slice(last)];
}

const plain = (text) => text.split("\n").map((line) => {
  const picture = PICTURE_LINE.exec(line), pdf = PDF_LINE.exec(line);
  if (pdf) return make("div", { className: "line" }, make("a", { href: pdf[2], download: pdf[1], textContent: pdf[1] }));
  return picture ? make("img", { className: "picture", src: picture[1], alt: "" }) : make("div", { className: "line" }, ...linked(line));
});

export class ChatPane {
  #root; #talk; #list; #box; #images = []; #quote = ""; #saveFigure; #stop; #hinting = 0;
  #recall = null;              // while an earlier message is in the box: { at, draft }, counted back from the newest, and what was there
  #rows = new Map();      // message → its element
  #following = true;
  #heard = null;               // stops listening to the conversation before
  #kept = new Map();           // conversation → the passage and pictures that wait in its box
  #draftKey = DRAFT;

  // `root` is the pane, `assistant` the name for the headings. `saveFigure(source)` makes a figure of a drawn block (figures.js),
  // where there are figures. `stop(conversation)` cuts off what its assistant is doing and answers whether there was anything.
  constructor(root, conversation, { assistant, notice, saveFigure = null, stop = async () => false }) {
    this.#root = root; this.notice = notice; this.#saveFigure = saveFigure; this.#stop = stop;
    this.#list = root.querySelector(".talk"); this.#box = root.querySelector("textarea");
    root.tabIndex = -1;      // a click anywhere in it keeps the focus in the chat
    setInterval(() => { if (this.#talk.state === "offline") this.#showState(); }, 1000);      // the countdown
    this.#hear(conversation, assistant);
    this.#write();
    this.#follow();
    this.#showState();
    conversation.connect();
  }

  // Another conversation takes the pane, each with what was half written in it.
  use(conversation, assistant) {
    if (conversation === this.#talk) return;
    this.#kept.set(this.#talk, { quote: this.#quote, images: this.#images });
    this.#recall = null;
    this.#hear(conversation, assistant);
    const { quote = "", images = [] } = this.#kept.get(conversation) ?? {};
    this.#images = images; this.#showImages(); this.#quoted(quote);
    this.#draft(localStorage.getItem(this.#draftKey) || "");
    this.#following = true;
    this.#list.scrollTop = this.#list.scrollHeight;
    this.#showState();
  }

  #hear(conversation, assistant) {
    this.#heard?.abort();
    const { signal } = this.#heard = new AbortController();
    this.#talk = conversation;
    this.#draftKey = conversation.id ? `${DRAFT}:${conversation.id}` : DRAFT;
    this.#root.style.setProperty("--assistant", JSON.stringify(assistant));
    this.reload();
    conversation.addEventListener("message", ({ detail: { message } }) => this.#show(message), { signal });
    conversation.addEventListener("changed", ({ detail: { message } }) => this.#mark(message), { signal });
    conversation.addEventListener("state", () => this.#showState(), { signal });
    conversation.addEventListener("reset", () => this.reload(), { signal });
  }

  // What was said in another window is in the kept transcript: show it again from there.
  reload() {
    this.#list.replaceChildren();
    this.#rows.clear();
    for (const message of this.#talk.history()) this.#show(message);
  }

  // Back from a window of its own: what was said there, and what was left in the box, which may have been sent.
  back() { this.#recall = null; this.#draft(localStorage.getItem(this.#draftKey) || ""); this.reload(); }

  // ---- the transcript ----
  #show(message) {
    const row = make("article", { className: `said ${{ user: "you", note: "note" }[message.role] ?? "them"}` });
    if (message.role !== "user" && /^\s*✓ handled:/.test(message.text)) row.classList.add("receipt");      // the relay's note that a schedule was dealt with
    if (message.t) row.title = new Date(message.t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    if (message.quote) row.append(make("blockquote", { textContent: message.quote }));
    const reply = message.role === "user" || message.role === "note" ? null : window.vesselMarkdown.available() && window.vesselMarkdown.render(message.text);
    if (reply) {
      for (const img of reply.querySelectorAll("img")) img.className = "picture";
      const text = make("div", { className: "reply" }, reply);
      this.#offerAnswers(text, message.text);
      row.append(text);
      drawFigures(text, { withSource: true, save: this.#saveFigure });
    } else row.append(...plain(message.text));
    this.#rows.set(message, row);
    this.#mark(message);
    if (message.role === "user") { this.#pick(message.text); this.#following = true; }      // your own is always shown; a reply does not pull you from what you are reading
    this.#list.append(row);
    this.#onlyLatestAnswers();
    if (!this.#following) this.#root.querySelector(".to-end").classList.add("news");
  }

  #mark(message) {
    const row = this.#rows.get(message), status = message.status || "sent";
    if (!row) return;      // no longer in the transcript that is shown
    row.dataset.status = status;
    row.querySelector(".failed")?.remove();
    if (status !== "failed" && status !== "unsure") return;
    const again = make("button", { type: "button", textContent: "Send again", disabled: this.#talk.state !== "open" });
    again.onclick = () => { this.#talk.resend(message); this.#box.focus(); };
    row.append(make("p", { className: "failed" }, status === "failed" ? "Not sent. " : "May not have been sent. ", again));
  }

  // ---- answers to pick ----
  // A reply that ends in a question with a numbered list gets the list as buttons. A tap sends "<n>. <answer>", and that
  // message is what marks the pick, however it was sent.
  #offerAnswers(box, text) {
    const found = window.vesselMarkdown.choicesIn(text), list = box.lastElementChild;
    if (!found || list?.tagName !== "OL" || list.children.length !== found.count) return;
    list.replaceWith(make("div", { className: "answers", role: "group", ariaLabel: "Answers" }, ...[...list.children].map((li, i) => {
      const answer = `${found.start + i}. ${li.textContent.replace(/\s+/g, " ").trim()}`;
      return make("button", { type: "button", textContent: answer, onclick: () => this.#talk.send(answer) });
    })));
  }

  #pick(text) {
    const answers = [...this.#list.querySelectorAll(".them")].at(-1)?.querySelector(".answers"), said = text.split("\n")[0].trim();
    for (const button of answers?.children || []) if (button.textContent === said) button.setAttribute("aria-pressed", "true");
  }

  #onlyLatestAnswers() {
    const latest = [...this.#list.querySelectorAll(".them")].at(-1);
    for (const answers of this.#list.querySelectorAll(".answers")) {
      const open = latest.contains(answers) && !answers.querySelector("[aria-pressed]");
      for (const button of answers.children) button.disabled = !open;
    }
  }

  // ---- staying at the end ----
  #follow() {
    const list = this.#list, end = this.#root.querySelector(".to-end");
    const toEnd = () => { if (this.#following) list.scrollTop = list.scrollHeight; end.hidden = this.#following; if (this.#following) end.classList.remove("news"); };
    let last = 0;
    list.addEventListener("scroll", () => {
      if (!list.clientHeight) return;      // hidden: the browser put it at 0, not you
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
      if (atEnd) this.#following = true; else if (list.scrollTop < last) this.#following = false;
      last = list.scrollTop;
      end.hidden = this.#following;
      if (this.#following) end.classList.remove("news");
    }, { passive: true });
    end.onclick = () => { this.#following = true; toEnd(); };
    const size = new ResizeObserver(toEnd);      // a picture or a diagram that lands, a pane that is widened
    size.observe(list);
    for (const row of list.children) size.observe(row);
    new MutationObserver((changes) => { for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof Element) size.observe(node); toEnd(); })
      .observe(list, { childList: true });
    toEnd();
  }

  // Runs what makes the pane wider or narrower, and leaves what was being read where it was. At the end, it stays at the end.
  keepPlace(change) {
    const list = this.#list, top = () => list.getBoundingClientRect().top, from = top();
    const row = this.#following ? null : [...list.children].find((el) => el.getBoundingClientRect().bottom > from), was = row?.getBoundingClientRect();
    change();
    if (!row) return;
    const now = row.getBoundingClientRect(), above = was.top - from;
    list.scrollTop += now.top - top() - (above < 0 ? above * now.height / was.height : above);      // a long message: as far into it as before
  }

  // ---- writing ----
  // What is in the box, kept through a reload.
  #draft(text) {
    if (this.#box.value !== text) this.#box.value = text;
    localStorage.setItem(this.#draftKey, text);
    this.#fit();
  }

  #fit() {
    this.#box.style.height = "auto";
    this.#box.style.height = Math.min(this.#box.scrollHeight + 2, 200) + "px";
  }

  #write() {
    const box = this.#box, form = this.#root.querySelector("form");
    this.#draft(localStorage.getItem(this.#draftKey) || "");
    box.addEventListener("input", () => { this.#recall = null; this.#draft(box.value); });
    form.querySelector("[type=submit]").onmousedown = (e) => e.preventDefault();      // the focus stays in the box
    // another text size; a hidden box has no height to measure, and would be squashed
    new MutationObserver(() => { if (box.clientHeight) this.#fit(); }).observe(document.documentElement, { attributeFilter: ["style"] });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
      if (["ArrowUp", "ArrowDown"].includes(e.key) && !e.isComposing && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) this.#arrow(e);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (this.#talk.state !== "open" || (!box.value.trim() && !this.#images.length)) return;
      this.#talk.send(box.value, { quote: this.#quote, images: this.#images });
      this.#recall = null;
      this.#draft("");
      this.#images = []; this.#showImages(); this.#quoted("");
    });
    box.addEventListener("paste", (e) => {
      const files = [...e.clipboardData.files], text = e.clipboardData.getData("text/plain").trim();
      if (!files.length) return;
      const onlyNames = !text || text === files.map((file) => file.name).join("\n");      // what a copied file is as text
      if (!onlyNames && !this.#takes(files).length) return;
      e.preventDefault();
      this.#attach(files);
    });
    this.#root.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
    this.#root.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); this.#attach(e.dataTransfer.files); } });
    this.#root.querySelector(".quoted button").onclick = () => this.#quoted("");
    this.#root.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.isComposing && !e.repeat && !e.defaultPrevented) this.#escape(e); });
  }

  // ---- what you sent before ----
  // Up in the first line brings back the message before, to change and send again, and Down the one after, until what was
  // being written is there again. Within the lines of a longer text the arrows move as they always do.
  #arrow(e) {
    const box = this.#box, up = e.key === "ArrowUp", { selectionStart: at, selectionEnd: end, value } = box;
    if (at !== end || (!up && !this.#recall)) return;
    if (!(this.#recall && at === value.length) && (up ? value.slice(0, at) : value.slice(at)).includes("\n")) return;      // there is a line to go to
    const go = () => this.#bringBack(up ? 1 : -1), edge = up ? 0 : value.length;
    if (this.#recall && at === value.length) { e.preventDefault(); go(); return; }      // just brought back: the next press goes on
    requestAnimationFrame(() => { if (box.value === value && [at, edge].includes(box.selectionStart)) go(); });      // in a long line that wraps, the arrow has moved
  }

  #bringBack(by) {
    const sent = [];
    for (const { role, text } of this.#talk.history().reverse()) {
      const words = role === "user" ? text.split("\n").filter((line) => !PICTURE_LINE.test(line) && !PDF_LINE.test(line)).join("\n").trim() : "";
      if (words && !sent.includes(words)) sent.push(words);
    }
    const { at, draft } = this.#recall ?? { at: -1, draft: this.#box.value }, next = at + by;
    if (next >= sent.length) return;
    this.#recall = next < 0 ? null : { at: next, draft };
    this.#draft(next < 0 ? draft : sent[next]);
    this.#box.setSelectionRange(this.#box.value.length, this.#box.value.length);
  }

  // Escape is for the assistant while it works, and for the rest of the page (a pane that is out, the page alone) when it does not.
  async #escape(e) {
    e.stopPropagation(); e.preventDefault();
    const talk = this.#talk, hint = this.#root.querySelector(".send span"), usual = hint.dataset.usual ??= hint.textContent;
    clearTimeout(this.#hinting);
    hint.textContent = "Esc sent…";
    const stopped = await this.#stop(talk);
    if (stopped) talk.note("You pressed Esc. Stopped.");
    else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    hint.textContent = stopped ? usual : "Nothing to stop";
    this.#hinting = setTimeout(() => { hint.textContent = usual; }, HINT_MS);
  }

  #takes(files) { const images = imageFiles(files); return [...files].filter((file) => images.includes(file) || isPdf(file)); }

  async #attach(files) {
    const taken = this.#takes(files), talk = this.#talk;
    const left = [...files].filter((file) => !taken.includes(file));
    if (left.length) this.notice(`Not attached: ${left.map((file) => file.name).join(", ")}. The chat takes pictures and PDFs.`);
    for (const file of taken) {
      if (file.size > UPLOAD_MAX) { this.notice(`${file.name} is too large: 12 MB at most.`); continue; }
      try {
        const sent = { ...await uploadImage(file), ...(isPdf(file) && { pdf: file.name.replace(/[[\]\s]+/g, " ").trim() || "file.pdf" }) };
        (talk === this.#talk ? this.#images : this.#kept.get(talk).images).push(sent);      // another conversation may have taken the pane
        this.#showImages();
      } catch (e) { this.notice(e.message); }
    }
    this.#box.focus();
  }

  #showImages() {
    this.#root.querySelector(".images").replaceChildren(...this.#images.map((image) => {
      const says = image.pdf ? `Remove ${image.pdf}` : "Remove this picture";
      const remove = make("button", { type: "button", title: says, ariaLabel: says, textContent: "×" });
      remove.onclick = () => { this.#images = this.#images.filter((other) => other !== image); this.#showImages(); };
      return make("span", {}, image.pdf ? make("span", { className: "pdf", textContent: image.pdf }) : make("img", { src: image.url, alt: "" }), remove);
    }));
  }

  #quoted(text) {
    this.#quote = text;
    this.#root.querySelector(".quoted").hidden = !text;
    this.#root.querySelector(".quoted blockquote").textContent = text;
  }

  // A passage of the document to ask about: it waits above the box for the question.
  ask(passage) { this.#quoted(passage); this.focus(); }
  focus() { this.#box.focus(); }
  #showState() {
    const { state, retryAt } = this.#talk;
    this.#root.dataset.state = state;
    for (const button of this.#root.querySelectorAll("[type=submit], .said .failed button")) button.disabled = state !== "open";
    const wait = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    this.#root.querySelector(".state").textContent = state === "open" ? this.#talk.says ?? "Connected" : state === "connecting" ? "Connecting…"
      : `Disconnected. Your draft is kept. ${wait ? `Trying again in ${wait} s.` : "Trying again…"}`;
  }
}
