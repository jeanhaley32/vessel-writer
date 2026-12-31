// What a node waits for. "needs: check-site, backup" in its block names other nodes of the page, and it can run once each of them holds.
// A node holds when its newest run passed, with the script and the values it has now, after everything it needs itself, which holds too.
// So a changed value, a changed script or an earlier step that ran again takes the pass back from all that comes after.
export const listed = (values) => [...new Set((values.get("needs") ?? "").split(",").map((n) => n.trim()).filter(Boolean))];

// { value, from }: the node's own value, else the page's, else what the action starts with.
export function inputOf(values, page, { name, default: start }) {
  if (values.has(name)) return { value: values.get(name), from: "node" };
  return page.has(name) ? { value: page.get(name), from: "page" } : { value: start, from: "action" };
}

export class Needs {
  #nodes; #page; #action; #run; #secret;

  // `nodes`: id → its block's values, `page` the page's variables, `action(id)`, `run(node)` and `secret(name)` what is known of them now.
  constructor(nodes, page, { action, run, secret }) { this.#nodes = nodes; this.#page = page; this.#action = action; this.#run = run; this.#secret = secret; }

  get ids() { return [...this.#nodes.keys()]; }
  // What a node is called on the page; two with the same action are told apart by their ids.
  title(id) {
    const run = this.#nodes.get(id)?.get("run"), title = this.#action(run)?.title ?? run;
    return !title ? id : [...this.#nodes.values()].filter((v) => v.get("run") === run).length > 1 ? `${title} (${id})` : title;
  }

  // Whether `id` is reached from `from` by what it needs.
  reaches(from, id, seen = new Set()) {
    if (seen.has(from) || !this.#nodes.has(from)) return false;
    seen.add(from);
    return listed(this.#nodes.get(from)).some((n) => n === id || this.reaches(n, id, seen));
  }

  // What is the matter with the line, in words, or "".
  wrong(id) {
    const missing = listed(this.#nodes.get(id) ?? new Map()).find((n) => !this.#nodes.has(n));
    if (missing) return `It needs ${missing}, and no node on this page has that id.`;
    return this.reaches(id, id) ? "What it needs comes back to itself, so neither could ever run." : "";
  }

  // [{ id, title, run, why }]: `why` is what still has to happen, "" when it holds.
  of(id) { return listed(this.#nodes.get(id) ?? new Map()).map((n) => ({ id: n, title: this.title(n), run: this.#run(n)?.id, why: this.#nodes.has(n) ? this.#why(n, new Set([id])) : "is not on this page" })); }

  #why(id, above) {
    if (above.has(id)) return "waits for itself";
    const values = this.#nodes.get(id), action = this.#action(values.get("run")), run = this.#run(id);
    if (!action || action.state !== "approved") return "has to be approved";
    if (!run) return "has not run yet";
    if (run.state !== "passed") return run.state === "running" ? "is running" : "failed";
    if (run.action !== action.id || run.hash !== action.hash) return "ran with an earlier script";
    if (action.inputs.some((i) => run.inputs[i.name] !== inputOf(values, this.#page, i).value)) return "ran with other values";
    if (action.inputs.some((i) => i.kind === "secret" && this.#secret(run.inputs[i.name])?.at > run.at)) return "ran before its secret was replaced";
    for (const before of listed(values)) {
      if (!this.#nodes.has(before) || this.#why(before, new Set([...above, id]))) return "waits for a step before it";
      if (this.#run(before).at > run.at) return "has to run again: a step before it did";
    }
    return "";
  }
}
