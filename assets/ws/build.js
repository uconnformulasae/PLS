/* Build workspace (Phase 3): build the car subsystem by subsystem in a SolidWorks-style workspace.

   Steps: Frame → Suspension → Powertrain → Aero → Full car. Each step has a FeatureManager node (left), its
   PropertyManager (right: the step's inputs, imports, Skip / Next) and the parts it owns highlighted in the
   graphics area. Skipping a step keeps the most recent car's (CT-17) configuration for it.

   The graphics area is the Design viewport extended with the whole car: body (lofted from the side and plan
   outlines), every wing element (extruded from the CAD sections) and endplate, the driver's helmet, a
   powertrain envelope, and imported parts (STEP / IGES through OpenCascade compiled to WebAssembly, STL, OBJ,
   GLB / glTF). Section view, exploded view, step focus, and drag-to-move hard points (TransformControls).
   Planes (planes.js): isolate a main plane or any part's plane of action and edit what lies in it in a 2-D sketch.

   What reaches the simulation: inputs and geometry (the same override keys as everywhere else), and an imported
   part's mass when "Use its mass" is on (mass_no_driver += part mass − mass of what it replaces). The bottom
   panel shows the change as config edits, runs the lap sim, and saves / hands the car to the Garage and the site. */
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { panels, workspaces } from "./core/layout.js";
import { cornerId, allCorners, toLocal, rigidC, pointEdit, cornersCmd } from "./geomedit.js";
import { commands } from "./core/commands.js";
import { laminate, plateMats } from "./core/composite.js";
import { setInput, prefs } from "./core/store.js";
import { Viewport3D } from "./views/viewport3d.js";
import { el, fmt, pretty } from "./ui/dom.js";
import { wingEl, wingDesign, plane3D, registerPlanes, mountGraphics } from "./planes.js";
import "./geompanel.js";
import { openDrawing, fromMeshes } from "./topo/drawing.js";
import { readMeshes } from "./meshio.js";

const STEPS = [
  { id: "frame", label: "Frame", groups: ["chassis"], geom: ["geom:frame"], focus: ["frame"], files: ".csv,.txt,.step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf",
    text: "Spaceframe tubes, joints and materials; mass, CG and torsional stiffness. Import a frame-tube CSV (the site's frame_tubes.csv, or tools/frame.py from a SolidWorks part) or the frame CAD." },
  { id: "suspension", label: "Suspension", groups: ["suspension", "tires", "brakes"], geom: ["geom:hardpoints"], focus: ["suspension", "wheels", "points"], files: ".csv,.txt,.step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf",
    text: "Hard points (drag them in the view, or type them), springs, dampers, bars, tires and brakes. Import an OptimumK hard-point export or upright / rocker CAD." },
  { id: "powertrain", label: "Powertrain", groups: ["powertrain", "cooling", "accumulator"], geom: [], focus: ["powertrain"], files: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf,.csv",
    text: (car) => (car === "ev" ? "Motor, inverter, reduction, regen and the accumulator." : "Restricted engine, intake, gearbox, chain, differential, cooling and fuel.") + " Import the engine / motor / pack CAD for its mass and packaging." },
  { id: "aero", label: "Aero", groups: ["aero"], geom: [], focus: ["aero", "body"], files: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf",
    text: "Wing elements, endplates and the body: downforce, drag and balance. Import wing or bodywork CAD; the wing sections themselves are edited on the site's Aero page (Wing designer)." },
  { id: "car", label: "Full car", groups: ["events"], geom: [], focus: null, files: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf",
    text: "The assembled car. Check mass and packaging, then run all four events and see the points at Michigan." },
];
const STEP = Object.fromEntries(STEPS.map((s) => [s.id, s]));
const val = (v, car) => (typeof v === "function" ? v(car) : v);
const STATUS_ICON = { edit: "●", skip: "⤼", done: "✓" };
const BASE_NAME = { ic: "CT-17 IC", ev: "CT-17 EV" };
/* Part densities [kg/m³]; the carbon laminates and sandwiches follow the resin chosen on the site (./core/composite.js). */
const DENSITY_FIXED = { "Steel (7850)": 7850, "Aluminum (2700)": 2700, "Titanium (4430)": 4430, "CFRP (1550)": 1550, "Nylon / PA12 (1010)": 1010, "ABS (1050)": 1050, "Custom": null };
function densities() {
  const lam = laminate(), pm = plateMats(lam), out = {};
  for (const [k, v] of Object.entries(DENSITY_FIXED)) { if (k === "Nylon / PA12 (1010)") { out[`Carbon laminate, ${lam.label} (${lam.rho})`] = lam.rho; out[`Carbon / Nomex 1/4" sandwich (${pm['Carbon on Nomex 1/4" honeycomb']})`] = pm['Carbon on Nomex 1/4" honeycomb']; out[`Carbon / Soric XF sandwich (${pm["Carbon on Soric XF 3 mm"]})`] = pm["Carbon on Soric XF 3 mm"]; } out[k] = v; }
  return out;
}

const stepState = (app) => prefs.get("build.steps." + app.store.s.car, {});
const setStep = (app, id, v) => { const s = stepState(app); if (v == null) delete s[id]; else s[id] = v; prefs.put("build.steps." + app.store.s.car, s); app.store.set({ buildSteps: Date.now() }); };
const activeStep = (app) => app.store.s.buildStep || prefs.get("build.active", "frame");
const goStep = (app, id) => { prefs.put("build.active", id); app.store.set({ buildStep: id, selection: null }); app.viewport?.focusStep?.(id); };
const stepKeys = (app, id) => { const B = app.bundle(), S = STEP[id]; if (!B) return []; return B.schema.inputs.filter((i) => S.groups.includes(i.group)).map((i) => i.key).concat(S.geom); };
const stepChanged = (app, id) => { const ov = app.store.s.overrides[app.store.s.car]; return stepKeys(app, id).filter((k) => k in ov); };

// ------------------------------------------------------------------ imported parts (kept in this browser)
const parts = { list: [], ready: null, cache: new Map() };   // cache: part id -> parsed meshes (a STEP file is parsed once)
let openImport = null;
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open("lapsim-builder", 1); r.onupgradeneeded = () => r.result.createObjectStore("parts"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const idb = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("parts", mode), q = fn(t.objectStore("parts")); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
async function loadParts() {
  try { const d = await db(); parts.list = await new Promise((res) => { const out = [], c = d.transaction("parts").objectStore("parts").openCursor(); c.onsuccess = () => { const k = c.result; if (k) { out.push(k.value); k.continue(); } else res(out); }; c.onerror = () => res(out); }); }
  catch { parts.list = []; }
}
const savePart = (p) => idb("readwrite", (s) => s.put(p, p.id)).catch(() => {});
const dropPart = (id) => idb("readwrite", (s) => s.delete(id)).catch(() => {});

export { readMeshes };   // the CAD readers live in meshio.js (the Drawings page uses them too)

/* Volume and centroid of closed triangle meshes (divergence theorem), in meters. */
function massProps(meshes, scale) {
  let V = 0; const c = [0, 0, 0];
  for (const m of meshes) {
    const P = m.positions, I = m.index, n = I ? I.length : P.length / 3;
    for (let t = 0; t < n; t += 3) {
      const ia = I ? I[t] : t, ib = I ? I[t + 1] : t + 1, ic = I ? I[t + 2] : t + 2;
      const a = [P[ia * 3] * scale, P[ia * 3 + 1] * scale, P[ia * 3 + 2] * scale], b = [P[ib * 3] * scale, P[ib * 3 + 1] * scale, P[ib * 3 + 2] * scale], d = [P[ic * 3] * scale, P[ic * 3 + 1] * scale, P[ic * 3 + 2] * scale];
      const v = (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
      V += v; for (let k = 0; k < 3; k++) c[k] += v * (a[k] + b[k] + d[k]) / 4;
    }
  }
  return { volume: Math.abs(V), centroid: V ? c.map((x) => x / V) : [0, 0, 0] };
}
const UNIT = { mm: 0.001, m: 1, in: 0.0254 };

async function importPart(app, file, step) {
  app.status(`Reading ${file.name}…`, "busy");
  const buf = await file.arrayBuffer();
  const meshes = await readMeshes(file.name, buf);
  if (!meshes.length) throw new Error("no solid geometry in the file");
  const box = new THREE.Box3();
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) box.expandByPoint(new THREE.Vector3(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
  const span = box.getSize(new THREE.Vector3()).length(), units = span > 20 ? "mm" : span > 3 ? "in" : "m";
  const p = { id: "p" + Date.now().toString(36), name: file.name.replace(/\.[^.]+$/, ""), file: file.name, step, car: app.store.s.car, units, buf,
    pos: [0, 0, 0], rot: [0, 0, 0], mirror: false, density: 2700, useMass: false, replaces: 0, color: "#c8ced8", cadAxes: true };
  const mp = massProps(meshes, UNIT[units]); p.volume = mp.volume; p.centroid = mp.centroid;
  if (meshes.material) {   // a SolidWorks part knows its material: its density and the drawing's material
    p.material = meshes.material;
    const d = [[/alumin/i, 2700], [/titan/i, 4430], [/steel|41[34]0|10[0-9]{2}|chromoly/i, 7850], [/carbon|cfrp/i, 1550], [/nylon|pa ?12/i, 1010], [/\babs\b/i, 1050]].find(([re]) => re.test(meshes.material));
    if (d) p.density = d[1];
  }
  const ctr = box.getCenter(new THREE.Vector3()).multiplyScalar(UNIT[units]);
  p.native = [ctr.x, ctr.y, ctr.z];
  parts.list.push(p); parts.cache.set(p.id, meshes); await savePart(p);
  app.log(`Imported ${file.name}: ${meshes.length} bod${meshes.length === 1 ? "y" : "ies"}, units read as ${units}, volume ${(mp.volume * 1e6).toFixed(1)} cm³${p.material ? `, material ${p.material}` : ""}${/\.sld(prt|asm)$/i.test(file.name) ? " (SolidWorks display mesh)" : ""}`, "ok");
  app.status(`${file.name} imported into ${STEP[step].label}`, "ok");
  app.store.set({ parts: Date.now(), selection: { kind: "part", id: p.id } });
}

/* A part designed in Part Design (partdesign.js "Send to car"), put in the car: added to this workspace's parts, or
   updated in place when it was sent before (rec.id). meshes: its triangles in rec.units. Returns the part's id. */
export async function addDesignedPart(app, rec, meshes) {
  if (!parts.list.length) await loadParts();
  const old = parts.list.find((p) => p.id === rec.id);
  const p = Object.assign(old || { pos: [0, 0, 0], rot: [0, 0, 0], mirror: false, useMass: false, replaces: 0, color: "#c8ced8", cadAxes: false }, rec);
  if (!old) parts.list.push(p);
  parts.cache.set(p.id, meshes); await savePart(p);
  if (p.useMass || old?.useMass) applyPartMass(app);
  app.store.set({ parts: Date.now() });
  return p.id;
}

/* The car's mass with every "use its mass" part: mass_no_driver = base + Σ (part mass − what it replaces). */
function applyPartMass(app) {
  const s = app.store.s, car = s.car, key = "vehicle:mass.mass_no_driver";
  const base = app.bundle().schema.inputs.find((i) => i.key === key).value;
  const used = parts.list.filter((p) => p.car === car && p.useMass);
  const delta = used.reduce((a, p) => a + p.volume * p.density - (p.replaces || 0), 0);
  const v = used.length ? +(base + delta).toFixed(3) : undefined;
  app.store.exec(setInput(car, key, v, used.length ? `Mass from ${used.length} imported part(s)` : "Mass back to the config value"));
  app.log(used.length ? `Mass without driver ${fmt(base)} → ${fmt(v)} kg (${used.map((p) => `${p.name} ${(p.volume * p.density).toFixed(2)} kg − ${p.replaces || 0} kg`).join(", ")})` : "No imported part counts toward the mass.", "ok");
}

// ------------------------------------------------------------------ the graphics area, extended
class BuildViewport extends Viewport3D {
  ensure() {
    if (this._x) return; this._x = true;
    for (const k of ["body", "aero", "powertrain", "driver", "parts"]) { this.groups[k] = new THREE.Group(); this.scene.add(this.groups[k]); }
    this.show = Object.assign({ body: true, aero: true, powertrain: true, driver: true, parts: true }, this.show);
    this.explode = 0; this.explodeTarget = 0; this.section = false;
    this.renderer.localClippingEnabled = true;
    this.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    this.scene.background = null;
    const tc = (this.gizmo = new TransformControls(this.camera, this.renderer.domElement));
    tc.setSize(0.7); tc.setSpace("world");
    tc.addEventListener("dragging-changed", (e) => { this.controls.enabled = !e.value; if (!e.value) this.dropGizmo(); });
    this.scene.add(tc);
    const tick = () => { if (!this.renderer) return; this._xr = requestAnimationFrame(tick); if (Math.abs(this.explode - this.explodeTarget) > 1e-3) { this.explode += (this.explodeTarget - this.explode) * 0.15; this.placeGroups(); } };
    tick();
  }
  dispose() { cancelAnimationFrame(this._xr); this.gizmo?.dispose(); super.dispose(); }
  build() {
    this.ensure();
    super.build();
    const B = this.app.bundle(), G = B?.geometry; if (!G) return;
    for (const k of ["body", "aero", "powertrain", "driver", "parts"]) this.groups[k].clear();
    const T = G.tunnel || {}, X = (xt) => -xt;                           // tunnel / aero data: x rearward from the front axle
    // ---- body: loft of the side outline (top) and plan outline (half width)
    if (T.body && T.body_half_width) {
      const hw = (xt) => { const H = T.body_half_width; if (xt <= H[0][0]) return H[0][1]; for (let i = 1; i < H.length; i++) if (xt <= H[i][0]) { const f = (xt - H[i - 1][0]) / (H[i][0] - H[i - 1][0]); return H[i - 1][1] + f * (H[i][1] - H[i - 1][1]); } return H[H.length - 1][1]; };
      const st = T.body, N = 20, pos = [], idx = [], zb = 0.07;
      st.forEach(([xt, zt], i) => {
        const w = hw(xt), zm = (zt + zb) / 2, hz = (zt - zb) / 2;
        for (let k = 0; k < N; k++) { const a = (k / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); pos.push(X(xt), w * Math.sign(c) * Math.abs(c) ** 0.45, zm + hz * Math.sign(s) * Math.abs(s) ** 0.45); }
        if (i) for (let k = 0; k < N; k++) { const a = (i - 1) * N + k, b = (i - 1) * N + (k + 1) % N, c2 = i * N + k, d = i * N + (k + 1) % N; idx.push(a, c2, b, b, c2, d); }
      });
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      this.groups.body.add(this.tag(new THREE.Mesh(g, this.mat(0x1f2a44, { opacity: 0.55, roughness: 0.35, metalness: 0.1, side: THREE.DoubleSide })), "Body", "aero"));
    }
    // ---- wings: every element extruded over its span, both sides; endplates
    const we = Object.fromEntries((G.wing_elements || []).map((e) => [e.name, e])), wd = wingDesign(this.app.store.s.car);
    for (const [wing, polys] of Object.entries(T.elements || {})) {
      (T.names?.[wing] || []).forEach((nm, j) => {
        const poly = (we[nm] && wingEl(G, wd, nm)?.poly) || polys[j]; if (!poly || poly.length < 3) return;   // the wing as designed (Aero page / Planes)
        const e = we[nm] || {}, y = e.y || [0, wing === "rear_wing" ? +T.rear_half_span || 0.43 : 0.68];
        const shape = new THREE.Shape(poly.map(([xt, z]) => new THREE.Vector2(X(xt), z)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: y[1] - y[0], bevelEnabled: false }); geo.rotateX(Math.PI / 2);
        for (const side of [1, -1]) {
          const m = new THREE.Mesh(geo, this.mat(wing === "rear_wing" ? 0x2b3a5c : 0x34466e, { roughness: 0.4 }));
          m.position.y = side > 0 ? y[1] : -y[0];
          this.groups.aero.add(this.tag(m, `${nm} (${wing.replace("_", " ")})`, "aero"));
        }
      });
    }
    for (const [wing, plates] of Object.entries(G.wing_stacks?.endplates || {})) for (const p of plates) for (const side of [1, -1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(p.length, Math.max(0.003, p.thickness), p.height), this.mat(0x101a30, { roughness: 0.5 }));
      m.position.set(X(p.front + p.length / 2), side * p.y, p.bottom + p.height / 2);
      this.groups.aero.add(this.tag(m, p.name.replace(/_r$/, ""), "aero"));
    }
    // ---- driver
    if (T.helmet) { const [xt, z, r] = T.helmet; const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), this.mat(0xee6921, { roughness: 0.3 })); m.position.set(X(xt), 0, z); this.groups.driver.add(this.tag(m, "Driver (helmet)", "car")); }
    // ---- powertrain envelope (packaging volume, not CAD)
    const wb = T.wheels?.wheelbase || 1.55, car = this.app.store.s.car, pm = this.mat(0x6b7280, { roughness: 0.6, metalness: 0.3 });
    const box = (sx, sy, sz, x, z, label, m = pm) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, 0, z); this.groups.powertrain.add(this.tag(b, label, "powertrain")); return b; };
    if (car === "ev") {
      box(0.36, 0.56, 0.34, -wb * 0.68, 0.26, "Accumulator (envelope)", this.mat(0x0f766e, { roughness: 0.5 }));
      const mot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.26, 28), this.mat(0x2dd4bf, { roughness: 0.4, metalness: 0.4 })); mot.position.set(-wb * 0.93, 0, 0.21); this.groups.powertrain.add(this.tag(mot, "Motor (envelope)", "powertrain"));
    } else {
      box(0.36, 0.40, 0.44, -wb * 0.8, 0.33, "Engine, Yamaha R6 (envelope)", this.mat(0xf97316, { roughness: 0.5, metalness: 0.3 }));
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 24), pm); pl.rotation.z = Math.PI / 2; pl.position.set(-wb * 0.72, 0, 0.62); this.groups.powertrain.add(this.tag(pl, "Intake plenum (envelope)", "powertrain"));
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 32), pm); sp.position.set(-wb, 0.17, 0.2); this.groups.powertrain.add(this.tag(sp, "Rear sprocket", "powertrain"));
    }
    // ---- imported parts
    for (const p of parts.list.filter((q) => q.car === car)) this.addPart(p);
    this.applyVisibility(); this.placeGroups();
    this.focusStep(activeStep(this.app), true);
  }
  mat(color, o = {}) { const m = new THREE.MeshStandardMaterial(Object.assign({ color, metalness: 0.2, roughness: 0.6 }, o)); if (o.opacity != null) m.transparent = true; m.userData.baseOpacity = o.opacity ?? 1; return m; }
  tag(m, label, step) { m.userData = Object.assign({ kind: "body", label, step }, m.userData); this.pickables.push(m); return m; }
  async addPart(p) {
    let meshes = parts.cache.get(p.id);
    if (!meshes) { try { meshes = await readMeshes(p.file, p.buf); parts.cache.set(p.id, meshes); } catch (e) { this.app.log(`${p.file}: ${e.message}`, "err"); return; } }
    if (!this.groups.parts || this.app.store.s.car !== p.car) return;
    const g = new THREE.Group(), s = UNIT[p.units] || 1, sel = this.app.store.s.selection;
    for (const m of meshes) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3)); if (m.index) geo.setIndex(new THREE.BufferAttribute(m.index, 1)); geo.computeVertexNormals();
      const color = m.color ? new THREE.Color(m.color[0], m.color[1], m.color[2]) : new THREE.Color(p.color);
      const mesh = new THREE.Mesh(geo, this.mat(color, { roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide }));
      mesh.userData = { kind: "part", id: p.id, label: p.name, step: p.step }; this.pickables.push(mesh); g.add(mesh);
    }
    g.scale.setScalar(s * (p.mirror ? 1 : 1)); if (p.mirror) g.scale.y *= -1;
    if (p.cadAxes) g.rotation.set(0, 0, Math.PI);                         // SolidWorks car parts: x rearward, y right -> x forward, y left
    const extra = new THREE.Euler(...p.rot.map((d) => THREE.MathUtils.degToRad(d)), "XYZ");
    g.quaternion.premultiply(new THREE.Quaternion().setFromEuler(extra));
    g.position.set(...p.pos);
    g.userData = { partId: p.id, step: p.step };
    this.groups.parts.add(g);
    this.focusStep(activeStep(this.app), true);
    if (sel?.kind === "part" && sel.id === p.id) this.highlight();
  }
  bounds() { const box = super.bounds(); for (const k of ["body", "aero", "parts"]) if (this.groups[k]?.visible && this.groups[k].children.length) box.expandByObject(this.groups[k]); return box; }
  applyVisibility() { super.applyVisibility(); if (!this._x) return; for (const k of ["body", "aero", "powertrain", "driver", "parts"]) this.groups[k].visible = this.show[k] !== false; }
  placeGroups() {
    if (!this._x) return; const e = this.explode;
    const off = { frame: [0, 0, 0], suspension: [0, 0, -0.1], points: [0, 0, -0.1], wheels: [0, 0, -0.18], body: [0, 0, 0.55], aero: [0, 0, 0.9], powertrain: [-0.25, 0, 0.4], driver: [0, 0, 0.7], parts: [0, 0, 0.3] };
    for (const [k, o] of Object.entries(off)) if (this.groups[k]) this.groups[k].position.set(o[0] * e, o[1] * e, o[2] * e);
    // the aero group explodes along x too: front wing forward, rear wing back
    for (const m of this.groups.aero.children) { const x0 = m.userData.x0 ?? (m.userData.x0 = m.position.x); m.position.x = x0 + Math.sign(x0 + 0.7) * 0.35 * e; }
  }
  setSection(on) { this.section = on; const planes = on ? [this.clip] : []; for (const [k, g] of Object.entries(this.groups)) { if (k === "ground") continue; g.traverse((o) => { if (o.isMesh && o.material) { o.material.clippingPlanes = planes; o.material.needsUpdate = true; } }); } }
  /* The active step's parts at full strength, everything else ghosted (SolidWorks "isolate"-like). */
  refocus() { this.focusStep(activeStep(this.app), true, true); }
  focusStep(id, quiet, noPlane) {
    if (!this._x) return; const S = STEP[id], f = S?.focus;
    const own = (k) => !f || f.includes(k);
    for (const [k, g] of Object.entries(this.groups)) {
      if (["ground", "measure"].includes(k)) continue;
      g.traverse((o) => { if (!o.isMesh) return; const m = o.material, mine = k === "parts" ? (!f || o.userData.step === id) : own(k);
        const base = (m.userData.baseOpacity ??= m.transparent ? m.opacity : 1); m.transparent = !mine || base < 1; m.opacity = mine ? base : Math.min(base, 0.12); m.depthWrite = mine; });
    }
    if (this.section) this.setSection(true);
    if (!noPlane) plane3D(this, this.app);                                  // the active plane, isolated (planes.js)
    if (!quiet && f) this.view("fit");
  }
  pick(e) {
    if (this.gizmo?.dragging) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables.filter((o) => o.visible && o.parent?.visible !== false && (o.material.opacity ?? 1) > 0.2), false)[0];
    const ud = hit?.object.userData;
    if (this.measure) return super.pick(e);
    if (!ud) return this.app.store.set({ selection: null });
    if (ud.kind === "hardpoint") return this.app.store.set({ selection: { kind: "hardpoint", axle: ud.axle, name: ud.name, side: ud.side } });
    if (ud.kind === "part") this.app.store.set({ selection: { kind: "part", id: ud.id } });
    else { this.app.store.set({ selection: { kind: "body", label: ud.label, step: ud.step } }); }
  }
  highlight() {
    super.highlight();
    if (!this._x) return;
    const s = this.app.store.s.selection, inBuild = this.app.store.s.workspace === "build";
    for (const g of this.groups.parts.children) g.traverse((o) => { if (o.isMesh) o.material.emissive?.setHex(s?.kind === "part" && s.id === g.userData.partId ? 0x7a2e08 : 0); });
    for (const k of ["body", "aero", "powertrain", "driver"]) this.groups[k].traverse((o) => { if (o.isMesh) o.material.emissive?.setHex(s?.kind === "body" && s.label === o.userData.label ? 0x7a2e08 : 0); });
    // drag handle: on the selected hard point (moves it), or on the selected imported part (places it)
    let target = null;
    if (inBuild && s?.kind === "hardpoint") target = this.pickables.find((m) => m.userData.kind === "hardpoint" && m.userData.axle === s.axle && m.userData.name === s.name && m.userData.side === (s.side || 1));
    if (inBuild && s?.kind === "part") target = this.groups.parts.children.find((g) => g.userData.partId === s.id);
    if (target) { this.gizmo.attach(target); this.gizmo.visible = true; } else { this.gizmo.detach(); }
    if (s?.kind === "body") this.hud.textContent = s.label + (/(envelope)/.test(s.label) ? " · packaging volume, replace it with the CAD" : "");
    if (s?.kind === "part") { const p = parts.list.find((q) => q.id === s.id); if (p) this.hud.textContent = `${p.name} · ${(p.volume * p.density).toFixed(2)} kg at ${p.density} kg/m³ · drag the arrows to place it`; }
  }
  dropGizmo() {
    const o = this.gizmo.object; if (!o) return;
    const app = this.app, s = app.store.s;
    if (o.userData.kind === "hardpoint") {
      const { axle, name, side } = o.userData, G = app.bundle().geometry, cid = cornerId(axle, side), Call = allCorners(G, s.overrides[s.car]);
      const p0 = toLocal(G, axle, side, [o.position.x, o.position.y, o.position.z]), r = rigidC(Call[cid], name, p0), ch = pointEdit(Call, cid, name, r ? r[name] || Call[cid][name] : p0);
      app.store.exec(cornersCmd(app, ch, `Drag ${name} · ${Object.keys(ch).join(", ")}`));
      setStep(app, "suspension", "edit");
    } else if (o.userData.partId) {
      const p = parts.list.find((q) => q.id === o.userData.partId); if (!p) return;
      p.pos = [o.position.x, o.position.y, o.position.z].map((v) => +v.toFixed(5)); savePart(p);
      app.store.set({ parts: Date.now() });
    }
  }
  update(keys) {
    if (keys.includes("parts") || keys.includes("wings")) { this.build(); return; }
    super.update(keys);
    if (keys.includes("buildStep")) this.focusStep(activeStep(this.app));
    if (keys.includes("plane") || keys.includes("planeOpts")) plane3D(this, this.app);
  }
}

// ------------------------------------------------------------------ panels
const ICONS = { frame: "▱", suspension: "⟂", powertrain: "⚙", aero: "◭", car: "◉" };
panels.register({
  id: "buildtree", title: "Build",
  mount(host, app) {
    const wrap = el("div", { class: "btree" }); host.append(wrap);
    const draw = () => {
      const s = app.store.s, B = app.bundle(); if (!B) return;
      const st = stepState(app), act = activeStep(app), ov = s.overrides[s.car], sel = s.selection;
      const seg = el("div", { class: "bsegs" }, STEPS.map((S) => el("i", { class: (st[S.id] ? "done " : "") + (S.id === act ? "on" : ""), title: S.label })));
      const rows = STEPS.map((S, n) => {
        const changed = stepChanged(app, S.id).length, mine = parts.list.filter((p) => p.car === s.car && p.step === S.id), open = S.id === act;
        const status = changed ? "edit" : st[S.id] === "skip" ? "skip" : st[S.id] ? "done" : null;
        const secs = [...new Set(B.schema.inputs.filter((i) => S.groups.includes(i.group)).map((i) => `${i.group}/${i.section}`))];
        return el("div", { class: "bstep" + (open ? " open" : "") },
          el("div", { class: "tn bhead", onclick: () => goStep(app, S.id) }, el("span", { class: "bnum" }, String(n + 1).padStart(2, "0")), el("span", { class: "bico" }, ICONS[S.id]),
            el("span", { class: "tl" }, S.label), el("span", { class: "spacer" }),
            status ? el("span", { class: "bstat s-" + status, title: status === "skip" ? `Kept: ${BASE_NAME[s.car]} default` : status === "edit" ? `${changed} input(s) changed` : "Done" }, STATUS_ICON[status]) : null),
          open ? el("div", { class: "tc" },
            ...secs.map((gs) => { const [g, sec] = gs.split("/"), ch = B.schema.inputs.some((i) => i.group === g && i.section === sec && i.key in ov);
              return el("div", { class: "tn" + (sel?.kind === "section" && sel.group === g && sel.section === sec ? " on" : "") + (ch ? " changed" : ""), onclick: () => app.store.set({ selection: { kind: "section", group: g, section: sec } }) },
                el("span", { class: "tw" }, "▪"), el("span", { class: "tl" }, `${g === S.groups[0] ? "" : pretty(g) + " › "}${pretty(sec)}`), ch ? el("span", { class: "dot-ch" }) : null); }),
            ...(S.id === "suspension" ? ["front", "rear"].map((a) => el("div", { class: "tn" + (ov["geom:hardpoints"]?.[a] ? " changed" : ""), onclick: () => { const nm = Object.keys(B.geometry.hardpoints[a].points)[0]; app.store.set({ selection: { kind: "hardpoint", axle: a, name: nm, side: 1 } }); } },
              el("span", { class: "tw" }, "◇"), el("span", { class: "tl" }, `Hard points, ${a}`), ov["geom:hardpoints"]?.[a] ? el("span", { class: "dot-ch" }) : null)) : []),
            ...(S.id === "frame" ? [el("div", { class: "tn" + (ov["geom:frame"] ? " changed" : "") }, el("span", { class: "tw" }, "◇"), el("span", { class: "tl" }, `Frame tubes (${B.geometry.frame?.tubes?.length || 0})`))] : []),
            ...mine.map((p) => el("div", { class: "tn part" + (sel?.kind === "part" && sel.id === p.id ? " on" : ""), onclick: () => app.store.set({ selection: { kind: "part", id: p.id } }) },
              el("span", { class: "tw" }, "⬡"), el("span", { class: "tl" }, p.name), p.useMass ? el("span", { class: "dot-ch", title: "counts toward the car's mass" }) : null))) : null);
      });
      wrap.replaceChildren(...[el("div", { class: "bhdr" }, el("b", {}, `Build · ${BASE_NAME[s.car]} base`), seg), ...rows,
        el("p", { class: "muted small" }, "● changed · ⤼ skipped (keeps the CT-17 setup) · ✓ done. Click a step to focus it in the view.")].filter(Boolean));
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["overrides", "selection", "car", "bundle", "buildStep", "buildSteps", "parts"].includes(x))) draw(); } };
  },
});

panels.register({
  id: "buildprops", title: "PropertyManager",
  mount(host, app) {
    const head = el("div", { class: "bpm" }), sub = el("div", { class: "bsub" });
    host.append(head, sub);
    const inner = panels.get("props").mount(sub, app);
    const fileIn = el("input", { type: "file", hidden: true }); host.append(fileIn);
    fileIn.addEventListener("change", async () => {
      const f = fileIn.files[0]; fileIn.value = ""; if (!f) return;
      const step = activeStep(app);
      try {
        if (/\.(csv|txt)$/i.test(f.name)) await importData(app, f, step);
        else await importPart(app, f, step);
        setStep(app, step, "edit");
      } catch (e) { app.log(`${f.name}: ${e.message || e}`, "err"); app.status(`${f.name}: ${e.message || e}`, "err"); }
    });
    openImport = () => { fileIn.accept = STEP[activeStep(app)].files; fileIn.click(); };
    const draw = () => {
      const s = app.store.s, act = activeStep(app), S = STEP[act], n = STEPS.indexOf(S), st = stepState(app), changed = stepChanged(app, act), sel = s.selection;
      const p = sel?.kind === "part" ? parts.list.find((q) => q.id === sel.id) : null;
      const top = el("div", { class: "bpm-top" },
        el("div", { class: "bpm-title" }, el("span", { class: "bnum" }, String(n + 1).padStart(2, "0")), el("h3", {}, S.label), el("span", { class: "spacer" }),
          el("button", { class: "mini ok", title: "Done with this step: next", onclick: () => { if (!changed.length && !st[act]) setStep(app, act, "done"); if (STEPS[n + 1]) goStep(app, STEPS[n + 1].id); } }, "✓"),
          el("button", { class: "mini", title: "Close the PropertyManager selection", onclick: () => app.store.set({ selection: null }) }, "✕")),
        el("p", { class: "muted small" }, val(S.text, s.car)),
        el("div", { class: "bpm-acts" },
          el("button", { class: "btn small", onclick: () => { fileIn.accept = S.files; fileIn.click(); } }, "Import…"),
          changed.length ? el("button", { class: "btn small", title: changed.join("\n"), onclick: () => { if (!confirm(`Put the ${changed.length} changed input(s) of ${S.label} back to the ${BASE_NAME[s.car]} values?`)) return; for (const k of changed) app.store.exec(setInput(s.car, k, undefined, `Reset ${pretty(k)}`)); setStep(app, act, "skip"); } }, `Reset to ${BASE_NAME[s.car]}`)
            : el("button", { class: "btn small", title: `Keep the ${BASE_NAME[s.car]} configuration for this step and move on`, onclick: () => { setStep(app, act, "skip"); if (STEPS[n + 1]) goStep(app, STEPS[n + 1].id); } }, "Skip (keep CT-17)"),
          STEPS[n + 1] ? el("button", { class: "btn small primary", onclick: () => { if (!st[act]) setStep(app, act, changed.length ? "edit" : "done"); goStep(app, STEPS[n + 1].id); } }, `Next: ${STEPS[n + 1].label} →`)
            : el("button", { class: "btn small primary", onclick: () => app.runSim() }, "Run all four events")),
        act === "car" ? carSummary(app) : null);
      head.replaceChildren(...[top, p ? partEditor(app, p) : sel?.kind === "body" ? el("div", { class: "props" }, el("h3", {}, sel.label), el("p", { class: "muted small" }, /envelope/.test(sel.label) ? "A packaging volume drawn from the car's dimensions. Import the part's CAD in this step to see the real one and use its mass." : "Shape from the car's aero data (CAD sections and outlines). Change the wing on the site's Aero page (Wing designer); its inputs are under Aero in the tree.")) : null,
        !sel ? el("div", { class: "props" }, el("p", { class: "muted small" }, "Pick a section in the Build tree, or click something in the view: a hard point (drag its arrows to move it), a wing, the body or an imported part.")) : null].filter(Boolean));
      sub.hidden = !!(p || sel?.kind === "body" || !sel);
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["overrides", "selection", "car", "bundle", "buildStep", "buildSteps", "parts", "runs"].includes(x))) { draw(); inner.update?.(k); } }, dispose: () => inner.dispose?.() };
  },
});

/* A frame in the car (imported or edited) changes its mass and CG when the lap runs (bridge _apply_frame →
   fsae_frame.lapsim.swap_frame: the rest of the car keeps its mass and position). The summary shows the same numbers:
   frame_eval gives the frame's mass and CG next to the baseline frame's, then swapFrame does what swap_frame does. */
const frameFx = {};                                   // car -> { key, r } of the last frame_eval, or { key, pending }
const frameKey = (st) => (st ? JSON.stringify([st.nodes, st.tubes, st.sizes, st.materials]) : "");
function frameEffect(app, car) {
  const st = app.store.s.overrides[car]["geom:frame"]; if (!st) return null;
  const key = frameKey(st), c = frameFx[car];
  if (c?.key === key) return c.r || null;
  if (!app.engine.starting) return null;              // never start the engine just to draw the summary
  frameFx[car] = { key, pending: true };
  app.engine.call("frame_eval", [st, null, car]).then((r) => { if (frameFx[car]?.key === key) { frameFx[car].r = r; app.store.set({ parts: Date.now() }); } },
    (e) => { if (frameFx[car]?.key === key) delete frameFx[car]; app.log(`Frame mass: ${e.message || e}`, "warn"); });
  return null;
}
function swapFrame(r, m, d, fw, ch, wb) {
  const old = r.base, mo = old.mass, mn = r.mass, m0 = m + d, m1 = m0 + mn - mo, x0 = (1 - fw) * wb;
  const x1 = (m0 * x0 - mo * old.cg[0] + mn * r.cg[0]) / m1, h1 = (m0 * ch - mo * old.cg[2] + mn * r.cg[2]) / m1;
  return { m: m + mn - mo, fw: 1 - x1 / wb, ch: h1, dm: mn - mo };
}

function carSummary(app) {
  const s = app.store.s, B = app.bundle(), ov = s.overrides[s.car], inp = (k) => B.schema.inputs.find((i) => i.key === k), v = (k) => (k in ov ? ov[k] : inp(k)?.value);
  const d = v("vehicle:mass.driver_mass"), fx = frameEffect(app, s.car);
  let m = v("vehicle:mass.mass_no_driver"), fw = v("vehicle:mass.front_weight_fraction"), ch = v("vehicle:mass.cg_height");
  const fr = fx && swapFrame(fx, m, d, fw, ch, v("vehicle:geometry.wheelbase"));
  if (fr) ({ m, fw, ch } = fr);
  const note = ov["geom:frame"] ? el("div", { class: "muted small", style: "grid-column: 1 / -1" }, fr ? `Includes the frame in the car: ${fmt(fx.mass)} kg of tube against the baseline's ${fmt(fx.base.mass)} kg (${fr.dm >= 0 ? "+" : ""}${fmt(fr.dm, 3)} kg), as the run applies it.`
    : frameFx[s.car]?.pending ? "Working out the new frame's mass…" : "A new frame is in the car: its mass is added when you run (or start the engine) and shown here then.") : null;
  return el("div", { class: "bsum" },
    el("div", {}, el("span", {}, "Mass, no driver"), el("b", {}, `${fmt(m)} kg`)), el("div", {}, el("span", {}, "With driver"), el("b", {}, `${fmt(m + d)} kg`)),
    el("div", {}, el("span", {}, "Front weight"), el("b", {}, `${fmt(100 * fw, 3)} %`)), el("div", {}, el("span", {}, "CG height"), el("b", {}, `${fmt(1000 * ch, 4)} mm`)),
    el("div", {}, el("span", {}, "Changed inputs"), el("b", {}, String(Object.keys(ov).length))), el("div", {}, el("span", {}, "Imported parts"), el("b", {}, String(parts.list.filter((p) => p.car === s.car).length))), note);
}

function partEditor(app, p) {
  const save = (patch, rebuild = true) => { Object.assign(p, patch); savePart(p); if (rebuild) app.store.set({ parts: Date.now() }); else app.store.set({ selection: app.store.s.selection }); };
  const num = (value, on, step = "any") => el("input", { type: "number", step, value, onchange: (e) => on(+e.target.value) });
  const mass = p.volume * p.density, dens = Object.entries(densities()).find(([, d]) => d === p.density)?.[0] || "Custom";
  return el("div", { class: "props part-ed" },
    el("h3", {}, "⬡ ", p.name), el("div", { class: "muted small" }, `${p.file} · ${STEP[p.step]?.label || p.step}`),
    el("div", { class: "prop" }, el("label", {}, "Units of the file"), el("div", { class: "prop-ctl" }, el("select", { onchange: (e) => { const r = UNIT[e.target.value] / UNIT[p.units]; save({ units: e.target.value, volume: p.volume * r ** 3, centroid: p.centroid.map((c) => c * r) }); } }, Object.keys(UNIT).map((u) => el("option", { value: u, selected: u === p.units }, u))))),
    el("div", { class: "prop" }, el("label", {}, "Position x / y / z"), el("div", { class: "prop-ctl" }, ...[0, 1, 2].map((i) => num((p.pos[i] * 1000).toFixed(1), (v) => { const q = p.pos.slice(); q[i] = v / 1000; save({ pos: q }); }, "1")), el("span", { class: "unit" }, "mm"))),
    el("div", { class: "prop" }, el("label", {}, "Rotation about x / y / z"), el("div", { class: "prop-ctl" }, ...[0, 1, 2].map((i) => num(p.rot[i], (v) => { const q = p.rot.slice(); q[i] = v; save({ rot: q }); }, "1")), el("span", { class: "unit" }, "deg"))),
    el("label", { class: "check" }, el("input", { type: "checkbox", checked: p.cadAxes, onchange: (e) => save({ cadAxes: e.target.checked }) }), " Part is in the car CAD's axes (x rearward, y right)"),
    el("label", { class: "check" }, el("input", { type: "checkbox", checked: p.mirror, onchange: (e) => save({ mirror: e.target.checked }) }), " Mirror left / right"),
    el("div", { class: "prop" }, el("label", {}, "Material"), el("div", { class: "prop-ctl" }, el("select", { onchange: (e) => { const d = densities()[e.target.value]; if (d) save({ density: d }, false); } }, Object.keys(densities()).map((k) => el("option", { selected: k === dens }, k))),
      num(p.density, (v) => save({ density: v }, false)), el("span", { class: "unit" }, "kg/m³"))),
    el("div", { class: "mp" }, el("b", {}, "Mass properties"), el("span", {}, `Volume ${(p.volume * 1e6).toFixed(1)} cm³`), el("span", {}, `Mass ${mass.toFixed(3)} kg`),
      el("span", {}, `Centroid (part axes) ${p.centroid.map((c) => (c * 1000).toFixed(1)).join(", ")} mm`), el("span", { class: "muted" }, "From the closed surfaces of the file; open surface models give a wrong volume.")),
    el("label", { class: "check" }, el("input", { type: "checkbox", checked: p.useMass, onchange: (e) => { save({ useMass: e.target.checked }, false); applyPartMass(app); } }), " Use its mass in the car"),
    p.useMass ? el("div", { class: "prop" }, el("label", {}, "Mass of the part it replaces (in the config's mass)"), el("div", { class: "prop-ctl" }, num(p.replaces || 0, (v) => { save({ replaces: v }, false); applyPartMass(app); }), el("span", { class: "unit" }, "kg"))) : null,
    el("div", { class: "bpm-acts" },
      el("button", { class: "btn small", onclick: () => { const v = app.viewport; if (v) { const g = v.groups.parts.children.find((x) => x.userData.partId === p.id); if (g) { const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()); v.controls.target.copy(c); v.view("fit"); } } } }, "Zoom to part"),
      el("button", { class: "btn small", title: "Open the part on the Drawings page: views, dimensions, holes, tolerances, title block, all editable (PDF, DXF, SVG, PNG)", onclick: async () => {
        try { let m = parts.cache.get(p.id); if (!m) { m = await readMeshes(p.file, p.buf); parts.cache.set(p.id, m); }
          await openDrawing(fromMeshes(m, UNIT[p.units] * 1000, { mass_g: p.volume * p.density * 1e3 }), { part: p.name, parent: `${BASE_NAME[app.store.s.car]} ${STEP[p.step]?.label || ""}`.trim(), material: p.material || (dens === "Custom" ? "" : dens.replace(/\s*\(\d+\)$/, "")), carRev: app.store.s.car === "ev" ? "CT-17EV" : "CT-17IC", source: "Build workspace" });
        } catch (e) { app.log(`${p.name}: drawing failed: ${e.message || e}`, "err"); } } }, "Drawing ↗"),
      el("button", { class: "btn small", onclick: async () => { if (!confirm(`Remove ${p.name} from the build?`)) return; parts.list = parts.list.filter((q) => q.id !== p.id); await dropPart(p.id); if (p.useMass) applyPartMass(app); app.store.set({ parts: Date.now(), selection: null }); } }, "Remove")));
}

/* CSV imports the model reads: hard points (OptimumK export / site's hardpoints_xyz.csv) and frame tubes. */
async function importData(app, f, step) {
  const s = app.store.s, car = s.car, text = await f.text(), G = app.bundle().geometry;
  app.status(`Reading ${f.name} (starting the simulation engine the first time)…`, "busy");
  if (step === "frame" || /tube|frame/i.test(f.name)) {
    const fr = await app.engine.call("import_frame", [text]); fr.materials = fr.materials || G.frame.materials;
    app.store.exec(setInput(car, "geom:frame", fr, `Import frame ${f.name}`));
    app.log(`${f.name}: frame with ${fr.tubes.length} tubes and ${fr.nodes.length} joints is now in the car`, "ok");
  } else {
    const r = await app.engine.call("import_hardpoints", [text]), all = JSON.parse(JSON.stringify(s.overrides[car]["geom:hardpoints"] || {})); let n = 0;
    for (const [k, pts] of Object.entries(r.points)) { const a = k === "null" ? r.axle_guess : k; if (!G.hardpoints[a]) continue; all[a] ||= {};
      for (const [nm, p] of Object.entries(pts)) { const b = G.hardpoints[a].points[nm]; if (!b) continue; if (Math.hypot(b[0] - p[0], b[1] - p[1], b[2] - p[2]) > 1e-6) { all[a][nm] = p; n++; } else delete all[a][nm]; }
      if (!Object.keys(all[a]).length) delete all[a]; }
    app.store.exec(setInput(car, "geom:hardpoints", Object.keys(all).length ? all : undefined, `Import hard points ${f.name}`));
    app.log(`${f.name}: ${n} suspension point(s) differ from the ${BASE_NAME[car]} and are now in the car`, "ok");
  }
  app.status(`${f.name} imported`, "ok");
}

/* Bottom panel: the change as config edits, and what it does. */
const FILES = { vehicle: (c) => (c === "ev" ? "EV/configs/ct17ev_vehicle.yaml" : "IC/configs/ct17_baseline.yaml"), pt: () => "IC/configs/ct17_powertrain.yaml", ev: () => "EV/configs/ct17ev_powertrain.yaml", pack: () => "EV/fsae_ev_bms/configs/ev_accumulator.yaml" };
function yamlOf(car, ov, B) {
  const byFile = {};
  for (const [k, v] of Object.entries(ov)) {
    if (k.startsWith("geom:")) { (byFile["geometry (CSV files: use Generate config files)"] ||= []).push(`# ${k.slice(5)}: edited`); continue; }
    const [pre, path] = k.split(":"), f = (FILES[pre] || (() => pre))(car), base = B.schema.inputs.find((i) => i.key === k);
    (byFile[f] ||= []).push(`${path}: ${JSON.stringify(v)}${base ? `    # was ${JSON.stringify(base.value)}${base.unit && base.unit !== "-" ? " " + base.unit : ""}` : ""}`);
  }
  return Object.entries(byFile).map(([f, lines]) => `# ${f}\n${lines.sort().join("\n")}`).join("\n\n");
}
panels.register({
  id: "buildout", title: "Configuration & results",
  mount(host, app) {
    const box = el("div", { class: "bout" }); host.append(box);
    const draw = () => {
      const s = app.store.s, B = app.bundle(); if (!B) return;
      const ov = s.overrides[s.car], n = Object.keys(ov).length;
      const sim = [...s.runs].reverse().find((r) => r.car === s.car && r.source === "sim"), base = B.result;
      const stale = sim && sim.inputs !== JSON.stringify(ov);
      const evs = ["acceleration", "skidpad", "autocross", "endurance"], E = (r, e) => r?.events?.[e], pts = (r) => r ? Object.values(r.events || {}).reduce((a, d) => a + (d.points || 0), 0) : null;
      const res = sim?.result;
      const tbl = el("table", { class: "bres" }, el("thead", {}, el("tr", {}, el("th", {}, "event"), el("th", {}, BASE_NAME[s.car] + " [s]"), el("th", {}, "this build [s]"), el("th", {}, "Δ [s]"), el("th", {}, "points"), el("th", {}, "Δ points"))),
        el("tbody", {}, ...evs.map((e) => { const a = E(base, e), b = E(res, e), dt = a && b && a.time_s != null && b.time_s != null ? b.time_s - a.time_s : null, dp = a && b ? (b.points || 0) - (a.points || 0) : null;
          return el("tr", {}, el("td", {}, e), el("td", {}, fmt(a?.time_s)), el("td", {}, b ? fmt(b.time_s) : "–"), el("td", { class: dt == null ? "" : dt < 0 ? "good" : dt > 0 ? "bad" : "" }, dt == null ? "–" : (dt > 0 ? "+" : "") + dt.toFixed(3)),
            el("td", {}, b ? fmt(b.points) : "–"), el("td", { class: dp == null ? "" : dp > 0 ? "good" : dp < 0 ? "bad" : "" }, dp == null ? "–" : (dp > 0 ? "+" : "") + dp.toFixed(1))); }),
          el("tr", { class: "tot" }, el("td", {}, "Michigan dynamic points"), el("td", {}, fmt(pts(base))), el("td", {}, res ? fmt(pts(res)) : "–"), el("td", {}), el("td", {}), el("td", {}, res ? ((pts(res) - pts(base)) > 0 ? "+" : "") + (pts(res) - pts(base)).toFixed(1) : "–"))));
      box.replaceChildren(
        el("div", { class: "bout-col" }, el("div", { class: "bout-h" }, el("b", {}, `Configuration change · ${n} input${n === 1 ? "" : "s"}`), el("span", { class: "spacer" }),
          el("button", { class: "btn small", disabled: !n, onclick: () => genFiles(app) }, "Generate config files"),
          el("button", { class: "btn small", disabled: !n, onclick: () => dl("site_changes.json", JSON.stringify({ car: s.car, overrides: ov }, null, 1)) }, "Download changes (.json)")),
          el("pre", { class: "yaml" }, n ? yamlOf(s.car, ov, B) : `# No changes: this is the ${BASE_NAME[s.car]}. Every step you skip keeps its configuration.`)),
        el("div", { class: "bout-col" }, el("div", { class: "bout-h" }, el("b", {}, "Predictive lap sim"), stale ? el("span", { class: "warn small" }, " results are from before the latest change") : null, el("span", { class: "spacer" }),
          el("button", { class: "btn small primary", disabled: app.busy, onclick: () => app.runSim() }, app.busy ? "Running…" : "Run simulation"),
          el("button", { class: "btn small", title: "Save this build to the Garage catalog (this browser)", onclick: () => saveToGarage(app) }, "Save to Garage"),
          el("button", { class: "btn small", title: "Open this build on the main site's Full-car simulation page", onclick: () => handOff(app) }, "Open in Full-car sim")),
          tbl, el("p", { class: "muted small" }, res ? `Run ${sim.label}. Points use the Michigan 2026 best times.` : "Press Run simulation (Ctrl/⌘ Enter). The first run loads the Python engine (about 40 MB, cached).")));
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["overrides", "car", "bundle", "runs", "parts"].includes(x)) || k.includes("busy")) draw(); } };
  },
});
const dl = (name, text) => { const a = el("a", { href: URL.createObjectURL(new Blob([text])), download: name }); document.body.append(a); a.click(); a.remove(); };
async function genFiles(app) {
  const s = app.store.s;
  try { app.status("Writing the config files…", "busy"); const f = await app.engine.call("export_files", [s.car, s.overrides[s.car]]);
    for (const [n, t] of Object.entries(f)) if (/inputs_changed|optimumk|frame_tubes|solidworks/.test(n)) dl(n, t);
    app.log(`Config files written: ${Object.keys(f).filter((n) => /inputs_changed|optimumk|frame_tubes|solidworks/.test(n)).join(", ")}. inputs_changed.yaml lists every change by config file and path; the hard-point / frame CSVs replace the files in IC/data/.`, "ok");
    app.status("Config files downloaded", "ok"); } catch (e) { app.log("Config files: " + e.message, "err"); app.status("Config files failed: " + e.message, "err"); }
}
/* Same IndexedDB and format as the Garage (assets/js/catalog.js): the UConn team's local cars. */
async function saveToGarage(app) {
  const s = app.store.s, name = prompt("Name of this build in the Garage (for example: CT-18 IC concept):"); if (!name) return;
  const sim = [...s.runs].reverse().find((r) => r.car === s.car && r.source === "sim" && r.inputs === JSON.stringify(s.overrides[s.car]));
  const car = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36).slice(-4), name, year: new Date().getFullYear(), base: s.car, status: "design",
    notes: "Made in the Build workspace.", overrides: JSON.parse(JSON.stringify(s.overrides[s.car])), events: sim?.result?.events, saved: new Date().toISOString().slice(0, 10) };
  try {
    const d = await new Promise((res, rej) => { const r = indexedDB.open("lapsim-catalog", 1); r.onupgradeneeded = () => { r.result.createObjectStore("packs"); r.result.createObjectStore("files"); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const pack = await new Promise((res) => { const q = d.transaction("packs").objectStore("packs").get("uconn"); q.onsuccess = () => res(q.result); q.onerror = () => res(null); })
      || { format: "lapsim-team-pack", version: 1, team: { id: "uconn", name: "UConn Formula SAE", school: "University of Connecticut", location: "Storrs, CT, USA", colors: { primary: "#000e2f", accent: "#ee6921" } }, cars: [] };
    pack.cars.push(car);
    await new Promise((res, rej) => { const t = d.transaction("packs", "readwrite"); t.objectStore("packs").put(pack, "uconn"); t.oncomplete = res; t.onerror = () => rej(t.error); });
    app.log(`Saved “${name}” to the Garage (UConn, this browser)${car.events ? " with its results" : ""}.`, "ok");
  } catch (e) { app.log("Save to Garage failed: " + e.message, "err"); }
}
function handOff(app) {
  const s = app.store.s;
  try { localStorage.setItem("lapsim.handoff", JSON.stringify({ car: s.car, overrides: s.overrides[s.car], from: "Build workspace" })); } catch { /* private mode */ }
  window.open(`index.html#${s.car}/overview`, "_blank", "noopener");
}

// ------------------------------------------------------------------ the 3-D panel for this workspace, commands, workspace
panels.register({ id: "buildview", title: "Graphics", mount: (host, app) => mountGraphics(host, app, BuildViewport) });   // 3-D + the plane sketch

export function registerBuild(app) {
  const vp = () => app.viewport, inB = () => app.store.s.workspace === "build" && !!vp()?._x;
  const I = {
    explode: '<svg viewBox="0 0 20 20"><path d="M10 2v5M10 13v5M2 10h5M13 10h5M5 5l2 2M13 13l2 2M15 5l-2 2M5 15l2-2" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>',
    section: '<svg viewBox="0 0 20 20"><path d="M10 2l7 4v8l-7 4-7-4V6z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10 2v16" stroke="currentColor" stroke-width="2"/></svg>',
    part: '<svg viewBox="0 0 20 20"><path d="M10 2l7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M14 14l4 4M18 14v4h-4" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>',
    step: '<svg viewBox="0 0 20 20"><path d="M3 15h4v-4h4V7h4V3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
    mass: '<svg viewBox="0 0 20 20"><path d="M6 6h8l3 11H3z M8 6a2 2 0 014 0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  };
  commands.register(
    { id: "build.import", label: "Import a part or data file into this step (STEP, IGES, SolidWorks .SLDPRT / .SLDASM, STL, OBJ, GLB, hard-point or frame CSV)", short: "Insert part", group: "Build", icon: I.part, key: "Mod+I",
      run: () => openImport?.(), enabled: inB },
    { id: "build.explode", label: "Exploded view", short: "Explode", group: "Build", icon: I.explode, key: "E", run: () => { vp().explodeTarget = vp().explodeTarget ? 0 : 1; app.commandsChanged(); setTimeout(() => vp()?.view("fit"), 700); }, active: () => !!vp()?.explodeTarget, enabled: inB },
    { id: "build.section", label: "Section view (cut at the centerline)", short: "Section", group: "Build", icon: I.section, key: "S", run: () => { vp().setSection(!vp().section); app.commandsChanged(); }, active: () => !!vp()?.section, enabled: inB },
    { id: "build.mass", label: "Apply imported parts' mass to the car", short: "Apply mass", group: "Build", icon: I.mass, run: () => applyPartMass(app), enabled: inB },
    ...STEPS.map((S, i) => ({ id: "build.step." + S.id, label: `Build step ${i + 1}: ${S.label}`, short: S.label, group: "Build steps", icon: I.step, key: "Alt+Shift+" + (i + 1),
      run: () => { app.workspace("build"); goStep(app, S.id); }, active: () => app.store.s.workspace === "build" && activeStep(app) === S.id })),
    ...[["body", "Body"], ["aero", "Wings"], ["powertrain", "Powertrain"], ["driver", "Driver"], ["parts", "Imported parts"]].map(([k, l]) => ({
      id: "show." + k, label: `Show / hide ${l.toLowerCase()}`, short: l, group: "Display", icon: '<svg viewBox="0 0 20 20"><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.3" fill="currentColor"/></svg>',
      run: () => { vp().show[k] = !vp().show[k]; vp().applyVisibility(); app.commandsChanged(); }, active: () => vp()?.show?.[k] !== false && !!vp()?._x, enabled: inB })),
  );
  // the view commands of the Design workspace work here too
  for (const id of ["view.front", "view.left", "view.top", "view.iso", "view.fit", "tool.measure", "show.frame", "show.suspension", "show.wheels", "show.points"]) {
    const c = commands.get(id); if (!c) continue; const en = c.enabled; c.enabled = (a) => (app.store.s.workspace === "build" ? !!vp() : en ? en(a) : true);
  }
  registerPlanes(app);
  loadParts().then(() => { if (app.store.s.workspace === "build") vp()?.build(); });
}

workspaces.register({
  id: "build", label: "Build",
  ribbon: [
    { tab: "Build", groups: [{ label: "Steps", commands: STEPS.map((s) => "build.step." + s.id) }, { label: "Parts", commands: ["build.import", "build.mass"] }, { label: "Simulation", commands: ["sim.run", "edit.undo", "edit.redo"] }] },
    { tab: "Planes", groups: [{ label: "Main planes", commands: ["plane.front", "plane.side", "plane.top", "plane.pick"] }, { label: "Plane", commands: ["plane.normal", "plane.flip", "plane.iso3d"] },
      { label: "Layout", commands: ["plane.layout.3d", "plane.layout.split", "plane.layout.sketch"] }, { label: "Car", commands: ["plane.wings", "sim.run", "edit.undo", "edit.redo"] }] },
    { tab: "View", groups: [{ label: "Orientation", commands: ["view.front", "view.left", "view.top", "view.iso", "view.fit"] }, { label: "Tools", commands: ["build.explode", "build.section", "tool.measure"] },
      { label: "Display", commands: ["show.frame", "show.suspension", "show.wheels", "show.body", "show.aero", "show.powertrain", "show.driver", "show.parts"] }] },
  ],
  regions: { left: ["buildtree", "planes", "tree"], center: ["buildview"], right: ["buildprops", "geometry"], bottom: ["buildout", "messages"] },
  sizes: { left: 270, right: 360, bottom: 230 },
});
