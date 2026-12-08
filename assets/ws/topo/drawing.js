/* Machined-part drawings: an optimized (or imported) part as a dimensioned engineering drawing, laid out like the team's
   SolidWorks sheets (A4 landscape, zone border 6..1 / D..A, UConn title block, general tolerance block).

   Sheet 1  front, top and right views (third-angle, hidden lines removed), an isometric view (shaded), the holes
            called out (⌀, tolerance, THRU, 2X…), hole positions dimensioned from a datum hole, overall sizes, the
            plate thickness with flatness / parallelism to datum A, the section line A-A.
   Sheet 2  section A-A (hatched), the pickup / hole table (drawing datum and car axes) and the notes: material,
            stock, edges, where the profile comes from, and the optimizer's result (mass, safety factor, load cases).
   Also     the profile as DXF (front view, mm, holes as true circles) for CAM / water-jet, SVG of each sheet, and
            Print / Save as PDF.

   Input (source): {positions (mm), index, frame?: {origin_mm, axes}, plate?: {lo, hi} (local w, mm),
     holes?: [{name, q: [u, v], d}] (local mm, d diameter), bosses?: [{name, q, r}], pickups?: [{name, q: [u, v, w], car}],
     stats?: {...}}. fromTopology(r) and fromMeshes(meshes, mmPerUnit) build one.
   Pure functions apart from the overlay (openDrawing) and the shaded view (canvas). */

const IN = 25.4;
export const DRAWING_DEFAULTS = { part: "", number: "", parent: "", by: "", material: "", rev: "A", carRev: "CT-17", units: "in", tolUp: "+0.003", tolLo: "0.000", gdt: true, scale: "auto" };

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
/* Imported CAD (list of {positions, index}) in its own units; mmPerUnit scales it to mm. The views are the file's axes. */
export function fromMeshes(meshes, mmPerUnit = 1, extra = {}) {
  let n = 0; for (const m of meshes) n += m.positions.length / 3;
  const pos = new Float32Array(3 * n), idx = []; let o = 0;
  for (const m of meshes) {
    const b = o / 3, c = m.positions.length / 3;
    for (let i = 0; i < m.positions.length; i++) pos[o + i] = m.positions[i] * mmPerUnit;
    if (m.index) for (const v of m.index) idx.push(b + v); else for (let v = 0; v < c; v++) idx.push(b + v);
    o += m.positions.length;
  }
  return { positions: pos, index: Uint32Array.from(idx), holes: [], bosses: [], pickups: [], stats: { made: "cad", ...extra } };
}

// ------------------------------------------------------------------ the model in drawing axes
/* Drawing axes: X right, Y up, Z toward the viewer of the front view (the plate's thickness). The datum is the hole
   at the left end of the longest hole-to-hole line, which is turned horizontal (the section A-A line), else the
   lower-left corner of the part. */
export function prepare(src) {
  const P0 = src.positions, nv = P0.length / 3, fr = src.frame;
  const L = new Float64Array(3 * nv);
  for (let i = 0; i < nv; i++) { const p = [P0[3 * i], P0[3 * i + 1], P0[3 * i + 2]], q = fr ? loc(fr, p) : p; L[3 * i] = q[0]; L[3 * i + 1] = q[1]; L[3 * i + 2] = q[2]; }
  const holes = (src.holes || []).map((h) => ({ ...h })), bosses = (src.bosses || []).map((b) => ({ ...b }));
  // orientation: the two holes (or pickups) farthest apart, horizontal
  const ref = holes.length >= 2 ? holes.map((h) => h.q) : (src.pickups || []).length >= 2 ? src.pickups.map((p) => p.q) : null;
  let th = 0, D = null;
  if (ref) {
    let best = -1, a = 0, b = 1;
    for (let i = 0; i < ref.length; i++) for (let j = i + 1; j < ref.length; j++) { const d = Math.hypot(ref[j][0] - ref[i][0], ref[j][1] - ref[i][1]); if (d > best) { best = d; a = i; b = j; } }
    if (ref[b][0] < ref[a][0]) [a, b] = [b, a];
    th = -Math.atan2(ref[b][1] - ref[a][1], ref[b][0] - ref[a][0]);
    if (holes.length >= 2) D = ref[a];
  }
  const c = Math.cos(th), s = Math.sin(th), rot = (u, v) => [c * u - s * v, s * u + c * v];
  for (let i = 0; i < nv; i++) { const [x, y] = rot(L[3 * i], L[3 * i + 1]); L[3 * i] = x; L[3 * i + 1] = y; }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 3 * nv; i++) { const k = i % 3; if (L[i] < lo[k]) lo[k] = L[i]; if (L[i] > hi[k]) hi[k] = L[i]; }
  const z0 = src.plate ? src.plate.lo : lo[2];
  const off = D ? [...rot(D[0], D[1]), z0] : [lo[0], lo[1], z0];
  for (let i = 0; i < 3 * nv; i++) L[i] -= off[i % 3];
  for (let k = 0; k < 3; k++) { lo[k] -= off[k]; hi[k] -= off[k]; }
  const tr2 = (q) => { const [x, y] = rot(q[0], q[1]); return [x - off[0], y - off[1]]; };
  for (const h of holes) h.at = tr2(h.q);
  holes.sort((a, b) => Math.hypot(...a.at) - Math.hypot(...b.at));   // the datum hole is A
  for (const b of bosses) b.at = tr2(b.q);
  const pickups = (src.pickups || []).map((p) => ({ ...p, at: [...tr2(p.q), (p.q[2] ?? 0) - off[2]] }));
  // welded topology: faces, normals, edges
  const I = src.index || Uint32Array.from({ length: nv }, (_, i) => i), nf = I.length / 3;
  const key = new Map(), wid = new Uint32Array(nv); let nw = 0;
  for (let i = 0; i < nv; i++) { const k = `${Math.round(L[3 * i] * 1e3)},${Math.round(L[3 * i + 1] * 1e3)},${Math.round(L[3 * i + 2] * 1e3)}`; let w = key.get(k); if (w == null) { w = nw++; key.set(k, w); } wid[i] = w; }
  const F = new Uint32Array(3 * nf), N = new Float32Array(3 * nf);
  for (let f = 0; f < nf; f++) {
    const a = I[3 * f], b = I[3 * f + 1], d = I[3 * f + 2]; F[3 * f] = a; F[3 * f + 1] = b; F[3 * f + 2] = d;
    const ux = L[3 * b] - L[3 * a], uy = L[3 * b + 1] - L[3 * a + 1], uz = L[3 * b + 2] - L[3 * a + 2], vx = L[3 * d] - L[3 * a], vy = L[3 * d + 1] - L[3 * a + 1], vz = L[3 * d + 2] - L[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    N[3 * f] = nx / l; N[3 * f + 1] = ny / l; N[3 * f + 2] = nz / l;
  }
  const E = new Map();
  for (let f = 0; f < nf; f++) for (let e = 0; e < 3; e++) {
    const a = F[3 * f + e], b = F[3 * f + (e + 1) % 3], wa = wid[a], wb = wid[b]; if (wa === wb) continue;
    const k = wa < wb ? wa * nw + wb : wb * nw + wa, x = E.get(k);
    if (x) x.push(f); else E.set(k, [a, b, f]);
  }
  const edges = [];   // [a, b, f1, f2 (-1: open)]
  for (const x of E.values()) edges.push([x[0], x[1], x[2], x.length > 3 ? x[3] : -1]);
  return { L, F, N, wid, nw, edges, lo, hi, holes, bosses, pickups, plate: !!src.plate, stats: src.stats || {}, feature: src.plate ? 0.85 : src.stats?.made === "cad" ? 0.75 : 0.45 };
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

// ------------------------------------------------------------------ SVG sheet
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FONT = "Century Gothic, Futura, 'Avenir Next', Arial, sans-serif";
const n2 = (v) => +v.toFixed(3);
/* A sheet draws twice: SVG for the screen, print and PDF, and DXF (R12, sheet millimetres, y up) for editing in
   SolidWorks (File > Open > DXF > Import to a new drawing), AutoCAD, DraftSight or any CAD program. In the DXF the
   views are polylines, the holes circles, the text real text and every kind of line on its own layer:
   VISIBLE (part edges), CENTER (centre and section lines), DIM (dimensions, leaders, callouts), HATCH, ANNOTATION
   (control frames, datums, tables), TEXT, TITLE (title block), BORDER. */
const DXF_LAYERS = [["VISIBLE", 7, "CONTINUOUS"], ["CENTER", 1, "CENTER"], ["DIM", 3, "CONTINUOUS"], ["HATCH", 8, "CONTINUOUS"], ["ANNOTATION", 7, "CONTINUOUS"], ["TEXT", 7, "CONTINUOUS"], ["TITLE", 7, "CONTINUOUS"], ["BORDER", 8, "CONTINUOUS"]];
const dxfText = (s) => String(s ?? "").replace(/⌀|Ø/g, "%%c").replace(/±/g, "%%p").replace(/°/g, "%%d").replace(/[—–−]/g, "-").replace(/[^\x20-\x7e]/g, (ch) => `\\U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
const g = (v) => (Math.abs(v) < 5e-7 ? "0" : (+v.toFixed(4)).toString());
class Sheet {
  constructor() { this.o = []; this.d = []; this.zone = null; }
  add(s) { this.o.push(s); }
  layer(c, w, dash) { if (this.zone) return this.zone; if (dash) return "CENTER"; if (c === "#999" || c === "#666") return "BORDER"; if (c === DIMC) return "DIM"; return w >= 0.3 || (c === "#111" && w >= 0.25) ? "VISIBLE" : "ANNOTATION"; }
  dline(x1, y1, x2, y2, L) { this.d.push(`0\nLINE\n8\n${L}\n10\n${g(x1)}\n20\n${g(210 - y1)}\n30\n0\n11\n${g(x2)}\n21\n${g(210 - y2)}\n31\n0`); }
  dpoly(pts, L, close) { if (pts.length === 2 && !close) return this.dline(pts[0][0], pts[0][1], pts[1][0], pts[1][1], L);
    this.d.push(`0\nPOLYLINE\n8\n${L}\n66\n1\n10\n0\n20\n0\n30\n0\n70\n${close ? 1 : 0}\n` + pts.map((p) => `0\nVERTEX\n8\n${L}\n10\n${g(p[0])}\n20\n${g(210 - p[1])}\n30\n0`).join("\n") + `\n0\nSEQEND\n8\n${L}`); }
  line(x1, y1, x2, y2, w = 0.18, c = "#333", dash) { this.add(`<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${c}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`); this.dline(x1, y1, x2, y2, this.layer(c, w, dash)); }
  poly(pts, w = 0.35, c = "#111", close = false) { this.add(`<path d="M${pts.map((p) => `${n2(p[0])} ${n2(p[1])}`).join("L")}${close ? "Z" : ""}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`); this.dpoly(pts, this.layer(c, w), close); }
  rect(x, y, w, h, sw = 0.25, c = "#333", fill = "none") { this.add(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${fill}" stroke="${c}" stroke-width="${sw}"/>`); this.dpoly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], this.layer(c, sw), true); }
  circle(x, y, r, w = 0.35, c = "#111") { this.add(`<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(r)}" fill="none" stroke="${c}" stroke-width="${w}"/>`); this.d.push(`0\nCIRCLE\n8\n${this.layer(c, w)}\n10\n${g(x)}\n20\n${g(210 - y)}\n30\n0\n40\n${g(r)}`); }
  text(x, y, s, size = 3, o = {}) {
    this.add(`<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" font-family="${FONT}" fill="${o.c || "#333"}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""}${o.rot ? ` transform="rotate(${o.rot} ${n2(x)} ${n2(y)})"` : ""}${o.bold ? ' font-weight="700"' : ""}>${esc(s)}</text>`);
    const L = this.zone || (o.c === DIMC ? "DIM" : o.c === "#666" ? "BORDER" : "TEXT"), h = { start: 0, middle: 1, end: 2 }[o.anchor || "start"];
    this.d.push(`0\nTEXT\n8\n${L}\n10\n${g(x)}\n20\n${g(210 - y)}\n30\n0\n40\n${g(0.7 * size)}\n1\n${dxfText(s)}\n50\n${g(-(o.rot || 0))}\n7\nSTANDARD` + (h ? `\n72\n${h}\n11\n${g(x)}\n21\n${g(210 - y)}\n31\n0` : ""));
  }
  solid(pts, L) { const [a, b, c] = pts; this.d.push(`0\nSOLID\n8\n${L}\n10\n${g(a[0])}\n20\n${g(210 - a[1])}\n30\n0\n11\n${g(b[0])}\n21\n${g(210 - b[1])}\n31\n0\n12\n${g(c[0])}\n22\n${g(210 - c[1])}\n32\n0\n13\n${g(c[0])}\n23\n${g(210 - c[1])}\n33\n0`); }
  arrow(x, y, dx, dy, c = "#444") { const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, L = 2.4, W = 0.75, p = [[x, y], [x - L * ux - W * uy, y - L * uy + W * ux], [x - L * ux + W * uy, y - L * uy - W * ux]];
    this.add(`<path d="M${p.map((q) => `${n2(q[0])} ${n2(q[1])}`).join("L")}Z" fill="${c}"/>`); this.solid(p, this.zone || (c === DIMC ? "DIM" : "ANNOTATION")); }
  tri(p, c = "#333") { this.add(`<path d="M${p.map((q) => `${n2(q[0])} ${n2(q[1])}`).join("L")}Z" fill="${c}"/>`); this.solid(p, "ANNOTATION"); }
  /* A cut face: the loops (sheet mm) hatched at 45 degrees; the DXF gets the outline and the hatch as lines. */
  section(loops, step = 1.6) {
    this.add(`<path d="${loops.map((l) => "M" + l.map((p) => `${n2(p[0])} ${n2(p[1])}`).join("L") + "Z").join("")}" fill="url(#hatch)" fill-rule="evenodd" stroke="#111" stroke-width="0.35"/>`);
    for (const l of loops) this.dpoly(l, "VISIBLE", true);
    const r = Math.SQRT1_2, rot = (p) => [r * (p[0] + p[1]), r * (p[1] - p[0])], back = (q) => [r * (q[0] - q[1]), r * (q[0] + q[1])];
    const E = loops.flatMap((l) => l.map((p, i) => [rot(p), rot(l[(i + 1) % l.length])]));
    let v0 = Infinity, v1 = -Infinity; for (const [a] of E) { v0 = Math.min(v0, a[1]); v1 = Math.max(v1, a[1]); }
    for (let v = Math.ceil(v0 / step) * step; v < v1; v += step) {
      const xs = []; for (const [a, b] of E) if ((a[1] > v) !== (b[1] > v)) xs.push(a[0] + (v - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      xs.sort((a, b) => a - b); for (let k = 0; k + 1 < xs.length; k += 2) { const p = back([xs[k], v]), q = back([xs[k + 1], v]); this.dline(p[0], p[1], q[0], q[1], "HATCH"); }
    }
  }
  svg(defs = "") { return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 297 210" width="297mm" height="210mm"><defs>${defs}</defs><rect width="297" height="210" fill="#fff"/>${this.o.join("")}</svg>`; }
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
const DIMC = "#555";

/* Text with a stacked tolerance: main +up / lo suffix. Returns its width. */
function tolText(S, x, y, main, up, lo, suffix = "", size = 3, anchor = "start") {
  const w0 = tw(main, size), wt = up != null ? Math.max(tw(up, size * 0.62), tw(lo, size * 0.62)) + 0.8 : 0, w1 = suffix ? tw(" " + suffix, size) : 0, W = w0 + wt + w1;
  const x0 = anchor === "middle" ? x - W / 2 : anchor === "end" ? x - W : x;
  S.text(x0, y, main, size, { c: DIMC });
  if (up != null) { S.text(x0 + w0 + 0.6, y - size * 0.42, up, size * 0.62, { c: DIMC }); S.text(x0 + w0 + 0.6, y + size * 0.12, lo, size * 0.62, { c: DIMC }); }
  if (suffix) S.text(x0 + w0 + wt, y, " " + suffix, size, { c: DIMC });
  return W;
}
function dimH(S, xa, ya, xb, yb, yd, label) {
  const g = 1, o = 1.6, up = yd < Math.min(ya, yb);
  S.line(xa, ya + (up ? -g : g), xa, yd + (up ? -o : o), 0.13, DIMC); S.line(xb, yb + (up ? -g : g), xb, yd + (up ? -o : o), 0.13, DIMC);
  const L = Math.abs(xb - xa), inside = L > 9, xl = Math.min(xa, xb), xr = Math.max(xa, xb);
  if (inside) { S.line(xl, yd, xr, yd, 0.13, DIMC); S.arrow(xl, yd, -1, 0, DIMC); S.arrow(xr, yd, 1, 0, DIMC); }
  else { S.line(xl - 5, yd, xr + 5, yd, 0.13, DIMC); S.arrow(xl, yd, 1, 0, DIMC); S.arrow(xr, yd, -1, 0, DIMC); }
  const w = tw(label, 3), xm = (xl + xr) / 2, tx = w + 2 < L || inside ? xm : xr + 6 + w / 2;
  S.add(`<rect x="${n2(tx - w / 2 - 0.5)}" y="${n2(yd - 3.4)}" width="${n2(w + 1)}" height="3.2" fill="#fff"/>`);
  S.text(tx, yd - 0.9, label, 3, { anchor: "middle", c: DIMC });
}
function dimV(S, xa, ya, xb, yb, xd, label) {
  const g = 1, o = 1.6, left = xd < Math.min(xa, xb);
  S.line(xa + (left ? -g : g), ya, xd + (left ? -o : o), ya, 0.13, DIMC); S.line(xb + (left ? -g : g), yb, xd + (left ? -o : o), yb, 0.13, DIMC);
  const L = Math.abs(yb - ya), inside = L > 9, yt = Math.min(ya, yb), ybt = Math.max(ya, yb);
  if (inside) { S.line(xd, yt, xd, ybt, 0.13, DIMC); S.arrow(xd, yt, 0, -1, DIMC); S.arrow(xd, ybt, 0, 1, DIMC); }
  else { S.line(xd, yt - 5, xd, ybt + 5, 0.13, DIMC); S.arrow(xd, yt, 0, 1, DIMC); S.arrow(xd, ybt, 0, -1, DIMC); }
  const w = tw(label, 3), ym = (yt + ybt) / 2;
  S.add(`<rect x="${n2(xd - 3.4)}" y="${n2(ym - w / 2 - 0.5)}" width="3.2" height="${n2(w + 1)}" fill="#fff"/>`);
  S.text(xd - 0.9, ym, label, 3, { anchor: "middle", rot: -90, c: DIMC });
}
/* Leader from a point on a feature to a text; returns the text box for overlap checks. */
function leader(S, x, y, tx, ty, draw) {
  S.line(x, y, tx, ty, 0.13, DIMC); S.arrow(x, y, x - tx, y - ty, DIMC);
  const right = tx >= x, sx = tx + (right ? 3 : -3); S.line(tx, ty, sx, ty, 0.13, DIMC);
  draw(right ? sx + 0.8 : sx - 0.8, ty + 1, right ? "start" : "end");
}
function fcf(S, x, y, sym, val, datum) {   // feature control frame
  const h = 5, w1 = 6, w2 = tw(val, 3) + 3, w3 = datum ? 5 : 0;
  S.rect(x, y, w1 + w2 + w3, h, 0.18, "#333");
  S.line(x + w1, y, x + w1, y + h, 0.18, "#333"); if (datum) S.line(x + w1 + w2, y, x + w1 + w2, y + h, 0.18, "#333");
  S.text(x + w1 / 2, y + 3.7, sym, 3.2, { anchor: "middle", c: "#333" }); S.text(x + w1 + w2 / 2, y + 3.6, val, 3, { anchor: "middle", c: "#333" });
  if (datum) S.text(x + w1 + w2 + w3 / 2, y + 3.6, datum, 3, { anchor: "middle", c: "#333" });
  return w1 + w2 + w3;
}
function datumTag(S, x, y, letter, dir = 1) {   // triangle on the feature, box below (dir 1) or above (-1)
  S.tri([[x - 1.3, y], [x + 1.3, y], [x, y + 1.6 * dir]]);
  const by = y + dir * 4; S.line(x, y + 1.6 * dir, x, by, 0.18, "#333");
  S.rect(x - 2.5, dir > 0 ? by : by - 5, 5, 5, 0.18, "#333"); S.text(x, (dir > 0 ? by : by - 5) + 3.7, letter, 3, { anchor: "middle", c: "#333" });
}

function border(S, info, sheet, sheets, logo) {
  S.rect(4, 4, 289, 202, 0.18, "#999"); S.rect(10, 10, 277, 190, 0.5, "#999");
  for (let i = 0; i < 6; i++) { const x = 10 + (277 / 6) * (i + 0.5); S.text(x, 8.3, String(6 - i), 3, { anchor: "middle", c: "#666" }); S.text(x, 204.3, String(6 - i), 3, { anchor: "middle", c: "#666" }); if (i) { const xx = 10 + (277 / 6) * i; S.line(xx, 4, xx, 10, 0.18, "#999"); S.line(xx, 200, xx, 206, 0.18, "#999"); } }
  for (let j = 0; j < 4; j++) { const y = 10 + (190 / 4) * (j + 0.5) + 1; const l = "DCBA"[j]; S.text(7, y, l, 3, { anchor: "middle", c: "#666" }); S.text(290, y, l, 3, { anchor: "middle", c: "#666" }); if (j) { const yy = 10 + (190 / 4) * j; S.line(4, yy, 10, yy, 0.18, "#999"); S.line(287, yy, 293, yy, 0.18, "#999"); } }
  // title block
  S.zone = "TITLE";
  const X0 = 147, XM = 202, X1 = 287, Y0 = 170, rh = 10;
  S.rect(X0, Y0, X1 - X0, 3 * rh, 0.35, "#333");
  for (let k = 1; k < 3; k++) S.line(X0, Y0 + k * rh, X1, Y0 + k * rh, 0.25, "#333");
  S.line(XM, Y0, XM, Y0 + 3 * rh, 0.35, "#333"); S.line(X0 + 34, Y0, X0 + 34, Y0 + rh, 0.25, "#333");
  const cell = (x, y, label, value, size = 3.6) => { S.text(x + 1, y + 2.6, label, 1.9, { c: "#555" }); S.text(x + 1.5, y + 8, value, size, { c: "#111" }); };
  cell(X0, Y0, "Last Modified:", info.date); cell(X0 + 34, Y0, "Dimension:", info.units === "mm" ? "mm" : "in");
  cell(X0, Y0 + rh, "Drawn By:", info.by || "—"); cell(X0, Y0 + 2 * rh, "Material:", info.material || "—", info.material && info.material.length > 26 ? 2.8 : 3.6);
  const pn = [info.number, info.part].filter(Boolean).join(" ");
  cell(XM, Y0, "Part:", pn || "—", pn.length > 34 ? 2.9 : 3.6); cell(XM, Y0 + rh, "Parent Assem:", info.parent || "—");
  const yb = Y0 + 2 * rh, c1 = XM + 30, c2 = c1 + 16, c3 = c2 + 27;
  [c1, c2, c3].forEach((x) => S.line(x, yb, x, yb + rh, 0.25, "#333"));
  S.text(XM + 1, yb + 7.4, "Rev:", 1.9, { c: "#555" }); S.text(XM + 9, yb + 7.6, info.rev || "A", 3.6, { c: "#111" });
  S.text((c1 + c2) / 2, yb + 6.6, info.carRev || "", 2.8, { anchor: "middle", c: "#111" });
  S.text((c2 + c3) / 2, yb + 6.4, `SHEET ${sheet} OF ${sheets}`, 2.2, { anchor: "middle", c: "#111" });
  S.text((c3 + X1) / 2, yb + 6.6, "A4", 3.2, { anchor: "middle", c: "#111" });
  if (logo) S.add(`<image x="${XM + 18}" y="${Y0 - 20}" width="66" height="19.4" preserveAspectRatio="xMidYMid meet" href="${logo}" xlink:href="${logo}" filter="url(#ink)"/>`);
  if (logo) S.d.push(`0\nTEXT\n8\nTITLE\n10\n${XM + 51}\n20\n${210 - (Y0 - 5)}\n30\n0\n40\n3.5\n1\nUCONN FORMULA SAE\n7\nSTANDARD\n72\n1\n11\n${XM + 51}\n21\n${210 - (Y0 - 5)}\n31\n0`);   // the logo is a picture: its name in the DXF
  else S.text(XM + 50, Y0 - 5, "UCONN FORMULA SAE", 5, { anchor: "middle", c: "#111", bold: true });
  S.zone = null;
  S.text(12, 198.4, `Generated by the UConn FSAE lap sim (${info.source || "topology optimization"}), ${info.date}. Check the CAD part before release.`, 2, { c: "#888" });
}
function tolBlock(S, x, y, units) {
  const rows = units === "mm" ? ["UNLESS NOTED", "TOLERANCES ARE", "X ±0.5", "X.X ±0.2", "X.XX ±0.05", "ANG ±0.5°"] : ["UNLESS NOTED", "TOLERANCES ARE", "X.X ±.1", "X.XX ±.01", "X.XXX ±.005", "X.XXXX ±.001", "ANG ±.1°"];
  rows.forEach((r, i) => S.text(x, y + i * 3.9, r, 2.8, { anchor: "middle", c: "#333" }));
}

// ------------------------------------------------------------------ the drawing
export function sheets(M, info0, opt = {}) {
  const info = Object.assign({}, DRAWING_DEFAULTS, info0);
  const U = info.units === "mm" ? 1 : IN, dec = info.units === "mm" ? 2 : 3;
  const f = (mm) => (mm / U).toFixed(dec);
  const fd = (mm) => { const v = mm / U; if (info.units === "mm") return v.toFixed(2); const a = v.toFixed(3), b = v.toFixed(4); return Math.abs(+a - v) > 5e-5 ? b : a; };
  const front = viewLines(M, "front"), top = viewLines(M, "top"), right = viewLines(M, "right"), iso = viewLines(M, "iso", 900);
  front.lines = dropHoleOutlines(front.lines, M.holes);
  const W = M.hi[0] - M.lo[0], H = M.hi[1] - M.lo[1], D = M.hi[2] - M.lo[2];
  const xs = [...new Set(M.holes.map((h) => h.at[0]).filter((x) => Math.abs(x) > 0.5).map((x) => +x.toFixed(2)))];
  const ys = [...new Set(M.holes.map((h) => h.at[1]).filter((y) => Math.abs(y) > 0.5).map((y) => +y.toFixed(2)))];
  const below = 9 + 7 * (xs.length + 1), left = 10 + 7 * (ys.length + 1), gap = 16;
  // scale: the largest standard one that fits the views and their dimensions in the space left of the iso view
  const SC = [[5, "5 : 1"], [4, "4 : 1"], [2, "2 : 1"], [1, "1 : 1"], [0.75, "3 : 4"], [2 / 3, "2 : 3"], [0.5, "1 : 2"], [0.4, "1 : 2.5"], [0.25, "1 : 4"], [0.2, "1 : 5"], [0.1, "1 : 10"]];
  const fits = (s) => left + W * s + gap + D * s + 30 <= 200 && 12 + D * s + gap + H * s + below <= 152;
  const sc = info.scale !== "auto" ? SC.find(([s]) => String(s) === String(info.scale)) || SC[3] : SC.find(([s]) => fits(s)) || SC[SC.length - 1];
  const s = sc[0];
  const bx0 = 14 + left, by0 = 14 + D * s + gap;     // front view's top-left on the sheet
  const spare = Math.max(0, 200 - (left + W * s + gap + D * s + 30)) / 2, sparev = Math.max(0, 152 - (12 + D * s + gap + H * s + below)) / 2;
  const FX = bx0 + spare, FY = by0 + sparev;
  const map = (v, ox, oy, k = s) => (p) => [ox + (p[0] - v.box[0]) * k, oy + (v.box[3] - p[1]) * k];
  const fm = map(front, FX, FY), tm = map(top, FX, FY - gap - (top.box[3] - top.box[1]) * s), rm = map(right, FX + W * s + gap, FY);
  const toF = (x, y) => fm([x, y]);
  const defs = `<filter id="ink"><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter><pattern id="hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="#333" stroke-width="0.16"/></pattern>`;
  const n = 2, out = [], dxfs = [];

  // ---------- sheet 1
  const S = new Sheet();
  for (const [v, m] of [[front, fm], [top, tm], [right, rm]]) for (const ln of v.lines) S.poly(ln.map(m), 0.35);
  // holes: true circles with centre marks
  for (const h of M.holes) { const [cx, cy] = toF(h.at[0], h.at[1]), r = (h.d / 2) * s; S.circle(cx, cy, r, 0.35); const c = Math.min(1.4, r * 0.5); S.line(cx - c, cy, cx + c, cy, 0.13, "#333"); S.line(cx, cy - c, cx, cy + c, 0.13, "#333"); S.line(cx + r + 1.2, cy, cx + r + 3.5, cy, 0.13, "#333", "1.6 0.6 0.3 0.6"); }
  const [fx0, fy1] = toF(M.lo[0], M.lo[1]), [fx1, fy0] = toF(M.hi[0], M.hi[1]);
  if (M.holes.length >= 2) {
    const [ox, oy] = toF(0, 0);
    xs.sort((a, b) => Math.abs(a) - Math.abs(b)).forEach((x, i) => { const [hx, hy] = toF(x, M.holes.find((h) => Math.abs(h.at[0] - x) < 0.01).at[1]); dimH(S, ox, oy, hx, hy, fy1 + 9 + 7 * i, f(Math.abs(x))); });
    ys.sort((a, b) => Math.abs(a) - Math.abs(b)).forEach((y, i) => { const h = M.holes.find((q) => Math.abs(q.at[1] - y) < 0.01), [hx, hy] = toF(h.at[0], y); dimV(S, ox, oy, hx, hy, fx0 - 9 - 7 * i, f(Math.abs(y))); });
    // section line A-A through the datum line
    const ext = 6; S.line(fx0 - ext, oy, fx1 + ext, oy, 0.25, "#333", "4 1 0.6 1");
    for (const x of [fx0 - ext, fx1 + ext]) { S.line(x, oy, x, oy + 7, 0.35, "#111"); S.arrow(x, oy - 0.2, 0, -1, "#111"); S.line(x, oy, x, oy - 0.2, 0.35, "#111"); S.text(x, oy + 11, "A", 4, { anchor: "middle", c: "#111" }); }
  }
  // overall sizes
  dimH(S, fx0, fy1, fx1, fy1, fy1 + 9 + 7 * xs.length, f(W));
  dimV(S, fx0, fy0, fx0, fy1, fx0 - 9 - 7 * ys.length, f(H));
  // hole callouts, by size
  const rvx = FX + W * s + gap;   // the right view's left edge
  const groups = new Map(); for (const h of M.holes) { const k = fd(h.d); (groups.get(k) || groups.set(k, []).get(k)).push(h); }
  const cxm = (fx0 + fx1) / 2, cym = (fy0 + fy1) / 2;
  let gi = 0;
  for (const [k, hs] of groups) {
    const h = hs.reduce((a, b) => (b.at[1] > a.at[1] ? b : a)), [cx, cy] = toF(h.at[0], h.at[1]), r = (h.d / 2) * s;
    const dx = cx - cxm || 1, dy = cy - cym - 1, l = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
    const px = cx + r * Math.cos(ang), py = cy + r * Math.sin(ang);
    let tx = px + (dx / l) * 9 + (dx > 0 ? 4 : -4), ty = Math.max(16, py + (dy / l) * 9 - 2 - 4 * gi);
    const wt = tw(`${hs.length > 1 ? hs.length + "X " : ""}⌀${k}`, 3) + tw(info.tolUp || "", 1.9) + tw(" THRU", 3) + 4;
    if (tx >= px && tx + 3 + wt > rvx - 2) { tx = Math.min(px - 4, rvx - 6 - wt); ty = Math.max(16, py - 10 - 7 * gi); }   // would run into the right view: text to the left, above
    leader(S, px, py, tx, ty, (x, y, a) => tolText(S, x, y, `${hs.length > 1 ? hs.length + "X " : ""}⌀${k}`, info.tolUp, info.tolLo, M.plate ? "THRU" : "", 3, a));
    gi++;
  }
  // boss radii, one per size
  const radii = new Map(); for (const b of M.bosses) { const k = (b.r / U).toFixed(info.units === "mm" ? 1 : 2); if (!radii.has(k)) radii.set(k, []); radii.get(k).push(b); }
  for (const [k, bs] of radii) {
    const b = bs[0], [cx, cy] = toF(b.at[0], b.at[1]), r = b.r * s, ang = Math.atan2(cy - cym, cx - cxm) + 0.9;
    const px = cx + r * Math.cos(ang), py = cy + r * Math.sin(ang);
    leader(S, px, py, px + 8 * Math.cos(ang), py + 8 * Math.sin(ang), (x, y, a) => S.text(x, y, `R${k}${bs.length > 1 ? " TYP" : ""}`, 3, { anchor: a, c: DIMC }));
  }
  // right view: thickness, flatness / parallelism to datum A
  const [rx0, ry1] = rm([right.box[0], right.box[1]]), [rx1, ry0] = rm([right.box[2], right.box[3]]);
  dimH(S, rx0, ry0, rx1, ry0, ry0 - 7, f(D));
  if (M.plate && info.gdt) {
    datumTag(S, rx0, ry1 + 0.2, "A", 1);
    const t = info.units === "mm" ? ["0.12", "0.03"] : ["0.005", "0.001"];
    const x = rx1 + 7, y = ry0 + 4; fcf(S, x, y, "▱", t[0], ""); fcf(S, x, y + 5.4, "//", t[1], "A");
    S.line(x, y + 5, rx1 + 0.2, y + 5, 0.13, DIMC); S.arrow(rx1 + 0.2, y + 5, -1, 0, DIMC);
  }
  // pickups (no holes): balloons keyed to the table on sheet 2
  if (!M.holes.length) M.pickups.forEach((p, i) => { const [cx, cy] = toF(p.at[0], p.at[1]); S.line(cx - 1.2, cy, cx + 1.2, cy, 0.18, "#c00"); S.line(cx, cy - 1.2, cx, cy + 1.2, 0.18, "#c00"); S.line(cx, cy, cx + 5, cy - 5, 0.13, DIMC); S.circle(cx + 7, cy - 7, 2.6, 0.2, "#333"); S.text(cx + 7, cy - 6, String(i + 1), 2.8, { anchor: "middle", c: "#111" }); });
  // iso: shaded picture and its visible edges
  const IX0 = 205, IY0 = 14, IW = 78, IH = 80, iw = iso.box[2] - iso.box[0], ih = iso.box[3] - iso.box[1], is = Math.min(IW / iw, IH / ih);
  const im = map(iso, IX0 + (IW - iw * is) / 2, IY0 + (IH - ih * is) / 2, is);
  const isoImg = opt.shade !== false ? shaded(M, iso, is) : null;
  if (isoImg) S.add(`<image x="${n2(IX0 + (IW - iw * is) / 2 - is * iso.zb.ps)}" y="${n2(IY0 + (IH - ih * is) / 2 + (iso.box[3] - iso.zb.y0 - (iso.zb.H - 1) * iso.zb.ps) * is)}" width="${n2(iso.zb.W * iso.zb.ps * is)}" height="${n2(iso.zb.H * iso.zb.ps * is)}" href="${isoImg}" xlink:href="${isoImg}" preserveAspectRatio="none"/>`);
  for (const ln of iso.lines) S.poly(ln.map(im), 0.25, "#111");
  S.text(FX + W * s / 2, Math.min(160, fy1 + below + 2), `SCALE ${sc[1]}`, 2.8, { anchor: "middle", c: "#555" });
  tolBlock(S, 30, 170, info.units);
  border(S, info, 1, n, opt.logo);
  out.push(S.svg(defs)); dxfs.push(S.dxf());

  // ---------- sheet 2: section, table, notes
  const T = new Sheet();
  const yc = M.holes.length >= 2 ? 1e-4 : (M.lo[1] + M.hi[1]) / 2 + 1e-4;
  const loops = sectionLoops(M, yc);
  if (loops.length) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const l of loops) for (const [x, z] of l) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const s2 = (SC.find(([q]) => (x1 - x0) * q <= 125 && (z1 - z0) * q <= 55) || SC[SC.length - 1]);
    const k2 = s2[0], ox = 26 + (125 - (x1 - x0) * k2) / 2, oy = 30 + (55 - (z1 - z0) * k2) / 2, m2 = (p) => [ox + (p[0] - x0) * k2, oy + (z1 - p[1]) * k2];
    T.section(loops.map((l) => l.map(m2)));
    // bores cut by the section: their diameters
    const [a, b] = [m2([x0, z0]), m2([x1, z1])];
    dimV(T, a[0], b[1], a[0], a[1], a[0] - 8, f(z1 - z0));
    dimH(T, a[0], a[1], b[0], a[1], a[1] + 10, f(x1 - x0));
    M.holes.filter((h) => Math.abs(h.at[1]) < 0.5).forEach((h, i) => { const p = m2([h.at[0], z1]); T.line(p[0], p[1] - 2, p[0], a[1] + 2, 0.13, "#333", "3 0.8 0.5 0.8"); T.text(p[0], p[1] - 3 - (i % 2) * 3.5, `⌀${fd(h.d)}`, 2.6, { anchor: "middle", c: DIMC }); });
    T.text(88, a[1] + 21, "SECTION A-A", 5, { anchor: "middle", c: "#111" }); T.text(88, a[1] + 26, `SCALE ${s2[1]}`, 3, { anchor: "middle", c: "#555" });
  }
  // table: holes and pickups
  const rows = [];
  if (M.holes.length) M.holes.forEach((h, i) => rows.push([String.fromCharCode(65 + i), h.name, f(h.at[0]), f(h.at[1]), "THRU", `⌀${fd(h.d)}`]));
  else M.pickups.forEach((p, i) => rows.push([String(i + 1), p.name, f(p.at[0]), f(p.at[1]), f(p.at[2]), p.role || ""]));
  if (rows.length) {
    const cols = [9, 36, 18, 18, 16, 20], hx = 186, hy = 22, rh = 5.2; T.zone = "ANNOTATION";
    T.text(hx, hy - 2.5, M.holes.length ? "HOLE TABLE (FROM DATUM HOLE A)" : "PICKUP TABLE (FROM LOWER-LEFT CORNER)", 2.8, { c: "#111", bold: true });
    const head = ["ID", M.holes.length ? "PICKUP" : "PICKUP", `X [${info.units}]`, `Y [${info.units}]`, M.holes.length ? "Z" : `Z [${info.units}]`, M.holes.length ? "SIZE" : "ROLE"];
    [head, ...rows].forEach((r, j) => { let x = hx; r.forEach((c, i) => { T.rect(x - 20, hy + j * rh, cols[i], rh, 0.18, "#555", j ? "none" : "#eef0f4"); T.text(x - 20 + 1, hy + j * rh + 3.7, String(c).slice(0, i === 1 ? 18 : 10), i === 1 ? 2.4 : 2.6, { c: "#111" }); x += cols[i]; }); });
    T.zone = null;
  }
  // notes
  const st = M.stats, notes = [
    `MATERIAL: ${info.material || "—"}${st.thick ? `, ${f(st.thick)} ${info.units} PLATE` : ""}.`,
    "BREAK ALL SHARP EDGES " + (info.units === "mm" ? "0.25 mm" : "0.010") + " MAX. DEBURR.",
    st.made === "plate" ? "OUTER PROFILE AND POCKETS PER THE DXF (THROUGH ALL); HOLES AS DIMENSIONED." : st.made === "cad" ? "SHAPE PER THE CAD MODEL." : "FREE-FORM SHAPE PER THE STL: REMODEL IN CAD FOR MACHINING.",
    st.made === "cad" && st.mass_g ? `MASS ${st.mass_g.toFixed(0)} g (FROM THE CAD VOLUME).` : null,
    st.made !== "cad" && st.mass_g != null ? `TOPOLOGY-OPTIMIZED: ${st.mass_g.toFixed(0)} g EACH${st.count ? `, ${st.count} PER CAR` : ""}; SAFETY FACTOR ${st.sf ? st.sf.toFixed(2) : "—"} ON YIELD (${st.yield || "—"} MPa), VON MISES P99 ${st.p99 ? st.p99.toFixed(0) : "—"} MPa.` : null,
    st.cases && st.cases.length ? `LOAD CASES: ${st.cases.join(", ").toUpperCase()}.` : null,
    st.made !== "cad" ? "LINEAR STATIC RESULT: CHECK THE FINAL CAD PART IN FEA BEFORE RELEASE." : null,
  ].filter(Boolean);
  T.text(30, 118, "NOTES:", 3.2, { c: "#111", bold: true });
  let ny = 124; notes.forEach((t, i) => { const words = t.split(" "), lines = [""]; for (const w of words) { if ((lines[lines.length - 1] + " " + w).length > 92) lines.push(w); else lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + w; } lines.forEach((l, j) => { T.text(30, ny, (j ? "    " : `${i + 1}. `) + l, 2.7, { c: "#222" }); ny += 4; }); ny += 0.8; });
  border(T, info, 2, n, opt.logo);
  out.push(T.svg(defs)); dxfs.push(T.dxf());
  return { svgs: out, dxfs, scale: sc[1], front };
}

/* The isometric view, shaded grey on white, as a PNG data URL (null without a canvas). */
function shaded(M, v, scale) {
  if (typeof document === "undefined") return null;
  const zb = raster(M, v.pr, 900, VIEWS.iso, true), c = document.createElement("canvas"); c.width = zb.W; c.height = zb.H;
  const g = c.getContext("2d"), img = g.createImageData(zb.W, zb.H);
  for (let j = 0; j < zb.H; j++) for (let i = 0; i < zb.W; i++) { const s = zb.sh[i + zb.W * j], o = 4 * (i + zb.W * (zb.H - 1 - j)); if (s < 0) { img.data[o + 3] = 0; continue; } const v8 = Math.round(255 * Math.min(1, s)); img.data[o] = v8 - 6; img.data[o + 1] = v8 - 4; img.data[o + 2] = v8; img.data[o + 3] = 255; }
  g.putImageData(img, 0, 0); void scale;
  return c.toDataURL("image/png");
}

/* The front view as DXF (R12, mm, drawing axes from the datum): the profile as lines, the holes as circles. */
export function dxf(M, front) {
  const o = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"], r = (v) => v.toFixed(4);
  for (const ln of front.lines) for (let i = 0; i + 1 < ln.length; i++) o.push("0", "LINE", "8", "PROFILE", "10", r(ln[i][0]), "20", r(ln[i][1]), "30", "0", "11", r(ln[i + 1][0]), "21", r(ln[i + 1][1]), "31", "0");
  for (const h of M.holes) o.push("0", "CIRCLE", "8", "HOLES", "10", r(h.at[0]), "20", r(h.at[1]), "30", "0", "40", r(h.d / 2));
  o.push("0", "ENDSEC", "0", "EOF");
  return o.join("\n");
}

/* Title-block defaults for a topology result: "Rear Rocker", parent "CT-17IC Rear Corner", its material. */
const PART_LABEL = { rocker: "Rocker", upright: "Upright", lower_wishbone: "Lower Wishbone", upper_wishbone: "Upper Wishbone", custom: "Bracket" };
export function topologyMeta(r, car, opt = {}, labels = {}) {
  const carRev = car === "ev" ? "CT-17EV" : "CT-17IC", k = opt.part || "", corner = /^(rocker|upright|lower_wishbone|upper_wishbone|caliper_bracket)$/.test(k);
  const ax = corner && r.part?.axle ? r.part.axle[0].toUpperCase() + r.part.axle.slice(1) : "";
  const label = PART_LABEL[k] || labels[k] || r.part?.name || "Part";
  const parent = corner ? `${carRev} ${ax ? ax + " " : ""}Corner` : /wing/.test(k) ? `${carRev} Aero` : /pedal/.test(k) ? `${carRev} Pedal Box` : `${carRev} Spaceframe`;
  return { part: [ax, label].filter(Boolean).join(" "), parent, material: r.mat?.name || "", carRev, source: "topology optimization" };
}

// ------------------------------------------------------------------ the overlay (preview, fields, print / PDF, SVG, DXF)
let logoP = null;
const logoData = () => logoP || (logoP = fetch(new URL("../../img/logo.png", import.meta.url)).then((r) => r.blob()).then((b) => new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); })).catch(() => null));
const saved = () => { try { return JSON.parse(localStorage.getItem("drawing.meta") || "{}"); } catch { return {}; } };
const keep = (m) => { try { localStorage.setItem("drawing.meta", JSON.stringify({ by: m.by, units: m.units, tolUp: m.tolUp, tolLo: m.tolLo, gdt: m.gdt })); } catch { /* private mode */ } };
const save = (name, data, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4e3); };

/* Open the drawing of `src` over the page. meta: the title block's defaults (part, parent, material, …). */
export async function openDrawing(src, meta = {}) {
  const info = Object.assign({}, DRAWING_DEFAULTS, meta, saved(), { date: new Date().toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" }) });
  for (const k of ["part", "number", "parent", "material"]) if (meta[k] != null && meta[k] !== "") info[k] = meta[k];
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:100000;background:rgba(5,10,25,.72);display:flex;flex-direction:column;font:13px/1.35 Inter,system-ui,sans-serif;color:#111";
  const bar = document.createElement("div"); bar.style.cssText = "background:#f4f5f8;border-bottom:1px solid #c9ced8;padding:8px 12px;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:end";
  const view = document.createElement("div"); view.style.cssText = "flex:1;overflow:auto;padding:16px;display:flex;flex-direction:column;align-items:center;gap:16px";
  const fld = (label, k, w = 120, type = "text", opts) => {
    const l = document.createElement("label"); l.style.cssText = "display:flex;flex-direction:column;gap:2px;font-size:11px;color:#445";
    l.append(label);
    let i;
    if (opts) { i = document.createElement("select"); for (const [v, t] of opts) { const o = document.createElement("option"); o.value = v; o.textContent = t; o.selected = String(info[k]) === String(v); i.append(o); } }
    else { i = document.createElement("input"); i.type = type; if (type === "checkbox") i.checked = !!info[k]; else i.value = info[k] ?? ""; }
    i.style.cssText = type === "checkbox" ? "" : `width:${w}px;padding:3px 5px;border:1px solid #b9c0cc;border-radius:3px;font:inherit;font-size:12.5px`;
    i.onchange = () => { info[k] = type === "checkbox" ? i.checked : i.value; keep(info); draw(); };
    l.append(i); bar.append(l);
  };
  fld("Part", "part", 190); fld("Part number", "number", 100); fld("Parent assembly", "parent", 150); fld("Drawn by", "by", 120); fld("Material", "material", 150);
  fld("Rev", "rev", 34); fld("Car", "carRev", 70); fld("Units", "units", 60, "text", [["in", "in"], ["mm", "mm"]]);
  fld("Hole tol +", "tolUp", 60); fld("Hole tol −", "tolLo", 60);
  fld("Scale", "scale", 80, "text", [["auto", "auto"], ["2", "2 : 1"], ["1", "1 : 1"], ["0.75", "3 : 4"], ["0.5", "1 : 2"], ["0.25", "1 : 4"], ["0.2", "1 : 5"]]);
  if (src.plate) fld("GD&T on faces", "gdt", 0, "checkbox");
  const btn = (t, on, primary) => { const b = document.createElement("button"); b.textContent = t; b.style.cssText = `padding:6px 11px;border-radius:4px;border:1px solid ${primary ? "#ee6921" : "#9aa3b2"};background:${primary ? "#ee6921" : "#fff"};color:${primary ? "#fff" : "#111"};font:600 12.5px Inter,system-ui,sans-serif;cursor:pointer`; b.onclick = on; return b; };
  const acts = document.createElement("div"); acts.style.cssText = "margin-left:auto;display:flex;gap:6px;align-items:center";
  const status = document.createElement("span"); status.style.cssText = "font-size:11.5px;color:#556";
  let cur = null, M = null;
  const fname = () => (`${info.number ? info.number + " " : ""}${info.part || "part"}`).replace(/[^\w.-]+/g, "_");
  acts.append(...[status,
    btn("Print / Save PDF", () => {
      const w = window.open("", "_blank"); if (!w) { status.textContent = "Allow pop-ups to print the drawing."; return; }
      w.document.write(`<!doctype html><title>${esc(fname())}</title><style>@page{size:A4 landscape;margin:0}html,body{margin:0}svg{display:block;width:297mm;height:210mm;page-break-after:always}</style>${cur.svgs.join("")}<script>onload=()=>setTimeout(()=>print(),250)<\/script>`);
      w.document.close();
    }, true),
    Object.assign(btn("DXF (edit in CAD)", () => cur.dxfs.forEach((d, i) => save(`${fname()}_sheet${i + 1}.dxf`, d, "application/dxf"))),
      { title: "One DXF per sheet (mm, 1:1 on the sheet), editable: in SolidWorks File > Open, type DXF, Import to a new drawing (or open it in AutoCAD / DraftSight). Views, holes, text, dimensions and the title block come in on their own layers." }),
    btn("SVG", () => cur.svgs.forEach((sv, i) => save(`${fname()}_sheet${i + 1}.svg`, sv, "image/svg+xml"))),
    src.plate ? Object.assign(btn("DXF profile", () => save(`${fname()}_profile.dxf`, dxf(M, cur.front), "application/dxf")),
      { title: "The part's outline at full size (mm, from datum hole A): sketch it in a SolidWorks part and extrude by the plate thickness for an editable model, or send it to CAM / water-jet" }) : null,
    btn("Close", () => box.remove())].filter(Boolean));
  bar.append(acts);
  box.append(bar, view); document.body.append(box);
  const logo = await logoData();
  const draw = () => {
    status.textContent = "Drawing…";
    setTimeout(() => {
      try {
        M = M || prepare(src);
        cur = sheets(M, info, { logo });
        view.replaceChildren(...cur.svgs.map((sv) => { const d = document.createElement("div"); d.style.cssText = "width:min(1100px,100%);aspect-ratio:297/210;box-shadow:0 4px 24px rgba(0,0,0,.45);background:#fff"; d.innerHTML = sv; const g = d.firstChild; g.setAttribute("width", "100%"); g.setAttribute("height", "100%"); return d; }));
        status.textContent = `${cur.svgs.length} sheets · scale ${cur.scale}`;
      } catch (e) { status.textContent = "Drawing failed: " + (e.message || e); console.error(e); }
    }, 20);
  };
  draw();
  return box;
}
