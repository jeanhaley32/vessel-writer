// The writer's Play button: lit while a lesson is running. One small read on
// load and when the tab comes back into view; no stream, nothing to close.
(() => {
  const btn = document.getElementById("lesson-btn");
  if (!btn) return;
  const check = () => fetch("api/lessons/status").then((r) => (r.ok ? r.json() : null)).then((s) => {
    const live = !!(s && s.active);
    btn.classList.toggle("live", live);
    btn.title = live ? `Lessons: back to ${s.title}` : "Lessons: play through a system";
  }).catch(() => {});
  check();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();
