// vessel chat pane — a movable, minimizable dock that talks to the relay over
// the tailnet (/relaychat SSE + POST). Portable: no dependencies, no build. The
// assistant's replies render as markdown when markdown.js and marked are on the
// page, and as plain text when they are not.
// Exposes window.vesselChat = { toggle, send(text, quote), open, minimize }.
(() => {
  const CONFIG = window.vesselConfig || { owner: "You", assistant: "Assistant", relay: "" };
  const AI = CONFIG.assistant;
  // No relay configured: the chat pane, its button and "Ask" stay hidden, and
  // nothing connects. Comments on a selection still work.
  const HAS_RELAY = !!CONFIG.relay && (window.vesselParts?.mine ?? "chat") === "chat";      // the list or the terminal in its own window has no chat to keep
  const STREAM = CONFIG.relay + "/stream", SEND = CONFIG.relay + "/send";
  const LS = { pos: "vw_chat_pos", open: "vw_chat_open", min: "vw_chat_min", size: "vw_chat_size", hist: "vw_chat_hist", seen: "vw_chat_seen", pillpos: "vw_chat_pillpos", dock: "vw_chat_dock", dockw: "vw_chat_dockw", full: "vw_chat_full", chatfs: "vw_chat_fs", bubblepos: "vw_chat_bubblepos", baropen: "vw_chat_baropen", splith: "vw_chat_splith" };
  const HIST_CAP = 200;
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  // --- build DOM ---
  const panel = el("div", { id: "chat-panel", hidden: true });
  panel.innerHTML = `
    <div class="chat-dock-grip" title="Drag to resize"></div>
    <div class="chat-split-grip" title="Drag to resize"></div>
    <div class="chat-head">
      <span class="chat-dot"></span>
      <span class="chat-title">${esc(AI)}</span>
      <button class="mode-toggle chat-to-write" data-mode="chat" title="Chat mode. Click for Write mode">Chat</button>
      <button class="fs-step chat-fs-dec" title="Smaller text">A&minus;</button>
      <button class="fs-step chat-fs-inc" title="Larger text">A+</button>
      <button class="chat-dock" title="Anchor to right / float">&#9707;</button>
      <button class="chat-full" title="Fullscreen (Esc to exit)">&#9974;</button>
      <button class="chat-min" title="Minimize">–</button>
      <button class="chat-close" title="Close">&times;</button>
    </div>
    <div class="chat-body"></div>
    <div class="chat-input">
      <div class="chat-attach" hidden></div>
      <textarea placeholder="Message ${esc(AI)}…" rows="1"></textarea>
      <button class="chat-send">Send</button>
    </div>`;
  const bubble = el("div", { id: "chat-bubble", hidden: true });
  bubble.innerHTML = `
    <div class="bubble-head"><span class="bubble-who">${esc(AI)}</span><button class="bubble-x" title="Dismiss">&times;</button></div>
    <div class="bubble-text"></div>
    <div class="bubble-actions"><button class="bubble-open">Open chat</button></div>`;
  const ctx = el("div", { id: "chat-ctx", hidden: true });
  ctx.innerHTML = (HAS_RELAY ? `<button class="ctx-ask">Ask ${esc(AI)} about this</button>` : "") + `<button class="ctx-comment">Comment on this</button>`;
  const pill = el("div", { id: "chat-pill", hidden: true, role: "button", tabindex: "0", title: "Open chat (⌘J)" });
  pill.innerHTML = `<span class="pill-dot"></span><span class="pill-label">${esc(AI)}</span>`;
  // Shown while the reply stream is down. Built from nodes and textContent,
  // never innerHTML, like every other string that reaches the pane.
  const banner = el("div", { class: "chat-banner", role: "status", hidden: true });
  const bannerText = el("span", { class: "chat-banner-text" });
  const bannerRetry = el("button", { class: "chat-banner-retry", type: "button" });
  bannerRetry.textContent = "Retry now";
  banner.append(bannerText, bannerRetry);
  document.addEventListener("DOMContentLoaded", mount);
  if (document.readyState !== "loading") mount();
  function mount() {
    if (ctx.isConnected) return;
    if (!HAS_RELAY) {
      document.body.classList.add("no-relay");
      document.body.append(ctx);
      wireContextMenu();
      // the Write/Chat toggle goes with the chat; the Board button stays
      for (const id of ["#chat-btn", "#mode-switch .mode-toggle", "#listen-slot"]) {
        const node = document.querySelector(id);
        if (node) node.hidden = true;
      }
      return;
    }
    document.body.append(panel, bubble, ctx, pill);
    head().after(banner);
    wire();
    wireContextMenu();
    wirePlace();
    restoreHistory();
    restorePosition();
    restorePillPosition();
    restoreDock();
    restoreFull();
    applyChatFs();
    persistFloatingSize();
    // Write mode is a split: the chat is open under the document unless it was
    // collapsed, at the height its divider was last dragged to.
    // Before the split, the bar started collapsed and that was saved, so most
    // browsers hold a "collapsed" from the old design. Reset it once.
    if (!load("vw_chat_split_v", false)) { save(LS.baropen, true); save("vw_chat_split_v", true); }
    if (load(LS.baropen, true)) document.body.classList.add("chat-bar-open");
    applySplit(load(LS.splith, null));
    if (load(LS.open, false)) { load(LS.min, false) ? minimizePanel() : showPanel(); }
    // the first connect gets a moment before "offline" is shown, so a normal load doesn't flash it
    setTimeout(() => { graceOver = true; renderStream(); }, GRACE_MS);
    connect();
  }
  const inMode = () => document.body.classList.contains("mode-chat") || document.body.classList.contains("mode-writer");

  const dot = () => panel.querySelector(".chat-dot");
  const body = () => panel.querySelector(".chat-body");
  const ta = () => panel.querySelector(".chat-input textarea");
  const head = () => panel.querySelector(".chat-head");

  // --- SSE stream (watchdog) ---
  // The browser reconnects an EventSource by itself, but gives up for good after
  // some failures (a non-200 while relayd restarts, a proxy error). The pane can
  // still POST then, so messages go out while every reply is lost. A stream that
  // reaches CLOSED is replaced by hand with backoff, and while the stream is not
  // open the pane says so and refuses to send.
  const RETRY_MS = [1000, 2000, 5000, 10000, 30000];
  const GRACE_MS = 1500;
  let es = null, retryTimer = null, tickTimer = null, retryAt = 0, failures = 0, graceOver = false;
  const streamOpen = () => !!(es && es.readyState === 1);
  let seen = Number(load(LS.seen, 0)) || 0;      // the id of the last message shown
  function sawUpTo(id) { if (id > seen) { seen = id; save(LS.seen, Math.max(id, Number(load(LS.seen, 0)) || 0)); } }

  function connect() {
    clearTimeout(retryTimer); clearInterval(tickTimer); retryAt = 0;
    if (es) { es.onopen = es.onerror = es.onmessage = null; es.close(); es = null; }   // never two streams
    let stream;
    // what was sent while this device was away is held by relayd, which sends it on when told what was seen last
    try { stream = es = new EventSource(STREAM + (seen ? "?after=" + seen : "")); } catch { scheduleRetry(); return; }
    stream.onopen = () => { failures = 0; clearInterval(tickTimer); renderStream(); };
    stream.onerror = () => {
      if (es !== stream) return;
      if (stream.readyState === 2) { stream.close(); es = null; scheduleRetry(); }   // CLOSED: the browser has given up
      renderStream();
    };
    stream.onmessage = (ev) => {
      let text = ev.data, at;
      try { const j = JSON.parse(ev.data); if (j && typeof j.text === "string") { text = j.text; at = Date.parse(j.ts); } } catch {}
      const id = Number(ev.lastEventId) || 0;
      if (id && id <= seen) return;
      sawUpTo(id);
      receive(text, at);
    };
    stream.addEventListener("at", (ev) => sawUpTo(Number(ev.data) || 0));      // where a page that has seen nothing starts from
    renderStream();
  }

  function scheduleRetry() {
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
    failures++;
    retryAt = Date.now() + delay;
    retryTimer = setTimeout(connect, delay);
    clearInterval(tickTimer); tickTimer = setInterval(renderStream, 1000);   // the banner's countdown
  }

  // One place decides what the pane looks like for the stream's state.
  function renderStream() {
    if (!panel.isConnected) return;
    const open = streamOpen(), off = !open && graceOver;
    for (const node of [dot(), pill]) {
      node.classList.toggle("live", open);
      node.classList.toggle("offline", off);
    }
    panel.classList.toggle("offline", off);
    const tip = off ? `Disconnected from ${AI}. Replies can't reach you.` : open ? `Connected to ${AI}` : "Connecting…";
    dot().title = tip;
    pill.title = off ? tip + " Click to open chat." : "Open chat (⌘J)";
    const sendBtn = panel.querySelector(".chat-send");
    sendBtn.disabled = !open;
    sendBtn.title = open ? "" : "Not connected";
    ta().placeholder = off ? `${AI} is unreachable. Your draft is kept.` : `Message ${AI}…`;
    banner.hidden = !off;
    if (off) {
      const wait = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      bannerText.textContent = `Disconnected from ${AI}. Replies can't reach you. ` + (retryAt ? `Reconnecting in ${wait}s…` : "Reconnecting…");
    }
  }

  const reviveStream = () => { if (!streamOpen()) connect(); };

  // Turn bare URLs into real links. Built from text nodes and createElement,
  // never innerHTML — the message text is untrusted and this path must not
  // become an injection point just because we wanted clickable links.
  const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/g;
  function appendLinked(parent, text) {
    let last = 0;
    for (const match of text.matchAll(URL_RE)) {
      if (match.index > last) parent.append(document.createTextNode(text.slice(last, match.index)));
      let href = match[0];
      // Trailing punctuation is almost always sentence punctuation, not URL.
      const trail = href.match(/[.,;:!?]+$/);
      if (trail) href = href.slice(0, -trail[0].length);
      const a = document.createElement("a");
      a.href = href;
      a.textContent = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      parent.append(a);
      if (trail) parent.append(document.createTextNode(trail[0]));
      last = match.index + match[0].length;
    }
    if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
  }

  // --- messaging ---
  const IMAGE_LINE = /^!\[\]\((api\/upload\/[0-9a-f]{20}\.(?:png|jpg|gif|webp))\)$/;
  // Text lines stay text; a line that is just an uploaded image shows the image.
  function appendBody(parent, text) {
    let run = [];
    const flush = () => { if (run.length) { appendLinked(parent, run.join("\n")); run = []; } };
    for (const line of text.split("\n")) {
      const m = IMAGE_LINE.exec(line);
      if (!m) { run.push(line); continue; }
      flush();
      const img = el("img", { class: "chat-img", src: m[1], alt: "" });
      img.addEventListener("load", keepPlace);
      parent.append(img);
    }
    flush();
  }

  // The assistant's replies render as markdown through markdown.js, which cleans them strictly and
  // hands back nodes, so this path stays free of innerHTML too. Your own messages stay plain text.
  // Without marked on the page a reply is plain text as well (false: the caller falls back).
  const UPLOAD_SRC = /^api\/upload\/[0-9a-f]{20}\.(?:png|jpg|gif|webp)$/;
  function appendMarkdown(parent, text) {
    const md = window.vesselMarkdown;
    const frag = md && md.available() && md.render(text);
    if (!frag) return false;
    const box = el("div", { class: "chat-md" });
    box.append(frag);
    // Only this writer's uploads show as pictures, as before. Any other image becomes a link to it,
    // so a reply cannot make the browser fetch from somewhere else just by being shown.
    for (const img of box.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      if (UPLOAD_SRC.test(src)) {
        img.classList.add("chat-img");
        img.addEventListener("load", keepPlace);
        continue;
      }
      const label = img.getAttribute("alt") || "image";
      if (!src || img.closest("a")) { img.replaceWith(label); continue; }
      const a = el("a", { href: src, target: "_blank", rel: "noopener noreferrer" });
      a.textContent = label;
      img.replaceWith(a);
    }
    if (addDiagrams(box) + addBoards(box)) parent.classList.add("chat-wide");   // a drawing gets the bubble's full width
    addChoices(box, text);
    if (window.vesselTypst && window.vesselTypst.renderIn(box, { viewer: true })) parent.classList.add("chat-wide");   // ```typst fences (typst-figures.js)
    parent.append(box);
    parent.dataset.text = text;   // the source, for anything that matches messages by text (Wren's transcript copy)
    return true;
  }

  // --- diagrams ---
  // A ```mermaid block in a reply is drawn by diagrams.js, which cleans what mermaid makes and shows it
  // in a shadow root. Drawing is lazy and one at a time: a diagram is drawn when it comes near the
  // visible part of the transcript, so a long history does not hold the pane up, and a reply that was
  // pinned to the bottom stays there when a drawing lands and changes its height. Under each one,
  // Copy source, and Insert into document when the page has an editor to insert into. A source mermaid
  // cannot draw shows as a code block with one line saying why. On a page without diagrams.js the block
  // stays the code block it was.
  const diagramSource = new WeakMap();   // figure → its mermaid source
  const diagramDrawn = new WeakMap();    // figure → what diagrams.js drew, for the viewer
  const diagramQueue = [];
  let diagramWatch = null, diagramBusy = false, diagramThemed = false;
  const diagramsOn = () => !!(window.vesselDiagrams && window.vesselDiagrams.available());

  function addDiagrams(box) {
    if (!diagramsOn()) return 0;
    const codes = box.querySelectorAll("pre > code.language-mermaid");
    for (const code of codes) code.parentElement.replaceWith(diagramFigure(code.textContent.replace(/\n$/, "")));
    return codes.length;
  }

  function diagramFigure(source) {
    const fig = el("div", { class: "chat-diagram", "data-state": "pending" });
    diagramSource.set(fig, source);
    const view = el("div", { class: "chat-diagram-view" });
    const open = () => { const drawn = diagramDrawn.get(fig); if (drawn) window.vesselDiagrams.openViewer(drawn, view); };
    view.addEventListener("click", open);
    view.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && diagramDrawn.has(fig)) { e.preventDefault(); open(); }
    });
    const actions = el("div", { class: "chat-diagram-actions" });
    const copy = el("button", { type: "button", class: "chat-diagram-copy" });
    copy.textContent = "Copy source";
    copy.onclick = async () => flash(copy, (await copyText(source)) ? "Copied" : "Copy failed");
    actions.append(copy);
    const writer = window.vesselWriter;
    if (writer && typeof writer.insertBlock === "function" && typeof writer.canInsert === "function") {
      const insert = el("button", { type: "button", class: "chat-diagram-insert" });
      insert.textContent = "Insert into document";
      insert.onclick = () => {
        const done = window.vesselWriter.insertBlock("```mermaid\n" + source + "\n```");
        flash(insert, done ? "Inserted" : "No document open");
        settleInsert();
      };
      actions.append(insert);
    }
    fig.append(view, actions);
    return fig;
  }

  // a button says what happened for a moment, then goes back to its label
  function flash(button, said) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = said;
    clearTimeout(button._flash);
    button._flash = setTimeout(() => { button.textContent = button.dataset.label; }, 1600);
  }

  // The clipboard API needs a secure context, and the writer is often reached over plain http on the
  // tailnet, so without it the text is copied the old way, from a selected scratch box.
  async function copyText(text) {
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall back */ }
    const box = el("textarea", { readonly: "", "aria-hidden": "true", style: "position:fixed;top:0;left:-9999px;opacity:0" });
    box.value = text;
    document.body.append(box);
    const was = document.activeElement;
    box.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    box.remove();
    if (was && was.focus) was.focus({ preventScroll: true });
    return ok;
  }

  // Insert works only with a document open in the editor; the buttons say so, and follow the editor.
  let insertHooked = false;
  function settleInsert() {
    const writer = window.vesselWriter;
    if (!writer || typeof writer.canInsert !== "function") return;
    if (!insertHooked && typeof writer.onDocOpened === "function") { insertHooked = true; writer.onDocOpened(settleInsert); }
    const can = writer.canInsert();
    const path = can && writer.currentPath ? writer.currentPath() || "" : "";
    for (const b of body().querySelectorAll(".chat-diagram-insert")) {
      b.disabled = !can;
      b.title = can ? `Insert at the cursor in ${path.split("/").pop()}` : "Open a document to insert this diagram";
    }
  }

  // Figures in a message just added to the transcript start waiting to come into view.
  function watchDiagrams(m) {
    const figs = m.querySelectorAll(".chat-diagram");
    if (!figs.length) return;
    if (!diagramThemed) {
      diagramThemed = true;
      // a new theme redraws what is drawn, again as each comes into view
      window.vesselDiagrams.onTheme(() => { for (const f of body().querySelectorAll(".chat-diagram[data-state='done']")) watchDiagram(f); });
    }
    figs.forEach(watchDiagram);
    settleInsert();
  }
  function watchDiagram(fig) {
    if (!("IntersectionObserver" in window)) { queueDiagram(fig); return; }
    if (!diagramWatch) {
      diagramWatch = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { diagramWatch.unobserve(e.target); queueDiagram(e.target); }
      }, { root: body(), rootMargin: "600px 0px" });
    }
    diagramWatch.observe(fig);
  }
  function queueDiagram(fig) {
    if (!diagramQueue.includes(fig)) diagramQueue.push(fig);
    drawDiagrams();
  }
  async function drawDiagrams() {
    if (diagramBusy) return;
    diagramBusy = true;
    try {
      while (diagramQueue.length) {
        const fig = diagramQueue.shift();
        const D = window.vesselDiagrams;
        if (!fig.isConnected || (fig.dataset.state === "done" && fig.dataset.theme === D.theme())) continue;
        const drawn = await D.render(diagramSource.get(fig));
        const pinned = atBottom();   // judged as the drawing lands, not when it was asked for
        if (drawn.error) failDiagram(fig, drawn.error);
        else {
          const view = fig.querySelector(".chat-diagram-view");
          D.mount(view, drawn);
          diagramDrawn.set(fig, drawn);
          fig.dataset.state = "done";
          fig.dataset.theme = drawn.theme;
          fig.dataset.type = drawn.type;
          view.setAttribute("role", "button");
          view.setAttribute("tabindex", "0");
          view.setAttribute("aria-label", "Diagram. Open it full screen");
          view.title = "Open full screen";
          if (drawn.theme !== D.theme()) watchDiagram(fig);   // the theme changed while it was being drawn
        }
        if (pinned) body().scrollTop = body().scrollHeight;
        await new Promise((ok) => setTimeout(ok));   // let input and paint in between drawings
      }
    } finally { diagramBusy = false; }
  }
  const atBottom = () => { const b = body(); return b.scrollHeight - b.scrollTop - b.clientHeight < 24; };

  // the source as the code block it would have been, and one line saying why it is not a drawing
  function failDiagram(fig, error) {
    const source = diagramSource.get(fig);
    const pre = el("pre", {}), code = el("code", { class: "language-mermaid" });
    code.textContent = source;
    pre.append(code);
    const why = el("p", { class: "chat-diagram-error" });
    why.textContent = "Diagram not drawn: " + error;
    fig.dataset.state = "failed";
    fig.replaceChildren(pre, why);
  }

  // --- boards ---
  // A ```board fence is a board of a document (board-embed.js): read-only, in a shadow root with its own copy of
  // board.css, kept current from the board stream, and a click opens it in the board pane. A fence that names no
  // document means the one open in the editor when the picture first has room. Without the embed module on the
  // page the block stays the code block it was.
  function addBoards(box) {
    const embed = window.vesselBoardEmbed;
    if (!embed || !embed.available()) return 0;
    const codes = box.querySelectorAll("pre > code.language-board");
    const open = () => (window.vesselWriter && window.vesselWriter.currentPath && window.vesselWriter.currentPath()) || null;
    for (const code of codes) code.parentElement.replaceWith(embed.figure(code.textContent, { shadow: true, doc: open }));
    return codes.length;
  }

  // --- multiple-choice answers ---
  // A reply that ends with a question and a numbered list of answers (markdown.js's choicesIn) gets
  // its list drawn as buttons instead: the same numbers, the same order, one tap each, and no second
  // copy of every option in a narrow pane. A tap sends "<n>. <item>" through send(), so the assistant
  // gets the number and what it meant, and that user message is what marks the pick, whether it came
  // from a tap, from typing the same line, or from history on a reload. Only the latest reply's
  // buttons work, and only until one is picked; typing a free answer works as always.
  function addChoices(box, text) {
    const found = window.vesselMarkdown.choicesIn(text);
    const list = box.lastElementChild;
    if (!found || !list || list.tagName !== "OL" || list.children.length !== found.count) return;
    const group = el("div", { class: "chat-choices", role: "group", "aria-label": "Answers" });
    [...list.children].forEach((li, i) => {
      const n = found.start + i;
      const button = el("button", { type: "button", class: "chat-choice", "aria-pressed": "false" });
      button.dataset.answer = `${n}. ${li.textContent.replace(/\s+/g, " ").trim()}`;
      const num = el("span", { class: "chat-choice-n" });
      num.textContent = n + ".";
      const label = el("span", { class: "chat-choice-label" });
      label.append(...inlineOf(li));
      button.append(num, label);
      button.disabled = true;   // settleChoices decides which set is live
      button.onclick = () => send(button.dataset.answer);
      group.append(button);
    });
    list.replaceWith(group);
  }
  // An item's text and inline formatting, fit to sit inside a button: no links or controls in it.
  function inlineOf(li) {
    const span = el("span", {});
    for (const n of [...li.cloneNode(true).childNodes]) span.append(...(n.nodeName === "P" ? [...n.childNodes] : [n]));
    span.querySelectorAll("a").forEach((a) => a.replaceWith(...a.childNodes));
    span.querySelectorAll("img, input").forEach((n) => n.remove());
    span.querySelectorAll("br").forEach((n) => n.replaceWith(" "));
    return [...span.childNodes];
  }
  const latestChoices = () => {
    const replies = body().querySelectorAll(".msg.rodin");
    const last = replies[replies.length - 1];
    return last ? last.querySelector(".chat-choices") : null;
  };
  // a message of yours whose first line is one of the live answers picks it
  function answerChoices(text) {
    const group = latestChoices();
    if (!group || group.classList.contains("answered")) return;
    const line = text.split("\n")[0].trim();
    const picked = [...group.querySelectorAll(".chat-choice")].find((b) => b.dataset.answer === line);
    if (!picked) return;
    group.classList.add("answered");
    picked.classList.add("picked");
    picked.setAttribute("aria-pressed", "true");
  }
  function settleChoices() {
    const live = latestChoices();
    for (const group of body().querySelectorAll(".chat-choices")) {
      const on = group === live && !group.classList.contains("answered");
      for (const b of group.querySelectorAll(".chat-choice")) b.disabled = !on;
    }
  }

  function appendMsg(role, text, quote, restoring, at) {
    const when = restoring ? at : at || Date.now();   // history kept before times were stored has none, and shows none
    const m = el("div", { class: "msg " + (role === "user" ? "user" : "rodin") });
    if (when) m.dataset.t = when;
    if (quote) { const q = el("span", { class: "quote" }); q.textContent = quote; m.append(q); }
    if (role === "user" || !appendMarkdown(m, text)) appendBody(m, text);
    if (role === "user") answerChoices(text);
    body().append(m);
    watchDiagrams(m);
    settleChoices();
    if (role === "user") follow = true;                   // your own message is always shown; a reply does not pull you away from what you are reading
    else if (!follow) jump.classList.add("news");
    keepPlace();
    if (!restoring && !window.vesselParts?.isOut("chat")) {      // out in its own window: that window keeps the history
      const h = load(LS.hist, []);
      h.push({ role, text, quote: quote || "", t: when });
      save(LS.hist, h.slice(-HIST_CAP));
    }
    return m;
  }

  function restoreHistory() {
    for (const m of load(LS.hist, [])) appendMsg(m.role, m.text, m.quote, true, m.t);
  }

  // The chat was in a window of its own: what was said there is in the history this page stopped keeping.
  function pause() {
    clearTimeout(retryTimer); clearInterval(tickTimer);
    if (es) { es.onopen = es.onerror = es.onmessage = null; es.close(); es = null; }
  }
  function reload() {
    for (const n of body().querySelectorAll(".msg")) n.remove();
    restoreHistory();
    seen = Math.max(seen, Number(load(LS.seen, 0)) || 0);
    follow = true; keepPlace();
    if (!es) connect();
  }

  function receive(text, at) {
    appendMsg("rodin", text, "", false, at);
    // if the pane isn't showing its body, surface the reply as a bubble
    if (panel.hidden) { showBubble(text); pill.classList.add("alert"); }
    // the collapsed writer-mode bar shows no transcript, so mark its header
    else if (document.body.classList.contains("mode-writer") && !document.body.classList.contains("chat-bar-open")) head().classList.add("alert");
  }

  // Images waiting to go out with the next message: {url, path}. The url is what
  // the transcript shows; the path is what Rodin is told, so he can open the file (a guest
  // instance gives no path, and Rodin is told the upload's name).
  let attached = [];

  function renderAttached() {
    const strip = panel.querySelector(".chat-attach");
    strip.replaceChildren(...attached.map((a, i) => {
      const chip = el("span", { class: "chat-chip" });
      chip.append(el("img", { src: a.url, alt: "" }));
      const x = el("button", { title: "Remove" });
      x.textContent = "×";
      x.onclick = () => { attached.splice(i, 1); renderAttached(); };
      chip.append(x);
      return chip;
    }));
    strip.hidden = attached.length === 0;
  }

  async function attachFiles(files) {
    const { imageFiles, uploadImage } = await import("./images.js?v=cf1");
    for (const file of imageFiles(files)) {
      try { attached.push(await uploadImage(file)); renderAttached(); }
      catch (e) { appendMsg("rodin", "⚠️ " + e.message); }
    }
    ta().focus();
  }

  async function send(text, quote) {
    if (!streamOpen()) { showPanel(); return; }   // replies would be lost; the banner explains why
    text = (text || "").trim();
    const images = attached; attached = []; renderAttached();
    if (!text && !images.length) return;
    const shown = [text, ...images.map((a) => `![](${a.url})`)].filter(Boolean).join("\n");
    const told = [text, ...images.map((a) => a.path ? `[image attached, file on this box: ${a.path}]` : `[image attached: ${a.name} in this writer's uploads]`)].filter(Boolean).join("\n");
    const m = appendMsg("user", shown, quote);
    // A send that fails in flight (a dropped connection, a relayd restart) is retried a few times.
    // Every attempt carries the same id, so relayd drops a repeat whose first answer was lost.
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const payload = JSON.stringify({ text: told, quote: quote || "", id });
    for (let attempt = 0; ; attempt++) {
      let r = null;
      try { r = await fetch(SEND, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload }); }
      catch { r = null; }
      if (r && r.ok) { m.classList.remove("pending"); m.title = ""; return; }
      const transient = !r || r.status >= 500 || r.status === 408 || r.status === 429;
      if (!transient || attempt >= SEND_RETRIES.length) {
        m.classList.remove("pending"); m.title = "";
        appendMsg("rodin", r ? `⚠️ couldn't send (${r.status})` : "⚠️ send failed — is the relay up?");
        return;
      }
      m.classList.add("pending"); m.title = "not sent yet; retrying";
      await new Promise((ok) => setTimeout(ok, SEND_RETRIES[attempt]));
    }
  }
  const SEND_RETRIES = [1000, 3000, 8000];

  // --- bubble (minimized reply) ---
  let bubbleTimer = null;
  function showBubble(text) {
    bubble.querySelector(".bubble-text").textContent = text;
    positionBubble();
    bubble.hidden = false;
  }
  function positionBubble() {
    // if the user has parked the bubble somewhere, honor it — future replies stick there
    const bp = load(LS.bubblepos, null);
    if (bp && Number.isFinite(bp.x) && Number.isFinite(bp.y)) {
      bubble.style.left = clamp(bp.x, 0, window.innerWidth - 60) + "px";
      bubble.style.top = clamp(bp.y, 0, window.innerHeight - 40) + "px";
      bubble.style.right = ""; bubble.style.bottom = "";
      return;
    }
    bubble.style.left = ""; bubble.style.top = "";
    if (!panel.hidden) {                       // panel open: hang under it
      const r = panel.getBoundingClientRect();
      bubble.style.right = (window.innerWidth - r.right) + "px";
      bubble.style.top = (r.bottom + 8) + "px"; bubble.style.bottom = "";
    } else if (!pill.hidden) {                  // minimized: sit just above the pill
      const r = pill.getBoundingClientRect();
      bubble.style.right = (window.innerWidth - r.right) + "px";
      bubble.style.bottom = (window.innerHeight - r.top + 8) + "px"; bubble.style.top = "";
    } else {                                     // closed: bottom-right
      bubble.style.right = "1.2rem"; bubble.style.bottom = "1.2rem"; bubble.style.top = "";
    }
  }

  // --- panel open/min/close + drag ---
  // --- the place in the conversation ---
  // A browser forgets how far a hidden element was scrolled, so coming back to the chat showed its beginning. The place is
  // kept here: the end, unless you had scrolled up to read, and then where you were, with a button that goes to the end.
  let follow = true, place = 0, wasShown = false;
  const jump = el("button", { class: "chat-jump", type: "button", hidden: true, title: "Go to the newest message", "aria-label": "Go to the newest message" });
  jump.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v13M6 12.5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const showJump = () => {
    jump.hidden = follow || body().clientHeight === 0;
    if (follow) jump.classList.remove("news");
    jump.title = jump.classList.contains("news") ? "New message below" : "Go to the newest message"; jump.setAttribute("aria-label", jump.title);
  };
  function keepPlace() {
    const b = body(), shown = b.clientHeight > 0;
    if (shown) { if (follow) b.scrollTop = b.scrollHeight; else if (!wasShown) b.scrollTop = place; }
    wasShown = shown; showJump();
  }
  function wirePlace() {
    panel.querySelector(".chat-input").append(jump);
    jump.addEventListener("click", () => { follow = true; keepPlace(); });
    body().addEventListener("scroll", () => {
      if (!wasShown || !body().clientHeight) return;      // the jump to 0 as it is shown again is not yours
      if (atBottom()) follow = true; else if (body().scrollTop < place) follow = false;      // only scrolling up lets go of the end
      place = body().scrollTop; showJump();
    }, { passive: true });
    new ResizeObserver(keepPlace).observe(body());
    new MutationObserver(() => requestAnimationFrame(keepPlace)).observe(document.body, { attributes: true, attributeFilter: ["class"] });      // a view that moves the pane
  }

  function scrollToBottom() { requestAnimationFrame(() => { body().scrollTop = body().scrollHeight; }); }
  // three states: shown (panel visible) · minimized (folded to the pill) · closed (nothing)
  function showPanel() {
    panel.hidden = false; pill.hidden = true;
    save(LS.open, true); save(LS.min, false);
    bubble.hidden = true; ta().focus(); scrollToBottom();
  }
  function minimizePanel() {
    panel.hidden = true; pill.hidden = false;
    renderStream();
    save(LS.open, true); save(LS.min, true);
  }
  function closePanel() {
    panel.hidden = true; pill.hidden = true;
    save(LS.open, false); save(LS.min, false);
  }
  function toggle() {
    // a mode owns whether the panel is on screen; ⌘J then works the bar or the input instead
    if (inMode()) {
      // Write mode: ⌘J opens a collapsed split and goes to the input; it never collapses it
      if (document.body.classList.contains("mode-writer") && !document.body.classList.contains("chat-bar-open")) toggleBar();
      else ta().focus();
      return;
    }
    panel.hidden ? showPanel() : minimizePanel();
  }

  // The saved position came from whatever viewport it was dragged in. On a
  // narrower one it is clamped so the whole pane stays on screen, and nothing
  // is written: unfolding again gets the position he actually chose.
  let appliedSize = null;   // what restorePosition last set, so the observer can tell a clamp from a user resize
  function restorePosition() {
    const s = load(LS.size, null);
    if (s && Number.isFinite(s.w) && Number.isFinite(s.h)) {
      panel.style.width = clamp(s.w, 240, window.innerWidth - 32) + "px";
      panel.style.height = clamp(s.h, 208, window.innerHeight - 32) + "px";
      appliedSize = { w: parseInt(panel.style.width, 10), h: parseInt(panel.style.height, 10) };
    }
    const p = load(LS.pos, null);
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      const { w, h } = floatingSize();
      panel.style.left = clamp(p.x, 0, Math.max(0, window.innerWidth - w)) + "px";
      panel.style.top = clamp(p.y, 0, Math.max(0, window.innerHeight - h)) + "px";
      panel.style.right = "auto"; panel.style.bottom = "auto";
    } else {
      panel.style.left = ""; panel.style.top = "";
      panel.style.right = "1.2rem"; panel.style.bottom = "1.2rem";
    }
  }

  // The pane's footprint once shown: its rendered size, or while hidden the
  // size it will render at (inline from the saved size, else the stylesheet's).
  function floatingSize() {
    if (panel.offsetWidth) return { w: panel.offsetWidth, h: panel.offsetHeight };
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const w = Math.min(parseFloat(panel.style.width) || 22 * rem, window.innerWidth - 2 * rem);
    const h = Math.min(parseFloat(panel.style.height) || 28 * rem, window.innerHeight - 2 * rem);
    return { w, h };
  }

  const isFloating = () => !panel.hidden && !inMode()
    && !document.body.classList.contains("chat-docked") && !document.body.classList.contains("chat-full");

  // Persist size after a drag-resize. Installed once: restorePosition runs on
  // every return to floating, and an observer per call would multiply writes.
  // Skipped while minimized (height is auto), docked or in a layout mode, where
  // the size on screen is the column's or the mode's, not the floating pane's;
  // and skipped when the size is the one restorePosition just applied, which
  // on a narrow viewport is the saved size clamped, not a size he chose.
  function persistFloatingSize() {
    let szTimer = null;
    const userResized = () => isFloating()
      && !(appliedSize && appliedSize.w === panel.offsetWidth && appliedSize.h === panel.offsetHeight);
    new ResizeObserver(() => {
      if (!userResized()) return;
      clearTimeout(szTimer);
      // checked again when the debounce lands: a mode entered meanwhile would
      // otherwise have its dimensions written as the floating size
      szTimer = setTimeout(() => { if (userResized()) save(LS.size, { w: panel.offsetWidth, h: panel.offsetHeight }); }, 300);
    }).observe(panel);
  }

  function restorePillPosition() {
    const p = load(LS.pillpos, null);
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      pill.style.left = clamp(p.x, 0, window.innerWidth - 40) + "px";
      pill.style.top = clamp(p.y, 0, window.innerHeight - 40) + "px";
      pill.style.right = "auto"; pill.style.bottom = "auto";
    }
  }

  // --- docked (anchored-right) mode ---
  // Floating and docked are orthogonal to shown/min/closed. Docked makes the
  // panel a right-hand flex column of <body> (full height); #main flexes to
  // fill the gap between sidebar and chat, so the editor reflows automatically.
  let lastDockW = null;
  function applyDockWidth() {
    const w = load(LS.dockw, null);
    if (Number.isFinite(w)) document.documentElement.style.setProperty("--chat-dock-w", Math.min(w, dockCeiling()) + "px");
  }
  const dockCeiling = () => Math.round(window.innerWidth * 0.6);
  function setDocked(on) {
    document.body.classList.toggle("chat-docked", on);
    save(LS.dock, on);
    if (on) {
      // hand layout control to CSS: clear the floating inline geometry so the
      // flex-basis var (not an inline width) drives the docked column size
      panel.style.left = panel.style.top = panel.style.right = panel.style.bottom = "";
      panel.style.width = panel.style.height = "";
      applyDockWidth();
    } else {
      restorePosition();   // back to the last floating position + size
    }
    positionBubble();
  }
  function restoreDock() {
    applyDockWidth();
    if (load(LS.dock, false)) setDocked(true);
  }

  // --- fullscreen mode ---
  // A third geometry, independent of floating/docked: the CSS overrides both,
  // so leaving fullscreen drops back into whichever one was underneath without
  // having to remember it here. Opening the panel is implied — fullscreen on a
  // closed panel would otherwise do nothing visible.
  function setFull(on) {
    document.body.classList.toggle("chat-full", on);
    save(LS.full, on);
    if (on && panel.hidden) showPanel();
    positionBubble();
  }
  function restoreFull() {
    if (load(LS.full, false)) setFull(true);
  }

  // --- relayC layout modes ---
  // app.js owns which mode is active and persists it; this only applies the
  // body classes and keeps the panel in a state the mode can actually render.
  // Nothing here is saved, so leaving a mode drops back to the floating or
  // docked geometry that was already stored — same contract as setFull.
  let activeMode = "";
  let shownByMode = false;   // the mode unhid a closed/minimised panel; put it back on exit
  function setMode(mode) {
    const chat = mode === "chat", writer = mode === "writer";
    const next = chat ? "chat" : writer ? "writer" : "";
    if (next === activeMode) return;
    activeMode = next;
    document.body.classList.toggle("mode-chat", chat);
    document.body.classList.toggle("mode-writer", writer);
    head().classList.remove("alert");
    if (!chat && !writer) {
      document.body.classList.remove("chat-bar-open");
      if (shownByMode) { shownByMode = false; applyStoredVisibility(); }
      if (!document.body.classList.contains("chat-docked")) restorePosition();
      positionBubble();
      return;
    }
    // both modes render the panel itself, so a hidden or pill-minimised panel
    // would leave the mode showing nothing at all
    if (panel.hidden) { panel.hidden = false; pill.hidden = true; shownByMode = true; }
    // Floating leaves inline left/top/width on the element, and an inline style
    // beats the mode's stylesheet rules — so a mode entered from a floating
    // panel would render it offset over the editor's header. Hand layout back
    // to CSS, exactly as setDocked does. Nothing new is stored: leaving the
    // mode restores the floating geometry from where it was already saved.
    clearInlineGeometry();
    positionBubble();
  }

  // shown/minimised/closed as stored, without writing any of it
  function applyStoredVisibility() {
    const open = load(LS.open, false), min = load(LS.min, false);
    panel.hidden = !open || min;
    pill.hidden = !(open && min);
  }

  function clearInlineGeometry() {
    panel.style.left = panel.style.top = panel.style.right = panel.style.bottom = "";
    panel.style.width = panel.style.height = "";
  }

  // --- Write-mode split: drag the divider above the chat to set its height ---
  const SPLIT_MIN = 120, splitCeiling = () => Math.round(window.innerHeight * 0.75);
  function applySplit(h) {
    if (Number.isFinite(h)) document.documentElement.style.setProperty("--chat-bar-open-h", clamp(h, SPLIT_MIN, splitCeiling()) + "px");
  }

  function toggleBar() {
    if (!document.body.classList.contains("mode-writer")) return;
    const open = document.body.classList.toggle("chat-bar-open");
    save(LS.baropen, open);
    if (open) { head().classList.remove("alert"); ta().focus(); scrollToBottom(); }
  }

  // --- chat text size (independent of the editor's) ---
  const CHAT_FS_MIN = 11, CHAT_FS_MAX = 22, CHAT_FS_DEF = document.body.classList.contains("wren") ? 15 : 14;
  function applyChatFs() {
    const v = load(LS.chatfs, CHAT_FS_DEF);
    panel.style.setProperty("--chat-fs", (Number.isFinite(v) ? v : CHAT_FS_DEF) + "px");
  }
  function bumpChatFs(delta) {
    const cur = load(LS.chatfs, CHAT_FS_DEF);
    const next = Math.max(CHAT_FS_MIN, Math.min(CHAT_FS_MAX, (Number.isFinite(cur) ? cur : CHAT_FS_DEF) + delta));
    save(LS.chatfs, next); applyChatFs();
  }

  let pillMoved = false;   // set by a pill drag; suppresses the open-on-click that follows

  function wire() {
    const launcher = document.querySelector("#chat-btn");
    if (launcher) launcher.onclick = toggle;
    panel.querySelector(".chat-min").onclick = minimizePanel;
    panel.querySelector(".chat-close").onclick = closePanel;
    panel.querySelector(".chat-dock").onclick = () => setDocked(!document.body.classList.contains("chat-docked"));
    panel.querySelector(".chat-full").onclick = () => setFull(!document.body.classList.contains("chat-full"));
    panel.querySelector(".chat-head").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;   // the header's own controls win
      if (document.body.classList.contains("mode-writer")) toggleBar();
    });
    // Escape leaves fullscreen, the convention everywhere else. Only when
    // fullscreen is actually on, so it doesn't swallow Escape from the editor.
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.body.classList.contains("chat-full") && !inMode()
          && !document.body.classList.contains("writer-full")) {
        e.preventDefault();
        setFull(false);
      }
    });
    panel.querySelector(".chat-fs-dec").onclick = () => bumpChatFs(-1);
    panel.querySelector(".chat-fs-inc").onclick = () => bumpChatFs(+1);

    // dock resize: drag the left-edge grip (only visible when docked). Docked to
    // the right edge, so width grows as the pointer moves left.
    const grip = panel.querySelector(".chat-dock-grip");
    let gdrag = false;
    grip.addEventListener("pointerdown", (e) => { gdrag = true; document.body.classList.add("col-resizing"); e.preventDefault(); });
    window.addEventListener("pointermove", (e) => {
      if (!gdrag) return;
      lastDockW = clamp(window.innerWidth - e.clientX, 260, dockCeiling());
      document.documentElement.style.setProperty("--chat-dock-w", lastDockW + "px");
      positionBubble();
    });
    onRelease(() => {
      if (!gdrag) return;
      gdrag = false; document.body.classList.remove("col-resizing");
      if (Number.isFinite(lastDockW)) save(LS.dockw, lastDockW);
    });
    // Write-mode split divider: dragging up grows the chat, down grows the document.
    const split = panel.querySelector(".chat-split-grip");
    let sdrag = false, lastSplit = null;
    split.addEventListener("pointerdown", (e) => { sdrag = true; document.body.classList.add("row-resizing"); e.preventDefault(); e.stopPropagation(); });
    split.addEventListener("click", (e) => e.stopPropagation());   // a drag must not collapse the bar
    window.addEventListener("pointermove", (e) => {
      if (!sdrag) return;
      lastSplit = clamp(window.innerHeight - e.clientY, SPLIT_MIN, splitCeiling());
      applySplit(lastSplit);
    });
    onRelease(() => {
      if (!sdrag) return;
      sdrag = false; document.body.classList.remove("row-resizing");
      if (Number.isFinite(lastSplit)) save(LS.splith, lastSplit);
    });
    // click opens the chat; a drag repositions it (see the drag handler below)
    pill.onclick = () => { if (pillMoved) { pillMoved = false; return; } pill.classList.remove("alert"); showPanel(); };
    pill.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pill.classList.remove("alert"); showPanel(); } };
    // frozen while the stream is down: the draft stays in the box
    const submitDraft = () => { if (!streamOpen()) return; const v = ta().value; ta().value = ""; send(v); };
    panel.querySelector(".chat-send").onclick = submitDraft;
    ta().addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitDraft(); }
    });
    bannerRetry.onclick = connect;
    window.addEventListener("online", reviveStream);
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") { hiddenAt = Date.now(); return; }
      // a tablet that slept can still call its stream open when the other end is long gone, so it is opened again
      if (Date.now() - hiddenAt > 15000) connect(); else reviveStream();
    });
    const input = panel.querySelector(".chat-input");
    ta().addEventListener("paste", (e) => {
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) { e.preventDefault(); attachFiles(files); }
    });
    for (const target of [panel.querySelector(".chat-body"), input]) {
      target.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
      target.addEventListener("drop", (e) => {
        if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); attachFiles(e.dataTransfer.files); }
      });
    }
    ta().addEventListener("input", () => { ta().style.height = "2.2rem"; ta().style.height = Math.min(ta().scrollHeight, 128) + "px"; });

    bubble.querySelector(".bubble-x").onclick = () => { bubble.hidden = true; };
    bubble.querySelector(".bubble-open").onclick = () => { pill.classList.remove("alert"); showPanel(); bubble.hidden = true; };

    // drag the reply bubble anywhere by its header; the spot sticks and every
    // future notification appears there (persisted, overriding the auto-anchor).
    const bhead = bubble.querySelector(".bubble-head");
    let bsx, bsy, box0, boy0, bdrag = false;
    bhead.addEventListener("pointerdown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      bdrag = true; bubble.classList.add("dragging");
      const r = bubble.getBoundingClientRect();
      bsx = e.clientX; bsy = e.clientY; box0 = r.left; boy0 = r.top;
      bubble.style.left = box0 + "px"; bubble.style.top = boy0 + "px";
      bubble.style.right = ""; bubble.style.bottom = "";
      e.preventDefault();
    });
    window.addEventListener("pointermove", (e) => {
      if (!bdrag) return;
      bubble.style.left = clamp(box0 + e.clientX - bsx, 0, window.innerWidth - bubble.offsetWidth) + "px";
      bubble.style.top = clamp(boy0 + e.clientY - bsy, 0, window.innerHeight - 40) + "px";
    });
    onRelease(() => {
      if (!bdrag) return;
      bdrag = false; bubble.classList.remove("dragging");
      save(LS.bubblepos, { x: parseInt(bubble.style.left, 10), y: parseInt(bubble.style.top, 10) });
    });

    // drag by header
    const dragHandle = panel.querySelector(".chat-head");
    let sx, sy, ox, oy, dragging = false;
    dragHandle.addEventListener("pointerdown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      if (document.body.classList.contains("chat-docked")) return;  // docked = no free-drag
      // A layout mode owns the panel's geometry, so free-dragging would both
      // write inline left/top the mode cannot honour and swallow the click the
      // writer-mode bar opens on (preventDefault below suppresses it).
      if (document.body.classList.contains("mode-chat")) return;
      if (document.body.classList.contains("mode-writer")) return;
      dragging = true; dragHandle.classList.add("dragging");
      const r = panel.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      panel.style.left = ox + "px"; panel.style.top = oy + "px";
      panel.style.right = "auto"; panel.style.bottom = "auto";
      e.preventDefault();
    });
    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const x = clamp(ox + e.clientX - sx, 0, window.innerWidth - panel.offsetWidth);
      const y = clamp(oy + e.clientY - sy, 0, window.innerHeight - 40);
      panel.style.left = x + "px"; panel.style.top = y + "px";
    });
    onRelease(() => {
      if (!dragging) return;
      dragging = false; dragHandle.classList.remove("dragging");
      save(LS.pos, { x: parseInt(panel.style.left, 10), y: parseInt(panel.style.top, 10) });
    });

    // drag the minimized pill to reposition it (the reply bubble follows it).
    // A small threshold distinguishes a drag from a plain click (which opens chat).
    let psx, psy, pox, poy, pdrag = false;
    pill.addEventListener("pointerdown", (e) => {
      pdrag = true; pillMoved = false;
      const r = pill.getBoundingClientRect();
      psx = e.clientX; psy = e.clientY; pox = r.left; poy = r.top;
      e.preventDefault();
    });
    window.addEventListener("pointermove", (e) => {
      if (!pdrag) return;
      if (!pillMoved && Math.abs(e.clientX - psx) + Math.abs(e.clientY - psy) < 4) return;
      pillMoved = true; pill.classList.add("dragging");
      pill.style.left = clamp(pox + e.clientX - psx, 0, window.innerWidth - pill.offsetWidth) + "px";
      pill.style.top = clamp(poy + e.clientY - psy, 0, window.innerHeight - pill.offsetHeight) + "px";
      pill.style.right = "auto"; pill.style.bottom = "auto";
      positionBubble();
    });
    onRelease(() => {
      if (!pdrag) return;
      pdrag = false; pill.classList.remove("dragging");
      if (pillMoved) save(LS.pillpos, { x: parseInt(pill.style.left, 10), y: parseInt(pill.style.top, 10) });
    });

    // A fold or unfold is a resize. Everything placed from saved pixels is
    // re-clamped to the new viewport; nothing is saved, so the old viewport's
    // choice comes back with it.
    window.addEventListener("resize", () => {
      if (isFloating()) restorePosition();
      restorePillPosition();
      if (document.body.classList.contains("chat-docked")) applyDockWidth();
      if (!bubble.hidden) positionBubble();
    });
  }

  // Right-click a selection in the editor or the rendered reading view: ask
  // about it (editor only, needs a relay) or comment on it (either, always).
  function wireContextMenu() {
    // right-click a selection in the editor, or in the rendered reading view
    // → ask about it (editor only) or comment on it (either)
    for (const [id, isPreview] of [["#editor", false], ["#preview", true]]) {
      const el = document.querySelector(id);
      if (!el) continue;
      el.addEventListener("contextmenu", (e) => {
        // CodeMirror is a contenteditable, and the reading view is a plain
        // rendered div, so either way the selection lives in the window
        // selection (the old textarea .value/.selectionStart API is gone).
        const sel = ((window.getSelection && window.getSelection().toString()) || "").trim();
        if (!sel) return; // no selection → normal browser menu
        e.preventDefault();
        ctx.dataset.sel = sel;
        ctx.dataset.source = isPreview ? "preview" : "editor";
        ctx.style.left = clamp(e.clientX, 0, window.innerWidth - 200) + "px";
        ctx.style.top = clamp(e.clientY, 0, window.innerHeight - 60) + "px";
        ctx.hidden = false;
      });
    }
    const ask = ctx.querySelector(".ctx-ask");
    if (ask) ask.onclick = () => {
      const sel = ctx.dataset.sel || "";
      ctx.hidden = true;
      send("What do you make of this?", sel);   // reply arrives via SSE; bubbles if pane hidden/min
      if (panel.hidden) showBubblePending();
    };
    ctx.querySelector(".ctx-comment").onclick = () => {
      ctx.hidden = true;
      if (!window.vesselComments) return;
      if (ctx.dataset.source === "preview") {
        const preview = document.getElementById("preview");
        window.vesselComments.composePreview(preview && preview.dataset.path);
      } else {
        window.vesselComments.compose();
      }
    };
    document.addEventListener("click", (e) => { if (!ctx.contains(e.target)) ctx.hidden = true; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") ctx.hidden = true; });
  }

  // a drag ends on release, or when the browser takes the pointer away (a
  // touch that turned into a scroll, a finger that left the screen)
  function onRelease(fn) {
    window.addEventListener("pointerup", fn);
    window.addEventListener("pointercancel", fn);
  }

  function showBubblePending() {
    bubble.querySelector(".bubble-text").textContent = `Sent to ${AI}, waiting for a reply…`;
    positionBubble(); bubble.hidden = false;
  }

  // helpers
  function esc(text) { return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); }
  function el(tag, attrs) { const n = document.createElement(tag); for (const k in attrs) k === "hidden" ? (n.hidden = attrs[k]) : n.setAttribute(k, attrs[k]); return n; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ⌘J / Ctrl-J toggles the chat pane from anywhere
  document.addEventListener("keydown", (e) => {
    if (HAS_RELAY && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyJ") { e.preventDefault(); toggle(); }
  });

  window.vesselChat = HAS_RELAY
    ? { toggle, send, open: showPanel, minimize: minimizePanel, setMode, reload, pause }
    : { toggle() {}, send() {}, open() {}, minimize() {}, setMode() {} };
})();
