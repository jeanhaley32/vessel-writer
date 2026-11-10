// The Slate: a scratchpad for working arithmetic by hand, with MathLive for fast equation entry
// (fractions, powers, roots, brackets, and a keyboard for touch screens). It never evaluates
// anything: the Provost's rule is that the working is the answer, and the machine is banned.
// Lines are kept per lesson in this browser only.

const KEY = (session) => `lessons_slate_${session}`;
let mathlive = null;

async function load() {
  if (!mathlive) {
    mathlive = await import("./vendor/mathlive/mathlive.min.mjs");
    mathlive.MathfieldElement.fontsDirectory = new URL("./vendor/mathlive/fonts", import.meta.url).href;
    mathlive.MathfieldElement.soundsDirectory = null;
  }
  return mathlive;
}

function read(session) {
  try {
    const lines = JSON.parse(localStorage.getItem(KEY(session)) || "[]");
    return Array.isArray(lines) && lines.length ? lines.map(String) : [""];
  } catch { return [""]; }
}

function write(session, lines) {
  try { localStorage.setItem(KEY(session), JSON.stringify(lines)); } catch { /* private window: the slate just won't persist */ }
}

export function slateNode(session) {
  const root = document.createElement("section");
  root.className = "panel slate";
  root.dataset.panel = "_slate";
  const head = document.createElement("h2");
  head.textContent = "Slate";
  const list = document.createElement("div");
  list.className = "slate-lines";
  const bar = document.createElement("div");
  bar.className = "slate-bar";
  const add = Object.assign(document.createElement("button"), { type: "button", textContent: "New line" });
  const clear = Object.assign(document.createElement("button"), { type: "button", textContent: "Wipe slate" });
  bar.append(add, clear);
  const hint = document.createElement("p");
  hint.className = "slate-hint";
  hint.textContent = "Type it as you would write it. / makes a fraction, ^ a power, sqrt a root. Enter starts a new line. Nothing here is checked or calculated.";
  root.append(head, list, bar, hint);

  const lines = read(session);
  const save = () => write(session, [...list.querySelectorAll("math-field")].map((f) => f.value));
  const addLine = (value = "", focus = false) => {
    const row = document.createElement("div");
    row.className = "slate-row";
    const field = document.createElement("math-field");
    field.setAttribute("math-virtual-keyboard-policy", "auto");
    field.setAttribute("aria-label", "Slate line");
    field.value = value;
    field.addEventListener("input", save);
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); addLine("", true); save(); }
      if (e.key === "Backspace" && field.value === "" && list.children.length > 1) {
        e.preventDefault();
        const prev = row.previousElementSibling?.querySelector("math-field") || row.nextElementSibling?.querySelector("math-field");
        row.remove(); save(); prev?.focus();
      }
    });
    const del = Object.assign(document.createElement("button"), { type: "button", textContent: "×", title: "Remove this line" });
    del.className = "slate-del";
    del.addEventListener("click", () => { if (list.children.length > 1) row.remove(); else field.value = ""; save(); });
    row.append(field, del);
    list.append(row);
    if (focus) requestAnimationFrame(() => field.focus());
  };
  add.addEventListener("click", () => addLine("", true));
  clear.addEventListener("click", () => {
    if (!confirm("Wipe everything on the slate?")) return;
    list.replaceChildren(); addLine(""); save();
  });

  load().then(() => { for (const v of lines) addLine(v); }).catch((err) => {
    list.textContent = `The slate could not load its math library (${err.message}).`;
  });
  return root;
}
