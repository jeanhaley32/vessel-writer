// Wren m3-doclist: the document list's row menu (rename, new here, move to, download, delete), the click-to-rename title in the bar,
// the sidebar's width grip and the banner that stays up while a save is failing. Opening, drag-to-folder, folder
// collapse and the changed-elsewhere toast stay in app.js; this only reaches it through window.vesselWriter. Downloads
// go through writer.download, a plain link to api/export, so the browser saves the file and nothing is read into the page.
// app.js is a deferred module, so window.vesselWriter exists only once the document has been parsed.
const m3DocList = () => {
  const $ = (s, el = document) => el.querySelector(s);
  const writer = window.vesselWriter;
  const tree = $("#tree"), pathInput = $("#path");
  if (!writer || !writer.renameNode || !writer.download || !tree || !pathInput) return;     // an older app.js: leave the list as it is
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1);
  const parentOf = (p) => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  const shown = (name) => name.replace(/\.md$/, "");

  // ---- row menu ----
  const menu = make("div", "menu row-menu"); menu.id = "m-row"; menu.setAttribute("role", "menu"); menu.hidden = true;
  document.body.append(menu);
  let target = null, opener = null;                       // {path, dir} and the button that opened the menu
  const closeRowMenu = () => { if (menu.hidden) return false; menu.hidden = true; opener?.setAttribute("aria-expanded", "false"); opener?.closest(".node")?.classList.remove("menu-open"); opener = null; return true; };
  const item = (label, fn, opts = {}) => {
    const b = make("button", "menu-item", label); b.type = "button"; b.setAttribute("role", "menuitem");
    if (opts.disabled) b.disabled = true;
    if (opts.indent) b.style.paddingLeft = `calc(var(--s-2) + ${opts.indent} * var(--s-3))`;
    b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
    return b;
  };
  const focusFirst = () => menu.querySelector("button:not(:disabled)")?.focus();
  function showActions() {
    const { path, dir } = target;
    menu.replaceChildren();
    if (target.missing) {
      const out = window.vesselWorkspaces?.menuFor(path, true);
      if (out) menu.append(item(out.label, () => { const at = opener; closeRowMenu(); out.run(at); }));
      return focusFirst();
    }
    if (dir) menu.append(item("New document here", () => { closeRowMenu(); writer.newIn(path, "doc"); }));
    menu.append(item("Rename", () => { closeRowMenu(); writer.renameNode(path); }),
      item("Move to…", showFolders));
    const ws = window.vesselWorkspaces?.menuFor(path, dir);
    if (ws) menu.append(item(ws.label, () => { const at = opener; closeRowMenu(); ws.run(at); }));
    const book = dir ? window.vesselBooks?.menuFor(path) || [] : [];
    if (book.length) menu.append(make("hr"), ...book.map((b) => item(b.label, () => { closeRowMenu(); b.run(); })), make("hr"));
    menu.append(
      dir ? item("Download folder (.zip)", () => { closeRowMenu(); writer.download("folder=" + encodeURIComponent(path)); })
          : item("Download", () => { closeRowMenu(); writer.download("path=" + encodeURIComponent(path)); }),
      make("hr"),
      item("Delete", () => { closeRowMenu(); writer.deletePath(path, dir); }));
    focusFirst();
  }
  async function showFolders() {
    const { path, dir } = target;
    menu.replaceChildren(make("div", "menu-h", `Move “${shown(nameOf(path))}” to`));
    let s; try { const r = await fetch("api/structure"); s = await r.json(); } catch { s = null; }
    if (!s) { menu.append(make("p", "menu-note", "Could not load the folders.")); return; }
    const all = new Set(s.folders || []);
    for (const d of s.documents || []) for (let p = parentOf(d.path); p; p = parentOf(p)) all.add(p);
    const inside = (p) => dir && (p === path || p.startsWith(path + "/"));   // a folder cannot move into itself
    const dest = (folder) => (folder ? folder + "/" : "") + nameOf(path);
    const go = (folder) => () => { closeRowMenu(); writer.movePath(path, dest(folder)); };
    menu.append(item("Top level", go(""), { disabled: parentOf(path) === "" }));
    for (const f of [...all].sort((a, b) => a.localeCompare(b)))
      menu.append(item(nameOf(f), go(f), { indent: f.split("/").length, disabled: inside(f) || f === parentOf(path) }));
    place();
    focusFirst();
  }
  // The menu's contents change size (Move to lists every folder), so it is placed again whenever they do.
  function place() {
    if (!opener) return;
    const r = opener.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)) + "px";
  }
  function openRowMenu(btn, row) {
    const same = opener === btn && !menu.hidden;
    closeRowMenu();
    if (same) return;
    window.vesselShell?.closeMenus();
    target = { path: row.dataset.path, dir: row.classList.contains("folder"), missing: row.classList.contains("missing") };
    opener = btn; btn.setAttribute("aria-expanded", "true"); row.classList.add("menu-open");
    showActions();
    menu.hidden = false;
    place();
    focusFirst();
  }
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) closeRowMenu(); });
  document.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    if (e.key === "Escape") { const b = opener; closeRowMenu(); b?.focus(); e.stopImmediatePropagation(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...menu.querySelectorAll("button:not(:disabled)")], i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus(); e.preventDefault();
    }
  }, true);

  // ---- rows: a "more" button on each, the .md hidden, folders say whether they are open ----
  function decorate() {
    tree.querySelectorAll(".node.file, .node.folder").forEach((row) => {
      if (row.querySelector(".more")) return;
      const folder = row.classList.contains("folder"), label = row.querySelector(".label");
      row.tabIndex = 0;
      row.title = row.dataset.path;
      if (label && !folder) label.textContent = shown(label.textContent);
      if (folder) row.setAttribute("aria-expanded", String(row.querySelector(".caret")?.textContent === "▾"));
      else if (row.classList.contains("active")) row.setAttribute("aria-current", "page");
      const b = make("button", "more"); b.type = "button";
      b.setAttribute("aria-label", `Actions for ${shown(nameOf(row.dataset.path))}`);
      b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
      b.innerHTML = '<svg class="i"><use href="#i-dots"/></svg>';
      b.addEventListener("click", (e) => { e.stopPropagation(); openRowMenu(b, row); });
      row.append(b);
    });
    paintTitle();
  }
  tree.addEventListener("keydown", (e) => {
    const row = e.target.closest?.(".node");
    if (row && e.target === row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); row.click(); }
    else if (row && e.target === row && e.key === "F2") { e.preventDefault(); writer.renameNode(row.dataset.path); }
  });

  // ---- the whole list: a quiet line under it, because the list's head has no room for another button ----
  const foot = make("div", "docs-foot");
  const all = make("button", "docs-download", "Download everything (.zip)"); all.type = "button";
  all.addEventListener("click", () => writer.download("all=1"));
  foot.append(all);
  $("#wren-doclist").after(foot);

  // ---- the title in the bar: click to rename ----
  const crumb = make("div", "crumb");
  pathInput.before(crumb);
  function paintTitle() {
    const path = pathInput.value.trim();
    if (crumb.querySelector("input")) return;
    crumb.replaceChildren();
    if (!path) { crumb.append(make("span", "crumb-none", "No document open")); return; }
    const folder = parentOf(path);
    if (folder) crumb.append(make("span", "crumb-path", folder.replace(/\//g, " / ") + " / "));
    const t = make("button", "crumb-title", shown(nameOf(path)));
    t.type = "button"; t.title = "Rename this document";
    t.addEventListener("click", () => editTitle(path));
    crumb.append(t);
  }
  function editTitle(path) {
    const old = nameOf(path), inp = make("input", "crumb-input");
    inp.value = shown(old); inp.setAttribute("aria-label", "Document name"); inp.spellcheck = false;
    crumb.querySelector(".crumb-title").replaceWith(inp);
    inp.focus(); inp.select();
    let done = false;
    const end = (commit) => {
      if (done) return; done = true;
      const v = inp.value.trim().replace(/\//g, "-");
      inp.remove(); paintTitle();
      if (!commit || !v || v === shown(old)) return;
      const name = /\.md$/.test(old) ? writer.documentName(v) : v;
      writer.movePath(path, (parentOf(path) ? parentOf(path) + "/" : "") + name);
    };
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); end(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
    });
    inp.addEventListener("blur", () => end(true));
  }
  pathInput.addEventListener("change", paintTitle);
  writer.onDocOpened(paintTitle);
  writer.onDocOpening?.(paintTitle);      // the title names the document at the tap, not when it has loaded

  // ---- sidebar width grip: 160 to 480px, remembered under the key the old page used ----
  const KEY = "vw_sidebar_w", MIN = 160, MAX = 480;
  const grip = make("div", "docs-grip"); grip.setAttribute("role", "separator"); grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-label", "Document list width"); grip.title = "Drag to resize"; grip.tabIndex = 0;
  $("#sidebar").append(grip);
  const setWidth = (w) => {
    w = Math.max(MIN, Math.min(Math.round(w), MAX));
    document.documentElement.style.setProperty("--docs-w", w + "px"); document.body.classList.add("has-docs-w");
    grip.setAttribute("aria-valuenow", String(w)); grip.setAttribute("aria-valuemin", String(MIN)); grip.setAttribute("aria-valuemax", String(MAX));
    return w;
  };
  const saved = parseInt(localStorage.getItem(KEY), 10);
  if (Number.isFinite(saved)) setWidth(saved);
  let drag = false;
  grip.addEventListener("pointerdown", (e) => { drag = true; grip.setPointerCapture(e.pointerId); document.body.classList.add("col-resizing"); e.preventDefault(); });
  grip.addEventListener("pointermove", (e) => { if (drag) setWidth(e.clientX - $("#sidebar").getBoundingClientRect().left); });
  const release = () => {
    if (!drag) return; drag = false; document.body.classList.remove("col-resizing");
    localStorage.setItem(KEY, String(parseInt(getComputedStyle(document.documentElement).getPropertyValue("--docs-w"), 10)));
  };
  grip.addEventListener("pointerup", release); grip.addEventListener("pointercancel", release);
  grip.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const w = setWidth($("#sidebar").getBoundingClientRect().width + (e.key === "ArrowRight" ? 16 : -16));
    localStorage.setItem(KEY, String(w));
  });

  // ---- save failure: a banner that stays until a save goes through ----
  const banner = make("div", "banner save-fail"); banner.setAttribute("role", "alert"); banner.hidden = true;
  const msg = make("span"); msg.append(make("b", "", "Not saved."), " Your changes are still in this editor; copy them out before reloading.");
  const retry = make("button", "btn", "Try again"); retry.type = "button";
  retry.addEventListener("click", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true })));
  banner.append(msg, retry);
  $("#bar").after(banner);
  const status = document.getElementById("status");
  if (status) new MutationObserver(() => {
    const t = status.textContent.trim();
    if (/^save failed/.test(t)) banner.hidden = false;
    else if (/^(saved|opened|restored|current)/.test(t)) banner.hidden = true;
  }).observe(status, { childList: true, characterData: true, subtree: true });

  new MutationObserver(decorate).observe(tree, { childList: true });
  decorate();
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", m3DocList); else m3DocList();
