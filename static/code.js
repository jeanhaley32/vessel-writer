// Code files in the editor: which language a file is in, and how it is shown. Everything else is markdown.
import {
  EditorView, lineNumbers, syntaxHighlighting, HighlightStyle, StreamLanguage, indentUnit, indentOnInput, bracketMatching,
  highlightTree, tags, languages as L,
} from "./vendor/editor/vessel-editor.bundle.mjs?v=ed2";

const mode = (name) => () => StreamLanguage.define(L.modes[name]);
const js = (options) => () => L.javascript(options);

// name: [label, language, indent, extensions, whole file names]
const LANGUAGES = {
  python: ["Python", () => L.python(), "    ", "py pyi pyw", ""],
  go: ["Go", () => L.go(), "\t", "go", ""],
  c: ["C", () => L.cpp(), "    ", "c h", ""],
  cpp: ["C++", () => L.cpp(), "    ", "cc cpp cxx hpp hh hxx ino", ""],
  shell: ["Shell", mode("shell"), "  ", "sh bash zsh ksh bats", ".bashrc .bash_profile .zshrc .profile"],
  java: ["Java", () => L.java(), "    ", "java", ""],
  rust: ["Rust", () => L.rust(), "    ", "rs", ""],
  javascript: ["JavaScript", js({ jsx: true }), "  ", "js mjs cjs jsx", ""],
  typescript: ["TypeScript", js({ typescript: true }), "  ", "ts mts cts", ""],
  tsx: ["TypeScript", js({ typescript: true, jsx: true }), "  ", "tsx", ""],
  json: ["JSON", () => L.json(), "  ", "json jsonl webmanifest", ""],
  yaml: ["YAML", () => L.yaml(), "  ", "yaml yml", ""],
  html: ["HTML", () => L.html(), "  ", "html htm", ""],
  css: ["CSS", () => L.css(), "  ", "css", ""],
  sql: ["SQL", () => L.sql(), "  ", "sql", ""],
  lua: ["Lua", mode("lua"), "  ", "lua", ""],
  ruby: ["Ruby", mode("ruby"), "  ", "rb", "gemfile rakefile"],
  toml: ["TOML", mode("toml"), "  ", "toml", ""],
  docker: ["Dockerfile", mode("dockerFile"), "    ", "dockerfile", "dockerfile containerfile"],
  make: ["Makefile", null, "\t", "mk", "makefile gnumakefile"],
  typst: ["Typst", null, "  ", "typ", ""],
  plain: ["Plain text", null, "    ", "txt log csv tsv ini cfg conf env mod sum service timer", ""],
};
const byExtension = new Map(), byName = new Map();
for (const [id, [, , , extensions, names]] of Object.entries(LANGUAGES)) {
  for (const e of extensions.split(" ").filter(Boolean)) byExtension.set(e, id);
  for (const n of names.split(" ").filter(Boolean)) byName.set(n, id);
}
const INTERPRETERS = [[/\bpython/, "python"], [/\b(ba|z|k|da)?sh\b/, "shell"], [/\bnode\b/, "javascript"], [/\bruby\b/, "ruby"], [/\blua/, "lua"]];

// The language of a file, or null for a markdown document. A name with no known ending is asked for its #! line.
export function codeLanguage(path, text = "") {
  const name = (path || "").slice((path || "").lastIndexOf("/") + 1).toLowerCase();
  if (byName.has(name)) return byName.get(name);
  const dot = name.lastIndexOf(".");
  if (dot >= 0 && byExtension.has(name.slice(dot + 1))) return byExtension.get(name.slice(dot + 1));
  if (dot > 0) return null;
  const first = text.slice(0, 200).split("\n", 1)[0];
  if (!first.startsWith("#!")) return null;
  return (INTERPRETERS.find(([pattern]) => pattern.test(first)) || [null, "plain"])[1];
}
export const languageLabel = (id) => LANGUAGES[id][0];

// A new document's name: one that ends as a code file does is kept, anything else is markdown.
export const documentName = (name) => (name.endsWith(".md") || codeLanguage(name) ? name : name + ".md");

const colours = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword], class: "tok-keyword" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character, tags.attributeValue], class: "tok-string" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], class: "tok-comment" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.literal], class: "tok-value" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName, tags.standard(tags.name)], class: "tok-type" },
  { tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName)), tags.function(tags.propertyName), tags.definition(tags.propertyName), tags.propertyName, tags.attributeName], class: "tok-name" },
  { tag: [tags.meta, tags.processingInstruction, tags.annotation], class: "tok-meta" },
  { tag: tags.invalid, class: "tok-invalid" },
]);

export function codeExtensions(id) {
  const [, language, indent] = LANGUAGES[id];
  return [
    ...(language ? [language()] : []),
    syntaxHighlighting(colours),
    lineNumbers(), indentUnit.of(indent), indentOnInput(), bracketMatching(),
    EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off", "data-language": id }),
  ];
}

// The same colours for the reading view: a <pre>, built from text nodes so nothing in the file is ever markup.
export function codeBlock(text, id) {
  const pre = document.createElement("pre"), code = document.createElement("code");
  pre.className = "code-file";
  pre.append(code);
  const language = LANGUAGES[id][1];
  const parser = language && (language().language || language()).parser;
  let at = 0;
  if (parser) {
    highlightTree(parser.parse(text), colours, (from, to, classes) => {
      if (from > at) code.append(text.slice(at, from));
      const span = document.createElement("span");
      span.className = classes;
      span.textContent = text.slice(from, to);
      code.append(span);
      at = to;
    });
  }
  code.append(text.slice(at));
  return pre;
}
