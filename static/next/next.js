// The next writer: a second page on the same documents and server, built from ui-sdk's behaviours. This file wires the
// parts together; what each does is in its own module.
import { EditorView, markdown, syntaxHighlighting, HighlightStyle, defaultHighlightStyle, Decoration, ViewPlugin } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { codeExtensions, codeLanguage, documentName } from "../code.js?v=cf1F";
import { imageExtensions } from "../images.js?v=cf1";
import { bujoExtensions } from "../bujo.js?v=cf1";
import { linkExtensions } from "../doclinks.js?v=cf1";
import { authorshipExtension } from "../authorship.js?v=cf1";
import { ActivityLine } from "./activity-line.js?v=n2";
import { Activity } from "./activity.js?v=n1";
import { renameWidth, resizeText, setUpAppearance, widthOf, widthFor } from "./appearance.js?v=n6R";
import { AssistantStatus } from "./assistant-status.js?v=n1";
import { Assistant } from "./assistant.js?v=n1";
import { api, clientLog } from "./api.js?v=n2";
import { asker, chooser } from "./ask.js?v=n5";
import { Books } from "./book-store.js?v=n1";
import { BookBar } from "./books.js?v=cq2";
import { Arrivals } from "./arrivals.js?v=n3";
import { Talks } from "./talks.js?v=tk3";
import { ChatPane } from "./chat.js?v=cs8";
import { CommentMarks } from "./comment-marks.js?v=cq1";
import { CommentStore } from "./comment-store.js?v=n6";
import { CommentsPane, proposes } from "./comments.js?v=cq3";
import { CommentPeek } from "./comment-peek.js?v=cq3";
import { Conversation } from "./conversation.js?v=cs3";
import { Documents } from "./documents.js?v=n10";
import { download } from "./download.js?v=n1";
import { FigureActions } from "./figure-actions.js?v=n1K";
import { FigureEmbeds } from "./figure-embeds.js?v=n4J";
import { FigureGallery } from "./figure-gallery.js?v=n4J";
import { KitPalette } from "./figure-kits.js?v=n8V";
import { Figures, isFigure } from "./figure-store.js?v=n1K";
import { FigureView } from "./figure-view.js?v=n7";
import { FlowEditor } from "./flow-editor.js?v=30VGG";
import { paragraphInHand } from "./focus.js?v=n1";
import { Files, titleOf } from "./files.js?v=n12L";
import { Journal } from "./journal.js?v=n1";
import { LinkMoves } from "./link-moves.js?v=n1L";
import { ListeningSwitch } from "./listening-switch.js?v=n1";
import { Listening } from "./listening.js?v=n2";
import { noteExtensions } from "./notes.js?v=n2";
import { SideFill } from "./side-fill.js?v=n1";
import { Parts, PARTS } from "./parts.js?v=n6";
import { sizeRail } from "./rail-width.js?v=n1";
import { Reading, versionRows } from "./reading.js?v=n23";
import { Ruler } from "./ruler.js?v=n5";
import { SlidingPane } from "./slide.js?v=n6";
import { showExtension } from "./show-marks.js?v=n3";
import { answerAsPart, focusedIn, Show } from "./show.js?v=n16";
import { Splits } from "./splits.js?v=sp9";
import { Spread } from "./spread.js?v=sr2";
import { Trail } from "./trail.js?v=tr3";
import { Assistants } from "./assistants.js?v=as1";
import { DeletedDocuments } from "./deleted.js?v=de2";
import { Room } from "./room.js?v=rm6";
import { ActionNodes } from "./action-nodes.js?v=an7";
import { ActionStore } from "./action-store.js?v=an6";
import { setUpCopyCode } from "./copy-code.js?v=cc2";
import { SidePane } from "./side.js?v=n9";
import { SmallScreen } from "./small.js?v=s8";
import { DocumentState } from "./state.js?v=n1";
import { TerminalPane } from "./terminal.js?v=n1";
import { setUpTools } from "./tools.js?v=n3";
import { watchForUpdate } from "./updated.js?v=n1";
import { View } from "./view.js?v=n9";
import { Workspaces } from "./workspace-store.js?v=n2";
import { WorkspacePicker } from "./workspaces.js?v=n5";
import { TicketsPane } from "./tickets.js?v=n4";
import { Tickets } from "./tickets-data.js?v=n4";

const $ = (selector) => document.querySelector(selector);
const CONFIG = window.vesselConfig || {};
const parts = new Parts(), solo = parts.mine;      // `solo`: this window is one part alone
// A pane beside another is this page in a frame, with a document and nothing else; `outer` is the page around it (splits.js).
const outer = solo === "page" ? window.parent.vesselSplits : null;
// What Features has switched off here. The server stops answering for those parts; the page leaves them out.
const OFF = new Set(CONFIG.off || []);
const LAST_KEY = "vwn_last";
const RECENT_KEY = "vwn_recent", RECENT = 8;      // the documents opened last, newest first
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };

window.addEventListener("error", (e) => clientLog("error", `next: ${e.message} @${e.filename}:${e.lineno} ${e.error?.stack || ""}`));
window.addEventListener("unhandledrejection", (e) => clientLog("error", "next: unhandled " + (e.reason?.stack || e.reason)));

// ---- a word at the bottom of the page, with an action when there is one ----
let toastTimer = null;
function notice(text, action, run, ms = 8000) {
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
  toastTimer = setTimeout(() => { toast.hidden = true; }, ms);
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
      : [...linkExtensions(path), ...bujoExtensions(path), EditorView.lineWrapping, markdown(), syntaxHighlighting(ink), headings, imageExtensions(notice),
        ...noteExtensions(notice)]),
    authorshipExtension(authorship),
    paragraphInHand,
    marks.extension(),
    showExtension(),
    EditorView.updateListener.of((u) => { if (u.docChanged) { countWords(u.state); reading.changed(); figureView.changed(); } }),
  ];
}

// ---- documents ----
let small = null;      // the phone's and the upright tablet's layout, once the parts are there
let morning = null;      // the Morning page (morning.js), where it is switched on
let code = null;      // VS Code and its tours (code-tour.js), likewise
const stay = () => { morning?.still(); code?.still(); };      // either covers the document
let splits = null;      // the panes beside each other, in a window that has them
let show = null;         // the assistant pointing at a passage (show.js), in a window that has a document
function showTitle(path) {
  $("#title button").textContent = path ? titleOf(path) : "No document open";
  $("#title button").disabled = !path;
  $("#where").textContent = path?.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  document.title = path ? `${titleOf(path)} · Writer` : "Writer";
  $("#empty").hidden = !!path;
  $(".page-tools").hidden = !path;
  if (path) $("#download").href = "api/export?path=" + encodeURIComponent(path);
  $("#download-typst").hidden = !isFigure(path);
}
function showStatus(text, kind) {
  docState.status(text, kind);
  if (kind === "editing") { if (outer) outer.edited(window); else splits?.edited(); }
}

const documents = new Documents({
  mount: $("#editor"),
  extensions,
  onStatus: showStatus,
  onNotice: notice,
  onOpening(path) {
    spread.close({ follow: false });
    trail.opening();
    show?.opening(path);
    if (show?.taking !== path) morning?.opening(path);      // a show closes it itself, once the document is there
    code?.opening(path);
    small?.away(); showTitle(path); files.showCurrent(path); docState.opening(path); showStatus("opening…", "saving"); $("#editor").classList.add("opening");
  },
  onOpened(path, reopened) {
    $("#editor").classList.remove("opening");
    docState.opened();
    widthFor(path);
    showTitle(path); files.showCurrent(path);
    commentStore.open(path, reopened); marks.attach(documents.active?.view ?? null, reopened);
    reading.opened(!reopened);
    if (!reopened) trail.opened(path);
    show?.attach(documents.active?.view ?? null, reopened);
    bookBar.show(path);
    splits?.homeOpened();
    if (!path) return stay();
    countWords(documents.active.view.state);
    if (outer) { outer.opened(window, path); return; }
    localStorage.setItem(LAST_KEY, path);
    localStorage.setItem(RECENT_KEY, JSON.stringify([path, ...recent().filter((p) => p !== path)].slice(0, RECENT)));
    workspaces.opened(path);
    history.replaceState(null, "", "?doc=" + encodeURIComponent(path));
    files.sync();
    stay();      // it stays over a document that opened again underneath
  },
  onFailed(path, message) { docState.failed(path, message); },
  onChosen() { spread.close({ follow: false }); morning?.opening(documents.active.path); code?.opening(documents.active.path); docState.chosen(); },
  onClosed() {
    commentStore.open(null); marks.attach(null); show?.attach(null);
    reading.opened(); showTitle(null); files.showCurrent(null); showStatus("", "saved"); $("#words").textContent = "";
    bookBar.show(null);
    if (outer) { outer.gone(window); return; }
    splits?.homeOpened();
    history.replaceState(null, "", location.pathname);
    stay();
  },
});
const docState = new DocumentState({ saved: $("#save"), slow: $("#still-opening"), failed: $("#open-failed"), unsaved: $("#not-saved") },
  { documents, titleOf, wait: Number(new URLSearchParams(location.search).get("unsaved-wait")) || undefined });      // the wait: for the browser test

// ---- figures: documents of their own, embedded in others ----
// An embed still draws and a figure still opens where the part is switched off; what makes and lists them goes.
const figures = new Figures(), figureView = new FigureView($("#work"), $("#figure-view"));
sizeRail(figureView.tools, $("#figure-view"));
// a flowchart is edited on its picture as well as in its source
const flowEditor = new FlowEditor({ tools: figureView.tools, dock: () => (figureView.narrow ? figureView.says : null), says: figureView.says,
  panel: () => (!figureView.narrow && figureView.tools.clientWidth >= 220 ? figureView.tools : $("#figure-view")),      // in the strip of tools where that is wide enough
  onSource: () => figureView.showSource(true), source: () => figureView.source, apply: ({ from, to, insert }, how) => figureView.replace(from, to, insert, how),
  busy: (on) => { figureView.busy = on; } });
figureView.addEventListener("change", () => flowEditor.changed());
figureView.addEventListener("drawn", ({ detail: { source, figure } }) => flowEditor.drawn(figure.querySelector(".typst-figure-view"), source));
const embeds = new FigureEmbeds(figures, { onOpen: (path) => documents.open(path) });
const figureActions = OFF.has("figures") ? null : new FigureActions(figures, { documents, notice, held: () => !!reading.version,
  ask: (what) => ask(what), choose: (what) => choose(what), send: solo === "figures" ? (path) => parts.insert(path) : null,
  async onMade(path) { await files.sync(); workspaces.created(path, false)?.catch(() => {}); } });
if (!figureActions) for (const el of document.querySelectorAll(".needs-figures")) el.remove();
const kits = figureActions && new KitPalette({ view: figureView, dialog: $("#piece"), notice, open(path) { figureView.wantSource(path); documents.open(path); }, saved: () => files.sync() });
if (kits) {
  kits.onKit = (kit) => { flowEditor.kit = kit; };
  kits.onPlace = (kind, x, y) => !!flowEditor.addAt(x, y, kits.nodeFor(kind));
  kits.onPick = (kind) => !!flowEditor.add(kits.nodeFor(kind));
}
// what was drawn from a kit is drawn again when the kit changes
figures.addEventListener("kits", () => {
  window.vesselTypst?.forget((source) => /\bkit\s*:/.test(source));
  figureView.redraw();
  kits?.refresh();
});
// a figure as one file that compiles without the writer (backend/extensions/typst_standalone.py)
$("#download-typst").onclick = async () => {
  const path = documents.path;
  await documents.active?.save();
  download("standalone=1&path=" + encodeURIComponent(path), notice);
};
// the panel a link between documents opens (doclinks.js) is a document on show too
new MutationObserver((changes, watch) => {
  const body = changes.flatMap((c) => [...c.addedNodes]).find((node) => node.id === "doc-peek")?.querySelector(".doc-peek-body");
  if (!body) return;
  watch.disconnect();      // it is built once
  embeds.draw(body);
  new MutationObserver(() => embeds.draw(body)).observe(body, { childList: true });
}).observe(document.body, { childList: true });

// A figure's picture is what Preview would show, so there is no Preview of one; its source is what is shown or not.
function layFigure() {
  const figure = !reading.version && isFigure(documents.active?.path);
  $("#editor").hidden = figure ? !figureView.sourceShown : reading.covering;
  $("#preview-toggle").hidden = isFigure(documents.active?.path);
  $("#source-toggle").hidden = !figure;
  $("#source-toggle").pressed = figureView.sourceShown;
}
figureView.addEventListener("layout", layFigure);
$("#source-toggle").addEventListener("pressedchange", (e) => queueMicrotask(() => { if ((e.detail.value === true) !== figureView.sourceShown) figureView.showSource(e.detail.value === true); }));

// ---- reading: the rendered view and earlier versions ----
const reading = new Reading({ article: $("#preview"), bar: $("#version-bar"), documents, notice, embeds, figures: figureActions, action: () => actionNodes.pick(), onChange() {
  const figure = !reading.version && isFigure(documents.active?.path);
  figureView.show(figure ? documents.active : null);
  $("#work").hidden = reading.covering && !figure;
  layFigure();
  $("#preview-toggle").pressed = reading.preview;
  $("#notes-toggle").hidden = !reading.notable;
  $("#notes-toggle").pressed = reading.notes;
  comments.rendered();
  show?.rendered();
} });
$("#preview-toggle").addEventListener("pressedchange", (e) => queueMicrotask(() => reading.setPreview(e.detail.value === true)));
$("#notes-toggle").addEventListener("pressedchange", (e) => queueMicrotask(() => reading.setNotes(e.detail.value === true)));
$("#versions").addEventListener("openchange", async (e) => {
  if (!e.detail.value) return;
  const list = $("#versions .versions");
  list.replaceChildren("Reading…");
  try {
    list.replaceChildren(...versionRows(await reading.versions(), reading.version, (version) => {
      $("#versions").open = false;
      if (version) reading.show(version); else reading.back();
    }));
  } catch (err) { list.replaceChildren("The versions could not be read."); }
});

// ---- asking for a name ----
const ask = asker($("#name")), choose = chooser($("#move"));
async function askName({ title, value, action, where }) {
  const asked = await ask({ title, action, hint: where ? `In ${where}` : "At the top level", fields: [{ label: "Name", value }] });
  return asked && asked[0].replace(/^\/+|\/+$/g, "");
}

// ---- the list ----
const workspaces = new Workspaces();
const picker = new WorkspacePicker(workspaces, { bar: $(".ws-bar"), menu: $("#ws-menu"), links: $(".ws-links"), empty: $(".ws-empty"), choose: $("#ws-choose"),
  confirm: $("#ws-delete"), addMenu: $("#ws-add") }, { ask, notice, tickets: !!CONFIG.tickets && !(CONFIG.off || []).includes("tickets"),
  code: !!CONFIG.vscode && !(CONFIG.off || []).includes("code") });
const books = new Books();
const bookBar = new BookBar(books, $(".book-bar"), { documents, ask, notice, onAdded: () => files.sync(), read: (folder, path) => { morning?.leave(); code?.leave(); small?.away(); spread.open(folder, path); } });
// A book read two pages at a time, over the document it was opened from.
const spread = new Spread(books, $("main"), { documents, embeds, notice, onLeave: () => reading.setPreview(true) });
const linkMoves = new LinkMoves($("#link-moves"), { notice });
const files = new Files({ tree: $("#tree"), menu: $("#row-menu"), documents, askName, choose, notice, workspaces, onMoved: (move) => linkMoves.moved(move),
  entry: (row) => picker.entryFor(row), open: (path) => (splits ?? documents).open(path), leave: async (match) => !splits || splits.stored(match),
  more: (row) => [...(splits?.roomy && row.kind === "doc" ? [{ label: "Open beside", run: () => splits.beside(row.path) }] : []), ...bookBar.entries(row)], onList(list) { fillPalette(); figures.list(list.documents); books.load().catch(() => {}); } });
new Journal($("#today"), { documents, notice, here: solo !== "documents", async onOpen(path) { await files.sync(); files.reveal(path); } });
// Coming into a workspace opens the document it was last on, or its folder where VS Code is on show.
let inWorkspace = workspaces.chosen;
workspaces.addEventListener("changed", () => {
  if (workspaces.chosen === inWorkspace || outer) return;
  inWorkspace = workspaces.chosen;
  if (code?.shown) return;
  const path = workspaces.opening();
  if (path && path !== documents.path) documents.open(path);
});
$("#new-doc").onclick = () => files.create("document");
$("#new-folder").onclick = () => files.create("folder");

const panes = $("#panes");
const slide = new SlidingPane({ content: $(".docs"), home: $("#docs-pane"), drawer: $("#drawer"), edge: $("#list-edge"), panes, place: 0, name: "slide", kept: "vw_docs_auto" });
const slideRight = new SlidingPane({ content: $("#side"), home: $("#side-pane"), drawer: $("#drawer-right"), edge: $("#side-edge"), panes, place: 2, side: "right",
  name: "slide-right", kept: "vwn_side_auto" });
const view = new View({ menu: $("#view"), features: $("#features"), keys: $("#keys") }, { panes, notice, settle: () => documents.active?.settle(), slide, slideRight, files });
const toggleList = () => view.toggle("list");
$("#side-btn").onclick = toggleList;
$("#save-now").onclick = () => documents.active?.save();
$("#leave-full").onclick = () => view.set("full", false);
$("#title button").onclick = () => { if (documents.path) files.rename("f:" + documents.path); };
$("#download").onclick = (e) => { e.preventDefault(); download(e.currentTarget.getAttribute("href").split("?")[1], notice); };
const hasChat = !!CONFIG.relay && !OFF.has("chat"), hasTerminal = !!CONFIG.relay && !OFF.has("activity"), hasTickets = !!CONFIG.tickets && !OFF.has("tickets");
if (!hasChat) for (const el of document.querySelectorAll(".needs-relay:not([value='window:terminal'])")) el.remove();
if (!hasTerminal) $('[value="window:terminal"]')?.remove();

// ---- beside the document ----
const side = new SidePane(panes, 2, $("#side"), (name) => parts.open(name));
// A part of the side pane: beside the document, or alone in a window of its own (`solo`).
let sideFill = null;
if (!solo) {
  sideFill = new SideFill({ button: $("#side-fill"), behind: [$("#docs-pane"), $("#stage")], side, keepPlace: (change) => (chat ? chat.keepPlace(change) : change()) });
  const own = $("#side-window");
  own.onclick = () => parts.open(side.showing);
  side.addEventListener("settled", () => {      // comments stay with their document
    const name = side.showing, can = !!name && Object.hasOwn(PARTS, name);
    own.hidden = !can;
    if (can) { own.title = `${PARTS[name][0]} in a window of its own`; own.setAttribute("aria-label", own.title); }
  });
  $("#side").addEventListener("click", (e) => { if (e.target.closest(".comments .threads .quote")) sideFill.set(false); });      // to its words in the text
  parts.addEventListener("out", () => sideFill.set(false));
}
const beside = (name, hooks = {}) => {
  if (!solo) side.add(name, hooks);
  else if (solo === name) { hooks.onShow?.(); requestAnimationFrame(() => hooks.focus?.()); }
};

// ---- comments ----
const commentStore = new CommentStore(outer?.events);

// ---- action nodes: blocks in a document that run something (docs/actions.md) ----
const actionStore = new ActionStore(commentStore), actionNodes = new ActionNodes(actionStore, { documents, notice, choose: (what) => choose(what) });
const actionItem = $("#add-menu .needs-actions"), actionPlace = document.createComment("");
actionItem.replaceWith(actionPlace);      // back once the server says there are actions
actionNodes.settle = () => reading.freshen();
actionNodes.onOffered = () => {
  actionPlace.replaceWith(actionItem);
  reading.actions = actionNodes;
  reading.changed();
  COMMANDS["Add an action"] = async () => { const block = await actionNodes.pick(); if (block && !window.vesselWriter.insertBlock(block)) notice("Open a markdown document to put it into."); };
};
actionStore.load();
const marks = new CommentMarks(commentStore, { onOpen: (id) => comments.open(id), onChange: () => comments.draw() });
// Each pane has its comments in the side of the page around it, which shows those of the pane in use: `outer.commentsFor` gives
// a frame its own copy of the section, made here before anything is in it.
const unusedComments = $(".comments").cloneNode(true);
const commentsBy = new Map([[null, { root: $(".comments"), count: 0, pane: null }]]);      // by the frame's window, null for this page
const comments = new CommentsPane(outer ? outer.commentsFor(window) : $(".comments"), {
  store: commentStore, marks, reading, documents, preview: $("#preview"), assistant: CONFIG.assistant || "Assistant", notice,
  onShow: () => { if (outer) outer.showComments(window); else side.show("comments"); },
  onReach() { if (isFigure(documents.active?.path)) figureView.showSource(true); },
  onCount(count) {
    if (outer) outer.countComments(window, count); else countComments(null, count);
  },
});
commentsBy.get(null).pane = comments;
function commentsNow() { return commentsBy.get(splits?.pane?.window ?? null) ?? commentsBy.get(null); }
function countComments(win, count) {
  if (win && commentsBy.has(win)) commentsBy.get(win).count = count;
  else if (!win) commentsBy.get(null).count = count;
  drawComments();
  files.countComments();
}
function drawComments() {
  const now = commentsNow(), badge = $('.top [data-part="comments"] .count');
  for (const each of commentsBy.values()) each.root.hidden = each !== now;
  badge.textContent = now.count; badge.hidden = !now.count;
}
const arrivals = new Arrivals($("#arrival"));
commentStore.addEventListener("news", ({ detail }) => { if (outer) outer.commentNews(window, detail); else if (!solo) commentNews(null, detail); });
function commentNews(win, detail) {
  const seen = side.shows("comments") && commentsNow() === commentsBy.get(win);
  if (!seen) side.mark("comments");
  if (detail && !seen) {
    const said = detail.proposal === undefined ? { text: detail.text, quote: detail.quote } : { text: proposes(detail, 60) };
    arrivals.tell({ from: "comments", who: detail.as ?? (CONFIG.assistant || "Assistant"), ...said, open: () => commentsBy.get(win)?.pane.open(detail.id) });
  }
}
new CommentPeek([$("#editor"), $("#preview")], { store: commentStore, assistant: CONFIG.assistant || "Assistant" });

// ---- the way back ----
const trail = new Trail($("#go-back"), { documents, reading, titleOf, has: (path) => files.has(path), blocked: () => morning?.shown || code?.shown || spread.shown });
commentStore.addEventListener("stream", ({ detail }) => { if (detail.type === "moved") { trail.moved(detail.old, detail.path); renameWidth(detail.old, detail.path); } });

// Where in the open document the owner is: the lines on the screen, and what is selected or where the caret is.
const PANES_PAGE = Math.random().toString(36).slice(2), SELECTED_MOST = 600;
function place() {
  const session = documents.active;
  if (!session) return null;
  const { view } = session, { doc, selection } = view.state, line = (pos) => doc.lineAt(pos).number;
  if (reading.preview) {
    const box = $("#preview").getBoundingClientRect(), seen = [...$("#preview").querySelectorAll(":scope > [data-from]")].filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
    const picked = getSelection(), text = $("#preview").contains(picked.anchorNode) ? picked.toString().trim().slice(0, SELECTED_MOST) : "";
    return { view: "preview", ...(seen.length && { lines: [Number(seen[0].dataset.from), Number(seen.at(-1).dataset.to)] }), ...(text && { selected: text }) };
  }
  const box = view.scrollDOM.getBoundingClientRect(), at = (y) => line(view.lineBlockAtHeight(y - view.documentTop).from), { from, to } = selection.main;
  return { view: "editor", lines: [at(box.top), at(box.bottom)], caret: line(selection.main.head), ...(from !== to && { selected: doc.sliceString(from, to).slice(0, SELECTED_MOST), selected_lines: [line(from), line(to)] }) };
}

// ---- panes beside each other ----
if (!solo) {
  // Each pane holds a stream of its document open, and over plain HTTP a browser has six connections for all of a site.
  const [entry] = performance.getEntriesByType("navigation"), many = !!entry && entry.nextHopProtocol !== "http/1.1";
  splits = new Splits({ stage: $("#stage"), main: $("main"), list: $("#tree"), notice, titleOf, most: many ? 6 : 2, events: commentStore,
    home: { path: () => documents.path ?? documents.opening, open: (path, how) => documents.open(path, how), back: (path, how) => trail.back(path, how), covered: () => (morning?.shown ? "Morning" : code?.shown ? "Code" : null),
      cover: (name) => { if (name === "Code") { if (!code?.shown) code?.show(); } else if (!morning?.shown) morning?.show(); },
      uncover: () => $(morning?.shown ? "#morning-btn" : "#code-btn").click() },
    onActive(path) { files.showCurrent((morning?.shown || code?.shown) && !splits.pane ? null : path); drawComments(); },
    outer: { ask: askInChat, countComments, commentNews,
      commentsFor(win) {
        const root = unusedComments.cloneNode(true);
        root.hidden = true;
        $(".comments").after(root);
        commentsBy.set(win, { root, count: 0, pane: null });
        win.addEventListener("pagehide", () => { root.remove(); commentsBy.delete(win); drawComments(); });
        return root;
      },
      commentsReady(win, pane) { commentsBy.get(win).pane = pane; },
      showComments(win) { splits.use(win); drawComments(); side.show("comments"); }, key(key) { if (key === "k") $("#palette").open = true; else if (key === "j" && chat) side.toggle("chat"); else if (key === "\\") toggleList(); else if (key === "f") view.toggle("focus"); } } });
  window.vesselSplits = Object.assign(splits, splits.outer);
}

// ---- the chat ----
let chat = null, drawChatNames = null;
function setUpChat() {
  const name = CONFIG.assistant;
  const conversation = new Conversation(CONFIG.relay), connection = $("#connection");
  // The connection to the assistant, in the bottom bar: said plainly when it is down, with a way to try now.
  const showConnection = () => {
    const { state } = conversation;
    connection.hidden = false;
    connection.dataset.state = state;
    connection.lastElementChild.textContent = state === "open" ? `${name} connected` : state === "offline" ? "Disconnected. Retry" : "Connecting…";
    connection.title = state === "offline" ? "Try to reconnect now" : `Connection to ${name}`;
  };
  conversation.addEventListener("state", showConnection);
  connection.onclick = () => { if (conversation.state === "offline") conversation.connect(); };
  showConnection();
  const saveFigure = figureActions && (async (source) => {
    const path = await figureActions.save(source);
    return path && (() => figureActions.insert(path));
  });
  const stop = async (talk) => {      // only the first assistant has a terminal to stop it in
    if (talk !== conversation) return false;
    const { stopped } = await api("POST", "api/assistant/stop").catch(() => ({ stopped: false }));
    return stopped;
  };
  chat = new ChatPane($(".chat"), conversation, { assistant: name, notice, saveFigure, stop });
  chat.say = (text, quote) => conversation.send(text, { quote });      // from another part of the page: always to the first assistant

  // ---- who is talked with ----
  const talks = new Talks(commentStore, () => splits?.path || documents.path || null), names = $(".chat-with"), onShow = () => solo ? !document.hidden : side.shows("chat");
  let firstUnseen = false;
  const drawNames = () => {
    const now = talks.chosen;
    if (now && onShow() && !document.hidden) now.see();
    names.hidden = !talks.all.length;
    names.replaceChildren(...[null, ...talks.all].map((talk) => {
      const button = Object.assign(document.createElement("button"), { type: "button", textContent: talk?.name ?? name, onclick: () => { talkWith(talk); chat.focus(); } });
      button.setAttribute("aria-pressed", String(talk === now));
      button.append(Object.assign(document.createElement("i"), { className: "unread", hidden: talk ? !talk.unseen || talk === now : !firstUnseen }));
      return button;
    }));
    const who = now?.name ?? name;
    if (!solo) $('.top [data-part="chat"]').title = `Chat with ${who} (Ctrl J)`;
    $('#passage-menu [value="ask"]').textContent = `Ask ${who} about this`;
    small?.talkingWith(who);
  };
  function talkWith(talk) {
    if (!talk) firstUnseen = false;
    chat.use(talk ?? conversation, talk?.name ?? name);
    talks.choose(talk);
  }
  const answered = (talk, text) => {
    if (solo) return;
    if (!talk && talks.chosen) firstUnseen = true;
    side.mark("chat");
    if ((side.shows("chat") && talk === talks.chosen) || parts.isOut("chat") || /^\s*✓ handled:/.test(text)) return;
    arrivals.tell({ from: "chat", who: talk?.name ?? name, text, open: () => { talkWith(talk); side.show("chat"); } });
  };
  conversation.addEventListener("message", ({ detail: { message } }) => { if (message.role !== "user" && message.role !== "note") { answered(null, message.text); drawNames(); } });
  talks.addEventListener("news", ({ detail: { talk, message } }) => answered(talk, message.text));
  talks.addEventListener("changed", () => { chat.use(talks.chosen ?? conversation, talks.chosen?.name ?? name); drawNames(); });
  document.addEventListener("visibilitychange", drawNames);
  drawChatNames = drawNames;
  beside("chat", { onShow: () => { arrivals.seen("chat"); drawNames(); }, focus: () => chat.focus() });
  parts.addEventListener("out", (e) => { if (e.detail.part === "chat") conversation.pause(); });
  parts.addEventListener("back", (e) => { if (e.detail.part === "chat") { chat.back(); conversation.connect(); } });
  drawNames();
  parts.addEventListener("ask", (e) => chat.ask(e.detail.passage));
}

// What can be added from the rendered view (preview-notes.js): the pick goes back to whoever opened the menu.
$("#add-menu").addEventListener("action", ({ detail: { value } }) => $("#add-menu").onPicked?.(value));

// ---- what a selected passage offers ----
// Puts words above the chat's box, for a question about them. False where there is no chat.
function askInChat(passage) {
  if (outer) return outer.ask(passage);
  if (!chat) return false;
  if (parts.isOut("chat")) parts.ask(passage);      // its window takes it, and comes forward where the browser lets it
  else { side.show("chat"); chat.ask(passage); }
  return true;
}
function setUpPassageMenu() {
  const menu = $("#passage-menu");
  if (!hasChat) menu.querySelector('[value="ask"]').remove();
  for (const place of [$("#editor"), $("#preview")]) place.addEventListener("contextmenu", (e) => {
    const selected = getSelection().toString(), passage = selected.trim();
    if (!passage) return;      // nothing selected: the browser's own menu
    e.preventDefault();
    const comment = comments.selected();
    menu.querySelector('[value="comment"]').hidden = !comment;
    menu.api.open({ payload: { passage, selected, comment, rendered: place.id === "preview" }, anchor: { x: e.clientX, y: e.clientY } });
  });
  menu.addEventListener("action", ({ detail: { value } }) => {
    const { passage, selected, comment, rendered } = menu.api.getPayload();
    if (value === "comment") comments.compose(comment);
    else if (value === "ask") askInChat(passage);
    else {      // the clipboard API needs https, which the tailnet address is not
      if (rendered) document.addEventListener("copy", (e) => { e.clipboardData.setData("text/plain", selected); e.preventDefault(); }, { once: true });
      else documents.active?.focus();
      document.execCommand("copy");
    }
  });
}

// ---- the bottom bar: what the assistant is doing and runs on, and whether it sees your edits ----
function setUpStatus() {
  const assistant = CONFIG.assistant, activity = new Activity(), listening = new Listening(activity);
  new ActivityLine($(".status .activity"), activity, listening, { assistant });
  new AssistantStatus($("#assistant"), new Assistant(), { assistant });
  new ListeningSwitch($(".status .listening"), listening, { assistant });
}

// ---- tickets ----
let tickets = null, ticketsPane = null;
function setUpTickets() {
  tickets = new Tickets();
  tickets.addEventListener("names", fillPalette);
  tickets.addEventListener("names", () => {      // how many are open, on the button
    const open = tickets.names.filter((t) => t.status !== "closed").length, count = $('.top [data-part="tickets"] .count');
    count.textContent = open; count.hidden = !open;
    count.title = `${open} open ${open === 1 ? "ticket" : "tickets"}`;
  });
  ticketsPane = new TicketsPane($(".tickets"), tickets, { dialog: $("#close-anyway"), notice, shown: () => solo === "tickets" || side.shows("tickets") });
  beside("tickets", { onShow: () => ticketsPane.show(), focus: () => ticketsPane.focus() });
  const follow = () => tickets.follow(workspaces.current);
  workspaces.addEventListener("changed", follow);
  follow();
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
  "Fold the list into the side": () => view.toggle("slide"),
  "Fold the right side away": () => view.toggle("slide-right"),
  "Only the page": () => view.toggle("full"),
  "Focus on the paragraph": () => view.toggle("focus"),
  "Whole screen": () => view.wholeScreen(),
  "Keyboard shortcuts": () => { $("#keys").open = true; },
  "Tools and Lessons": () => $("#tools-btn").click(),
  "Download everything": () => download("all=1", notice),
  ...(hasChat && { "Show or hide the chat": () => side.toggle("chat"), "Chat in a window of its own": () => parts.open("chat") }),
  "The right side fills the page": () => sideFill?.toggle(),
  "Show or hide the comments": () => side.toggle("comments"),
  ...(hasTerminal && { "Show or hide the terminal": () => side.toggle("terminal") }),
  ...(hasTickets && { "Show or hide the tickets": () => side.toggle("tickets"), "New ticket": () => showTicket(null) }),
  ...(!OFF.has("figures") && { "Show or hide the figures": () => side.toggle("figures"), "New figure": () => figureActions.create() }),
  "Larger text": () => resizeText(1),
  "Smaller text": () => resizeText(-1),
  "Save now": () => documents.active?.save(),
  "Put this document in a second pane": () => { if (documents.path) splits?.beside(documents.path); },
  "Close this tab": () => splits?.close(),
  "Preview or write": () => reading.setPreview(!reading.preview),
  "Open the current writer": () => $("#classic").click(),
};
// Open tickets first, the latest touched on top.
function ticketItems() {
  const order = (a, b) => (a.status === "closed") - (b.status === "closed") || (b.updated_at || "").localeCompare(a.updated_at || "");
  return [...(tickets?.names || [])].sort(order).map(({ id, title, status }) => ({
    value: "ticket:" + id, label: `${title}  ·  ${id}${status === "closed" ? "  ·  closed" : ""}`, keywords: [id] }));
}
// The documents opened lately come first. A first heading that says more than the name is shown, so it is found too.
function documentItems() {
  const last = recent(), rank = ({ path }) => last.indexOf(path) + 1 || RECENT + 1;
  return [...files.list.documents].sort((a, b) => rank(a) - rank(b)).map(({ path, heading }) => {
    const name = titleOf(path), title = heading?.toLowerCase() === name.toLowerCase() ? "" : heading;
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    return { value: "open:" + path, label: [name, title, folder].filter(Boolean).join("  ·  "), keywords: [path] };
  });
}
function fillPalette() {
  $("#palette ui-command").items = [
    { type: "group", label: "Documents", items: documentItems() },
    ...(tickets?.names.length ? [{ type: "group", label: "Tickets", items: ticketItems() }] : []),
    { type: "group", label: "Commands", items: Object.keys(COMMANDS).filter((label) => !(slide.held && label.startsWith("Fold")))
      .map((label) => ({ value: "run:" + label, label })) },
  ];
}
$("#palette ui-command").addEventListener("action", ({ detail: { value } }) => {
  $("#palette").open = false;
  const target = value.slice(value.indexOf(":") + 1);
  if (value.startsWith("open:")) sideFill?.set(false);      // also where it goes to another pane
  if (value.startsWith("open:")) (splits ?? documents).open(target); else if (value.startsWith("ticket:")) showTicket(target); else COMMANDS[target]();
});
$("#palette").addEventListener("openchange", (e) => {
  if (!e.detail.value) return;
  fillPalette();      // what was opened since goes to the top
  const command = $("#palette ui-command");
  command.api.setQuery("");
  command.api.setValue(command.items[0].items[0]?.value ?? null);      // and Enter takes the top one, not the last time's
  tickets?.refreshNames();      // made or renamed elsewhere since
});

// In a pane's frame, the keys for what is around it go to the page that has it.
if (outer) window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !(e.shiftKey ? ["f"] : ["k", "j", "\\"]).includes(e.key.toLowerCase())) return;
  e.preventDefault(); e.stopImmediatePropagation();
  outer.key(e.key.toLowerCase());
}, true);
document.addEventListener("keydown", (e) => {
  const covered = morning?.shown || code?.shown || spread.shown;      // the document is under the Morning page, VS Code or an open book: nothing is done to it unseen
  // Escape leaves an earlier version, when nothing nearer wants the key: an open menu or dialog, a pane that is out, the page alone.
  if (e.key === "Escape" && reading.version && !covered && !document.querySelector('[data-slot$="-content"][data-open]')
    && !["full", "slide-out", "slide-right-out"].some((c) => document.body.classList.contains(c))) { e.preventDefault(); reading.back(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") { e.preventDefault(); if (covered) return; if (isFigure(documents.active?.path)) figureView.showSource(!figureView.sourceShown); else reading.setPreview(!reading.preview); }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); view.toggle("focus"); }
  if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === "KeyF") { e.preventDefault(); view.toggle("full"); }
  if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === "KeyN") { e.preventDefault(); files.create("document"); }
  if (e.code === "KeyM" && e.altKey && (e.ctrlKey || e.metaKey)) {
    const selected = !covered && comments.selected();
    if (selected) { e.preventDefault(); comments.compose(selected); }
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (e.key === "s") { e.preventDefault(); documents.active?.save(); }
  if (e.key === "\\") { e.preventDefault(); toggleList(); }
  if (e.key === "j" && chat) { e.preventDefault(); side.toggle("chat"); }
});

// The page before this one: at "./" while this one is tried beside it, at "classic" once this is the page. It takes the open
// document along.
const earlier = CONFIG.classic || "./";
if (CONFIG.classic) Object.assign($("#classic"), { textContent: "Earlier writer", href: earlier });
$("#classic").addEventListener("click", () => { if (documents.path) $("#classic").href = `${earlier}?doc=` + encodeURIComponent(documents.path); });

// What the modules shared with the current writer (links, code, images) call in through.
window.vesselWriter = {
  openDoc: (path) => documents.open(path),
  createFile: (path) => files.make("document", path),
  currentPath: () => documents.path,
  getContent: () => (documents.path ? documents.active.content : ""),
  // A block put where the caret is (over the selection), on a line of its own; it travels and is stored like typing. False
  // where there is nowhere to put it: nothing open, or an earlier version on show.
  insertBlock(text) {
    const session = documents.active;
    if (!session || reading.version || morning?.shown || code?.shown || spread.shown || session.view.dom.inert) return false;
    const { state } = session.view, { from, to } = state.selection.main;
    const insert = (from > state.doc.lineAt(from).from ? "\n" : "") + text.replace(/\n*$/, "\n");
    session.view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
    return true;
  },
  notify: notice,
  documentName,
};

setUpCopyCode(notice);
const ruler = new Ruler($("main"), { editor: $("#editor"), preview: $("#preview") });
// the width that is chosen is the one of the document in the pane used last
setUpAppearance($("#appearance"), { byHand: () => (splits?.pane?.flash ?? (() => ruler.flash()))(), chat: hasChat, pane: () => splits?.pane?.width });
showTitle(null);
await Promise.all(["ui-tree", "ui-resizable", "ui-menu", "ui-tabs", "ui-popover", "ui-switch",
  ...(hasTickets ? ["ui-select", "ui-toggle-group", "ui-segmented-control", "ui-alert-dialog"] : [])].map((tag) => customElements.whenDefined(tag)));
if (solo) {      // one part alone: it has the window, and nothing else is set up
  document.body.classList.add("part");
  document.body.classList.toggle("pane", !!outer);
  $("#solo").append($({ page: "#stage", documents: ".docs", chat: ".chat", room: ".room", tickets: ".tickets", figures: ".figures", terminal: ".terminal" }[solo]));
  if (!outer) {
    const bar = $(".solo-bar");
    bar.hidden = false; bar.querySelector("b").textContent = PARTS[solo][0]; bar.querySelector("button").onclick = () => parts.putBack();
  }
  if (!outer) documents.open = (path) => parts.openDocument(path);      // a document chosen here opens in the writer's own window
}
if (hasChat && (!solo || solo === "chat")) setUpChat();
if (CONFIG.relay && !solo) setUpStatus();      // each of its parts hides itself where the server does not answer for it
beside("comments", { onShow: () => arrivals.seen("comments"), focus: () => commentsNow().pane.focus() });
$('.top [data-part="comments"]').title = "Comments (to write one, select text and press Ctrl Alt M)";
setUpPassageMenu();
if (hasTickets && (!solo || solo === "tickets")) setUpTickets();
if (hasTerminal && (!solo || solo === "terminal")) {      // where there is an assistant, there is its terminal
  const terminal = new TerminalPane($(".terminal"), { assistant: CONFIG.assistant });
  beside("terminal", { onShow: () => terminal.show(), onHide: () => terminal.hide(), focus: () => terminal.focus() });
  $('.top [data-part="terminal"]').title = `${CONFIG.assistant}'s live terminal, to step in when it needs it`;
}
if (!solo || solo === "room") setUpRoom();
if (figureActions && (!solo || solo === "figures")) {
  const gallery = new FigureGallery($(".figures"), figures, figureActions, { onOpen: (path) => { small?.away(); documents.open(path); } });
  beside("figures", { focus: () => gallery.focus() });
  parts.addEventListener("insert", (e) => figureActions.insert(e.detail.path));
}
side.finish();
if (!solo) watchForUpdate($("#updated"), { build: CONFIG.build, stream: commentStore, documents, notice });
// Another pane's Show, where the document has a tab there, or is not open and that pane was used last; without a path, all of them.
function elsewhere(path) {
  const frames = splits?.frames;
  if (!frames?.size) return null;
  if (!path) return [...frames.values()].map((page) => page.show());
  const panes = splits.told(), has = (pane) => pane.tabs.some((t) => t.tab === path), open = panes.filter(has);
  const pane = open.find((p) => p.in_use) ?? open.find((p) => p.tabs.some((t) => t.tab === path && t.on_show)) ?? open[0] ?? panes.find((p) => p.in_use);
  return pane && pane.pane !== "main" ? frames.get(pane.pane)?.show() ?? null : null;
}
// The panes and tabs, told to the assistant when it asks, and changed for it while the owner is in the chat (panes.py).
if (!solo) commentStore.addEventListener("stream", async ({ detail: { type, id, closely, ...asked } }) => {
  if (type !== "panes_ask" && type !== "panes_do") return;
  const say = (said) => api("POST", "api/panes/answer", { id, page: PANES_PAGE, ...said }).catch(() => {});
  if (type === "panes_do") {
    const held = !document.hasFocus() ? "away" : focusedIn();
    if (!held) sideFill?.set(false);      // the panes are what it is about
    const why = held ?? await splits.act(asked);
    say(why ? { done: false, reason: why } : { done: true, panes: splits.told() });
    return;
  }
  const { frames } = splits, places = (pane) => (sideFill?.on ? null : pane === "main" ? (morning?.shown || code?.shown || spread.shown ? null : place()) : frames.get(pane)?.place());
  say({ in_use: document.hasFocus() && !document.hidden, side: side.open ? side.showing : null,
    workspace: workspaces.current?.name ?? null, reading: spread.shown || undefined,
    panes: splits.told().map((pane) => ({ ...pane, ...(closely && { here: places(pane.pane) ?? undefined }) })) });
});
if (solo && !outer) answerAsPart(commentStore);
if (outer) show = new Show({ hosted: true, stream: commentStore, documents, reading, preview: $("#preview"), button: $("#show-back"), notice, morning: () => null, small: () => null,
  figure: (path) => { if (isFigure(path)) figureView.wantSource(path); }, toChat() {} });
else if (!solo) show = new Show({ elsewhere, stream: commentStore, documents, reading, preview: $("#preview"), button: $("#show-back"), notice, morning: () => morning,
  small: () => small, figure: (path) => { if (isFigure(path)) figureView.wantSource(path); }, toChat: () => { if (hasChat && side.shows("chat")) chat?.focus(); } });
if (show) show.ready.then((there) => {
  if (there) view.add("follow", { label: `Follow ${CONFIG.assistant || "Assistant"}`, is: () => show.follows, set: (on) => show.setFollow(on) });
});
if (!solo) {
  const beside = $("#side-pane") ? slideRight : null;
  if (beside) side.foldWith(beside); else for (const el of document.querySelectorAll(".needs-side")) el.remove();
  small = new SmallScreen({ list: slide, beside, side, panes, comments, assistant: CONFIG.assistant, notice, onChange: fillPalette, onAway: () => sideFill?.set(false) });
  drawChatNames?.();      // the phone's bar says who it is with
  if (beside) view.add("side-fills", { label: "The right side fills the page", is: () => sideFill.on, set: (on) => sideFill.set(on) });
  slide.start();
  beside?.start();
}
if (!hasTickets) for (const el of document.querySelectorAll(".needs-tickets")) el.remove();
view.onWindow = (name) => parts.open(name);
// The assistants' room: there from the start where the server has one and there is somebody for it, else when somebody comes.
function setUpRoom() {
  const badge = $('.top [data-part="room"] .count');
  const room = new Room($(".room"), { stream: commentStore, assistant: CONFIG.assistant || "Assistant", titleOf, shown: () => (solo ? !document.hidden : added && side.shows("room")),
    open: (place) => (solo ? parts.openPlace(place) : show?.go(place)),
    onNews(message) {
      if (solo) return;
      badge.textContent = room.unseen; badge.hidden = !room.unseen;
      if (!room.unseen) $('.top [data-part="room"] .unread').hidden = true;      // seen on another device
      if (message || room.wanted) add();
      if (!message) return;
      if (side.shows("room") || parts.isOut("room")) return;
      side.mark("room");
      arrivals.tell({ from: "room", who: message.as ?? (CONFIG.assistant || "Assistant"), text: message.text, open: () => side.show("room") });
    } });
  if (solo) { room.load().then(() => room.show()); return; }
  let added = false;
  const add = () => { if (!added) { added = true; $('[value="window:room"]').hidden = false; side.add("room", { onShow: () => { arrivals.seen("room"); room.show(); }, focus: () => room.focus() }); COMMANDS["Show or hide the room"] = () => side.toggle("room"); fillPalette(); } };
  room.load();
}
const deleted = new DeletedDocuments($("#deleted"), { open: (path) => documents.open(path), changed: () => files.sync() });
view.onDeleted = COMMANDS["Deleted documents"] = () => deleted.show();
// The list of assistants, where the server has it: not for a guest or a student.
if (!solo) fetch("api/personas").then((r) => {
  if (!r.ok) return;
  const assistants = new Assistants($("#assistants"), { stream: commentStore });
  $('#view [value="assistants"]').hidden = false;
  view.onAssistants = () => assistants.open();
  COMMANDS.Assistants = view.onAssistants;
}).catch(() => {});
if (!solo) setUpTools($("#tools-btn"), $("#tools"));
// A part that is in a window of its own is left out here, and comes back when that window closes.
const setOut = (part, out) => {
  if (part !== "documents") side.setOut(part, out);
  else if (!slide.on) view.set("list", !out);
};
parts.addEventListener("out", (e) => setOut(e.detail.part, true));
parts.addEventListener("back", (e) => setOut(e.detail.part, false));
parts.addEventListener("open", (e) => { documents.open(e.detail.path); window.focus(); });
parts.addEventListener("place", (e) => { show?.go(e.detail); window.focus(); });
parts.addEventListener("morning", () => { morning?.show(); window.focus(); });
// The Morning page. Nothing of it is loaded while it is switched off.
if (!OFF.has("morning") && (!solo || solo === "documents")) {
  try {
    const { setUpMorning } = await import("./morning.js?v=n31");
    morning = await setUpMorning({ bar: $(".ws-bar"), main: solo ? null : $("main"), stream: commentStore, keys: $("#keys dl"), documents, files, notice,
      arrivals, assistant: CONFIG.assistant || "Assistant", ask, choose, tell: async (text, quote) => !!await chat?.say(text, quote), elsewhere: () => parts.openMorning(), onShow: () => { spread.close({ follow: false }); small?.away(); code?.leave(); },
      onClose() { show?.left(); showTitle(documents.path); files.showCurrent(documents.path); } });
    if (!solo) Object.assign(COMMANDS, { Morning: () => morning.show(), "Hide or show private": () => morning.togglePrivate() });
  } catch (e) { clientLog("error", `next: the Morning page did not load: ${e.message}`); }
}
// VS Code and the tours of a change, where this installation has a VS Code and the part is on. Not in a window of one part.
if (CONFIG.vscode && !OFF.has("code") && !solo) {
  try {
    const { setUpCode } = await import("./code-tour.js?v=ct9");
    code = await setUpCode({ bar: $(".ws-bar"), main: $("main"), url: CONFIG.vscode, stream: commentStore, documents, files, notice, workspaces, setRoot: () => picker.setRoot(), ask: askInChat,
      onShow() { spread.close({ follow: false }); small?.away(); morning?.leave(); },
      onClose() { show?.left(); showTitle(documents.path); files.showCurrent(documents.path); } });
    code.offered((there) => { if (there) COMMANDS.Code = () => code.show(); else delete COMMANDS.Code; });
  } catch (e) { clientLog("error", `next: the Code view did not load: ${e.message}`); }
}
await Promise.all([files.sync(), Promise.race([workspaces.refresh(), new Promise((ok) => setTimeout(ok, 4000))])]);
const address = new URLSearchParams(location.search);      // as it was asked for: opening a document rewrites it
const wanted = [address.get("doc"), workspaces.opening(), localStorage.getItem(LAST_KEY)].find((path) => path && files.has(path));
if (wanted && !solo) documents.open(wanted);
if (address.has("morning") && !solo) morning?.show(address.get("morning"), { push: false });
if (address.has("code")) code?.show({ push: false });
splits?.start((path) => files.has(path));
if (outer) {
  const page = { window, open: (path, how) => documents.open(path, how), back: (path, how) => trail.back(path, how), settle: async () => (documents.active ? documents.active.settle() : true),
    flash: () => ruler.flash(), width: widthOf, show: () => show, place };
  outer.commentsReady(window, comments);
  documents.open(outer.here(window, page) ?? address.get("doc"), { quietly: true });      // it may have been the assistant's doing, while the owner types elsewhere
}
window.vesselNext = { documents, files, parts, figureView, kits };      // for the browser tests
