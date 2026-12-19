// Wren m11-phone: the shell on a phone (max-width 760px). The page bar becomes the one top bar, with the menu button, the
// title and the comment, History, View and Appearance buttons; the views and the Go to field live in the drawer; and a
// bottom tab bar shows one panel at a time as a sheet: Tickets, the assistant's chat, or the terminal. m5-chat.js and
// m8-dock.js read body[data-sheet] for which panel is shown, so a panel nobody asked for stays empty, and the terminal's
// connection exists only while its sheet is up. Nothing is remembered from one visit to the next: the page opens on the
// document. The drawer has a scrim that only closes it, and a sheet's scrim only closes the sheet. Wider than a phone the
// bar, the views and the buttons are put back where wren.html has them.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const body = document.body, root = document.documentElement;
  const CONFIG = window.vesselConfig || {};
  const phone = window.matchMedia("(max-width: 760px)");
  const bar = $("#bar"), topbar = $(".topbar"), views = $(".views"), sidebar = $("#sidebar"), main = $("#main"), tabbar = $("#wren-tabbar");
  if (!bar || !topbar || !views || !sidebar || !main || !tabbar) return;
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const frame = (fn) => { let queued = false; return () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fn(); }); }; };

  // ---- the sheet: which panel the tab bar is showing, if any ----
  const sheet = () => body.dataset.sheet || "";
  function setSheet(name) {
    if (sheet() === name) return;
    if (name) { body.dataset.sheet = name; body.classList.remove("side-open"); } else delete body.dataset.sheet;
  }
  const inFullView = () => ["mode-chat", "view-tickets", "view-tools"].some((c) => body.classList.contains(c)) || !!window.vesselRail?.isFull?.();
  const active = () => sheet() || (body.classList.contains("mode-chat") ? "chat" : body.classList.contains("view-tickets") ? "tickets" : "");
  function showPage() {
    setSheet("");
    if (!inFullView()) return;
    if (body.classList.contains("view-tools")) $("#wren-view-tools")?.click();     // a second click on Tools closes its page
    window.vesselShell?.go.documents();
  }
  function showSheet(name) {
    if (inFullView()) showPage();
    setSheet(name);
  }
  const available = {
    tickets: () => !!CONFIG.tickets,
    chat: () => !!CONFIG.relay && !!$("#chat-panel"),
    terminal: () => !!window.vesselDock?.allowed("terminal"),
  };

  // ---- the drawer and the scrims ----
  // app.js switches the menu button between the drawer and zen at 640px, the old page's phone width; here it is 760px
  const drawerOpen = () => body.classList.contains("side-open");
  document.addEventListener("click", (e) => {
    if (!phone.matches || !e.target.closest("#toggle-side")) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (body.classList.toggle("side-open")) setSheet("");
  }, true);
  document.addEventListener("click", (e) => {
    if (phone.matches && drawerOpen() && !sidebar.contains(e.target) && !e.target.closest("#toggle-side")) body.classList.remove("side-open");
  });
  $("#wren-scrim")?.addEventListener("click", () => { if (drawerOpen()) body.classList.remove("side-open"); else setSheet(""); });
  $("#wren-drawer-close")?.addEventListener("click", () => body.classList.remove("side-open"));

  // ---- the tab bar ----
  const tabs = {};
  for (const button of tabbar.querySelectorAll("[data-tab]")) tabs[button.dataset.tab] = button;
  const ticketCount = $("[data-ticket-count]", tabs.tickets), unreadMark = $(".tab-unread", tabs.chat);
  const openCount = () => { const n = $("#wren-view-tickets .dk-count"); return n && !n.hidden ? n.textContent : ""; };
  const chatUnread = () => !!$(".chat-head.alert");

  const render = frame(() => {
    const current = active();
    for (const [name, button] of Object.entries(tabs)) {
      if (available[name]) button.hidden = !available[name]();
      button.setAttribute("aria-pressed", String(name === "documents" ? current === "" : name === current));
    }
    const count = openCount();
    ticketCount.hidden = !count; ticketCount.textContent = count;
    unreadMark.hidden = !chatUnread() || current === "chat";
    tabs.chat.dataset.unread = String(!unreadMark.hidden);
  });

  tabbar.addEventListener("click", (e) => {
    const button = e.target.closest("[data-tab]");
    if (!button) return;
    const name = button.dataset.tab;
    if (name !== "documents") { if (active() === name) showPage(); else showSheet(name); return; }
    const drawerWasOpen = body.classList.contains("side-open");     // the page's outside-click handler closes the drawer after this
    if (active() || inFullView()) showPage();
    else if (!drawerWasOpen) setTimeout(() => body.classList.add("side-open"));
  });
  views.addEventListener("click", (e) => { if (!e.target.closest("a")) return; setSheet(""); body.classList.remove("side-open"); });   // they are in the drawer now

  // ---- one top bar: the page bar carries View and Appearance, and the views move into the drawer ----
  const menuButtons = ["m-view", "m-appearance"].map((id) => $(`[data-menu="${id}"]`, topbar));
  function place() {
    if (phone.matches) {
      topbar.before(bar);
      $("#history-btn", bar).after(...menuButtons);
      sidebar.prepend(views);
    } else {
      setSheet("");
      main.prepend(bar);
      topbar.append(...menuButtons);
      $(".wordmark", topbar).after(views);
    }
    render();
  }
  phone.addEventListener("change", () => { body.classList.remove("side-open"); place(); });

  // the page bar takes two or three rows when the page is narrow, and the History list hangs from its foot
  if (window.ResizeObserver) new ResizeObserver(() => root.style.setProperty("--bar-h", bar.offsetHeight + "px")).observe(bar);

  // ---- Preview has no button in the phone's bar, so it is in the View menu ----
  const previewButton = $("#view-btn"), viewMenu = $("#m-view");
  if (previewButton && viewMenu) {
    const item = make("button", "menu-item only-phone");
    item.type = "button"; item.setAttribute("role", "menuitem"); item.dataset.act = "mode";
    const label = () => { const text = previewButton.getAttribute("aria-pressed") === "true" ? "Back to writing" : "Preview"; if (item.textContent !== text) item.textContent = text; };
    item.addEventListener("click", () => previewButton.click());
    new MutationObserver(label).observe(previewButton, { attributes: true, attributeFilter: ["aria-pressed"] });
    label();
    viewMenu.prepend(item);
  }

  // ---- the keyboard: with it up the tab bar steps aside and the sheet ends where the keyboard starts ----
  const viewport = window.visualViewport;
  let fullHeight = window.innerHeight;
  const typing = () => !!document.activeElement && document.activeElement.matches("textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), [contenteditable=true]");
  const renderKeyboard = frame(() => {
    const visible = viewport ? viewport.height : window.innerHeight;
    if (!typing()) fullHeight = Math.max(window.innerHeight, visible);
    const covered = viewport ? Math.max(0, window.innerHeight - visible - viewport.offsetTop) : 0;
    root.style.setProperty("--kb", covered + "px");
    body.classList.toggle("kb-open", phone.matches && typing() && fullHeight - visible > 120);
  });
  if (viewport) { viewport.addEventListener("resize", renderKeyboard); viewport.addEventListener("scroll", renderKeyboard); }
  window.addEventListener("resize", renderKeyboard);
  document.addEventListener("focusin", renderKeyboard);
  document.addEventListener("focusout", renderKeyboard);

  const scrollChatToEnd = () => requestAnimationFrame(() => $(".chat-body", $("#chat-panel") || document)?.scrollTo(0, 1e9));
  new MutationObserver(() => {
    if (sheet() && inFullView()) setSheet("");          // a view that takes the whole page leaves no sheet over it
    if (sheet() === "chat") scrollChatToEnd();
    render();
  }).observe(body, { attributes: true, attributeFilter: ["class", "data-sheet"] });
  const ticketsLink = $("#wren-view-tickets");
  if (ticketsLink) new MutationObserver(render).observe(ticketsLink, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"], characterData: true });

  // the chat panel, the writer and m3's save banner (which goes after #bar in the page) are built after this script runs
  function whenBuilt() {
    if (phone.matches) place();
    const head = $(".chat-head");
    if (head) new MutationObserver(render).observe(head, { attributes: true, attributeFilter: ["class"] });
    const closeSheets = () => { setSheet(""); body.classList.remove("side-open"); };
    window.vesselWriter?.onDocOpening?.(closeSheets);    // the tap is answered in the page behind the sheet
    window.vesselWriter?.onDocOpened(closeSheets);
    render();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenBuilt); else whenBuilt();
  window.addEventListener("load", render);
  window.vesselPhone = { sheet, setSheet };
})();
