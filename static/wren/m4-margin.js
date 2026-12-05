// Wren m4-margin: comment threads in #wren-margin. Reads the same comment API and stream as comments.js and
// writes through the same endpoints, so the editor marks stay in step without sharing state. The old floating
// thread, meta panel and composer are hidden by m4-margin.css; this file takes over their jobs.
// app.js is a module and runs after this classic script, so everything waits for DOMContentLoaded.
document.addEventListener("DOMContentLoaded", function () {
  const host = document.getElementById("wren-margin");
  if (!host || !window.vesselWriter) return;

  const name = (window.vesselConfig || {}).assistant || "Assistant";
  const st = { path: null, open: [], resolved: [], meta: { thinking: "", summary: "" }, notesOpen: true,
    showResolved: false, openId: null, composing: null, drafts: {}, stream: null };

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const snippet = (t, n = 80) => (t.length > n ? t.slice(0, n) + "…" : t);
  const post = async (url, body) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(url + " " + res.status);
    return res.json();
  };
  const find = (id) => st.open.find((c) => c.id === id);
  const order = () => st.open.sort((a, b) => (a.line || 1e9) - (b.line || 1e9) || a.at - b.at);

  function upsert(c) {
    c.replies = c.replies || [];
    st.resolved = st.resolved.filter((r) => r.id !== c.id);
    const at = st.open.findIndex((o) => o.id === c.id);
    if (at >= 0) st.open[at] = c; else st.open.push(c);
    order();
  }

  function resolveLocal(id) {
    for (const c of id ? st.open.filter((o) => o.id === id) : st.open.slice()) st.resolved.push(c);
    st.open = id ? st.open.filter((o) => o.id !== id) : [];
    if (!id || st.openId === id) st.openId = null;
  }

  function receive(e) {
    if (e.type === "comment" && e.comment && e.comment.path === st.path) {
      const mine = st.composing && st.composing.posted && !find(e.comment.id) && e.comment.author === "jean";
      upsert(e.comment);
      if (mine) { st.openId = e.comment.id; st.composing = null; }
    } else if (e.path !== st.path) return;
    else if (e.type === "meta") st.meta = { thinking: e.meta.thinking || "", summary: e.meta.summary || "" };
    else if (e.type === "reply") {
      const c = find(e.id);
      if (c && !(c.replies || []).some((r) => r.id === e.reply.id)) (c.replies = c.replies || []).push(e.reply);
    } else if (e.type === "resolve") {
      resolveLocal(e.id);
      if (!e.id) st.meta = { thinking: "", summary: "" };
    } else return;
    render();
  }

  async function load(path) {
    st.path = path; st.open = []; st.resolved = []; st.openId = null; st.composing = null; st.showResolved = false;
    st.meta = { thinking: "", summary: "" };
    render();
    if (!path) return;
    try {
      const [a, b] = await Promise.all([
        fetch("api/comments?path=" + encodeURIComponent(path)).then((r) => r.json()),
        fetch("api/comments?path=" + encodeURIComponent(path) + "&archived=1").then((r) => r.json()),
      ]);
      if (st.path !== path) return;
      st.open = (a.comments || []).map((c) => ({ ...c, replies: c.replies || [] })); order();
      st.resolved = b.comments || [];
      st.meta = { thinking: (a.meta || {}).thinking || "", summary: (a.meta || {}).summary || "" };
    } catch (_) {}
    render();
  }

  function openStream() {
    try {
      st.stream = new EventSource("api/comments/stream");
      st.stream.onmessage = (ev) => { try { receive(JSON.parse(ev.data)); } catch (_) {} };
      st.stream.onerror = () => {};
    } catch (_) {}
  }

  // --- drawing ----------------------------------------------------------------

  function noteEl(author, text) {
    const n = el("div", "m4-note" + (author === "rodin" ? " m4-agent" : ""));
    n.append(el("b", "m4-who", author === "rodin" ? name : "You"), el("p", null, text));
    return n;
  }

  function notesBlock() {
    const { summary, thinking } = st.meta;
    if (!summary && !thinking) return null;
    const box = el("section", "m4-notes");
    const head = el("button", "m4-notes-h", name + "'s notes");
    head.type = "button"; head.setAttribute("aria-expanded", String(st.notesOpen));
    head.onclick = () => { st.notesOpen = !st.notesOpen; render(); };
    box.appendChild(head);
    if (st.notesOpen) {
      if (summary) box.appendChild(el("p", "m4-summary", summary));
      if (thinking) box.appendChild(el("p", "m4-thinking", thinking));
    }
    return box;
  }

  function threadEl(c) {
    const isOpen = st.openId === c.id;
    const th = el("aside", "m4-thread" + (isOpen ? " is-open" : ""));
    th.dataset.kind = c.kind || "note"; th.dataset.id = c.id;
    th.setAttribute("aria-label", "Comment thread");
    const replies = (c.replies || []).length;
    const stub = el("button", "m4-stub");
    stub.type = "button";
    stub.append(el("small", null, (c.author === "rodin" ? name : "You") + " · " + (replies + 1) + (replies ? " notes" : " note")), el("span", null, snippet(c.text)));
    stub.onclick = () => openThread(c.id, true);
    th.appendChild(stub);
    if (!isOpen) return th;
    const body = el("div", "m4-body");
    if (c.quote) body.appendChild(el("blockquote", "m4-quote", snippet(c.quote, 120)));
    body.append(noteEl(c.author === "jean" ? "jean" : "rodin", c.text));
    for (const r of c.replies || []) body.appendChild(noteEl(r.author, r.text));
    const box = el("textarea", "m4-field"); box.rows = 2; box.placeholder = "Write a reply"; box.setAttribute("aria-label", "Write a reply");
    box.value = st.drafts[c.id] || "";
    box.oninput = () => { st.drafts[c.id] = box.value; };
    const resolve = el("button", "m4-btn", "Resolve"); resolve.type = "button";
    resolve.title = "Resolve this comment. It leaves the page and can be restored.";
    resolve.onclick = async () => { try { await post("api/comments/resolve", { path: st.path, id: c.id }); resolveLocal(c.id); render(); } catch (_) {} };
    const reply = el("button", "m4-btn primary", "Reply"); reply.type = "button";
    const send = async () => {
      const text = box.value.trim(); if (!text) return;
      st.drafts[c.id] = ""; box.value = "";
      try {
        const res = await post("api/comments/reply", { path: st.path, id: c.id, text, author: "jean" });
        if (!(c.replies || []).some((r) => r.id === res.id)) (c.replies = c.replies || []).push({ id: res.id, author: "jean", text, at: Date.now() / 1000 });
      } catch (_) { st.drafts[c.id] = text; }
      render(true);
    };
    reply.onclick = send;
    box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } else if (e.key === "Escape") { st.openId = null; render(); } };
    const row = el("div", "m4-row"); row.append(resolve, reply);
    body.append(box, row);
    th.appendChild(body);
    return th;
  }

  function composerEl() {
    const q = st.composing;
    const th = el("aside", "m4-thread is-open is-new"); th.setAttribute("aria-label", "New comment");
    const body = el("div", "m4-body");
    body.appendChild(el("blockquote", "m4-quote", snippet(q.quote, 120)));
    const box = el("textarea", "m4-field"); box.rows = 3; box.placeholder = "Write your comment"; box.setAttribute("aria-label", "Write your comment");
    box.value = q.text || ""; box.oninput = () => { q.text = box.value; };
    const note = el("span", "m4-err");
    const cancel = el("button", "m4-btn", "Cancel"); cancel.type = "button";
    cancel.onclick = () => { st.composing = null; render(); };
    const go = el("button", "m4-btn primary", "Comment"); go.type = "button";
    const submit = async () => {
      const text = box.value.trim(); if (!text) return;
      go.disabled = true; q.posted = true;
      try { await post("api/comments", { path: st.path, quote: q.quote, line: q.line, text, kind: "note", author: "jean" }); }
      catch (_) { go.disabled = false; q.posted = false; note.textContent = "Could not post. Try again."; return; }
      // the stream's echo opens the new thread; if it was missed, the thread appears on the next load
    };
    go.onclick = submit;
    box.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); cancel.onclick(); }
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
    };
    const row = el("div", "m4-row"); row.append(cancel, note, go);
    body.append(box, row);
    th.appendChild(body);
    return th;
  }

  function resolvedEl() {
    const list = el("div", "m4-resolved");
    for (const c of st.resolved) {
      const row = el("div", "m4-res-row");
      row.append(el("span", null, snippet(c.text, 70)));
      const b = el("button", "m4-btn", "Restore"); b.type = "button";
      b.onclick = async () => {
        try { await post("api/comments/restore", { path: st.path, id: c.id }); upsert(c); st.openId = c.id; render(); }
        catch (_) { b.textContent = "Could not restore"; }
      };
      row.appendChild(b); list.appendChild(row);
    }
    return list;
  }

  function render(keepFocus) {
    const focused = keepFocus || host.contains(document.activeElement);
    const wasField = focused && document.activeElement && document.activeElement.tagName === "TEXTAREA";
    host.textContent = "";
    if (!st.path || !(st.open.length || st.composing || st.resolved.length || st.meta.summary || st.meta.thinking)) return;
    const notes = notesBlock(); if (notes) host.appendChild(notes);
    const head = el("div", "m4-head");
    head.append(el("span", null, st.open.length === 1 ? "1 comment" : st.open.length + " comments"));
    if (st.resolved.length) {
      const f = el("button", "m4-link", "Resolved (" + st.resolved.length + ")"); f.type = "button";
      f.setAttribute("aria-pressed", String(st.showResolved));
      f.onclick = () => { st.showResolved = !st.showResolved; render(); };
      head.appendChild(f);
    }
    host.appendChild(head);
    if (st.composing) host.appendChild(composerEl());
    if (st.showResolved) host.appendChild(resolvedEl());
    for (const c of st.open) host.appendChild(threadEl(c));
    if (wasField) { const f = host.querySelector(".is-open textarea"); if (f) { f.focus(); const n = f.value.length; f.setSelectionRange(n, n); } }
  }

  // --- opening and starting threads -----------------------------------------------

  function openThread(id, focus) {
    st.openId = st.openId === id && !focus ? null : id;
    render();
    const th = host.querySelector('[data-id="' + id + '"]');
    if (th) th.scrollIntoView({ block: "nearest" });
    if (focus) { const f = host.querySelector(".is-open textarea"); if (f) f.focus(); }
    const mark = document.querySelector('[data-comment="' + id + '"], [data-comment-id="' + id + '"]');
    if (mark) mark.scrollIntoView({ block: "center" });
  }

  function startComposer(quote, line) {
    quote = (quote || "").trim().slice(0, 500);
    if (!quote) return false;
    st.composing = { quote, line, text: "" }; st.openId = null;
    render();
    const f = host.querySelector(".is-new textarea"); if (f) f.focus();
    return true;
  }

  // The old composer needs a CodeMirror view this file does not hold, and the quote alone is a valid anchor
  // (the backend takes a quote with no line), so the selection is read from the page.
  const selection = () => (window.getSelection() ? window.getSelection().toString() : "");
  const vc = window.vesselComments;
  if (vc) {
    vc.compose = () => startComposer(selection(), null);
    vc.composePreview = () => startComposer(selection(), null);
  }
  // Ctrl/Cmd+Alt+M in the capture phase, so comments.js's own listener never opens the old box.
  window.addEventListener("keydown", (e) => {
    if (e.code !== "KeyM" || !e.altKey || !(e.ctrlKey || e.metaKey)) return;
    if (!selection().trim()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    startComposer(selection(), null);
  }, true);

  // The bar's Comments button goes to the next open thread; the old pinned list is hidden.
  const btn = document.getElementById("comments-btn");
  if (btn) btn.addEventListener("click", (e) => {
    e.stopImmediatePropagation();
    if (!st.open.length) return;
    const at = st.open.findIndex((c) => c.id === st.openId);
    openThread(st.open[(at + 1) % st.open.length].id, false);
  }, true);

  // A click on a highlighted passage opens its thread in the margin.
  document.addEventListener("click", (e) => {
    const m = e.target.closest && e.target.closest(".cm-comment-mark, .vw-preview-comment-mark");
    if (!m) return;
    const id = m.dataset.comment || m.dataset.commentId;
    if (id && find(id)) { st.openId = id; render(); const th = host.querySelector('[data-id="' + id + '"]'); if (th) th.scrollIntoView({ block: "nearest" }); }
  });

  window.vesselWriter.onDocOpened(() => { const p = window.vesselWriter.currentPath(); if (p !== st.path) load(p); });
  openStream();
  if (window.vesselWriter.currentPath()) load(window.vesselWriter.currentPath());

  window.wrenMargin = { get state() { return { open: st.open.length, resolved: st.resolved.length, composing: !!st.composing, openId: st.openId }; }, compose: startComposer };
});
