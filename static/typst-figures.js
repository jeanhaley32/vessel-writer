// ```typst and ```blueprint fences, for the reading view (app.js, a module) and the chat pane (panel.js, a
// plain script). A fence is drawn on the server (POST api/typst/render, see backend/extensions/typst_figures.py;
// POST api/blueprint/render, see backend/extensions/blueprint.py), which compiles it in a sandbox and sends
// back a cleaned SVG. The page cleans it once more with diagrams.js's
// SVG cleaner and shows it in a shadow root, the way a mermaid drawing is shown. A plain script that
// reads window.vesselDiagrams, so it loads after diagrams.js and before app.js and panel.js.
//
//   vesselTypst.renderIn(root, { viewer })  replaces each pre > code.language-typst (or language-blueprint)
//     under root with a figure and starts drawing it; returns how many it found. viewer: a click opens the
//     full-screen view. parts: a typst figure is asked for with its boxes and arrows marked, for an editor over it. A blueprint also gets a bar that downloads it as DXF, level JSON or the ASCII map,
//     and when it has actors, the moving layer and its controls from blueprint-motion.js, loaded then.
//   vesselTypst.forget(stale)  what was drawn from a source that stale(source) picks is asked for again the next time:
//     for a change outside the source, such as to a kit it names.
//
// A figure is drawn when it comes near the visible part of the page, one at a time. What was drawn is
// remembered by source and theme, so the reading view, which rebuilds its HTML on every refresh, puts a
// known figure back at once. A new theme redraws every figure on the page.
(() => {
  const D = () => window.vesselDiagrams;
  const ready = () => !!(D() && D().cleanSvg && window.CSSStyleSheet && "adoptedStyleSheets" in Document.prototype);
  const themeName = () => document.documentElement.getAttribute("data-theme")
    || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

  // what each fence language is drawn by
  const KINDS = {
    typst: { url: "api/typst/render", noun: "Figure" },
    blueprint: { url: "api/blueprint/render", noun: "Blueprint",
      exports: [["dxf", "DXF", "CAD drawing, metres, one layer per kind of thing"], ["json", "Level JSON", "the tiles, rooms, doors, marks and routes as data"],
        ["map", "ASCII map", "the map rows, as the game reads them"]] },
  };
  const SELECTOR = Object.keys(KINDS).map((k) => `pre > code.language-${k}`).join(", ");

  const CSS = `.typst-figure { margin: 0 0 1.2rem; }
    .typst-figure-view { display: block; text-align: center; }
    .typst-figure[data-state="pending"] .typst-figure-view { min-height: 4rem; display: flex; align-items: center; justify-content: center; }
    .typst-figure[data-state="pending"] .typst-figure-view::before { content: "Drawing the figure\\2026"; opacity: .6; font-size: .88em; }
    .typst-figure-view[role="button"] { cursor: zoom-in; }
    .typst-figure-view:focus-visible { outline: 2px solid var(--chat-accent, var(--accent, currentColor)); outline-offset: 2px; }
    .typst-error { margin: 0 0 1.2rem; padding: .5em .75em; border: 1px solid var(--bad, #a8321f); border-radius: 4px; font-size: .88em; }
    .typst-error-head { margin: 0 0 .35em; font-weight: 600; color: var(--bad, #a8321f); }
    .typst-error pre.typst-error-msg { margin: 0; padding: 0; border: 0; background: none; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-family: ui-monospace, monospace; font-size: .92em; }
    .typst-error summary { cursor: pointer; margin-top: .45em; opacity: .75; }
    .typst-error details pre { margin: .35em 0 0; }
    .blueprint-exports { display: flex; flex-wrap: wrap; gap: .4em; align-items: center; justify-content: flex-end; margin-top: .35em; font-size: .8em; }
    .blueprint-exports span { opacity: .7; }
    .blueprint-exports button { font: inherit; padding: .15em .6em; border: 1px solid var(--line, currentColor); border-radius: 3px; background: none; color: inherit; cursor: pointer; }
    .blueprint-exports button:focus-visible { outline: 2px solid var(--chat-accent, var(--accent, currentColor)); outline-offset: 1px; }`;
  function addStyle() {
    if (document.getElementById("typst-figures-css")) return;
    const style = document.createElement("style");
    style.id = "typst-figures-css";
    style.textContent = CSS;
    document.head.append(style);
  }

  // --- asking the server ---
  // Answers that will not change (a drawing, or a source that does not compile) are kept; a busy or
  // stopped renderer, or a network failure, is asked again next time.
  const done = new Map();       // kind + theme + source -> { svg } | { error }
  const asking = new Map();     // kind + theme + source -> Promise of the same
  const keyOf = (kind, source, theme, parts) => kind + (parts ? "+parts" : "") + "\0" + theme + "\0" + source;

  function ask(kind, source, theme, parts) {
    const key = keyOf(kind, source, theme, parts);
    if (done.has(key)) return Promise.resolve(done.get(key));
    if (asking.has(key)) return asking.get(key);
    const p = (async () => {
      let result, keep = false;
      try {
        const res = await fetch(KINDS[kind].url, { method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(parts ? { source, theme, parts } : { source, theme }) });
        const body = await res.json().catch(() => ({}));
        if (res.ok && typeof body.svg === "string") { result = { svg: body.svg, motion: body.motion || null }; keep = true; }
        else {
          result = { error: String(body.detail || `the figure could not be drawn (${res.status})`) };
          keep = res.status === 422 || res.status === 413;
        }
      } catch (e) {
        result = { error: "the figure could not be drawn: the server did not answer" };
      }
      if (asking.get(key) === p) {      // not forgotten while it was asked for
        if (keep) { done.set(key, result); if (done.size > 200) done.delete(done.keys().next().value); }
        asking.delete(key);
      }
      return result;
    })();
    asking.set(key, p);
    return p;
  }

  // --- a figure on the page ---
  const sources = new WeakMap();    // figure -> its source
  const kinds = new WeakMap();      // figure -> "typst" | "blueprint"
  const marked = new WeakSet();     // figures drawn with their parts marked
  const drawnOf = new WeakMap();    // figure -> { svg, sheet } for the viewer
  const moving = new WeakMap();     // figure -> undoes its moving layer (blueprint-motion.js)
  const queue = [];
  let watcher = null, busy = false, themed = false;

  function el(tag, attrs, text) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  function figure(kind, source, viewer) {
    const fig = el("div", { class: kind === "typst" ? "typst-figure" : `typst-figure ${kind}-figure`, "data-state": "pending" });
    sources.set(fig, source);
    kinds.set(fig, kind);
    const view = el("div", { class: "typst-figure-view" });
    if (viewer) {
      const open = () => { const drawn = drawnOf.get(fig); if (drawn) D().openViewer(drawn, view); };
      view.addEventListener("click", open);
      view.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && drawnOf.has(fig)) { e.preventDefault(); open(); } });
    }
    fig.append(view);
    fig._viewer = !!viewer;
    return fig;
  }

  // Typst's message, a few lines of it, and the source folded under it
  function fail(fig, message) {
    const kind = kinds.get(fig), head = `${KINDS[kind].noun} not drawn`;
    if (moving.has(fig)) { moving.get(fig)(); moving.delete(fig); }
    const box = el("div", { class: "typst-error", role: "group", "aria-label": head });
    box.append(el("p", { class: "typst-error-head" }, head));
    box.append(el("pre", { class: "typst-error-msg" }, String(message).split("\n").slice(0, 8).join("\n").slice(0, 900)));
    const more = el("details");
    more.append(el("summary", {}, "Source"));
    const pre = el("pre"), code = el("code", { class: "language-" + kind }, sources.get(fig));
    pre.append(code);
    more.append(pre);
    box.append(more);
    fig.dataset.state = "failed";
    fig.dataset.theme = themeName();
    fig.replaceChildren(box);
  }

  function show(fig, result, theme) {
    if (result.error) { fail(fig, result.error); return; }
    let drawn;
    try { drawn = D().cleanSvg(result.svg); } catch (e) { fail(fig, "the drawing was not an SVG"); return; }
    let view = fig.querySelector(".typst-figure-view");
    if (!view) { view = el("div", { class: "typst-figure-view" }); fig.replaceChildren(view); }
    if (moving.has(fig)) { moving.get(fig)(); moving.delete(fig); }
    D().mount(view, drawn);
    drawnOf.set(fig, drawn);
    fig.dataset.state = "done";
    fig.dataset.theme = theme;
    const kind = kinds.get(fig);
    if (KINDS[kind].exports && !fig.querySelector(".blueprint-exports")) fig.append(exportBar(fig));
    if (result.motion) {
      const svg = drawn.svg;
      loadMotion().then((M) => {      // still the drawing it was asked for: a newer theme may have replaced it
        if (M && fig.isConnected && drawnOf.get(fig) && drawnOf.get(fig).svg === svg && !moving.has(fig)) moving.set(fig, M.attach(fig, view, result.motion));
      });
    }
    if (fig._viewer) {
      view.setAttribute("role", "button");
      view.setAttribute("tabindex", "0");
      view.setAttribute("aria-label", `${KINDS[kind].noun}. Open it full screen`);
      view.title = "Open full screen";
    }
  }

  // The moving layer's code is only fetched by a page that shows a blueprint with actors in it.
  let motionScript = null;
  function loadMotion() {
    if (window.vesselBlueprintMotion) return Promise.resolve(window.vesselBlueprintMotion);
    if (!motionScript) {
      motionScript = new Promise((ok) => {
        const s = el("script", { src: "static/blueprint-motion.js?v=bm2" });
        s.onload = () => ok(window.vesselBlueprintMotion || null);
        s.onerror = () => { motionScript = null; ok(null); };
        document.head.append(s);
      });
    }
    return motionScript;
  }

  // Download the same source as CAD or level data (POST api/blueprint/export). The file comes back as a blob
  // and is saved under the name the server gives it; nothing is opened in a new window.
  function exportBar(fig) {
    const bar = el("div", { class: "blueprint-exports", role: "group", "aria-label": "Download this blueprint" });
    bar.append(el("span", {}, "Download"));
    for (const [format, label, title] of KINDS.blueprint.exports) {
      const b = el("button", { type: "button", title, "data-format": format }, label);
      b.addEventListener("click", (e) => { e.stopPropagation(); download(sources.get(fig), format, b); });
      bar.append(b);
    }
    return bar;
  }
  async function download(source, format, button) {
    button.disabled = true;
    try {
      const res = await fetch("api/blueprint/export", { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, format }) });
      if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.detail || res.status); }
      const name = (/filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "") || [])[1] || "blueprint." + format;
      const url = URL.createObjectURL(await res.blob());
      const a = el("a", { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      button.title = "Download failed: " + (e && e.message || e);
    } finally { button.disabled = false; }
  }

  function watch(fig) {
    if (!("IntersectionObserver" in window)) { enqueue(fig); return; }
    if (!watcher) {
      watcher = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { watcher.unobserve(e.target); enqueue(e.target); }
      }, { rootMargin: "600px 0px" });
    }
    watcher.observe(fig);
  }
  function enqueue(fig) {
    if (!queue.includes(fig)) queue.push(fig);
    drain();
  }
  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const fig = queue.shift();
        const theme = themeName();
        if (!fig.isConnected || (fig.dataset.state !== "pending" && fig.dataset.theme === theme)) continue;
        show(fig, await ask(kinds.get(fig), sources.get(fig), theme, marked.has(fig)), theme);
        if (theme !== themeName()) enqueue(fig);     // the theme changed while it was being drawn
        await new Promise((ok) => setTimeout(ok));   // let input and paint in between drawings
      }
    } finally { busy = false; }
  }

  function onThemeChange() {
    const redraw = () => { for (const fig of document.querySelectorAll(".typst-figure")) if (fig.dataset.theme !== themeName()) watch(fig); };
    new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  }

  function renderIn(root, opts) {
    if (!ready()) return 0;
    const codes = root.querySelectorAll(SELECTOR);
    if (!codes.length) return 0;
    addStyle();
    if (!themed) { themed = true; onThemeChange(); }
    const theme = themeName();
    for (const code of codes) {
      const source = code.textContent.replace(/\n$/, "");
      const kind = /\blanguage-blueprint\b/.test(code.className) ? "blueprint" : "typst";
      const fig = figure(kind, source, opts && opts.viewer), parts = !!(opts && opts.parts) && kind === "typst";
      if (parts) marked.add(fig);
      code.parentElement.replaceWith(fig);
      const known = done.get(keyOf(kind, source, theme, parts));
      if (known) show(fig, known, theme);    // seen before: no flash of the placeholder
      else watch(fig);
    }
    return codes.length;
  }

  function forget(stale) {
    for (const known of [done, asking]) for (const key of [...known.keys()]) if (stale(key.slice(key.indexOf("\0", key.indexOf("\0") + 1) + 1))) known.delete(key);
  }

  window.vesselTypst = { renderIn, forget };
})();
