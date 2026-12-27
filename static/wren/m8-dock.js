// Wren m8-dock: the side dock to the right of the page. The Tickets and Terminal switches in the page bar each toggle a
// panel there, stacked above and below the chat that m5-chat.js docks. The Tickets panel reads the owner's tracker through
// /api/tickets, the same endpoints tickets.js uses (but only the summary of each ticket, and only a count while the panel
// is not shown: the full list is the biggest thing a page load would fetch), and sends "All tickets" and "New ticket" to that full view. The Terminal
// panel holds the live terminal (ttyd, term/) in a frame that exists only while the panel is open, so closing it detaches
// the client. The dock is only on the page in the Documents and Board views: the Chat view, the full Tickets view and full
// screen cover it, and a panel the page hides is emptied, not just hidden, which is also what disconnects the terminal.
// On a phone the dock is a sheet: the tab bar of m11-phone.js says which panel is shown (body[data-sheet]), one at a time.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const body = document.body;
  const CONFIG = window.vesselConfig || {};
  const AI = CONFIG.assistant || "Assistant";
  const KEYS = { tickets: "vw_wren_tickets", terminal: "vw_wren_terminal" };
  const TERMINAL_URL = "term/";
  const phone = window.matchMedia("(max-width: 760px)");
  const POLL_MS = 30000, IDLE_POLL_MS = 60000, LIST_CAP = 40;
  const STATUS_LABEL = { open: "Open", in_progress: "In progress", blocked: "Blocked", deferred: "Deferred", closed: "Closed" };
  const PRIORITY_LABEL = ["Critical", "High", "Medium", "Low", "Backlog"];
  const WAITING_ON = new Set(["blocks", "waits-for"]);

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (label, cls, onclick) => { const b = mk("button", cls, label); b.type = "button"; b.addEventListener("click", onclick); return b; };
  const icon = (id) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); s.setAttribute("class", "i"); u.setAttribute("href", "#" + id); s.append(u); return s; };
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: the page session keeps the state */ } };

  const slot = { tickets: $("#wren-tickets"), terminal: null };
  const right = $(".right");
  if (right) {
    slot.terminal = mk("div"); slot.terminal.id = "wren-terminal";
    right.append(slot.terminal);
  }
  const hasTickets = !!CONFIG.tickets && !!slot.tickets;
  // the school copy hides the owner's activity line, and with it the terminal
  const schoolCopy = () => { const a = $("#wren-activity"); return !!a && getComputedStyle(a).display === "none"; };
  const hasTerminal = () => !!slot.terminal && !schoolCopy();
  const allowed = (name) => name === "tickets" ? hasTickets : hasTerminal();

  const on = {
  };
  // An upright tablet has room for the page or a panel, not both: panels start folded there, and what is opened is remembered apart.
  const upright = window.matchMedia("(any-pointer: coarse) and (min-width: 761px) and (max-width: 1024px)");
  const keyOf = (name) => KEYS[name] + (upright.matches ? "_upright" : "");
  const recall = () => { const t = read(keyOf("tickets")); on.tickets = t === null ? !phone.matches && !upright.matches : t === "1"; on.terminal = read(keyOf("terminal")) === "1"; };
  recall();
  let full = false;       // the terminal over the whole window; never remembered, so it always opens in the dock

  const dockAvailable = () => !["mode-chat", "view-tickets", "writer-full"].some((c) => body.classList.contains(c));
  const parts = window.vesselParts;
  const wanted = (name) => parts?.mine ? parts.mine === name : parts?.isOut(name) ? false : phone.matches ? body.dataset.sheet === name : on[name];
  const shown = (name) => wanted(name) && allowed(name) && dockAvailable();

  // ---- tickets: the list, one ticket's detail, closing with its confirmation ----
  let tickets = [], loaded = false, listError = "", signature = "", openCount = null;
  let selected = null, detail = null, detailError = "", confirmText = "", busy = false;
  let pollTimer = null, lastFetch = 0, lastCount = 0;

  async function api(method, url, payload) {
    const options = { method, headers: {} };
    if (payload !== undefined) { options.headers["Content-Type"] = "application/json"; options.body = JSON.stringify(payload); }
    let r;
    try { r = await fetch("api/tickets" + url, options); } catch { throw new Error("could not reach the writer"); }
    if (!r.ok) {
      let message = "";
      try { const j = await r.json(); message = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch { /* no JSON body */ }
      throw Object.assign(new Error(message || `error ${r.status}`), { status: r.status });
    }
    return r.json();
  }

  const mine = () => { const label = window.vesselWorkspaces?.label(); return label ? "&label=" + encodeURIComponent(label) : ""; };   // in a workspace, its own tickets
  const openOnes = () => tickets.filter((t) => t.status !== "closed");
  const byUrgency = (a, b) => (a.priority ?? 9) - (b.priority ?? 9) || String(b.updated_at).localeCompare(String(a.updated_at));
  const ownerOf = (t) => t.assignee || "Unassigned";
  const priorityOf = (t) => PRIORITY_LABEL[t.priority] || "No";

  // bd refuses to close a ticket that open work still blocks; the question the page asks is plainer than its line
  function stillBlocked(id, message) {
    const by = /blocked by open issues \[([^\]]*)\]/.exec(message || "");
    if (by) return `${id} is still blocked by ${by[1].trim().split(/[\s,]+/).join(", ")}. Close it anyway?`;
    if (!message) return `${id} is still blocked. Close it anyway?`;
    return `${message.replace(/[.\s]*$/, "")}. Close it anyway?`;
  }
  function question(text, id) {
    const p = mk("p"), at = text.indexOf(id);
    if (at < 0) { p.textContent = text; return p; }
    p.append(text.slice(0, at), mk("b", "", id), text.slice(at + id.length));
    return p;
  }

  function when(iso) {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return "";
    const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const apart = Math.round((day(new Date()) - day(t)) / 86400000);
    const clock = t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    if (apart === 0) return `Today, ${clock}`;
    if (apart === 1) return `Yesterday, ${clock}`;
    if (apart > 1 && apart < 7) return `${t.toLocaleDateString([], { weekday: "long" })}, ${clock}`;
    return t.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  }

  function renderCount() {
    const link = $("#wren-view-tickets");
    if (!link) return;
    let count = $(".dk-count", link);
    if (!count) { count = mk("small", "dk-count"); count.dataset.ticketCount = ""; link.append(count); }
    count.hidden = openCount === null || !!listError;
    count.textContent = String(openCount);
    count.title = `${openCount} open tickets`;
  }

  // The badge on the Tickets switch needs a number, not the tickets: while the panel is not shown that is all that is asked.
  async function refreshCount() {
    lastCount = Date.now();
    try { openCount = (await api("GET", "?fields=count" + mine())).open; renderCount(); } catch { /* the badge stays as it was */ }
  }
  const recount = () => { openCount = openOnes().length; };   // the count follows the list whenever the list itself changes
  const refreshTickets = () => (shown("tickets") ? refresh() : refreshCount());

  async function refresh() {
    lastFetch = Date.now();
    try {
      const asked = mine(), data = await api("GET", "?fields=summary" + asked);
      if (asked !== mine()) return;                     // another workspace was chosen while this was on its way
      const next = data.tickets.map((t) => `${t.id}\u0000${t.status}\u0000${t.priority}\u0000${t.updated_at}\u0000${t.title}\u0000${t.assignee}`).join("\n");
      const changed = next !== signature || listError || !loaded;
      tickets = data.tickets; signature = next; loaded = true; listError = "";
      recount();
      const row = selected && tickets.find((t) => t.id === selected);
      if (selected && !row) { selected = null; detail = null; confirmText = ""; }
      else if (row && detail && detail.id === row.id && row.updated_at !== detail.updated_at && !confirmText && !busy) loadDetail(row.id, true);
      renderCount();
      if (changed) renderTickets();
    } catch (e) {
      loaded = true; listError = e.message || String(e);
      renderCount(); renderTickets();
    }
  }

  async function loadDetail(id, quiet) {
    if (!quiet) { selected = id; detail = null; detailError = ""; confirmText = ""; renderTickets(); }
    try {
      const fresh = await api("GET", "/" + encodeURIComponent(id));
      if (selected !== id) return;
      detail = fresh; detailError = "";
      const row = tickets.find((t) => t.id === id);
      if (row) { row.status = fresh.status; row.updated_at = fresh.updated_at; recount(); }
    } catch (e) {
      if (selected !== id) return;
      detailError = e.message || String(e);
      if (e.status === 404) { selected = null; refresh(); }
    }
    renderCount(); renderTickets();
  }

  async function closeSelected(force) {
    if (!selected || busy) return;
    const id = selected;
    busy = true; detailError = ""; renderTickets();
    try {
      detail = await api("POST", `/${encodeURIComponent(id)}/close`, force ? { force: true } : {});
      confirmText = "";
      const row = tickets.find((t) => t.id === id);
      if (row) { row.status = detail.status; row.updated_at = detail.updated_at; recount(); }
    } catch (e) {
      if (e.status === 409 && !force) confirmText = stillBlocked(id, e.message);
      else detailError = e.message || String(e);
    }
    busy = false;
    renderCount(); renderTickets();
    if (!confirmText) refresh();
  }

  function listView() {
    const frag = mk("section", "dk-sec");
    const head = mk("header", "dk-sec-h");
    head.append(mk("h3", "", "Tickets"));
    if (loaded && !listError) head.append(mk("small", "", `${openOnes().length} open`));
    head.append(button("All tickets", "link dk-all", openFullView));
    head.append(closeButton("tickets"));
    frag.append(head);
    if (listError) frag.append(mk("p", "dk-error", listError));
    else if (!loaded) frag.append(mk("p", "dk-empty", "Loading…"));
    else {
      const rows = openOnes().sort(byUrgency);
      if (!rows.length) frag.append(mk("p", "dk-empty", mine() ? `No open tickets in ${window.vesselWorkspaces.name()}.` : "No open tickets."));
      const list = mk("div", "dk-list");
      for (const t of rows.slice(0, LIST_CAP)) {
        const row = button("", "dk-tk", () => loadDetail(t.id));
        row.dataset.s = t.status;
        row.append(mk("span", "dk-id", t.id), mk("span", "dk-title", t.title), status(t.status), mk("span"), mk("span", "dk-sub", `${ownerOf(t)} · ${priorityOf(t)} priority`));
        list.append(row);
      }
      frag.append(list);
      if (rows.length > LIST_CAP) frag.append(mk("p", "dk-empty", `${rows.length - LIST_CAP} more in All tickets.`));
    }
    const actions = mk("div", "dk-row");
    actions.append(button("New ticket", "btn", newTicket), button("Refresh", "btn plain", refresh));
    frag.append(actions);
    return frag;
  }

  const status = (s) => { const n = mk("span", "dk-st", STATUS_LABEL[s] || s); n.dataset.s = s; return n; };

  function detailView() {
    const d = detail, id = selected;
    const sec = mk("section", "dk-sec dk-detail");
    const top = mk("div", "dk-row between");
    const back = button("", "btn plain dk-back", () => { selected = null; detail = null; confirmText = ""; detailError = ""; renderTickets(); });
    back.append(icon("i-back"), document.createTextNode("Tickets"));
    top.append(back, mk("span", "dk-id dk-detail-id", id), closeButton("tickets"));
    sec.append(top);
    if (detailError) sec.append(mk("p", "dk-error", detailError));
    if (!d) { if (!detailError) sec.append(mk("p", "dk-empty", "Loading…")); return sec; }
    sec.append(mk("h4", "", d.title));
    const dl = mk("dl");
    const field = (label, node) => { dl.append(mk("dt", "", label)); const dd = mk("dd"); dd.append(node); dl.append(dd); };
    field("Status", status(d.status));
    field("Priority", document.createTextNode(PRIORITY_LABEL[d.priority] || ""));
    field("Assigned to", document.createTextNode(ownerOf(d)));
    field("Updated", document.createTextNode(when(d.updated_at)));
    const waiting = (d.dependencies || []).filter((x) => x.status !== "closed" && (!x.dependency_type || WAITING_ON.has(x.dependency_type)));
    if (d.status !== "closed" && waiting.length) field("Waiting on", document.createTextNode(waiting.map((x) => `${x.id}, ${x.title}`).join("; ")));
    sec.append(dl);
    if (d.description) sec.append(mk("p", "dk-text", d.description));
    if (d.status === "closed") { if (d.close_reason) sec.append(mk("p", "dk-text", `Closed: ${d.close_reason}`)); return sec; }
    const close = button("Close ticket", "btn dk-close-ticket", () => { if (d.status === "blocked") { confirmText = stillBlocked(d.id); renderTickets(); } else closeSelected(false); });
    close.disabled = busy;
    sec.append(close);
    if (confirmText) {
      const box = mk("div", "dk-confirm"), actions = mk("div", "dk-row end");
      box.append(question(confirmText, d.id));
      const ok = button("Close ticket", "btn danger", () => closeSelected(true));
      ok.disabled = busy;
      actions.append(button("Keep it open", "btn", () => { confirmText = ""; renderTickets(); }), ok);
      box.append(actions); sec.append(box);
    }
    return sec;
  }

  function renderTickets() {
    const target = slot.tickets;
    if (!target) return;
    target.textContent = "";
    if (!shown("tickets")) return;
    target.append(selected ? detailView() : listView());
    target.toggleAttribute("data-confirming", !!(selected && confirmText));     // the panel grows while a question is open
    showConfirmation();
    fitRows();
  }

  // the question and the button that raised it stay in view: below the fold it looks as if nothing happened
  function showConfirmation() {
    const sec = $(".dk-detail", slot.tickets), box = sec && $(".dk-confirm", sec);
    if (!box) return;
    const edge = (n) => n.getBoundingClientRect();
    const hidden = edge(box).bottom - edge(sec).bottom + 8;
    if (hidden > 0) sec.scrollTop += Math.min(hidden, Math.max(0, edge($(".dk-close-ticket", sec)).top - edge(sec).top - 8));
  }

  // rows are whole or scrolled: the list is cut at a row's edge, not through the middle of one
  function fitRows() {
    const list = slot.tickets && $(".dk-list", slot.tickets);
    if (!list) return;
    list.style.maxHeight = "";
    const rows = [...list.children], room = list.getBoundingClientRect().height;
    if (!rows.length || list.scrollHeight <= list.clientHeight) return;
    const top = rows[0].getBoundingClientRect().top;      // rows sit at fractions of a pixel, so the cut is measured, not summed from rounded heights
    let kept = 0;
    for (const row of rows) {
      const bottom = row.getBoundingClientRect().bottom - top;
      if (bottom > room + 0.5) break;
      kept = bottom;
    }
    list.style.maxHeight = Math.ceil(kept || rows[0].getBoundingClientRect().height) + "px";
  }
  if (right) {
    let queued = false;       // the panel's room changes with the window and with the other panels; the cut is made again after
    const again = new ResizeObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (shown("tickets") && !selected) fitRows(); }); });
    again.observe(right); again.observe(slot.tickets);
  }

  const openFullView = () => window.vesselTickets?.setView(true);
  function newTicket() {
    openFullView();
    $("#tickets-pane .tk-head .tk-btn.primary")?.click();      // the full view's create form
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!hasTickets) return;
    pollTimer = setTimeout(() => { if (!document.hidden) refreshTickets(); schedulePoll(); }, shown("tickets") ? POLL_MS : IDLE_POLL_MS);
  }

  // ---- terminal: a frame that exists only while the panel is shown, and "Live" only once it has answered ----
  const closeButton = (name) => {
    const both = document.createDocumentFragment(), away = button("", "btn plain part-out", () => { on[name] = true; write(keyOf(name), "1"); parts?.out(name); });
    away.append(icon("i-out"));
    away.title = away.ariaLabel = "Open in its own window";
    both.append(away, button("Close", "dk-close", () => toggle(name)));
    return both;
  };
  let attempt = 0;           // each opening, and each Retry, is one attempt; an answer that arrives for an older one is dropped

  const mark = (live, state, text) => { live.replaceChildren(mk("span", state === "live" ? "dot" : state === "unavailable" ? "dot bad" : "dot off"), document.createTextNode(text)); live.dataset.state = state; };

  async function probe() {
    let r;
    try { r = await fetch(TERMINAL_URL, { cache: "no-store" }); } catch { throw new Error("no answer"); }
    if (r.redirected) throw new Error("it sent a sign-in page");
    if (!r.ok) throw new Error(`error ${r.status}`);
  }

  async function connectTerminal(target) {
    const mine = ++attempt;
    const live = $(".dk-live", target), note = $(".dk-note", target), retry = $(".dk-retry", target);
    $("#wren-term-frame", target)?.remove();
    retry.hidden = true;
    mark(live, "connecting", "Connecting…");
    note.textContent = `Typing here goes straight into ${AI}'s session. Closing the panel disconnects.`;
    let failure = "";
    try { await probe(); } catch (e) { failure = e.message; }
    if (mine !== attempt || !target.isConnected || !shown("terminal")) return;      // closed or tried again while waiting
    if (failure) {
      mark(live, "unavailable", "Unavailable");
      note.textContent = `The terminal did not connect: ${failure}.`;
      retry.hidden = false;
      return;
    }
    const frame = mk("iframe", "dk-frame");
    frame.id = "wren-term-frame"; frame.title = `${AI}'s terminal`;
    frame.addEventListener("load", () => {
      if (mine !== attempt) return;
      mark(live, "live", "Live");
      if (!phone.matches) { try { frame.focus(); } catch { /* not ready */ } }
    });
    frame.src = TERMINAL_URL;
    target.append(frame);
  }

  function renderTerminal() {
    const target = slot.terminal;
    if (!target) return;
    const open = shown("terminal");
    if (!open) { attempt++; target.textContent = ""; return; }      // removing the frame closes its socket
    if ($(".dk-head", target)) return;
    const head = mk("div", "dk-head");
    const live = mk("small", "dk-live");
    const retry = button("Retry", "btn dk-retry", () => connectTerminal(target));
    retry.hidden = true;
    const enlarge = button("", "btn plain dk-enlarge", () => setFull(!full));
    enlarge.append(icon("i-expand"));
    enlarge.id = "wren-term-full";
    head.append(mk("b", "", "Terminal"), live, retry, enlarge, closeButton("terminal"));
    target.setAttribute("aria-label", `${AI}'s live terminal`);
    target.append(head, mk("p", "dk-note"));
    renderFull();
    connectTerminal(target);
  }

  function renderFull() {
    if (!shown("terminal") || phone.matches) full = false;      // on a phone the sheet is the full size already
    body.classList.toggle("term-full", full);
    fitFull();
    const enlarge = $("#wren-term-full");
    if (!enlarge) return;
    enlarge.setAttribute("aria-pressed", String(full));
    enlarge.title = enlarge.ariaLabel = full ? "Back to the side" : "Fill the screen";
    $("use", enlarge).setAttribute("href", full ? "#i-shrink" : "#i-expand");
  }
  function setFull(next) {
    full = next;
    renderFull();
    try { $("#wren-term-frame")?.focus(); } catch { /* not ready */ }
  }
  // A tablet's on-screen keyboard covers the window without resizing it: keep the terminal's last lines above it.
  const viewport = window.visualViewport;
  function fitFull() {
    if (!slot.terminal) return;
    slot.terminal.style.top = full && viewport ? viewport.offsetTop + "px" : "";
    slot.terminal.style.height = full && viewport ? viewport.height + "px" : "";
  }
  viewport?.addEventListener("resize", fitFull);
  viewport?.addEventListener("scroll", fitFull);
  // Escape typed in the terminal belongs to the session; this one only fires with the focus outside its frame.
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && full) setFull(false); });

  // ---- the switches ----
  const switchFor = (name) => $(`[data-panel=${name}]`);
  function syncSwitches() {
    for (const name of ["tickets", "terminal"]) {
      const b = switchFor(name), want = String(on[name] && allowed(name));
      if (b && b.getAttribute("aria-pressed") !== want) b.setAttribute("aria-pressed", want);   // the shell sets these from the view
    }
  }
  function toggle(name) {
    if (!allowed(name)) return;
    if (parts?.mine) { window.close(); return; }
    if (parts?.isOut(name)) { parts.out(name); return; }
    if (phone.matches) { window.vesselPhone?.setSheet(body.dataset.sheet === name ? "" : name); return; }
    on[name] = !on[name];
    write(keyOf(name), on[name] ? "1" : "0");
    if (name === "tickets" && on.tickets && Date.now() - lastFetch > 5000) refresh();
    sync();
  }

  let view = "";
  function sync() {
    view = ["mode-chat", "view-tickets", "writer-full"].filter((c) => body.classList.contains(c)).join();
    renderTickets(); renderTerminal(); renderFull(); syncSwitches(); schedulePoll(); fitRows();
    if (!hasTickets) return;
    if (shown("tickets")) { if (Date.now() - lastFetch > 5000) refresh(); }
    else if (openCount === null && Date.now() - lastCount > 5000) refreshCount();
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-panel=tickets], [data-panel=terminal]");
    if (!b) return;
    e.stopPropagation();       // the shell would open the full view or the old overlay
    toggle(b.dataset.panel);
  }, true);

  new MutationObserver(() => {
    const now = ["mode-chat", "view-tickets", "writer-full"].filter((c) => body.classList.contains(c)).join();
    if (now !== view) sync();
  }).observe(body, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver(() => { sync(); if (shown("tickets") && Date.now() - lastFetch > 5000) refresh(); }).observe(body, { attributes: true, attributeFilter: ["data-sheet"] });
  phone.addEventListener("change", sync);
  upright.addEventListener("change", () => { recall(); sync(); });
  window.vesselWorkspaces?.onChange(() => { selected = null; detail = null; confirmText = ""; tickets = []; loaded = false; signature = ""; renderTickets(); refreshTickets(); });
  for (const name of ["tickets", "terminal"]) {
    const b = switchFor(name);
    if (b) new MutationObserver(syncSwitches).observe(b, { attributes: true, attributeFilter: ["aria-pressed"] });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && hasTickets && Date.now() - Math.max(lastFetch, lastCount) > 5000) refreshTickets(); });

  parts?.on("change", sync);
  sync();
  window.vesselDock = { toggle, isOn: (name) => shown(name), allowed, refresh };
})();
