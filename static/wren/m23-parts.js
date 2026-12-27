// Wren m23-parts: a part of the writer in a window of its own, to give it its own screen. The window is this same page
// with ?part=documents, tickets, chat or terminal: it shows that part alone and opens no document. While it is open the
// writer's own window leaves that part out, and closing it puts the part back. Everything stays in this browser: the
// windows talk over a BroadcastChannel, and a window that vanishes without saying so is missed by the next ping.
// Runs before the other scripts, which ask vesselParts what to show: `mine` in a part's window, isOut(name) in the writer's.
(() => {
  const PARTS = { documents: ["Document list", 320, 900], tickets: ["Tickets", 420, 900], chat: ["Chat", 520, 900], terminal: ["Terminal", 900, 700] };
  const body = document.body, CONFIG = window.vesselConfig || {};
  const asked = new URLSearchParams(location.search).get("part");
  const mine = Object.hasOwn(PARTS, asked || "") ? asked : null;
  const phone = window.matchMedia("(max-width: 760px)");
  const me = Math.random().toString(36).slice(2), base = location.pathname;
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("vessel-writer:" + base) : null;
  const say = (message) => channel?.postMessage({ from: me, ...message });
  const store = (key, value) => {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify(value));
    } catch { return null; }
  };
  const LAYOUT = "vw_parts_layout", SET = "vw_parts_set", MAIN = "vw_parts_main";
  const listeners = {};
  const on = (kind, fn) => { (listeners[kind] ||= []).push(fn); };
  const tell = (kind, ...args) => { for (const fn of listeners[kind] || []) { try { fn(...args); } catch (e) { console.error("parts:", e); } } };

  // ---- a part's own window ----
  if (mine) {
    body.classList.add("part", "part-" + mine);
    // Over plain HTTP a browser gives one site six connections for all its windows, and the writer's own page keeps five
    // of them open as streams. A part takes none, or its first request would wait for ever: the lists ask on a timer
    // anyway. The chat's window has the one the writer's page gives up while the chat is out (vesselChat.pause).
    const Stream = window.EventSource, wanted = mine === "chat" && CONFIG.relay ? CONFIG.relay + "/stream" : null;
    if (Stream) window.EventSource = function (url, options) {
      if (wanted && String(url).startsWith(wanted)) return new Stream(url, options);
      return Object.assign(new EventTarget(), { url: String(url), readyState: 0, close() {} });
    };
    document.title = `${PARTS[mine][0]} · Writer`;
    const here = () => say({ kind: "here", part: mine });
    const remember = () => store(LAYOUT, { ...store(LAYOUT), [mine]: { left: window.screenX, top: window.screenY, width: window.innerWidth, height: window.innerHeight } });
    let answered = null;
    if (channel) channel.onmessage = ({ data }) => {
      if (data.kind === "ping") here();
      else if (data.kind === "close" && data.part === mine) window.close();
      else if (data.kind === "opened") tell("opened", data.path);
      else if (data.kind === "ask" && mine === "chat") tell("ask", data.text);
      else if (data.kind === "taken" && data.to === me) answered?.();
    };
    here();
    addEventListener("pagehide", () => { remember(); say({ kind: "gone", part: mine }); });
    addEventListener("pageshow", (e) => { if (e.persisted) here(); });
    addEventListener("resize", () => { clearTimeout(remember.timer); remember.timer = setTimeout(remember, 400); });
    window.vesselParts = {
      mine, on, isOut: () => false, out: () => {}, close: () => window.close(),
      // A document chosen here opens in the writer's window. With none open, one is opened for it.
      openDocument(path) {
        const none = setTimeout(() => { answered = null; window.open(`${base}?doc=${encodeURIComponent(path)}`, "vw-main"); }, 700);
        answered = () => { clearTimeout(none); answered = null; };
        say({ kind: "open", path, to: store(MAIN) });
      },
    };
    return;
  }

  // ---- the writer's window ----
  const out = new Map(), windows = {};      // part -> when it was last heard from; the windows this page opened
  const isOut = (name) => out.has(name);
  const allowed = (name) => (name === "chat" ? !!CONFIG.relay : name === "tickets" ? !!CONFIG.tickets : name === "terminal" ? !!window.vesselDock?.allowed("terminal") : name in PARTS);
  function mark(name, away) {
    const was = isOut(name);
    if (away) out.set(name, Date.now()); else out.delete(name);
    if (was === away) return;
    body.classList.toggle("out-" + name, away);
    if (away) store(SET, [...new Set([...(store(SET) || []), name])]);
    // Closed while the writer stays open: that is putting it back, not the browser quitting.
    else setTimeout(() => { if (!isOut(name)) store(SET, (store(SET) || []).filter((n) => n !== name)); }, 2000);
    tell("change", name, away);
  }
  function openPart(name) {
    if (isOut(name)) {
      const known = windows[name] && !windows[name].closed ? windows[name] : window.open("", "vw-" + name);
      known?.focus();
      return true;
    }
    const [, width, height] = PARTS[name], at = { width, height, ...(store(LAYOUT) || {})[name] };
    const features = ["popup", ...["left", "top", "width", "height"].filter((k) => Number.isFinite(at[k])).map((k) => `${k}=${Math.round(at[k])}`)].join();
    const opened = window.open(`${base}?part=${name}`, "vw-" + name, features);
    if (!opened) { window.vesselWriter?.notify("The browser blocked the window. Allow pop-ups for this page, then try again."); return false; }
    windows[name] = opened;
    mark(name, true);
    return true;
  }
  const claim = () => store(MAIN, me);
  claim();
  addEventListener("focus", claim);
  if (channel) channel.onmessage = ({ data }) => {
    if (data.kind === "here") mark(data.part, true);
    else if (data.kind === "gone") mark(data.part, false);
    else if (data.kind === "open" && data.to === me) {
      say({ kind: "taken", to: data.from });
      window.vesselWriter?.openDoc(data.path);
    }
  };
  say({ kind: "ping" });
  setInterval(() => {
    if (!out.size || document.hidden) return;
    const asked = Date.now();
    say({ kind: "ping" });
    setTimeout(() => { for (const [name, heard] of out) if (heard < asked && !(windows[name] && !windows[name].closed)) mark(name, false); }, 1500);
  }, 4000);

  window.vesselParts = {
    mine: null, on, isOut, out: openPart, close: (name) => say({ kind: "close", part: name }),
    ask(text) { say({ kind: "ask", text }); openPart("chat"); },
  };

  // ---- the buttons: one under the document list, and the View menu's ----
  addEventListener("load", () => {
    window.vesselWriter?.onDocOpened(() => say({ kind: "opened", path: window.vesselWriter.currentPath() }));
    const label = "Open the document list in its own window";
    const button = document.createElement("button");
    button.type = "button"; button.className = "btn part-out"; button.title = button.ariaLabel = label;
    button.innerHTML = '<svg class="i"><use href="#i-out"/></svg>';
    button.addEventListener("click", () => openPart("documents"));
    document.querySelector(".docs-foot")?.append(button);      // the head has no room for another
    const menu = document.querySelector("#m-view");
    if (!menu) return;
    const before = menu.querySelector("hr"), items = {};
    const add = (text, run) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "menu-item part-item"; b.setAttribute("role", "menuitemcheckbox");
      b.innerHTML = '<svg class="i tick"><use href="#i-check"/></svg>';
      b.append(text);
      b.addEventListener("click", () => { window.vesselShell?.closeMenus(); run(); });
      before.before(b);
      return b;
    };
    const line = document.createElement("hr"), head = document.createElement("div");
    line.className = "part-item"; head.className = "menu-h part-item"; head.textContent = "In its own window";
    before.before(line, head);
    for (const name of ["tickets", "chat", "terminal", "documents"]) items[name] = add(PARTS[name][0], () => (isOut(name) ? window.vesselParts.close(name) : openPart(name)));
    // Tickets, chat and terminal go out, which leaves the list and the page together as the documents' own window. A
    // browser may let only the first through until pop-ups are allowed here; pressed again, it opens the rest.
    const rest = ["tickets", "chat", "terminal"];
    const split = add("All of these, leaving documents here", () => { for (const name of rest) if (allowed(name) && !isOut(name) && !openPart(name)) break; });
    const back = add("Bring back my windows", () => { for (const name of store(SET) || []) if (allowed(name) && !isOut(name) && !openPart(name)) break; });
    const draw = () => {
      for (const [name, b] of Object.entries(items)) { b.hidden = !allowed(name); b.setAttribute("aria-checked", String(isOut(name))); }
      split.hidden = rest.filter((name) => allowed(name) && !isOut(name)).length < 2;
      back.hidden = !(store(SET) || []).some((name) => allowed(name) && !isOut(name));
    };
    on("change", draw);
    document.querySelector('[data-menu="m-view"]')?.addEventListener("click", draw, true);
    draw();
  });
})();
