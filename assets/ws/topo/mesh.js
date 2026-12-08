/* The optimized density field as a surface: surface nets on the element-centred samples (one vertex per grid cell
   the iso level passes through, at the mean of its edge crossings; one quad per crossed sample edge), padded with
   void so the surface is closed. Positions come out in car axes, mm. Also: binary STL. */
import { world } from "./problem.js";

/* grid {nx, ny, nz, h_mm, lo_mm}; val: per element (nx ny nz) 0..1; scal: optional per element value carried to the
   vertices (stress) from the solid-most sample of each cell. Returns {positions, index, scalar}. */
export function isoSurface(grid, frame, val, iso = 0.5, scal = null) {
  const { nx, ny, nz, h_mm: h, lo_mm: lo } = grid, sx = nx + 2, sy = ny + 2, sz = nz + 2;
  const S = new Float32Array(sx * sy * sz), C = scal ? new Float32Array(sx * sy * sz) : null;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const e = i + nx * (j + ny * k), s = (i + 1) + sx * ((j + 1) + sy * (k + 1));
    S[s] = val[e]; if (C) C[s] = scal[e];
  }
  const cx = sx - 1, cy = sy - 1, cz = sz - 1, vid = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [], sc = [], idx = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const corner = (i, j, k, c) => (i + (c & 1)) + sx * ((j + ((c >> 1) & 1)) + sy * (k + (c >> 2)));
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let inside = 0; const v = new Array(8);
    for (let c = 0; c < 8; c++) { v[c] = S[corner(i, j, k, c)]; if (v[c] > iso) inside |= 1 << c; }
    if (inside === 0 || inside === 255) continue;
    let px = 0, py = 0, pz = 0, n = 0;
    for (const [a, b] of EDGES) {
      if ((v[a] > iso) === (v[b] > iso)) continue;
      const t = (iso - v[a]) / (v[b] - v[a]);
      px += (a & 1) + t * ((b & 1) - (a & 1)); py += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1)); pz += (a >> 2) + t * ((b >> 2) - (a >> 2)); n++;
    }
    // sample (i, j, k) of the padded grid is element (i-1, j-1, k-1): its centre at lo + (i - 0.5) h
    const q = [lo[0] + (i - 0.5 + px / n) * h, lo[1] + (j - 0.5 + py / n) * h, lo[2] + (k - 0.5 + pz / n) * h];
    vid[i + cx * (j + cy * k)] = pos.length / 3;
    pos.push(...world(frame, q));
    if (C) { let best = -1, bv = -1; for (let c = 0; c < 8; c++) if (v[c] > bv) { bv = v[c]; best = c; } sc.push(C[corner(i, j, k, best)]); }
  }
  const cell = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= cx || j >= cy || k >= cz ? -1 : vid[i + cx * (j + cy * k)]);
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 0; k < sz; k++) for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
    const s0 = S[i + sx * (j + sy * k)] > iso;
    if (i + 1 < sx && s0 !== (S[(i + 1) + sx * (j + sy * k)] > iso)) quad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), !s0);
    if (j + 1 < sy && s0 !== (S[i + sx * ((j + 1) + sy * k)] > iso)) quad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), !s0);
    if (k + 1 < sz && s0 !== (S[i + sx * (j + sy * (k + 1))] > iso)) quad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), !s0);
  }
  // the frame may be left-handed after a mirror; keep the normals outward either way
  const ax = frame.axes, handed = ax[0][0] * (ax[1][1] * ax[2][2] - ax[1][2] * ax[2][1]) - ax[0][1] * (ax[1][0] * ax[2][2] - ax[1][2] * ax[2][0]) + ax[0][2] * (ax[1][0] * ax[2][1] - ax[1][1] * ax[2][0]);
  if (handed < 0) for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  return { positions: Float32Array.from(pos), index: Uint32Array.from(idx), scalar: C ? Float32Array.from(sc) : null };
}

/* Smoothing to take the voxel steps off: passes of Laplacian smoothing (vertices move k of the way toward the mean of
   their neighbours); with mu (< -k) every pass is followed by one back by mu (Taubin), which keeps the volume. */
export function smooth(mesh, passes = 2, k0 = 0.5, mu = 0) {
  const P = mesh.positions, I = mesh.index, n = P.length / 3, nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < I.length; t += 3) for (let a = 0; a < 3; a++) { nb[I[t + a]].add(I[t + (a + 1) % 3]); nb[I[t + a]].add(I[t + (a + 2) % 3]); }
  for (let p = 0; p < (mu ? 2 * passes : passes); p++) {
    const Q = Float32Array.from(P), k = mu && p % 2 ? mu : k0;
    for (let v = 0; v < n; v++) {
      if (!nb[v].size) continue;
      let x = 0, y = 0, z = 0; for (const u of nb[v]) { x += Q[3 * u]; y += Q[3 * u + 1]; z += Q[3 * u + 2]; }
      const m = nb[v].size;
      P[3 * v] += k * (x / m - Q[3 * v]); P[3 * v + 1] += k * (y / m - Q[3 * v + 1]); P[3 * v + 2] += k * (z / m - Q[3 * v + 2]);
    }
  }
  return mesh;
}

/* Binary STL of an indexed mesh (mm). */
export function stl(mesh, name = "topology") {
  const P = mesh.positions, I = mesh.index, nt = I.length / 3, buf = new ArrayBuffer(84 + 50 * nt), dv = new DataView(buf);
  const head = `${name} - UConn FSAE lap sim topology optimization (mm)`.slice(0, 79);
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, nt, true);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2], o = 84 + 50 * t;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0]; const l = Math.hypot(nx, ny, nz) || 1;
    [nx / l, ny / l, nz / l, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]].forEach((x, q) => dv.setFloat32(o + 4 * q, x, true));
  }
  return buf;
}

/* The part as it is machined from plate: one profile through the plate's thickness. The column densities (the design
   is the same all through a column when made from plate) are sampled finely (bilinear) and blurred a little so the
   edges come out as smooth curves (see below), the bosses are added as true circles and the bores cut as true circles,
   and the 0.5 contour (marching squares) is extruded between the plate's faces: flat faces, straight walls, round
   holes. grid {nx, ny, nz, h_mm, lo_mm}; val per element; slab {lo, hi} (local w, mm); pickups [{q, r, hole}] (local
   mm); scal: optional per element value (stress) carried to the vertices from the column's largest.
   Returns {positions, index, scalar} in car axes, mm, like isoSurface. */
export function machined(grid, frame, val, slab, pickups = [], scal = null, opt = {}) {
  const { nx, ny, nz, h_mm: h, lo_mm: lo } = grid;
  const col = new Float32Array(nx * ny), cs = scal ? new Float32Array(nx * ny) : null;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let s = 0, n = 0, m = 0;
    for (let k = 0; k < nz; k++) { const e = i + nx * (j + ny * k); s += val[e]; n++; if (cs) m = Math.max(m, scal[e]); }
    col[i + nx * j] = s / n; if (cs) cs[i + nx * j] = m;
  }
  // fine samples: f per coarse element (about 0.4 mm), one coarse element of empty margin all round
  const f = opt.fine || Math.max(2, Math.min(8, Math.round(h / 0.4))), px = h / f;
  const NX = (nx + 2) * f + 1, NY = (ny + 2) * f + 1, X0 = lo[0] - h, Y0 = lo[1] - h;
  const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : col[i + nx * j]);
  let F = new Float32Array(NX * NY);   // the column densities, bilinear
  for (let J = 0; J < NY; J++) for (let I = 0; I < NX; I++) {
    const u = (X0 + I * px - lo[0]) / h - 0.5, v = (Y0 + J * px - lo[1]) / h - 0.5;   // coarse centre coordinates
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    F[I + NX * J] = (1 - a) * (1 - b) * at(i, j) + a * (1 - b) * at(i + 1, j) + (1 - a) * b * at(i, j + 1) + a * b * at(i + 1, j + 1);
  }
  /* The outline is smoothed as a signed distance (mm, + inside) rather than as a density: a gaussian of about one
     element takes the voxel steps off without thinning a member away, the bosses join their members with a fillet
     (a smooth maximum), and the bores are cut as true circles. */
  const D0 = sdf(F, NX, NY, 0.5, px), D = Float32Array.from(D0);
  blur(D, NX, NY, (opt.blur ?? 0.8) * f);
  // a member one or two elements wide would blur away: keep its core (the design's own outline, a quarter element in)
  for (let s = 0; s < D.length; s++) D[s] = Math.max(D[s], D0[s] - 0.25 * h);
  const kf = (opt.fillet ?? 0.6) * h, smax = (a, b) => { const g = Math.max(kf - Math.abs(a - b), 0) / kf; return Math.max(a, b) + g * g * kf / 4; };
  for (const p of pickups) {
    const R = p.r + 2 * kf, I0 = Math.max(0, Math.floor((p.q[0] - R - X0) / px)), I1 = Math.min(NX - 1, Math.ceil((p.q[0] + R - X0) / px));
    const J0 = Math.max(0, Math.floor((p.q[1] - R - Y0) / px)), J1 = Math.min(NY - 1, Math.ceil((p.q[1] + R - Y0) / px));
    for (let J = J0; J <= J1; J++) for (let I = I0; I <= I1; I++) { const s = I + NX * J; D[s] = smax(D[s], p.r - Math.hypot(X0 + I * px - p.q[0], Y0 + J * px - p.q[1])); }
  }
  for (const p of pickups) if (p.hole > 0) {
    const R = p.hole + px, I0 = Math.max(0, Math.floor((p.q[0] - R - X0) / px)), I1 = Math.min(NX - 1, Math.ceil((p.q[0] + R - X0) / px));
    const J0 = Math.max(0, Math.floor((p.q[1] - R - Y0) / px)), J1 = Math.min(NY - 1, Math.ceil((p.q[1] + R - Y0) / px));
    for (let J = J0; J <= J1; J++) for (let I = I0; I <= I1; I++) { const s = I + NX * J; D[s] = Math.min(D[s], Math.hypot(X0 + I * px - p.q[0], Y0 + J * px - p.q[1]) - p.hole); }
  }
  for (let I = 0; I < NX; I++) { D[I] = Math.min(D[I], -px); D[I + NX * (NY - 1)] = Math.min(D[I + NX * (NY - 1)], -px); }   // closed all round
  for (let J = 0; J < NY; J++) { D[NX * J] = Math.min(D[NX * J], -px); D[NX - 1 + NX * J] = Math.min(D[NX - 1 + NX * J], -px); }
  F = D;
  // islands the smoothing left without a connection would float: keep only what joins a pickup
  const iso = 0, keep = new Uint8Array(NX * NY), stack = [];
  for (const p of pickups) { const I = Math.round((p.q[0] + (p.hole > 0 ? (p.hole + p.r) / 2 : 0) - X0) / px), J = Math.round((p.q[1] - Y0) / px); const s = I + NX * J; if (F[s] > iso && !keep[s]) { keep[s] = 1; stack.push(s); } }
  while (stack.length) { const s = stack.pop(), I = s % NX, J = (s - I) / NX; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = I + di, b = J + dj; if (a < 0 || b < 0 || a >= NX || b >= NY) continue; const t = a + NX * b; if (!keep[t] && F[t] > iso) { keep[t] = 1; stack.push(t); } } }
  if (pickups.length) for (let s = 0; s < F.length; s++) if (!keep[s] && F[s] > iso) F[s] = -1e-3;
  // marching squares, one polygon per cell (corners inside + edge crossings, in order round the cell)
  const pos = [], sc = [], idx = [], ekey = new Map(), ckey = new Map(), w0 = slab.lo, w1 = slab.hi;
  const scalAt = (u, v) => { if (!cs) return 0; const i = Math.min(nx - 1, Math.max(0, Math.floor((u - lo[0]) / h))), j = Math.min(ny - 1, Math.max(0, Math.floor((v - lo[1]) / h))); return cs[i + nx * j]; };
  // four vertices a point: bottom and top for the faces, bottom and top again for the walls, so a sharp edge stays sharp when shaded
  const vert = (u, v) => { const b = pos.length / 3, lo3 = world(frame, [u, v, w0]), hi3 = world(frame, [u, v, w1]); pos.push(...lo3, ...hi3, ...lo3, ...hi3); if (cs) { const s = scalAt(u, v); sc.push(s, s, s, s); } return b; };
  const cornerV = (I, J) => { const k = I + NX * J; let v = ckey.get(k); if (v == null) { v = vert(X0 + I * px, Y0 + J * px); ckey.set(k, v); } return v; };
  const edgeV = (I0, J0, I1, J1) => {
    const a = I0 + NX * J0, b = I1 + NX * J1, k = a < b ? a * 2 + (I0 === I1 ? 1 : 0) : b * 2 + (I0 === I1 ? 1 : 0);
    let v = ekey.get(k); if (v != null) return v;
    const fa = F[a], fb = F[b], t = (iso - fa) / (fb - fa);
    v = vert(X0 + (I0 + t * (I1 - I0)) * px, Y0 + (J0 + t * (J1 - J0)) * px); ekey.set(k, v); return v;
  };
  const C = [[0, 0], [1, 0], [1, 1], [0, 1]];   // counter-clockwise in (u, v)
  for (let J = 0; J + 1 < NY; J++) for (let I = 0; I + 1 < NX; I++) {
    const ins = C.map(([a, b]) => F[(I + a) + NX * (J + b)] > iso);
    if (!ins.some(Boolean)) continue;
    const poly = [], isEdge = [];
    for (let c = 0; c < 4; c++) {
      const [a, b] = C[c], [a2, b2] = C[(c + 1) % 4];
      if (ins[c]) { poly.push(cornerV(I + a, J + b)); isEdge.push(false); }
      if (ins[c] !== ins[(c + 1) % 4]) { poly.push(edgeV(I + a, J + b, I + a2, J + b2)); isEdge.push(true); }
    }
    // caps: a fan (the cell's polygon is convex, or the hexagon of a saddle, fanned from a corner inside)
    let s0 = isEdge.indexOf(false); if (s0 < 0) s0 = 0;
    for (let t = 1; t + 1 < poly.length; t++) {
      const a = poly[s0], b = poly[(s0 + t) % poly.length], c = poly[(s0 + t + 1) % poly.length];
      idx.push(a + 1, b + 1, c + 1, a, c, b);   // top up, bottom down
    }
    // walls: two edge crossings in a row are a piece of the outline (inside on the left, going round)
    for (let t = 0; t < poly.length; t++) {
      const n = (t + 1) % poly.length;
      if (isEdge[t] && isEdge[n]) { const a = poly[t] + 2, b = poly[n] + 2; if (a !== b) idx.push(a, b, b + 1, a, b + 1, a + 1); }
    }
  }
  const ax = frame.axes, handed = ax[0][0] * (ax[1][1] * ax[2][2] - ax[1][2] * ax[2][1]) - ax[0][1] * (ax[1][0] * ax[2][2] - ax[1][2] * ax[2][0]) + ax[0][2] * (ax[1][0] * ax[2][1] - ax[1][1] * ax[2][0]);
  if (handed < 0) for (let t = 0; t < idx.length; t += 3) { const x = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = x; }
  return { positions: Float32Array.from(pos), index: Uint32Array.from(idx), scalar: cs ? Float32Array.from(sc) : null, machined: true };
}

/* Volume (mm^3) of a closed, outward-wound triangle mesh. */
export function volume(mesh) {
  const P = mesh.positions, I = mesh.index; let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/* Signed distance (+ inside, in units of px) to the level `iso` of a sampled field, from exact distance transforms of
   the inside and outside sample sets (Felzenszwalb & Huttenlocher), corrected by half a sample. */
function sdf(F, NX, NY, iso, px) {
  const inside = new Uint8Array(NX * NY); for (let s = 0; s < F.length; s++) inside[s] = F[s] > iso ? 1 : 0;
  const toOut = edt(inside, NX, NY, 0), toIn = edt(inside, NX, NY, 1), D = new Float32Array(NX * NY);
  for (let s = 0; s < D.length; s++) D[s] = inside[s] ? (Math.sqrt(toOut[s]) - 0.5) * px : -(Math.sqrt(toIn[s]) - 0.5) * px;
  return D;
}
/* Squared distance (samples) from every sample to the nearest sample whose inside flag equals `to`. */
function edt(inside, NX, NY, to) {
  const INF = 1e20, g = new Float64Array(NX * NY);
  for (let s = 0; s < g.length; s++) g[s] = inside[s] === to ? 0 : INF;
  const line = (n, get, set) => {
    const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    for (let q = 0; q < n; q++) f[q] = get(q);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let sct = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (sct <= z[k]) { k--; sct = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = sct; z[k + 1] = INF;
    }
    k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
    for (let q = 0; q < n; q++) set(q, d[q]);
  };
  for (let J = 0; J < NY; J++) line(NX, (q) => g[q + NX * J], (q, x) => { g[q + NX * J] = x; });
  for (let I = 0; I < NX; I++) line(NY, (q) => g[I + NX * q], (q, x) => { g[I + NX * q] = x; });
  return g;
}
/* Separable gaussian blur (sigma in samples), edges clamped. */
function blur(F, NX, NY, sig) {
  if (sig < 0.3) return F;
  const R = Math.ceil(2.5 * sig), w = Array.from({ length: 2 * R + 1 }, (_, t) => Math.exp(-((t - R) ** 2) / (2 * sig * sig))), ws = w.reduce((a, b) => a + b, 0);
  const T = new Float32Array(NX * NY);
  for (let J = 0; J < NY; J++) for (let I = 0; I < NX; I++) { let s = 0; for (let t = -R; t <= R; t++) s += w[t + R] * F[Math.min(NX - 1, Math.max(0, I + t)) + NX * J]; T[I + NX * J] = s / ws; }
  for (let J = 0; J < NY; J++) for (let I = 0; I < NX; I++) { let s = 0; for (let t = -R; t <= R; t++) s += w[t + R] * T[I + NX * Math.min(NY - 1, Math.max(0, J + t))]; F[I + NX * J] = s / ws; }
  return F;
}
