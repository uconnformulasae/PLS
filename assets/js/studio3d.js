/* Studio 3-D: an animated, labeled 3-D model of the part each studio is about, on the Studios page (studios.js).

   mount(host, o) draws the model of studio o.id into host and returns the viewer:
     { parts: [{ id, label, desc, color }], setLabels(b), setContext(b), setPart(id, shown), setLabel(id, shown),
       focus(id), dispose() }
   o = { id, car, geo (the car's geometry), cur(key) (an input's current value), R (the run's results), ev (event),
         wingEls(wing) (the wing elements with the wing designer's edits), wingPlates(wing), plateOutline(plate), plateBend(plate, u)
         (the endplates with the endplate editor's edits), state (kept by studios.js), save(), changed() }
   A model may return ui({ tools, wrap, play }) to add its own buttons and panels (the suspension's Bump).

   Everything is built from the car's own data: the frame tubes and suspension hard points, the wing sections, the
   engine, gearbox, sprocket, brake, pack inputs. The motion replays the simulated lap (or the endurance for
   temperatures, fuel and charge): gear, rpm, throttle, damper travel, wheel loads, aero loads, brake temperatures.
   Where a shape is not in the data (a crankcase, a caliper, a radiator core) it is a plain box or cylinder of
   about the right size, to show where the part is and what it does, not a CAD model.

   Coordinates: the lap sim's, x forward, y left, z up, meters, origin on the ground under the front axle center. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SUBSYSTEMS, meshOf, placements } from "../ws/partlib.js";

const C = { navy: 0x000e2f, orange: 0xee6921, teal: 0x2dd4bf, blue: 0x3b82f6, sky: 0x7fb0ff, yellow: 0xfacc15, steel: 0xaab3c0, dark: 0x262b33,
  white: 0xffffff, red: 0xef4444, green: 0x22c55e, purple: 0x8b7cf6, gray: 0x64748b, ghost: 0x93a4c6 };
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
/* The wheel: the tire on the team's rim, a BRAID Sturace FSAE (spin-forged one-piece aluminum, 10 in bead seat,
   8 in barrel, offset ET23: the hub face 23 mm outboard of the rim's center plane, so the face sits deep in the
   wheel). The 10 in Sturace face is a dish with eight slots round its edge, four lug holes with four lightening holes
   between them, and a center bore. Axis along y; side = +1 for a left wheel (outboard +y), -1 for a right one.
   spin is the part that turns; userData.tire is the tire mesh. */
const RIM = { name: "BRAID Sturace FSAE", width: 0.2032, offset: 0.023, mass: 2.676, flange: 0.0173, wall: 0.004, pcd: 0.1, lugs: 4, slots: 8 };
function rimOf(K) { const c = (k, d) => (K && K.cur ? K.cur("vehicle:tires." + k, d) : d) ?? d;
  return Object.assign({}, RIM, { name: c("rim_name", RIM.name), width: c("rim_width", RIM.width), offset: c("rim_offset", RIM.offset), mass: c("rim_mass", RIM.mass) }); }
function sturace(Rr, R, rimMat) {
  const g = new THREE.Group(), W = R.width / 2, F = R.flange, t = R.wall, e = R.offset;
  // the barrel in section (outboard is +y): flange lips, bead seats with their safety humps, the drop center
  const outer = [[-W - 0.007, Rr + F - 0.003], [-W - 0.006, Rr + F], [-W - 0.002, Rr + F - 0.002], [-W + 0.001, Rr + 0.004], [-W + 0.003, Rr],
    [-W + 0.016, Rr + 0.001], [-W + 0.02, Rr + 0.0025], [-W + 0.024, Rr], [-W + 0.03, Rr - 0.004],
    [e + 0.05, Rr - 0.004], [e + 0.06, Rr - 0.013], [W - 0.04, Rr - 0.013], [W - 0.03, Rr - 0.002],
    [W - 0.024, Rr], [W - 0.02, Rr + 0.0025], [W - 0.016, Rr + 0.001], [W - 0.003, Rr], [W - 0.001, Rr + 0.004], [W + 0.002, Rr + F - 0.002], [W + 0.006, Rr + F], [W + 0.007, Rr + F - 0.003]];
  const prof = outer.map(([y, r]) => new THREE.Vector2(r, y));
  for (let i = outer.length - 1; i >= 0; i--) { const [y, r] = outer[i], inn = Math.abs(y) > W - 0.001 ? r - 0.0035 : r - t; prof.push(new THREE.Vector2(Math.max(0.01, inn), y)); }
  prof.push(prof[0].clone());
  g.add(mesh(new THREE.LatheGeometry(prof, 64), rimMat));
  // the face: a flat disc at the hub face with its holes, and the dish curving out to the barrel
  const rf = Rr - 0.03, s = new THREE.Shape(); s.absarc(0, 0, rf, 0, Math.PI * 2, false);
  const hole = (f) => { const h = new THREE.Path(); f(h); s.holes.push(h); };
  hole((h) => h.absarc(0, 0, 0.028, 0, Math.PI * 2, true));                                                   // center bore
  for (let i = 0; i < R.lugs; i++) { const a = (i / R.lugs) * Math.PI * 2 + Math.PI / 4, b = a + Math.PI / R.lugs;
    hole((h) => h.absarc((R.pcd / 2) * Math.cos(a), (R.pcd / 2) * Math.sin(a), 0.0065, 0, Math.PI * 2, true));   // lug holes
    hole((h) => h.absarc(0.056 * Math.cos(b), 0.056 * Math.sin(b), 0.011, 0, Math.PI * 2, true)); }               // lightening holes
  const r1 = rf - 0.016, r0 = rf - 0.03, hw = (r1 - r0) / 2, rm = (r1 + r0) / 2, span = (Math.PI * 2 / R.slots) * 0.45;
  for (let i = 0; i < R.slots; i++) { const a0 = (i / R.slots) * Math.PI * 2 - span / 2, a1 = a0 + span;
    hole((h) => { h.absarc(0, 0, r1, a0, a1, false); h.absarc(rm * Math.cos(a1), rm * Math.sin(a1), hw, a1, a1 + Math.PI, false);
      h.absarc(0, 0, r0, a1, a0, true); h.absarc(rm * Math.cos(a0), rm * Math.sin(a0), hw, a0 + Math.PI, a0 + 2 * Math.PI, false); }); }
  const face = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.006, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2).translate(0, e, 0), rimMat);
  g.add(face);
  const dish = [[rf - 0.002, e], [rf + 0.006, e + 0.01], [Rr - 0.012, e + 0.036], [Rr - 0.006, e + 0.05], [Rr - 0.0105, e + 0.05], [Rr - 0.016, e + 0.038], [rf + 0.002, e + 0.008], [rf - 0.002, e + 0.006]]
    .map(([r, y]) => new THREE.Vector2(r, y)); dish.push(dish[0].clone());
  g.add(mesh(new THREE.LatheGeometry(dish, 64), rimMat));
  // the hub behind the face, its studs and nuts, the valve
  const dark = rimMat.transparent ? rimMat : mat(0x3a3f47, { metalness: 0.7, roughness: 0.4 });
  const hub = mesh(cylY(0.045, 0.03, 24), dark); hub.position.y = e - 0.015; g.add(hub);
  for (let i = 0; i < R.lugs; i++) { const a = (i / R.lugs) * Math.PI * 2 + Math.PI / 4, n = mesh(cylY(0.0085, 0.012, 6), dark);
    n.position.set((R.pcd / 2) * Math.cos(a), e + 0.012, -(R.pcd / 2) * Math.sin(a)); g.add(n); }
  const valve = mesh(cylY(0.004, 0.02, 8), dark); valve.position.set(0, e + 0.035, -(Rr - 0.02)); valve.rotation.x = 0.5; g.add(valve);
  return g;
}
function wheel(Rt, wt, Rr, tireMat, rimMat, side = 1, R = RIM) {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const k = Math.min(0.03, wt * 0.18), bw = R.width / 2, H = Rt - Rr, prof = [];
  // the tire in section: beads on the 8 in rim (wider than the 7.5 in tread), the walls up to the shoulders
  const wall = (t) => -(lerp(bw + 0.004, wt / 2, t) + 0.006 * Math.sin(Math.PI * t));
  for (let i = 0; i <= 6; i++) { const t = i / 6; prof.push(new THREE.Vector2(Rr + 0.004 + (Rt - k - Rr - 0.004) * t, wall(t))); }
  for (let i = 1; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * Math.PI / 2; prof.push(new THREE.Vector2(Rt - k + k * Math.cos(a), -wt / 2 + k + k * Math.sin(a))); }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; prof.push(new THREE.Vector2(Rt - k + k * Math.cos(a), wt / 2 - k + k * Math.sin(a))); }
  for (let i = 0; i <= 6; i++) { const t = 1 - i / 6; prof.push(new THREE.Vector2(Rr + 0.004 + (Rt - k - Rr - 0.004) * t, -wall(t))); }
  const tire = mesh(new THREE.LatheGeometry(prof, 48), tireMat); spin.add(tire);
  const rim = sturace(Rr, R, rimMat); rim.scale.y = side; spin.add(rim);
  g.userData.spin = spin; g.userData.tire = tire; g.userData.rim = rim; g.userData.side = side;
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
/* color ramps */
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
    refocus: (objs, zoom) => frame(objs, zoom), reapply: () => applyParts(), highlight: (gid) => api.highlight(gid),     // for parts that arrive after the build (CAD meshes)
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
  const bView = btn("Reset view", "Back to the starting view", () => { const g = hi ? parts.filter((p) => hi.has(p.id)).map((p) => p.obj) : null; frame(g, g ? 1.35 : null); });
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
  /* focused: one part picked out; hi: the parts of a highlighted group (the Full car studio's subsystems). The rest fade. */
  let focused = null, hi = null, hiGroup = null;
  const groups = model.groups || null;
  function applyParts() {
    context.visible = !!st.context;
    for (const p of parts) {
      p.obj.visible = !st.hidden.includes(p.id);
      const dim = (focused && focused !== p.id) || (!focused && hi && !hi.has(p.id));
      p.obj.traverse((m) => { const M = m.material; if (!M || !M.userData || M.userData.op == null) return;
        const tr = dim ? true : M.userData.tr;
        if (tr !== M.transparent) { M.transparent = tr; M.needsUpdate = true; }   // three.js builds an opaque material's shader with alpha 1: rebuild it
        M.opacity = dim ? Math.min(hi ? 0.06 : 0.08, M.userData.op) : M.userData.op; M.depthWrite = !M.transparent; });
    }
    drawTools();
  }
  const api = {
    parts: parts.map(({ id, label, desc, color }) => ({ id, label, desc, color })),
    get focused() { return focused; },
    groups, get group() { return hiGroup; },
    /* highlight a group of parts (null: the whole car again) and turn the camera to it */
    highlight(gid, { quiet = false } = {}) {
      const g = groups && gid ? groups.find((x) => x.id === gid) : null;
      hiGroup = g ? g.id : null; hi = g ? new Set(g.parts()) : null; focused = null;
      if (hi) st.hidden = st.hidden.filter((x) => !hi.has(x));
      applyParts();
      const objs = hi ? parts.filter((p) => hi.has(p.id)).map((p) => p.obj) : null;
      frame(objs && objs.length ? objs : null, objs ? 1.35 : null);
      if (model.onHighlight) model.onHighlight(hiGroup);
      if (!quiet) o.changed();
    },
    setLabels(b) { st.labels = b; o.save(); drawTools(); o.changed(); },
    setContext(b) { st.context = b; o.save(); applyParts(); o.changed(); },
    setPart(id, on) { st.hidden = st.hidden.filter((x) => x !== id); if (!on) st.hidden.push(id); if (!on && focused === id) focused = null; o.save(); applyParts(); o.changed(); },
    setLabel(id, on) { st.unlabeled = st.unlabeled.filter((x) => x !== id); if (!on) st.unlabeled.push(id); o.save(); o.changed(); },
    focus(id) { focused = focused === id || !id ? null : id; if (focused && st.hidden.includes(focused)) st.hidden = st.hidden.filter((x) => x !== focused); applyParts(); o.changed(); },
    resetParts() { st.hidden = []; st.unlabeled = []; focused = null; hi = null; hiGroup = null; st.labels = true; o.save(); applyParts(); if (model.onHighlight) model.onHighlight(null); o.changed(); },
    dispose,
  };

  // ---------------------------------------------------------------- camera
  function frame(objs = null, zoom = null) {
    const b = new THREE.Box3(); (objs || model.focus || parts.map((p) => p.obj)).forEach((x) => b.expandByObject(x));
    if (b.isEmpty()) b.set(v3(-2, -0.7, 0), v3(0.6, 0.7, 1));
    const c = b.getCenter(v3()), size = Math.max(objs ? 0.6 : 0, b.getSize(v3()).length()), dir = v3(...(model.view || [1, 0.9, 0.55])).normalize();
    const dist = (size / 2) / Math.tan((camera.fov * D2R) / 2) * (zoom || model.zoom || 1.05) * Math.max(1, 1.15 / (camera.aspect || 1.6));   // a tall, narrow view (a phone) backs off to fit the width
    controls.target.copy(c); camera.position.copy(c).addScaledVector(dir, Math.max(0.35, dist));
    camera.near = Math.max(0.005, dist / 200); camera.updateProjectionMatrix(); controls.update();
  }

  // ---------------------------------------------------------------- loop
  let raf = 0, last = performance.now(), visible = true, W = 0, H = 0, hudText = "", hudW = -1, hudBot = 0;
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
    if (s !== hudText || hudW !== W) { if (s !== hudText) { hudText = s; hud.innerHTML = s; } hudW = W; hudBot = s ? hud.offsetTop + hud.offsetHeight : 0; }   // where the readout ends: labels stay below it
    if (tl && document.activeElement !== scrub) scrub.value = tau;
    if (tl) tTxt.textContent = `${fmt(tau, 1)} / ${fmt(tl.T, 1)} s`;
    controls.update(); renderer.render(scene, camera);
    // labels: callouts in two columns (left and right edges) with a leader line to each part, spaced so none overlap
    const shown = [];
    for (const p of parts) {
      const d = pinOf.get(p.id), show = st.labels && p.obj.visible && !st.unlabeled.includes(p.id) && (!focused || focused === p.id)
        && (focused || (hi ? hi.has(p.id) : !model.quietLabels));
      if (!show) { d.style.display = "none"; continue; }
      const a = anchorOf(p); if (!a) { d.style.display = "none"; continue; }
      tmp.copy(a).project(camera);
      if (tmp.z > 1 || tmp.x < -1.05 || tmp.x > 1.05 || tmp.y < -1.05 || tmp.y > 1.05) { d.style.display = "none"; continue; }
      if (d.style.display === "none" || !d._w) { d.style.display = ""; d._w = d.offsetWidth || 110; }
      shown.push({ p, d, x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H });
      d.classList.toggle("on", focused === p.id);
    }
    /* a narrow model (a phone) has no room for two columns of names: numbered dots on the parts instead, a tap names one,
       ... and so has a view too short for either column of names between the readout and the timeline */
    const top_ = Math.max(74, hudBot + 8) + (groups ? 44 : 0), bot = H - (model.still ? 14 : 58), gap = 27, segs = [];   // under the Full car studio's subsystem menu
    const fits = [true, false].every((left) => shown.filter((q) => (q.x < W / 2) === left).length * gap <= bot - top_ + gap);
    const dots = W < 560 || !fits;
    if (dots !== pins.classList.contains("dots")) { pins.classList.toggle("dots", dots); pinOf.forEach((d) => { d._w = 0; }); }
    if (dots) {   // each dot on its part, below the readout, nudged down off any dot already placed so no two numbers cover each other
      const put = [];
      for (const q of shown.slice().sort((a, b) => a.y - b.y)) {
        const x = q.x - 11, lo = hudBot + 4, hi = Math.max(lo, bot - 22), y0 = Math.min(hi, Math.max(lo, q.y - 11)), hit = (y) => put.some((r) => Math.abs(r[0] - x) < 24 && Math.abs(r[1] - y) < 24);
        let y = y0; for (let k = 0; k < 40 && hit(y) && y + 6 <= hi; k++) y += 6;        // down first, then up, staying between the readout and the timeline
        if (hit(y)) { y = y0; for (let k = 0; k < 40 && hit(y) && y - 6 >= lo; k++) y -= 6; }
        put.push([x, y]); q.d.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      }
      lines.innerHTML = ""; return;
    }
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
  if (model.ui) model.ui({ tools, wrap, btn, play: () => { playing = true; drawBar(); } });
  if (model.still) { bar.style.display = "none"; wrap.classList.add("still"); }   // nothing moves: no timeline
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
function carAround(K, { frame = true, susp = true, wheels = true, solidWheels = false, body = true } = {}) {
  const g = K.context, out = { wheels: {} };
  if (body) { const B = bodyShell(K); g.add(B.nose, B.pod); out.body = B; }
  const line = (pairs, color, op) => { const geo = new THREE.BufferGeometry().setFromPoints(pairs.flat()); return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op })); };
  if (frame) { const F = frameNodes(K); if (F) g.add(line(F.tubes.map(([a, b]) => [a, b]), C.ghost, 0.35)); }
  const cs = corners(K);
  if (susp) {
    const pr = [];
    for (const a of ["front", "rear"]) for (const s of [1, -1]) for (const [p, q] of K.geo.hardpoints.links) { const A = cs[a].pts[p], B = cs[a].pts[q]; if (A && B) pr.push([sideP(A, s), sideP(B, s)]); }
    g.add(line(pr, C.sky, 0.4));
  }
  const rimSpec = rimOf(K); out.rim = rimSpec;
  if (wheels) for (const a of ["front", "rear"]) for (const s of [1, -1]) {
    const w = cs[a].w, wh = wheel(w.tire_diameter / 2, w.tire_width, w.rim_diameter / 2,
      solidWheels ? mat(0x1b1f26, { roughness: 0.9 }) : glass(0x8090b0, 0.16), solidWheels ? mat(0xa9b0b8, { metalness: 0.6, roughness: 0.35 }) : glass(0x8090b0, 0.12), s, rimSpec);
    wh.position.set(w.x_offset, s * w.half_track, w.tire_diameter / 2); g.add(wh);
    out.wheels[(a === "front" ? "f" : "r") + (s > 0 ? "l" : "r")] = wh;
  }
  out.cs = cs;
  out.spin = (ang) => { for (const w of Object.values(out.wheels)) w.userData.spin.rotation.y = ang; };
  return out;
}
/* Which side the radiator's side pod is on: +1 the car's left, as in the team's CFD model (sidepod_l, radiator at
   y = -0.43 m in its x-rearward, y-right axes). The muffler and its exhaust run down the other side. */
const LAYOUT = { radiatorSide: 1 };
/* a loft through cross-sections { x, y (center), w (half width), zb, zt }: rounded-box rings (superellipse ex),
   the last one closed to a point tip meters ahead of it (or behind, tip < 0) */
function loftGeo(secs, n = 32, ex = 2.8, tip = 0) {
  const pos = [], idx = [], sp = (c) => Math.sign(c) * Math.abs(c) ** (2 / ex);
  for (const s of secs) for (let j = 0; j < n; j++) { const a = (j / n) * Math.PI * 2; pos.push(s.x, s.y + s.w * sp(Math.cos(a)), (s.zb + s.zt) / 2 + ((s.zt - s.zb) / 2) * sp(Math.sin(a))); }
  for (let i = 0; i < secs.length - 1; i++) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + ((j + 1) % n); idx.push(a, a + n, b, b, a + n, b + n); }
  if (tip) { const L = secs[secs.length - 1], c = pos.length / 3, b0 = (secs.length - 1) * n; pos.push(L.x + tip, L.y, (L.zb + L.zt) / 2 + (L.zt - L.zb) * 0.1); for (let j = 0; j < n; j++) idx.push(b0 + j, c, b0 + ((j + 1) % n)); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/* The bodywork: the nose cone and hood ("nood") from the front hoop to the tip of the impact attenuator, sized from
   the frame (front hoop and front bulkhead) so it follows the chassis, and the side pod round the radiator.
   Rough shapes until the team's body CAD is in. */
function bodyShell(K, m = null) {
  const F = frameNodes(K), N = F ? F.nodes.filter(Boolean) : [];
  const near = (x, d) => N.filter((p) => Math.abs(p.x - x) < d);
  const ext = (x, d, dflt) => { const s = near(x, d); return s.length ? { w: Math.max(...s.map((p) => Math.abs(p.y))), zb: Math.min(...s.map((p) => p.z)), zt: Math.max(...s.map((p) => p.z)) } : dflt; };
  const xb = N.length ? Math.max(...N.map((p) => p.x)) : 0.62, top = N.length ? N.reduce((a, p) => (p.z > a.z ? p : a)) : v3(-1, 0, 1.07);
  const fhs = N.filter((p) => p.x > top.x + 0.25), fh = fhs.length ? fhs.reduce((a, p) => (p.z > a.z ? p : a)) : v3(-0.1, 0, 0.69);
  const Bk = ext(xb, 0.06, { w: 0.18, zb: 0.13, zt: 0.47 }), Hp = ext(fh.x, 0.1, { w: 0.23, zb: 0.08, zt: 0.69 }), mg = 0.025;
  const secs = [0, 0.3, 0.65, 1].map((f) => ({ x: lerp(fh.x, xb, f), y: 0, w: lerp(Hp.w, Bk.w, f) + mg, zb: lerp(Hp.zb, Bk.zb, f) - mg * 0.6, zt: lerp(fh.z - 0.07, Bk.zt, Math.pow(f, 0.85)) + mg }));
  secs.push({ x: xb + 0.11, y: 0, w: Bk.w * 0.82, zb: Bk.zb + 0.03, zt: Bk.zt - 0.06 }, { x: xb + 0.2, y: 0, w: Bk.w * 0.55, zb: Bk.zb + 0.06, zt: Bk.zt - 0.13 });
  const s = LAYOUT.radiatorSide, pod = [[-0.1, 0.12, 0.12, 0.4], [-0.3, 0.155, 0.08, 0.45], [-0.82, 0.16, 0.08, 0.46], [-1.05, 0.11, 0.1, 0.36]].map(([x, w, zb, zt]) => ({ x, y: s * 0.42, w, zb, zt }));
  const M = m || (() => mat(0xdfe6f3, { transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide, metalness: 0.1, roughness: 0.3 }));
  return { nose: mesh(loftGeo(secs, 36, 2.8, 0.035), M()), pod: mesh(loftGeo(pod, 28, 3, -0.1), M()), tip: v3(xb + 0.235, 0, (secs[5].zb + secs[5].zt) / 2), hoop: fh, podAt: v3(-0.5, s * 0.58, 0.42) };
}
/* the bodywork as labeled parts (chassis, aero and cooling studios) */
function bodyLabels(K, op, { nose = true } = {}) {
  const M = () => mat(0xdfe6f3, { transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, metalness: 0.15, roughness: 0.35 }), B = bodyShell(K, M);
  if (nose) K.add("nose", "Nose cone and hood", "The bodywork from the front hoop to the tip of the impact attenuator, round the driver's legs and the pedal box. Sized from the frame's front hoop and bulkhead; a rough shape until the team's body CAD is in.", B.nose, () => B.tip.clone(), C.white);
  else K.context.add(B.nose);
  K.add("sidepod", "Side pod", `On the car's ${LAYOUT.radiatorSide > 0 ? "left" : "right"}: it ducts air through the radiator. The muffler is on the other side. Rough shape until the body CAD is in.`, B.pod, () => B.podAt.clone(), C.sky);
  return B;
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
/* particles running along a curve; color(i) gives each a color */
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
   site yet, so these are ROUGH shapes from the numbers below (meters). Change the numbers, or swap the two builders
   (intakeParts, tankShape) for the CAD when it's in. */
const INTAKE = {
  inletHeight: 0.3,       // top of the air filter above the plenum's center
  filter: [0.05, 0.09],   // radius, length
  throttle: [0.03, 0.04], // throttle body radius, length
  restrictor: 0.15,       // length of the converging-diverging restrictor (20 mm throat)
  plenum: [0.06, 0.045],  // half-height, half-depth of the plenum box over the cylinders (its length spans the head)
  above: 0.12,            // plenum center above the head's intake side
  runner: 0.016,          // runner radius
};
const FUEL_TANK = {
  at: [-0.8, 0, 0.36],    // car position of the tank's bottom center (behind the seat, ahead of the engine)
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
  add("crank", "Crankshaft", "Flat-plane: cylinders 1 and 4 at top dead center together, 2 and 3 half a turn later. Firing order 1-2-4-3.", crankG, () => W(0, -len / 2 - 0.02, 0), C.steel);
  add("gas", "Combustion chambers", "The gas above each piston, colored by stroke: intake blue, compression light blue, power orange, exhaust gray.", gasG, () => W(0, ys[2] ?? ys[0], deck - 0.01), C.blue);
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
  add("throttle", "Throttle body", "The driver's throttle; it glows with the lap's throttle channel." + PH, thr, () => thr.position.clone(), C.gray);
  add("restrictor", "Restrictor", "The rule's single 20 mm (gasoline) throat every bit of air must pass, pointing straight down into the plenum: it caps the power at high rpm." + PH, restrictorG, () => v3(pc.x, pc.y, topZ + INTAKE.restrictor * 0.45), C.yellow);
  add("plenum", "Plenum", "The team's own top-entry plenum: air comes in from above and the four runners draw from underneath." + PH, inG, () => pc.clone().add(v3(pdep, len / 2, ph * 0.5)), C.sky);
  add("runners", "Intake runners", "From the bottom of the plenum down into each intake port." + PH, runnerG, () => runners[n - 1].geometry.parameters.path.getPointAt(0.5), C.sky);
  add("injectors", "Fuel injectors", "Spray fuel into each runner from the rail." + PH, injG, () => E.railAt(ys[0] + 0.03), C.teal);

  // exhaust, 4-2-1: a primary from each port, cylinders 1+4 and 2+3 paired (they fire 360° apart), the pairs into one
  // collector, then the muffler down the car's right side: the side away from the radiator's side pod
  const ms = -LAYOUT.radiatorSide, exG = new THREE.Group(), prim = [], exM = () => mat(0xb0b7c3, { metalness: 0.7, roughness: 0.3, emissive: C.orange, emissiveIntensity: 0 });
  const J = [v3(O.x - 0.15, ms * 0.13, 0.07), v3(O.x - 0.15, ms * 0.2, 0.085)], col = v3(O.x - 0.25, ms * 0.25, 0.12);
  const mufA = v3(O.x - 0.31, ms * 0.3, 0.17), mufB = v3(O.x - 0.66, ms * 0.33, 0.33);
  ys.forEach((y, i) => { const port = W(0.034, y, deck + 0.03), p1 = port.clone().add(v3(0.07, 0, -0.01)), p2 = v3(O.x + 0.13, y * 0.8, 0.1), p3 = v3(O.x + 0.01, ms * 0.05 + y * 0.35, 0.05);
    const m = pipe([port, p1, p2, p3, J[i === 0 || i === n - 1 ? 0 : 1]], 0.016, exM(), 48); exG.add(m); prim.push(m); });
  const collG = new THREE.Group();
  J.forEach((j) => collG.add(pipe([j, j.clone().lerp(col, 0.5).add(v3(0, 0, -0.01)), col], 0.02, mat(0xb0b7c3, { metalness: 0.7, roughness: 0.3 }), 20)));
  collG.add(pipe([col, col.clone().lerp(mufA, 0.5).add(v3(0, ms * 0.01, -0.01)), mufA], 0.024, mat(0xb0b7c3, { metalness: 0.7, roughness: 0.3 }), 16));
  const muf = new THREE.Group(); muf.add(rod(mufA, mufB, 0.055, mat(0x9ca3af, { metalness: 0.6, roughness: 0.35 })), rod(mufB, mufB.clone().add(mufB.clone().sub(mufA).setLength(0.07)), 0.02, mat(0x4b5563, { metalness: 0.6 })));
  add("exhaust", "Exhaust primaries", "One pipe from each exhaust port; the pipe glows while its cylinder exhausts.", exG, () => prim[0].geometry.parameters.path.getPointAt(0.35), C.orange);
  add("collector", "Pairs and collector (4-2-1)", "Cylinders 1 and 4, and 2 and 3, share a pipe (they exhaust 360° apart); the two pairs join in the collector.", collG, () => col.clone(), C.steel);
  add("muffler", "Muffler", `Keeps the car under the sound limit. It runs down the car's ${ms > 0 ? "left" : "right"} side, opposite the radiator's side pod.`, muf, () => mufB.clone(), C.steel);

  // timing: firing order 1-2-4-3, 180° apart; phase 0 = top dead center at ignition
  const fire = [0, 180, 540, 360].slice(0, n);
  const STROKE = [["POWER", C.orange], ["EXHAUST", C.gray], ["INTAKE", C.blue], ["COMPRESSION", C.sky]];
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

/* The Yamaha YZF-R6 gearbox: six-speed close-ratio constant-mesh box with the shafts stacked in a triangle behind the
   crank (input/main shaft above, output/drive shaft behind and below it), sliding dog gears moved by three forks on a
   shift drum, a 1-down 5-up pattern (1-N-2-3-4-5-6), a wet multi-plate slipper clutch on the primary drive, and the
   chain final drive. No reverse. Teeth are the R6's when the ratios are its own. */
MODELS.gearstudio = (K) => {
  const car = carAround(K), E = engineParts(K, { detail: false, label: false }), lap = lapOf(K);
  const ratios = K.cur("pt:gearbox.gear_ratios", [2.583, 2, 1.667, 1.444, 1.286, 1.15]), prim = K.cur("pt:gearbox.primary_ratio", 2.073);
  const Nf = K.cur("pt:final_drive.front_sprocket", 11), Nr = K.cur("pt:final_drive.rear_sprocket", 32), final = Nr / Nf, n = ratios.length;
  const R6 = [[31, 12], [32, 16], [30, 18], [26, 18], [27, 21], [23, 20]];                 // [output, input] teeth
  const teeth = ratios.map((ra, i) => (R6[i] && Math.abs(R6[i][0] / R6[i][1] - ra) < 0.01 ? R6[i] : [Math.round((40 * ra) / (1 + ra)), Math.round(40 / (1 + ra))]));
  const O = E.O, Pin = v3(O.x - 0.085, 0, O.z + 0.075), Pout = v3(O.x - 0.19, 0, O.z + 0.015), Cd = Math.hypot(Pin.x - Pout.x, Pin.z - Pout.z);
  const steel = mat(0xc4ccd6, { metalness: 0.6, roughness: 0.35 }), w = 0.011, D_ = 0.006;
  // gears along the shafts in pairs, a sliding dog between the two of each pair: 1|5 and 6|2 on the output shaft, 3|4 on the input
  const order = n === 6 ? [1, 5, 3, 4, 6, 2] : ratios.map((_, i) => i + 1), slot = [], sliders = [];
  let y = -0.1;
  for (let k = 0; k < order.length; k += 2) {
    const a = order[k], b = order[k + 1], shaft = (k / 2) % 2 ? "in" : "out";
    slot[a] = { y, shaft }; const sy = y + w / 2 + 0.01;
    if (b) { slot[b] = { y: sy + 0.01 + w / 2, shaft }; sliders.push({ a, b, shaft, y: sy, cur: 0 }); y = slot[b].y + w + 0.012; }
    else { sliders.push({ a, b: null, shaft, y: sy, cur: 0 }); y = sy + 0.03; }
  }
  const gm = () => mat(C.steel, { metalness: 0.6, emissive: C.orange, emissiveIntensity: 0 });
  const inG = new THREE.Group(), outG = new THREE.Group(), inFree = new THREE.Group(), outFree = new THREE.Group();
  inG.position.copy(Pin); inFree.position.copy(Pin); outG.position.copy(Pout); outFree.position.copy(Pout);
  inG.add(mesh(cylY(0.009, 0.3, 12), steel)); outG.add(mesh(cylY(0.0095, 0.34, 12), steel).translateY(-0.03));
  const gi = [], go = [], gr = [];
  ratios.forEach((ra, i) => { const [No, Ni] = teeth[i], ri = (Cd * Ni) / (Ni + No), ro = Cd - ri, s = slot[i + 1];
    const a = mesh(gearGeo(ri, Ni, w), gm()), b = mesh(gearGeo(ro, No, w), gm()); a.position.y = b.position.y = s.y; gi.push(a); go.push(b); gr.push([ri, ro]);
    // the gear on the dog's shaft turns free on it until the dog locks it; its mate is splined to the other shaft
    if (s.shaft === "out") { inG.add(a); outFree.add(b); } else { inFree.add(a); outG.add(b); } });
  const inAll = new THREE.Group(), outAll = new THREE.Group(); inAll.add(inG, inFree); outAll.add(outG, outFree);
  // the dogs: a ring with dog teeth on both faces, on its shaft, slid by its fork
  const dogIn = new THREE.Group(), dogOut = new THREE.Group(); dogIn.position.copy(Pin); dogOut.position.copy(Pout);
  sliders.forEach((sl) => { const sh = sl.shaft === "in" ? dogIn : dogOut, rs = Math.min(...[sl.a, sl.b].filter(Boolean).map((g) => gr[g - 1][sl.shaft === "in" ? 0 : 1])) * 0.62 + 0.006;
    const g = new THREE.Group(); g.add(mesh(cylY(rs, 0.01, 24), mat(C.orange, { metalness: 0.5, emissive: C.orange, emissiveIntensity: 0.35 })));
    for (let k = 0; k < 6; k++) for (const f of [1, -1]) { const t = box(0.006, 0.006, 0.006, mat(C.orange, { metalness: 0.5 })), an = (k / 6) * Math.PI * 2; t.position.set(Math.cos(an) * rs * 0.75, f * 0.007, Math.sin(an) * rs * 0.75); g.add(t); }
    g.position.y = sl.y; sh.add(g); sl.g = g; sl.r = rs; });
  const dogs = new THREE.Group(); dogs.add(dogIn, dogOut);
  // shift drum under the shafts, a fork from each of its grooves to a dog
  const Pd = v3(O.x - 0.15, 0, O.z - 0.045), y0 = Math.min(...sliders.map((s) => s.y)) - 0.02, y1 = Math.max(...sliders.map((s) => s.y)) + 0.02;
  const drum = new THREE.Group(); drum.position.set(Pd.x, (y0 + y1) / 2, Pd.z); drum.add(mesh(cylY(0.019, y1 - y0, 24), mat(0x9ca3af, { metalness: 0.6 })));
  sliders.forEach((sl) => { const gv = mesh(new THREE.TorusGeometry(0.019, 0.003, 6, 24).rotateX(Math.PI / 2), mat(0x374151)); gv.position.y = sl.y - (y0 + y1) / 2; drum.add(gv); });
  const stripe = box(0.004, y1 - y0, 0.004, mat(C.white)); stripe.position.set(0, 0, 0.02); drum.add(stripe);
  const forks = new THREE.Group(), forkMat = mat(C.yellow, { metalness: 0.5 });
  sliders.forEach((sl) => { sl.fork = rod(v3(), v3(0, 0, 1), 0.004, forkMat); forks.add(sl.fork); });
  const drumG = new THREE.Group(); drumG.add(drum, forks);
  // shift lever on the left of the case and its pattern: 1 down, neutral and 2-6 up
  const Pl = v3(O.x - 0.04, 0.2, O.z - 0.07), lever = new THREE.Group(); lever.position.copy(Pl);
  lever.add(rod(v3(), v3(0.13, 0, 0.01), 0.005, mat(0xd1d5db, { metalness: 0.6 }))); const peg = mesh(cylY(0.007, 0.04, 12), mat(0x111827)); peg.position.set(0.13, 0.02, 0.01); lever.add(peg);
  const pc = document.createElement("canvas"); pc.width = 96; pc.height = 300; const pctx = pc.getContext("2d"), ptex = new THREE.CanvasTexture(pc);
  const PAT = [...Array(n)].map((_, i) => String(n - i)).slice(0, n - 1).concat(["N", "1"]);   // top to bottom: 6 5 4 3 2 N 1
  const drawPat = (g) => { pctx.clearRect(0, 0, 96, 300); pctx.fillStyle = "rgba(0,14,47,.85)"; pctx.beginPath(); pctx.roundRect(4, 4, 88, 292, 14); pctx.fill();
    pctx.strokeStyle = "#93a4c6"; pctx.lineWidth = 2; pctx.beginPath(); pctx.moveTo(30, 30); pctx.lineTo(30, 270); pctx.stroke();
    PAT.forEach((t, k) => { const yy = 30 + (k * 240) / (PAT.length - 1), on = t === String(g); pctx.fillStyle = on ? "#ee6921" : t === "N" ? "#2dd4bf" : "#c9d6ee";
      pctx.beginPath(); pctx.arc(30, yy, on ? 9 : 5, 0, 7); pctx.fill(); pctx.font = `${on ? 700 : 500} ${on ? 30 : 24}px system-ui, sans-serif`; pctx.fillText(t, 50, yy + 9); });
    pctx.fillStyle = "#93a4c6"; pctx.font = "600 12px monospace"; pctx.fillText("UP", 60, 290); ptex.needsUpdate = true; };
  drawPat(1);
  const pat = new THREE.Sprite(new THREE.SpriteMaterial({ map: ptex, depthTest: false, transparent: true })); pat.scale.set(0.045, 0.14, 1); pat.position.copy(Pl).add(v3(0.16, 0.04, 0.09)); lever.parent || K.context;
  const leverG = new THREE.Group(); leverG.add(lever, pat);
  // primary drive and the wet multi-plate slipper clutch
  const yp = 0.135, dP = Math.hypot(Pin.x - O.x, Pin.z - O.z), rc = dP / (1 + prim), rb = dP - rc;
  const crankG = mesh(gearGeo(rc, Math.round(rc / 0.0028), 0.014), steel.clone()); crankG.position.copy(O).setY(yp);
  const basket = new THREE.Group(); basket.position.copy(Pin).setY(yp);
  basket.add(mesh(gearGeo(rb, Math.round(rb / 0.0028), 0.014), steel.clone()));
  basket.add(mesh(cylY(rb * 0.86, 0.055, 32, true), glass(0xc9d6ee, 0.25)).translateY(0.024));
  const pack = new THREE.Group(), fric = []; for (let i = 0; i < 8; i++) { const fp = i % 2 === 0, p = mesh(cylY(rb * (fp ? 0.8 : 0.74), 0.0025, 28), mat(fp ? 0x7c4a2d : 0x9aa3ae, { emissive: C.orange, emissiveIntensity: 0 })); p.position.y = 0.012 + i * 0.0048; p.userData.y0 = p.position.y; pack.add(p); if (fp) fric.push(p); }
  const hub = new THREE.Group(); hub.position.copy(Pin).setY(yp); hub.add(mesh(cylY(rb * 0.42, 0.05, 20), mat(0x6b7280, { metalness: 0.5 })).translateY(0.025));
  const cams = new THREE.Group(); for (let k = 0; k < 3; k++) { const c = box(0.016, 0.012, 0.01, mat(C.yellow, { metalness: 0.5, emissive: C.yellow, emissiveIntensity: 0.2 })), an = (k / 3) * Math.PI * 2; c.position.set(Math.cos(an) * rb * 0.5, 0.058, Math.sin(an) * rb * 0.5); c.rotation.y = -an; c.rotation.x = 0.4; cams.add(c); } hub.add(cams);
  const press = new THREE.Group(); press.add(mesh(cylY(rb * 0.82, 0.005, 32), mat(0xd1d5db, { metalness: 0.6 })));
  for (let k = 0; k < 6; k++) { const an = (k / 6) * Math.PI * 2, sp = mesh(cylY(0.005, 0.016, 8), mat(C.yellow)); sp.position.set(Math.cos(an) * rb * 0.3, 0.01, Math.sin(an) * rb * 0.3); press.add(sp); }
  press.position.copy(Pin).setY(yp + 0.052);
  basket.add(pack); const clutch = new THREE.Group(); clutch.add(basket, hub, press);
  const oil = box(0.34, 0.32, 0.045, glass(0xd97706, 0.18)); oil.position.set(O.x - 0.1, 0.02, O.z - 0.1);
  K.add("primary", "Primary drive", `Crank gear to clutch basket, ${fmt(prim, 3)}:1${R6 && Math.abs(prim - 2.073) < 0.005 ? " (85/41)" : ""}.`, crankG, () => crankG.position.clone().add(v3(0, 0.01, rc)), C.steel);
  K.add("clutch", "Slipper clutch (wet, multi-plate)", "Friction (brown) and steel plates clamped by the springs and pressure plate, running in the engine oil. On a hard downshift the rear wheel drives the engine: the yellow ramp cams push the pressure plate back and the plates slip, so the rear wheel doesn't hop (back-torque limiting).", clutch, () => Pin.clone().setY(yp + 0.06).add(v3(0, 0, rb)), C.yellow);
  K.add("oil", "Oil bath", "Wet clutch and gearbox: both run in the engine's oil, which cools and lubricates the plates and gears.", oil, () => oil.position.clone().add(v3(-0.12, 0.1, 0.02)), C.orange);
  K.add("inshaft", "Input (main) shaft", "Driven by the clutch hub. The upper shaft of the stacked, triangular layout: crank, then main shaft above and behind it, drive shaft behind that.", inAll, () => Pin.clone().add(v3(0, y0, 0.05)), C.steel);
  K.add("outshaft", "Output (drive) shaft", "Every pair of gears is always in mesh; a gear free on its shaft turns at its own speed until a dog locks it. The pair carrying the drive glows.", outAll, () => Pout.clone().add(v3(0, y1, -0.07)), C.steel);
  K.add("dogs", "Sliding dogs", `Three of them: ${sliders.map((s) => `${s.a}|${s.b ?? "–"} on the ${s.shaft === "in" ? "input" : "output"} shaft`).join(", ")}. A dog slides into the gear beside it to lock it to the shaft.`, dogs, () => sliders[0].g.getWorldPosition(v3()).add(v3(0, 0, 0.04)), C.orange);
  K.add("drum", "Shift drum and forks", "Each click of the lever turns the drum one step; its grooves move the three forks, and the forks slide the dogs.", drumG, () => Pd.clone().setY(y0), C.yellow);
  K.add("lever", "Shift lever · 1 down, 5 up", `Press down for first; neutral and second to sixth are up (1-N-2-3-4-5-6). It is sequential: one gear per click, no skipping. On this car the shaft is turned by the ${String(K.cur("pt:gearbox.shifter", "foot lever"))} shifter.`, leverG, () => Pl.clone().add(v3(0.13, 0.02, 0.02)), C.white);
  // sprockets, chain, the differential and halfshafts
  const ys = -0.14, rf = sprocketR(Nf), rr = sprocketR(Nr), Rax = car.cs.rear.R, Pdf = v3(car.cs.rear.x, ys, Rax);
  const sf = mesh(gearGeo(rf, Nf, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sf.position.copy(Pout).setY(ys);
  const sr = mesh(gearGeo(rr, Nr, 0.008, true), mat(0x9ca3af, { metalness: 0.7 })); sr.position.copy(Pdf);
  const ch = chain(K, Pout, rf, Pdf, rr, ys, mat(0x52525b, { metalness: 0.7 }));
  K.add("sprocket_f", `Front sprocket (${Nf}T)`, "On the gearbox output shaft.", sf, () => sf.position.clone().add(v3(0, 0, rf)), C.steel);
  K.add("chain", "Chain final drive", `${Nr}/${Nf} = ${fmt(final, 2)}:1. No reverse gear and no overdrive.`, ch, () => Pout.clone().lerp(Pdf, 0.5).setY(ys).add(v3(0, 0, (rf + rr) / 2)), C.gray);
  K.add("sprocket_r", `Rear sprocket (${Nr}T)`, "Bolted to the differential.", sr, () => Pdf.clone().add(v3(0, 0, rr)), C.steel);
  const half = new THREE.Group(); for (const s of [1, -1]) half.add(rod(v3(Pdf.x, s * 0.08, Rax), v3(Pdf.x, s * (car.cs.rear.w.half_track - 0.07), Rax), 0.011, mat(0x9aa3ae, { metalness: 0.6 })));
  half.add(mesh(cylY(0.06, 0.12, 24), glass(0xc9d6ee, 0.3)).translateX(Pdf.x).translateZ(Rax));
  K.add("halfshafts", "Differential and halfshafts", "Take the drive to the rear wheels.", half, () => v3(Pdf.x, 0.3, Rax + 0.02), C.steel);
  const free = ratios.map(() => 0), fkM = forks.children;
  let ac = 0, ai = 0, ao = 0, aw = 0, off = 0, slipT = 0, drumA = 0, kick = 0, shown = 1, slipA = 0;
  return {
    timeline: lap, view: [0.4, -1.2, 0.55], zoom: 0.9,
    focus: [inAll, outAll, clutch, drum],
    update(tau, dt, rdt) {
      const at = (t, k, d) => (lap ? lap.at(Math.max(0, t), k) : d);
      const rpm = at(tau, "rpm", 9000), g = clamp(Math.round(at(tau, "gear", 1)), 1, n), shifting = at(tau, "shifting", 0) > 0.5, v = at(tau, "v", 10), ax = at(tau, "ax", 0);
      if (Math.round(at(tau - 0.3, "gear", g)) > g && ax < -3) slipT = 0.6;                 // a downshift under braking: the slipper lets go
      slipT = Math.max(0, slipT - dt); const slip = slipT > 0 ? Math.sin((slipT / 0.6) * Math.PI) : 0;
      const wc = (rpm * 2 * Math.PI) / 60 * SLOW, wi = wc / prim, ra = ratios[g - 1], wo = wi / ra;
      ac += wc * dt; ai += wi * dt; ao += wo * dt; slipA += slip * wi * 0.8 * dt;
      crankG.rotation.y = ac; basket.rotation.y = -ai; hub.rotation.y = -ai + slipA; press.rotation.y = -ai + slipA;
      inG.rotation.y = -ai; outG.rotation.y = ao; dogIn.rotation.y = -ai; dogOut.rotation.y = ao;
      ratios.forEach((r_, i) => { const s = slot[i + 1]; if (s.shaft === "out") { free[i] += (wi / r_) * dt; go[i].rotation.y = free[i]; } else { free[i] -= wo * r_ * dt; gi[i].rotation.y = free[i]; }
        const on = i === g - 1 && !shifting; gi[i].material.emissiveIntensity = go[i].material.emissiveIntensity = on ? 0.55 : 0; });
      // the dogs and forks follow the drum
      const k8 = Math.min(1, rdt * 10);
      sliders.forEach((sl, j) => { const tgt = shifting ? 0 : sl.a === g ? -D_ : sl.b === g ? D_ : 0; sl.cur += (tgt - sl.cur) * k8; sl.g.position.y = sl.y + sl.cur;
        sl.g.children[0].material.emissiveIntensity = Math.abs(sl.cur) > D_ * 0.7 ? 0.8 : 0.15;
        const P = (sl.shaft === "in" ? Pin : Pout).clone().setY(sl.y + sl.cur), dir = v3(Pd.x - P.x, 0, Pd.z - P.z).normalize();
        place(fkM[j], P.clone().addScaledVector(dir, sl.r + 0.004), v3(Pd.x, sl.y + sl.cur, Pd.z).addScaledVector(dir, -0.019)); });
      const idx = g === 1 ? 0 : g, step = (2 * Math.PI) / (n + 2); drumA += (idx * step - drumA) * k8; drum.rotation.y = drumA;
      if (g !== shown) { kick = g > shown ? 1 : -1; shown = g; drawPat(g); }
      kick *= Math.max(0, 1 - rdt * 4); lever.rotation.y = -kick * 0.35;
      fric.forEach((p) => { p.material.emissiveIntensity = slip * 1.2; }); pack.children.forEach((p, i) => { p.position.y = p.userData.y0 + slip * i * 0.0008; }); press.position.y = yp + 0.052 + slip * 0.006;
      cams.children.forEach((c) => { c.material.emissiveIntensity = 0.2 + slip * 1.2; });
      sf.rotation.y = ao; sr.rotation.y = ao / final; off += wo * rf * dt; ch.userData.upd(-off);
      aw += (wo / final) * dt; car.spin(-aw);
      const patTxt = PAT.slice().reverse().map((t) => (t === String(g) ? `<b>${t}</b>` : t)).join(" ");
      const [No, Ni] = teeth[g - 1];
      return hudLine(shifting ? "Shifting…" : `Gear ${g} of ${n}`, `pattern ${patTxt}`, `ratio ${fmt(ra, 3)} (${No}/${Ni})`, `overall ${fmt(prim * ra * final, 2)}:1`, `${fmt(rpm)} rpm`, `${fmt(v * 3.6)} km/h`,
        slip > 0.05 ? "slipper clutch slipping" : "", "shown at 1/160 speed");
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

/* The e-drive with hub motors (ev:drivetrain.layout = rear_hub / awd_hub): a motor and a planetary reduction inside each
   driven wheel, an inverter for each motor, HV from the accumulator to the inverters, phase cables out to the wheels.
   No chain, sprockets or differential. */
function edriveHub(K, car, lap, layout) {
  const cs = car.cs, G = K.cur("ev:hub.ratio", 13), axles = layout === "awd_hub" ? ["front", "rear"] : ["rear"];
  const pk = K.cur("ev:hub.motor.peak_torque", 21), pp = K.cur("ev:hub.motor.peak_power", 35000), Imax = K.cur("ev:hub.inverter.max_phase_current", 105);
  const accX = -0.84, acc = box(0.38, 0.52, 0.34, glass(C.teal, 0.12)); acc.position.set(accX, 0, 0.27); K.context.add(acc);
  const motors = new THREE.Group(), gears = new THREE.Group(), invs = new THREE.Group(), hv = new THREE.Group(), ph = new THREE.Group(), cool = new THREE.Group();
  const rotors = [], rings = [], coils = [], hvCurves = [], phCurves = [], Pm = [];
  const sd = LAYOUT.radiatorSide;
  for (const a of axles) {
    const ax = cs[a], R = ax.R, ht = ax.w.half_track, fr = a === "front";
    for (const s of [1, -1]) {
      const P = v3(ax.x, s * (ht - 0.135), R); Pm.push(P);
      const m = new THREE.Group(); m.position.copy(P);
      m.add(mesh(cylY(0.05, 0.1, 32, true), glass(0xc9d6ee, 0.28)));                                   // the can
      const rot = new THREE.Group(); rot.add(mesh(cylY(0.03, 0.085, 24), mat(0x4b5563, { metalness: 0.6 })));
      for (let i = 0; i < 8; i++) { const an = i / 8 * Math.PI * 2, mg = box(0.012, 0.08, 0.006, mat(i % 2 ? C.orange : C.teal, { emissive: i % 2 ? C.orange : C.teal, emissiveIntensity: 0.25 })); mg.position.set(Math.cos(an) * 0.031, 0, Math.sin(an) * 0.031); mg.rotation.y = -an; rot.add(mg); }
      m.add(rot); rotors.push(rot);
      for (let i = 0; i < 12; i++) { const an = i / 12 * Math.PI * 2, c = box(0.012, 0.085, 0.008, mat(0xb45309, { emissive: C.orange, emissiveIntensity: 0 })); c.position.set(Math.cos(an) * 0.043, 0, Math.sin(an) * 0.043); c.rotation.y = -an; m.add(c); coils.push(c); }
      motors.add(m);
      // the planetary in the hub: a fixed ring gear and a carrier that turns with the wheel
      const Pg = v3(ax.x, s * (ht - 0.06), R), ring = mesh(cylY(0.062, 0.035, 36, true), mat(0x9ca3af, { metalness: 0.7, side: THREE.DoubleSide })); ring.position.copy(Pg); gears.add(ring);
      const carr = new THREE.Group(); carr.position.copy(Pg);
      for (let i = 0; i < 3; i++) { const an = i / 3 * Math.PI * 2, pl = mesh(gearGeo(0.02, 12, 0.026), mat(0xc4ccd6, { metalness: 0.7 })); pl.position.set(Math.cos(an) * 0.036, 0, Math.sin(an) * 0.036); carr.add(pl); }
      carr.add(mesh(gearGeo(0.014, 10, 0.03), mat(C.orange, { metalness: 0.5 })));
      gears.add(carr); rings.push(carr);
      // its inverter, on the car's centerline side of the wheel
      const Pi = v3(fr ? ax.x - 0.32 : ax.x + 0.34, s * 0.13, fr ? 0.3 : 0.42), iv = box(0.16, 0.12, 0.06, mat(0x1f2937, { metalness: 0.4 })); iv.position.copy(Pi); invs.add(iv);
      const ch = curveOf([v3(accX + (fr ? 0.19 : -0.19), s * 0.07, 0.4), v3(0.5 * (accX + Pi.x), s * 0.1, 0.46), Pi.clone().add(v3(fr ? -0.08 : 0.08, 0, 0.01))]);
      hvCurves.push(ch); hv.add(mesh(new THREE.TubeGeometry(ch, 32, 0.007, 8), mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.25 })));
      const cp = curveOf([Pi.clone().add(v3(0, s * 0.06, 0)), v3(0.5 * (Pi.x + P.x), s * (ht * 0.55), R + 0.1), P.clone().add(v3(0, -s * 0.05, 0.04))]);
      phCurves.push(cp); ph.add(mesh(new THREE.TubeGeometry(cp, 24, 0.006, 8), mat(C.orange)));
      cool.add(pipe([P.clone().add(v3(0.03, -s * 0.05, -0.03)), v3(ax.x + (fr ? -0.25 : 0.3), s * 0.3, 0.2), v3(-0.82, s * 0.42, 0.28)], 0.005, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.2 }), 32));
    }
  }
  const pulses = [...hvCurves, ...phCurves].map((c) => { const f = flow(c, 8, 0.006, mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 1 })); K.context.add(f); return f; });
  const n = Pm.length, top = (P) => P.clone().add(v3(0, 0, 0.08));
  K.add("motor", `Hub motors (${n})`, `One in each ${n === 4 ? "" : "rear "}wheel: ${fmt(pk)} N·m and ${fmt(pp / 1000)} kW peak each. The rotor's magnets turn ${fmt(G, 1)} times for each turn of the wheel; the stator coils glow with the phase current.`, motors, () => top(Pm[n - 2]), C.orange);
  K.add("planetary", `Planetary reduction (${fmt(G, 1)}:1)`, "Inside the hub: the motor turns the sun gear, the ring gear is fixed to the upright and the planet carrier turns the wheel. It replaces the chain and the differential.", gears, () => v3(Pm[n - 1].x, Pm[n - 1].y - 0.075, cs.rear.R + 0.09), C.steel);
  K.add("inverter", `Inverters (${n})`, `One for each motor, up to ${fmt(Imax)} A phase current, so every wheel's torque is set on its own: that is what allows torque vectoring.`, invs, () => invs.children[n - 2].position.clone().add(v3(0, 0, 0.05)), C.gray);
  K.add("hv", "HV DC cables", "From the accumulator to every inverter. The dots run backwards when the motors regenerate.", hv, () => hvCurves[n - 2].getPointAt(0.5), C.orange);
  K.add("phases", "Phase cables", "Three-phase AC out to each wheel; they flex with the suspension and the steering.", ph, () => phCurves[n - 1].getPointAt(0.5), C.orange);
  K.add("cooling", "Motor coolant", "Water-glycol out to each motor and back (the routing to the radiator is a sketch).", cool, () => v3(cs.rear.x + 0.3, 0.3, 0.2), C.teal);
  let am = 0, pf = 0;
  return {
    timeline: lap, view: layout === "awd_hub" ? [0.35, -1, 0.8] : [0.6, -1, 0.6], zoom: layout === "awd_hub" ? 1.2 : 1.0, focus: [motors, invs],
    update(tau, dt) {
      const at = (k, d) => { const x = lap ? lap.at(tau, k) : d; return x == null || isNaN(x) ? d : x; };
      // a lap driven with these hub motors has their channels; any other lap (the car's own, with one motor) only gives the speed
      const own = !lap || !!lap.ch.front_drive_share, vv = at("v", 12);
      const rpm = own ? at("motor_rpm", 9000) : vv / cs.rear.R * G * 30 / Math.PI, T = own ? at("motor_torque", 12) : 0, Ip = own ? at("I_phase", 50) : 0, P = own ? at("P_dc_kW", 20) : 0, Tm = at("motor_temp_C", 40), fs = at("front_drive_share", null);
      if (!own) { const w0 = rpm * 2 * Math.PI / 60 * SLOW; am += w0 * dt; rotors.forEach((r) => { r.rotation.y = -am; }); rings.forEach((r) => { r.rotation.y = -am / G; }); car.spin(-am / G);
        return hudLine("Speed only", `${n} motors`, `${fmt(rpm)} rpm at ${fmt(vv * 3.6)} km/h`, "this lap was driven with one motor: put the layout into the car and run the simulation to replay the motors' torque"); }
      const w = rpm * 2 * Math.PI / 60 * SLOW; am += w * dt;
      rotors.forEach((r) => { r.rotation.y = -am; }); rings.forEach((r) => { r.rotation.y = -am / G; }); car.spin(-am / G);
      const ci = clamp(Math.abs(Ip) / Imax, 0, 1); coils.forEach((c) => { c.material.emissiveIntensity = ci * 1.3; });
      pf += Math.sign(P || 0) * clamp(Math.abs(P) / 80, 0.05, 1) * dt * 0.6; pulses.forEach((f) => f.userData.upd(pf));
      return hudLine(P < -0.5 ? "Regenerating" : T > 0.2 ? "Driving" : "Coasting", `${n} motors`, `${fmt(rpm)} rpm`, `${fmt(T, 1)} N·m at the hardest-working motor`, n === 4 && fs != null && T > 0.2 ? `${fmt(100 * fs)} % front` : "", `${fmt(P, 1)} kW from the pack`, `motor ${fmt(Tm)} °C`);
    },
  };
}

MODELS.edrivestudio = (K) => {
  const car = carAround(K), lap = lapOf(K), Rax = car.cs.rear.R, X = car.cs.rear.x;
  const layout = String(K.cur("ev:drivetrain.layout", "single"));
  if (layout === "rear_hub" || layout === "awd_hub") return edriveHub(K, car, lap, layout);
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
  const sd = LAYOUT.radiatorSide, cool = pipe([Pm.clone().add(v3(0.08, sd * 0.05, 0.06)), v3(X + 0.45, sd * 0.25, 0.3), v3(-0.82, sd * 0.42, 0.28)], 0.007, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.2 }), 32);
  const pk = K.cur("ev:motor.peak_torque", 230), pp = K.cur("ev:motor.peak_power", 100000);
  K.add("motor", "Motor", `Axial-flux, ${fmt(pk)} N·m peak, ${fmt(pp / 1000)} kW peak. The rotor's magnets turn; the stator coils glow with the phase current.`, motor, () => Pm.clone().add(v3(0, 0.05, 0.12)), C.orange);
  K.add("inverter", "Inverter", `Turns the pack's DC into the motor's three phases, up to ${fmt(K.cur("ev:inverter.max_phase_current", 400))} A.`, inv, () => inv.position.clone().add(v3(0, 0, 0.05)), C.gray);
  K.add("hv", "HV DC cables", "From the accumulator to the inverter. The dots run backwards when the motor regenerates.", hv, () => hvCurves[0].getPointAt(0.5), C.orange);
  K.add("phases", "Phase cables", "Three-phase AC to the motor.", ph, () => phCurves[1].getPointAt(0.5), C.orange);
  K.add("sprocket_f", `Motor sprocket (${Nf}T)`, `Reduction ${Nr}/${Nf} = ${fmt(Nr / Nf, 2)}:1.`, sf, () => sf.position.clone().add(v3(0, 0, rf)), C.steel);
  K.add("chain", "Chain", "Motor to differential.", ch, () => Pm.clone().lerp(Pd, 0.5).setY(ys).add(v3(0, 0, rr)), C.gray);
  K.add("sprocket_r", `Rear sprocket (${Nr}T)`, "On the differential.", sr, () => Pd.clone().add(v3(0, 0, rr)), C.steel);
  K.add("cooling", "Motor coolant", "Water-glycol from the side-pod radiator.", cool, () => v3(X + 0.45, sd * 0.25, 0.3), C.teal);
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
  const car = carAround(K, { body: false }), E = engineParts(K, { detail: false, label: false }), en = endurOf(K), O = E.O;
  const sd = LAYOUT.radiatorSide, R0 = v3(-0.78, sd * 0.44, 0.3);
  const rad = new THREE.Group(); rad.position.copy(R0); rad.rotation.z = -sd * 12 * D2R;
  const coreGeo = new THREE.BoxGeometry(0.04, 0.24, 0.26, 1, 1, 8), cols = [];
  for (let i = 0; i < coreGeo.attributes.position.count; i++) { const z = coreGeo.attributes.position.getZ(i); const c = HEAT((z + 0.13) / 0.26 * 0.8 + 0.1); cols.push(c.r, c.g, c.b); }
  coreGeo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  const core = mesh(coreGeo, mat(0xffffff, { vertexColors: true, roughness: 0.8 })); rad.add(core);
  for (let i = 0; i < 24; i++) { const f = box(0.042, 0.001, 0.26, mat(0x94a3b8, { metalness: 0.6 })); f.position.y = -0.115 + i * 0.01; rad.add(f); }
  const fan = new THREE.Group(); fan.position.set(-0.04, 0, 0); fan.add(mesh(cylX(0.02, 0.03, 16), mat(0x1f2937)));
  for (let i = 0; i < 7; i++) { const b = box(0.004, 0.1, 0.03, mat(0x334155)); b.position.y = 0.055; const pv = new THREE.Group(); pv.rotation.x = i / 7 * Math.PI * 2; b.rotation.y = 0.5; pv.add(b); fan.add(pv); }
  fan.add(mesh(cylX(0.115, 0.03, 32, true), glass(0x94a3b8, 0.3))); rad.add(fan); rad.updateMatrixWorld(true);
  const rw = (x, y, z) => rad.localToWorld(v3(x, y, z));
  const hot = curveOf([E.W(0.05, 0.02, E.deck + 0.05), v3(O.x + 0.15, sd * 0.2, 0.42), rw(0.03, -0.05, 0.12)]);
  const cold = curveOf([rw(0.03, 0.06, -0.12), v3(O.x + 0.18, sd * 0.3, 0.12), E.W(0.07, sd * (E.len / 2 - 0.02), 0.03)]);
  const hoses = new THREE.Group(); hoses.add(mesh(new THREE.TubeGeometry(hot, 40, 0.012, 10), glass(0xf97316, 0.35)), mesh(new THREE.TubeGeometry(cold, 40, 0.012, 10), glass(C.teal, 0.35)));
  const fh = flow(hot, 26, 0.007, mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.8 })), fc = flow(cold, 26, 0.007, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.8 }));
  hoses.add(fh, fc);
  const pump = mesh(cylY(0.03, 0.03, 20), mat(0x6b7280, { metalness: 0.5 })); pump.position.copy(E.W(0.07, sd * (E.len / 2 + 0.005), 0.03));
  const vol = K.cur("pt:fuel.tank_volume", 0.0052), TK = tankShape(vol), tank = TK.g;
  TK.fuel.material.clippingPlanes = [new THREE.Plane(v3(0, 0, -1), 10)];
  const rail = E.railAt(E.ys[0] + 0.03), fline = curveOf([TK.sump, TK.sump.clone().add(v3(-0.08, -0.06, -0.06)), rail.clone().add(v3(0.02, 0.04, 0.1)), rail]);
  const fl = new THREE.Group(); fl.add(mesh(new THREE.TubeGeometry(fline, 32, 0.004, 8), mat(0x9ca3af)), flow(fline, 14, 0.004, mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 1 })));
  K.add("radiator", "Radiator", `${K.cur("pt:cooling.radiator", "Radiator")}: the core goes from hot (top) to cool (bottom).`, rad, () => rw(0.03, 0, 0.14), C.orange);
  K.add("fan", "Fan", "Pulls air through the core when the car is slow; its speed follows the endurance's fan duty.", fan, () => rw(-0.06, 0.1, 0), C.gray);
  K.add("hoses", "Coolant hoses", "Hot coolant from the head to the radiator top, cooled coolant back to the pump. The dots flow with engine speed.", hoses, () => hot.getPointAt(0.5), C.orange);
  K.add("pump", "Water pump", "Driven by the engine.", pump, () => pump.position.clone(), C.gray);
  bodyLabels(K, 0.14, { nose: false });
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
  K.add("cells", `Cells (${S_}s${P_}p)`, `${n} cells, colored by temperature over the endurance (blue cool → orange hot).`, cells, () => lay[Math.min(bottom, Nseg - 1)].clone().add(v3(segL / 3, 0, 0.03)), C.orange);
  K.add("soc", "State of charge", "The bar on each segment shows the charge left.", gauges, () => bars[bars.length - 1].position.clone(), C.teal);
  K.add("bms", "BMS boards", "Measure each cell's voltage and temperature.", bms, () => lay[1 % Nseg].clone().add(v3(0, 0.02, ch / 2 + 0.02)), C.green);
  K.add("airs", "Contactors (AIRs)", "Open the pack at both poles whenever the car is not ready to drive.", airs, () => airs.children[0].position.clone(), C.gray);
  K.add("fuse", "HV fuse", "Protects the pack against a short.", fuse, () => v3(X0 + cw / 2 - 0.04, -0.18, Z0 + chh - 0.06), C.yellow);
  K.add("fans", "Cooling fans", "Air through the segments.", fans, () => fans.children[0].position.clone(), C.gray);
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

/* Tires: each tire's contact patch as a semi-translucent outline on the road, for the inside and outside tires through
   straights and corners. Per tire, over the simulated lap (computed once when the studio opens):
     load       the lap's Fz (inner/outer, front/rear)
     forces     lateral: the axle's share of m·ay, split by load; longitudinal: drive on the rears (the lap's per-wheel
                drive force when it has one), braking split by the brake bias
     grip       μ from the tire inputs (peak μ, load sensitivity, camber window, temperature window), scaled so the
                lap's limit corners use all of it (the lap itself runs the full MF 6.1 tire)
     slip       brush model with the inputs' cornering and slip stiffness: slip angle and slip ratio for the force,
                and how much of the patch is sliding (adhesion at the front of the patch, sliding at the back)
     size       patch length from the vertical deflection Fz / kt (tire stiffness table), width from the tread
     heat       tread surface and carcass temperatures from the tire-dynamics inputs: sliding and rolling heat in,
                air (speed dependent), road and carcass out
   Drawn: the outline (color = tread temperature, thicker = more of the grip in use), its leading part teal (gripping)
   and trailing part orange (sliding), the tread pushed sideways by the slip angle (shown ×4), shorter on the unloaded
   shoulder with camber, and a readout beside each tire. */
MODELS.tirestudio = (K) => {
  const car = carAround(K, { solidWheels: true }), lap = lapOf(K), cs = car.cs;
  const m = K.cur("vehicle:mass.mass_no_driver", 211) + K.cur("vehicle:mass.driver_mass", 68), ff = K.cur("vehicle:mass.front_weight_fraction", 0.5), L = -cs.rear.x;
  const ti = (k, d) => K.cur("vehicle:tires." + k, d), td = (k, d) => K.cur("vehicle:tire_dynamics." + k, d);
  const T_ = { mu0: ti("mu0", 1.65), muFz: ti("mu_fz", -0.00047), fz0: ti("fz0", 1000), gOpt: ti("gamma_opt_deg", -0.5), kG: ti("k_gamma", 0.00625), Ca: ti("cornering_stiffness_per_load", 25),
    Ck: td("slip_stiffness_per_load", 30), R0: ti("tire_radius", 0.2032), wid: ti("width", 0.1905), plf: td("patch_length_factor", 0.9), pwf: td("patch_width_fraction", 0.98),
    opt: td("optimum_temp_C", 60), win: td("temp_window_C", 30), gLoss: td("grip_temp_loss", 0.15), gMin: td("grip_temp_min", 0.7),
    Cs: td("heat_cap_surface", 600), Cc: td("heat_cap_carcass", 9000), gsc: td("g_surface_carcass", 25), h0: td("h_air_0", 10), hv: td("h_air_v", 6), Aair: td("area_air", 0.3),
    hRoad: td("h_road", 3000), gca: td("g_carcass_air", 8), fHeat: td("heat_to_tire_fraction", 0.5), hyst: td("hysteresis_coef", 0.01),
    Tamb: td("ambient_temp_C", 25), Ttrack: td("track_temp_C", 35), T0: td("start_temp_C", 25), bias: K.cur("vehicle:brakes.front_bias", 0.6) };
  const ktOf = (a, Fz) => { const P = ti("kt_pressures", null), Ls = ti("kt_loads", null), Rt = ti("kt_rates", null), p = ti(`pressure_${a}`, 69000);
    if (!P || !Ls || !Rt) return 120000; const ip = P.reduce((b, x, i) => (Math.abs(x - p) < Math.abs(P[b] - p) ? i : b), 0), row = Rt[ip];
    if (Fz <= Ls[0]) return row[0]; for (let i = 1; i < Ls.length; i++) if (Fz <= Ls[i]) return lerp(row[i - 1], row[i], (Fz - Ls[i - 1]) / (Ls[i] - Ls[i - 1])); return row[row.length - 1]; };
  const KEYS = [["fl", "front", 1], ["fr", "front", -1], ["rl", "rear", 1], ["rr", "rear", -1]];
  const DT = 0.02, at = (t, k, d) => (lap ? lap.at(t, k, d) : d);
  const steerAt = (t) => { const v = at(t, "v", 10), ay = at(t, "ay", 0); return v > 2 ? clamp(Math.atan((L * ay) / (v * v)) + (at(t, "understeer_grad_deg_g", 0) * ay / G0) * D2R, -0.4, 0.4) : 0; };
  const gripF = (Ts) => Math.max(T_.gMin, 1 - T_.gLoss * ((Ts - T_.opt) / T_.win) ** 2);
  const muRaw = (Fz, cam, Ts) => (T_.mu0 + T_.muFz * (Fz - T_.fz0)) * Math.max(0.5, 1 - T_.kG * (cam - T_.gOpt) ** 2) * gripF(Ts);
  /* the forces each tire carries at time t (no temperature in them) */
  function loads(t) {
    const v = at(t, "v", 10), ay = at(t, "ay", 0), ax = at(t, "ax", 0), out = sideOut(ay), o = {};
    const Fz = {}, cam = {}; for (const [k, a, s] of KEYS) { const io = s === out ? "o" : "i"; Fz[k] = Math.max(20, at(t, `Fz_${a[0]}${io}`, m * G0 * (a === "front" ? ff : 1 - ff) / 2)); cam[k] = at(t, `camber_${a[0]}${io}`, -1); }
    const Fx_tot = m * ax + at(t, "drag_N", 0), hasDrive = lap && lap.ch.F_rear_inner;
    for (const [k, a, s] of KEYS) {
      const isOut = s === out, mate = KEYS.find((q) => q[1] === a && q[2] === -s)[0], share = Fz[k] / (Fz[k] + Fz[mate]);
      const Fy = m * ay * (a === "front" ? ff : 1 - ff) * share;
      let Fx = 0;
      if (Fx_tot >= 0) Fx = a === "rear" ? (hasDrive ? at(t, isOut ? "F_rear_outer" : "F_rear_inner", 0) : Fx_tot / 2) : 0;
      else Fx = Fx_tot * (a === "front" ? T_.bias : 1 - T_.bias) * share;
      o[k] = { Fz: Fz[k], cam: cam[k], Fy, Fx, out: isOut, kap: a === "rear" && lap && lap.ch.slip_inner ? at(t, isOut ? "slip_outer" : "slip_inner", 0) : null };
    }
    return { v, ay, ax, o };
  }
  // the grip scale: the lap's hardest 1 % of moments use all of it
  const n = lap ? Math.max(2, Math.ceil(lap.T / DT)) : 2, demand = [];
  for (let i = 0; i < n; i++) { const S = loads(i * DT); for (const [k] of KEYS) { const q = S.o[k]; demand.push(Math.hypot(q.Fx, q.Fy) / (muRaw(q.Fz, q.cam, T_.opt) * q.Fz)); } }
  demand.sort((a, b) => a - b); const muScale = Math.max(0.3, (demand[Math.floor(demand.length * 0.99)] || 1) / 0.98);
  /* the lap, sample by sample: forces → grip → slip → patch → heat. warm: start from the end of a first lap. */
  function run(warm) {
    const D = {}; for (const [k] of KEYS) D[k] = { Ts: T_.T0, Tc: T_.T0, s: [] };
    for (let pass = 0; pass < (warm ? 2 : 1); pass++) for (let i = 0; i < n; i++) {
      const t = i * DT, S = loads(t);
      for (const [k, a] of KEYS) { const q = S.o[k], d = D[k], mu = muRaw(q.Fz, q.cam, d.Ts) * muScale, Fmax = mu * q.Fz;
        const u = Math.min(0.995, Math.hypot(q.Fx, q.Fy) / Fmax), uy = Math.min(0.995, Math.abs(q.Fy) / Fmax), ux = Math.min(0.995, Math.abs(q.Fx) / Fmax);
        const alpha = Math.sign(q.Fy) * (1 - Math.cbrt(1 - uy)) * 3 * mu / T_.Ca;                       // tan of the slip angle
        const kap = q.kap ?? Math.sign(q.Fx) * (1 - Math.cbrt(1 - ux)) * 3 * mu / T_.Ck;
        const slide = 1 - Math.cbrt(1 - u), dz = q.Fz / ktOf(a, q.Fz), len = T_.plf * 2 * Math.sqrt(2 * T_.R0 * dz), w = T_.pwf * T_.wid;
        // heat: the slip power into the tread, rolling loss into the carcass; air, road and carcass take it away
        const qs = T_.fHeat * (Math.abs(q.Fy * S.v * alpha) + Math.abs(q.Fx * S.v * kap)), qc = T_.hyst * q.Fz * S.v, hA = (T_.h0 + T_.hv * Math.pow(Math.max(0, S.v), 0.8)) * T_.Aair;
        for (let j = 0; j < 4; j++) { const h = DT / 4;
          const dTs = (qs - hA * (d.Ts - T_.Tamb) - T_.hRoad * len * w * (d.Ts - T_.Ttrack) - T_.gsc * (d.Ts - d.Tc)) / T_.Cs, dTc = (qc + T_.gsc * (d.Ts - d.Tc) - T_.gca * (d.Tc - T_.Tamb)) / T_.Cc;
          d.Ts += dTs * h; d.Tc += dTc * h; }
        if (pass === (warm ? 1 : 0)) d.s.push({ dz, Fz: q.Fz, Fy: q.Fy, Fx: q.Fx, cam: q.cam, out: q.out, mu, u, alpha, kap, slide, len, w, Ts: d.Ts, Tc: d.Tc });
      }
    }
    return D;
  }
  let warm = false, D = run(warm);
  const sample = (k, tau) => { const s = D[k].s, x = (((tau % (n * DT)) + n * DT) % (n * DT)) / DT, i = Math.min(s.length - 1, Math.floor(x)), j = Math.min(s.length - 1, i + 1), f = x - Math.floor(x), A = s[i], B = s[j], o = {};
    for (const key of Object.keys(A)) o[key] = typeof A[key] === "number" ? A[key] + (B[key] - A[key]) * f : A[key]; return o; };

  // ------------------------------------------------------------------ the drawing: each tire deforms on the road, its patch outlined where the tread meets it
  const TEMP = ramp([0x3b82f6, 0x2dd4bf, 0xfacc15, 0xef4444]);           // cold, in the window, warm, hot
  const tempF = (Ts) => clamp(((Ts - T_.opt) / T_.win + 1) / 3, 0, 1);
  const NP = 64, EXG = 4, kx = td("carcass_kx", 175000), ky = td("carcass_ky", 70000);
  /* A tire that deforms, in the wheel's frame (x forward, y the axle, z up; it leans and steers with the wheel).
     The beads stay clamped on the rim. Where the tread meets the road it is pressed flat; the sidewalls take that
     deflection, shortening between bead and tread and bowing outward (an inextensible wall of height H shortened by D
     bows out by about √(3·D·(H−D)/8)), the wall on the side the tread is pushed towards bowing more. Cornering and
     drive or braking force push the tread over the rim (carcass stiffness), most at the road and fading round the
     tire, and in the patch the tread is pushed sideways by the slip angle. */
  function softTire(Rt, wt, Rr, rw) {
    const k = Math.min(0.03, wt * 0.18), H = Rt - Rr, ht = wt / 2 - k, prof = [], bw = rw / 2;
    const wallY = (t) => lerp(bw + 0.004, wt / 2, t) + 0.006 * Math.sin(Math.PI * t);                                // bead on the rim's flange, out to the shoulder
    const add = (r, y) => prof.push({ r, y, t: (r - Rr) / H, sw: clamp((Math.abs(y) - ht) / k, 0, 1), sd: Math.sign(y), yc: clamp(y, -ht, ht) });
    const NS = 8, NT = 16;
    for (let i = 0; i <= NS; i++) add(Rr + 0.004 + (Rt - k - Rr - 0.004) * i / NS, -wallY(i / NS));                  // inner sidewall, bead up
    for (let i = 1; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * Math.PI / 2; add(Rt - k + k * Math.cos(a), -ht + k * Math.sin(a)); }
    for (let i = 1; i < NT; i++) add(Rt, -ht + (2 * ht * i) / NT);                                                    // tread
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; add(Rt - k + k * Math.cos(a), ht + k * Math.sin(a)); }
    for (let i = 1; i <= NS; i++) add(Rt - k - (Rt - k - Rr - 0.004) * i / NS, wallY(1 - i / NS));                   // outer sidewall, down to the bead
    const NA = 150, J = prof.length, phis = [];                                                                       // angles packed close at the road
    for (let i = 0; i < NA; i++) { const u = -1 + (2 * i) / NA; phis.push(Math.PI * Math.sign(u) * Math.abs(u) ** 1.7); }
    const pos = new Float32Array(NA * J * 3), col = new Float32Array(NA * J * 3), idx = [];
    for (let i = 0; i < NA; i++) for (let j = 0; j < J - 1; j++) { const a = i * J + j, b = ((i + 1) % NA) * J + j; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(col, 3)); geo.setIndex(idx);
    const obj = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide }));
    const base = new THREE.Color(0x1b1f26), cT = new THREE.Color(), cG = new THREE.Color(C.teal), cS = new THREE.Color(C.orange), cc = new THREE.Color();
    const Rof = (y) => { const e = Math.abs(y) - ht; return e <= 0 ? Rt : e >= k ? 0 : Rt - k + Math.sqrt(k * k - e * e); };
    /* this moment's state: lean th, axle height Hc, the forces; aOf(y) the patch's half length across the tread */
    function state(o, th, Hc) {
      const sn = Math.sin(th), co = Math.cos(th), tA = o.alpha * EXG;
      const aOf = (y) => { const R = Rof(y), h = (Hc + y * sn) / co; return R > h ? Math.sqrt(R * R - h * h) : 0; };
      const xsOf = (y) => aOf(y) * (2 * o.slide - 1);                                                                 // grip ahead of xs, sliding behind
      const defl = (x, y) => { const a = aOf(y); if (a <= 0) return 0; const xs = a * (2 * o.slide - 1); x = clamp(x, -a, a);
        return x >= xs ? tA * (a - x) : tA * (a - xs) * ((x + a) / Math.max(1e-5, xs + a)) ** 2; };
      return { o, th, Hc, sn, co, aOf, xsOf, defl, ex: clamp(o.Fx / kx, -0.3 * H, 0.3 * H), ey: clamp(o.Fy / ky, -0.45 * H, 0.45 * H) };
    }
    function deform(S) {
      const { sn, co, Hc } = S; cT.copy(base).lerp(TEMP(tempF(S.o.Ts)), 0.2);
      for (let i = 0; i < NA; i++) { const ph = phis[i], c = Math.cos(ph), s = Math.sin(ph), wc = Math.max(0, c) ** 2;
        for (let j = 0; j < J; j++) { const P_ = prof[j], o3 = (i * J + j) * 3;
          const pen = c > 0 ? Rt * c * co - (Hc + P_.yc * sn) : -1;                                                     // how far the tread here would sink into the road
          const D = pen > 0 ? (0.5 * (pen + Math.sqrt(pen * pen + 1.6e-5)) - 0.002) / (Math.max(c, 0.3) * co) : 0;
          const t = P_.t, r = P_.r - t * D, tw = t ** 1.5 * wc;
          const bow = D > 0 && P_.sw > 0 ? 0.7 * Math.sqrt((3 * D * Math.max(0, H - D)) / 8) * clamp(1 + (P_.sd * S.ey * 1.5) / H, 0, 2.5) * Math.sin(Math.PI * clamp(t, 0, 1)) : 0;
          let x = r * s + S.ex * tw, y = P_.y + P_.sd * P_.sw * bow + S.ey * tw, z = -r * c, inC = 0;
          if (pen > 0 && P_.sw < 1) { inC = clamp(pen / 0.002, 0, 1); y += inC * S.defl(x - S.ex, P_.yc); }
          const wz = Hc + y * sn + z * co; if (wz < 0) z -= wz / co;                                                   // nothing goes through the road
          pos[o3] = x; pos[o3 + 1] = y; pos[o3 + 2] = z;
          cc.copy(t > 0.97 && P_.sw < 1 ? cT : base); if (inC > 0) cc.lerp(x - S.ex >= S.xsOf(P_.yc) ? cG : cS, 0.75 * inC);
          col[o3] = cc.r; col[o3 + 1] = cc.g; col[o3 + 2] = cc.b; } }
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere();
    }
    /* the patch outline on the road (in the wheel's frame): across the tread where it reaches the road, front edge then back */
    function outline(S) {
      let y0 = null, y1 = null; const NY = 200;
      for (let i = 0; i <= NY; i++) { const y = -wt / 2 + (wt * i) / NY; if (S.aOf(y) > 0) { if (y0 === null) y0 = y; y1 = y; } }
      if (y0 === null) return null;
      const half = NP / 2, pts = [];
      for (let e = 0; e < 2; e++) for (let i = 0; i < half; i++) { const f = 0.5 - 0.5 * Math.cos((Math.PI * i) / (half - 1)), y = e ? y1 + (y0 - y1) * f : y0 + (y1 - y0) * f, a = S.aOf(y), x = e ? -a : a;
        const Y = y + S.ey + S.defl(x, y); pts.push({ X: x + S.ex, Y, xs: S.xsOf(y) + S.ex, a }); }
      return pts;
    }
    return { obj, state, deform, outline, Rt, H };
  }
  const fan = (cnt) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array((cnt + 1) * 3), 3));
    const idx = []; for (let i = 0; i < cnt; i++) idx.push(0, 1 + i, 1 + ((i + 1) % cnt)); g.setIndex(idx); return g; };
  const band = (cnt) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(cnt * 2 * 3), 3));
    const idx = []; for (let i = 0; i < cnt; i++) { const a = 2 * i, b = 2 * ((i + 1) % cnt); idx.push(a, a + 1, b, b, a + 1, b + 1); } g.setIndex(idx); return g; };
  // seen through the tire (it sits under it), and semi-translucent
  const tm = (c, op) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
  const patchG = new THREE.Group(), readG = new THREE.Group(), P = {};
  for (const [k, a, s] of KEYS) {
    const wh = car.wheels[k], w = cs[a].w; wh.userData.spin.remove(wh.userData.tire);                                // the rigid tire goes; the soft one stays upright with the wheel
    const tire = softTire(w.tire_diameter / 2, w.tire_width, w.rim_diameter / 2, car.rim.width); wh.add(tire.obj);
    const g = new THREE.Group(); g.matrixAutoUpdate = false;
    const grip = mesh(fan(NP), tm(C.teal, 0.3)), slid = mesh(fan(NP), tm(C.orange, 0.4)), line = mesh(band(NP), tm(C.teal, 0.6)), halo = mesh(band(NP), tm(0xffffff, 0.12));
    [grip, slid, halo, line].forEach((x, i) => { x.renderOrder = 20 + i; g.add(x); }); patchG.add(g);
    const cv = document.createElement("canvas"); cv.width = 340; cv.height = 196; const tex = new THREE.CanvasTexture(cv);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, opacity: 0.92 })); spr.scale.set(0.5, 0.288, 1);
    spr.position.set(w.x_offset + (a === "front" ? 0.18 : -0.18), s * (w.half_track + 0.45), 0.1); readG.add(spr);
    P[k] = { g, wh, tire, grip, slid, line, halo, cv, tex, a, s, label: k.toUpperCase() };
  }
  const setFan = (m_, pts, cx, cy, zOf, keepFront) => { const p = m_.geometry.attributes.position; p.setXYZ(0, cx, cy, zOf(cy));
    pts.forEach((q, i) => { const x = keepFront ? Math.max(q.X, q.xs) : Math.min(q.X, q.xs); p.setXYZ(i + 1, x, q.Y, zOf(q.Y)); }); p.needsUpdate = true; m_.geometry.computeBoundingSphere(); };
  const setBand = (m_, pts, hw, zOf) => { const p = m_.geometry.attributes.position, N = pts.length;
    pts.forEach((q, i) => { const a = pts[(i + N - 1) % N], b = pts[(i + 1) % N], tx = b.X - a.X, ty = b.Y - a.Y, l = Math.hypot(tx, ty) || 1, nx = ty / l, ny = -tx / l;
      const ya = q.Y - ny * hw, yb = q.Y + ny * hw; p.setXYZ(2 * i, q.X - nx * hw, ya, zOf(ya)); p.setXYZ(2 * i + 1, q.X + nx * hw, yb, zOf(yb)); }); p.needsUpdate = true; m_.geometry.computeBoundingSphere(); };
  function drawPatch(k, o, S) {
    const Q = P[k], pts = Q.tire.outline(S); Q.g.visible = !!pts; Q.g.matrix.copy(Q.wh.matrixWorld); if (!pts) return;
    const zOf = (y) => -(S.Hc + y * S.sn) / S.co + 0.0005, a0 = S.aOf(0), xs0 = S.xsOf(0) + S.ex;
    setFan(Q.grip, pts, (a0 + S.ex + xs0) / 2, S.ey, zOf, true); setFan(Q.slid, pts, (xs0 - a0 + S.ex) / 2, S.ey, zOf, false);
    Q.slid.visible = o.slide > 0.01; Q.slid.material.opacity = 0.18 + 0.45 * o.slide;
    const lw = 0.002 + 0.004 * o.u; setBand(Q.line, pts, lw, zOf); setBand(Q.halo, pts, lw * 2.6, zOf);
    const c = TEMP(tempF(o.Ts)); Q.line.material.color.copy(c); Q.halo.material.color.copy(c);
  }
  let lastTxt = 0;
  function drawReadout(k, o, S) {
    const Q = P[k], g = Q.cv.getContext("2d"), W = Q.cv.width, H = Q.cv.height;
    g.clearRect(0, 0, W, H); g.fillStyle = "rgba(0,14,47,.82)"; g.beginPath(); g.roundRect(2, 2, W - 4, H - 4, 18); g.fill();
    g.strokeStyle = "#" + TEMP(tempF(o.Ts)).getHexString(); g.lineWidth = 3; g.stroke();
    const straight = Math.abs(o.Fy) < 150;
    g.fillStyle = "#ee6921"; g.font = "700 26px system-ui, sans-serif"; g.fillText(`${Q.label} · ${straight ? "straight" : o.out ? "outer" : "inner"}`, 16, 34);
    g.fillStyle = "#e6ecf7"; g.font = "500 21px ui-monospace, monospace";
    g.fillText(`Fz ${fmt(o.Fz)} N  α ${fmt(Math.atan(o.alpha) / D2R, 1)}°`, 16, 66);
    g.fillText(`μ ${fmt(o.mu, 2)}  ${fmt(o.u * 100)} % used`, 16, 94);
    g.fillText(`slide ${fmt(o.slide * 100)} %  κ ${fmt(o.kap * 100, 1)} %`, 16, 122);
    g.fillText(`tread ${fmt(o.Ts)} °C  core ${fmt(o.Tc)} °C`, 16, 150);
    g.fillText(`squash ${fmt(o.dz * 1000)}  over rim ${fmt(S.ey * 1000)} mm`, 16, 178);
    Q.tex.needsUpdate = true;
  }

  const fl = car.wheels.fl; K.context.remove(fl); const flG = new THREE.Group(); flG.add(fl);
  const ag = new THREE.Group(), arrs = {}; for (const [k] of KEYS) { const ar = arrow(C.teal); ag.add(ar); arrs[k] = ar; }
  const slip = new THREE.Group(), head = arrow(C.white), vel = arrow(C.yellow); slip.add(head, vel);
  const ground = (k) => { const p = car.wheels[k].position; return v3(p.x, p.y, 0.012); };
  const tr = `${fmt(cs.front.w.tire_diameter / 0.0254)} × ${fmt(cs.front.w.tire_width / 0.0254, 1)}-${fmt(cs.front.w.rim_diameter / 0.0254)}`, RS = car.rim;
  const rimTxt = `${RS.name} ${fmt(cs.front.w.rim_diameter / 0.0254)} × ${fmt(RS.width / 0.0254, 1)} ET${fmt(RS.offset * 1000)}`;
  const lbj = cs.front.pts.UPRI_LowPnt, wf = cs.front.w, lbjAx = lbj ? (lbj.y - wf.half_track) * 1000 : null, lbjClr = lbj ? (wf.rim_diameter / 2 - RIM.wall - Math.hypot(lbj.x - wf.x_offset, lbj.z - wf.tire_diameter / 2)) * 1000 : null;
  K.add("tire", `Tire ${tr} on ${rimTxt}`, `The wheel: a ${RS.name} rim (spin-forged one-piece aluminum, ${fmt(RS.mass, 2)} kg; ${fmt(RS.width / 0.0254, 1)} in barrel, eight-slot dished face, four lugs) with the hub face ${fmt(RS.offset * 1000)} mm outboard of the rim's center plane (ET${fmt(RS.offset * 1000)}), so the face sits deep in the wheel and the lower ball joint tucks inside the barrel${lbj ? ` (${fmt(-lbjAx)} mm inboard of the tire's center plane, ${fmt(lbjClr)} mm inside the barrel)` : ""}. The tire's beads sit on the ${fmt(RS.width / 0.0254, 1)} in rim, wider than its ${fmt(cs.front.w.tire_width / 0.0254, 1)} in tread, so the walls lean in to the shoulders; the tire model's TTC fit is the ${fmt(RS.width / 0.0254)} in rim run. The slick the lap simulation and the multibody car drive on (its MF 6.1 fit is in the diagram view). It leans with the lap's camber and turns with the steering, and deforms with the load, real size: the beads stay on the rim, the tread is squashed flat on the road (load ÷ the tire table's vertical stiffness), the sidewalls shorten and bow out, and cornering and drive or braking push the tread over the rim (carcass stiffness ${fmt(ky / 1000)} N/mm sideways, ${fmt(kx / 1000)} N/mm fore and aft). The tread is tinted by its temperature.`, flG, () => fl.position.clone().add(v3(0.1, 0.05, cs.front.R * 1.6)), C.dark);
  K.add("patch", "Contact patches", `Where each tire's tread meets the road, outlined on the tire itself (seen through it, since it is underneath): its shape from the tire squashed against the road, so it grows with load and is longer on the loaded shoulder with camber; its color from the tread temperature (blue cold, teal at the ${fmt(T_.opt)} °C optimum, yellow warm, red hot); thicker as more of the grip is used. Teal inside, and on the tread: the part gripping; orange: the part sliding. The tread in the patch is pushed sideways by the slip angle (shown ×${EXG}).`, patchG, () => ground("fr"), C.teal);
  K.add("readouts", "Patch readouts", "Beside each tire: inner or outer, load, slip angle, friction coefficient and how much of it is used, how much of the patch slides, slip ratio, tread and core temperatures, how far the tire is squashed and how far the tread is pushed over the rim.", readG, () => readG.children[0].position.clone(), C.white);
  K.add("forces", "Tire forces", "Each tire's force on the car: cornering plus drive or braking, in proportion to its load.", ag, () => ground("rr").add(v3(0, 0, 0.05)), C.teal);
  K.add("slip", "Slip angle", "White: where the front tire points. Yellow: where it is actually going. The angle between them is the slip angle.", slip, () => fl.position.clone().add(v3(0.35, 0, 0.02 - fl.position.z)), C.yellow);
  let aw = 0;
  return {
    timeline: lap, view: [0.85, 0.62, 0.3], zoom: 0.62, focus: [flG, car.wheels.fr, car.wheels.rl, car.wheels.rr, readG],
    ui({ tools, btn }) {
      const b = btn("Cold tires", "Start the lap on cold tires, or on tires warmed by a lap before it", () => { warm = !warm; D = run(warm); b.textContent = warm ? "Warm tires" : "Cold tires"; b.classList.toggle("on", warm); lastTxt = 0; });
      tools.prepend(b);
    },
    update(tau, dt, rdt) {
      const v = at(tau, "v", 10), ay = at(tau, "ay", 0), ax = at(tau, "ax", 0), steer = steerAt(tau);
      aw -= (v / cs.front.R) * dt * 0.35; car.spin(aw);
      lastTxt -= rdt; const txt = lastTxt <= 0; if (txt) lastTxt = 0.15;
      const O = {};
      for (const [k, a] of KEYS) { const o = (O[k] = sample(k, tau)), Q = P[k], wh = Q.wh, th = Q.s * -o.cam * D2R, Hc = (Q.tire.Rt - o.dz) * Math.cos(th);
        wh.rotation.set(th, 0, a === "front" ? steer : 0, "ZXY"); wh.position.z = Hc; wh.updateMatrixWorld(true);
        const S = Q.tire.state(o, th, Hc); Q.tire.deform(S); drawPatch(k, o, S); if (txt) drawReadout(k, o, S);
        const p0 = ground(k); arrs[k].userData.set(p0, p0.clone().add(v3(o.Fx / 2500, o.Fy / 2500, 0))); }
      const P0 = v3(fl.position.x, fl.position.y, 0.02), hd = v3(Math.cos(steer), Math.sin(steer), 0), aF = Math.atan(O.fl.alpha), vv = v3(Math.cos(steer - aF), Math.sin(steer - aF), 0);
      head.userData.set(P0, P0.clone().addScaledVector(hd, 0.45)); vel.userData.set(P0, P0.clone().addScaledVector(vv, 0.42));
      const outF = O.fl.out ? O.fl : O.fr, inF = O.fl.out ? O.fr : O.fl, ad = (o) => fmt(Math.abs(Math.atan(o.alpha) / D2R), 1);
      const what = Math.abs(ay) < 2 ? (ax < -2 ? "Braking" : ax > 1 ? "Accelerating" : "Straight") : ay > 0 ? "Left-hand corner" : "Right-hand corner";
      return hudLine(what, `${fmt(Math.abs(ay) / G0, 2)} g lateral`, `${fmt(ax / G0, 2)} g long.`, Math.abs(ay) >= 2 ? `front outer α ${ad(outF)}° / inner ${ad(inF)}°` : `front α ${ad(outF)}°`,
        `outer ${fmt(outF.u * 100)} % / inner ${fmt(inF.u * 100)} % of grip`, `${fmt(v * 3.6)} km/h`, `tires real size, slip ×${EXG}`);
    },
  };
};

MODELS.suspstudio = (K) => {
  const car = carAround(K, { susp: false, solidWheels: true }), lap = lapOf(K), cs = car.cs, links = K.geo.hardpoints.links, AMP = 3;
  // motion ratio as the inputs give it: wheel travel per damper travel unless the convention says otherwise
  const wpd = (a) => { const v = K.cur(`vehicle:${a}.motion_ratio`, 1.15), c = K.cur(`vehicle:${a}.motion_ratio_convention`, "wheel/damper"); return String(c).startsWith("damper") ? 1 / v : v; };
  const mr = { front: wpd("front"), rear: wpd("rear") };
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
  // the body: everything on the chassis side moves with it (heave, roll, pitch) when a bump goes through
  const bodyG = new THREE.Group(); bodyG.matrixAutoUpdate = false; K.scene.add(bodyG);
  const W_ = (p) => (p ? bodyG.localToWorld(p.clone()) : null);
  const fl = corners_[0], mid = (c, p, q) => () => (c.P[p] && c.P[q] ? W_(c.P[p].clone().lerp(c.P[q], 0.5)) : null);
  const tag = { arm: ["Wishbones", "Upper and lower A-arms: they hold the upright and set the camber and roll-center."], upright: ["Upright", "Carries the hub and the brake; it moves up and down with the wheel."],
    tie: ["Tie rod (toe link)", "Sets the toe; on the front it is the steering."], rod: ["Pull rod", "Pulls the rocker as the wheel rises, moving the spring and damper."],
    rocker: ["Rocker (bell crank)", "Turns the pull rod's motion into spring and damper travel: the motion ratio."], damper: ["Spring and damper", "The damper's red body and silver shaft, the yellow coil spring around it, compressing with the lap's damper travel."],
    arb: ["Anti-roll bar", "Links the two sides: resists body roll, and on a one-sided bump pulls the other wheel up a little."], joints: ["Hard points", "Every joint where the hard-point table puts it."] };
  const anchors = { arm: mid(fl, "CHAS_UppFor", "UPRI_UppPnt"), upright: mid(fl, "UPRI_LowPnt", "UPRI_UppPnt"), tie: mid(fl, "CHAS_TiePnt", "UPRI_TiePnt"), rod: mid(fl, "NSMA_PPAttPnt", "ROCK_RodPnt"),
    rocker: () => W_(fl.P.CHAS_RocPiv), damper: mid(fl, "ROCK_CoiPnt", "CHAS_AttPnt"), arb: () => W_(fl.P.UBAR_AttPnt), joints: () => W_(fl.P.CHAS_LowFor) };
  for (const [k, g] of Object.entries(byKind)) { K.add(k, tag[k] ? tag[k][0] : k, tag[k] ? tag[k][1] : "", g, anchors[k] || (() => null), k === "joints" ? C.dark : LINK[k] || C.steel); bodyG.add(g); }
  const whs = new THREE.Group(); corners_.forEach((c) => { K.context.remove(c.wheel); whs.add(c.wheel); });
  K.add("wheels", "Wheels", "Move up and down with the lap's damper travel (shown ×3), or with a bump (real size).", whs, () => fl.wheel.position.clone().add(v3(0, 0, cs.front.R)), C.dark);
  K.context.matrixAutoUpdate = false;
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
  function drawRods() {
    for (const r of rods) { const A = r.c.P[r.p], B = r.c.P[r.q]; if (!A || !B) continue;
      if (r.m) place(r.m, A, B);
      else { const L = A.distanceTo(B), u = v3().subVectors(A, B).normalize(); place(r.body, B, B.clone().addScaledVector(u, L * 0.55)); place(r.shaft, B.clone().addScaledVector(u, L * 0.5), A);
        if (r.spring) { r.spring.position.copy(B.clone().addScaledVector(u, L * 0.12)); r.spring.scale.set(1, L * 0.82, 1); r.spring.quaternion.setFromUnitVectors(v3(0, 1, 0), u); } } }
  }

  // ------------------------------------------------------------------ the bump: a full-car ride model
  /* Seven degrees of freedom: body heave, roll and pitch, and each wheel's vertical travel. Springs (wheel rate =
     spring rate ÷ motion ratio²), dampers (the inputs' bump and rebound fractions of critical, on each corner's
     sprung mass), anti-roll bars (from the tube, its torsion length and the blade length), and
     tires (vertical stiffness from the tire table at the hot pressure and static load; a tire that unloads leaves
     the road). Road: a half-cosine bump (or a dip) under one side or both, met by the front wheel and then the rear. */
  const mTot = K.cur("vehicle:mass.mass_no_driver", 211) + K.cur("vehicle:mass.driver_mass", 68), ff = K.cur("vehicle:mass.front_weight_fraction", 0.53), hcg = K.cur("vehicle:mass.cg_height", 0.28);
  const wb = -cs.rear.x, xcg = -wb * (1 - ff), mu = { front: K.cur("vehicle:mass.unsprung_mass_front", 8.25), rear: K.cur("vehicle:mass.unsprung_mass_rear", 8.25) };
  const ms = mTot - 2 * mu.front - 2 * mu.rear, Ix = ms * 0.27 ** 2, Iy = ms * 0.6 ** 2;
  const kw = { front: K.cur("vehicle:front.spring_rate", 61294) / mr.front ** 2, rear: K.cur("vehicle:rear.spring_rate", 43782) / mr.rear ** 2 };
  const zeta = { front: [K.cur("vehicle:front.damping_ratio_bump", 0.9), K.cur("vehicle:front.damping_ratio_rebound", 0.8)], rear: [K.cur("vehicle:rear.damping_ratio_bump", 0.9), K.cur("vehicle:rear.damping_ratio_rebound", 0.8)] };
  const Fst = { front: (mTot * G0 * ff) / 2, rear: (mTot * G0 * (1 - ff)) / 2 };
  const ktOf = (a) => { const P = K.cur("vehicle:tires.kt_pressures", null), L = K.cur("vehicle:tires.kt_loads", null), Rt = K.cur("vehicle:tires.kt_rates", null), p = K.cur(`vehicle:tires.pressure_${a}`, 69000);
    if (!P || !L || !Rt) return 120000; const ip = P.reduce((b, x, i) => (Math.abs(x - p) < Math.abs(P[b] - p) ? i : b), 0), row = Rt[ip], f = Fst[a];
    if (f <= L[0]) return row[0]; for (let i = 1; i < L.length; i++) if (f <= L[i]) return lerp(row[i - 1], row[i], (f - L[i - 1]) / (L[i] - L[i - 1])); return row[row.length - 1]; };
  const kt = { front: ktOf("front"), rear: ktOf("rear") };
  const tr = { front: 2 * cs.front.w.half_track, rear: 2 * cs.rear.w.half_track };
  /* anti-roll bar as a wheel rate on the left-right travel difference: the tube's torsion stiffness G J / L, over the
     blade length squared, times the blade tip's travel per wheel travel squared (the damper's, unless given) */
  const arbK = (a) => { const o = K.cur(`vehicle:${a}.arb_roll_stiffness`, null); if (o) return o / D2R / tr[a] ** 2;
    const od = K.cur(`vehicle:${a}.arb_od`, 0.0127), wall = K.cur(`vehicle:${a}.arb_wall`, null), id = wall ? od - 2 * wall : K.cur(`vehicle:${a}.arb_id`, 0.0113);
    const J = (Math.PI / 32) * (od ** 4 - id ** 4), Kt = (K.cur(`vehicle:${a}.arb_G`, 8e10) * J) / K.cur(`vehicle:${a}.arb_torsion_length`, 0.5), b = K.cur(`vehicle:${a}.arb_blade_length`, 0.1);
    const m = K.cur(`vehicle:${a}.arb_motion_ratio`, null) ?? 1 / mr[a]; return (Kt / b ** 2) * m ** 2; };
  const karb = { front: arbK("front"), rear: arbK("rear") };
  const Q = corners_.map((c) => ({ c, a: c.a, x: cs[c.a].x, y: c.s * cs[c.a].w.half_track, dx: cs[c.a].x - xcg, msc: (ms * (c.a === "front" ? ff : 1 - ff)) / 2 }));
  const BUMP = { side: "left", h: 0.03, L: 0.3, kmh: 30, on: false, t: 0, lead: 0.25, rec: [] };
  let S7 = null;
  const reset7 = () => { S7 = { z: 0, vz: 0, ph: 0, vph: 0, th: 0, vth: 0, zu: [0, 0, 0, 0], vu: [0, 0, 0, 0], Ft: [0, 0, 0, 0], rel: [0, 0, 0, 0] }; };
  const road = (i, t) => { const q = Q[i], side = q.c.s > 0 ? "left" : "right"; if (BUMP.side !== "both" && BUMP.side !== side) return 0;
    const V = BUMP.kmh / 3.6, xb = cs.front.x + V * (BUMP.lead - t), s = q.x - xb; return s > 0 && s < BUMP.L ? (BUMP.h * (1 - Math.cos((2 * Math.PI * s) / BUMP.L))) / 2 : 0; };
  function step7(t, h) {
    const S = S7, F = [0, 0, 0, 0], rel = [], vrel = [];
    Q.forEach((q, i) => { const zs = S.z + q.y * S.ph + q.dx * S.th, vs = S.vz + q.y * S.vph + q.dx * S.vth; rel[i] = S.zu[i] - zs; vrel[i] = S.vu[i] - vs;
      const k = kw[q.a], z = zeta[q.a][vrel[i] > 0 ? 0 : 1], c = 2 * z * Math.sqrt(k * q.msc); F[i] = k * rel[i] + c * vrel[i]; });
    for (const [l, r, a] of [[0, 1, "front"], [2, 3, "rear"]]) { const fa = karb[a] * (rel[l] - rel[r]); F[l] += fa; F[r] -= fa; }
    let Fz = 0, Mx = 0, My = 0;
    Q.forEach((q, i) => { let ft = kt[q.a] * (road(i, t) - S.zu[i]); if (Fst[q.a] + ft < 0) ft = -Fst[q.a]; S.Ft[i] = ft;
      S.vu[i] += ((ft - F[i]) / mu[q.a]) * h; Fz += F[i]; Mx += q.y * F[i]; My += q.dx * F[i]; });
    S.vz += (Fz / ms) * h; S.vph += (Mx / Ix) * h; S.vth += (My / Iy) * h;
    S.z += S.vz * h; S.ph += S.vph * h; S.th += S.vth * h; Q.forEach((q, i) => { S.zu[i] += S.vu[i] * h; }); S.rel = rel;
  }
  const bumpMat = mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.25, side: THREE.DoubleSide }), bumps = { left: null, right: null }, bumpG = new THREE.Group(); K.scene.add(bumpG);
  function buildBumps() {
    bumpG.clear(); const Wd = cs.front.w.tire_width * 1.8, sh = new THREE.Shape(); sh.moveTo(0, 0);
    for (let i = 0; i <= 24; i++) { const u = (i / 24) * BUMP.L; sh.lineTo(u, (BUMP.h * (1 - Math.cos((2 * Math.PI * u) / BUMP.L))) / 2); } sh.lineTo(BUMP.L, 0);
    for (const side of ["left", "right"]) { if (BUMP.side !== "both" && BUMP.side !== side) { bumps[side] = null; continue; }
      const g = mesh(new THREE.ExtrudeGeometry(sh, { depth: Wd, bevelEnabled: false }).translate(0, 0, -Wd / 2).rotateX(Math.PI / 2), BUMP.h >= 0 ? bumpMat : mat(0x111827, { side: THREE.DoubleSide }));
      g.position.y = (side === "left" ? 1 : -1) * cs.front.w.half_track; bumpG.add(g); bumps[side] = g; }
  }
  const Tend = () => BUMP.lead + (wb + BUMP.L) / (BUMP.kmh / 3.6) + 1.2;
  const fire = () => { reset7(); BUMP.on = true; BUMP.t = 0; BUMP.rec = []; buildBumps(); ui_ && ui_.play(); drawChart(); };
  const M4 = new THREE.Matrix4(), M5 = new THREE.Matrix4(), pv = v3(xcg, 0, hcg);
  const setBody = (z, ph, th) => { M4.makeTranslation(pv.x, pv.y, pv.z + z); M5.makeRotationFromEuler(new THREE.Euler(ph, -th, 0, "XYZ")); M4.multiply(M5); M4.multiply(M5.makeTranslation(-pv.x, -pv.y, -pv.z));
    bodyG.matrix.copy(M4); K.context.matrix.copy(M4); bodyG.updateMatrixWorld(true); K.context.updateMatrixWorld(true); };

  // the panel: which side, how high, how long, how fast; the response drawn as it happens
  let ui_ = null, cv = null, sumP = null;
  function drawChart() {
    if (!cv) return; const g = cv.getContext("2d"), Wc = cv.width, Hc = cv.height, R_ = BUMP.rec, T = Tend(), pad = 26;
    g.clearRect(0, 0, Wc, Hc); g.fillStyle = "rgba(0,14,47,.6)"; g.fillRect(0, 0, Wc, Hc);
    const all = R_.flatMap((r) => [r.road, r.wheel, r.body, r.rw]).concat([BUMP.h * 1e3, 0, -5]), lo = Math.min(...all), hi = Math.max(...all) || 1;
    const X = (t) => pad + ((Wc - pad - 6) * t) / T, Y = (v) => Hc - 16 - ((Hc - 30) * (v - lo)) / (hi - lo || 1);
    g.strokeStyle = "rgba(201,214,238,.2)"; g.beginPath(); g.moveTo(pad, Y(0)); g.lineTo(Wc - 4, Y(0)); g.stroke();
    g.fillStyle = "#93a4c6"; g.font = "10px monospace"; g.fillText(`${fmt(hi)} mm`, 2, Y(hi) + 8); g.fillText(`${fmt(lo)}`, 2, Y(lo)); g.fillText(`${fmt(T, 1)} s`, Wc - 34, Hc - 3);
    for (const [k, col, dash] of [["road", "#93a4c6", [4, 3]], ["rw", "rgba(238,105,33,.5)", [2, 2]], ["wheel", "#ee6921", []], ["body", "#2dd4bf", []]]) {
      g.strokeStyle = col; g.setLineDash(dash); g.lineWidth = k === "wheel" || k === "body" ? 2 : 1.2; g.beginPath(); R_.forEach((r, i) => (i ? g.lineTo(X(r.t), Y(r[k])) : g.moveTo(X(r.t), Y(r[k])))); g.stroke(); }
    g.setLineDash([]);
    if (sumP && R_.length && !BUMP.on) { const w = Math.max(...R_.map((r) => Math.abs(r.trav))), b = Math.max(...R_.map((r) => Math.abs(r.body))), fmin = Math.min(...R_.map((r) => r.load)), fmax = Math.max(...R_.map((r) => r.load));
      sumP.innerHTML = `Peak wheel travel <b>${fmt(w, 1)} mm</b> · body <b>${fmt(b, 1)} mm</b> · tire load ${fmt(fmin)} to ${fmt(fmax)} N${fmin < 1 ? " · <b>the tire left the road</b>" : ""}`; }
  }
  const ui = ({ tools, wrap, btn, play }) => {
    ui_ = { play };
    const panel = document.createElement("div"); panel.className = "v3-bump"; panel.hidden = true;
    const head = document.createElement("div"); head.className = "v3-bump-h"; head.innerHTML = "<b>Bump</b><span>a bump in the road, one side or both</span>";
    const x = btn("×", "Close", () => { panel.hidden = true; bB.classList.remove("on"); }); x.className = "v3-bump-x"; head.append(x);
    const seg = document.createElement("div"); seg.className = "v3-seg";
    const segB = ["left", "right", "both"].map((sd) => { const b = btn(sd === "both" ? "Both" : sd[0].toUpperCase() + sd.slice(1), `Bump under the ${sd === "both" ? "both sides" : sd + " side"}`, () => { BUMP.side = sd; segB.forEach((q) => q.classList.toggle("on", q === b)); fire(); }); if (sd === BUMP.side) b.classList.add("on"); return b; });
    seg.append(...segB);
    const slider = (label, key, min, max, stp, k, unit) => { const l = document.createElement("label"), i = document.createElement("input"), o = document.createElement("span");
      i.type = "range"; i.min = min; i.max = max; i.step = stp; i.value = BUMP[key] * k; const show = () => { o.textContent = `${i.value} ${unit}`; }; show();
      i.oninput = show; i.onchange = () => { BUMP[key] = +i.value / k; fire(); }; l.append(label, i, o); return l; };
    const go = btn("Hit the bump", "Drive over the bump again", fire); go.className = "v3-bump-go";
    cv = document.createElement("canvas"); cv.width = 300; cv.height = 120;
    const leg = document.createElement("div"); leg.className = "v3-bump-leg"; leg.innerHTML = '<i style="--c:#93a4c6"></i>road <i style="--c:#ee6921"></i>front wheel <i style="--c:rgba(238,105,33,.5)"></i>rear wheel <i style="--c:#2dd4bf"></i>body over the front wheel';
    sumP = document.createElement("p"); sumP.className = "v3-bump-s";
    const note = document.createElement("p"); note.className = "v3-bump-n";
    note.textContent = `Negative height: a dip. Wheel rates ${fmt(kw.front / 1000, 1)} / ${fmt(kw.rear / 1000, 1)} N/mm, tires ${fmt(kt.front / 1000)} N/mm, anti-roll bars ${fmt(karb.front / 1000, 1)} / ${fmt(karb.rear / 1000, 1)} N/mm, sprung ${fmt(ms)} kg. Real size; slow it down with the speed menu.`;
    const colA = document.createElement("div"), colB = document.createElement("div"); colA.className = "v3-bump-a"; colB.className = "v3-bump-b";
    colA.append(seg, slider("Height", "h", -40, 60, 1, 1000, "mm"), slider("Length", "L", 100, 1000, 10, 1000, "mm"), slider("Speed", "kmh", 5, 90, 1, 1, "km/h"), go, note);
    colB.append(cv, leg, sumP); panel.append(head, colA, colB);
    (wrap.parentElement || wrap).after(panel);                         // under the model, so it never covers it
    const bB = btn("Bump", "Drive one side or both over a bump and watch the suspension respond", () => { panel.hidden = false; bB.classList.add("on"); fire(); });
    bB.className = "v3-bumpbtn"; tools.prepend(bB);
  };

  return {
    timeline: lap, view: [1.2, 0.75, 0.45], zoom: 0.85, focus: [corners_[0].joints, corners_[1].joints], ui,
    update(tau, dt) {
      if (BUMP.on) {
        const S = S7, iw = BUMP.side === "right" ? 1 : 0, ir = iw + 2, q = Q[iw];
        const n = Math.max(1, Math.ceil(dt / 0.0004)), h = dt / n;
        for (let k = 0; k < n; k++) { BUMP.t += h; step7(BUMP.t, h);                 // a sample every 2 ms of road time for the chart
          if (!BUMP.rec.length || BUMP.t - BUMP.rec[BUMP.rec.length - 1].t >= 0.002)
            BUMP.rec.push({ t: BUMP.t, road: road(iw, BUMP.t) * 1e3, wheel: S.zu[iw] * 1e3, rw: S.zu[ir] * 1e3, body: (S.z + q.y * S.ph + q.dx * S.th) * 1e3, trav: (S.rel[iw] || 0) * 1e3, load: Fst[q.a] + S.Ft[iw] }); }
        const V = BUMP.kmh / 3.6, xb = cs.front.x + V * (BUMP.lead - BUMP.t);
        for (const sd of ["left", "right"]) if (bumps[sd]) bumps[sd].position.x = xb;
        setBody(S.z, S.ph, S.th);
        corners_.forEach((c, i) => { pose(c, S.rel[i] || 0); c.wheel.position.z = cs[c.a].R + S.zu[i]; c.wheel.rotation.set(0, 0, 0); });
        drawRods();
        if (BUMP.t > Tend()) { BUMP.on = false; bumpG.clear(); setBody(0, 0, 0); }
        drawChart();
        car.spin((car._a = (car._a || 0) - (V / cs.rear.R) * dt));
        const lbl = (i) => `${["FL", "FR", "RL", "RR"][i]} ${fmt((S.rel[i] || 0) * 1e3, 1)}`;
        return hudLine(`Bump · ${BUMP.side === "both" ? "both sides" : BUMP.side + " side"} · ${fmt(BUMP.h * 1e3)} mm at ${fmt(BUMP.kmh)} km/h`, `wheel travel ${[0, 1, 2, 3].map(lbl).join(" ")} mm`,
          `body ${fmt(S.z * 1e3, 1)} mm, roll ${fmt(S.ph / D2R, 2)}°, pitch ${fmt(S.th / D2R, 2)}°`, `tire ${["FL", "FR"][iw]} ${fmt(Fst[q.a] + S.Ft[iw])} N`, "real size");
      }
      const ay = lap ? lap.at(tau, "ay") : 0, out = sideOut(ay), roll = lap ? lap.at(tau, "roll_deg") : 0, pitch = lap ? lap.at(tau, "pitch_deg") : 0, v = lap ? lap.at(tau, "v") : 0;
      const dmp = {}; for (const c of corners_) { const ax = c.a === "front" ? "f" : "r", isOut = c.s === out; dmp[c.key] = lap ? lap.at(tau, `damper_${ax}${isOut ? "o" : "i"}`) : 0; pose(c, dmp[c.key] * mr[c.a] * AMP); }
      drawRods();
      car.spin((car._a = (car._a || 0) - (v / cs.rear.R) * 0.004));
      const mm = (k) => fmt((dmp[k] || 0) * 1000, 1);
      return hudLine(Math.abs(ay) < 2 ? "Straight" : ay > 0 ? "Left-hand corner" : "Right-hand corner", `roll ${fmt(roll, 2)}°`, `pitch ${fmt(pitch, 2)}°`, `dampers FL ${mm("fl")} FR ${mm("fr")} RL ${mm("rl")} RR ${mm("rr")} mm`, "wheel travel shown ×3 · press Bump for a bump");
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
    const ep = new THREE.Group(), plates = K.o.wingPlates ? K.o.wingPlates(w) : null;
    if (plates && plates.length && K.o.plateOutline) {
      // each plate as the endplate editor has it: outline (sweep, rake, corner radii, louvres), thickness, bow and kick,
      // toe and cant, footplate; one each side
      for (const p of plates) { const O_ = K.o.plateOutline(p), sh = new THREE.Shape(O_.outline.map(([u, v]) => new THREE.Vector2(u, v)));
        O_.slots.forEach((sl) => sh.holes.push(new THREE.Path(sl.map(([u, v]) => new THREE.Vector2(u, v)))));
        for (const s of [1, -1]) {
          const geo = new THREE.ExtrudeGeometry(sh, { depth: p.thickness, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -p.thickness / 2);
          const pa = geo.attributes.position; for (let i = 0; i < pa.count; i++) { const u = pa.getX(i); pa.setZ(i, pa.getZ(i) + (K.o.plateBend ? K.o.plateBend(p, u) : 0)); }
          geo.computeVertexNormals();
          const m = mesh(geo, glass(0xc9d6ee, 0.55)); m.material.side = THREE.DoubleSide; m.material.opacity = 0.55;
          const g = new THREE.Group(); g.add(m);
          if (p.foot > 0) { const f = box(p.length, p.foot, Math.max(0.002, p.thickness), glass(0xc9d6ee, 0.5)); f.position.set(p.length / 2, 0, p.foot / 2); f.rotation.x = Math.PI / 2; g.add(f); }
          // plate frame: u along -x from the leading edge, v up, thickness (and the bend) outboard
          g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v3(-1, 0, 0), v3(0, 0, 1), v3(0, 1, 0))); if (s < 0) g.scale.set(1, 1, -1);
          const hold = new THREE.Group(); hold.add(g); hold.position.set(-p.front, s * p.y, p.bottom);
          hold.rotation.set(-s * p.cant * D2R, 0, s * p.toe * D2R, "ZXY"); ep.add(hold); }
        ymax = Math.max(ymax, p.y); }
    } else { const pl = (s) => { const b = box(xb - xa + 0.06, 0.004, zb - za + 0.06, glass(0xc9d6ee, 0.4)); b.position.set((xa + xb) / 2, s * (ymax + 0.003), (za + zb) / 2); ep.add(b); }; pl(1); pl(-1); }
    add(`ep_${w}`, `${w === "front_wing" ? "Front" : "Rear"} endplates`, `${plates ? plates.length : 1} each side, as in the endplate editor (Aero page): they keep the high pressure on top from spilling round the tips, so less tip vortex and more downforce.`, ep, () => v3(xb, ymax, zb + 0.02), C.sky);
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
  const car = carAround(K, { body: false }), lap = lapOf(K), W = wingParts(K, { flowOn: false, label: false }), L = -car.cs.rear.x;
  bodyLabels(K, 0.22);
  const fA = arrow(C.orange), rA = arrow(C.orange), dA = arrow(C.red), cp = mesh(new THREE.SphereGeometry(0.025, 16, 12), mat(C.yellow, { emissive: C.yellow, emissiveIntensity: 0.8 }));
  K.add("front_df", "Front downforce", "On the front axle, from the lap's aero map at this speed and ride height.", fA, () => v3(0, 0, 0.75), C.orange);
  K.add("rear_df", "Rear downforce", "On the rear axle.", rA, () => v3(-L, 0, 0.75), C.orange);
  K.add("drag", "Drag", "Pulls the car back; it costs top speed and fuel or charge.", dA, () => v3(-L - 0.5, 0, 0.45), C.red);
  K.add("cop", "Center of pressure", "Where the downforce acts along the wheelbase: the aero balance.", cp, () => cp.position.clone().add(v3(0, 0, 0.03)), C.yellow);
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
  const car = carAround(K, { frame: false, body: false }), fr = (K.R.subsystems || {}).frame || {}, kdeg = fr.k_per_deg;
  bodyLabels(K, 0.3);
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
  K.add("frame", "Spaceframe", `${F.tubes.length} 4130 steel tubes, ${fmt(fr.mass, 1)} kg. Color: tube size, thin (blue) to thick (red).`, all, () => mean(side) || top.clone(), C.steel);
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

/* The whole car: every part the other studios model, in one car, by subsystem, with the team's CAD parts from the
   parts library (assets/ws/partlib.js) where they are in. Each studio's own builder makes its parts (so the full car
   follows every input the studios follow); a part two studios both show (the nose, the engine) is kept once. A
   subsystem picked from the list (Parts tab, the steps, the menu on the model) lights up and the rest of the car fades.
   o.studios: the studio ids this car has (no engine on the EV); window.CARLIB (carstudio.js): the library car to show
   and whether to show the model, the CAD or both. Static: nothing moves, the car is there to be looked through. */
const CAR_BUILDERS = [   // [studio, its subsystem]: later studios add only parts the earlier ones did not
  ["chassisstudio", "chassis"], ["suspstudio", "suspension"], ["brakestudio", "brakes"], ["enginestudio", "powertrain"], ["gearstudio", "powertrain"],
  ["diffstudio", "powertrain"], ["edrivestudio", "powertrain"], ["coolstudio", "cooling"], ["packstudio", "electrical"], ["wingstudio", "aero"],
];
/* parts whose subsystem is not their studio's (by the part's id in that studio) */
const CAR_PART_SUB = { nose: "aero", sidepod: "aero", inverter: "electrical", pickups: "chassis", hub: "suspension", upright: "suspension", fueltank: "cooling", tank: "cooling",
  intake: "powertrain", exhaust: "powertrain", muffler: "powertrain", seat: "driver", driver: "driver", pedals: "driver", pedalbox: "driver", steering: "suspension", wheel: "wheels" };
/* left out of the whole car: the air (flow, vortices), the hard-point markers, and the suspension studio's own wheels */
const CAR_SKIP = new Set(["flow", "vortex", "joints", "wheels"]);
MODELS.carstudio = (K) => {
  const L = (typeof window !== "undefined" && window.CARLIB) || {}, mode = L.mode || "both", lib = L.view ? L.view() : null;
  const SUBS = SUBSYSTEMS.map(([id, label, color]) => ({ id, label, color, ids: [], cad: 0 })), byId = Object.fromEntries(SUBS.map((g) => [g.id, g]));
  const seen = new Set(), errs = [];
  const has = new Set(K.o.studios || CAR_BUILDERS.map(([b]) => b));
  const cadSubs = new Set(lib ? lib.parts.filter((p) => placements(p).length).map((p) => p.subsystem) : []);
  // ---- the model: each studio's parts
  if (mode !== "cad") for (const [b, def] of CAR_BUILDERS) {
    if (!has.has(b) || !MODELS[b]) continue;
    const K2 = Object.create(K);
    K2.context = new THREE.Group();                                  // each studio's surroundings (the car round its part) are left out
    K2.add = (id, label, desc, obj, anchor, color) => {
      const gid = CAR_PART_SUB[id] || CAR_PART_SUB[id.replace(/[_-]?(f|r|fl|fr|rl|rr|l|r|front|rear|left|right)$/i, "")] || def;
      if (seen.has(id) || CAR_SKIP.has(id)) { obj.visible = false; obj.userData.carSkip = true; if (obj.parent) obj.parent.remove(obj); return obj; }   // hidden too: a studio may add it to a group of its own after
      seen.add(id); const fid = `${b}:${id}`; byId[gid].ids.push(fid);
      return K.add(fid, label, desc, obj, anchor, color);
    };
    try { const m = MODELS[b](K2); if (m && m.update) m.update(0, 0, 0); } catch (e) { errs.push(`${b}: ${e.message || e}`); }
  }
  // ---- the wheels (the tire studio's soft tires are for that studio)
  const car = carAround(Object.assign(Object.create(K), { context: new THREE.Group() }), { frame: false, susp: false, body: false, solidWheels: true });
  if (mode !== "cad" || !cadSubs.has("wheels")) for (const [k, wh] of Object.entries(car.wheels)) {
    const name = { fl: "front left", fr: "front right", rl: "rear left", rr: "rear right" }[k], id = "wheel_" + k;
    byId.wheels.ids.push(id);
    K.add(id, `Wheel ${k.toUpperCase()}`, `The ${name} wheel: ${car.rim ? car.rim.name : "rim"} with its tire, at the car's ride height.`, wh, () => wh.getWorldPosition(v3()).add(v3(0, 0, wh.position.z * 0.8)), 0xe5e7eb);
  }
  // ---- the team's CAD parts: one labeled group per subsystem, the meshes stream in
  const cadMats = {}, pick = mat(C.orange, { emissive: C.orange, emissiveIntensity: 0.55, side: THREE.DoubleSide, flatShading: true });
  pick.userData = { op: 1, tr: false };
  const cadBox = {}, cadMeshes = new Map();
  let loaded = 0, total = 0, failed = 0;
  if (lib && mode !== "model") for (const g of SUBS) {
    const ps = lib.parts.filter((p) => p.subsystem === g.id && placements(p).length); if (!ps.length) continue;
    const grp = new THREE.Group(), ph = mesh(new THREE.BufferGeometry(), mat(g.color, { metalness: 0.25, roughness: 0.55, side: THREE.DoubleSide, flatShading: true }));
    ph.visible = false; grp.add(ph);
    const id = "cad_" + g.id; g.ids.push(id); g.cad = ps.length; total += ps.length;
    K.add(id, `${g.label} · CAD`, `${ps.length} part${ps.length === 1 ? "" : "s"} of the ${lib.car.name} from the parts library.`, grp, () => (cadBox[g.id] ? cadBox[g.id].getCenter(v3()) : null), g.color);
    cadMats[g.id] = ph.material;                                       // the clone K.add made: fading the group fades every mesh in it
    for (const p of ps) meshOf(p).then((m) => {
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(m.pos, 3)); geo.setIndex(new THREE.BufferAttribute(m.idx, 1));
      const Ms = placements(p), obj = Ms.length > 1 ? new THREE.InstancedMesh(geo, cadMats[g.id], Ms.length) : mesh(geo, cadMats[g.id]);
      if (Ms.length > 1) { Ms.forEach((A, i) => obj.setMatrixAt(i, new THREE.Matrix4().fromArray(A))); obj.instanceMatrix.needsUpdate = true; obj.computeBoundingBox(); obj.computeBoundingSphere(); }
      else { obj.matrixAutoUpdate = false; obj.matrix.fromArray(Ms[0]); }
      obj.userData.key = p.key; obj.name = p.name; grp.add(obj); grp.updateMatrixWorld(true);
      (cadBox[g.id] = cadBox[g.id] || new THREE.Box3()).expandByObject(obj);
      cadMeshes.set(p.key, obj); loaded++;
      if (loaded + failed === total) { K.reapply(); if (mode === "cad") K.refocus(); }
    }, () => { failed++; });
  }
  const groups = SUBS.filter((g) => g.ids.length).map((g) => ({ id: g.id, label: g.label, color: g.color, parts: () => g.ids, model: g.ids.filter((x) => !x.startsWith("cad_")).length, cad: g.cad }));
  // ---- a part picked in the library list: lit up in its subsystem
  let picked = null;
  const pickPart = (key) => {
    if (picked) { picked.material = picked.userData.mat; picked = null; }
    const obj = key && cadMeshes.get(key); if (!obj) return null;
    obj.userData.mat = obj.material; obj.material = pick; picked = obj;
    return obj;
  };
  let cur = null;
  const carName = lib ? lib.car.name : K.o.car === "ev" ? "CT-17 EV" : "CT-17 IC";
  return {
    view: [0.95, 0.85, 0.5], zoom: 0.78, quietLabels: true, still: true, groups,
    onHighlight(gid) { cur = gid; if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("lapsim:subsystem", { detail: { id: gid } })); },
    ui({ wrap }) {
      // the subsystem menu on the model itself: a compact list, open on a wide screen
      const box = document.createElement("div"); box.className = "v3-subs";
      const head = document.createElement("button"); head.type = "button"; head.className = "v3-subs-h";
      const list = document.createElement("div"); list.className = "v3-subs-l";
      const draw = () => {
        const g = groups.find((x) => x.id === cur);
        head.innerHTML = `<i style="--c:${g ? g.color : "#fff"}"></i><span>${g ? g.label : "Whole car"}</span><b>▾</b>`;
        list.replaceChildren(...[{ id: null, label: "Whole car", color: "#ffffff", model: groups.reduce((a, x) => a + x.model, 0), cad: groups.reduce((a, x) => a + x.cad, 0) }, ...groups].map((x) => {
          const b = document.createElement("button"); b.type = "button"; b.className = x.id === cur ? "on" : ""; b.style.setProperty("--c", x.color);
          b.innerHTML = `<i></i><span>${x.label}</span><small>${[x.model ? `${x.model} model` : "", x.cad ? `${x.cad} CAD` : ""].filter(Boolean).join(" · ")}</small>`;
          b.onclick = () => { box.classList.remove("open"); K.highlight(x.id); };
          return b; }));
      };
      head.onclick = () => box.classList.toggle("open");
      box.append(head, list); wrap.append(box); draw();
      const onSub = () => draw(), onPickSub = (e) => K.highlight(e.detail ? e.detail.id : null);
      window.addEventListener("lapsim:subsystem", onSub); window.addEventListener("lapsim:pick-subsystem", onPickSub);
      const onPart = (e) => { const obj = pickPart(e.detail && e.detail.key); if (obj) K.refocus([obj], 3); };
      window.addEventListener("lapsim:part", onPart);
      const gone = new MutationObserver(() => { if (!wrap.isConnected) { window.removeEventListener("lapsim:subsystem", onSub); window.removeEventListener("lapsim:pick-subsystem", onPickSub); window.removeEventListener("lapsim:part", onPart); gone.disconnect(); } });
      gone.observe(document.body, { childList: true, subtree: true });
    },
    update() {
      const g = groups.find((x) => x.id === cur);
      const cad = total ? (loaded + failed < total ? `CAD ${loaded} of ${total} loading` : `${loaded} CAD parts` + (failed ? `, ${failed} missing` : "")) : "";
      if (!g) return hudLine(`Full car · ${carName}`, `${groups.length} subsystems`, `${groups.reduce((a, x) => a + x.model, 0)} model parts`, cad, errs.length ? `${errs.length} studio${errs.length > 1 ? "s" : ""} not built` : "", "pick a subsystem");
      return hudLine(g.label, g.model ? `${g.model} model part${g.model === 1 ? "" : "s"}` : "", g.cad ? `${g.cad} CAD part${g.cad === 1 ? "" : "s"}` : "", "the rest of the car faded");
    },
    errors: errs,
  };
};

export const HAS = (id) => !!MODELS[id];
