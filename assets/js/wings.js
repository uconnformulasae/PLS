/* Wing designer: every wing element drawn where it sits on the car, to scale, and editable (section shape, chord,
   angle, position, slot to the element ahead, skin material), plus the endplates. Loaded after cfd3d.js.

   The design lives in WD (kept in this browser per car, and saved with a team design). It does not touch the lap
   simulation until "Use this wing in the full car simulation" writes the change into the aero inputs.
   Geometry is built here in the page (so the wing studio follows it at once); loads come from the bridge's
   panel method (wing_stack) and are then corrected for the finite span and the endplates. */
"use strict";

const WD = {
  wing: "front_wing", el: "F1", zone: null, speed: 15, ground: true, cache: {}, timer: 0,
  load() { if (!this._d) this._d = {}; if (!this._d[S.car]) { try { this._d[S.car] = JSON.parse(localStorage.getItem("lapsim.wings." + S.car) || "null") || { els: {}, plates: {} }; } catch (e) { this._d[S.car] = { els: {}, plates: {} }; } } return this._d[S.car]; },
  save() { const d = this.load(); for (const k of Object.keys(d.els)) if (!Object.keys(d.els[k]).length) delete d.els[k]; localStorage.setItem("lapsim.wings." + S.car, JSON.stringify(d)); },
  set(design) { if (!this._d) this._d = {}; this._d[S.car] = design || { els: {}, plates: {} }; this.save(); },
  edited() { const d = this.load(); return Object.keys(d.els).length + Object.keys(d.plates).length + Object.values(d.extra || {}).reduce((t, x) => t + x.length, 0) > 0; },
};
// Skins, plate materials and the resin they are laid up with come from assets/ws/core/composite.js (window.COMPOSITE,
// loaded by index.html): the team's carbon fabrics and cores, with masses that follow the resin and process chosen.
const CMP = () => window.COMPOSITE;
/* The resin and process the carbon is laid up with: one choice for the whole site, kept in this browser. */
function resinCtl() {
  const C = CMP(), r = C.getResin(), lam = C.laminate(r);
  const pick = (opts, v, k, label) => { const s = el("select", { "aria-label": label, onchange: () => C.setResin({ [k]: s.value }) }, Object.entries(opts).map(([id, o]) => el("option", { value: id }, o.name))); s.value = v; return s; };
  return el("div", { class: "ctl" }, el("label", {}, "Resin ", pick(C.RESINS, r.resin, "resin", "Resin")), el("label", {}, "Process ", pick(C.PROCESSES, r.process, "process", "Process")),
    el("span", { class: "muted" }, `${(100 * lam.Vf).toFixed(0)} % fibre by volume, laminate ${lam.rho} kg/m³. ${lam.resin.note}`));
}
window.addEventListener("lapsim:resin", () => { WD.cache = {}; for (const id of ["wingdesign", "endplates"]) { const c = CARDS.get(id); if (c && c.ctx.local) c.ctx.local(); } });
const wdBaseEls = () => { const e = GEO().wing_elements; return Array.isArray(e) ? e : []; };
const wdBase = (name) => wdBaseEls().find((e) => e.name === name);
const interp = (x, xs, ys) => { if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[ys.length - 1]; };
/* NACA 4-digit section, unit chord, upright, from the trailing edge over the top to the leading edge and back. */
function nacaUnit(code, n = 46) {
  code = String(code).toLowerCase().replace("naca", "").trim().padStart(4, "0");
  if (!/^\d{4}$/.test(code)) throw new Error(`"${code}" is not a NACA 4-digit code (for example 6412)`);
  const m = +code[0] / 100, p = +code[1] / 10, t = +code.slice(2) / 100, up = [], lo = [];
  for (let i = 0; i < n; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / (n - 1))), yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = m && p ? (x < p ? m / p ** 2 * (2 * p * x - x * x) : m / (1 - p) ** 2 * (1 - 2 * p + 2 * p * x - x * x)) : 0, dy = m && p ? (x < p ? 2 * m / p ** 2 * (p - x) : 2 * m / (1 - p) ** 2 * (p - x)) : 0, th = Math.atan(dy);
    up.push([x - yt * Math.sin(th), yc + yt * Math.cos(th)]); lo.push([x + yt * Math.sin(th), yc - yt * Math.cos(th)]); }
  return up.reverse().concat(lo.slice(1));
}
/* Pasted coordinates (Selig order: x y per line from the trailing edge over the top), scaled to unit chord. */
function pastedUnit(text) {
  const pts = String(text).split(/\n/).map((l) => l.replace(/,/g, " ").trim().split(/\s+/).map(Number)).filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1]) && Math.abs(c[0]) <= 1.5);
  if (pts.length < 12) throw new Error("paste at least 12 rows of x y coordinates (trailing edge, upper surface, leading edge, lower surface)");
  const x0 = Math.min(...pts.map((p) => p[0])), c = Math.max(...pts.map((p) => p[0])) - x0, le = pts.reduce((a, p, i) => (p[0] < pts[a][0] ? i : a), 0), y0 = pts[le][1];
  return pts.map((p) => [(p[0] - x0) / c, (p[1] - y0) / c]);
}
/* A unit section with its thickness and camber scaled. */
function scaleUnit(u, kt, kc) {
  if (Math.abs(kt - 1) < 1e-9 && Math.abs(kc - 1) < 1e-9) return u;
  const le = u.reduce((a, p, i) => (p[0] < u[a][0] ? i : a), 0), up = u.slice(0, le + 1).reverse(), lo = u.slice(le).concat([u[0]]);
  const ux = up.map((p) => p[0]), uy = up.map((p) => p[1]), lx = lo.map((p) => p[0]), ly = lo.map((p) => p[1]), n = 46, top = [], bot = [];
  for (let i = 0; i < n; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / (n - 1))), a = interp(x, ux, uy), b = interp(x, lx, ly), c = kc * 0.5 * (a + b), t = kt * (a - b);
    top.push([x, c + t / 2]); bot.push([x, c - t / 2]); }
  return top.reverse().concat(bot.slice(1));
}
/* One element as designed: its numbers, its unit section, and its outline on the car [m]. */
function wdEl(name) {
  const b = wdBase(name), d = WD.load().els[name] || {};
  const e = { name, wing: b.wing, chord: d.chord ?? b.chord, angle: d.angle ?? b.angle_deg, le: [b.le[0] + (d.dx || 0), b.le[1] + (d.dz || 0)], thick: d.thick ?? 1, camber: d.camber ?? 1,
    naca: d.naca || "", coords: d.coords || "", skin: CMP().skinKg(d), skinId: d.skinId || (typeof d.skin === "number" ? "custom" : "base"), inverted: b.inverted !== false, span: b.span, y: b.y, base: b, edited: Object.keys(d).length > 0 };
  let u; try { u = e.coords ? pastedUnit(e.coords) : e.naca ? nacaUnit(e.naca) : b.unit; } catch (err) { u = b.unit; e.error = err.message; }
  e.unit = scaleUnit(u, e.thick, e.camber);
  const a = e.angle * Math.PI / 180, ex = [Math.cos(a), Math.sin(a)], ez = [-Math.sin(a), Math.cos(a)], s = e.inverted ? -1 : 1;
  e.poly = e.unit.map(([x, y]) => [e.le[0] + e.chord * (x * ex[0] + s * y * ez[0]), e.le[1] + e.chord * (x * ex[1] + s * y * ez[1])]);
  e.te = e.poly[0];
  e.perimeter = e.poly.reduce((t, p, i) => t + Math.hypot(p[0] - e.poly[(i + 1) % e.poly.length][0], p[1] - e.poly[(i + 1) % e.poly.length][1]), 0);
  e.mass = e.perimeter * e.span * e.skin;
  return e;
}
const wdWingEls = (wing) => wdBaseEls().filter((e) => e.wing === wing).map((e) => wdEl(e.name));
function wdPatch(name, patch) {
  const d = WD.load(), b = wdBase(name), cur = Object.assign({}, d.els[name] || {}, patch);
  const same = { chord: b.chord, angle: b.angle_deg, dx: 0, dz: 0, thick: 1, camber: 1, naca: "", coords: "", skin: 1.0, skinId: "base" };
  for (const k of Object.keys(cur)) if (cur[k] == null || cur[k] === same[k] || (typeof cur[k] === "number" && Math.abs(cur[k] - same[k]) < 1e-9)) delete cur[k];
  d.els[name] = cur; WD.save(); WD.cache = {};
}
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1e-12))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
/* The slot between an element and the one ahead: the narrowest distance from the forward element's trailing edge. */
const wdSlot = (prev, e) => e.poly.reduce((m, p, i) => Math.min(m, segDist(prev.te, p, e.poly[(i + 1) % e.poly.length])), Infinity);
const wdZones = (wing) => ((GEO().wing_stacks || {}).zones || []).filter((z) => z.wing === wing);

/* Endplates: every plate of each wing, with every feature editable (position, size, thickness, angles, curves,
   louvres, footplate, material), plates added or removed. The CAD plates are GEO().wing_stacks.endplates; edits go
   in WD.plates[name], added plates in WD.extra[wing]. The outer plate sets how much of the 2-D lift a finite wing
   keeps (Hoerner's rule for the effective aspect ratio, AR (1 + 1.9 h / b), then lifting-line theory); its height
   counts as it stands up (cant), less what its louvres let out, plus a little for a footplate. */
const PLATE_FEATS = [
  // key, label, unit, scale (stored × scale = shown), default, min, max, step, group
  ["y", "From the centre line", "mm", 1e3, null, 20, 900, 1, "Position"],
  ["front", "Leading edge, behind the front axle", "mm", 1e3, null, -1200, 2400, 1, "Position"],
  ["bottom", "Bottom edge, above the ground", "mm", 1e3, null, 5, 1300, 1, "Position"],
  ["height", "Height", "mm", 1e3, null, 10, 800, 1, "Size"],
  ["length", "Length", "mm", 1e3, null, 20, 1200, 1, "Size"],
  ["thickness", "Thickness", "mm", 1e3, null, 0.2, 30, 0.1, "Size"],
  ["toe", "Toe, leading edge outboard", "deg", 1, 0, -15, 15, 0.5, "Angles"],
  ["cant", "Cant, top edge outboard", "deg", 1, 0, -30, 30, 0.5, "Angles"],
  ["sweep", "Sweep, top edge rearward", "deg", 1, 0, -40, 40, 1, "Angles"],
  ["rake", "Top edge rise toward the rear", "deg", 1, 0, -30, 30, 0.5, "Angles"],
  ["kick", "Trailing-edge kick outboard", "deg", 1, 0, -20, 20, 0.5, "Curves"],
  ["bow", "Bow (plan-view curve, outboard)", "mm", 1e3, 0, -60, 60, 1, "Curves"],
  ["radius", "Corner radius, top corners", "mm", 1e3, 0, 0, 200, 1, "Curves"],
  ["louvres", "Louvres (slots)", "", 1, 0, 0, 12, 1, "Details"],
  ["foot", "Footplate width, outboard", "mm", 1e3, 0, 0, 120, 1, "Details"],
];
const PLATE_GROUPS = ["Position", "Size", "Angles", "Curves", "Details"];
const wdPlateNames = (wing) => (wing === "rear_wing" ? ["Endplate"] : ["Inner endplate (by the nose)", "Middle endplate", "Outer endplate"]);
/* every plate of a wing, removed ones included (flag removed), sorted from the centre line out */
function wdPlatesAll(wing) {
  const D = WD.load(), base = (((GEO().wing_stacks || {}).endplates || {})[wing] || []), extra = ((D.extra || {})[wing]) || [];
  const list = base.map((p, i) => ({ p, e: D.plates[p.name] || {}, label: wdPlateNames(wing)[i] || p.name, added: false }))
    .concat(extra.map((p, i) => ({ p, e: p, label: `Added plate ${i + 1}`, added: true })));
  const els = wdWingEls(wing), xa = Math.min(...els.map((e) => Math.min(...e.poly.map((q) => q[0])))), xb = Math.max(...els.map((e) => Math.max(...e.poly.map((q) => q[0]))));
  return list.map(({ p, e, label, added }) => {
    const o = { name: p.name, label, base: p, added, removed: !!e.removed, material: e.material || p.material || "Carbon plate", edited: added || Object.keys(e).length > 0 };
    for (const [k, , , , d] of PLATE_FEATS) o[k] = e[k] ?? p[k] ?? d ?? 0;
    o.density = CMP().plateDensity(e.material || e.density != null ? e : { material: o.material });
    const sf = p.area && p.height && p.length ? Math.min(1, p.area / (p.height * p.length)) : 0.9, D2 = Math.PI / 180;
    o.slot = { w: 0.008, h: 0.5 * o.height };
    o.area = sf * o.height * (o.length + 0.5 * o.height * Math.abs(Math.tan(o.sweep * D2))) + 0.5 * o.length * o.length * Math.tan(o.rake * D2) * sf
      - 2 * (1 - Math.PI / 4) * o.radius * o.radius - o.louvres * o.slot.w * o.slot.h + o.foot * o.length;
    o.area = Math.max(0.002, o.area);
    o.mass = o.removed ? 0 : 2 * o.area * o.thickness * o.density;
    o.baseMass = added ? 0 : 2 * p.area * p.thickness * CMP().plateMats()["Carbon plate"];
    // the height the air sees: standing up (cant), less the louvres' leak, a little more for a footplate, and only the part of the chord it covers
    const cover = Math.min(1, o.length / Math.max(0.05, xb - xa));
    o.hEff = Math.max(0, o.height * Math.cos(o.cant * D2) * (1 - 0.035 * o.louvres) * cover + 0.3 * o.foot);
    // a plate turned to the air (toe, kick, bow) is a small wing of its own: its induced drag, as a drag area [m²], both sides
    const ARp = (o.height * o.height) / Math.max(1e-4, o.height * o.length), a = (2 * Math.PI * ARp) / (ARp + 2), alpha = (o.toe + 0.5 * o.kick) * D2 + (2 * o.bow) / Math.max(0.05, o.length) * 0.5;
    o.cdaToe = o.removed ? 0 : 2 * o.height * o.length * (a * alpha) ** 2 / (Math.PI * ARp);
    return o;
  }).sort((a, b) => a.y - b.y);
}
/* the plates on the car (not removed); the last is the outer plate */
const wdPlates = (wing) => wdPlatesAll(wing).filter((p) => !p.removed);
/* change one plate's numbers, CAD or added */
const wdPlatePatch = (wing, name, kv) => { const d = WD.load(), x = ((d.extra || {})[wing] || []).find((q) => q.name === name); if (x) Object.assign(x, kv); else d.plates[name] = Object.assign({}, d.plates[name] || {}, kv); WD.save(); WD.cache = {}; };
/* the plates' mass against the CAD's, both sides [kg] (removed plates count as taken off) */
const wdPlateMassChange = (wing) => wdPlatesAll(wing).reduce((t, p) => t + p.mass - p.baseMass, 0);
/* A plate's side outline in its own frame (u rearward from the bottom of the leading edge, v up), corner radii
   filleted, and its louvre slots, for the editor's drawing and the 3-D model. */
function wdPlateOutline(o, seg = 8) {
  const D2 = Math.PI / 180, L = o.length, h = o.height, sw = h * Math.tan(o.sweep * D2), rk = L * Math.tan(o.rake * D2);
  const pts = [[0, 0], [L, 0], [L + sw, h + rk], [sw, h]], rad = [0, 0, o.radius, o.radius], out = [];
  pts.forEach((p, i) => { const r = rad[i]; if (!r) { out.push(p); return; }
    const a = pts[(i + 3) % 4], b = pts[(i + 1) % 4], ua = [a[0] - p[0], a[1] - p[1]], ub = [b[0] - p[0], b[1] - p[1]], la = Math.hypot(...ua), lb = Math.hypot(...ub);
    const na = [ua[0] / la, ua[1] / la], nb = [ub[0] / lb, ub[1] / lb], ang = Math.acos(Math.max(-1, Math.min(1, na[0] * nb[0] + na[1] * nb[1]))), t = Math.min(r / Math.tan(ang / 2), 0.45 * la, 0.45 * lb);
    const A = [p[0] + na[0] * t, p[1] + na[1] * t], B = [p[0] + nb[0] * t, p[1] + nb[1] * t];
    for (let k = 0; k <= seg; k++) { const s = k / seg, q = [(1 - s) * (1 - s), 2 * s * (1 - s), s * s]; out.push([q[0] * A[0] + q[1] * p[0] + q[2] * B[0], q[0] * A[1] + q[1] * p[1] + q[2] * B[1]]); } });
  const slots = []; for (let k = 0; k < o.louvres; k++) { const u = L * (0.55 + 0.35 * (o.louvres > 1 ? k / (o.louvres - 1) : 0.5)), v0 = h * 0.3, v1 = v0 + o.slot.h * 0.9;
    slots.push([[u, v0], [u + o.slot.w, v0], [u + o.slot.w + (v1 - v0) * Math.tan(o.sweep * D2), v1], [u + (v1 - v0) * Math.tan(o.sweep * D2), v1]]); }
  return { outline: out, slots };
}
/* outboard offset of the plate's centre plane at u along it [m]: bow (a parabola) and the trailing-edge kick over the last third */
const wdPlateBend = (o, u) => { const L = o.length, f = Math.max(0, Math.min(1, u / L)); return o.bow * 4 * f * (1 - f) + Math.max(0, u - 0.67 * L) * Math.tan(o.kick * Math.PI / 180); };
function wdFinite(wing, design = true) {
  const els = design ? wdWingEls(wing) : wdBaseEls().filter((e) => e.wing === wing).map((b) => ({ chord: b.chord, y: b.y, span: b.span }));
  const b = 2 * Math.max(...els.map((e) => e.y[1])), S = els.reduce((t, e) => t + e.chord * e.span, 0), AR = b * b / S;
  const base = (((GEO().wing_stacks || {}).endplates || {})[wing] || []), plates = design ? wdPlates(wing) : [], outer = design ? plates[plates.length - 1] : base[base.length - 1];
  const h = outer ? (design ? outer.hEff : outer.height) : 0, ARe = AR * (1 + 1.9 * h / b);
  return { span: b, area: S, AR, ARe, keep: ARe / (ARe + 2), h, cdaToe: design ? plates.reduce((t, p) => t + p.cdaToe, 0) : 0 };
}

// ------------------------------------------------------------------ the designer card
V("aero", "wingdesign", "Wing designer", "Every element where it sits on the car, to scale. Drag a leading edge to move an element, or change its section, chord, angle, slot and skin. The loads and the wing studio follow.", (b, ctx) => {
  const els0 = wdBaseEls(); if (!els0.length || !els0[0].le) throw new Error("the wing sections are not in this build: they come from export_wings.py in the team's research folder (fsae_lapsim/web/), copied to assets/py/wing_sections.json");
  const rho = GEO().air_density || 1.12, holder = el("div"), ctl = el("div", { class: "ctl" }), form = el("div"), out = el("div"), est = el("div");
  if (!wdBase(WD.el) || wdBase(WD.el).wing !== WD.wing) WD.el = wdBaseEls().find((e) => e.wing === WD.wing).name;
  let ed;
  const zones = () => wdZones(WD.wing), zoneOf = () => { const zs = zones(); let k = zs.findIndex((z) => z.elements.includes(WD.el) && z.elements.length > 1); if (k < 0) k = zs.findIndex((z) => z.elements.includes(WD.el)); return Math.max(0, WD.zone != null && zs[WD.zone] && zs[WD.zone].elements.includes(WD.el) ? WD.zone : k); };
  const after = (redrawForm = true) => { ed.draw(); if (redrawForm) drawForm(); clearTimeout(WD.timer); WD.timer = setTimeout(solve, 550); const p = CARDS.get("endplates"); if (p && p.ctx.local) p.ctx.local(); };
  const build = () => {
    ed = viewEditor({
      views: [{ title: `${WD.wing === "front_wing" ? "Front" : "Rear"} wing, side view, to scale (front of the car on the left). Drag a leading edge to move its element.`, ax: [0, 2], sign: [1, 1], names: ["x", "z"] }],
      points: () => wdWingEls(WD.wing).map((e) => ({ id: e.name, p: [e.le[0], 0, e.le[1]], label: `${e.name} leading edge`, color: e.edited ? "#eb6834" : "#2a78d6" })),
      segs: () => { const o = [];
        wdWingEls(WD.wing).forEach((e, k) => { const c = e.name === WD.el ? "#eb6834" : PAL[k % PAL.length]; e.poly.forEach((p, i) => { const q = e.poly[(i + 1) % e.poly.length]; o.push({ a: [p[0], 0, p[1]], b: [q[0], 0, q[1]], color: c, w: e.name === WD.el ? 2.6 : 1.8, pick: e.name }); });
          if (e.edited) e.base.unit && wdBaseOutline(e.base).forEach((p, i, arr) => { const q = arr[(i + 1) % arr.length]; o.push({ a: [p[0], 0, p[1]], b: [q[0], 0, q[1]], color: "#b9c0cc", w: 1, dash: true, nofit: true }); }); });
        return o; },
      extent: () => (WD.wing === "front_wing" ? [[-0.95, 0, 0], [-0.2, 0, 0.45]] : [[1.2, 0, 0.7], [2.05, 0, 1.22]]),
      decor: (v, proj, px) => (WD.wing === "front_wing" ? `<line x1="-99999" x2="99999" y1="0" y2="0" stroke="#7a859c" stroke-width="${1.4 * px}"/><text x="${proj([-0.94, 0, 0])[0]}" y="${-6 * px}" font-size="${11 * px}" class="lbl">ground</text>` : ""),
      selected: WD.el,
      onMove: (id, p) => { const bs = wdBase(id); wdPatch(id, { dx: +(p[0] - bs.le[0]).toFixed(5), dz: +(Math.max(0.01 - 0, p[2]) - bs.le[1]).toFixed(5) }); WD.el = id; after(); },
      onSelect: (id) => { WD.el = id; WD.zone = null; drawCtl(); drawForm(); ed.draw(); show(); },
      onPick: (id) => { WD.el = id; WD.zone = null; ed.select(id); },
    });
    holder.replaceChildren(ed.node);
  };
  const drawCtl = () => {
    const zs = zones(), zsel = el("select", { "aria-label": "Stretch of span", onchange: () => { WD.zone = +zsel.value; if (!zs[WD.zone].elements.includes(WD.el)) WD.el = zs[WD.zone].elements[0]; drawCtl(); drawForm(); ed.select(WD.el); solve(); } },
      zs.map((z, k) => el("option", { value: k }, `${(z.y[0] * 1e3).toFixed(0)} to ${(z.y[1] * 1e3).toFixed(0)} mm from the centre line: ${z.elements.join(" + ")}`))); zsel.value = zoneOf();
    ctl.replaceChildren(el("div", { class: "seg light" }, [["front_wing", "Front wing"], ["rear_wing", "Rear wing"]].map(([w, n]) => el("button", { class: WD.wing === w ? "on" : "", onclick: () => { WD.wing = w; WD.zone = null; WD.el = wdBaseEls().find((e) => e.wing === w).name; build(); drawCtl(); drawForm(); solve(); } }, n))),
      el("div", { class: "seg light" }, wdBaseEls().filter((e) => e.wing === WD.wing).map((e) => el("button", { class: WD.el === e.name ? "on" : "", onclick: () => ed.select(e.name) }, e.name))), el("label", {}, "Solve the stretch ", zsel),
      el("label", {}, "speed [m/s] ", numIn(WD.speed, (v) => { WD.speed = v; WD.cache = {}; solve(); }, { min: 1, max: 60, style: "width:70px" })),
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: WD.ground, onchange: (e) => { WD.ground = e.target.checked; WD.cache = {}; solve(); } }), "Ground"),
      el("button", { class: "btn small", onclick: () => ed.fit() }, "Fit view"),
      el("button", { class: "btn small", onclick: () => { if (!confirm("Put every wing element and endplate back to the CAD?")) return; WD.set(null); WD.cache = {}; build(); drawForm(); after(false); } }, "Reset the wings"));
  };
  const drawForm = () => {
    const e = wdEl(WD.el), all = wdWingEls(WD.wing), k = all.findIndex((x) => x.name === WD.el), prev = k > 0 ? all[k - 1] : null, bs = e.base;
    const f = (label, value, unit, on, attrs = {}) => el("label", {}, label, numIn(value, on, Object.assign({ style: "width:100%" }, attrs)), el("span", { class: "u" }, unit));
    const sec = el("input", { type: "text", value: e.naca, placeholder: "CAD section", "aria-label": "NACA code", style: "text-align:left" }); sec.addEventListener("change", () => { try { if (sec.value.trim()) nacaUnit(sec.value); wdPatch(e.name, { naca: sec.value.trim(), coords: "" }); after(); } catch (err) { alert(err.message); sec.value = e.naca; } });
    const sk = CMP().skins(), skin = el("select", { "aria-label": "Skin", onchange: () => { wdPatch(e.name, { skinId: skin.value, skin: null }); after(); } },
      (e.skinId === "custom" ? [el("option", { value: "custom" }, `Saved earlier (${e.skin} kg/m²)`)] : []).concat(Object.entries(sk).map(([id, s]) => el("option", { value: id, title: s.check || "" }, `${s.name} (${s.kg} kg/m²)` + (s.check ? " *" : ""))))); skin.value = e.skinId;
    const paste = el("textarea", { rows: 3, placeholder: "Or paste a section's coordinates: x y on each line, from the trailing edge over the upper surface, round the leading edge and back (a Selig .dat file).", style: "width:100%;font:12px var(--mono)" }); paste.value = e.coords;
    form.replaceChildren(el("div", { class: "sub", style: "margin-top:8px" }, el("b", {}, `${e.name}`), ` · ${e.wing === "front_wing" ? "front wing" : "rear wing"} · runs ${(e.y[0] * 1e3).toFixed(0)} to ${(e.y[1] * 1e3).toFixed(0)} mm from the centre line, each side` + (e.edited ? " · changed from the CAD (dashed outline)" : "") + (e.error ? " · " + e.error : "")),
      el("div", { class: "dform wform" },
        f("Chord", +(e.chord * 1e3).toFixed(1), "mm", (v) => { if (v > 5) { wdPatch(e.name, { chord: v / 1e3 }); after(); } }, { min: 10 }),
        f("Angle, trailing edge up", +e.angle.toFixed(2), "deg", (v) => { wdPatch(e.name, { angle: v }); after(); }, { min: -20, max: 85, step: 0.5 }),
        f("Thickness", +(100 * e.thick).toFixed(0), "% of the section's", (v) => { if (v > 5) { wdPatch(e.name, { thick: v / 100 }); after(); } }, { min: 20, max: 300, step: 5 }),
        f("Camber", +(100 * e.camber).toFixed(0), "% of the section's", (v) => { wdPatch(e.name, { camber: v / 100 }); after(); }, { min: 0, max: 300, step: 5 }),
        f("Leading edge, behind the front axle", +(e.le[0] * 1e3).toFixed(1), "mm", (v) => { wdPatch(e.name, { dx: v / 1e3 - bs.le[0] }); after(); }),
        f("Leading edge, above the ground", +(e.le[1] * 1e3).toFixed(1), "mm", (v) => { wdPatch(e.name, { dz: v / 1e3 - bs.le[1] }); after(); }, { min: 5 }),
        prev ? f(`Leading edge ahead of ${prev.name}'s trailing edge (overlap)`, +((prev.te[0] - e.le[0]) * 1e3).toFixed(1), "mm", (v) => { wdPatch(e.name, { dx: prev.te[0] - v / 1e3 - bs.le[0] }); after(); }) : null,
        prev ? f(`Leading edge above ${prev.name}'s trailing edge`, +((e.le[1] - prev.te[1]) * 1e3).toFixed(1), "mm", (v) => { wdPatch(e.name, { dz: prev.te[1] + v / 1e3 - bs.le[1] }); after(); }) : null,
        el("label", {}, "Section: NACA code", sec, el("span", { class: "u" }, "")), el("label", {}, "Skin", skin, el("span", { class: "u" }, sk[e.skinId]?.check ? "* " + sk[e.skinId].check : ""))), resinCtl(),
      el("details", {}, el("summary", { class: "muted", style: "cursor:pointer" }, "Use another section's coordinates"), paste, el("div", { class: "ctl" }, el("button", { class: "btn small", onclick: () => { try { if (paste.value.trim()) pastedUnit(paste.value); wdPatch(e.name, { coords: paste.value.trim(), naca: "" }); after(); } catch (err) { alert(err.message); } } }, "Use these coordinates"))),
      el("div", { class: "kpis", style: "margin-top:8px" }, prev ? tile(`Slot between ${prev.name} and ${e.name}`, (wdSlot(prev, e) * 1e3).toFixed(1), "mm", "narrowest gap at the forward element's trailing edge") : null,
        tile("Skin mass, both sides of the car", e.mass.toFixed(2), "kg", `${(e.perimeter * 1e3).toFixed(0)} mm round the section × ${(e.span * 1e3).toFixed(0)} mm of span`),
        tile("Lowest point above the ground", (Math.min(...e.poly.map((p) => p[1])) * 1e3).toFixed(0), "mm"),
        el("div", { class: "kpi" }, el("div", { class: "k" }, "This element"), el("div", { class: "d" }, el("button", { class: "btn small", onclick: () => { const d = WD.load(); delete d.els[e.name]; WD.save(); WD.cache = {}; after(); } }, "Back to the CAD")))));
  };
  const key = (zi) => JSON.stringify([WD.wing, zi, WD.speed, WD.ground, WD.load().els]);
  const stack = async (zi) => {
    const z = zones()[zi], els = z.elements.map(wdEl);
    if (!WD.edited() && WD.speed === 15 && WD.ground && z.result) return z.result;
    if (WD.cache[key(zi)]) return WD.cache[key(zi)];
    const r = await call("wing_stack", [z.elements, WD.speed, rho, null, 0, WD.ground, els.map((e) => e.poly), els.map((e) => e.chord)]);
    return (WD.cache[key(zi)] = r);
  };
  const solve = async () => { try { if (WD.edited() || WD.speed !== 15 || !WD.ground) setStatus("Solving the wing…", "busy"); await show(); if ($("#dot").classList.contains("busy")) setStatus("Wing solved.", "ok"); } catch (e) { out.replaceChildren(el("div", { class: "err" }, "The wing could not be solved: " + (e.message || e))); setStatus("The wing could not be solved: " + (e.message || e), "err"); } };
  const show = async () => {
    const zi = zoneOf(), z = zones()[zi], r = await stack(zi), cp = plotDiv(), q = 0.5 * rho * WD.speed ** 2;
    out.replaceChildren(el("div", { class: "sub", style: "margin-top:10px" }, `Loads on ${z.elements.join(" + ")} solved together` + (WD.ground && WD.wing === "front_wing" ? ", in ground effect" : "") + ` at ${WD.speed} m/s`),
      el("div", { class: "kpis" }, tile("Downforce of the stack", fmt(r.downforce_N_per_m, 3), "N per m of span"), tile("Lift coefficient on the total chord", fmt(r.cl_on_total_chord, 3), "", `total chord ${fmt(r.total_chord_mm, 3)} mm`),
        ...r.elements.map((e) => tile(`${e.name}: share of the load`, (100 * e.downforce_N_per_m / r.downforce_N_per_m).toFixed(0), "%", `${fmt(e.downforce_N_per_m, 3)} N/m · lowest pressure coefficient ${fmt(Math.max(e.min_cp, -99), 3)}`))),
      el("div", { class: "sub" }, "Pressure along each element (suction up; axis cut at -10)"), cp);
    plot(cp, r.elements.map((e, i) => ({ x: e.cp_x.map((v) => v * 1e3), y: e.cp, mode: "lines", name: e.name, line: { width: 2, color: e.name === WD.el ? "#eb6834" : PAL[i % PAL.length] }, hovertemplate: e.name + ": Cp %{y:.2f}<extra></extra>" })),
      { hovermode: "closest", xaxis: { title: "x behind the front axle [mm]" }, yaxis: { title: "pressure coefficient", range: [1.2, -10] } });
    // whole wing: strips, then the finite-span and endplate correction, next to the 3-D CFD run
    const rows = [];
    for (const wing of ["front_wing", "rear_wing"]) {
      const zs = wdZones(wing); let now = 0, base = 0;
      for (let k = 0; k < zs.length; k++) { base += zs[k].result.downforce_N_per_m * (WD.speed / 15) ** 2 * zs[k].width; now += (wing === WD.wing ? (await stack(k)).downforce_N_per_m : (WD.edited() ? (await stackOf(wing, k)).downforce_N_per_m : zs[k].result.downforce_N_per_m * (WD.speed / 15) ** 2)) * zs[k].width; }
      const f1 = wdFinite(wing, true), f0 = wdFinite(wing, false);
      rows.push({ wing, strip: now, est: now * f1.keep, estBase: base * f0.keep, keep: f1.keep });
    }
    WD.last = rows;
    let cfd = null; try { const bs = await getJSON("assets/data/cfd/base.json"), t = bs.group_table, gi = t.columns.indexOf("group"), di = t.columns.findIndex((c) => c.startsWith("downforce")); cfd = { speed: bs.speed, front_wing: t.rows.find((x) => x[gi] === "front_wing")[di], rear_wing: t.rows.find((x) => x[gi] === "rear_wing")[di] }; } catch (e) { cfd = null; }
    est.replaceChildren(el("div", { class: "sub", style: "margin-top:10px" }, "Whole wing at this speed"),
      table({ columns: ["wing", "2-D strips [N]", "kept by a wing of this span and endplates [%]", "3-D estimate [N]", "CAD wing, same estimate [N]", "change [%]", cfd ? `3-D CFD run scaled to ${WD.speed} m/s [N]` : ""],
        rows: rows.map((x) => [x.wing === "front_wing" ? "Front wing" : "Rear wing", +x.strip.toFixed(0), +(100 * x.keep).toFixed(0), +x.est.toFixed(0), +x.estBase.toFixed(0), +(100 * (x.est / x.estBase - 1)).toFixed(1), cfd ? +(cfd[x.wing] * (WD.speed / cfd.speed) ** 2).toFixed(0) : null]) }),
      el("div", { class: "ctl", style: "margin-top:8px" }, el("button", { class: "btn navy", title: "Scale each wing's downforce and induced drag in the car's aero inputs by the change computed here, and add the mass change", onclick: useInCar }, "Use this wing in the full car simulation"),
        el("span", { class: "muted" }, WD.edited() ? "Writes the change into the car's aero inputs; then press Run simulation." : "The wings are as in the CAD: nothing to apply.")));
  };
  const stackOf = async (wing, k) => { const z = wdZones(wing)[k], els = z.elements.map(wdEl), kk = JSON.stringify([wing, k, WD.speed, WD.ground, WD.load().els]);
    if (!WD.cache[kk]) WD.cache[kk] = await call("wing_stack", [z.elements, WD.speed, rho, null, 0, WD.ground, els.map((e) => e.poly), els.map((e) => e.chord)]); return WD.cache[kk]; };
  const useInCar = () => {
    if (!WD.last) return;
    const lines = [];
    for (const x of WD.last) { const k = `vehicle:aero.components.${x.wing}.`, ratio = x.est / x.estBase, f1 = wdFinite(x.wing, true), f0 = wdFinite(x.wing, false);
      const ind = (inputOf(k + "induced_drag") || {}).value ?? 0.5, ms = inputOf(k + "mass");
      // k_lift / k_drag act after the coast-down calibration, so the car's total downforce and drag move with the wing
      setOv(k + "k_lift", +ratio.toPrecision(6), { quiet: true }); setOv(k + "k_drag", +(1 - ind + ind * ratio * ratio * f0.ARe / f1.ARe).toPrecision(6), { quiet: true }); lines.push(`${x.wing.replace("_", " ")}: downforce × ${ratio.toFixed(3)}`);
      const dm = wdWingEls(x.wing).reduce((t, e) => t + e.mass - e.base.span * wdBaseOutlinePerimeter(e.base) * 1.0, 0) + wdPlateMassChange(x.wing);
      if (ms && ms.value != null && Math.abs(dm) > 1e-3) { setOv(k + "mass", +(ms.value + dm).toFixed(4), { quiet: true }); lines.push(`${x.wing.replace("_", " ")}: mass ${dm > 0 ? "+" : ""}${dm.toFixed(2)} kg`); } }
    pending(); alert(lines.length ? "Written into the car's aero inputs:\n" + lines.join("\n") + "\n\nPress Run simulation to see what it does to the lap." : "Nothing changed.");
  };
  ctx.local = () => { ed.draw(); drawForm(); };
  ctx.resolve = solve;
  build(); drawCtl(); drawForm(); b.append(ctl, holder, form, out, est,
    el("div", { class: "note warn" }, "What to trust: the shapes, sizes and positions are the wing CAD, to scale. The loads come from a two-dimensional method with no viscosity, so nothing stalls and every slot works perfectly; the 3-D estimate then applies the span and endplate correction, and still sits above the CFD run. Use the change between two designs, not the absolute load. Wing elements are hollow skins here: the mass is skin area times the skin's mass per square metre, without ribs, spars or mounts."));
  show().catch((e) => out.replaceChildren(el("div", { class: "err" }, String(e.message || e))));
}, { wide: true });
/* The CAD outline of an element (for the dashed "before" shape) and its perimeter per metre of chord line. */
function wdBaseOutline(b) { const a = b.angle_deg * Math.PI / 180, ex = [Math.cos(a), Math.sin(a)], ez = [-Math.sin(a), Math.cos(a)], s = b.inverted !== false ? -1 : 1; return b.unit.map(([x, y]) => [b.le[0] + b.chord * (x * ex[0] + s * y * ez[0]), b.le[1] + b.chord * (x * ex[1] + s * y * ez[1])]); }
function wdBaseOutlinePerimeter(b) { const p = wdBaseOutline(b); return p.reduce((t, q, i) => t + Math.hypot(q[0] - p[(i + 1) % p.length][0], q[1] - p[(i + 1) % p.length][1]), 0); }

// ------------------------------------------------------------------ endplates
/* The plates of one wing drawn three ways (side, from above, from the front) and every feature of the picked plate
   in a form; plates can be added and removed. Changes reach the wing designer's loads, the wing studio and the 3-D model. */
function wdPlateViews(wing, pick) {
  const all = wdPlatesAll(wing).filter((p) => !p.removed), els = wdWingEls(wing), D2 = Math.PI / 180, W = 300, H = 190, pad = 14;
  const col = (p) => (p.name === pick ? "#ee6921" : "#7fb0ff");
  const view = (title, shapes, note) => {
    const xs = shapes.flatMap((s) => s.pts.map((q) => q[0])), ys = shapes.flatMap((s) => s.pts.map((q) => q[1]));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min((W - 2 * pad) / ((x1 - x0) || 1), (H - 2 * pad - 14) / ((y1 - y0) || 1));
    const P = (q) => `${(pad + (q[0] - x0) * k).toFixed(1)},${(H - pad - (q[1] - y0) * k).toFixed(1)}`;
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "ep-view", role: "img", "aria-label": title });
    for (const sh of shapes) s.append(svg(sh.closed ? "polygon" : "polyline", { points: sh.pts.map(P).join(" "), fill: sh.fill || "none", stroke: sh.stroke || "none", "stroke-width": sh.w || 1.5, "stroke-dasharray": sh.dash || "", "stroke-linejoin": "round" }));
    const t = svg("text", { x: pad, y: 14, class: "ep-title" }); t.textContent = title; s.append(t);
    if (note) { const n = svg("text", { x: W - pad, y: 14, class: "ep-note", "text-anchor": "end" }); n.textContent = note; s.append(n); }
    return s;
  };
  // side: x rearward, z up; the wing's elements faint behind the plates
  const side = els.map((e) => ({ pts: e.poly.map(([x, z]) => [-x, z]), closed: true, fill: "rgba(201,214,238,.12)", stroke: "rgba(201,214,238,.35)", w: 1 }));
  for (const p of all) { const o = wdPlateOutline(p); side.push({ pts: o.outline.map(([u, v]) => [-(p.front + u), p.bottom + v]), closed: true, fill: p.name === pick ? "rgba(238,105,33,.22)" : "rgba(127,176,255,.12)", stroke: col(p), w: p.name === pick ? 2 : 1.2 });
    o.slots.forEach((sl) => side.push({ pts: sl.map(([u, v]) => [-(p.front + u), p.bottom + v]), closed: true, fill: "#000e2f", stroke: col(p), w: 0.8 })); }
  side.push({ pts: [[-Math.max(...all.map((p) => p.front + p.length), 0.1) - 0.05, 0], [-Math.min(...all.map((p) => p.front), 0) + 0.05, 0]], stroke: "rgba(201,214,238,.35)", w: 1, dash: "4 3" });
  // from above: x rearward (down the page), y out from the centre line; one side of the car
  const top = els.map((e) => { const xa = Math.min(...e.poly.map((q) => q[0])), xb = Math.max(...e.poly.map((q) => q[0])); return { pts: [[e.y[0], -xa], [e.y[1], -xa], [e.y[1], -xb], [e.y[0], -xb]], closed: true, fill: "rgba(201,214,238,.1)", stroke: "rgba(201,214,238,.3)", w: 1 }; });
  for (const p of all) { const pts = []; for (let i = 0; i <= 16; i++) { const u = (i / 16) * p.length; pts.push([p.y + wdPlateBend(p, u) - u * Math.tan(p.toe * D2), -(p.front + u)]); }
    top.push({ pts, stroke: col(p), w: Math.max(1.5, p.thickness * 400) }); }
  top.push({ pts: [[0, -Math.min(...all.map((p) => p.front)) + 0.02], [0, -Math.max(...all.map((p) => p.front + p.length)) - 0.02]], stroke: "rgba(201,214,238,.4)", w: 1, dash: "4 3" });
  // from the front: y out, z up
  const front = els.map((e) => { const za = Math.min(...e.poly.map((q) => q[1])), zb = Math.max(...e.poly.map((q) => q[1])); return { pts: [[e.y[0], za], [e.y[1], za], [e.y[1], zb], [e.y[0], zb]], closed: true, fill: "rgba(201,214,238,.1)", stroke: "rgba(201,214,238,.3)", w: 1 }; });
  for (const p of all) { const tp = p.height * Math.tan(p.cant * D2); front.push({ pts: [[p.y, p.bottom], [p.y + tp, p.bottom + p.height]], stroke: col(p), w: Math.max(1.5, p.thickness * 400) });
    if (p.foot > 0) front.push({ pts: [[p.y, p.bottom], [p.y + p.foot, p.bottom]], stroke: col(p), w: 2 }); }
  front.push({ pts: [[0, 0], [Math.max(...all.map((p) => p.y + p.foot + Math.abs(p.height * Math.tan(p.cant * D2)))) + 0.03, 0]], stroke: "rgba(201,214,238,.35)", w: 1, dash: "4 3" });
  return el("div", { class: "ep-views" }, view("SIDE · FRONT OF THE CAR ON THE RIGHT", side), view("FROM ABOVE · CENTRE LINE ON THE LEFT", top, "front ↑"), view("FROM THE FRONT · ONE SIDE", front, "ground - - -"));
}
V("aero", "endplates", "Endplates", "Every feature of every plate: how many, where, how big and thick, what they are made of, their angles (toe, cant, sweep, rake), their curves (bow, kick, corner radius), louvres and footplates. The outer plate decides how much of the section's downforce the finite wing keeps.", (b, ctx) => {
  need(GEO().wing_stacks); const wrap = el("div"); b.append(wrap);
  const resolve = () => { const c = CARDS.get("wingdesign"); if (c && c.ctx.resolve) c.ctx.resolve(); };
  WD.pwing = WD.pwing || "front_wing";
  const D = () => WD.load();
  const done = () => { WD.save(); WD.cache = {}; ctx.local(); resolve(); };
  const patch = (p, kv) => { const d = D(); if (p.added) { const x = (d.extra[WD.pwing] || []).find((q) => q.name === p.name); if (x) Object.assign(x, kv); } else d.plates[p.name] = Object.assign({}, d.plates[p.name] || {}, kv);
    for (const tgt of [p.added ? (d.extra[WD.pwing] || []).find((q) => q.name === p.name) : d.plates[p.name]]) if (tgt) for (const k of Object.keys(kv)) if (kv[k] === undefined) delete tgt[k];
    done(); };
  const addPlate = () => { const d = D(), on = wdPlates(WD.pwing), o = on[on.length - 1] || wdPlatesAll(WD.pwing)[0]; if (!o) return;
    d.extra = d.extra || {}; const list = (d.extra[WD.pwing] = d.extra[WD.pwing] || []), name = `${WD.pwing === "front_wing" ? "fw" : "rw"}_added_${Date.now().toString(36)}`;
    const ins = on.length > 1 ? (on[on.length - 2].y + o.y) / 2 : o.y * 0.6;
    list.push({ name, y: +ins.toFixed(4), front: o.front, bottom: o.bottom, height: o.height, length: o.length, thickness: o.thickness, area: o.height * o.length * 0.9, material: o.material }); WD.plate = name; done(); };
  const removePlate = (p) => { const d = D(); if (p.added) d.extra[WD.pwing] = (d.extra[WD.pwing] || []).filter((q) => q.name !== p.name); else d.plates[p.name] = Object.assign({}, d.plates[p.name] || {}, { removed: true }); WD.plate = null; done(); };
  const restore = (p) => { const d = D(); if (d.plates[p.name]) { delete d.plates[p.name].removed; if (!Object.keys(d.plates[p.name]).length) delete d.plates[p.name]; } WD.plate = p.name; done(); };
  ctx.local = () => {
    const wing = WD.pwing, all = wdPlatesAll(wing), on = all.filter((p) => !p.removed);
    if (!all.find((p) => p.name === WD.plate && !p.removed)) WD.plate = (on[on.length - 1] || {}).name || null;
    const p = all.find((x) => x.name === WD.plate), f1 = wdFinite(wing, true), f0 = wdFinite(wing, false), q15 = 0.5 * (GEO().air_density || 1.12) * 15 ** 2;
    const wingSeg = el("div", { class: "seg light" }, [["front_wing", "Front wing"], ["rear_wing", "Rear wing"]].map(([w, n]) => el("button", { class: wing === w ? "on" : "", onclick: () => { WD.pwing = w; WD.plate = null; ctx.local(); } }, n)));
    const chips = el("div", { class: "ep-chips" }, all.map((x) => el("button", { class: "ep-chip" + (x.name === WD.plate ? " on" : "") + (x.removed ? " off" : "") + (x.edited && !x.removed ? " ed" : ""),
      title: x.removed ? "Removed: press to put it back" : "Edit this plate", onclick: () => (x.removed ? restore(x) : ((WD.plate = x.name), ctx.local())) }, x.label, el("small", {}, x.removed ? "removed" : `${(x.y * 1e3).toFixed(0)} mm out`))),
      el("button", { class: "btn small", onclick: addPlate, title: "A new plate between the outer two (each side of the car)" }, "+ Add a plate"));
    let form = el("p", { class: "muted" }, "This wing has no plates on: add one, or press a removed plate to put it back.");
    if (p) {
      const groups = PLATE_GROUPS.map((g) => el("fieldset", { class: "ep-group" }, el("legend", {}, g), el("div", { class: "dform" },
        PLATE_FEATS.filter((f) => f[8] === g).map(([k, lab, unit, sc, , mn, mx, st]) => el("label", {}, lab,
          numIn(+(p[k] * sc).toFixed(st < 1 ? 1 : 0), (v) => patch(p, { [k]: k === "louvres" ? Math.round(v) / sc : v / sc }), { min: mn, max: mx, step: st, style: "width:100%", "aria-label": `${p.label}: ${lab}` }), el("span", { class: "u" }, unit))))));
      const pm = CMP().plateMats(), matSel = el("select", { "aria-label": p.label + " material", onchange: () => patch(p, { material: matSel.value, density: undefined }) }, Object.keys(pm).map((m) => el("option", { value: m }, m))); matSel.value = p.material;
      groups.push(el("fieldset", { class: "ep-group" }, el("legend", {}, "Material"), el("div", { class: "dform" }, el("label", {}, "Material", matSel, el("span", { class: "u" }, "")),
        el("label", {}, "Density", numIn(Math.round(p.density), (v) => v > 10 && patch(p, { density: v }), { min: 20, style: "width:100%" }), el("span", { class: "u" }, "kg/m³")))));
      form = el("div", {}, el("div", { class: "sub", style: "margin-top:8px" }, el("b", {}, p.label), ` · ${p.added ? "added" : "from the CAD"}${p.edited && !p.added ? " · changed" : ""} · one face ${(p.area * 1e4).toFixed(0)} cm² · ${p.mass.toFixed(3)} kg the pair`),
        el("div", { class: "ep-groups" }, groups),
        el("div", { class: "ctl" }, p.edited && !p.added ? el("button", { class: "btn small", onclick: () => { const d = D(); delete d.plates[p.name]; done(); } }, "Back to the CAD") : null,
          el("button", { class: "btn small", onclick: () => removePlate(p) }, p.added ? "Delete this plate" : "Remove this plate")));
    }
    const rows = on.map((x) => [x.label, +(x.y * 1e3).toFixed(0), +(x.height * 1e3).toFixed(0), +(x.length * 1e3).toFixed(0), +(x.thickness * 1e3).toFixed(1), +x.toe.toFixed(1), +x.cant.toFixed(1), x.louvres, x.material, +x.mass.toFixed(3)]);
    wrap.replaceChildren(resinCtl(), el("div", { class: "ctl" }, wingSeg, el("span", { class: "muted" }, `${on.length} plate${on.length === 1 ? "" : "s"} each side · span ${(f1.span * 1e3).toFixed(0)} mm · planform ${f1.area.toFixed(3)} m²`)),
      chips, wdPlateViews(wing, WD.plate), form,
      el("div", { class: "kpis", style: "margin-top:8px" }, tile("Aspect ratio", f1.AR.toFixed(2), "", "span² ÷ planform area"),
        tile("Outer plate's working height", (f1.h * 1e3).toFixed(0), "mm", "height × cos(cant), less louvre leak, plus footplate, over the chord it covers"),
        tile("Effective aspect ratio", f1.ARe.toFixed(2), "", delta(f1.ARe, f0.ARe, 2, "")),
        tile("Section downforce the wing keeps", (100 * f1.keep).toFixed(0), "%", delta(100 * f1.keep, 100 * f0.keep, 1, " points")),
        tile("Drag of plates turned to the air, 15 m/s", (f1.cdaToe * q15).toFixed(1), "N", "toe, kick and bow make each plate a small wing"),
        tile("Plates' mass", on.reduce((t, x) => t + x.mass, 0).toFixed(2), "kg", delta(wdPlateMassChange(wing), 0, 2, " kg"))),
      el("details", {}, el("summary", { class: "muted", style: "cursor:pointer" }, "Every plate of this wing in a table"), table({ columns: ["plate", "out [mm]", "height [mm]", "length [mm]", "thick [mm]", "toe [°]", "cant [°]", "louvres", "material", "pair [kg]"], rows })),
      el("div", { class: "note warn" }, "Sizes and positions start from the plates' outlines in the CAD. The aerodynamic effect is an estimate: the outer plate raises the wing's effective aspect ratio to AR × (1 + 1.9 × working height ÷ span) (Hoerner), and lifting-line theory gives the share of the two-dimensional downforce a wing of that aspect ratio keeps. Cant, louvres, footplate and chord cover adjust the working height; toe, kick and bow are counted as the plate's own induced drag. Inner plates count for mass and drag only; corner radius, sweep and rake change the area and mass. Densities are typical values: put in your layup's."));
  };
  ctx.local();
}, { wide: true });

// the old single-element and stack cards are replaced by the designer; order: load positions, designer, endplates
for (const id of ["airfoil", "wingstack"]) { const i = VISUALS.findIndex((v) => v.id === id); if (i >= 0) VISUALS.splice(i, 1); }
for (const id of ["endplates", "wingdesign"]) { const i = VISUALS.findIndex((v) => v.id === id), m = VISUALS.splice(i, 1)[0]; VISUALS.splice(VISUALS.findIndex((v) => v.id === "aero_layout") + 1, 0, m); }
