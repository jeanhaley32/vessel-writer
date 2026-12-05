// Wren m7-tools-lessons: the Tools page (#wren-tools, listed by api/resources) and the Lessons page chrome.
// One file for both pages: the writer mounts the Tools link and panel, lessons.html gets the shared top bar's links.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // The list is the only source of truth, as in the old launcher: a bare ":3000" means this host on that port.
  const resolve = (url) => {
    if (url.startsWith(":")) return `${location.protocol}//${location.hostname}${url}`;
    return /^(javascript|data|vbscript):/i.test(url.trim()) ? "#" : url;
  };
  const loadResources = () => fetch("api/resources").then((r) => (r.ok ? r.json() : null))
    .then((j) => (j ? j.resources || [] : null)).catch(() => null);

  function lessonsPage() {
    // Tools is for whoever may read the list; a student or guest gets a 404 or 403 and never sees the link.
    loadResources().then((items) => { if (items) $("#wren-nav-tools").hidden = false; });
  }

  function writerPage() {
    const views = $(".views"), panel = $("#wren-tools");
    if (!views || !panel) return;
    const body = document.body;
    const lessons = $("#wren-view-lessons");
    if (lessons) lessons.href = "lessons?ui=wren";
    const link = document.createElement("a");
    link.href = "#tools"; link.id = "wren-view-tools"; link.textContent = "Tools"; link.hidden = true;
    link.title = "Everything hosted on this machine";
    (lessons || views.lastElementChild).after(link);

    let items = null;
    const card = (it) => {
      const a = document.createElement("a");
      a.className = "tool" + (it.pinned ? " pinned" : "");
      a.href = resolve(it.url || "#");
      const name = document.createElement("span"); name.className = "tool-name"; name.textContent = it.name;
      const note = document.createElement("span"); note.className = "tool-note"; note.textContent = it.note || "";
      a.append(name, note);
      return a;
    };
    const render = () => {
      const page = document.createElement("div");
      page.className = "tools-page";
      const h = document.createElement("h2"); h.textContent = "Tools";
      const p = document.createElement("p"); p.className = "tools-note";
      p.textContent = items.length ? "Everything hosted on this machine. Each opens in this tab." : "Nothing listed. Add entries to resources.json.";
      const grid = document.createElement("div"); grid.className = "tools-grid";
      grid.append(...items.map(card));
      page.append(h, p, grid);
      panel.replaceChildren(page);
    };
    const markCurrent = (on) => {
      if (on) { $$("[aria-current]", views).forEach((a) => { if (a !== link) a.removeAttribute("aria-current"); }); link.setAttribute("aria-current", "page"); link.scrollIntoView({ inline: "nearest", block: "nearest" }); }
      else link.removeAttribute("aria-current");
    };
    function open() {
      if (items === null) return;
      window.vesselShell?.go.documents();
      window.vesselShell?.closeMenus();
      body.classList.add("view-tools");
      render(); markCurrent(true);
      if (location.hash !== "#tools") history.replaceState(null, "", "#tools");
    }
    function close() {
      if (!body.classList.contains("view-tools")) return;
      body.classList.remove("view-tools");
      panel.replaceChildren(); markCurrent(false);
      if (location.hash === "#tools") history.replaceState(null, "", location.pathname + location.search);
      window.vesselShell?.render();
    }
    link.addEventListener("click", (e) => { e.preventDefault(); body.classList.contains("view-tools") ? close() : open(); });
    // Any other view, panel switch or document ends the Tools page.
    views.addEventListener("click", (e) => { if (e.target.closest("a") && !e.target.closest("#wren-view-tools")) close(); });
    document.addEventListener("click", (e) => { if (e.target.closest("[data-panel], #tree, #new-doc")) close(); }, true);
    // The shell re-marks the current view on every change; keep Tools the current one while its page is up.
    new MutationObserver(() => {
      if (!body.classList.contains("view-tools")) return;
      if (link.getAttribute("aria-current") !== "page" || $$("[aria-current]", views).length > 1) markCurrent(true);
    }).observe(views, { attributes: true, attributeFilter: ["aria-current"], subtree: true });

    loadResources().then((list) => {
      items = list;
      if (!items) return;
      link.hidden = false;
      if (location.hash === "#tools") open();
    });
  }

  if (document.body.classList.contains("lessons")) lessonsPage(); else writerPage();
})();
