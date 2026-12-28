// The line that says whether the assistant is reading, has your edits queued or is idle, and the feed of what it is doing,
// which opens from it and stays open while you write. The feed's text is the session's own: it is put in as text.
const KIND_LABEL = { thinking: "thinks", tool: "tool", say: "says" };
const OPEN = "vw_rail_open";      // the current page's key
const KEPT = 300, NEAR_END_PX = 40, FRESH_MS = 20000, REPLAY_MS = 1500;

function make(tag, className, textContent) { return Object.assign(document.createElement(tag), { className, textContent }); }

export class ActivityLine {
  // `root` is the line, `listening` says what the assistant is doing with your edits.
  constructor(root, activity, listening, { assistant }) {
    const popover = root.querySelector("ui-popover"), rows = root.querySelector(".rows");
    const doing = root.querySelector(".doing"), dot = root.querySelector(".dot");
    const toEnd = () => { rows.scrollTop = rows.scrollHeight; };
    let restored = false, latest = null;      // the last tool it used, and when: said on the line while that is fresh

    root.querySelector("ui-popover-title").textContent = `What ${assistant} is doing`;
    root.querySelector("ui-popover-trigger button").title = `What ${assistant} is doing`;
    // neither pressing its button nor opening it (initial-focus="none") takes the cursor from the document
    root.querySelector("ui-popover-trigger button").addEventListener("mousedown", (e) => e.preventDefault());

    const show = () => {
      const now = listening.doing;
      root.hidden = !activity.offered && now === "idle";
      root.dataset.doing = now;
      const working = latest && Date.now() - latest.at < FRESH_MS ? latest.name : "";
      const text = now === "queued" ? `${assistant}: queued, waiting for you to pause`
        : now === "reading" ? `${assistant} is reading${working ? " · " + working : ""}` : working ? `${assistant} is working · ${working}` : `${assistant} is idle`;
      if (doing.textContent !== text) doing.textContent = text;      // a live region says every write
      dot.title = now === "reading" ? `Your latest edits reached ${assistant}. This clears when the turn ends, reply or not.`
        : now === "queued" ? `Waiting for you to pause before sending your edits to ${assistant}.` : "";
      popover.hidden = !activity.offered;
      root.querySelector(".conn").textContent = activity.state;
      if (activity.offered && !restored) {
        restored = true;
        if (localStorage.getItem(OPEN) === "true") popover.api.setOpen(true);
      }
    };

    // a stream that opens first replays what went before: that is the past, and is not said to be happening now
    let liveSince = 0;
    activity.addEventListener("state", () => { liveSince = activity.state === "live" ? liveSince || Date.now() : 0; });
    activity.addEventListener("state", show);
    activity.addEventListener("event", ({ detail: { event } }) => {
      // only the tool's name goes on the line: what it was given can be long, and is in the feed for whoever opens it
      if (event.kind === "tool" && event.name && liveSince && Date.now() - liveSince > REPLAY_MS) { latest = { name: event.name, at: Date.now() }; show(); setTimeout(show, FRESH_MS + 100); }
      const follow = rows.scrollHeight - rows.scrollTop - rows.clientHeight < NEAR_END_PX;
      const row = make("div", "row", "");
      row.dataset.kind = event.kind;
      row.append(make("span", "tag", event.kind === "tool" && event.name ? event.name : KIND_LABEL[event.kind] || event.kind),
        make("span", "text", event.text || ""), make("time", "", event.ts || ""));
      rows.append(row);
      while (rows.childElementCount > KEPT) rows.firstElementChild.remove();
      if (follow) toEnd();
    });
    listening.addEventListener("change", show);

    popover.addEventListener("openchange", ({ detail: { value, reason } }) => {
      if (reason !== "imperative") localStorage.setItem(OPEN, String(value));
      if (value) requestAnimationFrame(toEnd);
    });
    // it is not dismissed by writing beside it; Escape from inside it still closes it
    popover.addEventListener("dismissattempt", ({ detail: { reason } }) => {
      if (reason !== "escape-key" || !root.contains(document.activeElement)) return;
      popover.api.setOpen(false);
      localStorage.setItem(OPEN, "false");
    });
    show();
    activity.connect();
  }
}
