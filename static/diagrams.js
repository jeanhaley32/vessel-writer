// Mermaid diagrams, for the reading view (app.js, a module) and the chat pane (panel.js, a plain
// script). Both read window.vesselDiagrams, so this is a plain script too, loaded before either. The
// vendored mermaid (2.5 MB) is not in the page: loadMermaid() brings it down when a diagram is about to
// be drawn, so a page without diagrams never fetches it. The reading view takes the shared setup
// (configure) and draws with the page's mermaid once loadMermaid() has resolved. The chat draws each
// diagram in a sandboxed frame (render), cleans what comes back, and shows it in a shadow root (mount),
// with a full-screen viewer (openViewer).
(() => {
  // --- one mermaid setup for every caller ---
  // Strict security, and the theme nearest the writer's.
  const DARK_THEMES = ["dark", "night", "rose", "green", "amber", "wordperfect", "turbo"];
  function theme() {
    const dt = document.documentElement.getAttribute("data-theme");
    return DARK_THEMES.includes(dt) ? "dark"
      : (dt === "sepia") ? "neutral"
      : (dt ? "default" : (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default"));
  }
  const settings = (name) => ({ startOnLoad: false, securityLevel: "strict", theme: name });
  // the page's mermaid, for the reading view
  function configure() {
    const name = theme();
    window.mermaid.initialize(settings(name));
    return name;
  }
  // Where mermaid comes from: a page that still ships it in a <script> tag, or the vendored file, by a URL
  // relative to the page like the page's own scripts.
  const MERMAID_PATH = "static/vendor/mermaid/mermaid.min.js";
  const mermaidScript = () => document.querySelector("script[src*='vendor/mermaid/mermaid.min.js']");
  const mermaidUrl = () => (mermaidScript() ? mermaidScript().src : new URL(MERMAID_PATH, document.baseURI).href);

  // The page's mermaid, loaded the first time it is asked for and once only. Whoever draws with window.mermaid
  // awaits this first. A failed load can be asked for again.
  let loading = null;
  function loadMermaid() {
    if (window.mermaid) return Promise.resolve(window.mermaid);
    if (!loading) {
      loading = new Promise((ok, fail) => {
        const s = document.createElement("script");
        s.src = mermaidUrl();
        s.onload = () => ok(window.mermaid);
        s.onerror = () => { s.remove(); loading = null; fail(new Error("mermaid could not be loaded")); };
        document.head.append(s);
      });
    }
    return loading;
  }

  // The chat needs shadow roots that take constructed stylesheets. Its frame fetches the library itself (below),
  // so the page's own copy is not needed and not loaded for it.
  const available = () => !!(window.CSSStyleSheet && "adoptedStyleSheets" in Document.prototype);

  // fn() runs when the theme mermaid would use changes, whether by the writer's setting or the system's
  function onTheme(fn) {
    let last = theme();
    const check = () => { const now = theme(); if (now !== last) { last = now; fn(now); } };
    new MutationObserver(check).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", check);
  }

  // --- the drawing frame ---
  // Mermaid lays a diagram out in a live document: it puts the labels' HTML (after its own strict
  // cleaning) into the page to measure them, and its theme CSS into a <style>. For a diagram from a
  // chat reply that page is not the writer's. It is a sandboxed frame with an opaque origin, so nothing
  // in it can reach the writer's DOM, storage or cookies, and its Content-Security-Policy lets it run
  // only its own bootstrap (by nonce) and mermaid (from a blob), and fetch nothing at all: no images, no
  // fonts, no CSS from elsewhere, no requests. Its mermaid also refuses a diagram's own settings for
  // its HTML cleaning. The frame hands back SVG as text, which is cleaned again below before any of it
  // reaches the pane. The frame gets mermaid's code from the page, which fetches it like any other
  // static file, so a login cookie that a sandboxed frame would not send is not needed there.
  function frameMain() {
    let lib = null;
    addEventListener("message", async (e) => {
      if (e.source !== parent || !e.data) return;
      const m = e.data;
      if (m.kind === "lib") {
        lib = new Promise((ok, fail) => {
          const s = document.createElement("script");
          s.src = URL.createObjectURL(new Blob([m.code], { type: "text/javascript" }));
          s.onload = ok; s.onerror = () => fail(new Error("mermaid did not load"));
          document.head.append(s);
        });
        return;
      }
      if (m.kind !== "draw") return;
      let reply;
      try {
        await lib;
        window.mermaid.initialize(m.settings);
        await window.mermaid.parse(m.source);
        const { svg, diagramType } = await window.mermaid.render(m.id, m.source);
        reply = { kind: "drawn", id: m.id, svg, type: diagramType };
      } catch (err) {
        reply = { kind: "drawn", id: m.id, error: String((err && err.message) || err) };
      }
      for (const left of [m.id, "d" + m.id, "i" + m.id]) document.getElementById(left)?.remove();
      parent.postMessage(reply, "*");
    });
    parent.postMessage({ kind: "ready" }, "*");
  }

  let frame = null;
  const DRAW_TIMEOUT_MS = 20000;
  function drawingFrame() {
    if (frame) return frame;
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const el = document.createElement("iframe");
    el.setAttribute("sandbox", "allow-scripts");
    el.setAttribute("aria-hidden", "true");
    el.tabIndex = -1;
    el.title = "Diagram drawing";
    el.className = "diagram-frame";
    // laid out (mermaid measures text) but off screen and out of reach
    el.style.cssText = "position:fixed;left:-12000px;top:0;width:1200px;height:900px;border:0;visibility:hidden;pointer-events:none";
    const csp = `default-src 'none'; script-src 'nonce-${nonce}' blob:; style-src 'unsafe-inline'; img-src data:; font-src data:`;
    el.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
      `</head><body><script nonce="${nonce}">(${frameMain})()</script></body></html>`;
    const f = { el, waiting: new Map() };
    f.ready = new Promise((ok, fail) => { f.started = ok; f.failed = fail; });
    f.listener = (e) => {
      if (e.source !== el.contentWindow || !e.data) return;
      if (e.data.kind === "ready") {
        fetch(mermaidUrl(), { credentials: "same-origin" })
          .then((r) => { if (!r.ok) throw new Error("mermaid could not be fetched (" + r.status + ")"); return r.text(); })
          .then((code) => { el.contentWindow.postMessage({ kind: "lib", code }, "*"); f.started(); })
          .catch((err) => { f.failed(err); dropFrame(f); });
      } else if (e.data.kind === "drawn") {
        const done = f.waiting.get(e.data.id);
        if (done) { f.waiting.delete(e.data.id); done(e.data); }
      }
    };
    window.addEventListener("message", f.listener);
    document.body.append(el);
    frame = f;
    return f;
  }
  // a frame that failed or hung is dropped, and the next drawing starts a new one
  function dropFrame(f) {
    window.removeEventListener("message", f.listener);
    f.el.remove();
    for (const done of f.waiting.values()) done({ error: "the drawing frame stopped" });
    f.waiting.clear();
    if (frame === f) frame = null;
  }
  async function drawInFrame(id, source, name) {
    const f = drawingFrame();
    await f.ready;
    return new Promise((done) => {
      const timer = setTimeout(() => { if (f.waiting.has(id)) { f.waiting.delete(id); done({ error: "it took too long to draw" }); dropFrame(f); } }, DRAW_TIMEOUT_MS);
      f.waiting.set(id, (r) => { clearTimeout(timer); done(r); });
      f.el.contentWindow.postMessage({ kind: "draw", id, source,
        settings: { ...settings(name), suppressErrorRendering: true,
          secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering", "maxEdges", "dompurifyConfig"] } }, "*");
    });
  }

  // --- what may stay of the SVG mermaid made ---
  // A diagram's source is untrusted text, and mermaid's output is held to an allowlist of what mermaid
  // itself writes, separate from the chat's markdown allowlist, which allows no SVG at all. Elements
  // not on it go, attributes not on it go, and anything that could run, navigate or fetch goes: no
  // script, no animation, no links, no event handlers, no url() but a reference inside the same
  // diagram, and pictures only from data: (C4's person icon). The HTML mermaid puts in a foreignObject
  // for a label is held to a handful of text elements with class and style. Mermaid's <style> is not
  // kept as an element: its rules are parsed, only those scoped to the diagram's own id are kept, and
  // they reach the page as a constructed stylesheet on the diagram's shadow root.
  const SVG_NS = "http://www.w3.org/2000/svg", HTML_NS = "http://www.w3.org/1999/xhtml";
  const SVG_TAGS = new Set(("svg g defs marker symbol use switch title desc path circle rect ellipse line polyline polygon text tspan " +
    "foreignObject image linearGradient radialGradient stop clipPath mask pattern filter feGaussianBlur feOffset feFlood " +
    "feComposite feMerge feMergeNode feBlend feColorMatrix feDropShadow feMorphology").split(" "));
  const SVG_ATTRS = new Set(("id class style role viewBox width height x y x1 x2 y1 y2 dx dy cx cy r rx ry fx fy d points " +
    "transform transform-origin fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset " +
    "stroke-linecap stroke-linejoin stroke-miterlimit opacity clip-rule clip-path mask marker-start marker-mid marker-end orient " +
    "markerWidth markerHeight markerUnits refX refY preserveAspectRatio overflow font-family font-size font-weight font-style " +
    "text-anchor dominant-baseline alignment-baseline baseline-shift letter-spacing textLength lengthAdjust xml:space visibility " +
    "display offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits " +
    "patternTransform clipPathUnits maskUnits maskContentUnits filterUnits primitiveUnits in in2 result stdDeviation " +
    "flood-color flood-opacity operator k1 k2 k3 k4 mode values type radius vector-effect shape-rendering text-rendering " +
    "pathLength name href xlink:href").split(" "));
  const HTML_TAGS = new Set(["DIV", "SPAN", "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "DEL", "SUB", "SUP", "CODE", "SMALL", "MARK"]);
  const HTML_ATTRS = new Set(["class", "style"]);
  // gone with their content; any other element not allowed is unwrapped and its text kept
  const DROP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "FRAME", "OBJECT", "EMBED", "IMG", "PICTURE",
    "VIDEO", "AUDIO", "SOURCE", "TRACK", "CANVAS", "LINK", "META", "BASE", "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA",
    "OPTION", "XMP", "PLAINTEXT", "MATH", "SVG", "TITLE"]);
  const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]*$/i;

  // CSS that can only paint: no imports, no expressions or scripts, and no url() to anything but a
  // reference inside the diagram.
  const CSS_BAD = /@import|expression\s*\(|javascript:|-moz-binding|behavior\s*:|(?:image-set|cross-fade|element|src)\s*\(/i;
  function cssSafe(text) {
    if (CSS_BAD.test(text)) return false;
    for (const m of text.matchAll(/url\s*\(\s*(['"]?)\s*([^'")\s]*)/gi)) if (!m[2].startsWith("#")) return false;
    return true;
  }
  function valueSafe(name, value) {
    if (/javascript:|vbscript:|data:/i.test(value) && name !== "href" && name !== "xlink:href") return false;
    if (name === "style") return !/\\/.test(value) && cssSafe(value);
    return cssSafe(value);
  }

  function cleanNode(node, inHtml) {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); continue; }
      const html = child.namespaceURI === HTML_NS;
      if (html !== inHtml) { child.remove(); continue; }   // HTML only inside a foreignObject, SVG only outside one
      if (html) {
        const tag = child.tagName.toUpperCase();
        if (DROP_TAGS.has(tag)) { child.remove(); continue; }
        cleanNode(child, true);
        if (!HTML_TAGS.has(tag)) { child.replaceWith(...child.childNodes); continue; }
        keepAttrs(child, (n) => HTML_ATTRS.has(n));
        continue;
      }
      if (child.namespaceURI !== SVG_NS) { child.remove(); continue; }
      const tag = child.localName;
      if (tag === "a") { cleanNode(child, false); child.replaceWith(...child.childNodes); continue; }   // links do not survive; their drawing does
      if (!SVG_TAGS.has(tag)) { child.remove(); continue; }
      cleanNode(child, tag === "foreignObject");
      keepAttrs(child, (n) => SVG_ATTRS.has(n) || /^(data|aria)-[\w.-]+$/.test(n));
      for (const name of ["href", "xlink:href"]) {
        const v = (child.getAttribute(name) || "").trim();
        if (!child.hasAttribute(name)) continue;
        const ok = (tag === "use" && /^#[\w.:-]+$/.test(v)) || (tag === "image" && DATA_IMAGE.test(v));
        if (!ok) child.removeAttribute(name);
      }
    }
  }
  function keepAttrs(n, allowed) {
    for (const a of [...n.attributes]) {
      if (!allowed(a.name) || /^on/i.test(a.name) || !valueSafe(a.name, a.value)) n.removeAttribute(a.name);
    }
  }

  // Only rules scoped to the diagram (every selector starting #<id>), and keyframes, both painting only.
  function scopedSheet(cssText, id) {
    const parsed = new CSSStyleSheet();
    try { parsed.replaceSync(cssText); } catch { /* unparseable: no styles */ }
    const kept = [];
    for (const rule of parsed.cssRules) {
      const scoped = rule instanceof CSSStyleRule && rule.selectorText.split(",").every((s) => s.trim().startsWith("#" + id));
      if ((scoped || rule instanceof CSSKeyframesRule) && cssSafe(rule.cssText)) kept.push(rule.cssText);
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(kept.join("\n"));
    return sheet;
  }

  // mermaid's SVG text in, a cleaned <svg> (adopted into this document, never serialised again) and its
  // stylesheet out. The text is parsed in an inert document, where nothing loads or runs.
  // Without an id (an SVG that did not come from mermaid, see cleanSvg) there is no scope to hold rules to,
  // so it keeps none: its <style> goes with the other elements not on the list.
  function clean(svgText, id) {
    const doc = new DOMParser().parseFromString(svgText, "text/html");
    const svg = doc.body.firstElementChild;
    if (!svg || svg.namespaceURI !== SVG_NS || svg.localName !== "svg" || (id && svg.id !== id)) throw new Error("the drawing was not an SVG");
    const css = id ? [...svg.querySelectorAll("style")].map((s) => s.textContent).join("\n") : "";
    cleanNode(svg, false);
    keepAttrs(svg, (n) => SVG_ATTRS.has(n) || /^(data|aria)-[\w.-]+$/.test(n));
    return { svg: document.adoptNode(svg), sheet: scopedSheet(css, id || "") };
  }
  // An SVG from the server's renderers (typst figures), cleaned the same way and ready for mount().
  const cleanSvg = (svgText) => clean(String(svgText), null);

  // A mermaid error as one short line: for a parse error, where; for anything else, its first sentence.
  function oneLine(message) {
    const lines = String(message || "").split("\n").map((s) => s.trim()).filter((s) => s && !/^[-^.\s]*$/.test(s));
    let text = lines[0] || "this diagram could not be drawn";
    const parse = /^Parse error on line (\d+)/i.exec(text);
    if (parse) {
      const excerpt = (lines[1] || "").replace(/^\.\.\./, "").trim();
      const near = excerpt.length > 24 ? "\u2026" + excerpt.slice(-24) : excerpt;
      const got = (/got '([^']*)'\s*$/.exec(lines[lines.length - 1]) || [])[1];
      const ended = got === "EOF" || got === "1" ? ": it ends too early" : got === "NEWLINE" || got === "NL" ? ": the line ends too early" : "";
      text = `Parse error on line ${parse[1]}` + (near ? ` near \u201c${near}\u201d` : "") + ended;
    } else if (/^No diagram type detected/i.test(text)) {
      text = "its first line names no diagram type mermaid knows";
    } else {
      text = text.replace(/^(.{40,}?\.)\s.*$/, "$1");
    }
    text = text.replace(/\s+/g, " ");
    return text.length > 120 ? text.slice(0, 119) + "\u2026" : text;
  }

  // Draws one diagram. Resolves to { svg, sheet, type, theme } or { error } and never throws. The source
  // is parsed first, so an invalid one is reported here rather than drawn as mermaid's error picture.
  const MAX_SOURCE = 50000;   // mermaid's own maxTextSize, past which it draws a notice instead
  let seq = 0;
  async function render(source) {
    if (!available()) return { error: "diagrams are not available on this page" };
    source = String(source);
    if (source.length > MAX_SOURCE) return { error: `too large to draw (${source.length} characters; the limit is ${MAX_SOURCE})` };
    const id = "vw-diagram-" + (++seq), name = theme();
    try {
      const drawn = await drawInFrame(id, source, name);
      if (drawn.error) return { error: oneLine(drawn.error) };
      return { ...clean(drawn.svg, id), type: drawn.type, theme: name };
    } catch (e) {
      return { error: oneLine(e && e.message) };
    }
  }

  // --- showing a drawing ---
  // In a shadow root: the diagram's ids, classes and rules cannot meet the page's, in either direction.
  // Inherited text settings are reset to the frame's defaults, which mermaid measured the labels with,
  // so a label set in a chat bubble wraps where mermaid expected.
  const BASE_CSS = `:host { display: block; }
    svg { display: block; margin: 0 auto; height: auto; max-width: 100%;
      white-space: normal; word-break: normal; overflow-wrap: normal; line-height: normal; letter-spacing: normal;
      word-spacing: normal; text-align: left; text-indent: 0; text-transform: none; font-style: normal; font-weight: normal; }`;
  let baseSheet = null;
  function mount(host, drawn, svg = drawn.svg) {
    if (!baseSheet) { baseSheet = new CSSStyleSheet(); baseSheet.replaceSync(BASE_CSS); }
    const root = host.shadowRoot || host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [baseSheet, drawn.sheet];
    root.replaceChildren(svg);
  }

  // --- the full-screen viewer ---
  // A dialog over the whole page with the diagram on a stage: wheel, pinch or the buttons zoom, a drag
  // pans, Reset fits it again, and Esc, the close button or a tap on the backdrop close it. Focus stays
  // in it while it is open and goes back to what opened it.
  let viewer = null;
  const ZOOM_STEP = 1.25;
  function openViewer(drawn, opener) {
    closeViewer();
    const overlay = make("div", { class: "diagram-viewer", role: "dialog", "aria-modal": "true", "aria-label": "Diagram, full screen", tabindex: "-1" });
    const stage = make("div", { class: "diagram-viewer-stage" });
    const canvas = make("div", { class: "diagram-viewer-canvas" });
    const bar = make("div", { class: "diagram-viewer-bar", role: "toolbar", "aria-label": "Diagram view" });
    const button = (cls, label, text) => { const b = make("button", { type: "button", class: cls, title: label, "aria-label": label }); b.textContent = text; bar.append(b); return b; };
    const out = button("diagram-viewer-out", "Zoom out", "−");
    const level = make("span", { class: "diagram-viewer-level", "aria-live": "polite" });
    bar.append(level);
    const zin = button("diagram-viewer-in", "Zoom in", "+");
    const reset = button("diagram-viewer-reset", "Reset view", "Reset");
    const close = button("diagram-viewer-close", "Close", "×");
    stage.append(canvas);
    overlay.append(stage, bar);

    const svg = drawn.svg.cloneNode(true);
    const box = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    const w = box.length === 4 && box[2] > 0 ? box[2] : 800, h = box.length === 4 && box[3] > 0 ? box[3] : 600;
    svg.setAttribute("width", w); svg.setAttribute("height", h);
    svg.style.maxWidth = "none";
    mount(canvas, drawn, svg);
    document.body.append(overlay);

    const v = { overlay, stage, canvas, level, opener, scale: 1, x: 0, y: 0, min: 0.1, max: 8 };
    const apply = () => {
      canvas.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
      level.textContent = Math.round(v.scale * 100) + "%";
      out.disabled = v.scale <= v.min + 1e-6; zin.disabled = v.scale >= v.max - 1e-6;
    };
    const fit = () => {
      v.fitted = true;
      const r = stage.getBoundingClientRect();
      const s = Math.min((r.width - 32) / w, (r.height - 32) / h, 3);
      v.scale = s > 0 ? s : 1;
      v.min = Math.min(v.scale, 1) / 4; v.max = Math.max(v.scale, 1) * 8;
      v.x = (r.width - w * v.scale) / 2; v.y = (r.height - h * v.scale) / 2;
      apply();
    };
    // zoom by a factor, keeping the point (px, py) of the stage still
    const zoomAt = (factor, px, py) => {
      const s = Math.min(v.max, Math.max(v.min, v.scale * factor));
      v.x = px - (px - v.x) * (s / v.scale); v.y = py - (py - v.y) * (s / v.scale);
      v.scale = s; v.fitted = false; apply();
    };
    const center = () => { const r = stage.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
    const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    out.onclick = () => zoomAt(1 / ZOOM_STEP, ...center());
    zin.onclick = () => zoomAt(ZOOM_STEP, ...center());
    reset.onclick = fit;
    close.onclick = closeViewer;

    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      zoomAt(Math.exp(-dy * 0.0015), ...local(e));
    }, { passive: false });

    // one pointer pans, two pinch; a press and release on the backdrop without moving closes
    const pointers = new Map();
    let pan = null, pinch = null, moved = false, onBackdrop = false;
    const pinchState = () => {
      const [a, b] = [...pointers.values()];
      return { dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    };
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      try { stage.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer: no capture, still pans */ }
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) { pan = { at: local(e), x: v.x, y: v.y }; moved = false; onBackdrop = e.target === stage; }
      else if (pointers.size === 2) { pan = null; moved = true; pinch = { ...pinchState(), scale: v.scale, x: v.x, y: v.y }; }
      e.preventDefault();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, local(e));
      if (pinch && pointers.size >= 2) {
        const now = pinchState();
        const s = Math.min(v.max, Math.max(v.min, pinch.scale * now.dist / pinch.dist));
        // the drawing's point under the first midpoint follows the fingers
        const cx = (pinch.mid[0] - pinch.x) / pinch.scale, cy = (pinch.mid[1] - pinch.y) / pinch.scale;
        v.scale = s; v.x = now.mid[0] - cx * s; v.y = now.mid[1] - cy * s; v.fitted = false; apply();
      } else if (pan) {
        const [px, py] = local(e);
        if (Math.abs(px - pan.at[0]) + Math.abs(py - pan.at[1]) > 4) moved = true;
        v.x = pan.x + px - pan.at[0]; v.y = pan.y + py - pan.at[1]; v.fitted = false; apply();
      }
    });
    const release = (e) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) { const [at] = pointers.values(); pan = { at, x: v.x, y: v.y }; }
      if (pointers.size === 0) {
        pan = null;
        if (e.type === "pointerup" && !moved && onBackdrop) closeViewer();
      }
    };
    stage.addEventListener("pointerup", release);
    stage.addEventListener("pointercancel", release);

    // keys, ahead of every other listener on the page while the viewer is open
    const onKey = (e) => {
      if (!overlay.isConnected) return;
      const k = e.key;
      let handled = true;
      if (k === "Escape") closeViewer();
      else if (k === "+" || k === "=") zoomAt(ZOOM_STEP, ...center());
      else if (k === "-" || k === "_") zoomAt(1 / ZOOM_STEP, ...center());
      else if (k === "0") fit();
      else if (k.startsWith("Arrow")) {
        const d = e.shiftKey ? 160 : 40;
        if (k === "ArrowLeft") v.x += d; else if (k === "ArrowRight") v.x -= d; else if (k === "ArrowUp") v.y += d; else v.y -= d;
        v.fitted = false; apply();
      } else if (k === "Tab") {
        const stops = [...bar.querySelectorAll("button:not(:disabled)")];
        const i = stops.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? stops.length - 1 : i - 1) : (i < 0 || i === stops.length - 1 ? 0 : i + 1);
        stops[next]?.focus();
      } else handled = false;   // Enter and Space on a focused button press it, as anywhere
      if (handled) e.preventDefault();
      e.stopImmediatePropagation();   // the dialog is modal: nothing behind it acts on a key
    };
    // a phone's toolbar showing or hiding is a resize too, so only a view still at its fit is fitted again
    const onResize = () => { if (v.fitted) fit(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    v.cleanup = () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("resize", onResize); };
    viewer = v;
    fit();
    close.focus();
    return overlay;
  }
  function closeViewer() {
    if (!viewer) return;
    const v = viewer;
    viewer = null;
    v.cleanup();
    v.overlay.remove();
    if (v.opener && v.opener.isConnected) v.opener.focus({ preventScroll: true });
  }

  function make(tag, attrs) { const n = document.createElement(tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; }

  window.vesselDiagrams = { theme, loadMermaid, configure, available, onTheme, render, cleanSvg, mount, openViewer, closeViewer };
})();
