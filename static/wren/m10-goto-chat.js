// Wren m10-goto-chat: "Go to a document or ticket" (Ctrl K) in the top bar, and three things the chat panel needs to be
// readable: the time on each message, an unread mark on the Chat switches when a reply lands while the panel is hidden,
// and the relay's "✓ handled:" receipts drawn as one muted line. Opening a document or ticket goes through
// window.vesselWriter and window.vesselTickets; the transcript is still panel.js's, and this only marks and stamps it.
const m10 = (() => {
  const RECEIPT = /^\s*✓ handled:/;
  const MAX_SHOWN = 8, MAX_RECENT = 5, FRESH_MS = 15000;
  const STATUS_LABEL = { open: "Open", in_progress: "In progress", blocked: "Blocked", deferred: "Deferred", closed: "Closed" };

  // ---- matching: titles and paths for documents, ids and titles for tickets; no full text ----
  const terms = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);
  const newest = (a, b) => (a.updated_at === b.updated_at ? 0 : a.updated_at < b.updated_at ? 1 : -1);
  const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
  const docLabel = (doc) => (doc.title || nameOf(doc.path)).replace(/\.md$/, "");

  function docRank(doc, words) {
    const label = docLabel(doc).toLowerCase(), path = doc.path.toLowerCase(), phrase = words.join(" ");
    if (!words.every((w) => label.includes(w) || path.includes(w))) return -1;
    if (label.startsWith(phrase)) return 0;
    if (label.includes(phrase)) return 1;
    if (path.includes(phrase)) return 2;
    return 3;
  }
  function findDocuments(docs, query, limit = MAX_SHOWN) {
    const words = terms(query);
    if (!words.length) return [...docs].sort(newest).slice(0, Math.min(limit, MAX_RECENT));
    return docs.map((doc) => ({ doc, rank: docRank(doc, words) })).filter((r) => r.rank >= 0)
      .sort((a, b) => a.rank - b.rank || newest(a.doc, b.doc) || a.doc.path.localeCompare(b.doc.path))
      .slice(0, limit).map((r) => r.doc);
  }

  function ticketRank(ticket, words) {
    const id = ticket.id.toLowerCase(), title = (ticket.title || "").toLowerCase(), phrase = words.join(" ");
    if (!words.every((w) => id.includes(w) || title.includes(w))) return -1;
    if (id === phrase) return 0;
    if (id.startsWith(phrase)) return 1;
    if (title.startsWith(phrase)) return 2;
    return 3;
  }
  function findTickets(tickets, query, limit = MAX_SHOWN) {
    const words = terms(query), closed = (t) => (t.status === "closed" ? 1 : 0);
    if (!words.length) return tickets.filter((t) => !closed(t)).sort(newest).slice(0, Math.min(limit, MAX_RECENT));
    return tickets.map((ticket) => ({ ticket, rank: ticketRank(ticket, words) })).filter((r) => r.rank >= 0)
      .sort((a, b) => a.rank - b.rank || closed(a.ticket) - closed(b.ticket) || newest(a.ticket, b.ticket) || a.ticket.id.localeCompare(b.ticket.id))
      .slice(0, limit).map((r) => r.ticket);
  }

  // ---- chat helpers ----
  const pad = (n) => String(n).padStart(2, "0");
  function clock(ms, now = Date.now()) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
    const at = new Date(ms), time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    if (at.toDateString() === new Date(now).toDateString()) return time;
    return `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;   // an earlier day must not read as today
  }
  const isReceipt = (text) => RECEIPT.test(text);

  return { findDocuments, findTickets, docLabel, clock, isReceipt, STATUS_LABEL, MAX_SHOWN, FRESH_MS };
})();

if (typeof module !== "undefined" && module.exports) module.exports = m10;

if (typeof document !== "undefined") (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const body = document.body;
  const CONFIG = window.vesselConfig || {};
  const AI = CONFIG.assistant || "Assistant";
  const phone = window.matchMedia("(max-width: 760px)");
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const getJson = async (url) => { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; } };

  // ---- go to a document or ticket ----
  const field = make("div", "wren-goto");
  field.setAttribute("role", "search");
  field.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-search"/></svg>'
    + '<input type="text" id="wren-goto-input" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="wren-goto-list" autocomplete="off" spellcheck="false" placeholder="Go to a document or ticket" aria-label="Go to a document or ticket">'
    + '<kbd>Ctrl K</kbd>';
  const input = $("input", field);
  const list = make("ul", "wren-goto-list");
  list.id = "wren-goto-list"; list.setAttribute("role", "listbox"); list.hidden = true;
  field.append(list);

  let docs = [], tickets = [], loadedAt = 0, loadFailed = false, version = 0;
  let rows = [], active = -1, returnTo = null;

  async function load() {
    if (Date.now() - loadedAt < m10.FRESH_MS) return;
    const mine = ++version;
    const [structure, ticketList] = await Promise.all([getJson("api/structure"), CONFIG.tickets ? getJson("api/tickets?fields=summary") : null]);
    if (mine !== version) return;
    loadFailed = !structure;
    if (structure) docs = structure.documents || [];
    if (ticketList) tickets = ticketList.tickets || [];
    if (structure) loadedAt = Date.now();
    if (!list.hidden) render();
  }

  const group = (title) => { const h = make("li", "goto-h", title); h.setAttribute("role", "presentation"); return h; };
  function row(kind, item) {
    const li = make("li", "goto-row"); li.setAttribute("role", "option"); li.id = "wren-goto-opt-" + rows.length;
    if (kind === "doc") {
      li.append(make("span", "goto-label", m10.docLabel(item)), make("span", "goto-sub", item.path));
    } else {
      li.append(make("span", "goto-id", item.id), make("span", "goto-label", item.title || ""), make("span", "goto-sub", m10.STATUS_LABEL[item.status] || item.status || ""));
    }
    rows.push({ kind, item, li });
    return li;
  }
  function render() {
    const query = input.value;
    rows = []; active = -1;
    const found = m10.findDocuments(docs, query), tix = CONFIG.tickets ? m10.findTickets(tickets, query) : [];
    const items = [];
    if (found.length) items.push(group("Documents"), ...found.map((d) => row("doc", d)));
    if (tix.length) items.push(group("Tickets"), ...tix.map((t) => row("ticket", t)));
    if (!items.length) items.push(make("li", "goto-empty", loadFailed ? "Could not load the documents." : !loadedAt ? "Loading…" : query.trim() ? `Nothing matches “${query.trim()}”.` : "Nothing to go to yet."));
    list.replaceChildren(...items);
    if (rows.length) setActive(0);
  }
  function setActive(i) {
    if (!rows.length) return;
    active = (i + rows.length) % rows.length;
    rows.forEach((r, n) => { r.li.setAttribute("aria-selected", String(n === active)); r.li.classList.toggle("active", n === active); });
    input.setAttribute("aria-activedescendant", rows[active].li.id);
    rows[active].li.scrollIntoView({ block: "nearest" });
  }
  const isOpen = () => !list.hidden;
  function openList() {
    window.vesselShell?.closeMenus();
    list.hidden = false; input.setAttribute("aria-expanded", "true");
    render(); load();
  }
  function closeList() {
    list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant");
  }

  async function choose(entry) {
    if (!entry) return;
    closeList(); input.value = ""; input.blur();
    body.classList.remove("side-open");
    if (entry.kind === "doc") {
      window.vesselShell?.go.documents();
      await window.vesselWriter?.openDoc(entry.item.path);
      $(".cm-content")?.focus();
    } else {
      window.vesselShell?.go.tickets();
      window.vesselTickets?.open(entry.item.id);
    }
  }

  input.addEventListener("focus", openList);
  input.addEventListener("input", () => { if (!isOpen()) openList(); else render(); });
  input.addEventListener("blur", closeList);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen()) openList(); else setActive(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault(); choose(rows[active]);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (isOpen() && input.value) { input.value = ""; render(); return; }
      input.blur();
      returnTo?.focus?.();
    }
  });
  list.addEventListener("pointerdown", (e) => e.preventDefault());   // a click on a result must not blur the field first
  list.addEventListener("click", (e) => choose(rows.find((r) => r.li === e.target.closest(".goto-row"))));
  list.addEventListener("pointermove", (e) => { const n = rows.findIndex((r) => r.li === e.target.closest(".goto-row")); if (n >= 0 && n !== active) setActive(n); });
  $("svg", field).addEventListener("click", () => input.focus());
  field.addEventListener("pointerdown", () => { returnTo = null; });

  // Ctrl K (Cmd K) from anywhere, the editor included; the capture phase gets there before CodeMirror's keymap
  window.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.code !== "KeyK") return;
    if (phone.matches) body.classList.add("side-open");
    else if (!field.offsetParent) return;                 // full screen hides the bar: leave the key alone
    e.preventDefault(); e.stopImmediatePropagation();
    if (document.activeElement !== input) returnTo = document.activeElement;
    input.focus(); input.select();
  }, true);

  // the field sits at the right of the top bar, and at the top of the menu drawer on a phone
  function place() {
    if (phone.matches) $("#sidebar").prepend(field);
    else $(".topbar").insertBefore(field, $('.topbar [data-menu="m-view"]'));
  }
  phone.addEventListener("change", place);
  place();

  // ---- chat: times, receipts, unread (panel.js and m5-chat build the panel at DOMContentLoaded, so wait for them) ----
  function initChat() {
    const wrap = $("#wren-chat");
    const panel = $("#chat-panel");
    if (!wrap || !panel) return;                            // no relay configured: no chat
    const transcript = $(".chat-body", panel), head = $(".chat-head", panel);
    const switches = [...document.querySelectorAll("[data-panel=chat]")];
    const pillDot = () => $("#wren-chat-pill .dot");
    let unread = false;

    function decorate(node) {
      if (!node.classList || !node.classList.contains("msg")) return;
      const when = node.dataset.t === undefined ? "" : m10.clock(Number(node.dataset.t));
      if (when) node.dataset.time = when;
      if (node.classList.contains("rodin") && m10.isReceipt(node.textContent)) node.classList.add("receipt");
    }
    [...transcript.children].forEach(decorate);

    for (const b of switches) {
      const mark = make("i", "wren-unread"); mark.hidden = true; mark.title = "New reply";
      b.append(mark);
    }
    function renderUnread() {
      head.classList.toggle("alert", unread);               // the shell's top bar mark reads this
      for (const b of switches) { $(".wren-unread", b).hidden = !unread; b.dataset.unread = String(unread); }
      const pill = $("#wren-chat-pill"), dot = pillDot();
      if (pill) pill.classList.toggle("unread", unread);
      if (dot) dot.hidden = !unread;
    }

    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        decorate(n);
        if (n.classList && n.classList.contains("rodin") && !n.classList.contains("receipt") && wrap.hidden) unread = true;
      }
      renderUnread();
    }).observe(transcript, { childList: true });
    new MutationObserver(() => { if (!wrap.hidden && unread) { unread = false; renderUnread(); } }).observe(wrap, { attributes: true, attributeFilter: ["hidden"] });
    new MutationObserver(() => { if (head.classList.contains("alert") !== unread) renderUnread(); }).observe(head, { attributes: true, attributeFilter: ["class"] });
    renderUnread();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initChat); else initChat();
})();
