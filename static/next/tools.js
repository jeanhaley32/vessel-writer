// Tools: everything hosted on this machine, as the server lists it (api/resources), and Lessons. A guest or a student
// gets no list, and so no button.
const safe = (url) => {
  if (url.startsWith(":")) return `${location.protocol}//${location.hostname}${url}`;      // ":3000" is this host on that port
  return /^(javascript|data|vbscript):/i.test(url.trim()) ? "#" : url;
};

export async function setUpTools(button, dialog) {
  const items = await fetch("api/resources").then((r) => (r.ok ? r.json() : null)).then((j) => j?.resources ?? null, () => null);
  if (!items) return;
  // Lessons is reached from here, so it is here whether or not the list names it, as long as the feature is on.
  const lessons = await fetch("api/features").then((r) => r.json()).then((j) => j.features.some((f) => f.id === "lessons" && f.on), () => false);
  if (lessons && !items.some((item) => /\/lessons\/?$/.test(item.url || ""))) items.unshift({ name: "Lessons", url: "lessons", note: "play through a system, MUD style" });
  button.hidden = false;
  button.onclick = () => {
    dialog.querySelector(".grid").replaceChildren(...items.map((item) => {
      const link = Object.assign(document.createElement("a"), { href: safe(item.url || "#"), className: item.pinned ? "pinned" : "" });
      link.append(Object.assign(document.createElement("b"), { textContent: item.name }), Object.assign(document.createElement("span"), { textContent: item.note || "" }));
      return link;
    }));
    dialog.querySelector(".hint").textContent = items.length ? "Everything hosted on this machine. Each opens in this tab." : "Nothing listed. Add entries to resources.json.";
    dialog.open = true;
  };
  if (location.hash === "#tools") {      // the Lessons page's way to here
    history.replaceState(null, "", location.pathname + location.search);
    customElements.whenDefined("ui-dialog").then(() => button.click());
  }
}
