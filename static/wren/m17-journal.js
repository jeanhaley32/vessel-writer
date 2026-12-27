// Wren m17-journal: the Today button. It opens the day's page, journal/2026/2026-12-25.md, making it the first time, and
// offers to bring forward what the last page left open: those tasks are marked as moved there and written into today.
(() => {
  const FOLDER = "journal";
  const pad = (n) => String(n).padStart(2, "0");
  const DAY = /^journal\/\d{4}\/(\d{4}-\d{2}-\d{2})\.md$/;
  const json = async (url, options) => { const r = await fetch(url, options); if (!r.ok) throw Object.assign(new Error(`error ${r.status}`), { status: r.status }); return r.json(); };
  const send = (method, url, body) => json(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const read = (path) => json("api/doc?collab=1&path=" + encodeURIComponent(path));
  let busy = false;

  async function today() {
    const writer = window.vesselWriter;
    if (!writer || busy) return;
    busy = true;
    try {
      const now = new Date(), date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, path = `${FOLDER}/${now.getFullYear()}/${date}.md`;
      const pages = (await json("api/structure?all=1")).documents.map((d) => d.path);
      window.vesselShell?.go.documents();
      if (!pages.includes(path)) {
        await send("POST", "api/mkdir", { path: `${FOLDER}/${now.getFullYear()}` });
        const heading = now.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
        await send("PUT", "api/doc", { path, title: heading, content: `# ${heading}\n\n- [ ] ` });
      }
      await writer.openDoc(path);
      writer.reveal?.(path);
      const last = pages.filter((p) => DAY.test(p) && DAY.exec(p)[1] < date).sort().pop();
      if (last) offer(last, path, date);
    } catch (e) { window.vesselWriter?.notify?.(`Could not open today's page: ${e.message}`); }
    finally { busy = false; }
  }

  async function offer(last, path) {
    const { takeOpen } = await import("../bujo.js?v=cf1");
    const n = takeOpen((await read(last)).content).moved.filter((l) => /^\s*[-*+] \[/.test(l)).length;
    if (!n) return;
    const day = new Date(DAY.exec(last)[1] + "T12:00").toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" });
    window.vesselWriter.notify(`${n} unfinished ${n === 1 ? "task" : "tasks"} from ${day}.`, "Bring forward", async () => {
      try {
        const base = (await read(last)).content, { moved, left } = takeOpen(base);     // read again: it may have changed while the question was up
        if (!moved.length) return;
        if (window.vesselWriter.currentPath() !== path || !window.vesselWriter.append(moved.join("\n") + "\n")) return window.vesselWriter.notify("Open today's page first, then try again.");
        await send("PUT", "api/doc", { path: last, content: left, base, external: true });
      } catch (e) { window.vesselWriter.notify(`The tasks are in today, but ${last} was not marked: ${e.message}`); }
    }, 20000);
  }

  function mount() {
    let bar = document.querySelector(".ws-bar");
    if (!bar) {                                            // the workspace picker, which it sits beside, is switched off
      bar = document.createElement("div"); bar.className = "ws-bar"; document.querySelector(".docs-head")?.before(bar);
    }
    const b = document.createElement("button");
    b.type = "button"; b.id = "wren-today"; b.className = "ws-pick ws-today"; b.textContent = "Today"; b.title = "Open today's journal page";
    b.addEventListener("click", today);
    bar.append(b);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
  window.vesselJournal = { today };
})();
