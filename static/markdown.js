// Markdown that other writers (Rodin, scripts) author, rendered into the writer's own origin. The
// reading view (app.js, a module) and the chat pane (panel.js, a plain script) share this cleaner, so
// it is a plain script too: both read window.vesselMarkdown, and every page that loads either loads
// this first, right after marked. No build, no dependencies beyond the vendored marked.
(() => {
  // Cleaned before it is shown: no active elements, no event handlers, and links and images may only
  // point at http(s), mailto, or this site.
  const UNSAFE_ELEMENTS = "script,style,iframe,object,embed,link,meta,base,form,svg,math";
  const SAFE_URL = /^(https?:|mailto:|#|\/|\.{0,2}\/|api\/|static\/|[^:]*$)/i;

  // Strict is the chat's: a message is untrusted text in a small pane, so only what marked itself
  // writes for markdown survives, with only the attributes it writes. Any other element is unwrapped
  // (its text stays), so stray HTML in a reply reads as text rather than vanishing. No style, class,
  // id or name gets through: nothing can restyle the pane, pass for its controls, or clobber a global.
  const STRICT_TAGS = new Set(["P", "BR", "HR", "H1", "H2", "H3", "H4", "H5", "H6", "STRONG", "EM", "DEL", "S",
    "CODE", "PRE", "BLOCKQUOTE", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "A", "IMG", "INPUT",
    "KBD", "SUB", "SUP"]);
  const STRICT_ATTRS = { A: ["href", "title"], IMG: ["src", "alt", "title"], TH: ["align"], TD: ["align"], OL: ["start"],
    INPUT: ["type", "checked", "disabled"], CODE: ["class"] };

  function clean(html, strict) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll(UNSAFE_ELEMENTS).forEach((n) => n.remove());
    if (strict) {
      // deepest first, so an unwrapped element's children have already been seen
      for (const n of [...doc.body.querySelectorAll("*")].reverse()) {
        if (!STRICT_TAGS.has(n.tagName)) { n.replaceWith(...n.childNodes); continue; }
        const keep = STRICT_ATTRS[n.tagName] || [];
        for (const a of [...n.attributes]) if (!keep.includes(a.name)) n.removeAttribute(a.name);
        if (n.tagName === "INPUT") {   // marked's task-list box, read-only; nothing else may be a control
          if ((n.getAttribute("type") || "").toLowerCase() !== "checkbox") { n.remove(); continue; }
          n.setAttribute("disabled", "");
        }
        if (n.tagName === "CODE" && !/^language-[\w+-]+$/.test(n.getAttribute("class") || "")) n.removeAttribute("class");
      }
    }
    doc.querySelectorAll("*").forEach((n) => {
      for (const a of [...n.attributes]) {
        const isUrl = /^(href|src|xlink:href|action|formaction|srcset)$/i.test(a.name);
        if (/^on/i.test(a.name) || (isUrl && !SAFE_URL.test(a.value.trim()))) n.removeAttribute(a.name);
      }
    });
    return doc.body;
  }

  // The reading view's cleaner, as it always was: HTML in, HTML out.
  function sanitize(html, { strict = false } = {}) {
    return clean(html, strict).innerHTML;
  }

  // A ```board fence may name its board on the opening line (```board path/to/doc.md#flow), where marked
  // keeps only the first word as the block's class. The rest is moved into the block's text, so the fence
  // reaches the page as <code class="language-board"> holding what board-embed.js reads, whichever way it
  // was written. Installed on the page's marked and on the chat's own.
  const boardFence = {
    walkTokens(token) {
      if (token.type !== "code" || !/^board(\s|$)/.test(token.lang || "")) return;
      const named = token.lang.slice(5).trim();
      token.lang = "board";
      if (named) token.text = named;
    },
  };
  // marked writes four spaces for each tab a line begins with, in code too, where a tab is a tab. In a fence that is not
  // in a list they pass it as a character nobody writes, and are tabs again before anything is drawn.
  const TAB = "\uE009";
  const codeTabs = {
    hooks: {
      preprocess(text) {
        if (!text.includes("\t")) return text;
        let fence = "";
        return text.split("\n").map((line) => {
          const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
          if (!fence) { if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) fence = mark[1]; return line; }
          if (mark && mark[1].startsWith(fence) && !mark[2].trim()) { fence = ""; return line; }
          return line.replace(/^( *)(\t+)/, (_, spaces, tabs) => spaces + TAB.repeat(tabs.length));
        }).join("\n");
      },
    },
    walkTokens(token) { if (token.type === "code") token.text = token.text.replaceAll(TAB, "\t"); },
  };
  if (window.marked && typeof window.marked.use === "function") window.marked.use(boardFence, codeTabs);

  // Chat messages keep their single line breaks, as they read on every other channel.
  let chatMarked = null;
  const chatParser = () => {
    if (!chatMarked && window.marked && window.marked.Marked) chatMarked = new window.marked.Marked({ gfm: true, breaks: true }, boardFence, codeTabs);
    return chatMarked;
  };
  const available = () => !!chatParser();

  // A chat message as nodes, cleaned strictly. The nodes are moved out of the parsed document, never
  // serialised and parsed again, so what was checked is exactly what is shown. Links open in a new
  // tab. Only this writer's uploads stay pictures: any other image becomes a link to it, while it is still in the parsed
  // document, because the browser fetches an image as soon as it belongs to the page. Null when marked is not on the page.
  const UPLOAD = /^api\/upload\/[0-9a-f]{20}\.(?:png|jpg|gif|webp)$/;
  function render(md) {
    const parser = chatParser();
    if (!parser) return null;
    const body = clean(parser.parse(String(md)), true);
    for (const img of body.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "", label = img.getAttribute("alt") || "image";
      if (UPLOAD.test(src)) continue;
      if (!src || img.closest("a")) { img.replaceWith(label); continue; }
      const a = body.ownerDocument.createElement("a");
      a.setAttribute("href", src);
      a.textContent = label;
      img.replaceWith(a);
    }
    for (const a of body.querySelectorAll("a[href]")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    const frag = document.createDocumentFragment();
    frag.append(...[...body.childNodes].map((n) => document.adoptNode(n)));
    return frag;
  }

  // A message that ends by asking something and listing the answers: a paragraph with a line ending
  // in "?", then an ordered list of 2 to 8 one-line items, then nothing. It needs no syntax of its
  // own, so the same text reads naturally where no buttons are drawn. Returns { start, count } or null.
  const QUESTION_LINE = /\?[*_"'”’)]*\s*$/;
  function choicesIn(md) {
    const parser = chatParser();
    if (!parser) return null;
    let tokens;
    try { tokens = parser.lexer(String(md)); } catch { return null; }
    tokens = tokens.filter((t) => t.type !== "space");
    const list = tokens[tokens.length - 1], before = tokens[tokens.length - 2];
    if (!list || list.type !== "list" || !list.ordered) return null;
    if (list.items.length < 2 || list.items.length > 8) return null;
    if (!before || before.type !== "paragraph" || !before.raw.split("\n").some((l) => QUESTION_LINE.test(l))) return null;
    // one line of inline text each: an item with a nested list, a code block or a second line is not an answer
    const oneLine = (item) => { const text = item.text.trim(); return text && !text.includes("\n") && item.tokens.every((t) => t.type === "text"); };
    if (!list.items.every(oneLine)) return null;
    const start = Number.isInteger(list.start) ? list.start : 1;
    return { start, count: list.items.length };
  }

  window.vesselMarkdown = { sanitize, render, choicesIn, available };
})();
