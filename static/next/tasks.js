// Which "[ ]" in a document's source a box in the rendered view was drawn from.
const MARKER = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)[ xX]\]/;

// The boxes markdown draws for `text`, in order, each ticked or not.
function boxes(text) {
  const page = document.createElement("template");      // nothing in it loads or runs
  page.innerHTML = window.vesselMarkdown.sanitize(window.marked.parse(text, { gfm: true }));
  return [...page.content.querySelectorAll('input[type="checkbox"]')].map((box) => box.hasAttribute("checked"));
}

// Whether the line around `at` is a task whose mark is at `at`.
export function isTaskMark(text, at) {
  const start = text.lastIndexOf("\n", at - 1) + 1, found = MARKER.exec(text.slice(start, at + 2));
  return found?.[1].length === at - start;
}

// Where the mark of box number `index` is in `text`, or null. A marker in a code fence, a comment or indented code draws no
// box, so counting markers is not enough: the one taken is the one whose change changes that box and no other.
export function taskMark(text, index) {
  const drawn = boxes(text), marks = [];
  for (const line of text.matchAll(/^.*$/gm)) {
    const found = MARKER.exec(line[0]);
    if (found) marks.push(line.index + found[1].length);
  }
  for (const at of [...marks.slice(index), ...marks.slice(0, index).reverse()]) {      // the Nth is where it nearly always is
    const other = boxes(text.slice(0, at) + (text[at] === " " ? "x" : " ") + text.slice(at + 1));
    if (other.length === drawn.length && other.every((on, i) => (on !== drawn[i]) === (i === index))) return at;
  }
  return null;
}
