// Lessons page: renders the session the server holds and sends the player's
// moves back. The server is the only source of truth. This file keeps
// nothing it cannot rebuild from GET /api/lessons/state, and every long-lived
// resource it opens (the event stream, terminals, widget iframes, the timer
// tick) has exactly one owner that closes it.

import { slateNode } from "./lessons-slate.js?v=les29";

const cfg = window.vesselConfig || {};
const $ = (id) => document.getElementById(id);
const MAX_ENTRIES = 400;
const HISTORY_PAGE = 100;
const CHARACTER_TAB = "Character";
const HERE_TAB = "Here";
const SLATE_TAB = "Slate";
const IDE_TAB = "Editor";
const ATLAS_MAP = "_atlas";

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: fine */ } },
};

(() => {
  let theme = "system";
  try { theme = localStorage.getItem("vw_theme") || "system"; } catch { /* default */ }
  if (theme !== "system") document.documentElement.setAttribute("data-theme", theme);
})();

const state = {
  session: null, seq: 0, firstSeq: null, panels: new Map(), atlas: { places: [], here: null, goal: null }, sheet: { sheet: {}, skills: [] },
  tab: store.get("lessons_tab", null), unseen: new Set(), es: null,
};

// --- text: escaped first, then a small markdown subset; never raw HTML ---

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function inline(s) {
  return s
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(\-\u2014]|&quot;)\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?=[\s).,;:!?\-\u2014]|&quot;|$)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<s>$1</s>")
    .replace(/\{([a-z]+):([^{}\n]+)\}/g, (m, name, body) => (EFFECTS.has(name) ? effect(name, body) : m));
}

// {effect:text}. The text is already escaped and may hold inline tags, so
// per-letter effects split it into tags, entities and characters, and number
// only the characters. Long runs keep the look without the per-letter motion.
const EFFECTS = new Set(["jitter", "wave", "glow", "flicker", "whisper", "shout", "ink", "caps", "fade", "redact"]);
const PER_LETTER = new Set(["jitter", "wave"]);
const PER_LETTER_MAX = 80;
function effect(name, body) {
  if (name === "redact") return `<span class="fx fx-redact" tabindex="0" title="Hidden; focus to read">${body}</span>`;
  const bits = body.match(/<[^>]+>|&[#a-z0-9]+;|[\s\S]/gi) || [];
  if (!PER_LETTER.has(name) || bits.length > PER_LETTER_MAX) return `<span class="fx fx-${name}">${body}</span>`;
  let i = 0;
  const inner = bits.map((b) => (b[0] === "<" || /^\s$/.test(b) ? b : `<span style="--i:${i++}">${b}</span>`)).join("");
  return `<span class="fx fx-${name}">${inner}</span>`;
}

// Paragraph forms on top of the inline ones: "## " a chapter heading,
// "> " an epigraph or a read-aloud passage, "---" a scene break.
function block(p) {
  if (p === "---") return `<hr class="break">`;
  if (p.startsWith("## ")) return `<h3 class="chapter">${inline(p.slice(3))}</h3>`;
  if (p.startsWith("&gt; ")) return `<blockquote>${inline(p.replace(/^&gt; ?/gm, "")).replace(/\n/g, "<br>")}</blockquote>`;
  return `<p>${inline(p).replace(/\n/g, "<br>")}</p>`;
}

// Equations: $$...$$ is a display line, $...$ is inline (no space inside the dollars, so prices
// survive). They are lifted out before escaping and typeset afterwards by typeset().
const MATH = /\$\$([^$]+?)\$\$|\$(?![\s$])([^$\n]*?[^\s$])\$/g;
const MARK = /\uE000(\d+)\uE001/g;
const texNode = ({ tex, display }) => `<span class="tex${display ? " tex-display" : ""}" data-tex="${esc(tex.trim())}">${esc(tex.trim())}</span>`;

function md(text) {
  const maths = [];
  const parts = text.split(/```[a-z0-9]*\n?/i);
  return parts.map((part, i) => {
    if (i % 2) return `<pre>${esc(part).replace(/\n$/, "")}</pre>`;
    const bare = part.replace(MATH, (m, d, inl) => { maths.push({ tex: d ?? inl, display: d != null }); return `\uE000${maths.length - 1}\uE001`; });
    return esc(bare).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map(block).join("")
      .replace(MARK, (m, n) => texNode(maths[n]));
  }).join("");
}

let mathlib = null;
function typeset() {
  const todo = [...document.querySelectorAll(".tex:not([data-done])")];
  if (!todo.length) return;
  mathlib ??= import("./vendor/mathlive/mathlive.min.mjs");
  mathlib.then((m) => {
    for (const el of todo) {
      el.dataset.done = "1";
      try { el.innerHTML = m.convertLatexToMarkup(el.dataset.tex, { defaultMode: "math" }); }
      catch { el.textContent = el.dataset.tex; }
    }
  }).catch(() => { mathlib = null; });
}
let typesetting = false;
new MutationObserver(() => {
  if (typesetting) return;
  typesetting = true;
  requestAnimationFrame(() => { typesetting = false; typeset(); });
}).observe(document.body, { childList: true, subtree: true });

// --- network ---

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail || detail; } catch { /* not json */ }
    throw new Error(detail);
  }
  return res.json();
}

function connect() {
  if (state.es) state.es.close();
  const es = new EventSource(`api/lessons/stream?after=${state.seq}`);
  state.es = es;
  es.onopen = () => { document.body.dataset.conn = "live"; };
  es.onerror = () => { document.body.dataset.conn = "down"; };
  es.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === "event") {
      if (!state.session || msg.session !== state.session.id) return reload();
      if (msg.prev > state.seq) return reload();      // an event went missing: start from the snapshot
      onEvent(msg.event, true);
    } else if (msg.type === "session" || msg.type === "reset") {
      reload();
    } else if (msg.type === "sheet") {
      state.sheet = msg.sheet;
      if (state.tab === CHARACTER_TAB) renderPanels();
    } else if (msg.type === "presence") {
      setPresence(msg.players);
    } else if (msg.type === "commons") {
      addCommons(msg.message, true);
    }
  };
}

let reloading = null;
function reload() {
  if (!reloading) reloading = load().finally(() => { reloading = null; });
  return reloading;
}

async function load() {
  const s = await api("api/lessons/state");
  closeAllTerminals();
  closeAllMaps();
  state.session = s.session;
  state.seq = s.seq;
  setLook(s.look);
  state.atlas = s.atlas || { places: [], here: null, goal: null };
  state.sheet = s.sheet;
  state.panels = new Map(s.panels.map((p) => [p.id, p]));
  state.unseen.clear();
  $("entries").replaceChildren();
  $("ooc-log").replaceChildren();
  $("commons-log").replaceChildren();
  for (const m of s.commons || []) addCommons(m, false);
  setPresence(s.presence || []);
  state.firstSeq = s.events.length ? s.events[0].seq : null;
  $("earlier").hidden = !(state.firstSeq > 1);
  for (const e of s.events) onEvent(e, false);
  renderHeader();
  renderPanels();
  renderWhere();
  scrollToEnd(true);
  connect();
}

// --- the lesson's look (the assistant picks it) and the reader's type (the player does) ---

function setLook(look) { document.body.dataset.look = look || "plain"; }

const FONTS = {
  look: { name: "The lesson's own", stack: "" },
  book: { name: "Book", stack: '"EB Garamond", "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
  classic: { name: "Classic", stack: 'Georgia, "Times New Roman", "DejaVu Serif", serif' },
  humanist: { name: "Humanist", stack: 'Optima, Candara, "Segoe UI", "Noto Sans", "DejaVu Sans", sans-serif' },
  plain: { name: "Plain", stack: "system-ui, -apple-system, sans-serif" },
  typewriter: { name: "Typewriter", stack: '"American Typewriter", "Courier Prime", "Courier New", "Nimbus Mono PS", monospace' },
};
const SIZES = [0.9, 1, 1.12, 1.25, 1.4];
const type = { font: "look", size: 1, ...store.get("lessons_type", {}) };

function applyType() {
  const font = FONTS[type.font] || FONTS.look;
  const root = document.body.style;
  if (font.stack) root.setProperty("--story-font", font.stack); else root.removeProperty("--story-font");
  root.setProperty("--story-scale", String(type.size));
  store.set("lessons_type", type);
}

function typeMenu() {
  const menu = $("type-menu");
  const fonts = Object.entries(FONTS).map(([k, f]) =>
    `<button type="button" role="menuitemradio" data-font="${k}" aria-checked="${type.font === k}"${f.stack ? ` style="font-family:${esc(f.stack)}"` : ""}>${esc(f.name)}</button>`).join("");
  menu.innerHTML = `<div class="type-fonts">${fonts}</div><div class="type-size"><button type="button" data-size="-1" aria-label="Smaller text">A&minus;</button>`
    + `<span>${Math.round(type.size * 100)}%</span><button type="button" data-size="1" aria-label="Larger text">A+</button></div>`;
}

$("type-btn").addEventListener("click", (ev) => {
  ev.stopPropagation();
  const menu = $("type-menu");
  const open = menu.hidden;
  menu.hidden = !open;
  $("type-btn").setAttribute("aria-expanded", String(open));
  if (open) typeMenu();
});
$("type-menu").addEventListener("click", (ev) => {
  ev.stopPropagation();
  const b = ev.target.closest("button");
  if (!b) return;
  if (b.dataset.font) type.font = b.dataset.font;
  if (b.dataset.size) {
    const at = SIZES.indexOf(type.size);
    type.size = SIZES[clampN((at < 0 ? 1 : at) + Number(b.dataset.size), 0, SIZES.length - 1)];
  }
  applyType();
  typeMenu();
});
document.addEventListener("click", () => { if (!$("type-menu").hidden) { $("type-menu").hidden = true; $("type-btn").setAttribute("aria-expanded", "false"); } });
applyType();

// --- header ---

function renderHeader() {
  const s = state.session;
  const live = s && s.status === "active";
  $("title").textContent = s ? s.title : "No lesson running";
  $("subtitle").textContent = s ? [s.world, s.objective && `Goal: ${s.objective}`, !live && (s.status === "paused" ? "paused" : "ended")].filter(Boolean).join(" · ")
    : `Ask ${cfg.assistant || "the assistant"} to start one.`;
  document.title = s ? `${s.title} · Lessons` : "Lessons";
  $("act-input").disabled = !live;
  $("ooc-input").disabled = !live;
}

// --- events ---

function onEvent(e, live) {
  if (e.seq <= state.seq && live) return;
  if (live) state.seq = e.seq;
  switch (e.kind) {
    case "panel":
      if (!live) return;          // the state snapshot already holds every panel
      if (e.data.op === "remove") removePanel(e.data.id);
      else if (e.data.op === "patch") setPanel({ ...state.panels.get(e.data.panel.id), ...e.data.panel });
      else setPanel(e.data.panel);
      return;
    case "sheet":
      if (live) {
        state.sheet = { sheet: e.data.sheet, skills: mergeSkills(state.sheet.skills, e.data.earned) };
        if (state.tab === CHARACTER_TAB) renderPanels();
      }
      if (e.data.earned && e.data.earned.length) {
        addEntry(entryNode(e, "note", esc(`Learned: ${e.data.earned.map((k) => `${k.name} (level ${k.level})`).join(", ")}`)), live);
      }
      return;
    case "ooc": case "ooc_in":
      addOoc(e);
      if (live && e.kind === "ooc") {
        showOoc(true);
        if ($("ooc").classList.contains("folded")) $("ooc").querySelector(".unread").hidden = false;
      }
      return;
    case "shell":
      return;
    case "look":
      if (live) setLook(e.data.look);   // the snapshot carries the current look
      return;
    case "atlas":
      if (live) { state.atlas = e.data; atlasChanged(); }
      return;
    case "start": case "narration": case "input":
      addEntry(renderHistoric(e), live); return;
    case "action": {
      const p = state.panels.get(e.data.panel);
      if (p && p.widget === "html") return;   // a widget's own moves (steps, bumps, hand-ins) are not story
      addEntry(entryNode(e, "note", esc(`You used ${p ? p.title : e.data.panel}`)), live); return;
    }
    case "summary":
      addEntry(renderHistoric(e), live);
      if (live && state.session) { state.session.status = "ended"; renderHeader(); }
      return;
  }
}

function mergeSkills(skills, earned) {
  const by = new Map(skills.map((k) => [k.name, k]));
  for (const k of earned || []) by.set(k.name, k);
  return [...by.values()];
}

function entryNode(e, cls, htmlText) {
  const el = document.createElement("div");
  el.className = `e e-${cls}`;
  el.dataset.seq = e.seq;
  el.innerHTML = htmlText;
  return el;
}

function addEntry(node, live) {
  const box = $("entries");
  const stick = atBottom();
  box.append(node);
  if (box.childElementCount > MAX_ENTRIES && (stick || !live)) {
    while (box.childElementCount > MAX_ENTRIES) box.firstElementChild.remove();
    state.firstSeq = Number(box.firstElementChild.dataset.seq);
    $("earlier").hidden = false;
  }
  if (live && stick) scrollToEnd();
}

const atBottom = () => { const s = $("scroll"); return s.scrollHeight - s.scrollTop - s.clientHeight < 80; };
function scrollToEnd(force) { const s = $("scroll"); if (force || atBottom()) s.scrollTop = s.scrollHeight; requestAnimationFrame(() => { s.scrollTop = s.scrollHeight; }); }

$("earlier").addEventListener("click", async () => {
  if (!state.session || !state.firstSeq) return;
  const btn = $("earlier");
  btn.disabled = true;
  try {
    const { events } = await api(`api/lessons/history?session=${encodeURIComponent(state.session.id)}&before=${state.firstSeq}&limit=${HISTORY_PAGE}`);
    const scroller = $("scroll");
    const from = scroller.scrollHeight;
    const frag = document.createDocumentFragment();
    for (const e of events) {
      const node = renderHistoric(e);
      if (node) frag.append(node);
    }
    $("entries").prepend(frag);
    if ($("entries").childElementCount > MAX_ENTRIES * 3) { btn.hidden = true; return; }
    scroller.scrollTop += scroller.scrollHeight - from;
    if (events.length) state.firstSeq = events[0].seq;
    btn.hidden = !events.length || events[0].seq <= 1;
  } catch (err) {
    btn.textContent = `Could not load: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

function renderHistoric(e) {
  switch (e.kind) {
    case "start": return entryNode(e, "note", esc(`Lesson begins: ${e.data.title}`));
    case "narration": {
      const style = (e.data && e.data.style) || "narration";
      const who = e.data && e.data.speaker ? `<span class="who">${esc(e.data.speaker)}</span>` : "";
      return entryNode(e, style, who + md(e.body));
    }
    case "input": return entryNode(e, "input", esc(e.body));
    case "summary": return entryNode(e, "summary", md(e.body));
    default: return null;
  }
}

// --- the player's line, with recall of earlier lines ---

const recallLines = store.get("lessons_lines", []);
let recallAt = recallLines.length;

$("act").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const input = $("act-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  sendLine(text);
});

async function sendLine(text) {
  const input = $("act-input");
  if (input.disabled) return;
  if (recallLines[recallLines.length - 1] !== text) { recallLines.push(text); recallLines.splice(0, recallLines.length - 50); store.set("lessons_lines", recallLines); }
  recallAt = recallLines.length;
  try { await api("api/lessons/input", { text, channel: "world" }); } catch (err) { input.value = text; flashError(input, err); }
}

// Enter sends; Shift+Enter makes a new line. The boxes grow with what is typed.
function multiline(input, form) {
  const grow = () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight + 2, 160)}px`; };
  input.addEventListener("input", grow);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", () => requestAnimationFrame(grow));
  return grow;
}
multiline($("act-input"), $("act"));
multiline($("ooc-input"), $("ooc-form"));

$("act-input").addEventListener("keydown", (ev) => {
  if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
  if (ev.target.value.includes("\n")) return;      // inside a multi-line draft the arrows move the caret
  ev.preventDefault();
  recallAt = Math.max(0, Math.min(recallLines.length, recallAt + (ev.key === "ArrowUp" ? -1 : 1)));
  ev.target.value = recallLines[recallAt] || "";
});

function flashError(input, err) {
  input.setCustomValidity(err.message);
  input.reportValidity();
  setTimeout(() => input.setCustomValidity(""), 2500);
}

// --- side chat ---

function addOoc(e) {
  const el = document.createElement("div");
  el.className = `ooc-msg ${e.kind === "ooc" ? "them" : "me"}`;
  el.innerHTML = md(e.body);
  const log = $("ooc-log");
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.append(el);
  while (log.childElementCount > 200) log.firstElementChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}

function showOoc(show) {
  $("ooc").hidden = !show;
  $("ooc-toggle").setAttribute("aria-pressed", String(show));
  store.set("lessons_ooc", show);
  if (show) { const log = $("ooc-log"); log.scrollTop = log.scrollHeight; }
}

function foldOoc(folded) {
  const box = $("ooc");
  box.classList.toggle("folded", folded);
  box.querySelector(".float-fold").setAttribute("aria-expanded", String(!folded));
  box.querySelector(".float-fold").innerHTML = folded ? "&#43;" : "&minus;";
  if (!folded) { box.querySelector(".unread").hidden = true; const log = $("ooc-log"); log.scrollTop = log.scrollHeight; }
  store.set("lessons_ooc_folded", folded);
}

$("ooc").querySelector(".float-fold").addEventListener("click", () => foldOoc(!$("ooc").classList.contains("folded")));
$("ooc").querySelector(".float-head").addEventListener("dblclick", (ev) => { if (!ev.target.closest("button")) foldOoc(!$("ooc").classList.contains("folded")); });
$("ooc-toggle").addEventListener("click", () => showOoc($("ooc").hidden));
$("ooc").querySelector(".float-close").addEventListener("click", () => showOoc(false));
$("ooc-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("ooc-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  try { await api("api/lessons/input", { text, channel: "ooc" }); } catch (err) { input.value = text; flashError(input, err); }
});

// --- floating windows: drag by the head, resize by the grip, kept on screen ---

const floats = new Set();

function makeFloating(el, key) {
  const saved = key && store.get(`lessons_float_${key}`, null);
  if (saved) Object.assign(el.style, { left: `${saved.x}px`, top: `${saved.y}px`, width: `${saved.w}px`, height: `${saved.h}px`, right: "auto", bottom: "auto" });
  const head = el.querySelector(".float-head");
  const grip = el.querySelector(".float-grip");
  const persist = () => {
    if (!key) return;
    const r = el.getBoundingClientRect();
    store.set(`lessons_float_${key}`, { x: r.left, y: r.top, w: r.width, h: r.height });
  };
  const drag = (ev, mode) => {
    if (ev.button !== 0 || (mode === "move" && ev.target.closest("button"))) return;
    ev.preventDefault();
    raise(el);
    const r = el.getBoundingClientRect();
    const sx = ev.clientX, sy = ev.clientY;
    const target = ev.currentTarget;
    target.setPointerCapture(ev.pointerId);
    const move = (m) => {
      if (mode === "move") {
        el.style.left = `${clampN(r.left + m.clientX - sx, 0, innerWidth - 60)}px`;
        el.style.top = `${clampN(r.top + m.clientY - sy, 0, innerHeight - 40)}px`;
      } else {
        el.style.width = `${Math.max(256, r.width + m.clientX - sx)}px`;
        el.style.height = `${Math.max(160, r.height + m.clientY - sy)}px`;
      }
      el.style.right = el.style.bottom = "auto";
      if (mode === "move") { el.style.left ||= `${r.left}px`; } else { el.style.left = `${r.left}px`; el.style.top = `${r.top}px`; }
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      persist();
      el.dispatchEvent(new Event("floatresize"));
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };
  head.addEventListener("pointerdown", (ev) => drag(ev, "move"));
  grip.addEventListener("pointerdown", (ev) => drag(ev, "size"));
  el.addEventListener("pointerdown", () => raise(el));
  floats.add(el);
  keepOnScreen(el);
  return () => floats.delete(el);
}

const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function raise(el) { for (const f of floats) f.classList.toggle("front", f === el); }
function keepOnScreen(el) {
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  if (r.left > innerWidth - 60 || r.top > innerHeight - 40 || r.left < 0 || r.top < 0) {
    el.style.left = `${clampN(r.left, 0, Math.max(0, innerWidth - r.width))}px`;
    el.style.top = `${clampN(r.top, 0, Math.max(0, innerHeight - r.height))}px`;
    el.style.right = el.style.bottom = "auto";
  }
}
let resizeQueued = false;
addEventListener("resize", () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => { resizeQueued = false; for (const f of floats) keepOnScreen(f); });
});

makeFloating($("ooc"), "ooc");
showOoc(store.get("lessons_ooc", true));
foldOoc(store.get("lessons_ooc_folded", false));

// --- the sheet: tabs and panels ---

function tabsInUse() {
  const tabs = [];
  if (state.atlas.places.length) tabs.push(HERE_TAB);
  for (const p of sortedPanels()) if (!tabs.includes(p.tab)) tabs.push(p.tab);
  tabs.push(SLATE_TAB, CHARACTER_TAB);
  if (cfg.ide) tabs.push(IDE_TAB);
  return tabs;
}

const sortedPanels = () => [...state.panels.values()].sort((a, b) => (a.order || 0) - (b.order || 0) || a.id.localeCompare(b.id));

function renderTabs() {
  const tabs = tabsInUse();
  if (!tabs.includes(state.tab)) state.tab = tabs[0];
  const nav = $("tabs");
  nav.replaceChildren(...tabs.map((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(t === state.tab));
    b.textContent = t;
    if (state.unseen.has(t) && t !== state.tab) { const c = document.createElement("span"); c.className = "count"; c.textContent = "•"; b.append(c); }
    b.addEventListener("click", () => { state.tab = t; store.set("lessons_tab", t); state.unseen.delete(t); renderPanels(); });
    return b;
  }));
}

// The editor tab keeps one iframe alive. An iframe reloads whenever it leaves the page, so the pane
// is created on first view and afterwards only hidden, never removed.
let idePane = null;

function showIde(on) {
  if (on && !idePane) {
    idePane = document.createElement("div");
    idePane.id = "ide-pane";
    const bar = document.createElement("a");
    bar.href = cfg.ide; bar.target = "_blank"; bar.rel = "noopener noreferrer";
    bar.textContent = "Open the editor in its own window";
    const frame = document.createElement("iframe");
    frame.title = "Editor";
    frame.src = cfg.ide;
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-popups-to-escape-sandbox");
    frame.allow = "clipboard-read; clipboard-write";
    frame.referrerPolicy = "no-referrer";
    idePane.append(bar, frame);
    $("panels").after(idePane);
  }
  if (idePane) idePane.hidden = !on;
  $("panels").hidden = on;
}

function renderPanels() {
  renderTabs();
  showIde(state.tab === IDE_TAB);
  if (state.tab === IDE_TAB) return;
  const box = $("panels");
  const keep = new Set();
  if (state.tab === HERE_TAB) {
    box.replaceChildren(...hereNodes());
    dropFrames(keep);
    restartTicker();
    return;
  }
  if (state.tab === SLATE_TAB) {
    box.replaceChildren(slateNode(state.session.id));
    dropFrames(keep);
    restartTicker();
    return;
  }
  if (state.tab === CHARACTER_TAB) {
    box.replaceChildren(characterPanel());
    dropFrames(keep);
    restartTicker();
    return;
  }
  const wanted = sortedPanels().filter((p) => p.tab === state.tab);
  const nodes = wanted.map((p) => { keep.add(p.id); return panelNode(p); });
  box.replaceChildren(...nodes);
  dropFrames(keep);
  restartTicker();
}

function setPanel(panel) {
  const prior = state.panels.get(panel.id);
  state.panels.set(panel.id, panel);
  if (maps.has(panel.id)) drawMap(panel.id);
  if (panel.tab !== state.tab) { state.unseen.add(panel.tab); renderTabs(); return; }
  if (!prior || prior.tab !== panel.tab || (prior.order || 0) !== (panel.order || 0)) { renderPanels(); flash(panel.id); return; }
  const old = $("panels").querySelector(`[data-panel="${CSS.escape(panel.id)}"]`);
  if (!old) { renderPanels(); return; }
  if (panel.widget === "html" && prior.widget === "html" && prior.html === panel.html) {
    updateFrameData(panel);
    old.querySelector("h2").replaceWith(panelHead(panel));
  } else {
    old.replaceWith(panelNode(panel));
  }
  restartTicker();
  flash(panel.id);
}

function removePanel(id) {
  state.panels.delete(id);
  closeTerminal(id);
  closeMap(id);
  renderPanels();
}

function flash(id) {
  const el = $("panels").querySelector(`[data-panel="${CSS.escape(id)}"]`);
  if (!el) return;
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}

function panelHead(p) {
  const h = document.createElement("h2");
  h.textContent = p.title;
  if (p.badge) { const b = document.createElement("span"); b.className = "badge"; b.textContent = p.badge; h.append(b); }
  return h;
}

function panelNode(p) {
  const card = document.createElement("section");
  card.className = "panel";
  card.dataset.panel = p.id;
  const body = document.createElement("div");
  body.className = "body";
  try { body.append(WIDGETS[p.widget](p)); } catch (err) { body.textContent = `This panel could not be drawn: ${err.message}`; }
  card.append(panelHead(p), body);
  return card;
}

const asItems = (d) => (Array.isArray(d) ? d : d && Array.isArray(d.items) ? d.items : []);
const STATE_MARK = { locked: "▪", spent: "·", active: "▸", new: "•" };

const WIDGETS = {
  list(p) {
    const ul = document.createElement("ul");
    ul.className = "w-list";
    for (const raw of asItems(p.data)) {
      const it = typeof raw === "string" ? { label: raw } : raw || {};
      const li = document.createElement("li");
      if (it.state) li.dataset.state = it.state;
      li.dataset.key = it.id || it.label || "";
      li.innerHTML = `<span class="mark">${esc(it.icon || STATE_MARK[it.state] || "–")}</span><span class="label">${inline(esc(it.label ?? ""))}</span>`
        + (it.sub ? `<span class="sub">${inline(esc(it.sub))}</span>` : "");
      ul.append(li);
    }
    if (!ul.childElementCount) ul.innerHTML = `<li><span class="mark">–</span><span class="label">Nothing yet</span></li>`;
    return ul;
  },
  kv(p) {
    const dl = document.createElement("dl");
    dl.className = "w-kv";
    const pairs = Array.isArray(p.data) ? p.data : Object.entries(p.data || {});
    for (const [k, v] of pairs) {
      const dt = document.createElement("dt"); dt.textContent = k;
      const dd = document.createElement("dd"); dd.textContent = typeof v === "string" ? v : JSON.stringify(v);
      dl.append(dt, dd);
    }
    return dl;
  },
  text(p) {
    const div = document.createElement("div");
    div.className = "e";
    div.innerHTML = md(typeof p.data === "string" ? p.data : (p.data && p.data.text) || "");
    return div;
  },
  tree(p) {
    const build = (nodes) => {
      const ul = document.createElement("ul");
      for (const n of nodes || []) {
        const node = typeof n === "string" ? { name: n } : n || {};
        const li = document.createElement("li");
        li.innerHTML = esc(node.name ?? "") + (node.note ? ` <span class="note">${esc(node.note)}</span>` : "");
        if (node.children && node.children.length) li.append(build(node.children));
        ul.append(li);
      }
      return ul;
    };
    const ul = build(Array.isArray(p.data) ? p.data : [p.data].filter(Boolean));
    ul.className = "w-tree";
    return ul;
  },
  gauge(p) {
    const d = p.data || {};
    const max = Number(d.max) || 100, value = clampN(Number(d.value) || 0, 0, max);
    const div = document.createElement("div");
    div.className = "w-gauge";
    div.innerHTML = `<div class="track" role="meter" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}" aria-label="${esc(d.label || p.title)}"><div class="fill" style="width:${(value / max) * 100}%"></div></div>`
      + `<div class="nums"><span>${esc(d.label || "")}</span><span>${value} / ${max}</span></div>`;
    return div;
  },
  timer(p) {
    const d = p.data || {};
    const div = document.createElement("div");
    div.className = "w-timer";
    const ends = d.ends_at ? Date.parse(d.ends_at) : NaN;
    div.dataset.ends = Number.isNaN(ends) ? "" : String(ends);
    div.dataset.label = d.label || "";
    tickOne(div);
    return div;
  },
  log(p) {
    const pre = document.createElement("pre");
    pre.className = "w-log";
    pre.textContent = asItems(p.data).map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n");
    requestAnimationFrame(() => { pre.scrollTop = pre.scrollHeight; });
    return pre;
  },
  html(p) { return frameFor(p); },
  map(p) { return mapNode(p); },
  notes(p) {
    const ta = document.createElement("textarea");
    ta.className = "w-notes";
    ta.spellcheck = false;
    ta.placeholder = "Your notes. Saved as you type.";
    ta.value = typeof p.data === "string" ? p.data : "";
    let timer = null;
    const save = () => {
      clearTimeout(timer); timer = null;
      const text = ta.value;
      const panel = state.panels.get(p.id);
      if (!panel || panel.data === text) return;
      panel.data = text;
      api("api/lessons/notes", { panel: p.id, text }).catch((err) => flashError(ta, err));
    };
    ta.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(save, 1200); });
    ta.addEventListener("blur", save);
    return ta;
  },
  shell(p) {
    const div = document.createElement("div");
    div.className = "w-shell";
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = p.shell.label || "Jack in";
    b.addEventListener("click", () => openTerminal(p.id));
    const where = document.createElement("div");
    where.className = "where";
    where.textContent = `${p.shell.user ? `${p.shell.user}@` : ""}${p.shell.container}`;
    div.append(b, where);
    return div;
  },
};

// --- the map: rooms on a grid that fill in as the player explores, with
// markers for what is in them. Only what he has reached or seen is ever in
// the data. Small, the panel shows the area around him; expanded, a floating
// window shows all of it and can be panned and zoomed. A marker can point at
// a panel (and an item in it): pressing it brings that entry up on the sheet.

const CELL = 72, ROOM_W = 52, ROOM_H = 32, PAD = 24;
const NEAR = { dx: 2, dy: 1 };
const maps = new Map();     // panel id -> the expanded window: { el, view, unfloat }

// A map is drawn from a map panel's data or, for ATLAS_MAP, from the atlas.
function mapSource(id) {
  if (id === ATLAS_MAP) return state.atlas.places.length ? { title: "The map", widget: "map", data: atlasMap() } : null;
  return state.panels.get(id);
}

function atlasMap() {
  const w = state.atlas, known = new Set(w.places.map((p) => p.id)), seen = new Set();
  const links = [], markers = [];
  for (const p of w.places) {
    for (const x of p.exits || []) {
      const key = [p.id, x.to].sort().join(" ");
      if (x.hidden || !known.has(x.to) || seen.has(key)) continue;
      seen.add(key);
      links.push([p.id, x.to, x.by === "sea" ? "sea" : "land"]);
    }
    for (const th of p.things || []) markers.push({ room: p.id, ...th });
  }
  return { rooms: w.places, links, markers, here: w.here, goal: w.goal };
}

function mapModel(p) {
  const d = p.data || {};
  const rooms = (Array.isArray(d.rooms) ? d.rooms : []).filter((r) => r && typeof r.id === "string" && Number.isInteger(r.x) && Number.isInteger(r.y));
  const at = new Map(rooms.map((r) => [r.id, r]));
  const markers = Array.isArray(d.markers) ? d.markers.filter((m) => m && at.has(m.room)) : [];
  const links = (Array.isArray(d.links) ? d.links : []).filter((l) => Array.isArray(l) && at.has(l[0]) && at.has(l[1]));
  return { title: p.title, rooms, at, markers, links, here: at.get(d.here), goal: at.get(d.goal) };
}

function mapExtent(m) {
  const xs = m.rooms.map((r) => r.x * CELL), ys = m.rooms.map((r) => r.y * CELL);
  const x = Math.min(...xs) - ROOM_W / 2 - PAD, y = Math.min(...ys) - ROOM_H / 2 - PAD;
  return { x, y, w: Math.max(...xs) - Math.min(...xs) + ROOM_W + 2 * PAD, h: Math.max(...ys) - Math.min(...ys) + ROOM_H + 2 * PAD + 12 };
}

// The small map frames the rooms next to him (two cells across, one up or
// down), whole, so nothing is cut at the edge; the rest waits in the window.
function nearView(m) {
  if (!m.here) return mapExtent(m);
  const near = m.rooms.filter((r) => r === m.goal || (Math.abs(r.x - m.here.x) <= NEAR.dx && Math.abs(r.y - m.here.y) <= NEAR.dy));
  return mapExtent({ ...m, rooms: near });
}

// Neighbouring rooms sit one CELL apart, so a long name would run into the next one's.
const roomLabel = (name) => (name.length > 12 ? name.slice(0, 11).trimEnd() + "…" : name);

function mapSvg(m, v) {
  const byRoom = new Map();
  m.markers.forEach((mk, i) => { if (!byRoom.has(mk.room)) byRoom.set(mk.room, []); byRoom.get(mk.room).push(i); });
  const links = m.links.map(([a, b, kind]) => {
    const ra = m.at.get(a), rb = m.at.get(b);
    return `<line class="link${kind === "sea" ? " sea" : ""}" x1="${ra.x * CELL}" y1="${ra.y * CELL}" x2="${rb.x * CELL}" y2="${rb.y * CELL}"/>`;
  }).join("");
  const rooms = m.rooms.map((r) => {
    const cx = r.x * CELL, cy = r.y * CELL;
    const cls = ["room", r === m.here && "here", r === m.goal && "goal", r.seen && !r.visited && r !== m.here && "seen"].filter(Boolean).join(" ");
    const dots = (byRoom.get(r.id) || []).slice(0, 6).map((i, k) => {
      const mk = m.markers[i], mx = cx - ROOM_W / 2 + 8 + (k % 3) * 15, my = cy - 4 + Math.floor(k / 3) * 11;
      return `<g class="marker${mk.kind ? ` m-${esc(String(mk.kind))}` : ""}" data-m="${i}" tabindex="0" role="button" aria-label="${esc(mk.label || "marker")}">`
        + `<circle cx="${mx}" cy="${my}" r="4.5"/>${mk.glyph ? `<text x="${mx}" y="${my + 2.2}" class="glyph">${esc(String(mk.glyph).slice(0, 2))}</text>` : ""}<title>${esc(mk.label || "")}</title></g>`;
    }).join("");
    const you = (r === m.here ? `<circle class="you" cx="${cx + ROOM_W / 2 - 6}" cy="${cy - ROOM_H / 2 + 6}" r="3"/>` : "")
      + (r === m.goal ? `<rect class="goal-ring" x="${cx - ROOM_W / 2 - 4}" y="${cy - ROOM_H / 2 - 4}" width="${ROOM_W + 8}" height="${ROOM_H + 8}" rx="7"/>` : "");
    return `<g class="${cls}"><rect x="${cx - ROOM_W / 2}" y="${cy - ROOM_H / 2}" width="${ROOM_W}" height="${ROOM_H}" rx="4"/>`
      + `<text class="name" x="${cx}" y="${cy + ROOM_H / 2 + 12}">${esc(roomLabel(r.name || r.id))}<title>${esc(r.name || r.id)}</title></text>${you}${dots}</g>`;
  }).join("");
  return `<svg class="map-svg" viewBox="${v.x} ${v.y} ${v.w} ${v.h}" role="img" aria-label="${esc(m.title)}">${links}${rooms}</svg>`;
}

function bindMarkers(root, m) {
  const pick = (g) => {
    const mk = m.markers[Number(g.dataset.m)];
    if (!mk) return;
    for (const o of root.querySelectorAll(".marker.on")) o.classList.remove("on");
    g.classList.add("on");
    root.querySelector(".map-note").innerHTML = `<strong>${inline(esc(mk.label || ""))}</strong>${mk.note ? ` ${inline(esc(mk.note))}` : ""}`;
    if (mk.ref && mk.ref.panel) openRef(mk.ref);
  };
  root.addEventListener("click", (ev) => { const g = ev.target.closest(".marker"); if (g) { ev.stopPropagation(); pick(g); } });
  root.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const g = ev.target.closest(".marker");
    if (g) { ev.preventDefault(); pick(g); }
  });
}

function mapNode(p) {
  const m = mapModel(p);
  const wrap = document.createElement("div");
  wrap.className = "w-map";
  if (!m.rooms.length) { wrap.innerHTML = `<p class="map-empty">Nothing charted yet.</p>`; return wrap; }
  const hidden = m.rooms.length - m.rooms.filter((r) => inView(r, nearView(m))).length;
  wrap.innerHTML = `<div class="map-frame" title="Expand the map">${mapSvg(m, nearView(m))}</div>`
    + `<div class="map-foot"><p class="map-note" aria-live="polite">${m.here ? `You are at <strong>${esc(m.here.name || m.here.id)}</strong>.` : ""}`
    + `${m.goal && m.goal !== m.here ? ` Bound for <strong>${esc(m.goal.name || m.goal.id)}</strong>.` : ""}</p>`
    + `<button type="button" class="map-expand">${hidden > 0 ? `Expand (${hidden} more)` : "Expand"}</button></div>`;
  bindMarkers(wrap, m);
  const id = p.id || ATLAS_MAP;
  wrap.querySelector(".map-expand").addEventListener("click", () => openMap(id));
  wrap.querySelector(".map-frame").addEventListener("click", () => openMap(id));
  return wrap;
}

const inView = (r, v) => r.x * CELL > v.x && r.x * CELL < v.x + v.w && r.y * CELL > v.y && r.y * CELL < v.y + v.h;

function openMap(id) {
  const open = maps.get(id);
  if (open) { raise(open.el); return; }
  const p = mapSource(id);
  if (!p || p.widget !== "map") return;
  const el = $("map-tpl").content.firstElementChild.cloneNode(true);
  document.body.append(el);
  const w = { el, view: null, unfloat: makeFloating(el, `map_${id}`) };
  maps.set(id, w);
  el.querySelector(".float-close").addEventListener("click", () => closeMap(id));
  el.querySelector(".map-fit").addEventListener("click", () => { w.view = null; drawMap(id); });
  el.querySelector(".map-here").addEventListener("click", () => {
    const m = mapModel(mapSource(id));
    if (m.here) { const v = w.view || mapExtent(m); w.view = { ...v, x: m.here.x * CELL - v.w / 2, y: m.here.y * CELL - v.h / 2 }; drawMap(id); }
  });
  el.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMap(id); });
  panZoom(el.querySelector(".map-body"), w, id);
  drawMap(id);
  raise(el);
}

function drawMap(id) {
  const w = maps.get(id), p = mapSource(id);
  if (!w) return;
  if (!p || p.widget !== "map") { closeMap(id); return; }
  const m = mapModel(p);
  w.el.querySelector(".map-title").textContent = p.title;
  const body = w.el.querySelector(".map-body");
  if (!m.rooms.length) { body.innerHTML = `<p class="map-empty">Nothing charted yet.</p>`; return; }
  body.innerHTML = mapSvg(m, w.view || mapExtent(m)) + `<p class="map-note" aria-live="polite"></p>`;
  if (!body.dataset.bound) { bindMarkersLive(body, id); body.dataset.bound = "1"; }
}

// The expanded body is redrawn in place, so its marker handlers read the
// current panel each time instead of closing over one drawing's model.
function bindMarkersLive(body, id) {
  const proxy = { get markers() { return mapModel(mapSource(id) || {}).markers; } };
  bindMarkers(body, proxy);
}

function panZoom(body, w, id) {
  const view = () => w.view || mapExtent(mapModel(mapSource(id)));
  const apply = (v) => { w.view = v; const svg = body.querySelector("svg"); if (svg) svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); };
  body.addEventListener("wheel", (ev) => {
    const svg = body.querySelector("svg");
    if (!svg) return;
    ev.preventDefault();
    const v = view(), r = svg.getBoundingClientRect();
    const f = ev.deltaY > 0 ? 1.15 : 1 / 1.15;
    const nw = clampN(v.w * f, 2 * CELL, 40 * CELL), k = nw / v.w;
    const px = v.x + ((ev.clientX - r.left) / r.width) * v.w, py = v.y + ((ev.clientY - r.top) / r.height) * v.h;
    apply({ x: px - (px - v.x) * k, y: py - (py - v.y) * k, w: nw, h: v.h * k });
  }, { passive: false });
  body.addEventListener("pointerdown", (ev) => {
    const svg = body.querySelector("svg");
    if (!svg || ev.button !== 0 || ev.target.closest(".marker")) return;
    const v0 = view(), r = svg.getBoundingClientRect(), sx = ev.clientX, sy = ev.clientY;
    const scale = Math.max(v0.w / r.width, v0.h / r.height);
    body.setPointerCapture(ev.pointerId);
    body.classList.add("panning");
    const move = (m) => apply({ ...v0, x: v0.x - (m.clientX - sx) * scale, y: v0.y - (m.clientY - sy) * scale });
    const up = () => {
      body.classList.remove("panning");
      body.removeEventListener("pointermove", move);
      body.removeEventListener("pointerup", up);
      body.removeEventListener("pointercancel", up);
    };
    body.addEventListener("pointermove", move);
    body.addEventListener("pointerup", up);
    body.addEventListener("pointercancel", up);
  });
}

function closeMap(id) {
  const w = maps.get(id);
  if (!w) return;
  maps.delete(id);
  w.unfloat();
  w.el.remove();
}

function closeAllMaps() { for (const id of [...maps.keys()]) closeMap(id); }

// --- where he is: the Here tab and the strip of exits and actions above the line ---

const place = (id) => state.atlas.places.find((p) => p.id === id);
const placeName = (id) => (place(id) || {}).name || id;

function atlasChanged() {
  if (state.tab === HERE_TAB) renderPanels();
  else { state.unseen.add(HERE_TAB); renderTabs(); }
  drawMap(ATLAS_MAP);
  renderWhere();
}

function exitLabel(x) { return x.label || (place(x.to) ? placeName(x.to) : "somewhere unseen"); }
function exitLine(x) { return place(x.to) ? `go to ${placeName(x.to)}` : `go ${x.label || x.to}`; }

function hereNodes() {
  const here = place(state.atlas.here);
  const nodes = [];
  const card = document.createElement("section");
  card.className = "panel here-card";
  const body = document.createElement("div");
  body.className = "body";
  if (!here) {
    body.innerHTML = `<p class="map-empty">Nowhere yet.</p>`;
  } else {
    const goal = state.atlas.goal && state.atlas.goal !== here.id ? place(state.atlas.goal) : null;
    body.innerHTML = `<div class="e here-desc">${md(here.desc || "")}</div>`
      + (goal ? `<p class="here-goal">Bound for <strong>${esc(goal.name)}</strong></p>` : "");
    const things = here.things || [];
    if (things.length) {
      const ul = document.createElement("ul");
      ul.className = "w-list here-things";
      things.forEach((th) => {
        const li = document.createElement("li");
        if (th.kind) li.dataset.kind = th.kind;
        li.innerHTML = `<span class="mark">${th.kind === "person" ? "☺" : th.kind === "danger" ? "!" : th.kind === "clue" ? "?" : "•"}</span>`
          + `<span class="label">${th.ref ? `<button type="button" class="linkish">${inline(esc(th.label))}</button>` : inline(esc(th.label))}</span>`
          + (th.note ? `<span class="sub">${inline(esc(th.note))}</span>` : "");
        if (th.ref) li.querySelector("button").addEventListener("click", () => openRef(th.ref));
        ul.append(li);
      });
      body.append(subhead("Here"), ul);
    }
    const doing = choices(here);
    if (doing) body.append(subhead("You can"), doing);
  }
  card.append(panelHead({ title: here ? here.name : "Where you are" }), body);
  nodes.push(card);
  if (state.atlas.places.length) nodes.push(panelNode({ id: ATLAS_MAP, title: "The map", widget: "map", data: atlasMap() }));
  return nodes;
}

function subhead(text) { const h = document.createElement("h3"); h.className = "here-sub"; h.textContent = text; return h; }

function choices(here) {
  const exits = (here.exits || []).filter((x) => !x.hidden), acts = here.actions || [];
  if (!exits.length && !acts.length) return null;
  const div = document.createElement("div");
  div.className = "choices";
  for (const x of exits) div.append(choice(exitLabel(x), exitLine(x), "exit", x.by));
  for (const a of acts) div.append(choice(a, a, "act"));
  return div;
}

function choice(label, line, kind, by) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `choice c-${kind}${by === "sea" ? " c-sea" : ""}`;
  b.textContent = kind === "exit" ? `${by === "sea" ? "⛵" : "→"} ${label}` : label;
  b.title = line;
  b.addEventListener("click", () => sendLine(line));
  return b;
}

function renderWhere() {
  const strip = $("where");
  const here = place(state.atlas.here);
  if (!here) { strip.hidden = true; strip.replaceChildren(); return; }
  strip.hidden = false;
  const name = document.createElement("button");
  name.type = "button";
  name.className = "where-name";
  name.textContent = here.name;
  name.title = "Show where you are";
  name.addEventListener("click", () => { state.tab = HERE_TAB; store.set("lessons_tab", HERE_TAB); state.unseen.delete(HERE_TAB); renderPanels(); });
  const doing = choices(here);
  strip.replaceChildren(name, ...(doing ? [doing] : []));
}

function openRef(ref) {
  const target = state.panels.get(ref.panel);
  if (!target) return;
  if (state.tab !== target.tab) { state.tab = target.tab; store.set("lessons_tab", target.tab); state.unseen.delete(target.tab); renderPanels(); }
  const el = $("panels").querySelector(`[data-panel="${CSS.escape(ref.panel)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  flash(ref.panel);
  if (!ref.item) return;
  const li = [...el.querySelectorAll("li[data-key]")].find((n) => n.dataset.key === ref.item);
  if (li) { li.classList.remove("picked"); void li.offsetWidth; li.classList.add("picked"); }
}

function characterPanel() {
  const wrap = document.createElement("div");
  wrap.style.display = "contents";
  const sheet = state.sheet.sheet || {};
  wrap.append(panelNode({ id: "_sheet", title: cfg.character || "Character", widget: "kv",
    data: Object.keys(sheet).length ? sheet : { status: "a blank sheet" } }));
  wrap.append(panelNode({ id: "_skills", title: "Skills", widget: "list",
    data: (state.sheet.skills || []).map((k) => ({ label: k.name, sub: `level ${k.level}${k.note ? ` · ${k.note}` : ""}`, icon: "★" })) }));
  return wrap;
}

// --- timers: one tick for all of them, only while any is showing ---

let ticker = null;
function tickOne(el) {
  if (!el.dataset.ends) { el.textContent = "--:--"; return; }
  const left = Math.max(0, Math.round((Number(el.dataset.ends) - Date.now()) / 1000));
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
  el.textContent = `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
  el.classList.toggle("done", left === 0);
}
function restartTicker() {
  const any = $("panels").querySelector(".w-timer[data-ends]:not([data-ends=''])");
  if (any && !ticker) ticker = setInterval(() => { const ts = $("panels").querySelectorAll(".w-timer"); if (!ts.length) { clearInterval(ticker); ticker = null; return; } ts.forEach(tickOne); }, 1000);
  if (!any && ticker) { clearInterval(ticker); ticker = null; }
}

// --- custom widgets: the assistant's own HTML, sandboxed with no way out ---
// sandbox="allow-scripts" without allow-same-origin gives the frame an opaque
// origin: no cookies, no API calls as the player, no reach into this page. It
// talks only through postMessage, and only these three messages are honoured.

const frames = new Map();   // panel id -> iframe

function frameDoc(p) {
  const css = getComputedStyle(document.documentElement);
  const vars = ["--paper", "--ink", "--ink-soft", "--hair", "--accent", "--side", "--sel", "--ok", "--bad"]
    .map((v) => `${v}:${css.getPropertyValue(v).trim() || "inherit"}`).join(";");
  const data = JSON.stringify(p.data ?? null).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>:root{${vars}}html,body{margin:0;background:transparent;color:var(--ink);font:13px/1.4 system-ui,sans-serif}body{display:flow-root}button{font:inherit;color:inherit;background:var(--side);border:1px solid var(--hair);border-radius:4px;padding:.25rem .5rem;cursor:pointer}button:hover{border-color:var(--accent)}</style>
<script>
(function(){
  var lesson = window.lesson = { data: ${data}, onData: null,
    act: function (value) { parent.postMessage({ lesson: "action", value: value }, "*"); } };
  addEventListener("message", function (e) {
    if (e.source !== parent || !e.data || e.data.lesson !== "data") return;
    lesson.data = e.data.data;
    if (typeof lesson.onData === "function") lesson.onData(lesson.data);
  });
  var last = 0;
  function size() { var h = Math.ceil(document.body.getBoundingClientRect().height); if (h !== last) { last = h; parent.postMessage({ lesson: "height", px: h }, "*"); } }
  addEventListener("load", function () {
    size(); new ResizeObserver(size).observe(document.body);
    parent.postMessage({ lesson: "ready" }, "*");
  });
})();
</script></head><body>${p.html}</body></html>`;
}

function frameFor(p) {
  let f = frames.get(p.id);
  if (f && f.dataset.html === p.html) { updateFrameData(p); return f; }
  f = document.createElement("iframe");
  f.className = "w-html";
  f.setAttribute("sandbox", "allow-scripts");
  f.setAttribute("referrerpolicy", "no-referrer");
  f.title = p.title;
  f.dataset.panel = p.id;
  f.dataset.html = p.html;
  f.srcdoc = frameDoc(p);
  // srcdoc loads once. A second load means the widget navigated itself away,
  // out from under its CSP; such a frame is torn down, not trusted.
  let loads = 0;
  f.addEventListener("load", () => {
    if (++loads < 2) return;
    frames.delete(p.id);
    const note = document.createElement("p");
    note.className = "e-system";
    note.textContent = "This widget tried to leave its sandbox and was closed.";
    f.replaceWith(note);
  });
  frames.set(p.id, f);
  return f;
}

function updateFrameData(p) {
  const f = p.id && frames.get(p.id);
  if (f && f.contentWindow) f.contentWindow.postMessage({ lesson: "data", data: p.data ?? null }, "*");
}

function dropFrames(keep) {
  for (const [id, f] of frames) if (!keep.has(id) || !f.isConnected) { f.remove(); frames.delete(id); }
}

addEventListener("message", (e) => {
  if (!e.data || typeof e.data !== "object") return;
  let panel = null;
  for (const [id, f] of frames) if (f.contentWindow === e.source) { panel = id; break; }
  if (!panel) return;
  const f = frames.get(panel);
  if (e.data.lesson === "ready") {
    // A frame (re)loads whenever its card is redrawn; hand it the data as it is now.
    updateFrameData(state.panels.get(panel) || {});
    pushOthers();
  } else if (e.data.lesson === "pos") {
    shareSpot(e.data.x, e.data.y, e.data.f);
  } else if (e.data.lesson === "height") {
    f.style.height = `${clampN(Number(e.data.px) || 0, 40, 600)}px`;
  } else if (e.data.lesson === "action") {
    api("api/lessons/action", { panel, value: e.data.value }).catch((err) => console.warn("widget action refused:", err.message));
  }
});

// --- terminals: an in-world item opens a real shell into a sandbox ---

const terminals = new Map();   // panel id -> { el, term, fit, es, ro, chain, buf, timer, resizeTimer, unfloat }

function openTerminal(id) {
  const open = terminals.get(id);
  if (open) { raise(open.el); open.term.focus(); return; }
  const p = state.panels.get(id);
  if (!p || p.widget !== "shell" || !window.Terminal) return;
  const el = $("term-tpl").content.firstElementChild.cloneNode(true);
  el.querySelector(".term-title").textContent = `${p.title} · ${p.shell.container}`;
  document.body.append(el);
  const unfloat = makeFloating(el, `term_${id}`);
  const term = new window.Terminal({ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 13, cursorBlink: true,
    scrollback: 3000, theme: { background: "#0e0f11" } });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(el.querySelector(".term-body"));
  const t = { el, term, fit, es: null, ro: null, chain: Promise.resolve(), buf: "", timer: null, unfloat, resizeTimer: null };
  terminals.set(id, t);

  const setState = (s) => { el.querySelector(".term-state").textContent = s; };
  const flush = () => {
    t.timer = null;
    const data = t.buf; t.buf = "";
    if (!data) return;
    t.chain = t.chain.then(() => api("api/lessons/shell/input", { panel: id, data })).catch((err) => setState(err.message));
  };
  term.onData((d) => { t.buf += d; if (!t.timer) t.timer = setTimeout(flush, 12); });

  const sendSize = () => {
    try { fit.fit(); } catch { return; }
    api("api/lessons/shell/resize", { panel: id, rows: term.rows, cols: term.cols }).catch(() => {});
  };
  t.ro = new ResizeObserver(() => { clearTimeout(t.resizeTimer); t.resizeTimer = setTimeout(sendSize, 120); });
  t.ro.observe(el.querySelector(".term-body"));

  const attach = () => {
    if (t.es) t.es.close();
    const es = new EventSource(`api/lessons/shell/stream?panel=${encodeURIComponent(id)}`);
    t.es = es;
    let fresh = true;
    es.onopen = () => { setState("connected"); };
    es.onerror = () => { setState("reconnecting"); };
    es.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === "out") {
        if (fresh) { term.reset(); fresh = false; sendSize(); }
        term.write(Uint8Array.from(atob(msg.b64), (c) => c.charCodeAt(0)));
      } else if (msg.type === "exit") {
        setState("exited · press a key to reopen");
      } else if (msg.type === "lagged") {
        es.close();
        setTimeout(() => { if (terminals.get(id) === t) attach(); }, 200);
      } else if (msg.type === "closed") {
        closeTerminal(id);      // the item went away or the lesson ended
      }
    };
  };
  attach();
  el.querySelector(".float-close").addEventListener("click", () => closeTerminal(id));
  term.focus();
}

function closeTerminal(id) {
  const t = terminals.get(id);
  if (!t) return;
  terminals.delete(id);
  if (t.es) t.es.close();
  if (t.ro) t.ro.disconnect();
  clearTimeout(t.timer); clearTimeout(t.resizeTimer);
  t.term.dispose();
  t.unfloat();
  t.el.remove();
}

function closeAllTerminals() { for (const id of [...terminals.keys()]) closeTerminal(id); }

// --- past lessons ---

$("history-btn").addEventListener("click", async (ev) => {
  const menu = $("history");
  const open = menu.hidden;
  menu.hidden = !open;
  ev.currentTarget.setAttribute("aria-expanded", String(open));
  if (!open) return;
  menu.innerHTML = `<div class="empty">Loading…</div>`;
  try {
    const { sessions } = await api("api/lessons/sessions");
    const current = state.session && state.session.id;
    menu.replaceChildren(...(sessions.length ? sessions.map((s) => {
      const jumpable = s.status === "active" || s.status === "paused";
      const d = document.createElement(jumpable ? "button" : "div");
      d.className = "item";
      if (jumpable) d.type = "button";
      if (s.id === current) d.classList.add("current");
      const when = new Date(s.started_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const status = s.id === current ? "here now" : { active: "running", paused: "paused" }[s.status] || s.summary.slice(0, 120);
      d.innerHTML = `<b>${esc(s.title)}</b><span>${esc([when, s.world, status].filter(Boolean).join(" · "))}</span>`;
      if (jumpable && s.id !== current) {
        d.addEventListener("click", async () => {
          d.disabled = true;
          try { await api("api/lessons/resume", { session: s.id }); menu.hidden = true; await reload(); }
          catch (err) { d.disabled = false; d.querySelector("span").textContent = err.message; }
        });
      } else if (s.id === current) {
        d.addEventListener("click", () => { menu.hidden = true; $("history-btn").setAttribute("aria-expanded", "false"); });
      }
      return d;
    }) : [Object.assign(document.createElement("div"), { className: "empty", textContent: "No lessons yet." })]));
  } catch (err) {
    menu.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
});
document.addEventListener("pointerdown", (ev) => {
  const menu = $("history");
  if (!menu.hidden && !menu.contains(ev.target) && ev.target !== $("history-btn")) {
    menu.hidden = true;
    $("history-btn").setAttribute("aria-expanded", "false");
  }
});

// A hidden tab keeps its stream; on return, make sure it is still attached.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.es && state.es.readyState === EventSource.CLOSED) connect();
});

// --- the common room: where the other player stands, and what we say to each other ---

const PRESENCE_STALE_MS = 35000;
if (cfg.editor) $("editor-link").hidden = false;
const peer = { on: Boolean(cfg.peer), here: new Map(), spot: null, timer: null };

function peerOthers() {
  const now = Date.now();
  return [...peer.here].filter(([name, p]) => name !== cfg.character && now - p.at < PRESENCE_STALE_MS)
    .map(([name, p]) => ({ name, x: p.x, y: p.y, f: p.f }));
}

function pushOthers() {
  const others = peerOthers();
  for (const f of frames.values()) if (f.contentWindow) f.contentWindow.postMessage({ lesson: "others", others }, "*");
}

function setPresence(players) {
  const now = Date.now();
  peer.here = new Map(players.map((p) => [p.name, { x: p.x, y: p.y, f: p.f, at: now - (p.age || 0) * 1000 }]));
  pushOthers();
  const names = peerOthers().map((o) => o.name);
  const who = $("commons-who");
  who.textContent = names.length ? `${names.join(", ")} here` : "nobody else here";
  who.classList.toggle("here", names.length > 0);
}

function addCommons(m, live) {
  const el = document.createElement("div");
  el.className = `commons-msg${m.name === cfg.character ? " me" : ""}`;
  const who = document.createElement("b");
  who.textContent = m.name;
  el.append(who, document.createTextNode(m.text));
  const log = $("commons-log");
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.append(el);
  while (log.childElementCount > 100) log.firstElementChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
  if (live && m.name !== cfg.character && ($("commons").hidden || $("commons").classList.contains("folded"))) {
    $("commons").querySelector(".unread").hidden = false;
    $("commons-toggle").textContent = "Common room •";
  }
}

function shareSpot(x, y, f) {
  if (!peer.on || !Number.isInteger(x) || !Number.isInteger(y)) return;
  peer.spot = { x, y, ...(typeof f === "string" ? { f } : {}) };
  // The first move goes out at once; moves in the next 100 ms collapse into one more send, so the other
  // player sees each step within a network round trip and a held key sends about ten a second.
  if (peer.timer) { peer.dirty = true; return; }
  sendSpot();
  peer.timer = setTimeout(() => {
    peer.timer = null;
    if (peer.dirty) { peer.dirty = false; shareSpot(peer.spot.x, peer.spot.y, peer.spot.f); }
  }, 100);
}

function sendSpot() {
  if (peer.spot && !document.hidden) api("api/lessons/presence", peer.spot).catch(() => {});
}

function showCommons(show) {
  $("commons").hidden = !show;
  $("commons-toggle").setAttribute("aria-pressed", String(show));
  store.set("lessons_commons", show);
  if (show) {
    $("commons").querySelector(".unread").hidden = true;
    $("commons-toggle").textContent = "Common room";
    const log = $("commons-log");
    log.scrollTop = log.scrollHeight;
  }
}

if (peer.on) {
  $("commons-toggle").hidden = false;
  makeFloating($("commons"), "commons");
  showCommons(store.get("lessons_commons", true));
  $("commons").querySelector(".float-fold").addEventListener("click", () => {
    const folded = $("commons").classList.toggle("folded");
    $("commons").querySelector(".float-fold").innerHTML = folded ? "&#43;" : "&minus;";
    if (!folded) { $("commons").querySelector(".unread").hidden = true; $("commons-toggle").textContent = "Common room"; }
  });
  $("commons-toggle").addEventListener("click", () => showCommons($("commons").hidden));
  $("commons").querySelector(".float-close").addEventListener("click", () => showCommons(false));
  $("commons-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = $("commons-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    try { await api("api/lessons/commons", { text }); } catch (err) { input.value = text; flashError(input, err); }
  });
  $("commons-input").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); $("commons-form").requestSubmit(); }
  });
  setInterval(() => { sendSpot(); pushOthers(); }, 10000);
}

reload().catch((err) => { $("title").textContent = `Could not load lessons: ${err.message}`; document.body.dataset.conn = "down"; });
