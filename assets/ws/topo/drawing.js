/* Machined-part drawings: a part designed in the lap sim (topology optimization, the Build workspace) or an imported
   CAD file as a dimensioned engineering drawing, laid out like the team's SolidWorks sheets (zone border 6..1 / D..A,
   UConn title block, general tolerance block). The Drawings page (drawings.html, assets/dw/) is the editor; this
   module makes the drawing.

   Sheet 1  front, top and right views (third-angle, hidden lines removed), an isometric view (shaded), the holes
            called out (⌀ or thread, tolerance, THRU / depth, 2X…), hole positions dimensioned from a datum hole,
            overall sizes, the plate thickness with flatness / parallelism to datum A, the section line A-A.
   Sheet 2  section A-A (hatched), the hole / pickup table and the notes.

   Every element has an id (data-id on its SVG group) and is drawn from its defaults merged with the edits:
     edits = { info: {title block, units, tolerances, scale, paper…}, orient: {face, spin, align, datum},
               holes: {id: {dx, dy, d, tolUp, tolLo, spec, depth, hidden} | {added: true, x, y, d, …}},
               items: {id: {dx, dy, hidden, text, tol, up, lo, prefix, suffix, dec, off, tx, size, rot, …}},
               annos: [{id, type: note|leader|dim|angle|gdt|datum|balloon|finish, sheet, …}] }
   so a drawing is reproducible from the part and its edits (the page keeps both).

   Out: SVG (screen, print), DXF R12 per sheet (layers VISIBLE, CENTER, DIM, HATCH, ANNOTATION, TEXT, TITLE, BORDER;
   opens in SolidWorks, AutoCAD, DraftSight), vector PDF (all sheets, any paper size), the front profile as DXF for
   CAM / water-jet.

   Input (source): {positions (mm), index, frame?: {origin_mm, axes}, plate?: {lo, hi} (local w, mm),
     holes?: [{name, q: [u, v], d}] (plate-local mm), holes3?: [{c, a, d, len}] (mm, any axis: found in CAD),
     bosses?: [{name, q, r}], pickups?: [{name, q: [u, v, w], role}], stats?: {...}}.
   fromTopology(r, mesh) and fromMeshes(meshes, mmPerUnit) build one. */

const IN = 25.4;
export const DRAWING_DEFAULTS = { part: "", number: "", parent: "", by: "", checked: "", material: "", finish: "", rev: "A", carRev: "CT-17", units: "in", dec: "auto",
  tolUp: "+0.003", tolLo: "0.000", gdt: true, scale: "auto", paper: "A4", company: "UCONN FORMULA SAE", footer: true, holeDims: "auto" };
export const HOLE_DIMS = { auto: "Automatic (baseline for a few holes, ordinate for many)", baseline: "Baseline dimensions from the datum", ordinate: "Ordinate (one row each way)", table: "Hole table only (sheet 2)" };
export const PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], Letter: [279.4, 215.9], Tabloid: [431.8, 279.4], "ANSI C": [558.8, 431.8] };
export const FACES = { auto: "Automatic (largest face, most holes)", "+z": "Looking down −Z (part +Z toward you)", "-z": "From the back (+Z away)", "+x": "Looking along −X", "-x": "Looking along +X", "+y": "Looking along −Y", "-y": "Looking along +Y" };
export const GDT = { flatness: "Flatness", straightness: "Straightness", circularity: "Circularity", cylindricity: "Cylindricity", profileLine: "Profile of a line",
  profileSurface: "Profile of a surface", parallelism: "Parallelism", perpendicularity: "Perpendicularity", angularity: "Angularity", position: "Position",
  concentricity: "Concentricity", symmetry: "Symmetry", runout: "Circular runout", totalRunout: "Total runout" };
export const TOLS = { none: "None (general tolerance)", sym: "Symmetric ±", dev: "Deviation +/−", limit: "Limits (max / min)", basic: "Basic (boxed)", ref: "Reference ( )" };

// ------------------------------------------------------------------ sources
const loc = (fr, p) => { const d = [p[0] - fr.origin_mm[0], p[1] - fr.origin_mm[1], p[2] - fr.origin_mm[2]]; return fr.axes.map((a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2]); };

/* A topology result (core.summarise) and the mesh partMesh() made of it. */
export function fromTopology(r, mesh, extra = {}) {
  const m = r.meta, plate = m.slab && m.extrude ? m.slab : null;
  const pk = (m.pickups || []).filter((p) => p.role !== "off");
  return {
    positions: mesh.positions, index: mesh.index, frame: m.frame, plate,
    holes: plate ? pk.filter((p) => p.hole > 0).map((p) => ({ name: p.name, q: [p.q[0], p.q[1]], d: 2 * p.hole })) : [],
    bosses: plate ? pk.filter((p) => p.hole > 0 && p.r > p.hole + 0.3).map((p) => ({ name: p.name, q: [p.q[0], p.q[1]], r: p.r })) : [],
    pickups: pk.map((p) => ({ name: p.name, q: p.q, role: p.role })),
    stats: { mass_g: r.mass_g, sf: r.sf, p99: Math.max(...(r.p99_MPa || [0])), cases: (r.cases || []).map((c) => c.name), material: r.mat?.name, yield: r.mat?.yield_MPa,
      thick: plate ? plate.hi - plate.lo : null, count: r.part?.count, made: plate ? "plate" : "free", ...extra },
  };
}
/* Imported CAD (list of {positions, index}) in its own units; mmPerUnit scales it to mm. holes3: bores found in it
   (holes.js findHoles on the mm triangles), drawn as true circles where they face the front view. */
export function fromMeshes(meshes, mmPerUnit = 1, extra = {}, holes3 = []) {
  let n = 0; for (const m of meshes) n += m.positions.length / 3;
  const pos = new Float32Array(3 * n), idx = []; let o = 0;
  for (const m of meshes) {
    const b = o / 3, c = m.positions.length / 3;
    for (let i = 0; i < m.positions.length; i++) pos[o + i] = m.positions[i] * mmPerUnit;
    if (m.index) for (const v of m.index) idx.push(b + v); else for (let v = 0; v < c; v++) idx.push(b + v);
    o += m.positions.length;
  }
  return { positions: pos, index: Uint32Array.from(idx), holes: [], holes3, bosses: [], pickups: [], stats: { made: "cad", ...extra } };
}
/* Triangles (9 numbers each, mm) of a source, for the hole finder. */
export function trianglesMM(src) {
  const P = src.positions, I = src.index, n = I ? I.length : P.length / 3, t = new Float32Array(3 * n);
  for (let k = 0; k < n; k++) { const v = I ? I[k] : k; t[3 * k] = P[3 * v]; t[3 * k + 1] = P[3 * v + 1]; t[3 * k + 2] = P[3 * v + 2]; }
  return t;
}

// ------------------------------------------------------------------ the model in drawing axes
const FACE_R = { "+z": [[1, 0, 0], [0, 1, 0], [0, 0, 1]], "-z": [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], "+x": [[0, 0, -1], [0, 1, 0], [1, 0, 0]], "-x": [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  "+y": [[1, 0, 0], [0, 0, -1], [0, 1, 0]], "-y": [[1, 0, 0], [0, 0, 1], [0, -1, 0]] };
const mv = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];

/* Drawing axes: X right, Y up, Z toward the viewer of the front view. orient (all optional):
     face   which side of the part faces you in the front view ("auto": a plate's face; else the face the most bore
            length looks along, else the part's thinnest direction)
     spin   extra turn of the front view, degrees (counter-clockwise)
     align  turn the line through the two holes farthest apart horizontal (default on)
     datum  "auto" (the left hole of that line, else the lower-left corner), "corner", or a hole id
   Holes are given ids h1, h2… in the source's order, so edits keep pointing at the same hole. */
export function prepare(src, orient = {}) {
  const P0 = src.positions, nv = P0.length / 3, fr = src.frame;
  const L = new Float64Array(3 * nv);
  for (let i = 0; i < nv; i++) { const p = [P0[3 * i], P0[3 * i + 1], P0[3 * i + 2]], q = fr ? loc(fr, p) : p; L[3 * i] = q[0]; L[3 * i + 1] = q[1]; L[3 * i + 2] = q[2]; }
  const zMid = src.plate ? (src.plate.lo + src.plate.hi) / 2 : 0;
  let holes = (src.holes || []).map((h, i) => ({ id: "h" + (i + 1), name: h.name, p: [h.q[0], h.q[1], zMid], a: [0, 0, 1], d: h.d }));
  if (!holes.length && src.holes3) holes = src.holes3.map((h, i) => ({ id: "h" + (i + 1), name: "Hole " + (i + 1), p: h.c.slice(), a: h.a.slice(), d: h.d, len: h.len }));
  let bosses = (src.bosses || []).map((b) => ({ ...b, p: [b.q[0], b.q[1], zMid] }));
  let pickups = (src.pickups || []).map((p) => ({ ...p, p: [p.q[0], p.q[1], p.q[2] ?? 0] }));
  // which face is the front
  let face = orient.face && FACE_R[orient.face] ? orient.face : "auto";
  if (face === "auto") {
    if (src.plate) face = "+z";
    else {
      // the largest face toward you (the part's thinnest direction), as a machinist reads a profile; when two
      // directions are nearly as thin, the one the most bores look along
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < 3 * nv; i++) { const c = i % 3; if (L[i] < lo[c]) lo[c] = L[i]; if (L[i] > hi[c]) hi[c] = L[i]; }
      const e = [0, 1, 2].map((c) => hi[c] - lo[c]), w = [0, 0, 0]; for (const h of holes) for (let c = 0; c < 3; c++) w[c] += Math.abs(h.a[c]) > 0.9 ? 1 : 0;
      const t = Math.min(...e), cand = [0, 1, 2].filter((c) => e[c] <= 1.25 * t);
      const k = cand.reduce((a, b) => (w[b] > w[a] || (w[b] === w[a] && e[b] < e[a]) ? b : a));
      face = ["+x", "+y", "+z"][k];
    }
  }
  const RF = FACE_R[face];
  if (face !== "+z") {
    for (let i = 0; i < nv; i++) { const q = mv(RF, [L[3 * i], L[3 * i + 1], L[3 * i + 2]]); L[3 * i] = q[0]; L[3 * i + 1] = q[1]; L[3 * i + 2] = q[2]; }
    holes = holes.map((h) => ({ ...h, p: mv(RF, h.p), a: mv(RF, h.a) })); bosses = bosses.map((b) => ({ ...b, p: mv(RF, b.p) })); pickups = pickups.map((p) => ({ ...p, p: mv(RF, p.p) }));
  }
  const plate = !!src.plate && (face === "+z" || face === "-z");
  const side = holes.filter((h) => Math.abs(h.a[2]) <= 0.9);   // bores that do not face the front view
  holes = holes.filter((h) => Math.abs(h.a[2]) > 0.9);
  if (!plate) bosses = [];
  // the turn in the front plane: the two holes (or pickups) farthest apart horizontal, then the user's spin
  const ref = holes.length >= 2 ? holes.map((h) => h.p) : pickups.length >= 2 ? pickups.map((p) => p.p) : null;
  let th = 0, a = 0, b = 1;
  if (ref && orient.align !== false) {
    let best = -1;
    for (let i = 0; i < ref.length; i++) for (let j = i + 1; j < ref.length; j++) { const d = Math.hypot(ref[j][0] - ref[i][0], ref[j][1] - ref[i][1]); if (d > best) { best = d; a = i; b = j; } }
    if (ref[b][0] < ref[a][0]) [a, b] = [b, a];
    th = -Math.atan2(ref[b][1] - ref[a][1], ref[b][0] - ref[a][0]);
  }
  th += ((+orient.spin || 0) * Math.PI) / 180;
  const c = Math.cos(th), s = Math.sin(th), rot = (u, v) => [c * u - s * v, s * u + c * v];
  for (let i = 0; i < nv; i++) { const [x, y] = rot(L[3 * i], L[3 * i + 1]); L[3 * i] = x; L[3 * i + 1] = y; }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 3 * nv; i++) { const k = i % 3; if (L[i] < lo[k]) lo[k] = L[i]; if (L[i] > hi[k]) hi[k] = L[i]; }
  // datum
  const dsel = orient.datum || "auto";
  let D = null;
  if (dsel !== "corner" && holes.length) {
    const pick = holes.find((h) => h.id === dsel);
    if (pick) D = rot(pick.p[0], pick.p[1]);
    else if (dsel === "auto" && holes.length >= 2) { const hp = holes.map((h) => rot(h.p[0], h.p[1])); let bi = 0, best = -1; for (let i = 0; i < hp.length; i++) for (let j = i + 1; j < hp.length; j++) { const d = Math.hypot(hp[j][0] - hp[i][0], hp[j][1] - hp[i][1]); if (d > best) { best = d; bi = hp[i][0] <= hp[j][0] ? i : j; } } D = hp[bi]; }
  }
  const off = D ? [D[0], D[1], lo[2]] : [lo[0], lo[1], lo[2]];
  for (let i = 0; i < 3 * nv; i++) L[i] -= off[i % 3];
  for (let k = 0; k < 3; k++) { lo[k] -= off[k]; hi[k] -= off[k]; }
  const tr2 = (q) => { const [x, y] = rot(q[0], q[1]); return [x - off[0], y - off[1]]; };
  for (const h of holes) { h.at = tr2(h.p); h.depth3 = h.len; }
  holes.sort((x, y) => Math.hypot(...x.at) - Math.hypot(...y.at));   // the datum hole is A
  for (const bo of bosses) bo.at = tr2(bo.p);
  pickups = pickups.map((p) => ({ ...p, at: [...tr2(p.p), p.p[2] - off[2]] }));
  // welded topology: faces, normals, edges
  const I = src.index || Uint32Array.from({ length: nv }, (_, i) => i), nf = I.length / 3;
  const key = new Map(), wid = new Uint32Array(nv); let nw = 0;
  for (let i = 0; i < nv; i++) { const k = `${Math.round(L[3 * i] * 1e3)},${Math.round(L[3 * i + 1] * 1e3)},${Math.round(L[3 * i + 2] * 1e3)}`; let w = key.get(k); if (w == null) { w = nw++; key.set(k, w); } wid[i] = w; }
  const F = new Uint32Array(3 * nf), N = new Float32Array(3 * nf);
  for (let f = 0; f < nf; f++) {
    const a1 = I[3 * f], b1 = I[3 * f + 1], d = I[3 * f + 2]; F[3 * f] = a1; F[3 * f + 1] = b1; F[3 * f + 2] = d;
    const ux = L[3 * b1] - L[3 * a1], uy = L[3 * b1 + 1] - L[3 * a1 + 1], uz = L[3 * b1 + 2] - L[3 * a1 + 2], vx = L[3 * d] - L[3 * a1], vy = L[3 * d + 1] - L[3 * a1 + 1], vz = L[3 * d + 2] - L[3 * a1 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    N[3 * f] = nx / l; N[3 * f + 1] = ny / l; N[3 * f + 2] = nz / l;
  }
  const E = new Map();
  for (let f = 0; f < nf; f++) for (let e = 0; e < 3; e++) {
    const a1 = F[3 * f + e], b1 = F[3 * f + (e + 1) % 3], wa = wid[a1], wb = wid[b1]; if (wa === wb) continue;
    const k = wa < wb ? wa * nw + wb : wb * nw + wa, x = E.get(k);
    if (x) x.push(f); else E.set(k, [a1, b1, f]);
  }
  const edges = [];   // [a, b, f1, f2 (-1: open)]
  for (const x of E.values()) edges.push([x[0], x[1], x[2], x.length > 3 ? x[3] : -1]);
  // the part's front plane <-> the drawing (hole edits are kept in the part's plane, so turning the view or picking
  // another datum keeps a moved or added hole where it was put on the part)
  const toDraw = (u, v) => tr2([u, v]), fromDraw = (x, y) => { const X = x + off[0], Y = y + off[1]; return [c * X + s * Y, -s * X + c * Y]; };
  const vecToDraw = (u, v) => rot(u, v), vecToPart = (x, y) => [c * x + s * y, -s * x + c * y];
  return { L, F, N, wid, nw, edges, lo, hi, holes, side, bosses, pickups, plate, face, toDraw, fromDraw, vecToDraw, vecToPart, stats: src.stats || {}, feature: plate ? 0.85 : src.stats?.made === "cad" ? 0.75 : 0.45 };
}

// ------------------------------------------------------------------ views (hidden lines removed by a depth buffer)
const VIEWS = {
  front: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  top: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  right: [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  iso: (() => { const d = [1, 1, 1].map((v) => v / Math.sqrt(3)), x = [1 / Math.SQRT2, 0, -1 / Math.SQRT2]; const y = [d[1] * x[2] - d[2] * x[1], d[2] * x[0] - d[0] * x[2], d[0] * x[1] - d[1] * x[0]]; return [x, y, d]; })(),
  sectionA: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
};

function project(M, R) {
  const n = M.L.length / 3, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
  for (let i = 0; i < n; i++) { const x = M.L[3 * i], y = M.L[3 * i + 1], z = M.L[3 * i + 2]; X[i] = R[0][0] * x + R[0][1] * y + R[0][2] * z; Y[i] = R[1][0] * x + R[1][1] * y + R[1][2] * z; Z[i] = R[2][0] * x + R[2][1] * y + R[2][2] * z; }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
  return { X, Y, Z, box: [x0, y0, x1, y1] };
}

/* Depth buffer (larger z = nearer) and, if asked, a shade per pixel. */
function raster(M, pr, res, R, shade) {
  const [x0, y0, x1, y1] = pr.box, ps = Math.max(x1 - x0, y1 - y0, 1e-6) / res, W = Math.ceil((x1 - x0) / ps) + 3, H = Math.ceil((y1 - y0) / ps) + 3;
  const depth = new Float32Array(W * H).fill(-Infinity), sh = shade ? new Float32Array(W * H).fill(-1) : null;
  const { X, Y, Z } = pr, F = M.F, nf = F.length / 3, Ld = [-0.35, 0.55, 0.76];
  for (let f = 0; f < nf; f++) {
    const a = F[3 * f], b = F[3 * f + 1], c = F[3 * f + 2];
    const ax = (X[a] - x0) / ps + 1, ay = (Y[a] - y0) / ps + 1, bx = (X[b] - x0) / ps + 1, by = (Y[b] - y0) / ps + 1, cx = (X[c] - x0) / ps + 1, cy = (Y[c] - y0) / ps + 1;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), i1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), j0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), j1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    let s = 0;
    if (sh) { const n = [0, 1, 2].map((k) => R[k][0] * M.N[3 * f] + R[k][1] * M.N[3 * f + 1] + R[k][2] * M.N[3 * f + 2]); const sg = n[2] < 0 ? -1 : 1; s = 0.42 + 0.55 * Math.max(0, sg * (n[0] * Ld[0] + n[1] * Ld[1] + n[2] * Ld[2])); }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = i + 0.5, py = j + 0.5, l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const z = l1 * Z[a] + l2 * Z[b] + l3 * Z[c], k = i + W * j;
      if (z > depth[k]) { depth[k] = z; if (sh) sh[k] = s; }
    }
  }
  return { depth, sh, W, H, ps, x0, y0 };
}

/* Visible feature, open and silhouette edges of a view, as polylines in view coordinates (mm). */
function viewLines(M, name, res = 1400) {
  const R = VIEWS[name], pr = project(M, R), zb = raster(M, pr, res, R, false), d = R[2];
  const { X, Y, Z } = pr, N = M.N, eps = M.plate && name !== "front" ? Math.max(2 * zb.ps, 0.5) : 2 * zb.ps, segs = [];
  const nd = (f) => N[3 * f] * d[0] + N[3 * f + 1] * d[1] + N[3 * f + 2] * d[2];
  const vis = (x, y, z) => {
    const i = Math.floor((x - zb.x0) / zb.ps) + 1, j = Math.floor((y - zb.y0) / zb.ps) + 1; let m = Infinity;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) { if (a < 0 || b < 0 || a >= zb.W || b >= zb.H) continue; const v = zb.depth[a + zb.W * b]; if (v > -Infinity && v < m) m = v; }
    return m === Infinity || z + eps >= m;
  };
  for (const [a, b, f1, f2] of M.edges) {
    let draw = f2 < 0;
    if (!draw) { const dot = N[3 * f1] * N[3 * f2] + N[3 * f1 + 1] * N[3 * f2 + 1] + N[3 * f1 + 2] * N[3 * f2 + 2]; draw = dot < M.feature || (M.plate && (nd(f1) > 0) !== (nd(f2) > 0)); }
    if (!draw) continue;
    const ax = X[a], ay = Y[a], az = Z[a], bx = X[b], by = Y[b], bz = Z[b], len = Math.hypot(bx - ax, by - ay) / zb.ps;
    if (len < 1e-9) continue;
    const n = Math.max(1, Math.ceil(len * 1.5)); let start = null, prev = null;
    for (let t = 0; t <= n; t++) {
      const u = t / n, x = ax + u * (bx - ax), y = ay + u * (by - ay), z = az + u * (bz - az), v = vis(x, y, z);
      if (v && start == null) start = [x, y];
      if (!v && start) { segs.push([start, prev]); start = null; }
      prev = [x, y];
    }
    if (start) segs.push([start, prev]);
  }
  if (!M.plate || name !== "front") segs.push(...outline(zb));
  return { lines: simplify(chain(segs), M.plate ? 0.02 : 0.4 * zb.ps), box: pr.box, pr, zb };
}

/* A curved part's silhouette, traced on the depth buffer (marching squares on the covered pixels) and smoothed:
   a triangle mesh's own silhouette edges zig-zag and break up. */
function outline(zb) {
  const { W, H, ps, x0, y0, depth } = zb, on = (i, j) => i >= 0 && j >= 0 && i < W && j < H && depth[i + W * j] > -Infinity, segs = [];
  const P = (i, j) => [x0 + (i - 0.5) * ps, y0 + (j - 0.5) * ps];   // pixel centre
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  for (let j = -1; j < H; j++) for (let i = -1; i < W; i++) {
    const c = [on(i, j), on(i + 1, j), on(i + 1, j + 1), on(i, j + 1)], k = c[0] | (c[1] << 1) | (c[2] << 2) | (c[3] << 3);
    if (k === 0 || k === 15) continue;
    const q = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], e = [mid(q[0], q[1]), mid(q[1], q[2]), mid(q[2], q[3]), mid(q[3], q[0])];
    const T = { 1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 0], [1, 2]], 6: [[0, 2]], 7: [[3, 2]], 8: [[2, 3]], 9: [[2, 0]], 10: [[0, 1], [2, 3]], 11: [[2, 1]], 12: [[1, 3]], 13: [[1, 0]], 14: [[0, 3]] }[k];
    for (const [a, b] of T) segs.push([e[a], e[b]]);
  }
  // smooth the pixel steps off (closed loops keep their ends together)
  return chain(segs).flatMap((ln) => {
    const closed = ln.length > 3 && Math.hypot(ln[0][0] - ln[ln.length - 1][0], ln[0][1] - ln[ln.length - 1][1]) < 1e-9;
    let p = ln;
    for (let pass = 0; pass < 3; pass++) p = p.map((v, i) => { const a = p[i - 1] || (closed ? p[p.length - 2] : null), b = p[i + 1] || (closed ? p[1] : null); return a && b ? [(a[0] + 2 * v[0] + b[0]) / 4, (a[1] + 2 * v[1] + b[1]) / 4] : v; });
    if (closed) p[p.length - 1] = p[0];
    const out = []; for (let i = 0; i + 1 < p.length; i++) out.push([p[i], p[i + 1]]); return out;
  });
}

function chain(segs) {
  const k = (p) => `${Math.round(p[0] * 1e3)},${Math.round(p[1] * 1e3)}`, at = new Map(), used = new Uint8Array(segs.length);
  segs.forEach((s, i) => { for (const e of [0, 1]) { const q = k(s[e]); (at.get(q) || at.set(q, []).get(q)).push(i); } });
  const out = [];
  const grow = (line, end) => { for (;;) { const q = k(line[line.length - 1]), c = (at.get(q) || []).find((i) => !used[i]); if (c == null) return; used[c] = 1; const s = segs[c]; line.push(k(s[0]) === q ? s[1] : s[0]); } };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = 1;
    const line = [segs[i][0], segs[i][1]]; grow(line); line.reverse(); grow(line);
    out.push(line);
  }
  return out;
}
function simplify(lines, tol) {
  const dp = (p) => {
    if (p.length < 3) return p;
    const [ax, ay] = p[0], [bx, by] = p[p.length - 1], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    let m = -1, im = 0;
    for (let i = 1; i < p.length - 1; i++) { const d = l < 1e-12 ? Math.hypot(p[i][0] - ax, p[i][1] - ay) : Math.abs(dy * (p[i][0] - ax) - dx * (p[i][1] - ay)) / l; if (d > m) { m = d; im = i; } }
    if (m <= tol) return [p[0], p[p.length - 1]];
    const L = dp(p.slice(0, im + 1)), R = dp(p.slice(im)); return L.slice(0, -1).concat(R);
  };
  return lines.map(dp).filter((p) => p.length > 1 && !(p.length === 2 && Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) < 0.05));
}
/* Front-view lines that are only the outline of a hole: dropped, the hole is drawn as a true circle. */
function dropHoleOutlines(lines, holes) {
  if (!holes.length) return lines;
  return lines.filter((ln) => !holes.some((h) => { const r = h.d / 2, tol = Math.max(0.25, 0.12 * r); return ln.every(([x, y]) => Math.abs(Math.hypot(x - h.at[0], y - h.at[1]) - r) < tol); }));
}

/* Section: the part cut by the plane Y = y (drawing axes), as closed loops in (X, Z). */
function sectionLoops(M, y) {
  const L = M.L, F = M.F, nf = F.length / 3, segs = [], pt = new Map();
  const cut = (a, b) => { const wa = M.wid[a], wb = M.wid[b], k = wa < wb ? wa * M.nw + wb : wb * M.nw + wa; let p = pt.get(k); if (p) return p; const ya = L[3 * a + 1] - y, yb = L[3 * b + 1] - y, t = ya / (ya - yb); p = [L[3 * a] + t * (L[3 * b] - L[3 * a]), L[3 * a + 2] + t * (L[3 * b + 2] - L[3 * a + 2])]; pt.set(k, p); return p; };
  for (let f = 0; f < nf; f++) {
    const v = [F[3 * f], F[3 * f + 1], F[3 * f + 2]], s = v.map((i) => L[3 * i + 1] > y);
    if (s[0] === s[1] && s[1] === s[2]) continue;
    const q = []; for (let e = 0; e < 3; e++) if (s[e] !== s[(e + 1) % 3]) q.push(cut(v[e], v[(e + 1) % 3]));
    if (q.length === 2) segs.push(q);
  }
  return chain(segs);
}

// ------------------------------------------------------------------ one sheet, drawn three ways
/* A sheet draws into SVG (screen, print), DXF (R12, sheet millimetres, y up) and PDF (page operators, points) at
   once. Elements are bracketed by begin(id …) / end(): the id goes on an SVG group, the element's edits are merged
   with its defaults (returned), a hidden one draws nothing, and a moved one is drawn offset. */
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "Century Gothic, Futura, 'Avenir Next', Arial, sans-serif";
const n2 = (v) => +(+v).toFixed(3);
const DXF_LAYERS = [["VISIBLE", 7, "CONTINUOUS"], ["CENTER", 1, "CENTER"], ["DIM", 3, "CONTINUOUS"], ["HATCH", 8, "CONTINUOUS"], ["ANNOTATION", 7, "CONTINUOUS"], ["TEXT", 7, "CONTINUOUS"], ["TITLE", 7, "CONTINUOUS"], ["BORDER", 8, "CONTINUOUS"]];
const dxfText = (s) => String(s ?? "").replace(/⌀|Ø/g, "%%c").replace(/±/g, "%%p").replace(/°/g, "%%d").replace(/[—–−]/g, "-").replace(/[^\x20-\x7e]/g, (ch) => `\\U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
const g = (v) => (Math.abs(v) < 5e-7 ? "0" : (+(+v).toFixed(4)).toString());
const DIMC = "#555";
const PT = 72 / 25.4;
const pf = (v) => (+v.toFixed(3)).toString();
const rgb = (c) => { let h = String(c || "#000").replace("#", ""); if (h.length === 3) h = h.split("").map((x) => x + x).join(""); return [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" "); };
/* Helvetica advance widths (1/1000 em), 32..126: PDF text is set in Helvetica, so a centred text is centred there too. */
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIN = { "⌀": 216, "Ø": 216, "ø": 248, "±": 177, "°": 176, "×": 215, "µ": 181, "²": 178, "³": 179, "—": 151, "–": 150, "−": 45, "’": 146, "‘": 145, "“": 147, "”": 148, "•": 149, "·": 183, "¼": 188, "½": 189, "¾": 190 };
const helvW = (s) => { let w = 0; for (const ch of String(s)) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? HELV[c - 32] : ch === "⌀" || ch === "Ø" ? 778 : 556; } return w / 1000; };
const pdfStr = (s) => "(" + [...String(s)].map((ch) => { const c = ch.charCodeAt(0); if (ch === "(" || ch === ")" || ch === "\\") return "\\" + ch; if (c >= 32 && c <= 126) return ch; const w = WIN[ch]; return w ? "\\" + w.toString(8).padStart(3, "0") : "?"; }).join("") + ")";

class Sheet {
  constructor(no, ed, reg) { this.no = no; this.ed = ed || {}; this.reg = reg || []; this.o = []; this.d = []; this.p = []; this.imgs = []; this.zone = null; this.off = [0, 0]; this.mute = 0; this.stack = []; }
  /* kind: what the editor offers for it; move: false when the element places its own offset (views, dimensions, leaders). */
  begin(id, kind, label, base = {}, move = true) {
    const ov = (this.ed.items || {})[id] || {}, e = { ...base };
    for (const [k, v] of Object.entries(ov)) if (v !== "" && v != null) e[k] = v;
    this.reg.push({ id, kind, label, sheet: this.no, base, hidden: !!ov.hidden, edited: Object.keys(ov).some((k) => k !== "hidden") });
    const open = !this.mute && !ov.hidden;
    this.stack.push([this.off, this.mute, open]);
    if (ov.hidden) this.mute++;
    if (move) this.off = [this.off[0] + (+ov.dx || 0), this.off[1] + (+ov.dy || 0)];
    if (open) this.o.push(`<g data-id="${esc(id)}">`);
    return e;
  }
  end() { const [off, mute, open] = this.stack.pop(); if (open) this.o.push("</g>"); this.off = off; this.mute = mute; }
  T(x, y) { return [x + this.off[0], y + this.off[1]]; }
  add(s) { if (!this.mute) this.o.push(s); }
  layer(c, w, dash) { if (this.zone) return this.zone; if (dash) return "CENTER"; if (c === "#999" || c === "#666") return "BORDER"; if (c === DIMC) return "DIM"; return w >= 0.3 || (c === "#111" && w >= 0.25) ? "VISIBLE" : "ANNOTATION"; }
  // DXF
  dline(x1, y1, x2, y2, L) { this.d.push(`0\nLINE\n8\n${L}\n10\n${g(x1)}\n20\n${g(210 - y1)}\n30\n0\n11\n${g(x2)}\n21\n${g(210 - y2)}\n31\n0`); }
  dpoly(pts, L, close) { if (pts.length === 2 && !close) return this.dline(pts[0][0], pts[0][1], pts[1][0], pts[1][1], L);
    this.d.push(`0\nPOLYLINE\n8\n${L}\n66\n1\n10\n0\n20\n0\n30\n0\n70\n${close ? 1 : 0}\n` + pts.map((p) => `0\nVERTEX\n8\n${L}\n10\n${g(p[0])}\n20\n${g(210 - p[1])}\n30\n0`).join("\n") + `\n0\nSEQEND\n8\n${L}`); }
  // PDF
  pp(x, y) { return `${pf(x * PT)} ${pf((210 - y) * PT)}`; }
  pstroke(w, c, dash) { return `${pf(w * PT)} w ${rgb(c)} RG ${dash ? `[${String(dash).split(/[ ,]+/).map((v) => pf(+v * PT)).join(" ")}] 0 d` : "[] 0 d"}`; }
  ppath(pts, close) { return pts.map((p, i) => `${this.pp(p[0], p[1])} ${i ? "l" : "m"}`).join(" ") + (close ? " h" : ""); }
  // primitives (sheet mm, y down)
  line(x1, y1, x2, y2, w = 0.18, c = "#333", dash) { if (this.mute) return; [x1, y1] = this.T(x1, y1); [x2, y2] = this.T(x2, y2);
    this.o.push(`<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${c}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`); this.dline(x1, y1, x2, y2, this.layer(c, w, dash));
    this.p.push(`${this.pstroke(w, c, dash)} ${this.ppath([[x1, y1], [x2, y2]])} S`); }
  poly(pts, w = 0.35, c = "#111", close = false) { if (this.mute || pts.length < 2) return; pts = pts.map((p) => this.T(p[0], p[1]));
    this.o.push(`<path d="M${pts.map((p) => `${n2(p[0])} ${n2(p[1])}`).join("L")}${close ? "Z" : ""}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`); this.dpoly(pts, this.layer(c, w), close);
    this.p.push(`1 J 1 j ${this.pstroke(w, c)} ${this.ppath(pts, close)} S 0 J 0 j`); }
  rect(x, y, w, h, sw = 0.25, c = "#333", fill = "none") { if (this.mute) return; [x, y] = this.T(x, y);
    this.o.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${fill}" stroke="${c}" stroke-width="${sw}"/>`);
    const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; this.dpoly(pts, this.layer(c, sw), true);
    this.p.push(`${this.pstroke(sw, c)} ${fill !== "none" ? `${rgb(fill)} rg ` : ""}${this.ppath(pts, true)} ${fill !== "none" ? "B" : "S"}`); }
  /* a filled shape without outline (label backgrounds): screen and PDF only */
  fill(pts, c = "#fff") { if (this.mute) return; pts = pts.map((p) => this.T(p[0], p[1]));
    this.o.push(`<path d="M${pts.map((p) => `${n2(p[0])} ${n2(p[1])}`).join("L")}Z" fill="${c}"/>`); this.p.push(`${rgb(c)} rg ${this.ppath(pts, true)} f`); }
  circle(x, y, r, w = 0.35, c = "#111") { if (this.mute) return; [x, y] = this.T(x, y);
    this.o.push(`<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(r)}" fill="none" stroke="${c}" stroke-width="${w}"/>`); this.d.push(`0\nCIRCLE\n8\n${this.layer(c, w)}\n10\n${g(x)}\n20\n${g(210 - y)}\n30\n0\n40\n${g(r)}`);
    const k = 0.5523 * r, X = (v) => pf(v * PT), Y = (v) => pf((210 - v) * PT);
    this.p.push(`${this.pstroke(w, c)} ${X(x + r)} ${Y(y)} m ${X(x + r)} ${Y(y - k)} ${X(x + k)} ${Y(y - r)} ${X(x)} ${Y(y - r)} c ${X(x - k)} ${Y(y - r)} ${X(x - r)} ${Y(y - k)} ${X(x - r)} ${Y(y)} c ${X(x - r)} ${Y(y + k)} ${X(x - k)} ${Y(y + r)} ${X(x)} ${Y(y + r)} c ${X(x + k)} ${Y(y + r)} ${X(x + r)} ${Y(y + k)} ${X(x + r)} ${Y(y)} c S`); }
  arc(x, y, r, a0, a1, w = 0.13, c = DIMC) {   // degrees, counter-clockwise on the sheet (y up)
    const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) / 6)), pts = [];
    for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; pts.push([x + r * Math.cos(a), y - r * Math.sin(a)]); }
    this.poly(pts, w, c);
  }
  text(x, y, s, size = 3, o = {}) {
    if (this.mute || s == null || s === "") return; [x, y] = this.T(x, y);
    this.o.push(`<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" font-family="${FONT}" fill="${o.c || "#333"}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""}${o.rot ? ` transform="rotate(${n2(o.rot)} ${n2(x)} ${n2(y)})"` : ""}${o.bold ? ' font-weight="700"' : ""}${o.italic ? ' font-style="italic"' : ""}>${esc(s)}</text>`);
    const L = this.zone || (o.c === DIMC ? "DIM" : o.c === "#666" ? "BORDER" : "TEXT"), h = { start: 0, middle: 1, end: 2 }[o.anchor || "start"];
    this.d.push(`0\nTEXT\n8\n${L}\n10\n${g(x)}\n20\n${g(210 - y)}\n30\n0\n40\n${g(0.7 * size)}\n1\n${dxfText(s)}\n50\n${g(-(o.rot || 0))}\n7\nSTANDARD` + (h ? `\n72\n${h}\n11\n${g(x)}\n21\n${g(210 - y)}\n31\n0` : ""));
    const w = helvW(s) * size * (o.bold ? 1.06 : 1), sh = h === 1 ? w / 2 : h === 2 ? w : 0, a = (-(o.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const px = x * PT - sh * PT * ca, py = (210 - y) * PT - sh * PT * sa;
    this.p.push(`BT /${o.bold ? "F2" : "F1"} ${pf(size * PT)} Tf ${rgb(o.c || "#333")} rg ${pf(ca)} ${pf(sa)} ${pf(-sa)} ${pf(ca)} ${pf(px)} ${pf(py)} Tm ${pdfStr(s)} Tj ET`);
  }
  solid(pts, L) { const [a, b, c] = pts; this.d.push(`0\nSOLID\n8\n${L}\n10\n${g(a[0])}\n20\n${g(210 - a[1])}\n30\n0\n11\n${g(b[0])}\n21\n${g(210 - b[1])}\n31\n0\n12\n${g(c[0])}\n22\n${g(210 - c[1])}\n32\n0\n13\n${g(c[0])}\n23\n${g(210 - c[1])}\n33\n0`); }
  tri(p, c = "#333", L = "ANNOTATION") { if (this.mute) return; p = p.map((q) => this.T(q[0], q[1]));
    this.o.push(`<path d="M${p.map((q) => `${n2(q[0])} ${n2(q[1])}`).join("L")}Z" fill="${c}"/>`); this.solid(p, this.zone || L); this.p.push(`${rgb(c)} rg ${this.ppath(p, true)} f`); }
  arrow(x, y, dx, dy, c = "#444") { const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, L = 2.4, W = 0.75;
    this.tri([[x, y], [x - L * ux - W * uy, y - L * uy + W * ux], [x - L * ux + W * uy, y - L * uy - W * ux]], c, c === DIMC ? "DIM" : "ANNOTATION"); }
  image(x, y, w, h, img, filter) {   // img: {url, w, h, rgba, ink}
    if (this.mute || !img) return; [x, y] = this.T(x, y);
    this.o.push(`<image x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" preserveAspectRatio="${filter ? "xMidYMid meet" : "none"}" href="${img.url}" xlink:href="${img.url}"${filter ? ` filter="url(#${filter})"` : ""}/>`);
    if (img.rgba) { let ww = w, hh = h, xx = x, yy = y; if (filter) { const k = Math.min(w / img.w, h / img.h); ww = img.w * k; hh = img.h * k; xx = x + (w - ww) / 2; yy = y + (h - hh) / 2; }
      const n = this.imgs.push(img) - 1; this.p.push(`q ${pf(ww * PT)} 0 0 ${pf(hh * PT)} ${pf(xx * PT)} ${pf((210 - yy - hh) * PT)} cm /Im${this.no}_${n} Do Q`); }
  }
  /* A cut face: the loops (sheet mm) hatched at 45 degrees. */
  section(loops, step = 1.6) {
    if (this.mute) return; loops = loops.map((l) => l.map((p) => this.T(p[0], p[1])));
    this.o.push(`<path d="${loops.map((l) => "M" + l.map((p) => `${n2(p[0])} ${n2(p[1])}`).join("L") + "Z").join("")}" fill="url(#hatch)" fill-rule="evenodd" stroke="#111" stroke-width="0.35"/>`);
    for (const l of loops) { this.dpoly(l, "VISIBLE", true); this.p.push(`${this.pstroke(0.35, "#111")} ${this.ppath(l, true)} S`); }
    const r = Math.SQRT1_2, rot = (p) => [r * (p[0] + p[1]), r * (p[1] - p[0])], back = (q) => [r * (q[0] - q[1]), r * (q[0] + q[1])];
    const E = loops.flatMap((l) => l.map((p, i) => [rot(p), rot(l[(i + 1) % l.length])]));
    let v0 = Infinity, v1 = -Infinity; for (const [a] of E) { v0 = Math.min(v0, a[1]); v1 = Math.max(v1, a[1]); }
    const hp = [];
    for (let v = Math.ceil(v0 / step) * step; v < v1; v += step) {
      const xs = []; for (const [a, b] of E) if ((a[1] > v) !== (b[1] > v)) xs.push(a[0] + (v - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      xs.sort((a, b) => a - b); for (let k = 0; k + 1 < xs.length; k += 2) { const p = back([xs[k], v]), q = back([xs[k + 1], v]); this.dline(p[0], p[1], q[0], q[1], "HATCH"); hp.push(`${this.pp(p[0], p[1])} m ${this.pp(q[0], q[1])} l`); }
    }
    if (hp.length) this.p.push(`${this.pstroke(0.16, "#333")} ${hp.join(" ")} S`);
  }
  svg(defs = "", extra = "") { return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 297 210" width="297mm" height="210mm"${extra}><defs>${defs}</defs><rect width="297" height="210" fill="#fff"/>${this.o.join("")}</svg>`; }
  dxf() {
    const ltype = (n, desc, pat) => `0\nLTYPE\n2\n${n}\n70\n0\n3\n${desc}\n72\n65\n73\n${pat.length}\n40\n${g(pat.reduce((a, b) => a + Math.abs(b), 0))}` + pat.map((x) => `\n49\n${g(x)}`).join("");
    return ["0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n4\n9\n$MEASUREMENT\n70\n1\n9\n$EXTMIN\n10\n0\n20\n0\n30\n0\n9\n$EXTMAX\n10\n297\n20\n210\n30\n0\n9\n$LIMMIN\n10\n0\n20\n0\n9\n$LIMMAX\n10\n297\n20\n210\n0\nENDSEC",
      "0\nSECTION\n2\nTABLES",
      `0\nTABLE\n2\nLTYPE\n70\n2\n${ltype("CONTINUOUS", "Solid line", [])}\n${ltype("CENTER", "Center ____ _ ____", [6, -1, 1, -1])}\n0\nENDTAB`,
      `0\nTABLE\n2\nLAYER\n70\n${DXF_LAYERS.length + 1}\n0\nLAYER\n2\n0\n70\n0\n62\n7\n6\nCONTINUOUS\n` + DXF_LAYERS.map(([n, c, lt]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\n${lt}`).join("\n") + "\n0\nENDTAB",
      "0\nTABLE\n2\nSTYLE\n70\n1\n0\nSTYLE\n2\nSTANDARD\n70\n0\n40\n0\n41\n1\n50\n0\n71\n0\n42\n2.5\n3\ntxt\n4\n\n0\nENDTAB",
      "0\nENDSEC", "0\nSECTION\n2\nENTITIES", ...this.d, "0\nENDSEC\n0\nEOF"].join("\n") + "\n";
  }
}
const tw = (s, size) => String(s).length * size * 0.56;

// ------------------------------------------------------------------ labels, dimensions, annotation symbols
const numOf = (s) => { const m = String(s).match(/-?\d*\.?\d+/); return m ? +m[0] : NaN; };
const fmtLike = (v, like) => { const d = (String(like).split(".")[1] || "").replace(/\D.*$/, "").length, t = Math.abs(v).toFixed(d); return /^\./.test(String(like).trim()) ? t.replace(/^0\./, ".") : t; };
/* A dimension's text with its tolerance, laid out along the direction rot (degrees, as SVG) from (x, y), anchored
   start / middle / end. e: {text, tol, up, lo, prefix, suffix, nts}. Returns the width. */
function label(S, x, y, e, anchor = "middle", rot = 0, size = 3, c = DIMC) {
  const main = `${e.prefix ? e.prefix + " " : ""}${e.tol === "ref" ? "(" : ""}${e.text}${e.tol === "ref" ? ")" : ""}`;
  const up = e.up != null && e.up !== "" ? String(e.up) : "", lo = e.lo != null && e.lo !== "" ? String(e.lo) : "";
  let stack = null, inline = "";
  if (e.tol === "sym") inline = ` ±${up.replace(/^[+±]/, "")}`;
  else if (e.tol === "dev") stack = [up.startsWith("-") || up.startsWith("+") ? up : "+" + up, lo === "" || /^[-+]|^0(\.0*)?$/.test(lo) ? lo || "0" : "-" + lo];
  else if (e.tol === "limit") { const v = numOf(e.text), a = numOf(up) || 0, b = Math.abs(numOf(lo) || 0); stack = Number.isFinite(v) ? [fmtLike(v + a, e.text), fmtLike(v - b, e.text)] : null; }
  const mainS = stack && e.tol === "limit" ? `${e.prefix ? e.prefix + " " : ""}${String(e.text).replace(/-?\d*\.?\d+.*$/, "")}` : main + inline, ss = size * 0.62;
  const wm = mainS ? tw(mainS, size) : 0, ws = stack ? Math.max(tw(stack[0], ss), tw(stack[1], ss)) + (mainS ? 0.8 : 0) : 0, wx = e.suffix ? tw(" " + e.suffix, size) : 0, W = wm + ws + wx;
  const r = (rot * Math.PI) / 180, ca = Math.cos(r), sa = Math.sin(r), at = (u, v) => [x + u * ca - v * sa, y + u * sa + v * ca];
  const u0 = anchor === "middle" ? -W / 2 : anchor === "end" ? -W : 0;
  const put = (u, v, s, sz) => { const [px, py] = at(u, v); S.text(px, py, s, sz, { c, rot: rot || undefined }); };
  if (mainS) put(u0, 0, mainS, size);
  if (stack) { const su = u0 + wm + (mainS ? 0.6 : 0); if (e.tol === "limit") { put(su, -size * 0.45, stack[0], size * 0.75); put(su, size * 0.4, stack[1], size * 0.75); } else { put(su, -size * 0.42, stack[0], ss); put(su, size * 0.12, stack[1], ss); } }
  if (e.suffix) put(u0 + wm + ws, 0, " " + e.suffix, size);
  if (e.tol === "basic") S.poly([at(u0 - 0.8, -size - 0.4), at(u0 + wm + 0.8, -size - 0.4), at(u0 + wm + 0.8, 1), at(u0 - 0.8, 1)], 0.18, c, true);
  if (e.nts && mainS) S.line(...at(u0, 0.8), ...at(u0 + wm, 0.8), 0.15, c);   // not to scale: underlined
  return W;
}
const LW = (e, size = 3) => { const t = `${e.prefix ? e.prefix + " " : ""}${e.text}`; return tw(t, size) + (e.tol === "dev" || e.tol === "limit" ? tw(String(e.up || "+0.000"), size * 0.62) + 1 : e.tol === "sym" ? tw(" ±" + (e.up || ""), size) : 0) + (e.suffix ? tw(" " + e.suffix, size) : 0); };

/* The dimension element: auto text from the value (mm), the edits (text, tolerance, offset of the dimension line,
   slide of the text) and its kind. */
function dimProps(S, id, label0, mm, f, extra = {}) {
  const auto = f(mm), e = S.begin(id, extra.kind || "dim", label0, { text: auto, value: auto, tol: "none", up: "", lo: "", prefix: "", suffix: "", ...extra.base }, false);
  if (e.dec != null && e.dec !== "" && (S.ed.items?.[id]?.text ?? "") === "") e.text = (mm / (extra.U || 1)).toFixed(+e.dec);
  e.nts = (S.ed.items?.[id]?.text ?? "") !== "" && S.ed.items[id].text !== auto;
  return e;
}
function dimH(S, id, name, xa, ya, xb, yb, yd, mm, f, extra = {}) {
  const e = dimProps(S, id, name, mm, f, { kind: "dimH", ...extra }); yd += +e.off || 0;
  const gp = 1, o = 1.6, up = yd < Math.min(ya, yb);
  S.line(xa, ya + (up ? -gp : gp), xa, yd + (up ? -o : o), 0.13, DIMC); S.line(xb, yb + (up ? -gp : gp), xb, yd + (up ? -o : o), 0.13, DIMC);
  const L = Math.abs(xb - xa), inside = L > 9, xl = Math.min(xa, xb), xr = Math.max(xa, xb);
  if (inside) { S.line(xl, yd, xr, yd, 0.13, DIMC); S.arrow(xl, yd, -1, 0, DIMC); S.arrow(xr, yd, 1, 0, DIMC); }
  else { S.line(xl - 5, yd, xr + 5, yd, 0.13, DIMC); S.arrow(xl, yd, 1, 0, DIMC); S.arrow(xr, yd, -1, 0, DIMC); }
  const w = LW(e), xm = (xl + xr) / 2 + (+e.tx || 0), tx = w + 2 < L || inside ? xm : xr + 6 + w / 2 + (+e.tx || 0);
  S.fill([[tx - w / 2 - 0.5, yd - 3.4], [tx + w / 2 + 0.5, yd - 3.4], [tx + w / 2 + 0.5, yd - 0.2], [tx - w / 2 - 0.5, yd - 0.2]]);
  label(S, tx, yd - 0.9, e, "middle");
  S.end();
}
function dimV(S, id, name, xa, ya, xb, yb, xd, mm, f, extra = {}) {
  const e = dimProps(S, id, name, mm, f, { kind: "dimV", ...extra }); xd += +e.off || 0;
  const gp = 1, o = 1.6, left = xd < Math.min(xa, xb);
  S.line(xa + (left ? -gp : gp), ya, xd + (left ? -o : o), ya, 0.13, DIMC); S.line(xb + (left ? -gp : gp), yb, xd + (left ? -o : o), yb, 0.13, DIMC);
  const L = Math.abs(yb - ya), inside = L > 9, yt = Math.min(ya, yb), ybt = Math.max(ya, yb);
  if (inside) { S.line(xd, yt, xd, ybt, 0.13, DIMC); S.arrow(xd, yt, 0, -1, DIMC); S.arrow(xd, ybt, 0, 1, DIMC); }
  else { S.line(xd, yt - 5, xd, ybt + 5, 0.13, DIMC); S.arrow(xd, yt, 0, 1, DIMC); S.arrow(xd, ybt, 0, -1, DIMC); }
  const w = LW(e), ym = (yt + ybt) / 2 + (+e.tx || 0);
  S.fill([[xd - 3.4, ym - w / 2 - 0.5], [xd - 0.2, ym - w / 2 - 0.5], [xd - 0.2, ym + w / 2 + 0.5], [xd - 3.4, ym + w / 2 + 0.5]]);
  label(S, xd - 0.9, ym, e, "middle", -90);
  S.end();
}
/* Ordinate dimensions: from each feature a line to one row (below the view for X, left of it for Y), the values
   staggered with a jog where they would touch. list: [{id, name, at (sheet x or y), from (the other sheet coord),
   mm, base}]; row: the row's sheet y (X) or x (Y). */
function ordinates(S, list, row, axis, f, extra) {
  const items = list.map((q) => ({ ...q, e: dimProps(S, q.id, q.name, q.mm, f, { kind: axis === "x" ? "ordH" : "ordV", base: q.base, ...extra }) }));
  for (const q of items) S.end();   // registered; drawn below one by one (each its own group)
  items.sort((a, b) => a.at - b.at);
  let last = -Infinity;
  for (const q of items) { q.p = Math.max(q.at + (+q.e.tx || 0), last + 3.4); last = q.p; }
  for (const q of items) {
    S.begin(q.id, axis === "x" ? "ordH" : "ordV", q.name, {}, false); S.reg.pop();
    const e = q.e, r = row + (+e.off || 0), jog = Math.abs(q.p - q.at) > 0.05;
    if (axis === "x") {
      const y0 = q.from + (r > q.from ? 1 : -1);
      S.line(q.at, y0, q.at, jog ? r - 5 : r, 0.13, DIMC); if (jog) { S.line(q.at, r - 5, q.p, r - 2, 0.13, DIMC); S.line(q.p, r - 2, q.p, r, 0.13, DIMC); }
      label(S, q.p + 1.1, r + 1, e, "end", -90);
    } else {
      const x0 = q.from + (r > q.from ? 1 : -1);
      S.line(x0, q.at, jog ? r + 5 : r, q.at, 0.13, DIMC); if (jog) { S.line(r + 5, q.at, r + 2, q.p, 0.13, DIMC); S.line(r + 2, q.p, r, q.p, 0.13, DIMC); }
      label(S, r - 1, q.p + 1.1, e, "end", 0);
    }
    S.end();
  }
}
/* An aligned dimension between two sheet points (added by the user). */
function dimA(S, e, p1, p2) {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = -uy, ny = ux, o = +e.off || 8;
  const a = [p1[0] + nx * o, p1[1] + ny * o], b = [p2[0] + nx * o, p2[1] + ny * o], s = Math.sign(o) || 1;
  S.line(p1[0] + nx * s, p1[1] + ny * s, a[0] + nx * 1.6 * s, a[1] + ny * 1.6 * s, 0.13, DIMC); S.line(p2[0] + nx * s, p2[1] + ny * s, b[0] + nx * 1.6 * s, b[1] + ny * 1.6 * s, 0.13, DIMC);
  S.line(a[0], a[1], b[0], b[1], 0.13, DIMC); S.arrow(a[0], a[1], -ux, -uy, DIMC); S.arrow(b[0], b[1], ux, uy, DIMC);
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
  const w = LW(e), m = [(a[0] + b[0]) / 2 + ux * (+e.tx || 0), (a[1] + b[1]) / 2 + uy * (+e.tx || 0)], r = (ang * Math.PI) / 180, ca = Math.cos(r), sa = Math.sin(r);
  const box = (u, v) => [m[0] + u * ca - v * sa, m[1] + u * sa + v * ca];
  S.fill([box(-w / 2 - 0.5, -3.4), box(w / 2 + 0.5, -3.4), box(w / 2 + 0.5, -0.2), box(-w / 2 - 0.5, -0.2)]);
  label(S, ...box(0, -0.9), e, "middle", ang);
}
/* Leader from a point on a feature to a text; the text end moves with the element's dx / dy. */
function leader(S, x, y, tx, ty, draw) {
  S.line(x, y, tx, ty, 0.13, DIMC); S.arrow(x, y, x - tx, y - ty, DIMC);
  const right = tx >= x, sx = tx + (right ? 3 : -3); S.line(tx, ty, sx, ty, 0.13, DIMC);
  draw(right ? sx + 0.8 : sx - 0.8, ty + 1, right ? "start" : "end");
}
/* The geometric characteristic symbols, drawn (no font has all of them), in a w x h cell centred at (cx, cy). */
function gsym(S, sym, cx, cy) {
  const c = "#333", w = 0.2, P = (pts, close) => S.poly(pts.map(([u, v]) => [cx + u, cy + v]), w, c, close), C = (r, u = 0, v = 0) => S.circle(cx + u, cy + v, r, w, c);
  switch (sym) {
    case "flatness": P([[-1.9, 1], [-0.9, -1], [1.9, -1], [0.9, 1]], true); break;
    case "straightness": P([[-1.9, 0], [1.9, 0]]); break;
    case "circularity": C(1.4); break;
    case "cylindricity": C(1.1); P([[-1.9, 1.5], [-0.4, -1.5]]); P([[0.4, 1.5], [1.9, -1.5]]); break;
    case "profileLine": S.arc(cx, cy + 0.9, 1.6, 0, 180, w, c); break;
    case "profileSurface": S.arc(cx, cy + 0.9, 1.6, 0, 180, w, c); P([[-1.6, 0.9], [1.6, 0.9]]); break;
    case "parallelism": P([[-1.4, 1.4], [-0.2, -1.4]]); P([[0.2, 1.4], [1.4, -1.4]]); break;
    case "perpendicularity": P([[0, -1.6], [0, 1.2]]); P([[-1.7, 1.2], [1.7, 1.2]]); break;
    case "angularity": P([[1.8, -1.4], [-1.6, 1.2], [1.8, 1.2]]); break;
    case "position": C(1.1); P([[-1.8, 0], [1.8, 0]]); P([[0, -1.8], [0, 1.8]]); break;
    case "concentricity": C(0.7); C(1.5); break;
    case "symmetry": P([[-1.8, -0.9], [1.8, -0.9]]); P([[-1.1, 0], [1.1, 0]]); P([[-1.8, 0.9], [1.8, 0.9]]); break;
    case "runout": P([[-1.2, 1.5], [1.2, -1.3]]); S.tri([[cx + 1.4, cy - 1.5], [cx + 0.4, cy - 1.3], [cx + 1.2, cy - 0.5]], c); break;
    case "totalRunout": P([[-1.6, 1.5], [0.6, -1.3]]); P([[-0.4, 1.5], [1.8, -1.3]]); P([[-1.6, 1.5], [-0.4, 1.5]]); break;
    default: S.text(cx, cy + 1.1, String(sym || "?"), 3, { anchor: "middle", c });
  }
}
/* Feature control frame: symbol | tolerance | datums. Returns its width. */
function fcf(S, x, y, sym, val, datums) {
  const h = 5, w1 = 6, w2 = tw(val, 3) + 3, ds = String(datums || "").split(/[\s,|]+/).filter(Boolean), wd = ds.map((d) => Math.max(5, tw(d, 3) + 2));
  const W = w1 + w2 + wd.reduce((a, b) => a + b, 0);
  S.rect(x, y, W, h, 0.18, "#333"); S.line(x + w1, y, x + w1, y + h, 0.18, "#333");
  gsym(S, sym, x + w1 / 2, y + h / 2);
  S.text(x + w1 + w2 / 2, y + 3.6, val, 3, { anchor: "middle", c: "#333" });
  let xx = x + w1 + w2; ds.forEach((d, i) => { S.line(xx, y, xx, y + h, 0.18, "#333"); S.text(xx + wd[i] / 2, y + 3.6, d, 3, { anchor: "middle", c: "#333" }); xx += wd[i]; });
  return W;
}
function datumTag(S, x, y, letter, dir = 1) {   // triangle on the feature, box below (dir 1) or above (-1)
  S.tri([[x - 1.3, y], [x + 1.3, y], [x, y + 1.6 * dir]]);
  const by = y + dir * 4; S.line(x, y + 1.6 * dir, x, by, 0.18, "#333");
  S.rect(x - 2.5, dir > 0 ? by : by - 5, 5, 5, 0.18, "#333"); S.text(x, (dir > 0 ? by : by - 5) + 3.7, letter, 3, { anchor: "middle", c: "#333" });
}
function finishSym(S, x, y, ra, size = 1) {   // surface texture: the check mark with the roughness over it
  const k = size; S.poly([[x - 2 * k, y - 2.2 * k], [x, y], [x + 4.4 * k, y - 6 * k], [x + 10 * k, y - 6 * k]], 0.2, "#333");
  S.line(x - 2 * k, y - 2.2 * k, x + 1.3 * k, y - 2.2 * k, 0.2, "#333");
  if (ra) S.text(x + 5 * k, y - 6.8 * k, ra, 2.6 * k, { c: "#333" });
}

// ------------------------------------------------------------------ border, title block, tolerance block
function border(S, info, sheet, sheets, logo) {
  S.begin("border", "fixed", "Border and zones");
  S.rect(4, 4, 289, 202, 0.18, "#999"); S.rect(10, 10, 277, 190, 0.5, "#999");
  for (let i = 0; i < 6; i++) { const x = 10 + (277 / 6) * (i + 0.5); S.text(x, 8.3, String(6 - i), 3, { anchor: "middle", c: "#666" }); S.text(x, 204.3, String(6 - i), 3, { anchor: "middle", c: "#666" }); if (i) { const xx = 10 + (277 / 6) * i; S.line(xx, 4, xx, 10, 0.18, "#999"); S.line(xx, 200, xx, 206, 0.18, "#999"); } }
  for (let j = 0; j < 4; j++) { const y = 10 + (190 / 4) * (j + 0.5) + 1; const l = "DCBA"[j]; S.text(7, y, l, 3, { anchor: "middle", c: "#666" }); S.text(290, y, l, 3, { anchor: "middle", c: "#666" }); if (j) { const yy = 10 + (190 / 4) * j; S.line(4, yy, 10, yy, 0.18, "#999"); S.line(287, yy, 293, yy, 0.18, "#999"); } }
  S.end();
  // title block
  S.begin("title", "title", "Title block"); S.zone = "TITLE";
  const X0 = 147, XM = 202, X1 = 287, Y0 = 170, rh = 10;
  S.rect(X0, Y0, X1 - X0, 3 * rh, 0.35, "#333");
  for (let k = 1; k < 3; k++) S.line(X0, Y0 + k * rh, X1, Y0 + k * rh, 0.25, "#333");
  S.line(XM, Y0, XM, Y0 + 3 * rh, 0.35, "#333"); S.line(X0 + 34, Y0, X0 + 34, Y0 + rh, 0.25, "#333");
  const cell = (x, y, lab, value, size = 3.6) => { S.text(x + 1, y + 2.6, lab, 1.9, { c: "#555" }); S.text(x + 1.5, y + 8, value, size, { c: "#111" }); };
  cell(X0, Y0, "Last Modified:", info.date); cell(X0 + 34, Y0, "Dimension:", info.units === "mm" ? "mm" : "in");
  const drawn = [info.by, info.checked ? "chk " + info.checked : ""].filter(Boolean).join(" / ");
  cell(X0, Y0 + rh, "Drawn By:", drawn || "—", drawn.length > 22 ? 2.8 : 3.6);
  const mat = [info.material, info.finish].filter(Boolean).join(", ");
  cell(X0, Y0 + 2 * rh, "Material:", mat || "—", mat.length > 26 ? 2.8 : 3.6);
  const pn = [info.number, info.part].filter(Boolean).join(" ");
  cell(XM, Y0, "Part:", pn || "—", pn.length > 34 ? 2.9 : 3.6); cell(XM, Y0 + rh, "Parent Assem:", info.parent || "—");
  const yb = Y0 + 2 * rh, c1 = XM + 30, c2 = c1 + 16, c3 = c2 + 27;
  [c1, c2, c3].forEach((x) => S.line(x, yb, x, yb + rh, 0.25, "#333"));
  S.text(XM + 1, yb + 7.4, "Rev:", 1.9, { c: "#555" }); S.text(XM + 9, yb + 7.6, info.rev || "A", 3.6, { c: "#111" });
  S.text((c1 + c2) / 2, yb + 6.6, info.carRev || "", 2.8, { anchor: "middle", c: "#111" });
  S.text((c2 + c3) / 2, yb + 6.4, `SHEET ${sheet} OF ${sheets}`, 2.2, { anchor: "middle", c: "#111" });
  S.text((c3 + X1) / 2, yb + 6.6, info.paper || "A4", info.paper && info.paper.length > 3 ? 2.4 : 3.2, { anchor: "middle", c: "#111" });
  S.zone = null; S.end();
  const lg = S.begin("logo", "logo", "Team logo / name", { text: info.company || "UCONN FORMULA SAE" });
  S.zone = "TITLE";
  if (logo && !(S.ed.items?.logo?.text)) { S.image(XM + 18, Y0 - 20, 66, 19.4, logo, "ink"); S.d.push(`0\nTEXT\n8\nTITLE\n10\n${XM + 51}\n20\n${210 - (Y0 - 5)}\n30\n0\n40\n3.5\n1\n${dxfText(lg.text)}\n7\nSTANDARD\n72\n1\n11\n${XM + 51}\n21\n${210 - (Y0 - 5)}\n31\n0`); }
  else S.text(XM + 50, Y0 - 5, lg.text, 5, { anchor: "middle", c: "#111", bold: true });
  S.zone = null; S.end();
  if (info.footer !== false && info.footer !== "false") {
    const ft = S.begin("footer", "text", "Footer line", { text: `Generated by the UConn FSAE lap sim (${info.source || "Drawings"}), ${info.date}. Check the CAD part before release.`, size: 2 });
    S.text(12, 198.4, ft.text, +ft.size || 2, { c: "#888" }); S.end();
  }
}
export const tolRows = (units) => (units === "mm" ? ["UNLESS NOTED", "TOLERANCES ARE", "X ±0.5", "X.X ±0.2", "X.XX ±0.05", "ANG ±0.5°"] : ["UNLESS NOTED", "TOLERANCES ARE", "X.X ±.1", "X.XX ±.01", "X.XXX ±.005", "X.XXXX ±.001", "ANG ±.1°"]);
function tolBlock(S, x, y, units) {
  const e = S.begin("tolblock", "lines", "General tolerance block", { lines: tolRows(units).join("\n"), size: 2.8 });
  String(e.lines).split("\n").forEach((r, i) => S.text(x, y + i * (+e.size * 1.39), r, +e.size, { anchor: "middle", c: "#333" }));
  S.end();
}

// ------------------------------------------------------------------ the drawing
const SC = [[10, "10 : 1"], [5, "5 : 1"], [4, "4 : 1"], [3, "3 : 1"], [2, "2 : 1"], [1.5, "3 : 2"], [1, "1 : 1"], [0.75, "3 : 4"], [2 / 3, "2 : 3"], [0.5, "1 : 2"], [0.4, "1 : 2.5"], [0.25, "1 : 4"], [0.2, "1 : 5"], [0.1, "1 : 10"], [0.05, "1 : 20"]];
export const SCALES = SC.map(([s, t]) => [String(+s.toFixed(4)), t]);
export const ANNOS = { note: "Note (text)", leader: "Leader note", dim: "Linear dimension", angle: "Angle dimension", gdt: "Feature control frame (GD&T)", datum: "Datum", balloon: "Balloon", finish: "Surface finish", centerline: "Centre line" };

/* The holes as drawn: the part's holes with their edits, plus added ones. */
export function editedHoles(M, ed = {}, info = DRAWING_DEFAULTS) {
  const E = ed.holes || {}, U = info.units === "mm" ? 1 : IN, out = [];
  const V = M.vecToDraw || ((u, v) => [u, v]), P = M.toDraw || ((u, v) => [u, v]);
  for (const h of M.holes) { const e = E[h.id] || {}; if (e.hidden) continue;
    const d = V(+e.dx || 0, +e.dy || 0);
    out.push({ ...h, at: [h.at[0] + d[0], h.at[1] + d[1]], d: e.d > 0 ? +e.d : h.d, tolUp: e.tolUp ?? info.tolUp, tolLo: e.tolLo ?? info.tolLo, spec: e.spec || "", depth: e.depth || "", name: e.name || h.name, edited: Object.keys(e).length > 0 }); }
  for (const [id, e] of Object.entries(E)) if (e.added && !e.hidden) out.push({ id, name: e.name || id.toUpperCase(), at: P(+e.x || 0, +e.y || 0), d: +e.d || 6, tolUp: e.tolUp ?? info.tolUp, tolLo: e.tolLo ?? info.tolLo, spec: e.spec || "", depth: e.depth || "", added: true });
  void U; return out.sort((a, b) => Math.hypot(...a.at) - Math.hypot(...b.at));
}

/* Both sheets. M: prepare(); info: title block etc.; opt: {edits, logo, shade}. */
export function sheets(M, info0, opt = {}) {
  const ed = opt.edits || {}, info = Object.assign({}, DRAWING_DEFAULTS, info0);
  if (!info.date) info.date = new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" });
  const U = info.units === "mm" ? 1 : IN, dec = info.dec !== "auto" && info.dec !== "" && info.dec != null ? +info.dec : info.units === "mm" ? 2 : 3;
  const f = (mm) => (mm / U).toFixed(dec);
  const fd = (mm) => { const v = mm / U; if (info.units === "mm" || info.dec !== "auto") return v.toFixed(info.units === "mm" && info.dec === "auto" ? 2 : dec); const a = v.toFixed(3), b = v.toFixed(4); return Math.abs(+a - v) > 5e-5 ? b : a; };
  const DX = { U };
  const reg = [], it = ed.items || {}, vo = (id) => it[id] || {};
  // the views depend only on the part and its orientation: worked out once per prepare()
  const VL = (M._vl = M._vl || {}), vl = (nm, res) => VL[nm] || (VL[nm] = viewLines(M, nm, res));
  const front = { ...vl("front") }, top = vl("top"), right = vl("right"), iso = vl("iso", 900);
  front.lines = dropHoleOutlines(front.lines, M.holes);
  const H0 = editedHoles(M, ed, info);
  const W = M.hi[0] - M.lo[0], H = M.hi[1] - M.lo[1], D = M.hi[2] - M.lo[2];
  const datumH = H0.find((h) => Math.hypot(...h.at) < 0.5) || null;
  const xs = [], ys = [];
  for (const h of H0) { if (Math.abs(h.at[0]) > 0.5 && !xs.some((q) => Math.abs(q.x - h.at[0]) < 0.01)) xs.push({ x: h.at[0], h }); if (Math.abs(h.at[1]) > 0.5 && !ys.some((q) => Math.abs(q.y - h.at[1]) < 0.01)) ys.push({ y: h.at[1], h }); }
  const hd = info.holeDims && HOLE_DIMS[info.holeDims] ? info.holeDims : "auto";
  const mode = !H0.length ? "table" : hd === "auto" ? (xs.length + ys.length > 7 ? "ordinate" : "baseline") : hd;
  const dimHoles = mode === "baseline";   // from the datum hole, or the lower-left corner when there is none
  const nxs = dimHoles ? xs.length : mode === "ordinate" ? 2.6 : 0, nys = dimHoles ? ys.length : mode === "ordinate" ? 2.4 : 0;
  const below = 9 + 7 * (nxs + 1), left = 10 + 7 * (nys + 1), gap = 16;
  const fits = (s) => left + W * s + gap + D * s + 30 <= 200 && 12 + D * s + gap + H * s + below <= 152;
  const sc = info.scale !== "auto" ? SC.find(([s]) => Math.abs(s - +info.scale) < 1e-6) || [+info.scale || 1, `1 : ${(1 / (+info.scale || 1)).toFixed(2).replace(/\.?0+$/, "")}`] : SC.find(([s]) => fits(s)) || SC[SC.length - 1];
  const s = sc[0];
  const spare = Math.max(0, 200 - (left + W * s + gap + D * s + 30)) / 2, sparev = Math.max(0, 152 - (12 + D * s + gap + H * s + below)) / 2;
  const FX = 14 + left + spare + (+vo("view:front").dx || 0), FY = 14 + D * s + gap + sparev + (+vo("view:front").dy || 0);
  const map = (v, ox, oy, k = s) => (p) => [ox + (p[0] - v.box[0]) * k, oy + (v.box[3] - p[1]) * k];
  const fm = map(front, FX, FY);
  const tm = map(top, FX + (+vo("view:top").dx || 0), FY - gap - (top.box[3] - top.box[1]) * s + (+vo("view:top").dy || 0));
  const rm = map(right, FX + W * s + gap + (+vo("view:right").dx || 0), FY + (+vo("view:right").dy || 0));
  const toF = (x, y) => fm([x, y]);
  const defs = `<filter id="ink"><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter><pattern id="hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="#333" stroke-width="0.16"/></pattern>`;
  const n = 2, out = [], dxfs = [], pages = [], geo = { s, toF, fm, holes: H0, sheetOf: {} };

  // ---------- sheet 1
  const S = new Sheet(1, ed, reg);
  for (const [nm, v, m] of [["front", front, fm], ["top", top, tm], ["right", right, rm]]) {
    S.begin("view:" + nm, "view", { front: "Front view", top: "Top view", right: "Right view" }[nm], {}, false);
    for (const ln of v.lines) S.poly(ln.map(m), 0.35);
    S.end();
  }
  // holes: true circles with centre marks
  for (const h of H0) {
    S.begin("hole:" + h.id, "hole", /^hole/i.test(h.name) ? h.name : `Hole ${h.name}`, {}, false);
    const [cx, cy] = toF(h.at[0], h.at[1]), r = (h.d / 2) * s; S.circle(cx, cy, r, 0.35); const c = Math.min(1.4, r * 0.5);
    S.line(cx - c, cy, cx + c, cy, 0.13, "#333"); S.line(cx, cy - c, cx, cy + c, 0.13, "#333"); S.line(cx + r + 1.2, cy, cx + r + 3.5, cy, 0.13, "#333", "1.6 0.6 0.3 0.6");
    S.end();
  }
  const [fx0, fy1] = toF(M.lo[0], M.lo[1]), [fx1, fy0] = toF(M.hi[0], M.hi[1]);
  const secAt = vo("secline").at != null && vo("secline").at !== "" ? +vo("secline").at : datumH ? 0 : (M.lo[1] + M.hi[1]) / 2;   // mm from the datum, along Y
  const secShown = H0.length >= 2 || vo("secline").at != null;
  if (dimHoles) {
    const [ox, oy] = toF(0, 0);
    xs.sort((a, b) => Math.abs(a.x) - Math.abs(b.x)).forEach(({ x, h }, i) => { const [hx, hy] = toF(x, h.at[1]); dimH(S, "dimx:" + h.id, `${/^hole/i.test(h.name) ? h.name : "Hole " + h.name}: X from datum`, ox, oy, hx, hy, fy1 + 9 + 7 * i, Math.abs(x), f, { base: { drives: "x", hole: h.id }, ...DX }); });
    ys.sort((a, b) => Math.abs(a.y) - Math.abs(b.y)).forEach(({ y, h }, i) => { const [hx, hy] = toF(h.at[0], y); dimV(S, "dimy:" + h.id, `${/^hole/i.test(h.name) ? h.name : "Hole " + h.name}: Y from datum`, ox, oy, hx, hy, fx0 - 9 - 7 * i, Math.abs(y), f, { base: { drives: "y", hole: h.id }, ...DX }); });
  }
  if (mode === "ordinate") {
    const [ox, oy] = toF(0, 0), lx = [{ id: "ordx:0", name: "Ordinate X: datum (0)", at: ox, from: oy, mm: 0 }], ly = [{ id: "ordy:0", name: "Ordinate Y: datum (0)", at: oy, from: ox, mm: 0 }];
    for (const { x, h } of xs) { const [hx, hy] = toF(x, h.at[1]); lx.push({ id: "ordx:" + h.id, name: `${/^hole/i.test(h.name) ? h.name : "Hole " + h.name}: X ordinate`, at: hx, from: hy, mm: x, base: { drives: "x", hole: h.id } }); }
    for (const { y, h } of ys) { const [hx, hy] = toF(h.at[0], y); ly.push({ id: "ordy:" + h.id, name: `${/^hole/i.test(h.name) ? h.name : "Hole " + h.name}: Y ordinate`, at: hy, from: hx, mm: y, base: { drives: "y", hole: h.id } }); }
    ordinates(S, lx, fy1 + 6, "x", (mm) => (Math.abs(mm) < 1e-6 ? "0" : f(mm)), DX);
    ordinates(S, ly, fx0 - 6, "y", (mm) => (Math.abs(mm) < 1e-6 ? "0" : f(mm)), DX);
  }
  if (secShown) {
    const e = S.begin("secline", "secline", "Section line A-A", { at: secAt, letter: "A" }, false), yy = toF(0, secAt)[1], ext = 6;
    S.line(fx0 - ext, yy, fx1 + ext, yy, 0.25, "#333", "4 1 0.6 1");
    for (const x of [fx0 - ext, fx1 + ext]) { S.line(x, yy, x, yy + 7, 0.35, "#111"); S.arrow(x, yy - 0.2, 0, -1, "#111"); S.line(x, yy, x, yy - 0.2, 0.35, "#111"); S.text(x, yy + 11, e.letter || "A", 4, { anchor: "middle", c: "#111" }); }
    S.end();
  }
  // overall sizes
  dimH(S, "dim:width", "Overall width", fx0, fy1, fx1, fy1, fy1 + 9 + 7 * nxs, W, f, DX);
  dimV(S, "dim:height", "Overall height", fx0, fy0, fx0, fy1, fx0 - 9 - 7 * nys, H, f, DX);
  // hole callouts, by size, thread, depth and tolerance
  const rvx = FX + W * s + gap;   // the right view's left edge
  const groups = new Map(); for (const h of H0) { const k = [fd(h.d), h.spec, h.depth, h.tolUp, h.tolLo].join("|"); (groups.get(k) || groups.set(k, []).get(k)).push(h); }
  const cxm = (fx0 + fx1) / 2, cym = (fy0 + fy1) / 2;
  let gi = 0;
  for (const [, hs] of groups) {
    const h = hs.reduce((a, b) => (b.at[1] > a.at[1] ? b : a)), [cx, cy] = toF(h.at[0], h.at[1]), r = (h.d / 2) * s;
    const id = "call:" + hs.map((q) => q.id).sort().join("+");
    const e = S.begin(id, "callout", `Hole callout ${hs.length > 1 ? hs.length + "X " : ""}${h.spec || "⌀" + fd(h.d)}`, { text: h.spec || `⌀${fd(h.d)}`, prefix: hs.length > 1 ? hs.length + "X" : "", tol: h.spec ? "none" : "dev", up: h.tolUp, lo: h.tolLo,
      suffix: h.depth ? `${h.depth} DEEP` : M.plate ? "THRU" : "", holes: hs.map((q) => q.id) }, false);
    const dx = cx - cxm || 1, dy = cy - cym - 1, l = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
    const px = cx + r * Math.cos(ang), py = cy + r * Math.sin(ang);
    let tx = px + (dx / l) * 9 + (dx > 0 ? 4 : -4), ty = Math.max(16, py + (dy / l) * 9 - 2 - 4 * gi);
    const wt = LW(e) + 4;
    if (tx >= px && tx + 3 + wt > rvx - 2) { tx = Math.min(px - 4, rvx - 6 - wt); ty = Math.max(16, py - 10 - 7 * gi); }
    tx += +e.dx || 0; ty += +e.dy || 0;
    leader(S, px, py, tx, ty, (x, y, a) => label(S, x, y, e, a));
    S.end(); gi++;
  }
  // boss radii, one per size
  const radii = new Map(); for (const b of M.bosses) { const k = (b.r / U).toFixed(info.units === "mm" ? 1 : 2); if (!radii.has(k)) radii.set(k, []); radii.get(k).push(b); }
  for (const [k, bs] of radii) {
    const b = bs[0], [cx, cy] = toF(b.at[0], b.at[1]), r = b.r * s, ang = Math.atan2(cy - cym, cx - cxm) + 0.9;
    const e = S.begin("rad:" + k, "leader", `Boss radius R${k}`, { text: `R${k}`, suffix: bs.length > 1 ? "TYP" : "", tol: "none" }, false);
    const px = cx + r * Math.cos(ang), py = cy + r * Math.sin(ang);
    leader(S, px, py, px + 8 * Math.cos(ang) + (+e.dx || 0), py + 8 * Math.sin(ang) + (+e.dy || 0), (x, y, a) => label(S, x, y, e, a));
    S.end();
  }
  // right view: thickness, flatness / parallelism to datum A
  const [rx0, ry1] = rm([right.box[0], right.box[1]]), [rx1, ry0] = rm([right.box[2], right.box[3]]);
  dimH(S, "dim:depth", M.plate ? "Plate thickness" : "Overall depth", rx0, ry0, rx1, ry0, ry0 - 7, D, f, DX);
  if (M.plate && info.gdt && info.gdt !== "false") {
    const t = info.units === "mm" ? ["0.12", "0.03"] : ["0.005", "0.001"];
    void datumH;
    const da = S.begin("datum:A", "datum", "Datum A (back face)", { letter: "A", dir: 1 }); datumTag(S, rx0, ry1 + 0.2, da.letter, +da.dir || 1); S.end();
    const x = rx1 + 7, y = ry0 + 4;
    const g1 = S.begin("gdt:flat", "gdt", "Flatness of the face", { sym: "flatness", val: t[0], datums: "" }); fcf(S, x, y, g1.sym, g1.val, g1.datums); S.end();
    const g2 = S.begin("gdt:par", "gdt", "Parallelism to A", { sym: "parallelism", val: t[1], datums: "A" }); fcf(S, x, y + 5.4, g2.sym, g2.val, g2.datums); S.line(x, y + 5, rx1 + 0.2, y + 5, 0.13, DIMC); S.arrow(rx1 + 0.2, y + 5, -1, 0, DIMC); S.end();
  }
  // pickups (no holes): balloons keyed to the table on sheet 2
  if (!H0.length) M.pickups.forEach((p, i) => { const e = S.begin("bal:" + i, "balloon", `Balloon ${i + 1} (${p.name})`, { text: String(i + 1) }, false); const [cx, cy] = toF(p.at[0], p.at[1]), bx = cx + 7 + (+e.dx || 0), by = cy - 7 + (+e.dy || 0);
    S.line(cx - 1.2, cy, cx + 1.2, cy, 0.18, "#c00"); S.line(cx, cy - 1.2, cx, cy + 1.2, 0.18, "#c00"); S.line(cx, cy, bx - 1.8, by + 1.8, 0.13, DIMC); S.circle(bx, by, 2.6, 0.2, "#333"); S.text(bx, by + 1, e.text, 2.8, { anchor: "middle", c: "#111" }); S.end(); });
  // iso: shaded picture and its visible edges
  {
    const e = S.begin("view:iso", "view", "Isometric view", { zoom: 1, shade: true }, false);
    const z = Math.max(0.1, +e.zoom || 1), IW = 78 * z, IH = 80 * z, IX0 = 205 + 39 - IW / 2 + (+e.dx || 0), IY0 = 14 + (+e.dy || 0), iw = iso.box[2] - iso.box[0], ih = iso.box[3] - iso.box[1], is = Math.min(IW / iw, IH / ih);
    const im = map(iso, IX0 + (IW - iw * is) / 2, IY0 + (IH - ih * is) / 2, is);
    const isoImg = opt.shade !== false && e.shade !== false && e.shade !== "false" ? M._sh || (M._sh = shaded(M, iso)) : null;
    if (isoImg) S.image(IX0 + (IW - iw * is) / 2 - is * iso.zb.ps, IY0 + (IH - ih * is) / 2 + (iso.box[3] - iso.zb.y0 - (iso.zb.H - 1) * iso.zb.ps) * is, iso.zb.W * iso.zb.ps * is, iso.zb.H * iso.zb.ps * is, isoImg);
    for (const ln of iso.lines) S.poly(ln.map(im), 0.25, "#111");
    S.end();
  }
  { const e = S.begin("scale1", "text", "Scale note", { text: `SCALE ${sc[1]}`, size: 2.8 }); S.text(FX + W * s / 2, Math.min(160, fy1 + below + 2), e.text, +e.size || 2.8, { anchor: "middle", c: "#555" }); S.end(); }
  tolBlock(S, 30, 170, info.units);
  annos(S, ed, 1, geo, f, info);
  border(S, info, 1, n, opt.logo);
  out.push(S.svg(defs)); dxfs.push(S.dxf()); pages.push({ ops: S.p, imgs: S.imgs });

  // ---------- sheet 2: section, table, notes
  const T = new Sheet(2, ed, reg);
  const yc = (secShown ? secAt : (M.lo[1] + M.hi[1]) / 2) + 1e-4;
  const SL = (M._sl = M._sl || {}), loops = SL[yc] || (SL[yc] = sectionLoops(M, yc));
  if (loops.length) {
    const e = T.begin("view:section", "view", "Section A-A", { zoom: 1 }, false);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const l of loops) for (const [x, z] of l) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const s2 = (SC.find(([q]) => (x1 - x0) * q <= 125 * (+e.zoom || 1) && (z1 - z0) * q <= 55 * (+e.zoom || 1)) || SC[SC.length - 1]);
    const k2 = s2[0], ox = 26 + (125 - (x1 - x0) * k2) / 2 + (+e.dx || 0), oy = 30 + (55 - (z1 - z0) * k2) / 2 + (+e.dy || 0), m2 = (p) => [ox + (p[0] - x0) * k2, oy + (z1 - p[1]) * k2];
    T.section(loops.map((l) => l.map(m2)));
    const [a, b] = [m2([x0, z0]), m2([x1, z1])];
    H0.filter((h) => Math.abs(h.at[1] - secAt) < Math.max(0.5, h.d / 2)).forEach((h, i) => { const p = m2([h.at[0], z1]); T.line(p[0], p[1] - 2, p[0], a[1] + 2, 0.13, "#333", "3 0.8 0.5 0.8"); T.text(p[0], p[1] - 3 - (i % 2) * 3.5, h.spec || `⌀${fd(h.d)}`, 2.6, { anchor: "middle", c: DIMC }); });
    const lt = vo("secline").letter || "A";
    T.text(88 + (+e.dx || 0), a[1] + 21, `SECTION ${lt}-${lt}`, 5, { anchor: "middle", c: "#111" }); T.text(88 + (+e.dx || 0), a[1] + 26, `SCALE ${s2[1]}`, 3, { anchor: "middle", c: "#555" });
    T.end();
    dimV(T, "s2:thick", "Section: thickness", a[0], b[1], a[0], a[1], a[0] - 8, z1 - z0, f, DX);
    dimH(T, "s2:width", "Section: length", a[0], a[1], b[0], a[1], a[1] + 10, x1 - x0, f, DX);
  }
  // table: holes and pickups
  const rows = [];
  if (H0.length) H0.forEach((h, i) => rows.push([String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ""), h.name, f(h.at[0]), f(h.at[1]), h.depth ? h.depth : M.plate ? "THRU" : "", h.spec || `⌀${fd(h.d)}`]));
  else M.pickups.forEach((p, i) => rows.push([String(i + 1), p.name, f(p.at[0]), f(p.at[1]), f(p.at[2]), p.role || ""]));
  if (rows.length) {
    const e = T.begin("table", "table", H0.length ? "Hole table" : "Pickup table", { title: H0.length ? "HOLE TABLE (FROM DATUM HOLE A)" : "PICKUP TABLE (FROM LOWER-LEFT CORNER)" });
    const cols = [9, 36, 18, 18, 16, 20], hx = 186, hy = 22, rh = 5.2; T.zone = "ANNOTATION";
    T.text(hx - 20, hy - 2.5, e.title, 2.8, { c: "#111", bold: true });
    const head = ["ID", "FEATURE", `X [${info.units}]`, `Y [${info.units}]`, H0.length ? "DEPTH" : `Z [${info.units}]`, H0.length ? "SIZE" : "ROLE"];
    [head, ...rows].forEach((r, j) => { let x = hx; r.forEach((c, i) => { T.rect(x - 20, hy + j * rh, cols[i], rh, 0.18, "#555", j ? "none" : "#eef0f4"); const t = String(c).slice(0, i === 1 ? 18 : 16); T.text(x - 20 + 1, hy + j * rh + 3.7, t, i === 1 || t.length > 9 ? 2.3 : 2.6, { c: "#111" }); x += cols[i]; }); });
    T.zone = null; T.end();
  }
  // notes
  const st = M.stats, autoNotes = [
    `MATERIAL: ${info.material || "—"}${st.thick ? `, ${f(st.thick)} ${info.units} PLATE` : ""}.`,
    info.finish ? `FINISH: ${info.finish}.` : null,
    "BREAK ALL SHARP EDGES " + (info.units === "mm" ? "0.25 mm" : "0.010") + " MAX. DEBURR.",
    st.made === "plate" ? "OUTER PROFILE AND POCKETS PER THE DXF (THROUGH ALL); HOLES AS DIMENSIONED." : st.made === "cad" ? "SHAPE PER THE CAD MODEL." : "FREE-FORM SHAPE PER THE STL: REMODEL IN CAD FOR MACHINING.",
    st.made === "cad" && st.mass_g ? `MASS ${st.mass_g.toFixed(0)} g (FROM THE CAD VOLUME).` : null,
    st.made !== "cad" && st.mass_g != null ? `TOPOLOGY-OPTIMIZED: ${st.mass_g.toFixed(0)} g EACH${st.count ? `, ${st.count} PER CAR` : ""}; SAFETY FACTOR ${st.sf ? st.sf.toFixed(2) : "—"} ON YIELD (${st.yield || "—"} MPa), VON MISES P99 ${st.p99 ? st.p99.toFixed(0) : "—"} MPa.` : null,
    st.cases && st.cases.length ? `LOAD CASES: ${st.cases.join(", ").toUpperCase()}.` : null,
    st.made !== "cad" && st.made ? "LINEAR STATIC RESULT: CHECK THE FINAL CAD PART IN FEA BEFORE RELEASE." : null,
  ].filter(Boolean);
  {
    const e = T.begin("notes", "lines", "Notes", { lines: autoNotes.join("\n"), title: "NOTES:", size: 2.7, wrap: 92 });
    T.text(30, 118, e.title, 3.2, { c: "#111", bold: true });
    let ny = 124; String(e.lines).split("\n").filter((t) => t.trim()).forEach((t, i) => { const words = t.split(" "), lines = [""]; for (const w of words) { if ((lines[lines.length - 1] + " " + w).length > (+e.wrap || 92)) lines.push(w); else lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + w; } lines.forEach((l, j) => { T.text(30, ny, (j ? "    " : `${i + 1}. `) + l, +e.size || 2.7, { c: "#222" }); ny += (+e.size || 2.7) * 1.48; }); ny += 0.8; });
    T.end();
  }
  annos(T, ed, 2, geo, f, info);
  border(T, info, 2, n, opt.logo);
  out.push(T.svg(defs)); dxfs.push(T.dxf()); pages.push({ ops: T.p, imgs: T.imgs });
  return { svgs: out, dxfs, pages, scale: sc[1], s, front, reg, holes: H0, geo };
}

/* The user's own annotations on a sheet. Points are sheet mm; a dimension's ends may follow holes ({hole: id}). */
function annos(S, ed, sheet, geo, f, info) {
  const hp = (ref) => { if (ref && typeof ref === "object" && ref.hole) { const h = geo.holes.find((q) => q.id === ref.hole); return h ? geo.toF(h.at[0], h.at[1]) : null; } return null; };
  for (const a of ed.annos || []) {
    if ((+a.sheet || 1) !== sheet) continue;
    const e = S.begin(a.id, "anno:" + a.type, ANNOS[a.type] ? `${ANNOS[a.type]}${a.text ? ": " + String(a.text).slice(0, 24) : ""}` : a.type, {}, false);
    const x = +a.x || 0, y = +a.y || 0, size = +a.size || 3, rot = +a.rot || 0;
    if (a.type === "note") { String(a.text || "").split("\n").forEach((t, i) => S.text(x, y + i * size * 1.35, t, size, { c: a.color || "#111", bold: !!a.bold, rot: rot || undefined, anchor: a.anchor || "start" })); if (a.box) { const w = Math.max(...String(a.text || "").split("\n").map((t) => tw(t, size))), hgt = String(a.text || "").split("\n").length * size * 1.35; S.rect(x - 1.5, y - size - 0.8, w + 3, hgt + 1.6, 0.18, "#333"); } }
    else if (a.type === "leader") { const tip = hp(a.at) || [+a.ax || x - 12, +a.ay || y + 8]; leader(S, tip[0], tip[1], x, y, (tx, ty, an) => label(S, tx, ty, { text: a.text || "", tol: "none", prefix: "", suffix: "" }, an, 0, size, "#333")); }
    else if (a.type === "dim") {
      const p1 = hp(a.a) || [+a.x1 || x, +a.y1 || y], p2 = hp(a.b) || [+a.x2 || x + 30, +a.y2 || y];
      let mm; const h1 = a.a?.hole && geo.holes.find((q) => q.id === a.a.hole), h2 = a.b?.hole && geo.holes.find((q) => q.id === a.b.hole);
      const dir = a.dir || "aligned";
      if (h1 && h2) mm = dir === "h" ? Math.abs(h2.at[0] - h1.at[0]) : dir === "v" ? Math.abs(h2.at[1] - h1.at[1]) : Math.hypot(h2.at[0] - h1.at[0], h2.at[1] - h1.at[1]);
      else { const sk = +a.viewScale || geo.s; mm = (dir === "h" ? Math.abs(p2[0] - p1[0]) : dir === "v" ? Math.abs(p2[1] - p1[1]) : Math.hypot(p2[0] - p1[0], p2[1] - p1[1])) / sk; }
      const auto = f(mm), le = { text: a.text || auto, tol: a.tol || "none", up: a.up ?? info.tolUp, lo: a.lo ?? info.tolLo, prefix: a.prefix || "", suffix: a.suffix || "", nts: !!a.text && a.text !== auto, off: a.off ?? 8, tx: a.tx || 0 };
      if (dir === "h") { const q2 = [p2[0], p1[1]]; dimA(S, le, p1[0] <= q2[0] ? p1 : q2, p1[0] <= q2[0] ? q2 : p1); if (Math.abs(p2[1] - p1[1]) > 0.2) S.line(p2[0], p2[1], p2[0], p1[1], 0.13, DIMC, "1 0.6"); }
      else if (dir === "v") { const q2 = [p1[0], p2[1]]; dimA(S, le, p1[1] >= q2[1] ? p1 : q2, p1[1] >= q2[1] ? q2 : p1); if (Math.abs(p2[0] - p1[0]) > 0.2) S.line(p2[0], p2[1], p1[0], p2[1], 0.13, DIMC, "1 0.6"); }
      else dimA(S, le, p1, p2);
    }
    else if (a.type === "angle") {
      const r = +a.r || 15, a0 = +a.a0 || 0, a1 = a.a1 != null ? +a.a1 : 45, mid = ((a0 + a1) / 2) * Math.PI / 180;
      for (const t of [a0, a1]) { const q = (t * Math.PI) / 180; S.line(x, y, x + (r + 3) * Math.cos(q), y - (r + 3) * Math.sin(q), 0.13, DIMC); }
      S.arc(x, y, r, a0, a1, 0.13, DIMC);
      const q0 = (a0 * Math.PI) / 180, q1 = (a1 * Math.PI) / 180, sg = Math.sign(a1 - a0) || 1;
      S.arrow(x + r * Math.cos(q0), y - r * Math.sin(q0), -Math.sin(q0) * -sg, -Math.cos(q0) * -sg, DIMC); S.arrow(x + r * Math.cos(q1), y - r * Math.sin(q1), -Math.sin(q1) * sg, -Math.cos(q1) * sg, DIMC);
      const auto = `${Math.abs(a1 - a0).toFixed(+a.dec >= 0 && a.dec !== "" && a.dec != null ? +a.dec : 1)}°`;
      label(S, x + (r + 4) * Math.cos(mid), y - (r + 4) * Math.sin(mid) + 1, { text: a.text || auto, tol: a.tol || "none", up: a.up ?? "0.5°", lo: a.lo ?? "0.5°", prefix: "", suffix: "", nts: !!a.text && a.text !== auto }, Math.cos(mid) >= 0 ? "start" : "end");
    }
    else if (a.type === "gdt") { const w = fcf(S, x, y, a.sym || "position", a.val || "⌀0.005", a.datums ?? "A B"); if (a.ax != null && a.ax !== "") { S.line(x, y + 2.5, +a.ax, +a.ay, 0.13, DIMC); S.arrow(+a.ax, +a.ay, +a.ax - x, +a.ay - y - 2.5, DIMC); } void w; }
    else if (a.type === "datum") datumTag(S, x, y, a.text || "B", +a.dir || 1);
    else if (a.type === "balloon") { const tip = hp(a.at) || [+a.ax || x - 8, +a.ay || y + 8], d = Math.hypot(tip[0] - x, tip[1] - y) || 1, rr = +a.r || 3; S.line(tip[0], tip[1], x - ((x - tip[0]) / d) * rr, y - ((y - tip[1]) / d) * rr, 0.13, DIMC); S.tri([[tip[0] - 0.6, tip[1]], [tip[0] + 0.6, tip[1]], [tip[0], tip[1] + 0.6]], DIMC); S.circle(x, y, rr, 0.22, "#333"); S.text(x, y + 1.05, a.text || "1", 2.9, { anchor: "middle", c: "#111" }); }
    else if (a.type === "finish") finishSym(S, x, y, a.text || "Ra 1.6", +a.size / 3 || 1);
    else if (a.type === "centerline") S.line(+a.x1 || x, +a.y1 || y, +a.x2 || x + 30, +a.y2 || y, 0.18, "#333", "4 1 0.6 1");
    S.end();
  }
}

/* The isometric view, shaded grey on white: {url (PNG), w, h, rgba} (null without a canvas). */
function shaded(M, v) {
  if (typeof document === "undefined") return null;
  const zb = raster(M, v.pr, 900, VIEWS.iso, true), c = document.createElement("canvas"); c.width = zb.W; c.height = zb.H;
  const g2 = c.getContext("2d"), img = g2.createImageData(zb.W, zb.H);
  for (let j = 0; j < zb.H; j++) for (let i = 0; i < zb.W; i++) { const sv = zb.sh[i + zb.W * j], o = 4 * (i + zb.W * (zb.H - 1 - j)); if (sv < 0) { img.data[o + 3] = 0; continue; } const v8 = Math.round(255 * Math.min(1, sv)); img.data[o] = v8 - 6; img.data[o + 1] = v8 - 4; img.data[o + 2] = v8; img.data[o + 3] = 255; }
  g2.putImageData(img, 0, 0);
  return { url: c.toDataURL("image/png"), w: zb.W, h: zb.H, rgba: img.data };
}

/* The front view as DXF (R12, mm, drawing axes from the datum): the profile as lines, the holes as circles. */
export function dxf(M, front, holes = M.holes) {
  const o = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"], r = (v) => v.toFixed(4);
  for (const ln of front.lines) for (let i = 0; i + 1 < ln.length; i++) o.push("0", "LINE", "8", "PROFILE", "10", r(ln[i][0]), "20", r(ln[i][1]), "30", "0", "11", r(ln[i + 1][0]), "21", r(ln[i + 1][1]), "31", "0");
  for (const h of holes) o.push("0", "CIRCLE", "8", "HOLES", "10", r(h.at[0]), "20", r(h.at[1]), "30", "0", "40", r(h.d / 2));
  o.push("0", "ENDSEC", "0", "EOF");
  return o.join("\n");
}

// ------------------------------------------------------------------ PDF (vector, every sheet, any paper)
async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
/* pages: [{ops, imgs}] from sheets(); paper: a PAPERS key. The A4-landscape sheet is scaled to fit and centred. */
export async function toPDF(pages, paper = "A4", title = "drawing") {
  const [PW, PH] = PAPERS[paper] || PAPERS.A4, k = Math.min(PW / 297, PH / 210), tx = ((PW - 297 * k) / 2) * PT, ty = ((PH - 210 * k) / 2) * PT;
  const enc = new TextEncoder(), objs = [];   // [bytes parts]
  const obj = (parts) => { objs.push(parts); return objs.length; };
  const stream = async (dict, data) => { const z = await deflate(data); return [enc.encode(`<< ${dict} /Length ${(z || data).length}${z ? " /Filter /FlateDecode" : ""} >>\nstream\n`), z || data, enc.encode("\nendstream")]; };
  const cat = obj(null), pagesId = obj(null);
  const f1 = obj([enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")]);
  const f2 = obj([enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")]);
  const kids = [];
  for (let pi = 0; pi < pages.length; pi++) {
    const pg = pages[pi], xo = [];
    for (let n = 0; n < pg.imgs.length; n++) {
      const im = pg.imgs[n], N = im.w * im.h, rgb3 = new Uint8Array(3 * N), al = new Uint8Array(N);
      for (let i = 0; i < N; i++) { const ink = im.ink; rgb3[3 * i] = ink ? 0 : im.rgba[4 * i]; rgb3[3 * i + 1] = ink ? 0 : im.rgba[4 * i + 1]; rgb3[3 * i + 2] = ink ? 0 : im.rgba[4 * i + 2]; al[i] = im.rgba[4 * i + 3]; }
      const sm = obj(await stream(`/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceGray /BitsPerComponent 8`, al));
      const id = obj(await stream(`/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${sm} 0 R`, rgb3));
      xo.push(`/Im${pi + 1}_${n} ${id} 0 R`);
    }
    const content = `q ${pf(k)} 0 0 ${pf(k)} ${pf(tx)} ${pf(ty)} cm 1 1 1 rg 0 0 ${pf(297 * PT)} ${pf(210 * PT)} re f\n${pg.ops.join("\n")}\nQ`;
    const cs = obj(await stream("", enc.encode(content)));
    kids.push(obj([enc.encode(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pf(PW * PT)} ${pf(PH * PT)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xo.length ? ` /XObject << ${xo.join(" ")} >>` : ""} >> /Contents ${cs} 0 R >>`)]));
  }
  objs[cat - 1] = [enc.encode(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`)];
  objs[pagesId - 1] = [enc.encode(`<< /Type /Pages /Kids [${kids.map((i) => i + " 0 R").join(" ")}] /Count ${kids.length} >>`)];
  const info = obj([enc.encode(`<< /Title ${pdfStr(title)} /Producer (UConn FSAE lap sim drawings) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}) >>`)]);
  const chunks = [enc.encode("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")], offs = []; let pos = chunks[0].length;
  objs.forEach((parts, i) => { offs.push(pos); const head = enc.encode(`${i + 1} 0 obj\n`), tail = enc.encode("\nendobj\n"); for (const c of [head, ...parts, tail]) { chunks.push(c); pos += c.length; } });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(enc.encode(xref));
  return new Blob(chunks, { type: "application/pdf" });
}
/* One sheet's SVG as a PNG (dpi on A4). */
export async function toPNG(svg, dpi = 300) {
  const W = Math.round((297 / 25.4) * dpi), Hh = Math.round((210 / 25.4) * dpi);
  const url = URL.createObjectURL(new Blob([svg.replace(/width="297mm" height="210mm"/, `width="${W}" height="${Hh}"`)], { type: "image/svg+xml" }));
  try {
    const img = new Image(); img.decoding = "sync"; await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("the sheet could not be rendered")); img.src = url; });
    const c = document.createElement("canvas"); c.width = W; c.height = Hh; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, W, Hh); x.drawImage(img, 0, 0, W, Hh);
    return await new Promise((res) => c.toBlob(res, "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
/* The team logo as an image for the title block (data URL + pixels for the PDF), once. */
let logoP = null;
export const logoData = () => logoP || (logoP = fetch(new URL("../../img/logo.png", import.meta.url)).then((r) => r.blob()).then((b) => new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); }))
  .then((url) => new Promise((res) => { const im = new Image(); im.onload = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext("2d"); x.drawImage(im, 0, 0); res({ url, w: c.width, h: c.height, rgba: x.getImageData(0, 0, c.width, c.height).data, ink: true }); }; im.onerror = () => res({ url, w: 1, h: 1, rgba: null, ink: true }); im.src = url; }))
  .catch(() => null));

/* Title-block defaults for a topology result: "Rear Rocker", parent "CT-17IC Rear Corner", its material. */
const PART_LABEL = { rocker: "Rocker", upright: "Upright", lower_wishbone: "Lower Wishbone", upper_wishbone: "Upper Wishbone", custom: "Bracket" };
export function topologyMeta(r, car, opt = {}, labels = {}) {
  const carRev = car === "ev" ? "CT-17EV" : "CT-17IC", k = opt.part || "", corner = /^(rocker|upright|lower_wishbone|upper_wishbone|caliper_bracket)$/.test(k);
  const ax = corner && r.part?.axle ? r.part.axle[0].toUpperCase() + r.part.axle.slice(1) : "";
  const label0 = PART_LABEL[k] || labels[k] || r.part?.name || "Part";
  const parent = corner ? `${carRev} ${ax ? ax + " " : ""}Corner` : /wing/.test(k) ? `${carRev} Aero` : /pedal/.test(k) ? `${carRev} Pedal Box` : `${carRev} Spaceframe`;
  return { part: [ax, label0].filter(Boolean).join(" "), parent, material: r.mat?.name || "", carRev, source: "topology optimization" };
}

// ------------------------------------------------------------------ hand-off to the Drawings page
/* Save the part in this browser's drawing library and open it on the Drawings page (drawings.html), where every
   view, dimension, tolerance and note can be edited and the drawing exported. Called from the Topology and Build
   "Drawing" buttons; opens a new tab (or, if pop-ups are blocked, offers a link). */
export async function openDrawing(src, meta = {}) {
  const w = typeof window !== "undefined" ? window.open("", "_blank") : null;
  try {
    const { saveDoc } = await import("../../dw/library.js");
    if (!src.holes?.length && !src.holes3 && src.stats?.made === "cad") {   // CAD from the Build workspace: find its bores
      try { const { findHoles } = await import("./holes.js"); src.holes3 = findHoles(trianglesMM(src)).filter((h) => h.d > 0.5); } catch { src.holes3 = []; }
    }
    const name = [meta.number, meta.part].filter(Boolean).join(" ") || "Part";
    const id = await saveDoc({ name, source: meta.source || "lap sim", src, meta, edits: {} });
    const url = new URL("../../../drawings.html", import.meta.url); url.hash = "doc=" + id;
    if (w) { w.location.href = url.href; return id; }
    const t = document.createElement("div");
    t.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:100000;background:#000e2f;color:#fff;padding:10px 14px;border-radius:8px;font:13px Inter,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)";
    t.innerHTML = `Drawing of <b></b> saved. <a style="color:#ee6921;font-weight:700" target="_blank" href="${url.href}">Open in Drawings ↗</a> <button style="margin-left:8px">✕</button>`;
    t.querySelector("b").textContent = name; t.querySelector("button").onclick = () => t.remove(); document.body.append(t); setTimeout(() => t.remove(), 20000);
    return id;
  } catch (e) { if (w) w.close(); throw e; }
}
