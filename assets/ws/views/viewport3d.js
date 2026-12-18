/* 3-D graphics area (the SolidWorks-style viewport): frame tubes, both sides of both suspension
   corners from the hard points, wheels, ground grid; standard views, zoom to fit, pick, measure.

   Coordinates: the lap sim's (x forward, y left, z up, meters, origin on the ground under the front
   axle center). Front hard points are stored for the left front corner relative to the front axle,
   rear ones in car coordinates; both are mirrored to the right side. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { el, cssVar } from "../ui/dom.js";

const LINK_COLORS = { arm: 0x2a78d6, upright: 0x6b7280, tie: 0x1baf7a, rod: 0xeb6834, rocker: 0xeda100, damper: 0xe34948, arb: 0x6250d6 };

export class Viewport3D {
  constructor(host, app) {
    this.app = app;
    this.host = host;
    this.canvasWrap = el("div", { class: "vp" });
    this.hud = el("div", { class: "vp-hud" });
    this.triad = el("div", { class: "vp-triad", "aria-hidden": "true" });
    host.append(this.canvasWrap, this.hud, this.triad);
    this.show = { frame: true, suspension: true, wheels: true, points: true, labels: false };
    this.measure = null;              // null | [] | [p] while measuring

    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.canvasWrap.append(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 2, 5); this.scene.add(sun);
    this.groups = {};
    for (const k of ["frame", "suspension", "wheels", "points", "ground", "measure"]) { this.groups[k] = new THREE.Group(); this.scene.add(this.groups[k]); }
    this.raycaster = new THREE.Raycaster();
    r.domElement.addEventListener("pointerdown", (e) => { this._down = [e.clientX, e.clientY]; });
    r.domElement.addEventListener("pointerup", (e) => {
      if (!this._down || Math.hypot(e.clientX - this._down[0], e.clientY - this._down[1]) > 4) return;
      this.pick(e);
    });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.canvasWrap);
    this.build();
    this.view("iso");
    const loop = () => { this._raf = requestAnimationFrame(loop); this.controls.update(); this.r(); };
    loop();
  }

  r() { this.renderer.render(this.scene, this.camera); this.drawTriad(); }
  resize() {
    const w = this.canvasWrap.clientWidth, h = this.canvasWrap.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  dispose() { cancelAnimationFrame(this._raf); this.ro.disconnect(); this.renderer.dispose(); }

  // ------------------------------------------------------------------ model
  geometry() {
    const app = this.app, g = app.bundle()?.geometry;
    if (!g) return null;
    const ov = app.store.s.overrides[app.store.s.car]["geom:hardpoints"] || {};
    const axles = {};
    for (const a of ["front", "rear"]) {
      const H = g.hardpoints[a]; if (!H) continue;
      const pts = {}, ptsR = {}, x0 = a === "front" ? H.wheel.x_offset : 0;
      for (const [nm, p] of Object.entries(H.points)) {
        const q = ov[a]?.[nm] || p, r = ov[a + "_right"]?.[nm] || q;          // the right corner: its own points, else the left's mirror
        pts[nm] = [q[0] + x0, q[1], q[2]]; ptsR[nm] = [r[0] + x0, r[1], r[2]];
      }
      // the wheel follows the track, wheelbase, camber and toe inputs when they are changed
      const io = app.store.s.overrides[app.store.s.car], w = Object.assign({}, H.wheel);
      if (io[`vehicle:geometry.track_${a}`] != null) w.half_track = io[`vehicle:geometry.track_${a}`] / 2;
      if (io[`vehicle:${a}.static_camber_deg`] != null) w.camber_deg = io[`vehicle:${a}.static_camber_deg`];
      if (io[`vehicle:${a}.static_toe_deg`] != null) w.toe_deg = io[`vehicle:${a}.static_toe_deg`];
      if (a === "rear" && io["vehicle:geometry.wheelbase"] != null) w.x_offset = -io["vehicle:geometry.wheelbase"];
      const movedR = new Set([...Object.keys(ov[a] || {}).filter((n) => !ov[a + "_right"]?.[n]), ...Object.keys(ov[a + "_right"] || {}).filter((n) => { const r = ov[a + "_right"][n], b = H.points[n]; return !b || r.some((v, k) => Math.abs(v - b[k]) > 1e-7); })]);
      axles[a] = { pts, ptsR, wheel: w, moved: new Set(Object.keys(ov[a] || {})), movedR };
    }
    const fr = app.store.s.overrides[app.store.s.car]["geom:frame"];   // the frame in the car: imported or edited, else the baseline
    return { axles, links: g.hardpoints.links, names: g.hardpoints.names, frame: fr ? Object.assign({}, fr, { sizes: fr.sizes || g.frame?.sizes }) : g.frame };
  }

  build() {
    for (const grp of Object.values(this.groups)) grp.clear();
    const G = (this.geo = this.geometry());
    this.pickables = [];
    if (!G) return;
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3ae, metalness: 0.4, roughness: 0.5 });
    // ---- frame tubes
    if (G.frame) {
      const N = G.frame.nodes, T = G.frame.tubes, memo = new Map();
      const end = (ti, k) => {
        const key = ti * 2 + k; if (memo.has(key)) return memo.get(key);
        memo.set(key, null);                                            // guards a cycle
        const t = T[ti], n = t.n[k];
        let p;
        if (n >= 0) p = N[n];
        else if (t.host?.[k]) { const [hi, f] = t.host[k]; const a = end(hi, 0), b = end(hi, 1); p = a && b ? a.map((v, i) => v + f * (b[i] - v)) : null; }
        if (p && t.off?.[k]) p = p.map((v, i) => v + t.off[k][i]);
        memo.set(key, p); return p;
      };
      const car = (p) => p && [-p[0], -p[1], p[2]];                  // frame data: x rearward, y right, z up
      T.forEach((t, i) => {
        const a = car(end(i, 0)), b = car(end(i, 1)); if (!a || !b) return;
        const od = G.frame.sizes?.[t.size]?.od || 0.0254;
        this.groups.frame.add(this.tube(a, b, od / 2, steel));
      });
    }
    // ---- suspension, both sides
    for (const [axle, A] of Object.entries(G.axles)) {
      for (const side of [1, -1]) {
        const P = (nm) => { const p = (side > 0 ? A.pts : A.ptsR)[nm]; return p && [p[0], side * p[1], p[2]]; };
        for (const [a, b, kind] of G.links) {
          const pa = P(a), pb = P(b); if (!pa || !pb) continue;
          const mat = new THREE.MeshStandardMaterial({ color: LINK_COLORS[kind] || 0x888888, metalness: 0.2, roughness: 0.6 });
          this.groups.suspension.add(this.tube(pa, pb, kind === "upright" ? 0.008 : 0.006, mat));
        }
        for (const nm of Object.keys(A.pts)) {
          const p = P(nm);
          const moved = (side > 0 ? A.moved : A.movedR).has(nm);
          const m = new THREE.Mesh(new THREE.SphereGeometry(0.011, 16, 12),
            new THREE.MeshStandardMaterial({ color: moved ? 0xeb6834 : 0x1f2937, emissive: 0x000000 }));
          m.position.set(...p);
          m.userData = { kind: "hardpoint", axle, name: nm, side, label: G.names[nm] || nm };
          this.groups.points.add(m); this.pickables.push(m);
        }
        // wheel
        const w = A.wheel, R = w.tire_diameter / 2;
        const xw = axle === "front" ? w.x_offset : w.x_offset;
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(R, R, w.tire_width, 40, 1, true),
          new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.55 }));
        tire.position.set(xw, side * w.half_track, R);
        tire.rotation.x = side * THREE.MathUtils.degToRad(w.camber_deg || 0);
        tire.rotation.z = side * THREE.MathUtils.degToRad(w.toe_deg || 0);
        this.groups.wheels.add(tire);
      }
    }
    // ---- ground
    const grid = new THREE.GridHelper(6, 30, 0x8899aa, 0xc7cfd8);
    grid.rotation.x = Math.PI / 2; grid.position.set(-0.8, 0, 0); grid.material.transparent = true; grid.material.opacity = 0.5;
    this.groups.ground.add(grid);
    this.applyVisibility();
    this.highlight();
  }

  tube(a, b, rad, mat) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, L, 10), mat);
    m.position.copy(A).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    m.userData.ends = [a, b];                                           // for plane isolation (planes.js)
    return m;
  }

  applyVisibility() {
    this.groups.frame.visible = this.show.frame;
    this.groups.suspension.visible = this.show.suspension;
    this.groups.wheels.visible = this.show.wheels;
    this.groups.points.visible = this.show.points;
  }

  // ------------------------------------------------------------------ views
  bounds() {
    const box = new THREE.Box3();
    for (const k of ["frame", "suspension", "wheels"]) if (this.groups[k].visible) box.expandByObject(this.groups[k]);
    if (box.isEmpty()) box.set(new THREE.Vector3(-2, -0.7, 0), new THREE.Vector3(0.5, 0.7, 1));
    return box;
  }
  view(name) {
    const box = this.bounds(), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    const dirs = { front: [1, 0, 0], back: [-1, 0, 0], left: [0, 1, 0], right: [0, -1, 0], top: [0, 0, 1], bottom: [0, 0, -1], iso: [1, 0.9, 0.7], fit: null };
    const d = dirs[name] ? new THREE.Vector3(...dirs[name]).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    const dist = size / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 0.9;
    this.camera.up.set(...(name === "top" || name === "bottom" ? [1, 0, 0] : [0, 0, 1]));
    this.controls.target.copy(c);
    this.camera.position.copy(c).addScaledVector(d, dist);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  drawTriad() {
    // small orientation triad (x red forward, y green left, z blue up), like a CAD view's axis indicator
    const q = this.camera.quaternion.clone().invert();
    const ax = [["x", 0xe34948, [1, 0, 0]], ["y", 0x1baf7a, [0, 1, 0]], ["z", 0x2a78d6, [0, 0, 1]]];
    this.triad.replaceChildren(...ax.map(([n, c, v]) => {
      const p = new THREE.Vector3(...v).applyQuaternion(q);
      const s = el("span", { class: "tri", style: { transform: `translate(${p.x * 22}px, ${-p.y * 22}px)`, color: "#" + c.toString(16).padStart(6, "0") } }, n);
      return s;
    }));
  }

  // ------------------------------------------------------------------ selection & measure
  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    const ud = hit?.object.userData;
    if (this.measure) {
      if (!ud) return;
      this.measure.push(hit.object.position.clone());
      if (this.measure.length === 2) {
        const [a, b] = this.measure, d = a.distanceTo(b);
        this.groups.measure.clear();
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xe34948 }));
        this.groups.measure.add(line);
        const dx = b.clone().sub(a);
        this.app.log(`Measure: ${(d * 1000).toFixed(2)} mm  (dx ${(dx.x * 1000).toFixed(2)}, dy ${(dx.y * 1000).toFixed(2)}, dz ${(dx.z * 1000).toFixed(2)} mm)`);
        this.hud.textContent = `Distance ${(d * 1000).toFixed(2)} mm`;
        this.measure = null;
        this.app.commandsChanged();
      } else this.hud.textContent = "Measure: pick the second point";
      return;
    }
    this.app.store.set({ selection: ud ? { kind: "hardpoint", axle: ud.axle, name: ud.name, side: ud.side } : null });
  }
  startMeasure() { this.measure = []; this.groups.measure.clear(); this.hud.textContent = "Measure: pick the first point"; }

  highlight() {
    const s = this.app.store.s.selection;
    for (const m of this.pickables || []) {
      const ud = m.userData;
      const on = s && s.kind === "hardpoint" && s.axle === ud.axle && s.name === ud.name;
      m.material.emissive.setHex(on ? 0x2a78d6 : 0x000000);
      m.scale.setScalar(on ? 1.6 : 1);
    }
    if (s?.kind === "hardpoint" && this.geo) {
      const A = this.geo.axles[s.axle], p = A && ((s.side || 1) > 0 ? A.pts : A.ptsR)[s.name];
      this.hud.textContent = p ? `${this.geo.names[s.name] || s.name} (${s.axle}): x ${(p[0] * 1000).toFixed(1)}, y ${(p[1] * 1000).toFixed(1)}, z ${(p[2] * 1000).toFixed(1)} mm` : "";
    } else if (!this.measure) this.hud.textContent = "";
  }

  update(keys) {
    if (keys.includes("overrides") || keys.includes("car") || keys.includes("bundle")) { this.build(); }
    if (keys.includes("selection")) this.highlight();
  }
}
