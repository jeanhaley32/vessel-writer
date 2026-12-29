// The writer was updated under a page that stays open: its button in the bottom bar says so, and loads the new page once
// what was typed is saved. Asked at the start, since a browser may put back an old copy, and when the server is back.
import { api } from "./api.js?v=n2";

export function watchForUpdate(button, { build, stream, documents, notice }) {
  const check = async () => {
    try { if ((await api("GET", "api/build")).build !== build) button.hidden = false; } catch { /* asked again when it is back */ }
  };
  button.onclick = async () => {
    if (documents.active && !await documents.active.settle()) { notice("Not reloaded: the document is not saved yet."); return; }
    location.reload();
  };
  stream.addEventListener("connected", check);
  check();
}
