// Wren m13-details: small things the pinned design words or draws differently from the modules underneath. The History
// list shows "Today, 14:21", a word count and a View button for each version, and the banner over an old version reads
// as the design's; the right-click menu names its shortcut. app.js still owns the versions: this draws its list its own
// way and sends each View, Back and Restore to the buttons app.js wired. Only the Wren page loads it.

// "Today, 14:21", "Yesterday, 17:48", "Tuesday, 10:05", then "12 Nov, 10:05" (and the year when it is not this one).
function m13When(seconds, now = new Date()) {
  const at = new Date(seconds * 1000);
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysAgo = Math.round((dayStart(now) - dayStart(at)) / 86400000);
  const clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  if (daysAgo <= 0) return `Today, ${clock}`;
  if (daysAgo === 1) return `Yesterday, ${clock}`;
  if (daysAgo < 7) return `${at.toLocaleDateString("en-GB", { weekday: "long" })}, ${clock}`;
  const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${at.getFullYear() === now.getFullYear() ? day : `${day} ${at.getFullYear()}`}, ${clock}`;
}
// the banner and the status bar quote a version inside a sentence: "from today, 14:16", "from Tuesday, 10:05"
const m13InSentence = (when) => when.replace(/^(Today|Yesterday)/, (word) => word.toLowerCase());

const m13Details = () => {
  const $ = (s, el = document) => el.querySelector(s);
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const list = $("#history-list"), bar = $("#preview-bar"), label = $("#preview-label");
  if (!list || !bar || !label) return;

  // ---- History: one row per version, drawn from the rows app.js builds ----
  let viewing = null;                                   // the version the banner is about: {when}
  const wordsText = (words) => `${Number(words).toLocaleString("en-GB")} ${Number(words) === 1 ? "word" : "words"}`;

  function drawVersions() {
    const old = [...list.querySelectorAll(".vrow")];
    if (!old.length || list.querySelector(".ver")) return;
    old.forEach((row, i) => {
      const when = m13When(Number(row.dataset.at));
      const line = make("div", "ver");
      line.append(make("span", null, when));
      if (row.dataset.words !== "") line.append(make("small", null, wordsText(row.dataset.words)));
      const tag = row.querySelector(".vtag");
      if (i === 0) line.append(make("small", null, "Current"));
      else if (tag) line.append(make("small", null, "Viewing"));
      else {
        const view = make("button", "btn", "View");
        view.type = "button";
        view.addEventListener("click", () => { viewing = { when }; row.click(); });
        line.append(view);
      }
      list.append(line);
    });
  }
  new MutationObserver(drawVersions).observe(list, { childList: true });

  // ---- the banner over an old version: "Viewing the version from today, 14:16. Read only." ----
  function drawBanner() {
    if (bar.hidden || !viewing) return;
    const sentence = make("span");
    sentence.append("Viewing the version from ", make("b", null, m13InSentence(viewing.when)), ". Read only.");
    label.replaceChildren(sentence);
  }
  new MutationObserver(drawBanner).observe(bar, { attributes: true, attributeFilter: ["hidden"] });
  $("#preview-restore")?.addEventListener("click", () => { if (viewing) window.wrenDocBar?.noteRestore(m13InSentence(viewing.when)); }, true);   // before app.js restores and saves

  // ---- the right-click menu names the shortcut of Comment on this, and stays inside the window with it ----
  const ctx = $("#chat-ctx"), comment = $(".ctx-comment", ctx || document);
  if (comment) comment.append(make("kbd", null, "Ctrl Alt M"));
  if (ctx) new MutationObserver(() => {
    if (ctx.hidden) return;
    ctx.style.left = Math.max(8, Math.min(parseFloat(ctx.style.left) || 0, window.innerWidth - ctx.offsetWidth - 8)) + "px";   // panel.js allows 200px, the menu is wider
    ctx.style.top = Math.max(8, Math.min(parseFloat(ctx.style.top) || 0, window.innerHeight - ctx.offsetHeight - 8)) + "px";
  }).observe(ctx, { attributes: true, attributeFilter: ["hidden"] });
};
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", m13Details); else m13Details();
}
