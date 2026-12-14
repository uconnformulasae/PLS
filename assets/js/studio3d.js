/* Studio 3-D: an animated, labelled 3-D model of the part each studio is about, on the Studios page (studios.js).

   mount(host, o) draws the model of studio o.id into host and returns the viewer:
     { parts: [{ id, label, desc, color }], setLabels(b), setContext(b), setPart(id, shown), setLabel(id, shown),
       focus(id), dispose() }
   o = { id, car, geo (the car's geometry), cur(key) (an input's current value), R (the run's results), ev (event),
         wingEls(wing) (the wing elements with the wing designer's edits), state (kept by studios.js), save(), changed() }

   Everything is built from the car's own data: the frame tubes and suspension hard points, the wing sections, the
   engine, gearbox, sprocket, brake, pack inputs. The motion replays the simulated lap (or the endurance for
   temperatures, fuel and charge): gear, rpm, throttle, damper travel, wheel loads, aero loads, brake temperatures.
   Where a shape is not in the data (a crankcase, a caliper, a radiator core) it is a plain box or cylinder of
   about the right size, to show where the part is and what it does, not a CAD model.

   Coordinates: the lap sim's, x forward, y left, z up, metres, origin on the ground under the front axle centre. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const C = { navy: 0x000e2f, orange: 0xee6921, teal: 0x2dd4bf, blue: 0x3b82f6, sky: 0x7fb0ff, yellow: 0xfacc15, steel: 0xaab3c0, dark: 0x262b33,
  white: 0xffffff, red: 0xef4444, green: 0x22c55e, purple: 0x8b7cf6, grey: 0x64748b, ghost: 0x93a4c6 };
const LINK = { arm: 0x3b82f6, upright: 0xaab3c0, tie: 0x2dd4bf, rod: 0xee6921, rocker: 0xfacc15, damper: 0xef4444, arb: 0x8b7cf6 };
const D2R = Math.PI / 180, G0 = 9.81, SLOW = 1 / 160;            // SLOW: shafts turn at 1/160 of their real speed
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const mat = (color, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, metalness: 0.35, roughness: 0.5 }, o));
const glass = (color, opacity = 0.18) => mat(color, { transparent: true, opacity, depthWrite: false, metalness: 0.1, roughness: 0.3 });
const mesh = (g, m) => new THREE.Mesh(g, m);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, f) => a + (b - a) * f;
const cylY = (r, h, seg = 24, open = false) => new THREE.CylinderGeometry(r, r, h, seg, 1, open);
const cylZ = (r, h, seg = 24, open = false) => cylY(r, h, seg, open).rotateX(Math.PI / 2);
const cylX = (r, h, seg = 24, open = false) => cylY(r, h, seg, open).rotateZ(Math.PI / 2);
/* a rod of unit length along y, placed between two points by place() */
const rodGeo = new Map();
function rod(a, b, r, m) { if (!rodGeo.has(r)) rodGeo.set(r, cylY(r, 1, 12)); const s = mesh(rodGeo.get(r), m); place(s, a, b); return s; }
function place(o, a, b) {
  const d = v3().subVectors(b, a), L = d.length() || 1e-6;
  o.position.copy(a).addScaledVector(d, 0.5); o.scale.set(1, L, 1); o.quaternion.setFromUnitVectors(v3(0, 1, 0), d.divideScalar(L));
}
const pipe = (pts, r, m, seg = 64) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 10, false), m);
const box = (w, d, h, m) => mesh(new THREE.BoxGeometry(w, d, h), m);
/* a spur gear or sprocket, axis along y */
function gearGeo(r, teeth, w, pointed = false) {
  const s = new THREE.Shape(), h = Math.min(0.005, r * 0.14), n = Math.max(8, teeth | 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, da = Math.PI * 2 / n;
    const pts = pointed ? [[r - h, a], [r, a + da * 0.5], [r - h, a + da]] : [[r - h, a], [r - h, a + da * 0.15], [r, a + da * 0.3], [r, a + da * 0.55], [r - h, a + da * 0.7]];
    pts.forEach(([rr, aa], k) => { const x = rr * Math.cos(aa), y = rr * Math.sin(aa); i === 0 && k === 0 ? s.moveTo(x, y) : s.lineTo(x, y); });
  }
  s.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, Math.min(0.012, r * 0.35), 0, Math.PI * 2, true); s.holes.push(hole);
  return new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -w / 2).rotateX(Math.PI / 2);
}
const sprocketR = (N, p = 0.015875) => p / (2 * Math.sin(Math.PI / N));
/* a wheel: tire (lathe), rim, five spokes, hub; axis along y. spin is the part that turns. */
function wheel(Rt, wt, Rr, tireMat, rimMat) {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const k = Math.min(0.03, wt * 0.18), prof = [];
  prof.push(new THREE.Vector2(Rr, -wt / 2), new THREE.Vector2(Rt - k, -wt / 2));
  for (let i = 1; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * Math.PI / 2; prof.push(new THREE.Vector2(Rt - k + k * Math.cos(a), -wt / 2 + k + k * Math.sin(a))); }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; prof.push(new THREE.Vector2(Rt - k + k * Math.cos(a), wt / 2 - k + k * Math.sin(a))); }
  prof.push(new THREE.Vector2(Rr, wt / 2));
  spin.add(mesh(new THREE.LatheGeometry(prof, 48), tireMat));
  spin.add(mesh(cylY(Rr * 0.98, wt * 0.92, 32, true), rimMat));
  for (let i = 0; i < 5; i++) { const s = box(Rr * 0.9, 0.012, 0.022, rimMat); const a = (i / 5) * Math.PI * 2; s.position.set(Math.cos(a) * Rr * 0.45, wt * 0.3, Math.sin(a) * Rr * 0.45); s.rotation.y = -a; spin.add(s); }
  spin.add(mesh(cylY(0.035, wt * 0.5, 16), rimMat));
  g.userData.spin = spin;
  return g;
}
/* a flat arrow from a to b */
function arrow(color) {
  const g = new THREE.Group(), m = mat(color, { emissive: color, emissiveIntensity: 0.35 });
  const shaft = mesh(cylY(0.007, 1, 10), m), head = mesh(new THREE.ConeGeometry(0.02, 0.05, 14), m);
  g.add(shaft, head);
  g.userData.set = (a, b) => {
    const d = v3().subVectors(b, a), L = d.length(); g.visible = L > 0.01; if (!g.visible) return;
    const u = d.clone().divideScalar(L), sh = Math.max(0.001, L - 0.05);
    place(shaft, a, a.clone().addScaledVector(u, sh));
    head.position.copy(a).addScaledVector(u, sh + 0.025); head.quaternion.setFromUnitVectors(v3(0, 1, 0), u);
  };
  return g;
}
/* colour ramps */
const ramp = (stops) => (f) => { f = clamp(f, 0, 1) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(f)), t = f - i;
  return new THREE.Color(stops[i]).lerp(new THREE.Color(stops[i + 1]), t); };
const HEAT = ramp([0x3b82f6, 0x2dd4bf, 0xfacc15, 0xee6921, 0xef4444]);
const GLOW = ramp([0x4b5563, 0x7f1d1d, 0xdc2626, 0xf97316, 0xfde047]);

/* a time series sampler: at(tau, key) interpolates a channel at time tau (wrapped to the series' length) */
function series(ch, tKey) {
  const t = ch && ch[tKey]; if (!t || t.length < 2) return null;
  const t0 = t[0], T = t[t.length - 1] - t0;
  const idx = (tau) => { tau = t0 + ((tau % T) + T) % T; let lo = 0, hi = t.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= tau) lo = m; else hi = m; } return [lo, (tau - t[lo]) / ((t[hi] - t[lo]) || 1)]; };
  return { T, ch, at(tau, k, d = 0) { const a = ch[k]; if (!a) return d; const [i, f] = idx(tau), x = a[i], y = a[Math.min(i + 1, a.length - 1)];
    return typeof x === "number" && typeof y === "number" ? x + (y - x) * f : x ?? d; } };
}
const fmt = (x, d = 0) => (x == null || !isFinite(x) ? "–" : Number(x).toFixed(d));

// ==================================================================== the viewer
export function mount(host, o) {
  const build = MODELS[o.id];
  if (!build) return null;
  const st = o.state;
  const wrap = document.createElement("div"); wrap.className = "v3";
  const pins = document.createElement("div"); pins.className = "v3-pins";
  const hud = document.createElement("div"); hud.className = "v3-hud";
  const bar = document.createElement("div"); bar.className = "v3-bar";
  const tools = document.createElement("div"); tools.className = "v3-tools";
  const hint = document.createElement("div"); hint.className = "v3-touchhint"; hint.textContent = "Drag sideways to turn · pinch to zoom · swipe up/down to scroll";
  wrap.append(pins, hud, tools, bar, hint); host.append(wrap);
  ["pointerdown", "wheel"].forEach((ev) => wrap.addEventListener(ev, () => hint.classList.add("gone"), { once: true, passive: true }));
  setTimeout(() => hint.classList.add("gone"), 6000);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.localClippingEnabled = true;                            // the fuel tank's level is a clipping plane
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(C.navy); renderer.outputColorSpace = THREE.SRGBColorSpace;
  wrap.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.navy, 6, 14);
  const camera = new THREE.PerspectiveCamera(34, 1.6, 0.01, 60); camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = 0.08;
  scene.add(new THREE.HemisphereLight(0xdce6ff, 0x0a1a3a, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(2.5, 2, 4); scene.add(sun);
  const rim = new THREE.DirectionalLight(0x7fb0ff, 0.7); rim.position.set(-3, -2, 2); scene.add(rim);
  // the blueprint floor
  const grid = new THREE.GridHelper(8, 80, 0x2a4580, 0x13265a); grid.rotation.x = Math.PI / 2; grid.position.set(-0.75, 0, 0);
  grid.material.transparent = true; grid.material.opacity = 0.55; scene.add(grid);

  const parts = [], context = new THREE.Group(); scene.add(context);
  const K = {
    THREE, C, scene, context, o, cur: (k, d) => { const v = o.cur(k); return v == null || v === "" ? d : v; }, R: o.R, geo: o.geo,
    /* add(id, label, desc, object, anchor, color): one named part; anchor is a point or a function giving one */
    add(id, label, desc, obj, anchor, color = C.orange) {
      scene.add(obj); const p = { id, label, desc, obj, anchor, color: "#" + new THREE.Color(color).getHexString() };
      obj.traverse((m) => { if (m.material) { m.material = m.material.clone(); m.material.userData.op = m.material.opacity; m.material.userData.tr = m.material.transparent; } });
      parts.push(p); return obj;
    },
  };
  let model;
  try { model = build(K); } catch (e) { wrap.remove(); throw e; }

  // ---------------------------------------------------------------- labels
  const pinOf = new Map();
  const lines = document.createElementNS("http://www.w3.org/2000/svg", "svg"); lines.setAttribute("class", "v3-lines"); pins.append(lines);
  parts.forEach((p, i) => {
    const d = document.createElement("div"); d.className = "v3-pin"; d.style.setProperty("--c", p.color);
    const t = document.createElement("button"); t.className = "v3-pin-t"; t.textContent = p.label; t.title = p.desc + " (click to pick it out)";
    t.onclick = () => api.focus(p.id);
    const x = document.createElement("button"); x.className = "v3-pin-x"; x.textContent = "×"; x.title = "Remove this label"; x.setAttribute("aria-label", `Remove the ${p.label} label`);
    x.onclick = (e) => { e.stopPropagation(); api.setLabel(p.id, false); };
    const num = document.createElement("i"); num.className = "v3-num"; num.textContent = i + 1;      // shown on a narrow model
    d.onclick = (e) => { if (e.target === d || e.target === num) api.focus(p.id); };
    d.append(num, t, x); pins.append(d); pinOf.set(p.id, d);
  });
  const anchorOf = (p) => (typeof p.anchor === "function" ? p.anchor() : p.anchor);

  // ---------------------------------------------------------------- tools and timeline
  const btn = (txt, title, fn) => { const b = document.createElement("button"); b.type = "button"; b.textContent = txt; b.title = title; b.onclick = fn; return b; };
  const bLab = btn("Labels", "Show or hide every part label", () => api.setLabels(!st.labels));
  const bCtx = btn("Car", "Show or hide the rest of the car around this part", () => api.setContext(!st.context));
  const bView = btn("Reset view", "Back to the starting view", () => frame());
  tools.append(bLab, bCtx, bView);
  const tl = model.timeline;
  const bPlay = btn("❚❚", "Pause", () => { playing = !playing; drawBar(); });
  const scrub = document.createElement("input"); scrub.type = "range"; scrub.min = 0; scrub.max = tl ? tl.T : 1; scrub.step = "any"; scrub.setAttribute("aria-label", "Time");
  scrub.oninput = () => { tau = +scrub.value; };
  const tTxt = document.createElement("span"); tTxt.className = "v3-t";
  const spd = document.createElement("select"); spd.setAttribute("aria-label", "Playback speed");
  for (const s of [0.1, 0.25, 0.5, 1]) { const op = document.createElement("option"); op.value = s; op.textContent = `${s}×`; spd.append(op); }
  spd.value = String(st.speed || 0.25); spd.onchange = () => { st.speed = +spd.value; o.save(); };
  const tName = document.createElement("span"); tName.className = "v3-tn"; tName.textContent = tl ? tl.name : "Loop";
  bar.append(bPlay, tName, scrub, tTxt, spd);
  let playing = true, tau = 0;
  const drawBar = () => { bPlay.textContent = playing ? "❚❚" : "▶"; bPlay.title = playing ? "Pause" : "Play"; };
  const drawTools = () => { bLab.classList.toggle("on", !!st.labels); bCtx.classList.toggle("on", !!st.context); };

  // ---------------------------------------------------------------- visibility, focus
  let focused = null;
  function applyParts() {
    context.visible = !!st.context;
    for (const p of parts) {
      p.obj.visible = !st.hidden.includes(p.id);
      const dim = focused && focused !== p.id;
      p.obj.traverse((m) => { const M = m.material; if (!M || !M.userData) return;
        M.transparent = dim ? true : M.userData.tr; M.opacity = dim ? Math.min(0.08, M.userData.op) : M.userData.op; M.depthWrite = !M.transparent; });
    }
    drawTools();
  }
  const api = {
    parts: parts.map(({ id, label, desc, color }) => ({ id, label, desc, color })),
    get focused() { return focused; },
    setLabels(b) { st.labels = b; o.save(); drawTools(); o.changed(); },
    setContext(b) { st.context = b; o.save(); applyParts(); o.changed(); },
    setPart(id, on) { st.hidden = st.hidden.filter((x) => x !== id); if (!on) st.hidden.push(id); if (!on && focused === id) focused = null; o.save(); applyParts(); o.changed(); },
    setLabel(id, on) { st.unlabeled = st.unlabeled.filter((x) => x !== id); if (!on) st.unlabeled.push(id); o.save(); o.changed(); },
    focus(id) { focused = focused === id || !id ? null : id; if (focused && st.hidden.includes(focused)) st.hidden = st.hidden.filter((x) => x !== focused); applyParts(); o.changed(); },
    resetParts() { st.hidden = []; st.unlabeled = []; focused = null; st.labels = true; o.save(); applyParts(); o.changed(); },
    dispose,
  };

  // ---------------------------------------------------------------- camera
  function frame() {
    const b = new THREE.Box3(); (model.focus || parts.map((p) => p.obj)).forEach((x) => b.expandByObject(x));
    if (b.isEmpty()) b.set(v3(-2, -0.7, 0), v3(0.6, 0.7, 1));
    const c = b.getCenter(v3()), size = b.getSize(v3()).length(), dir = v3(...(model.view || [1, 0.9, 0.55])).normalize();
    const dist = (size / 2) / Math.tan((camera.fov * D2R) / 2) * (model.zoom || 1.05) * Math.max(1, 1.15 / (camera.aspect || 1.6));   // a tall, narrow view (a phone) backs off to fit the width
    controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, Math.max(0.35, dist));
    camera.near = Math.max(0.005, dist / 200); camera.updateProjectionMatrix(); controls.update();
  }

  // ---------------------------------------------------------------- loop
  let raf = 0, last = performance.now(), visible = true, W = 0, H = 0, hudText = "";
  const io = new IntersectionObserver((e) => { visible = e[0].isIntersecting; }); io.observe(wrap);
  const ro = new ResizeObserver(() => { W = wrap.clientWidth; H = wrap.clientHeight; if (!W || !H) return; renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); });
  ro.observe(wrap);
  const tmp = v3();
  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (!host.isConnected) return dispose();
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!visible) return;
    const sp = +spd.value || 0.25;
    if (playing && tl) tau = (tau + dt * sp) % tl.T;
    const s = model.update(tau, playing ? dt * sp : 0, dt) || "";
    if (s !== hudText) { hudText = s; hud.innerHTML = s; }
    if (tl && document.activeElement !== scrub) scrub.value = tau;
    if (tl) tTxt.textContent = `${fmt(tau, 1)} / ${fmt(tl.T, 1)} s`;
    controls.update(); renderer.render(scene, camera);
    // labels: callouts in two columns (left and right edges) with a leader line to each part, spaced so none overlap
    const shown = [];
    for (const p of parts) {
      const d = pinOf.get(p.id), show = st.labels && p.obj.visible && !st.unlabeled.includes(p.id) && (!focused || focused === p.id);
      if (!show) { d.style.display = "none"; continue; }
      const a = anchorOf(p); if (!a) { d.style.display = "none"; continue; }
      tmp.copy(a).project(camera);
      if (tmp.z > 1 || tmp.x < -1.05 || tmp.x > 1.05 || tmp.y < -1.05 || tmp.y > 1.05) { d.style.display = "none"; continue; }
      if (d.style.display === "none" || !d._w) { d.style.display = ""; d._w = d.offsetWidth || 110; }
      shown.push({ p, d, x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H });
      d.classList.toggle("on", focused === p.id);
    }
    /* a narrow model (a phone) has no room for two columns of names: numbered dots on the parts instead, a tap names one */
    const dots = W < 560;
    if (dots !== pins.classList.contains("dots")) { pins.classList.toggle("dots", dots); pinOf.forEach((d) => { d._w = 0; }); }
    if (dots) { for (const q of shown) q.d.style.transform = `translate(${(q.x - 11).toFixed(1)}px, ${(q.y - 11).toFixed(1)}px)`; lines.innerHTML = ""; return; }
    const top_ = 74, bot = H - 58, gap = 27, segs = [];
    for (const left of [true, false]) {
      const col = shown.filter((q) => (q.x < W / 2) === left).sort((a, b) => a.y - b.y);
      let y = top_; for (const q of col) { q.sy = Math.max(y, Math.min(bot, q.y) - 12); y = q.sy + gap; }
      let over = col.length ? col[col.length - 1].sy - (bot - 24) : 0;            // ran off the bottom: shift the column up
      for (let k = col.length - 1; k >= 0 && over > 0; k--) { const q = col[k]; q.sy -= over; over = k ? col[k - 1].sy + gap - q.sy : 0; }
      for (const q of col) { const px = left ? 10 : W - 10 - q.d._w; q.d.style.transform = `translate(${px}px, ${q.sy}px)`;
        segs.push(`<path d="M${q.x.toFixed(1)},${q.y.toFixed(1)} L${(left ? px + q.d._w : px).toFixed(1)},${(q.sy + 12).toFixed(1)}" stroke="${q.p.color}"/><circle cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="3.5" fill="${q.p.color}"/>`); }
    }
    lines.innerHTML = segs.join("");
  }
  function dispose() {
    cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); controls.dispose();
    scene.traverse((m) => { if (m.geometry) m.geometry.dispose(); if (m.material) [].concat(m.material).forEach((x) => x.dispose()); });
    renderer.dispose(); rodGeo.clear(); wrap.remove();
  }
  drawBar(); applyParts(); requestAnimationFrame(() => { W = wrap.clientWidth; H = wrap.clientHeight; renderer.setSize(W, H, false); camera.aspect = W / H || 1.6; frame(); });
  raf = requestAnimationFrame(tick);
  return api;
}

// ==================================================================== shared: the car around a part
const lapOf = (K) => { const L = K.R.laps || {}, e = L[K.o.ev] && L[K.o.ev].channels ? K.o.ev : "autocross"; const s = series(L[e] && L[e].channels, "t"); if (s) s.name = `${e[0].toUpperCase() + e.slice(1)} lap · simulated`; return s; };
const endurOf = (K) => { const s = series(K.R.endurance_trace, "t_elapsed"); if (s) s.name = "Endurance · simulated"; return s; };
function corners(K) {
  const H = K.geo.hardpoints;
  const out = {};
  for (const a of ["front", "rear"]) {
    const w = Object.assign({}, H[a].wheel), x0 = a === "front" ? w.x_offset : 0;
    if (a === "front") { const t = K.cur("vehicle:geometry.track_front"); if (t) w.half_track = t / 2; }
    else { const t = K.cur("vehicle:geometry.track_rear"); if (t) w.half_track = t / 2; const wb = K.cur("vehicle:geometry.wheelbase"); if (wb) w.x_offset = -wb; }
    const pts = {}; for (const [n, p] of Object.entries(H[a].points)) pts[n] = v3(p[0] + x0, p[1], p[2]);
    out[a] = { w, pts, x: w.x_offset, R: w.tire_diameter / 2 };
  }
  return out;
}
const sideP = (p, s) => v3(p.x, s * p.y, p.z);
function frameNodes(K) {
  const F = K.geo.frame; if (!F) return null;
  const N = F.nodes, T = F.tubes, memo = new Map();
  const end = (ti, k) => {
    const key = ti * 2 + k; if (memo.has(key)) return memo.get(key); memo.set(key, null);
    const t = T[ti], n = t.n[k]; let p;
    if (n >= 0) p = N[n]; else if (t.host && t.host[k]) { const [hi, f] = t.host[k]; const a = end(hi, 0), b = end(hi, 1); p = a && b ? a.map((v, i) => v + f * (b[i] - v)) : null; }
    if (p && t.off && t.off[k]) p = p.map((v, i) => v + t.off[k][i]);
    memo.set(key, p); return p;
  };
  const car = (p) => p && v3(-p[0], -p[1], p[2]);                      // frame data: x rearward, y right
  return { tubes: T.map((t, i) => [car(end(i, 0)), car(end(i, 1)), t]).filter(([a, b]) => a && b), nodes: N.map(car), sizes: F.sizes || [] };
}
/* the car around the part: frame as lines, suspension as lines, wheels faint. Returns the wheels to turn. */
function carAround(K, { frame = true, susp = true, wheels = true, solidWheels = false } = {}) {
  const g = K.context, out = { wheels: {} };
  const line = (pairs, color, op) => { const geo = new THREE.BufferGeometry().setFromPoints(pairs.flat()); return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op })); };
  if (frame) { const F = frameNodes(K); if (F) g.add(line(F.tubes.map(([a, b]) => [a, b]), C.ghost, 0.35)); }
  const cs = corners(K);
  if (susp) {
    const pr = [];
    for (const a of ["front", "rear"]) for (const s of [1, -1]) for (const [p, q] of K.geo.hardpoints.links) { const A = cs[a].pts[p], B = cs[a].pts[q]; if (A && B) pr.push([sideP(A, s), sideP(B, s)]); }
    g.add(line(pr, C.sky, 0.4));
  }
  if (wheels) for (const a of ["front", "rear"]) for (const s of [1, -1]) {
    const w = cs[a].w, wh = wheel(w.tire_diameter / 2, w.tire_width, w.rim_diameter / 2,
      solidWheels ? mat(0x1b1f26, { roughness: 0.9 }) : glass(0x8090b0, 0.16), solidWheels ? mat(0x9aa3ae) : glass(0x8090b0, 0.12));
    wh.position.set(w.x_offset, s * w.half_track, w.tire_diameter / 2); g.add(wh);
    out.wheels[(a === "front" ? "f" : "r") + (s > 0 ? "l" : "r")] = wh;
  }
  out.cs = cs;
  out.spin = (ang) => { for (const w of Object.values(out.wheels)) w.userData.spin.rotation.y = ang; };
  return out;
}
/* a chain around two sprockets in the x-z plane at y; returns update(offset) */
function chain(K, P1, r1, P2, r2, y, m) {
  const dx = P2.x - P1.x, dz = P2.z - P1.z, d = Math.hypot(dx, dz), th = Math.atan2(dz, dx), ph = Math.acos(clamp((r1 - r2) / d, -1, 1));
  const pts = [], arc = (c, r, a0, a1) => { const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * r / 0.004)); for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([c.x + r * Math.cos(a), c.z + r * Math.sin(a)]); } };
  arc(P1, r1, th + ph, th + 2 * Math.PI - ph); arc(P2, r2, th - ph, th + ph); pts.push(pts[0]);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = cum[cum.length - 1], p = 0.0159, n = Math.floor(L / p);
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.014, 0.009, 0.006), m, n);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = v3(1, 1, 1), P = v3();
  const at = (s) => { s = ((s % L) + L) % L; let lo = 0, hi = cum.length - 1; while (hi - lo > 1) { const md = (lo + hi) >> 1; if (cum[md] <= s) lo = md; else hi = md; }
    const f = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1), a = pts[lo], b = pts[hi]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, Math.atan2(b[1] - a[1], b[0] - a[0])]; };
  const upd = (off) => { for (let i = 0; i < n; i++) { const [x, z, an] = at(i * L / n + off); P.set(x, y, z); Q.setFromAxisAngle(v3(0, 1, 0), -an); M.compose(P, Q, S); inst.setMatrixAt(i, M); } inst.instanceMatrix.needsUpdate = true; };
  upd(0); inst.userData.upd = upd; return inst;
}
/* particles running along a curve; color(i) gives each a colour */
function flow(curve, n, r, m) {
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(r, 8, 6), m, n), M = new THREE.Matrix4();
  inst.userData.upd = (off) => { for (let i = 0; i < n; i++) { const p = curve.getPointAt((((i / n) + off) % 1 + 1) % 1); M.makeTranslation(p.x, p.y, p.z); inst.setMatrixAt(i, M); } inst.instanceMatrix.needsUpdate = true; };
  inst.userData.upd(0); return inst;
}
const curveOf = (pts) => new THREE.CatmullRomCurve3(pts);
const hudLine = (kicker, ...bits) => `<b>${kicker}</b><span>${bits.filter(Boolean).join("<i>·</i>")}</span>`;
const sideOut = (ay) => (ay >= 0 ? -1 : 1);                          // a left turn (ay > 0) loads the right side

// ==================================================================== placeholders for the team's own parts
/* The CT-17 IC has its own top-entry intake and its own fuel tank. Their CAD changes year to year and isn't in the
   site yet, so these are ROUGH shapes from the numbers below (metres). Change the numbers, or swap the two builders
   (intakeParts, tankShape) for the CAD when it's in. */
const INTAKE = {
  inletHeight: 0.3,       // top of the air filter above the plenum's centre
  filter: [0.05, 0.09],   // radius, length
  throttle: [0.03, 0.04], // throttle body radius, length
  restrictor: 0.15,       // length of the converging-diverging restrictor (20 mm throat)
  plenum: [0.06, 0.045],  // half-height, half-depth of the plenum box over the cylinders (its length spans the head)
  above: 0.12,            // plenum centre above the head's intake side
  runner: 0.016,          // runner radius
};
const FUEL_TANK = {
  at: [-0.8, 0, 0.36],    // car position of the tank's bottom centre (behind the seat, ahead of the engine)
  width: 0.26,            // across the car
  /* side view, x forward / z up, before it is scaled to the tank volume: sloped front to follow the seat back,
     a sump at the rear bottom for the pump pickup, a filler neck on top */
  profile: [[-0.09, 0], [0.01, 0], [0.01, 0.04], [0.1, 0.04], [0.16, 0.24], [0.12, 0.28], [-0.1, 0.28], [-0.13, 0.08], [-0.09, 0.05]],
};

/* the fuel tank (placeholder, see FUEL_TANK): the side profile extruded across the car, scaled to the tank volume.
   Returns the group, a setLevel(fraction) that moves the fuel's surface, and the sump and top points for lines and labels. */
function tankShape(vol) {
  const T = FUEL_TANK, P = T.profile, area = Math.abs(P.reduce((a, [x, z], i) => { const [x2, z2] = P[(i + 1) % P.length]; return a + x * z2 - x2 * z; }, 0)) / 2;
  const k = Math.sqrt((vol * 1.08) / (area * T.width)), pts = P.map(([x, z]) => [x * k, z * k]), H = Math.max(...pts.map((q) => q[1]));
  const geoOf = (q, inset) => { const sh = new THREE.Shape(q.map(([x, z]) => new THREE.Vector2(x, z)));
    const g = new THREE.ExtrudeGeometry(sh, inset ? { depth: T.width - 0.012, bevelEnabled: false } : { depth: T.width - 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 3 });
    return g.translate(0, 0, -(inset ? T.width - 0.012 : T.width - 0.02) / 2).rotateX(Math.PI / 2); };
  const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cz = H / 2, inner = pts.map(([x, z]) => [cx + (x - cx) * 0.95, cz + (z - cz) * 0.95]);
  const g = new THREE.Group(); g.position.set(...T.at);
  g.add(mesh(geoOf(pts, false), glass(0xc9d6ee, 0.22)));
  const fuelMat = mat(0xfacc15, { transparent: true, opacity: 0.75, emissive: 0xca8a04, emissiveIntensity: 0.25, side: THREE.DoubleSide });
  const fuel = mesh(geoOf(inner, true), fuelMat); g.add(fuel);
  const tops = pts.filter((q) => q[1] > H - 1e-6), topX = tops.reduce((a, q) => a + q[0], 0) / Math.max(1, tops.length);
  const neck = mesh(cylZ(0.022, 0.05, 20), glass(0xc9d6ee, 0.35)); neck.position.set(topX, T.width * 0.25, H + 0.03); g.add(neck);
  const cap = mesh(cylZ(0.03, 0.014, 24), mat(0x1f2937, { metalness: 0.4 })); cap.position.set(topX, T.width * 0.25, H + 0.06); g.add(cap);
  const sumpPt = pts.reduce((m, q) => (q[1] < m[1] || (q[1] === m[1] && q[0] < m[0]) ? q : m));
  const pump = mesh(cylZ(0.016, 0.05, 16), mat(0x374151, { metalness: 0.5 })); pump.position.set(sumpPt[0] + 0.03, -T.width * 0.25, 0.03); g.add(pump);
  // fraction full -> height: the area of the inner profile below each height, inverted
  const below = (h) => { const out = []; for (let i = 0; i < inner.length; i++) { const a = inner[i], b = inner[(i + 1) % inner.length], ia = a[1] <= h, ib = b[1] <= h;
      if (ia) out.push(a); if (ia !== ib) { const t = (h - a[1]) / (b[1] - a[1]); out.push([a[0] + t * (b[0] - a[0]), h]); } }
    return out.length < 3 ? 0 : Math.abs(out.reduce((s_, [x, z], i) => { const [x2, z2] = out[(i + 1) % out.length]; return s_ + x * z2 - x2 * z; }, 0)) / 2; };
  const zs = [...Array(41)].map((_, i) => (i / 40) * H), A = zs.map(below), Amax = A[40] || 1;
  const hOf = (f) => { const a = f * Amax; let i = 0; while (i < 39 && A[i + 1] < a) i++; return zs[i] + ((a - A[i]) / Math.max(1e-9, A[i + 1] - A[i])) * (zs[i + 1] - zs[i]); };
  return { g, fuel, H, k, sump: v3(T.at[0] + sumpPt[0] + 0.03, T.at[1] - T.width * 0.25, T.at[2] + 0.01), top: v3(T.at[0] + topX, T.at[1] + T.width * 0.25, T.at[2] + H + 0.07),
    setLevel(frac, slosh = 0) { const fuel = this.fuel, pl = fuel.material.clippingPlanes && fuel.material.clippingPlanes[0]; if (!pl) return;
      pl.normal.copy(v3(Math.sin(slosh), 0, -1).normalize()); pl.constant = T.at[2] + hOf(clamp(frac, 0, 1)) + 1e-4; fuel.visible = frac > 0.002; } };
}

// ==================================================================== the engine (IC): built once, used by three studios
function engineParts(K, { detail = true, label = true } = {}) {
  const bore = K.cur("pt:engine.bore", 0.067), stroke = K.cur("pt:engine.stroke", 0.0425), n = Math.round(K.cur("pt:engine.cylinders", 4));
  const r = stroke / 2, l = 2 * stroke, pitch = bore + 0.014, tilt = 30 * D2R, len = n * pitch + 0.03;
  const O = v3(-1.12, 0, 0.2);
  const CF = new THREE.Group(); CF.position.copy(O); CF.rotation.y = tilt; CF.updateMatrixWorld(true);  // local z: the cylinder axis
  const W = (x, y, z) => CF.localToWorld(v3(x, y, z));
  const ys = [...Array(n)].map((_, i) => ((n - 1) / 2 - i) * pitch);          // cylinder 1 on the left
  const pH = bore * 0.5, deck = r + l + pH * 0.6 + 0.003;
  const add = (id, lab, desc, obj, anchor, col) => { if (!label) { K.context.add(obj); return obj; } return K.add(id, lab, desc, obj, anchor, col); };
  const grp = () => { const g = new THREE.Group(); g.position.copy(O); g.rotation.y = tilt; return g; };
  const E = { O, CF, W, ys, r, l, deck, pH, bore, n, tilt, pitch, len };
  E.plenumC = W(-0.06, 0, deck).add(v3(0, 0, INTAKE.above));        // top-entry plenum: over the intake side of the head
  E.railAt = (y) => { const port = W(-0.034, y, deck + 0.03); return port.clone().lerp(E.plenumC.clone().setY(y), 0.4).add(v3(0.03, 0, 0)); };

  const blockG = grp();
  const bl = box(bore + 0.04, len, deck - 0.03, glass(0xc9d6ee, 0.1)); bl.position.z = (deck + 0.03) / 2; blockG.add(bl);
  const cc = box(0.17, len, 0.11, glass(0xc9d6ee, 0.08)); cc.position.set(-0.03, 0, -0.03); blockG.add(cc);
  const gb = box(0.16, len * 0.92, 0.13, glass(0xc9d6ee, 0.08)); gb.position.set(-0.15, 0, -0.01); blockG.add(gb);
  for (const y of ys) { const lin = mesh(cylZ(bore / 2 + 0.002, deck - r + 0.01, 24, true), glass(0xc9d6ee, 0.22)); lin.position.set(0, y, (deck + r) / 2); blockG.add(lin); }
  add("block", "Cylinder block", `${n} cylinders, ${fmt(bore * 1e3, 0)} mm bore, ${fmt(stroke * 1e3, 1)} mm stroke, cut away so the pistons show.`, blockG, () => W(bore / 2 + 0.02, ys[0], deck * 0.6), C.steel);
  const headG = grp();
  const hd = box(bore + 0.06, len, 0.07, glass(0xc9d6ee, 0.16)); hd.position.z = deck + 0.035; headG.add(hd);
  const cv = box(bore + 0.04, len * 0.96, 0.03, glass(0x7fb0ff, 0.22)); cv.position.z = deck + 0.085; headG.add(cv);
  add("head", "Cylinder head", "Four valves a cylinder, the ports and the spark plugs; the cam cover on top.", headG, () => W(0, ys[n - 1], deck + 0.1), C.sky);
  const E2 = { headG, blockG };
  if (!detail) return Object.assign(E, E2, { update() {} });

  // moving parts
  const steel = mat(0xc4ccd6, { metalness: 0.6, roughness: 0.35 }), pist = [], rods = [], gas = [], plugs = [], vin = [], vex = [], webs = [];
  const pistonG = new THREE.Group(), rodG = new THREE.Group(), crankG = new THREE.Group(), gasG = new THREE.Group(), plugG = new THREE.Group(), valveG = new THREE.Group(), camG = new THREE.Group();
  [pistonG, rodG, crankG, gasG, plugG, valveG, camG].forEach((g) => { g.position.copy(O); g.rotation.y = tilt; });
  ys.forEach((y) => {
    const p = mesh(cylZ(bore / 2 - 0.001, pH, 28), steel); pistonG.add(p); pist.push(p);
    const c = rod(v3(), v3(0, 0, 1), 0.006, mat(0x9aa3ae, { metalness: 0.6 })); rodG.add(c); rods.push(c);
    const gm = mesh(cylZ(bore / 2 - 0.002, 1, 24), mat(C.blue, { transparent: true, opacity: 0.55, emissive: C.blue, emissiveIntensity: 0.2, depthWrite: false })); gasG.add(gm); gas.push(gm);
    const pl = rod(v3(0, y, deck - 0.002), v3(0, y, deck + 0.095), 0.005, mat(0xe5e7eb, { emissive: C.orange, emissiveIntensity: 0 })); plugG.add(pl); plugs.push(pl);
    for (const [arr, x] of [[vin, -0.014], [vex, 0.014]]) { const vg = new THREE.Group(); vg.add(rod(v3(x, y, deck), v3(x, y, deck + 0.05), 0.0025, steel)); const hd2 = mesh(cylZ(0.011, 0.002, 16), steel); hd2.position.set(x, y, deck); vg.add(hd2); valveG.add(vg); arr.push(vg); }
    const w = rod(v3(), v3(0, 0, 1), 0.009, mat(0x8892a0, { metalness: 0.6 })); crankG.add(w); webs.push(w);
  });
  crankG.add(rod(v3(0, -len / 2 - 0.02, 0), v3(0, len / 2 + 0.02, 0), 0.011, steel));
  const cams = [-0.014, 0.014].map((x) => { const cg = new THREE.Group(); cg.position.set(x, 0, deck + 0.06); cg.add(mesh(cylY(0.006, len, 12), steel));
    ys.forEach((y) => { const lobe = box(0.014, 0.01, 0.022, steel); lobe.position.set(0, y, 0.004); cg.add(lobe); }); camG.add(cg); return cg; });
  add("pistons", "Pistons", "Pushed down by the burning mixture on the power stroke; each one goes up and down twice a cycle.", pistonG, () => pist[0].getWorldPosition(v3()), C.steel);
  add("rods", "Connecting rods", "Join each piston to the crankshaft and turn its up-and-down into rotation.", rodG, () => rods[1].getWorldPosition(v3()), C.steel);
  add("crank", "Crankshaft", "Flat-plane: cylinders 1 and 4 at top dead centre together, 2 and 3 half a turn later. Firing order 1-2-4-3.", crankG, () => W(0, -len / 2 - 0.02, 0), C.steel);
  add("gas", "Combustion chambers", "The gas above each piston, coloured by stroke: intake blue, compression light blue, power orange, exhaust grey.", gasG, () => W(0, ys[2] ?? ys[0], deck - 0.01), C.blue);
  add("plugs", "Spark plugs", "Fire each cylinder near the top of its compression stroke: they flash orange.", plugG, () => W(0, ys[1], deck + 0.1), C.orange);
  add("valves", "Valves", "Intake valves (rear) open on the intake stroke, exhaust valves (front) on the exhaust stroke.", valveG, () => W(0.014, ys[0], deck + 0.03), C.steel);
  add("cams", "Camshafts", "Turn at half the crank speed and open the valves.", camG, () => W(-0.014, ys[n - 1], deck + 0.07), C.yellow);
  [pistonG, rodG, crankG, gasG, plugG, valveG, camG].forEach((g) => g.updateMatrixWorld(true));

  // intake (placeholder for the team's own top-entry intake, see INTAKE): air comes straight down from the top,
  // through the filter, throttle and restrictor into a plenum over the head, then runners down into each port
  const pc = E.plenumC, up = v3(0, 0, 1), [ph, pdep] = INTAKE.plenum, plen = len + 0.03;
  const inG = new THREE.Group();
  const plShape = new THREE.Shape(); { const w = pdep, h = ph, rr = 0.02; plShape.moveTo(-w + rr, -h); plShape.lineTo(w - rr, -h); plShape.quadraticCurveTo(w, -h, w, -h + rr);
    plShape.lineTo(w, h - rr); plShape.quadraticCurveTo(w, h, w - rr, h); plShape.lineTo(-w + rr, h); plShape.quadraticCurveTo(-w, h, -w, h - rr); plShape.lineTo(-w, -h + rr); plShape.quadraticCurveTo(-w, -h, -w + rr, -h); }
  const plGeo = new THREE.ExtrudeGeometry(plShape, { depth: plen, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 4, curveSegments: 6 });
  plGeo.translate(0, 0, -plen / 2).rotateX(Math.PI / 2);                // shape x → car x, shape y → car z, length along car y
  const pl = mesh(plGeo, glass(0x7fb0ff, 0.35)); pl.position.copy(pc); inG.add(pl);
  const topZ = pc.z + ph + 0.012;                                       // inlet stack, bottom up: restrictor, throttle, filter
  const prof = [[0.03, 0], [0.028, 0.02], [0.01, 0.4], [0.01, 0.47], [0.018, 0.75], [0.026, 1]].map(([rr, h]) => new THREE.Vector2(rr, h * INTAKE.restrictor));
  const vent = mesh(new THREE.LatheGeometry(prof, 28), mat(0xd1d5db, { side: THREE.DoubleSide, metalness: 0.5 }));
  vent.quaternion.setFromUnitVectors(v3(0, 1, 0), v3(0, 0, -1)); const rTop = topZ + INTAKE.restrictor; vent.position.set(pc.x, pc.y, rTop);   // converges from the top
  const restrictorG = new THREE.Group(); restrictorG.add(vent);
  const [tr, tl] = INTAKE.throttle, [fr, fl_] = INTAKE.filter;
  const thr = mesh(cylZ(tr, tl, 24), mat(0x4b5563, { metalness: 0.5 })); thr.position.set(pc.x, pc.y, rTop + tl / 2);
  const filtTop = Math.max(pc.z + INTAKE.inletHeight, rTop + tl + fl_);
  const filt = new THREE.Group(); filt.add(mesh(cylZ(fr, fl_, 28), mat(0xe5e7eb, { roughness: 0.9 })));
  for (let k = 0; k < 6; k++) { const ring = mesh(new THREE.TorusGeometry(fr + 0.001, 0.0025, 6, 28), mat(0x9ca3af)); ring.position.z = -fl_ / 2 + (k + 0.5) * fl_ / 6; filt.add(ring); }
  const capF = mesh(cylZ(fr + 0.004, 0.008, 28), mat(0x374151)); capF.position.z = fl_ / 2; filt.add(capF);
  filt.position.set(pc.x, pc.y, filtTop - fl_ / 2);
  if (filtTop - fl_ > rTop + tl + 0.005) inG.add(rod(v3(pc.x, pc.y, rTop + tl), v3(pc.x, pc.y, filtTop - fl_), tr * 0.95, glass(0x7fb0ff, 0.4)));
  const airC = curveOf([v3(pc.x, pc.y, filtTop + 0.06), v3(pc.x, pc.y, topZ), pc.clone()]);
  const air = flow(airC, 14, 0.006, mat(0xbfdbfe, { emissive: 0x60a5fa, emissiveIntensity: 0.8 })); inG.add(air);
  const runnerG = new THREE.Group(), injG = new THREE.Group(), runners = [];
  ys.forEach((y) => { const port = W(-0.034, y, deck + 0.03), a = v3(pc.x - pdep * 0.3, y * 0.95, pc.z - ph), mid = port.clone().lerp(a, 0.5).add(v3(-0.03, 0, 0));
    const rm = pipe([a, mid, port], INTAKE.runner, glass(0x7fb0ff, 0.45), 24); runnerG.add(rm); runners.push(rm);
    const rp = E.railAt(y); injG.add(rod(rp, rp.clone().lerp(port, 0.75), 0.005, mat(0x111827))); });
  injG.add(rod(E.railAt(ys[0] + 0.03), E.railAt(ys[n - 1] - 0.03), 0.006, mat(0x9ca3af)));
  const PH = " Rough shape until the team's CAD is in.";
  E.intake = [inG, filt, thr, restrictorG, runnerG];
  add("filter", "Air filter", "Clean air in, at the top of the inlet stack." + PH, filt, () => filt.position.clone().add(v3(0, 0, fl_ / 2)), C.white);
  add("throttle", "Throttle body", "The driver's throttle; it glows with the lap's throttle channel." + PH, thr, () => thr.position.clone(), C.grey);
  add("restrictor", "Restrictor", "The rule's single 20 mm (gasoline) throat every bit of air must pass, pointing straight down into the plenum: it caps the power at high rpm." + PH, restrictorG, () => v3(pc.x, pc.y, topZ + INTAKE.restrictor * 0.45), C.yellow);
  add("plenum", "Plenum", "The team's own top-entry plenum: air comes in from above and the four runners draw from underneath." + PH, inG, () => pc.clone().add(v3(pdep, len / 2, ph * 0.5)), C.sky);
  add("runners", "Intake runners", "From the bottom of the plenum down into each intake port." + PH, runnerG, () => runners[n - 1].geometry.parameters.path.getPointAt(0.5), C.sky);
  add("injectors", "Fuel injectors", "Spray fuel into each runner from the rail." + PH, injG, () => E.railAt(ys[0] + 0.03), C.teal);

  // exhaust: four primaries into one collector, then the muffler
  const exG = new THREE.Group(), prim = [], col = v3(O.x - 0.18, -0.08, 0.06), mufA = v3(O.x - 0.42, -0.2, 0.2), mufB = v3(O.x - 0.66, -0.22, 0.28);
  ys.forEach((y, i) => { const port = W(0.034, y, deck + 0.03), p1 = port.clone().add(v3(0.07, 0, -0.01)), p2 = v3(O.x + 0.13, y * 0.8, 0.1), p3 = v3(O.x - 0.02, y * 0.5 - 0.04, 0.05);
    const m = pipe([port, p1, p2, p3, col], 0.016, mat(0xb0b7c3, { metalness: 0.7, roughness: 0.3, emissive: C.orange, emissiveIntensity: 0 }), 48); exG.add(m); prim.push(m); });
  const collG = new THREE.Group(); collG.add(pipe([col, col.clone().add(v3(-0.1, -0.04, 0.03)), mufA], 0.022, mat(0xb0b7c3, { metalness: 0.7, roughness: 0.3 }), 24));
  const muf = rod(mufA, mufB, 0.055, mat(0x9ca3af, { metalness: 0.6, roughness: 0.35 }));
  add("exhaust", "Exhaust primaries", "One pipe from each exhaust port; the pipe glows while its cylinder exhausts.", exG, () => prim[0].geometry.parameters.path.getPointAt(0.35), C.orange);
  add("collector", "Collector", "The four primaries join here.", collG, () => col.clone(), C.steel);
  add("muffler", "Muffler", "Keeps the car under the sound limit.", muf, () => mufB.clone(), C.steel);

  // timing: firing order 1-2-4-3, 180° apart; phase 0 = top dead centre at ignition
  const fire = [0, 180, 540, 360].slice(0, n);
  const STROKE = [["POWER", C.orange], ["EXHAUST", C.grey], ["INTAKE", C.blue], ["COMPRESSION", C.sky]];
  let th = 0;
  E.update = (rpm, thrPct, dt) => {
    th = (th + (rpm || 0) * 6 * SLOW * dt) % 720;
    ys.forEach((y, i) => {
      const ph = ((th - fire[i]) % 720 + 720) % 720, g = ph * D2R, s = r * Math.cos(g) + Math.sqrt(l * l - r * r * Math.sin(g) ** 2);
      pist[i].position.set(0, y, s + pH * 0.1);
      const pin = v3(r * Math.sin(g), y, r * Math.cos(g));
      place(rods[i], pin, v3(0, y, s)); place(webs[i], v3(0, y, 0), pin);
      const crown = s + pH * 0.6, hgt = Math.max(0.002, deck - crown);
      gas[i].position.set(0, y, crown + hgt / 2); gas[i].scale.set(1, 1, hgt);
      const k = Math.floor(ph / 180), [, colr] = STROKE[k], m = gas[i].material, fresh = k === 0 ? 1 - ph / 180 : 0;
      m.color.setHex(colr); m.emissive.setHex(colr); m.emissiveIntensity = 0.2 + fresh * 1.2;
      plugs[i].material.emissiveIntensity = ph < 22 ? 2.5 * (1 - ph / 22) : 0;
      prim[i].material.emissiveIntensity = k === 1 ? 0.9 * Math.sin(((ph - 180) / 180) * Math.PI) : 0.05;
      const lift = (a, b) => (ph > a && ph < b ? Math.sin(((ph - a) / (b - a)) * Math.PI) * 0.008 : 0);
      vin[i].position.z = -lift(350, 590); vex[i].position.z = -lift(130, 370);
    });
    cams.forEach((c) => { c.rotation.y = -(th / 2) * D2R; });
    E._air = (E._air || 0) + (rpm / 12000) * (0.2 + (thrPct || 0) / 100) * dt * 0.6; air.userData.upd(E._air);
    thr.rotation.x = 0; thr.material.emissive = thr.material.emissive || new THREE.Color(); thr.material.emissive.setHex(C.orange); thr.material.emissiveIntensity = (thrPct || 0) / 100 * 0.5;
    const ph1 = ((th) % 720 + 720) % 720;
    return { crank: th % 720, stroke1: STROKE[Math.floor(ph1 / 180)][0] };
  };
  return Object.assign(E, E2);
}

// ==================================================================== the studios
const MODELS = {};

MODELS.enginestudio = (K) => {
  const car = carAround(K, { susp: true }), E = engineParts(K), lap = lapOf(K);
  return {
    timeline: lap, view: [-0.6, 1.0, 0.45], zoom: 1.0,
    focus: [E.blockG, E.headG, ...E.intake],
    update(tau, dt) {
      const rpm = lap ? lap.at(tau, "rpm") : 9000, thr = lap ? lap.at(tau, "throttle") : 100, v = lap ? lap.at(tau, "v") : 0, gear = lap ? Math.round(lap.at(tau, "gear")) : 0;
      const s = E.update(rpm, thr, dt);
      car.spin((car._a = (car._a || 0) - (v / car.cs.rear.R) * dt * 0.4));
      return hudLine(`Crank ${fmt(s.crank)}° · cylinder 1 ${s.stroke1}`, `${fmt(rpm)} rpm`, `throttle ${fmt(thr)} %`, `gear ${gear || "–"}`, `${fmt(v * 3.6)} km/h`, "shown at 1/160 speed");
    },
  };
};

MODELS.gearstudio = (K) => {
  const car = carAround(K), E = engineParts(K, { detail: false, label: false }), lap = lapOf(K);
  const ratios = K.cur("pt:gearbox.gear_ratios", [2.583, 2, 1.667, 1.444, 1.286, 1.15]), prim = K.cur("pt:gearbox.primary_ratio", 2.073);
  const Nf = K.cur("pt:final_drive.front_sprocket", 11), Nr = K.cur("pt:final_drive.rear_sprocket", 32), final = Nr / Nf;
  const O = E.O, Pin = v3(O.x - 0.11, 0, O.z + 0.045), Pout = v3(O.x - 0.2, 0, O.z - 0.005), Cd = Math.hypot(Pin.x - Pout.x, Pin.z - Pout.z);
  const steel = mat(0xc4ccd6, { metalness: 0.6, roughness: 0.35 }), w = 0.011, n = ratios.length, y0 = -0.09, dy = 0.18 / Math.max(1, n - 1);
  const inShaft = new THREE.Group(); inShaft.position.copy(Pin);
  inShaft.add(mesh(cylY(0.009, 0.3, 12), steel));
  const outGears = [], inGears = [];
  ratios.forEach((ra, i) => {
    const ri = Cd / (1 + ra), rO = Cd - ri, y = y0 + i * dy;
    const gi = mesh(gearGeo(ri, Math.round(ri / 0.0028), w), mat(C.steel, { metalness: 0.6, emissive: C.orange, emissiveIntensity: 0 })); gi.position.y = y; inShaft.add(gi); inGears.push(gi);
    const go = mesh(gearGeo(rO, Math.round(rO / 0.0028), w), mat(C.steel, { metalness: 0.6, emissive: C.orange, emissiveIntensity: 0 })); go.position.copy(Pout).setY(y); outGears.push(go);
  });
  const outG = new THREE.Group(); outGears.forEach((g) => outG.add(g));
  const outShaft = mesh(cylY(0.009, 0.34, 12), steel); outShaft.position.copy(Pout).setY(-0.02); outG.add(outShaft);
  const dog = mesh(cylY(0.02, 0.012, 16), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.5 })); dog.position.copy(Pout); outG.add(dog);
  K.add("inshaft", "Input shaft gears", "Driven by the clutch; every gear on it turns with it.", inShaft, () => Pin.clone().add(v3(0, y0, 0.05)), C.steel);
  K.add("outshaft", "Output shaft gears", "Each turns at its own speed until the dog ring locks the chosen gear to the shaft (orange).", outG, () => Pout.clone().add(v3(0, y0 + dy * (n - 1), -0.07)), C.steel);
  K.add("dog", "Dog ring (selected gear)", "Slides along the output shaft to lock one gear to it; it moves when the lap shifts.", dog, () => dog.position.clone(), C.orange);
  // primary drive and clutch, on the right side
  const yp = 0.135, dP = Math.hypot(Pin.x - O.x, Pin.z - O.z), rc = dP / (1 + prim), rb = dP - rc;
  const crankG = mesh(gearGeo(rc, Math.round(rc / 0.0028), 0.014), steel.clone()); crankG.position.copy(O).setY(yp);
  const basket = new THREE.Group(); basket.position.copy(Pin).setY(yp);
  basket.add(mesh(gearGeo(rb, Math.round(rb / 0.0028), 0.014), steel.clone()));
  const plates = new THREE.Group(); for (let i = 0; i < 7; i++) { const p = mesh(cylY(rb * 0.8, 0.0025, 28), mat(i % 2 ? 0x9aa3ae : 0x7c4a2d)); p.position.y = 0.012 + i * 0.005; plates.add(p); } basket.add(plates);
  basket.add(mesh(cylY(rb * 0.86, 0.05, 32, true), glass(0xc9d6ee, 0.25)).translateY(0.022));
  K.add("primary", "Primary drive", `Crank gear to clutch basket, ${fmt(prim, 3)}:1.`, crankG, () => crankG.position.clone().add(v3(0.0, 0.01, rc)), C.steel);
  K.add("clutch", "Clutch", "Friction and steel plates; it slips only at the launch.", basket, () => Pin.clone().setY(yp + 0.05).add(v3(0, 0, rb)), C.yellow);
  // sprockets, chain, the differential and halfshafts
  const ys = -0.14, rf = sprocketR(Nf), rr = sprocketR(Nr), Rax = car.cs.rear.R, Pd = v3(car.cs.rear.x, ys, Rax);
  const sf = mesh(gearGeo(rf, Nf, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sf.position.copy(Pout).setY(ys);
  const sr = mesh(gearGeo(rr, Nr, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sr.position.copy(Pd);
  const ch = chain(K, Pout, rf, Pd, rr, ys, mat(0x52525b, { metalness: 0.7 }));
  K.add("sprocket_f", `Front sprocket (${Nf}T)`, "On the gearbox output shaft.", sf, () => sf.position.clone().add(v3(0, 0, rf)), C.steel);
  K.add("chain", "Chain", `Final drive ${Nr}/${Nf} = ${fmt(final, 2)}:1.`, ch, () => Pout.clone().lerp(Pd, 0.5).setY(ys).add(v3(0, 0, (rf + rr) / 2)), C.grey);
  K.add("sprocket_r", `Rear sprocket (${Nr}T)`, "Bolted to the differential.", sr, () => Pd.clone().add(v3(0, 0, rr)), C.steel);
  const half = new THREE.Group(); for (const s of [1, -1]) half.add(rod(v3(Pd.x, s * 0.08, Rax), v3(Pd.x, s * (car.cs.rear.w.half_track - 0.07), Rax), 0.011, mat(0x9aa3ae, { metalness: 0.6 })));
  half.add(mesh(cylY(0.06, 0.12, 24), glass(0xc9d6ee, 0.3)).translateX(Pd.x).translateZ(Rax));
  K.add("halfshafts", "Differential and halfshafts", "Take the drive to the rear wheels.", half, () => v3(Pd.x, 0.3, Rax + 0.02), C.steel);
  let ac = 0, ai = 0, ao = 0, gangle = ratios.map(() => 0), aw = 0, off = 0, curGear = 1;
  return {
    timeline: lap, view: [0.4, -1.2, 0.55], zoom: 0.9,
    focus: [inShaft, outG, basket, sf],
    update(tau, dt) {
      const rpm = lap ? lap.at(tau, "rpm") : 9000, g = Math.round(lap ? lap.at(tau, "gear") : 1), shifting = lap ? lap.at(tau, "shifting") > 0.5 : false, v = lap ? lap.at(tau, "v") : 10;
      const wc = rpm * 2 * Math.PI / 60 * SLOW, wi = wc / prim, ra = ratios[clamp(g, 1, n) - 1], wo = wi / ra;
      ac += wc * dt; ai += wi * dt; ao -= wo * dt;
      crankG.rotation.y = ac; basket.rotation.y = -ai; inShaft.rotation.y = -ai;
      outGears.forEach((gg, i) => { gangle[i] += (wi / ratios[i]) * dt; gg.rotation.y = gangle[i] * 1; gg.material.emissiveIntensity = i === g - 1 && !shifting ? 0.55 : 0; inGears[i].material.emissiveIntensity = i === g - 1 && !shifting ? 0.55 : 0; });
      outShaft.rotation.y = -ao; curGear = g;
      dog.position.y = shifting ? y0 + (g - 1.5) * dy : y0 + (g - 1) * dy + w;
      sf.rotation.y = ao; sr.rotation.y = ao / final; off += wo * rf * dt; ch.userData.upd(-off);
      aw += (wo / final) * dt; car.spin(-aw);
      return hudLine(shifting ? "Shifting…" : `Gear ${g} of ${n}`, `ratio ${fmt(ra, 3)}`, `overall ${fmt(prim * ra * final, 2)}:1`, `${fmt(rpm)} rpm`, `${fmt(v * 3.6)} km/h`, "shown at 1/160 speed");
    },
  };
};

MODELS.diffstudio = (K) => {
  const car = carAround(K), lap = lapOf(K), Rax = car.cs.rear.R, X = car.cs.rear.x, ht = car.cs.rear.w.half_track, tr = 2 * ht;
  const steel = mat(0xc4ccd6, { metalness: 0.6, roughness: 0.35 });
  const housing = new THREE.Group(); housing.position.set(X, 0, Rax);
  housing.add(mesh(cylY(0.062, 0.13, 32, true), glass(0xc9d6ee, 0.22)));
  const Nr = K.cur("pt:final_drive.rear_sprocket", 32), spr = mesh(gearGeo(sprocketR(Nr), Nr, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); spr.position.y = -0.075; housing.add(spr);
  const ramps = new THREE.Group(); for (const s of [1, -1]) { const rg = mesh(cylY(0.048, 0.01, 6), mat(C.yellow, { metalness: 0.5 })); rg.position.y = s * 0.03; ramps.add(rg); } housing.add(ramps);
  const packs = []; for (const s of [1, -1]) { const pk = new THREE.Group(); for (let i = 0; i < 5; i++) { const p = mesh(cylY(0.045, 0.0022, 28), mat(i % 2 ? 0x9aa3ae : 0x8b5a3c, { emissive: C.orange, emissiveIntensity: 0 })); p.position.y = s * (0.04 + i * 0.0045); pk.add(p); } housing.add(pk); packs.push(pk); }
  const cross = new THREE.Group(); cross.add(mesh(cylX(0.006, 0.07, 10), steel)); housing.add(cross);
  const pins = [1, -1].map((s) => { const p = mesh(new THREE.ConeGeometry(0.016, 0.018, 16).rotateZ(s * Math.PI / 2), mat(C.teal, { metalness: 0.5 })); p.position.x = s * 0.022; cross.add(p); return p; });
  const sides = [1, -1].map((s) => { const g = new THREE.Group(); g.position.set(X, 0, Rax); const c = mesh(new THREE.ConeGeometry(0.024, 0.016, 20).rotateX(s > 0 ? Math.PI : 0), mat(C.sky, { metalness: 0.5 })); c.position.y = s * 0.016; g.add(c); return g; });
  const shafts = [1, -1].map((s) => { const g = new THREE.Group(); g.position.set(X, 0, Rax);
    g.add(rod(v3(0, s * 0.07, 0), v3(0, s * (ht - 0.07), 0), 0.011, mat(0x9aa3ae, { metalness: 0.6, emissive: C.orange, emissiveIntensity: 0 })));
    const cup = mesh(cylY(0.03, 0.05, 20), steel); cup.position.y = s * 0.09; g.add(cup);
    const mark = box(0.004, ht - 0.2, 0.004, mat(C.white)); mark.position.set(0, s * (ht / 2), 0.012); g.add(mark); return g; });
  const sg = new THREE.Group(); sides.forEach((x) => sg.add(x));
  const sh = new THREE.Group(); shafts.forEach((x) => sh.add(x));
  const ar = [arrow(C.orange), arrow(C.orange)]; ar.forEach((a) => K.context.add(a));
  K.add("housing", "Diff housing + sprocket", `Turned by the chain (${Nr}T); carries the ramps, plates and pinions.`, housing, () => v3(X, -0.075, Rax + 0.085), C.steel);
  K.add("ramps", "Ramps", "Drive torque climbs the ramps and squeezes the plate packs: more throttle, more locking.", ramps, () => v3(X, 0.03, Rax + 0.05), C.yellow);
  K.add("plates", "Plate packs", "Friction plates that resist the two sides turning at different speeds. They glow with the heat the lap puts into them.", packs[0], () => v3(X, 0.055, Rax - 0.05), C.orange);
  K.add("pinions", "Pinions (spider gears)", "Spin only when the wheels turn at different speeds, as in a corner.", cross, () => v3(X + 0.025, 0, Rax + 0.02), C.teal);
  K.add("sidegears", "Side gears", "One per halfshaft.", sg, () => v3(X, -0.016, Rax - 0.03), C.sky);
  K.add("halfshafts", "Halfshafts", "Tripod joints at the diff; the white stripe shows each one turning. Orange: torque in the shaft.", sh, () => v3(X, ht * 0.55, Rax + 0.02), C.steel);
  let ah = 0, aL = 0, aR = 0, ap = 0;
  return {
    timeline: lap, view: [0.7, -1, 0.55], zoom: 2.4, focus: [housing],
    update(tau, dt) {
      const v = Math.max(0.1, lap ? lap.at(tau, "v") : 10), ay = lap ? lap.at(tau, "ay") : 0, Ti = lap ? lap.at(tau, "T_halfshaft_inner") : 0, To = lap ? lap.at(tau, "T_halfshaft_outer") : 0;
      const slipW = lap ? lap.at(tau, "diff_plate_slip_W") : 0, bias = lap ? lap.at(tau, "diff_bias") : 1;
      const yaw = ay / v, wm = v / Rax, dw = yaw * tr / 2 / Rax, out = sideOut(ay);
      const wL = wm - out * dw * -1, wR = wm + out * dw * -1;        // the outside wheel turns faster
      const wLv = (out > 0 ? wm + Math.abs(dw) : wm - Math.abs(dw)), wRv = (out < 0 ? wm + Math.abs(dw) : wm - Math.abs(dw));
      const k = 0.35;                                                 // shown slower than life
      ah -= wm * k * dt; aL -= wLv * k * dt; aR -= wRv * k * dt; ap += (wLv - wRv) * k * 4 * dt;
      housing.rotation.y = ah; sides[0].rotation.y = aL; sides[1].rotation.y = aR; shafts[0].rotation.y = aL; shafts[1].rotation.y = aR;
      pins[0].rotation.x = ap; pins[1].rotation.x = -ap; car.wheels.rl && (car.wheels.rl.userData.spin.rotation.y = aL); car.wheels.rr && (car.wheels.rr.userData.spin.rotation.y = aR);
      car.wheels.fl && (car.wheels.fl.userData.spin.rotation.y = aL); car.wheels.fr && (car.wheels.fr.userData.spin.rotation.y = aR);
      const glow = clamp(slipW / 400, 0, 1); packs.forEach((pk) => pk.children.forEach((p, i) => { if (i % 2 === 0) p.material.emissiveIntensity = glow * 1.4; }));
      const TL = out > 0 ? Ti : To, TR = out > 0 ? To : Ti, Tm = 300;
      shafts[0].children[0].material.emissiveIntensity = clamp(Math.abs(TL) / Tm, 0, 1); shafts[1].children[0].material.emissiveIntensity = clamp(Math.abs(TR) / Tm, 0, 1);
      ar[0].userData.set(v3(X, 0.2, Rax + 0.03), v3(X, 0.2, Rax + 0.03 + clamp(TL / 2000, -0.12, 0.12)));
      ar[1].userData.set(v3(X, -0.2, Rax + 0.03), v3(X, -0.2, Rax + 0.03 + clamp(TR / 2000, -0.12, 0.12)));
      const rpm = (w) => w * 60 / (2 * Math.PI);
      return hudLine(Math.abs(ay) < 2 ? "Straight" : ay > 0 ? "Left-hand corner" : "Right-hand corner", `left ${fmt(rpm(wLv))} rpm`, `right ${fmt(rpm(wRv))} rpm`, `torque L ${fmt(TL)} / R ${fmt(TR)} N·m`, `plates ${fmt(slipW)} W`, bias ? `bias ${fmt(bias, 2)}` : "");
    },
  };
};

MODELS.edrivestudio = (K) => {
  const car = carAround(K), lap = lapOf(K), Rax = car.cs.rear.R, X = car.cs.rear.x;
  const Nf = K.cur("ev:drivetrain.front_sprocket", 12), Nr = K.cur("ev:drivetrain.rear_sprocket", 42), rf = sprocketR(Nf), rr = sprocketR(Nr), ys = -0.12;
  const Pm = v3(X + 0.27, 0, Rax + 0.02), Pd = v3(X, ys, Rax);
  const motor = new THREE.Group(); motor.position.copy(Pm);
  motor.add(mesh(cylY(0.114, 0.086, 40, true), glass(0xc9d6ee, 0.25)));
  const rotor = new THREE.Group(); rotor.add(mesh(cylY(0.1, 0.012, 40), mat(0x4b5563, { metalness: 0.6 })));
  for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2, m = box(0.022, 0.014, 0.012, mat(i % 2 ? C.orange : C.teal, { emissive: i % 2 ? C.orange : C.teal, emissiveIntensity: 0.2 })); m.position.set(Math.cos(a) * 0.085, 0, Math.sin(a) * 0.085); m.rotation.y = -a; rotor.add(m); }
  motor.add(rotor);
  const coils = new THREE.Group(); for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; for (const s of [1, -1]) { const c = box(0.02, 0.012, 0.016, mat(0xb45309, { emissive: C.orange, emissiveIntensity: 0 })); c.position.set(Math.cos(a) * 0.085, s * 0.022, Math.sin(a) * 0.085); c.rotation.y = -a; coils.add(c); } } motor.add(coils);
  motor.add(mesh(cylY(0.012, 0.3, 12), mat(0xc4ccd6, { metalness: 0.6 })).translateY(-0.08));
  const sf = mesh(gearGeo(rf, Nf, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sf.position.copy(Pm).setY(ys);
  const sr = mesh(gearGeo(rr, Nr, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sr.position.copy(Pd);
  const ch = chain(K, Pm, rf, Pd, rr, ys, mat(0x52525b, { metalness: 0.7 }));
  const inv = box(0.22, 0.17, 0.08, mat(0x1f2937, { metalness: 0.4 })); inv.position.set(X + 0.35, 0.12, 0.42);
  const accX = -0.84, acc = box(0.38, 0.52, 0.34, glass(C.teal, 0.12)); acc.position.set(accX, 0, 0.27); K.context.add(acc);
  const hv = new THREE.Group(), hvCurves = [];
  for (const s of [1, -1]) { const c = curveOf([v3(accX - 0.19, s * 0.06, 0.4), v3(accX - 0.3, s * 0.08, 0.47), v3(X + 0.46, 0.12 + s * 0.05, 0.43)]); hvCurves.push(c); hv.add(mesh(new THREE.TubeGeometry(c, 32, 0.008, 8), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.25 }))); }
  const ph = new THREE.Group(), phCurves = [];
  for (let i = 0; i < 3; i++) { const c = curveOf([v3(X + 0.26, 0.06 + i * 0.03, 0.39), v3(X + 0.3, 0.07 + i * 0.03, 0.25), Pm.clone().add(v3(0.02, 0.04 + i * 0.012, 0.1))]); phCurves.push(c); ph.add(mesh(new THREE.TubeGeometry(c, 24, 0.006, 8), mat(C.orange))); }
  const pulses = [...hvCurves, ...phCurves].map((c) => { const f = flow(c, 10, 0.006, mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 1 })); K.context.add(f); return f; });
  const cool = pipe([Pm.clone().add(v3(0.08, 0.05, 0.06)), v3(X + 0.45, 0.25, 0.3), v3(-0.82, 0.42, 0.28)], 0.007, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.2 }), 32);
  const pk = K.cur("ev:motor.peak_torque", 230), pp = K.cur("ev:motor.peak_power", 100000);
  K.add("motor", "Motor", `Axial-flux, ${fmt(pk)} N·m peak, ${fmt(pp / 1000)} kW peak. The rotor's magnets turn; the stator coils glow with the phase current.`, motor, () => Pm.clone().add(v3(0, 0.05, 0.12)), C.orange);
  K.add("inverter", "Inverter", `Turns the pack's DC into the motor's three phases, up to ${fmt(K.cur("ev:inverter.max_phase_current", 400))} A.`, inv, () => inv.position.clone().add(v3(0, 0, 0.05)), C.grey);
  K.add("hv", "HV DC cables", "From the accumulator to the inverter. The dots run backwards when the motor regenerates.", hv, () => hvCurves[0].getPointAt(0.5), C.orange);
  K.add("phases", "Phase cables", "Three-phase AC to the motor.", ph, () => phCurves[1].getPointAt(0.5), C.orange);
  K.add("sprocket_f", `Motor sprocket (${Nf}T)`, `Reduction ${Nr}/${Nf} = ${fmt(Nr / Nf, 2)}:1.`, sf, () => sf.position.clone().add(v3(0, 0, rf)), C.steel);
  K.add("chain", "Chain", "Motor to differential.", ch, () => Pm.clone().lerp(Pd, 0.5).setY(ys).add(v3(0, 0, rr)), C.grey);
  K.add("sprocket_r", `Rear sprocket (${Nr}T)`, "On the differential.", sr, () => Pd.clone().add(v3(0, 0, rr)), C.steel);
  K.add("cooling", "Motor coolant", "Water-glycol from the side-pod radiator.", cool, () => v3(X + 0.45, 0.25, 0.3), C.teal);
  let am = 0, off = 0, pf = 0;
  return {
    timeline: lap, view: [0.6, -1, 0.6], zoom: 0.95, focus: [motor, inv, sr],
    update(tau, dt) {
      const rpm = lap ? lap.at(tau, "motor_rpm") : 3000, T = lap ? lap.at(tau, "motor_torque") : 100, Ip = lap ? lap.at(tau, "I_phase") : 100, P = lap ? lap.at(tau, "P_dc_kW") : 20, Tm = lap ? lap.at(tau, "motor_temp_C") : 40;
      const w = rpm * 2 * Math.PI / 60 * SLOW; am += w * dt; rotor.rotation.y = -am; sf.rotation.y = -am; sr.rotation.y = -am * Nf / Nr; off += w * rf * dt; ch.userData.upd(off);
      car.spin(-am * Nf / Nr);
      const ci = clamp(Math.abs(Ip) / 400, 0, 1); coils.children.forEach((c) => { c.material.emissiveIntensity = ci * 1.3; });
      pf += Math.sign(P || 0) * clamp(Math.abs(P) / 80, 0.05, 1) * dt * 0.6; pulses.forEach((f) => f.userData.upd(pf));
      return hudLine(P < -0.5 ? "Regenerating" : T > 1 ? "Driving" : "Coasting", `${fmt(rpm)} rpm`, `${fmt(T)} N·m`, `${fmt(Ip)} A phase`, `${fmt(P, 1)} kW from the pack`, `motor ${fmt(Tm)} °C`);
    },
  };
};

MODELS.coolstudio = (K) => {
  const car = carAround(K), E = engineParts(K, { detail: false, label: false }), en = endurOf(K), O = E.O;
  const R0 = v3(-0.78, 0.44, 0.3);
  const rad = new THREE.Group(); rad.position.copy(R0); rad.rotation.z = -12 * D2R;
  const coreGeo = new THREE.BoxGeometry(0.04, 0.24, 0.26, 1, 1, 8), cols = [];
  for (let i = 0; i < coreGeo.attributes.position.count; i++) { const z = coreGeo.attributes.position.getZ(i); const c = HEAT((z + 0.13) / 0.26 * 0.8 + 0.1); cols.push(c.r, c.g, c.b); }
  coreGeo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  const core = mesh(coreGeo, mat(0xffffff, { vertexColors: true, roughness: 0.8 })); rad.add(core);
  for (let i = 0; i < 24; i++) { const f = box(0.042, 0.001, 0.26, mat(0x94a3b8, { metalness: 0.6 })); f.position.y = -0.115 + i * 0.01; rad.add(f); }
  const fan = new THREE.Group(); fan.position.set(-0.04, 0, 0); fan.add(mesh(cylX(0.02, 0.03, 16), mat(0x1f2937)));
  for (let i = 0; i < 7; i++) { const b = box(0.004, 0.1, 0.03, mat(0x334155)); b.position.y = 0.055; const pv = new THREE.Group(); pv.rotation.x = i / 7 * Math.PI * 2; b.rotation.y = 0.5; pv.add(b); fan.add(pv); }
  fan.add(mesh(cylX(0.115, 0.03, 32, true), glass(0x94a3b8, 0.3))); rad.add(fan); rad.updateMatrixWorld(true);
  const rw = (x, y, z) => rad.localToWorld(v3(x, y, z));
  const hot = curveOf([E.W(0.05, 0.02, E.deck + 0.05), v3(O.x + 0.15, 0.2, 0.42), rw(0.03, -0.05, 0.12)]);
  const cold = curveOf([rw(0.03, 0.06, -0.12), v3(O.x + 0.18, 0.3, 0.12), E.W(0.07, E.len / 2 - 0.02, 0.03)]);
  const hoses = new THREE.Group(); hoses.add(mesh(new THREE.TubeGeometry(hot, 40, 0.012, 10), glass(0xf97316, 0.35)), mesh(new THREE.TubeGeometry(cold, 40, 0.012, 10), glass(C.teal, 0.35)));
  const fh = flow(hot, 26, 0.007, mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.8 })), fc = flow(cold, 26, 0.007, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.8 }));
  hoses.add(fh, fc);
  const pump = mesh(cylY(0.03, 0.03, 20), mat(0x6b7280, { metalness: 0.5 })); pump.position.copy(E.W(0.07, E.len / 2 + 0.005, 0.03));
  const vol = K.cur("pt:fuel.tank_volume", 0.0052), TK = tankShape(vol), tank = TK.g;
  TK.fuel.material.clippingPlanes = [new THREE.Plane(v3(0, 0, -1), 10)];
  const rail = E.railAt(E.ys[0] + 0.03), fline = curveOf([TK.sump, TK.sump.clone().add(v3(-0.08, -0.06, -0.06)), rail.clone().add(v3(0.02, 0.04, 0.1)), rail]);
  const fl = new THREE.Group(); fl.add(mesh(new THREE.TubeGeometry(fline, 32, 0.004, 8), mat(0x9ca3af)), flow(fline, 14, 0.004, mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 1 })));
  K.add("radiator", "Radiator", `${K.cur("pt:cooling.radiator", "Radiator")}: the core goes from hot (top) to cool (bottom).`, rad, () => rw(0.03, 0, 0.14), C.orange);
  K.add("fan", "Fan", "Pulls air through the core when the car is slow; its speed follows the endurance's fan duty.", fan, () => rw(-0.06, 0.1, 0), C.grey);
  K.add("hoses", "Coolant hoses", "Hot coolant from the head to the radiator top, cooled coolant back to the pump. The dots flow with engine speed.", hoses, () => hot.getPointAt(0.5), C.orange);
  K.add("pump", "Water pump", "Driven by the engine.", pump, () => pump.position.clone(), C.grey);
  K.add("tank", "Fuel tank", `The team's own tank, ${fmt(vol * 1000, 1)} L: sloped front behind the seat, a sump at the bottom for the pump, filler on top. The level falls with the fuel the engine burns over the endurance. Rough shape until the team's CAD is in.`, tank, () => TK.top.clone(), C.yellow);
  TK.fuel = tank.children[1];                                          // K.add cloned the materials: read the clone, which holds the plane
  K.add("fuelline", "Fuel line", "Pump in the tank's sump to the injector rail.", fl, () => fline.getPointAt(0.5), C.yellow);
  // fuel used: the engine's fuel power over a lower heating value of 43.5 MJ/kg, 0.745 kg/L
  const cum = [0]; if (en) { const t = en.ch.t_elapsed, P = en.ch.fuel_power_kW || []; for (let i = 1; i < t.length; i++) cum.push(cum[i - 1] + ((P[i] || 0) + (P[i - 1] || 0)) / 2 * (t[i] - t[i - 1]) / 43500 / 0.745); }
  const usedAt = (tau) => { if (!en) return 0; const t = en.ch.t_elapsed, x = t[0] + tau; let i = 0; while (i < t.length - 1 && t[i + 1] < x) i++; return cum[i] || 0; };
  let f1 = 0, f2 = 0, af = 0;
  return {
    timeline: en, view: [1.1, 0.8, 0.6], zoom: 1.0, focus: [rad, tank, pump],
    update(tau, dt, rdt) {
      const cool_ = en ? en.at(tau, "coolant_C") : 85, oil = en ? en.at(tau, "oil_C") : 95, fanD = en ? en.at(tau, "fan") : 0, rpm = en ? en.at(tau, "rpm") : 8000, v = en ? en.at(tau, "v") : 15, lap = en ? Math.round(en.at(tau, "lap")) : 1;
      f1 += (rpm / 12000) * dt * 0.8; fh.userData.upd(f1); fc.userData.upd(f1);
      af += fanD * 30 * rdt; fan.rotation.x = af;
      const left = Math.max(0, vol * 1000 - usedAt(tau)), frac = clamp(left / (vol * 1000), 0, 1);
      TK.setLevel(frac, Math.sin(tau * 2.1) * 0.04);
      f2 += (rpm / 12000) * dt * 0.6; fl.children[1].userData.upd(f2);
      core.material.emissive = core.material.emissive || new THREE.Color(); core.material.emissive.copy(HEAT(clamp((cool_ - 60) / 50, 0, 1))); core.material.emissiveIntensity = 0.25;
      car.spin((car._a = (car._a || 0) - (v / car.cs.rear.R) * dt * 0.4));
      return hudLine(`Lap ${lap}`, `coolant ${fmt(cool_)} °C`, `oil ${fmt(oil)} °C`, `fan ${fmt(fanD * 100)} %`, `fuel ${fmt(left, 2)} L`, `${fmt(v * 3.6)} km/h`);
    },
  };
};

MODELS.packstudio = (K) => {
  const car = carAround(K), en = endurOf(K);
  const S_ = K.cur("pack:pack.series", 140), P_ = K.cur("pack:pack.parallel", 4), Nseg = K.cur("pack:pack.segments", 7);
  const perSeg = Math.ceil(S_ / Nseg) * P_, cols = Math.ceil(Math.sqrt(perSeg * 2.2)), rows = Math.ceil(perSeg / cols), d = 0.021, ch = 0.07;
  const segW = rows * d + 0.012, segL = cols * d + 0.012, X0 = -0.84, Z0 = 0.12;
  const bottom = Math.ceil(Nseg / 2), lay = [];
  for (let i = 0; i < Nseg; i++) { const top = i >= bottom, k = top ? i - bottom : i, m = top ? Nseg - bottom : bottom; lay.push(v3(X0, (k - (m - 1) / 2) * (segW + 0.01), Z0 + (top ? ch + 0.05 : 0) + ch / 2)); }
  const box_ = new THREE.Group(), cw = segL + 0.06, cd = Math.max(...lay.map((p) => Math.abs(p.y))) * 2 + segW + 0.06, chh = 2 * ch + 0.12;
  const cont = box(cw, cd, chh, glass(0xc9d6ee, 0.1)); cont.position.set(X0, 0, Z0 + chh / 2 - 0.02); box_.add(cont);
  const segs = new THREE.Group(); lay.forEach((p) => { const s = box(segL, segW, ch + 0.012, glass(C.teal, 0.12)); s.position.copy(p); segs.add(s); });
  const n = Nseg * perSeg, cells = new THREE.InstancedMesh(cylZ(d / 2 * 0.92, ch, 12), mat(0xffffff, { metalness: 0.3 }), n), M = new THREE.Matrix4();
  let k = 0; lay.forEach((p) => { for (let j = 0; j < perSeg; j++) { const r = Math.floor(j / cols), c = j % cols; M.makeTranslation(p.x - segL / 2 + 0.006 + (c + 0.5) * d, p.y - segW / 2 + 0.006 + (r + 0.5) * d, p.z); cells.setMatrixAt(k++, M); } });
  cells.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const gauges = new THREE.Group(), bars = lay.map((p) => { const b = box(segL * 0.9, 0.012, 0.006, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.6 })); b.position.copy(p).add(v3(0, -segW / 2 + 0.01, ch / 2 + 0.012)); gauges.add(b); return b; });
  const bms = new THREE.Group(); lay.forEach((p) => { const b = box(segL * 0.7, segW * 0.5, 0.004, mat(0x14532d)); b.position.copy(p).add(v3(0, 0.02, ch / 2 + 0.012)); bms.add(b); });
  const airs = new THREE.Group(); for (const s of [1, -1]) { const a = box(0.05, 0.04, 0.06, mat(0x1f2937)); a.position.set(X0 + cw / 2 - 0.05, s * 0.07, Z0 + chh - 0.08); airs.add(a); }
  const fuse = rod(v3(X0 + cw / 2 - 0.04, -0.15, Z0 + chh - 0.07), v3(X0 + cw / 2 - 0.04, -0.21, Z0 + chh - 0.07), 0.012, mat(0xfacc15));
  const fans = new THREE.Group(); for (const s of [1, -1]) { const f = new THREE.Group(); f.position.set(X0 - cw / 2 - 0.005, s * cd * 0.25, Z0 + chh / 2); for (let i = 0; i < 5; i++) { const b = box(0.003, 0.03, 0.012, mat(0x334155)); b.position.y = 0.018; const pv = new THREE.Group(); pv.rotation.x = i / 5 * Math.PI * 2; pv.add(b); f.add(pv); } f.add(mesh(cylX(0.04, 0.01, 24, true), mat(0x334155))); fans.add(f); }
  const hvC = curveOf([v3(X0 + cw / 2, 0.06, Z0 + chh - 0.04), v3(X0 + cw / 2 - 0.12, 0.1, Z0 + chh + 0.06), v3(-1.3, 0.12, 0.43)]);
  const hv = new THREE.Group(); hv.add(mesh(new THREE.TubeGeometry(hvC, 32, 0.008, 8), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.25 }))); const hvf = flow(hvC, 14, 0.007, mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 1 })); hv.add(hvf);
  K.add("container", "Accumulator container", "The pack's box behind the driver, with the segments, contactors, fuse and BMS inside.", box_, () => v3(X0 + cw / 2, cd / 2, Z0 + chh), C.steel);
  K.add("segments", `Segments (${Nseg})`, `Each segment ${Math.ceil(S_ / Nseg)}s${P_}p, under the rules' voltage and energy limits per segment.`, segs, () => lay[0].clone().add(v3(0, 0, ch / 2 + 0.02)), C.teal);
  K.add("cells", `Cells (${S_}s${P_}p)`, `${n} cells, coloured by temperature over the endurance (blue cool → orange hot).`, cells, () => lay[Math.min(bottom, Nseg - 1)].clone().add(v3(segL / 3, 0, 0.03)), C.orange);
  K.add("soc", "State of charge", "The bar on each segment shows the charge left.", gauges, () => bars[bars.length - 1].position.clone(), C.teal);
  K.add("bms", "BMS boards", "Measure each cell's voltage and temperature.", bms, () => lay[1 % Nseg].clone().add(v3(0, 0.02, ch / 2 + 0.02)), C.green);
  K.add("airs", "Contactors (AIRs)", "Open the pack at both poles whenever the car is not ready to drive.", airs, () => airs.children[0].position.clone(), C.grey);
  K.add("fuse", "HV fuse", "Protects the pack against a short.", fuse, () => v3(X0 + cw / 2 - 0.04, -0.18, Z0 + chh - 0.06), C.yellow);
  K.add("fans", "Cooling fans", "Air through the segments.", fans, () => fans.children[0].position.clone(), C.grey);
  K.add("hv", "HV to the inverter", "The dots run with the pack current: backwards when it regenerates.", hv, () => hvC.getPointAt(0.6), C.orange);
  const tmpC = new THREE.Color(); let pf = 0, af = 0;
  return {
    timeline: en, view: [-0.6, 1.1, 0.8], zoom: 0.95, focus: [box_],
    update(tau, dt, rdt) {
      const soc = en ? en.at(tau, "soc") : 0.9, V = en ? en.at(tau, "V_pack") : 550, I = en ? en.at(tau, "I_pack") : 40, Tc = en ? en.at(tau, "cell_temp_C") : 30, lap = en ? Math.round(en.at(tau, "lap")) : 1, P = en ? en.at(tau, "P_acc_kW") : 20;
      tmpC.copy(HEAT(clamp((Tc - 20) / 40, 0, 1))); for (let i = 0; i < n; i++) cells.setColorAt(i, tmpC); cells.instanceColor.needsUpdate = true;
      bars.forEach((b) => { b.scale.x = Math.max(0.01, soc); b.material.color.copy(soc > 0.3 ? new THREE.Color(C.teal) : soc > 0.15 ? new THREE.Color(C.yellow) : new THREE.Color(C.red)); });
      pf += Math.sign(I || 0) * clamp(Math.abs(I) / 150, 0.05, 1) * dt * 0.7; hvf.userData.upd(pf);
      af += 25 * rdt; fans.children.forEach((f) => { f.rotation.x = af; });
      return hudLine(`Lap ${lap}`, `SOC ${fmt(soc * 100, 1)} %`, `${fmt(V)} V`, `${fmt(I)} A`, `${fmt(P, 1)} kW`, `cells ${fmt(Tc, 1)} °C`);
    },
  };
};

MODELS.tirestudio = (K) => {
  const car = carAround(K, { solidWheels: true }), lap = lapOf(K), cs = car.cs;
  const m = K.cur("vehicle:mass.mass_no_driver", 211) + K.cur("vehicle:mass.driver_mass", 68), ff = K.cur("vehicle:mass.front_weight_fraction", 0.5), L = -cs.rear.x;
  const keys = { fl: ["front", 1], fr: ["front", -1], rl: ["rear", 1], rr: ["rear", -1] };
  const patches = {}, arrs = {}, pg = new THREE.Group(), ag = new THREE.Group();
  for (const [k, [a, s]] of Object.entries(keys)) { const w = cs[a].w, p = mesh(new THREE.CircleGeometry(1, 32), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.6, side: THREE.DoubleSide }));
    p.position.set(w.x_offset, s * w.half_track, 0.003); pg.add(p); patches[k] = p; const ar = arrow(C.teal); ag.add(ar); arrs[k] = ar; }
  const fl = car.wheels.fl; K.context.remove(fl); const flG = new THREE.Group(); flG.add(fl);
  const slip = new THREE.Group(), head = arrow(C.white), vel = arrow(C.yellow); slip.add(head, vel);
  const tr = `${fmt(cs.front.w.tire_diameter / 0.0254)} × ${fmt(cs.front.w.tire_width / 0.0254, 1)}-${fmt(cs.front.w.rim_diameter / 0.0254)}`;
  K.add("tire", `Tire ${tr}`, "The slick the lap simulation and the multibody car drive on (its MF 6.1 fit is in the diagram view). It leans with the lap's camber and turns with the steering.", flG, () => fl.position.clone().add(v3(0.1, 0.05, cs.front.R * 1.6)), C.dark);
  K.add("patch", "Contact patches", "Where each tire meets the road, sized by the load on it (the lap's Fz). Bigger on the outside of a corner: load transfer.", pg, () => patches.fl.position.clone(), C.orange);
  K.add("forces", "Cornering forces", "Each tire's share of the cornering force, in proportion to its load.", ag, () => patches.rr.position.clone().add(v3(0, 0, 0.05)), C.teal);
  K.add("slip", "Slip angle", "White: where the front tire points. Yellow: where it is actually going. The angle between them is the slip angle.", slip, () => fl.position.clone().add(v3(0.35, 0, 0.02)), C.yellow);
  const Fs = { front: m * G0 * ff / 2, rear: m * G0 * (1 - ff) / 2 };
  let aw = 0;
  return {
    timeline: lap, view: [1.2, 0.9, 0.55], zoom: 0.8, focus: [K.context],
    update(tau, dt) {
      const v = lap ? lap.at(tau, "v") : 10, ay = lap ? lap.at(tau, "ay") : 0, beta = lap ? lap.at(tau, "beta_deg") : 0, out = sideOut(ay);
      const Fz = { f: [lap ? lap.at(tau, "Fz_fi") : Fs.front, lap ? lap.at(tau, "Fz_fo") : Fs.front], r: [lap ? lap.at(tau, "Fz_ri") : Fs.rear, lap ? lap.at(tau, "Fz_ro") : Fs.rear] };
      const cam = { f: [lap ? lap.at(tau, "camber_fi") : -1, lap ? lap.at(tau, "camber_fo") : -1], r: [lap ? lap.at(tau, "camber_ri") : -1, lap ? lap.at(tau, "camber_ro") : -1] };
      const steer = v > 2 ? clamp(Math.atan(L * ay / (v * v)), -0.35, 0.35) : 0, Ftot = Object.values(Fz).flat().reduce((a, b) => a + b, 0) || 1, Fy = m * ay;
      aw -= (v / cs.front.R) * dt * 0.35; car.spin(aw);
      for (const [k, [a, s]] of Object.entries(keys)) {
        const ax = a === "front" ? "f" : "r", isOut = s === out, z = Fz[ax][isOut ? 1 : 0], w = cs[a].w, p = patches[k];
        const len = 0.07 * Math.sqrt(Math.max(50, z) / Fs[a]), wid = w.tire_width * 0.42;
        p.scale.set(len, wid, 1); p.material.emissiveIntensity = 0.3 + clamp(z / 1500, 0, 1);
        p.material.color.copy(HEAT(clamp(z / 1600, 0, 1))); p.material.emissive.copy(p.material.color);
        const fy = Fy * z / Ftot; arrs[k].userData.set(p.position.clone().add(v3(0, 0, 0.01)), p.position.clone().add(v3(0, fy / 2500, 0.01)));
        const wh = car.wheels[k] || fl; const c = cam[ax][isOut ? 1 : 0] * D2R;
        wh.rotation.set(s * -c, 0, a === "front" ? steer : 0, "ZXY");
      }
      const P0 = fl.position.clone().add(v3(0, 0, -cs.front.R + 0.02)), hd = v3(Math.cos(steer), Math.sin(steer), 0), vv = v3(Math.cos(steer - (beta * D2R) - (v > 2 ? Math.atan(0.03 * ay / Math.max(3, v)) : 0)), Math.sin(steer - beta * D2R), 0);
      head.userData.set(P0, P0.clone().addScaledVector(hd, 0.45)); vel.userData.set(P0, P0.clone().addScaledVector(vv, 0.42));
      const fo = lap ? lap.at(tau, "Fz_fo") : 0, fi = lap ? lap.at(tau, "Fz_fi") : 0;
      return hudLine(Math.abs(ay) < 2 ? "Straight" : ay > 0 ? "Left-hand corner" : "Right-hand corner", `${fmt(Math.abs(ay) / G0, 2)} g lateral`, `front outer ${fmt(fo)} N`, `front inner ${fmt(fi)} N`, `steer ≈ ${fmt(steer / D2R, 1)}°`, `${fmt(v * 3.6)} km/h`);
    },
  };
};

MODELS.suspstudio = (K) => {
  const car = carAround(K, { susp: false, solidWheels: true }), lap = lapOf(K), cs = car.cs, links = K.geo.hardpoints.links, AMP = 3;
  const mr = { front: K.cur("vehicle:front.motion_ratio", 1), rear: K.cur("vehicle:rear.motion_ratio", 1) };
  const byKind = {}, rods = [];
  const kindG = (k) => byKind[k] || (byKind[k] = new THREE.Group());
  const joint = new THREE.SphereGeometry(0.009, 12, 8), jm = mat(0x1f2937);
  const corners_ = [];
  for (const a of ["front", "rear"]) for (const s of [1, -1]) {
    const P0 = {}; for (const [n, p] of Object.entries(cs[a].pts)) P0[n] = sideP(p, s);
    const c = { a, s, P0, P: {}, key: (a === "front" ? "f" : "r") + (s > 0 ? "l" : "r") };
    for (const [p, q, kind] of links) { if (!P0[p] || !P0[q]) continue;
      if (kind === "damper") { const g = new THREE.Group(), body = rod(v3(), v3(0, 0, 1), 0.016, mat(C.red, { metalness: 0.4 })), shaft = rod(v3(), v3(0, 0, 1), 0.006, mat(0xe5e7eb, { metalness: 0.8 }));
        g.add(body, shaft); kindG("damper").add(g); rods.push({ c, p, q, kind, g, body, shaft, spring: null }); continue; }
      const r = rod(P0[p], P0[q], kind === "upright" ? 0.009 : 0.007, mat(LINK[kind] || 0x888888, { metalness: 0.4 })); kindG(kind).add(r); rods.push({ c, p, q, kind, m: r }); }
    // the spring: a unit helix scaled along the damper
    const hel = []; for (let i = 0; i <= 160; i++) { const t = i / 160, an = t * 8 * Math.PI * 2; hel.push(v3(0.024 * Math.cos(an), t, 0.024 * Math.sin(an))); }
    const spr = mesh(new THREE.TubeGeometry(curveOf(hel), 240, 0.0035, 6), mat(C.yellow, { metalness: 0.5 })); kindG("damper").add(spr);
    rods.filter((r) => r.c === c && r.kind === "damper").forEach((r) => { r.spring = spr; });
    const jg = new THREE.Group(); for (const n of Object.keys(P0)) { const j = mesh(joint, jm); j.position.copy(P0[n]); j.userData.n = n; jg.add(j); } kindG("joints").add(jg); c.joints = jg;
    c.wheel = car.wheels[c.key]; corners_.push(c);
  }
  const fl = corners_[0], mid = (c, p, q) => () => (c.P[p] && c.P[q] ? c.P[p].clone().lerp(c.P[q], 0.5) : null);
  const tag = { arm: ["Wishbones", "Upper and lower A-arms: they hold the upright and set the camber and roll-centre."], upright: ["Upright", "Carries the hub and the brake; it moves up and down with the wheel."],
    tie: ["Tie rod (toe link)", "Sets the toe; on the front it is the steering."], rod: ["Pull rod", "Pulls the rocker as the wheel rises, moving the spring and damper."],
    rocker: ["Rocker (bell crank)", "Turns the pull rod's motion into spring and damper travel: the motion ratio."], damper: ["Spring and damper", "The damper's red body and silver shaft, the yellow coil spring around it, compressing with the lap's damper travel."],
    arb: ["Anti-roll bar", "Links the two sides: resists body roll."], joints: ["Hard points", "Every joint where the hard-point table puts it."] };
  const anchors = { arm: mid(fl, "CHAS_UppFor", "UPRI_UppPnt"), upright: mid(fl, "UPRI_LowPnt", "UPRI_UppPnt"), tie: mid(fl, "CHAS_TiePnt", "UPRI_TiePnt"), rod: mid(fl, "NSMA_PPAttPnt", "ROCK_RodPnt"),
    rocker: () => fl.P.CHAS_RocPiv && fl.P.CHAS_RocPiv.clone(), damper: mid(fl, "ROCK_CoiPnt", "CHAS_AttPnt"), arb: () => fl.P.UBAR_AttPnt && fl.P.UBAR_AttPnt.clone(), joints: () => fl.P.CHAS_LowFor && fl.P.CHAS_LowFor.clone() };
  for (const [k, g] of Object.entries(byKind)) K.add(k, tag[k] ? tag[k][0] : k, tag[k] ? tag[k][1] : "", g, anchors[k] || (() => null), k === "joints" ? C.dark : LINK[k] || C.steel);
  const whs = new THREE.Group(); corners_.forEach((c) => { K.context.remove(c.wheel); whs.add(c.wheel); });
  K.add("wheels", "Wheels", "Move up and down with the lap's damper travel (shown ×3).", whs, () => fl.wheel.position.clone().add(v3(0, 0, cs.front.R)), C.dark);
  // kinematics: arms swing about their chassis pivots, the upright follows, the rocker turns to keep the pull rod length
  const rotAbout = (p, a, b, ang) => { const ax = v3().subVectors(b, a).normalize(); return p.clone().sub(a).applyAxisAngle(ax, ang).add(a); };
  const armSet = { low: ["CHAS_LowFor", "CHAS_LowAft", "UPRI_LowPnt"], upp: ["CHAS_UppFor", "CHAS_UppAft", "UPRI_UppPnt"] };
  function pose(c, dz) {
    const P0 = c.P0, P = c.P; for (const n in P0) P[n] = P0[n].clone();
    for (const [, [f, b, bj]] of Object.entries(armSet)) { if (!P0[f] || !P0[b] || !P0[bj]) continue;
      const ax = v3().subVectors(P0[b], P0[f]).normalize(), r = v3().subVectors(P0[bj], P0[f]), dzda = v3().crossVectors(ax, r).z || 1e-6;
      P[bj] = rotAbout(P0[bj], P0[f], P0[b], dz / dzda); }
    const du = v3().subVectors(P.UPRI_LowPnt || P0.UPRI_LowPnt || v3(), P0.UPRI_LowPnt || v3()).add(v3().subVectors(P.UPRI_UppPnt || v3(), P0.UPRI_UppPnt || v3())).multiplyScalar(0.5);
    for (const n of Object.keys(P0)) if (/^(UPRI_TiePnt|NSMA_)/.test(n)) P[n] = P0[n].clone().add(du);
    if (P0.CHAS_RocPiv && P0.CHAS_RocAxi && P0.ROCK_RodPnt && P0.NSMA_PPAttPnt) {
      const ax = v3().subVectors(P0.CHAS_RocAxi, P0.CHAS_RocPiv).normalize(), u = v3().subVectors(P0.ROCK_RodPnt, P0.NSMA_PPAttPnt).normalize();
      const t = v3().crossVectors(ax, v3().subVectors(P0.ROCK_RodPnt, P0.CHAS_RocPiv)), den = t.dot(u) || 1e-6, d = v3().subVectors(P.NSMA_PPAttPnt, P0.NSMA_PPAttPnt).dot(u);
      for (const n of ["ROCK_RodPnt", "ROCK_CoiPnt", "UBAR_AttPnt"]) if (P0[n] && n !== "UBAR_AttPnt") P[n] = rotAbout(P0[n], P0.CHAS_RocPiv, P0.CHAS_RocAxi, d / den);
    }
    c.wheel.position.z = cs[c.a].R + dz;
    c.joints.children.forEach((j) => j.position.copy(P[j.userData.n]));
  }
  return {
    timeline: lap, view: [1.2, 0.75, 0.45], zoom: 0.85, focus: [corners_[0].joints, corners_[1].joints],
    update(tau) {
      const ay = lap ? lap.at(tau, "ay") : 0, out = sideOut(ay), roll = lap ? lap.at(tau, "roll_deg") : 0, pitch = lap ? lap.at(tau, "pitch_deg") : 0, v = lap ? lap.at(tau, "v") : 0;
      const dmp = {}; for (const c of corners_) { const ax = c.a === "front" ? "f" : "r", isOut = c.s === out; dmp[c.key] = lap ? lap.at(tau, `damper_${ax}${isOut ? "o" : "i"}`) : 0; pose(c, (dmp[c.key] / mr[c.a]) * AMP); }
      for (const r of rods) { const A = r.c.P[r.p], B = r.c.P[r.q]; if (!A || !B) continue;
        if (r.m) place(r.m, A, B);
        else { const L = A.distanceTo(B), u = v3().subVectors(A, B).normalize(); place(r.body, B, B.clone().addScaledVector(u, L * 0.55)); place(r.shaft, B.clone().addScaledVector(u, L * 0.5), A);
          if (r.spring) { r.spring.position.copy(B.clone().addScaledVector(u, L * 0.12)); r.spring.scale.set(1, L * 0.82, 1); r.spring.quaternion.setFromUnitVectors(v3(0, 1, 0), u); } } }
      car.spin((car._a = (car._a || 0) - (v / cs.rear.R) * 0.004));
      const mm = (k) => fmt((dmp[k] || 0) * 1000, 1);
      return hudLine(Math.abs(ay) < 2 ? "Straight" : ay > 0 ? "Left-hand corner" : "Right-hand corner", `roll ${fmt(roll, 2)}°`, `pitch ${fmt(pitch, 2)}°`, `dampers FL ${mm("fl")} FR ${mm("fr")} RL ${mm("rl")} RR ${mm("rr")} mm`, "wheel travel shown ×3");
    },
  };
};

MODELS.brakestudio = (K) => {
  const car = carAround(K, { solidWheels: true }), lap = lapOf(K), cs = car.cs, R = K.R.subsystems || {};
  const tr = series(R.brake_temps_autocross, "t"), bal = (R.brakes && R.brakes.balance) || null;
  const ro = K.cur("vehicle:brakes.rotor_outer_radius_front", 0.097), ref = K.cur("vehicle:brakes.rotor_radius_front", 0.082), ri = Math.max(0.03, 2 * ref - ro), th = K.cur("vehicle:brakes.rotor_thickness_front", 0.0048);
  const roR = K.cur("vehicle:brakes.rotor_outer_radius_rear", null) || ro, riR = Math.max(0.03, 2 * (K.cur("vehicle:brakes.rotor_radius_rear", null) || ref) - roR);
  const ringGeo = (o_, i_) => { const s = new THREE.Shape(); s.absarc(0, 0, o_, 0, Math.PI * 2, false); const h = new THREE.Path(); h.absarc(0, 0, i_, 0, Math.PI * 2, true); s.holes.push(h);
    for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2, hp = new THREE.Path(); hp.absarc(Math.cos(a) * (o_ + i_) / 2, Math.sin(a) * (o_ + i_) / 2, 0.0035, 0, Math.PI * 2, true); s.holes.push(hp); }
    return new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -th / 2).rotateX(Math.PI / 2); };
  const rotors = {}, calipers = {}, rg = new THREE.Group(), cg = new THREE.Group();
  for (const [k, a, s] of [["fl", "front", 1], ["fr", "front", -1], ["rl", "rear", 1], ["rr", "rear", -1]]) {
    const w = cs[a].w, y = s * (w.half_track - 0.075), Rw = cs[a].R, o_ = a === "front" ? ro : roR, i_ = a === "front" ? ri : riR;
    const rt = new THREE.Group(); rt.position.set(w.x_offset, y, Rw); rt.add(mesh(ringGeo(o_, i_), mat(0x9ca3af, { metalness: 0.7, roughness: 0.35, emissive: 0x000000 }))); rt.add(mesh(cylY(i_, 0.03, 24, true), mat(0x6b7280, { metalness: 0.6 })));
    rg.add(rt); rotors[k] = rt;
    const cal = new THREE.Group(), ang = 2.3; cal.position.set(w.x_offset + Math.cos(ang) * (o_ - 0.012), y, Rw + Math.sin(ang) * (o_ - 0.012)); cal.rotation.y = -(ang - Math.PI / 2);
    const bodyM = mat(C.red, { metalness: 0.4 }); for (const sd of [1, -1]) { const half = box(0.06, 0.016, 0.03, bodyM); half.position.y = sd * (th / 2 + 0.012); cal.add(half); }
    const pads = [1, -1].map((sd) => { const p = box(0.05, 0.004, 0.022, mat(0x3f3f46)); p.position.y = sd * (th / 2 + 0.004); cal.add(p); return p; }); cal.userData.pads = pads;
    cg.add(cal); calipers[k] = cal;
  }
  // pedal box near the front bulkhead, master cylinders, lines
  const PX = 0.42, pivot = v3(PX, 0.06, 0.05), pedal = new THREE.Group(); pedal.position.copy(pivot);
  pedal.add(rod(v3(), v3(-0.07, 0, 0.2), 0.008, mat(0xd1d5db, { metalness: 0.6 }))); const pad_ = box(0.02, 0.06, 0.05, mat(0x111827)); pad_.position.set(-0.075, 0, 0.21); pedal.add(pad_);
  const mcG = new THREE.Group(), mcs = [0.025, 0.095].map((y) => { const m = mesh(cylX(0.011, 0.09, 16), mat(0x9ca3af, { metalness: 0.6 })); m.position.set(PX + 0.06, y, 0.13); mcG.add(m);
    const res = mesh(cylZ(0.014, 0.04, 16), glass(0xfef3c7, 0.6)); res.position.set(PX + 0.09, y, 0.17); mcG.add(res); return m; });
  mcG.add(rod(v3(PX - 0.01, 0.01, 0.13), v3(PX - 0.01, 0.11, 0.13), 0.005, mat(0xd1d5db)));
  const lineM = [mat(C.orange, { emissive: C.orange, emissiveIntensity: 0 }), mat(C.teal, { emissive: C.teal, emissiveIntensity: 0 })], lines = new THREE.Group();
  const cpos = (k) => calipers[k].position.clone();
  lines.add(pipe([v3(PX + 0.1, 0.025, 0.13), v3(PX - 0.1, 0.0, 0.12), v3(0.06, 0.15, 0.18), cpos("fl")], 0.004, lineM[0]));
  lines.add(pipe([v3(PX - 0.1, 0.0, 0.12), v3(0.06, -0.15, 0.18), cpos("fr")], 0.004, lineM[0]));
  const rx = cs.rear.x;
  lines.add(pipe([v3(PX + 0.1, 0.095, 0.13), v3(0.1, 0.24, 0.08), v3(rx + 0.5, 0.24, 0.1), v3(rx + 0.15, 0.1, 0.15), cpos("rl")], 0.004, lineM[1]));
  lines.add(pipe([v3(rx + 0.15, 0.1, 0.15), v3(rx + 0.1, -0.1, 0.16), cpos("rr")], 0.004, lineM[1]));
  K.add("rotors", "Rotors", `${fmt(ro * 2000)} mm, drilled. They glow with the lap's rotor temperature (the thermal model of the brakes).`, rg, () => rotors.fl.position.clone().add(v3(0, 0, ro + 0.02)), C.steel);
  K.add("calipers", "Calipers", "Squeeze the pads on the rotor when the driver brakes.", cg, () => calipers.fr.position.clone().add(v3(0, 0, 0.03)), C.red);
  K.add("pedal", "Brake pedal", "Its travel follows the lap's deceleration.", pedal, () => pivot.clone().add(v3(-0.075, 0, 0.24)), C.steel);
  K.add("mc", "Master cylinders + balance bar", "One for the front circuit, one for the rear; the balance bar splits the pedal force between them.", mcG, () => v3(PX + 0.09, 0.095, 0.2), C.steel);
  K.add("lines", "Brake lines", "Orange: front circuit. Teal: rear circuit. They light with the line pressure.", lines, () => v3(rx + 0.5, 0.24, 0.1), C.orange);
  const lineMats = lines.children.map((m) => m.material);           // K.add gave each line its own material
  const shareAt = (g) => { if (!bal) return null; const c = bal.columns, rows = bal.rows, i0 = c.indexOf("decel_g"), i1 = c.indexOf("front_share"); if (i0 < 0 || i1 < 0) return null;
    let best = rows[0]; for (const r of rows) if (Math.abs(r[i0] - g) < Math.abs(best[i0] - g)) best = r; return best[i1]; };
  let aw = 0;
  return {
    timeline: lap, view: [1.1, 0.9, 0.55], zoom: 0.95, focus: [K.context],
    update(tau, dt) {
      const ax = lap ? lap.at(tau, "ax") : 0, v = lap ? lap.at(tau, "v") : 10, dec = Math.max(0, -ax / G0), braking = dec > 0.08 ? clamp(dec / 1.6, 0, 1) : 0;
      const Tf = tr ? tr.at(tau, "T_front_C") : 25, Tr = tr ? tr.at(tau, "T_rear_C") : 25;
      pedal.rotation.y = braking * 14 * D2R;
      const sh = shareAt(dec);
      lineMats.forEach((m, i) => { m.emissiveIntensity = braking * 1.4 * (i < 2 ? (sh ?? 0.6) : 1 - (sh ?? 0.6)); });
      for (const [k, rt] of Object.entries(rotors)) { const T = k[0] === "f" ? Tf : Tr, m = rt.children[0].material, c = GLOW(clamp((T - 120) / 600, 0, 1)); m.emissive.copy(c); m.emissiveIntensity = T > 120 ? 0.4 + clamp((T - 120) / 500, 0, 1) * 1.5 : 0; }
      for (const cal of Object.values(calipers)) cal.userData.pads.forEach((p, i) => { p.position.y = (i ? -1 : 1) * (0.0048 / 2 + 0.004 - braking * 0.0015); });
      aw -= (v / cs.front.R) * dt * 0.35; car.spin(aw); for (const [k, rt] of Object.entries(rotors)) rt.rotation.y = aw;
      return hudLine(braking ? `Braking ${fmt(dec, 2)} g` : "Off the brakes", sh != null && braking ? `front ${fmt(sh * 100)} % / rear ${fmt(100 - sh * 100)} %` : "", `front rotors ${fmt(Tf)} °C`, `rear ${fmt(Tr)} °C`, `${fmt(v * 3.6)} km/h`);
    },
  };
};

/* wings: the elements (with the wing designer's edits) extruded across their span, endplates, the air over them */
function wingParts(K, { flowOn = true, label = true } = {}) {
  const els = ["front_wing", "rear_wing"].flatMap((w) => (K.o.wingEls ? K.o.wingEls(w) : []).map((e) => Object.assign({ wingName: w }, e)));
  const out = { groups: {}, bounds: {} };
  const add = (id, lab, desc, obj, anchor, col) => (label ? K.add(id, lab, desc, obj, anchor, col) : (K.context.add(obj), obj));
  for (const w of ["front_wing", "rear_wing"]) {
    const list = els.filter((e) => e.wingName === w && e.poly && e.poly.length > 2); if (!list.length) continue;
    let xa = Infinity, xb = -Infinity, za = Infinity, zb = -Infinity, ymax = 0;
    list.forEach((e, i) => {
      const s = new THREE.Shape(); e.poly.forEach(([xr, z], k) => (k ? s.lineTo(-xr, z) : s.moveTo(-xr, z)));
      const [y0, y1] = e.y || [0, (e.span || 1) / 2], pieces = y0 > 0.001 ? [[y0, y1], [-y1, -y0]] : [[-y1, y1]];
      const g = new THREE.Group();
      for (const [lo, hi] of pieces) { const geo = new THREE.ExtrudeGeometry(s, { depth: hi - lo, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -hi).rotateX(Math.PI / 2);
        g.add(mesh(geo, mat(i === 0 ? 0xe5e7eb : C.orange, { metalness: 0.2, roughness: 0.45, side: THREE.DoubleSide }))); }
      e.poly.forEach(([xr, z]) => { xa = Math.min(xa, -xr); xb = Math.max(xb, -xr); za = Math.min(za, z); zb = Math.max(zb, z); }); ymax = Math.max(ymax, y1);
      const le = e.poly.reduce((m, p) => (p[0] < m[0] ? p : m), e.poly[0]);
      const role = i === 0 ? `${w === "front_wing" ? "Front" : "Rear"} main plane` : `${w === "front_wing" ? "Front" : "Rear"} flap`;
      add(`el_${e.name}`, `${role} ${e.name}`, `${fmt((e.chord || 0) * 1000)} mm chord at ${fmt(e.angle, 1)}°${e.edited ? " (your edit)" : ""}.`, g, () => v3(-le[0], y1 * 0.7, le[1] + 0.02), i === 0 ? C.steel : C.orange);
    });
    const ep = new THREE.Group(), pl = (s) => { const b = box(xb - xa + 0.06, 0.004, zb - za + 0.06, glass(0xc9d6ee, 0.4)); b.position.set((xa + xb) / 2, s * (ymax + 0.003), (za + zb) / 2); ep.add(b); };
    pl(1); pl(-1);
    add(`ep_${w}`, `${w === "front_wing" ? "Front" : "Rear"} endplates`, "Keep the high pressure on top from spilling round the tips: less tip vortex, more downforce.", ep, () => v3(xb, ymax, zb + 0.02), C.sky);
    out.bounds[w] = { xa, xb, za, zb, ymax }; out.groups[w] = ep;
  }
  if (flowOn) {
    // streams of air past each wing: drawn back and turned up behind it (an inverted wing throws the air up)
    const lines = [];
    for (const [w, b] of Object.entries(out.bounds)) for (const y of [-0.6, -0.3, 0, 0.3, 0.6].map((f) => f * b.ymax)) for (const dz of [-0.05, 0.03, 0.12]) {
      const z0 = (b.za + b.zb) / 2 + dz, pts = [];
      for (let x = b.xb + 0.6; x >= b.xa - 0.9; x -= 0.05) { const behind = clamp((b.xa - x) / 0.5, 0, 1), over = x < b.xb && x > b.xa ? 1 : 0;
        pts.push(v3(x, y, z0 + (dz > 0 ? 1 : -0.5) * over * 0.015 + behind * 0.1 * Math.exp(-(((dz) / 0.12) ** 2)))); }
      lines.push({ c: curveOf(pts), fast: dz < 0 });
    }
    const fg = new THREE.Group(), fl = lines.map((l) => { const f = flow(l.c, 9, 0.0045, mat(l.fast ? C.teal : C.sky, { emissive: l.fast ? C.teal : C.sky, emissiveIntensity: 0.8 })); fg.add(f); return f; });
    // tip vortices behind the rear wing
    const tv = new THREE.Group(), vort = []; const rb = out.bounds.rear_wing;
    if (rb) for (const s of [1, -1]) { const pts = []; for (let i = 0; i <= 120; i++) { const t = i / 120, x = rb.xa - t * 1.0, r = 0.02 + t * 0.06, an = t * 14 * Math.PI; pts.push(v3(x, s * (rb.ymax + 0.01) + s * r * Math.cos(an), rb.zb - 0.02 + r * Math.sin(an))); }
      const f = flow(curveOf(pts), 30, 0.004, mat(C.white, { emissive: C.white, emissiveIntensity: 0.6 })); tv.add(f); vort.push(f); }
    const fa = add("flow", "Air flow", "Air past the wings at the lap's speed: teal underneath (faster, lower pressure), blue over the top; turned upwards behind the wing.", fg, () => lines[1] ? lines[1].c.getPointAt(0.2) : v3(), C.teal);
    if (vort.length) add("vortex", "Tip vortices", "Air spilling round the rear wing's tips rolls up into a vortex: it costs drag.", tv, () => v3(rb.xa - 0.4, rb.ymax + 0.05, rb.zb + 0.05), C.white);
    out.flow = (off) => { fl.forEach((f, i) => f.userData.upd(off * (lines[i].fast ? 1.25 : 1))); vort.forEach((f) => f.userData.upd(off * 0.6)); };
  }
  return out;
}

MODELS.wingstudio = (K) => {
  const car = carAround(K), lap = lapOf(K), W = wingParts(K);
  if (!Object.keys(W.bounds).length) throw new Error("the wing sections are not in this build");
  let off = 0;
  return {
    timeline: lap, view: [-0.8, 1.2, 0.7], zoom: 0.8, focus: Object.values(W.groups),
    update(tau, dt) {
      const v = lap ? lap.at(tau, "v") : 20, F = lap ? lap.at(tau, "aero_front_N") : 0, Rr = lap ? lap.at(tau, "aero_rear_N") : 0, Dr = lap ? lap.at(tau, "drag_N") : 0;
      off += (v / 30) * dt * 0.5; W.flow && W.flow(off); car.spin((car._a = (car._a || 0) - (v / car.cs.rear.R) * dt * 0.35));
      return hudLine(`${fmt(v * 3.6)} km/h`, `front ${fmt(F)} N`, `rear ${fmt(Rr)} N`, `drag ${fmt(Dr)} N`, F + Rr > 1 ? `${fmt(100 * F / (F + Rr))} % front` : "");
    },
  };
};

MODELS.aerostudio = (K) => {
  const car = carAround(K), lap = lapOf(K), W = wingParts(K, { flowOn: false, label: false }), L = -car.cs.rear.x;
  const fA = arrow(C.orange), rA = arrow(C.orange), dA = arrow(C.red), cp = mesh(new THREE.SphereGeometry(0.025, 16, 12), mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 0.8 }));
  K.add("front_df", "Front downforce", "On the front axle, from the lap's aero map at this speed and ride height.", fA, () => v3(0, 0, 0.75), C.orange);
  K.add("rear_df", "Rear downforce", "On the rear axle.", rA, () => v3(-L, 0, 0.75), C.orange);
  K.add("drag", "Drag", "Pulls the car back; it costs top speed and fuel or charge.", dA, () => v3(-L - 0.5, 0, 0.45), C.red);
  K.add("cop", "Centre of pressure", "Where the downforce acts along the wheelbase: the aero balance.", cp, () => cp.position.clone().add(v3(0, 0, 0.03)), C.yellow);
  return {
    timeline: lap, view: [0.2, 1.4, 0.55], zoom: 0.95, focus: [K.context],
    update(tau, dt) {
      const v = lap ? lap.at(tau, "v") : 20, F = lap ? lap.at(tau, "aero_front_N") : 0, Rr = lap ? lap.at(tau, "aero_rear_N") : 0, Dr = lap ? lap.at(tau, "drag_N") : 0, k = 1 / 1800;
      fA.userData.set(v3(0, 0, 0.45 + F * k), v3(0, 0, 0.45)); rA.userData.set(v3(-L, 0, 0.6 + Rr * k), v3(-L, 0, 0.6));
      dA.userData.set(v3(-L - 0.15, 0, 0.35), v3(-L - 0.15 - Dr * k, 0, 0.35));
      const fs = F + Rr > 1 ? F / (F + Rr) : 0.5; cp.position.set(-L * (1 - fs), 0, 0.42);
      car.spin((car._a = (car._a || 0) - (v / car.cs.rear.R) * dt * 0.35));
      return hudLine(`${fmt(v * 3.6)} km/h`, `front ${fmt(F)} N`, `rear ${fmt(Rr)} N`, `drag ${fmt(Dr)} N`, `balance ${fmt(fs * 100, 1)} % front`);
    },
  };
};

MODELS.chassisstudio = (K) => {
  const F = frameNodes(K); if (!F) throw new Error("the frame is not in this build");
  const car = carAround(K, { frame: false }), fr = (K.R.subsystems || {}).frame || {}, kdeg = fr.k_per_deg;
  const ods = [...new Set(F.tubes.map(([, , t]) => (F.sizes[t.size] || {}).od || 0.0254))].sort((a, b) => a - b);
  const groups = {}, tubes = [];
  const sizeName = (s) => `${fmt((s.od || 0) * 1000, 1)} × ${fmt((s.wall || 0) * 1000, 2)} mm`;
  F.tubes.forEach(([a, b, t]) => { const s = F.sizes[t.size] || {}, key = t.size ?? 0, g = groups[key] || (groups[key] = { g: new THREE.Group(), s, n: 0 });
    const c = HEAT(ods.length > 1 ? ods.indexOf(s.od || 0.0254) / (ods.length - 1) * 0.8 + 0.1 : 0.4);
    const m = rod(a, b, (s.od || 0.0254) / 2, mat(c, { metalness: 0.4, roughness: 0.45 })); g.g.add(m); g.n++; tubes.push({ m, a, b }); });
  const all = new THREE.Group(); Object.values(groups).forEach((x) => all.add(x.g));
  const zs = F.nodes.map((p) => p.z), xs = F.nodes.map((p) => p.x), xmax = Math.max(...xs), xmin = Math.min(...xs);
  const top = F.nodes.reduce((m, p) => (p.z > m.z ? p : m)), fhoop = F.nodes.filter((p) => p.x > top.x + 0.25).reduce((m, p) => (p.z > m.z ? p : m), v3(0, 0, -1));
  const front = F.nodes.filter((p) => p.x > xmax - 0.06), side = F.nodes.filter((p) => Math.abs(p.y) > 0.22 && p.x < fhoop.x && p.x > top.x && p.z < 0.45), rear = F.nodes.filter((p) => p.x < xmin + 0.08);
  const mean = (ps) => ps.length ? ps.reduce((a, p) => a.add(p), v3()).divideScalar(ps.length) : null;
  K.add("frame", "Spaceframe", `${F.tubes.length} 4130 steel tubes, ${fmt(fr.mass, 1)} kg. Colour: tube size, thin (blue) to thick (red).`, all, () => mean(side) || top.clone(), C.steel);
  const pin = (id, lab, desc, p) => { if (!p) return; const g = new THREE.Group(); const s = mesh(new THREE.SphereGeometry(0.014, 12, 8), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.6 })); s.position.copy(p); g.add(s); K.add(id, lab, desc, g, () => s.position.clone(), C.orange); return s; };
  const markers = [pin("mainhoop", "Main hoop", "The roll hoop behind the driver.", top.clone()), pin("fronthoop", "Front hoop", "The roll hoop over the driver's legs.", fhoop.z > 0 ? fhoop.clone() : null),
    pin("bulkhead", "Front bulkhead", "Carries the impact attenuator.", mean(front)), pin("sideimpact", "Side impact structure", "Protects the driver from the side.", mean(side.filter((p) => p.y > 0))), pin("rearbay", "Rear bay", "Engine or motor and the rear suspension.", mean(rear))].filter(Boolean);
  const pk = new THREE.Group(); for (const a of ["front", "rear"]) for (const s of [1, -1]) for (const [n, p] of Object.entries(car.cs[a].pts)) if (/^CHAS_/.test(n)) { const j = mesh(new THREE.SphereGeometry(0.008, 10, 8), mat(C.sky)); j.position.copy(sideP(p, s)); pk.add(j); }
  K.add("pickups", "Suspension pick-ups", "Where the wishbones and rockers bolt to the frame (the chassis hard points).", pk, () => pk.children[0] && pk.children[0].position.clone(), C.sky);
  const Tq = 1000, EX = 60, axisZ = 0.25;
  const twist = (p, ang) => { const f = clamp((p.x - xmin) / (xmax - xmin), 0, 1), a = ang * f; return v3(p.x, p.y * Math.cos(a) - (p.z - axisZ) * Math.sin(a), axisZ + p.y * Math.sin(a) + (p.z - axisZ) * Math.cos(a)); };
  const T0 = markers.map((m) => m.position.clone());
  return {
    timeline: { T: 6, name: `Torsion test · ±${Tq} N·m, twist ×${EX}` }, view: [0.9, 1.1, 0.7], zoom: 0.8, focus: [all],
    update(tau) {
      const tq = Tq * Math.sin(tau / 6 * Math.PI * 2), deg = kdeg ? tq / kdeg : 0, ang = deg * D2R * EX;
      for (const t of tubes) place(t.m, twist(t.a, ang), twist(t.b, ang));
      markers.forEach((m, i) => m.position.copy(twist(T0[i], ang)));
      return hudLine("Torsion", `${fmt(tq)} N·m on the front`, kdeg ? `${fmt(deg, 3)}° twist` : "", kdeg ? `stiffness ${fmt(kdeg)} N·m/°` : "", `${fmt(fr.mass, 1)} kg`, `twist shown ×${EX}`);
    },
  };
};

export const HAS = (id) => !!MODELS[id];
