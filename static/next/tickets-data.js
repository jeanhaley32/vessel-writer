// The beads tracker as the next page keeps it: the rows, the chosen ticket, how the list is narrowed and ordered, and
// every call to /api/tickets. No page element is touched here.
//
// Events: "list" when what the list shows changes, "ticket" when the chosen ticket does, "names" when the ids and titles
// do, and "failed" { message } for a call that did not get through.
import { api, clientLog } from "./api.js?v=n2";

export const STATUSES = ["open", "in_progress", "blocked", "deferred", "closed"];
export const STATUS_LABEL = { open: "Open", in_progress: "In progress", blocked: "Blocked", deferred: "Deferred", closed: "Closed" };
export const PRIORITY_LABEL = ["P0 critical", "P1 high", "P2 medium", "P3 low", "P4 backlog"];
export const TYPES = ["task", "bug", "feature", "epic", "chore", "decision"];
export const SORTS = { updated_at: "Updated", created_at: "Created", priority: "Priority", status: "Status", title: "Title", id: "Id" };

// The current page's key: both pages show, sort and lay out the list alike.
const PREFS = "vw_tickets_prefs";
const DEFAULTS = { layout: "list", sort: "updated_at", dir: "desc", statuses: ["open", "in_progress", "blocked", "deferred"] };

function stored() {
  try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; }
}

async function call(method, path, body) {
  try {
    return await api(method, "api/tickets" + path, body);
  } catch (e) {
    if (!e.status) throw new Error("could not reach the writer");
    let detail;
    try { detail = JSON.parse(e.message).detail; } catch { /* not the server's own answer */ }
    throw Object.assign(new Error(typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : `error ${e.status}`), { status: e.status });
  }
}
const at = (id, verb) => "/" + encodeURIComponent(id) + (verb ? "/" + verb : "");

export class Tickets extends EventTarget {
  rows = [];
  truncated = false;
  loaded = false;
  unreachable = false;      // the list has never arrived
  names = [];               // { id, title, status, updated_at } of every ticket, for the palette
  selected = null;          // the chosen id; `detail` is null until its text has arrived
  detail = null;
  filter = { priority: "", label: "", q: "" };
  #listing = 0;
  #writes = new Map();      // id → edits answered, so that an older read does not undo a newer edit
  #workspace = "";          // the one the list follows, as its id and label
  #home = "";               // its label, while that is still to be put on the filter
  workspaceLabel = "";      // and for as long as the list follows it: a ticket made there starts with it
  #written = 0;

  #tell(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #failed(error) { this.#tell("failed", { message: error.message }); }
  #named(rows) { this.names = rows; this.#tell("names"); }

  // ---- reading ----
  async refresh() {
    const asked = ++this.#listing, written = this.#written;
    let answer;
    try {
      answer = await call("GET", "");
    } catch (e) {
      if (asked !== this.#listing) return;
      this.unreachable = !this.loaded;
      this.#failed(e);
      this.#tell("list");
      return;
    }
    if (asked !== this.#listing) return;                     // a newer one is on its way
    if (written !== this.#written) return this.refresh();    // an edit landed meanwhile, and this may be from before it
    this.rows = answer.tickets;
    this.truncated = answer.truncated;
    this.loaded = true;
    this.unreachable = false;
    this.#dropUnusedLabel();
    this.#goHome();
    this.#named(this.rows);
    this.#tell("list");
    // the chosen ticket changed elsewhere (the CLI, say), or is gone
    const row = this.rows.find((t) => t.id === this.selected), d = this.detail;
    if (row && d && (row.updated_at !== d.updated_at || row.comment_count !== d.comments.length)) await this.#read(row.id);
    else if (this.selected && !row && !this.truncated) this.select(null);
  }

  // Ids and titles alone, a fraction of the list's bytes, for when the list itself is not on show.
  async refreshNames() {
    try { this.#named((await call("GET", "?fields=summary")).tickets); }
    catch (e) { clientLog("warn", "next: ticket names not fetched: " + e.message); }
  }

  select(id) {
    this.selected = id;
    if (this.detail?.id !== id) this.detail = null;
    this.#tell("ticket");
  }

  async open(id) {
    this.select(id);
    await this.#read(id);
  }

  async #read(id) {
    const before = this.#writes.get(id);
    try {
      const fresh = await call("GET", at(id));
      if (before === this.#writes.get(id)) this.#adopt(fresh);
    } catch (e) {
      this.#failed(e);
      if (this.selected === id && (e.status === 404 || !this.detail)) this.select(null);
      if (e.status === 404) this.refresh();
    }
  }

  // A ticket's fresh detail: the row agrees with it at once.
  #adopt(fresh) {
    const slim = { ...fresh, dependency_count: fresh.dependencies.length, dependent_count: fresh.dependents.length,
      comment_count: fresh.comments.length, search: `${fresh.description || ""}\n${fresh.notes || ""}` };
    const row = this.rows.find((t) => t.id === fresh.id);
    if (row) Object.assign(row, slim); else this.rows.unshift(slim);
    const name = this.names.find((t) => t.id === fresh.id);      // `names` may be `rows` itself, or the shorter list
    if (name) Object.assign(name, slim); else this.names.unshift(slim);
    this.#dropUnusedLabel();
    this.#tell("names");
    this.#tell("list");
    if (this.selected === fresh.id) { this.detail = fresh; this.#tell("ticket"); }
  }

  // ---- changing ----
  // Each says whether it happened. An edit answers with the ticket as it then is.
  async #write(id, method, path, body) {
    const fresh = await call(method, path, body);
    this.#writes.set(fresh.id, (this.#writes.get(fresh.id) || 0) + 1);
    this.#written++;
    this.#adopt(fresh);
    return fresh;
  }

  async #try(id, method, path, body) {
    try {
      await this.#write(id, method, path, body);
      return true;
    } catch (e) {
      this.#failed(e);
      if (this.selected === id) this.#tell("ticket");      // drawn again, so no control keeps the value that was refused
      return false;
    }
  }

  change(id, body) { return this.#try(id, "PATCH", at(id), body); }
  reopen(id) { return this.#try(id, "POST", at(id, "reopen"), {}); }
  add(id, verb, text) { return this.#try(id, "POST", at(id, verb), { text }); }      // verb: "note" or "comment"

  // bd refuses to close a ticket that open tickets still block; closing it anyway is for the person, asked by `anyway`.
  async close(id, reason, anyway, force = false) {
    const body = { ...(reason && { reason }), ...(force && { force }) };
    try {
      await this.#write(id, "POST", at(id, "close"), body);
      return true;
    } catch (e) {
      if (e.status === 409 && !force) return (await anyway(id, e.message)) && this.close(id, reason, anyway, true);
      this.#failed(e);
      return false;
    }
  }

  // A card moved to another column: closing and reopening have their own calls.
  async move(id, status, anyway) {
    const was = this.rows.find((t) => t.id === id)?.status;
    if (!was || was === status) return;
    if (status === "closed") return this.close(id, "", anyway);
    if (was === "closed" && (!(await this.reopen(id)) || status === "open")) return;
    return this.change(id, { status });
  }

  // The new ticket's id, or null.
  async create(body) {
    try {
      const made = await call("POST", "", body);
      this.#written++;
      this.selected = made.id;
      this.#adopt(made);
      return made.id;
    } catch (e) {
      this.#failed(e);
      return null;
    }
  }

  // ---- narrowing and ordering ----
  get prefs() { return { ...DEFAULTS, ...stored() }; }

  setPrefs(changes) {
    localStorage.setItem(PREFS, JSON.stringify({ ...this.prefs, ...changes }));      // the current page keeps more in there
    this.#tell("list");
  }

  narrow(changes) {
    if ("label" in changes && changes.label !== this.filter.label) this.#home = "";      // a choice by hand stands
    Object.assign(this.filter, changes);
    this.#tell("list");
  }

  // In a workspace the list starts on the tickets that carry its label, as soon as any does; `null` is no workspace.
  follow(workspace) {
    const key = workspace ? `${workspace.id} ${workspace.label}` : "";
    if (key === this.#workspace) return;      // the workspaces change for other reasons too
    this.#workspace = key;
    this.#home = workspace?.label || "";
    this.workspaceLabel = this.#home;
    this.filter.label = "";
    this.#goHome();
    this.#tell("list");
  }

  #goHome() {
    if (!this.#home || !this.labels().includes(this.#home)) return;
    this.filter.label = this.#home;
    this.#home = "";
  }

  labels() { return [...new Set(this.rows.flatMap((t) => t.labels))].sort(); }

  // A filter on a label nothing carries any more would hide everything, with no way to see why.
  #dropUnusedLabel() {
    if (this.filter.label && !this.labels().includes(this.filter.label)) this.filter.label = "";
  }

  visible() {
    const { statuses, sort, dir } = this.prefs, { priority, label } = this.filter, q = this.filter.q.trim().toLowerCase();
    const rows = this.rows.filter((t) =>
      statuses.includes(t.status)
      && (priority === "" || String(t.priority) === priority)
      && (!label || t.labels.includes(label))
      && (!q || `${t.id} ${t.title} ${t.labels.join(" ")} ${t.search || ""}`.toLowerCase().includes(q)));
    const way = dir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      let x = a[sort], y = b[sort];
      if (sort === "status") { x = STATUSES.indexOf(x); y = STATUSES.indexOf(y); }
      if (typeof x === "string") return way * x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
      return way * ((x ?? 0) - (y ?? 0)) || a.id.localeCompare(b.id);
    });
  }
}
