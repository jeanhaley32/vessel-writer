// A download from the writer's export. It is fetched first and handed to the browser through a temporary link, so an
// answer that fails is said in a notice and never replaces the page.
export async function download(query, notice) {
  let file, name;
  try {
    const r = await fetch("api/export?" + query);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `error ${r.status}`);
    name = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get("Content-Disposition"))?.[1];
    file = await r.blob();
  } catch (e) { notice(`Could not download: ${e.message}`); return; }
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name ? decodeURIComponent(name) : "", hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);      // the browser reads it after the click
}
