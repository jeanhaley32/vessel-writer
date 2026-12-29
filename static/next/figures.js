// Diagrams and typeset figures in rendered markdown, drawn by the modules the current page uses (diagrams.js,
// typst-figures.js). A fence that cannot be drawn stays the code block it was, with a line saying why.
// With `withSource`, as in the chat, each diagram has its source to copy, and to put into the open document. With
// `save(source, nth)`, each drawn ```typst block has a button for it: `nth` counts the blocks of the same source.
export async function drawFigures(box, { withSource = false, save = null } = {}) {
  const typst = save ? [...box.querySelectorAll("pre > code.language-typst")].map((code) => code.textContent.replace(/\n$/, "")) : [];
  window.vesselTypst?.renderIn(box, { viewer: true });
  if (save) {
    const drawn = [...box.querySelectorAll(".typst-figure:not(.blueprint-figure)")].filter((figure) => !figure.closest(".next-figure"));
    drawn.forEach((figure, i) => figure.append(saveBar(typst[i], typst.slice(0, i).filter((s) => s === typst[i]).length, save)));
  }
  const diagrams = window.vesselDiagrams, fences = [...box.querySelectorAll("pre > code.language-mermaid")];
  if (!fences.length || !diagrams?.available()) return;
  for (const code of fences) {
    const drawn = await diagrams.render(code.textContent.replace(/\n$/, "")), pre = code.parentElement;
    if (!pre.isConnected) continue;      // drawn again meanwhile
    if (drawn.error) {
      const why = Object.assign(document.createElement("p"), { className: "figure-failed", textContent: "Diagram not drawn: " + drawn.error });
      pre.after(why);
      continue;
    }
    const view = Object.assign(document.createElement("div"), { className: "diagram", title: "Open full screen", tabIndex: 0 });      // a div: the drawing lives in a shadow root, which a button cannot have
    view.setAttribute("role", "button");
    view.setAttribute("aria-label", "Diagram. Open it full screen");
    diagrams.mount(view, drawn);
    const open = () => diagrams.openViewer(drawn, view);
    view.onclick = open;
    view.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
    Object.assign(view.dataset, pre.dataset);      // the lines it was drawn from (source-map.js)
    if (!withSource) { pre.replaceWith(view); continue; }
    const source = code.textContent.replace(/\n$/, ""), block = "```mermaid\n" + source + "\n```";
    const said = (button, text) => { const was = button.textContent; button.textContent = text; setTimeout(() => { button.textContent = was; }, 1400); };
    const button = (textContent, onclick) => Object.assign(document.createElement("button"), { type: "button", className: "tool", textContent, onclick });
    const copy = button("Copy source", async () => said(copy, await copied(source) ? "Copied" : "Not copied"));
    const insert = button("Insert into document", () => said(insert, window.vesselWriter?.insertBlock?.(block) ? "Inserted" : "No document to put it in"));
    const figure = Object.assign(document.createElement("div"), { className: "diagram-with-source" });
    const actions = Object.assign(document.createElement("div"), { className: "diagram-actions" });
    actions.append(copy, insert);
    figure.append(view, actions);
    pre.replaceWith(figure);
  }
}

// Where `save` answers with what puts the new figure into the open document, the button then does that.
function saveBar(source, nth, save) {
  const bar = Object.assign(document.createElement("div"), { className: "figure-save" });
  const button = Object.assign(document.createElement("button"), { type: "button", className: "tool boxed", textContent: "Save as a figure" });
  button.onmousedown = (e) => e.preventDefault();      // the caret stays where it is
  button.onclick = async () => {
    const insert = await save(source, nth);
    if (!insert) return;
    button.textContent = "Insert into document";
    button.onclick = () => { if (insert()) button.textContent = "Inserted"; };
  };
  bar.append(button);
  return bar;
}

// The clipboard API wants a secure page; over plain http the old way still works.
async function copied(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const box = Object.assign(document.createElement("textarea"), { value: text });
  box.style.cssText = "position:fixed;opacity:0";
  document.body.append(box); box.select();
  const done = document.execCommand("copy");
  box.remove();
  return done;
}
