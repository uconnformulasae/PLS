/* Part Design: the graphics area. Orthographic 3-D view (SolidWorks / FreeCAD mouse: left drag rotates, middle or
   right drag pans, the wheel zooms at the cursor), the solid shaded with its edges, the origin planes, sketches, the
   yellow preview of the feature being edited, face picking, measure, section; and the Sketcher: while a sketch is
   edited the view turns normal to its plane and the sketch is drawn on top (SVG) with its dimensions and relation
   glyphs, colored by how defined it is, and the sketch tools act on the mouse. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { el } from "../ui/dom.js";
import * as S from "./sketch.js";
import * as M from "./model.js";
import { P, emit, on, editingSketch, skCommit, commitFrom, evaluator, fmtL, U, feat } from "./state.js";

const NS = "http://www.w3.org/2000/svg";
const sv = (tag, a = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) if (v != null) n.setAttribute(k, v); return n; };
const hyp = Math.hypot;
const COL = { under: "#1f63d6", full: "#11161f", fullDark: "#e8ecf4", over: "#d22f27", sel: "#f08a24", hover: "#ff9f43", cons: "#7a8aa8", dim: "#11161f", dimDark: "#dfe5ef", driven: "#8a93a5", glyph: "#2f7d4f" };
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light" || document.documentElement.dataset.theme === "dark";

export class PartView {
  constructor(host, app) {
    this.app = app; this.host = host;
    this.wrap = el("div", { class: "pd-vp" });
    this.svg = sv("svg", { class: "pd-svg" });
    this.hud = el("div", { class: "pd-hud" });
    this.corner = el("div", { class: "pd-corner" });
    this.foot = el("div", { class: "pd-foot" });
    this.triad = el("div", { class: "pd-triad" });
    host.append(this.wrap);
    this.wrap.append(this.svg, this.hud, this.corner, this.foot, this.triad);
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); r.localClippingEnabled = true;
    this.wrap.prepend(r.domElement);
    this.scene = new THREE.Scene();
    this.H = 80;   // half the view's height, mm, at zoom 1
    this.camera = new THREE.OrthographicCamera(-this.H, this.H, this.H, -this.H, -1e5, 1e5);
    this.camera.position.set(1, 1, 1).multiplyScalar(500); this.camera.up.set(0, 1, 0);
    this.scene.add(this.camera);
    const head = new THREE.DirectionalLight(0xffffff, 1.5); head.position.set(0.3, 0.6, 1); this.camera.add(head);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6372, 1.25));
    const c = (this.controls = new OrbitControls(this.camera, r.domElement));
    c.enableDamping = false; c.zoomToCursor = true; c.screenSpacePanning = true;
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    c.addEventListener("change", () => this.drawOverlay());
    c.addEventListener("start", () => { if (!editingSketch() && this.camera.up.y < 0.999) { this.camera.up.set(0, 1, 0); } });
    this.g = {}; for (const k of ["planes", "body", "edges", "preview", "sketches", "hi", "measure", "origin"]) { this.g[k] = new THREE.Group(); this.scene.add(this.g[k]); }
    this.ray = new THREE.Raycaster();
    this.drawOrigin();
    const el2 = r.domElement;
    el2.addEventListener("pointerdown", (e) => this.down(e));
    el2.addEventListener("pointermove", (e) => this.move(e));
    el2.addEventListener("pointerup", (e) => this.up(e));
    el2.addEventListener("dblclick", (e) => this.dbl(e));
    el2.addEventListener("pointerleave", () => { this.hover = null; this.drawOverlay(); });
    el2.addEventListener("contextmenu", (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.wrap);
    this.off = on((w) => this.refresh(w));
    this.mode = null;
    this.drawHud();
    this.refresh("doc");
    this.setView("iso", false);
    const loop = () => { this._raf = requestAnimationFrame(loop); this.tween(); this.controls.update(); this.renderer.render(this.scene, this.camera); this.drawTriad(); };
    loop();
  }
  dispose() { cancelAnimationFrame(this._raf); this.ro.disconnect(); this.off(); this.renderer.dispose(); }
  resize() {
    const w = this.wrap.clientWidth, h = this.wrap.clientHeight; if (!w || !h) return;
    this.w = w; this.h = h; this.renderer.setSize(w, h, false);
    const a = w / h, C = this.camera; C.left = -this.H * a; C.right = this.H * a; C.top = this.H; C.bottom = -this.H; C.updateProjectionMatrix();
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`); this.drawOverlay();
  }

  // ------------------------------------------------------------------ the model
  refresh(what) {
    if (what === "regen" || what === "doc") { this.buildBody(); this.buildPlanes(); this.buildSketches(); }
    if (what === "edit" || what === "doc" || what === "regen") this.syncMode();
    if (what === "sel" || what === "doc" || what === "regen") { this.buildHighlight(); this.buildPlanes(); this.buildSketches(); }
    if (what === "display") { this.buildBody(); this.buildPlanes(); this.buildSketches(); }
    this.drawHud(); this.drawCorner(); this.drawOverlay();
  }
  clear(k) { const g = this.g[k]; for (const o of [...g.children]) { g.remove(o); o.traverse((x) => { x.geometry?.dispose(); }); } }
  buildBody() {
    this.clear("body"); this.clear("edges"); this.clear("preview"); this.bodyMesh = null; this.adj = null;
    const R = P.R; if (!R) return;
    const D = P.display, col = new THREE.Color(P.doc.color || M.MATERIALS[P.doc.material]?.color || "#c9cfd8");
    const clip = D.section ? [this.sectionPlane()] : [];
    if (R.mesh) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(R.mesh.positions, 3)); geo.setIndex(new THREE.BufferAttribute(R.mesh.index, 1));
      geo.computeBoundingSphere();
      const editing = P.edit?.kind === "feature";
      const mat = new THREE.MeshStandardMaterial({ color: col, metalness: 0.25, roughness: 0.55, flatShading: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, clippingPlanes: clip,
        transparent: D.style === "wire", opacity: D.style === "wire" ? 0.08 : 1 });
      const m = new THREE.Mesh(geo, mat); m.userData.kind = "body"; this.g.body.add(m); this.bodyMesh = m;
      if (D.edges || D.style === "wire") {
        const eg = new THREE.EdgesGeometry(geo, 18);
        this.g.edges.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: dark() ? 0x0a0d14 : 0x1a2030, clippingPlanes: clip })));
      }
      if (editing) mat.color.lerp(new THREE.Color("#ffffff"), 0.25);
    }
    // the edited feature's own solid: yellow (adds) or red (cuts), see-through
    for (const ts of Object.values(R.tools || {})) for (const t of ts) {
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(t.mesh.positions, 3)); geo.setIndex(new THREE.BufferAttribute(t.mesh.index, 1));
      this.g.preview.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: t.mode === "cut" ? 0xe0533d : 0xf2c230, transparent: true, opacity: 0.45, depthWrite: false, flatShading: true })));
      this.g.preview.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 18), new THREE.LineBasicMaterial({ color: t.mode === "cut" ? 0xa0291a : 0xb08300 })));
    }
  }
  sectionPlane() { const s = P.display.section, n = M.AXES[s.axis] || [1, 0, 0]; return new THREE.Plane(new THREE.Vector3(...n).multiplyScalar(s.flip ? 1 : -1), (s.flip ? -1 : 1) * (s.at || 0)); }
  size() { const b = P.R?.bbox; return b ? Math.max(40, hyp(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2])) : 100; }
  buildPlanes() {
    this.clear("planes");
    const R = P.R; if (!R) return;
    const selIds = new Set(P.sel.filter((s) => s.kind === "plane" || s.kind === "feat").map((s) => s.id));
    const picking = P.edit?.kind === "pickplane"; if (editingSketch()) return;
    const show = (id) => picking || selIds.has(id) || (P.display.planes && !R.mesh) || (P.display.planes && !M.BASE_PLANES[id]);
    const sz = this.size() * 0.45;
    for (const [id, pl] of Object.entries(R.planes)) {
      if (!show(id)) continue;
      const on = selIds.has(id), hov = this.hover3?.id === id;
      const geo = new THREE.BufferGeometry(), c = (x, y) => M.toWorld(pl, x, y);
      const base = [0, 0];
      const q = [c(base[0] - sz, base[1] - sz), c(base[0] + sz, base[1] - sz), c(base[0] + sz, base[1] + sz), c(base[0] - sz, base[1] + sz)];
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]]), 3));
      const col = on ? 0xf08a24 : hov ? 0xffb066 : 0x4f86d9;
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: on || hov ? 0.22 : 0.08, side: THREE.DoubleSide, depthWrite: false }));
      m.userData = { kind: "plane", id }; this.g.planes.add(m);
      const lg = new THREE.BufferGeometry().setFromPoints([...q, q[0]].map((p) => new THREE.Vector3(...p)));
      this.g.planes.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.8 })));
    }
  }
  buildSketches() {
    this.clear("sketches");
    const R = P.R; if (!R || !P.display.sketches) return;
    const selIds = new Set(P.sel.filter((s) => s.kind === "feat").map((s) => s.id)), ed = editingSketch();
    for (const [id, s] of Object.entries(R.sketches)) {
      const f = feat(id); if (!f || f.id === ed?.id) continue;
      const used = P.doc.features.some((g) => g.sketch === id);
      if (used && !selIds.has(id) && !f.shown) continue;
      if (f.hidden && !selIds.has(id)) continue;
      const col = selIds.has(id) ? 0xf08a24 : 0x3a6fd0;
      for (const c of S.curves(s.sk)) {
        const pts = (c.closed ? [...c.pts, c.pts[0]] : c.pts).map((p) => new THREE.Vector3(...M.toWorld(s.plane, p[0], p[1])));
        const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true }));
        ln.renderOrder = 5; this.g.sketches.add(ln);
      }
    }
  }
  buildHighlight() {
    this.clear("hi");
    const face = P.sel.find((s) => s.kind === "face"); if (!face || !this.bodyMesh) return;
    const pos = P.R.mesh.positions, idx = P.R.mesh.index, out = [];
    for (const t of face.tris) for (let k = 0; k < 3; k++) { const v = idx[3 * t + k]; out.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(out), 3));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x2f9bff, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.g.hi.add(m);
  }
  drawOrigin() {
    const g = this.g.origin, L = 12;
    for (const [d, c] of [[[1, 0, 0], 0xd03a2f], [[0, 1, 0], 0x2f9b4f], [[0, 0, 1], 0x2f6bd0]]) {
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...d).multiplyScalar(L)]), new THREE.LineBasicMaterial({ color: c, depthTest: false }));
      ln.renderOrder = 6; g.add(ln);
    }
  }

  // ------------------------------------------------------------------ view orientation
  setView(name, animate = true) {
    const dirs = { front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0], top: [0, 1, 1e-4], bottom: [0, -1, 1e-4], iso: [1, 1, 1], trimetric: [1, 0.75, 1.6], dimetric: [1, 0.6, 1] };
    if (name === "fit") return this.fit(animate);
    let d = dirs[name], up = [0, 1, 0];
    if (name === "normal") { const pl = this.normalPlane(); if (!pl) return; d = pl.n; up = pl.v; }
    if (!d) return;
    this.flyTo(new THREE.Vector3(...d).normalize(), new THREE.Vector3(...up), null, animate);
  }
  normalPlane() {
    const ed = editingSketch(); if (ed) return P.R?.sketches[ed.id]?.plane || P.R?.planes[ed.plane] || (typeof ed.plane === "object" ? ed.plane : null);
    const s = P.sel[0]; if (!s) return null;
    if (s.kind === "face") return s.plane;
    if (s.kind === "plane") return P.R?.planes[s.id];
    if (s.kind === "feat") { const f = feat(s.id); if (f?.type === "sketch") return P.R?.sketches[f.id]?.plane; if (f?.type === "plane") return P.R?.planes[f.id]; }
    return null;
  }
  fit(animate = true, box = null) {
    let b = box;
    if (!b) { const bb = new THREE.Box3(); for (const k of ["body", "sketches", "preview"]) bb.expandByObject(this.g[k]); if (bb.isEmpty()) bb.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(80, 80, 80)); b = bb; }
    const ctr = b.getCenter(new THREE.Vector3()), r = Math.max(5, b.getSize(new THREE.Vector3()).length() / 2);
    const w = this.tw?.to, d = w ? w.pos.clone().sub(w.target).normalize() : this.camera.position.clone().sub(this.controls.target).normalize();   // a view still turning: fit in its final direction
    this.flyTo(d, (w ? w.up : this.camera.up).clone(), { ctr, H: r * 1.1 }, animate);
  }
  flyTo(dir, up, fit, animate) {
    const C = this.camera, T = this.controls.target, ctr = fit?.ctr || T.clone();
    const H = fit?.H ?? this.H / C.zoom;
    const to = { pos: ctr.clone().add(dir.clone().multiplyScalar(1000)), target: ctr, up: up.clone().normalize(), zoom: this.H / H };
    if (!animate) { this.tw = null; this.applyCam(to); return; }
    this.tw = { t0: performance.now(), from: { pos: C.position.clone(), target: T.clone(), up: C.up.clone(), zoom: C.zoom }, to };
  }
  applyCam(s) { const C = this.camera; C.position.copy(s.pos); this.controls.target.copy(s.target); C.up.copy(s.up); C.zoom = s.zoom; C.updateProjectionMatrix(); C.lookAt(s.target); this.drawOverlay(); }
  tween() {
    const w = this.tw; if (!w) return;
    const k = Math.min(1, (performance.now() - w.t0) / 260), e = k * k * (3 - 2 * k);
    const T0 = w.from.target, T1 = w.to.target, d0 = w.from.pos.clone().sub(T0).normalize(), d1 = w.to.pos.clone().sub(T1).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(d0, d1), qi = new THREE.Quaternion().slerp(q, e);
    const tgt = T0.clone().lerp(T1, e), dir = d0.clone().applyQuaternion(qi);
    this.applyCam({ pos: tgt.clone().add(dir.multiplyScalar(1000)), target: tgt, up: w.from.up.clone().lerp(w.to.up, e).normalize(), zoom: w.from.zoom + (w.to.zoom - w.from.zoom) * e });
    if (k >= 1) this.tw = null;
  }
  syncMode() {
    const ed = editingSketch(), m = ed ? "sketch:" + ed.id : "3d";
    if (m === this.mode) return;
    this.mode = m;
    this.controls.mouseButtons.LEFT = ed ? null : THREE.MOUSE.ROTATE;
    const C = this.camera, T = this.controls.target;
    if (ed) {
      if (!this.preSketch) this.preSketch = { dir: C.position.clone().sub(T).normalize(), zoom: C.zoom };   // the view to go back to
      this.drag = null; this.setView("normal"); this.fitSketch();
    } else {
      const pv = this.preSketch; this.preSketch = null;
      // back to the 3-D view held before the sketch (Y up; never looking straight down the up axis)
      const dir = pv && Math.abs(pv.dir.y) < 0.999 ? pv.dir : new THREE.Vector3(1, 1, 1).normalize();
      this.flyTo(dir, new THREE.Vector3(0, 1, 0), null, true); this.fit(true);
    }
    const sh = this.app.shell, want = ed ? "Sketch" : "Features";
    if (sh?.ws?.id === "part" && sh.ribbonTab !== want && (ed || sh.ribbonTab === "Sketch")) { sh.ribbonTab = want; sh.drawRibbon(); }
  }
  fitSketch() {
    const ed = editingSketch(), pl = this.plane(); if (!ed || !pl) return;
    const [x0, y0, x1, y1] = S.bounds(ed.sk), bb = new THREE.Box3();
    for (const [x, y] of [[x0, y0], [x1, y1], [0, 0]]) bb.expandByPoint(new THREE.Vector3(...M.toWorld(pl, x, y)));
    if (this.bodyMesh) bb.expandByObject(this.g.body);
    const s = bb.getSize(new THREE.Vector3()); if (s.length() < 20) bb.expandByScalar(20);
    this.fit(true, bb);
  }

  // ------------------------------------------------------------------ screen <-> plane
  plane() { const ed = editingSketch(); if (!ed) return null; return P.R?.sketches[ed.id]?.plane || (typeof ed.plane === "object" ? ed.plane : P.R?.planes[ed.plane]); }
  w2s(p) { const v = new THREE.Vector3(...p).project(this.camera); return [(v.x + 1) / 2 * this.w, (1 - v.y) / 2 * this.h]; }
  sk2s(q) { return this.w2s(M.toWorld(this.plane(), q[0], q[1])); }
  s2sk(px, py) {
    const pl = this.plane(); this.ray.setFromCamera(new THREE.Vector2(px / this.w * 2 - 1, 1 - py / this.h * 2), this.camera);
    const tp = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...pl.n), new THREE.Vector3(...pl.o)), hit = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(tp, hit)) { const o = this.ray.ray.origin; return M.toPlane(pl, [o.x, o.y, o.z]); }
    return M.toPlane(pl, [hit.x, hit.y, hit.z]);
  }
  pxmm() { return this.h / ((this.camera.top - this.camera.bottom) / this.camera.zoom); }
  xy(e) { const b = this.renderer.domElement.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }

  // ------------------------------------------------------------------ sketch hit testing and snapping
  hitSketch(px, py, opts = {}) {
    const ed = editingSketch(); if (!ed) return null;
    const sk = ed.sk, g = S.geo(sk);
    for (const b of this.boxes || []) if (px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1 && !opts.noCons) return { kind: "con", id: b.id };
    let best = null, bd = 8;
    for (const [id, p] of Object.entries(sk.pts)) { if (opts.skip?.has(id)) continue; const s = this.sk2s([p.x, p.y]), d = hyp(s[0] - px, s[1] - py); if (d < bd) { bd = d; best = { kind: "pt", id }; } }
    if (best) return best;
    const q = this.s2sk(px, py), tol = 6 / this.pxmm(); let be = null, bde = tol;
    for (const [id, e] of Object.entries(sk.ents)) {
      const d = this.distTo(sk, g, e, q); if (d < bde) { bde = d; be = { kind: "ent", id }; }
    }
    return be;
  }
  distTo(sk, g, e, q) {
    if (e.t === "line") { const a = g.P(e.a), b = g.P(e.b), d = [b[0] - a[0], b[1] - a[1]], L2 = d[0] * d[0] + d[1] * d[1] || 1, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / L2)); return hyp(a[0] + t * d[0] - q[0], a[1] + t * d[1] - q[1]); }
    if (e.t === "circle") { const c = g.P(e.c); return Math.abs(hyp(q[0] - c[0], q[1] - c[1]) - e.r); }
    if (e.t === "arc") { const c = g.P(e.c), a = g.P(e.a), b = g.P(e.b), r = hyp(a[0] - c[0], a[1] - c[1]), [a0, sw] = S.arcSweep(c, a, b); let t = Math.atan2(q[1] - c[1], q[0] - c[0]) - a0; while (t < 0) t += 2 * Math.PI; if (t > sw) return Math.min(hyp(q[0] - a[0], q[1] - a[1]), hyp(q[0] - b[0], q[1] - b[1])); return Math.abs(hyp(q[0] - c[0], q[1] - c[1]) - r); }
    if (e.t === "point") { const p = g.P(e.p); return hyp(q[0] - p[0], q[1] - p[1]); }
    return Infinity;
  }
  /* Where a click lands: an existing point, a point on a curve, or free (with horizontal / vertical inference from `from`). */
  snap(px, py, from = null, skip = null) {
    const ed = editingSketch(), sk = ed.sk, g = S.geo(sk);
    const h = this.hitSketch(px, py, { noCons: true, skip });
    if (h?.kind === "pt") { const p = sk.pts[h.id]; return { kind: "pt", id: h.id, x: p.x, y: p.y }; }
    let q = this.s2sk(px, py), infer = null;
    if (h?.kind === "ent") {
      const e = sk.ents[h.id];
      if (e.t === "line") { const a = g.P(e.a), b = g.P(e.b), d = [b[0] - a[0], b[1] - a[1]], L2 = d[0] * d[0] + d[1] * d[1] || 1, t = ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / L2; q = [a[0] + t * d[0], a[1] + t * d[1]]; }
      else if (e.t === "circle" || e.t === "arc") { const c = g.P(e.c), r = g.radius(h.id), d = hyp(q[0] - c[0], q[1] - c[1]) || 1; q = [c[0] + (q[0] - c[0]) * r / d, c[1] + (q[1] - c[1]) * r / d]; }
      if (e.t !== "point") return { kind: "on", id: h.id, x: q[0], y: q[1] };
    }
    if (from && P.opts.autoRel) {
      const dx = q[0] - from.x, dy = q[1] - from.y, t = Math.tan(3 * Math.PI / 180);
      if (Math.abs(dy) < t * Math.abs(dx) && Math.abs(dx) > 1e-9) { q = [q[0], from.y]; infer = "horizontal"; }
      else if (Math.abs(dx) < t * Math.abs(dy)) { q = [from.x, q[1]]; infer = "vertical"; }
    }
    // line up with an existing point (dotted inference line), within 6 px
    if (!infer) {
      const tol = 6 / this.pxmm();
      for (const [id, p] of Object.entries(sk.pts)) { if (Math.abs(p.x - q[0]) < tol) { q = [p.x, q[1]]; this.guide = { id, ax: "v" }; break; } if (Math.abs(p.y - q[1]) < tol) { q = [q[0], p.y]; this.guide = { id, ax: "h" }; break; } }
    }
    return { kind: "free", x: q[0], y: q[1], infer };
  }

  // ------------------------------------------------------------------ pointer
  down(e) {
    if (this.modApply) { const f = this.modApply; f(true); if (e.button === 0) return; }
    this._down = { x: e.clientX, y: e.clientY, b: e.button };
    const ed = editingSketch(); if (!ed) return;
    const [px, py] = this.xy(e);
    if (e.button === 2) { if (P.draft) { P.draft = null; this.drawOverlay(); } return; }
    if (e.button !== 0) return;
    if (P.tool === "select") {
      const h = this.hitSketch(px, py);
      if (!h) { if (!e.shiftKey && !e.ctrlKey && !e.metaKey) { P.sel = []; emit("sel"); } return; }
      const key = (s) => s.kind + ":" + s.id, have = P.sel.some((s) => key(s) === key(h));
      if (e.shiftKey || e.ctrlKey || e.metaKey) P.sel = have ? P.sel.filter((s) => key(s) !== key(h)) : [...P.sel, h];
      else if (!have) P.sel = [h];
      emit("sel");
      this.drag = { h, before: JSON.stringify(P.doc), start: this.s2sk(px, py), moved: false };
      if (h.kind === "ent") { const en = ed.sk.ents[h.id]; this.drag.pts0 = Object.fromEntries(S.entPoints(en).map((p) => [p, { ...ed.sk.pts[p] }])); }
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    this.toolClick(px, py, e);
  }
  move(e) {
    const [px, py] = this.xy(e); this.mouse = [px, py];
    const ed = editingSketch();
    if (!ed) { this.hover3d(px, py); return; }
    const q = this.s2sk(px, py); this.cursor = q;
    if (this.drag) { this.dragTo(q, e); return; }
    this.guide = null;
    this.hover = P.tool === "select" || P.tool === "dim" || P.tool === "fillet" ? this.hitSketch(px, py, { noCons: P.tool !== "select" }) : null;
    if (P.draft?.tool === "arc" && P.draft.a) { const c = P.draft.c, a0 = Math.atan2(q[1] - c.y, q[0] - c.x); if (P.draft.last != null) { let d = a0 - P.draft.last; d = Math.atan2(Math.sin(d), Math.cos(d)); P.draft.sweep = (P.draft.sweep || 0) + d; } P.draft.last = a0; }
    this.drawOverlay();
  }
  up(e) {
    const d = this._down; this._down = null;
    if (this.drag) {
      const dr = this.drag; this.drag = null;
      if (dr.moved) commitFrom(dr.before, "Drag " + (dr.h.kind === "con" ? "dimension" : "sketch geometry"));
      return;
    }
    if (!d || editingSketch()) return;
    if (d.b === 0 && hyp(e.clientX - d.x, e.clientY - d.y) < 4) this.pick3d(...this.xy(e), e);
  }
  dbl(e) {
    const ed = editingSketch(); if (!ed) { const pl = this.normalPlane(); if (pl && P.sel[0]?.kind === "feat") emit("editfeat"); return; }
    const [px, py] = this.xy(e), h = this.hitSketch(px, py);
    if (h?.kind === "con") { const c = ed.sk.cons.find((x) => x.id === h.id); if (c && S.DIMS.has(c.t)) this.modify(c, px, py); }
  }
  dragTo(q, e) {
    const ed = editingSketch(), sk = ed.sk, dr = this.drag, h = dr.h;
    dr.moved = true;
    if (h.kind === "con") {
      const c = sk.cons.find((x) => x.id === h.id); if (!c) return;
      const G = this.dimGeom(sk, c); if (G?.setOff) G.setOff(q);
      this.drawOverlay(); return;
    }
    let hold = new Set();
    if (h.kind === "pt") { const p = sk.pts[h.id]; if (p.fixed) return; p.x = q[0]; p.y = q[1]; hold.add(h.id); }
    else {
      const en = sk.ents[h.id]; if (!en) return;
      if (en.t === "circle") { const c = sk.pts[en.c]; en.r = Math.max(1e-3, hyp(q[0] - c.x, q[1] - c.y)); hold = new Set([en.c]); }
      else { const dx = q[0] - dr.start[0], dy = q[1] - dr.start[1]; for (const [id, p0] of Object.entries(dr.pts0)) { if (sk.pts[id].fixed) continue; sk.pts[id].x = p0.x + dx; sk.pts[id].y = p0.y + dy; hold.add(id); } }
    }
    M.applyDimExprs(sk, evaluator());
    S.solve(sk, { hold });
    this.drawOverlay();
  }

  // ------------------------------------------------------------------ 3-D picking
  hits(px, py) {
    this.ray.setFromCamera(new THREE.Vector2(px / this.w * 2 - 1, 1 - py / this.h * 2), this.camera);
    const objs = [...this.g.planes.children.filter((o) => o.isMesh)]; if (this.bodyMesh) objs.push(this.bodyMesh);
    const hs = this.ray.intersectObjects(objs, false), bi = hs.findIndex((h) => h.object === this.bodyMesh);
    if (bi > 0) hs.unshift(hs.splice(bi, 1)[0]);   // the part's faces win over the see-through reference planes (pick a plane off the part or in the tree)
    return hs;
  }
  hover3d(px, py) {
    if (this._down) return;
    const h = this.hits(px, py)[0], id = h?.object.userData.kind === "plane" ? h.object.userData.id : null;
    if ((this.hover3?.id || null) !== id) { this.hover3 = id ? { id } : null; this.buildPlanes(); }
    if (P.tool === "measure") this.drawOverlay();
  }
  pick3d(px, py, e) {
    const hs = this.hits(px, py), h = hs[0], add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (P.tool === "measure" && h) return this.measurePick(h, px, py);
    let s = null;
    if (h?.object.userData.kind === "plane") s = { kind: "plane", id: h.object.userData.id };
    else if (h?.object === this.bodyMesh) s = this.faceAt(h.faceIndex);
    if (P.edit?.kind === "pickplane" && s) { const then = P.edit.then; P.edit = null; then(s); return; }
    P.sel = s ? (add ? [...P.sel, s] : [s]) : add ? P.sel : [];
    emit("sel");
  }
  /* The planar face of a triangle: its coplanar neighbors. */
  faceAt(t0) {
    const pos = P.R.mesh.positions, idx = P.R.mesh.index, nt = idx.length / 3;
    const pt = (v) => [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]];
    const nrm = (t) => M.V.unit(M.V.cross(M.V.sub(pt(idx[3 * t + 1]), pt(idx[3 * t])), M.V.sub(pt(idx[3 * t + 2]), pt(idx[3 * t]))));
    if (!this.adj) { this.adj = new Map(); for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const v = idx[3 * t + k]; (this.adj.get(v) || this.adj.set(v, []).get(v)).push(t); } }
    const n = nrm(t0), d = M.V.dot(n, pt(idx[3 * t0])), seen = new Set([t0]), list = [t0];
    for (let i = 0; i < list.length; i++) for (let k = 0; k < 3; k++) for (const o of this.adj.get(idx[3 * list[i] + k]) || []) {
      if (seen.has(o)) continue; seen.add(o);
      if (M.V.dot(nrm(o), n) > 1 - 1e-6 && Math.abs(M.V.dot(n, pt(idx[3 * o])) - d) < 1e-4 * this.size()) list.push(o);
    }
    let c = [0, 0, 0]; for (const t of list) for (let k = 0; k < 3; k++) c = M.V.add(c, pt(idx[3 * t + k]));
    c = M.V.mul(c, 1 / (3 * list.length));
    const planar = list.length > 1 || true;
    return { kind: "face", id: "face" + t0, tris: list, plane: M.planeFrom(M.V.sub(c, M.V.mul(n, M.V.dot(n, c) - d)), n), planar, area: null };
  }
  measurePick(h, px, py) {
    let p = h.point.toArray();
    if (h.object === this.bodyMesh) {   // snap to the nearest vertex of the triangle within 12 px
      const idx = P.R.mesh.index, pos = P.R.mesh.positions; let bd = 12;
      for (let k = 0; k < 3; k++) { const v = idx[3 * h.faceIndex + k], q = [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]], s = this.w2s(q), d = hyp(s[0] - px, s[1] - py); if (d < bd) { bd = d; p = q; } }
    }
    const m = (this.meas ||= []); if (m.length >= 2) m.length = 0; m.push(p);
    this.clear("measure");
    if (m.length === 2) this.g.measure.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(m.map((q) => new THREE.Vector3(...q))), new THREE.LineBasicMaterial({ color: 0xf08a24, depthTest: false })));
    for (const q of m) { const s = new THREE.Mesh(new THREE.SphereGeometry(this.size() * 0.006, 12, 8), new THREE.MeshBasicMaterial({ color: 0xf08a24, depthTest: false })); s.position.set(...q); this.g.measure.add(s); }
    if (m.length === 2) { const d = M.V.sub(m[1], m[0]); this.app.log(`Measure: ${fmtL(M.V.len(d))} ${P.doc.units}  (dx ${fmtL(d[0])}, dy ${fmtL(d[1])}, dz ${fmtL(d[2])})`, "ok"); }
    this.drawOverlay();
  }
  clearMeasure() { this.meas = []; this.clear("measure"); this.drawOverlay(); }

  // ------------------------------------------------------------------ the sketch tools
  toolClick(px, py, e) {
    const ed = editingSketch(), D = P.draft, T = P.tool;
    const sn = this.snap(px, py, D?.a || D?.c || null);
    const ptFrom = (sk, s) => {
      if (s.kind === "pt") return s.id;
      const id = S.addPoint(sk, s.x, s.y);
      if (s.kind === "on" && P.opts.autoRel) { const en = sk.ents[s.id]; S.addCon(sk, en.t === "line" ? { t: "ptonline", p: id, e: s.id } : { t: "ptoncircle", p: id, e: s.id }); }
      return id;
    };
    const merge = (sk, from, s) => { // a new point lands on an existing one: use that one
      if (s.kind === "pt") { for (const en of Object.values(sk.ents)) for (const k of ["a", "b", "c", "p"]) if (en[k] === from) en[k] = s.id; for (const c of sk.cons) for (const k of ["a", "b", "p"]) if (c[k] === from) c[k] = s.id; delete sk.pts[from]; }
      else if (s.kind === "on" && P.opts.autoRel) { const en = sk.ents[s.id]; S.addCon(sk, en.t === "line" ? { t: "ptonline", p: from, e: s.id } : { t: "ptoncircle", p: from, e: s.id }); }
    };
    switch (T) {
      case "line": case "centerline": {
        if (!D) { P.draft = { tool: T, a: sn }; break; }
        if (sn.kind === "pt" && D.a.kind === "pt" && sn.id === D.a.id) break;
        let endId = null;
        skCommit(T === "line" ? "Line" : "Centerline", (sk) => {
          const a = ptFrom(sk, D.a), b = ptFrom(sk, sn), id = S.addLine(sk, a, b, T === "centerline");
          if (sn.infer) S.addCon(sk, { t: sn.infer, e: id });
          endId = b; if (!D.start) D.start = a;
        });
        if (T === "centerline" || (sn.kind === "pt" && sn.id === D.start)) P.draft = null;
        else { const p = editingSketch().sk.pts[endId]; P.draft = { tool: T, a: { kind: "pt", id: endId, x: p.x, y: p.y }, start: D.start }; }
        break;
      }
      case "rect": case "crect": {
        if (!D) { P.draft = { tool: T, a: sn }; break; }
        skCommit(T === "rect" ? "Corner rectangle" : "Center rectangle", (sk) => {
          if (T === "rect") { const r = S.rectangle(sk, D.a.x, D.a.y, sn.x, sn.y); merge(sk, r.pts[0], D.a); merge(sk, r.pts[2], sn); }
          else {
            const dx = Math.abs(sn.x - D.a.x), dy = Math.abs(sn.y - D.a.y), r = S.rectangle(sk, D.a.x - dx, D.a.y - dy, D.a.x + dx, D.a.y + dy);
            const c = ptFrom(sk, D.a), diag = S.addLine(sk, r.pts[0], r.pts[2], true); S.addCon(sk, { t: "midpoint", p: c, e: diag });
          }
        });
        P.draft = null; break;
      }
      case "circle": {
        if (!D) { P.draft = { tool: T, c: sn, a: null }; break; }
        const r = hyp(sn.x - D.c.x, sn.y - D.c.y); if (r < 1e-6) break;
        skCommit("Circle", (sk) => { S.addCircle(sk, ptFrom(sk, D.c), r); });
        P.draft = null; break;
      }
      case "arc": {
        if (!D) { P.draft = { tool: T, c: sn }; break; }
        if (!D.a) { if (hyp(sn.x - D.c.x, sn.y - D.c.y) < 1e-6) break; D.a = sn; D.sweep = 0; D.last = Math.atan2(sn.y - D.c.y, sn.x - D.c.x); break; }
        const r = hyp(D.a.x - D.c.x, D.a.y - D.c.y), ang = Math.atan2(sn.y - D.c.y, sn.x - D.c.x), bxy = [D.c.x + r * Math.cos(ang), D.c.y + r * Math.sin(ang)];
        skCommit("Centerpoint arc", (sk) => {
          const c = ptFrom(sk, D.c), a = ptFrom(sk, D.a), b = sn.kind === "pt" ? sn.id : S.addPoint(sk, ...bxy);
          if ((D.sweep || 0) >= 0) S.addArc(sk, c, a, b); else S.addArc(sk, c, b, a);
        });
        P.draft = null; break;
      }
      case "slot": {
        if (!D) { P.draft = { tool: T, a: sn }; break; }
        if (!D.b) { if (hyp(sn.x - D.a.x, sn.y - D.a.y) < 1e-6) break; D.b = sn; break; }
        const A = [D.a.x, D.a.y], B = [D.b.x, D.b.y], L = hyp(B[0] - A[0], B[1] - A[1]), d = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], n = [-d[1], d[0]];
        const q = this.s2sk(px, py), r = Math.max(1e-3, Math.abs((q[0] - A[0]) * n[0] + (q[1] - A[1]) * n[1]));
        skCommit("Straight slot", (sk) => {
          const c1 = ptFrom(sk, D.a), c2 = ptFrom(sk, D.b), p = (c, s) => S.addPoint(sk, c[0] + s * n[0] * r, c[1] + s * n[1] * r);
          const p1 = p(A, -1), p2 = p(B, -1), p3 = p(B, 1), p4 = p(A, 1);
          const l1 = S.addLine(sk, p1, p2), l2 = S.addLine(sk, p3, p4), a1 = S.addArc(sk, c2, p2, p3), a2 = S.addArc(sk, c1, p4, p1);
          S.addLine(sk, c1, c2, true);
          for (const [l, a] of [[l1, a1], [l2, a1], [l1, a2], [l2, a2]]) S.addCon(sk, { t: "tangent", e: l, f: a });
          S.addCon(sk, { t: "equal", e: a1, f: a2 });
        });
        P.draft = null; break;
      }
      case "polygon": {
        if (!D) { P.draft = { tool: T, c: sn }; break; }
        const n = Math.max(3, Math.min(64, Math.round(P.opts.sides || 6))), r = hyp(sn.x - D.c.x, sn.y - D.c.y), a0 = Math.atan2(sn.y - D.c.y, sn.x - D.c.x); if (r < 1e-6) break;
        skCommit(`Polygon (${n} sides)`, (sk) => {
          const c = ptFrom(sk, D.c), circ = S.addCircle(sk, c, r, true), pts = [];
          for (let i = 0; i < n; i++) { const a = a0 + 2 * Math.PI * i / n; pts.push(S.addPoint(sk, D.c.x + r * Math.cos(a), D.c.y + r * Math.sin(a))); }
          const ls = pts.map((p, i) => S.addLine(sk, p, pts[(i + 1) % n]));
          pts.forEach((p) => S.addCon(sk, { t: "ptoncircle", p, e: circ }));
          for (let i = 1; i < n; i++) S.addCon(sk, { t: "equal", e: ls[0], f: ls[i] });
        });
        P.draft = null; break;
      }
      case "point": skCommit("Sketch point", (sk) => { S.addSkPoint(sk, ptFrom(sk, sn)); }); break;
      case "fillet": {
        const h = this.hitSketch(px, py, { noCons: true });
        if (h?.kind !== "pt") { this.app.status("Sketch fillet: click a corner where two lines meet", "err"); break; }
        const lines = Object.values(ed.sk.ents).filter((en) => en.t === "line" && !en.cons && (en.a === h.id || en.b === h.id));
        if (lines.length !== 2) { this.app.status("Sketch fillet: that point is not a corner of exactly two lines", "err"); break; }
        const r = (+P.opts.fillet || 1) * U();
        skCommit(`Sketch fillet R${fmtL(r)}`, (sk) => { sk.fillets = sk.fillets || {}; sk.fillets[h.id] = r; });
        break;
      }
      case "dim": this.dimClick(px, py); break;
    }
    this.drawOverlay();
  }
  /* Smart Dimension: one pick (circle, arc, line) or two (points, point and line, two lines). */
  dimClick(px, py) {
    const ed = editingSketch(), sk = ed.sk, D = P.draft, hc = this.hitSketch(px, py);
    if (hc?.kind === "con") { const c = sk.cons.find((x) => x.id === hc.id); if (c && S.DIMS.has(c.t)) { P.draft = null; return this.modify(c, px, py); } }
    const h = this.hitSketch(px, py, { noCons: true });
    const kindOf = (x) => (x.kind === "pt" ? "pt" : sk.ents[x.id].t === "point" ? "pt" : sk.ents[x.id].t);
    const ptId = (x) => (x.kind === "pt" ? x.id : sk.ents[x.id].p);
    const make = (c) => {
      const same = sk.cons.find((x) => S.DIMS.has(x.t) && ["e", "f", "a", "b", "p"].every((k) => (x[k] ?? null) === (c[k] ?? null)) && (x.t === c.t || (/distance$/.test(x.t) && c.t === "distance")));
      if (same) { P.draft = null; return this.modify(same, px, py); }
      const st0 = S.status(sk); let made = null;
      skCommit("Dimension", (s) => { const id = S.addCon(s, { ...c, v: 0 }); const cc = s.cons.find((x) => x.id === id); cc.v = S.measure(s, cc); if (c.t === "hdistance" || c.t === "vdistance") { cc.s = Math.sign(cc.v) || 1; cc.v = Math.abs(cc.v); } if (c.t === "angle") { cc.s = Math.sign(cc.v) || 1; cc.v = Math.abs(cc.v); }
        const st1 = S.status(s); if (st1.redundant > st0.redundant || st1.state === "over") { cc.driven = true; } made = cc; });
      P.draft = null;
      if (made) { if (made.driven) this.app.status("That dimension would over-define the sketch: added as a driven (reference) dimension", ""); else this.modify(made, px, py, true); }
    };
    if (!h) {
      if (D?.first && kindOf(D.first) === "line") return make({ t: "length", e: D.first.id });
      P.draft = null; return;
    }
    const k = kindOf(h);
    if (!D?.first) {
      if (k === "circle") return make({ t: "diameter", e: h.id });
      if (k === "arc") return make({ t: "radius", e: h.id });
      P.draft = { tool: "dim", first: h }; return;
    }
    const f = D.first, kf = kindOf(f);
    if (kf === "pt" && k === "pt") { if (ptId(f) === ptId(h)) return; return make({ t: "distance", a: ptId(f), b: ptId(h) }); }
    if (kf === "pt" && k === "line") return make({ t: "pldist", p: ptId(f), e: h.id });
    if (kf === "line" && k === "pt") return make({ t: "pldist", p: ptId(h), e: f.id });
    if (kf === "line" && k === "line") {
      if (f.id === h.id) return make({ t: "length", e: f.id });
      const g = S.geo(sk), d = (id) => { const e = sk.ents[id], a = g.P(e.a), b = g.P(e.b); return [b[0] - a[0], b[1] - a[1]]; }, u = d(f.id), v = d(h.id);
      if (Math.abs(u[0] * v[1] - u[1] * v[0]) / (hyp(...u) * hyp(...v)) < 1e-6) return make({ t: "pldist", p: sk.ents[h.id].a, e: f.id });
      return make({ t: "angle", e: f.id, f: h.id });
    }
    if ((kf === "circle" || kf === "arc") && k === "pt") return make({ t: "distance", a: sk.ents[f.id].c, b: ptId(h) });
    if (kf === "pt" && (k === "circle" || k === "arc")) return make({ t: "distance", a: ptId(f), b: sk.ents[h.id].c });
    if ((kf === "circle" || kf === "arc") && (k === "circle" || k === "arc")) return make({ t: "distance", a: sk.ents[f.id].c, b: sk.ents[h.id].c });
    P.draft = { tool: "dim", first: h };
  }
  /* The Modify box (SolidWorks): type a value, an equation (=w/2) or a unit (0.25in). */
  modify(c, px, py, isNew = false) {
    this.wrap.querySelector(".pd-modify")?.remove(); this.modApply = null;
    const ang = c.t === "angle", cur = ang ? (+c.v).toFixed(2) : fmtL(c.v);
    const inp = el("input", { value: c.expr || cur, "aria-label": "Dimension value", spellcheck: "false" });
    const kinds = /^(distance|hdistance|vdistance)$/.test(c.t) ? el("div", { class: "pd-mod-kinds" }, ...[["distance", "Aligned"], ["hdistance", "Horizontal"], ["vdistance", "Vertical"]].map(([t, l]) =>
      el("button", { class: c.t === t ? "on" : null, onclick: () => { skCommit("Dimension type", (sk) => { const x = sk.cons.find((y) => y.id === c.id); x.t = t; delete x.expr; const m = S.measure(sk, { ...x, s: 1 }); x.s = Math.sign(m) || 1; x.v = Math.abs(m); }); box.remove(); this.modify(editingSketch().sk.cons.find((y) => y.id === c.id), px, py, isNew); } }, l))) : null;
    const apply = (outside = false) => {
      const txt = inp.value.trim(); if (!txt || (outside && txt === (c.expr || cur))) return close();
      const ev = evaluator(), isExpr = /[A-Za-z_(=]/.test(txt.replace(/(mm|in|deg)$/, "")) || txt.startsWith("=");
      const v = ev(txt, ang ? "ang" : "len");
      if (!Number.isFinite(v) || (!ang && v <= 0 && !/distance/.test(c.t))) { inp.classList.add("bad"); this.app.status(`"${txt}" is not a value or a known equation`, "err"); return; }
      const before = JSON.stringify(P.doc), ed = editingSketch(), x = ed.sk.cons.find((y) => y.id === c.id);
      x.v = Math.abs(v); if (isExpr) x.expr = txt.startsWith("=") ? txt : "=" + txt; else delete x.expr;
      const wasDriven = !!x.driven; delete x.driven;   // a value typed into a driven dimension: make it drive, if the sketch allows
      M.applyDimExprs(ed.sk, ev);
      const st = S.solve(ed.sk);
      if (!st.ok || (wasDriven && st.redundant > 0)) { P.doc = JSON.parse(before); this.app.status(wasDriven ? "That dimension is driven (reference): another dimension or relation already sets it. Delete that one first, or untick Driven." : "The sketch cannot be solved with that value (it would turn inside out or conflict)", "err"); inp.classList.add("bad"); emit("doc"); return; }
      commitFrom(before, `Dimension = ${txt}`); close();
    };
    const close = () => { box.remove(); this.modApply = null; this.drawOverlay(); };
    inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") apply(); if (e.key === "Escape") close(); });
    const box = el("div", { class: "pd-modify", style: { left: Math.min(this.w - 230, px + 14) + "px", top: Math.min(this.h - 90, py + 10) + "px" } },
      el("div", { class: "pd-mod-h" }, isNew ? "Modify (new dimension)" : "Modify", el("span", { class: "muted" }, ang ? " °" : " " + P.doc.units)),
      el("div", { class: "pd-mod-row" }, inp, el("button", { class: "ok", title: "OK (Enter)", onclick: apply }, "✓"), el("button", { class: "x", title: "Cancel (Esc)", onclick: close }, "✕")),
      kinds, el("div", { class: "pd-mod-tip" }, "A number, a unit (0.25in, 6mm), or an equation: =t*2, =w/2"));
    this.wrap.append(box); inp.focus(); inp.select(); this.modApply = apply;
  }

  // ------------------------------------------------------------------ dimensions: geometry for drawing and dragging
  dimGeom(sk, c) {
    const g = S.geo(sk), px = this.pxmm(), def = 26 / px;
    const lin = (A, B, m) => {
      const n = [-m[1], m[0]], dA = A[0] * n[0] + A[1] * n[1], dB = B[0] * n[0] + B[1] * n[1];
      const off = c.off ?? def, base = (off >= 0 ? Math.max(dA, dB) : Math.min(dA, dB)) + off;
      const Ad = [A[0] + n[0] * (base - dA), A[1] + n[1] * (base - dA)], Bd = [B[0] + n[0] * (base - dB), B[1] + n[1] * (base - dB)];
      return { ext: [[A, Ad], [B, Bd]], line: [Ad, Bd], arrows: [[Ad, Bd], [Bd, Ad]], text: [(Ad[0] + Bd[0]) / 2 + n[0] * 8 / px, (Ad[1] + Bd[1]) / 2 + n[1] * 8 / px],
        setOff: (q) => { const d = q[0] * n[0] + q[1] * n[1], b0 = Math.max(dA, dB), b1 = Math.min(dA, dB); c.off = d >= b0 ? d - b0 : d <= b1 ? d - b1 : d - b0; } };
    };
    const E = (id) => sk.ents[id];
    switch (c.t) {
      case "distance": case "hdistance": case "vdistance": { const A = g.P(c.a), B = g.P(c.b); let m = c.t === "hdistance" ? [1, 0] : c.t === "vdistance" ? [0, 1] : [B[0] - A[0], B[1] - A[1]]; const l = hyp(...m) || 1; m = [m[0] / l, m[1] / l]; if (c.t !== "distance" && ((c.t === "hdistance" ? B[0] - A[0] : B[1] - A[1]) < 0)) m = [-m[0], -m[1]]; return lin(A, B, m); }
      case "length": { const e = E(c.e), A = g.P(e.a), B = g.P(e.b), l = hyp(B[0] - A[0], B[1] - A[1]) || 1; return lin(A, B, [(B[0] - A[0]) / l, (B[1] - A[1]) / l]); }
      case "pldist": { const e = E(c.e), A = g.P(e.a), B = g.P(e.b), p = g.P(c.p), d = [B[0] - A[0], B[1] - A[1]], L2 = d[0] * d[0] + d[1] * d[1] || 1, t = ((p[0] - A[0]) * d[0] + (p[1] - A[1]) * d[1]) / L2, F = [A[0] + t * d[0], A[1] + t * d[1]], m = [p[0] - F[0], p[1] - F[1]], l = hyp(...m) || 1; return lin(F, p, [m[0] / l, m[1] / l]); }
      case "radius": case "diameter": {
        const C = g.center(c.e), r = g.radius(c.e), a = c.ang ?? Math.PI / 4, u = [Math.cos(a), Math.sin(a)], tip = [C[0] + u[0] * r, C[1] + u[1] * r], out = [C[0] + u[0] * (r + 22 / px), C[1] + u[1] * (r + 22 / px)];
        const from = c.t === "diameter" ? [C[0] - u[0] * r, C[1] - u[1] * r] : C;
        return { ext: [], line: [from, out], arrows: c.t === "diameter" ? [[from, tip], [tip, from]] : [[tip, C]], text: [out[0] + u[0] * 14 / px, out[1] + u[1] * 14 / px], setOff: (q) => { c.ang = Math.atan2(q[1] - C[1], q[0] - C[0]); } };
      }
      case "angle": {
        const e = E(c.e), f = E(c.f), a1 = g.P(e.a), b1 = g.P(e.b), a2 = g.P(f.a), b2 = g.P(f.b), u = [b1[0] - a1[0], b1[1] - a1[1]], v = [b2[0] - a2[0], b2[1] - a2[1]];
        const den = u[0] * v[1] - u[1] * v[0]; if (Math.abs(den) < 1e-12) return null;
        const t = ((a2[0] - a1[0]) * v[1] - (a2[1] - a1[1]) * v[0]) / den, X = [a1[0] + t * u[0], a1[1] + t * u[1]];
        const R = c.off ?? 40 / px, t0 = Math.atan2(u[1], u[0]); let sw = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
        const pts = []; for (let i = 0; i <= 24; i++) { const a = t0 + sw * i / 24; pts.push([X[0] + R * Math.cos(a), X[1] + R * Math.sin(a)]); }
        const mid = t0 + sw / 2;
        return { ext: [], poly: pts, arrows: [], text: [X[0] + (R + 14 / px) * Math.cos(mid), X[1] + (R + 14 / px) * Math.sin(mid)], setOff: (q) => { c.off = Math.max(5 / px, hyp(q[0] - X[0], q[1] - X[1])); } };
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ the overlay (sketch, dimensions, glyphs, measure)
  drawOverlay() {
    if (!this.w) return;
    const svg = this.svg; svg.replaceChildren(); this.boxes = [];
    if (P.tool === "measure" && this.meas?.length === 2) {
      const [a, b] = this.meas, s = this.w2s(M.V.mul(M.V.add(a, b), 0.5)), d = M.V.sub(b, a);
      const t = sv("text", { x: s[0] + 8, y: s[1] - 8, class: "pd-meas" }); t.textContent = `${fmtL(M.V.len(d))} ${P.doc.units}  Δ ${fmtL(d[0])}, ${fmtL(d[1])}, ${fmtL(d[2])}`; svg.append(t);
    }
    const ed = editingSketch(); if (!ed || !this.plane()) { this.drawFoot(); return; }
    const sk = ed.sk, g = S.geo(sk), key = JSON.stringify(sk);
    if (key !== this.stKey) { this.stKey = key; this.st = S.status(sk); }
    const st = this.st, dk = dark();
    const selKey = new Set(P.sel.map((s) => s.kind + ":" + s.id)), hv = this.hover ? this.hover.kind + ":" + this.hover.id : "";
    const colEnt = (id, e) => (selKey.has("ent:" + id) ? COL.sel : hv === "ent:" + id ? COL.hover : st.state === "over" ? COL.over : st.entDef[id] ? (dk ? COL.fullDark : COL.full) : COL.under);
    const path = (pts, a) => { const d = pts.map((p, i) => { const s = this.sk2s(p); return (i ? "L" : "M") + s[0].toFixed(1) + " " + s[1].toFixed(1); }).join(""); svg.append(sv("path", { d, fill: "none", ...a })); };
    // origin
    const o = this.sk2s([0, 0]), ux = this.sk2s([1, 0]), uy = this.sk2s([0, 1]);
    const dir = (p) => { const l = hyp(p[0] - o[0], p[1] - o[1]) || 1; return [(p[0] - o[0]) / l, (p[1] - o[1]) / l]; };
    const ax = dir(ux), ay = dir(uy);
    svg.append(sv("path", { d: `M${o[0]} ${o[1]}l${ax[0] * 22} ${ax[1] * 22}M${o[0]} ${o[1]}l${ay[0] * 22} ${ay[1] * 22}`, stroke: "#d03a2f", "stroke-width": 1.5, fill: "none" }));
    // fillet trims
    const cv = S.curves(sk), trimmed = new Map(cv.filter((c) => c.id && sk.ents[c.id]?.t === "line").map((c) => [c.id, c.pts]));
    for (const c of cv) if (c.fillet) path(c.pts, { stroke: st.state === "over" ? COL.over : dk ? COL.fullDark : COL.full, "stroke-width": 1.6 });
    for (const [id, e] of Object.entries(sk.ents)) {
      const col = colEnt(id, e), a = { stroke: col, "stroke-width": selKey.has("ent:" + id) || hv === "ent:" + id ? 2.6 : 1.6, "stroke-dasharray": e.cons ? "7 4 2 4" : null };
      if (e.cons) a.stroke = selKey.has("ent:" + id) ? COL.sel : hv === "ent:" + id ? COL.hover : COL.cons;
      if (e.t === "line") path(trimmed.get(id) || [g.P(e.a), g.P(e.b)], a);
      else if (e.t === "circle") { const pts = S.arcPoints(g.P(e.c), e.r, 0, 2 * Math.PI, 0.2 / this.pxmm()); path(pts, a); }
      else if (e.t === "arc") { const c = g.P(e.c), A = g.P(e.a), B = g.P(e.b), [a0, sw] = S.arcSweep(c, A, B); path(S.arcPoints(c, hyp(A[0] - c[0], A[1] - c[1]), a0, sw, 0.2 / this.pxmm()), a); }
    }
    // points
    const used = new Set(); for (const e of Object.values(sk.ents)) for (const p of S.entPoints(e)) used.add(p);
    for (const [id, p] of Object.entries(sk.pts)) {
      if (!used.has(id) && id !== "O") continue;
      const s = this.sk2s([p.x, p.y]), on = selKey.has("pt:" + id) || hv === "pt:" + id, skp = Object.values(sk.ents).some((e) => e.t === "point" && e.p === id);
      const col = on ? COL.sel : id === "O" ? "#d03a2f" : st.ptDef[id] ? (dk ? COL.fullDark : COL.full) : COL.under;
      if (skp) svg.append(sv("path", { d: `M${s[0] - 5} ${s[1]}h10M${s[0]} ${s[1] - 5}v10`, stroke: col, "stroke-width": 1.6 }));
      svg.append(sv("circle", { cx: s[0], cy: s[1], r: on ? 4.2 : id === "O" ? 3 : 2.6, fill: col }));
      if (sk.fillets?.[id]) { const t = sv("text", { x: s[0] + 7, y: s[1] - 7, class: "pd-fil" }); t.textContent = "R" + fmtL(sk.fillets[id]); svg.append(t); }
    }
    // dimensions
    const tc = dk ? COL.dimDark : COL.dim;
    for (const c of sk.cons) {
      if (!S.DIMS.has(c.t)) continue;
      const G = this.dimGeom(sk, c); if (!G) continue;
      const on = selKey.has("con:" + c.id) || hv === "con:" + c.id, col = on ? COL.sel : c.driven ? COL.driven : tc, a = { stroke: col, "stroke-width": 1, fill: "none" };
      for (const [p, q] of G.ext) path([p, q], { ...a, "stroke-opacity": 0.7 });
      if (G.line) path(G.line, a); if (G.poly) path(G.poly, a);
      for (const [tip, from] of G.arrows) { const s = this.sk2s(tip), f = this.sk2s(from), l = hyp(f[0] - s[0], f[1] - s[1]) || 1, d = [(f[0] - s[0]) / l, (f[1] - s[1]) / l], n = [-d[1], d[0]]; svg.append(sv("path", { d: `M${s[0]} ${s[1]}L${s[0] + d[0] * 9 + n[0] * 3} ${s[1] + d[1] * 9 + n[1] * 3}L${s[0] + d[0] * 9 - n[0] * 3} ${s[1] + d[1] * 9 - n[1] * 3}Z`, fill: col })); }
      const val = c.t === "angle" ? (+c.v).toFixed(1) + "°" : (c.t === "diameter" ? "⌀" : c.t === "radius" ? "R" : "") + fmtL(c.v);
      const label = (c.expr ? "Σ " : "") + (c.driven ? `(${val})` : val), s = this.sk2s(G.text);
      const t = sv("text", { x: s[0], y: s[1] + 4, class: "pd-dim" + (on ? " on" : "") + (c.driven ? " driven" : ""), "text-anchor": "middle" }); t.textContent = label;
      const w = label.length * 7 + 8; svg.append(sv("rect", { x: s[0] - w / 2, y: s[1] - 9, width: w, height: 17, rx: 3, class: "pd-dimbg" + (on ? " on" : "") }), t);
      this.boxes.push({ id: c.id, x0: s[0] - w / 2, x1: s[0] + w / 2, y0: s[1] - 9, y1: s[1] + 8 });
    }
    // relation glyphs
    if (P.opts.relations) {
      const count = new Map(), at = (id) => { const e = sk.ents[id]; if (!e) return null; if (e.t === "line") { const a = g.P(e.a), b = g.P(e.b); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a, b]; } if (e.t === "point") { const p = g.P(e.p); return [p[0], p[1]]; } const c = g.center(id), r = g.radius(id); return [c[0] + r * 0.7, c[1] + r * 0.7]; };
      for (const c of sk.cons) {
        if (S.DIMS.has(c.t) || c.t === "coincident") continue;
        const targets = [c.e, c.f].filter(Boolean); if (!targets.length && c.p) targets.push(null);
        for (const tid of targets.length ? targets : [null]) {
          let base = tid ? at(tid) : null; if (!base && c.p) { const p = g.P(c.p); base = [p[0], p[1]]; } if (!base && c.a) { const a = g.P(c.a), b = g.P(c.b); base = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; } if (!base) continue;
          const k = (tid || c.p || c.a) + "", n = count.get(k) || 0; count.set(k, n + 1);
          const s = this.sk2s(base), x = s[0] + 9 + n * 17, y = s[1] + 9, on = selKey.has("con:" + c.id) || hv === "con:" + c.id;
          svg.append(sv("rect", { x, y, width: 15, height: 15, rx: 3, class: "pd-glyph" + (on ? " on" : "") }));
          const t = sv("text", { x: x + 7.5, y: y + 11.5, "text-anchor": "middle", class: "pd-glyph-t" }); t.textContent = S.REL_GLYPH[c.t] || "?"; svg.append(t);
          const tt = sv("title"); tt.textContent = S.REL_LABEL[c.t] || c.t; t.append(tt);
          this.boxes.push({ id: c.id, x0: x, x1: x + 15, y0: y, y1: y + 15 });
        }
      }
    }
    // the tool in progress
    const D = P.draft, q = this.cursor, mouse = this.mouse;
    if (D && q && mouse) {
      const sn = this.snap(mouse[0], mouse[1], D.a || D.c || null), Q = [sn.x, sn.y], rb = { stroke: COL.hover, "stroke-width": 1.4, "stroke-dasharray": "5 3" };
      if ((D.tool === "line" || D.tool === "centerline") && D.a) { path([[D.a.x, D.a.y], Q], rb); this.tip(Q, `${fmtL(hyp(Q[0] - D.a.x, Q[1] - D.a.y))}${sn.infer ? "  " + (sn.infer === "horizontal" ? "—" : "|") : ""}`); }
      if (D.tool === "rect" && D.a) { path([[D.a.x, D.a.y], [Q[0], D.a.y], Q, [D.a.x, Q[1]], [D.a.x, D.a.y]], rb); this.tip(Q, `${fmtL(Math.abs(Q[0] - D.a.x))} × ${fmtL(Math.abs(Q[1] - D.a.y))}`); }
      if (D.tool === "crect" && D.a) { const dx = Math.abs(Q[0] - D.a.x), dy = Math.abs(Q[1] - D.a.y); path([[D.a.x - dx, D.a.y - dy], [D.a.x + dx, D.a.y - dy], [D.a.x + dx, D.a.y + dy], [D.a.x - dx, D.a.y + dy], [D.a.x - dx, D.a.y - dy]], rb); this.tip(Q, `${fmtL(2 * dx)} × ${fmtL(2 * dy)}`); }
      if ((D.tool === "circle" || D.tool === "polygon") && D.c) { const r = hyp(Q[0] - D.c.x, Q[1] - D.c.y); if (D.tool === "circle") path(S.arcPoints([D.c.x, D.c.y], r, 0, 2 * Math.PI, 0.3 / this.pxmm()), rb); else { const n = Math.max(3, Math.round(P.opts.sides || 6)), a0 = Math.atan2(Q[1] - D.c.y, Q[0] - D.c.x); path(Array.from({ length: n + 1 }, (_, i) => [D.c.x + r * Math.cos(a0 + 2 * Math.PI * i / n), D.c.y + r * Math.sin(a0 + 2 * Math.PI * i / n)]), rb); } this.tip(Q, (D.tool === "circle" ? "⌀" : "R") + fmtL(D.tool === "circle" ? 2 * r : r)); }
      if (D.tool === "arc" && D.c) { if (!D.a) path([[D.c.x, D.c.y], Q], rb); else { const r = hyp(D.a.x - D.c.x, D.a.y - D.c.y), a0 = Math.atan2(D.a.y - D.c.y, D.a.x - D.c.x); let sw = D.sweep || 0; path(S.arcPoints([D.c.x, D.c.y], r, a0, sw || 1e-3, 0.3 / this.pxmm()), rb); this.tip(Q, `R${fmtL(r)}  ${Math.abs(sw * 180 / Math.PI).toFixed(1)}°`); } }
      if (D.tool === "slot" && D.a) { if (!D.b) path([[D.a.x, D.a.y], Q], rb); else { const A = [D.a.x, D.a.y], B = [D.b.x, D.b.y], L = hyp(B[0] - A[0], B[1] - A[1]) || 1, d = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], n = [-d[1], d[0]], r = Math.abs((q[0] - A[0]) * n[0] + (q[1] - A[1]) * n[1]), a = Math.atan2(n[1], n[0]);
        path([...S.arcPoints(B, r, a - Math.PI, Math.PI, 0.3 / this.pxmm()), ...S.arcPoints(A, r, a, Math.PI, 0.3 / this.pxmm()), [B[0] - n[0] * r, B[1] - n[1] * r]], rb); this.tip(q, `width ${fmtL(2 * r)}`); } }
      if (D.tool === "dim" && D.first) this.tip(q, "pick a second entity, or click empty space");
      if (this.guide && sn.kind === "free") { const p = sk.pts[this.guide.id]; if (p) path([[p.x, p.y], Q], { stroke: "#2f9b4f", "stroke-width": 1, "stroke-dasharray": "2 3" }); }
    }
    this.drawFoot();
  }
  tip(q, text) { const s = this.sk2s(q), t = sv("text", { x: s[0] + 12, y: s[1] + 22, class: "pd-tip" }); t.textContent = text; this.svg.append(t); }
  drawFoot() {
    const ed = editingSketch(), f = this.foot; f.replaceChildren();
    if (ed) {
      const st = this.st || S.status(ed.sk), col = st.state === "full" ? "good" : st.state === "over" ? "bad" : st.state === "redundant" ? "warn" : "under";
      f.append(el("span", { class: "pd-state " + col }, `${ed.name}: ${S.STATE_LABEL[st.state]}${st.state === "under" ? ` (${st.dof} degree${st.dof === 1 ? "" : "s"} of freedom)` : ""}`));
      if (this.cursor) f.append(el("span", { class: "muted" }, `${fmtL(this.cursor[0])}, ${fmtL(this.cursor[1])} ${P.doc.units}`));
      f.append(el("span", { class: "muted" }, TOOL_HINT[P.tool] || ""));
    } else {
      f.append(el("span", { class: "muted" }, P.edit?.kind === "pickplane" ? "Select a plane (Front, Top, Right) or a flat face of the part to sketch on" : P.tool === "measure" ? "Measure: click two points on the part (snaps to corners)" :
        "Left drag: rotate · Middle / right drag: pan · Wheel: zoom · Click: select a face or plane · Double-click: edit"));
    }
  }
  drawTriad() {
    if (!this.triadCv) { this.triadCv = el("canvas", { width: 140, height: 140 }); this.triad.append(this.triadCv); }
    const cx = this.triadCv.getContext("2d"), m = this.camera.matrixWorldInverse.elements; cx.clearRect(0, 0, 140, 140);
    for (const [v, c, l] of [[[1, 0, 0], "#d03a2f", "X"], [[0, 1, 0], "#2f9b4f", "Y"], [[0, 0, 1], "#2f6bd0", "Z"]]) {
      const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2], y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2];
      cx.strokeStyle = c; cx.lineWidth = 4; cx.beginPath(); cx.moveTo(70, 70); cx.lineTo(70 + x * 46, 70 - y * 46); cx.stroke();
      cx.fillStyle = c; cx.font = "bold 22px sans-serif"; cx.fillText(l, 64 + x * 58, 78 - y * 58);
    }
  }
  drawHud() {
    const b = (cmd, label, title) => el("button", { class: "pd-hb", title, onclick: () => this.app.run(cmd) }, label);
    this.hud.replaceChildren(
      b("pd.view.fit", "⤢", "Zoom to fit (F)"), b("pd.view.normal", "⊥", "Normal to the selected plane / face / sketch (Ctrl/⌘ 8)"),
      el("select", { class: "pd-hs", title: "View orientation", onchange: (e) => { this.setView(e.target.value); e.target.value = ""; } },
        el("option", { value: "" }, "View…"), ...[["front", "Front"], ["back", "Back"], ["left", "Left"], ["right", "Right"], ["top", "Top"], ["bottom", "Bottom"], ["iso", "Isometric"], ["trimetric", "Trimetric"], ["dimetric", "Dimetric"]].map(([v, l]) => el("option", { value: v }, l))),
      el("select", { class: "pd-hs", title: "Display style", onchange: (e) => { P.display.style = e.target.value; P.display.edges = e.target.value !== "shaded"; emit("display"); } },
        ...[["edges", "Shaded with edges"], ["shaded", "Shaded"], ["wire", "Hidden lines visible"]].map(([v, l]) => el("option", { value: v, selected: (P.display.style === "wire" ? "wire" : P.display.edges ? "edges" : "shaded") === v || null }, l))),
      b("pd.section", P.display.section ? "◧" : "◨", "Section view"));
  }
  drawCorner() {
    const E = P.edit, c = this.corner; c.replaceChildren();
    if (!E || E.kind === "pickplane") return;
    const ok = E.kind === "sketch" ? "pd.sketch.exit" : "pd.pm.ok", no = E.kind === "sketch" ? "pd.sketch.discard" : "pd.pm.cancel";
    c.append(el("button", { class: "ok", title: E.kind === "sketch" ? "Exit the sketch (keep it)" : "OK", onclick: () => this.app.run(ok) }, "✓"),
      el("button", { class: "x", title: E.kind === "sketch" ? "Exit the sketch and discard its changes" : "Cancel", onclick: () => this.app.run(no) }, "✕"));
  }
}
const TOOL_HINT = {
  select: "Click to select (Shift adds) · drag points and lines · double-click a dimension to change it · Delete removes",
  line: "Click points; it chains · close the loop or right-click / Esc to stop · lines within 3° turn horizontal / vertical",
  centerline: "Click two points: a construction line (an axis for Revolve)", rect: "Click two opposite corners", crect: "Click the center, then a corner",
  circle: "Click the center, then a point on the circle", arc: "Click the center, the start, then the end (move the way it should go)",
  slot: "Click the two centers, then the width", polygon: "Click the center, then a corner (sides in the PropertyManager)", point: "Click to place points (hole centers)",
  fillet: "Click a corner where two lines meet (radius in the PropertyManager)", dim: "Click a line, circle or arc, or two entities; then type the value",
};
