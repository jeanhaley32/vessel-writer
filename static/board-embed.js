// A board shown inside a document's reading view and a chat reply: a ```board fence.
//
//   ```board                       the open document's "main" board
//   ```board                       (the body is a board name:)  flow
//   ```board path/to/doc.md#flow   another document's board; "path/to/doc.md" alone means its "main"
//
// The picture is board.js's own renderer (window.vesselBoardRender), so a board looks the same here as in
// the pane. What this file adds is what surrounds a picture that is not the owner's pane:
//   - Nothing from the fence reaches a URL except through one fixed route, api/board/embed, with the
//     document and the name encoded as query values; the server cleans both as it does for the board API and
//     answers only for a document that exists. The ops that come back are drawn with createElementNS and
//     textContent, so no markup from a message or a document is ever parsed, and the page's CSP is untouched.
//   - A board that has not been drawn, or a document that is not there, is a one-line note, not an error.
//   - It is live: while an embed is on the page it shares one board stream and one comment stream, and a change
//     to its board or to the comments on it draws it again. An element with an open thread carries the pane's dot,
//     and a click on the dot opens the pane on that element. Embeds in the reading view are rebuilt whenever the view is, and draw from the last answer
//     at once, then check it is still current.
//   - Clicking it (or Enter on it) opens that board in the board pane, and the element clicked when it was
//     one, through vesselBoard.show. A Full screen button reuses the diagram viewer (diagrams.js).
//   - In a chat reply the picture sits in a shadow root with its own copy of board.css, so the reply's styles
//     and the board's cannot meet; in the reading view it is drawn in the page, where board.css already is.
(() => {
  const MAIN = "main", NAME = /^[A-Za-z0-9 _-]{1,24}$/, PATH_CAP = 300, STALE_MS = 3000, REFRESH_MS = 120;

  // --- what a fence says ---
  // The first non-blank line of the body. A name, or a path (anything with a "/" or a "." in it), or both
  // joined by "#". { path: null } means the document the fence is in.
  function parse(text) {
    const line = String(text || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
    let path = null, board = MAIN;
    if (line.includes("#")) {
      const at = line.lastIndexOf("#");
      path = line.slice(0, at).trim() || null;
      board = line.slice(at + 1).trim() || MAIN;
    } else if (/[/.]/.test(line)) path = line;
    else if (line) board = line;
    board = board.split(/\s+/).join(" ");
    if (!NAME.test(board)) return { error: `“${clip(board)}” is not a board name` };
    if (path !== null && (path.length > PATH_CAP || /[\u0000-\u001f\u007f]/.test(path))) return { error: "that document path is not usable" };
    return { path, board };
  }
  const clip = (t) => (t.length > 30 ? t.slice(0, 29) + "…" : t);

  function node(tag, attrs, text) {
    const n = document.createElement(tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // --- board.css for a shadow root ---
  // Rules cannot be shared into a shadow root, so it gets a copy: read from the sheet the page loaded (the
  // same file, same origin), or fetched once when none can be read.
  const BASE = ":host { all: initial; display: block; }";
  let sheetPromise = null;
  const shadowsOk = () => !!(window.CSSStyleSheet && "adoptedStyleSheets" in Document.prototype && Element.prototype.attachShadow);
  function boardSheet() {
    if (sheetPromise) return sheetPromise;
    sheetPromise = (async () => {
      let css = "";
      for (const s of document.styleSheets) {
        if (!/\/board\.css(\?|$)/.test(s.href || "")) continue;
        try { css = [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { /* unreadable: fetch it */ }
        if (css) break;
      }
      if (!css) {
        const res = await fetch("static/board.css", { credentials: "same-origin" });
        if (!res.ok) throw new Error("board.css " + res.status);
        css = await res.text();
      }
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(BASE + "\n" + css);
      return sheet;
    })();
    sheetPromise.catch(() => { sheetPromise = null; });
    return sheetPromise;
  }

  // --- the answers, shared by every embed of the same board ---
  const cache = new Map();   // "path\nname" -> { status: "ok" | "nodoc" | "error", exists, ops, comments, at, version, inflight }
  const keyOf = (path, board) => path + "\n" + board;

  // The open comments on the board's elements, cut down to what a dot needs.
  async function fetchComments(path, board) {
    const res = await fetch("api/comments?path=" + encodeURIComponent(path) + "&board=" + encodeURIComponent(board),
                            { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) throw new Error("comments " + res.status);
    const body = await res.json();
    return (Array.isArray(body.comments) ? body.comments : []).filter((c) => c && c.anchor).map((c) => ({
      id: c.id, author: c.author, at: c.at, gone: !!c.gone, anchor: { element: c.anchor.element, seq: c.anchor.seq },
      replies: (c.replies || []).map((r) => ({ author: r.author, at: r.at })) }));
  }

  function fetchBoard(key, path, board) {
    const entry = cache.get(key) || { status: null, exists: false, ops: [], comments: [], at: 0, version: 0, inflight: null };
    cache.set(key, entry);
    if (entry.inflight) return entry.inflight;
    entry.inflight = (async () => {
      let next;
      try {
        const res = await fetch("api/board/embed?path=" + encodeURIComponent(path) + "&board=" + encodeURIComponent(board),
                                { cache: "no-store", credentials: "same-origin" });
        if (res.status === 404) next = { status: "nodoc", exists: false, ops: [], comments: [] };
        else if (!res.ok) throw new Error("board " + res.status);
        else {
          const body = await res.json();
          next = { status: "ok", exists: !!body.exists, ops: Array.isArray(body.ops) ? body.ops : [], comments: entry.comments };
          // the dots are a garnish: the board shows without them when its comments cannot be had
          if (next.exists) next.comments = await fetchComments(path, board).catch(() => entry.comments);
          else next.comments = [];
        }
      } catch (e) {
        // a board already shown stays on show through a failed check
        next = entry.status === "ok" ? { status: "ok", exists: entry.exists, ops: entry.ops, comments: entry.comments }
                                     : { status: "error", exists: false, ops: [], comments: [] };
      }
      entry.at = Date.now();
      if (next.status !== entry.status || next.exists !== entry.exists || JSON.stringify(next.ops) !== JSON.stringify(entry.ops)
          || JSON.stringify(next.comments) !== JSON.stringify(entry.comments)) {
        Object.assign(entry, next);
        entry.version++;
      }
      entry.inflight = null;
      for (const h of [...handles]) if (h.key === key) draw(h);
    })();
    return entry.inflight;
  }

  // --- the live stream, open only while an embed is on the page ---
  // board.js's one stream for the page, shared with the pane (a stream of our own would be one more of the few
  // connections a browser holds to a server over HTTP/1.1).
  const handles = new Set();
  let release = null, releaseComments = null, sweeper = null;
  const timers = new Map();

  function sweep() {
    for (const h of [...handles]) if (!h.fig.isConnected) { h.ro.disconnect(); handles.delete(h); }
    if (!handles.size && release) {
      release(); release = null;
      if (releaseComments) { releaseComments(); releaseComments = null; }
      clearInterval(sweeper); sweeper = null;
    }
  }
  function ensureStream() {
    const hub = window.vesselBoardStream;
    if (release || !hub || !handles.size) return;
    // a reconnect may have missed frames; the first connection has not
    release = hub.use({ message: onEvent, open: (first) => { if (!first) for (const h of handles) schedule(h); } });
    // the comments' stream is board.js's too, opened with the first embed and closed with the last
    const comments = window.vesselCommentStream;
    if (comments) releaseComments = comments.use({ message: onCommentEvent, open: (first) => { if (!first) for (const h of handles) schedule(h); } });
    sweeper = setInterval(sweep, 15000);
  }
  // only what is said about a board's elements concerns a picture of one
  function onCommentEvent(ev) {
    sweep();
    let e; try { e = JSON.parse(ev.data); } catch { return; }
    if (!/^board_/.test(e.type || "")) return;
    const path = e.path || (e.comment && e.comment.path);
    for (const h of handles) if (h.path === path) schedule(h);
  }
  function onEvent(ev) {
    sweep();
    let e; try { e = JSON.parse(ev.data); } catch { return; }
    for (const h of handles) if (h.path === e.path || h.path === e.old) schedule(h);
  }
  function schedule(h) {
    if (timers.has(h.key)) return;
    timers.set(h.key, setTimeout(() => { timers.delete(h.key); fetchBoard(h.key, h.path, h.ref.board); }, REFRESH_MS));
  }

  // --- one embed ---
  let waitingForDoc = new Set(), docHooked = false;

  // opts.doc: the document a fence with no path belongs to (a path, or a function asked when the embed first draws).
  // opts.shadow: draw inside a shadow root (the chat). Returns the element to put in the page.
  function figure(text, opts = {}) {
    const ref = parse(text);
    const fig = node("figure", { class: "board-embed", "data-state": "loading" });
    const view = node("div", { class: "board-embed-view" });
    const note = node("p", { class: "board-embed-note", hidden: "" });
    const cap = node("figcaption", { class: "board-embed-cap" });
    const title = node("span", { class: "board-embed-title" });
    cap.append(title);
    fig.append(view, note, cap);
    const h = { fig, view, note, title, cap, ref, opts, path: null, key: "", root: view, svg: null, painted: null, started: false, full: null };
    h.ro = new ResizeObserver(() => start(h));
    h.ro.observe(fig);
    view.addEventListener("click", (e) => open(h, (e.composedPath()[0] || e.target)));
    view.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === view) { e.preventDefault(); open(h, null); }
    });
    if (ref.error) { say(h, ref.error + "."); h.started = true; return fig; }
    // a view that is built again (the reading view is, whenever it renders) holds the room its picture had, so
    // the page does not jump while the new one waits for its first frame
    const where = ref.path || (typeof opts.doc === "function" ? opts.doc() : opts.doc);
    const known = where && cache.get(keyOf(where.trim(), ref.board));
    if (known && known.height) view.style.minHeight = known.height + "px";
    if (opts.shadow && shadowsOk()) h.root = view.attachShadow({ mode: "open" });
    return fig;
  }

  function say(h, message) {
    h.fig.dataset.state = "note";
    h.view.hidden = true;
    h.view.style.minHeight = "";
    h.note.hidden = false;
    h.note.textContent = message;
    h.view.removeAttribute("role"); h.view.removeAttribute("tabindex"); h.view.removeAttribute("aria-label");
    h.view.title = "";
    if (h.full) { h.full.remove(); h.full = null; }
  }

  // The first time the embed is on the page and has room, and not before: a reply that is not shown yet,
  // or a document that is not in view, asks for nothing.
  async function start(h) {
    if (!h.fig.isConnected) return;
    if (!h.started) {
      const path = h.ref.path || (typeof h.opts.doc === "function" ? h.opts.doc() : h.opts.doc) || null;
      if (!path) { say(h, "Open a document to see its board."); waitForDoc(h); return; }
      h.started = true;
      h.path = path.trim();
      h.key = keyOf(h.path, h.ref.board);
      h.title.textContent = "board “" + h.ref.board + "”" + (h.ref.path ? " · " + h.ref.path : "");
      handles.add(h);
      sweep();
      ensureStream();
      const known = cache.get(h.key);
      if (known && known.status) draw(h);
      else { say(h, "Loading the board…"); h.fig.dataset.state = "loading"; }
      if (!known || Date.now() - known.at > STALE_MS) fetchBoard(h.key, h.path, h.ref.board);
      return;
    }
    draw(h);
  }

  function waitForDoc(h) {
    waitingForDoc.add(h);
    if (docHooked || !window.vesselWriter || typeof window.vesselWriter.onDocOpened !== "function") return;
    docHooked = true;
    window.vesselWriter.onDocOpened(() => {
      const waiting = [...waitingForDoc];
      waitingForDoc.clear();
      for (const h of waiting) start(h);
    });
  }

  function draw(h) {
    const entry = cache.get(h.key);
    if (!entry || !entry.status || !h.fig.isConnected) return;
    const path = h.path, name = h.ref.board;
    if (entry.status === "nodoc") return say(h, `There is no document “${clip(path)}”.`);
    if (entry.status === "error") return say(h, "The board could not be loaded.");
    if (!entry.exists) return say(h, `No board named “${name}” yet.`);
    if (!entry.ops.length) return say(h, `Nothing is drawn on “${name}” yet.`);
    h.view.hidden = false;
    h.note.hidden = true;
    const width = h.view.clientWidth;
    if (width <= 0) return;                     // not laid out yet: the observer calls again when it is
    // a scrollbar coming or going nudges the width by a few pixels: that is not a reason to draw again
    if (h.painted && h.painted.version === entry.version && Math.abs(h.painted.width - width) < 4 && h.fig.dataset.state === "ready") return;
    paint(h, entry, width);
  }

  async function paint(h, entry, width) {
    const R = window.vesselBoardRender;
    if (!R) return say(h, "Boards are not available on this page.");
    if (h.root !== h.view) {
      try { h.root.adoptedStyleSheets = [await boardSheet()]; } catch { return say(h, "The board could not be drawn."); }
      if (!h.fig.isConnected) return;
    }
    try {
      const drawn = R.renderInto(h.root, entry.ops, width, { comments: entry.comments });
      h.svg = drawn.svg;
      entry.height = drawn.height;
    } catch (e) { console.warn("board embed:", e); return say(h, "The board could not be drawn."); }
    h.view.style.minHeight = "";
    h.painted = { version: entry.version, width };
    h.fig.dataset.state = "ready";
    h.view.setAttribute("role", "button");
    h.view.setAttribute("tabindex", "0");
    h.view.setAttribute("aria-label", `Board ${h.ref.board}${h.ref.path ? " of " + h.ref.path : ""}. Open it on the board`);
    h.view.title = "Open on the board";
    fullScreenButton(h);
  }

  function fullScreenButton(h) {
    const D = window.vesselDiagrams;
    if (h.full || !D || typeof D.openViewer !== "function") return;
    h.full = node("button", { type: "button", class: "board-embed-full" }, "Full screen");
    h.full.onclick = async () => {
      if (!h.svg || !h.svg.isConnected) return;
      try { D.openViewer({ svg: h.svg, sheet: await boardSheet() }, h.full); } catch (e) { console.warn("board embed:", e); }
    };
    h.cap.append(h.full);
  }

  function open(h, target) {
    if (h.fig.dataset.state !== "ready" || !window.vesselBoard || typeof window.vesselBoard.show !== "function") return;
    const hit = target && target.closest ? target.closest("[data-element]") : null;
    window.vesselBoard.show(h.path, h.ref.board, hit ? hit.dataset.element : null)
      .catch((e) => console.warn("board embed: could not open the board", e));
  }

  window.vesselBoardEmbed = { parse, figure, available: () => !!window.vesselBoardRender };
})();
