// Wren m22-status: what the assistant runs on, in the bottom bar: its model, its effort and how much of the plan
// and of the session's context is left.
// A click opens the detail and, where the server can (backend/extensions/assistantstatus.py), the lists to change them from.
(() => {
  const bar = document.querySelector(".statusbar"), slot = document.getElementById("listen-slot"); if (!bar || !slot) return;
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const AI = window.vesselConfig?.assistant || "Assistant";
  const named = (id) => state?.models?.find((m) => m.id === id)?.name?.replace(/^Claude /, "");
  const model = (id) => named(id) || short(id);
  const short = (id) => { const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id || ""); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : id || ""; };
  const EFFORT = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
  const effort = (e) => EFFORT[e] || e || "";
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString([], d - Date.now() > 20 * 3600e3 ? { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { hour: "numeric", minute: "2-digit" }); };

  const button = make("button", "sb-btn st-btn"), menu = make("div", "menu st-menu");
  button.type = "button"; button.id = "wren-status"; button.hidden = true; button.setAttribute("aria-haspopup", "dialog"); button.setAttribute("aria-expanded", "false");
  menu.hidden = true; menu.setAttribute("role", "dialog"); menu.setAttribute("aria-label", `What ${AI} is running on`);
  slot.before(button); document.body.append(menu);
  let state = null, asked = "", note = "";

  function paint() {
    const { usage = {}, context = {} } = state, week = usage.week?.left, session = usage.session?.left;
    const least = [week, session].filter((n) => n !== undefined).sort((a, b) => a - b)[0];
    button.replaceChildren(...[model(state.model), effort(state.effort), week === undefined ? "" : `${week}% left`, context.left === undefined ? "" : `${context.left}% context left`]
      .map((t, i) => t && make("span", ["st-model", "st-effort", "st-left", "st-context"][i], t)).filter(Boolean));
    button.classList.toggle("low", least !== undefined && least <= 20);
    button.classList.toggle("low-context", context.left <= 20);
    button.hidden = !button.childElementCount;
    button.title = `${AI}'s model and effort, and what is left of this week's usage and of the session's context`;
    if (!menu.hidden) fill();
  }
  function meter(label, u, under = u.resets_at ? `Renews ${when(u.resets_at)}` : "") {
    const row = make("div", "st-meter"), track = make("div", "st-track"), done = make("div", "st-fill"), head = make("div", "st-line");
    done.style.width = `${u.left}%`; row.classList.toggle("low", u.left <= 20); track.append(done);
    head.append(make("span", "", label), make("b", "", `${u.left}% left`));
    row.append(head, track, make("small", "", under));
    return row;
  }
  function choices(kind, label, values, name, now) {
    const group = make("div", "st-group"); group.append(make("div", "menu-h", label));
    const list = make("div", "st-choices"); list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", label);
    for (const v of values) {
      const b = make("button", "st-choice", name(v)); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(v === now)); b.disabled = !!asked;
      if (asked === v) b.classList.add("asked");
      b.addEventListener("click", () => v !== now && change(kind, v)); list.append(b);
    }
    group.append(list); return group;
  }
  // the newest of each family and the one in use, and the rest; the list comes newest first
  function split(ids) {
    const seen = new Set(), family = (id) => id.split("-")[1];
    const main = ids.filter((id) => (!seen.has(family(id)) && seen.add(family(id))) || id === state.model);
    return { main, earlier: ids.filter((id) => !main.includes(id)) };
  }
  function fill() {
    const { usage = {}, context = {} } = state, parts = [];
    const takes = state.models?.find((m) => m.id === state.model)?.efforts || (state.effort ? [state.effort] : []);
    if (state.models) {
      const { main, earlier } = split(state.models.map((m) => m.id));
      parts.push(choices("model", "Model", main, model, state.model));
      if (earlier.length) parts.push(choices("model", "Earlier models", earlier, model, state.model));
      if (takes.length) parts.push(choices("effort", "Effort", takes, effort, state.effort));
    }
    else parts.push(make("div", "st-line", [model(state.model), effort(state.effort)].filter(Boolean).join(", ")));
    if (note) { const n = make("p", "st-note", note); n.setAttribute("role", "status"); parts.push(n); }
    if (context.left !== undefined) parts.push(make("hr"), meter("This conversation's context", context, "When it runs out, the conversation is compacted: summed up, and carried on."));
    if (usage.week || usage.session) parts.push(make("hr"), make("div", "menu-h", "Usage"));
    if (usage.week) parts.push(meter("This week", usage.week));
    if (usage.session) parts.push(meter("This session (5 hours)", usage.session));
    menu.replaceChildren(...parts);
    const r = button.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + "px"; menu.style.bottom = innerHeight - r.top + 6 + "px";
  }
  async function change(kind, value) {
    asked = value; note = ""; fill();
    try {
      const r = await fetch("api/assistant/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [kind]: value }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `error ${r.status}`);
      state = { ...state, [kind]: value }; held = { [kind]: value, until: Date.now() + 120000 };
      note = `${kind === "model" ? model(value) : effort(value) + " effort"} from ${AI}'s next step on.`;
    } catch (e) { note = `Not changed: ${e.message}.`; }
    asked = ""; paint();
  }
  // the transcript names what the last answer used, so a change shows there only once there is a new one
  let held = {};
  async function refresh() {
    try {
      const r = await fetch("api/assistant/status"); if (!r.ok) return;
      const next = await r.json();
      if (held.until > Date.now()) for (const k of ["model", "effort"]) if (held[k]) { if (next[k] === held[k]) held = {}; else next[k] = held[k]; }
      state = next; paint();
    } catch {}
  }
  const close = () => { menu.hidden = true; note = ""; button.setAttribute("aria-expanded", "false"); };
  button.addEventListener("click", (e) => { e.stopPropagation(); if (!menu.hidden) return close(); window.vesselShell?.closeMenus(); menu.hidden = false; button.setAttribute("aria-expanded", "true"); fill(); refresh(); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !e.composedPath().includes(menu)) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { close(); button.focus(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 30000);
  refresh();
})();
