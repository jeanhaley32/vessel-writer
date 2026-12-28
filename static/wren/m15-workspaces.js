// Wren m15-workspaces: the workspace picker over the document list. A workspace is a named set of folders, documents and
// links (backend/extensions/workspaces.py); choosing one shows only what is in it. It loads before app.js, which asks
// window.vesselWorkspaces what to draw, where a new document goes and what to open first. The list is shared by every
// device; the choice is this device's own.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const icon = (id, cls = "i") => { const s = make("span"); s.innerHTML = `<svg class="${cls}"><use href="#${id}"/></svg>`; return s.firstChild; };
  const HERE = "vw_ws", CACHE = "vw_ws_list";
  const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1), shown = (n) => n.replace(/\.md$/, "");
  const under = (p, folder) => p === folder || p.startsWith(folder + "/");
  let list = []; try { list = JSON.parse(localStorage.getItem(CACHE)) || []; } catch {}
  let here = localStorage.getItem(HERE) || "";
  const current = () => list.find((w) => w.id === here) || null;
  const items = (kind) => (current()?.items || []).filter((i) => i.kind === kind);

  async function call(method, path, body) {
    const r = await fetch("api/workspaces" + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.status);
    return r.json();
  }
  async function refresh() {
    const next = (await call("GET", "")).workspaces;
    const changed = JSON.stringify(next) !== JSON.stringify(list);
    list = next; localStorage.setItem(CACHE, JSON.stringify(list));
    if (changed) draw();
    return true;
  }
  let usable = list.length > 0;
  const first = refresh().then(() => { usable = true; draw(); }, () => {});      // an older server, or a guest: no picker
  const listeners = [];
  const ready = list.length ? Promise.resolve() : Promise.race([first, new Promise((r) => setTimeout(r, 4000))]);
  function put(w) { list = list.some((x) => x.id === w.id) ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w]; localStorage.setItem(CACHE, JSON.stringify(list)); draw(); }
  const change = (body, id = here) => call("POST", "/" + id, body).then(put).catch((e) => say(`Not changed: ${e.message}`));
  function say(text) { const t = $("#toast"); if (!t) return; t.replaceChildren(make("span", "", text)); t.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => { t.hidden = true; }, 4000); }

  // ---- what app.js asks ----
  // The top of the tree in a workspace: its folders and documents side by side, each once, without what another of its folders already holds.
  function roots(root) {
    if (!current()) return root;
    const find = (path) => path.split("/").reduce((n, part) => n?.children?.get(part), root);
    const folders = items("folder").map((i) => i.path), top = { name: "", path: "", dir: true, children: new Map() };
    for (const i of current().items) {
      if (i.kind === "link" || folders.some((f) => f !== i.path && under(i.path, f))) continue;
      const node = find(i.path) || (i.kind === "folder" ? standIn(i.path) : null);
      if (node) { top.children.set(i.path, node); if (!node.missing) asked.delete(i.path); }
    }
    return top;
  }
  // A folder that is in the workspace and not in the list: one just made here, which the list is about to have, or one that is gone
  // (its last document moved out) or was renamed elsewhere. The workspaces are asked for once more before it is called missing.
  const asked = new Set(), made = new Set();
  function standIn(path) {
    const node = { name: nameOf(path), path, dir: true, children: new Map() };
    if (made.has(path)) return node;
    if (!asked.has(path)) { asked.add(path); refresh().catch(() => {}); }
    return { ...node, missing: true };
  }
  const contains = (path) => !!current() && current().items.some((i) => (i.kind === "folder" && under(path, i.path)) || (i.kind === "doc" && i.path === path));
  window.vesselWorkspaces = {
    ready, roots, contains,
    active: () => !!current(),
    name: () => current()?.name || "",
    label: () => current()?.label || "",                                // the label its tickets carry
    onChange(fn) { listeners.push(fn); },
    home: () => items("folder")[0]?.path || "",                       // where New puts things
    opening: () => { const w = current(); return w ? (w.open && contains(w.open) ? w.open : items("doc")[0]?.path || "") : ""; },
    opened: (path) => { const w = current(); if (w && w.open !== path && contains(path)) { w.open = path; call("POST", "/" + w.id, { open: path }).catch(() => {}); } },
    changed: () => refresh().catch(() => {}),                          // the server changed them: read them again
    created: (path, dir) => { if (dir) { made.add(path); setTimeout(() => made.delete(path), 10000); } if (current() && !contains(path)) change({ add: { kind: dir ? "folder" : "doc", path } }); },
    menuFor(path, dir) {                                                 // the row menu's entry for a document or folder
      if (!usable) return null;
      const w = current(), item = { kind: dir ? "folder" : "doc", path };
      if (w && w.items.some((i) => i.kind === item.kind && i.path === path)) return { label: `Remove from ${w.name}`, run: () => change({ remove: item }) };
      return { label: "Add to workspace…", run: (anchor) => addTo(item, anchor) };
    },
  };

  // ---- choosing ----
  function go(id) {
    here = id; id ? localStorage.setItem(HERE, id) : localStorage.removeItem(HERE);
    close(); draw(); listeners.forEach((fn) => fn());
    const path = window.vesselWorkspaces.opening();
    if (path && path !== window.vesselWriter?.currentPath()) window.vesselWriter?.openDoc(path);
  }

  // ---- the menu ----
  const menu = make("div", "menu ws-menu"); menu.hidden = true;
  let button = null, anchor = null;
  const close = () => { menu.hidden = true; button?.setAttribute("aria-expanded", "false"); };
  const row = (label, run, { on, mark } = {}) => {
    const b = make("button", "menu-item"); b.type = "button";
    if (on !== undefined) { b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(on)); b.append(icon("i-check", "i tick")); }
    if (mark) b.append(icon(mark));
    b.append(make("span", "ws-label", label));
    b.addEventListener("click", (e) => { e.stopPropagation(); run(b); });
    return b;
  };
  function show(at, ...parts) {
    anchor = at; menu.replaceChildren(...parts); menu.hidden = false;
    const r = at.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)) + "px";
  }
  function ask(title, fields, label, run) {                              // a small form in the menu's place
    const form = make("form", "ws-form"); form.append(make("div", "menu-h", title));
    const inputs = fields.map(([hint, value]) => { const i = make("input"); i.placeholder = hint; i.setAttribute("aria-label", hint); i.value = value || ""; i.maxLength = 2000; form.append(i); return i; });
    const go = make("button", "btn primary", label); go.type = "submit"; form.append(go);
    form.addEventListener("submit", (e) => { e.preventDefault(); if (inputs[0].value.trim()) { close(); run(...inputs.map((i) => i.value.trim())); } });
    show(anchor, form); inputs[0].focus(); inputs[0].select();
  }
  const create = (seed) => ask("New workspace", [["Name"]], "Create", async (name) => {
    try { const w = await call("POST", "", { name, items: seed ? [seed] : [] }); put(w); go(w.id); if (!seed) choose(); } catch (e) { say(`Not created: ${e.message}`); }
  });
  function openMenu() {
    const w = current(), hr = () => make("hr");
    const parts = [row("Everything", () => go(""), { on: !w }), ...list.map((x) => row(x.name, () => go(x.id), { on: x.id === here })), hr(), row("New workspace…", () => create(), { mark: "i-plus" })];
    if (w) parts.push(hr(), make("div", "menu-h", w.name), row("Choose what's in it…", () => choose()),
      row("Add a link…", () => ask("Add a link", [["Web address"], ["Name"]], "Add", (url, label) => change({ add: { kind: "link", url: /^(https?:\/\/|\/)/.test(url) ? url : "https://" + url, label } }))),
      ...(window.vesselConfig?.tickets ? [row("Ticket label…", () => ask("Tickets with this label are shown", [["Label", w.label]], "Save", (label) => change({ label }).then(() => listeners.forEach((fn) => fn()))))] : []),
      row("Rename…", () => ask("Rename workspace", [["Name", w.name]], "Rename", (name) => change({ name }))),
      row("Delete workspace…", () => show(anchor, make("div", "menu-h", `Delete “${w.name}”?`), make("p", "menu-note", "Your documents stay where they are."),
        row("Delete it", async () => { try { await call("DELETE", "/" + w.id); list = list.filter((x) => x.id !== w.id); localStorage.setItem(CACHE, JSON.stringify(list)); go(""); } catch (e) { say(`Not deleted: ${e.message}`); } }), row("Keep it", close))));
    show(button, ...parts); button.setAttribute("aria-expanded", "true");
  }
  const addTo = (item, at) => { anchor = at; show(at, make("div", "menu-h", `Add “${shown(nameOf(item.path))}” to`), ...list.map((w) => row(w.name, () => { close(); change({ add: item }, w.id).then(() => say(`Added to ${w.name}`)); })), make("hr"), row("New workspace…", () => create(item), { mark: "i-plus" })); };

  // ---- what is in it: every folder and document, ticked or not, with a filter ----
  async function choose() {
    let all; try { all = await (await fetch("api/structure")).json(); } catch { return say("Could not load the documents"); }
    const folders = new Set(all.folders || []);
    for (const d of all.documents || []) for (let p = d.path; p.includes("/");) { p = p.slice(0, p.lastIndexOf("/")); folders.add(p); }
    const rows = [...[...folders].sort((a, b) => a.localeCompare(b)).map((path) => ({ kind: "folder", path })), ...(all.documents || []).map((d) => ({ kind: "doc", path: d.path })).sort((a, b) => a.path.localeCompare(b.path))];
    const filter = make("input", "ws-filter"); filter.placeholder = "Find a folder or document"; filter.setAttribute("aria-label", filter.placeholder); filter.type = "search";
    const box = make("div", "ws-choices"), done = make("button", "btn primary", "Done"); done.type = "button"; done.addEventListener("click", close);
    const has = (i) => current()?.items.some((x) => x.kind === i.kind && x.path === i.path);
    function fill() {
      const q = filter.value.trim().toLowerCase();
      const links = q ? [] : items("link").map((l) => row(l.label, async () => { await change({ remove: l }); fill(); }, { on: true, mark: "i-wide" }));
      box.replaceChildren(...links, ...rows.filter((i) => (q ? i.path.toLowerCase().includes(q) : i.kind === "folder" || has(i))).slice(0, 200).map((i) => {
        const b = row(shown(i.path).replace(/\//g, " / "), async () => { await change(has(i) ? { remove: i } : { add: i }); b.setAttribute("aria-checked", String(has(i))); }, { on: has(i), mark: i.kind === "folder" ? "i-folder" : "i-doc" });
        b.setAttribute("role", "menuitemcheckbox"); return b;
      }));
    }
    filter.addEventListener("input", fill); fill();
    show(button, make("div", "menu-h", `What's in ${current()?.name}`), filter, box, done);
  }

  // ---- the picker and the workspace's links, over the list ----
  let bar = null, links = null, empty = null;
  function draw() {
    if (!bar) return;
    const w = current();
    bar.hidden = !usable;
    $(".ws-name", button).textContent = w ? w.name : "Everything";
    button.classList.toggle("on", !!w);
    links.replaceChildren(...items("link").map((l) => { const a = make("a", "ws-link"); a.href = l.url; a.target = "_blank"; a.rel = "noopener"; a.append(icon("i-wide"), make("span", "", l.label)); return a; }));
    empty.hidden = !w || w.items.length > 0;
    window.vesselWriter?.redraw?.();
  }
  function mount() {
    const head = $(".docs-head"); if (!head) return;
    bar = make("div", "ws-bar"); button = make("button", "ws-pick"); button.type = "button"; button.title = "Choose a workspace";
    button.setAttribute("aria-haspopup", "menu"); button.setAttribute("aria-expanded", "false");
    button.append(make("span", "ws-name"), make("span", "ws-caret", "▾"));
    button.addEventListener("click", (e) => { e.stopPropagation(); window.vesselShell?.closeMenus(); menu.hidden ? openMenu() : close(); });
    bar.append(button); head.before(bar);
    links = make("div", "ws-links"); empty = make("div", "ws-empty"); empty.append(make("p", "", "This workspace is empty."));
    const add = make("button", "btn", "Choose what's in it"); add.type = "button"; add.addEventListener("click", (e) => { e.stopPropagation(); choose(); }); empty.append(add);
    $("#wren-doclist").prepend(links, empty);
    document.body.append(menu);
    document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { close(); e.stopImmediatePropagation(); } }, true);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh().catch(() => {}); });      // another device may have changed them
    draw();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();

  // ---- a tablet held upright: the list slides over the page, as the phone's does, and steps aside once a document is chosen ----
  const tablet = matchMedia("(any-pointer: coarse) and (min-width: 761px) and (max-width: 1024px)");
  const hide = () => { if (tablet.matches) document.body.classList.add("zen"); };
  document.addEventListener("DOMContentLoaded", () => {
    hide(); tablet.addEventListener("change", () => document.body.classList.toggle("zen", tablet.matches));
    window.vesselWriter?.onDocOpening(hide);
    document.addEventListener("click", (e) => { if (tablet.matches && e.isTrusted && !e.target.closest("#sidebar, #toggle-side, .menu")) hide(); });
  });
})();
