// A part of the writer in a window of its own, to give it its own screen: the document list, the chat, the tickets, the
// figures or the terminal. The window is this same page with ?part=<name>; it shows that part alone and opens no document. While
// it is open the writer's own window leaves the part out, and closing it puts the part back. The windows find each other
// over a BroadcastChannel, so everything stays in this browser.
//
// Events, in the writer's own window: "out" { part }, "back" { part }, "open" { path } when a document was chosen in
// the list's window, "morning" when the Morning page was asked for there, and "insert" { path } when a figure was to go
// into the open document.
export const PARTS = { documents: ["Document list", 340, 900], chat: ["Chat", 520, 900], room: ["Room", 520, 900], tickets: ["Tickets", 520, 900], figures: ["Figures", 520, 900], terminal: ["Terminal", 960, 700] };
const MISSED_AFTER_MS = 4000, PING_MS = 2000;

export class Parts extends EventTarget {
  #channel = "BroadcastChannel" in window ? new BroadcastChannel("vessel-writer-next:" + location.pathname) : null;
  #seen = new Map();      // part → when its window last said it was there
  #taken = null;
  mine = null;            // the part this window is, in a part's window

  constructor() {
    super();
    const asked = new URLSearchParams(location.search).get("part");
    if (asked === "page" && window.parent !== window) { this.mine = "page"; this.#channel = null; return; }      // a pane beside another (splits.js), no window
    if (Object.hasOwn(PARTS, asked || "")) this.mine = asked;
    if (!this.#channel) return;
    this.#channel.onmessage = ({ data }) => (this.mine ? this.#asPart(data) : this.#asWriter(data));
    if (this.mine) {
      document.title = `${PARTS[this.mine][0]} · Writer`;
      this.#say({ kind: "here", part: this.mine });
      addEventListener("pagehide", () => this.#say({ kind: "gone", part: this.mine }));
      addEventListener("pageshow", (e) => { if (e.persisted) this.#say({ kind: "here", part: this.mine }); });
    } else {
      this.#say({ kind: "ping" });
      setInterval(() => {      // a window that vanished without a word is missed
        this.#say({ kind: "ping" });
        for (const [part, at] of this.#seen) if (Date.now() - at > MISSED_AFTER_MS) this.#back(part);
      }, PING_MS);
    }
  }

  #say(message) { this.#channel?.postMessage(message); }
  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  #asPart(data) {
    if (data.kind === "ping") this.#say({ kind: "here", part: this.mine });
    else if (data.kind === "close" && data.part === this.mine) window.close();
    else if (data.kind === "taken") this.#taken?.();
    else if (data.kind === "ask" && this.mine === "chat") { this.#tell("ask", { passage: data.passage }); window.focus(); }
  }

  #asWriter(data) {
    if (data.kind === "here") {
      const fresh = !this.#seen.has(data.part);
      this.#seen.set(data.part, Date.now());
      if (fresh) this.#tell("out", { part: data.part });
    } else if (data.kind === "gone") this.#back(data.part);
    else if (data.kind === "open") { this.#say({ kind: "taken" }); this.#tell("open", { path: data.path }); }
    else if (data.kind === "morning") { this.#say({ kind: "taken" }); this.#tell("morning", {}); }
    else if (data.kind === "place") { this.#say({ kind: "taken" }); this.#tell("place", data.place); }
    else if (data.kind === "insert") this.#tell("insert", { path: data.path });
  }

  #back(part) { if (this.#seen.delete(part)) this.#tell("back", { part }); }

  isOut(part) { return this.#seen.has(part); }

  // Opens the part's window, or brings it to the front.
  open(part) {
    const [, width, height] = PARTS[part];
    window.open(`${location.pathname}?part=${part}`, "vwn-" + part, `popup,width=${width},height=${height}`);
  }

  // In a part's window: back into the writer's. One that was not opened by it cannot close itself, and becomes the writer.
  putBack() { window.close(); setTimeout(() => { location.href = location.pathname; }, 400); }

  // In the figures' window: the figure goes into the document in the writer's own.
  insert(path) { this.#say({ kind: "insert", path }); }

  // A passage to ask about goes to the chat's own window.
  ask(passage) { this.#say({ kind: "ask", passage }); }

  // In the list's window: the document opens in the writer's own window, and where there is none, in a new one.
  openDocument(path) { this.#ask({ kind: "open", path }, "?doc=" + encodeURIComponent(path)); }

  // In the Room's window: a place in a document, { path, quote }.
  openPlace(place) { this.#ask({ kind: "place", place }, "?doc=" + encodeURIComponent(place.path)); }

  // The same for the Morning page.
  openMorning() { this.#ask({ kind: "morning" }, "?morning"); }

  #ask(message, address) {
    const alone = setTimeout(() => { this.#taken = null; window.open(location.pathname + address, "vwn-main"); }, 700);
    this.#taken = () => { clearTimeout(alone); this.#taken = null; };
    this.#say(message);
  }
}
