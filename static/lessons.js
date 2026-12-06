// Lessons page: renders the session the server holds and sends the player's
// moves back. The server is the only source of truth. This file keeps
// nothing it cannot rebuild from GET /api/lessons/state, and every long-lived
// resource it opens (the event stream, terminals, widget iframes, the timer
// tick) has exactly one owner that closes it.

import { slateNode } from "./lessons-slate.js?v=les29";
import { storedTheme } from "./theme.js?v=th1";

const cfg = window.vesselConfig || {};
const $ = (id) => document.getElementById(id);
const MAX_ENTRIES = 400;
const HISTORY_PAGE = 100;
const CHARACTER_TAB = "Character";
const HERE_TAB = "Here";
const SLATE_TAB = "Slate";
const IDE_TAB = "Editor";
let currentApp = "map";    // the laptop app on the stage; set from storage once the store exists

const ATLAS_MAP = "_atlas";

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: fine */ } },
};

currentApp = store.get("lessons_stage_app", "map");

(() => {
  const theme = storedTheme();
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
  return table(p) ?? `<p>${inline(p).replace(/\n/g, "<br>")}</p>`;
}

// A pipe table: a header row, a separator row (|---|:--:|---:|) and body rows. It needs the separator to be one, so a line
// that merely holds a pipe stays a paragraph, and so does one past TABLE_COLS columns or TABLE_ROWS rows (it renders as ordinary
// text, not as a page-wide grid). The text is escaped already; a cell is read as inline text, nothing more. The table carries
// the md-table class, which is what the page styles, wherever the text is shown.
const TABLE_COLS = 20, TABLE_ROWS = 200;
const cellsOf = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
function table(p) {
  const lines = p.split("\n");
  if (lines.length < 2 || !lines[0].includes("|")) return null;
  const head = cellsOf(lines[0]), rule = cellsOf(lines[1]);
  if (head.length < 2 || head.length > TABLE_COLS || rule.length !== head.length || !rule.every((c) => /^:?-+:?$/.test(c))) return null;
  const align = rule.map((c) => (c.startsWith(":") ? (c.endsWith(":") ? "c" : "l") : c.endsWith(":") ? "r" : ""));
  const cell = (tag, text, i) => `<${tag}${align[i] ? ` class="al-${align[i]}"` : ""}>${inline(text)}</${tag}>`;
  const body = lines.slice(2), end = body.findIndex((l) => !l.includes("|"));
  if ((end < 0 ? body.length : end) > TABLE_ROWS) return null;
  const rows = (end < 0 ? body : body.slice(0, end)).map((l) => { const c = cellsOf(l); return `<tr>${head.map((_, i) => cell("td", c[i] || "", i)).join("")}</tr>`; });
  const rest = end < 0 ? "" : body.slice(end).join("\n");
  return `<table class="md-table"><thead><tr>${head.map((h, i) => cell("th", h, i)).join("")}</tr></thead>${rows.length ? `<tbody>${rows.join("")}</tbody>` : ""}</table>${rest ? block(rest) : ""}`;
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
    throw Object.assign(new Error(detail), { status: res.status });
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
  setThreads(s.threads);
  setQuestions(s.questions);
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
  pushGoal();
  renderWhere();
  scrollToEnd(true);
  connect();
  const was = store.get("lessons_talk", null);
  if (was && $("talk").hidden && talk.threads.has(was)) showTalk(was, false);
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
  $("subtitle").textContent = s ? [s.world, s.objective && !stagePanel() && `Goal: ${s.objective}`, !live && (s.status === "paused" ? "paused" : "ended")].filter(Boolean).join(" · ")
    : `Ask ${cfg.assistant || "the assistant"} to start one.`;
  document.title = s ? `${s.title} · Lessons` : "Lessons";
  $("act-input").disabled = !live;
  $("ooc-input").disabled = !live;
  $("talk-input").disabled = !live;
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
    case "questions":
      if (live) setQuestions(e.data.questions);       // the snapshot carries the current cards
      return;
    case "talk":
      if (live) addTalkLine(e.data.to, { seq: e.seq, from: "you", text: e.body });
      return;
    case "exchange":
      addEntry(renderHistoric(e), live);
      return;
    case "start": case "narration": case "input":
      if (e.kind === "narration" && e.data && e.data.to) {        // a person's line in their own window: the story keeps one line for it
        if (live) addTalkLine(e.data.to, { seq: e.seq, from: "them", text: e.body, style: e.data.style, speaker: e.data.speaker, choices: e.data.choices });
        return;
      }
      addEntry(renderHistoric(e), live);
      if (live && e.kind === "narration" && document.body.classList.contains("stage") && !document.body.classList.contains("open-story")) $("story-toggle").classList.add("fresh");
      if (live && e.kind === "narration") toStage({ lesson: "story", seq: e.seq, style: (e.data && e.data.style) || "narration", speaker: (e.data && e.data.speaker) || "", text: e.body, choices: (e.data && e.data.choices) || null, ask: (e.data && e.data.ask) || "" });
      return;
    case "action": {
      const p = state.panels.get(e.data.panel);
      if (p && p.widget === "html") return;   // a widget's own moves (steps, bumps, hand-ins) are not story
      addEntry(entryNode(e, "note", esc(`You used ${p ? p.title : e.data.panel}`)), live); return;
    }
    case "summary":
      addEntry(renderHistoric(e), live);
      if (live) toStage({ lesson: "story", seq: e.seq, style: "summary", speaker: "", text: e.body });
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
      if (e.data && e.data.to) return null;
      const style = (e.data && e.data.style) || "narration";
      const who = e.data && e.data.speaker ? `<span class="who">${esc(e.data.speaker)}</span>` : "";
      return entryNode(e, style, who + md(e.body));
    }
    case "input": return entryNode(e, "input", esc(e.body));
    case "exchange": {
      const el = entryNode(e, "note", "");
      if (e.data && e.data.verb === "talk") {
        const b = document.createElement("button");
        b.type = "button"; b.className = "linkish talk-link"; b.textContent = e.body; b.title = "Open the conversation";
        b.addEventListener("click", () => showTalk(e.data.to, true));
        el.append(b);
      } else el.textContent = e.body;
      return el;
    }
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
  const walkKey = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.key);
  const maps = [...document.querySelectorAll("iframe.w-html")].filter((f) => f.contentWindow);
  if (walkKey && maps.length && !document.body.classList.contains("stage-ide") && !ev.target.value && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    ev.preventDefault();     // an empty line has no caret to move: the arrows walk the map; type a character and they are yours again
    if (!ev.repeat) for (const f of maps) f.contentWindow.postMessage({ lesson: "key", key: ev.key, down: true }, "*");
    return;
  }
  if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
  if (ev.target.value.includes("\n")) return;      // inside a multi-line draft the arrows move the caret
  ev.preventDefault();
  recallAt = Math.max(0, Math.min(recallLines.length, recallAt + (ev.key === "ArrowUp" ? -1 : 1)));
  ev.target.value = recallLines[recallAt] || "";
});

function releaseWalk(ev) {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev && ev.key)) return;
  for (const f of document.querySelectorAll("iframe.w-html")) if (f.contentWindow) f.contentWindow.postMessage({ lesson: "key", key: ev.key, down: false }, "*");
}
$("act-input").addEventListener("keyup", releaseWalk);
$("act-input").addEventListener("blur", () => { for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) releaseWalk({ key: k }); });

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
    store.set(`lessons_float_${key}`, { ...store.get(`lessons_float_${key}`, {}), x: r.left, y: r.top, w: r.width, h: r.height });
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
  for (const p of sortedPanels()) if (!isStagePanel(p) && p.id !== "laptop" && !tabs.includes(p.tab)) tabs.push(p.tab);
  tabs.push(...[SLATE_TAB, CHARACTER_TAB].filter((t) => !(cfg.tabsOff || []).includes(t)));
  if (cfg.ide && !editorOnStage()) tabs.push(IDE_TAB);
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

function ideFrame() {
  const pane = document.createElement("div");
  const bar = document.createElement("a");
  bar.href = cfg.ide; bar.target = "_blank"; bar.rel = "noopener noreferrer";
  bar.textContent = "Open the editor in its own window";
  const frame = document.createElement("iframe");
  frame.title = "Editor";
  frame.src = cfg.ide;
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-popups-to-escape-sandbox");
  frame.allow = "clipboard-read; clipboard-write";
  frame.referrerPolicy = "no-referrer";
  pane.append(bar, frame);
  return pane;
}

function showIde(on) {
  if (on && !idePane) {
    idePane = ideFrame();
    idePane.id = "ide-pane";
    $("panels").after(idePane);
  }
  if (idePane) idePane.hidden = !on;
  $("panels").hidden = on;
}

function renderPanels() {
  renderStage();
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
  const wanted = sortedPanels().filter((p) => p.tab === state.tab && !isStagePanel(p) && p.id !== "laptop");
  const nodes = wanted.map((p) => { keep.add(p.id); return panelNode(p); });
  box.replaceChildren(...nodes);
  dropFrames(keep);
  restartTicker();
}

function setPanel(panel) {
  const prior = state.panels.get(panel.id);
  state.panels.set(panel.id, panel);
  if (panel.id === "quests") pushGoal();
  if (isStagePanel(panel) || isStagePanel(prior)) { renderStage(); renderTabs(); return; }
  if (panel.id === "laptop") { syncStageView(); return; }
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
  const f = frames.get(id);
  if (f && f.parentNode === $("stage")) { f.remove(); frames.delete(id); }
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
// talks only through postMessage, and only the messages handled below are honoured.

const frames = new Map();   // panel id -> iframe

// The tile map is the stage: its frame fills the page, and the story, the sheet and the place description are drawn over or
// beside it. Only a panel built from the explorer widget gets this; every other panel stays in the sheet's tabs.
const isStagePanel = (p) => Boolean(p && p.widget === "html" && typeof p.html === "string" && p.html.includes("<!-- explorer:"));
const stagePanel = () => { for (const p of state.panels.values()) if (isStagePanel(p)) return p; return null; };

function renderStage() {
  const p = stagePanel(), box = $("stage");
  document.body.classList.toggle("stage", Boolean(p));
  $("story-toggle").hidden = $("sheet-toggle").hidden = !p;
  if (!p) { box.hidden = true; box.replaceChildren(); document.body.classList.remove("open-story", "open-sheet"); return; }
  box.hidden = false;
  measureStage();
  const f = frameFor(p);
  if (f.parentNode !== box) { if (f.parentNode) f.dataset.moved = "1"; box.replaceChildren(f); }
  syncStageView();
}

// The laptop: the stage is the laptop's screen. The map is one app; the code editor, the practice terminal and the notes (the writer)
// are others, picked from the app bar. An app is made on first view and then only hidden, so it keeps its place. On a phone the
// laptop is not drawn and the editor stays a tab of the sheet.
const apps = [
  { id: "map", label: "Map", ready: () => true },
  { id: "editor", label: "Editor", ready: () => Boolean(cfg.ide) },
  { id: "terminal", label: "Terminal", ready: () => state.panels.has("laptop") && window.Terminal },
  { id: "notes", label: "Notes", ready: () => Boolean(cfg.notes) },
];
const appPanes = new Map();   // app id -> pane element in #stage-app
function laptopOn() { return document.body.classList.contains("stage") && !document.body.classList.contains("phone") && apps.filter((a) => a.id !== "map" && a.ready()).length > 0; }
function editorOnStage() { return laptopOn() && apps[1].ready(); }

function paneFor(id) {
  let pane = appPanes.get(id);
  if (pane) return pane;
  if (id === "editor") pane = ideFrame();
  else if (id === "notes") {
    pane = notesPane();
  } else if (id === "terminal") {
    pane = document.createElement("div");
    pane.className = "term-host";
  } else return null;
  pane.dataset.app = id;
  appPanes.set(id, pane);
  $("stage-app").append(pane);
  return pane;
}

// The notes: small markdown documents, kept as files on the host. Share hands one to the teacher; the teacher never sees the rest.
function mdHtml(src) {
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out = [];
  let list = null, fence = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const lines = String(src).split("\n");
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence === null && line.trim().startsWith("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || "")) {
      closeList();
      const head = cells(line); let j = i + 2; const body = [];
      while (j < lines.length && lines[j].trim().startsWith("|")) body.push(cells(lines[j++]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      i = j - 1; continue;
    }
    if (fence !== null) { if (line.startsWith("```")) { out.push(`<pre><code>${esc(fence)}</code></pre>`); fence = null; } else fence += (fence ? "\n" : "") + line; continue; }
    if (line.startsWith("```")) { closeList(); fence = ""; continue; }
    let m;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { closeList(); out.push("<hr>"); }
    else if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) { closeList(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) { if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } const task = /^\[( |x|X)\]\s+(.*)$/.exec(m[1]); out.push(task ? `<li class="task"><input type="checkbox" disabled${task[1] === " " ? "" : " checked"}> ${inline(task[2])}</li>` : `<li>${inline(m[1])}</li>`); }
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) { if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = /^>\s?(.*)$/.exec(line))) { closeList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if (!line.trim()) closeList();
    else { closeList(); out.push(`<p>${inline(line)}</p>`); }
  }
  if (fence !== null) out.push(`<pre><code>${esc(fence)}</code></pre>`);
  closeList();
  return out.join("");
}

function notesPane() {
  const pane = document.createElement("div");
  pane.className = "notes-app";
  pane.innerHTML = `<aside class="notes-side"><div class="notes-make"><button type="button" class="notes-new">New note</button><button type="button" class="notes-newdir">New folder</button></div>
    <ul class="notes-list"></ul><button type="button" class="notes-deldir" hidden>Delete this folder</button></aside>
    <section class="notes-main"><header class="notes-bar"><input class="notes-name" aria-label="Note name; use / to put it in a folder" maxlength="200" disabled>
      <span class="notes-modes" role="group" aria-label="View"><button type="button" data-mode="edit" disabled>Edit</button><button type="button" data-mode="split" disabled>Side by side</button><button type="button" data-mode="read" disabled>Read</button></span>
      <button type="button" class="notes-share" disabled>Share with teacher</button><button type="button" class="notes-del" disabled>Delete</button>
      <span class="notes-state"></span></header>
      <div class="notes-body"><textarea class="notes-text" spellcheck="true" placeholder="Make a note, or pick one on the left." disabled></textarea><article class="notes-view" hidden></article></div></section>`;
  const q = (c) => pane.querySelector(c);
  const list = q(".notes-list"), nameIn = q(".notes-name"), text = q(".notes-text"), view = q(".notes-view"), stateEl = q(".notes-state"), main = q(".notes-main");
  let cur = null, curDir = "", timer = null, docs = [], dirs = [], mode = store.get("lessons_notes_mode", "split");
  const folded = new Set();
  if (!["edit", "split", "read"].includes(mode)) mode = "split";
  const say = (t) => { stateEl.textContent = t; };
  const dirOf = (path) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const enable = (on) => { for (const el of [nameIn, text, q(".notes-share"), q(".notes-del"), ...pane.querySelectorAll(".notes-modes button")]) el.disabled = !on; };
  const folders = () => {
    const all = new Set(dirs);
    for (const d of docs) for (let p = dirOf(d.name); p; p = dirOf(p)) all.add(p);
    return [...all].sort();
  };
  const draw = () => {
    const rows = [];
    const addDir = (parent, depth) => {
      const here = folders().filter((f) => dirOf(f) === parent);
      for (const f of here) {
        const li = document.createElement("li"), b = document.createElement("button");
        b.type = "button"; b.className = "notes-dir"; b.style.paddingLeft = `${0.55 + depth * 0.9}rem`;
        b.textContent = `${folded.has(f) ? "▸" : "▾"} ${f.slice(f.lastIndexOf("/") + 1)}`;
        b.setAttribute("aria-current", String(f === curDir && !cur));
        b.addEventListener("click", () => { if (curDir === f) { folded.has(f) ? folded.delete(f) : folded.add(f); } curDir = f; draw(); });
        li.append(b); rows.push(li);
        if (!folded.has(f)) addDir(f, depth + 1);
      }
      for (const d of docs.filter((x) => dirOf(x.name) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
        const li = document.createElement("li"), b = document.createElement("button");
        b.type = "button"; b.style.paddingLeft = `${0.55 + depth * 0.9}rem`;
        b.textContent = d.name.slice(d.name.lastIndexOf("/") + 1).replace(/\.md$/, "") + (d.shared ? " ✓" : ""); b.title = d.shared ? "Shared with the teacher" : "";
        b.setAttribute("aria-current", String(d.name === cur));
        b.addEventListener("click", () => open(d.name));
        li.append(b); rows.push(li);
      }
    };
    addDir("", 0);
    list.replaceChildren(...rows);
    q(".notes-deldir").hidden = !curDir || !!cur;
  };
  const refresh = async () => {
    try { const j = await (await fetch("api/lessons/docs")).json(); docs = j.docs || []; dirs = j.dirs || []; draw(); } catch (e) { say(e.message); }
  };
  const save = async () => {
    clearTimeout(timer); timer = null;
    if (!cur) return;
    try { await api("api/lessons/doc", { name: cur, text: text.value }); say("saved"); refresh(); } catch (e) { say(e.message); }
  };
  const show = () => {
    main.dataset.mode = mode;
    view.hidden = mode === "edit"; text.hidden = mode === "read";
    for (const b of pane.querySelectorAll(".notes-modes button")) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    if (mode !== "edit") view.innerHTML = mdHtml(text.value);
  };
  async function open(name) {
    await save();
    try {
      const r = await fetch(`api/lessons/doc?name=${encodeURIComponent(name)}`);
      if (!r.ok) throw new Error((await r.json()).detail || r.statusText);
      const d = await r.json();
      cur = d.name; curDir = dirOf(cur); text.value = d.text; nameIn.value = cur.replace(/\.md$/, ""); enable(true); show(); say(""); draw();
    } catch (e) { say(e.message); }
  }
  text.addEventListener("input", () => { say("typing…"); if (mode === "split") view.innerHTML = mdHtml(text.value); clearTimeout(timer); timer = setTimeout(save, 900); });
  for (const b of pane.querySelectorAll(".notes-modes button")) b.addEventListener("click", () => { mode = b.dataset.mode; store.set("lessons_notes_mode", mode); show(); });
  q(".notes-new").addEventListener("click", async () => {
    await save();
    let n = 1; const have = new Set(docs.map((d) => d.name));
    const at = (k) => (curDir ? `${curDir}/` : "") + `Note ${k}`;
    while (have.has(`${at(n)}.md`)) n++;
    try { await api("api/lessons/doc", { name: at(n), text: "# Note " + n + "\n\n" }); await refresh(); await open(`${at(n)}.md`); text.focus(); } catch (e) { say(e.message); }
  });
  q(".notes-newdir").addEventListener("click", async () => {
    const name = (prompt(curDir ? `New folder inside ${curDir}` : "New folder name") || "").trim();
    if (!name) return;
    try { const r = await api("api/lessons/dir", { name: (curDir ? `${curDir}/` : "") + name }); curDir = r.name; folded.delete(curDir); await refresh(); say("folder made"); } catch (e) { say(e.message); }
  });
  q(".notes-deldir").addEventListener("click", async () => {
    if (!curDir || !confirm(`Delete the folder ${curDir}? Only an empty folder can go.`)) return;
    try { await api("api/lessons/dir/delete", { name: curDir }); curDir = dirOf(curDir); say("folder deleted"); refresh(); } catch (e) { say(e.message); }
  });
  nameIn.addEventListener("change", async () => {
    if (!cur) return;
    try { const old = cur; await save(); const r = await api("api/lessons/doc", { rename_from: old, name: nameIn.value }); cur = r.name || nameIn.value.trim().replace(/\.md$/i, "") + ".md"; curDir = dirOf(cur); nameIn.value = cur.replace(/\.md$/, ""); say("renamed"); refresh(); } catch (e) { say(e.message); nameIn.value = cur.replace(/\.md$/, ""); }
  });
  q(".notes-share").addEventListener("click", async () => {
    if (!cur) return;
    await save();
    try { await api("api/lessons/doc/share", { name: cur }); say("shared with the teacher"); refresh(); } catch (e) { say(e.message); }
  });
  q(".notes-del").addEventListener("click", async () => {
    if (!cur || !confirm(`Delete ${cur}?`)) return;
    try { await api("api/lessons/doc/delete", { name: cur }); cur = null; text.value = ""; nameIn.value = ""; enable(false); say("deleted"); refresh(); } catch (e) { say(e.message); }
  });
  show();
  refresh().then(() => { if (!cur) (docs.length ? open(docs[0].name) : q(".notes-new").click()); });     // never a screen of dead controls: open the newest note, or start the first
  return pane;
}

function syncStageView() {
  const b = document.body, on = laptopOn();
  const usable = apps.filter((a) => a.ready());
  if (!usable.some((a) => a.id === currentApp)) currentApp = "map";
  const shown = on ? currentApp : "map";
  $("apps").hidden = !on;
  $("apps").replaceChildren(...usable.map((a) => {
    const btn = document.createElement("button");
    btn.type = "button"; btn.textContent = a.label; btn.dataset.app = a.id;
    btn.setAttribute("aria-pressed", String(a.id === shown));
    btn.addEventListener("click", () => pickApp(a.id));
    return btn;
  }));
  const inApp = on && shown !== "map";
  if (inApp) {
    const pane = paneFor(shown);
    if (shown === "terminal" && !terminals.has("laptop")) openTerminal("laptop", pane);
    for (const [id, el] of appPanes) el.hidden = id !== shown;
  }
  $("stage-app").hidden = !inApp;
  b.classList.toggle("stage-ide", inApp);
  b.dataset.app = inApp ? shown : "map";
}

function pickApp(id) {
  currentApp = id;
  store.set("lessons_stage_app", id);
  syncStageView();
  renderTabs();
  if (id !== "map" && !document.body.classList.contains("open-story")) openDrawer("story");     // the app on the left, the story beside it on the right
  const focusable = id === "terminal" ? null : $("stage-app").querySelector(`[data-app="${id}"] iframe`);
  if (focusable) focusable.focus();
  else if (id === "terminal" && terminals.get("laptop")) terminals.get("laptop").term.focus();
}

let wasPhone = null;
new MutationObserver(() => {
  const phone = document.body.classList.contains("phone");
  if (wasPhone !== null && phone !== wasPhone) renderPanels();
  wasPhone = phone;
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

// The story and the sheet open over the stage, one at a time. Esc closes whichever is open.
function openDrawer(which) {
  const b = document.body, was = b.classList.contains(`open-${which}`);
  const toggle = $(`${which}-toggle`), panel = $(which === "story" ? "scroll" : "sheet");
  b.classList.remove("open-story", "open-sheet");
  if (!was) b.classList.add(`open-${which}`);
  $("story-toggle").setAttribute("aria-pressed", String(b.classList.contains("open-story")));
  $("sheet-toggle").setAttribute("aria-pressed", String(b.classList.contains("open-sheet")));
  if (!was && which === "story") { $("story-toggle").classList.remove("fresh"); scrollToEnd(true); }
  if (!was) { panel.tabIndex = -1; panel.focus({ preventScroll: true }); } else toggle.focus({ preventScroll: true });
}
$("story-toggle").addEventListener("click", () => openDrawer("story"));
$("sheet-toggle").addEventListener("click", () => openDrawer("sheet"));
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || !document.body.classList.contains("stage")) return;
  if (document.body.classList.contains("open-story") || document.body.classList.contains("open-sheet")) { ev.preventDefault(); openDrawer(document.body.classList.contains("open-story") ? "story" : "sheet"); }
});

const measureStage = () => {
  const root = document.documentElement.style;
  root.setProperty("--bar-h", `${$("bar").offsetHeight}px`);
  root.setProperty("--act-h", `${$("act").offsetHeight + ($("story-question").hidden ? 0 : $("story-question").offsetHeight)}px`);     // the story's question card sits over the line
};
new ResizeObserver(measureStage).observe($("bar"));
new ResizeObserver(measureStage).observe($("act"));
new ResizeObserver(measureStage).observe($("story-question"));
new MutationObserver(() => toStage({ lesson: "stage", on: true, pad: document.body.classList.contains("phone"), paper: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(), style: store.get("lessons_style", "pixel16") })).observe(document.body, { attributes: true, attributeFilter: ["class"] });
new MutationObserver(() => toStage({ lesson: "stage", on: true, pad: document.body.classList.contains("phone"), paper: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(), style: store.get("lessons_style", "pixel16") })).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });

// The goal line over the map: the quest in hand, else the lesson's own objective.
const questItems = () => {
  const q = state.panels.get("quests");
  const raw = q && Array.isArray(q.data) ? q.data : q && q.data && Array.isArray(q.data.items) ? q.data.items : [];
  return raw.filter(Boolean).map((i) => (typeof i === "string" ? { label: i, icon: "" } : i));
};
const questLabel = (i) => String(i.label || i.text || i.title || "");
const questDone = (i) => i.icon === "✓" || i.state === "spent" || i.state === "done";
function currentGoal() {
  const items = questItems().filter((i) => questLabel(i));
  const open = items.find((i) => i.icon === "◐") || items.find((i) => !questDone(i));
  return open ? questLabel(open) : (state.session && state.session.objective) || "";
}
function questCount() { const items = questItems(); return { done: items.filter(questDone).length, total: items.length }; }
const pushGoal = () => toStage({ lesson: "goal", text: currentGoal(), ...questCount() });

function toStage(msg) {
  const p = stagePanel(), f = p && frames.get(p.id);
  if (f && f.contentWindow) f.contentWindow.postMessage(msg, "*");
}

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
    if (f.dataset.moved) { delete f.dataset.moved; return; }      // the page itself moved the frame: a reload is expected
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

function updateFrameData(p, force) {
  const f = p.id && frames.get(p.id);
  if (!f || !f.contentWindow) return;
  const sig = JSON.stringify(p.data ?? null);
  if (!force && f.dataset.sig === sig) return;            // nothing new for the widget: do not make it redraw and save again
  f.dataset.sig = sig;
  f.contentWindow.postMessage({ lesson: "data", data: p.data ?? null }, "*");
}

function dropFrames(keep) {
  for (const [id, f] of frames) if ((!keep.has(id) && f.parentNode !== $("stage")) || !f.isConnected) { f.remove(); frames.delete(id); }
}

addEventListener("message", (e) => {
  if (!e.data || typeof e.data !== "object") return;
  let panel = null;
  for (const [id, f] of frames) if (f.contentWindow === e.source) { panel = id; break; }
  if (!panel) return;
  const f = frames.get(panel);
  if (e.data.lesson === "ready") {
    // A frame (re)loads whenever its card is redrawn; hand it the data as it is now.
    updateFrameData(state.panels.get(panel) || {}, true);
    if (isStagePanel(state.panels.get(panel))) { f.contentWindow.postMessage({ lesson: "stage", on: true, pad: document.body.classList.contains("phone"), paper: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(), style: store.get("lessons_style", "pixel16") }, "*"); pushGoal(); }
    pushOthers();
  } else if (e.data.lesson === "style") {
    if (["pixel16", "vga", "flat"].includes(e.data.name)) store.set("lessons_style", e.data.name);
  } else if (e.data.lesson === "escape") {
    for (const w of ["story", "sheet"]) if (document.body.classList.contains(`open-${w}`)) { openDrawer(w); const sp = stagePanel(), sf = sp && frames.get(sp.id); if (sf) sf.focus(); break; }
  } else if (e.data.lesson === "open") {
    // the goal strip on the map opens the sheet on a tab (the quest log); only a tab that exists is honoured
    const tab = String(e.data.tab || "");
    if (tabsInUse().includes(tab)) { state.tab = tab; store.set("lessons_tab", tab); state.unseen.delete(tab); renderPanels(); }
    if (document.body.classList.contains("phone")) { const nav = document.querySelector('#phone-nav [data-screen="info"]'); if (nav) nav.click(); }
    else if (!document.body.classList.contains("open-sheet")) openDrawer("sheet");
  } else if (e.data.lesson === "pos") {
    shareSpot(e.data.x, e.data.y, e.data.f);
  } else if (e.data.lesson === "height") {
    f.style.height = `${clampN(Number(e.data.px) || 0, 40, 600)}px`;
  } else if (e.data.lesson === "prefill") {
    // "Ask something else" in a conversation: the story box opens with the person's name, ready for the player's own question
    const box = $("act-input");
    if (box) { if (!document.body.classList.contains("open-story") && document.body.classList.contains("stage")) openDrawer("story"); box.value = String(e.data.text || "").slice(0, 120); box.focus(); box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new Event("input")); }
  } else if (e.data.lesson === "action") {
    api("api/lessons/action", { panel, value: e.data.value }).catch((err) => console.warn("widget action refused:", err.message));
  } else if (e.data.lesson === "talkto" && typeof e.data.id === "string") {
    setFace(e.data.id, e.data.portrait, e.data.color);
    openTalk(e.data.id);
  } else if (e.data.lesson === "portrait" && typeof e.data.id === "string") {
    setFace(e.data.id, e.data.src, null);
    if (talk.who === e.data.id) renderTalk();
  }
});

// --- conversations: a window per person, each with its own thread (see backend/extensions/lessontalk.py) ---
// What is typed here goes to POST api/lessons/talk; their answers come back as narrations with "to" set, scripted at once or
// from the assistant speaking as them, and land in their thread. Only one window shows; switching keeps every thread.

const talk = { who: null, threads: new Map(), faces: new Map(), topics: new Map(), waiting: null, unread: new Set(), picks: 0 };
const PORTRAIT = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

function worldThing(id) {
  const d = (stagePanel() || {}).data;
  for (const f of (d && (d.floors || [d])) || []) for (const t of f.things || []) if (t && t.id === id) return t;
  return null;
}

function talkName(id) {
  const t = worldThing(id);
  if (t && t.name) return t.name;
  const spoke = [...(talk.threads.get(id) || [])].reverse().find((l) => l.speaker);
  return spoke ? spoke.speaker : id;
}

function setFace(id, src, color) {
  const was = talk.faces.get(id) || {};
  if (was.src && was.src.startsWith("api/")) return;            // the world's portrait stands over the sprite
  if (typeof src === "string" && src.length < 200000 && PORTRAIT.test(src)) talk.faces.set(id, { ...was, src });
  else if (color) talk.faces.set(id, { ...was, color: String(color).slice(0, 40) });
}

function setThreads(threads) {
  talk.threads = new Map(Object.entries(threads || {}).filter(([, v]) => Array.isArray(v)));
  if (!$("talk").hidden) renderTalk();
}

function showTalk(id, focus) {
  if (!id) return;
  talk.who = id;
  talk.unread.delete(id);
  desk.active = waitingOn(id) ? "question" : "ask";
  desk.talkView = !waitingOn(id);
  const t = worldThing(id);
  if (t && typeof t.portrait === "string" && /^[\w-]+\.(png|jpg|webp|gif)$/.test(t.portrait)) {      // the world's own picture of them
    talk.faces.set(id, { ...talk.faces.get(id), src: `api/lessons/portrait?id=${encodeURIComponent(id)}&v=${encodeURIComponent(t.portrait)}` });
  } else if (!(talk.faces.get(id) || {}).src) toStage({ lesson: "portrait", id });
  $("talk").hidden = false;
  raise($("talk"));
  keepOnScreen($("talk"));
  store.set("lessons_talk", id);
  renderTalk();
  const typable = $("talk-input").getClientRects().length > 0;       // not while a narrow window shows the Question view: the input is not on screen
  if (focus && typable && !$("talk-input").disabled && !document.body.classList.contains("phone")) $("talk-input").focus();     // on a phone the keyboard waits for a tap
}

async function openTalk(id) {
  showTalk(id, true);
  try {
    const r = await api("api/lessons/talk", { to: id });
    talk.topics.set(id, r.topics || []);
    if (talk.who === id) renderTalk();
  } catch (err) {
    if (!/one at a time/.test(err.message)) talkNotice(err.message);
  }
}

function closeTalk() {
  $("talk").hidden = true;
  store.set("lessons_talk", null);
  const sp = stagePanel(), sf = sp && frames.get(sp.id);
  if (sf) sf.focus();
}

function talkNotice(text) {
  const p = document.createElement("p");
  p.className = "talk-typing";
  p.textContent = text;
  $("talk-log").append(p);
}

function addTalkLine(id, line) {
  if (!id) return;
  const lines = talk.threads.get(id) || [];
  if (lines.some((l) => l.seq === line.seq)) return;
  lines.push(line);
  lines.splice(0, Math.max(0, lines.length - 120));
  talk.threads.set(id, lines);
  if (line.from === "them") {
    if (talk.waiting === id) talk.waiting = null;
    if ($("talk").hidden) { showTalk(id, false); return; }     // they spoke up: their window comes forward, without taking the keys
    if (talk.who !== id) talk.unread.add(id);
  }
  if (talk.who === id) renderTalk(); else renderTalkPeople();
}

function talkLine(l, name) {
  const el = document.createElement("div");
  if (l.from === "you") {
    el.className = "talk-msg me";
    el.innerHTML = esc(l.text || "").replace(/\n/g, "<br>");
  } else {
    el.className = `talk-msg ${l.speaker || l.style === "dialogue" ? "them" : "scene"}`;
    el.innerHTML = (l.speaker && l.speaker !== name ? `<b>${esc(l.speaker)}</b>` : "") + md(String(l.text || ""));
  }
  return el;
}

function renderTalk() {
  const id = talk.who;
  if (!id) return;
  const name = talkName(id), face = talk.faces.get(id) || {};
  $("talk-name").textContent = name;
  $("talk").setAttribute("aria-label", `Conversation with ${name}`);
  $("talk-input").placeholder = `Say something to ${name}`;
  const fc = $("talk-face");
  fc.replaceChildren();
  fc.style.background = face.src ? "" : face.color || "";
  if (face.src) { const img = new Image(); img.src = face.src; img.alt = ""; fc.append(img); }
  else fc.textContent = name.replace(/^(?:the|dr|ms|mr|mrs|prof|professor)\.?\s+/i, "").charAt(0).toUpperCase();
  const lines = talk.threads.get(id) || [];
  const log = $("talk-log");
  log.replaceChildren(...lines.map((l) => talkLine(l, name)));
  if (!lines.length) talkNotice(`You have not spoken with ${name} yet.`);
  if (talk.waiting === id) talkNotice(`${name} is thinking\u2026`);
  log.scrollTop = log.scrollHeight;
  renderTalkChoices(id, lines);
  renderQuestions();
}

// Their topics are the desk's Ask tab: the choices on their last line if it has some, else their own standing topics.
function renderTalkChoices(id, lines) {
  const box = $("talk-choices");
  const last = lines[lines.length - 1];
  const picks = last && last.from === "them" && Array.isArray(last.choices) && last.choices.length ? last.choices : talk.topics.get(id) || [];
  const shown = $("talk-input").disabled ? [] : picks.slice(0, 8);
  talk.picks = shown.length;
  box.replaceChildren(...shown.map((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = c.label;
    b.addEventListener("click", async () => {
      for (const x of box.querySelectorAll("button")) x.disabled = true;
      desk.talkView = true;         // on a narrow screen the answer is in the conversation
      try {
        const r = await api("api/lessons/talk", { to: id, choose: c.id, label: c.label });
        talk.topics.set(id, r.topics || []);
      } catch (err) { talkNotice(err.message); }
      if (talk.who === id) renderTalk();
    });
    return b;
  }));
}

function renderTalkPeople() {
  const nav = $("talk-people");
  const others = [...talk.threads.entries()].filter(([id, l]) => id !== talk.who && l.length)
    .sort((a, b) => (b[1][b[1].length - 1].seq || 0) - (a[1][a[1].length - 1].seq || 0)).slice(0, 6);
  nav.replaceChildren(...others.map(([id]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = talkName(id);
    b.classList.toggle("unread", talk.unread.has(id));
    b.classList.toggle("asking", waitingOn(id));
    b.title = `Talk to ${talkName(id)}`;
    b.addEventListener("click", () => showTalk(id, true));
    return b;
  }));
  nav.hidden = !others.length;
}

$("talk-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("talk-input"), text = input.value.trim(), id = talk.who;
  if (!text || !id) return;
  input.value = "";
  desk.talkView = true;         // on a narrow screen a line sent brings the conversation back
  renderDesk();
  try {
    const r = await api("api/lessons/talk", { to: id, text });
    talk.topics.set(id, r.topics || []);
    const lines = talk.threads.get(id) || [];
    const answered = lines.some((l) => l.from === "them" && l.seq > r.seq);
    if (!r.scripted && !answered) {
      talk.waiting = id;
      setTimeout(() => { if (talk.waiting === id) { talk.waiting = null; if (talk.who === id) renderTalk(); } }, 120000);
    }
    if (talk.who === id) renderTalk();
  } catch (err) { input.value = text; flashError(input, err); }
});
multiline($("talk-input"), $("talk-form"));
$("talk-input").addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeTalk(); } });
$("talk").querySelector(".float-close").addEventListener("click", closeTalk);
{
  // The window used to hold one pane. A size remembered from then is widened once, to the width of two.
  const saved = store.get("lessons_float_talk", null);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  if (saved && !saved.panes) store.set("lessons_float_talk", { ...saved, w: Math.max(saved.w || 0, 44 * rem), panes: true });
}
makeFloating($("talk"), "talk");

// --- the desk: the right-hand pane of a conversation window, a set of tabs ---
// Each tab is data: an id, a label, the panel it shows, whether it exists now, and an optional marker. A later tab (a quiz,
// a test) is one more entry in deskTabs. Where the window is too narrow for two panes, the conversation and the tabs become
// views behind a segmented switch (Talk | Ask | Question), and the same markers show on it.

const NARROW_REM = 34;          // below this width a window is a single pane
const desk = { active: "ask", folded: store.get("lessons_desk_folded", false) === true, talkView: true, narrow: false, seen: new Map() };
const deskTabs = [
  { id: "ask", label: "Ask", panel: $("desk-ask"), exists: () => talk.picks > 0, marker: () => false },
  { id: "question", label: "Question", panel: $("desk-question"), exists: () => !!talk.who && (asking.held.has(talk.who) || asking.cards.has(talk.who)), marker: () => !!talk.who && waitingOn(talk.who) },
];

// A strip of tab buttons with roving focus: arrows, Home and End move between them. `selected` may be none (a folded desk
// selects nothing, since its panel is hidden); the first tab then takes the tab stop.
function paintTabs(strip, items, selected, onSelect) {
  const focused = strip.contains(document.activeElement) ? document.activeElement.dataset.tab : null;
  const stop = items.some((t) => t.id === selected) ? selected : items.length ? items[0].id : null;
  strip.replaceChildren(...items.map((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = `${strip.id}-${t.id}`;
    b.dataset.tab = t.id;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(t.id === selected));
    b.setAttribute("aria-controls", t.panelId);
    b.tabIndex = t.id === stop ? 0 : -1;
    b.innerHTML = `<span class="desk-initial" aria-hidden="true">${esc(t.label.charAt(0))}</span><span class="desk-label">${esc(t.label)}</span>`
      + (t.marker ? '<span class="desk-dot" role="img" aria-label="waiting"></span>' : "");
    b.addEventListener("click", () => onSelect(t.id));
    return b;
  }));
  const back = focused && strip.querySelector(`[data-tab="${focused}"]`);
  if (back) back.focus();
}

function tabKeys(strip) {
  strip.addEventListener("keydown", (ev) => {
    const tabs = [...strip.querySelectorAll('[role="tab"]')];
    const at = tabs.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    const to = ev.key === "Home" ? 0 : ev.key === "End" ? tabs.length - 1 : step && at >= 0 ? (at + step + tabs.length) % tabs.length : -1;
    if (to < 0) return;
    ev.preventDefault();
    const id = tabs[to].dataset.tab;
    tabs[to].click();
    const now = strip.querySelector(`[data-tab="${id}"]`);
    if (now) now.focus();
  });
}

function selectDeskTab(id) {
  if (desk.folded && !desk.narrow) { desk.folded = false; store.set("lessons_desk_folded", false); }
  desk.active = id;
  desk.talkView = false;
  renderDesk();
}

function selectView(id) {
  if (id === "talk") desk.talkView = true;
  else { desk.talkView = false; desk.active = id; }
  renderDesk();
}

// Where the tabs are drawn depends on the layout: the desk's own strip in two panes, the Talk | Ask | Question switch in one.
// A panel is labelled by the tab that is on screen, and a tab is selected only while its panel is shown.
function renderDesk() {
  const here = deskTabs.filter((t) => t.exists());
  if (here.length && !here.some((t) => t.id === desk.active)) desk.active = here[0].id;
  const root = $("talk"), pane = $("talk-desk-pane"), convo = $("talk-convo");
  const rail = desk.folded && !desk.narrow;
  const switcher = desk.narrow && here.length > 0;
  const strip = switcher ? "talk-views" : "talk-tabs";
  const view = switcher && !desk.talkView ? desk.active : "talk";
  const shown = !rail && (!switcher || view !== "talk");
  const item = (t) => ({ id: t.id, label: t.label, panelId: t.panel.id, marker: t.marker() });
  root.classList.toggle("narrow", desk.narrow);
  root.dataset.view = view;
  pane.hidden = !here.length;
  pane.classList.toggle("folded", rail);
  for (const t of deskTabs) {
    t.panel.hidden = !(shown && here.includes(t) && t.id === desk.active);
    t.panel.setAttribute("aria-labelledby", `${strip}-${t.id}`);
  }
  if (switcher) { convo.setAttribute("role", "tabpanel"); convo.setAttribute("aria-labelledby", "talk-views-talk"); }
  else { convo.removeAttribute("role"); convo.removeAttribute("aria-labelledby"); }
  paintTabs($("talk-tabs"), here.map(item), shown ? desk.active : null, selectDeskTab);
  const views = $("talk-views");
  views.hidden = !switcher;
  if (switcher) paintTabs(views, [{ id: "talk", label: "Talk", panelId: "talk-convo", marker: false }, ...here.map(item)], view, selectView);
  else views.replaceChildren();
  const fold = $("talk-fold");
  fold.setAttribute("aria-expanded", String(!rail));
  fold.setAttribute("aria-label", rail ? "Unfold the desk" : "Fold the desk");
  fold.title = fold.getAttribute("aria-label");
  fold.textContent = rail ? "‹" : "›";
  const onQuestion = shown && here.some((t) => t.id === "question") && desk.active === "question";
  $("talk-wait").hidden = !talk.who || !waitingOn(talk.who) || onQuestion;      // the tab's dot says it while the Question tab is in view; the title says it when it is not
}

// Whether the player is typing: a text field has the keys, or a line is half written in the story, side chat or conversation box.
function typing() {
  const a = document.activeElement;
  if (a && a.matches("textarea, input:not([type=radio]):not([type=checkbox]):not([type=button]):not([type=submit]):not([type=range])")) return true;
  return ["act-input", "ooc-input", "talk-input"].some((id) => $(id).value.trim());
}

// A question newly open for a person: for the one showing, the desk goes to the Question tab; for another, whose window is
// closed or on someone else, that window is brought up on Question without the keys. Where the window fills the screen (a phone,
// a narrow window), a player typing in any text field is not taken out of it: the marker says it instead. Returns that person
// when there is one.
function noteNewQuestions() {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const holdBack = (document.body.classList.contains("phone") || innerWidth < NARROW_REM * rem) && typing();      // a window that covers the story
  const fresh = [];
  for (const [place, c] of asking.cards) {
    if (!c.result && desk.seen.get(place) !== c.id) fresh.push(place);
    desk.seen.set(place, c.id);
  }
  for (const place of fresh) {
    if (!place) continue;
    if (place === talk.who && !$("talk").hidden) {
      desk.active = "question";
      if (document.activeElement !== $("talk-input") && !holdBack) desk.talkView = false;
    } else if (asking.ready && !$("talk-input").value.trim() && !holdBack) return place;      // a line half typed would otherwise go to the wrong person
  }
  return null;
}

tabKeys($("talk-tabs"));
tabKeys($("talk-views"));
$("talk-fold").addEventListener("click", () => {
  desk.folded = !desk.folded;
  store.set("lessons_desk_folded", desk.folded);
  renderDesk();
});
new ResizeObserver(() => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const narrow = document.body.classList.contains("phone") || $("talk").clientWidth < NARROW_REM * rem;
  if (narrow !== desk.narrow) { desk.narrow = narrow; renderDesk(); }
}).observe($("talk"));

// --- question cards: a question a person or the story asks, marked by the server (see backend/extensions/lessonquestions.py) ---
// One card per place: a person's window, or under the story. The server sends the open cards (GET state, and an event when
// they change) and never the answer key until a question is resolved. `held` keeps a card that was just passed while the set
// goes on, so its result stays up until the player presses Next; `notes` holds the last "Not yet" line; `drafts` keeps what
// was typed or ticked across redraws. `ready` is set once the first cards have arrived: those were open before the page was.

const asking = { cards: new Map(), held: new Map(), notes: new Map(), drafts: new Map(), busy: false, ready: false };
const placeOf = (card) => card.by || "";
const waitingOn = (place) => { const c = asking.cards.get(place); return !!c && !c.result; };

function setQuestions(list) {
  asking.cards = new Map((list || []).map((c) => [placeOf(c), c]));
  for (const place of [...asking.held.keys()]) if (!asking.cards.has(place)) asking.held.delete(place);       // put away from somewhere else
  renderQuestions();
  asking.ready = true;
}

async function refreshQuestions() {
  try { setQuestions((await api("api/lessons/state?events=0")).questions); } catch { /* the next event brings them */ }
}

// `place` is where the card that changed sits: only that host takes the keys, so a card elsewhere never pulls them away.
function renderQuestions(focus, place) {
  const asked = noteNewQuestions();
  if (asked) { showTalk(asked, false); return; }          // draws everything again, with the window on its Question tab
  renderDesk();
  paintQuestion($("story-question"), "", place === "" ? focus : undefined);
  paintQuestion($("talk-desk"), talk.who, place === talk.who ? focus : undefined);
  renderTalkPeople();
}

function paintQuestion(host, place, focus) {
  const card = place == null ? null : asking.held.get(place) || asking.cards.get(place);
  const sig = card ? JSON.stringify([card, asking.notes.get(card.id), asking.busy, (asking.cards.get(place) || {}).id]) : "";
  if (host.dataset.sig === sig && !focus) return;
  host.dataset.sig = sig;
  mountQuestion(host, card, place, focus);
}

// The card as a component: draws `card` (or nothing) into any container, which it does not otherwise touch. Where the
// container sits (a person's window, under the story, a desk beside a conversation) is the page's business, not the card's.
// A redraw of the same card keeps the status lines whose text has not changed (so a screen reader does not read them again)
// and lets a region that was not there before ease in.
function mountQuestion(host, card, place, focus) {
  host.classList.add("q-host");
  const before = host.querySelector(".q-card");
  const node = card ? questionNode(card, place) : null;
  if (node && before && before.dataset.card === card.id) carryOver(before, node);
  host.hidden = !card;
  host.replaceChildren(...(node ? [node] : []));
  const target = card && focus && host.querySelector(`[data-focus="${focus}"]`);
  if (target) { target.focus(); if (target.select) target.select(); }
}

function carryOver(before, node) {
  for (const sel of [".q-note", ".q-result"]) {
    const old = before.querySelector(sel), now = node.querySelector(sel);
    if (old && now && old.dataset.key === now.dataset.key) { old.classList.remove("q-enter"); now.replaceWith(old); }
    else if (now) now.classList.add("q-enter");
  }
  const hints = [before.querySelector(".q-hints"), node.querySelector(".q-hints")];
  if (hints[1] && !hints[0]) hints[1].classList.add("q-enter");
  else if (hints[1]) hints[1].querySelectorAll("li").forEach((li, i) => { if (i >= hints[0].querySelectorAll("li").length) li.classList.add("q-enter"); });
  const next = [before.querySelector(".q-next"), node.querySelector(".q-next")];
  if (next[1] && !next[0]) next[1].classList.add("q-enter");
}

function qButton(label, onClick, { primary = false, focus = "", type = "button" } = {}) {
  const b = document.createElement("button");
  b.type = type;
  b.className = primary ? "q-go primary" : "q-go";
  b.textContent = label;
  if (focus) b.dataset.focus = focus;
  b.disabled = asking.busy;
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

function answerLine(card) {
  const a = card.result.answer;
  return Array.isArray(a) ? a.join("; ") : card.type === "number" && card.unit ? `${a} ${card.unit}` : String(a);
}

// A card is a header and regions that never share an element: q-ask (the question text only), q-answer (the control, Submit,
// Hint, and the note after a wrong try) while it is open, q-hints, and q-result with q-next (Next, or Try a similar one and
// Move on) once it is resolved. Each can be styled on its own; what appears later comes below what is already there.
function region(cls, ...children) {
  const el = document.createElement("div");
  el.className = cls;
  el.append(...children);
  return el;
}

function label(text, cls = "q-label") {
  const h = document.createElement("h4");
  h.className = cls;
  h.textContent = text;
  return h;
}

function questionNode(card, place) {
  const el = document.createElement("section");
  const title = `q-title-${place || "story"}`;
  el.className = "q-card";
  el.dataset.card = card.id;
  el.setAttribute("role", "group");
  el.setAttribute("aria-labelledby", title);
  const who = place ? `${talkName(place)} asks` : "Question";
  const head = document.createElement("header");
  head.className = "q-head";
  head.innerHTML = `<h3 id="${title}">${esc(who)}</h3>${card.of > 1 ? `<span class="q-pos">${card.position} of ${card.of}</span>` : ""}`;
  const ask = region("q-ask");
  ask.innerHTML = md(card.ask);
  el.append(head, ask);
  if (!card.result) el.append(answerRegion(card, place));
  if (card.hints.length && !card.result) el.append(hintsRegion(card));      // once it is resolved the working takes their place
  if (card.result) el.append(...resultRegions(card, place));
  return el;
}

function noteNode(note) {
  const p = document.createElement("div");
  p.className = note.error ? "q-note error" : "q-note";
  p.setAttribute("role", "status");
  p.dataset.key = JSON.stringify([note.text, note.why || "", !!note.error]);
  p.innerHTML = `<strong>${esc(note.text)}</strong>${note.why ? ` ${md(note.why)}` : ""}`;
  return p;
}

function hintsRegion(card) {
  const box = region("q-hints", label("Hints"));
  const list = document.createElement("ol");
  list.innerHTML = card.hints.map((h) => `<li>${md(h)}</li>`).join("");
  box.append(list);
  return box;
}

function answerRegion(card, place) {
  const form = document.createElement("form");
  form.className = "q-form";
  form.autocomplete = "off";
  const actions = region("q-actions", qButton("Submit", null, { primary: true, type: "submit" }));
  if (card.hints_more) actions.append(qButton("Hint", () => hintCard(card, place), { focus: "hint" }));
  if (card.can_explain) actions.append(qButton("Explain this", () => explainCard(card, place)));
  form.append(answerControl(card), actions);
  form.addEventListener("submit", (ev) => { ev.preventDefault(); submitAnswer(card, place, form); });
  const note = asking.notes.get(card.id);
  const box = region("q-answer", form, ...(note ? [noteNode(note)] : []));      // the note comes under the buttons: nothing he is aiming at moves when it appears
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Your answer");
  return box;
}

// The control for the question's type. Its value is read back by readAnswer(); a draft survives a redraw.
function answerControl(card) {
  const draft = asking.drafts.get(card.id);
  const box = document.createElement("div");
  if (card.type === "choice" || card.type === "choices") {
    const many = card.type === "choices";
    box.className = "q-options";
    const set = document.createElement("fieldset");
    set.className = "q-set";
    set.innerHTML = `<legend class="q-sr">${many ? "Choose all that apply" : "Choose one"}</legend>`;
    card.options.forEach((text, i) => {
      const row = document.createElement("label");
      row.className = "q-opt";
      const input = document.createElement("input");
      input.type = many ? "checkbox" : "radio";
      input.name = `q-${card.id}`;
      input.value = text;
      input.checked = Array.isArray(draft) && draft.includes(text);
      if (i === 0) input.dataset.focus = "primary";
      row.append(input);
      row.insertAdjacentHTML("beforeend", `<span>${md(text)}</span>`);
      set.append(row);
    });
    box.append(set);
    box.addEventListener("change", () => asking.drafts.set(card.id, readAnswer(box, card)));
    return box;
  }
  box.className = card.type === "number" ? "q-field" : "q-field wide";
  const input = document.createElement("input");
  input.type = "text";
  input.autocomplete = "off";
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.maxLength = 300;
  input.value = typeof draft === "string" ? draft : "";
  input.dataset.focus = "primary";
  input.setAttribute("aria-label", card.type === "number" ? `Your answer${card.unit ? `, in ${card.unit}` : ""}` : "Your answer");
  if (card.type === "number") input.inputMode = "decimal";
  input.addEventListener("input", () => asking.drafts.set(card.id, input.value));
  box.append(input);
  if (card.type === "number" && card.unit) box.insertAdjacentHTML("beforeend", `<span class="q-unit" aria-hidden="true">${esc(card.unit)}</span>`);
  return box;
}

function readAnswer(box, card) {
  if (card.type === "choice") { const on = box.querySelector("input:checked"); return on ? [on.value] : []; }
  if (card.type === "choices") return [...box.querySelectorAll("input:checked")].map((i) => i.value);
  return box.querySelector("input").value.trim();
}

// The result is text only, a status for a screen reader to read once; the buttons that follow it are a region of their own.
function resultRegions(card, place) {
  const r = card.result;
  const following = (asking.cards.get(place) || {}).id;
  const verdict = document.createElement("strong");
  verdict.className = "q-verdict";
  verdict.textContent = r.correct ? "Correct." : "Here is how it works.";
  const working = region("q-working");
  working.innerHTML = r.working ? md(r.working) : "";        // the same renderer as the question, so it can hold maths and code
  const key = document.createElement("p");
  key.className = "q-key";
  key.textContent = r.correct ? "" : `The answer: ${answerLine(card)}`;
  const box = region(`q-result ${r.correct ? "ok" : "explained"}`, label("Result"), verdict, ...(r.working ? [working] : []), ...(r.correct ? [] : [key]));
  box.setAttribute("role", "status");
  box.dataset.key = JSON.stringify([r.correct, r.explained, r.working, answerLine(card)]);
  const actions = region("q-actions q-next");
  if (r.correct) actions.append(qButton(card.held && following && following !== card.id ? "Next" : "Close", () => finishCard(card, place), { primary: true, focus: "primary" }));
  else {
    if (card.can_similar) actions.append(qButton("Try a similar one", () => similarCard(card, place), { primary: true, focus: "primary" }));
    actions.append(qButton("Move on", () => moveOn(card, place), { primary: !card.can_similar, focus: card.can_similar ? "" : "primary" }));
  }
  const note = asking.notes.get(card.id);
  return [box, actions, ...(note && note.error ? [noteNode(note)] : [])];
}

// One request at a time: the buttons wait while it runs, and a refusal shows under the card as a note. A card that is no
// longer open (404: it was closed from somewhere else, or the lesson moved on) is not an error to show; the cards are fetched again.
async function questionStep(card, place, request, focus) {
  if (asking.busy) return;
  asking.busy = true;
  asking.notes.delete(card.id);
  renderQuestions(undefined, place);
  let stale = false;
  try { await request(); }
  catch (err) {
    if (err.status === 404) stale = true;
    else asking.notes.set(card.id, err.status === 429 ? { text: "One at a time, please." } : { text: err.message, error: true });       // what was typed stays in the box
  }
  if (stale) { asking.held.delete(place); await refreshQuestions(); }
  asking.busy = false;
  renderQuestions(focus, place);
}

function submitAnswer(card, place, form) {
  const given = readAnswer(form, card);
  const empty = Array.isArray(given) ? !given.length : !given;
  if (empty) { asking.notes.set(card.id, { text: card.type === "choice" || card.type === "choices" ? "Choose an answer first." : "Type an answer first.", error: true }); renderQuestions("primary", place); return; }
  const sent = card.type === "choice" ? given[0] : given;
  return questionStep(card, place, async () => {
    const r = await api("api/lessons/answer", { id: card.id, answer: sent });
    if (r.correct) {
      asking.drafts.delete(card.id);
      asking.held.set(place, { ...card, result: r.result, tries_used: r.tries_used, can_explain: false, held: true });      // what follows may already be on its way; the result stays until he moves on
      await refreshQuestions();          // what it opened is known before Next or Close is drawn
    } else {
      asking.cards.set(place, { ...card, tries_used: r.tries_used, can_explain: r.can_explain });
      asking.notes.set(card.id, { text: "Not yet.", why: r.why });
    }
  }, "primary");
}

const hintCard = (card, place) => questionStep(card, place, async () => { asking.cards.set(place, await api("api/lessons/hint", { id: card.id })); }, "hint");
const explainCard = (card, place) => questionStep(card, place, async () => { asking.cards.set(place, await api("api/lessons/explain", { id: card.id })); }, "primary");
const similarCard = (card, place) => questionStep(card, place, async () => { asking.cards.set(place, await api("api/lessons/similar", { id: card.id })); }, "primary");

function moveOn(card, place) {
  return questionStep(card, place, async () => { await api("api/lessons/skip", { id: card.id }); asking.cards.delete(place); await refreshQuestions(); }, "primary");
}

// Next or Close on a passed card: put it away, and show what the server has opened in its place (nothing to close if it has).
function finishCard(card, place) {
  asking.held.delete(place);
  const now = asking.cards.get(place);
  if (now && now.id !== card.id) { renderQuestions("primary", place); return; }
  return questionStep(card, place, async () => { await api("api/lessons/answer", { id: card.id, close: true }); asking.cards.delete(place); await refreshQuestions(); }, "primary");
}

// --- terminals: an in-world item opens a real shell into a sandbox ---

const terminals = new Map();   // panel id -> { el, term, fit, es, ro, chain, buf, timer, resizeTimer, unfloat }

function openTerminal(id, host) {
  const open = terminals.get(id);
  if (open) { if (!host) raise(open.el); open.term.focus(); return; }
  const p = state.panels.get(id);
  if (!p || p.widget !== "shell" || !window.Terminal) return;
  const el = $("term-tpl").content.firstElementChild.cloneNode(true);
  el.querySelector(".term-title").textContent = `${p.title} · ${p.shell.container}`;
  if (host) { el.classList.remove("float"); el.classList.add("docked"); el.querySelector(".float-close").remove(); el.querySelector(".float-grip").remove(); host.append(el); }
  else document.body.append(el);
  const unfloat = host ? () => {} : makeFloating(el, `term_${id}`);
  const PLAIN = { background: "#0e0f11" }, CRT = { background: "#061008", foreground: "#7cff9a", cursor: "#7cff9a", cursorAccent: "#061008", selectionBackground: "rgba(124,255,154,.3)",
    black: "#0b1a0d", red: "#9eff7a", green: "#7cff9a", yellow: "#c8ff9a", blue: "#5fe07a", magenta: "#9cff8a", cyan: "#8affb0", white: "#c9ffd4",
    brightBlack: "#2f5a38", brightRed: "#b6ff9a", brightGreen: "#9effb4", brightYellow: "#e0ffb0", brightBlue: "#8af0a0", brightMagenta: "#b8ffa8", brightCyan: "#aaffc8", brightWhite: "#eaffee" };
  let crt = false; try { crt = localStorage.getItem("lessons_crt") === "1"; } catch {}
  const term = new window.Terminal({ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 13, cursorBlink: true,
    scrollback: 3000, theme: crt ? CRT : PLAIN });
  const crtBtn = el.querySelector(".term-crt");
  const refit = () => { try { fit.fit(); } catch {} };
  const setCrt = (on) => {
    crt = on; el.classList.toggle("crt", on); crtBtn.setAttribute("aria-pressed", on ? "true" : "false"); term.options.theme = on ? CRT : PLAIN;
    term.options.fontFamily = on ? '"VT323", "ui-monospace", monospace' : "ui-monospace, Menlo, Consolas, monospace";    // a VT320 terminal face for the phosphor look
    term.options.fontSize = on ? 19 : 13; term.options.lineHeight = on ? 1.0 : 1.0;
    if (on && document.fonts && document.fonts.load) document.fonts.load('19px "VT323"').then(() => { term.options.fontFamily = '"VT323", monospace'; refit(); }).catch(() => {});
    setTimeout(refit, 50);
    try { localStorage.setItem("lessons_crt", on ? "1" : "0"); } catch {}
  };
  setCrt(crt);
  crtBtn.addEventListener("click", () => { setCrt(!crt); term.focus(); });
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
  const closer = el.querySelector(".float-close");
  if (closer) closer.addEventListener("click", () => closeTerminal(id));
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
  who.textContent = names.length ? `· ${names.join(", ")} here` : "· nobody else here";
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
  showCommons(store.get("lessons_commons", false));      // closed until you ask, or someone speaks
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
