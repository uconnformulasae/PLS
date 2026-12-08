/* Race (Phase 7): ghost race of up to four cars on one event, each driven along its own simulated lap
   (time t and distance s along the centre line, from the lap simulation; the same line for every car, so the
   race shows where one car gains on the other, not a racing line). Entrants: your last run, the baseline, and any
   car in the Garage (simulated on demand). shell.js shows RACE.page() for the Race section. */
const RACE = (() => {
  const COLORS = ["#ee6921", "#e8edf6", "#2dd4bf", "#7c9cff"];
  const SPEED = ["#6d5cf6", "#3b82f6", "#2dd4bf", "#a3e635", "#facc15", "#f97316", "#ef4444"];
  const st = { event: "autocross", picks: ["@run", "@base"], speed: 1, t: 0, playing: false, cam: "track", cache: {}, garage: null, busy: null };
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------- entrants
  async function garage() {
    if (st.garage) return st.garage;
    const out = [];
    try { const packs = typeof CATALOG !== "undefined" ? await CATALOG.load() : {};
      for (const p of Object.values(packs)) for (const c of p.cars) if (c.sim !== false) out.push({ k: `${p.team.id}/${c.id}`, name: `${c.name}`, team: p.team.name, base: c.base, overrides: c.overrides || {} }); } catch (e) { /* optional */ }
    return (st.garage = out);
  }
  function options() {
    const o = [{ k: "@run", name: S.car === "ev" ? "Your car (last run)" : "Your car (last run)", base: S.car }, { k: "@base", name: S.car === "ev" ? "CT-17 EV baseline" : "CT-17 IC baseline", base: S.car }];
    for (const g of st.garage || []) o.push({ k: g.k, name: `${g.team} · ${g.name}`, base: g.base, g });
    return o;
  }
  /* lap of an entrant for the event: {name, base, L (lap), events} or a promise while it is simulated */
  function entrant(k) {
    const ev = st.event, key = `${k}|${S.car}|${ev}`;
    if (k === "@base") { const b = S.base[S.car]; return b && b.laps[ev] ? { name: options()[1].name, base: S.car, L: b.laps[ev], events: b.events } : null; }
    if (k === "@run") { const r = R(); return r && r.laps[ev] ? { name: Object.keys(S.applied[S.car]).length ? "Your car (last run)" : "Your car (= baseline, nothing changed yet)", base: S.car, L: r.laps[ev], events: r.events } : null; }
    if (st.cache[key]) return st.cache[key];
    const g = (st.garage || []).find((x) => x.k === k); if (!g) return null;
    st.cache[key] = call("run", [g.base, g.overrides, [ev], false]).then((r) => (st.cache[key] = { name: `${g.team} · ${g.name}`, base: g.base, L: r.laps[ev], events: r.events }),
      (e) => (st.cache[key] = { name: g.name, error: String(e.message || e) }));
    return st.cache[key];
  }

  // ---------------------------------------------------------------- lap maths
  const bsearch = (a, x) => { let lo = 0, hi = a.length - 1; if (x <= a[0]) return 0; if (x >= a[hi]) return hi - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; a[m] <= x ? (lo = m) : (hi = m); } return lo; };
  function at(L, key, along, x) { const a = L.channels[along], i = bsearch(a, x), f = Math.max(0, Math.min(1, (x - a[i]) / ((a[i + 1] - a[i]) || 1))); const v = key === "x" || key === "y" ? L[key] : L.channels[key]; return v[i] + (v[i + 1] - v[i]) * f; }
  function stateAt(L, t) { const T = L.channels.t, tt = Math.min(t, T[T.length - 1]); const i = bsearch(T, tt);
    const x = at(L, "x", "t", tt), y = at(L, "y", "t", tt), j = Math.min(i + 2, L.x.length - 1), k0 = Math.max(0, i - 1);
    return { x, y, s: at(L, "s", "t", tt), v: at(L, "v", "t", tt), hd: Math.atan2(L.y[j] - L.y[k0], L.x[j] - L.x[k0]), done: t >= T[T.length - 1] }; }
  const lapTime = (L) => L.channels.t[L.channels.t.length - 1];
  const speedCol = (f) => { f = Math.max(0, Math.min(1, f)) * (SPEED.length - 1); const i = Math.min(SPEED.length - 2, Math.floor(f)), u = f - i, h = (s) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16)), a = h(SPEED[i]), b = h(SPEED[i + 1]); return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * u)).join(",")})`; };

  // ---------------------------------------------------------------- page
  const ev0 = () => st.event;
  let view = null;
  function page() {
    if (!S.data[S.car]) return el("div", { class: "muted" }, "Loading…");
    if (!st.garage) garage().then(() => { if (S.page === "race") render(); });
    const evs = Object.keys(R().laps).filter((e) => R().laps[e] && !R().laps[e].error && R().laps[e].x);
    if (!evs.includes(st.event)) st.event = evs.includes("autocross") ? "autocross" : evs[0];
    const opts = options();
    if (st.garage) st.picks = st.picks.filter((k) => opts.some((o) => o.k === k)).slice(0, 4);   // keep Garage picks until the Garage has loaded

    const evSel = el("div", { class: "rc-seg" }, evs.map((e) => el("button", { class: e === st.event ? "on" : "", onclick: () => { st.event = e; st.t = 0; st.playing = false; render(); } }, EVENT_NAMES[e])));
    const slots = el("div", { class: "rc-slots" }, [0, 1, 2, 3].map((i) => {
      const s = el("select", { "aria-label": `Car ${i + 1}`, onchange: () => { const v = s.value; if (v) st.picks[i] = v; else st.picks.splice(i, 1); st.picks = st.picks.filter(Boolean); st.t = 0; st.playing = false; render(); } },
        el("option", { value: "" }, i < 2 ? "—" : "add a car…"), opts.map((o) => el("option", { value: o.k }, o.name + (o.base !== S.car ? ` (${o.base.toUpperCase()})` : ""))));
      s.value = st.picks[i] || ""; if (i > st.picks.length) s.disabled = true;
      return el("label", { class: "rc-slot", style: `--c:${COLORS[i]}` }, el("i", {}), s);
    }));

    const cv = el("canvas", { class: "rc-canvas", "aria-label": "Race on the track map" }), hud = el("div", { class: "rc-hud" }), board = el("div", { class: "rc-board" });
    const play = el("button", { class: "btn primary small rc-play" }, "Play"), restart = el("button", { class: "btn ghost-light small" }, "Restart");
    const spd = el("div", { class: "rc-seg small" }, [0.5, 1, 2, 4, 8].map((x) => el("button", { class: x === st.speed ? "on" : "", onclick: (e) => { st.speed = x; spd.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, x + "×")));
    const cam = el("div", { class: "rc-seg small" }, [["track", "Whole track"], ["follow", "Follow the leader"]].map(([k, t]) => el("button", { class: k === st.cam ? "on" : "", onclick: (e) => { st.cam = k; cam.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, t)));
    const scrub = el("input", { type: "range", min: 0, max: 1000, value: 0, class: "rc-scrub", "aria-label": "Race time" }), clock = el("span", { class: "rc-clock" }, "0.00 s");
    const chart = plotDiv("rc-chart"), cursor = el("div", { class: "rc-cursor" }), chartWrap = el("div", { class: "rc-chartwrap" }, chart, cursor);
    const status = el("div", { class: "rc-status" });

    const root = el("section", { class: "panel bp race" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
      el("div", { class: "rc-top" }, el("div", {}, el("span", { class: "kicker" }, "Race · ghost cars on one lap"), el("h2", {}, "Race your build")), evSel),
      slots, status,
      el("div", { class: "rc-stage" }, el("div", { class: "rc-track" }, cv, hud), board),
      el("div", { class: "rc-controls" }, play, restart, el("span", { class: "lbl" }, "Speed"), spd, el("span", { class: "lbl" }, "Camera"), cam, scrub, clock),
      chartWrap,
      el("p", { class: "rc-note" }, "Each car is its own lap simulation along the event's centre line: the race shows where one car gains on another (braking, cornering, traction, top speed), not a racing line. Gaps under 0.1 % of the lap are inside the model's resolution and are called too close to call."));

    // load the entrants, then start the view
    const ents = st.picks.map((k) => entrant(k));
    const pending = ents.filter((e) => e && typeof e.then === "function");
    if (pending.length) { status.textContent = "Simulating the Garage cars on this event…"; Promise.all(pending).then(() => { if (S.page === "race") render(); }); }
    const ready = ents.map((e, i) => (e && !e.then && !e.error && e.L && e.L.x ? Object.assign({ c: COLORS[i] }, e) : null));
    const errs = ents.filter((e) => e && e.error);
    if (errs.length) status.textContent = errs.map((e) => `${e.name}: ${e.error}`).join(" · ");
    // cars on a different track for this event (IC and EV endurance laps differ) cannot share the map
    const len = (e) => e.L.channels.s[e.L.channels.s.length - 1], ref0 = ready.find(Boolean);
    const cars = ready.filter((e) => e && Math.abs(len(e) - len(ref0)) <= 0.01 * len(ref0));
    const off = ready.filter((e) => e && !cars.includes(e));
    if (off.length) status.textContent = `Not in this race: ${off.map((e) => `${e.name} (its ${EVENT_NAMES[ev0()]} lap is ${len(e).toFixed(0)} m, car 1's is ${len(ref0).toFixed(0)} m)`).join(", ")}.`;
    if (view) view.stop();
    view = cars.length ? start(cars, { cv, hud, board, play, restart, scrub, clock, chart, cursor }) : null;
    if (!cars.length && !pending.length) status.textContent = "Pick at least one car.";
    return root;
  }

  // ---------------------------------------------------------------- the animation
  function start(cars, ui) {
    const ref = cars[0].L, T = Math.max(...cars.map((c) => lapTime(c.L)));
    const xs = ref.x, ys = ref.y, vmax = Math.max(...cars.map((c) => Math.max(...c.L.channels.v))), vmin = Math.min(...cars.map((c) => Math.min(...c.L.channels.v)));
    const bb = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const trail = cars.map(() => []);
    let raf = 0, last = 0, alive = true, ctx = ui.cv.getContext("2d"), W = 0, H = 0, dpr = 1;
    const camNow = { cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, sc: 1 };

    const size = () => { const r = ui.cv.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); W = r.width; H = r.height; ui.cv.width = W * dpr; ui.cv.height = H * dpr; };
    const ro = new ResizeObserver(() => { size(); draw(); }); ro.observe(ui.cv);

    function camera(states) {
      const fit = Math.min((W - 40) / ((bb.x1 - bb.x0) || 1), (H - 40) / ((bb.y1 - bb.y0) || 1));
      let target = { cx: (bb.x0 + bb.x1) / 2, cy: (bb.y0 + bb.y1) / 2, sc: fit };
      if (st.cam === "follow") { const lead = states.reduce((a, b) => (b.s > a.s ? b : a), states[0]); target = { cx: lead.x, cy: lead.y, sc: Math.max(fit, Math.min(W, H) / 60) }; }
      const k = reduced() ? 1 : 0.12;
      camNow.cx += (target.cx - camNow.cx) * k; camNow.cy += (target.cy - camNow.cy) * k; camNow.sc += (target.sc - camNow.sc) * k;
      return (x, y) => [W / 2 + (x - camNow.cx) * camNow.sc, H / 2 - (y - camNow.cy) * camNow.sc];
    }

    function draw() {
      if (!W) return;
      const states = cars.map((c) => stateAt(c.L, st.t)), P = camera(states);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // blueprint ground
      ctx.fillStyle = "#000e2f"; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(255,255,255,.045)"; ctx.lineWidth = 1;
      const g = 10 * camNow.sc, [ox, oy] = P(0, 0);
      if (g > 6) { for (let x = ((ox % g) + g) % g; x < W; x += g) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); } for (let y = ((oy % g) + g) % g; y < H; y += g) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); } }
      // track ribbon (3 m wide), edges and centre line
      const path = () => { ctx.beginPath(); xs.forEach((x, i) => { const [a, b] = P(x, ys[i]); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); };
      ctx.lineJoin = ctx.lineCap = "round";
      path(); ctx.strokeStyle = "rgba(255,255,255,.16)"; ctx.lineWidth = Math.max(6, 4.2 * camNow.sc); ctx.stroke();
      path(); ctx.strokeStyle = "#0b1d48"; ctx.lineWidth = Math.max(4, 3.6 * camNow.sc); ctx.stroke();
      path(); ctx.setLineDash([4, 6]); ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
      // start / finish
      { const [a, b] = P(xs[0], ys[0]), hd = Math.atan2(ys[3] - ys[0], xs[3] - xs[0]), w = Math.max(8, 2.4 * camNow.sc);
        ctx.save(); ctx.translate(a, b); ctx.rotate(-hd + Math.PI / 2); for (let i = -3; i < 3; i++) { ctx.fillStyle = i % 2 ? "#fff" : "#000e2f"; ctx.fillRect(i * w / 3, -3, w / 3, 6); } ctx.restore(); }
      // trails (speed coloured) and cars
      states.forEach((s, i) => {
        const tr = trail[i]; if (!tr.length || tr[tr.length - 1].t < st.t - 1e-6) tr.push({ x: s.x, y: s.y, v: s.v, t: st.t }); while (tr.length && tr[0].t < st.t - 2.5) tr.shift(); if (tr.length && tr[tr.length - 1].t > st.t) tr.length = 0;
        for (let j = 1; j < tr.length; j++) { const [a, b] = P(tr[j - 1].x, tr[j - 1].y), [c, d] = P(tr[j].x, tr[j].y); ctx.strokeStyle = speedCol((tr[j].v - vmin) / ((vmax - vmin) || 1)); ctx.globalAlpha = j / tr.length; ctx.lineWidth = Math.max(2, 0.9 * camNow.sc); ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); }
        ctx.globalAlpha = 1;
        const off = (i - (cars.length - 1) / 2) * 0.9, [a, b] = P(s.x - Math.sin(s.hd) * off, s.y + Math.cos(s.hd) * off), L = Math.max(10, 2.9 * camNow.sc), Wd = L * 0.48;   // side by side across the track, so level cars are both visible
        ctx.save(); ctx.translate(a, b); ctx.rotate(-s.hd);
        ctx.shadowColor = cars[i].c; ctx.shadowBlur = 14;
        ctx.fillStyle = cars[i].c; ctx.beginPath(); ctx.moveTo(L / 2, 0); ctx.lineTo(-L / 2, Wd / 2); ctx.lineTo(-L / 3, 0); ctx.lineTo(-L / 2, -Wd / 2); ctx.closePath(); ctx.fill();
        ctx.restore();
        ctx.font = "500 11px 'JetBrains Mono', monospace"; ctx.fillStyle = cars[i].c; ctx.fillText(String(i + 1), a + 9 + 9 * i, b - 9);
      });
      hud(states);
    }

    // gap of each car to the leader: the time the car needs to reach the leader's distance
    function hud(states) {
      const lead = states.reduce((a, b, i) => (b.s > states[a].s ? i : a), 0), sl = states[lead].s;
      const rows = cars.map((c, i) => { const s = states[i], tAtLead = at(c.L, "t", "s", sl), gap = i === lead ? 0 : Math.max(0, tAtLead - Math.min(st.t, lapTime(cars[lead].L)));
        return { i, c, s, gap }; });
      ui.hud.replaceChildren(...rows.map((r) => el("div", { class: "rc-h", style: `--c:${r.c.c}` }, el("b", {}, String(r.i + 1)), el("span", { class: "n" }, r.c.name),
        el("span", { class: "v" }, `${(r.s.v * 3.6).toFixed(0)} km/h`), el("span", { class: "g" }, r.i === lead ? (r.s.done ? "finished" : "leads") : `+${r.gap.toFixed(3)} s`))));
      ui.clock.textContent = `${Math.min(st.t, T).toFixed(2)} s`;
      ui.scrub.value = String(Math.round(1000 * Math.min(1, st.t / T)));
      // chart cursor at the leader's distance
      const fl = ui.chart._fullLayout; if (fl && fl.xaxis) { ui.cursor.style.left = (fl.xaxis._offset + fl.xaxis.l2p(sl)) + "px"; ui.cursor.style.top = fl.margin.t + "px"; ui.cursor.style.height = fl._size.h + "px"; ui.cursor.hidden = false; }
    }

    function results() {
      const times = cars.map((c) => lapTime(c.L)), best = Math.min(...times), close = 0.001 * best;
      const order = cars.map((c, i) => i).sort((a, b) => times[a] - times[b]);
      ui.board.replaceChildren(el("h4", {}, `${EVENT_NAMES[st.event]} · result`), ...order.map((i, n) => { const c = cars[i], d = times[i] - best, p = c.events && c.events[st.event] && c.events[st.event].points;
        return el("div", { class: "rc-r", style: `--c:${c.c}` }, el("span", { class: "p" }, String(n + 1)), el("span", { class: "n" }, c.name),
          el("span", { class: "t" }, st.event === "endurance" ? `${times[i].toFixed(2)} s lap` : `${times[i].toFixed(3)} s`),
          el("span", { class: "d" }, n === 0 ? (order.length > 1 && times[order[1]] - best < close ? "too close to call" : "winner") : d < close ? "too close to call" : times[i] - times[order[n - 1]] < close ? `+${d.toFixed(3)} s · level with ${n}` : `+${d.toFixed(3)} s`),
          p != null ? el("span", { class: "pts" }, `${p.toFixed(1)} pts`) : null); }),
        new Set(cars.map((c) => c.base)).size > 1 ? el("div", { class: "rc-small" }, "IC and EV cars score against their own class's Michigan 2026 best times.") : null,
        st.event === "endurance" ? el("div", { class: "rc-small" }, "One endurance lap (the second, with the car warm). The event's points are for all laps.") : null);
    }

    function chart() {
      const r0 = cars[0].L, sAx = r0.channels.s, traces = [];
      cars.forEach((c, i) => traces.push(line(c.L.channels.s, c.L.channels.v.map((v) => v * 3.6), c.name, { line: { width: 1.8, color: i === 1 && c.c === "#e8edf6" ? "#9aa6bf" : c.c }, legendgroup: "c" + i })));
      cars.slice(1).forEach((c, k) => { const i = k + 1; traces.push(line(sAx, sAx.map((s) => at(c.L, "t", "s", s) - at(r0, "t", "s", s)), `${c.name} vs ${cars[0].name.split(" (")[0]}`,
        { yaxis: "y2", xaxis: "x", line: { width: 1.8, dash: "dot", color: i === 1 && c.c === "#e8edf6" ? "#9aa6bf" : c.c }, legendgroup: "c" + i, showlegend: false })); });
      plot(ui.chart, traces, { grid: { rows: cars.length > 1 ? 2 : 1, columns: 1 }, yaxis: { title: "speed [km/h]", domain: cars.length > 1 ? [0.42, 1] : [0, 1] },
        yaxis2: cars.length > 1 ? { title: "gap [s], + behind car 1", domain: [0, 0.34], anchor: "x", zeroline: true } : undefined, xaxis: { title: "distance [m]" }, margin: { l: 56, r: 12, t: 28, b: 40 } });
    }

    function tick(now) {
      if (!alive) return;
      if (!ui.cv.isConnected) { alive = false; ro.disconnect(); return; }
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
      if (st.playing) { st.t += dt * st.speed; if (st.t >= T) { st.t = T; st.playing = false; ui.play.textContent = "Play"; } }
      draw();
      raf = requestAnimationFrame(tick);
    }
    ui.play.onclick = () => { if (st.t >= T) st.t = 0, trail.forEach((t) => (t.length = 0)); st.playing = !st.playing; ui.play.textContent = st.playing ? "Pause" : "Play"; };
    ui.restart.onclick = () => { st.t = 0; trail.forEach((t) => (t.length = 0)); st.playing = !reduced(); ui.play.textContent = st.playing ? "Pause" : "Play"; };
    ui.scrub.oninput = () => { st.t = T * (+ui.scrub.value / 1000); trail.forEach((t) => (t.length = 0)); };
    ui.play.textContent = st.playing ? "Pause" : "Play";
    setTimeout(() => { size(); chart(); results(); draw(); }, 0);
    raf = requestAnimationFrame(tick);
    return { stop: () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); } };
  }

  return { page, state: st };
})();
