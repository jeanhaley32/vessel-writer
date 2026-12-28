// The writer's server, as the next page calls it.
export async function api(method, url, body, signal) {
  const r = await fetch(url, { method, signal, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (!r.ok) throw Object.assign(new Error((await r.text()) || String(r.status)), { status: r.status });
  return r.json();
}

// Errors go to the server's log, where they can be read without the browser's console.
export function clientLog(level, msg) {
  fetch("api/clientlog", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ level, msg: String(msg).slice(0, 1500) }) })
    .catch(() => {});
}
