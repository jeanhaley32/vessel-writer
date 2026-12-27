// Wren m5-chat: the chat as a docked panel. panel.js still owns the transcript, the stream and sending; this moves its
// pane into #wren-chat, owns whether the panel is shown (the pill, bubble, floating and split geometries are hidden by
// m5-chat.css), and changes "Ask about this" to put the selection in the box and wait for the question. A minimized panel
// leaves a "Chat" pill at the bottom right that brings it back. The relay only streams replies and keeps no history, so
// the transcript lives in the browser (panel.js's vw_chat_hist); a second copy kept here fills in any of your own
// messages that list is missing after a reload. On a phone the panel is a sheet that the tab bar of m11-phone.js shows
// (body[data-sheet="chat"]), never remembered from one visit to the next.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const wrap = $("#wren-chat"), body = document.body;
  const AI = (window.vesselConfig && window.vesselConfig.assistant) || "Assistant";
  const OPEN_KEY = "vw_wren_chat", LOG_KEY = "vw_wren_chat_log", LOG_CAP = 200;
  const phone = window.matchMedia("(max-width: 760px)");
  const inChatView = () => body.classList.contains("mode-chat");
  // an upright tablet has room for the page or the chat: it starts folded there, and its state is kept apart
  const upright = window.matchMedia("(any-pointer: coarse) and (min-width: 761px) and (max-width: 1024px)");
  const openKey = () => OPEN_KEY + (upright.matches ? "_upright" : "");
  let panel = null, open = false;
  const recall = () => { const saved = localStorage.getItem(openKey()); open = saved === null ? !phone.matches && !upright.matches : saved === "1"; };

  // --- transcript copy: every message shown is also kept in LOG_KEY, and a reload puts back the ones panel.js lost ---
  const roleOf = (n) => (n.classList.contains("user") ? "user" : "rodin");
  // a reply drawn from markdown carries its source (data-text): its rendered text differs from what was logged before
  const textOf = (n) => {
    if (n.dataset.text !== undefined) return n.dataset.text.trim();
    const c = n.cloneNode(true); c.querySelector(".quote")?.remove(); return c.textContent.trim();
  };
  const same = (n, e) => roleOf(n) === e.role && textOf(n).slice(0, 40) === e.text.slice(0, 40);
  const readLog = () => { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; } };
  const parts = window.vesselParts;
  const writeLog = (log) => { if (parts?.isOut("chat")) return; try { localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-LOG_CAP))); } catch { /* storage full or private mode: the page session still shows everything */ } };
  const msgs = (b) => [...b.children].filter((n) => n.classList && n.classList.contains("msg"));

  function remember(transcript) {
    let log = readLog();
    const have = msgs(transcript);
    if (log.length) {
      // walk the log against what panel.js drew; a user message with no node goes back in before the next one that matches
      let i = 0;
      for (const e of log) {
        if (have[i] && same(have[i], e)) { i++; continue; }
        if (e.role !== "user" || !e.text) continue;
        const n = document.createElement("div");
        n.className = "msg user"; n.textContent = e.text;
        if (have[i]) have[i].before(n); else transcript.append(n);
      }
      transcript.scrollTop = transcript.scrollHeight;
    }
    log = msgs(transcript).map((n) => ({ role: roleOf(n), text: textOf(n) }));
    writeLog(log);
    new MutationObserver((muts) => {
      const add = [];
      for (const m of muts) for (const n of m.addedNodes) if (n.classList && n.classList.contains("msg")) add.push({ role: roleOf(n), text: textOf(n) });
      if (add.length) writeLog(readLog().concat(add));
    }).observe(transcript, { childList: true });
  }

  function init() {
    panel = $("#chat-panel");
    if (!wrap || !panel) return;                    // no relay configured: no chat to dock
    recall();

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
    const min = document.createElement("button");
    min.className = "wren-min"; min.type = "button"; min.textContent = "Minimize"; min.title = `Minimize the chat with ${AI}`;
    const close = document.createElement("button");
    close.className = "wren-close"; close.type = "button"; close.textContent = "Close"; close.title = `Close the chat with ${AI}`;
    // Chat view width: a centred column, a wider one, or the whole area; remembered per browser
    const WIDTHS = [["column", "Column", "a centred column"], ["wide", "Wide", "a wide column"], ["full", "Full", "the full width"]], WIDTH_KEY = "vw_chat_width";
    const width = document.createElement("button");
    width.className = "wren-chat-width"; width.type = "button";
    const setWidth = (w) => {
      const i = Math.max(0, WIDTHS.findIndex(([k]) => k === w)), [k, label, what] = WIDTHS[i], [, , next] = WIDTHS[(i + 1) % WIDTHS.length];
      body.dataset.chatWidth = k; width.textContent = label;
      width.title = width.ariaLabel = `Chat width: ${what}. Click for ${next}.`;
      try { localStorage.setItem(WIDTH_KEY, k); } catch { /* private mode: this page keeps it */ }
    };
    width.onclick = () => setWidth(WIDTHS[(WIDTHS.findIndex(([k]) => k === body.dataset.chatWidth) + 1) % WIDTHS.length][0]);
    let savedWidth = null; try { savedWidth = localStorage.getItem(WIDTH_KEY); } catch { /* none */ }
    setWidth(savedWidth);
    $(".chat-title", panel).after(state);
    const away = document.createElement("button");
    away.className = "part-out"; away.type = "button"; away.title = away.ariaLabel = "Open in its own window";
    away.innerHTML = '<svg class="i"><use href="#i-out"/></svg>';
    away.onclick = () => { setOpen(true); parts?.out("chat"); };
    head.append(width, away, expand, min, close);
    const pill = document.createElement("button");
    pill.id = "wren-chat-pill"; pill.type = "button"; pill.hidden = true;
    pill.innerHTML = `<svg class="i"><use href="#i-chat"/></svg><span>Chat</span><i class="dot" hidden></i>`;
    pill.title = `Open the chat with ${AI} (Ctrl J)`;
    body.append(pill);
    const hint = document.createElement("span");
    hint.className = "wren-hint"; hint.textContent = "Enter sends. Paste or drop an image to attach it.";
    ta.after(hint);

    const isOpen = () => parts?.mine ? parts.mine === "chat" : phone.matches ? body.dataset.sheet === "chat" : open;
    const sync = () => {
      const show = !parts?.isOut("chat") && (inChatView() || isOpen());
      if (wrap.hidden === show) wrap.hidden = !show;
      if (show) head.classList.remove("alert");
      pill.hidden = show;
      $(".dot", pill).hidden = !head.classList.contains("alert");
      const chat = inChatView();
      expand.title = expand.ariaLabel = chat ? "Back to the document" : "Chat view: give the conversation the writing area";
      expand.setAttribute("aria-pressed", String(chat));
      window.vesselShell?.render();
    };
    const setOpen = (v, focus) => {
      if (parts?.mine) { if (!v) window.close(); }
      else if (parts?.isOut("chat")) parts.out("chat");
      else if (phone.matches) window.vesselPhone?.setSheet(v ? "chat" : "");
      else { open = v; localStorage.setItem(openKey(), v ? "1" : "0"); }
      sync();
      if (v && focus) { ta.focus(); $(".chat-body", panel).scrollTop = 1e9; }
    };
    const toggle = () => {
      if (inChatView()) { ta.focus(); return; }
      setOpen(parts?.isOut("chat") || !isOpen(), true);
    };

    // our switches win over panel.js and the shell, which would toggle a bar or the old pane
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-panel=chat]")) { e.stopPropagation(); toggle(); }
      else if (e.target.closest(".ctx-ask")) { e.stopPropagation(); ask(); }
    }, true);
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyJ") { e.preventDefault(); e.stopImmediatePropagation(); toggle(); }
    }, true);
    // No collapsing bar: panel.js collapses its writer-mode bar on a click on the header, and a docked panel has none.
    // Only the header's own clicks are stopped; anything clickable in the transcript (a diagram) gets its click.
    panel.addEventListener("click", (e) => { if (e.target.closest(".chat-head") && !e.target.closest("button")) e.stopPropagation(); }, true);
    expand.onclick = () => window.vesselShell?.go[inChatView() ? "documents" : "chat"]();
    pill.onclick = () => setOpen(true, true);
    min.onclick = close.onclick = () => { setOpen(false); if (inChatView()) window.vesselShell?.go.documents(); };   // the phone's Chat view has Close, not Minimize

    // "Ask about this": the quoted selection goes into the box and waits for the question
    function ask() {
      const ctx = $("#chat-ctx"), sel = ((ctx && ctx.dataset.sel) || "").trim();
      if (ctx) ctx.hidden = true;
      if (parts?.isOut("chat")) { parts.ask(sel); return; }
      fill(sel);
    }
    function fill(sel) {
      if (!inChatView()) setOpen(true);
      ta.value = sel ? `“${sel}”\n\n` : "";
      ta.dispatchEvent(new Event("input"));
      ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    }

    // a reply that lands while the panel is hidden marks the Chat switch (the shell reads .chat-head.alert)
    new MutationObserver((muts) => {
      if (!wrap.hidden) return;
      for (const m of muts) for (const n of m.addedNodes) if (n.classList && n.classList.contains("rodin")) head.classList.add("alert");
      sync();
    }).observe($(".chat-body", panel), { childList: true });

    remember($(".chat-body", panel));
    parts?.on("ask", fill);
    parts?.on("change", (name, isAway) => {
      if (name !== "chat") return;
      if (isAway) { window.vesselChat.pause(); if (inChatView()) window.vesselShell?.go.documents(); sync(); return; }
      window.vesselChat.reload();
      setTimeout(() => { writeLog(msgs($(".chat-body", panel)).map((n) => ({ role: roleOf(n), text: textOf(n) }))); sync(); });   // after the observer above has seen the redrawn messages
    });

    const dot = $(".chat-dot", panel);
    const renderState = () => { state.textContent = dot.classList.contains("offline") ? "Disconnected" : dot.classList.contains("live") ? "Connected" : "Connecting…"; };
    new MutationObserver(renderState).observe(dot, { attributes: true, attributeFilter: ["class"] });
    new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ["class", "data-sheet"] });
    phone.addEventListener("change", sync);
    upright.addEventListener("change", () => { recall(); sync(); });
    renderState(); sync();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
