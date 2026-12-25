// Wren m9-docbar: the Write / Preview switch in the document bar, the status bar's read-outs and Focus, the document
// list's counts, dates and comment badges, and the legend for text the assistant wrote. It reaches app.js through
// window.vesselWriter and the legacy controls (#view-btn, #comments-btn, #status), and holds no document logic.
// app.js is a deferred module, so everything waits for DOMContentLoaded.

// Dates in the document list and the status bar: the time today, Yesterday, a weekday within the week, then 12 Nov.
const m9DayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
function m9ShortDate(seconds, now = new Date()) {
  const then = new Date(seconds * 1000);
  const daysAgo = Math.round((m9DayStart(now) - m9DayStart(then)) / 86400000);
  if (daysAgo <= 0) return then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo < 7) return then.toLocaleDateString("en-GB", { weekday: "short" });
  const day = then.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return then.getFullYear() === now.getFullYear() ? day : `${day} ${then.getFullYear()}`;
}

const m9DocBar = () => {
  const $ = (s, el = document) => el.querySelector(s);
  const writer = window.vesselWriter;
  const viewBtn = $("#view-btn"), chip = $("#comments-btn"), bar = $("#bar"), tree = $("#tree"), footer = $(".statusbar");
  const assistant = (window.vesselConfig && window.vesselConfig.assistant) || "Assistant";
  document.documentElement.style.setProperty("--assistant-name", JSON.stringify(assistant));   // the listening switch reads it
  if (!writer || !viewBtn || !chip || !bar || !tree || !footer) return;
  const body = document.body;
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const frame = (fn) => { let queued = false; return () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(); }); }; };
  const debounce = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
  const plural = (n, one, many) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

  // ---- the document bar: Write / Preview drives #view-btn, so app.js keeps the one toggle ----
  const modeSwitch = make("span", "seg m9-mode");
  modeSwitch.setAttribute("role", "group"); modeSwitch.setAttribute("aria-label", "Write or preview");
  const modeButtons = {};
  for (const [name, label] of [["write", "Write"], ["preview", "Preview"]]) {
    const b = make("button", null, label); b.type = "button"; b.dataset.mode = name;
    b.title = `${label} (Ctrl Shift P)`;
    b.addEventListener("click", () => { if ((name === "preview") !== previewing()) viewBtn.click(); });
    modeButtons[name] = b; modeSwitch.append(b);
  }
  const previewing = () => viewBtn.getAttribute("aria-pressed") === "true";
  const renderMode = () => {
    modeButtons.write.setAttribute("aria-pressed", String(!previewing()));
    modeButtons.preview.setAttribute("aria-pressed", String(previewing()));
  };
  const oldSwitch = viewBtn.closest(".seg") || viewBtn;
  const modeSep = make("span", "sep");
  oldSwitch.before(modeSwitch);
  chip.before(modeSep);
  oldSwitch.hidden = true;
  new MutationObserver(renderMode).observe(viewBtn, { attributes: true, attributeFilter: ["aria-pressed"] });
  renderMode();
  chip.title = "Go to the next open comment";

  // ---- Download: the open document as its own .md file, the same export the list's row menu uses ----
  const downloadButton = $("#download-btn");
  if (downloadButton) {
    const showDownload = () => { downloadButton.hidden = !writer.currentPath(); };
    downloadButton.addEventListener("click", () => {
      const path = writer.currentPath();
      if (path) writer.download("path=" + encodeURIComponent(path));
    });
    writer.onDocOpened(showDownload);
    showDownload();
  }

  // ---- the open document's comment count: comments.js keeps #comments-btn in step with the thread list ----
  const openComments = () => chip.hidden ? 0 : parseInt(chip.querySelector(".count").textContent, 10) || 0;

  // ---- status bar ----
  const saveText = $("#wren-save"), saveButton = $("#wren-savebtn");
  const saved = make("span", "m9-saved"), words = make("span", "m9-wide m9-words"), comments = make("span", "m9-wide m9-comments");
  if (saveText) { saveText.hidden = true; saveText.after(saved); } else footer.prepend(saved);
  saved.after(words, comments);

  const focusButton = make("button", "sb-btn m9-focus-btn");
  focusButton.type = "button"; focusButton.setAttribute("aria-pressed", "false");
  focusButton.title = "Dim everything but the paragraph you are writing";
  focusButton.innerHTML = '<svg class="i"><use href="#i-focus"/></svg>';
  focusButton.append("Focus ", make("kbd", "hide-phone", "Ctrl Shift F"));
  footer.insertBefore(focusButton, saveButton);

  let savedAt = null, savedFromDocument = false, sawSaving = false, statusKind = "saved", statusLabel = "";
  let restoreFrom = "", restoreHeld = null;       // "today, 14:16" once Restore is pressed; then the text it left, until you change it
  const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function readStatus() {
    const status = document.getElementById("status");
    const t = status ? status.textContent.trim() : "";
    if (!t) return;
    if (/^saving/i.test(t)) { sawSaving = true; statusKind = "busy"; statusLabel = "Saving…"; }
    else if (/^editing/i.test(t)) { statusKind = "busy"; statusLabel = "Editing…"; }
    else if (/^(saved|restored)/i.test(t)) {
      const stamped = sawSaving || /^restored/i.test(t) || (savedAt === null && !savedFromDocument);
      if (stamped) { savedAt = Date.now() / 1000; savedFromDocument = false; }
      if (restoreFrom && /^saved/i.test(t) && sawSaving) { restoreHeld = writer.getContent(); statusLabel = `Restored the version from ${restoreFrom}`; restoreFrom = ""; }
      sawSaving = false; statusKind = restoreHeld === null ? "saved" : "note";
    } else if (/^opened/i.test(t)) { savedFromDocument = true; sawSaving = false; statusKind = "saved"; }
    else if (/^(current|moved)/i.test(t)) statusKind = "saved";
    else if (/^history/i.test(t)) { statusKind = "note"; statusLabel = "Viewing an earlier version"; }
    else { statusKind = /fail|^not saved|^name this/i.test(t) ? "bad" : "note"; statusLabel = sentence(t); restoreFrom = ""; }
    renderSaved();
  }
  // "Restored the version from today, 14:16" stands where "Saved" would, until the text is changed or another document opens
  const restoreOver = () => restoreHeld !== null && (!writer.currentPath() || writer.getContent() !== restoreHeld);
  function renderSaved() {
    if (restoreOver()) { restoreHeld = null; statusKind = "saved"; }
    let label = statusLabel;
    if (statusKind === "saved") {
      if (!writer.currentPath()) { saved.textContent = ""; return; }
      const when = savedFromDocument ? updatedAt(writer.currentPath()) : savedAt;
      label = when ? `Saved ${m9ShortDate(when)}` : "Saved";
    }
    if (saved.textContent !== label) saved.textContent = label;
    saved.dataset.kind = statusKind;
  }
  const renderCounts = () => {
    const text = writer.currentPath() && writer.getContent ? writer.getContent() : null;
    words.hidden = text === null;
    if (text !== null) words.textContent = plural((text.match(/\S+/g) || []).length, "word", "words");
    const n = openComments();
    comments.hidden = !writer.currentPath();
    comments.textContent = `${n.toLocaleString("en-GB")} open ${n === 1 ? "comment" : "comments"}`;
  };
  const status = document.getElementById("status");
  const renderCountsSoon = frame(renderCounts);
  if (status) new MutationObserver(() => { readStatus(); renderCountsSoon(); }).observe(status, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { renderCountsSoon(); refreshListSoon(); }).observe(chip, { attributes: true, attributeFilter: ["hidden"], childList: true, characterData: true, subtree: true });

  // ---- document list: "N documents", the last-changed date and the open-comment badge on each row ----
  let documents = new Map(), counts = {}, total = null;
  const updatedAt = (path) => documents.get(path) || null;
  const listHead = $("#sidebar .docs-head > span");
  async function loadJson(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
  let structureTag = null;   // the file list's ETag: an unchanged list answers 304 and costs only headers
  async function refreshList() {
    try {
      const r = await fetch("api/structure", { headers: structureTag ? { "If-None-Match": structureTag } : {} });
      if (r.status !== 304) {
        if (!r.ok) throw new Error("api/structure " + r.status);
        const s = await r.json();
        structureTag = r.headers.get("ETag");
        documents = new Map((s.documents || []).map((d) => [d.path, d.updated_at]));
        total = documents.size;
      }
    } catch (_) {}
    try { counts = (await loadJson("api/comments/counts")).counts || {}; } catch (_) { counts = {}; }
    paintList(); renderSaved();
  }
  const refreshListSoon = debounce(refreshList, 250);
  function paintList() {
    const ws = window.vesselWorkspaces, shown = ws?.active() ? [...documents.keys()].filter(ws.contains).length : total;
    if (listHead && total !== null) listHead.textContent = plural(shown, "document", "documents");
    tree.querySelectorAll(".node.folder").forEach((row) => {
      const inside = [...documents.keys()].filter((path) => path.startsWith(row.dataset.path + "/")).length;
      let count = row.querySelector(".m9-folder-count");
      if (!count) { count = make("span", "m9-folder-count"); count.title = "Documents in this folder"; row.insertBefore(count, row.querySelector(".more")); }
      if (count.textContent !== String(inside)) count.textContent = String(inside);
      count.hidden = total === null;
    });
    tree.querySelectorAll(".node.file").forEach((row) => {
      const path = row.dataset.path, when = updatedAt(path), n = counts[path] || 0;
      let stamp = row.querySelector(".m9-when"), badge = row.querySelector(".m9-count");
      if (when && !stamp) { stamp = make("small", "m9-when"); row.insertBefore(stamp, row.querySelector(".more")); }
      if (stamp && when) stamp.textContent = m9ShortDate(when);
      if (n && !badge) { badge = make("span", "count m9-count"); badge.title = "Open comments"; row.insertBefore(badge, row.querySelector(".more")); }
      if (badge) { if (n) badge.textContent = String(n); else badge.remove(); }
    });
  }
  new MutationObserver(() => { paintList(); refreshListSoon(); }).observe(tree, { childList: true });
  setInterval(() => { if (!document.hidden) refreshList(); }, 20000);

  // ---- legend: shown only in Write, while the open document has text the assistant wrote. It sits at the top of the
  // editor's scroller, level with the text column and scrolling away with it; Preview and old versions hide the editor ----
  const legend = make("p", "m9-legend");
  legend.append(make("span", "m9-key"), `Tinted text was written by ${assistant}`);
  legend.hidden = true;
  const alignLegend = () => {
    const content = legend.parentElement && legend.parentElement.querySelector(".cm-content");
    if (!content) return;
    const padding = parseFloat(getComputedStyle(content).paddingRight) || 0;
    legend.style.left = content.offsetLeft + "px";
    legend.style.width = content.offsetWidth - padding + "px";
  };
  const legendResize = new ResizeObserver(alignLegend);
  function placeLegend() {
    const scroller = $("#editor .cm-scroller");
    if (!scroller || legend.parentElement === scroller) return;
    scroller.prepend(legend);                // a new document builds a new editor, so it is put back in
    legendResize.disconnect();
    legendResize.observe(scroller);
    const content = $(".cm-content", scroller);
    if (content) legendResize.observe(content);
    alignLegend();
  }
  const renderLegend = () => {
    placeLegend();
    legend.hidden = !(window.vesselAuthorship && window.vesselAuthorship.spans().length);
  };

  // ---- Focus: the paragraph in hand stays at full strength and the chrome recedes ----
  const editorBox = $("#editor"), previewBox = $("#preview");
  let lit = [];
  const isBlank = (line) => !line.textContent.trim();
  function paragraphAround(line) {
    const lines = [line];
    for (let n = line.previousElementSibling; n && n.classList.contains("cm-line") && !isBlank(n); n = n.previousElementSibling) lines.unshift(n);
    for (let n = line.nextElementSibling; n && n.classList.contains("cm-line") && !isBlank(n); n = n.nextElementSibling) lines.push(n);
    return lines;
  }
  function targetsFromSelection() {
    const node = window.getSelection() && window.getSelection().anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el) return null;
    if (editorBox.contains(el)) {
      const line = el.closest(".cm-content > .cm-line");
      return line && !isBlank(line) ? paragraphAround(line) : null;
    }
    if (previewBox.contains(el)) {
      let block = el; while (block && block.parentElement !== previewBox) block = block.parentElement;
      return block ? [block] : null;
    }
    return null;
  }
  function markParagraph() {
    const next = targetsFromSelection() || lit.filter((n) => n.isConnected);
    lit.filter((n) => !next.includes(n)).forEach((n) => n.classList.remove("m9-current"));
    next.forEach((n) => n.classList.add("m9-current"));
    lit = next;
    for (const box of [editorBox, previewBox]) box.classList.toggle("m9-lit", lit.some((n) => box.contains(n)));
  }
  const markParagraphSoon = frame(markParagraph);
  const focusOn = () => body.classList.contains("m9-focus");
  function setFocus(on) {
    body.classList.toggle("m9-focus", on);
    focusButton.setAttribute("aria-pressed", String(on));
    if (on) markParagraph();
    else { lit.forEach((n) => n.classList.remove("m9-current")); lit = []; editorBox.classList.remove("m9-lit"); previewBox.classList.remove("m9-lit"); }
  }
  focusButton.addEventListener("click", () => setFocus(!focusOn()));
  document.addEventListener("selectionchange", () => { if (focusOn()) markParagraphSoon(); });
  new MutationObserver(() => { if (focusOn()) markParagraphSoon(); }).observe(editorBox, { childList: true, subtree: true });
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
    e.preventDefault(); e.stopImmediatePropagation(); setFocus(!focusOn());
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !focusOn() || body.classList.contains("writer-full")) return;
    if (e.target.closest && e.target.closest("input, textarea")) return;     // Esc there closes the comment or the name field
    setFocus(false);
  });

  // ---- keep the read-outs current ----
  const renderAll = () => { renderCounts(); renderLegend(); };
  writer.onDocOpened(() => { readStatus(); renderAll(); refreshListSoon(); });
  setInterval(renderAll, 1500);       // text the assistant added arrives without a status change
  readStatus(); renderAll(); refreshList();
  window.wrenDocBar = { setFocus, focused: focusOn, noteRestore: (when) => { restoreFrom = when; } };
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", m9DocBar); else m9DocBar();
