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

/* A few passes of Laplacian smoothing (vertices move toward the mean of their neighbours), to take the voxel steps off. */
export function smooth(mesh, passes = 2, k = 0.5) {
  const P = mesh.positions, I = mesh.index, n = P.length / 3, nb = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < I.length; t += 3) for (let a = 0; a < 3; a++) { nb[I[t + a]].add(I[t + (a + 1) % 3]); nb[I[t + a]].add(I[t + (a + 2) % 3]); }
  for (let p = 0; p < passes; p++) {
    const Q = Float32Array.from(P);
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
