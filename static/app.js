// vessel-writer — distraction-free editor + inline file management (no dialogs).
import {
  Y, EditorView, EditorState, keymap, defaultKeymap, history as cmHistory, historyKeymap,
  indentWithTab, markdown, syntaxHighlighting, defaultHighlightStyle, HighlightStyle, Decoration, ViewPlugin, yCollab,
  Awareness, encodeAwarenessUpdate, applyAwarenessUpdate,
} from "./vendor/editor/vessel-editor.bundle.mjs?v=ed2";
import { storedTheme } from "./theme.js?v=th2";
import { commentExtensions, commentsAttach, commentsDetach } from "./comments.js?v=cq1";
import { imageExtensions } from "./images.js?v=cf1";
import { bujoExtensions, drawMarks } from "./bujo.js?v=cf1";
import { drawLinks, linkExtensions } from "./doclinks.js?v=cf1";
import { codeBlock, codeExtensions, codeLanguage, documentName } from "./code.js?v=cf1F";
import { authorshipExtension } from "./authorship.js?v=cf1";
import { latestWins, wasAborted } from "./latest.js?v=slow1";
import { updateOutbox } from "./youtbox.js?v=yob6";

const $ = (s) => document.querySelector(s);

// The Wren page shows the markdown source in the page's typeface: heading lines carry their level for the stylesheet
// (m12-type.css), and the markup takes the muted ink instead of the default highlight's bold underline and fixed colours.
const wren = document.body.classList.contains("wren");
const wrenHighlight = wren && HighlightStyle.define(defaultHighlightStyle.specs.map((spec) =>
  spec.fontWeight === "bold" && spec.textDecoration === "underline" ? { tag: spec.tag, textDecoration: "none" }
    : spec.color ? { ...spec, color: "var(--ink-soft)" } : spec));
const classicHighlight = !wren && HighlightStyle.define(defaultHighlightStyle.specs.map((spec) =>
  spec.color ? { ...spec, color: "var(--ink-soft)" } : spec));   // the default palette is fixed colours tuned for white
function headingLines(view) {
  const lines = [];
  let fenced = false;
  for (let n = 1; n <= view.state.doc.lines; n++) {
    const line = view.state.doc.line(n);
    if (/^ {0,3}(```|~~~)/.test(line.text)) { fenced = !fenced; continue; }
    const level = !fenced && /^ {0,3}(#{1,6})[ \t]/.exec(line.text);
    if (level) lines.push(Decoration.line({ class: "cm-md-h" + level[1].length }).range(line.from));
  }
  return Decoration.set(lines);
}
const wrenHeadings = wren && ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = headingLines(view); }
  update(u) { if (u.docChanged) this.decorations = headingLines(u.view); }
}, { decorations: (plugin) => plugin.decorations });
const editor = $("#editor"), pathInput = $("#path"), statusEl = $("#status"), treeEl = $("#tree"), toastEl = $("#toast");

let current = null;          // open document path
let lastSaved = "";          // the text this tab last had in common with the server: what it opened, or last saved
let saveTimer = null;
let dirty = false;
let localEdits = 0;          // how many times this tab's own writing changed the open document; a collaborator's edits are not counted
let selectedFolder = "";     // where "new" actions land; "" = root
let pending = null;          // inline edit: {mode:'newfolder'|'newfile'|'rename', parent, oldPath, isDir}
let dragPath = null;
let previewing = null;       // {hash, at} while viewing (read-only) an earlier version
let currentHash = null;      // hash of the open doc's current version (to detect external changes)
let ydoc = null, ytext = null;  // the open doc's CRDT (bound to CodeMirror via yCollab)
let ySession = null;         // id of the server's live session this tab joined
let yWriter = null;          // the session's own Yjs client id: text it created is the assistant's
let structure = null;        // the last /api/structure, as drawn in the tree
let structureTag = null;     // its ETag: sent back so an unchanged list costs a 304, not the whole list
const workspaces = window.vesselWorkspaces;      // static/wren/m15-workspaces.js, where the page has it
let viewMode = false;        // reading view (rendered markdown) instead of the editor
const viewBtn = $("#view-btn"), preview = $("#preview");
const expanded = new Set(JSON.parse(localStorage.getItem("vw_expanded") || "[]"));

// --- relayC layout mode ---
// One owner for this state: app.js holds it and persists it, panel.js only
// applies it. Two writers to one key is how the chat pane's saved geometry
// would get clobbered. The writer is always in one of two modes, and a single
// toggle shows which and switches to the other. Anything else stored (an old
// "", junk) reads as writer.
const MODE_KEY = "vw_mode";
// Board mode is Write mode with the board beside the document: the chat
// renders exactly as in Write mode, and the toggle leads back to Write.
const MODES = { writer: "chat", chat: "writer", board: "writer" };   // each mode -> the one its toggle leads to
const MODE_LABEL = { writer: "Write", chat: "Chat", board: "Board" };
let mode = MODES[localStorage.getItem(MODE_KEY)] ? localStorage.getItem(MODE_KEY) : "writer";

function applyMode() {
  for (const b of document.querySelectorAll(".mode-toggle")) {
    b.textContent = MODE_LABEL[mode];
    b.dataset.mode = mode;
    b.title = `${MODE_LABEL[mode]} mode. Click for ${MODE_LABEL[MODES[mode]]} mode`;
  }
  document.body.classList.toggle("mode-board", mode === "board");
  window.vesselChat?.setMode(mode === "board" ? "writer" : mode);
  window.vesselBoard?.setOpen(mode === "board");
}

if (window.vesselConfig?.off?.includes("board")) { delete MODES.board; if (mode === "board") mode = "writer"; }      // switched off for this writer (backend/extensions/features.py)

function setMode(next) {
  if (!MODES[next]) return;
  mode = next;
  localStorage.setItem(MODE_KEY, mode);
  applyMode();
}
const toggleMode = () => setMode(MODES[mode]);

document.addEventListener("click", (e) => {
  if (e.target.closest(".mode-toggle")) toggleMode();
  else if (e.target.closest("#board-btn")) setMode(mode === "board" ? "writer" : "board");
});

// panel.js mounts on DOMContentLoaded too, so defer the first apply until
// window.vesselChat exists rather than racing it.
window.addEventListener("load", applyMode);

// --- client logging: ship errors + key editor events to the server log so the
// writer is troubleshootable without the browser console ---
function clog(level, msg) {
  try {
    fetch("api/clientlog", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level, msg: String(msg).slice(0, 1500) }) }).catch(() => {});
  } catch (_) {}
}
window.addEventListener("error", (e) => clog("error", `${e.message} @${e.filename}:${e.lineno}:${e.colno} ${(e.error && e.error.stack) || ""}`));
window.addEventListener("unhandledrejection", (e) => clog("error", "unhandledrejection: " + ((e.reason && e.reason.stack) || e.reason)));
clog("info", "app loaded");

let statusFade = null;
const setStatus = (t) => {
  statusEl.textContent = t;
  statusEl.classList.add("busy");
  clearTimeout(statusFade);
  if (!/…$/.test(t)) statusFade = setTimeout(() => statusEl.classList.remove("busy"), 1800);
};
const persistExpanded = () => localStorage.setItem("vw_expanded", JSON.stringify([...expanded]));
const escapeHtml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const parentOf = (p) => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1);

async function api(method, url, body, signal) {
  const opt = { method, headers: {}, signal };
  if (body) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  if (!r.ok) { const e = new Error((await r.text()) || r.status); e.status = r.status; throw e; }
  return r.status === 200 ? r.json() : null;
}

// --- toast (used for undoable delete) ---
let toastTimer = null;
function toast(msg, actionLabel, actionFn, ms = 6000) {
  toastEl.innerHTML = "";
  toastEl.append(document.createTextNode(msg));
  if (actionLabel) {
    const b = document.createElement("button");
    b.textContent = actionLabel;
    b.onclick = () => { clearTimeout(toastTimer); toastEl.hidden = true; actionFn(); };
    toastEl.append(b);
  }
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.hidden = true, ms);
}

// --- tree model ---
function buildTree(folders, docs) {
  const root = { name: "", path: "", dir: true, children: new Map() };
  const ensure = (parts) => {
    let node = root, acc = "";
    for (const part of parts) {
      acc = acc ? acc + "/" + part : part;
      if (!node.children.has(part))
        node.children.set(part, { name: part, path: acc, dir: true, children: new Map() });
      node = node.children.get(part);
    }
    return node;
  };
  for (const f of folders) ensure(f.split("/"));
  for (const d of docs) {
    const parts = d.path.split("/"), name = parts.pop();
    (parts.length ? ensure(parts) : root).children.set(name, { name, path: d.path, dir: false, doc: d });
  }
  return root;
}
const sortedChildren = (node) => [...node.children.values()].sort((a, b) =>
  (a.dir === b.dir) ? a.name.localeCompare(b.name) : (a.dir ? -1 : 1));

function inputRow(depth, initial, onCommit) {
  const row = document.createElement("div");
  row.className = "node editing";
  row.style.paddingLeft = (0.6 + depth * 0.9) + "rem";
  const inp = document.createElement("input");
  inp.className = "inline-edit"; inp.value = initial; inp.spellcheck = false;
  const done = (commit) => { pending = null; if (commit && inp.value.trim()) onCommit(inp.value.trim()); else render(); };
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); done(true); }
                           else if (e.key === "Escape") { e.preventDefault(); done(false); } };
  inp.onblur = () => done(true);
  row.appendChild(inp);
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  return row;
}

function renderNode(node, container, depth) {
  // inline "new item" input as first child of its target parent
  if (pending && (pending.mode === "newfolder" || pending.mode === "newfile") && pending.parent === node.path) {
    const isFolder = pending.mode === "newfolder";
    container.appendChild(inputRow(depth, "", (name) => {
      const path = (node.path ? node.path + "/" : "") + (isFolder ? name : documentName(name));
      isFolder ? createFolder(path) : createFile(path);
    }));
  }
  for (const child of sortedChildren(node)) {
    if (pending && pending.mode === "rename" && pending.oldPath === child.path) {
      container.appendChild(inputRow(depth, child.name, (name) => {
        // a document keeps its .md, as a new one gets it, so a name typed without it still renames the document
        if (!child.dir && child.name.endsWith(".md")) name = documentName(name);
        const np = (parentOf(child.path) ? parentOf(child.path) + "/" : "") + name;
        if (np !== child.path) move(child.path, np); else render();
      }));
      if (child.dir && expanded.has(child.path)) renderNode(child, container, depth + 1);
      continue;
    }
    const row = document.createElement("div");
    row.className = "node " + (child.dir ? "folder" : "file");
    row.style.paddingLeft = (0.6 + depth * 0.9) + "rem";
    row.dataset.path = child.path;
    const caret = child.dir ? (expanded.has(child.path) ? "▾" : "▸") : "";
    row.innerHTML = `<span class="caret">${caret}</span><span class="label">${escapeHtml(child.name)}</span>`;
    if (child.dir) {
      row.onclick = (e) => { e.stopPropagation(); selectedFolder = child.path;
        expanded.has(child.path) ? expanded.delete(child.path) : expanded.add(child.path);
        persistExpanded(); render(); };
      row.ondragover = (e) => { e.preventDefault(); row.classList.add("drop"); };
      row.ondragleave = () => row.classList.remove("drop");
      row.ondrop = (e) => { e.preventDefault(); row.classList.remove("drop"); onDrop(child.path); };
    } else {
      if (child.path === (navPath ?? current)) row.classList.add("active");
      row.onclick = (e) => { e.stopPropagation(); openDoc(child.path); };
      row.draggable = true;
      row.ondragstart = () => dragPath = child.path;
    }
    if (child.missing) {                     // a workspace's folder that is not in the list: nothing to open, only to take out
      row.classList.add("missing"); row.onclick = (e) => e.stopPropagation(); row.ondragover = row.ondrop = null;
      row.querySelector(".caret").textContent = "";
      row.append(el("span", "missing-note", "missing"));
    } else row.appendChild(rowActions(child));
    container.appendChild(row);
    if (child.dir && expanded.has(child.path)) renderNode(child, container, depth + 1);
  }
}

function rowActions(child) {
  const box = document.createElement("span");
  box.className = "row-actions";
  if (child.dir) {
    const nf = document.createElement("button");
    nf.textContent = "+"; nf.title = "New file here";
    nf.onclick = (e) => { e.stopPropagation(); selectedFolder = child.path; expanded.add(child.path); newDoc(); };
    box.append(nf);
  }
  const rename = document.createElement("button");
  rename.textContent = "✎"; rename.title = "Rename";
  rename.onclick = (e) => { e.stopPropagation(); pending = { mode: "rename", oldPath: child.path }; render(); };
  const save = document.createElement("button");
  save.textContent = "⤓"; save.title = child.dir ? "Download folder (.zip)" : "Download";
  save.onclick = (e) => { e.stopPropagation(); download((child.dir ? "folder=" : "path=") + encodeURIComponent(child.path)); };
  const del = document.createElement("button");
  del.textContent = "×"; del.title = "Delete";
  del.onclick = (e) => { e.stopPropagation(); doDelete(child); };
  box.append(rename, save, del);
  return box;
}

// A temporary link with `download` hands the file to the browser without reading it into the page, and an error
// answer is a failed download, not a page that replaces the editor. The relative URL keeps the page's base path.
function download(query) {
  const a = document.createElement("a");
  a.href = "api/export?" + query; a.download = ""; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
}

function onDrop(folderPath) {
  if (!dragPath) return;
  const dest = (folderPath ? folderPath + "/" : "") + nameOf(dragPath);
  if (dest !== dragPath) move(dragPath, dest);
  dragPath = null;
}

function drawTree(structure) {
  const all = buildTree(structure.folders || [], structure.documents || []);
  const root = workspaces?.roots(all) ?? all;      // a workspace shows only what is in it
  if (root !== all && root.children.size === 1) expanded.add([...root.children.keys()][0]);      // and opens the only folder it has
  treeEl.innerHTML = "";
  renderNode(root, treeEl, 0);
}

// The file list, fetched with the tag of the one we have. Null when the server says it is unchanged.
async function fetchStructure() {
  const r = await fetch("api/structure", { headers: structureTag ? { "If-None-Match": structureTag } : {} });
  if (r.status === 304) return null;
  if (!r.ok) throw new Error("api/structure " + r.status);
  const tag = r.headers.get("ETag"), list = await r.json();
  return { tag, list };
}

// Bring the tree up to date. It is redrawn only when the list changed, and every new list is also checked for a
// new version of the open document.
let structureSeq = 0, structureApplied = 0;
async function syncStructure() {
  const mine = ++structureSeq;
  const fresh = await fetchStructure();
  if (!fresh || mine < structureApplied) return;   // unchanged, or an answer that was overtaken by a later one
  structureApplied = mine;
  structureTag = fresh.tag; structure = fresh.list;
  drawTree(structure);
  checkOpenDocument(structure);
}

// Redraw at once from the list we have (a folder that opens or an inline row that appears must not wait on the
// network), then bring the list up to date, which redraws again only if it changed.
function render() {
  if (structure) drawTree(structure);
  return syncStructure();
}

// --- ops ---
async function createFolder(path) { await api("POST", "api/mkdir", { path }); workspaces?.created(path, true); expanded.add(path); persistExpanded(); render(); }
async function createFile(path) {
  try { await api("PUT", "api/doc", { path, content: "", create: true }); }      // never over one made since this list was read
  catch (e) { toast(e.status === 409 ? "There is already a document with that name." : `Not created: ${e.message}`); render(); return; }
  workspaces?.created(path, false);
  render(); openDoc(path);
}
const newHere = () => { selectedFolder ||= workspaces?.home() || ""; };      // in a workspace, New means in it
function newFolder() { newHere(); pending = { mode: "newfolder", parent: selectedFolder }; if (selectedFolder) expanded.add(selectedFolder); render(); }
function newDoc() { newHere(); pending = { mode: "newfile", parent: selectedFolder }; if (selectedFolder) expanded.add(selectedFolder); render(); }

async function move(oldPath, newPath) {
  try {
    await api("POST", "api/move", { old: oldPath, new: newPath });
    if (current === oldPath) { current = newPath; pathInput.value = newPath; }
    setStatus("moved"); render();
  } catch (e) { setStatus("move failed"); console.error(e); }
}

async function doDelete(child) {
  try { await deleteNode(child); } catch (e) { setStatus("delete failed"); console.error(e); }
  render();
}

async function deleteNode(child) {
  if (child.dir) {
    const res = await api("POST", "api/rmdir", { path: child.path, recursive: true });
    const docs = (res && res.deleted_docs) || [], lost = (res && res.workspace_items) || [];
    if (lost.length) await workspaces?.changed();
    toast(`Deleted folder “${child.name}”`, "Undo", async () => {
      await api("POST", "api/mkdir", { path: child.path });
      for (const d of docs) await api("POST", "api/undelete", { path: d });  // restore its files too
      for (const { id, add, at } of lost) await api("POST", "api/workspaces/" + id, { add, at });      // and its place in the workspaces
      if (lost.length) await workspaces?.changed();
      render();
    });
  } else {
    await api("POST", "api/delete", { path: child.path });
    if (current === child.path) closeDeleted();
    toast(`Deleted “${child.name}”`, "Undo", async () => { await api("POST", "api/undelete", { path: child.path }); render(); });
  }
}

function closeDeleted() { current = null; teardownEditor(); editor.innerHTML = ""; pathInput.value = ""; lastSaved = ""; }

// --- opening a document ---
// A tap is answered before anything is asked of the network: the row lights, the header names the document and the
// pane shows a skeleton. The load then runs in the background, and the latest tap wins (latest.js).
//
// The document being left stays alive, hidden behind the skeleton, until the new one has arrived and the old one is
// safely on the server. Nothing is torn down early, so a switch that fails (no network, a refused save) puts the old
// document back exactly as it was, unsaved text and all, and retries its save; no copy of the text exists anywhere
// else that could be lost.
const navigation = latestWins();
let navPath = null;          // the row to light: the document being opened (or one that failed to open), else the open one
let navBusy = false;         // an open is in flight; the page's document state still belongs to the one being left
let heldPath = null;         // the path the document being left is saved under (the path field already names the next one)
let leavingSave = null;      // the save of the document being left, shared by taps that follow each other
let resaveNeeded = false;    // the stored text may be behind the tab's, whatever the last save said: a save or a rejoin must write it again
let sendNote = "";           // what the status says while live updates are held back
let slowTimer = null;
let previewSeq = 0;          // a version for the history view that was asked for before the page moved on is dropped
const SLOW_LOAD_MS = 10000;
const docOpeningHandlers = [];
const docOpenedHandlers = [];

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function markActive(path) {
  for (const row of treeEl.querySelectorAll(".node.file")) {
    const on = row.dataset.path === path;
    row.classList.toggle("active", on);
    if (on) row.setAttribute("aria-current", "page"); else row.removeAttribute("aria-current");
  }
}

// The skeleton goes where the document will appear: the editor, or the reading view when that is showing.
const loadingPane = () => (viewMode ? preview : editor);

function clearLoading() {
  for (const skeleton of document.querySelectorAll(".doc-loading")) skeleton.remove();
  editor.classList.remove("doc-opening");
}

// While a document waits to be left, nothing can be typed, pasted or dropped into it, or focus it by script.
function setHeld(held) {
  if (!view) return;
  view.dom.inert = held;
  if (held && view.dom.contains(document.activeElement)) document.activeElement.blur();
}

function showLoading(path) {
  clearLoading();
  setHeld(true);
  const skeleton = el("div", "doc-loading");
  skeleton.setAttribute("aria-busy", "true");
  skeleton.setAttribute("aria-label", "Opening " + nameOf(path));
  for (let i = 0; i < 7; i++) skeleton.append(el("div", "doc-loading-bar"));
  skeleton.append(el("p", "doc-loading-note"));
  if (viewMode) preview.replaceChildren(skeleton);
  else { editor.classList.add("doc-opening"); editor.append(skeleton); }   // the editor is hidden by CSS, not removed
}

function showLoadingNote(path, text) {
  const note = loadingPane().querySelector(".doc-loading-note");
  if (!note) return;
  const retry = el("button", null, "Retry");
  retry.type = "button";
  retry.onclick = () => openDoc(path);
  note.replaceChildren(text + " ", retry);
}

// A single write of a document, as save() makes it. A live session that has moved on (the server restarted, say) refuses
// it with a 409; as when save() meets that (rejoinSession), the text then goes in as an external write the server
// merges, here without reopening a document that is being left. A session already known to be over takes that write
// at once: asking it for a save would only be refused.
async function writeDoc(path, content, session, over = false) {
  if (over) return api("PUT", "api/doc", externalWrite(path, content));
  if (!session) return api("PUT", "api/doc", { path, content });
  try { return await api("PUT", "api/doc", { path, content, collab: true, session }); }
  catch (e) {
    if (String(e.message).includes("live session")) return api("PUT", "api/doc", externalWrite(path, content));
    throw e;
  }
}

// The text of a tab whose session ended, as a write. The new session may hold what others wrote since the tab last
// synced, so the write names that text as its base, and the server then makes only this tab's changes from it.
// The write is named, and keeps its name until it is known to have been made, so that a write sent again because its
// answer was lost is recognised by the server and not merged a second time.
let writeId = null;
const externalWrite = (path, content) => ({ path, content, external: true, base: path === current ? lastSaved : undefined,
  write_id: writeId ??= Math.random().toString(36).slice(2) + Date.now().toString(36) });

// Whether the document being left is on the server: true when there was nothing to write or the write went through.
// The text stays in its editor until this is true, so false means the switch must not go ahead.
//
// Live updates that have not got through are never written as text while their session is live: the server would merge
// that text with the same typing sent again, or take the tab's copy as the truth over a collaborator's. So a document
// with updates held back is left only once they have been delivered, and the session's own text, which then has them,
// is what gets saved. If they are not delivered soon, the switch does not happen; the outbox keeps trying, and the text
// stays in its editor. When the session is over (its outbox is paused), the updates are never sent, and the tab's text
// goes in as a write to whatever session there is now, as a rejoin does.
const LEAVE_WAIT_MS = 5000;

function saveBeforeLeaving() {
  clearTimeout(saveTimer);
  if (!view || (!dirty && !yOutbox?.pending())) return Promise.resolve(true);
  if (leavingSave) return leavingSave;
  leavingSave = leaveWithSave().finally(() => { leavingSave = null; });
  return leavingSave;
}

async function leaveWithSave() {
  const live = !!ySession && heldPath === yPath;
  if (live && yOutbox?.pending() && !yOutbox.isPaused()) {
    setStatus(yOutbox.waiting() ? sendNote : "waiting for the connection…");
    yOutbox.retryNow();
    resaveNeeded = true;   // the stored text may be behind the session's, whatever the last save said
    if (!await yOutbox.drained(LEAVE_WAIT_MS) && !yOutbox.isPaused()) {   // paused: the session ended meanwhile, and the held updates are the tab's text now
      clog("warn", `live updates of ${heldPath} are not delivered yet, so it stays open`);
      return false;
    }
  }
  const over = live && !!yOutbox?.isPaused();
  const path = heldPath, content = getContent(), session = live ? ySession : null, edits = localEdits;
  if (!path || (content === lastSaved && path === current && !resaveNeeded)) { dirty = false; return true; }
  if (content.trim() === "" && lastSaved && lastSaved.trim() !== "") {
    clog("warn", "BLOCKED empty-overwrite save of " + path + " (lastSaved had " + lastSaved.length + " chars)");
    dirty = false;
    return true;
  }
  try {
    const res = await writeDoc(path, content, session, over);
    writeId = null;
    current = res.path; lastSaved = content; currentHash = res.hash; resaveNeeded = false;
    if (localEdits === edits) dirty = false;   // clean unless this tab typed since the snapshot; a collaborator's text is the server's already
    return true;
  } catch (e) {
    clog("warn", `save of ${path} before leaving failed: ${e.message}`);
    return false;
  }
}

// The switch did not happen: the document that was open is put back, unsaved text and all, and its save is retried.
function restoreHeld(why) {
  clearTimeout(slowTimer);
  navBusy = false; navPath = null;
  clearLoading();
  setHeld(false);
  pathInput.value = heldPath;
  markActive(current ?? heldPath);
  heldPath = null;
  if (viewMode) renderPreview();
  try { view.requestMeasure(); } catch (_) {}
  for (const fn of docOpeningHandlers) {
    try { fn(pathInput.value); } catch (e) { console.error("onDocOpening listener failed", e); }
  }
  toast(why);
  if (dirty) { setStatus(yOutbox?.waiting() ? sendNote : "save failed"); retrySaveSoon(); } else setStatus("could not open");
}

async function openDoc(path) {
  if (typeof path !== "string" || !path) return;
  if (window.vesselParts?.mine) { markActive(path); window.vesselParts.openDocument(path); return; }   // the list in its own window (m23-parts.js)
  const ticket = navigation.begin();
  clearTimeout(slowTimer);
  previewSeq++;
  if (previewing) exitPreview(true);   // leave preview before switching files
  closePreviewThread();
  if (!navBusy) heldPath = view ? pathInput.value.trim() : null;
  navPath = path; navBusy = true;
  pathInput.value = path;
  markActive(path);
  showLoading(path);
  setStatus("Opening " + nameOf(path) + "…");
  for (const fn of docOpeningHandlers) {
    try { fn(path); } catch (e) { console.error("onDocOpening listener failed", e); }
  }
  slowTimer = setTimeout(() => showLoadingNote(path, "Still loading on a slow connection."), SLOW_LOAD_MS);
  try {
    // Both go out together, so the switch waits for the slower of the two and not for the sum. The same document again
    // is read back only once it is written.
    const saving = saveBeforeLeaving();
    if (path === heldPath) await saving;
    const [doc, firstSave] = await Promise.all([api("GET", "api/doc?collab=1&path=" + encodeURIComponent(path), null, ticket.signal), saving]);
    if (!ticket.isLatest()) return;
    let saved = firstSave;
    for (let again = 0; saved && dirty && again < 3; again++) saved = await saveBeforeLeaving();   // text that arrived since the snapshot is saved before the editor goes
    if (!ticket.isLatest()) return;
    if (!saved || dirty) { restoreHeld(`“${nameOf(heldPath)}” could not be saved, so it stays open. Retrying.`); return; }
    clearTimeout(slowTimer);
    saveRetryDelay = 0; clearTimeout(saveRetryTimer);   // the document that failed to save is gone, and its retry with it
    teardownEditor();
    clearLoading();
    editor.replaceChildren();
    navPath = null; navBusy = false; heldPath = null;
    current = doc.path; pathInput.value = doc.path; rejoinRefused = null; rejoinRefusedFull = false; resaveNeeded = false;
    lastSaved = doc.content; currentHash = doc.hash; dirty = false; writeId = null; setStatus("opened");
    await buildEditor(doc.path, doc.content, doc.yseed, doc.ysession, doc.ywriter);   // CodeMirror + live CRDT for this document
    if (!ticket.isLatest()) return;
    selectedFolder = parentOf(path); markActive(current);
    if (viewMode) renderPreview();   // keep the reading view in sync when switching docs
    // A listener must never be able to stop a document opening.
    for (const fn of docOpenedHandlers) {
      try { fn(doc.path); } catch (e) { console.error("onDocOpened listener failed", e); }
    }
  } catch (e) {
    if (wasAborted(e) || !ticket.isLatest()) return;
    console.warn("open failed:", e);
    if (navBusy && heldPath !== null) { restoreHeld(`Could not open “${nameOf(path)}”.`); return; }
    clearTimeout(slowTimer);
    navBusy = false;
    setStatus("could not open");
    showLoadingNote(path, "Could not open " + nameOf(path) + ".");
    loadingPane().querySelector(".doc-loading")?.setAttribute("aria-busy", "false");
  }
}

async function save(immediate) {
  // Never write while viewing history, while a switch is under way (the path field already names the next document and
  // the old one is saved by the switch itself), or with no editor to take the text from: an empty text under a path
  // that was only named, never loaded, would replace that document.
  if (previewing || navBusy || !view) return;
  const path = pathInput.value.trim(), content = getContent();
  if (!path) { setStatus("Name this document to save it"); return; }
  // SAFETY GUARD: never let autosave write an empty document over one that had
  // content — a blank open / seeding glitch must never be able to truncate a file.
  if (content.trim() === "" && lastSaved && lastSaved.trim() !== "") {
    clog("warn", "BLOCKED empty-overwrite save of " + path + " (lastSaved had " + lastSaved.length + " chars)");
    setStatus("Not saved: the document is empty"); dirty = false; return;
  }
  if (content === lastSaved && path === current && !resaveNeeded) { dirty = false; setStatus("saved"); return; }
  if (rejoinRefused === path) { setStatus("save failed"); return; }
  const live = ySession && path === yPath;
  if (live && yOutbox?.waiting()) { setStatus(sendNote); return; }   // a save now would store the session's text, without what is held back; the resend saves again
  setStatus("saving…");
  try {
    const res = await api("PUT", "api/doc", live ? { path, content, collab: true, session: ySession } : { path, content });
    current = res.path; currentHash = res.hash; dirty = false; resaveNeeded = false;
    if (!(live && yOutbox?.pending())) lastSaved = content;   // a save stores the session's text: this tab's own, while updates are out, may have more
    saveRetryDelay = 0; clearTimeout(saveRetryTimer);
    setStatus(res.changed ? "saved ✓" : "saved"); syncStructure().catch(() => {});
  } catch (e) {
    if (String(e.message).includes("live session")) { rejoinSession(); return; }
    setStatus("save failed"); console.error(e);
    retrySaveSoon();
  }
}

// A save that failed is tried again, a little later each time, and at once when the connection or the tab comes back.
let saveRetryTimer = null, saveRetryDelay = 0;
function retrySaveSoon() {
  clearTimeout(saveRetryTimer);
  saveRetryDelay = Math.min(saveRetryDelay ? saveRetryDelay * 2 : 2000, 30000);
  saveRetryTimer = setTimeout(() => { if (dirty) save(true); }, saveRetryDelay);
}
const resendNow = () => { if (!document.hidden) yOutbox?.retryNow(); };
window.addEventListener("online", () => yOutbox?.retryNow());
document.addEventListener("visibilitychange", resendNow);
const retrySaveNow = () => { if (dirty && view && !navBusy && !document.hidden) save(true); };
window.addEventListener("online", retrySaveNow);
document.addEventListener("visibilitychange", retrySaveNow);

function scheduleSave() {
  if (previewing) return;
  if (rejoinRefusedFull && rejoinRefused === current) { rejoinRefused = null; rejoinRefusedFull = false; }
  localEdits++; dirty = true; setStatus("editing…"); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(false), 1200);
}

// --- CodeMirror editor + live CRDT sync (y-codemirror.next) ---
// The open document is a Y.Text bound to a CodeMirror EditorView via yCollab,
// which gives collaborative editing AND remote cursors (via the awareness
// protocol) natively. Our tiny relay carries Yjs doc-updates (/api/yupdate ↔
// /api/ysync) and awareness updates (/api/awareness, tagged "a:" on the same
// stream). The blob store still persists content for history/recall.
let yes = null;             // EventSource (doc updates + awareness) for the open doc
let view = null;            // the CodeMirror EditorView
let awareness = null;
let yPath = null;
let yOutbox = null;         // the open document's local updates the server has not confirmed (static/youtbox.js)
let applyingRemote = false; // true while applying a peer's doc update (so we don't re-save it)

const YUPDATE_TIMEOUT_MS = 10000;   // a request that hangs would hold every update behind it

const _b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const _unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// Deterministic seed: encode the blob content as a Yjs update from a FIXED
// clientID, so every client that opens the same document produces the byte-
// identical seed operation. Applying it on every client is idempotent (Yjs
// dedups by clientID+clock) — so all peers share one ID base with no doubling,
// and a document can never open blank (each client seeds itself). Edits use
// each doc's own random clientID and layer on top.
function seedUpdate(content) {
  const tmp = new Y.Doc();
  tmp.clientID = 0;
  tmp.getText("content").insert(0, content);
  return Y.encodeStateAsUpdate(tmp);
}
const USER_COLORS = ["#c0392b", "#2980b9", "#27ae60", "#8e44ad", "#d35400", "#16a085"];
const myColor = USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];

function getContent() { return ytext ? ytext.toString() : (view ? view.state.doc.toString() : ""); }
function focusEditor() { try { view && view.focus(); } catch (_) {} }

function teardownEditor() {
  try { commentsDetach(); } catch (e) { console.error("comment layer detach failed", e); }
  try { if (yes) yes.close(); } catch (_) {}
  try { if (yOutbox) yOutbox.close(); } catch (_) {}
  try { if (view) view.destroy(); } catch (_) {}
  try { if (ydoc) ydoc.destroy(); } catch (_) {}
  yes = null; yOutbox = null; view = null; ydoc = null; ytext = null; awareness = null; yPath = null; ySession = null; yWriter = null;
}

// The server's session ended or was replaced (restart, move, delete). This tab's
// CRDT history no longer matches it, so hand any local text to the server as an
// ordinary write, then reopen and join the current session.
let rejoining = false;
// The server refused an update (a full writer, a document at its size limit). This tab's text is now ahead of
// the server's, so say so, and hand the text over as an ordinary save, which says plainly if that is refused too.
let rejoinBackoffUntil = 0;
function updateRefused(status) {
  setStatus("save failed");
  clog("warn", `a live update was refused (${status}) for ${current}`);
  resaveNeeded = true;
  rejoinSession();
}
// A document whose text the server refused as too large to merge (413) when this
// tab tried to rejoin. Every autosave would ask again and fail the same way,
// toast and all, so it is not asked again until the document is opened again.
// Other refusals can pass (an expired login is a 401), so those are retried.
// A full guest (507) is asked again when the writer edits, which may have made room, and not before.
let rejoinRefused = null, rejoinRefusedFull = false;
async function rejoinSession(movedTo = null, ended = false) {
  if (movedTo && !navBusy) { current = movedTo; pathInput.value = movedTo; }     // renamed or moved elsewhere: its text goes to the new path, never back to the old one
  if (rejoining || !current || navBusy) return;
  if (rejoinRefused === current || Date.now() < rejoinBackoffUntil) {
    setStatus("save failed");
    if (rejoinRefused !== current) retrySaveSoon();   // the text is still unsaved; ask again once the backoff is over
    return;
  }
  rejoining = true;
  try {
    if (ended && !dirty && !yOutbox?.pending()) {
      // Deleted elsewhere, with nothing of this tab's own unsaved: what others wrote since its last save is no reason to
      // write the document back.
      const gone = current;
      const missing = await fetch("api/doc?live=1&path=" + encodeURIComponent(gone)).then((r) => r.status === 404 || r.status === 410, () => false);
      if (missing && current === gone && !navBusy && !dirty) { closeDeleted(); setStatus("deleted"); toast(`“${nameOf(gone)}” was deleted.`); render(); return; }
    }
    const path = current, content = getContent();
    if ((content !== lastSaved || resaveNeeded || yOutbox?.pending()) && content.trim() !== "") {
      // Reopening replaces this tab's text, so it is only safe once the server has it.
      let saved = false, refused = false;
      for (let attempt = 1; attempt <= 2 && !saved && !refused; attempt++) {
        try { await api("PUT", "api/doc", externalWrite(path, content)); saved = true; }
        catch (e) {
          clog("error", `rejoin save of ${path} failed (attempt ${attempt}): ${e.message}`);
          refused = e.status === 413 || e.status === 507;
          rejoinRefusedFull = e.status === 507;
        }
      }
      if (!saved) {
        if (refused) rejoinRefused = path;
        rejoinBackoffUntil = Date.now() + 10000;     // every keystroke would otherwise ask again, and toast again
        if (!refused) retrySaveSoon();
        toast("Your changes could not be saved to the server. They are still in this editor; copy them out before reloading.");
        setStatus("save failed");
        return;
      }
      lastSaved = content; resaveNeeded = false; writeId = null;   // what the server has taken is not written again by the reopen's own save
    }
    dirty = false;
    if (current !== path || navBusy) return;   // the writer has moved on; the text is on the server, which is all that was needed
    await openDoc(path);
    clog("info", `rejoined live session for ${path}`);
  } finally { rejoining = false; }
}

async function buildEditor(path, content, yseed, session, writer) {
  teardownEditor();
  yPath = path;
  ySession = session || null;
  yWriter = writer ?? null;
  ydoc = new Y.Doc();
  ytext = ydoc.getText("content");
  awareness = new Awareness(ydoc);
  awareness.setLocalStateField("user", { name: (window.vesselConfig || {}).owner || "You", color: myColor, colorLight: myColor + "33" });

  // Seed every client deterministically from the blob (idempotent, shared IDs) —
  // origin "seed" so it is NOT re-posted to peers (each client seeds itself; the
  // sync log carries only real edits). No blank opens, no double-seed race.
  // With a live session the server supplies the seed, so every tab and the
  // server share one starting history even if the saved text has moved on.
  if (yseed) Y.applyUpdate(ydoc, _unb64(yseed), "seed");
  else if (content) Y.applyUpdate(ydoc, seedUpdate(content), "seed");
  clog("info", `open ${path}: blobLen=${(content || "").length} ytextLen=${ytext.length}`);

  // local doc updates → peers (remote-origin updates don't echo back)
  // An update the network drops is sent again, not lost: the outbox holds it for this document, this path and this
  // session only (the server refuses one for another session).
  let sessionOver = false;
  const outbox = yOutbox = updateOutbox({
    post: (update) => fetch("api/yupdate", { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(YUPDATE_TIMEOUT_MS),
      body: JSON.stringify({ path, update: _b64(update), v: 2, session: session || null }) }).then((r) => r.status),
    merge: Y.mergeUpdates,
    onRefused: (status) => { if (status === 409) { sessionOver = true; outbox.pause(); } updateRefused(status); },   // a 409 is a session that is over: the rest would be refused one by one
    onWaiting: (status) => { sendNote = status === null ? "offline, will resend…" : "server busy, will resend…"; setStatus(sendNote); },
    onDelivered: () => { resaveNeeded = true; scheduleSave(); },   // the stored text is behind the session's by what was held back
  });
  ydoc.on("update", (update, origin) => {
    if (origin === "remote" || origin === "seed") return;   // don't echo remote or re-post the local seed
    outbox.push(update);
  });
  // local awareness (cursor) → peers
  awareness.on("update", ({ added, updated, removed }, origin) => {
    if (origin === "remote") return;
    const changed = added.concat(updated, removed);
    fetch("api/awareness", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, update: _b64(encodeAwarenessUpdate(awareness, changed)) }) }).catch(() => {});
  });

  const code = codeLanguage(path, ytext.toString());
  editor.classList.toggle("code", !!code);
  view = new EditorView({
    parent: editor,
    state: EditorState.create({
      doc: ytext.toString(),
      extensions: [
        ...(wren && !code ? [...linkExtensions(path), ...bujoExtensions(path)] : []),      // first: their Enter comes before the default one
        cmHistory(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        ...(code ? codeExtensions(code)
          : [EditorView.lineWrapping, markdown(), syntaxHighlighting(wren ? wrenHighlight : classicHighlight), ...(wren ? [wrenHeadings] : [])]),
        yCollab(ytext, awareness),
        ...(() => { try { return commentExtensions(); } catch (e) { console.error("comment layer unavailable", e); return []; } })(),
        ...(code ? [] : [imageExtensions((msg) => toast(msg))]),
        authorshipExtension(() => (ytext ? { ytext, client: yWriter } : null)),
        EditorView.updateListener.of((u) => { if (u.docChanged && !applyingRemote) scheduleSave(); }),
      ],
    }),
  });

  try { commentsAttach(view, path); } catch (e) { console.error("comment layer attach failed", e); }

  // peers: doc updates (untagged) + awareness ("a:"-tagged) on the same stream
  yes = new EventSource("api/ysync?v=2&path=" + encodeURIComponent(path));
  yes.onopen = () => outbox.retryNow();   // the stream is back, so the link is
  yes.onmessage = (e) => {
    try {
      if (sessionOver) return;   // this tab's text is its own from here on, and goes to the server as text: what the new session sends would be put in a second time
      if (e.data.startsWith("s:")) {
        if (e.data.slice(2) !== ySession) { sessionOver = true; outbox.pause(); rejoinSession(e.data.startsWith("s:moved:") ? e.data.slice(8) : null, e.data === "s:ended"); }   // what is held belongs to a session that is over
      } else if (e.data.startsWith("a:")) {
        applyAwarenessUpdate(awareness, _unb64(e.data.slice(2)), "remote");
      } else {
        applyingRemote = true;
        try { Y.applyUpdate(ydoc, _unb64(e.data), "remote"); } finally { applyingRemote = false; }
        schedulePreviewRefresh();
      }
    } catch (err) { clog("error", "ysync apply failed: " + err); }
  };
  focusEditor();
}

pathInput.addEventListener("change", () => {
  if (navBusy || !view) return;   // the field names the document being opened, not a new name for one that is open
  current = null; scheduleSave();
});
$("#new-doc").onclick = () => { selectedFolder = ""; newDoc(); };
$("#new-folder").onclick = () => { selectedFolder = ""; newFolder(); };
$("#download-all")?.addEventListener("click", () => download("all=1"));      // the classic list's own button; Wren puts it in its list menu
// On a phone the sidebar is a drawer over the page, so the same button opens
// and closes that instead of zen. The drawer is never persisted: a fold or an
// unfold changes which of the two the button means, and the page follows.
const NARROW = window.matchMedia("(max-width: 640px)");
const sidebarEl = $("#sidebar");
const toggleSideBtn = $("#toggle-side");
toggleSideBtn.onclick = () => document.body.classList.toggle(NARROW.matches ? "side-open" : "zen");
const closeDrawer = () => document.body.classList.remove("side-open");
NARROW.addEventListener("change", closeDrawer);
docOpeningHandlers.push(() => { if (NARROW.matches) closeDrawer(); });   // the tap is answered in the pane behind it
docOpenedHandlers.push(() => { if (NARROW.matches) closeDrawer(); });
document.addEventListener("click", (e) => {
  if (NARROW.matches && !sidebarEl.contains(e.target) && !toggleSideBtn.contains(e.target)) closeDrawer();
});

// --- fullscreen writer ---
// The chat's setFull pattern: one body class, one flag, and nothing about the
// layout underneath is written, so leaving returns to the mode, zen state and
// chat geometry that were there. It supersedes zen rather than composing with
// it, because zen hides the header until hovered and touch cannot hover.
const WRITER_FULL_KEY = "vw_writer_full";
const fullBtn = $("#full-btn");
function setWriterFull(on) {
  // full screen is the editor's; from Tickets it would hide the only way back, so it goes to the writing first
  if (on) window.vesselTickets?.setView(false);
  document.body.classList.toggle("writer-full", on);
  localStorage.setItem(WRITER_FULL_KEY, JSON.stringify(on));
  fullBtn.setAttribute("aria-pressed", String(on));
  if (on) closeDrawer();
  focusEditor();
}
fullBtn.onclick = () => setWriterFull(!document.body.classList.contains("writer-full"));
if (localStorage.getItem(WRITER_FULL_KEY) === "true") setWriterFull(true);

// resizable sidebar: a grip pinned to the sidebar's right edge sets --sidebar-w.
(function () {
  const savedW = parseInt(localStorage.getItem("vw_sidebar_w"), 10);
  if (Number.isFinite(savedW)) document.documentElement.style.setProperty("--sidebar-w", savedW + "px");
  const grip = document.createElement("div");
  grip.id = "sidebar-grip"; grip.title = "Drag to resize";
  document.body.appendChild(grip);
  let dragging = false;
  grip.addEventListener("pointerdown", (e) => { dragging = true; document.body.classList.add("col-resizing"); e.preventDefault(); });
  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const w = Math.max(160, Math.min(e.clientX, 480));
    document.documentElement.style.setProperty("--sidebar-w", w + "px");
  });
  const release = () => {
    if (!dragging) return;
    dragging = false; document.body.classList.remove("col-resizing");
    const w = parseInt(document.documentElement.style.getPropertyValue("--sidebar-w"), 10);
    if (Number.isFinite(w)) localStorage.setItem("vw_sidebar_w", w);
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
})();
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); save(true); }
  if ((e.metaKey || e.ctrlKey) && e.key === "\\") { e.preventDefault(); toggleSideBtn.click(); }
  if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === "KeyN") { e.preventDefault(); selectedFolder = ""; newDoc(); }
  if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === "KeyF") { e.preventDefault(); setWriterFull(!document.body.classList.contains("writer-full")); }
  // a popover's own Escape handler closes it; only a bare Escape leaves
  // fullscreen, and that Escape is spent: the chat and the rail register their
  // own Escape handlers later (on DOMContentLoaded) and must not act on it,
  // since whatever they would leave is not on screen under fullscreen
  if (e.key === "Escape" && document.body.classList.contains("writer-full")
      && !document.querySelector("#help:not([hidden]), #history:not([hidden]), #appearance:not([hidden])")) {
    e.preventDefault(); e.stopImmediatePropagation(); setWriterFull(false);
  }
});
// The activity rail lives in static/rail.js.

window.addEventListener("beforeunload", (e) => {
  if (dirty && view) { if (navBusy) saveBeforeLeaving(); else save(true); }
  if (yOutbox?.pending()) { e.preventDefault(); e.returnValue = ""; }   // typing the server has not got yet would go with the tab
});

// --- appearance (theme + typeface), persisted locally ---
const appearanceBtn = $("#appearance-btn"), appearancePop = $("#appearance");
const prefs = {
  theme: storedTheme(),
  font: localStorage.getItem("vw_font") || "book",
  width: localStorage.getItem("vw_width") || "centered",
};
function applyPrefs() {
  const root = document.documentElement;
  if (prefs.theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", prefs.theme);
  root.setAttribute("data-font", prefs.font);
  root.setAttribute("data-width", prefs.width);
  for (const group of appearancePop.querySelectorAll(".choice-group")) {
    const kind = group.dataset.kind;
    for (const b of group.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.dataset.value === prefs[kind]));
  }
  placeRuler();
}
// --- editor text size: the same A−/A+ stepper as the chat, one px a step ---
const EDITOR_FS_MIN = 12, EDITOR_FS_MAX = 32;
const LEGACY_ESIZE = { small: 16, large: 22 };   // the old Small/Normal/Large presets
function editorFs() {
  const v = Number(localStorage.getItem("vw_editor_fs"));
  if (Number.isFinite(v) && v > 0) return v;
  return LEGACY_ESIZE[localStorage.getItem("vw_esize")] || null;   // null: the typeface default
}
function applyEditorFs() {
  const v = editorFs(), root = document.documentElement;
  if (v) { root.setAttribute("data-efs", ""); root.style.setProperty("--editor-fs", v + "px"); }
  else { root.removeAttribute("data-efs"); root.style.removeProperty("--editor-fs"); }
}
function bumpEditorFs(delta) {
  const scroller = document.querySelector(".cm-scroller");
  const start = editorFs() || (scroller ? Math.round(parseFloat(getComputedStyle(scroller).fontSize)) : 19);
  const next = Math.max(EDITOR_FS_MIN, Math.min(EDITOR_FS_MAX, start + delta));
  localStorage.setItem("vw_editor_fs", String(next));
  localStorage.removeItem("vw_esize");
  applyEditorFs();
}
$("#editor-fs-dec").onclick = () => bumpEditorFs(-1);
$("#editor-fs-inc").onclick = () => bumpEditorFs(+1);
applyEditorFs();

appearancePop.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-value]");
  if (!b) return;
  const kind = b.closest(".choice-group").dataset.kind;
  prefs[kind] = b.dataset.value;
  localStorage.setItem("vw_" + kind, prefs[kind]);
  applyPrefs();
});
function toggleAppearance(open) {
  const show = open ?? appearancePop.hidden;
  appearancePop.hidden = !show;
  appearanceBtn.setAttribute("aria-expanded", String(show));
}
appearanceBtn.onclick = (e) => { e.stopPropagation(); toggleAppearance(); };
document.addEventListener("click", (e) => {
  if (!appearancePop.hidden && !appearancePop.contains(e.target)) toggleAppearance(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !appearancePop.hidden) { toggleAppearance(false); focusEditor(); }
});
// --- text width ruler: drag a tick to set the text column's width ---
// The column is --measure on <html>. A stored measure under MEASURE_MIN is
// ignored so a stray value can never leave the text unreadably narrow.
const MEASURE_KEY = "vw_measure", MEASURE_MIN = 320, DEFAULT_MEASURE_REM = 41;
const RULER_PAD = 24, FULL_SNAP = 16;
const TICK_TITLE = "Drag to set the text width. Double-click to reset.";
function applyMeasure() {
  const root = document.documentElement;
  const v = parseInt(localStorage.getItem(MEASURE_KEY), 10);
  if (Number.isFinite(v) && v >= MEASURE_MIN) root.style.setProperty("--measure", v + "px");
  else root.style.removeProperty("--measure");
}
function setWidthPref(value) {
  prefs.width = value;
  localStorage.setItem("vw_width", value);
  applyPrefs();
}
const ruler = document.createElement("div");
ruler.id = "measure-ruler"; ruler.hidden = true;
const ticks = [-1, 1].map((side) => {
  const t = document.createElement("div");
  t.className = "measure-tick"; t.title = TICK_TITLE;
  t.addEventListener("pointerdown", (e) => {
    t.setPointerCapture(e.pointerId);
    t.classList.add("dragging");
    e.preventDefault();
  });
  t.addEventListener("pointermove", (e) => {
    if (!t.hasPointerCapture(e.pointerId)) return;
    const page = rulerPage();
    if (!page) return;
    const half = Math.abs(e.clientX - (page.left + page.width / 2));
    if (half >= page.clamp - FULL_SNAP) setWidthPref("full");
    else {
      localStorage.setItem(MEASURE_KEY, String(Math.max(MEASURE_MIN, Math.round(half * 2))));
      applyMeasure();
      setWidthPref("centered");
    }
  });
  const release = (e) => { if (t.hasPointerCapture(e.pointerId)) t.releasePointerCapture(e.pointerId); t.classList.remove("dragging"); };
  t.addEventListener("pointerup", release);
  t.addEventListener("pointercancel", release);
  t.addEventListener("dblclick", () => {
    localStorage.removeItem(MEASURE_KEY);
    applyMeasure();
    setWidthPref("centered");
  });
  t.dataset.side = side;
  return t;
});
ruler.append(...ticks);
$("#main").appendChild(ruler);

// The page the ruler sits on: the reading view when it is showing, else the
// editor. Measured on the scroller's client box so a scrollbar does not
// offset the centre the text is actually centred on.
function rulerPage() {
  const el = !preview.hidden ? preview : !editor.hidden ? (editor.querySelector(".cm-scroller") || editor) : null;
  if (!el || NARROW.matches) return null;
  const r = el.getBoundingClientRect(), width = el.clientWidth;
  if (!width) return null;
  const clamp = Math.max(0, width / 2 - RULER_PAD);
  return { el, left: r.left + el.clientLeft, top: r.top + el.clientTop, width, clamp };
}
function measurePx() {
  const v = parseInt(localStorage.getItem(MEASURE_KEY), 10);
  if (Number.isFinite(v) && v >= MEASURE_MIN) return v;
  const css = getComputedStyle(document.documentElement), m = /^\s*([\d.]+)(px|rem)\s*$/.exec(css.getPropertyValue("--measure"));
  if (m) return m[2] === "px" ? +m[1] : +m[1] * parseFloat(css.fontSize);   // the stylesheet's default (Wren's differs from the classic page's)
  return DEFAULT_MEASURE_REM * parseFloat(css.fontSize);
}
const rulerWatch = new ResizeObserver(() => placeRuler());
function placeRuler() {
  const page = rulerPage();
  if (!page) { ruler.hidden = true; return; }
  rulerWatch.observe(page.el);   // idempotent; the scroller only exists once a document is open
  const main = $("#main").getBoundingClientRect();
  const half = prefs.width === "full" ? page.clamp : Math.min(measurePx() / 2, page.clamp);
  Object.assign(ruler.style, { left: page.left - main.left + "px", top: page.top - main.top + "px", width: page.width + "px" });
  ticks.forEach((t) => { t.style.left = page.width / 2 + Number(t.dataset.side) * half + "px"; });
  ruler.hidden = false;
}
new ResizeObserver(() => placeRuler()).observe($("#main"));
rulerWatch.observe(editor); rulerWatch.observe(preview);
window.addEventListener("resize", placeRuler);
NARROW.addEventListener("change", placeRuler);
docOpenedHandlers.push(placeRuler);
applyMeasure();

applyPrefs();

// --- version history (view earlier versions of the open doc, restore one) ---
const historyBtn = $("#history-btn"), historyPop = $("#history"), historyList = $("#history-list");
const previewBar = $("#preview-bar"), previewLabel = $("#preview-label");

const fmtWhen = (at) => new Date(at * 1000).toLocaleString([], {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function openHistory() {
  if (!current) { historyList.innerHTML = '<div id="history-empty">Open a document to see its history.</div>'; }
  else {
    const { versions } = await api("GET", "api/history?path=" + encodeURIComponent(current));
    if (!versions.length) historyList.innerHTML = '<div id="history-empty">No saved versions yet.</div>';
    else {
      historyList.innerHTML = "";
      versions.forEach((v, i) => {
        const row = document.createElement("button");
        row.className = "vrow" + (i === 0 && !previewing ? " is-current" : "");
        row.dataset.at = v.at; row.dataset.words = v.words ?? "";     // for pages that draw the list their own way (static/wren/m13-details.js)
        row.innerHTML = `<span class="vwhen">${fmtWhen(v.at)}</span>` +
          (i === 0 ? '<span class="vtag">current</span>' :
           (previewing && previewing.hash === v.hash ? '<span class="vtag">viewing</span>' : ""));
        if (!(i === 0 && !previewing)) row.onclick = () => previewVersion(v);
        historyList.append(row);
      });
    }
  }
  historyPop.hidden = false; historyBtn.setAttribute("aria-expanded", "true");
}
function closeHistory() { historyPop.hidden = true; historyBtn.setAttribute("aria-expanded", "false"); }

async function previewVersion(v) {
  const path = current, asked = ++previewSeq;
  const res = await api("GET", `api/version?path=${encodeURIComponent(path)}&hash=${v.hash}`);
  if (asked !== previewSeq || path !== current || navBusy) return;   // the page moved on to another document meanwhile
  previewing = { ...v, content: res.content };
  document.body.classList.add("previewing");
  editor.hidden = true;                 // hide the live editor
  preview.hidden = false;               // show the old version, read-only, as plain text
  preview.classList.add("raw");
  preview.textContent = res.content;
  previewLabel.textContent = `Viewing version from ${fmtWhen(v.at)} — read-only`;
  previewBar.hidden = false;
  placeRuler();
  closeHistory(); setStatus("history");
}

function exitPreview(silent) {
  if (!previewing) return;
  previewing = null;
  document.body.classList.remove("previewing");
  previewBar.hidden = true;
  preview.classList.remove("raw");
  if (viewMode) { renderPreview(); editor.hidden = true; preview.hidden = false; }
  else { preview.hidden = true; editor.hidden = false; if (!silent) { setStatus("current"); focusEditor(); } }
  placeRuler();
}

async function restoreVersion() {
  if (!previewing || !current || !ytext) return;
  const content = previewing.content;
  previewing = null; document.body.classList.remove("previewing");
  previewBar.hidden = true; preview.classList.remove("raw"); preview.hidden = true; editor.hidden = false;
  placeRuler();
  // replace the live CRDT text with the old version → propagates to peers + persists as a new version
  ydoc.transact(() => { ytext.delete(0, ytext.length); ytext.insert(0, content); });
  setStatus("restored ✓"); save(true); focusEditor();
}

historyBtn.onclick = (e) => { e.stopPropagation(); historyPop.hidden ? openHistory() : closeHistory(); };
$("#preview-restore").onclick = restoreVersion;
$("#preview-exit").onclick = () => exitPreview(false);
document.addEventListener("click", (e) => {
  if (!historyPop.hidden && !historyPop.contains(e.target) && e.target !== historyBtn) closeHistory();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!historyPop.hidden) closeHistory();
  else if (previewing) exitPreview(false);
});

// --- reading view: rendered markdown ↔ plain-text editing ---
// The reading view renders markdown that other writers (Rodin, scripts) can
// author, into the writer's own origin, so it is cleaned before it is shown.
// The cleaner is markdown.js's, shared with the chat pane.
const sanitize = (html) => window.vesselMarkdown.sanitize(html);
// Each top-level table gets a wrapper, a control row above it and a scroller around it. The row has
// three settings: how long text sits in a cell (Wrap, or Clip to one line with an ellipsis that opens
// the whole cell), whether the table may break out of the text column, and Reset for column widths a
// reader dragged. A table wider than its column scrolls sideways in its scroller. Every choice is
// keyed by document path and table position, so a table added above shifts the indexes. Storage
// failures must not break the render, hence the guards and the in-memory copy. Nothing here adds a
// text node to the preview (labels are CSS content, names are attributes): comment anchoring
// matches against the preview's textContent. The markdown itself is never touched.
const tableKey = (kind, path, n) => `vw_${kind}:${path}:${n}`;
const wideKey = (path, n) => tableKey("wide_table", path, n);
const tableMem = new Map();      // what could not be stored, so a re-render still finds it
function tableRead(key) {
  try { return localStorage.getItem(key); } catch (_) { return tableMem.has(key) ? tableMem.get(key) : null; }
}
function tableWrite(key, value) {
  try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
  catch (_) { if (value == null) tableMem.delete(key); else tableMem.set(key, value); }
}
function wideGet(path, n) { return tableRead(wideKey(path, n)) === "1"; }
function wideSet(path, n, on) { tableWrite(wideKey(path, n), on ? "1" : null); }
const modeGet = (path, n) => (tableRead(tableKey("table_mode", path, n)) === "clip" ? "clip" : "wrap");
const modeSet = (path, n, mode) => tableWrite(tableKey("table_mode", path, n), mode === "clip" ? "clip" : null);
const COL_MIN = 48, COL_MAX = 4000, COL_STEP = 16;
function colsGet(path, n, count) {
  try {
    const cols = JSON.parse(tableRead(tableKey("table_cols", path, n)));
    if (!Array.isArray(cols) || cols.length !== count) return null;
    const ok = cols.map((w) => (typeof w === "number" && isFinite(w) ? Math.min(COL_MAX, Math.max(COL_MIN, Math.round(w))) : null));
    return ok.some((w) => w != null) ? ok : null;
  } catch (_) { return null; }
}
function colsSet(path, n, cols) {
  tableWrite(tableKey("table_cols", path, n), cols && cols.some((w) => w != null) ? JSON.stringify(cols) : null);
}

const headCells = (table) => [...(table.tHead?.rows[0] || table.rows[0] || { cells: [] }).cells];
const cellName = (table, cell) => {
  const head = headCells(table)[cell.cellIndex];
  return ((head && head.textContent) || "").trim().slice(0, 60);
};
// The widths each column would take on its own, measured with the stored ones lifted.
function naturalWidths(table) {
  const heads = headCells(table), held = heads.map((th) => th.style.width), fixed = table.classList.contains("fixed"), tw = table.style.width;
  table.classList.remove("fixed"); table.style.width = ""; heads.forEach((th) => { th.style.width = ""; });
  const out = heads.map((th) => Math.round(th.getBoundingClientRect().width));
  heads.forEach((th, i) => { th.style.width = held[i]; });
  table.classList.toggle("fixed", fixed); table.style.width = tw;
  return out;
}
// Fixed layout takes its column widths from the head row; a column left automatic keeps the width it
// has on its own.
function applyCols(table, cols) {
  const heads = headCells(table);
  if (!cols || !cols.some((w) => w != null) || cols.length !== heads.length) {
    table.classList.remove("fixed"); table.style.width = "";
    heads.forEach((th) => { th.style.width = ""; });
    return;
  }
  const own = cols.some((w) => w == null) ? naturalWidths(table) : [];
  const widths = cols.map((w, i) => (w == null ? Math.max(COL_MIN, own[i]) : w));
  heads.forEach((th, i) => { th.style.width = widths[i] + "px"; });
  table.style.width = widths.reduce((a, b) => a + b, 0) + "px";
  table.classList.add("fixed");
}
// A cell is cut off when its text is wider than the cell.
const isClipped = (cell) => cell.scrollWidth > cell.clientWidth + 1;

let tablePop = null, tablePopCell = null, tableWatch = null, tableDragging = false;
const tableFitQueue = new Set();
function closeTablePop() {
  if (!tablePop) return;
  const cell = tablePopCell, hadFocus = tablePop.contains(document.activeElement);
  tablePop.remove(); tablePop = tablePopCell = null;
  if (cell) cell.removeAttribute("aria-expanded");
  if (hadFocus && cell && cell.isConnected) cell.focus({ preventScroll: true });
}
function openTablePop(cell) {
  closeTablePop();
  const wrap = cell.closest(".table-wrap"), table = cell.closest("table");
  const pop = document.createElement("div");
  pop.className = "table-pop"; pop.setAttribute("role", "dialog"); pop.tabIndex = -1;
  const name = cellName(table, cell);
  pop.setAttribute("aria-label", name ? `Cell text, ${name}` : "Cell text");
  for (const node of cell.childNodes) if (!(node.nodeType === 1 && node.classList.contains("col-grip"))) pop.append(node.cloneNode(true));
  document.body.append(pop);
  const r = cell.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight, gap = 4, edge = 8;
  const below = r.bottom + gap + ph <= innerHeight - edge || r.top - gap - ph < edge;
  pop.style.left = Math.max(edge, Math.min(r.left, innerWidth - pw - edge)) + "px";
  pop.style.top = Math.max(edge, below ? r.bottom + gap : r.top - gap - ph) + "px";
  cell.setAttribute("aria-expanded", "true");
  tablePop = pop; tablePopCell = cell;
  pop.focus({ preventScroll: true });
  return wrap;
}
// In Clip mode a cell is focusable only while its text is cut off.
function fitTable(wrap) {
  if (!wrap.isConnected) return;
  const table = wrap.querySelector("table");
  const wider = table.getBoundingClientRect().width > wrap.clientWidth + 1;
  const tall = table.getBoundingClientRect().height > innerHeight * (wrap.classList.contains("tall") ? 0.62 : 0.7);
  wrap.classList.toggle("hscroll", wider); wrap.classList.toggle("tall", tall);
  const clip = wrap.classList.contains("clip");
  for (const cell of table.querySelectorAll("td, th")) {
    if (clip && isClipped(cell)) { if (!cell.hasAttribute("tabindex")) cell.tabIndex = 0; }
    else if (cell.hasAttribute("tabindex")) { cell.removeAttribute("tabindex"); if (cell === tablePopCell) closeTablePop(); }
  }
  wrap.querySelector(".table-reset-btn").hidden = !table.classList.contains("fixed");
}
function queueTableFit(wrap) {
  tableFitQueue.add(wrap);
  if (tableFitQueue.size > 1) return;
  requestAnimationFrame(() => { const all = [...tableFitQueue]; tableFitQueue.clear(); all.forEach(fitTable); });
}

function ctlButton(cls, label) {
  const b = document.createElement("button");
  b.type = "button"; b.className = cls;
  if (label) b.setAttribute("aria-label", label);
  return b;
}
function wrapPreviewTables() {
  const path = current || "";
  tableWatch?.disconnect();
  tableWatch = typeof ResizeObserver === "function"
    ? new ResizeObserver((entries) => entries.forEach((e) => queueTableFit(e.target.closest(".table-wrap") || e.target)))
    : null;
  const wraps = [];
  preview.querySelectorAll(":scope > table").forEach((table, n) => {
    const wrap = document.createElement("div"), ctl = document.createElement("div"), scroller = document.createElement("div");
    wrap.className = "table-wrap"; scroller.className = "table-scroll";
    ctl.className = "table-ctl"; ctl.setAttribute("role", "group"); ctl.setAttribute("aria-label", "Table display");
    const wrapBtn = ctlButton("table-mode-btn table-wrap-btn", "Wrap cell text");
    const clipBtn = ctlButton("table-mode-btn table-clip-btn", "Clip cell text to one line");
    const wideBtn = ctlButton("table-wide-btn", "Widen table");
    const resetBtn = ctlButton("table-reset-btn", "Reset column widths");
    resetBtn.hidden = true;
    ctl.append(wrapBtn, clipBtn, wideBtn, resetBtn);
    const count = headCells(table).length;
    let cols = colsGet(path, n, count);
    const syncMode = () => {
      const clip = wrap.classList.contains("clip");
      wrapBtn.setAttribute("aria-pressed", String(!clip)); clipBtn.setAttribute("aria-pressed", String(clip));
    };
    const syncWide = () => {
      const wide = wrap.classList.contains("wide");
      wideBtn.setAttribute("aria-pressed", String(wide));
      wideBtn.title = wide ? "Fit this table to the text column" : "Show this table at full width";
    };
    const setCols = (next) => { cols = next; applyCols(table, cols); colsSet(path, n, cols); fitTable(wrap); };
    const setMode = (mode) => {
      wrap.classList.toggle("clip", mode === "clip"); modeSet(path, n, mode); syncMode();
      if (mode !== "clip") closeTablePop();
      fitTable(wrap);
    };
    wrap.classList.toggle("wide", wideGet(path, n));
    wrap.classList.toggle("clip", modeGet(path, n) === "clip");
    wrapBtn.onclick = () => setMode("wrap");
    clipBtn.onclick = () => setMode("clip");
    wideBtn.onclick = () => { wrap.classList.toggle("wide"); wideSet(path, n, wrap.classList.contains("wide")); syncWide(); fitTable(wrap); };
    resetBtn.onclick = () => setCols(null);
    table.replaceWith(wrap);
    scroller.append(table);
    wrap.append(ctl, scroller);
    syncMode(); syncWide();
    // the grips: empty, so they add nothing to the text
    headCells(table).forEach((th, i) => {
      const grip = document.createElement("span");
      grip.className = "col-grip"; grip.tabIndex = 0; grip.setAttribute("role", "separator"); grip.setAttribute("aria-orientation", "vertical");
      grip.setAttribute("aria-label", `Resize column ${cellName(table, th) || i + 1}`);
      th.append(grip);
      const widthNow = () => Math.round(th.getBoundingClientRect().width);
      const settle = () => { grip.setAttribute("aria-valuenow", String(widthNow())); grip.setAttribute("aria-valuemin", String(COL_MIN)); };
      // The first drag fixes every column at the width it has now, so the others stay where they are.
      const start = () => (cols && cols.every((w) => w != null) ? cols.slice() : headCells(table).map((h) => Math.round(h.getBoundingClientRect().width)));
      const setWidth = (all, w, save) => {
        all[i] = Math.min(COL_MAX, Math.max(COL_MIN, Math.round(w)));
        cols = all; applyCols(table, cols); fitTable(wrap);
        if (save) colsSet(path, n, cols);
        settle();
      };
      let drag = null;
      grip.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        closeTablePop();
        grip.setPointerCapture(e.pointerId);
        drag = { x: e.clientX, from: widthNow(), all: start() };
        tableDragging = true; grip.classList.add("dragging");
      });
      grip.addEventListener("pointermove", (e) => { if (drag) setWidth(drag.all, drag.from + e.clientX - drag.x, true); });
      const end = (e) => {
        if (!drag) return;
        setWidth(drag.all, drag.from + e.clientX - drag.x, true);
        drag = null; tableDragging = false; grip.classList.remove("dragging");
      };
      grip.addEventListener("pointerup", end);
      grip.addEventListener("pointercancel", () => { if (drag) { drag = null; tableDragging = false; grip.classList.remove("dragging"); } });
      grip.addEventListener("click", (e) => e.stopPropagation());
      grip.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        const next = cols ? cols.slice() : null;
        if (next) { next[i] = null; setCols(next); }
      });
      grip.addEventListener("keydown", (e) => {
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!dir) return;
        e.preventDefault(); e.stopPropagation();
        setWidth(start(), widthNow() + dir * COL_STEP, true);
      });
      grip.addEventListener("focus", settle);
    });
    if (cols) applyCols(table, cols);
    wraps.push(wrap);
  });
  for (const wrap of wraps) { fitTable(wrap); tableWatch?.observe(wrap); tableWatch?.observe(wrap.querySelector("table")); }
}
// One set of listeners for every table, however often the preview is rendered: the cells open their
// popover, and the page closes it.
let tableListeners = false;
function listenForTables() {
  if (tableListeners) return;
  tableListeners = true;
  const cellOf = (e) => {
    const cell = e.target.closest && e.target.closest(".table-wrap.clip td, .table-wrap.clip th");
    return cell && preview.contains(cell) ? cell : null;
  };
  preview.addEventListener("click", (e) => {
    const cell = cellOf(e);
    if (!cell || e.target.closest("a, .col-grip")) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && cell.contains(sel.anchorNode)) return;      // a drag that selected text
    if (cell === tablePopCell) closeTablePop();
    else if (isClipped(cell)) openTablePop(cell);
  });
  preview.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || e.target.tagName !== "TD" && e.target.tagName !== "TH") return;
    const cell = cellOf(e);
    if (!cell || e.target !== cell) return;
    e.preventDefault();
    if (cell === tablePopCell) closeTablePop();
    else if (isClipped(cell)) openTablePop(cell);
  });
  document.addEventListener("pointerdown", (e) => {
    if (tablePop && !tablePop.contains(e.target) && !(tablePopCell && tablePopCell.contains(e.target))) closeTablePop();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !tablePop) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const cell = tablePopCell;
    closeTablePop();
    if (cell && cell.isConnected) cell.focus({ preventScroll: true });
  }, true);
  document.addEventListener("scroll", (e) => { if (tablePop && !tablePop.contains(e.target)) closeTablePop(); }, { capture: true, passive: true });
  addEventListener("resize", closeTablePop);
}
listenForTables();
function renderPreview() {
  if (tableDragging) { setTimeout(renderPreview, 250); return; }      // a column is being dragged: let it finish, the width is kept as it moves
  const md = getContent();
  const scrollTop = preview.scrollTop;
  const inner = [...preview.querySelectorAll(":scope > .table-wrap > .table-scroll")].map((n) => [n.scrollLeft, n.scrollTop]);
  closeTablePop();
  preview.classList.remove("raw");
  const code = codeLanguage(current, md);
  if (code) {
    preview.replaceChildren(codeBlock(md, code));
    preview.dataset.path = current;
    annotatePreviewComments();
    preview.scrollTop = scrollTop;
    return;
  }
  preview.innerHTML = window.marked ? sanitize(marked.parse(md, { gfm: true })) : md;
  preview.dataset.path = current || "";
  if (wren) { drawMarks(preview, current); drawLinks(preview); }
  wrapPreviewTables();
  preview.querySelectorAll(":scope > .table-wrap > .table-scroll").forEach((n, i) => { if (inner[i]) { n.scrollLeft = inner[i][0]; n.scrollTop = inner[i][1]; } });
  renderMermaid();
  renderBoards();
  if (window.vesselTypst) window.vesselTypst.renderIn(preview);   // ```typst fences, drawn on the server (typst-figures.js)
  annotatePreviewComments();
  preview.scrollTop = scrollTop;
}

// Edits from peers (Rodin, another tab) arrive on the ysync stream and update
// the CRDT, but the reading view is rendered HTML, not bound to it. Re-render
// shortly after a burst of remote updates settles. An open comment thread is
// anchored to the current render, so wait until it is closed.
let previewRefreshTimer = null;
function schedulePreviewRefresh() {
  if (!viewMode || previewing || navBusy) return;   // the reading view shows the skeleton, not the document being left
  clearTimeout(previewRefreshTimer);
  previewRefreshTimer = setTimeout(() => {
    previewRefreshTimer = null;
    if (!viewMode || previewing || navBusy) return;
    if (previewThread) { schedulePreviewRefresh(); return; }
    renderPreview();
  }, 300);
}

// Highlight, in the rendered reading view, the exact text each open comment
// is anchored to -- the same thing the editor's .cm-comment-mark does, so a
// reader can see where the discussion actually is, not just which section.
//
// The match runs against the RENDERED text (#preview's own textContent), not
// the raw markdown: a quote captured from a selection in this same view (see
// compose.js openComposerForSelection) is rendered text, and matching it
// against raw markdown fails whenever marked has reformatted anything --
// most commonly, a soft-wrapped paragraph's internal newlines become single
// spaces once rendered. Matching rendered-against-rendered sidesteps that.
// A quote captured from the EDITOR (raw markdown) still usually matches,
// since plain prose renders unchanged; a quote that spans actual markdown
// syntax may not highlight, and that's a known gap, not a crash -- it just
// won't be found by indexOf and is silently skipped.
async function annotatePreviewComments() {
  if (!current) return;
  let comments;
  try {
    const res = await fetch("api/comments?path=" + encodeURIComponent(current));
    comments = (await res.json()).comments || [];
  } catch (_) { return; }
  const quoted = comments.filter((c) => c.quote);
  if (!quoted.length) return;

  // Walk every text node once, building (a) the concatenated rendered text
  // and (b) a parallel array mapping each of its characters back to the
  // (node, offsetInNode) it came from -- the standard technique for
  // highlighting a plain-text match across element boundaries.
  const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
  const map = [];  // map[i] = {node, offset} for rendered character i
  let rendered = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue;
    for (let i = 0; i < text.length; i++) { rendered += text[i]; map.push({ node: n, offset: i }); }
  }
  // A second, whitespace-collapsed copy to search in, with its own map back
  // to the first map's indices -- this is what makes a soft-wrapped quote
  // ("...cohesive\napplication...") match the rendered text ("...cohesive
  // application..."), and vice versa for a quote that itself came from here.
  let collapsed = "";
  const collapsedMap = [];
  let lastWasSpace = false;
  for (let i = 0; i < rendered.length; i++) {
    const ch = rendered[i];
    const isSpace = /\s/.test(ch);
    if (isSpace) { if (lastWasSpace) continue; collapsed += " "; collapsedMap.push(i); lastWasSpace = true; }
    else { collapsed += ch; collapsedMap.push(i); lastWasSpace = false; }
  }

  const found = [];
  for (const c of quoted) {
    const needle = c.quote.replace(/\s+/g, " ").trim();
    if (!needle) continue;
    const at = collapsed.indexOf(needle);
    if (at === -1) continue;
    found.push({ start: collapsedMap[at], end: collapsedMap[at + needle.length - 1], id: c.id });
  }
  // Wrapping a match splits its text node, so the last match goes first and every earlier match's offsets stay valid.
  for (const f of found.sort((a, b) => b.start - a.start)) {
    try { highlightRange(map[f.start], map[f.end], f.id); } catch (_) { /* overlaps a match already wrapped; skip it */ }
  }
}

// Wraps the DOM range [start, end] (inclusive) in one or more <mark> spans --
// more than one only when the match crosses element boundaries (e.g. spans a
// bold run), each wrapping its own text node's covered slice.
function highlightRange(start, end, commentId) {
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  const nodes = [];
  if (start.node === end.node) {
    nodes.push(start.node);
  } else {
    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
    walker.currentNode = start.node;
    let n = start.node;
    while (n) { if (range.intersectsNode(n)) nodes.push(n); if (n === end.node) break; n = walker.nextNode(); }
  }
  for (const node of nodes) {
    const nodeStart = node === start.node ? start.offset : 0;
    const nodeEnd = node === end.node ? end.offset + 1 : node.nodeValue.length;
    if (nodeStart >= nodeEnd) continue;
    const r = document.createRange();
    r.setStart(node, nodeStart);
    r.setEnd(node, nodeEnd);
    const mark = document.createElement("mark");
    mark.className = "vw-preview-comment-mark";
    mark.dataset.commentId = commentId;
    mark.title = "Open this comment";
    mark.onclick = (e) => { e.stopPropagation(); openCommentFromPreview(commentId, mark.getBoundingClientRect()); };
    try { r.surroundContents(mark); } catch (_) { /* a range too irregular to wrap; skip rather than corrupt the DOM */ }
  }
}

// Open and reply to a comment found via a preview highlight WITHOUT leaving
// the reading view. This is deliberately a separate, self-contained thread
// box rather than a call into comments.js's openThread/renderThread: those
// are tied to the editor's `active` attach state (its view, its decoration
// layer, its own drafts map) by design, and reusing them here would mean
// either attaching a hidden editor just to drive a UI panel, or unpicking
// that coupling at real risk to the editor's own comment behaviour. A
// reading-view reader only needs to see a thread and reply to it, both of
// which are plain fetches -- not CodeMirror state -- so this reimplements
// that much directly, same markup classes as the editor's thread box.
let previewThread = null;  // {box, id}

async function openCommentFromPreview(id, anchorRect) {
  if (!current) return;
  let comments;
  try {
    const res = await fetch("api/comments?path=" + encodeURIComponent(current));
    comments = (await res.json()).comments || [];
  } catch (_) { return; }
  const comment = comments.find((c) => c.id === id);
  if (!comment) return;
  renderPreviewThread(comment, anchorRect);
}

function closePreviewThread() {
  if (!previewThread) return;
  try { previewThread.box.remove(); } catch (_) {}
  previewThread = null;
}

function renderPreviewThread(comment, anchorRect) {
  closePreviewThread();
  const host = document.querySelector("#main") || document.body;
  const box = document.createElement("div");
  box.className = "vw-thread vw-preview-thread";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Comment thread");
  host.appendChild(box);
  previewThread = { box, id: comment.id };

  // vw-preview-thread is position: fixed (comments.css), viewport-relative --
  // same as this app's other floating panels (the chat panel, its context
  // menu, the toast). The editor's own thread stays position: absolute,
  // scrolling with the document, because there the mark it answers scrolls
  // too; here the reader scrolls a plain div, and a box anchored to the
  // document would drift away from wherever they're actually looking.
  if (anchorRect) {
    box.style.top = Math.max(8, anchorRect.bottom + 6) + "px";
    box.style.left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - box.offsetWidth - 8)) + "px";
  }

  const head = document.createElement("div");
  head.className = "vw-thread-head";
  const label = document.createElement("span");
  label.textContent = "Comment";
  const dismiss = document.createElement("button");
  dismiss.type = "button"; dismiss.className = "vw-thread-dismiss"; dismiss.textContent = "Resolve";
  dismiss.title = "Resolve this comment. It leaves the page and can be restored.";
  dismiss.onclick = async () => {
    try { await fetch("api/comments/resolve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: current, id: comment.id }) }); } catch (_) { return; }
    closePreviewThread();
    renderPreview();  // the resolved comment's highlight should disappear too
  };
  head.append(label, dismiss);
  box.appendChild(head);

  const addMessage = (author, text) => {
    const el = document.createElement("div");
    el.className = "vw-thread-msg vw-from-" + author;
    const who = document.createElement("div");
    who.className = "vw-thread-who";
    who.textContent = author === "jean" ? "You" : ((window.vesselConfig || {}).assistant || "Assistant");
    const body = document.createElement("div");
    body.className = "vw-thread-text";
    body.textContent = text;
    el.append(who, body);
    box.appendChild(el);
  };
  addMessage(comment.author === "jean" ? "jean" : "rodin", comment.text);
  for (const r of comment.replies || []) addMessage(r.author, r.text);

  const form = document.createElement("div");
  form.className = "vw-thread-form";
  const input = document.createElement("textarea");
  input.rows = 2; input.placeholder = "Reply…";
  input.setAttribute("aria-label", "Reply to this comment");
  const send = document.createElement("button");
  send.type = "button"; send.className = "vw-thread-send"; send.textContent = "Send";
  const submit = async () => {
    const text = input.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      const res = await fetch("api/comments/reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: current, id: comment.id, text, author: "jean" }) });
      const data = await res.json();
      comment.replies = comment.replies || [];
      comment.replies.push({ id: data.id, author: "jean", text, at: Date.now() / 1000 });
      const pos = { top: box.style.top, left: box.style.left };  // re-render must not jump position
      renderPreviewThread(comment);
      if (previewThread) { previewThread.box.style.top = pos.top; previewThread.box.style.left = pos.left; }
    } catch (_) { send.disabled = false; }
  };
  send.onclick = submit;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === "Escape") { e.stopPropagation(); closePreviewThread(); }
  });
  form.append(input, send);
  box.appendChild(form);
}

// A click outside the open preview thread (and not on a mark) closes it --
// same rule as the editor's own thread (comments.js).
document.addEventListener("mousedown", (e) => {
  if (!previewThread) return;
  if (previewThread.box.contains(e.target) || (e.target.closest && e.target.closest(".vw-preview-comment-mark"))) return;
  closePreviewThread();
});

// The diagram library comes down only when a document has a diagram to draw (diagrams.js loadMermaid). Until it
// arrives the fences stay the code blocks they were, and one that was redrawn away in the meantime is skipped.
async function renderMermaid() {
  const codes = [...preview.querySelectorAll("pre > code.language-mermaid, code.language-mermaid")];
  if (!codes.length) return;
  try { await window.vesselDiagrams.loadMermaid(); } catch (e) { console.error("mermaid:", e); return; }
  const holders = codes.filter((code) => code.isConnected).map((code) => {
    const holder = document.createElement("div");
    holder.className = "mermaid";
    holder.textContent = code.textContent;
    (code.closest("pre") || code).replaceWith(holder);
    return holder;
  });
  if (!holders.length) return;
  try {
    window.vesselDiagrams.configure();   // strict, and the theme nearest the writer's; shared with the chat (diagrams.js)
    mermaid.run({ nodes: holders, suppressErrors: true });
  } catch (e) { console.error("mermaid:", e); }
}
// A ```board fence becomes that board, read-only (board-embed.js). The picture draws itself when it is on the
// page with room, keeps itself current from the board stream, and opens the board pane when clicked.
function renderBoards() {
  const embed = window.vesselBoardEmbed;
  if (!embed || !embed.available()) return;
  for (const code of preview.querySelectorAll("pre > code.language-board")) {
    code.parentElement.replaceWith(embed.figure(code.textContent, { doc: current }));
  }
}
function setView(on) {
  if (previewing) return;   // history preview owns the view region
  closePreviewThread();     // leaving (or re-rendering) the reading view invalidates it
  viewMode = on;
  if (on) { renderPreview(); openPreviewCommentStream(); }
  else closePreviewCommentStream();
  preview.hidden = !on;
  editor.hidden = on;
  viewBtn.setAttribute("aria-pressed", String(on));
  placeRuler();
  if (!on) focusEditor();
}
viewBtn.onclick = () => setView(!viewMode);

// Without this, a comment posted (by Jean, elsewhere, or by Rodin) while the
// reading view is open never shows up until view mode is toggled off and
// back on -- renderPreview() only ever runs on that toggle or a doc switch,
// never on its own. Same stream the editor's comments.js subscribes to
// (api/comments/stream), just filtered and re-rendering the preview instead
// of updating CodeMirror decorations.
let previewCommentStream = null;

function openPreviewCommentStream() {
  closePreviewCommentStream();
  const onEvent = (e) => {
    let event;
    try { event = JSON.parse(e.data); } catch (_) { return; }
    const path = event.path || (event.comment && event.comment.path);
    if (path && path !== current) return;
    if (["comment", "reply", "resolve"].includes(event.type)) renderPreview();
  };
  // One comments stream per page (board.js's hub): over HTTP/1.1 every extra stream takes one of the
  // browser's six connections to this host, and with them gone the chat's own stream and sends stall.
  if (window.vesselCommentStream) {
    previewCommentStream = window.vesselCommentStream.use({ message: onEvent });
    return;
  }
  try {
    const stream = new EventSource("api/comments/stream");
    stream.onmessage = onEvent;
    stream.onerror = () => {};
    previewCommentStream = () => stream.close();
  } catch (_) {}
}

function closePreviewCommentStream() {
  if (!previewCommentStream) return;
  try { previewCommentStream(); } catch (_) {}
  previewCommentStream = null;
}

// --- shortcuts help popover ---
const helpBtn = $("#help-btn"), helpPop = $("#help");
function toggleHelp(open) {
  const show = open ?? helpPop.hidden;
  helpPop.hidden = !show;
  helpBtn.setAttribute("aria-expanded", String(show));
}
helpBtn.onclick = (e) => { e.stopPropagation(); toggleHelp(); };
document.addEventListener("click", (e) => {
  if (!helpPop.hidden && !helpPop.contains(e.target) && e.target !== helpBtn) toggleHelp(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !helpPop.hidden) { toggleHelp(false); }
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "P" || e.key === "p")) { e.preventDefault(); setView(!viewMode); }
});

// --- detect external changes (e.g. Rodin writing a doc) and refresh live ---
// The open document changed underneath us (Rodin writing it, say), going by the list's version of it.
function checkOpenDocument(s) {
  if (!current || navBusy) return;            // an open in flight brings its own fresh copy
  const d = (s.documents || []).find((x) => x.path === current);
  if (!d) return;                            // deletion is handled elsewhere
  if (d.current_hash && d.current_hash !== currentHash) {
    if (ytext && yPath === current) {
      currentHash = d.current_hash;          // CRDT is live-authoritative for the open doc; don't reload under it
    } else if (dirty || previewing) {
      toast("This document changed — reload to see it", "Reload", () => openDoc(current));
    } else {
      openDoc(current);                      // safe: no unsaved edits
    }
  }
}

// One poll at a time, and none while the tab is hidden: on a weak link a slow poll must not queue another behind it.
let polling = false;
async function pollChanges() {
  if (pending || polling || document.hidden) return;   // pending: don't disrupt an inline rename/new-file
  polling = true;
  try { await syncStructure(); } catch {} finally { polling = false; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) pollChanges(); });
setInterval(pollChanges, 3000);

(async () => {
  await workspaces?.ready;
  try { await syncStructure(); } catch {}
  const struct = structure;
  // a ?doc= param is a deep link (e.g. a redirect like /k8s-track/); it wins
  // over the default "open the first file" only when that doc actually exists.
  // Checked against the structure data, not the tree DOM: a doc inside a
  // collapsed folder has no row rendered yet, so the DOM would always miss it.
  const wanted = new URLSearchParams(location.search).get("doc");
  const found = wanted && struct && (struct.documents || []).some((d) => d.path === wanted);
  if (found) {
    for (let p = parentOf(wanted); p; p = parentOf(p)) expanded.add(p);
    persistExpanded();
  }
  if (window.vesselParts?.mine) { pathInput.value = ""; return; }   // a part in its own window opens no document
  if (found) { drawTree(struct); openDoc(wanted); }   // drawn again: the folders the link opens are in `expanded` now
  else {
    const last = workspaces?.opening(), firstFile = treeEl.querySelector(".file");
    if (last && (struct?.documents || []).some((d) => d.path === last)) openDoc(last);
    else if (firstFile) openDoc(firstFile.dataset.path); else pathInput.value = "";
  }
})();

// A block of markdown (a diagram from the chat) put in at the cursor of the open document, on lines of
// its own, the way a pasted picture is (images.js). It goes through the editor, so it is one undo step
// and reaches peers and the store like typing. False when there is nowhere to put it: no document open,
// or an earlier version on show.
function canInsert() { return !!(view && current && !previewing && !navBusy); }
function insertBlock(text) {
  if (!canInsert()) return false;
  const { from, to } = view.state.selection.main;
  const lead = from > view.state.doc.lineAt(from).from ? "\n" : "";
  const insert = lead + text.replace(/\n*$/, "\n");   // what followed the cursor starts the next line
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  schedulePreviewRefresh();   // the reading view, when it is the one showing
  return true;
}

// --- the seam other UI modules reach the writer through ---
// app.js is a module and exposed nothing, so every new panel had to be wired
// into this file to open a document. Modules now register themselves and call
// in, which is the idiom panel.js already established with window.vesselChat.
docOpenedHandlers.push(() => { if (current) workspaces?.opened(current); });
window.vesselWriter = {
  openDoc,
  createFile,
  // While a document is being opened the page speaks of the one being opened (the held one is on its way out, and its
  // text is not the target's): its path, or none, and no text.
  currentPath: () => (navBusy ? null : current),
  getContent: () => (navBusy ? "" : getContent()),
  canInsert,
  insertBlock,
  // Text put at the end of the open document, in place of an empty bullet if it ends with one. False when there is none to put it in.
  append(text) {
    if (!canInsert()) return false;
    const doc = view.state.doc, tail = /(^|\n)[-*+] \[ \][ \t]*\n*$/.exec(doc.toString());
    const from = tail ? tail.index + tail[1].length : doc.length, lead = tail || !doc.length || /\n$/.test(doc.toString()) ? "" : "\n";
    view.dispatch({ changes: { from, to: doc.length, insert: lead + text }, selection: { anchor: from + lead.length + text.length }, scrollIntoView: true });
    schedulePreviewRefresh();
    return true;
  },
  notify: toast,
  reveal(path) { for (let p = parentOf(path); p; p = parentOf(p)) expanded.add(p); persistExpanded(); render(); },
  setMode,
  onDocOpening(fn) { docOpeningHandlers.push(fn); },
  onDocOpened(fn) { docOpenedHandlers.push(fn); },
  // the tree's own operations, for a document list that draws its own row menu (static/wren/m3-doclist.js)
  renameNode(path) { pending = { mode: "rename", oldPath: path }; render(); },
  newIn(folder, kind) { selectedFolder = folder; if (folder) { expanded.add(folder); persistExpanded(); } kind === "folder" ? newFolder() : newDoc(); },
  movePath: move,
  documentName,
  markActive,
  redraw() { if (structure && !pending) drawTree(structure); },
  download,
  deletePath(path, dir) { return doDelete({ path, dir, name: nameOf(path) }); },
};
