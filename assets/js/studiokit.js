/* Studio kit: the frame every subsystem studio (tires, brakes, chassis, gearbox, cooling and fuel, electric drive,
   accumulator) is built on, in the look of the wing, engine, differential and suspension studios (navy blueprint, mono
   tags, chapter bar, a canvas on the left and the settings on the right).

   studio(spec) registers one studio card. The kit owns:
     - the model solve: call(spec.fn, [car, overrides]) with the studio's settings applied as overrides, plus the
       current value of every setting (bridge studio_values), cached on the settings
     - the lap / endurance run a step asks for (bridge run, the same lap simulation as the rest of the site)
     - the setup sweep (bridge studio_sweep: one input stepped through its options, every event re-run)
     - "Put into the car": the settings become the car's inputs (S.overrides), which the lap simulation, the
       multibody car and the optimal-control lap all read
     - the canvas loop and the drawing helpers (chart, tag, arrow, txt, dot)
   spec = { page, id, title, sub, car, fn, tag(X), keys: {k: "vehicle:…"}, steps: [{ name, head(X), draw(X, dt), foot,
            needs: "lap" | "endurance" | "sweep" }], controls(X), outputs(X), events, sweep: { by: [[k, label]],
            values(X, k), fmt(X, k, v), events, metric(row) }, labels: {k: label}, fmt(X, k, v) }
   Uses the colours and helpers of wingstory.js (WS_C, fmtN), loaded before this file. */
"use strict";

const STUDIOS = {};                               // per-studio state, kept while the visitor moves between pages
const STU_MONO = (w, s) => `${w} ${s}px 'JetBrains Mono', monospace`;
const stuLerp = (x, xs, ys) => { if (!xs || !xs.length) return NaN; if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[ys.length - 1]; };
const stuPts = (xs, ys) => (xs || []).map((x, k) => [x, ys ? ys[k] : null]);
const STU_COL = { a: "#2dd4bf", b: "#ee6921", c: "#7fb0ff", d: "#facc15", e: "#f472b6", f: "#a3e635", w: "#ffffff" };
const STU_SERIES = ["#2dd4bf", "#ee6921", "#7fb0ff", "#facc15", "#f472b6", "#a3e635", "#c4b5fd"];

function studio(spec) {
  const st = (STUDIOS[spec.id] = STUDIOS[spec.id] || { step: 0, set: {}, res: null, key: null, busy: null, err: null, vals: {}, lap: {}, lapBusy: {}, lapErr: {},
    sweep: null, sweepKey: null, sweepBusy: null, sweepErr: null, sweepBy: spec.sweep ? spec.sweep.by[0][0] : null, event: (spec.events || ["autocross"])[0], play: true, t: 0, ui: {} });
  const carOf = () => spec.car || (S.car === "ev" ? "ev" : "ic");
  const ovOf = () => { const o = {}; for (const [k, key] of Object.entries(spec.keys)) if (st.set[k] != null && st.set[k] !== "") o[key] = st.set[k]; if (spec.extraOv) Object.assign(o, spec.extraOv(st)); return o; };
  const fullOv = () => Object.assign({}, S.overrides[carOf()], ovOf());
  const cache = { };

  function solve() {
    const car = carOf(), ov = fullOv(), args = [car, ov, ...(spec.extraArgs ? spec.extraArgs(st) : [])], key = JSON.stringify(args);
    if (st.res && st.key === key) return Promise.resolve(st.res);
    if (st.busy) return st.busy.then(() => solve());
    setStatus(`Solving the ${spec.short || spec.title.toLowerCase()} in your browser…`, "busy");
    st.busy = Promise.all([call(spec.fn, args), call("studio_values", [car, ov, Object.values(spec.keys)])]).then(([r, vals]) => {
      st.res = r; st.vals = vals; st.key = key; st.err = null; setStatus(`${spec.title.replace(/ studio$/, "")} solved.`, "ok"); return r;
    }, (e) => { st.err = String(e.message || e); setStatus(`The ${spec.short || spec.title.toLowerCase()} could not be solved: ` + st.err, "err"); throw e; }).finally(() => { st.busy = null; });
    return st.busy;
  }
  /* a lap (or the endurance) of the lap simulation with these settings */
  function lap(event) {
    const car = carOf(), args = [car, fullOv(), [event], true], key = JSON.stringify(args);
    if (st.lap[event] && st.lap[event].key === key) return Promise.resolve(st.lap[event].r);
    if (st.lapBusy[event]) return st.lapBusy[event];
    setStatus(event === "endurance" ? "Running the endurance in your browser (a minute or two)…" : `Driving the ${event} lap in your browser…`, "busy");
    st.lapBusy[event] = call("run", args).then((r) => { st.lap[event] = { key, r }; st.lapErr[event] = null; setStatus(`${event[0].toUpperCase() + event.slice(1)} done.`, "ok"); return r; },
      (e) => { st.lapErr[event] = String(e.message || e); setStatus(`The ${event} could not be run: ` + st.lapErr[event], "err"); throw e; }).finally(() => { st.lapBusy[event] = null; });
    return st.lapBusy[event];
  }
  function sweep(X_) {
    const k = st.sweepBy, vals = spec.sweep.values(X_, k), ev = spec.sweep.events || ["acceleration", "skidpad", "autocross"];
    const args = [carOf(), fullOv(), spec.keys[k], vals, ev], key = JSON.stringify(args);
    if (st.sweep && st.sweepKey === key) return Promise.resolve(st.sweep);
    if (st.sweepBusy) return st.sweepBusy;
    setStatus("Running the events through the setup options in your browser…", "busy");
    st.sweepBusy = call("studio_sweep", args).then((r) => { st.sweep = r; st.sweepKey = key; st.sweepErr = null; setStatus("Setup sweep done.", "ok"); return r; },
      (e) => { st.sweepErr = String(e.message || e); setStatus("The sweep could not be run: " + st.sweepErr, "err"); throw e; }).finally(() => { st.sweepBusy = null; });
    return st.sweepBusy;
  }

  V(spec.page, spec.id, spec.title, spec.sub, (b) => {
    const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps", style: `grid-template-columns:repeat(${spec.steps.length},1fr)` }), title = el("div", { class: "stu-title" });
    const cv = el("canvas", { class: "stu-canvas" }), stage = el("div", { class: "stu-stage" }, cv), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
    const root = el("section", { class: `panel bp stu eng ${spec.id}` }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
      head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
    b.append(root);
    const ctl = el("div"), out = el("div");
    side.append(ctl, out);
    const alive = () => cv.isConnected;
    const redraw = () => { drawHead(); drawSteps(); drawTitle(); drawCtl(); drawOut(); drawFoot(); };
    const refresh = () => { drawHead(); drawTitle(); drawOut(); };
    let timer = 0;
    const need = () => spec.steps[st.step].needs;
    const evOf = (s) => (s.needs === "endurance" ? "endurance" : s.event || st.event);
    const runNeeds = () => {
      const n = need();
      if (n === "lap" || n === "endurance") { const e = evOf(spec.steps[st.step]); lap(e).then(() => alive() && refresh(), () => alive() && refresh()); }
    };
    const changed = () => { clearTimeout(timer); timer = setTimeout(() => { st.sweep = null; solve().then(() => { if (spec.afterSolve && spec.afterSolve(X)) { changed(); return; } if (alive()) { refresh(); drawCtl(); } runNeeds(); }, () => { if (alive()) refresh(); }); }, 260); };
    const go = (i) => { st.step = i; redraw(); runNeeds(); };

    // ---------------------------------------------------------------- the context each studio draws with
    const c2 = cv.getContext("2d"), DW = 1280, DH = 720; let raf = 0, last = 0, visible = true;
    cv.width = 1600; cv.height = 900;
    const txt = (s, x, y, o = {}) => { c2.globalAlpha = o.alpha ?? 1; c2.font = o.font || STU_MONO(500, 13); c2.fillStyle = o.col || "#fff"; c2.textAlign = o.align || "left"; c2.textBaseline = o.base || "alphabetic"; c2.fillText(s, x, y); c2.globalAlpha = 1; };
    function ground() { c2.fillStyle = WS_C.navy; c2.fillRect(0, 0, DW, DH); c2.strokeStyle = WS_C.grid; c2.lineWidth = 1; for (let x = 0; x <= DW; x += 40) { c2.beginPath(); c2.moveTo(x, 0); c2.lineTo(x, DH); c2.stroke(); } for (let y = 0; y <= DH; y += 40) { c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); } }
    function tag(s, x, y, col = WS_C.orange, align = "left") { c2.font = STU_MONO(600, 12); const w = c2.measureText(s).width + 14, x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x; c2.fillStyle = "rgba(0,14,47,.88)"; c2.fillRect(x0, y - 13, w, 22); c2.strokeStyle = col; c2.lineWidth = 1.3; c2.strokeRect(x0, y - 13, w, 22); txt(s, x0 + 7, y + 3, { font: STU_MONO(600, 12), col }); }
    function arrow(x0, y0, x1, y1, col, w = 3) {
      const a = Math.atan2(y1 - y0, x1 - x0), L = Math.hypot(x1 - x0, y1 - y0); if (L < 2) return;
      c2.strokeStyle = col; c2.fillStyle = col; c2.lineWidth = w; c2.beginPath(); c2.moveTo(x0, y0); c2.lineTo(x1 - 8 * Math.cos(a), y1 - 8 * Math.sin(a)); c2.stroke();
      c2.beginPath(); c2.moveTo(x1, y1); c2.lineTo(x1 - 13 * Math.cos(a - 0.4), y1 - 13 * Math.sin(a - 0.4)); c2.lineTo(x1 - 13 * Math.cos(a + 0.4), y1 - 13 * Math.sin(a + 0.4)); c2.closePath(); c2.fill();
    }
    const box = (x, y, w, h, fill = "#12285a", stroke = "rgba(201,214,238,.7)", r = 8) => { c2.fillStyle = fill; c2.strokeStyle = stroke; c2.lineWidth = 1.6; c2.beginPath(); c2.roundRect(x, y, w, h, r); c2.fill(); c2.stroke(); };
    const line = (a, b_, col = "rgba(201,214,238,.6)", w = 2, dash = []) => { c2.strokeStyle = col; c2.lineWidth = w; c2.setLineDash(dash); c2.beginPath(); c2.moveTo(a[0], a[1]); c2.lineTo(b_[0], b_[1]); c2.stroke(); c2.setLineDash([]); };
    /* chart: series [{pts, col, w, dash, label, lab, alpha, fill}], ranges, a vertical marker, shaded x-bands, horizontal rules */
    function chart(x, y, w, h, series, o = {}) {
      const all = series.flatMap((s) => s.pts).filter((p) => p && p[0] != null && p[1] != null && isFinite(p[0]) && isFinite(p[1]));
      if (!all.length) { c2.strokeStyle = "rgba(255,255,255,.3)"; c2.strokeRect(x, y, w, h); txt(o.empty || "–", x + w / 2, y + h / 2, { align: "center", col: WS_C.dim }); return null; }
      const xa = o.xr || [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
      const ys = all.map((p) => p[1]); let ya = o.yr || [Math.min(o.zero === false ? Infinity : 0, ...ys), Math.max(o.zero === false ? -Infinity : 0, ...ys)];
      if (!o.yr) { const pad = (ya[1] - ya[0]) * 0.06 || 1; ya = [ya[0] - (ya[0] < 0 || o.zero === false ? pad : 0), ya[1] + pad]; }
      const X = (v) => x + w * (v - xa[0]) / ((xa[1] - xa[0]) || 1), Y = (v) => y + h - h * (v - ya[0]) / ((ya[1] - ya[0]) || 1);
      for (const bd of o.bands || []) { c2.fillStyle = bd.col; c2.fillRect(Math.max(x, X(bd.x0)), y, Math.max(0, Math.min(x + w, X(bd.x1)) - Math.max(x, X(bd.x0))), h); }
      c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(x, y, w, h);
      if (ya[0] < 0 && ya[1] > 0) { c2.strokeStyle = "rgba(255,255,255,.18)"; c2.beginPath(); c2.moveTo(x, Y(0)); c2.lineTo(x + w, Y(0)); c2.stroke(); }
      for (const hr of o.hlines || []) if (hr.y >= ya[0] && hr.y <= ya[1]) { line([x, Y(hr.y)], [x + w, Y(hr.y)], hr.col || "rgba(255,255,255,.5)", 1.4, [6, 5]); if (hr.label) txt(hr.label, x + w - 6, Y(hr.y) - 6, { align: "right", font: STU_MONO(600, 11), col: hr.col || "#fff" }); }
      const f = STU_MONO(500, 11), xf = o.xfmt || ((v) => fmtN(v, Math.abs(xa[1] - xa[0]) < 5 ? 1 : 0)), yf = o.yfmt || ((v) => fmtN(v, Math.abs(ya[1] - ya[0]) < 5 ? 2 : 0));
      txt(o.yl || "", x, y - 10, { col: WS_C.dim, font: f }); txt(o.xl || "", x + w, y + h + 34, { col: WS_C.dim, font: f, align: "right" });
      [xa[0], (xa[0] + xa[1]) / 2, xa[1]].forEach((v, i) => txt(xf(v), X(v), y + h + 16, { col: WS_C.dim, font: f, align: ["left", "center", "right"][i] }));
      [ya[0], (ya[0] + ya[1]) / 2, ya[1]].forEach((v) => txt(yf(v), x - 6, Y(v) + 4, { col: WS_C.dim, font: f, align: "right" }));
      c2.save(); c2.beginPath(); c2.rect(x, y, w, h); c2.clip();
      for (const s of series) {
        c2.strokeStyle = s.col; c2.lineWidth = s.w || 2.5; c2.setLineDash(s.dash || []); c2.globalAlpha = s.alpha ?? 1;
        if (s.dots) { c2.fillStyle = s.col; for (const p of s.pts) if (p && isFinite(p[0]) && isFinite(p[1])) { c2.beginPath(); c2.arc(X(p[0]), Y(p[1]), s.dots, 0, 7); c2.fill(); } }
        else {
          c2.beginPath(); let up = false; s.pts.forEach((p) => { if (!p || p[1] == null || !isFinite(p[1]) || !isFinite(p[0])) { up = false; return; } if (up) c2.lineTo(X(p[0]), Y(p[1])); else { c2.moveTo(X(p[0]), Y(p[1])); up = true; } }); c2.stroke();
          if (s.fill) { c2.lineTo(X(s.pts[s.pts.length - 1][0]), Y(Math.max(ya[0], 0))); c2.lineTo(X(s.pts[0][0]), Y(Math.max(ya[0], 0))); c2.closePath(); c2.fillStyle = s.fill; c2.fill(); }
        }
        c2.setLineDash([]); c2.globalAlpha = 1;
      }
      c2.restore();
      for (const s of series) if (s.label) { const q = s.lab || s.pts.filter((p) => p && p[1] != null && isFinite(p[1])).pop(); if (q) txt(s.label, X(q[0]) + (s.ldx ?? -4), Y(q[1]) + (s.ldy ?? -8), { col: s.col, align: s.lalign || "right", font: STU_MONO(600, 12) }); }
      if (o.mark != null && isFinite(o.mark)) { c2.strokeStyle = "rgba(255,255,255,.7)"; c2.setLineDash([4, 4]); c2.beginPath(); c2.moveTo(X(o.mark), y); c2.lineTo(X(o.mark), y + h); c2.stroke(); c2.setLineDash([]); }
      return { X, Y, xa, ya };
    }
    const dot = (C, px, py, col = "#fff", lab = "", dx = 10) => { if (!C || !isFinite(px) || !isFinite(py)) return; c2.fillStyle = col; c2.beginPath(); c2.arc(C.X(px), C.Y(py), 6, 0, 7); c2.fill(); if (lab) txt(lab, C.X(px) + dx, C.Y(py) - 10, { font: STU_MONO(600, 12), col, align: dx < 0 ? "right" : "left" }); };
    const msg = (s, err = false) => txt(s, DW / 2, DH / 2, { align: "center", font: STU_MONO(600, 18), col: err ? "#ff8a8a" : WS_C.dim });
    /* bars: rows [{label, parts: [{v, col, name}]}] horizontally, scaled to max */
    function bars(x, y, w, rows, o = {}) {
      const mx = o.max || Math.max(1e-9, ...rows.map((r) => r.parts.reduce((a, p) => a + Math.max(0, p.v), 0))), rh = o.rh || 26;
      rows.forEach((r, i) => { let x0 = x + (o.lw ?? 170); const yy = y + i * (rh + 10);
        txt(r.label, x, yy + rh * 0.68, { font: STU_MONO(600, 12), col: r.col || "#fff" });
        for (const p of r.parts) { const ww = (w - (o.lw ?? 170) - 90) * Math.max(0, p.v) / mx; c2.fillStyle = p.col; c2.fillRect(x0, yy, ww, rh); x0 += ww; }
        txt(r.value != null ? r.value : fmtN(r.parts.reduce((a, p) => a + p.v, 0), o.d ?? 0), x0 + 8, yy + rh * 0.68, { font: STU_MONO(700, 12.5), col: "#fff" }); });
    }

    // the lap's playhead: time along the lap, looping
    const lapR = (e) => { const L = st.lap[e]; return L && L.r; };
    const lapOf = (e) => { const r = lapR(e); return r && r.laps && r.laps[e]; };
    function playS(L, dt, speed = 1) {
      const c = L.channels, T = c.t[c.t.length - 1];
      if (st.play) st.t = (st.t + dt * speed) % (T + 1.0);
      const t = Math.min(st.t, T); return { t, s: stuLerp(t, c.t, c.s), T };
    }
    function trackMap(L, x, y, w, h, val, sNow, o = {}) {
      if (!L || !L.x || L.x.length < 2) return;
      const xs = L.x, ys = L.y, x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min(w / ((x1 - x0) || 1), h / ((y1 - y0) || 1));
      const X = (q) => x + w / 2 - (k * (x1 - x0)) / 2 + k * (q - x0), Y = (q) => y + h / 2 + (k * (y1 - y0)) / 2 - k * (q - y0);
      const s = L.channels.s, vs = val || null, lo = vs ? (o.lo ?? Math.min(...vs.filter(isFinite))) : 0, hi = vs ? (o.hi ?? Math.max(...vs.filter(isFinite))) : 1;
      const n = xs.length;
      for (let j = 1; j < n; j++) { const q = vs ? (stuLerp((s[s.length - 1] * j) / (n - 1), s, vs) - lo) / ((hi - lo) || 1) : 0.5; c2.strokeStyle = o.color ? o.color(q) : `hsl(${200 - 190 * Math.max(0, Math.min(1, q))},85%,58%)`; c2.lineWidth = 6; c2.beginPath(); c2.moveTo(X(xs[j - 1]), Y(ys[j - 1])); c2.lineTo(X(xs[j]), Y(ys[j])); c2.stroke(); }
      if (sNow != null) { const S_ = s[s.length - 1], j = Math.max(0, Math.min(n - 1, Math.round((sNow / (S_ || 1)) * (n - 1)))); c2.fillStyle = "#fff"; c2.beginPath(); c2.arc(X(xs[j]), Y(ys[j]), 8, 0, 7); c2.fill(); }
      if (o.legend) txt(o.legend, x, y + h + 22, { font: STU_MONO(500, 11), col: WS_C.dim });
    }
    function sweepBars(fmt, metric) {
      const W_ = st.sweep;
      if (!W_) { msg(st.sweepBusy ? "Running the events for each option…" : st.sweepErr ? "The sweep could not be run: " + st.sweepErr : "Press Run the sweep.", !!st.sweepErr); return; }
      const val = metric || ((x) => x.points), rows = W_.rows, vs = rows.map(val), pmax = Math.max(...vs), pmin = Math.min(...vs), curV = X.cur(st.sweepBy);
      const better = spec.sweep.lowerBetter ? Math.min(...vs) : pmax;
      const x0 = 100, y0 = 150, w = 1080, h = 330, bw = w / rows.length, lo = pmin - Math.max(spec.sweep.pad ?? 0.5, (pmax - pmin) * 0.6);
      txt(spec.sweep.title ? spec.sweep.title(st.sweepBy) : `POINTS OVER ${W_.events.map((e) => e.toUpperCase()).join(", ")} · ${((spec.labels || {})[st.sweepBy] || st.sweepBy).toUpperCase()}`, x0, 70, { font: STU_MONO(500, 12), col: WS_C.dim });
      rows.forEach((x, k) => {
        const v = vs[k], hh = (h * (v - lo)) / ((pmax - lo) || 1), bx = x0 + k * bw + bw * 0.16, best = v === better, now = curV != null && Math.abs(+x.value - +curV) < 1e-6 * Math.max(1, Math.abs(+curV));
        c2.fillStyle = best ? WS_C.orange : now ? "#9fb3d9" : "rgba(159,179,217,.45)"; c2.fillRect(bx, y0 + h - hh, bw * 0.68, hh);
        txt(spec.sweep.vfmt ? spec.sweep.vfmt(v) : fmtN(v, 1), bx + bw * 0.34, y0 + h - hh - 8, { align: "center", font: STU_MONO(700, 13.5), col: best ? WS_C.orange : "#fff" });
        txt(fmt(st.sweepBy, x.value).toUpperCase() + (now ? " · NOW" : ""), bx + bw * 0.34, y0 + h + 22, { align: "center", font: STU_MONO(600, 11.5), col: "#fff" });
        (spec.sweep.sub ? spec.sweep.sub(x) : W_.events.map((e) => `${e.slice(0, 5).toUpperCase()} ${fmtN(x[e], 3)} S`)).forEach((s, j) => txt(s, bx + bw * 0.34, y0 + h + 48 + 19 * j, { align: "center", font: STU_MONO(500, 10.5), col: WS_C.dim }));
      });
    }

    const X = {
      st, spec, get r() { return st.res; }, car: carOf, c2, DW, DH, txt, tag, arrow, chart, dot, box, line, msg, bars, trackMap, playS, sweepBars, lerp: stuLerp, pts: stuPts,
      lap: lapOf, lapRun: lapR, lapErr: (e) => st.lapErr[e], lapBusy: (e) => !!st.lapBusy[e],
      cur: (k) => (st.set[k] != null && st.set[k] !== "" ? st.set[k] : st.vals[spec.keys[k]]),
      set: (k, v) => { st.set[k] = v; changed(); }, changed, refresh, redraw, ui: st.ui,
      fmt: (k, v) => (spec.fmt ? spec.fmt(X, k, v) : fmtN(v, 2)),
    };

    function drawHead() {
      head.replaceChildren(el("span", { class: "stu-tag" }, spec.tag ? spec.tag(X) : `CT-17 ${carOf().toUpperCase()}`),
        el("span", { class: "stu-view" }, spec.steps[st.step].name.toUpperCase() + (st.res && spec.view ? " · " + spec.view(X) : "")),
        el("div", { class: "rc-seg small" }, el("button", { class: st.play ? "on" : "", onclick: () => { st.play = !st.play; drawHead(); } }, st.play ? "Pause" : "Play")),
        el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
    }
    function drawSteps() { steps.replaceChildren(...spec.steps.map((s, i) => el("button", { class: (i === st.step ? "on " : "") + (i < st.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${s.name}`)))); }
    function headline() {
      if (!st.res) return [st.err ? `The ${spec.short || "model"} could not be solved.` : `Opening the ${spec.short || "studio"}…`, st.err || "The first run downloads the Python runtime; the model itself takes a moment."];
      try { return spec.steps[st.step].head(X); } catch (e) { return ["–", String(e.message || e)]; }
    }
    function drawTitle() { const [h, s] = headline(); title.replaceChildren(el("h2", {}, h), el("p", {}, s)); }
    function drawFoot() { foot.textContent = spec.steps[st.step].foot || ""; }

    // ---------------------------------------------------------------- the side: settings, results, into the car
    function drawCtl() {
      const kids = [];
      if (st.res && spec.controls) kids.push(...spec.controls(X));
      const n = need();
      if ((n === "lap") && !spec.steps[st.step].event && spec.events && spec.events.length > 1) {
        const s = el("select", { class: "stu-num", "aria-label": "Event", onchange: () => { st.event = s.value; st.t = 0; redraw(); runNeeds(); } }, spec.events.map((e) => el("option", { value: e }, e[0].toUpperCase() + e.slice(1))));
        s.value = st.event; kids.push(el("h4", {}, "The lap"), stuRow("Event", s));
      }
      if (n === "sweep" && spec.sweep) {
        const s = el("select", { class: "stu-num", "aria-label": "Step", onchange: () => { st.sweepBy = s.value; st.sweep = null; redraw(); } }, spec.sweep.by.map(([v, t]) => el("option", { value: v }, t)));
        s.value = st.sweepBy;
        kids.push(el("h4", {}, "Setup sweep"), stuRow("Step", s), el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", disabled: !!st.sweepBusy || !st.res, onclick: () => { sweep(X).then(() => alive() && (refresh(), drawCtl()), () => alive() && (refresh(), drawCtl())); setTimeout(drawCtl, 50); } }, st.sweepBusy ? "Running…" : "Run the sweep")),
          el("p", { class: "stu-note" }, spec.sweep.note || "Each option is a whole run of the events with the rest of the car as it stands."));
      }
      kids.push(el("div", { class: "stu-btns" },
        el("button", { class: "btn small ghost-light", onclick: () => { st.set = {}; changed(); } }, spec.back || "Back to the car as it is"),
        st.step < spec.steps.length - 1 ? el("button", { class: "btn small primary", onclick: () => go(st.step + 1) }, `Next: ${spec.steps[st.step + 1].name.toLowerCase()} →`) : null));
      ctl.replaceChildren(...kids.filter(Boolean));
    }
    function drawOut() {
      if (!st.res) { out.replaceChildren(el("p", { class: "stu-note" + (st.err ? " err" : "") }, st.err || "Solving…")); return; }
      const ov = ovOf(), n = Object.keys(ov).length, note = el("p", { class: "stu-note" }), kids = [];
      try { if (spec.outputs) kids.push(...spec.outputs(X)); } catch (e) { kids.push(el("p", { class: "stu-note err" }, String(e.message || e))); }
      const car = carOf();
      kids.push(el("h4", {}, "Into the car"),
        el("p", { class: "stu-note" }, n ? `${n} input${n === 1 ? "" : "s"}: ${Object.entries(ov).map(([k, v]) => `${k.split(":")[1]} ${typeof v === "number" ? +v.toPrecision(4) : v}`).join(", ")}. The lap, the multibody car and the optimal-control lap all read them.` : spec.unchanged || "Nothing changed from the car."),
        el("div", { class: "stu-btns", style: "margin-top:6px" },
          el("button", { class: "btn small primary", disabled: !n, onclick: () => { Object.assign(S.overrides[car], ov); st.set = {}; st.res = null; st.sweep = null; note.textContent = `Put ${n} input${n === 1 ? "" : "s"} in the car. Run the simulation to see the lap.`; if (S.car === car) pending(); changed(); } }, "Put into the car"),
          el("button", { class: "btn small ghost-light", onclick: () => { if (S.car === car) runSim(); } }, "Run simulation")), note);
      out.replaceChildren(...kids);
    }

    function frame(now) {
      if (!alive()) return;
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
      if (!visible) return;
      c2.setTransform(cv.width / DW, 0, 0, cv.width / DW, 0, 0); ground();
      try {
        const s = spec.steps[st.step];
        if (s.needs === "sweep") s.draw(X, dt);
        else if (!st.res) msg(st.err ? `The ${spec.short || "model"} could not be solved.` : `Opening the ${spec.short || "studio"}…`, !!st.err);
        else if (s.needs === "lap" || s.needs === "endurance") {
          const e = evOf(s);
          if (!lapR(e)) msg(st.lapErr[e] ? `The ${e} could not be run: ${st.lapErr[e]}` : e === "endurance" ? "Running the endurance (a minute or two in the browser)…" : `Driving the ${e} lap…`, !!st.lapErr[e]);
          else s.draw(X, dt);
        } else s.draw(X, dt);
      } catch (e) { st.drawErr = `${spec.steps[st.step].name}: ${e.message || e}`; txt(String(e.message || e), 30, DH - 30, { col: "#ff8a8a" }); }
    }
    new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
    redraw();
    solve().then(() => { if (spec.afterSolve && spec.afterSolve(X)) { changed(); return; } if (alive()) redraw(); runNeeds(); }, () => { if (alive()) redraw(); });
    raf = requestAnimationFrame(frame);
  }, Object.assign({ wide: true, first: true }, spec.car ? { car: spec.car } : {}));
}
const stuRow = (label, input, unit = "") => el("div", { class: "stu-row" }, el("span", {}, label), input, el("small", {}, unit));
/* a select of [value, label]; numeric values come back as numbers, "null" as null */
function stuSel(label, opts, curV, onch) {
  const s = el("select", { class: "stu-num", "aria-label": label, onchange: () => { const v = s.value; onch(v === "null" ? null : v === "true" ? true : v === "false" ? false : isNaN(+v) ? v : +v); } },
    opts.map(([v, t]) => el("option", { value: String(v) }, t)));
  const m = opts.find(([v]) => v != null && curV != null && typeof v === "number" && Math.abs(v - curV) < 1e-6 * Math.max(1, Math.abs(curV)));
  s.value = String(m ? m[0] : curV); return s;
}
/* options for a select: the list, the current value added, sorted (a null in the list first); fmt(v) for the label */
const stuOpts = (xs, cur, fmt) => [...((xs || []).includes(null) ? [[null, fmt(null)]] : []), ...[...new Set([...(xs || []).filter((v) => v != null).map((v) => +(+v).toPrecision(7)), ...(cur != null && isFinite(cur) ? [+(+cur).toPrecision(7)] : [])])].sort((a, b) => a - b).map((v) => [v, fmt(v)])];
function stuSlide(label, v, lo, hi, step, unit, on, d = 0, tip = "") {
  const r = el("input", { type: "range", min: lo, max: hi, step, value: v ?? lo, class: "stu-range", "aria-label": tip || label }), o = el("output", {}, `${fmtN(+v, d)}${unit}`);
  r.oninput = () => { o.textContent = `${fmtN(+r.value, d)}${unit}`; }; r.onchange = () => on(+r.value);
  return el("div", { class: "stu-slide eng-slide" }, el("b", {}, label), r, o);
}
const stuKv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));

/* ---------------------------------------------------------------- 3-D studios (Plotly scene in the studio frame)
   studio3d(spec): the same frame as studio() (blueprint panel, chapter bar, headline, stage on the left, settings on
   the right, foot) with a rotatable Plotly 3-D scene on the stage instead of the canvas. Nothing is solved: the spec
   loads its data once and draws it per chapter.
   spec = { page, id, title, sub, tag(X), load() -> Promise, steps: [{ name, head(X), foot }], traces(X) -> [traces],
            controls(X), outputs(X), note, play: bool (a Play button in the head), tick(X, dt) (called while playing),
            camera: {x,y,z} } */
const S3_VIEWS = { front34: ["3/4 front", { x: -0.82, y: -0.86, z: 0.42 }], rear34: ["3/4 rear", { x: 0.9, y: -0.86, z: 0.46 }], side: ["Side", { x: 0.03, y: -1.35, z: 0.14 }],
  top: ["Top", { x: 0.01, y: -0.01, z: 1.5 }], front: ["Front", { x: -1.35, y: 0, z: 0.2 }], under: ["Under", { x: 0.01, y: -0.01, z: -1.5 }] };
const S3_FONT = "JetBrains Mono, monospace";
/* the blueprint floor: a faint ground plane with a 0.25 m grid under the car */
function s3Floor(x0 = -1.35, x1 = 2.4, y0 = -1.0, y1 = 1.0, step = 0.25) {
  const gx = [], gy = [], gz = [];
  for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-9; x += step) gx.push(x, x, null), gy.push(y0, y1, null), gz.push(0, 0, null);
  for (let y = Math.ceil(y0 / step) * step; y <= y1 + 1e-9; y += step) gx.push(x0, x1, null), gy.push(y, y, null), gz.push(0, 0, null);
  return [{ type: "mesh3d", x: [x0, x1, x1, x0], y: [y0, y0, y1, y1], z: [-0.002, -0.002, -0.002, -0.002], i: [0, 0], j: [1, 2], k: [2, 3], color: "#0a1d4a", opacity: 0.9, hoverinfo: "skip", showscale: false, name: "ground" },
    { type: "scatter3d", mode: "lines", x: gx, y: gy, z: gz, line: { color: "rgba(147,164,198,0.22)", width: 1 }, hoverinfo: "skip", showlegend: false, name: "grid" }];
}
/* Arrows as solid 3-D geometry (a round shaft and a cone head), all in one mesh3d.
   list: [{ p: [x,y,z] tail, v: [u,v,w] (the arrow itself, in metres), col }]; o.r shaft radius [m] for the longest */
function s3Arrows(list, o = {}) {
  const N = o.seg || 10, X = [], Y = [], Z = [], I = [], J = [], K = [], FC = [], Lmax = Math.max(1e-9, ...list.map((a) => Math.hypot(...a.v)));
  for (const a of list) {
    const L = Math.hypot(...a.v); if (L < (o.min ?? 0.004)) continue;
    const d = a.v.map((c) => c / L), h = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let e1 = [d[1] * h[2] - d[2] * h[1], d[2] * h[0] - d[0] * h[2], d[0] * h[1] - d[1] * h[0]]; const n1 = Math.hypot(...e1); e1 = e1.map((c) => c / n1);
    const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
    const r = (o.r || 0.012) * Math.max(o.rmin ?? 0.5, Math.sqrt(L / Lmax)), hl = Math.min(0.45 * L, 4.2 * r), hr = 2.3 * r, neck = L - hl;
    const b0 = X.length, ring = (s, rad) => { for (let k = 0; k < N; k++) { const t = (2 * Math.PI * k) / N, c = Math.cos(t) * rad, sn = Math.sin(t) * rad;
      X.push(a.p[0] + d[0] * s + e1[0] * c + e2[0] * sn); Y.push(a.p[1] + d[1] * s + e1[1] * c + e2[1] * sn); Z.push(a.p[2] + d[2] * s + e1[2] * c + e2[2] * sn); } };
    ring(0, r); ring(neck, r); ring(neck, hr);
    const tip = X.length; X.push(a.p[0] + a.v[0]); Y.push(a.p[1] + a.v[1]); Z.push(a.p[2] + a.v[2]);
    const tail = X.length; X.push(a.p[0]); Y.push(a.p[1]); Z.push(a.p[2]);
    const nk = X.length; X.push(a.p[0] + d[0] * neck); Y.push(a.p[1] + d[1] * neck); Z.push(a.p[2] + d[2] * neck);
    const f = (i, j, k) => { I.push(i); J.push(j); K.push(k); FC.push(a.col); };
    for (let k = 0; k < N; k++) { const k1 = (k + 1) % N;
      f(b0 + k, b0 + k1, b0 + N + k); f(b0 + k1, b0 + N + k1, b0 + N + k);        // shaft
      f(b0 + 2 * N + k, b0 + 2 * N + k1, tip);                                      // head
      f(b0 + 2 * N + k1, b0 + 2 * N + k, nk);                                       // back of the head
      f(b0 + k1, b0 + k, tail); }                                                   // end of the shaft
  }
  return { type: "mesh3d", x: X, y: Y, z: Z, i: I, j: J, k: K, facecolor: FC, flatshading: false, hoverinfo: "skip", showscale: false, name: o.name || "arrows",
    lighting: { ambient: 0.55, diffuse: 0.8, specular: 0.35, roughness: 0.45, fresnel: 0.2 }, lightposition: { x: -800, y: -1200, z: 2500 } };
}
function studio3d(spec) {
  const st = (STUDIOS[spec.id] = STUDIOS[spec.id] || { step: 0, ui: {}, view: spec.view || "front34", play: !!spec.play && window.innerWidth >= 900, data: null, err: null });
  V(spec.page, spec.id, spec.title, spec.sub, (b) => {
    const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps", style: `grid-template-columns:repeat(${spec.steps.length},1fr)` }), title = el("div", { class: "stu-title" });
    const plot = el("div", { class: "stu-canvas stu-3d" }), stage = el("div", { class: "stu-stage" }, plot), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
    const root = el("section", { class: `panel bp stu eng s3 ${spec.id}` }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
      head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
    b.append(root);
    const ctl = el("div"), out = el("div"); side.append(ctl, out);
    let visible = true, last = 0, busy = false, queued = false;
    const alive = () => plot.isConnected;
    const eye = () => { const e = S3_VIEWS[st.view][1], k = spec.zoom || 1.18; return { x: e.x * k, y: e.y * k, z: e.z * k }; };      // a little further out than the replay's views: the whole car in the frame
    const X = { st, spec, get d() { return st.data; }, plot, ui: st.ui, alive, draw: () => draw(), redraw: () => redraw(), refresh: () => { drawTitle(); drawOut(); },
      set: (k, v) => { st.ui[k] = v; redraw(); } };
    function drawHead() {
      head.replaceChildren(el("span", { class: "stu-tag" }, spec.tag ? spec.tag(X) : "CT-17 · CFD"),
        el("span", { class: "stu-view" }, spec.steps[st.step].name.toUpperCase() + " · " + S3_VIEWS[st.view][0].toUpperCase()),
        spec.play ? el("div", { class: "rc-seg small" }, el("button", { class: st.play ? "on" : "", onclick: () => { st.play = !st.play; drawHead(); } }, st.play ? "Pause" : "Play")) : el("span"),
        el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
    }
    const go = (i) => { st.step = i; redraw(); };
    function drawSteps() { steps.replaceChildren(...spec.steps.map((s, i) => el("button", { class: (i === st.step ? "on " : "") + (i < st.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${s.name}`)))); }
    function drawTitle() {
      let h, s;
      if (!st.data) [h, s] = st.err ? ["The CFD runs could not be loaded.", st.err] : ["Loading the CFD runs…", "The surface of the car and the saved loads of each run."];
      else try { [h, s] = spec.steps[st.step].head(X); } catch (e) { [h, s] = ["–", String(e.message || e)]; }
      title.replaceChildren(el("h2", {}, h), el("p", {}, s));
    }
    function drawCtl() {
      const kids = [];
      if (st.data && spec.controls) kids.push(...spec.controls(X));
      kids.push(el("h4", {}, "View"), el("div", { class: "stu-subs" }, ...Object.entries(S3_VIEWS).map(([k, [name]]) => el("button", { class: k === st.view ? "on" : "", onclick: () => {
        st.view = k; Plotly.relayout(plot, { "scene.camera": { eye: eye(), up: { x: 0, y: 0, z: 1 }, center: { x: 0.02, y: 0, z: -0.12 } } }); drawHead(); drawCtl(); } }, name))));
      kids.push(el("div", { class: "stu-btns" }, st.step < spec.steps.length - 1 ? el("button", { class: "btn small primary", onclick: () => go(st.step + 1) }, `Next: ${spec.steps[st.step + 1].name.toLowerCase()} →`) : null));
      ctl.replaceChildren(...kids.filter(Boolean));
    }
    function drawOut() {
      const kids = [];
      if (st.data && spec.outputs) try { kids.push(...spec.outputs(X)); } catch (e) { kids.push(el("p", { class: "stu-note err" }, String(e.message || e))); }
      if (spec.note) kids.push(el("p", { class: "stu-note" }, spec.note));
      out.replaceChildren(...kids);
    }
    function drawFoot() { foot.textContent = spec.steps[st.step].foot || ""; }
    async function draw() {
      if (!st.data || !alive()) return;
      if (busy) { queued = true; return; } busy = true;
      try {
        const tr = [...s3Floor(), ...(await spec.traces(X))], ax = { visible: false, showgrid: false, zeroline: false, showbackground: false };
        await Plotly.react(plot, tr, { margin: { l: 0, r: 0, t: 0, b: 0 }, paper_bgcolor: WS_C.navy, plot_bgcolor: WS_C.navy, showlegend: false, uirevision: spec.id,
          font: { family: S3_FONT, color: "#c9d6ee", size: 11 }, hoverlabel: { bgcolor: "#000e2f", bordercolor: WS_C.orange, font: { family: S3_FONT, color: "#fff", size: 12 } },
          scene: { aspectmode: "data", bgcolor: WS_C.navy, xaxis: ax, yaxis: ax, zaxis: ax, camera: { eye: eye(), up: { x: 0, y: 0, z: 1 }, center: { x: 0.02, y: 0, z: -0.12 } }, dragmode: "orbit" } },
          { responsive: true, displaylogo: false, displayModeBar: false, scrollZoom: true });
      } catch (e) { st.drawErr = `${spec.steps[st.step].name}: ${e.message || e}`; }
      finally { busy = false; if (queued) { queued = false; draw(); } }
    }
    function redraw() { drawHead(); drawSteps(); drawTitle(); drawCtl(); drawOut(); drawFoot(); draw(); }
    new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
    if (spec.tick) { const loop = (now) => { if (!alive()) return; requestAnimationFrame(loop); const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      if (dt < 0.066 && last) return; last = now; if (st.play && visible && !document.hidden && st.data && plot.data && !busy) spec.tick(X, dt); }; requestAnimationFrame(loop); }
    redraw();
    if (!st.data) spec.load().then((d) => { st.data = d; st.err = null; if (alive()) redraw(); }, (e) => { st.err = String(e.message || e); if (alive()) redraw(); });
  }, { wide: true, first: true });
}
