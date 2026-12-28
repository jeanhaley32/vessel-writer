// Which lines of a markdown text each block at the top of its rendered view was drawn from. The parser is the one that
// draws the view (marked), and its tokens carry the stretch of the text each was made from.
const TAG = { heading: (t) => "H" + t.depth, paragraph: () => "P", list: (t) => (t.ordered ? "OL" : "UL"), table: () => "TABLE",
  code: () => "PRE", blockquote: () => "BLOCKQUOTE", hr: () => "HR" };
const DEFINITION = /^(?: {0,3}\[[^\]]+\]:|[ \t]*["'(])/;      // a link's definition, or its title: it draws nothing and gets no token

// marked reads tabs at the start of a line as spaces; the lines stay the same lines
const asRead = (text) => text.replace(/^( *)(\t+)/gm, (_, spaces, tabs) => spaces + "    ".repeat(tabs.length));
const quiet = (gap) => gap.split("\n").every((line) => !line.trim() || DEFINITION.test(line));
const breaks = (text) => text.split("\n").length - 1;

// The elements a token draws at the top. Only one with a "<" in it can draw other than its kind says.
function drawn(token) {
  if (token.type === "space") return [];
  if (TAG[token.type] && !token.raw.includes("<")) return [TAG[token.type](token)];
  const alone = document.createElement("template");      // nothing in it loads or runs
  alone.innerHTML = window.vesselMarkdown.sanitize(window.marked.parser([token]));
  return [...alone.content.children].map((el) => el.tagName);
}

// [{ from, to, tag }], one for each element at the top of the view of `text`, lines counted from 1; null when that
// cannot be told for sure. `text` has "\n" line ends.
function blocksOf(text) {
  const source = asRead(text), blocks = [];
  let at = 0, line = 1;
  for (const token of window.marked.lexer(source, { gfm: true })) {
    const start = source.indexOf(token.raw, at), gap = source.slice(at, start);
    if (start < 0 || !quiet(gap)) return null;
    line += breaks(gap);
    const from = line + breaks(/^\s*/.exec(token.raw)[0]), to = line + breaks(token.raw.trimEnd());
    const tags = drawn(token);
    for (const tag of tags) blocks.push({ from, to, tag });
    if (token.type === "list" && tags.length === 1) blocks.at(-1).items = itemLines(token, line);
    line += breaks(token.raw);
    at = start + token.raw.length;
  }
  return quiet(source.slice(at)) ? blocks : null;
}

// The line each item of a list starts on, or null when its items cannot all be found in it in turn.
function itemLines(list, line) {
  const lines = [];
  let at = 0;
  for (const item of list.items) {
    const start = list.raw.indexOf(item.raw, at);
    if (start < 0) return null;
    lines.push(line + breaks(list.raw.slice(0, start)));
    at = start + item.raw.length;
  }
  return lines;
}

// The blocks of `article`, as markdown alone has just drawn it from `text`; null when they are not the ones its tokens say.
export function mapBlocks(article, text) {
  const blocks = blocksOf(text), drew = [...article.children];
  return blocks?.length === drew.length && blocks.every((block, i) => block.tag === drew[i].tagName) ? blocks : null;
}

// Puts each block's lines on its element. False, with nothing put, where something has since drawn a block more or fewer.
export function stamp(article, blocks) {
  if (article.children.length !== blocks.length) return false;
  blocks.forEach(({ from, to, items }, i) => {
    const el = article.children[i];
    Object.assign(el.dataset, { from, to });
    const drawnItems = [...el.children].filter((child) => child.tagName === "LI");
    if (items?.length === drawnItems.length) items.forEach((line, n) => { drawnItems[n].dataset.line = line; });      // a list's own items, one level down
  });
  return true;
}
