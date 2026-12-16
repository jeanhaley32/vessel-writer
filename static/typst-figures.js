// ```typst fences, for the reading view (app.js, a module) and the chat pane (panel.js, a plain script).
// A fence is drawn on the server (POST api/typst/render, see backend/extensions/typst_figures.py), which
// compiles it in a sandbox and sends back a cleaned SVG. The page cleans it once more with diagrams.js's
// SVG cleaner and shows it in a shadow root, the way a mermaid drawing is shown. A plain script that
// reads window.vesselDiagrams, so it loads after diagrams.js and before app.js and panel.js.
//
//   vesselTypst.renderIn(root, { viewer })  replaces each pre > code.language-typst under root with a
//     figure and starts drawing it; returns how many it found. viewer: a click opens the full-screen view.
//
// A figure is drawn when it comes near the visible part of the page, one at a time. What was drawn is
// remembered by source and theme, so the reading view, which rebuilds its HTML on every refresh, puts a
// known figure back at once. A new theme redraws every figure on the page.
(() => {
  const D = () => window.vesselDiagrams;
  const ready = () => !!(D() && D().cleanSvg && window.CSSStyleSheet && "adoptedStyleSheets" in Document.prototype);
  const themeName = () => document.documentElement.getAttribute("data-theme")
    || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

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
    .typst-error details pre { margin: .35em 0 0; }`;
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
  const done = new Map();       // theme + source -> { svg } | { error }
  const asking = new Map();     // theme + source -> Promise of the same
  const keyOf = (source, theme) => theme + "\0" + source;

  function ask(source, theme) {
    const key = keyOf(source, theme);
    if (done.has(key)) return Promise.resolve(done.get(key));
    if (asking.has(key)) return asking.get(key);
    const p = (async () => {
      let result, keep = false;
      try {
        const res = await fetch("api/typst/render", { method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, theme }) });
        const body = await res.json().catch(() => ({}));
        if (res.ok && typeof body.svg === "string") { result = { svg: body.svg }; keep = true; }
        else {
          result = { error: String(body.detail || `the figure could not be drawn (${res.status})`) };
          keep = res.status === 422 || res.status === 413;
        }
      } catch (e) {
        result = { error: "the figure could not be drawn: the server did not answer" };
      }
      if (keep) { done.set(key, result); if (done.size > 200) done.delete(done.keys().next().value); }
      asking.delete(key);
      return result;
    })();
    asking.set(key, p);
    return p;
  }

  // --- a figure on the page ---
  const sources = new WeakMap();    // figure -> its typst source
  const drawnOf = new WeakMap();    // figure -> { svg, sheet } for the viewer
  const queue = [];
  let watcher = null, busy = false, themed = false;

  function el(tag, attrs, text) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  function figure(source, viewer) {
    const fig = el("div", { class: "typst-figure", "data-state": "pending" });
    sources.set(fig, source);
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
    const box = el("div", { class: "typst-error", role: "group", "aria-label": "Figure not drawn" });
    box.append(el("p", { class: "typst-error-head" }, "Figure not drawn"));
    box.append(el("pre", { class: "typst-error-msg" }, String(message).split("\n").slice(0, 8).join("\n").slice(0, 900)));
    const more = el("details");
    more.append(el("summary", {}, "Source"));
    const pre = el("pre"), code = el("code", { class: "language-typst" }, sources.get(fig));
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
    D().mount(view, drawn);
    drawnOf.set(fig, drawn);
    fig.dataset.state = "done";
    fig.dataset.theme = theme;
    if (fig._viewer) {
      view.setAttribute("role", "button");
      view.setAttribute("tabindex", "0");
      view.setAttribute("aria-label", "Figure. Open it full screen");
      view.title = "Open full screen";
    }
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
        show(fig, await ask(sources.get(fig), theme), theme);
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
    const codes = root.querySelectorAll("pre > code.language-typst");
    if (!codes.length) return 0;
    addStyle();
    if (!themed) { themed = true; onThemeChange(); }
    const theme = themeName();
    for (const code of codes) {
      const source = code.textContent.replace(/\n$/, "");
      const fig = figure(source, opts && opts.viewer);
      code.parentElement.replaceWith(fig);
      const known = done.get(keyOf(source, theme));
      if (known) show(fig, known, theme);    // seen before: no flash of the placeholder
      else watch(fig);
    }
    return codes.length;
  }

  window.vesselTypst = { renderIn };
})();
