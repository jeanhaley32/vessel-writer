// Figures: the documents whose names end in .typ. Which there are comes from the document list and their text from the
// server; also how a markdown document's embed of one is read and written. No page element here.
//
// Events: "changed" when a figure came, went or was written to; "kits" first when it was a kit (kits/name.typ), which
// changes how other figures are drawn.
import { api } from "./api.js?v=n2";
import { noteSpans } from "./notes.js?v=n2";

export const FOLDER = "figures";      // where a new one is made
export const isFigure = (path) => /\.typ$/i.test(path || "");
const isKit = (path) => /^kits\/[^/]+\.typ$/.test(path);
// A blank flowchart that takes its pieces from a kit.
export const fromKit = (kit) => `#flow(kit: ${JSON.stringify(kit)}, key: true, edges: none, (\n))\n`;
export const figureName = (path) => path.slice(path.lastIndexOf("/") + 1).replace(/\.typ$/i, "");
// What it is called in a list: with its folder, where that is not the usual one.
export const figureLabel = (path) => (path.startsWith(FOLDER + "/") ? path.slice(FOLDER.length + 1) : path).replace(/\.typ$/i, "");

// What a new one can start from, each a small working example.
export const SHAPES = {
  Flowchart: `#flow((
  ("start", "Start", "pill"),
  ("ready", "Ready?", "diamond"),
  ("work", "Do the work"),
  ("done", "Done", "pill"),
), edges: (
  ("start", "ready"), ("ready", "work", "yes"), ("work", "done"), ("ready", "start", "not yet", "dashed"),
))
`,
  Timeline: `#timeline(
  ("Monday", "Plan"),
  ("Tuesday", "Build", "the first cut"),
  ("Friday", "Ship"),
)
`,
  Sequence: `#seq(("You", "Server"), (
  ("You", "Server", "request"),
  ("Server", "You", "answer", "reply"),
))
`,
  Callout: `#callout("note")[What should not be missed.]
`,
  Empty: "// Draw here. flow, seq, callout and timeline need no import.\n",
};

// The figure an image's address names, as a path from the writer's root; null for any other picture.
export function figureTarget(src) {
  if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/|[?#])/i.test(src)) return null;
  let path = src;
  try { path = decodeURIComponent(src); } catch { /* a "%" of its own */ }
  path = path.replace(/^(?:\.?\/)+/, "");
  return isFigure(path) ? path : null;
}

// The markdown that draws a figure. A ":" would read as an address's scheme to the cleaner, which would drop it.
export function embedOf(path, caption = figureName(path)) {
  const alt = caption.replace(/\s+/g, " ").replace(/\\/g, "").replace(/[[\]]/g, "\\$&");
  const to = path.replace(/[%:<>\\]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
  return `![${alt}](${/[\s()]/.test(to) ? `<${to}>` : to})`;
}

// The ```typst blocks of a markdown text, in order: { from, to, source }. `from` is at the opening fence, after what
// quotes or lists it sits in, and `to` at the end of the closing one.
export function typstFences(text) {
  const notes = noteSpans(text).filter((s) => !s.code), found = [];
  let open = null, at = 0;
  const close = (to) => {
    if (open.typst && !notes.some((s) => s.from < open.from && open.from < s.to)) found.push({ from: open.from, to, source: open.lines.join("\n") });
    open = null;
  };
  for (const line of text.split("\n")) {
    if (open) {
      let rest = line;
      for (let i = 0; i < open.quotes; i++) rest = rest.replace(/^[ \t]*>[ \t]?/, "");
      rest = rest.replace(new RegExp(`^ {0,${open.indent}}`), "");
      const end = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rest)?.[1];
      if (end && end[0] === open.mark[0] && end.length >= open.mark.length) close(at + line.length);
      else open.lines.push(rest);
    } else {
      const m = /^((?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+))*[ \t]*)(`{3,}|~{3,})[ \t]*([^`]*)$/.exec(line);
      if (m) {
        const [, lead, mark, info] = m, quoted = lead.lastIndexOf(">"), after = quoted < 0 ? lead : lead.slice(quoted + 1).replace(/^ /, "");
        const typst = info.trim().split(/\s+/)[0] === "typst";
        open = { from: at + lead.length, mark, typst, quotes: lead.split(">").length - 1, indent: after.length, lines: [] };
      }
    }
    at += line.length + 1;
  }
  if (open) close(text.length);
  return found;
}

export class Figures extends EventTarget {
  #at = new Map();         // path → when it was last written
  #texts = new Map();      // path → { at, text: a promise, read: what it gave }
  #kits = "";              // which kits there are, and when each was written
  loaded = false;          // the document list has been read

  // The documents as the list now has them.
  list(documents) {
    const now = new Map(documents.filter((d) => isFigure(d.path)).map((d) => [d.path, d.updated_at]));
    if (this.loaded && now.size === this.#at.size && [...now].every(([path, at]) => this.#at.get(path) === at)) return;
    const kits = [...now].filter(([path]) => isKit(path)).map(([path, at]) => path + " " + at).sort().join("\n");
    const kitsChanged = this.loaded && kits !== this.#kits;
    this.#at = now;
    this.#kits = kits;
    this.loaded = true;
    if (kitsChanged) this.dispatchEvent(new Event("kits"));
    this.dispatchEvent(new Event("changed"));
  }

  // What tells one picture of it from another: when it was last written, and the kits. undefined when there is no such figure.
  at(path) {
    const written = this.#at.get(path);
    return written === undefined ? undefined : written + " " + this.#kits;
  }
  paths() { return [...this.#at.keys()].sort((a, b) => figureLabel(a).localeCompare(figureLabel(b), undefined, { numeric: true, sensitivity: "base" })); }

  source(path) {
    const at = this.#at.get(path), held = this.#texts.get(path);
    if (held && held.at === at) return held.text;
    const entry = { at };
    entry.text = api("GET", "api/doc?path=" + encodeURIComponent(path)).then((doc) => (entry.read = doc.content));
    this.#texts.set(path, entry);
    entry.text.catch(() => this.#texts.delete(path));
    return entry.text;
  }

  // The source if it is here already, for what has to be drawn without a wait; undefined if not.
  held(path) {
    const held = this.#texts.get(path);
    return held && held.at === this.#at.get(path) ? held.read : undefined;
  }

  // A new figure. The server refuses a name that is taken (409). Its path as the server has it.
  async create(path, content) {
    const made = (await api("PUT", "api/doc", { path, content, create: true })).path;
    this.#texts.delete(made);
    this.#at.set(made, 0);      // known at once; the list says when, a moment later
    this.dispatchEvent(new Event("changed"));
    return made;
  }
}
