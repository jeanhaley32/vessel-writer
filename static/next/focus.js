// Focus: the lines of the paragraph being written carry a class, so that the stylesheet can dim the rest while Focus is on.
import { Decoration, ViewPlugin } from "../vendor/editor/vessel-editor.bundle.mjs?v=ed2";

const current = Decoration.line({ class: "cm-now" });

function paragraph({ doc, selection }) {
  const at = doc.lineAt(selection.main.head);
  if (!at.text.trim()) return Decoration.none;
  let first = at.number, last = at.number;
  while (first > 1 && doc.line(first - 1).text.trim()) first--;
  while (last < doc.lines && doc.line(last + 1).text.trim()) last++;
  return Decoration.set(Array.from({ length: last - first + 1 }, (_, i) => current.range(doc.line(first + i).from)));
}

export const paragraphInHand = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = paragraph(view.state); }
  update(u) { if (u.docChanged || u.selectionSet) this.decorations = paragraph(u.state); }
}, { decorations: (plugin) => plugin.decorations });
