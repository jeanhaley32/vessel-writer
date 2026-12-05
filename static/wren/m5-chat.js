// Wren m5-chat: the chat as a docked panel. panel.js still owns the transcript, the stream and sending; this moves its
// pane into #wren-chat, owns whether the panel is shown (the pill, bubble, floating and split geometries are hidden by
// m5-chat.css), and changes "Ask about this" to put the selection in the box and wait for the question.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const wrap = $("#wren-chat"), body = document.body;
  const AI = (window.vesselConfig && window.vesselConfig.assistant) || "Assistant";
  const OPEN_KEY = "vw_wren_chat";
  const phone = window.matchMedia("(max-width: 640px)");
  const inChatView = () => body.classList.contains("mode-chat");
  let panel = null, open = false;

  function init() {
    panel = $("#chat-panel");
    if (!wrap || !panel) return;                    // no relay configured: no chat to dock
    const saved = localStorage.getItem(OPEN_KEY);
    open = saved === null ? !phone.matches : saved === "1";

    body.classList.remove("chat-full");
    panel.hidden = false;
    for (const p of ["left", "top", "right", "bottom", "width", "height"]) panel.style[p] = "";   // the floating pane's saved geometry
    wrap.append(panel);
    panel.style.setProperty("--wren-ai", JSON.stringify(AI));

    const head = $(".chat-head", panel), ta = $(".chat-input textarea", panel), input = $(".chat-input", panel);
    const state = document.createElement("small");
    state.className = "wren-state";
    const expand = document.createElement("button");
    expand.className = "wren-expand"; expand.type = "button";
    expand.innerHTML = '<svg class="i"><use href="#i-wide"/></svg>';
    const close = document.createElement("button");
    close.className = "wren-close"; close.type = "button"; close.textContent = "Close"; close.title = `Close the chat with ${AI}`;
    $(".chat-title", panel).after(state);
    head.append(expand, close);
    const hint = document.createElement("span");
    hint.className = "wren-hint"; hint.textContent = "Enter sends. Paste or drop an image to attach it.";
    ta.after(hint);

    const sync = () => {
      const show = inChatView() || open;
      if (wrap.hidden === show) wrap.hidden = !show;
      if (show) head.classList.remove("alert");
      const chat = inChatView();
      expand.title = expand.ariaLabel = chat ? "Back to the document" : "Chat view: give the conversation the writing area";
      expand.setAttribute("aria-pressed", String(chat));
      window.vesselShell?.render();
    };
    const setOpen = (v, focus) => {
      open = v; localStorage.setItem(OPEN_KEY, v ? "1" : "0");
      sync();
      if (v && focus) { ta.focus(); $(".chat-body", panel).scrollTop = 1e9; }
    };
    const toggle = () => {
      if (inChatView()) { ta.focus(); return; }
      setOpen(!open, true);
    };

    // our switches win over panel.js and the shell, which would toggle a bar or the old pane
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-panel=chat]")) { e.stopPropagation(); toggle(); }
      else if (e.target.closest(".ctx-ask")) { e.stopPropagation(); ask(); }
    }, true);
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyJ") { e.preventDefault(); e.stopImmediatePropagation(); toggle(); }
    }, true);
    panel.addEventListener("click", (e) => { if (!e.target.closest("button")) e.stopPropagation(); }, true);   // no collapsing bar
    expand.onclick = () => window.vesselShell?.go[inChatView() ? "documents" : "chat"]();
    close.onclick = () => setOpen(false);

    // "Ask about this": the quoted selection goes into the box and waits for the question
    function ask() {
      const ctx = $("#chat-ctx"), sel = ((ctx && ctx.dataset.sel) || "").trim();
      if (ctx) ctx.hidden = true;
      if (!inChatView()) setOpen(true);
      ta.value = sel ? `“${sel}”\n\n` : "";
      ta.dispatchEvent(new Event("input"));
      ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    }

    // a reply that lands while the panel is hidden marks the Chat switch (the shell reads .chat-head.alert)
    new MutationObserver((muts) => {
      if (!wrap.hidden) return;
      for (const m of muts) for (const n of m.addedNodes) if (n.classList && n.classList.contains("rodin")) head.classList.add("alert");
    }).observe($(".chat-body", panel), { childList: true });

    const dot = $(".chat-dot", panel);
    const renderState = () => { state.textContent = dot.classList.contains("offline") ? "Disconnected" : dot.classList.contains("live") ? "Connected" : "Connecting…"; };
    new MutationObserver(renderState).observe(dot, { attributes: true, attributeFilter: ["class"] });
    new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["class"] });
    renderState(); sync();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
