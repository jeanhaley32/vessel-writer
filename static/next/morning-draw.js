// Draws one morning: what needs the owner, the alerts and who is waiting beside the day's meetings and the tickets.
// Everything in a morning came through the assistant from mail, chat and tickets, so text is only ever set as text,
// and a link is followed only when it is http, https, slack, mailto or a document of this writer.
import { things } from "./morning-store.js?v=n2";

const DAY_PX = 58, HOUR = 36e5, SHORT = 45 * 6e4, DRAWN_AT_LEAST = 27 * 6e4;      // the last: what a meeting's box covers
const WEB = /^(https?:|slack:|mailto:)/i, DOC = /^doc:/i;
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
  if (!WEB.test(url || "")) return el("span", "", text);
  const a = el("a", "", text);
  a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
  return a;
}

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

function notes(of, { assistant }) {
  return of.length ? el("ul", "mo-notes", ...of.map((note) => el("li", "",
    el("p", "mo-note", el("b", "", "You"), " ", el("span", "", note.text)),
    note.delivered === false && !note.replies.length && el("p", "mo-undelivered",
      `Not delivered to ${assistant}. It will be found when this morning is next read.`),
    ...note.replies.map((reply) => el("p", "mo-reply", el("b", "", assistant), " ", el("span", "", reply.text)))))) : null;
}

// While some are hidden, an empty list is not said to be empty: what is private may be all there is.
const unless = (page, words) => (page.private_hidden ? "" : words);

function needs(page, how) {
  const all = things(page), put = all.filter((t) => t.mark === "tomorrow"), listed = all.filter((t) => t.mark !== "tomorrow");
  const list = el("ol", "mo-things", ...listed.map(({ item, mark, notes: said }, i) => {
    const done = mark === "done", id = item.id;
    const act = (label, verb, run) => {
      const b = button(label, `${verb}:${id}`, run);
      b.disabled = !page.latest;
      return b;
    };
    const row = el("li", done ? "mo-done" : "", el("span", "mo-rank", String(i + 1)),
      el("div", "mo-body", el("p", "mo-what", link(item.what, item.link, how.openDoc)), el("p", "mo-why", item.why),
        el("p", "mo-meta", item.due && el("span", item.urgent ? "mo-now" : "", item.due),
          el("span", "mo-quiet", sourceOf(page, item.source)?.name ?? item.source_name ?? item.source)),
        notes(said, how),
        page.latest && how.writing === id && how.composer(id)),
      el("div", "mo-acts", done ? act("Undo", "done", () => how.mark([id], "none")) : act("Done", "done", () => how.mark([id], "done")),
        !done && act("Tomorrow", "tomorrow", () => how.mark([id], "tomorrow")),
        act("Note", "note", () => how.write(id))));
    row.dataset.id = id;
    return row;
  }));
  const left = listed.filter((t) => !t.mark).length;
  const back = button("Bring back", "back", () => how.mark(put.map((t) => t.item.id), "none"));
  back.disabled = !page.latest;
  // what was being written about may have left the page with a newer morning; the words are not thrown away
  const orphan = !page.hide_private && how.writing && !listed.some((t) => t.item.id === how.writing);      // hidden is not gone
  return el("section", "mo-panel mo-needs", heading("Needs you", left ? `${left} left` : unless(page, listed.length ? "all done" : "nothing")),
    list, !listed.length && !put.length && !page.private_hidden && el("p", "mo-quiet", "Nothing needs you."),
    put.length > 0 && el("p", "mo-later", `${many(put.length, "thing")} put off until tomorrow. `, back),
    orphan && el("div", "mo-orphan", el("p", "mo-missing", "What you were writing about is no longer on this page. Your words:"), how.composer(how.writing, false)));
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
      el("b", "", link(e.title, e.link, how.openDoc)), " ", el("span", "mo-num mo-quiet", time(e.start)), e.prep && el("p", "", e.prep));
    box.style.height = Math.max(26, y_(e.to) - y_(e.from)) + "px";
    box.style.setProperty("--lane", e.lane);
    box.style.setProperty("--lanes", e.lanes);
    box.title = [e.title, e.prep].filter(Boolean).join("\n");
    place(box, y_(e.from));
    free = Math.max(free, e.to);
  }
  const now = Date.now();
  if (isoDay(new Date(now)) === date && now >= at(first) && now <= at(last)) place(el("div", "mo-nowline"), y_(now));
  const count = many(listed.length, "meeting");
  return panel(page, "today", "Today", most ? `${count}, longest gap ${long(most)}` : count, "calendar", (whole || listed.length > 0) && day);
}

function alerts(page, how) {
  const { from, to, items } = page.morning.alerts, a = Date.parse(from), b = Date.parse(to);
  const going = (item) => item.fired.find((f) => f[1] === null);
  const on = items.filter(going), off = items.filter((item) => !going(item));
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
    return el("li", "mo-tape", el("p", "", el("span", "mo-name", link(item.name, item.link, how.openDoc)), " ",
      el("span", `mo-num mo-${item.severity}-text`, open ? `on for ${long(b - Date.parse(open[0]))}`
        : item.fired.length > 1 ? `${item.fired.length} times` : long(total))), track,
      el("p", "mo-about", item.note, item.week > 3 && ` Fired ${item.week} times this week.`));
  };
  const list = (title, rows) => (rows.length ? [el("h3", "", title), el("ul", "", ...rows.map(row))] : []);
  const s = sourceOf(page, "alerts");
  return panel(page, "alerts", "Alerts", items.length ? `${on.length} going on, ${off.length} cleared` : unless(page, "0 going on, 0 cleared"), "alerts",
    items.length > 0 && el("div", "mo-axis", el("span"), el("span", "", el("span", "", time(from)), el("span", "", time(to)))),
    ...list("Still going on", on), ...list("Fired and cleared", off), !items.length && s?.ok && !page.private_hidden && el("p", "mo-quiet", "Nothing fired."));
}

const rows = (list, head, sub) => el("ul", "mo-rows", ...list.map((item) => el("li", "", el("div", "mo-head", ...head(item)), el("p", "", ...sub(item)))));

function waiting(page, how) {
  const list = [...page.morning.waiting].sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  const bad = page.morning.sources.filter((s) => !s.ok && !OWN_PANEL.includes(s.id));
  return el("section", "mo-panel mo-waiting", heading("Waiting on you", list.length ? "oldest first" : bad.length ? "not all checked" : unless(page, "nobody"), !list.length && bad.length > 0),
    ...bad.map((s) => el("p", "mo-missing", `${s.name} is missing from this list: ${s.note}.`)),
    rows(list, (i) => [el("b", "", link(i.from, i.link, how.openDoc)), el("span", "mo-num mo-quiet", long(Date.parse(page.morning.generated) - Date.parse(i.since)))],
      (i) => [i.asks, " ", el("span", "", `(${i.where})`)]));
}

function tickets(page, how) {
  const { changed, stuck } = page.morning.tickets, title = (i) => el("b", "", link(i.title, i.link, how.openDoc));
  return panel(page, "tickets", "Tickets", changed.length || stuck.length ? `${changed.length} changed, ${stuck.length} stuck` : unless(page, "0 changed, 0 stuck"), "tickets",
    changed.length > 0 && el("h3", "", "Changed since yesterday"),
    changed.length > 0 && rows(changed, (i) => [title(i), el("span", "mo-num mo-quiet", i.id)], (i) => [i.change]),
    stuck.length > 0 && el("h3", "", "Stuck"),
    stuck.length > 0 && rows(stuck, (i) => [title(i), el("span", "mo-num mo-warning-text", many(i.days, "day"))], (i) => [i.why]));
}

// The whole page for `page`, as GET /api/morning/{date} says it. `how`: assistant, today, mark(ids, mark), write(id),
// writing (the id a note is being written on), composer(id, listed), openDoc(path), go(date), hide(on).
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
  return [
    el("header", "mo-top", el("div", "", el("h1", "", longDay(date)), el("p", "", morning.summary)),
      el("nav", "mo-days", page.private_hidden > 0 && el("span", "mo-quiet mo-hidden", `${page.private_hidden} private hidden`),
        hide, go("Earlier", at + 1), go("Later", at - 1))),
    old && el("p", "mo-stale", "Today has not been filled in yet. This is ",
      days < 7 ? `${noon(date).toLocaleDateString([], { weekday: "long" })}'s page.` : `the page of ${longDay(date)}.`),
    el("ul", "mo-sources", ...morning.sources.map((s) => el("li", s.ok ? "" : "mo-failed", s.name, " ",
      el("span", s.ok ? "mo-num mo-quiet" : "", s.ok ? time(s.checked) : `not checked: ${s.note}`)))),
    el("div", "mo-pair", el("div", "mo-stack", needs(page, how), alerts(page, how), waiting(page, how)),
      el("div", "mo-stack", calendar(page, how), tickets(page, how))),
  ].filter(Boolean);      // replaceChildren would write "false"
}
