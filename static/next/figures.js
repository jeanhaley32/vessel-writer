// Diagrams and typeset figures in rendered markdown, drawn by the modules the current page uses (diagrams.js,
// typst-figures.js). A fence that cannot be drawn stays the code block it was, with a line saying why.
export async function drawFigures(box) {
  window.vesselTypst?.renderIn(box, { viewer: true });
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
    pre.replaceWith(view);
  }
}
