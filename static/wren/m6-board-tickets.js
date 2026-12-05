// Wren M6: board and tickets. The board and tickets modules keep their logic; this file puts the Wren wording and the
// in-place controls on top of them: the board name typed in the tab row with its rules shown, Clear and Delete confirmed
// in the pane, and the Tickets view renamed to match the design. It reads the pages through vesselBoard and the DOM that
// board.js and tickets.js build, and replaces their native prompt, alert and confirm dialogs for the board.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const NAME = /^[A-Za-z0-9 _-]{1,24}$/, CAP = 12;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ---- board: name rules inline, confirmations in the pane ----
  const pane = $("#board-pane");
  if (pane) {
    let passing = false;       // lets one click reach board.js after the in-pane step has been answered
    const head = $(".board-head", pane);
    const del = $(".board-delete", pane);
    if (del) del.textContent = "Delete board";
    const confirmBox = mk("div", "w-confirm");
    confirmBox.hidden = true;
    const question = mk("p"), row = mk("div", "w-row");
    const cancel = mk("button", "w-btn", "Cancel"), ok = mk("button", "w-btn danger");
    cancel.type = ok.type = "button";
    row.append(cancel, ok); confirmBox.append(question, row);
    head.after(confirmBox);
    let pending = null;
    const closeConfirm = () => { confirmBox.hidden = true; pending = null; };
    cancel.addEventListener("click", closeConfirm);
    ok.addEventListener("click", () => {
      const target = pending; closeConfirm();
      if (!target) return;
      const real = window.confirm;
      window.confirm = () => true;      // board.js asks natively; the question was answered here
      passing = true;
      try { target.click(); } finally { passing = false; window.confirm = real; }
    });
    pane.addEventListener("click", (e) => {
      if (passing) return;
      const btn = e.target.closest(".board-clear, .board-delete");
      if (!btn) return;
      e.stopImmediatePropagation(); e.preventDefault();
      const name = window.vesselBoard?.board() || "main", clear = btn.classList.contains("board-clear");
      question.textContent = clear ? `Clear the board “${name}”? This cannot be undone.` : `Delete the board “${name}” and its tab? This cannot be undone.`;
      ok.textContent = clear ? "Clear board" : "Delete board";
      pending = btn; confirmBox.hidden = false; ok.focus();
    }, true);

    // New board: the name is typed where the tab will be; board.js still creates it.
    const rules = mk("p", "w-rules");
    rules.setAttribute("role", "status");
    pane.addEventListener("click", (e) => {
      if (passing) return;
      const add = e.target.closest(".board-add");
      if (!add) return;
      e.stopImmediatePropagation(); e.preventDefault();
      if (!window.vesselBoard?.path()) return;
      startName(add);
    }, true);
    function startName(add) {
      const bar = add.parentNode;
      if ($(".board-name", bar)) { $(".board-name", bar).focus(); return; }
      const input = mk("input", "board-name");
      input.maxLength = 40; input.placeholder = "Board name"; input.setAttribute("aria-label", "Name the new board");
      add.before(input);
      const names = () => (window.vesselBoard?.boards() || []).map((b) => b.name);
      const clean = () => input.value.split(/\s+/).filter(Boolean).join(" ");
      const problem = () => {
        const v = clean();
        if (!v) return "";
        if (!NAME.test(v)) return "1 to 24 letters, digits, spaces, dashes or underscores.";
        if (!names().some((n) => n.toLowerCase() === v.toLowerCase()) && names().length >= CAP) return `A document holds at most ${CAP} boards.`;
        return "";
      };
      const hint = () => { rules.textContent = problem() || `Letters, digits, spaces, - and _. Up to 24 characters. ${names().length} of ${CAP} boards.`; rules.classList.toggle("bad", !!problem()); };
      let done = false;
      const finish = (keep) => {
        if (done) return;
        const v = clean();
        if (keep && v && problem()) { hint(); return; }       // keep the field open until the name is acceptable
        done = true; rules.remove(); input.remove();
        if (!keep || !v) return;
        const real = window.prompt;
        window.prompt = () => v;        // board.js asks natively; the name was typed here and already checked
        passing = true;
        try { add.click(); } finally { passing = false; window.prompt = real; }
      };
      input.addEventListener("input", hint);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.stopPropagation(); finish(false); }
      });
      input.addEventListener("blur", () => { if (!clean()) finish(false); });
      head.after(rules); hint(); input.focus();
    }
    // a redrawn tab row (an event from another tab, a document switch) takes the open field with it
    new MutationObserver(() => { if (rules.isConnected && !$(".board-name", pane)) rules.remove(); }).observe($(".board-tabs", pane), { childList: true });
  }

  // ---- Preview: the per-table width toggle is a visible, labelled button (the styling is in the stylesheet) ----

  // ---- tickets: Wren wording on the view tickets.js builds ----
  const PRI = ["Critical", "High", "Medium", "Low", "Backlog"];
  function wording(tp) {
    for (const o of tp.querySelectorAll("option")) {
      const m = /^P(\d) \w+$/.exec(o.textContent);
      if (m && PRI[m[1]] && o.textContent !== `${PRI[m[1]]}`) o.textContent = PRI[m[1]];
    }
    for (const p of tp.querySelectorAll(".tk-pri")) { const m = /^P(\d)$/.exec(p.textContent); if (m && p.title !== PRI[m[1]]) p.title = PRI[m[1]]; }
    const reload = [...tp.querySelectorAll(".tk-head .tk-btn")].find((b) => b.textContent === "Reload");
    if (reload) { reload.textContent = "Refresh"; reload.title = "Fetch the tickets again"; }
    for (const s of tp.querySelectorAll(".tk-sorter")) if (/^Pri(?!o)/.test(s.textContent)) s.textContent = s.textContent.replace(/^Pri/, "Priority");
  }
  function watchTickets() {
    const tp = document.getElementById("tickets-pane");
    if (!tp) return false;
    let queued = false;
    new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; wording(tp); }); })
      .observe(tp, { childList: true, subtree: true, characterData: true });
    wording(tp);
    return true;
  }
  if (!watchTickets()) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchTickets);
    else new MutationObserver((_, ob) => { if (watchTickets()) ob.disconnect(); }).observe(document.body, { childList: true });
  }
})();
