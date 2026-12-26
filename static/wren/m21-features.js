// Wren m21-features: Features, in the View menu: a switch for each part of the writer (backend/extensions/features.py).
// The choice belongs to this writer, not to one device, so the page is loaded again once it changes. A guest, a student or
// an older server gets no such list, and no menu entry.
(() => {
  const item = document.getElementById("wren-features"); if (!item) return;
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (label, cls, run) => { const b = make("button", cls, label); b.type = "button"; b.addEventListener("click", run); return b; };
  let state = null, dialog = null;

  const row = (id, label, about, on) => {
    const l = make("label", "ft-row"), box = make("input"), text = make("span", "ft-text");
    box.type = "checkbox"; box.setAttribute("role", "switch"); box.checked = on; box.name = id;
    text.append(make("b", "", label), make("span", "", about)); l.append(text, box);
    return l;
  };
  async function save() {
    const set = {};
    for (const f of state.features) { const on = dialog.querySelector(`[name="${f.id}"]`).checked; if (on !== f.on) set[f.id] = on; }
    const fresh = dialog.querySelector('[name="new"]').checked, body = { set };
    if (fresh !== state.new) body.new = fresh;
    if (!Object.keys(set).length && body.new === undefined) return dialog.close();
    try {
      const r = await fetch("api/features", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `error ${r.status}`);
      if (!Object.keys(set).length) { state = await r.json(); return dialog.close(); }
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));      // what is being typed is saved before the page goes
      await new Promise((r) => setTimeout(r, 600));
      location.reload();
    } catch (e) { dialog.querySelector(".ft-error").textContent = `Not saved: ${e.message}`; }
  }
  function open() {
    window.vesselShell?.closeMenus();
    dialog?.remove();
    dialog = make("dialog", "ft-dialog"); dialog.setAttribute("aria-labelledby", "ft-title");
    const title = make("h2", "", "Features"); title.id = "ft-title";
    const list = make("div", "ft-list");
    list.append(...state.features.map((f) => row(f.id, f.label, f.about, f.on)), make("hr"),
      row("new", "Turn on new features by themselves", "When an update adds something, it starts switched on.", state.new));
    const foot = make("div", "ft-foot"), error = make("span", "ft-error"); error.setAttribute("role", "alert");
    foot.append(error, button("Cancel", "btn", () => dialog.close()), button("Save", "btn primary", save));
    dialog.append(title, make("p", "ft-note", "What you switch off leaves this writer on every device. Nothing you made is deleted, and it comes back when you switch it on again."), list, foot);
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
    document.body.append(dialog); dialog.showModal();
  }
  item.addEventListener("click", open);
  fetch("api/features").then((r) => (r.ok ? r.json() : null)).then((s) => { if (s?.features) { state = s; item.hidden = false; } }).catch(() => {});
})();
