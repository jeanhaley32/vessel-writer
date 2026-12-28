// What the assistant runs on, in the bottom bar (assistant.js), and the popover with the detail: the meters and, where
// the server can change them, the lists of models and efforts.
const EFFORT = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
const effortName = (id) => EFFORT[id] || id || "";

function shortName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id || "");
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : id || "";
}

function when(iso) {
  const at = new Date(iso);
  if (isNaN(at)) return "";
  const later = at - Date.now() > 20 * 3600e3 ? { weekday: "long", month: "short", day: "numeric" } : {};
  return at.toLocaleString([], { ...later, hour: "numeric", minute: "2-digit" });
}

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

function meter(label, { left, resets_at }, under = resets_at ? `Renews ${when(resets_at)}` : "") {
  const bar = make("ui-meter", {}, make("ui-meter-label", { textContent: label }), make("ui-meter-value", { textContent: `${left}% left` }),
    make("ui-meter-track", {}, make("ui-meter-indicator")));
  bar.setAttribute("value", left);
  return make("div", { className: left <= 20 ? "meter low" : "meter" }, bar, make("small", { textContent: under }));
}

export class AssistantStatus {
  #popover; #button; #menu; #assistant; #who; #drawn = "";

  // `root` is the ui-popover in the bottom bar.
  constructor(root, assistant, { assistant: name }) {
    this.#popover = root; this.#assistant = assistant; this.#who = name;
    this.#button = root.querySelector("ui-popover-trigger button"); this.#menu = root.querySelector("ui-popover-content");
    this.#button.title = `${name}'s model and effort, and what is left of this week's usage and of the session's context`;
    this.#menu.setAttribute("aria-label", `What ${name} is running on`);
    assistant.addEventListener("change", () => this.#paint());
    root.addEventListener("openchange", ({ detail: { value } }) => {
      if (!value) return assistant.forgetOutcome();
      this.#drawn = "";
      this.#fill();
      assistant.refresh();
    });
    assistant.start();
  }

  #model(id) { return this.#assistant.status.models?.find((m) => m.id === id)?.name?.replace(/^Claude /, "") || shortName(id); }

  #paint() {
    const status = this.#assistant.status;
    if (!status) { this.#popover.api.setOpen(false); this.#popover.hidden = true; return; }
    const { usage = {}, context = {} } = status, week = usage.week?.left, session = usage.session?.left;
    const parts = [["model", this.#model(status.model)], ["effort", effortName(status.effort)], ["left", week === undefined ? "" : `${week}% left`],
      ["context", context.left === undefined ? "" : `${context.left}% context left`]].filter(([, text]) => text);
    this.#button.replaceChildren(...parts.map(([className, textContent]) => make("span", { className, textContent })));
    this.#button.classList.toggle("low", week <= 20 || session <= 20);
    this.#button.classList.toggle("low-context", context.left <= 20);
    this.#popover.hidden = !parts.length;
    if (this.#popover.api.isOpen()) this.#fill();
  }

  // One radio list. Arrow keys only move through it: a change is typed into the assistant's terminal, so it takes a press.
  #choices(kind, label, values, name) {
    const { status, asked } = this.#assistant;
    const group = make("ui-radio-group", { ariaLabel: label }, ...values.map((value) => {
      const radio = make("ui-radio", {}, make("ui-radio-indicator"));
      radio.setAttribute("value", value);
      return make("label", { className: asked?.value === value ? "choice asked" : "choice" }, radio, name(value));
    }));
    group.setAttribute("data-kind", kind);
    if (values.includes(status[kind])) group.setAttribute("value", status[kind]);
    if (asked) group.setAttribute("read-only", "");
    group.addEventListener("valuechange", (e) => {
      e.preventDefault();      // what is checked is what the server says
      if (e.detail.reason !== "list-navigation") this.#assistant.change(kind, e.detail.value);
    });
    return [make("h3", { textContent: label }), group];
  }

  // The newest model of each family and the one in use, then the rest; the list comes newest first.
  #split(ids) {
    const seen = new Set(), family = (id) => id.split("-")[1];
    const main = ids.filter((id) => (!seen.has(family(id)) && seen.add(family(id))) || id === this.#assistant.status.model);
    return { main, earlier: ids.filter((id) => !main.includes(id)) };
  }

  #said({ kind, value, error }) {
    if (error) return `Not changed: ${error}.`;
    return `${kind === "model" ? this.#model(value) : effortName(value) + " effort"} from ${this.#who}'s next step on.`;
  }

  #fill() {
    const { status, asked, outcome } = this.#assistant;
    if (!status) return;
    const drawn = JSON.stringify([status, asked, outcome]);
    if (drawn === this.#drawn) return;      // a poll with nothing new leaves focus where it is
    this.#drawn = drawn;
    const { usage = {}, context = {}, models } = status, parts = [];
    const efforts = models?.find((m) => m.id === status.model)?.efforts || (status.effort ? [status.effort] : []);
    const model = (id) => this.#model(id);
    if (models) {
      const { main, earlier } = this.#split(models.map((m) => m.id));
      parts.push(...this.#choices("model", "Model", main, model));
      if (earlier.length) parts.push(...this.#choices("model", "Earlier models", earlier, model));
      if (efforts.length) parts.push(...this.#choices("effort", "Effort", efforts, effortName));
    } else parts.push(make("p", { className: "running", textContent: [model(status.model), effortName(status.effort)].filter(Boolean).join(", ") }));
    if (outcome) parts.push(make("p", { className: "note", role: "status", textContent: this.#said(outcome) }));
    const compacted = "When it runs out, the conversation is compacted: summed up, and carried on.";
    if (context.left !== undefined) parts.push(make("hr"), meter("This conversation's context", context, compacted));
    if (usage.week || usage.session) parts.push(make("hr"), make("h3", { textContent: "Usage" }));
    if (usage.week) parts.push(meter("This week", usage.week));
    if (usage.session) parts.push(meter("This session (5 hours)", usage.session));

    const at = this.#menu.contains(document.activeElement) && document.activeElement.closest("ui-radio");
    const focused = at && [at.closest("ui-radio-group").dataset.kind, at.getAttribute("value")];
    if (at) this.#menu.focus();      // taking the focused element away would take focus out of the popover, and close it
    this.#menu.replaceChildren(...parts);
    if (focused) requestAnimationFrame(() => this.#menu.querySelector(`ui-radio-group[data-kind="${focused[0]}"] ui-radio[value="${focused[1]}"]`)?.focus());
  }
}
