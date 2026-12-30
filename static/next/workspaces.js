// The workspace picker over the document list, the chosen workspace's links, and the dialogs that change a workspace.
// What a workspace is and where it is kept is in workspace-store.js.
const EVERYTHING = "-";      // the picker's value for no workspace

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
function withValue(el, value) { el.setAttribute("value", value); return el; }
const titleOf = (path) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

export class WorkspacePicker {
  #store; #bar; #menu; #links; #empty; #choose; #confirm; #addMenu; #ask; #notice; #tickets; #code;

  // els: bar, menu, links, empty, choose (the "what's in it" dialog), confirm (the delete question), addMenu
  // `code`: whether there is a VS Code here, which a workspace can have a folder for.
  constructor(store, els, { ask, notice, tickets, code }) {
    this.#store = store; this.#ask = ask; this.#notice = notice; this.#tickets = tickets; this.#code = code;
    this.#bar = els.bar; this.#menu = els.menu; this.#links = els.links; this.#empty = els.empty;
    this.#choose = els.choose; this.#confirm = els.confirm; this.#addMenu = els.addMenu;
    store.addEventListener("changed", () => this.#draw());
    this.#menu.addEventListener("action", (e) => this.#run(e.detail.value));
    this.#empty.querySelector("button").onclick = () => this.choose();
    this.#addMenu.addEventListener("action", (e) => this.#add(this.#addMenu.api.getPayload(), e.detail.value));
    this.#confirm.addEventListener("openchange", (e) => { if (!e.detail.value && e.detail.returnValue === "confirm") this.#delete(); });
    this.#choose.querySelector("input").addEventListener("input", () => this.#fillChoices());
    this.#draw();
  }

  #try(what, work) { return work().catch((e) => this.#notice(`${what}: ${reason(e)}`)); }

  #draw() {
    const store = this.#store, now = store.current, content = this.#menu.querySelector("ui-menu-content");
    this.#menu.hidden = !store.usable;      // the line it is on has other things too
    this.#bar.querySelector(".ws-name").textContent = now ? now.name : "Everything";
    this.#bar.classList.toggle("on", !!now);
    const group = make("ui-menu-radio-group", { ariaLabel: "Workspace" });
    group.setAttribute("value", store.chosen || EVERYTHING);
    for (const [value, name] of [[EVERYTHING, "Everything"], ...store.list.map((w) => [w.id, w.name])]) {
      group.append(withValue(make("ui-menu-radio-item", {}, make("ui-menu-item-indicator"), name), value));
    }
    group.addEventListener("valuechange", (e) => queueMicrotask(() => {
      store.choose(e.detail.value === EVERYTHING ? "" : e.detail.value);
      this.#menu.open = false;      // a press in VS Code's frame is not seen here, and would leave it open over it
    }));
    const parts = [group, make("ui-menu-separator"), withValue(make("ui-menu-item", {}, "New workspace…"), "new")];
    if (now) {
      parts.push(make("ui-menu-separator"), make("ui-menu-group", {}, make("ui-menu-group-label", {}, now.name),
        withValue(make("ui-menu-item", {}, "Choose what's in it…"), "choose"),
        withValue(make("ui-menu-item", {}, "Add a link…"), "link"),
        ...(this.#tickets ? [withValue(make("ui-menu-item", {}, "Ticket label…"), "label")] : []),
        ...(this.#code ? [withValue(make("ui-menu-item", {}, "Code folder…"), "root")] : []),
        withValue(make("ui-menu-item", {}, "Rename…"), "rename"),
        withValue(Object.assign(make("ui-menu-item", {}, "Delete workspace…"), { destructive: true }), "delete")));
    }
    content.replaceChildren(...parts);
    this.#links.replaceChildren(...store.links.map((l) => make("a", { href: l.url, target: "_blank", rel: "noopener", textContent: l.label })));
    this.#empty.hidden = !now || now.items.length > 0;
  }

  async #run(action) {
    const store = this.#store, now = store.current;
    if (action === "new") return this.create();
    if (action === "choose") return this.choose();
    if (action === "delete") {
      this.#confirm.querySelector("ui-alert-dialog-title").textContent = `Delete “${now.name}”?`;
      this.#confirm.open = true;
      return;
    }
    const asked = await this.#ask({
      link: { title: "Add a link", action: "Add", fields: [{ label: "Web address" }, { label: "Name" }] },
      label: { title: "Ticket label", hint: "Tickets with this label are shown.", action: "Save", fields: [{ label: "Label", value: now.label }] },
      root: { title: `Code folder of ${now.name}`, hint: "The folder VS Code opens for this workspace. Take it out for none.", action: "Save",
        fields: [{ label: "Folder, like ~/project", value: now.root ?? "" }], optional: true },
      rename: { title: "Rename workspace", action: "Rename", fields: [{ label: "Name", value: now.name }] },
    }[action]);
    if (!asked) return;
    const [first, second] = asked;
    await this.#try("Not changed", () => store.change({
      link: { add: { kind: "link", url: /^(https?:\/\/|\/)/.test(first) ? first : "https://" + first, label: second || first } },
      label: { label: first },
      root: { root: first },
      rename: { name: first },
    }[action]));
  }

  setRoot() { return this.#run("root"); }

  // A new workspace, with `seed` (a folder or document) in it if given; it is then the one chosen.
  async create(seed) {
    const asked = await this.#ask({ title: "New workspace", action: "Create", fields: [{ label: "Name" }] });
    if (!asked) return;
    await this.#try("Not created", async () => {
      const made = await this.#store.create(asked[0], seed ? [seed] : []);
      this.#store.choose(made.id);
      if (!seed) this.choose();
    });
  }

  #delete() {
    const { current } = this.#store;
    if (current) this.#try("Not deleted", () => this.#store.remove(current.id));
  }

  // ---- what is in it: every folder and document, ticked or not, with a filter ----
  #all = [];
  async choose() {
    const list = await fetch("api/structure").then((r) => r.json()).catch(() => null);
    if (!list) { this.#notice("The documents could not be read."); return; }
    const folders = new Set(list.folders);
    for (const { path } of list.documents) for (let p = path; p.includes("/");) { p = p.slice(0, p.lastIndexOf("/")); folders.add(p); }
    this.#all = [...[...folders].sort().map((path) => ({ kind: "folder", path })), ...list.documents.map(({ path }) => ({ kind: "doc", path })).sort((a, b) => a.path.localeCompare(b.path))];
    this.#choose.querySelector("ui-dialog-title").textContent = `What's in ${this.#store.current.name}`;
    this.#choose.querySelector("input").value = "";
    this.#fillChoices();
    this.#choose.open = true;
  }

  #fillChoices() {
    const store = this.#store, q = this.#choose.querySelector("input").value.trim().toLowerCase().replace(/\s*\/\s*/g, "/");      // as typed, or as shown
    const shown = this.#all.filter((i) => (q ? i.path.toLowerCase().includes(q) : i.kind === "folder" || store.has(i))).slice(0, 200);
    const row = (i, label) => {
      const box = make("input", { type: "checkbox", checked: store.has(i) });
      box.onchange = () => this.#try("Not changed", () => store.change(box.checked ? { add: i } : { remove: i })).then(() => { box.checked = store.has(i); });
      return make("label", {}, box, make("span", { className: i.kind }, label));
    };
    this.#choose.querySelector(".choices").replaceChildren(
      ...(q ? [] : store.links.map((l) => row(l, l.label))),
      ...shown.map((i) => row(i, (i.kind === "folder" ? i.path + "/" : i.path.replace(/\.md$/, "")).replace(/\//g, " / "))));
  }

  // ---- for the list's row menu ----
  // What the menu offers for a row: { label, run(anchor) }, or null where there are no workspaces.
  entryFor(row) {
    const store = this.#store, now = store.current;
    if (!store.usable) return null;
    if (now && store.has(row)) return { label: `Remove from ${now.name}`, run: () => this.#try("Not changed", () => store.change({ remove: row })) };
    return { label: "Add to workspace…", run: (anchor) => {
      this.#addMenu.querySelector("ui-menu-content").replaceChildren(make("ui-menu-group-label", {}, `Add “${titleOf(row.path)}” to`),
        ...store.list.map((w) => withValue(make("ui-menu-item", {}, w.name), w.id)), withValue(make("ui-menu-item", {}, "A new workspace…"), "new"));
      this.#addMenu.api.open({ payload: row, anchor });
    } };
  }

  #add(row, id) {
    if (id === "new") return this.create(row);
    const name = this.#store.list.find((w) => w.id === id)?.name;
    return this.#try("Not added", () => this.#store.change({ add: row }, id).then(() => this.#notice(`Added to ${name}`)));
  }
}

function reason(e) {
  try { return JSON.parse(e.message).detail; } catch { return e.message; }
}
