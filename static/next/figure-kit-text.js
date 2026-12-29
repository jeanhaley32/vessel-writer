// A new piece written into a kit's Typst: one more item at the end of the list of pieces in its kit() call, with
// everything else left as it was. No page here.
import { quoted } from "./flow-model.js?v=n1K";

export function freshPieceId(name, taken) {
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g)?.join("-").slice(0, 20).replace(/-$/, "") || "piece";
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

export const pieceText = ({ id, name, shape, colour, meaning }) =>
  `(id: ${quoted(id)}, name: ${quoted(name)}, shape: ${quoted(shape)}, colour: ${Number(colour)}, meaning: ${quoted(meaning || name)})`;

const afterString = (text, i) => {
  for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
  return i + 1;
};
const afterBlockComment = (text, i) => {      // they nest
  for (let depth = 0; i < text.length; i++) {
    if (text.startsWith("/*", i)) { depth++; i++; } else if (text.startsWith("*/", i)) { i++; if (!--depth) return i + 1; }
  }
  return i;
};

// Each character of the code and markup that is neither in a string nor in a comment, with the bracket it is inside.
// In [markup] a quotation mark and a parenthesis are just text, unless code starts there with "#".
function* bare(text) {
  const open = [];
  for (let i = 0; i < text.length;) {
    const c = text[i], markup = open.length === 0 || open.at(-1) === "[";
    if (text.startsWith("//", i) && text[i - 1] !== ":") { const end = text.indexOf("\n", i); i = end < 0 ? text.length : end; continue; }
    if (text.startsWith("/*", i)) { i = afterBlockComment(text, i); continue; }
    if (c === "`") { const ticks = /^`+/.exec(text.slice(i))[0], end = text.indexOf(ticks, i + ticks.length); i = ticks.length === 2 || end < 0 ? i + ticks.length : end + ticks.length; continue; }
    if (c === "\\" && markup) { i += 2; continue; }
    if (c === '"' && !markup) { i = afterString(text, i); continue; }
    if (c === "[" || (c === "(" || c === "{") && (!markup || /#[\p{L}\p{N}_.-]*$/u.test(text.slice(Math.max(0, i - 80), i)))) open.push(c);
    else if ((c === "]" && open.at(-1) === "[") || (c === ")" && open.at(-1) === "(") || (c === "}" && open.at(-1) === "{")) { yield { c, i, depth: open.length }; open.pop(); i++; continue; }
    yield { c, i, depth: open.length };
    i++;
  }
}

// The kit's text with the piece in it, or null when its list of pieces is not written out in its kit() call.
export function withPiece(text, piece) {
  let call = false, list = 0, last = null;      // `list`: how deep the pieces' own parenthesis is; `last`: the last thing in it
  for (const { c, i, depth } of bare(text)) {
    if (!call) call = text.startsWith("#kit(", i);
    else if (!list) {
      if (c === "(" && depth === 2 && /\bpieces\s*:\s*$/.test(text.slice(Math.max(0, i - 80), i))) list = depth;
    } else if (c === ")" && depth === list) {
      return insert(text, i, last, pieceText(piece));
    } else if (!/\s/.test(c)) last = { c, i };
  }
  return null;
}

// Before the list's closing parenthesis: on a line of its own where the list has them so.
function insert(text, close, last, item) {
  const comma = last && last.c !== "," ? "," : "";
  const own = /\n([ \t]*)$/.exec(text.slice(0, close));
  if (!own) {
    const after = last ? last.i + 1 : close;
    return text.slice(0, after) + comma + (last ? " " : "") + item + "," + text.slice(after);
  }
  const end = close - own[0].length;      // after what follows the last item on its line, a comment of its own too
  const after = last ? last.i + 1 : end;
  const indent = last ? /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", last.i) + 1))[0] : own[1] + "  ";
  return text.slice(0, after) + comma + text.slice(after, end) + `\n${indent}${item},` + text.slice(end);
}
