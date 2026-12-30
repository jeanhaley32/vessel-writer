// Wren m4-margin: comment threads in the page's margin, level with the passage each one annotates, or inline under
// its paragraph when the page is too narrow for a margin. Threads are drawn in a layer inside the page's own scroller
// (the editor's .cm-scroller, or #preview), so they scroll with the text. Inline, empty room is kept under the paragraph
// (a block widget in the editor, a spacer element in Preview) and the thread is drawn over it.
// Comments come from the same API as comments.js; stream events arrive through comments.js's stream, not a second one.
// The old floating thread, hover bubble and meta panel are hidden by m4-margin.css.
const m4 = (() => {
  const WIDE_MIN = 856;        // the mockup's page container (792) plus its padding: room for a 520px column and the margin
  const MARGIN = 272, GUTTER = 32, CARD = 240, GAP = 20;

  const isWide = (width) => width >= WIDE_MIN;

  // Threads in document order, each pushed down just far enough to clear the one before it.
  function stack(items, gap = GAP) {
    let floor = -Infinity;
    return items.map((it) => {
      const top = Math.max(it.top, floor);
      floor = top + it.height + gap;
      return { key: it.key, top };
    });
  }

  const HEADING = /^#{1,6}\s/;
  // The last line of the markdown block (paragraph, list, quote) that holds line `index`; `textOf(i)` reads line i of `count`.
  function blockEnd(textOf, index, count) {
    if (HEADING.test(textOf(index))) return index;
    let i = index;
    while (i + 1 < count && textOf(i + 1).trim() && !HEADING.test(textOf(i + 1))) i++;
    return i;
  }

  // Block widgets sharing a position draw in side order: room before the first line counts up from -100, room after a line from 1.
  function sides(slots) {
    const seen = new Map();
    return slots.map((s) => {
      const id = (s.before ? "b" : "a") + s.pos, n = seen.get(id) || 0;
      seen.set(id, n + 1);
      return { ...s, side: s.before ? -100 + n : 1 + n };
    });
  }

  const pad2 = (n) => String(n).padStart(2, "0");
  // A note's time: HH:MM today, a short date before that, and the year once it is not this year.
  function when(at, now = Date.now()) {
    const d = new Date(at * 1000), today = new Date(now);
    if (d.toDateString() === today.toDateString()) return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== today.getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-GB", opts);
  }

  // The scrollTop that shows [top, bottom] in a view `height` tall, moving as little as it can; when the span does not
  // fit, its end wins, because that is where the reply box is.
  function reveal(scrollTop, height, top, bottom, pad = 16) {
    if (bottom - top > height - 2 * pad) return Math.max(0, bottom - height + pad);
    if (top < scrollTop + pad) return Math.max(0, top - pad);
    if (bottom > scrollTop + height - pad) return bottom - height + pad;
    return scrollTop;
  }

  const notesLabel = (who, count) => who + " · " + count + (count === 1 ? " note" : " notes");

  return { WIDE_MIN, MARGIN, GUTTER, CARD, GAP, isWide, stack, blockEnd, sides, when, reveal, notesLabel };
})();

if (typeof module !== "undefined" && module.exports) module.exports = m4;

// app.js is a module and runs after this classic script, so everything waits for DOMContentLoaded.
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", function () {
  const page = document.getElementById("wren-doc"), editorBox = document.getElementById("editor"), preview = document.getElementById("preview");
  const vc = window.vesselComments;
  if (!page || !editorBox || !preview || !window.vesselWriter || !vc) return;

  const name = (window.vesselConfig || {}).assistant || "Assistant";
  const phone = window.matchMedia("(max-width: 760px)");
  const st = { path: null, open: [], resolved: [], meta: { thinking: "", summary: "" }, notesOpen: false, showResolved: false,
    openId: null, composing: null, drafts: {}, reveal: null, order: [], wide: false };

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (cls, text, title) => { const b = el("button", cls, text); b.type = "button"; if (title) b.title = title; return b; };
  const snippet = (t, n = 80) => (t.length > n ? t.slice(0, n) + "…" : t);
  // A quote as it is sent: at most 500 long, and no half of an emoji at its end.
  const cutQuote = (t) => t.slice(0, 500).replace(/[\uD800-\uDBFF]$/, "");
  const who = (author) => (author === "jean" ? "You" : name);
  const post = async (url, body) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(url + " " + res.status);
    return res.json();
  };
  const find = (id) => st.open.find((c) => c.id === id);
  const order = () => st.open.sort((a, b) => (a.line || 1e9) - (b.line || 1e9) || a.at - b.at);

  // --- comment data ------------------------------------------------------------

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
    if (e.type === "comment" && e.comment && e.comment.path === st.path) upsert(e.comment);
    else if (e.path !== st.path) return;
    else if (e.type === "meta") { st.meta = { thinking: e.meta.thinking || "", summary: e.meta.summary || "" }; st.notesOpen = true; }
    else if (e.type === "reply") {
      const c = find(e.id);
      if (c && !(c.replies || []).some((r) => r.id === e.reply.id)) (c.replies = c.replies || []).push(e.reply);
    } else if (e.type === "anchor") {
      const c = find(e.id);
      if (c) Object.assign(c, { quote: e.quote, line: e.line });
    } else if (e.type === "resolve") {
      resolveLocal(e.id);
      if (!e.id) st.meta = { thinking: "", summary: "" };
    } else return;
    render();
  }

  async function load(path) {
    st.path = path; st.open = []; st.resolved = []; st.openId = null; st.composing = null; st.showResolved = false; st.notesOpen = false;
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

  // --- cards: the head line, the thread being written, and one per open comment ----------------

  const layer = el("div", "m4-layer");
  layer.setAttribute("aria-label", "Comments");
  const cards = new Map();

  function headEl() {
    const { summary, thinking } = st.meta;
    if (!summary && !thinking && !st.resolved.length) return null;
    const box = el("section", "m4-head"), row = el("div", "m4-head-row");
    if (summary || thinking) {
      const notes = button("m4-link m4-notes-h", name + "'s notes");
      notes.setAttribute("aria-expanded", String(st.notesOpen));
      notes.onclick = () => { st.notesOpen = !st.notesOpen; render(); };
      row.appendChild(notes);
    }
    if (st.resolved.length) {
      const f = button("m4-link", "Resolved (" + st.resolved.length + ")", "Comments you resolved. They can be restored.");
      f.setAttribute("aria-pressed", String(st.showResolved));
      f.onclick = () => { st.showResolved = !st.showResolved; render(); };
      row.appendChild(f);
    }
    box.appendChild(row);
    if (st.notesOpen && summary) box.appendChild(el("p", "m4-summary", summary));
    if (st.notesOpen && thinking) box.appendChild(el("p", "m4-thinking", thinking));
    if (st.showResolved) {
      const list = el("div", "m4-resolved");
      for (const c of st.resolved) {
        const line = el("div", "m4-res-row");
        line.appendChild(el("span", null, snippet(c.text, 70)));
        const b = button("m4-btn plain", "Restore");
        b.onclick = async () => {
          try { await post("api/comments/restore", { path: st.path, id: c.id }); upsert(c); openThread(c.id); }
          catch (_) { b.textContent = "Could not restore"; }
        };
        line.appendChild(b); list.appendChild(line);
      }
      box.appendChild(list);
    }
    return box;
  }

  function noteEl(author, text, at) {
    const n = el("div", "m4-note");
    n.dataset.a = author === "jean" ? "you" : "agent";
    const line = el("div", "m4-who");
    line.appendChild(el("b", null, who(author)));
    if (at) { const t = el("time", null, m4.when(at)); t.dateTime = new Date(at * 1000).toISOString(); line.appendChild(t); }
    n.append(line, el("p", null, text));
    return n;
  }

  function threadEl(c) {
    const isOpen = st.openId === c.id, author = c.author === "jean" ? "jean" : "rodin";
    const th = el("aside", "m4-thread" + (isOpen ? " is-open" : ""));
    th.dataset.id = c.id; th.dataset.kind = /^[a-z]+$/.test(c.kind || "") ? c.kind : "note";
    th.setAttribute("aria-label", "Comment thread");
    const stub = button("m4-stub");
    stub.append(el("small", null, m4.notesLabel(who(author), 1 + (c.replies || []).length)), el("span", null, snippet(c.text)));
    stub.onclick = () => openThread(c.id, { focus: !phone.matches });
    th.appendChild(stub);
    if (!isOpen) return th;
    const body = el("div", "m4-body"), head = el("div", "m4-thread-head");
    const fold = button("m4-link m4-fold"); fold.textContent = "Minimize";
    fold.onclick = () => { st.openId = null; render(); };
    head.append(el("span", null, "Comment from " + (author === "jean" ? "you" : name)), el("span", null, "Open"), fold);
    body.appendChild(head);
    if (c.quote) body.appendChild(el("blockquote", "m4-quote", snippet(c.quote, 120)));
    body.appendChild(noteEl(author, c.text, c.at));
    for (const r of c.replies || []) body.appendChild(noteEl(r.author, r.text, r.at));
    const box = el("textarea", "m4-field"); box.rows = 2; box.placeholder = "Write a reply"; box.setAttribute("aria-label", "Write a reply");
    box.value = st.drafts[c.id] || "";
    box.oninput = () => { st.drafts[c.id] = box.value; };
    const resolve = button("m4-btn plain", "Resolve", "Resolve this comment. It leaves the page and can be restored.");
    resolve.onclick = async () => { try { await post("api/comments/resolve", { path: st.path, id: c.id }); resolveLocal(c.id); render(); } catch (_) {} };
    const reply = button("m4-btn primary", "Reply");
    const send = async () => {
      const text = box.value.trim(); if (!text) return;
      st.drafts[c.id] = ""; box.value = "";
      try {
        const res = await post("api/comments/reply", { path: st.path, id: c.id, text, author: "jean" });
        if (!(c.replies || []).some((r) => r.id === res.id)) (c.replies = c.replies || []).push({ id: res.id, author: "jean", text, at: Date.now() / 1000 });
      } catch (_) { st.drafts[c.id] = text; }
      st.reveal = { key: c.id, tries: 2 };
      render(true);
    };
    reply.onclick = send;
    box.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
      else if (e.key === "Escape") { e.preventDefault(); st.openId = null; render(); }
    };
    const row = el("div", "m4-row"); row.append(resolve, reply);
    body.append(box, row);
    th.appendChild(body);
    return th;
  }

  function composerEl() {
    const q = st.composing;
    const th = el("aside", "m4-thread is-open is-new"); th.setAttribute("aria-label", "New comment");
    const body = el("div", "m4-body"), head = el("div", "m4-thread-head");
    head.append(el("span", null, "Comment from you"), el("span", null, "New"));
    const box = el("textarea", "m4-field"); box.rows = 2; box.placeholder = "Write your comment"; box.setAttribute("aria-label", "Write your comment");
    box.value = q.text || ""; box.oninput = () => { q.text = box.value; };
    const note = el("span", "m4-err");
    const cancel = button("m4-btn plain", "Cancel");
    cancel.onclick = () => { st.composing = null; render(); };
    const go = button("m4-btn primary", "Comment");
    go.disabled = !!q.posted;
    const submit = async () => {
      const text = box.value.trim(); if (!text || q.posted) return;
      go.disabled = true; q.posted = true;
      try {
        const res = await post("api/comments", { path: st.path, quote: q.quote, line: q.line, text, kind: "note", author: "jean" });
        // The stream's echo places the new thread; until it can be drawn the box stays where it is.
        q.postedId = res.id; q.postedAt = Date.now(); st.openId = res.id;
        if (!find(res.id)) upsert({ id: res.id, path: st.path, author: "jean", text, quote: q.quote, line: q.line, kind: "note", at: Date.now() / 1000, replies: [] });
        render(); setTimeout(scheduleLayout, 3100);
      } catch (_) { go.disabled = false; q.posted = false; note.textContent = "Could not post. Try again."; }
    };
    go.onclick = submit;
    box.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); cancel.onclick(); }
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
    };
    const row = el("div", "m4-row"); row.append(cancel, note, go);
    body.append(head, box, row);
    th.appendChild(body);
    return th;
  }

  function render(keepFocus) {
    const active = document.activeElement;
    const typing = active && active.tagName === "TEXTAREA" && layer.contains(active) ? active : null;
    const focusKey = typing ? (typing.closest(".is-new") ? "new" : typing.closest("[data-id]").dataset.id) : keepFocus ? st.openId : null;
    const range = typing ? [typing.selectionStart, typing.selectionEnd] : null;
    cards.clear(); layer.textContent = "";
    const add = (key, card) => { card.dataset.key = key; cards.set(key, card); layer.appendChild(card); };
    if (st.path) {
      const head = headEl(); if (head) add("head", head);
      if (st.composing) add("new", composerEl());
      for (const c of st.open) add(c.id, threadEl(c));
    }
    const field = focusKey && cards.get(focusKey) && cards.get(focusKey).querySelector("textarea");
    if (field) {
      field.focus({ preventScroll: true });
      const n = field.value.length;
      field.setSelectionRange(range && range[0] <= n ? range[0] : n, range && range[1] <= n ? range[1] : n);
    }
    layout();
  }

  // --- the editor: CodeMirror's own classes, from the bundle app.js and comments.js already loaded -----------------

  let cm = null;
  const slotKey = (s) => s.key + "@" + s.pos + ":" + s.side + "=" + s.height;

  function buildCm({ EditorView, StateEffect, StateField, Decoration, WidgetType }) {
    class Room extends WidgetType {
      constructor(key, height) { super(); this.key = key; this.height = height; }
      eq(other) { return other.key === this.key && other.height === this.height; }
      toDOM() { const d = document.createElement("div"); d.className = "m4-slot"; d.setAttribute("aria-hidden", "true"); this.updateDOM(d); return d; }
      updateDOM(d) { d.dataset.slot = this.key; d.style.height = this.height + "px"; return true; }
      get estimatedHeight() { return this.height; }
      ignoreEvent() { return true; }
    }
    const setRooms = StateEffect.define();
    const rooms = StateField.define({
      create: () => Decoration.none,
      update(value, tr) {
        for (const e of tr.effects) if (e.is(setRooms)) {
          return Decoration.set(e.value.map((s) => Decoration.widget({ widget: new Room(s.key, s.height), block: true, side: s.side }).range(s.pos)), true);
        }
        return tr.docChanged ? value.map(tr.changes) : value;
      },
      provide: (f) => EditorView.decorations.from(f),
    });
    const follow = EditorView.updateListener.of((u) => {
      const q = st.composing;
      if (u.docChanged && q && q.source === "write") { q.from = u.changes.mapPos(q.from, 1); q.to = u.changes.mapPos(q.to, -1); }
      if (u.docChanged || u.geometryChanged || u.viewportChanged || u.heightChanged || u.transactions.some((tr) => tr.effects.length)) scheduleLayout();
    });
    return { EditorView, StateEffect, setRooms, rooms, follow, installed: new WeakSet() };
  }

  import("../vendor/editor/vessel-editor.bundle.mjs?v=ed2").then((mod) => { cm = buildCm(mod); scheduleLayout(); }).catch((e) => console.error("m4: editor bundle", e));

  function editorView() {
    const dom = cm && editorBox.querySelector(".cm-editor");
    const view = dom && cm.EditorView.findFromDOM(dom);
    if (!view) return null;
    if (!cm.installed.has(view)) { cm.installed.add(view); view.dispatch({ effects: cm.StateEffect.appendConfig.of([cm.rooms, cm.follow]) }); }
    return view;
  }

  function editorSurface(view) {
    const doc = view.state.doc;
    const spans = new Map((vc.spans || []).map((s) => [s.id, s]));
    const roomEnd = (to) => {
      const line = doc.lineAt(to).number - 1;
      return doc.line(m4.blockEnd((i) => doc.line(i + 1).text, line, doc.lines) + 1).to;
    };
    let laid = [];
    return {
      scroller: view.scrollDOM, pad: { above: 6, below: 18 },
      column(base) {
        const r = view.contentDOM.getBoundingClientRect(), cs = getComputedStyle(view.contentDOM);
        return { left: r.left + parseFloat(cs.paddingLeft) - base.left, right: r.right - parseFloat(cs.paddingRight) - base.left };
      },
      anchor(key, base) {
        const docTop = view.documentTop - base.top;
        const top = (pos) => { const c = view.coordsAtPos(pos, 1); return c ? c.top - base.top : view.lineBlockAt(pos).top + docTop; };
        if (key === "head") return { top: docTop - 2, slot: 0, before: true, order: -2 };
        let span;
        if (key === "new") {
          const q = st.composing;
          if (q.source !== "write") return { top: docTop - 1, slot: 0, before: true, order: -1, loose: true };
          span = { from: Math.min(q.from, doc.length), to: Math.min(q.to, doc.length) };
        } else {
          span = spans.get(key);
          if (!span || span.hidden) return null;
          if (span.to <= span.from) return { top: docTop - 1, slot: 0, before: true, order: -1, loose: true };
        }
        return { top: top(span.from), slot: roomEnd(Math.max(span.from, span.to - 1)), before: false, order: span.from };
      },
      setRooms(list) {
        laid = m4.sides(list.map((s) => ({ key: s.key, pos: s.slot, before: s.before, height: Math.ceil(s.height) })));
        const now = [];
        view.state.field(cm.rooms).between(0, doc.length, (from, _to, d) => { now.push(slotKey({ key: d.widget.key, pos: from, side: d.spec.side, height: d.widget.height })); });
        if (now.sort().join() === laid.map(slotKey).sort().join()) return;
        if (view.composing) { scheduleLayout(); return; }
        view.dispatch({ effects: cm.setRooms.of(laid) });
      },
      roomTop(key, base) {
        const dom = view.contentDOM.querySelector('.m4-slot[data-slot="' + key + '"]');
        if (dom) return dom.getBoundingClientRect().top - base.top;
        const me = laid.find((s) => s.key === key);
        if (!me) return null;
        const block = view.lineBlockAt(me.pos), docTop = view.documentTop - base.top;
        const same = laid.filter((s) => s.pos === me.pos && s.before === me.before);
        if (me.before) return block.top + docTop + same.filter((s) => s.side < me.side).reduce((n, s) => n + s.height, 0);
        return block.bottom + docTop - same.filter((s) => s.side >= me.side).reduce((n, s) => n + s.height, 0);
      },
      scrollTo(pos) { view.dispatch({ effects: cm.EditorView.scrollIntoView(pos, { y: "center" }) }); },
    };
  }

  // --- Preview: the rendered page, which app.js redraws whole on every comment event -------------------------------

  const ownNode = (n) => n === layer || (n.classList && n.classList.contains("m4-slot"));
  const topBlock = (node) => { let n = node && (node.nodeType === 1 ? node : node.parentElement); while (n && n.parentElement !== preview) n = n.parentElement; return n && !ownNode(n) ? n : null; };
  const firstBlock = () => Array.from(preview.children).find((n) => !ownNode(n)) || null;

  function previewSurface() {
    const spans = new Map((vc.spans || []).map((s) => [s.id, s]));
    let rooms = [];
    return {
      scroller: preview, pad: { above: -8, below: 24 },
      column(base) {
        // the text column is the blocks' max-width (--measure from the width ruler, or none at full width), centred in the padding
        const r = preview.getBoundingClientRect(), cs = getComputedStyle(preview);
        const left = r.left + parseFloat(cs.paddingLeft) - base.left, right = r.left + preview.clientWidth - parseFloat(cs.paddingRight) - base.left;
        const text = Array.from(preview.children).find((n) => !ownNode(n) && !n.classList.contains("wide")), cap = text ? parseFloat(getComputedStyle(text).maxWidth) : NaN;
        const cut = Number.isFinite(cap) && cap < right - left ? (right - left - cap) / 2 : 0;
        return { left: left + cut, right: right - cut };
      },
      anchor(key, base) {
        const first = firstBlock(), docTop = (first ? first.getBoundingClientRect().top : preview.getBoundingClientRect().top) - base.top;
        const loose = { top: docTop - 1, slot: null, before: true, order: -1, loose: true };
        if (key === "head") return { top: docTop - 2, slot: null, before: true, order: -2 };
        let rect, block;
        if (key === "new") {
          const r = st.composing.range;
          if (!r || !r.startContainer.isConnected || !preview.contains(r.startContainer)) return loose;
          rect = r.getClientRects()[0] || r.getBoundingClientRect(); block = topBlock(r.startContainer);
        } else {
          const span = spans.get(key);
          if (span && span.hidden) return null;
          const mark = preview.querySelector('mark.vw-preview-comment-mark[data-comment-id="' + key + '"]');
          if (!mark) return loose;
          rect = mark.getClientRects()[0] || mark.getBoundingClientRect(); block = topBlock(mark);
        }
        if (!block) return loose;
        return { top: rect.top - base.top, slot: block, before: false, order: rect.top - base.top };
      },
      setRooms(list) {
        rooms = list;
        const want = new Set(list.map((s) => s.key));
        for (const n of Array.from(preview.querySelectorAll(":scope > .m4-slot"))) if (!want.has(n.dataset.slot)) n.remove();
        // Each room goes straight after its block, or after the room before it under the same block; rooms with no
        // block open the page. Only a room out of place is moved, so a settled page sees no mutations from here.
        let prevGroup, prevRoom = null;
        for (const s of list) {
          let room = preview.querySelector(':scope > .m4-slot[data-slot="' + s.key + '"]');
          if (!room) { room = el("div", "m4-slot"); room.dataset.slot = s.key; room.setAttribute("aria-hidden", "true"); }
          const h = Math.ceil(s.height) + "px";
          if (room.style.height !== h) room.style.height = h;
          const group = s.slot || "start", after = group === prevGroup ? prevRoom : s.slot;
          const placed = room.parentNode === preview && (after ? room.previousSibling === after : preview.firstChild === room);
          if (!placed) { if (after) after.after(room); else preview.prepend(room); }
          prevGroup = group; prevRoom = room;
        }
      },
      roomTop(key, base) {
        const room = rooms.length && preview.querySelector(':scope > .m4-slot[data-slot="' + key + '"]');
        return room ? room.getBoundingClientRect().top - base.top : null;
      },
      scrollTo() {},
    };
  }

  function surface() {
    if (!st.path || document.body.classList.contains("previewing")) return null;
    if (!preview.hidden && !preview.classList.contains("raw")) return previewSurface();
    if (editorBox.hidden) return null;
    const view = editorView();
    return view ? editorSurface(view) : null;
  }

  // --- layout -----------------------------------------------------------------------------------------------------

  let frame = 0;
  function scheduleLayout() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout(); }); }

  function clearEditorRooms() {
    const view = editorView();
    if (view && view.state.field(cm.rooms, false) && view.state.field(cm.rooms).size && !view.composing) view.dispatch({ effects: cm.setRooms.of([]) });
  }

  function layout() {
    const s = surface();
    if (!s) { layer.remove(); st.order = []; if (!editorBox.hidden || !st.path) clearEditorRooms(); return; }
    if (layer.parentNode !== s.scroller) s.scroller.appendChild(layer);
    const wide = st.wide;
    layer.classList.toggle("m4-inline", !wide);
    let base = layer.getBoundingClientRect();
    const col = s.column(base);
    const items = [];
    for (const [key, card] of cards) {
      const at = s.anchor(key, base);
      card.style.display = at ? "" : "none";
      card.classList.toggle("is-loose", !!(at && at.loose));
      if (at) items.push({ key, card, ...at });
    }
    items.sort((a, b) => a.top - b.top || a.order - b.order);
    for (const it of items) {
      it.card.style.left = (wide ? col.right + m4.GUTTER : col.left) + "px";
      it.card.style.width = (wide ? m4.CARD : Math.max(0, col.right - col.left)) + "px";
    }
    for (const it of items) it.height = it.card.offsetHeight;
    if (wide) {
      s.setRooms([]);
      for (const p of m4.stack(items)) { const it = items.find((i) => i.key === p.key); it.y = p.top; }
    } else {
      s.setRooms(items.map((it) => ({ key: it.key, slot: it.slot, before: it.before, height: it.height + s.pad.above + s.pad.below })));
      base = layer.getBoundingClientRect();
      for (const it of items) { const top = s.roomTop(it.key, base); it.y = top == null ? it.top : top + s.pad.above; }
    }
    for (const it of items) it.card.style.top = Math.round(it.y) + "px";
    st.order = items.filter((it) => it.key !== "head" && it.key !== "new").map((it) => it.key);
    st.laid = { surface: s, items, base };

    const q = st.composing;
    if (q && q.postedId && (items.some((it) => it.key === q.postedId) || Date.now() - q.postedAt > 3000)) {
      const wasTyping = layer.querySelector(".is-new") && layer.querySelector(".is-new").contains(document.activeElement);
      st.composing = null; render();
      const view = q.source === "write" && wasTyping && editorView();
      if (view) view.focus();
      return;
    }
    if (st.reveal) revealCard(s, items);
  }

  // The fixed bars at the foot of a phone screen cover the bottom of the scroller.
  function visibleBottom(rect) {
    let bottom = Math.min(rect.bottom, window.innerHeight);
    for (const bar of document.querySelectorAll("#wren-tabbar, .statusbar")) {
      if (getComputedStyle(bar).position !== "fixed") continue;
      const r = bar.getBoundingClientRect();
      if (r.height && r.top < bottom && r.bottom > rect.top) bottom = r.top;
    }
    return bottom;
  }

  function revealCard(s, items) {
    const want = st.reveal, it = items.find((i) => i.key === want.key);
    want.tries -= 1;
    if (want.tries <= 0) st.reveal = null; else scheduleLayout();
    if (!it) return;
    const sc = s.scroller, box = sc.getBoundingClientRect(), base = layer.getBoundingClientRect();
    const top = Math.min(it.top, it.y) + base.top - box.top + sc.scrollTop, bottom = it.y + it.height + base.top - box.top + sc.scrollTop;
    const height = visibleBottom(box) - Math.max(box.top, 0);
    if (sc.scrollHeight > sc.clientHeight + 1) sc.scrollTop = m4.reveal(sc.scrollTop, Math.min(sc.clientHeight, height), top, bottom);
    else it.card.scrollIntoView({ block: "nearest" });
    if (want.focus && !want.focused) { want.focused = true; const f = it.card.querySelector("textarea"); if (f) f.focus({ preventScroll: true }); }
  }

  // --- opening and starting threads --------------------------------------------------------------------------------

  function openThread(id, { focus = false } = {}) {
    if (!find(id)) return false;
    st.openId = id;
    st.reveal = { key: id, tries: 3, focus };
    render();
    return true;
  }

  function startComposer(source) {
    const q = { source, text: "" };
    if (source === "write") {
      const view = editorView();
      if (!view || editorBox.hidden) return false;
      const { from, to } = view.state.selection.main;
      const quote = cutQuote(view.state.sliceDoc(from, to).trim());
      if (!quote) return false;
      Object.assign(q, { from, to, quote, line: view.state.doc.lineAt(from).number });
    } else {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !preview.contains(sel.anchorNode)) return false;
      const quote = cutQuote(sel.toString().trim());
      if (!quote) return false;
      Object.assign(q, { range: sel.getRangeAt(0).cloneRange(), quote, line: null });
    }
    st.composing = q; st.openId = null;
    st.reveal = { key: "new", tries: 3, focus: true };
    render();
    return true;
  }

  const previewShown = () => !preview.hidden && !preview.classList.contains("raw");
  vc.compose = () => startComposer("write");
  vc.composePreview = () => startComposer("preview");

  // Ctrl/Cmd+Alt+M in the capture phase, so comments.js's own listener never opens the old box.
  window.addEventListener("keydown", (e) => {
    if (e.code !== "KeyM" || !e.altKey || !(e.ctrlKey || e.metaKey)) return;
    if (startComposer(previewShown() ? "preview" : "write")) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // The bar's Comments button goes to the next open thread, in page order.
  const chip = document.getElementById("comments-btn");
  if (chip) chip.addEventListener("click", (e) => {
    e.stopImmediatePropagation();
    if (!st.order.length) return;
    const next = st.order[(st.order.indexOf(st.openId) + 1) % st.order.length];
    const span = (vc.spans || []).find((s) => s.id === next);
    if (span && span.to > span.from && st.laid && !previewShown()) st.laid.surface.scrollTo(span.from);
    openThread(next);
  }, true);

  // A click on a highlighted passage opens its thread. Preview marks open app.js's own box on click, so that is stopped here.
  document.addEventListener("click", (e) => {
    const m = e.target.closest && e.target.closest(".vw-preview-comment-mark");
    if (!m) return;
    e.stopPropagation(); e.preventDefault();
    if (m.dataset.commentId !== st.openId) openThread(m.dataset.commentId);
  }, true);
  document.addEventListener("click", (e) => {
    const m = e.target.closest && e.target.closest(".cm-comment-mark");
    if (m && m.dataset.comment !== st.openId) openThread(m.dataset.comment);
  });

  // --- keeping in step ---------------------------------------------------------------------------------------------

  // The width that decides margin or inline is the page's own, not the window's: the sidebar and the dock take from it.
  const sizeUp = () => {
    const wide = m4.isWide(page.clientWidth);
    if (wide !== st.wide) { st.wide = wide; page.classList.toggle("m4-wide", wide); }
    scheduleLayout();
  };
  new ResizeObserver(sizeUp).observe(page);
  sizeUp();

  // A reply box keeps its focus and caret when app.js redraws Preview under it.
  let typingIn = null;
  layer.addEventListener("focusin", (e) => { typingIn = e.target.tagName === "TEXTAREA" ? e.target : null; });
  layer.addEventListener("focusout", () => { if (layer.isConnected) typingIn = null; });
  new MutationObserver((records) => {
    if (records.every((r) => layer.contains(r.target) || (r.target === preview && [...r.addedNodes, ...r.removedNodes].every(ownNode)))) return;
    if (!layer.isConnected && previewShown()) {
      preview.appendChild(layer);
      const active = document.activeElement;
      if (typingIn && layer.contains(typingIn) && (!active || active === document.body)) {
        const [a, b] = [typingIn.selectionStart, typingIn.selectionEnd];
        typingIn.focus({ preventScroll: true }); typingIn.setSelectionRange(a, b);
      }
    }
    scheduleLayout();
  }).observe(preview, { childList: true, subtree: true });
  const watch = new MutationObserver(scheduleLayout);
  watch.observe(editorBox, { attributes: true, attributeFilter: ["hidden"] });
  watch.observe(preview, { attributes: true, attributeFilter: ["hidden", "class"] });
  watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-font", "data-efs", "data-width", "style"] });
  if (document.fonts) document.fonts.addEventListener("loadingdone", scheduleLayout);

  if (vc.listen) vc.listen(receive);
  window.vesselWriter.onDocOpened(() => { const p = window.vesselWriter.currentPath(); if (p !== st.path) load(p); else scheduleLayout(); });
  if (window.vesselWriter.currentPath()) load(window.vesselWriter.currentPath());

  // Console and test seam: where each card sits against the passage it belongs to, in screen pixels.
  window.wrenMargin = {
    get state() { return { open: st.open.length, resolved: st.resolved.length, composing: !!st.composing, openId: st.openId, wide: st.wide, order: st.order.slice() }; },
    geometry() {
      if (!st.laid || !layer.isConnected) return [];
      const base = layer.getBoundingClientRect();
      return st.laid.items.map((it) => {
        const r = it.card.getBoundingClientRect();
        return { key: it.key, anchorTop: it.top + base.top, top: r.top, bottom: r.bottom, left: r.left, width: r.width, open: it.card.classList.contains("is-open") };
      });
    },
    compose: startComposer, open: openThread, layout,
  };
});
