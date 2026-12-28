// The next writer: a second page on the same documents and server, built from ui-sdk's behaviours. This file wires the
// parts together; what each does is in its own module.
import { EditorView, markdown, syntaxHighlighting, HighlightStyle, defaultHighlightStyle, Decoration, ViewPlugin } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { codeExtensions, codeLanguage, documentName } from "../code.js?v=cf1";
import { imageExtensions } from "../images.js?v=cf1";
import { bujoExtensions } from "../bujo.js?v=cf1";
import { linkExtensions } from "../doclinks.js?v=cf1";
import { authorshipExtension } from "../authorship.js?v=cf1";
import { resizeText, setUpAppearance } from "./appearance.js?v=n2";
import { clientLog } from "./api.js?v=n2";
import { ChatPane } from "./chat.js?v=n2";
import { Conversation } from "./conversation.js?v=n1";
import { Documents } from "./documents.js?v=n2";
import { Files, titleOf } from "./files.js?v=n2";
import { SidePane } from "./side.js?v=n1";
import { TicketsPane } from "./tickets.js?v=n1";
import { Tickets } from "./tickets-data.js?v=n1";

const $ = (selector) => document.querySelector(selector);
const LAST_KEY = "vwn_last";

window.addEventListener("error", (e) => clientLog("error", `next: ${e.message} @${e.filename}:${e.lineno} ${e.error?.stack || ""}`));
window.addEventListener("unhandledrejection", (e) => clientLog("error", "next: unhandled " + (e.reason?.stack || e.reason)));

// ---- a word at the bottom of the page, with an action when there is one ----
let toastTimer = null;
function notice(text, action, run) {
  const toast = $("#toast");
  toast.replaceChildren(text);
  if (action) {
    const button = document.createElement("button");
    button.textContent = action;
    button.onclick = () => { toast.hidden = true; run(); };
    toast.append(button);
  }
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 8000);
}

// ---- the editor's own extensions ----
const ink = HighlightStyle.define(defaultHighlightStyle.specs.map((spec) =>
  spec.fontWeight === "bold" && spec.textDecoration === "underline" ? { tag: spec.tag, textDecoration: "none" }
    : spec.color ? { ...spec, color: "var(--ink-soft)" } : spec));

// Heading lines carry their level, which m12-type.css sizes them by.
const headings = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.mark(view); }
  update(u) { if (u.docChanged) this.decorations = this.mark(u.view); }
  mark({ state: { doc } }) {
    const lines = [];
    let fenced = false;
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      if (/^ {0,3}(```|~~~)/.test(line.text)) { fenced = !fenced; continue; }
      const level = !fenced && /^ {0,3}(#{1,6})[ \t]/.exec(line.text);
      if (level) lines.push(Decoration.line({ class: "cm-md-h" + level[1].length }).range(line.from));
    }
    return Decoration.set(lines);
  }
}, { decorations: (plugin) => plugin.decorations });

const countWords = (state) => { $("#words").textContent = `${(state.doc.toString().match(/\S+/g) || []).length} words`; };

function extensions(path, text, authorship) {
  const code = codeLanguage(path, text);
  $("#editor").classList.toggle("code", !!code);
  return [
    ...(code ? codeExtensions(code)
      : [...linkExtensions(path), ...bujoExtensions(path), EditorView.lineWrapping, markdown(), syntaxHighlighting(ink), headings, imageExtensions(notice)]),
    authorshipExtension(authorship),
    EditorView.updateListener.of((u) => { if (u.docChanged) countWords(u.state); }),
  ];
}

// ---- documents ----
function showTitle(path) {
  $("#title").textContent = path ? titleOf(path) : "No document open";
  $("#where").textContent = path?.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  document.title = path ? `${titleOf(path)} · Writer (next)` : "Writer (next)";
  $("#empty").hidden = !!path;
}
function showStatus(text, kind) { $("#save").textContent = text; $("#save").dataset.kind = kind; }

const documents = new Documents({
  mount: $("#editor"),
  extensions,
  onStatus: showStatus,
  onNotice: notice,
  onOpening(path) { showTitle(path); files.showCurrent(path); showStatus("opening…", "saving"); $("#editor").classList.add("opening"); },
  onOpened(path) {
    $("#editor").classList.remove("opening");
    showTitle(path); files.showCurrent(path);
    if (!path) return;
    countWords(documents.active.view.state);
    localStorage.setItem(LAST_KEY, path);
    history.replaceState(null, "", "?doc=" + encodeURIComponent(path));
    files.sync();
  },
  onFailed(path, message) { notice(`Could not open “${titleOf(path)}”: ${message}`, "Retry", () => documents.open(path)); },
  onClosed() { showTitle(null); files.showCurrent(null); showStatus("", "saved"); $("#words").textContent = ""; history.replaceState(null, "", location.pathname); },
});

// ---- asking for a name ----
const nameDialog = $("#name");
let answerName = null;
function askName({ title, value, action, where }) {
  const field = nameDialog.querySelector("input");
  nameDialog.querySelector("ui-dialog-title").textContent = title;
  nameDialog.querySelector(".hint").textContent = where ? `In ${where}` : "At the top level";
  nameDialog.querySelector("[type=submit]").textContent = action;
  field.value = value;
  nameDialog.open = true;
  requestAnimationFrame(() => { field.focus(); field.select(); });
  return new Promise((resolve) => { answerName = resolve; });
}
nameDialog.querySelector("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = nameDialog.querySelector("input").value.trim().replace(/^\/+|\/+$/g, "");
  if (!name) return;
  answerName?.(name); answerName = null;
  nameDialog.open = false;
});
nameDialog.addEventListener("openchange", (e) => { if (!e.detail.value) { answerName?.(null); answerName = null; } });

// ---- the list ----
const files = new Files({ tree: $("#tree"), menu: $("#row-menu"), documents, askName, notice, onList: fillPalette });
$("#new-doc").onclick = () => files.create("document");
$("#new-folder").onclick = () => files.create("folder");

const CONFIG = window.vesselConfig || {};
const panes = $("#panes");
const toggleList = () => (panes.api.isCollapsed(0) ? panes.api.expand(0) : panes.api.collapse(0));
$("#side-btn").onclick = toggleList;

// ---- beside the document ----
const side = new SidePane(panes, 2, $("#side"));

// ---- the chat ----
let chat = null;
function setUpChat() {
  const name = CONFIG.assistant;
  chat = new ChatPane($(".chat"), new Conversation(CONFIG.relay), { assistant: name, notice, onReply: () => side.mark("chat") });
  side.add("chat", { focus: () => chat.focus() });
  $('.top [data-part="chat"]').title = `Chat with ${name} (Ctrl J)`;
  $('#passage-menu [value="ask"]').textContent = `Ask ${name} about this`;
  $("#editor").addEventListener("contextmenu", (e) => {
    const passage = getSelection().toString().trim();
    if (!passage) return;      // nothing selected: the browser's own menu
    e.preventDefault();
    $("#passage-menu").api.open({ payload: passage, anchor: { x: e.clientX, y: e.clientY } });
  });
  $("#passage-menu").addEventListener("action", ({ detail: { value } }) => {
    const passage = $("#passage-menu").api.getPayload();
    if (value === "copy") { documents.active?.focus(); document.execCommand("copy"); return; }      // the clipboard API needs https, which the tailnet address is not
    side.show("chat");
    chat.ask(passage);
  });
}

// ---- tickets ----
let tickets = null, ticketsPane = null;
function setUpTickets() {
  tickets = new Tickets();
  tickets.addEventListener("names", fillPalette);
  ticketsPane = new TicketsPane($(".tickets"), tickets, { dialog: $("#close-anyway"), notice, shown: () => side.shows("tickets") });
  side.add("tickets", { onShow: () => ticketsPane.show(), focus: () => ticketsPane.focus() });
  tickets.refreshNames();      // for the palette
}
function showTicket(id) {
  side.show("tickets");
  if (id) ticketsPane?.open(id); else ticketsPane?.startCreate();
}

// ---- the palette ----
const COMMANDS = {
  "New document": () => files.create("document"),
  "New folder": () => files.create("folder"),
  "Show or hide the document list": toggleList,
  ...(CONFIG.relay && { "Show or hide the chat": () => side.toggle("chat") }),
  ...(CONFIG.tickets && { "Show or hide the tickets": () => side.toggle("tickets"), "New ticket": () => showTicket(null) }),
  "Larger text": () => resizeText(1),
  "Smaller text": () => resizeText(-1),
  "Save now": () => documents.active?.save(),
  "Open the current writer": () => $("#classic").click(),
};
// Open tickets first, the latest touched on top.
function ticketItems() {
  const order = (a, b) => (a.status === "closed") - (b.status === "closed") || (b.updated_at || "").localeCompare(a.updated_at || "");
  return [...(tickets?.names || [])].sort(order).map(({ id, title, status }) => ({
    value: "ticket:" + id, label: `${title}  ·  ${id}${status === "closed" ? "  ·  closed" : ""}`, keywords: [id] }));
}
function fillPalette() {
  $("#palette ui-command").items = [
    { type: "group", label: "Documents", items: files.list.documents.map(({ path }) => ({
      value: "open:" + path, label: titleOf(path) + (path.includes("/") ? "  ·  " + path.slice(0, path.lastIndexOf("/")) : ""), keywords: [path] })) },
    ...(tickets?.names.length ? [{ type: "group", label: "Tickets", items: ticketItems() }] : []),
    { type: "group", label: "Commands", items: Object.keys(COMMANDS).map((label) => ({ value: "run:" + label, label })) },
  ];
}
$("#palette ui-command").addEventListener("action", ({ detail: { value } }) => {
  $("#palette").open = false;
  const target = value.slice(value.indexOf(":") + 1);
  if (value.startsWith("open:")) documents.open(target); else if (value.startsWith("ticket:")) showTicket(target); else COMMANDS[target]();
});
$("#palette").addEventListener("openchange", (e) => {
  if (!e.detail.value) return;
  $("#palette ui-command").api.setQuery("");
  tickets?.refreshNames();      // made or renamed elsewhere since
});

document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (e.key === "s") { e.preventDefault(); documents.active?.save(); }
  if (e.key === "\\") { e.preventDefault(); toggleList(); }
  if (e.key === "j" && chat) { e.preventDefault(); side.toggle("chat"); }
});

// "Current writer" takes the open document along.
$("#classic").addEventListener("click", () => { if (documents.path) $("#classic").href = "./?doc=" + encodeURIComponent(documents.path); });

// What the modules shared with the current writer (links, code, images) call in through.
window.vesselWriter = {
  openDoc: (path) => documents.open(path),
  createFile: (path) => files.make("document", path),
  currentPath: () => documents.path,
  getContent: () => (documents.path ? documents.active.content : ""),
  notify: notice,
  documentName,
};

setUpAppearance($("#appearance"));
showTitle(null);
await Promise.all(["ui-tree", "ui-resizable", "ui-menu", "ui-tabs",
  ...(CONFIG.tickets ? ["ui-select", "ui-toggle-group", "ui-segmented-control", "ui-alert-dialog"] : [])].map((tag) => customElements.whenDefined(tag)));
// The side pane's parts are added in one go: it remembers the tab on show as soon as it settles.
if (CONFIG.relay) setUpChat();
if (CONFIG.tickets) setUpTickets();
await files.sync();
const wanted = [new URLSearchParams(location.search).get("doc"), localStorage.getItem(LAST_KEY)].find((path) => path && files.has(path));
if (wanted) documents.open(wanted);
window.vesselNext = { documents, files };      // for the browser tests
