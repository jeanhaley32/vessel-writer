// Phone mode for the lessons page: one screen at a time (Map, Story, Sheet, Chat)
// behind a bottom bar, the map filling the screen. It is a layout switch over the
// page lessons.js already runs, so it works through the DOM and never touches that
// module's state. It also keeps a widget's own state (a map's fog and position)
// across the reloads a tab switch causes, because a sandboxed widget cannot.

const $ = (id) => document.getElementById(id);
const PREF = "lessons_phone";
const SCREENS = [
  { id: "map", label: "Map", icon: "◈" },
  { id: "story", label: "Story", icon: "❡" },
  { id: "info", label: "Sheet", icon: "☰" },
  { id: "chat", label: "Chat", icon: "✎" },
];
const MAP_TAB = /^(campus|map|explore)/i;

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

const auto = () => matchMedia("(pointer:coarse)").matches && innerWidth <= 900;
const pref = read(PREF);
let on = pref === "1" ? true : pref === "0" ? false : auto();
let screen = SCREENS.some((s) => s.id === read("lessons_screen")) ? read("lessons_screen") : "map";
const unread = { story: false, chat: false };

const nav = $("phone-nav");
const buttons = new Map();
for (const s of SCREENS) {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.screen = s.id;
  b.innerHTML = `<span class="ico" aria-hidden="true">${s.icon}</span><span class="lbl">${s.label}</span><span class="dot" hidden></span>`;
  b.addEventListener("click", () => show(s.id));
  nav.append(b);
  buttons.set(s.id, b);
}

const mapTabButton = () => [...$("tabs").querySelectorAll("button")].find((b) => MAP_TAB.test(b.textContent.trim()));

function syncTabs() {
  if (document.body.classList.contains("stage")) return;     // the map is the stage, not a tab: the sheet keeps every tab
  const tabs = [...$("tabs").querySelectorAll("button")];
  const mt = mapTabButton();
  document.body.dataset.maptab = mt ? "1" : "";
  for (const b of tabs) b.hidden = !!mt && on && screen === "info" && b === mt;
  if (!on || !mt) return;
  const selected = mt.getAttribute("aria-selected") === "true";
  if (screen === "map" && !selected) mt.click();
  if (screen === "info" && selected) { const other = tabs.find((b) => b !== mt); if (other) other.click(); }
}

function measure() {
  const root = document.documentElement.style;
  root.setProperty("--bar-h", `${$("bar").offsetHeight}px`);
  root.setProperty("--nav-h", `${nav.offsetHeight}px`);
}

function fit() {
  const f = document.querySelector("iframe.w-html");
  if (!f || !f.contentWindow) return;
  const px = on && screen === "map" ? Math.floor(f.clientHeight) : 0;
  if (on && screen === "map" && px < 120) return;   // not laid out yet: keep the last answer
  f.contentWindow.postMessage({ lesson: "fit", px }, "*");
}

function apply() {
  document.body.classList.toggle("phone", on);
  document.body.dataset.screen = on ? screen : "";
  $("phone-toggle").setAttribute("aria-pressed", String(on));
  for (const [id, b] of buttons) {
    b.setAttribute("aria-current", String(id === screen));
    b.querySelector(".dot").hidden = !unread[id];
  }
  measure();
  syncTabs();
  requestAnimationFrame(() => { measure(); fit(); });
  if (on && screen === "story") { const s = $("scroll"); s.scrollTop = s.scrollHeight; }
  if (on && screen === "chat") { const l = $("ooc-log"); l.scrollTop = l.scrollHeight; }
}

function show(id) {
  screen = id;
  write("lessons_screen", id);
  if (id === "story" || id === "chat") unread[id] = false;      // the map screen leaves a Story badge standing
  if (id === "chat" && $("ooc").hidden) $("ooc-toggle").click();
  if (id === "chat") $("ooc").querySelector(".unread").hidden = true;
  apply();
}

$("phone-toggle").addEventListener("click", () => { on = !on; write(PREF, on ? "1" : "0"); apply(); });

// A new story line badges Story while you are elsewhere; a new side-chat line badges Chat.
new MutationObserver(() => {
  if (!on) return;
  if (screen !== "story") { unread.story = true; apply(); }
}).observe($("entries"), { childList: true });
new MutationObserver(() => {
  if (!on || screen === "chat") return;
  unread.chat = true; apply();
}).observe($("ooc-log"), { childList: true });
new MutationObserver(() => { syncTabs(); requestAnimationFrame(fit); }).observe($("tabs"), { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
new MutationObserver(() => requestAnimationFrame(fit)).observe($("panels"), { childList: true });

new ResizeObserver(() => { measure(); fit(); }).observe($("sheet"));
addEventListener("resize", () => { measure(); fit(); });
if (window.visualViewport) visualViewport.addEventListener("resize", () => { measure(); fit(); });

// --- widget state: remember it for the widget, restore it when the frame comes back ---
const WIDGET_KEY = (panel) => `lessons_widget_${panel}`;
const panelOf = (source) => { for (const f of document.querySelectorAll("iframe.w-html")) if (f.contentWindow === source) return f; return null; };
addEventListener("message", (e) => {
  const m = e.data;
  if (!m || typeof m !== "object") return;
  const f = panelOf(e.source);
  if (!f) return;
  if (m.lesson === "keep" && m.state) {
    const text = JSON.stringify(m.state);
    if (text.length < 400000) write(WIDGET_KEY(f.dataset.panel), text);
  } else if (m.lesson === "ready") {
    const saved = read(WIDGET_KEY(f.dataset.panel));
    if (saved) { try { e.source.postMessage({ lesson: "restore", state: JSON.parse(saved) }, "*"); } catch { /* corrupt entry */ } }
    requestAnimationFrame(fit);
  }
});

apply();
