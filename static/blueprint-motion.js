// The moving layer of a ```blueprint figure: actors walking their routes, guards' sight cones sweeping with
// them and cut by the walls at each moment, doors opening and closing, and the moments a guard sees the
// player. A plain script that typst-figures.js loads the first time a blueprint has actors in it.
//
//   vesselBlueprintMotion.attach(fig, view, motion)  draws motion over the figure's static drawing and adds
//     the controls under it (play and pause, a time scrubber marked where the player is seen, a speed);
//     returns a detach function. motion is the "motion" the server sent with the drawing (blueprint.py,
//     timeline()); nothing here comes from the SVG, which stays static and cleaned.
//
// Everything is worked out from the timeline data: an actor's position and heading are interpolated between
// its keyframes, the scene loops every motion.period seconds, and a cone is ray-cast against motion.grid
// with the doors as they are at that moment (the same stepping as blueprint.py's _cast). The server decided
// when the player is seen; the page only shows it. With prefers-reduced-motion the scene starts paused.
(() => {
  const SVG = "http://www.w3.org/2000/svg";
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const CSS = `.blueprint-motion { display: flex; flex-wrap: wrap; gap: .5em; align-items: center; margin-top: .35em; font-size: .8em; }
    .blueprint-motion button, .blueprint-motion select { font: inherit; padding: .15em .55em; border: 1px solid var(--line, currentColor); border-radius: 3px; background: none; color: inherit; cursor: pointer; }
    .blueprint-motion .bm-track { position: relative; flex: 1 1 12em; min-width: 9em; display: flex; flex-direction: column; }
    .blueprint-motion input[type=range] { width: 100%; margin: 0; }
    .blueprint-motion .bm-seen { position: relative; height: 4px; margin: 2px 0 0; }
    .blueprint-motion .bm-seen span { position: absolute; top: 0; height: 4px; border-radius: 2px; background: var(--bad, #b23a3a); }
    .blueprint-motion .bm-time { font-variant-numeric: tabular-nums; min-width: 6.5em; }
    .blueprint-motion .bm-status { flex-basis: 100%; min-height: 1.2em; }
    .blueprint-motion .bm-status.seen { color: var(--bad, #b23a3a); font-weight: 600; }`;
  function addStyle() {
    if (document.getElementById("blueprint-motion-css")) return;
    const s = document.createElement("style");
    s.id = "blueprint-motion-css";
    s.textContent = CSS;
    document.head.append(s);
  }
  const svgEl = (tag, attrs) => { const n = document.createElementNS(SVG, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
  const el = (tag, attrs, text) => { const n = document.createElement(tag); for (const k in attrs || {}) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };

  // --- the timeline maths (mirrors blueprint.py) ---
  function lerpAngle(a, b, f) { const d = ((b - a + 540) % 360) - 180; return (a + d * f + 360) % 360; }
  // [x, y, heading] of an actor at scene time t (already wrapped into the period)
  function at(keys, t) {
    if (t <= keys[0][0]) return keys[0].slice(1);
    let lo = 0, hi = keys.length - 1;
    if (t >= keys[hi][0]) return keys[hi].slice(1);
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (keys[mid][0] <= t) lo = mid; else hi = mid; }
    const [t0, x0, y0, h0] = keys[lo], [t1, x1, y1, h1] = keys[hi];
    const f = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
    return [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, lerpAngle(h0, h1, f)];
  }
  function doorOpen(door, t) { let open = !door.closed; for (const [when, state] of door.changes) if (when <= t) open = state; return open; }
  // which doors are shut at t; doors that share a list of changes (one door of many tiles) are worked out once
  function blockedAt(grid, doors, t) {
    const memo = new Map();
    const shut = (d) => { const k = (d.closed ? "c" : "o") + (d.c ?? ""); if (!memo.has(k) || d.c == null) memo.set(k, !doorOpen(d, t)); return memo.get(k); };
    const closed = new Set(doors.filter(shut).map((d) => d.x + "," + d.y));
    return (x, y) => x < 0 || y < 0 || y >= grid.length || x >= grid[0].length || grid[y][x] === "#" || closed.has(x + "," + y);
  }
  function cast(ox, oy, dx, dy, reach, blocked) {
    let tx = Math.floor(ox), ty = Math.floor(oy);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    let nx = dx ? ((tx + (dx > 0 ? 1 : 0)) - ox) / dx : Infinity, ny = dy ? ((ty + (dy > 0 ? 1 : 0)) - oy) / dy : Infinity;
    const ddx = dx ? Math.abs(1 / dx) : Infinity, ddy = dy ? Math.abs(1 / dy) : Infinity;
    for (let i = 0; i < 2 * reach + 4; i++) {
      let t;
      if (nx < ny) { t = nx; nx += ddx; tx += sx; } else { t = ny; ny += ddy; ty += sy; }
      if (t >= reach) return reach;
      if (blocked(tx, ty)) return t;
    }
    return reach;
  }
  function cone(x, y, heading, fov, reach, blocked) {
    const n = Math.max(12, Math.min(90, Math.round(fov / 2)));
    const home = [Math.floor(x), Math.floor(y)];
    const own = (tx, ty) => !(tx === home[0] && ty === home[1]) && blocked(tx, ty);
    const pts = fov >= 360 ? [] : [[x, y]];
    for (let i = 0; i <= n; i++) {
      const a = (heading - fov / 2 + fov * i / n) * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
      const d = cast(x, y, dx, dy, reach, own);
      pts.push([x + dx * d, y + dy * d]);
    }
    return pts;
  }
  const seenAt = (seen, t) => seen.filter((s) => s.from <= t && t <= s.to);

  // --- on the page ---
  function attach(fig, view, motion) {
    addStyle();
    const root = view.shadowRoot, base = root && root.querySelector("svg");
    if (!base) return () => {};
    const m = motion, u = m.unit, [vx, vy] = m.view, [ox, oy] = m.origin;
    for (const d of m.doors) d.changes = (m.changes && m.changes[d.c]) || d.changes || [];
    const P = (x, y) => [ox + (x - vx) * u, oy + (y - vy) * u];
    const pts = (list) => list.map(([x, y]) => P(x, y).map((v) => v.toFixed(2)).join(",")).join(" ");

    // the static drawing and the moving layer share one box and one viewBox
    const frame = el("div");
    Object.assign(frame.style, { position: "relative", width: "fit-content", maxWidth: "100%", margin: "0 auto" });
    base.replaceWith(frame);
    frame.append(base);
    const layer = svgEl("svg", { viewBox: base.getAttribute("viewBox"), "aria-hidden": "true" });
    Object.assign(layer.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", maxWidth: "none", pointerEvents: "none", margin: "0" });
    frame.append(layer);

    const col = (n) => m.colours[String(n)] || "#888";
    // cones under the doors under the actors, so a body is never hidden by someone's view
    const cones = svgEl("g", {}), doorsLayer = svgEl("g", {}), bodies = svgEl("g", {});
    layer.append(cones, doorsLayer, bodies);
    const doorMarks = m.doors.filter((d) => d.changes.length).map((d) => {
      const [x, y] = P(d.x, d.y);
      const r = svgEl("rect", { x: x + u * 0.08, y: y + u * 0.08, width: u * 0.84, height: u * 0.84, rx: u * 0.08, "stroke-width": 1.4, fill: "none" });
      doorsLayer.append(r);
      return [d, r];
    });
    const actors = m.actors.map((a) => {
      const c = col(a.c);
      const coneEl = a.fov ? svgEl("polygon", { fill: c, "fill-opacity": "0.16", stroke: c, "stroke-width": 0.6, "stroke-dasharray": "2 1.5" }) : null;
      const halo = svgEl("circle", { r: u * 0.55, fill: "none", stroke: col(6), "stroke-width": 1.6, visibility: "hidden" });
      const body = svgEl("circle", { r: u * 0.3, fill: c, stroke: m.colours.paper, "stroke-width": 1 });
      const nose = svgEl("line", { stroke: m.colours.paper, "stroke-width": 1.4, "stroke-linecap": "round" });
      if (coneEl) cones.append(coneEl);
      bodies.append(halo, body, nose);
      return { a, coneEl, body, nose, halo };
    });

    // controls
    const bar = el("div", { class: "blueprint-motion", role: "group", "aria-label": "Play the plan" });
    const play = el("button", { type: "button", class: "bm-play" });
    const track = el("div", { class: "bm-track" });
    const scrub = el("input", { type: "range", min: "0", max: String(m.period), step: "0.05", value: "0", "aria-label": "Time" });
    const marks = el("div", { class: "bm-seen", title: "When the player is seen" });
    for (const s of m.seen) {
      const span = el("span");
      span.style.left = (100 * s.from / m.period) + "%";
      span.style.width = Math.max(0.6, 100 * (s.to - s.from) / m.period) + "%";
      marks.append(span);
    }
    track.append(scrub, marks);
    const time = el("span", { class: "bm-time" });
    const speed = el("select", { "aria-label": "Speed" });
    for (const v of [0.5, 1, 2, 4]) { const o = el("option", { value: String(v) }, v + "\u00d7"); if (v === 1) o.selected = true; speed.append(o); }
    const status = el("div", { class: "bm-status", "aria-live": "polite" });
    bar.append(play, track, time, speed, status);
    const exports = fig.querySelector(".blueprint-exports");
    fig.insertBefore(bar, exports || null);
    bar.addEventListener("click", (e) => e.stopPropagation());     // not the full-screen viewer

    let t = 0, playing = !reduced(), last = null, raf = 0, visible = true, gone = false, io = null;
    const label = () => { play.textContent = playing ? "Pause" : "Play"; play.setAttribute("aria-pressed", String(playing)); };

    function draw() {
      for (const [d, r] of doorMarks) {
        const open = doorOpen(d, t);
        r.setAttribute("stroke", open ? col(3) : col(6));
        r.setAttribute("stroke-dasharray", open ? "2 1.5" : "none");
      }
      const blocked = blockedAt(m.grid, m.doors, t);
      const seen = seenAt(m.seen, t);
      for (const x of actors) {
        const [ax, ay, h] = at(x.a.keys, t);        // the keyframes already run the whole loop
        const [px, py] = P(ax, ay);
        x.body.setAttribute("cx", px); x.body.setAttribute("cy", py);
        x.halo.setAttribute("cx", px); x.halo.setAttribute("cy", py);
        const r = u * 0.3, hr = h * Math.PI / 180;
        x.nose.setAttribute("x1", px); x.nose.setAttribute("y1", py);
        x.nose.setAttribute("x2", px + Math.sin(hr) * r); x.nose.setAttribute("y2", py - Math.cos(hr) * r);
        if (x.coneEl) {
          x.coneEl.setAttribute("points", pts(cone(ax, ay, h, x.a.fov, x.a.range, blocked)));
          x.coneEl.setAttribute("fill-opacity", seen.some((s) => s.by === x.a.name) ? "0.4" : "0.16");
        }
        x.halo.setAttribute("visibility", seen.some((s) => s.who === x.a.name) ? "visible" : "hidden");
      }
      scrub.value = String(t);
      time.textContent = `${t.toFixed(1)} / ${m.period.toFixed(0)} s`;
      status.textContent = seen.length ? seen.map((s) => `${s.who} seen by ${s.by}`).join(", ") : (m.seen.length ? `${m.seen.length} moment${m.seen.length > 1 ? "s" : ""} seen in the loop` : "never seen");
      status.classList.toggle("seen", !!seen.length);
    }
    function tick(now) {
      raf = 0;
      if (gone || !fig.isConnected) { stop(); return; }
      if (last != null) t = (t + (now - last) / 1000 * Number(speed.value)) % m.period;
      last = now;
      draw();
      if (playing && visible) raf = requestAnimationFrame(tick);
    }
    function run() { if (!raf && playing && visible && !gone) { last = null; raf = requestAnimationFrame(tick); } }
    function stop() { gone = true; if (raf) cancelAnimationFrame(raf); raf = 0; if (io) io.disconnect(); }

    play.addEventListener("click", () => { playing = !playing; label(); if (playing) run(); });
    fig.dataset.motion = "ready";
    scrub.addEventListener("input", () => { t = Number(scrub.value); draw(); });
    if ("IntersectionObserver" in window) {      // only plays while it is on screen
      io = new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); run(); });
      io.observe(fig);
    }
    label();
    draw();
    run();
    return () => { stop(); bar.remove(); delete fig.dataset.motion; if (frame.isConnected) frame.replaceWith(base); };
  }

  window.vesselBlueprintMotion = { attach, at, cone, cast, doorOpen, blockedAt };
})();
