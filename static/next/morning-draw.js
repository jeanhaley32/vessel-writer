// Draws one morning: what needs the owner, their open pull requests, the alerts and who is waiting beside the day's meetings and the tickets.
// Everything in a morning came through the assistant from mail, chat and tickets, so text is only ever set as text,
// and a link is followed only when it is http, https, slack, mailto, a document of this writer or a path on its address.
import { allDone, isDone, talkOf, things, three, unseen } from "./morning-store.js?v=n14";

const DAY_PX = 58, HOUR = 36e5, SHORT = 45 * 6e4, DRAWN_AT_LEAST = 27 * 6e4;      // the last: what a meeting's box covers
const WEB = /^(https?:|slack:|mailto:)/i, DOC = /^doc:/i, HERE = /^\/(?![/\\])/;      // the last: a path on this address
const OWN_PANEL = ["calendar", "tickets", "alerts"];      // a source without one of its own feeds the waiting list

export const el = (tag, className = "", ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child != null && child !== false && child !== ""));
  return node;
};

export function button(label, key, run, className = "tool boxed") {
  const node = el("button", className, label);
  node.type = "button";
  node.dataset.key = key;      // what has the focus is found again after a redraw
  node.onclick = run;
  return node;
}

export const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const noon = (date) => new Date(date + "T12:00");
export const longDay = (date) => noon(date).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
const time = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const many = (n, one, more = one + "s") => `${n} ${n === 1 ? one : more}`;
const long = (ms) => {
  const m = Math.max(0, Math.round(ms / 6e4));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h${m % 60 && h < 10 ? ` ${m % 60} min` : ""}` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

export function link(text, url, openDoc) {
  if (DOC.test(url || "")) {
    const path = url.slice(4), a = el("a", "", text);
    a.href = "?doc=" + encodeURIComponent(path);
    a.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;      // a new tab is the browser's to open
      e.preventDefault();
      openDoc(path);
    };
    return a;
  }
  if (!WEB.test(url || "") && !HERE.test(url || "")) return el("span", "", text);
  const a = el("a", "", text);
  a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
  return a;
}

// The number that is an item's for good, the same on every part. None where the server sends none.
function numbered(item, className = "mo-id") {
  if (item.no == null) return null;
  const node = el("span", className, String(item.no));
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", `Number ${item.no}`);
  return node;
}

const counted = (list) => list.filter((row) => !row.held);      // a handled row that is still in sight counts nowhere

// ---- the panels ----
function sourceOf(page, id) { return page.morning.sources.find((s) => s.id === id); }

function heading(title, aside, missing = false) { return el("h2", "", title, el("small", missing ? "mo-missing" : "", aside)); }

// A panel fed by one source says when that was not read, so that an empty one does not pass for a quiet one.
function panel(page, name, title, aside, id, ...children) {
  const s = sourceOf(page, id), failed = s && !s.ok;
  return el("section", `mo-panel mo-${name}`, heading(title, failed ? "not checked" : aside, failed),
    failed && el("p", "mo-missing", `${s.name} could not be read: ${s.note}. ${children.some(Boolean) ? "What follows may be incomplete."
      : "This panel is empty because of that, not because it is quiet."}`), ...children);
}

// ---- the conversation on a row. `ref` names it: the part, a colon, the row's id ----
const newIn = (talk) => talk.messages.filter(unseen).length;

function talkButton(how, ref, name, className) {
  const node = button("Talk", "talk:" + ref, () => how.toggle(ref), className);
  node.setAttribute("aria-label", `Talk about ${name}`);
  node.setAttribute("aria-expanded", String(how.open.has(ref)));
  return node;
}

// "3 messages" on a row that has a conversation, how many of them are new, and whether it is handled.
function line(how, ref, talk) {
  if (!talk) return null;
  const fresh = newIn(talk);
  return el("p", "mo-line", fresh > 0 && el("i", "mo-dot"),
    button(many(talk.messages.length, "message"), "count:" + ref, () => how.toggle(ref), "mo-plain"),
    fresh > 0 && el("span", "mo-new", `${fresh} new`),
    talk.handled && el("span", "mo-handled", "Handled"),
    talk.handled && button("Undo", "unhandle:" + ref, () => how.unhandle(ref), "mo-plain"));
}

function thread(how, ref, talk) {
  if (!how.open.has(ref)) return null;
  const messages = talk?.messages ?? [];
  const node = el("div", "mo-thread", ...messages.map((message, i) => {
    const mine = message.by === "owner";
    return el("div", `mo-msg mo-by-${message.by}` + (unseen(message) ? " mo-unseen" : ""),
      el("p", "", el("b", "", mine ? "You" : message.as ?? how.assistant), " ", el("span", "", message.text)),
      mine && message.delivered === false && !messages.slice(i + 1).some((m) => m.by === "assistant")
        && el("p", "mo-undelivered", `Not delivered to ${how.assistant}. It will be found when this morning is next read.`));
  }), how.composer(ref));
  node.dataset.thread = ref;
  return node;
}

// A row outside the needs: a quiet control to talk, and under the row what has been said.
function talkable(node, page, how, part, id, name) {
  const ref = `${part}:${id}`, talk = talkOf(page, part, id);
  how.drawn.add(ref);
  node.dataset.row = ref;
  node.classList.add("mo-talkable");
  node.append(...[talkButton(how, ref, name, "tool mo-talk"), line(how, ref, talk), thread(how, ref, talk)].filter(Boolean));
  return node;
}

// Rows the latest listing left out, kept for what was said on them.
function gone(page, how, part, name, body = (item) => [el("div", "mo-head", el("b", "", numbered(item), link(name(item), item.link, how.openDoc)))]) {
  const list = page.kept[part] ?? [];
  return list.length ? [el("h3", "", "No longer listed"), el("ul", "mo-rows", ...list.map((item) =>
    talkable(el("li", "", ...body(item)), page, how, part, item.id, name(item))))] : [];
}

// While some are hidden, an empty list is not said to be empty: what is private may be all there is.
const unless = (page, words) => (page.private_hidden ? "" : words);

// The day before is the morning before, which after a weekend is not yesterday.
function lastThree({ date, unfinished }) {
  const days = (noon(date) - noon(unfinished.date)) / 864e5;
  return `One of ${Math.round(days) === 1 ? "yesterday" : noon(unfinished.date).toLocaleDateString([], { weekday: "long" })}'s three`;
}

function needs(page, how) {
  const all = things(page), kept = { done: all.filter((t) => t.mark === "done"), tomorrow: all.filter((t) => t.mark === "tomorrow") };
  // One that is out of the list stays while its conversation is open, or the assistant points at it.
  const inSight = (t) => !kept[t.mark] || how.showing.has(t.mark) || how.open.has("needs:" + t.item.id) || how.brought === "needs:" + t.item.id;
  const listed = all.filter((t) => t.mark !== "tomorrow"), shown = [...listed, ...kept.tomorrow].filter(inSight);
  const list = el("ol", "mo-things", ...shown.map(({ item, mark, talk }) => {
    const done = mark === "done", off = mark === "tomorrow", id = item.id, ref = "needs:" + id;
    how.drawn.add(ref);
    const act = (label, verb, run) => {
      const b = button(label, `${verb}:${id}`, run);
      b.disabled = !page.latest;
      return b;
    };
    const row = el("li", [done && "mo-done", off && "mo-off", talk?.handled && "mo-is-handled"].filter(Boolean).join(" "), numbered(item, "mo-rank") ?? el("span", "mo-rank"),
      el("div", "mo-body", el("p", "mo-what", link(item.what, item.link, how.openDoc)), el("p", "mo-why", item.why),
        el("p", "mo-meta", off && el("b", "", "Tomorrow"), page.unfinished?.ids.includes(id) && el("b", "", lastThree(page)), item.due && el("span", item.urgent ? "mo-now" : "", item.due),
          el("span", "mo-quiet", sourceOf(page, item.source)?.name ?? item.source_name ?? item.source)),
        line(how, ref, talk),
        thread(how, ref, talk)),
      el("div", "mo-acts", done ? act("Undo", "done", () => how.mark(id, "none")) : !off && act("Done", "done", () => how.mark(id, "done")),
        off ? act("Bring back", "tomorrow", () => how.mark(id, "none")) : !done && act("Tomorrow", "tomorrow", () => how.mark(id, "tomorrow")),
        !done && !off && page.latest && act("One of today's three", "pick", () => how.pick(id)),
        !done && !off && page.latest && act("Work on this", "work", () => how.work(id)),
        talkButton(how, ref, item.what, "tool boxed")));
    row.dataset.id = id;
    row.dataset.row = ref;
    return row;
  }));
  const left = listed.filter((t) => !t.mark && !t.talk?.handled).length;
  return el("section", "mo-panel mo-needs", heading("Needs you", left ? `${left} left` : unless(page, listed.length ? "all done" : "nothing")),
    el("div", "mo-filter", filter(kept.done, "done", "Done", how), filter(kept.tomorrow, "tomorrow", "Tomorrow", how)),
    list, !shown.length && !page.private_hidden && el("p", "mo-quiet", all.length ? "Nothing left in the list." : "Nothing needs you."));
}

// Shows or hides those of one kind, and says how many there are, so that none is out of sight unnoticed.
function filter(some, kind, name, how) {
  if (!some.length) return null;
  const fresh = some.filter((t) => t.talk?.messages.some(unseen)).length, on = how.showing.has(kind);
  const node = button(`${name} ${some.length}${fresh ? `, ${fresh} new` : ""}`, "filter:" + kind, () => how.show(kind, !on), "tool boxed");
  node.setAttribute("aria-pressed", String(on));
  node.title = `${on ? "Hide" : "Show"} these`;
  return node;
}

// ---- the owner's open pull requests ----
const PR_GROUPS = [["comments", "Comments to address"], ["ready", "Ready to merge"], ["review", "Waiting on review"], ["draft", "Drafts"]];

const pullsOf = (item) => item.prs ?? [item];      // one row may stand for several

const pullLinks = (how, item) => el("p", "mo-pulls", ...pullsOf(item).map((p) => el("span", "mo-num", link(`${p.repo}#${p.number}`, p.link, how.openDoc))));

// Where a row is the same work as a need, it says how that need stands and can make it one of today's three.
function prRow(page, how, item) {
  const need = item.need && [...three(page), ...things(page)].find((t) => t.item.id === item.need);
  const chosen = !!need && page.three.some((n) => n.id === item.need), done = need?.mark === "done" || !!need?.talk?.handled, off = need?.mark === "tomorrow";
  const meta = el("p", "mo-meta", off && el("b", "", "Tomorrow"), chosen && el("b", "", "One of today's three"), done && el("span", "mo-handled", "Done"),
    item.who && el("span", "", `Whose move: ${item.who}`));
  return talkable(el("li", done ? "mo-is-done" : "",
    el("div", "mo-head", el("b", "", numbered(item), item.title), item.since && el("span", "mo-num mo-quiet", long(Date.parse(page.morning.generated) - Date.parse(item.since)))),
    pullLinks(how, item), el("p", "", item.status), el("p", "mo-step", el("b", "", "Next: "), item.next), meta.childNodes.length > 0 && meta,
    need && !chosen && !done && !off && page.latest && el("div", "mo-acts", button("One of today's three", "pr-pick:" + item.id, () => how.pick(item.need)))),
  page, how, "prs", item.id, item.title);
}

function pullRequests(page, how) {
  const list = page.morning.prs ?? [], left = gone(page, how, "prs", (i) => i.title, (i) => [el("div", "mo-head", el("b", "", numbered(i), i.title)), pullLinks(how, i)]);
  if (!list.length && !left.length) return null;
  const since = (i) => (i.since ? Date.parse(i.since) : Number.MAX_SAFE_INTEGER);
  const ul = (items) => items.length > 0 && el("ul", "mo-rows", ...items.map((item) => prRow(page, how, item)));
  const groups = PR_GROUPS.flatMap(([group, title]) => {
    const some = list.filter((i) => i.group === group).sort((a, b) => since(a) - since(b));
    if (!some.length) return [];
    if (group !== "draft") return [el("h3", "", title), ul(some)];
    // Drafts are one line until asked for. One whose conversation is open, or that the assistant points at, stays in sight.
    const on = how.showing.has("drafts"), fresh = some.filter((i) => talkOf(page, "prs", i.id)?.messages.some(unseen)).length;
    const fold = button(`${title} ${some.length}${fresh ? `, ${fresh} new` : ""}`, "fold:drafts", () => how.show("drafts", !on));
    fold.setAttribute("aria-expanded", String(on));
    return [el("h3", "", fold), ul(some.filter((i) => on || how.open.has("prs:" + i.id) || how.brought === "prs:" + i.id))];
  });
  const count = counted(list).reduce((n, i) => n + pullsOf(i).length, 0);
  return el("section", "mo-panel mo-prs", heading("Open PRs", count ? `${count} open` : "nothing"), ...groups, ...left);
}

// The owner's own links. With `how.editing` each has its controls beside it.
function links(page, how) {
  const some = page.links.length > 0;
  return el("nav", "mo-links", ...page.links.map((one) => el("span", "", link(one.name, one.link, how.openDoc),
    how.editing && button("Change", "link-change:" + one.id, () => how.askLink(one), "mo-plain"),
    how.editing && button("Remove", "link-remove:" + one.id, () => how.removeLink(one.id), "mo-plain"))),
  button("Add link", "link-add", () => how.askLink(), "mo-plain"),
  some && button(how.editing ? "Finished" : "Edit", "link-edit", () => how.edit(!how.editing), "mo-plain"));
}

// What has to be done before the day ends: three at most, which the owner marks.
function todaysThree(page, how) {
  if (!page.three || (!page.latest && !page.three.length)) return null;
  const mine = new Map(three(page).map((t) => [t.item.id, t]));
  const card = (need) => {
    if (!need.id) return el("li", "mo-quiet", "Private");
    const { id } = need, ref = "needs:" + id, { talk } = mine.get(id), done = isDone(page, need), inHand = page.focus === id;
    how.drawn.add(ref);
    const node = el("li", [done && "mo-done", inHand ? "mo-in-hand" : page.focus && "mo-aside"].filter(Boolean).join(" "),
      el("p", "mo-what", numbered(need, "mo-rank"), link(need.what, need.link, how.openDoc)), inHand && el("p", "mo-why", need.why),
      need.next && !done && el("p", "mo-step", el("b", "", "Next: "), need.next),
      line(how, ref, talk), thread(how, ref, talk),
      el("div", "mo-acts", page.latest && !talk?.handled && button(done ? "Undo" : "Done", "done:" + id, () => how.mark(id, done ? "none" : "done")),
        page.latest && !done && (inHand ? button("Put down", "work:" + id, () => how.putDown(id)) : button("Work on this", "work:" + id, () => how.work(id))),
        page.latest && !done && button("Back to the list", "back:" + id, () => how.back(id)), talkButton(how, ref, need.what, "tool boxed")));
    node.dataset.row = ref;
    return node;
  };
  return el("section", "mo-panel mo-three", heading("Today's three", page.three.length ? `${page.three.filter((need) => isDone(page, need)).length} of ${page.three.length} done` : ""),
    page.three.length ? el("ol", "mo-chosen", ...page.three.map(card)) : el("p", "mo-quiet", "Nothing chosen yet. Which three have to be done today?"),
    page.latest && allDone(page) && el("div", "mo-suggested", el("p", "", page.three.length === 3 ? "All three done." : "All done."),
      el("div", "mo-acts", button("Choose the next three", "next-three", () => how.nextThree()))),
    ...page.suggested.map((one) => el("div", "mo-suggested", el("p", "", `${how.assistant} suggests: `, el("b", "", one.what), one.why && `. ${one.why}`),
      el("div", "mo-acts", button("One of today's three", "pick-suggested:" + one.id, () => how.pick(one.id)), button("Not now", "not-now:" + one.id, () => how.notNow(one.id))))));
}

// Meetings that overlap stand side by side.
function lanes(events) {
  let group = [], ends = [], until = 0;
  const close = () => { for (const e of group) e.lanes = ends.length; group = []; ends = []; };
  for (const e of events) {
    if (e.from >= until) close();
    let lane = ends.findIndex((end) => end <= e.from);
    if (lane < 0) lane = ends.length;
    const end = Math.max(e.to, e.from + DRAWN_AT_LEAST);
    ends[lane] = end; e.lane = lane; group.push(e);
    until = Math.max(until, end);
  }
  close();
}

function calendar(page, how) {
  const { date, calendar: listed } = page.morning, [y, m, d] = date.split("-").map(Number);
  const at = (h) => new Date(y, m - 1, d, h).getTime();
  const events = listed.map((e) => ({ ...e, from: Math.max(Date.parse(e.start), at(0)), to: Math.min(Date.parse(e.end), at(24)) }))
    .filter((e) => e.to >= e.from).sort((a, b) => a.from - b.from);
  const hourOf = (t) => (t >= at(24) ? 24 : new Date(t).getHours() + new Date(t).getMinutes() / 60);
  const first = Math.min(9, ...events.map((e) => Math.floor(hourOf(e.from)))), last = Math.max(17, ...events.map((e) => Math.ceil(hourOf(e.to))));
  const y_ = (t) => ((t - at(first)) / HOUR) * DAY_PX, day = el("div", "mo-day");
  const place = (node, top) => { node.style.top = top + "px"; day.append(node); return node; };
  day.style.height = (last - first) * DAY_PX + "px";
  for (let h = first; h < last; h++) place(el("div", "mo-hour", `${h % 12 || 12}${h < 12 ? "am" : "pm"}`), y_(at(h)));
  lanes(events);
  const whole = sourceOf(page, "calendar").ok;      // or a gap is only where nothing was read
  let free = at(first), most = 0;
  for (const e of [...events, { from: at(last), edge: true }]) {
    const gap = e.from - free;
    if (whole && gap >= HOUR) { place(el("p", "mo-free", `${long(gap)} free`), y_(free) + ((gap / HOUR) * DAY_PX) / 2 - 9); most = Math.max(most, gap); }
    if (e.edge) break;
    const box = el("div", "mo-meet" + (page.hide_private && e.private ? " mo-private" : "") + (e.optional ? " mo-maybe" : "") + (e.to - e.from < SHORT ? " mo-short" : ""),
      numbered(e), el("b", "", link(e.title, e.link, how.openDoc)), " ", el("span", "mo-num mo-quiet", time(e.start)), e.prep && el("p", "", e.prep));
    box.style.height = Math.max(26, y_(e.to) - y_(e.from)) + "px";
    box.style.setProperty("--lane", e.lane);
    box.style.setProperty("--lanes", e.lanes);
    box.title = [e.title, e.prep].filter(Boolean).join("\n");
    if (e.id) {      // a hidden meeting is only its time, with none
      const talk = talkOf(page, "calendar", e.id);
      box.dataset.row = "calendar:" + e.id;
      box.classList.add("mo-boxed");
      if (talk) box.classList.add("mo-talked");
      if (talk && newIn(talk)) box.append(el("i", "mo-dot"));
      box.append(talkButton(how, "calendar:" + e.id, e.title, "mo-box-talk"));
    }
    place(box, y_(e.from));
    free = Math.max(free, e.to);
  }
  const now = Date.now();
  if (isoDay(new Date(now)) === date && now >= at(first) && now <= at(last)) place(el("div", "mo-nowline"), y_(now));
  const count = many(counted(listed).length, "meeting");
  return panel(page, "today", "Today", most ? `${count}, longest gap ${long(most)}` : count, "calendar", (whole || listed.length > 0) && day,
    talks(page, how));
}

// A box in the timeline has no room, so a meeting's conversation is under it, with the meeting's name.
function talks(page, how) {
  const about = [...[...page.morning.calendar].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)), ...(page.kept.calendar ?? [])
    .map((e) => ({ ...e, gone: true }))].filter((e) => e.id);
  const rows = about.map((e) => {
    const ref = "calendar:" + e.id, talk = talkOf(page, "calendar", e.id);
    how.drawn.add(ref);
    if (!talk && !how.open.has(ref)) return null;
    const row = el("li", "", el("p", "mo-meeting", numbered(e), el("b", "", e.title), " ", el("span", "mo-num mo-quiet", time(e.start)), e.gone && el("span", "mo-quiet", " No longer listed")),
      line(how, ref, talk), thread(how, ref, talk));
    row.dataset.row = ref;
    return row;
  }).filter(Boolean);
  return rows.length ? el("ul", "mo-talks", ...rows) : null;
}

function alerts(page, how) {
  const { from, to, items } = page.morning.alerts, a = Date.parse(from), b = Date.parse(to);
  const going = (item) => item.fired.find((f) => f[1] === null);
  const on = items.filter(going), off = items.filter((item) => !going(item));
  const [still, cleared] = [on, off].map((list) => counted(list).length);
  const row = (item) => {
    const track = el("div", "mo-track"), open = going(item);
    const total = item.fired.reduce((sum, f) => sum + (Date.parse(f[1] ?? to) - Date.parse(f[0])), 0);
    for (const f of item.fired) {
      const start = Math.min(b, Math.max(a, Date.parse(f[0]))), end = Math.max(start, Math.min(b, Date.parse(f[1] ?? to)));
      const bar = el("i", item.severity === "critical" ? "mo-critical" : "");
      bar.style.left = ((start - a) / (b - a)) * 100 + "%";
      bar.style.width = ((end - start) / (b - a)) * 100 + "%";
      bar.title = `${time(f[0])} to ${f[1] ? time(f[1]) : "now"}`;
      track.append(bar);
    }
    track.setAttribute("role", "img");
    track.setAttribute("aria-label", `fired ${many(item.fired.length, "time")}, ${long(total)} in all`);
    return talkable(el("li", "mo-tape", el("p", "", numbered(item), el("span", "mo-name", link(item.name, item.link, how.openDoc)), " ",
      el("span", `mo-num mo-${item.severity}-text`, open ? `on for ${long(b - Date.parse(open[0]))}`
        : item.fired.length > 1 ? `${item.fired.length} times` : long(total))), track,
      el("p", "mo-about", item.note, item.week > 3 && ` Fired ${item.week} times this week.`)), page, how, "alerts", item.id, item.name);
  };
  const list = (title, rows) => (rows.length ? [el("h3", "", title), el("ul", "", ...rows.map(row))] : []);
  const s = sourceOf(page, "alerts");
  return panel(page, "alerts", "Alerts", items.length ? `${still} going on, ${cleared} cleared` : unless(page, "0 going on, 0 cleared"), "alerts",
    items.length > 0 && el("div", "mo-axis", el("span"), el("span", "", el("span", "", time(from)), el("span", "", time(to)))),
    ...list("Still going on", on), ...list("Fired and cleared", off), !items.length && s?.ok && !page.private_hidden && el("p", "mo-quiet", "Nothing fired."),
    ...gone(page, how, "alerts", (i) => i.name));
}

const rows = (page, how, part, list, name, head, sub) => el("ul", "mo-rows", ...list.map((item) =>
  talkable(el("li", "", el("div", "mo-head", ...head(item)), el("p", "", ...sub(item))), page, how, part, item.id, name(item))));

function waiting(page, how) {
  const list = [...page.morning.waiting].sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  const bad = page.morning.sources.filter((s) => !s.ok && !OWN_PANEL.includes(s.id));
  return el("section", "mo-panel mo-waiting", heading("Waiting on you", list.length ? "oldest first" : bad.length ? "not all checked" : unless(page, "nobody"), !list.length && bad.length > 0),
    ...bad.map((s) => el("p", "mo-missing", `${s.name} is missing from this list: ${s.note}.`)),
    rows(page, how, "waiting", list, (i) => i.from,
      (i) => [el("b", "", numbered(i), link(i.from, i.link, how.openDoc)), el("span", "mo-num mo-quiet", long(Date.parse(page.morning.generated) - Date.parse(i.since)))],
      (i) => [i.asks, " ", el("span", "", `(${i.where})`)]), ...gone(page, how, "waiting", (i) => i.from));
}

// The other way round: what others have to do for the owner. Nothing is said where there is nothing.
function handed(page, how) {
  const list = [...(page.morning.handed ?? [])].sort((a, b) => Date.parse(a.since) - Date.parse(b.since)), left = gone(page, how, "handed", (i) => i.who);
  if (!list.length && !left.length) return null;
  return el("section", "mo-panel mo-handed", heading("Waiting on others", list.length ? "oldest first" : "nothing"),
    rows(page, how, "handed", list, (i) => i.who,
      (i) => [el("b", "", numbered(i), link(i.who, i.link, how.openDoc)), el("span", "mo-num mo-quiet", long(Date.parse(page.morning.generated) - Date.parse(i.since)))],
      (i) => [i.what, i.expected && " ", i.expected && el("span", "", `(expected ${i.expected})`)].filter(Boolean)), ...left);
}

function tickets(page, how) {
  const { changed, stuck } = page.morning.tickets, title = (i) => el("b", "", numbered(i), link(i.title, i.link, how.openDoc));
  return panel(page, "tickets", "Tickets", changed.length || stuck.length ? `${counted(changed).length} changed, ${counted(stuck).length} stuck` : unless(page, "0 changed, 0 stuck"), "tickets",
    changed.length > 0 && el("h3", "", "Changed since yesterday"),
    changed.length > 0 && rows(page, how, "tickets", changed, (i) => i.title, (i) => [title(i), el("span", "mo-num mo-quiet", i.id)], (i) => [i.change]),
    stuck.length > 0 && el("h3", "", "Stuck"),
    stuck.length > 0 && rows(page, how, "tickets", stuck, (i) => i.title, (i) => [title(i), el("span", "mo-num mo-warning-text", many(i.days, "day"))], (i) => [i.why]),
    ...gone(page, how, "tickets", (i) => i.title));
}

// The whole page for `page`, as GET /api/morning/{date} says it. `how`: assistant, today, mark(id, mark), pick(id), back(id), work(id), putDown(id), nextThree(), notNow(id), askLink(link), removeLink(id), editing, edit(on), open (the refs
// of the conversations that are unfolded), toggle(ref), composer(ref, listed), unhandle(ref), drafting(ref), openDoc(path),
// go(date, ref), hide(on), and drawn, a set this fills with the refs of the rows that are on the page.
export function drawMorning(page, how) {
  const { morning, dates, date } = page, at = dates.indexOf(date);
  const go = (label, i) => {
    const b = button(label, label.toLowerCase(), () => how.go(dates[i]));
    b.disabled = !dates[i];
    return b;
  };
  const old = page.latest && date < how.today, days = (noon(how.today) - noon(date)) / 864e5;
  const hide = button(page.hide_private ? "Show private" : "Hide private", "private", () => how.hide(!page.hide_private));
  hide.setAttribute("aria-pressed", String(page.hide_private));
  const columns = el("div", "mo-pair", el("div", "mo-stack", todaysThree(page, how), needs(page, how), pullRequests(page, how), alerts(page, how), waiting(page, how), handed(page, how)),
    el("div", "mo-stack", calendar(page, how), tickets(page, how)));
  // what was being written about may have left the page with a newer morning; the words are not thrown away. Hidden is not gone.
  const lost = page.hide_private ? [] : [...how.open].filter((ref) => how.drafting(ref) && !how.drawn.has(ref));
  return [
    ...page.damaged.map((what) => el("p", "mo-stale", `${what} cannot be read: the file is damaged. It is left as it is, and nothing can be changed there until it is put right.`)),
    el("header", "mo-top", el("div", "", el("h1", "", longDay(date)), el("p", "", morning.summary)),
      el("nav", "mo-days", page.private_hidden > 0 && el("span", "mo-quiet mo-hidden", `${page.private_hidden} private hidden`),
        hide, go("Earlier", at + 1), go("Later", at - 1))),
    links(page, how),
    old && el("p", "mo-stale", "Today has not been filled in yet. This is ",
      days < 7 ? `${noon(date).toLocaleDateString([], { weekday: "long" })}'s page.` : `the page of ${longDay(date)}.`),
    el("ul", "mo-sources", ...morning.sources.map((s) => el("li", s.ok ? "" : "mo-failed", s.name, " ",
      el("span", s.ok ? "mo-num mo-quiet" : "", s.ok ? time(s.checked) : `not checked: ${s.note}`)))),
    ...page.elsewhere.filter((other) => other.date !== date).map((other) => el("p", "mo-elsewhere", el("i", "mo-dot"),
      `New from ${how.assistant} on the page of ${longDay(other.date)}, about `,
      button(other.what || "one row", `elsewhere:${other.part}:${other.id}`, () => how.go(other.date, `${other.part}:${other.id}`), "mo-plain"))),
    ...lost.map((ref) => el("div", "mo-orphan", el("p", "mo-missing", "What you were writing about is no longer on this page. Your words:"),
      how.composer(ref, false))),
    columns,
  ].filter(Boolean);      // replaceChildren would write "false"
}
