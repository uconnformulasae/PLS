/* The topology optimizer's core, shared by the workspace's Topology tab (assets/ws/topology3d.js) and the site's
   Topology Optimization page (assets/js/topology.js): the parts and their load cases (assets/data/topology3d_<car>.json,
   or the bridge's topology_loads() with the inputs as they stand), the design space (a box around the pickups or a
   CAD body), the problem, the run, and its summary. No UI, no state of its own: every function takes the options. */
import { buildProblem } from "./problem.js";
import { resinMats } from "../core/composite.js";
import { TopoRun } from "./run.js";
export { TopoRun };
import { isoSurface, smooth, machined, volume } from "./mesh.js";
import { findHoles, fitHoles, apply, turn } from "./holes.js";
export { findHoles, fitHoles } from "./holes.js";
export { isoSurface, smooth, stl, machined, volume } from "./mesh.js";
export { world, local } from "./problem.js";

/* Every part the loads file can hold (fsae_vd.topology.parts3d); a part on one axle only (a wing's swan neck, the
   pedal) is taken from that axle whichever is picked. */
export const PARTS = { rocker: "Rocker (bell crank)", upright: "Upright", lower_wishbone: "Lower A-arm (wishbone)", upper_wishbone: "Upper A-arm (wishbone)",
  rear_wing_mount: "Rear wing swan neck", front_wing_mount: "Front wing swan neck", caliper_bracket: "Brake caliper bracket", brake_pedal: "Brake pedal",
  tab_chas_rocpiv: "Frame tab: rocker pivot", tab_chas_attpnt: "Frame tab: coil-over mount", tab_chas_lowfor: "Frame tab: lower A-arm, front leg",
  tab_chas_lowaft: "Frame tab: lower A-arm, rear leg", tab_chas_uppfor: "Frame tab: upper A-arm, front leg", tab_chas_uppaft: "Frame tab: upper A-arm, rear leg",
  tab_chas_tiepnt: "Frame tab: toe link", custom: "Custom part (any bracket or mount)" };
export const RES = { 3000: "Quick (about 3,000 elements)", 8000: "Standard (about 8,000)", 16000: "Fine (about 16,000)", 30000: "Very fine (about 30,000, slow)" };
export const MAKE = { free: "Any 3-D shape (cast, printed)", plate: "Machined from plate: one profile through the thickness" };
export const MAKE_NOTE = "Machined from plate: every column of elements along the part's third axis (the rocker's pivot axis) is solid or empty together, so the result is a 2.5-D profile you can mill or water-jet. It is less stiff than a free 3-D shape of the same mass, and needs a few elements through each plate (a finer mesh).";
export const ROLES = { support: "held", load: "loaded", boss: "kept solid", off: "ignored" };
export const UNITS = { mm: 1, m: 1000, in: 25.4 };
export const DEFAULT_MATS = { "al7075-t6": { name: "Aluminium 7075-T6", E_GPa: 71.7, nu: 0.33, rho: 2810, yield_MPa: 503 },
  "cf-twill-qi": { name: "Carbon 2x2 twill 3K 193 g/m², 50 in (Soller Composites), wet layup, quasi-isotropic", E_GPa: 39, nu: 0.3, rho: 1430, yield_MPa: 280 } };
/* Carbon laminates (keys cf-*): in-plane properties of a quasi-isotropic layup, so a plate part (Machined from plate)
   cut from carbon sheet; the "yield" is a design allowable. Through the thickness a laminate is much weaker. */
export const isComposite = (key) => /^cf-/.test(key || "");
/* The material library for a loads file, with the carbon laminates set for the resin and process chosen (../core/composite.js). */
export const matsOf = (loads) => resinMats(loads?.materials || DEFAULT_MATS);
export const OPT_VERSION = 2;
export const defaultOpt = () => ({ v: OPT_VERSION, part: "rocker", axle: "front", space: "box", pad: 8, thick: 12.7, material: "al7075-t6", volfrac: 0.25, res: 8000, rmin: 3, maxit: 200, goal: "stiff", sf: 2, extrude: true,
  off: [0, 0, 0], mirror: false, iso: 0.5, smooth: true, colour: "density", caseOn: null, byPart: {}, roles: {}, boss: {}, view: { space: true, result: true, picks: true, arrows: true }, showCase: 0 });
/* The options with the ones saved in the browser. Settings saved before the plate design space (version 1) keep the
   part, loads and view but take the new solver settings (volume fraction, mesh, filter, plate), which they predate. */
export function withSaved(saved) {
  const o = defaultOpt(); if (!saved || typeof saved !== "object") return o;
  const old = saved.v !== OPT_VERSION, solver = ["volfrac", "res", "rmin", "extrude", "pad", "maxit", "thick", "v"];
  for (const [k, v] of Object.entries(saved)) if (!(old && solver.includes(k))) o[k] = v;
  return o;
}
/* Plate thickness, material share and material are per part: a value set for a part is kept for it; otherwise the
   part's design hint from the loads file (a swan neck is a thin, sparse plate, a frame tab steel), else the global value. */
const HINT = { thick: "plate_mm", volfrac: "volfrac", material: "material" };
export function optFor(o, part, mats) {
  const own = o.byPart?.[o.part] || {}, d = (o.part !== "custom" && part?.design) || {}, r = Object.assign({}, o);
  for (const [k, h] of Object.entries(HINT)) r[k] = own[k] ?? d[h] ?? o[k];
  if (mats && !mats[r.material]) r.material = o.material;
  return r;
}
/* Set an option; the per-part ones go to the part being designed. */
export function setOpt(o, k, v) {
  if (k in HINT) { o.byPart = Object.assign({}, o.byPart); o.byPart[o.part] = Object.assign({}, o.byPart[o.part], { [k]: v }); }
  else o[k] = v;
}
export const defaultCustom = () => ({ pickups: [{ name: "mount A", p_mm: [0, 0, 0], boss_mm: 8, role: "support" }, { name: "load point", p_mm: [60, 0, 0], boss_mm: 8, role: "load", F: [0, 0, -1000], M: [0, 0, 0] }] });

/* The part being designed (loads: the topology3d json of the car), with the pickups' roles and bosses as edited. */
export function partOf(loads, o, custom, car, cad = null) {
  if (o.part === "custom") {
    const P = custom.pickups;
    const xs = P.map((p) => p.p_mm), c = [0, 1, 2].map((k) => xs.reduce((s, p) => s + p[k], 0) / Math.max(1, xs.length));
    return { name: "custom part", count: 1, sprung: true, notes: ["a custom part: one load case, the forces and moments typed in the pickup table"],
      frame: { origin_mm: c, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }, pickups: P.map((p) => ({ name: p.name, p_mm: p.p_mm, boss_mm: p.boss_mm, role: p.role, ...(p.axis ? { axis: p.axis, hole_mm: p.hole_mm, len_mm: p.len_mm } : {}) })),
      cases: [{ name: "custom", loads: Object.fromEntries(P.filter((p) => p.role === "load").map((p) => [p.name, { F: p.F || [0, 0, 0], M: p.M || [0, 0, 0] }])) }] };
  }
  const ok = (a) => loads?.axles?.[a] && !loads.axles[a].error && loads.axles[a].parts?.[o.part];
  const axle = ok(o.axle) ? o.axle : ["front", "rear"].find(ok);
  if (!axle) return null;
  const p = loads.axles[axle].parts[o.part];
  const key = `${car}.${axle}.${o.part}`;
  const part = Object.assign({}, p, { key, axle, pickups: p.pickups.map((q) => Object.assign({}, q, { role: o.roles[`${key}.${q.name}`] || q.role, boss_mm: o.boss[`${key}.${q.name}`] || q.boss_mm })) });
  return o.space === "cad" ? onHoles(part, cad, o) : part;
}
/* A CAD body fitted to the part's pickups by its holes (fitCad): each matched pickup moves onto its hole's centre and
   takes the hole's axis, diameter and length, so its boss, support or load is on the body's own bore. */
function onHoles(part, cad, o) {
  const fit = o.place; if (!cad || !fit?.pairs || fit.for !== part.key) return part;
  const H = cadHoles(cad, o);
  return Object.assign({}, part, { pickups: part.pickups.map((q) => {
    const h = H[fit.pairs[q.name]]; if (!h) return q;
    return Object.assign({}, q, { p_mm: h.c.map((v) => +v.toFixed(3)), hardpoint_mm: q.p_mm, axis: h.a, hole_mm: +h.d.toFixed(3), len_mm: +h.len.toFixed(3), onHole: true });
  }) });
}
export function caseList(part, o) {
  const on = o.caseOn?.[part.key || "custom"];
  return part.cases.map((_, i) => i).filter((i) => !on || on[i] !== false);
}
/* The CAD body in car axes (mm): the file's units, the mirror (a right-side part on the left corner), the fit to the
   pickups (o.place: rotation R and offset t, from fitCad), then the offset typed in. */
const toCar = (cad, o) => {
  const s = UNITS[cad.units] || 1, f = o.off || [0, 0, 0], m = o.mirror ? -1 : 1, P = o.place?.R ? o.place : null;
  return (x, y, z) => { let p = [x * s, m * y * s, z * s]; if (P) p = apply(P.R, P.t, p); return [p[0] + f[0], p[1] + f[1], p[2] + f[2]]; };
};
export function cadTris(cad, o) {
  if (!cad) return null;
  const T = toCar(cad, o), t = cad.tris, out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) { const p = T(t[i], t[i + 1], t[i + 2]); out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2]; }
  return out;
}
/* The body's round holes (holes.js), in mm in the file's axes (found once per body and units), or in car axes. */
export function holesOf(cad) {
  if (!cad) return [];
  const s = UNITS[cad.units] || 1;
  if (!cad._holes || cad._holes.s !== s) {
    const t = new Float32Array(cad.tris.length); for (let i = 0; i < t.length; i++) t[i] = cad.tris[i] * s;
    cad._holes = { s, list: findHoles(t) };
  }
  return cad._holes.list;
}
export function cadHoles(cad, o) {
  const T = toCar(cad, o), m = o.mirror ? -1 : 1, R = o.place?.R;
  return holesOf(cad).map((h) => {
    let a = [h.a[0], m * h.a[1], h.a[2]]; if (R) a = turn(R, a);
    return { ...h, c: T(h.c[0] / (UNITS[cad.units] || 1), h.c[1] / (UNITS[cad.units] || 1), h.c[2] / (UNITS[cad.units] || 1)), a };
  });
}
/* Put the CAD body on the part's pickups by its holes: the pose that lands the most pickups on a hole of their size.
   Sets o.place (and clears the offset and mirror, which the fit includes); null if no hole matches (o unchanged). */
export function fitCad(part, cad, o) {
  const H = holesOf(cad), picks = part.pickups.filter((q) => q.role !== "off").map((q) => ({ ...q, p_mm: q.hardpoint_mm || q.p_mm }));
  const fit = fitHoles(picks, H, part.frame.axes[2]);
  if (!fit) return null;
  o.place = { R: fit.R, t: fit.t, pairs: fit.pairs, rms: +fit.rms.toFixed(3), matched: fit.matched, of: fit.of, mirror: fit.mirror, for: part.key || "custom" };
  o.off = [0, 0, 0]; o.mirror = false;
  return o.place;
}
/* Place a CAD body for the part being designed, once per part (a new body or new units clear o.place): fitted by its
   holes, else centred on the pickups. Returns the fit, {none: true}, or null when nothing was to be done. */
export function autoPlace(part, cad, o) {
  if (!cad || o.space !== "cad" || !part || !part.key || o.place?.for === part.key) return null;
  const f = fitCad(part, cad, o); if (f) return f;
  o.place = { for: part.key, none: true }; o.off = centreOffset(part, cad, o);
  return o.place;
}
/* How the 3-D views show the part: in its own axes (u, v, w: the frame's axes, w the pin axis / plate normal) with
   (0, 0, 0) at the middle of its pickups, so it sits square and centred whatever its place on the car; or, inCar, in car
   axes as it sits on the car, (0, 0, 0) the car's origin. p: a point to view coordinates, v: a vector, M: the 4x4
   (row-major) of p, centre: that middle in car axes. */
export function viewFrame(part, inCar) {
  const I = { p: (q) => q, v: (q) => q, car: true, M: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], centre: [0, 0, 0], labels: ["x", "y", "z"] };
  if (inCar || !part?.frame) return I;
  const A = part.frame.axes, P = part.pickups.filter((q) => q.role !== "off").map((q) => q.p_mm);
  if (!P.length) return I;
  const c = [0, 1, 2].map((k) => (Math.min(...P.map((p) => p[k])) + Math.max(...P.map((p) => p[k]))) / 2);
  const v = (q) => A.map((a) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2]), t = v(c).map((x) => -x);
  return { p: (q) => v([q[0] - c[0], q[1] - c[1], q[2] - c[2]]), v, car: false, centre: c, labels: ["u", "v", "w"],
    M: [A[0][0], A[0][1], A[0][2], t[0], A[1][0], A[1][1], A[1][2], t[1], A[2][0], A[2][1], A[2][2], t[2], 0, 0, 0, 1] };
}
/* One line on how the body was placed, for the design-space panel. */
export function placeNote(part, cad, o) {
  if (!cad) return "";
  const n = holesOf(cad).length, p = o.place, holes = `${n} round hole${n === 1 ? "" : "s"}`;
  if (!part?.key) return `${holes} found in the body${n ? ": Pickups from its holes puts a pickup on each" : ""}.`;
  if (p?.pairs && p.for === part.key) return `Fitted by its holes: ${p.matched} of ${p.of} pickups on a hole of the body, ${fmtMm(p.rms)} mm apart (rms)${p.mirror ? ", mirrored" : ""}. Their bosses, supports and loads are on those bores.`;
  return `${holes} found; none spaced like the pickups, so the body is centred on them: line it up by hand.`;
}
const fmtMm = (v) => (v < 0.1 ? v.toFixed(2) : v.toFixed(1));
/* A custom part's pickups from the CAD body's holes as it sits: the largest held, the rest loaded (type the forces). */
export function pickupsFromHoles(cad, o) {
  return cadHoles(cad, o).slice(0, 12).map((h, i) => ({ name: `hole ${i + 1} (⌀${+h.d.toFixed(1)})`, p_mm: h.c.map((v) => +v.toFixed(2)), boss_mm: +Math.max(4, 0.5 * h.d + Math.max(2, 0.25 * h.d)).toFixed(1),
    role: i === 0 ? "support" : "load", F: i === 0 ? undefined : [0, 0, -500], M: i === 0 ? undefined : [0, 0, 0], axis: h.a.map((v) => +v.toFixed(5)), hole_mm: +h.d.toFixed(3), len_mm: +h.len.toFixed(3) }));
}
/* The offset that puts the CAD body's centre on the pickups' centre. */
export function centreOffset(part, cad, o) {
  const t = cadTris(cad, Object.assign({}, o, { off: [0, 0, 0] })), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], t[i + k]); hi[k] = Math.max(hi[k], t[i + k]); }
  const P = part.pickups.filter((q) => q.role !== "off").map((q) => q.p_mm), plo = [0, 1, 2].map((k) => Math.min(...P.map((p) => p[k]))), phi = [0, 1, 2].map((k) => Math.max(...P.map((p) => p[k])));
  return [0, 1, 2].map((k) => +(((plo[k] + phi[k]) - (lo[k] + hi[k])) / 2).toFixed(2));
}
/* {part, mat, spec, meta}: the voxel problem for the options. */
export function makeProblem(loads, o0, custom, cad, car) {
  const part = partOf(loads, o0, custom, car, cad); if (!part) throw new Error("no loads for this part yet");
  const mats = matsOf(loads), o = optFor(o0, part, mats), mat = mats[o.material] || Object.values(mats)[0];
  if (o.space === "cad" && !cad) throw new Error("import the CAD model first, or design in a box around the pickups");
  return { part, mat, ...buildProblem({ part, space: o.space === "cad" ? { kind: "cad", tris: cadTris(cad, o) } : { kind: "box", pad_mm: o.pad, thick_mm: +o.thick || 0 }, caseIdx: caseList(part, o),
    targetElements: +o.res, material: mat, volfrac: +o.volfrac, rmin: +o.rmin, extrude: !!o.extrude }) };
}
export const goalOf = (o, mat) => (o.goal === "light" ? { sf: Math.max(1, +o.sf || 2), yield_MPa: mat.yield_MPa } : null);
/* The density of every grid element (0 outside the design space) from the active elements' densities. */
export function gridValues(P, xPhys) {
  const val = new Float32Array(P.meta.grid.nx * P.meta.grid.ny * P.meta.grid.nz), m = P.spec.mask;
  let a = 0; for (let e = 0; e < val.length; e++) if (m[e]) val[e] = xPhys[a++];
  return val;
}
/* The final part as a surface (car axes, mm): a plate design is the machined profile through the plate (flat faces,
   round bores); anything else the iso-surface of the densities, smoothed. scal: per element value for colour. */
export function partMesh(r, o = {}, scal = null) {
  const m = r.meta;
  if (m.slab && m.extrude) return machined(m.grid, m.frame, r.val, m.slab, m.pickups, scal);
  const mesh = isoSurface(m.grid, m.frame, r.val, +o.iso || 0.5, scal);
  if (o.smooth !== false) smooth(mesh, 6, 0.5, -0.53);
  return mesh;
}
export function summarise(P, out) {
  const { meta, mat } = P, h3 = (meta.grid.h_mm / 1e3) ** 3, ne = meta.grid.nx * meta.grid.ny * meta.grid.nz;
  const val = new Float32Array(ne); out.act.forEach((e, a) => { val[e] = out.xPhys[a]; });
  let solid = 0; for (const v of out.xPhys) if (v > 0.5) solid++;
  const p99 = out.stress.map((s) => { const a = []; for (let i = 0; i < s.length; i++) if (out.xPhys[i] > 0.5) a.push(s[i]); a.sort((x, y) => x - y); return a.length ? a[Math.floor(0.99 * (a.length - 1))] : 0; });
  const worst = p99.indexOf(Math.max(...p99));
  const vm = new Float32Array(ne); out.act.forEach((e, a) => { vm[e] = out.xPhys[a] > 0.5 ? out.stress[worst][a] / 1e6 : 0; });
  const r0 = { val, meta };
  const made = meta.slab && meta.extrude ? volume(partMesh(r0)) : null;   // mm^3 of the machined part
  return { val, vm, out, meta, mass_g: made ? Math.abs(made) * mat.rho * 1e-6 : solid * h3 * mat.rho * 1e3, voxel_g: solid * h3 * mat.rho * 1e3, space_g: meta.elements * h3 * mat.rho * 1e3, cad_g: meta.cadElements ? meta.cadElements * h3 * mat.rho * 1e3 : null,
    p99_MPa: p99.map((s) => s / 1e6), worst, sf: mat.yield_MPa / Math.max(1e-9, Math.max(...p99) / 1e6), cases: meta.cases.map((n, i) => ({ name: n, compliance: out.cases[i], p99: p99[i] / 1e6 })),
    part: P.part, mat };
}
/* The car's mass change when `count` parts of g0 grams each become the optimized part. */
export const massChange_kg = (r, g0) => (r.mass_g - g0) / 1e3 * (r.part.count || 2);
/* Triangles (flat Float32Array, file units) of a mesh list from any reader ({positions, index}). */
export function trianglesOf(meshes) {
  let n = 0; for (const m of meshes) n += (m.index ? m.index.length : m.positions.length / 3) / 3;
  const tris = new Float32Array(9 * n); let o = 0;
  for (const m of meshes) { const P = m.positions, I = m.index, c = I ? I.length : P.length / 3; for (let t = 0; t < c; t++) { const v = I ? I[t] : t; tris[o++] = P[3 * v]; tris[o++] = P[3 * v + 1]; tris[o++] = P[3 * v + 2]; } }
  let ext = 0; for (let i = 0; i < tris.length; i++) ext = Math.max(ext, Math.abs(tris[i]));
  return { tris, n, units: ext < 3 ? "m" : "mm" };
}
/* STL (binary or ASCII) and OBJ without three.js, for the site page (the workspace also reads STEP, IGES and glTF). */
export function readSimpleMesh(name, buf) {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "stl") {
    const dv = new DataView(buf), nt = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (buf.byteLength === 84 + 50 * nt) {
      const p = new Float32Array(9 * nt);
      for (let t = 0; t < nt; t++) for (let k = 0; k < 9; k++) p[9 * t + k] = dv.getFloat32(84 + 50 * t + 12 + 4 * k, true);
      return [{ positions: p, index: null }];
    }
    const v = [...new TextDecoder().decode(buf).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [+m[1], +m[2], +m[3]]);
    if (!v.length) throw new Error("no triangles in this STL");
    return [{ positions: Float32Array.from(v), index: null }];
  }
  if (ext === "obj") {
    const V = [], I = [];
    for (const l of new TextDecoder().decode(buf).split("\n")) {
      const t = l.trim().split(/\s+/);
      if (t[0] === "v") V.push(+t[1], +t[2], +t[3]);
      else if (t[0] === "f") { const f = t.slice(1).map((s) => { const i = parseInt(s, 10); return i < 0 ? V.length / 3 + i : i - 1; }); for (let k = 1; k + 1 < f.length; k++) I.push(f[0], f[k], f[k + 1]); }
    }
    if (!I.length) throw new Error("no faces in this OBJ");
    return [{ positions: Float32Array.from(V), index: Uint32Array.from(I) }];
  }
  throw new Error(`.${ext}: this page reads STL, OBJ and SolidWorks (.SLDPRT / .SLDASM). For STEP, IGES or glTF use the Workspace's Topology tab`);
}
