// Tickets: a beads tracker as a tab beside the writing: the owner's, or on a guest instance the guest's own.
//
// A second view in the same page, not a second page. Switching to it hides the
// editor column (display:none, never removed), so the open document, its live
// session and cursor, the activity rail and the chat all stay exactly as they
// were, and switching back finds them there.
//
// Every read and edit goes to /api/tickets, which shells out to bd: the CLI and
// this page read the same store. Ticket text reaches the DOM only through
// textContent, never as markup. Nothing here runs unless the server says the
// instance has tickets on (vesselConfig.tickets), and the server refuses
// anyone but the owner (and, on a guest instance, the guest) whatever the page does.
(() => {
  const CONFIG = window.vesselConfig || {};
  if (!CONFIG.tickets) return;

  const STATUSES = ["open", "in_progress", "blocked", "deferred", "closed"];
  const STATUS_LABEL = { open: "Open", in_progress: "In progress", blocked: "Blocked", deferred: "Deferred", closed: "Closed" };
  const PRIORITY_LABEL = ["P0 critical", "P1 high", "P2 medium", "P3 low", "P4 backlog"];
  const TYPES = ["task", "bug", "feature", "epic", "chore", "decision"];
  const COLUMNS = [["title", "Title"], ["priority", "Pri"], ["status", "Status"], ["updated_at", "Updated"], ["id", "Id"]];
  const CLOSED_SHOWN = 30;      // the board's closed column shows the most recent of them
  const POLL_MS = 30000;
  const PREFS_KEY = "vw_tickets_prefs", VIEW_KEY = "vw_view";

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const prefs = Object.assign({ layout: "list", sort: "updated_at", dir: "desc", statuses: ["open", "in_progress", "blocked", "deferred"] },
                              load(PREFS_KEY, {}));
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

  let tickets = [], truncated = false, loaded = false;
  let selected = null, detail = null, creating = false;
  let filter = { priority: "", label: "", q: "" };
  const ours = () => window.vesselWorkspaces?.label() || "";       // in a workspace the list starts on its own tickets; Any label shows the rest
  const labelsInUse = () => [...new Set([...tickets.flatMap((t) => t.labels), ...(ours() ? [ours()] : [])])].sort();
  let pane, poll = null, errTimer = null, listVersion = 0;

  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v == null) continue;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
    return n;
  }
  const $ = (sel, root = pane) => root.querySelector(sel);

  async function api(method, url, body) {
    const opt = { method, headers: {} };
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    let r;
    try { r = await fetch("api/tickets" + url, opt); } catch { throw new Error("could not reach the writer"); }
    if (!r.ok) {
      let msg = "";
      try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
      throw Object.assign(new Error(msg || `error ${r.status}`), { status: r.status });
    }
    return r.json();
  }

  function fail(e) {
    const bar = $(".tk-error");
    bar.textContent = e.message || String(e);
    bar.hidden = false;
    clearTimeout(errTimer);
    errTimer = setTimeout(() => { bar.hidden = true; }, 8000);
  }

  // --- the data ---

  async function refresh() {
    const version = ++listVersion;
    try {
      const data = await api("GET", "");
      if (version !== listVersion) return;      // a newer refresh is on its way; keep its answer
      tickets = data.tickets; truncated = data.truncated; loaded = true;
      refreshLabelMenu(); renderCount(); renderList();
      // The ticket on show changed elsewhere (the CLI, say): read it again, unless something is half typed in it.
      const row = tickets.find((t) => t.id === selected);
      if (row && detail && detail.id === row.id && row.updated_at !== detail.updated_at && !typing()) {
        const fresh = await api("GET", "/" + encodeURIComponent(row.id));
        if (selected === row.id && !typing()) adopt(fresh);
      } else if (selected && !row) { selected = null; detail = null; render(); }
    } catch (e) { loaded = true; fail(e); renderList(); }
  }
  const typing = () => creating || [...pane.querySelectorAll(".tk-detail textarea, .tk-detail input")].some((n) => n.value && n.value !== n.defaultValue);

  // An edit answers with the ticket's fresh detail; fold it into the list so the row agrees at once.
  function adopt(fresh) {
    detail = fresh;
    const row = tickets.find((t) => t.id === fresh.id);
    const slim = { ...fresh, dependency_count: fresh.dependencies.length, dependent_count: fresh.dependents.length,
                   comment_count: fresh.comments.length, search: `${fresh.description || ""}\n${fresh.notes || ""}` };
    if (row) Object.assign(row, slim); else tickets.unshift(slim);
    render();
  }

  async function open(id) {
    selected = id; creating = false; detail = null;
    render();
    try {
      const fresh = await api("GET", "/" + encodeURIComponent(id));
      if (selected === id) adopt(fresh);
    } catch (e) { fail(e); if (e.status === 404) { selected = null; refresh(); } render(); }
  }

  async function act(fn) {
    try { adopt(await fn()); } catch (e) { fail(e); renderDetail(); }     // redrawn, so a select does not keep the value that was refused
  }
  const patch = (body) => act(() => api("PATCH", "/" + encodeURIComponent(selected), body));
  const post = (verb, body) => act(() => api("POST", `/${encodeURIComponent(selected)}/${verb}`, body));

  // --- filtering and sorting ---

  function visible() {
    const q = filter.q.trim().toLowerCase();
    const rows = tickets.filter((t) =>
      prefs.statuses.includes(t.status)
      && (filter.priority === "" || String(t.priority) === filter.priority)
      && (!filter.label || t.labels.includes(filter.label))
      && (!q || `${t.id} ${t.title} ${t.labels.join(" ")} ${t.search || ""}`.toLowerCase().includes(q)));
    const dir = prefs.dir === "asc" ? 1 : -1, key = prefs.sort;
    return rows.sort((a, b) => {
      let x = a[key], y = b[key];
      if (key === "status") { x = STATUSES.indexOf(x); y = STATUSES.indexOf(y); }
      if (typeof x === "string") return dir * x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
      return dir * ((x ?? 0) - (y ?? 0)) || a.id.localeCompare(b.id);
    });
  }

  const ago = (iso) => {
    if (!iso) return "";
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!(s >= 0)) return iso.slice(0, 10);
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    if (s < 86400 * 60) return `${Math.round(s / 86400)}d`;
    return iso.slice(0, 10);
  };
  const stamp = (iso) => iso ? iso.replace("T", " ").replace(/\.\d+Z?$|Z$/, " UTC") : "";
  const pri = (p) => h("span", { class: `tk-pri p${p}`, title: PRIORITY_LABEL[p] || "", text: `P${p}` });
  const statusDot = (s) => h("span", { class: `tk-status s-${s}`, title: STATUS_LABEL[s] || s, text: STATUS_LABEL[s] || s });
  const chip = (label, onclick) => h("span", { class: "tk-label", text: label, onclick: onclick ? (e) => { e.stopPropagation(); onclick(); } : null });

  // --- building the pane ---

  function build() {
    pane = h("section", { id: "tickets-pane", hidden: true, "aria-label": "tickets" },
      h("div", { class: "tk-head" },
        h("button", { type: "button", class: "tk-side", title: "Show the file tree", text: "☰", onclick: () => document.getElementById("toggle-side")?.click() }),
        h("div", { class: "tk-tabs", role: "tablist" },
          h("button", { type: "button", role: "tab", class: "tk-tab", "aria-selected": "false", text: "Writing", onclick: () => setView(false) }),
          h("button", { type: "button", role: "tab", class: "tk-tab active", "aria-selected": "true", text: "Tickets" })),
        h("span", { class: "tk-count" }),
        h("span", { class: "tk-spacer" }),
        h("button", { type: "button", class: "tk-btn", title: "Reload from bd", text: "Reload", onclick: refresh }),
        h("button", { type: "button", class: "tk-btn primary", text: "New ticket", onclick: startCreate })),
      h("div", { class: "tk-error", role: "alert", hidden: true }),
      h("div", { class: "tk-tools" }),
      h("div", { class: "tk-body" },
        h("div", { class: "tk-main" }),
        h("div", { class: "tk-grip", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize ticket pane", tabindex: "0" }),
        h("aside", { class: "tk-detail", "aria-label": "ticket" })));
    document.body.append(pane);
    wireGrip();
    renderTools();
    renderDetail();
  }

  function renderTools() {
    const tools = $(".tk-tools");
    tools.textContent = "";
    const chips = h("div", { class: "tk-chips", role: "group", "aria-label": "status" },
      STATUSES.map((s) => h("button", {
        type: "button", class: "tk-chip" + (prefs.statuses.includes(s) ? " on" : ""), "aria-pressed": String(prefs.statuses.includes(s)), text: STATUS_LABEL[s],
        onclick: () => {
          prefs.statuses = prefs.statuses.includes(s) ? prefs.statuses.filter((x) => x !== s) : [...prefs.statuses, s];
          savePrefs(); renderTools(); render();
        } })));
    const priority = h("select", { "aria-label": "priority", onchange: (e) => { filter.priority = e.target.value; render(); } },
      h("option", { value: "", text: "Any priority" }),
      PRIORITY_LABEL.map((l, i) => h("option", { value: String(i), text: l, selected: filter.priority === String(i) })));
    const labels = labelsInUse();
    const label = h("select", { "aria-label": "label", onchange: (e) => { filter.label = e.target.value; render(); } },
      h("option", { value: "", text: "Any label" }),
      labels.map((l) => h("option", { value: l, text: l, selected: filter.label === l })));
    const search = h("input", { type: "search", class: "tk-search", placeholder: "Search tickets", "aria-label": "search", value: filter.q,
      oninput: (e) => { filter.q = e.target.value; renderList(); renderCount(); } });
    const sort = h("select", { "aria-label": "sort by", onchange: (e) => { prefs.sort = e.target.value; savePrefs(); render(); } },
      [["updated_at", "Updated"], ["created_at", "Created"], ["priority", "Priority"], ["status", "Status"], ["title", "Title"], ["id", "Id"]]
        .map(([k, l]) => h("option", { value: k, text: "Sort: " + l, selected: prefs.sort === k })));
    const dir = h("button", { type: "button", class: "tk-btn", title: "Reverse the order", text: prefs.dir === "asc" ? "↑" : "↓",
      onclick: () => { prefs.dir = prefs.dir === "asc" ? "desc" : "asc"; savePrefs(); renderTools(); render(); } });
    const layout = h("div", { class: "tk-layout", role: "group", "aria-label": "layout" },
      ["list", "board"].map((l) => h("button", { type: "button", class: "tk-btn" + (prefs.layout === l ? " on" : ""), "aria-pressed": String(prefs.layout === l),
        text: l === "list" ? "List" : "Board", onclick: () => { prefs.layout = l; savePrefs(); renderTools(); render(); } })));
    tools.append(chips, priority, label, search, sort, dir, layout);
  }

  // The label menu follows the tickets; rebuild it without losing what is typed.
  function refreshLabelMenu() {
    const select = $(".tk-tools select[aria-label=label]");
    if (!select) return;
    const have = [...select.options].slice(1).map((o) => o.value).join("\n");
    const want = labelsInUse();
    if (have !== want.join("\n")) {
      if (filter.label && !want.includes(filter.label)) filter.label = "";
      renderTools();
    }
  }

  function render() {
    refreshLabelMenu();
    renderCount();
    renderList();
    renderDetail();
    pane.classList.toggle("has-detail", !!(selected || creating));
  }

  function renderCount() {
    const n = visible().length;
    $(".tk-count").textContent = loaded ? `${n} of ${tickets.length}${truncated ? "+" : ""}` : "";
  }

  function renderList() {
    const main = $(".tk-main");
    main.textContent = "";
    if (!loaded) { main.append(h("p", { class: "tk-empty", text: "Loading…" })); return; }
    const rows = visible();
    if (!rows.length) { main.append(h("p", { class: "tk-empty", text: tickets.length ? "Nothing matches these filters." : "No tickets yet." })); return; }
    main.append(prefs.layout === "board" ? boardView(rows) : listView(rows));
  }

  function listView(rows) {
    const head = h("tr", {}, COLUMNS.map(([key, label]) => {
      const on = prefs.sort === key;
      return h("th", { scope: "col", class: "col-" + key, "aria-sort": on ? (prefs.dir === "asc" ? "ascending" : "descending") : "none" },
        h("button", { type: "button", class: "tk-sorter", text: label + (on ? (prefs.dir === "asc" ? " ↑" : " ↓") : ""),
          onclick: () => {
            prefs.dir = on ? (prefs.dir === "asc" ? "desc" : "asc") : (["title", "id", "priority", "status"].includes(key) ? "asc" : "desc");
            prefs.sort = key; savePrefs(); renderTools(); render();
          } }));
    }));
    const body = rows.map((t) => h("tr", { class: "tk-row" + (t.id === selected ? " sel" : ""), tabindex: "0", "data-id": t.id,
      onclick: () => open(t.id), onkeydown: (e) => { if (e.key === "Enter") open(t.id); } },
      h("td", { class: "col-title" }, h("span", { class: "tk-title", text: t.title }),
        h("span", { class: "tk-labels" }, t.labels.map((l) => chip(l, () => { filter.label = l; renderTools(); render(); })))),
      h("td", { class: "col-priority" }, pri(t.priority)),
      h("td", { class: "col-status" }, statusDot(t.status)),
      h("td", { class: "col-updated_at", title: stamp(t.updated_at), text: ago(t.updated_at) }),
      h("td", { class: "col-id", text: t.id })));
    return h("table", { class: "tk-table" }, h("thead", {}, head), h("tbody", {}, body));
  }

  function boardView(rows) {
    const shown = prefs.statuses.length ? STATUSES.filter((s) => prefs.statuses.includes(s)) : STATUSES;
    return h("div", { class: "tk-board" }, shown.map((status) => {
      let cards = rows.filter((t) => t.status === status);
      const total = cards.length;
      if (status === "closed") cards = cards.slice(0, CLOSED_SHOWN);
      return h("div", { class: "tk-col s-" + status, "data-status": status,
        ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add("over"); },
        ondragleave: (e) => e.currentTarget.classList.remove("over"),
        ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); drop(e.dataTransfer.getData("text/plain"), status); } },
        h("div", { class: "tk-colhead" }, h("span", { text: STATUS_LABEL[status] }), h("span", { class: "tk-colcount", text: String(total) })),
        cards.map((t) => h("div", { class: "tk-card" + (t.id === selected ? " sel" : ""), draggable: "true", tabindex: "0", "data-id": t.id,
          ondragstart: (e) => e.dataTransfer.setData("text/plain", t.id), onclick: () => open(t.id),
          onkeydown: (e) => { if (e.key === "Enter") open(t.id); } },
          h("div", { class: "tk-card-top" }, pri(t.priority), h("span", { class: "tk-id", text: t.id })),
          h("div", { class: "tk-card-title", text: t.title }),
          h("div", { class: "tk-labels" }, t.labels.map((l) => chip(l))))),
        total > cards.length ? h("div", { class: "tk-more", text: `${total - cards.length} older not shown` }) : null);
    }));
  }

  // A card dropped on a column: closing and reopening have their own calls.
  async function drop(id, status) {
    const t = tickets.find((x) => x.id === id);
    if (!t || t.status === status) return;
    selected = id;
    try {
      if (status === "closed") adopt(await api("POST", `/${encodeURIComponent(id)}/close`, {}));
      else {
        if (t.status === "closed") adopt(await api("POST", `/${encodeURIComponent(id)}/reopen`, {}));
        if (status !== "open") adopt(await api("PATCH", "/" + encodeURIComponent(id), { status }));
      }
    } catch (e) { fail(e); refresh(); }
  }

  // --- the divider between the list and the ticket ---

  const DETAIL_MIN = 260, MAIN_MIN = 280;

  function setDetailWidth(px) {
    const body = $(".tk-body");
    const max = body.clientWidth ? body.clientWidth - MAIN_MIN : Infinity;      // hidden pane: no width to fit yet
    const w = Math.round(Math.max(DETAIL_MIN, Math.min(px, max)));
    body.style.setProperty("--tk-detail-w", `minmax(${DETAIL_MIN}px, min(${w}px, calc(100% - ${MAIN_MIN}px)))`);
    return w;
  }

  function wireGrip() {
    const grip = $(".tk-grip"), body = $(".tk-body");
    if (prefs.detailWidth) setDetailWidth(prefs.detailWidth);
    const save = (w) => { prefs.detailWidth = w; savePrefs(); };
    grip.addEventListener("pointerdown", (e) => {
      grip.setPointerCapture(e.pointerId);
      document.body.classList.add("col-resizing");
      const right = body.getBoundingClientRect().right;
      let w = $(".tk-detail").offsetWidth;
      const move = (ev) => { w = setDetailWidth(right - ev.clientX); };
      const up = () => {
        grip.removeEventListener("pointermove", move);
        document.body.classList.remove("col-resizing");
        save(w);
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up, { once: true });
      grip.addEventListener("pointercancel", up, { once: true });
      e.preventDefault();
    });
    grip.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 80 : 20;
      const delta = { ArrowLeft: step, ArrowRight: -step }[e.key];
      if (!delta) return;
      save(setDetailWidth($(".tk-detail").offsetWidth + delta));
      e.preventDefault();
    });
    grip.addEventListener("dblclick", () => {
      body.style.removeProperty("--tk-detail-w");
      delete prefs.detailWidth; savePrefs();
    });
  }


  // --- the detail pane ---

  function renderDetail() {
    const side = $(".tk-detail");
    side.textContent = "";
    if (creating) { side.append(createForm()); return; }
    if (!selected) { side.append(h("p", { class: "tk-empty", text: "Pick a ticket." })); return; }
    const back = h("button", { type: "button", class: "tk-btn tk-back", text: "← Tickets", onclick: () => { selected = null; render(); } });
    if (!detail || detail.id !== selected) { side.append(back, h("p", { class: "tk-empty", text: "Loading…" })); return; }
    const d = detail, closed = d.status === "closed";
    side.append(...[back,
      h("div", { class: "tk-d-id" }, h("span", { text: d.id }), h("span", { class: "tk-d-type", text: d.issue_type || "" })),
      titleEditor(d),
      h("div", { class: "tk-fields" },
        field("Status", closed ? statusDot("closed") : h("select", { "aria-label": "status", onchange: (e) => patch({ status: e.target.value }) },
          STATUSES.filter((s) => s !== "closed").map((s) => h("option", { value: s, text: STATUS_LABEL[s], selected: d.status === s })))),
        field("Priority", h("select", { "aria-label": "priority", onchange: (e) => patch({ priority: Number(e.target.value) }) },
          PRIORITY_LABEL.map((l, i) => h("option", { value: String(i), text: l, selected: d.priority === i })))),
        d.assignee ? field("Assignee", h("span", { text: d.assignee })) : null,
        field("Created", h("span", { text: stamp(d.created_at) })),
        field("Updated", h("span", { text: stamp(d.updated_at) })),
        closed && d.closed_at ? field("Closed", h("span", { text: stamp(d.closed_at) })) : null),
      labelEditor(d),
      closeBar(d),
      section("Description", textBlock(d.description)),
      section("Notes", textBlock(d.notes), addBox("note", "Add a note", "Appended to the notes, as bd note does.")),
      d.design ? section("Design", textBlock(d.design)) : null,
      d.acceptance_criteria ? section("Acceptance", textBlock(d.acceptance_criteria)) : null,
      links("Blocked by", d.dependencies), links("Blocks", d.dependents),
      section(`Comments (${d.comments.length})`,
        d.comments.map((c) => h("div", { class: "tk-comment" },
          h("div", { class: "tk-comment-head", text: `${c.author || "?"} · ${stamp(c.created_at)}` }), textBlock(c.text))),
        addBox("comment", "Add a comment"))].filter(Boolean));
  }

  const field = (label, node) => h("div", { class: "tk-field" }, h("span", { class: "tk-flabel", text: label }), node);
  const section = (title, ...kids) => h("section", { class: "tk-section" }, h("h3", { text: title }), ...kids);
  const textBlock = (text) => text ? h("div", { class: "tk-text", text }) : h("div", { class: "tk-text none", text: "none" });

  function titleEditor(d) {
    const view = h("h2", { class: "tk-d-title", text: d.title, title: "Click to rename", tabindex: "0",
      onclick: edit, onkeydown: (e) => { if (e.key === "Enter") edit(); } });
    function edit() {
      const input = h("input", { class: "tk-d-title-input", value: d.title, maxlength: "200", "aria-label": "title" });
      let done = false;
      const finish = (save) => {
        if (done) return;       // Escape removes the field, and removing it blurs it
        done = true;
        const value = input.value.trim();
        if (save && value && value !== d.title) patch({ title: value }); else input.replaceWith(view);
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); });
      input.addEventListener("blur", () => finish(true));
      view.replaceWith(input); input.focus(); input.select();
    }
    return view;
  }

  function labelEditor(d) {
    const input = h("input", { class: "tk-label-input", placeholder: "Add label", "aria-label": "add label", maxlength: "40",
      onkeydown: (e) => {
        if (e.key !== "Enter") return;
        const value = e.target.value.trim();
        if (value) patch({ add_labels: [value] });
      } });
    return h("div", { class: "tk-labelrow" },
      d.labels.map((l) => h("span", { class: "tk-label removable" }, l,
        h("button", { type: "button", class: "tk-x", title: `Remove ${l}`, "aria-label": `Remove label ${l}`, text: "×", onclick: () => patch({ remove_labels: [l] }) }))),
      input);
  }

  function closeBar(d) {
    if (d.status === "closed") {
      return h("div", { class: "tk-actions" },
        d.close_reason ? h("div", { class: "tk-reason", text: "Closed: " + d.close_reason }) : null,
        h("button", { type: "button", class: "tk-btn", text: "Reopen", onclick: () => post("reopen", {}) }));
    }
    const reason = h("input", { class: "tk-reason-input", placeholder: "Reason (optional)", maxlength: "500", "aria-label": "close reason" });
    return h("div", { class: "tk-actions" }, reason,
      h("button", { type: "button", class: "tk-btn", text: "Close ticket", onclick: () => close(reason.value.trim() ? { reason: reason.value.trim() } : {}) }));
  }

  // bd refuses to close a ticket that open tickets still block; closing it anyway is the owner's call.
  async function close(body) {
    try { adopt(await api("POST", `/${encodeURIComponent(selected)}/close`, body)); }
    catch (e) {
      if (e.status === 409 && !body.force && window.confirm(`${e.message}\n\nClose it anyway?`)) return close({ ...body, force: true });
      fail(e); renderDetail();
    }
  }

  function links(title, items) {
    if (!items.length) return null;
    return section(title, h("ul", { class: "tk-links" }, items.map((t) => h("li", {},
      h("button", { type: "button", class: "tk-link", onclick: () => open(t.id) }, h("span", { class: "tk-id", text: t.id }), " ", t.title || ""),
      " ", statusDot(t.status)))));
  }

  function addBox(verb, label, hint) {
    const box = h("textarea", { rows: "3", placeholder: label, "aria-label": label, maxlength: "20000" });
    const send = h("button", { type: "button", class: "tk-btn", text: "Add", onclick: async () => {
      const text = box.value.trim();
      if (!text) return;
      send.disabled = true;
      await post(verb, { text });
      send.disabled = false;     // the pane is redrawn on success, with an empty box
    } });
    return h("div", { class: "tk-add" }, box, h("div", { class: "tk-add-row" }, hint ? h("span", { class: "tk-hint", text: hint }) : null, send));
  }

  // --- creating ---

  function startCreate() { creating = true; selected = null; detail = null; render(); $(".tk-detail input")?.focus(); }

  function createForm() {
    const title = h("input", { required: true, maxlength: "200", placeholder: "Title", "aria-label": "title" });
    const description = h("textarea", { rows: "6", placeholder: "Description", "aria-label": "description", maxlength: "20000" });
    const priority = h("select", { "aria-label": "priority" }, PRIORITY_LABEL.map((l, i) => h("option", { value: String(i), text: l, selected: i === 2 })));
    const type = h("select", { "aria-label": "type" }, TYPES.map((t) => h("option", { value: t, text: t })));
    const labels = h("input", { placeholder: "Labels, separated by commas", "aria-label": "labels", value: ours() });
    const form = h("form", { class: "tk-create", onsubmit: async (e) => {
      e.preventDefault();
      const body = { title: title.value.trim(), priority: Number(priority.value), type: type.value,
                     labels: labels.value.split(",").map((s) => s.trim()).filter(Boolean) };
      if (description.value.trim()) body.description = description.value;
      if (!body.title) return;
      submit.disabled = true;
      try {
        const made = await api("POST", "", body);
        creating = false; selected = made.id;
        adopt(made);
      } catch (err) { fail(err); }
      submit.disabled = false;
    } });
    const submit = h("button", { type: "submit", class: "tk-btn primary", text: "Create" });
    form.append(h("h2", { class: "tk-d-title", text: "New ticket" }), title, description,
      h("div", { class: "tk-fields" }, field("Priority", priority), field("Type", type)), labels,
      h("div", { class: "tk-actions" }, submit, h("button", { type: "button", class: "tk-btn", text: "Cancel", onclick: () => { creating = false; render(); } })));
    return form;
  }

  // --- the tab ---

  function setView(on, remember = true) {
    on = !!on;
    if (!pane) return;
    if (on === !pane.hidden) return;
    // full screen hides the top bar that leads back, so Tickets never opens under it
    if (on && document.body.classList.contains("writer-full")) document.getElementById("full-btn")?.click();
    pane.hidden = !on;
    document.body.classList.toggle("view-tickets", on);
    const btn = document.getElementById("tickets-btn");
    if (btn) btn.setAttribute("aria-pressed", String(on));
    if (remember) localStorage.setItem(VIEW_KEY, on ? "tickets" : "writer");
    clearInterval(poll); poll = null;
    if (on) {
      filter.label = ours();
      refresh();
      poll = setInterval(() => { if (!document.hidden && !creating) refresh(); }, POLL_MS);
    } else {
      // the editor was hidden, not unloaded; let it measure itself again
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    }
  }

  function mount() {
    if (pane) return;
    build();
    const btn = document.getElementById("tickets-btn");
    if (btn) {
      btn.hidden = false;
      btn.addEventListener("click", () => setView(pane.hidden));
    }
    // opening a document from the tree is a way back to the writing
    document.getElementById("tree")?.addEventListener("click", (e) => { if (e.target.closest(".node")) setView(false); });
    window.vesselWorkspaces?.onChange(() => { filter.label = ours(); renderTools(); render(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !pane.hidden && !creating) refresh(); });
    if (localStorage.getItem(VIEW_KEY) === "tickets") setView(true, false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();

  window.vesselTickets = { setView, refresh, open, visible: () => visible().map((t) => t.id) };
})();
