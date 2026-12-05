// The Wren shell: wires the new top bar, menus and status bar to the existing modules through their window APIs
// (vesselWriter, vesselChat, vesselBoard, vesselTickets, vesselRail, vesselListening) and the legacy controls kept
// hidden in #wren-legacy. It holds no document, chat, board or ticket logic of its own.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const body = document.body, root = document.documentElement;
  const AI = (window.vesselConfig && window.vesselConfig.assistant) || "Assistant";
  const frame = (fn) => { let queued = false; return () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(); }); }; };

  // ---- views: Documents, Chat, Board, Tickets and Terminal each map to a mode or a module call ----
  const go = {
    documents() { window.vesselTickets?.setView(false); window.vesselRail?.setFull(false); window.vesselWriter?.setMode("writer"); },
    chat() { window.vesselTickets?.setView(false); window.vesselRail?.setFull(false); window.vesselWriter?.setMode("chat"); },
    board() { window.vesselTickets?.setView(false); window.vesselWriter?.setMode("board"); },
    tickets() { window.vesselTickets?.setView(true); },
    terminal() { window.vesselRail?.setFull(true); },
  };
  $$(".views [data-view]").forEach((a) => a.addEventListener("click", (e) => {
    const f = go[a.dataset.view];
    if (!f) return;            // Lessons is a plain link
    e.preventDefault(); f();
  }));
  const currentView = () => body.classList.contains("view-tickets") ? "tickets"
    : window.vesselRail?.isFull?.() ? "terminal"
    : body.classList.contains("mode-chat") ? "chat" : body.classList.contains("mode-board") ? "board" : "documents";

  // ---- panel switches in the page bar ----
  $$("[data-panel]").forEach((b) => b.addEventListener("click", () => {
    const p = b.dataset.panel;
    if (p === "chat") window.vesselChat?.toggle();
    else if (p === "tickets") window.vesselTickets?.setView(!body.classList.contains("view-tickets"));
    else if (p === "terminal") window.vesselRail?.setFull(!window.vesselRail.isFull());
    renderAll();
  }));

  // ---- menus ----
  const menus = $$(".menu");
  function closeMenus(except) {
    let any = false;
    menus.forEach((m) => { if (m !== except && !m.hidden) { m.hidden = true; any = true; } });
    $$("[data-menu]").forEach((b) => b.setAttribute("aria-expanded", String(!!except && b.dataset.menu === except.id)));
    return any;
  }
  function syncAppearance() {
    const cur = { theme: root.dataset.theme || "system", font: root.dataset.font || "book", width: root.dataset.width || "centered" };
    $$("[data-pref]").forEach((b) => b.setAttribute("aria-checked", String(cur[b.dataset.pref] === b.dataset.v)));
    const ef = Number(localStorage.getItem("vw_editor_fs")) || Math.round(parseFloat(getComputedStyle($(".cm-scroller") || $("#editor")).fontSize)) || "";
    $("#fs-editor").textContent = ef;
    const cf = parseInt(localStorage.getItem("vw_chat_fs"), 10);
    $("#fs-chat").textContent = Number.isFinite(cf) ? cf : (parseInt(getComputedStyle($("#chat-panel") || body).getPropertyValue("--chat-fs"), 10) || 15);
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-menu]");
    if (t) {
      const m = document.getElementById(t.dataset.menu);
      if (m.hidden) {
        closeMenus(m);
        if (m.classList.contains("top") && !t.closest(".menu")) m.style.right = Math.max(8, window.innerWidth - t.getBoundingClientRect().right) + "px";   // under its own button
        m.hidden = false; t.setAttribute("aria-expanded", "true"); if (m.id === "m-appearance") syncAppearance();
      }
      else closeMenus();
      e.stopPropagation(); return;
    }
    if (e.isTrusted && !e.target.closest(".menu")) closeMenus();   // the menu's own relayed clicks must not close it
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && closeMenus()) e.stopImmediatePropagation(); }, true);

  $("#m-appearance").addEventListener("click", (e) => {
    const pref = e.target.closest("[data-pref]");
    if (pref) { $(`#appearance [data-kind="${pref.dataset.pref}"] [data-value="${pref.dataset.v}"]`)?.click(); syncAppearance(); return; }
    const fs = e.target.closest("[data-fs]");
    if (fs) {
      const d = Number(fs.dataset.d);
      const btn = fs.dataset.fs === "chat" ? $(d < 0 ? ".chat-fs-dec" : ".chat-fs-inc") : $(d < 0 ? "#editor-fs-dec" : "#editor-fs-inc");
      btn?.click(); setTimeout(syncAppearance, 0);
    }
  });
  $("#m-view").addEventListener("click", (e) => {
    const a = e.target.closest("[data-act]");
    if (!a) return;
    closeMenus();
    if (a.dataset.act === "side") setTimeout(() => $("#toggle-side").click());   // after this click, which the drawer's outside-click handler would count as closing it
    if (a.dataset.act === "full") $("#full-btn").click();
  });

  // ---- status bar: save state, connection, Ctrl+S ----
  const statusEl = $("#status") || document.createElement("span");
  const sourceStatus = new MutationObserver(() => { $("#wren-save").textContent = statusEl.textContent || "—"; });
  // app.js writes #status; the old bar no longer shows it, so it lives in the legacy holder
  if (!$("#status")) { statusEl.id = "status"; statusEl.hidden = true; $("#wren-legacy").append(statusEl); }
  sourceStatus.observe(statusEl, { childList: true, characterData: true, subtree: true });
  $("#wren-savebtn").addEventListener("click", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
  });

  function renderConn() {
    const dot = $(".chat-dot"), rail = $("#rail");
    let s = "wait";
    if (dot) s = dot.classList.contains("offline") ? "off" : dot.classList.contains("live") ? "live" : "wait";
    else if (rail) s = rail.dataset.conn === "live" ? "live" : rail.dataset.conn === "offline" ? "off" : "wait";
    const b = $("#wren-conn");
    b.dataset.state = s;
    $("#wren-conn-text").textContent = s === "live" ? `${AI} connected` : s === "off" ? "Disconnected. Retry" : "Connecting…";
    b.title = s === "off" ? "Try to reconnect now" : `Connection to ${AI}`;
  }
  $("#wren-conn").addEventListener("click", () => {
    if ($("#wren-conn").dataset.state === "off") $(".chat-banner-retry")?.click();
  });

  // ---- activity line: reading, queued, idle; the feed opens from the same line ----
  function renderActivity() {
    const busy = $("#rodin-busy"), st = busy && !busy.hidden ? busy.dataset.state : "idle";
    const t = $("#wren-activity-text"), dot = $("#wren-activity .dot");
    t.textContent = st === "reading" ? `${AI} is reading` : st === "queued" ? `${AI}: queued, waiting for you to pause` : `${AI} is idle`;
    t.title = busy && !busy.hidden ? busy.title : "";
    dot.classList.toggle("off", st === "idle");
  }
  $("#wren-feed").addEventListener("click", () => {
    const rail = window.vesselRail; if (!rail) return;
    rail.setOpen(!rail.isOpen());
    $("#wren-feed").setAttribute("aria-expanded", String(rail.isOpen()));
  });

  // ---- Chat unread mark, Lessons dot, Board lit ----
  function renderMarks() {
    const unread = !!$("#chat-pill.alert, .chat-head.alert") && !body.classList.contains("mode-chat");
    $(".unread", $("#wren-view-chat")).hidden = !unread;
    const lesson = $("#lesson-btn"), link = $("#wren-view-lessons");
    if (lesson) {
      const live = lesson.classList.contains("live");
      $(".live-dot", link).hidden = !live;
      link.title = live ? lesson.title : "Lessons: play through a system";
    }
    const board = $("#board-btn");
    if (board) $("#wren-view-board").classList.toggle("has-board", board.classList.contains("has-board"));
    const tk = $("#tickets-btn");
    $("#wren-view-tickets").hidden = !tk || tk.hidden;
    $("#wren-panel-tickets").hidden = !tk || tk.hidden;
  }

  // the View menu's two switches are ticked while their state is on: the sidebar hidden, full screen
  function renderViewMenu() {
    $('#m-view [data-act="side"]').setAttribute("aria-checked", String(body.classList.contains("zen")));
    $('#m-view [data-act="full"]').setAttribute("aria-checked", String(body.classList.contains("writer-full")));
  }

  function renderViews() {
    const v = currentView();
    $$(".views [data-view]").forEach((a) => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("[data-panel=tickets]").setAttribute("aria-pressed", String(v === "tickets"));
    $("[data-panel=terminal]").setAttribute("aria-pressed", String(v === "terminal"));
    const chatOpen = v === "chat" || ($("#wren-chat") && !$("#wren-chat").hidden);
    $("[data-panel=chat]").setAttribute("aria-pressed", String(!!chatOpen));
    $("#wren-feed").setAttribute("aria-expanded", String(!!window.vesselRail?.isOpen?.()));
  }

  const renderAll = frame(() => { renderViewMenu(); renderViews(); renderMarks(); renderConn(); renderActivity(); $("#wren-save").textContent = statusEl.textContent || "—"; });
  new MutationObserver(renderAll).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class", "hidden", "data-conn", "data-state", "title"] });
  new MutationObserver(renderAll).observe(document.body, { childList: true });
  window.addEventListener("load", () => { renderAll(); syncAppearance(); });
  window.addEventListener("rodin-activity", renderAll);
  window.vesselShell = { go, closeMenus, render: renderAll };
})();
