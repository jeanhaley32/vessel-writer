// Theme, typeface, page width and text size, under the same keys as the current writer, so both look alike.
import { storedTheme } from "../theme.js?v=th2";

const CHOICES = {
  theme: { label: "Theme", key: "vw_theme", options: { system: "Match the system", light: "Light", sepia: "Sepia", dark: "Dark", night: "Night", rose: "Rosé Pine",
    green: "Green screen", amber: "Amber screen", wordperfect: "WordPerfect", turbo: "Turbo", mac: "Classic Mac", norton: "Norton" } },
  font: { label: "Typeface", key: "vw_font", options: { book: "Book serif", modern: "Modern serif", sans: "Sans", mono: "Monospace" } },
  width: { label: "Width", key: "vw_width", options: { centered: "Centred column", full: "Full width", sides: "Own margins" } },
};
const SMALLEST = 12, LARGEST = 32;
const SIDES = "vw_sides";      // the room left of the text and right of it, each a share of the page, when each was set by itself
const OWN = "vw_widths";      // { path: { width, measure?, sides? } }: a document whose width was set has its own; the three keys above are for the rest
const OWN_MOST = 500;
let page = null;      // the document on show here
const LIST_SIZE = "vw_docs_fs", LIST_STEPS = [85, 100, 115, 130, 150, 175];      // the list's text, as a share of its own size
const MEASURE = "vw_measure";      // the text column in pixels, when the ruler has set it
const CHAT_SIZE = "vw_chat_fs", CHAT_SMALLEST = 11, CHAT_LARGEST = 22, CHAT_USUAL = 15;      // the chat's text in pixels
export const NARROWEST = 320;      // a kept width under this is not believed, so the text is never left unreadably narrow
let appearanceMenu = null;

function owns() { try { return JSON.parse(localStorage.getItem(OWN)) || {}; } catch { return {}; } }
const general = () => ({ width: localStorage.getItem("vw_width") || "centered", measure: parseInt(localStorage.getItem(MEASURE), 10) || null, sides: localStorage.getItem(SIDES) || "" });
const own = () => { const all = owns(); return (page && Object.hasOwn(all, page) && all[page]) || general(); };
const chosen = () => ({ theme: storedTheme(), font: localStorage.getItem("vw_font") || "book", width: own().width });

export function sides() {
  const [left, right] = (own().sides || "").split(",").map(Number);
  return left >= 0 && right >= 0 && left + right < 1 ? { left, right } : { left: 0, right: 0 };
}

// What was set by hand stays with the document on show; with none, it is for them all.
function keep(changed) {
  const now = { ...own(), ...changed };
  if (page) {
    const { [page]: _, ...rest } = owns();
    localStorage.setItem(OWN, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(1 - OWN_MOST), [page, now]])));
  } else keepForAll(now);
  apply();
}
function keepForAll({ width, measure, sides: apart }) {
  localStorage.setItem("vw_width", width);
  if (measure) localStorage.setItem(MEASURE, String(measure)); else localStorage.removeItem(MEASURE);
  if (apart) localStorage.setItem(SIDES, apart); else localStorage.removeItem(SIDES);
}

// Another document is on show here, or none.
export function widthFor(path) { page = path; apply(); }
export function renameWidth(from, to) {
  const { [from]: was, ...rest } = owns();
  if (was) localStorage.setItem(OWN, JSON.stringify({ ...rest, [to]: was }));
}
// The width of the document on show, for the page around a pane's frame (next.js).
export const widthOf = { get: () => own().width, set: (width) => setColumn(width), forAll() { keepForAll(own()); localStorage.removeItem(OWN); apply(); } };

function apply() {
  const root = document.documentElement, { theme, font, width } = chosen();
  if (theme === "system") delete root.dataset.theme; else root.dataset.theme = theme;
  root.dataset.font = font;
  root.dataset.width = width;
  const { measure } = own();
  if (measure >= NARROWEST) root.style.setProperty("--measure", measure + "px"); else root.style.removeProperty("--measure");
  const { left, right } = sides();
  root.style.setProperty("--side-left", +(left * 100).toFixed(2) + "%"); root.style.setProperty("--side-right", +(right * 100).toFixed(2) + "%");
  for (const group of appearanceMenu?.querySelectorAll("ui-menu-radio-group") ?? []) group.value = chosen()[group.dataset.kind];
  const size = Number(localStorage.getItem("vw_editor_fs"));
  document.body.style.setProperty("--docs-scale", listSize() / 100);
  root.toggleAttribute("data-efs", size > 0);
  if (size > 0) root.style.setProperty("--editor-fs", size + "px"); else root.style.removeProperty("--editor-fs");
  if (localStorage.getItem(CHAT_SIZE)) root.style.setProperty("--chat-fs", chatSize() + "px"); else root.style.removeProperty("--chat-fs");
}

const withinChat = (size) => Math.min(CHAT_LARGEST, Math.max(CHAT_SMALLEST, size));
const chatSize = () => withinChat(Number(localStorage.getItem(CHAT_SIZE)) || CHAT_USUAL);

export function resizeChat(by) {
  localStorage.setItem(CHAT_SIZE, String(withinChat(chatSize() + by)));
  apply();
}

const listSize = () => (LIST_STEPS.includes(Number(localStorage.getItem(LIST_SIZE))) ? Number(localStorage.getItem(LIST_SIZE)) : 100);

export function resizeList(by) {
  const at = LIST_STEPS.indexOf(listSize());
  localStorage.setItem(LIST_SIZE, String(LIST_STEPS[Math.min(LIST_STEPS.length - 1, Math.max(0, at + by))]));
  apply();
}

// For the ruler, and for the document on show: `measure` is in pixels, null to forget it, left out to keep what there is.
export function setColumn(width, measure) {
  keep({ width, ...(measure !== undefined && { measure }) });
}

// Each side by itself: shares of the page.
export function setSides({ left, right }) {
  keep({ width: "sides", sides: `${+left.toFixed(4)},${+right.toFixed(4)}` });
}

export function resizeText(by) {
  const scroller = document.querySelector(".cm-scroller");
  const now = Number(localStorage.getItem("vw_editor_fs")) || (scroller ? Math.round(parseFloat(getComputedStyle(scroller).fontSize)) : 18);
  localStorage.setItem("vw_editor_fs", String(Math.min(LARGEST, Math.max(SMALLEST, now + by))));
  apply();
}

// `pane()` gives the width of the pane in use where that is a frame (its widthOf), and nothing where it is this page.
export function setUpAppearance(menu, { byHand, chat, pane = () => null }) {
  appearanceMenu = menu;
  apply();
  const now = chosen(), content = menu.querySelector("ui-menu-content");
  content.innerHTML = Object.entries(CHOICES).map(([kind, { label, options }]) => `
    <ui-menu-sub>
      <ui-menu-sub-trigger>${label}</ui-menu-sub-trigger>
      <ui-menu-sub-content>
        <ui-menu-radio-group data-kind="${kind}" value="${now[kind]}" aria-label="${label}">
          ${Object.entries(options).map(([value, name]) => `<ui-menu-radio-item value="${value}" close-on-select="false"><ui-menu-item-indicator></ui-menu-item-indicator>${name}</ui-menu-radio-item>`).join("")}
        </ui-menu-radio-group>
      </ui-menu-sub-content>
    </ui-menu-sub>`).join("") + `
    <ui-menu-item value="by-hand">Set the width by hand</ui-menu-item>
    <ui-menu-item value="width-for-all">Use this width for every document</ui-menu-item>
    <ui-menu-separator></ui-menu-separator>
    <ui-menu-item value="larger" close-on-select="false">Larger text</ui-menu-item>
    <ui-menu-item value="smaller" close-on-select="false">Smaller text</ui-menu-item>
    <ui-menu-item value="list-larger" close-on-select="false">Larger text in the list</ui-menu-item>
    <ui-menu-item value="list-smaller" close-on-select="false">Smaller text in the list</ui-menu-item>` + (chat ? `
    <ui-menu-item value="chat-larger" close-on-select="false">Larger text in the chat</ui-menu-item>
    <ui-menu-item value="chat-smaller" close-on-select="false">Smaller text in the chat</ui-menu-item>` : "");
  for (const group of content.querySelectorAll("ui-menu-radio-group"))
    group.addEventListener("valuechange", (e) => {
      if (group.dataset.kind === "width") { (pane() || widthOf).set(e.detail.value); return; }
      localStorage.setItem(CHOICES[group.dataset.kind].key, e.detail.value);
      apply();
    });
  menu.addEventListener("openchange", (e) => { if (e.detail.value) content.querySelector('[data-kind="width"]').value = (pane() || widthOf).get(); });
  menu.addEventListener("action", (e) => {
    if (e.detail.value === "by-hand") byHand();
    if (e.detail.value === "width-for-all") (pane() || widthOf).forAll();
    if (e.detail.value === "larger") resizeText(1);
    if (e.detail.value === "smaller") resizeText(-1);
    if (e.detail.value === "list-larger") resizeList(1);
    if (e.detail.value === "list-smaller") resizeList(-1);
    if (e.detail.value === "chat-larger") resizeChat(1);
    if (e.detail.value === "chat-smaller") resizeChat(-1);
  });
  window.addEventListener("storage", apply);      // changed in the other writer
}
