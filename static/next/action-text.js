// The two blocks of an action page as they are written in a document: ```action, which names an action and its inputs, and ```variables,
// whose values every node on the page takes up that asks for one of that name. A line in either is "name: value".
const FENCE = /^```(action|variables)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
const LINE = /^([a-z][a-z0-9 _-]*?)[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/;
const NODE = /^[a-z0-9][a-z0-9-]{0,59}$/;

// { values: Map, wrong }: `wrong` says in words what is the matter with it, or is null.
export function readBlock(kind, source) {
  const values = new Map();
  let wrong = null;
  for (const line of source.split("\n")) {
    if (!line.trim()) continue;
    const found = LINE.exec(line);
    if (!found) wrong ??= `This line is not "name: value": ${line.trim()}`;
    else if (values.has(found[1])) wrong ??= `${found[1]} is there twice.`;
    else values.set(found[1], found[2] ?? "");
  }
  if (kind === "action" && !wrong) {
    if (!NODE.test(values.get("id") ?? "")) wrong = 'It needs a line "id: a-name", of small letters, digits and -.';
    else if (!values.get("run")) wrong = 'It needs a line "run: group/action".';
  }
  return { values, wrong };
}

export const blocksIn = (text) => [...text.matchAll(FENCE)].map((m) => ({ kind: m[1], ...readBlock(m[1], m[2]) }));

export function writeBlock(kind, values) {
  return "```" + kind + "\n" + [...values].map(([name, value]) => `${name}: ${value}`.trimEnd() + "\n").join("") + "```";
}

// The change that gives `name` this value in the block that was drawn from the text `source` and is in `text` from `start` up to `end`, its
// fences included; null takes the line out. Undefined where the block is not written the plain way, line for line as it was read.
export function changeValue(text, { start, end, source }, name, value) {
  const [open, ...lines] = text.slice(start, end).split("\n"), close = lines.pop();
  if (!/^ {0,3}(`{3,}|~{3,})/.test(open) || !/^ {0,3}(`{3,}|~{3,})[ \t]*$/.test(close ?? "") || lines.join("\n") !== source.replace(/\n$/, "")) return undefined;
  let from = start + open.length + 1;
  for (const line of lines) {
    if (LINE.exec(line)?.[1] === name) return { from, to: from + line.length + (value === null ? 1 : 0), insert: value === null ? "" : `${name}: ${value}`.trimEnd() };
    from += line.length + 1;
  }
  return value === null ? undefined : { from, insert: `${name}: ${value}`.trimEnd() + "\n" };
}

// An id for a new node of this action that no node in the text has.
export function freeId(text, action) {
  const taken = new Set(blocksIn(text).map((b) => b.values.get("id"))), base = action.split("/").pop();
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!taken.has(id)) return id; }
}
