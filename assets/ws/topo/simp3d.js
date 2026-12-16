/* 3-D topology optimization on a voxel design space (SIMP), plain JavaScript so it runs in a Web Worker.

   Grid: nx x ny x nz cubic elements of side h [m] along the part's local frame. mask[e] = 1 where the design space is
   (a CAD body or a box around the pickups); only those elements exist in the finite-element model.
   Elements: 8-node hexahedra with incompatible modes (no shear locking), linear elastic, isotropic. Element e = i + nx (j + ny k); grid node (i, j, k) =
   i + (nx+1) (j + (ny+1) k). Only the nodes of the design space get degrees of freedom (3 per node, compact numbering).
   Optimizer: minimum summed compliance of every load case at a volume fraction of the design space; modified SIMP
   (E = Emin + x^p (E0 - Emin)), density filter of radius rmin elements, Heaviside projection with continuation (beta
   doubles from 1 to betaMax as the design settles, so the result comes out solid / void instead of grey),
   optimality-criteria update. Optional extrusion (2.5-D, a part machined from plate): every column of elements along
   one grid axis shares one design variable, so the profile is the same through the thickness.
   Solver: conjugate gradients preconditioned by a geometric multigrid V-cycle (Galerkin coarse operators P^T K P,
   trilinear prolongation, damped-Jacobi smoothing, banded Cholesky on the coarsest grid), warm started from the
   previous design's displacements. The stiffness is stored as 3 x 3 blocks of a 27-node stencil per node.

   setup(spec) -> model     spec = {nx, ny, nz, h, mask, passive, fixed (Uint8Array per grid dof), loads ([Float64Array per
                                     grid dof]), E, nu, volfrac, penal, rmin, move, extrude (null | 0 | 1 | 2), betaMax}
   solveCases(model, ks)   FE half of an iteration (the workers): per case the unit-E strain energy of every element
   design(model, ces)      design half: compliance, sensitivities, OC update, projection continuation
   settled(model, history) the run has converged (final beta reached and the design stopped changing)
   step(model)             both halves in one thread
   stress(model)           per load case von Mises [Pa] per element: the highest at its corners, from Gauss-point
                           stresses extrapolated to the corners and averaged at each node over the elements there
   evaluate(model, xs)     a given (usually 0/1) design: compliance per case and stresses, tightly solved */

// ---------------------------------------------------------------- element matrices
const XI = [-1, 1, 1, -1, -1, 1, 1, -1], ETA = [-1, -1, 1, 1, -1, -1, 1, 1], ZETA = [-1, -1, -1, -1, 1, 1, 1, 1];
const OFF = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];

function Dmat(nu) {               // isotropic, E = 1; strains [xx, yy, zz, xy, yz, zx] (engineering shear)
  const c = 1 / ((1 + nu) * (1 - 2 * nu)), a = c * (1 - nu), b = c * nu, g = 0.5 / (1 + nu);
  return [[a, b, b, 0, 0, 0], [b, a, b, 0, 0, 0], [b, b, a, 0, 0, 0], [0, 0, 0, g, 0, 0], [0, 0, 0, 0, g, 0], [0, 0, 0, 0, 0, g]];
}
/* Strain-displacement matrix (6 x 24) of a unit cube at natural point (x, y, z) in [-1, 1]^3. */
function Bmat(x, y, z) {
  const B = Array.from({ length: 6 }, () => new Float64Array(24));
  for (let n = 0; n < 8; n++) {
    const dx = 2 * 0.125 * XI[n] * (1 + ETA[n] * y) * (1 + ZETA[n] * z);
    const dy = 2 * 0.125 * ETA[n] * (1 + XI[n] * x) * (1 + ZETA[n] * z);
    const dz = 2 * 0.125 * ZETA[n] * (1 + XI[n] * x) * (1 + ETA[n] * y);
    const c = 3 * n;
    B[0][c] = dx; B[1][c + 1] = dy; B[2][c + 2] = dz;
    B[3][c] = dy; B[3][c + 1] = dx;
    B[4][c + 1] = dz; B[4][c + 2] = dy;
    B[5][c] = dz; B[5][c + 2] = dx;
  }
  return B;
}
/* The element: an 8-node hexahedron with Wilson-Taylor incompatible modes. Nine extra displacement modes inside each
   element ((1 - xi^2), (1 - eta^2), (1 - zeta^2) on each of u, v, w) let it bend without the shear locking of the plain
   trilinear brick, then are condensed out, so the element still has 24 dofs and the solver is unchanged. A plain brick
   2 elements thick is about 15 % too stiff in bending and reads well under half the peak stress; this one is within
   about 2 % at 1 to 2 elements thick (check.mjs). On a uniform grid of cubes its Jacobian is constant, so it passes
   the patch test as is. */
const GP = 1 / Math.sqrt(3), GAUSS = OFF.map(([a, b, c]) => [(2 * a - 1) * GP, (2 * b - 1) * GP, (2 * c - 1) * GP]);
/* Strain-displacement rows of the 9 incompatible modes (6 x 9) at natural point (x, y, z) of the unit cube. */
function Bbub(x, y, z) {
  const B = Array.from({ length: 6 }, () => new Float64Array(9)), d = [-4 * x, -4 * y, -4 * z];   // d(1 - xi^2)/dx on [0, 1]
  for (let m = 0; m < 3; m++) {
    const c = 3 * m, gx = m === 0 ? d[0] : 0, gy = m === 1 ? d[1] : 0, gz = m === 2 ? d[2] : 0;
    B[0][c] = gx; B[1][c + 1] = gy; B[2][c + 2] = gz;
    B[3][c] = gy; B[3][c + 1] = gx;
    B[4][c + 1] = gz; B[4][c + 2] = gy;
    B[5][c] = gz; B[5][c + 2] = gx;
  }
  return B;
}
const btdb = (Bp, Bq, D, np, nq, out, w) => {   // out (np x nq) += w Bp^T D Bq
  for (let q = 0; q < nq; q++) { const db = [0, 0, 0, 0, 0, 0]; for (let r = 0; r < 6; r++) { let s = 0; for (let k = 0; k < 6; k++) s += D[r][k] * Bq[k][q]; db[r] = s; }
    for (let p = 0; p < np; p++) { let s = 0; for (let k = 0; k < 6; k++) s += Bp[k][p] * db[k]; out[p * nq + q] += w * s; } }
};
function invert(A, n) {   // Gauss-Jordan, small symmetric positive definite
  const M = Array.from({ length: n }, (_, i) => { const r = new Float64Array(2 * n); for (let j = 0; j < n; j++) r[j] = A[i * n + j]; r[n + i] = 1; return r; });
  for (let i = 0; i < n; i++) { const pv = M[i][i]; for (let j = 0; j < 2 * n; j++) M[i][j] /= pv; for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[i][j]; } }
  const out = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] = M[i][n + j]; return out;
}
/* {KE (24 x 24, unit E, unit cube: a cube of side h is h * KE), T (9 x 24: bubble amplitudes = T u)}. compatible: the
   plain trilinear brick (no bubbles), for comparison only. */
export function hexElement(nu, compatible = false) {
  const D = Dmat(nu), w = 1 / 8, Kcc = new Float64Array(576), Kci = new Float64Array(24 * 9), Kii = new Float64Array(81);
  for (const [x, y, z] of GAUSS) { const Bc = Bmat(x, y, z), Bi = Bbub(x, y, z); btdb(Bc, Bc, D, 24, 24, Kcc, w); btdb(Bc, Bi, D, 24, 9, Kci, w); btdb(Bi, Bi, D, 9, 9, Kii, w); }
  const T = new Float64Array(9 * 24);
  if (compatible) return { KE: Kcc, T };
  const Kinv = invert(Kii, 9);
  for (let i = 0; i < 9; i++) for (let q = 0; q < 24; q++) { let s = 0; for (let j = 0; j < 9; j++) s -= Kinv[i * 9 + j] * Kci[q * 9 + j]; T[i * 24 + q] = s; }
  const KE = Float64Array.from(Kcc);
  for (let p = 0; p < 24; p++) for (let q = 0; q < 24; q++) { let s = 0; for (let i = 0; i < 9; i++) s += Kci[p * 9 + i] * T[i * 24 + q]; KE[p * 24 + q] += s; }
  return { KE, T };
}
export const hexKE = (nu, compatible = false) => hexElement(nu, compatible).KE;
/* Corner strain operators (8 corners x 6 x 24, per unit h): the strains at the 2 x 2 x 2 Gauss points (where this
   element's strains are most accurate, bubbles included), extrapolated trilinearly to the element's corners. */
function cornerOps(nu, compatible = false) {
  const { T } = hexElement(nu, compatible), Bg = GAUSS.map(([x, y, z]) => {
    const Bc = Bmat(x, y, z), Bi = Bbub(x, y, z);
    return Bc.map((row, k) => { const r = Float64Array.from(row); for (let q = 0; q < 24; q++) { let s = 0; for (let i = 0; i < 9; i++) s += Bi[k][i] * T[i * 24 + q]; r[q] += s; } return r; });
  });
  return OFF.map(([a, b, c]) => {
    const X = (2 * a - 1) * Math.sqrt(3), Y = (2 * b - 1) * Math.sqrt(3), Z = (2 * c - 1) * Math.sqrt(3), E = new Float64Array(144);
    GAUSS.forEach(([gx, gy, gz], g) => { const N = 0.125 * (1 + Math.sign(gx) * X) * (1 + Math.sign(gy) * Y) * (1 + Math.sign(gz) * Z);
      for (let k = 0; k < 6; k++) for (let q = 0; q < 24; q++) E[24 * k + q] += N * Bg[g][k][q]; });
    return E;
  });
}
// stencil slot of node q seen from node p of the same element (27 = 3 x 3 x 3 neighbour offsets, 13 = itself)
const PQ = new Int8Array(64);
for (let p = 0; p < 8; p++) for (let q = 0; q < 8; q++) PQ[8 * p + q] = (OFF[q][0] - OFF[p][0] + 1) + 3 * (OFF[q][1] - OFF[p][1] + 1) + 9 * (OFF[q][2] - OFF[p][2] + 1);

// ---------------------------------------------------------------- model
export function setup(spec) {
  const { nx, ny, nz, h, mask } = spec;
  const nnx = nx + 1, nny = ny + 1, nnz = nz + 1, nn = nnx * nny * nnz;
  const act = [];
  for (let e = 0; e < nx * ny * nz; e++) if (mask[e]) act.push(e);
  const nact = act.length;
  if (!nact) throw new Error("the design space is empty");
  // compact node numbering: only nodes of the design space
  const nodeOf = new Int32Array(nn).fill(-1), nodes = [];
  for (const e of act) {
    const i = e % nx, j = Math.floor(e / nx) % ny, k = Math.floor(e / (nx * ny));
    for (let c = 0; c < 8; c++) { const g = (i + OFF[c][0]) + nnx * ((j + OFF[c][1]) + nny * (k + OFF[c][2])); if (nodeOf[g] < 0) nodeOf[g] = -2; }
  }
  for (let g = 0; g < nn; g++) if (nodeOf[g] === -2) { nodeOf[g] = nodes.length; nodes.push(g); }
  const nN = nodes.length, ndof = 3 * nN;
  const enode = new Int32Array(8 * nact), edof = new Int32Array(24 * nact);
  for (let a = 0; a < nact; a++) {
    const e = act[a], i = e % nx, j = Math.floor(e / nx) % ny, k = Math.floor(e / (nx * ny));
    for (let c = 0; c < 8; c++) {
      const n = nodeOf[(i + OFF[c][0]) + nnx * ((j + OFF[c][1]) + nny * (k + OFF[c][2]))];
      enode[8 * a + c] = n; for (let d = 0; d < 3; d++) edof[24 * a + 3 * c + d] = 3 * n + d;
    }
  }
  const coords = new Int32Array(3 * nN);
  nodes.forEach((g, n) => { coords[3 * n] = g % nnx; coords[3 * n + 1] = Math.floor(g / nnx) % nny; coords[3 * n + 2] = Math.floor(g / (nnx * nny)); });
  const fixedG = spec.fixed || new Uint8Array(3 * nn), fixed = new Uint8Array(ndof);
  for (let n = 0; n < nN; n++) for (let d = 0; d < 3; d++) fixed[3 * n + d] = fixedG[3 * nodes[n] + d];
  const loads = (spec.loads || []).map((fg) => { const f = new Float64Array(ndof); for (let n = 0; n < nN; n++) for (let d = 0; d < 3; d++) f[3 * n + d] = fixed[3 * n + d] ? 0 : fg[3 * nodes[n] + d]; return f; });

  /* design variables: one per element, or one per column along the extrusion axis. A symmetry plane (spec.sym[d]: the
     grid's mid-plane across axis d) makes an element and its mirror image share a variable: each position is folded
     onto the half nearer the origin, for the variables and for the filter's neighbours alike. */
  const ext = spec.extrude === 0 || spec.extrude === 1 || spec.extrude === 2 ? spec.extrude : null;
  const ijk = (e) => [e % nx, Math.floor(e / nx) % ny, Math.floor(e / (nx * ny))];
  const dims = [nx, ny, nz], vdims = ext === null ? dims : dims.map((n, d) => (d === ext ? 1 : n));
  const sym = [0, 1, 2].map((d) => !!spec.sym?.[d] && d !== ext && dims[d] > 1);
  const fold = (c) => { for (let d = 0; d < 3; d++) if (sym[d]) c[d] = Math.min(c[d], dims[d] - 1 - c[d]); return c; };
  const vslot = new Int32Array(vdims[0] * vdims[1] * vdims[2]).fill(-1), vof = new Int32Array(nact), vpos = [];
  for (let a = 0; a < nact; a++) {
    const c = fold(ijk(act[a])); if (ext !== null) c[ext] = 0;
    const s = c[0] + vdims[0] * (c[1] + vdims[1] * c[2]);
    if (vslot[s] < 0) { vslot[s] = vpos.length / 3; vpos.push(c[0], c[1], c[2]); }
    vof[a] = vslot[s];
  }
  const nvar = vpos.length / 3;
  // density filter over the variables (CSR): weight rmin - distance
  const rmin = spec.rmin || 1.5, R = Math.ceil(rmin), offs = [];
  for (let dk = -R; dk <= R; dk++) for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const o = [di, dj, dk]; if (ext !== null && o[ext]) continue;
    const d = Math.hypot(di, dj, dk); if (d < rmin) offs.push([di, dj, dk, rmin - d]);
  }
  const fptr = new Int32Array(nvar + 1), fidx = [], fw = [];
  for (let v = 0; v < nvar; v++) {
    const i = vpos[3 * v], j = vpos[3 * v + 1], k = vpos[3 * v + 2];
    for (const [di, dj, dk, w] of offs) {
      const q = fold([i + di, j + dj, k + dk]), [ii, jj, kk] = q;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= vdims[0] || jj >= vdims[1] || kk >= vdims[2]) continue;
      const b = vslot[ii + vdims[0] * (jj + vdims[1] * kk)]; if (b < 0) continue;
      fidx.push(b); fw.push(w);
    }
    fptr[v + 1] = fidx.length;
  }
  const Hs = new Float64Array(nvar);
  for (let v = 0; v < nvar; v++) for (let q = fptr[v]; q < fptr[v + 1]; q++) Hs[v] += fw[q];
  const passive = new Int8Array(nact);
  if (spec.passive) for (let a = 0; a < nact; a++) passive[a] = spec.passive[act[a]];
  // a variable whose every element is passive is not designed
  const vfree = new Uint8Array(nvar); for (let a = 0; a < nact; a++) if (!passive[a]) vfree[vof[a]] = 1;
  const nfree = passive.reduce((n, p) => n + (p === 0 ? 1 : 0), 0), nsolid = passive.reduce((n, p) => n + (p === 1 ? 1 : 0), 0);
  const vf = Math.min(0.95, Math.max(0.02, (spec.volfrac * nact - nsolid) / Math.max(1, nfree)));
  const x = new Float64Array(nvar).fill(vf), xT = new Float64Array(nvar), xPhys = new Float64Array(nact);
  /* A pull (demold) direction for a cast or moulded part (spec.pull = {axis, dir: 1, -1 or 0 for both ways}), along a
     grid axis other than the extrusion's: the variables in lines along the axis ("chains", in order), and on each line
     a position is solid when anything beyond it toward the die's side is (one-sided: the tool leaves in +dir, so material
     must be backed all the way to the far face) or, both ways, when there is material on both sides of it (no hollow
     inside a line). Smoothly: the "or" of the filtered densities, 1 - prod(1 - x). */
  let cast = null;
  const pa = spec.pull && [0, 1, 2].includes(spec.pull.axis) && spec.pull.axis !== ext && !sym[spec.pull.axis] ? spec.pull.axis : -1;
  if (pa >= 0) {
    const lines = new Map();
    for (let v = 0; v < nvar; v++) { const c = [vpos[3 * v], vpos[3 * v + 1], vpos[3 * v + 2]], at = c[pa]; c[pa] = 0; const key = c.join(","); if (!lines.has(key)) lines.set(key, []); lines.get(key).push([at, v]); }
    const chains = [...lines.values()].filter((l) => l.length > 1).map((l) => Int32Array.from(l.sort((a, b) => a[0] - b[0]).map((p) => p[1])));
    // a variable with a solid boss in it counts as material on its line (the boss must be backed too)
    const solidV = new Uint8Array(nvar); for (let a = 0; a < nact; a++) if (passive[a] === 1) solidV[vof[a]] = 1;
    cast = { chains, dir: +spec.pull.dir || 0, xC: new Float64Array(nvar), solidV };
  }
  const m = {
    nx, ny, nz, h, nact, act, nodes, nN, ndof, coords, enode, edof, fixed, KE: hexKE(spec.nu, !!spec.compatible), compatible: !!spec.compatible, nvar, vof, fptr, fidx: Int32Array.from(fidx), fw: Float64Array.from(fw), Hs, passive, vfree,
    cast, sym,
    E0: spec.E, Emin: spec.E * 1e-6, nu: spec.nu, penal: spec.penal || 3, move: spec.move || 0.2, volfrac: spec.volfrac, x, xT, xPhys, extrude: ext,
    beta: spec.project === false ? 0 : 1, betaMax: spec.project === false ? 0 : (spec.betaMax || 16), eta: 0.5, stage: 0, tol: spec.tol || 0.01,
    loads, U: loads.map(() => new Float64Array(ndof)), it: 0, cgIters: 0, cgLast: 0, mg: null,
  };
  physical(m, x, xT, xPhys);
  return m;
}

// ---------------------------------------------------------------- filter and projection
function filterV(m, x, out) {
  const { nvar, fptr, fidx, fw, Hs } = m;
  for (let v = 0; v < nvar; v++) { let s = 0; for (let q = fptr[v]; q < fptr[v + 1]; q++) s += fw[q] * x[fidx[q]]; out[v] = s / Hs[v]; }
}
/* d/dx = H^T (g / Hs). */
function filterT(m, g, out) {
  const { nvar, fptr, fidx, fw, Hs } = m;
  out.fill(0);
  for (let v = 0; v < nvar; v++) { const w = g[v] / Hs[v]; for (let q = fptr[v]; q < fptr[v + 1]; q++) out[fidx[q]] += fw[q] * w; }
}
const proj = (m, t) => { if (!m.beta) return t; const b = m.beta, e = m.eta; return (Math.tanh(b * e) + Math.tanh(b * (t - e))) / (Math.tanh(b * e) + Math.tanh(b * (1 - e))); };
const dproj = (m, t) => { if (!m.beta) return 1; const b = m.beta, e = m.eta, th = Math.tanh(b * (t - e)); return b * (1 - th * th) / (Math.tanh(b * e) + Math.tanh(b * (1 - e))); };
/* The pull direction's map (see setup): on each chain, "or" toward the die side (dir 1: from the far end in +axis;
   -1: from the start; 0: both, the product of the two). */
function castV(m, xT, out) {
  out.set(xT);
  for (const ch of m.cast.chains) {
    const n = ch.length, up = new Float64Array(n), dn = new Float64Array(n);
    const sv = m.cast.solidV, xv = (i) => (sv[ch[i]] ? 1 : xT[ch[i]]);
    let p = 1; for (let i = n - 1; i >= 0; i--) { p *= 1 - xv(i); up[i] = 1 - p; }
    p = 1; for (let i = 0; i < n; i++) { p *= 1 - xv(i); dn[i] = 1 - p; }
    for (let i = 0; i < n; i++) out[ch[i]] = m.cast.dir > 0 ? up[i] : m.cast.dir < 0 ? dn[i] : up[i] * dn[i];
  }
}
/* Its transpose: g (d/dxC) -> d/dxT. d up_i / d x_j = prod_{k >= i, k != j} (1 - x_k) for j >= i, which is
   (1 - up_i) / (1 - x_j); computed with the 1 - x_j kept away from 0. */
function castT(m, xT, g, out) {
  out.set(g);
  for (const ch of m.cast.chains) {
    const n = ch.length, sv = m.cast.solidV, s = (i) => (sv[ch[i]] ? 0 : Math.max(1e-9, 1 - xT[ch[i]]));
    const up = new Float64Array(n), dn = new Float64Array(n);
    let p = 1; for (let i = n - 1; i >= 0; i--) { p *= s(i); up[i] = p; }      // prod_{k >= i} (1 - x_k)
    p = 1; for (let i = 0; i < n; i++) { p *= s(i); dn[i] = p; }               // prod_{k <= i} (1 - x_k)
    for (let j = 0; j < n; j++) out[ch[j]] = 0;
    for (let i = 0; i < n; i++) {
      const gi = g[ch[i]], U = 1 - up[i], D = 1 - dn[i];
      if (!gi) continue;
      // one-sided up: j >= i; down: j <= i; both: U * D, the product rule
      // (a boss on the line makes the products 0: nothing beyond it matters)
      if (m.cast.dir >= 0) for (let j = i; j < n; j++) if (!sv[ch[j]]) out[ch[j]] += gi * (m.cast.dir ? 1 : D) * up[i] / s(j);
      if (m.cast.dir <= 0) for (let j = 0; j <= i; j++) if (!sv[ch[j]]) out[ch[j]] += gi * (m.cast.dir ? 1 : U) * dn[i] / s(j);
    }
  }
}
/* x (variables) -> xT (filtered) -> [xC, the pull direction's map] -> xPhys (projected, per element; passive elements
   forced). m.xC: the values projected, xT itself without a pull direction. */
function physical(m, x, xT, xPhys) {
  filterV(m, x, xT);
  const { nact, vof, passive } = m;
  let xc = xT; if (m.cast) { castV(m, xT, m.cast.xC); xc = m.cast.xC; }
  for (let a = 0; a < nact; a++) xPhys[a] = passive[a] === 1 ? 1 : passive[a] === -1 ? 0 : proj(m, xc[vof[a]]);
}

// ---------------------------------------------------------------- stiffness, multigrid
/* A level: nN nodes with integer grid coordinates, the 27-neighbour table and 3 x 3 blocks (nN x 27 x 9). */
function neighbours(nN, coords) {
  let mx = [0, 0, 0]; for (let n = 0; n < nN; n++) for (let d = 0; d < 3; d++) mx[d] = Math.max(mx[d], coords[3 * n + d]);
  const sx = mx[0] + 1, sy = mx[1] + 1, sz = mx[2] + 1, at = new Int32Array(sx * sy * sz).fill(-1);
  for (let n = 0; n < nN; n++) at[coords[3 * n] + sx * (coords[3 * n + 1] + sy * coords[3 * n + 2])] = n;
  const nb = new Int32Array(27 * nN).fill(-1);
  for (let n = 0; n < nN; n++) {
    const i = coords[3 * n], j = coords[3 * n + 1], k = coords[3 * n + 2];
    for (let o = 0; o < 27; o++) {
      const ii = i + (o % 3) - 1, jj = j + (Math.floor(o / 3) % 3) - 1, kk = k + Math.floor(o / 9) - 1;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= sx || jj >= sy || kk >= sz) continue;
      nb[27 * n + o] = at[ii + sx * (jj + sy * kk)];
    }
  }
  return { nb, size: [sx, sy, sz] };
}
function matvecL(L, x, y) {
  const { nN, nb, A } = L;
  for (let n = 0; n < nN; n++) {
    let y0 = 0, y1 = 0, y2 = 0; const o0 = 27 * n;
    for (let o = 0; o < 27; o++) {
      const j = nb[o0 + o]; if (j < 0) continue;
      const b = 9 * (o0 + o), x0 = x[3 * j], x1 = x[3 * j + 1], x2 = x[3 * j + 2];
      y0 += A[b] * x0 + A[b + 1] * x1 + A[b + 2] * x2;
      y1 += A[b + 3] * x0 + A[b + 4] * x1 + A[b + 5] * x2;
      y2 += A[b + 6] * x0 + A[b + 7] * x1 + A[b + 8] * x2;
    }
    y[3 * n] = y0; y[3 * n + 1] = y1; y[3 * n + 2] = y2;
  }
}
/* The finest level: K of the current design. Void elements (density under 1e-3) leave the solve, and so do the nodes
   only they touch: those are held at zero, like the fixed dofs (identity rows / columns). Late in the run most of the
   design space is void, and without them the matrix is about as easy for the multigrid as a solid part. */
function assembleFine(m) {
  if (!m.mg) buildHierarchy(m);
  const L = m.mg[0], { A, free } = L, { nact, enode, KE, xPhys, E0, Emin, penal, h, fixed, nN, passive } = m;
  const on = m.on || (m.on = new Uint8Array(nN));
  on.fill(0);
  for (let a = 0; a < nact; a++) if (xPhys[a] > 1e-3 || passive[a] === 1) for (let p = 0; p < 8; p++) on[enode[8 * a + p]] = 1;
  for (let n = 0; n < nN; n++) for (let r = 0; r < 3; r++) free[3 * n + r] = on[n] && !fixed[3 * n + r] ? 1 : 0;
  A.fill(0);
  for (let a = 0; a < nact; a++) {
    if (!(xPhys[a] > 1e-3 || passive[a] === 1)) continue;
    const s = h * (Emin + Math.pow(xPhys[a], penal) * (E0 - Emin)), en = 8 * a;
    for (let p = 0; p < 8; p++) {
      const base = 27 * enode[en + p];
      for (let q = 0; q < 8; q++) {
        const b = 9 * (base + PQ[8 * p + q]), kr = 24 * 3 * p + 3 * q;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[b + 3 * r + c] += s * KE[kr + 24 * r + c];
      }
    }
  }
  for (let n = 0; n < nN; n++) for (let o = 0; o < 27; o++) {
    const j = L.nb[27 * n + o]; if (j < 0) continue;
    const b = 9 * (27 * n + o);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (!free[3 * n + r] || !free[3 * j + c]) A[b + 3 * r + c] = o === 13 && r === c && !free[3 * n + r] ? 1 : 0;
  }
}
/* The multigrid levels: node tables and transfers. gpu: the matrices live on the GPU (gpu.js), so none are allocated
   here, and the coarsest level is kept small enough to invert densely. */
export function buildHierarchy(m, gpu = false) {
  const levels = [];
  let coords = m.coords, nN = m.nN, free = new Float64Array(m.ndof);
  for (let d = 0; d < m.ndof; d++) free[d] = m.fixed[d] ? 0 : 1;
  for (;;) {
    const { nb, size } = neighbours(nN, coords);
    const L = { nN, ndof: 3 * nN, coords, nb, size, A: gpu ? null : new Float64Array(243 * nN), free, invD: gpu ? null : new Float64Array(3 * nN),
      r: gpu ? null : new Float64Array(3 * nN), x: gpu ? null : new Float64Array(3 * nN), t: gpu ? null : new Float64Array(3 * nN) };
    levels.push(L);
    // semi-coarsening: a direction one element across (a thin plate's thickness) is kept, the others halved
    const cf = size.map((sz) => sz > 2);
    if (nN <= (gpu ? 160 : 400) || !cf.some(Boolean) || levels.length >= (gpu ? 10 : 8)) break;
    L.cf = cf;
    // coarse nodes: the even grid nodes that some fine node interpolates from (trilinear)
    const cmap = new Map(), ccoords = [], par = new Int32Array(8 * nN).fill(-1), pw = new Float64Array(8 * nN);
    for (let n = 0; n < nN; n++) {
      const c = [coords[3 * n], coords[3 * n + 1], coords[3 * n + 2]];
      const opts = c.map((v, d) => (!cf[d] ? [[v, 1]] : v % 2 ? [[(v - 1) / 2, 0.5], [(v + 1) / 2, 0.5]] : [[v / 2, 1]]));
      let q = 0;
      for (const [a, wa] of opts[0]) for (const [b, wb] of opts[1]) for (const [cc, wc] of opts[2]) {
        const key = a + 65536 * (b + 65536 * cc);
        let id = cmap.get(key); if (id === undefined) { id = ccoords.length / 3; cmap.set(key, id); ccoords.push(a, b, cc); }
        par[8 * n + q] = id; pw[8 * n + q] = wa * wb * wc; q++;
      }
    }
    L.par = par; L.pw = pw;
    nN = ccoords.length / 3; coords = Int32Array.from(ccoords); free = new Float64Array(3 * nN).fill(1);
  }
  // coarsest level: banded Cholesky of its matrix (factored after every assembly)
  const C = levels[levels.length - 1];
  let bw = 0;
  for (let n = 0; n < C.nN; n++) for (let o = 0; o < 27; o++) { const j = C.nb[27 * n + o]; if (j >= 0) bw = Math.max(bw, Math.abs(j - n)); }
  C.bw = 3 * bw + 2; if (!gpu) C.band = new Float64Array(C.ndof * (C.bw + 1));
  m.mg = levels;
}
/* Coarse operators P^T A P down the hierarchy, then the coarsest factorisation. */
function galerkin(m) {
  const lv = m.mg;
  for (let l = 0; l + 1 < lv.length; l++) {
    const F = lv[l], Cn = lv[l + 1], { par, pw, nb, A, free, coords } = F, AC = Cn.A, cc = Cn.coords;
    AC.fill(0);
    const AP = new Float64Array(27 * 9), slotId = new Int32Array(27);
    for (let i = 0; i < F.nN; i++) {
      AP.fill(0); slotId.fill(-1);
      const base = (d) => (F.cf[d] ? Math.floor((coords[3 * i + d] - 1) / 2) : coords[3 * i + d] - 1);
      const bx = base(0), by = base(1), bz = base(2);
      for (let o = 0; o < 27; o++) {
        const j = nb[27 * i + o]; if (j < 0) continue;
        const b = 9 * (27 * i + o), fj0 = free[3 * j], fj1 = free[3 * j + 1], fj2 = free[3 * j + 2];
        if (A[b] === 0 && A[b + 4] === 0 && A[b + 8] === 0 && A[b + 1] === 0 && A[b + 2] === 0 && A[b + 3] === 0) continue;
        for (let q = 0; q < 8; q++) {
          const c2 = par[8 * j + q]; if (c2 < 0) break;
          const w = pw[8 * j + q], s = (cc[3 * c2] - bx) + 3 * ((cc[3 * c2 + 1] - by) + 3 * (cc[3 * c2 + 2] - bz));
          slotId[s] = c2;
          const t = 9 * s, w0 = w * fj0, w1 = w * fj1, w2 = w * fj2;
          AP[t] += A[b] * w0; AP[t + 1] += A[b + 1] * w1; AP[t + 2] += A[b + 2] * w2;
          AP[t + 3] += A[b + 3] * w0; AP[t + 4] += A[b + 4] * w1; AP[t + 5] += A[b + 5] * w2;
          AP[t + 6] += A[b + 6] * w0; AP[t + 7] += A[b + 7] * w1; AP[t + 8] += A[b + 8] * w2;
        }
      }
      const fi0 = free[3 * i], fi1 = free[3 * i + 1], fi2 = free[3 * i + 2];
      for (let q = 0; q < 8; q++) {
        const c1 = par[8 * i + q]; if (c1 < 0) break;
        const w = pw[8 * i + q], x1 = cc[3 * c1], y1 = cc[3 * c1 + 1], z1 = cc[3 * c1 + 2], r0 = w * fi0, r1 = w * fi1, r2 = w * fi2;
        for (let s = 0; s < 27; s++) {
          const c2 = slotId[s]; if (c2 < 0) continue;
          const o = (cc[3 * c2] - x1 + 1) + 3 * ((cc[3 * c2 + 1] - y1 + 1) + 3 * (cc[3 * c2 + 2] - z1 + 1));
          const b = 9 * (27 * c1 + o), t = 9 * s;
          AC[b] += r0 * AP[t]; AC[b + 1] += r0 * AP[t + 1]; AC[b + 2] += r0 * AP[t + 2];
          AC[b + 3] += r1 * AP[t + 3]; AC[b + 4] += r1 * AP[t + 4]; AC[b + 5] += r1 * AP[t + 5];
          AC[b + 6] += r2 * AP[t + 6]; AC[b + 7] += r2 * AP[t + 7]; AC[b + 8] += r2 * AP[t + 8];
        }
      }
    }
    // a coarse dof every fine dof of which is held: identity
    for (let n = 0; n < Cn.nN; n++) for (let r = 0; r < 3; r++) { const b = 9 * (27 * n + 13) + 4 * r; if (!(AC[b] > 0)) AC[b] = 1; }
  }
  for (const L of lv) {
    for (let n = 0; n < L.nN; n++) for (let r = 0; r < 3; r++) { const d = L.A[9 * (27 * n + 13) + 4 * r]; L.invD[3 * n + r] = d > 0 ? 1 / d : 1; }
    L.rho = spectral(L); L.omega = OMEGA / L.rho;
  }
  factorCoarse(lv[lv.length - 1]);
}
/* Largest eigenvalue of D^-1 A (power iteration, a little over-estimated): the Jacobi smoother's damping is set from
   it, as a fixed damping diverges on the stiff edge nodes of a voxelised CAD body. */
function spectral(L, its = 12) {
  const n = L.ndof, v = new Float64Array(n), w = L.t;
  let s = 12345; for (let d = 0; d < n; d++) { s = (s * 16807) % 2147483647; v[d] = s / 2147483647 - 0.5; }
  let lam = 1;
  for (let k = 0; k < its; k++) {
    let nv = 0; for (let d = 0; d < n; d++) nv += v[d] * v[d]; nv = Math.sqrt(nv) || 1;
    for (let d = 0; d < n; d++) v[d] /= nv;
    matvecL(L, v, w);
    let num = 0; for (let d = 0; d < n; d++) { w[d] *= L.invD[d]; num += w[d] * v[d]; }
    lam = num; v.set(w);
  }
  return 1.1 * Math.max(lam, 1);
}
/* Banded Cholesky (lower band, column j holds rows j..j+bw) of the coarsest matrix. */
function factorCoarse(C) {
  const n = C.ndof, bw = C.bw, B = C.band, W = bw + 1;
  B.fill(0);
  let dmax = 0;
  for (let i = 0; i < C.nN; i++) for (let o = 0; o < 27; o++) {
    const j = C.nb[27 * i + o]; if (j < 0) continue;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const R = 3 * i + r, Cc = 3 * j + c; if (R < Cc) continue;
      const v = C.A[9 * (27 * i + o) + 3 * r + c]; B[Cc * W + (R - Cc)] = v; if (R === Cc) dmax = Math.max(dmax, v);
    }
  }
  const eps = 1e-12 * dmax;
  for (let j = 0; j < n; j++) {
    let d = B[j * W] ; if (!(d > eps)) d = Math.max(eps, 1e-300);
    d = Math.sqrt(d); B[j * W] = d;
    const imax = Math.min(n - 1, j + bw);
    for (let i = j + 1; i <= imax; i++) B[j * W + (i - j)] /= d;
    for (let k = j + 1; k <= imax; k++) {
      const lkj = B[j * W + (k - j)]; if (lkj === 0) continue;
      for (let i = k; i <= imax; i++) B[k * W + (i - k)] -= B[j * W + (i - j)] * lkj;
    }
  }
}
function solveCoarse(C, b, x) {
  const n = C.ndof, bw = C.bw, B = C.band, W = bw + 1;
  for (let i = 0; i < n; i++) x[i] = b[i];
  for (let j = 0; j < n; j++) { x[j] /= B[j * W]; const v = x[j], imax = Math.min(n - 1, j + bw); for (let i = j + 1; i <= imax; i++) x[i] -= B[j * W + (i - j)] * v; }
  for (let j = n - 1; j >= 0; j--) { let s = x[j]; const imax = Math.min(n - 1, j + bw); for (let i = j + 1; i <= imax; i++) s -= B[j * W + (i - j)] * x[i]; x[j] = s / B[j * W]; }
}
/* Multigrid settings, tuned on voxelised CAD rockers (thin clevis plates): a Chebyshev smoother of degree 3 over
   [rho / 30, rho] of D^-1 A, and a W-cycle (two coarse corrections per level). Damped Jacobi needs 3-10x more CG
   iterations there; a fixed Jacobi damping diverges on the stiff edge nodes. */
let NU = 2, OMEGA = 4 / 3, SMOOTH = "cheb", CHEB = 3, CHEB_LO = 30, GAMMA = 2;
export const mgSettings = () => ({ CHEB, CHEB_LO, GAMMA });
export function _tune(o) { if (o.nu) NU = o.nu; if (o.smooth) SMOOTH = o.smooth; if (o.deg) CHEB = o.deg; if (o.lo) CHEB_LO = o.lo; if (o.gamma) GAMMA = o.gamma; }   // benchmarks
/* Smoother on level L: x += S (b - A x). Chebyshev polynomial in D^-1 A over [rho / CHEB_LO, rho] (or damped Jacobi). */
function smooth(L, b, x, zero) {
  const { invD, t, ndof } = L;
  if (SMOOTH === "jacobi") {
    for (let s = 0; s < NU; s++) { if (!(zero && s === 0)) matvecL(L, x, t); for (let d = 0; d < ndof; d++) x[d] += L.omega * invD[d] * (b[d] - (zero && s === 0 ? 0 : t[d])); }
    return;
  }
  const hi = L.rho, lo = hi / CHEB_LO, th = 0.5 * (hi + lo), de = 0.5 * (hi - lo), sg = th / de;
  const dlt = L.dlt || (L.dlt = new Float64Array(ndof));
  let rho = 1 / sg;
  if (!zero) matvecL(L, x, t);
  for (let d = 0; d < ndof; d++) { dlt[d] = invD[d] * (b[d] - (zero ? 0 : t[d])) / th; x[d] = (zero ? 0 : x[d]) + dlt[d]; }
  for (let k = 1; k < CHEB; k++) {
    matvecL(L, x, t);
    const rn = 1 / (2 * sg - rho);
    for (let d = 0; d < ndof; d++) { dlt[d] = rn * rho * dlt[d] + 2 * rn / de * invD[d] * (b[d] - t[d]); x[d] += dlt[d]; }
    rho = rn;
  }
}
/* One V-cycle: x ~ A^-1 b on level l (x overwritten). Symmetric (the same smoother before and after). */
function vcycle(m, l, b, x) {
  const lv = m.mg, L = lv[l];
  if (l === lv.length - 1) { solveCoarse(L, b, x); return; }
  const { t } = L;
  smooth(L, b, x, true);
  matvecL(L, x, t);
  const C = lv[l + 1], rc = C.r, xc = C.x, { par, pw, free } = L;
  rc.fill(0);
  for (let i = 0; i < L.nN; i++) {
    const r0 = (b[3 * i] - t[3 * i]) * free[3 * i], r1 = (b[3 * i + 1] - t[3 * i + 1]) * free[3 * i + 1], r2 = (b[3 * i + 2] - t[3 * i + 2]) * free[3 * i + 2];
    for (let q = 0; q < 8; q++) { const c = par[8 * i + q]; if (c < 0) break; const w = pw[8 * i + q]; rc[3 * c] += w * r0; rc[3 * c + 1] += w * r1; rc[3 * c + 2] += w * r2; }
  }
  vcycle(m, l + 1, rc, xc);
  if (GAMMA > 1 && l + 2 < lv.length) {          // W-cycle: a second coarse correction
    const tc = C.t, ec = C.e || (C.e = new Float64Array(C.ndof)), bc = C.b || (C.b = new Float64Array(C.ndof));
    bc.set(rc); matvecL(C, xc, tc); for (let d = 0; d < C.ndof; d++) rc[d] = bc[d] - tc[d];
    const keep = Float64Array.from(xc); vcycle(m, l + 1, rc, ec); for (let d = 0; d < C.ndof; d++) xc[d] = keep[d] + ec[d];
    rc.set(bc);
  }
  for (let i = 0; i < L.nN; i++) {
    let a0 = 0, a1 = 0, a2 = 0;
    for (let q = 0; q < 8; q++) { const c = par[8 * i + q]; if (c < 0) break; const w = pw[8 * i + q]; a0 += w * xc[3 * c]; a1 += w * xc[3 * c + 1]; a2 += w * xc[3 * c + 2]; }
    x[3 * i] += a0 * free[3 * i]; x[3 * i + 1] += a1 * free[3 * i + 1]; x[3 * i + 2] += a2 * free[3 * i + 2];
  }
  smooth(L, b, x, false);
}
/* Multigrid-preconditioned CG on the finest level, warm started from u. */
function solve(m, f, u, tol = 1e-5, maxit = 400) {
  const L = m.mg[0], n = m.ndof;
  if (!m.work) m.work = { r: new Float64Array(n), z: new Float64Array(n), p: new Float64Array(n), q: new Float64Array(n) };
  const { r, z, p, q } = m.work, free = L.free;
  for (let d = 0; d < n; d++) if (!free[d]) u[d] = 0;
  matvecL(L, u, q);
  let bn = 0, rn = 0;
  for (let d = 0; d < n; d++) { const fd = free[d] ? f[d] : 0; r[d] = fd - q[d]; bn += fd * fd; rn += r[d] * r[d]; }
  bn = Math.sqrt(bn) || 1;
  if (Math.sqrt(rn) <= tol * bn) { m.cgLast = 0; return 0; }
  vcycle(m, 0, r, z); p.set(z);
  let rz = 0; for (let d = 0; d < n; d++) rz += r[d] * z[d];
  let it = 0;
  for (; it < maxit; it++) {
    matvecL(L, p, q);
    let pq = 0; for (let d = 0; d < n; d++) pq += p[d] * q[d];
    if (!(pq > 0)) break;
    const al = rz / pq;
    rn = 0;
    for (let d = 0; d < n; d++) { u[d] += al * p[d]; r[d] -= al * q[d]; rn += r[d] * r[d]; }
    if (Math.sqrt(rn) <= tol * bn) { it++; break; }
    vcycle(m, 0, r, z);
    let rz2 = 0; for (let d = 0; d < n; d++) rz2 += r[d] * z[d];
    const be = rz2 / rz; rz = rz2;
    for (let d = 0; d < n; d++) p[d] = z[d] + be * p[d];
  }
  m.cgIters += it; m.cgLast = it;
  return it;
}
function assemble(m) { assembleFine(m); galerkin(m); }
/* u_e^T KE u_e for every active element (unit-E, size-h stiffness) for displacement u. */
function strainEnergy(m, u, out) {
  const { nact, edof, KE, h } = m, ue = new Float64Array(24);
  for (let a = 0; a < nact; a++) {
    const o = 24 * a; for (let q = 0; q < 24; q++) ue[q] = u[edof[o + q]];
    let s = 0;
    for (let r = 0; r < 24; r++) { let acc = 0; const kr = 24 * r; for (let q = 0; q < 24; q++) acc += KE[kr + q] * ue[q]; s += ue[r] * acc; }
    out[a] = h * s;
  }
}

// ---------------------------------------------------------------- one design iteration
/* Tolerance of the solves: looser while the design moves a lot, tight near the end. */
export const cgTol = (m) => (m.it < 5 ? 1e-3 : m.beta && m.beta < m.betaMax ? 3e-4 : 1e-4);
/* The finite-element half of an iteration, for some of the load cases (a worker of the pool runs its own share):
   per case the compliance and every element's unit-E strain energy. Call after m.xPhys is set. */
export function solveCases(m, ks, tol = cgTol(m)) {
  assemble(m);
  return ks.map((k) => { solve(m, m.loads[k], m.U[k], tol); const ce = new Float64Array(m.nact); strainEnergy(m, m.U[k], ce); return { k, ce, cg: m.cgIters, d: m.pnorm ? maxDisp(m, m.U[k], m.xPhys) : 0 }; });
}
/* The design half: summed compliance and its sensitivity from the cases' strain energies, the OC update, and the
   projection's continuation. */
export function design(m, ces, disp = null) {
  const { nact, nvar, x, xT, xPhys, passive, vof, vfree, E0, Emin, penal, move } = m;
  const dce = new Float64Array(nact), cases = [];
  let c = 0;
  for (const ce of ces) {
    let ck = 0;
    for (let a = 0; a < nact; a++) ck += (Emin + Math.pow(xPhys[a], penal) * (E0 - Emin)) * ce[a];
    cases.push(ck); c += ck;
  }
  /* The cases' weights. Summed compliance: 1 each. Minimum maximum displacement (m.pnorm, disp the largest nodal
     displacement D_k of the part in each case): the largest D_k through a p-norm, each D_k's sensitivity taken as its
     case's compliance sensitivity scaled by D_k / c_k (the displacement field keeps its shape as the part stiffens), so
     case k is weighted by (D_k / D_max)^(p-1) D_k / c_k: the worst cases take the material. */
  const wk = ces.map(() => 1);
  if (m.pnorm && disp && disp.every((d) => d > 0)) {
    const dm = Math.max(...disp);
    disp.forEach((dk, k) => { wk[k] = Math.pow(dk / dm, m.pnorm - 1) * dk / Math.max(1e-30, cases[k]); });
    const s = Math.max(...wk); for (let k = 0; k < wk.length; k++) wk[k] /= s;
  }
  ces.forEach((ce, k) => { const w = wk[k]; for (let a = 0; a < nact; a++) if (!passive[a]) dce[a] += -w * penal * Math.pow(xPhys[a], penal - 1) * (E0 - Emin) * ce[a]; });
  // element sensitivities -> per variable (through the projection) -> through the filter
  const gc = new Float64Array(nvar), gv = new Float64Array(nvar), dc = new Float64Array(nvar), dv = new Float64Array(nvar);
  const xc = m.cast ? m.cast.xC : xT;
  for (let a = 0; a < nact; a++) { if (passive[a]) continue; const v = vof[a], dp = dproj(m, xc[v]); gc[v] += dce[a] * dp; gv[v] += dp; }
  if (m.cast) { const t = new Float64Array(nvar); castT(m, xT, gc, t); gc.set(t); castT(m, xT, gv, t); gv.set(t); }
  filterT(m, gc, dc); filterT(m, gv, dv);
  /* optimality criteria: bisection on the volume multiplier (volume of the projected design). Every variable has its
     own move limit: it shrinks when the variable turns back (an oscillation) and grows back while it keeps going. */
  if (!m.mv) { m.mv = new Float64Array(nvar).fill(move); m.dx = new Float64Array(nvar); m.ch = []; }
  const mv = m.mv, target = m.volfrac * nact;
  let l1 = 0, l2 = 1e9;
  const xnew = new Float64Array(nvar), xtn = new Float64Array(nvar), xp = new Float64Array(nact);
  for (let v = 0; v < nvar; v++) if (dc[v] > 0) dc[v] = 0;
  let vol = 0;
  while ((l2 - l1) / (l1 + l2) > 1e-6 && l2 > 1e-40) {   // (a volume the design cannot reach in one step: the multiplier runs to 0, stop before 0 / 0)
    const lm = 0.5 * (l1 + l2);
    for (let v = 0; v < nvar; v++) {
      if (!vfree[v]) { xnew[v] = x[v]; continue; }
      const be = Math.sqrt(Math.max(1e-30, -dc[v] / (lm * Math.max(1e-30, dv[v]))));
      xnew[v] = Math.max(0, Math.max(x[v] - mv[v], Math.min(1, Math.min(x[v] + mv[v], x[v] * be))));
    }
    physical(m, xnew, xtn, xp);
    vol = 0; for (let a = 0; a < nact; a++) vol += xp[a];
    if (vol > target) l1 = lm; else l2 = lm;
  }
  let change = 0;
  for (let v = 0; v < nvar; v++) {
    const d = xnew[v] - x[v];
    change = Math.max(change, Math.abs(d));
    if (d * m.dx[v] < 0) mv[v] = Math.max(0.01, 0.7 * mv[v]); else if (Math.abs(d) > 0.5 * mv[v]) mv[v] = Math.min(move, 1.15 * mv[v]);
    m.dx[v] = d; x[v] = xnew[v];
  }
  // the reported change is that of the physical (projected) densities: the variables can still swing where the
  // projection has saturated without changing the part
  let dphys = 0; for (let a = 0; a < nact; a++) dphys = Math.max(dphys, Math.abs(xp[a] - xPhys[a]));
  if (m.beta) change = dphys;
  xT.set(xtn); xPhys.set(xp);
  m.it++; m.stage++; m.ch.push(c);
  const flat = () => { const n = m.ch.length; return m.stage >= 6 && n >= 6 && Math.abs(m.ch[n - 6] - c) / Math.abs(c) < 2e-3; };
  // continuation: sharpen the projection once the design has settled at this beta (or after 25 iterations)
  let note = "";
  if (m.beta && m.beta < m.betaMax && m.stage >= 6 && (change < 2 * m.tol || flat() || m.stage >= 25)) {
    m.beta = Math.min(m.betaMax, 2 * m.beta); m.stage = 0; mv.fill(move);
    physical(m, x, xT, xPhys);
    note = `sharpening the design (projection beta ${m.beta})`;
  }
  let grey = 0; for (let a = 0; a < nact; a++) grey += 4 * xPhys[a] * (1 - xPhys[a]);
  return { it: m.it, compliance: c, cases, volume: vol / nact, change, beta: m.beta, grey: grey / nact, note };
}
/* Converged: the projection is at its final sharpness and the design stopped changing (or the compliance is flat). */
export function settled(m, history) {
  if (m.beta && m.beta < m.betaMax) return false;
  if (m.stage < 6) return false;
  const n = history.length, r = history[n - 1];
  if (r.change < m.tol) return true;
  if (n < 6) return false;
  const a = history[n - 6].compliance, b = r.compliance;
  return Math.abs(a - b) / Math.abs(b) < 1e-3;
}
/* Both halves in one thread (tests, Node). */
export function step(m) {
  const r = solveCases(m, m.loads.map((_, k) => k));
  return Object.assign(design(m, r.map((x) => x.ce), r.map((x) => x.d)), { cg: m.cgIters });
}

/* von Mises [Pa] of the design (solid material, E0) for each displacement field (default: the load cases' current ones):
   each element's stresses at its Gauss points, extrapolated to its corners, averaged at every node over the elements
   there (weighted by density, so void contributes nothing), and per element the highest of its eight corners. Within
   a few per cent of the exact peak on a beam 2 to 4 elements deep (check.mjs); the cubes' staircase at a curved edge
   reads a little high, on the safe side. */
export function stress(m, Us = m.U) {
  const D = Dmat(m.nu), ops = m.cornerOps || (m.cornerOps = cornerOps(m.nu, m.compatible)), { nact, nN, enode, edof, xPhys } = m;
  const ue = new Float64Array(24), eps = new Float64Array(6);
  const vm = (s) => Math.sqrt(0.5 * ((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) + 3 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]));
  return Us.map((u) => {
    // corner stresses of every element, averaged at each node over the elements there, weighted by their density
    const acc = new Float64Array(6 * nN), wt = new Float64Array(nN);
    for (let a = 0; a < nact; a++) {
      const w = Math.min(1, Math.max(0, xPhys[a])); if (w < 1e-3) continue;
      const o = 24 * a; for (let q = 0; q < 24; q++) ue[q] = u[edof[o + q]];
      for (let c = 0; c < 8; c++) {
        const E = ops[c]; for (let k = 0; k < 6; k++) { let s = 0; for (let q = 0; q < 24; q++) s += E[24 * k + q] * ue[q]; eps[k] = s / m.h; }
        const n = enode[8 * a + c]; wt[n] += w;
        for (let r = 0; r < 6; r++) { let s = 0; for (let k = 0; k < 6; k++) s += D[r][k] * eps[k]; acc[6 * n + r] += w * m.E0 * s; }
      }
    }
    const node = new Float64Array(nN), s6 = new Float64Array(6);
    for (let n = 0; n < nN; n++) if (wt[n] > 0) { for (let r = 0; r < 6; r++) s6[r] = acc[6 * n + r] / wt[n]; node[n] = vm(s6); }
    // an element's value: the highest of its corners
    const out = new Float32Array(nact);
    for (let a = 0; a < nact; a++) { let v = 0; for (let c = 0; c < 8; c++) v = Math.max(v, node[enode[8 * a + c]]); out[a] = v; }
    return out;
  });
}
/* A given design xs (per active element; usually the 0/1 design x > 0.5 that would be machined): its compliance per load
   case [J] and stresses, solved tightly. The model's own design and displacements are left as they were. */
export function evaluate(m, xs, ks = m.loads.map((_, k) => k)) {
  const keep = Float64Array.from(m.xPhys);
  m.xPhys.set(xs); assemble(m);
  const Us = ks.map((k) => { const u = Float64Array.from(m.U[k]); solve(m, m.loads[k], u, 1e-7, 1000); return u; });
  const compliance = ks.map((k, i) => { let c = 0; const f = m.loads[k], u = Us[i]; for (let d = 0; d < m.ndof; d++) c += f[d] * u[d]; return c; });
  const s = stress(m, Us), disp = Us.map((u) => maxDisp(m, u, xs));
  m.xPhys.set(keep); assemble(m);
  return { compliance, stress: s, disp };
}
/* The largest displacement magnitude [m] at a node of the part (elements with xs > 0.5; all of them while none is). */
export function maxDisp(m, u, xs) {
  let d = 0, any = false; for (let a = 0; a < m.nact && !any; a++) any = xs[a] > 0.5;
  for (let a = 0; a < m.nact; a++) if (!any || xs[a] > 0.5) for (let c = 0; c < 8; c++) { const n = 3 * m.enode[8 * a + c]; d = Math.max(d, u[n] * u[n] + u[n + 1] * u[n + 1] + u[n + 2] * u[n + 2]); }
  return Math.sqrt(d);
}

/* The lowest natural frequency [Hz] of a design xs (usually the 0/1 part) held at its fixtures: K phi = w^2 M phi.
   The stiffness as for the stresses; the mass lumped, each element's rho h^3 x shared by its 8 nodes (an empty element
   is not in the model at all, so it adds no false mode). Inverse iteration, each step one multigrid-CG solve warm
   started from the last, the Rayleigh quotient w^2 = u.Mv / u.Mu (with u = K^-1 M v) until it settles to 1e-4 (the frequency to 0.005 %).
   rho in kg/m^3. Returns {f1 (Hz), its, mode (unit displacement per dof of the mode, for a view)}. */
export function modes(m, xs, rho, maxit = 80) {
  const keep = Float64Array.from(m.xPhys);
  m.xPhys.set(xs); assemble(m);
  const n = m.ndof, M = new Float64Array(n), free = m.mg[0].free, h3 = m.h * m.h * m.h;
  for (let a = 0; a < m.nact; a++) { const x = xs[a] > 1e-3 || m.passive[a] === 1 ? Math.max(xs[a], m.passive[a] === 1 ? 1 : 0) : 0; if (!x) continue; const me = rho * h3 * x / 8; for (let c = 0; c < 8; c++) { const b = 3 * m.enode[8 * a + c]; M[b] += me; M[b + 1] += me; M[b + 2] += me; } }
  for (let d = 0; d < n; d++) if (!free[d]) M[d] = 0;
  // start: a smooth shape (the nodes' coordinates summed), so the first mode is in it whatever its direction
  let v = new Float64Array(n), u = new Float64Array(n), f = new Float64Array(n);
  for (let i = 0; i < m.nN; i++) { const s = 1 + m.coords[3 * i] + m.coords[3 * i + 1] + m.coords[3 * i + 2]; v[3 * i] = s; v[3 * i + 1] = 0.7 * s; v[3 * i + 2] = 0.4 * s; }
  let lam = 0, its = 0;
  for (; its < maxit; its++) {
    for (let d = 0; d < n; d++) f[d] = M[d] * v[d];
    solve(m, f, u, 1e-7, 1000);
    let uMv = 0, uMu = 0; for (let d = 0; d < n; d++) { uMv += u[d] * f[d]; uMu += M[d] * u[d] * u[d]; }
    if (!(uMu > 0)) break;
    const l = uMv / uMu, s = 1 / Math.sqrt(uMu);
    for (let d = 0; d < n; d++) v[d] = u[d] * s;
    for (let d = 0; d < n; d++) u[d] = v[d] / l;   // warm start of the next solve: K^-1 M v is near v / w^2
    const done = lam > 0 && Math.abs(l - lam) <= 1e-4 * l; lam = l;
    if (done) { its++; break; }
  }
  m.xPhys.set(keep); assemble(m);
  let vmax = 0; for (let d = 0; d < n; d++) vmax = Math.max(vmax, Math.abs(v[d]));
  return { f1: lam > 0 ? Math.sqrt(lam) / (2 * Math.PI) : 0, its, mode: Float32Array.from(v, (x) => x / (vmax || 1)) };
}

/* The 0/1 part (x > 0.5) with every boss joined to it. A member thinner than the filter can stay grey to the end and
   vanish at the threshold, leaving a held or loaded boss as an island (the part then is a mechanism, and its stress
   says nothing). Each boss cut off this way is joined to the part along the densest path through the design (Dijkstra,
   cost 1.02 - x per element), made a solid member a few elements wide; a plate's columns go solid together.
   Returns {xs, added (elements made solid)}. */
export function solid01(m, xPhys = m.xPhys) {
  const { nx, ny, nz, act, nact, passive, vof } = m, ne = nx * ny * nz, at = new Int32Array(ne).fill(-1);
  for (let a = 0; a < nact; a++) at[act[a]] = a;
  const xs = Float64Array.from(xPhys, (v) => (v > 0.5 ? 1 : 0));
  const nbr = (a, f) => { const e = act[a], i = e % nx, j = ((e - i) / nx) % ny, k = (e - i - nx * j) / (nx * ny);
    if (i > 0) f(at[e - 1]); if (i < nx - 1) f(at[e + 1]); if (j > 0) f(at[e - nx]); if (j < ny - 1) f(at[e + nx]); if (k > 0) f(at[e - nx * ny]); if (k < nz - 1) f(at[e + nx * ny]); };
  let added = 0;
  /* Solid elements that touch only along an edge or at a corner are a hinge in a mesh of bricks (two or one shared
     nodes): a thin diagonal member left that way by the threshold folds, and the part becomes a mechanism. Each such
     joint gets the densest of the elements between them, so they share a face (a plate's column as a whole). */
  const cell = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : at[i + nx * (j + ny * k)]);
  const solid = (c) => c >= 0 && xs[c] > 0;
  const fillOne = (cands) => { let best = -1; for (const c of cands) if (c >= 0 && passive[c] !== -1 && (best < 0 || xPhys[c] > xPhys[best])) best = c; if (best < 0) return false;
    const v = vof[best]; for (let q = 0; q < nact; q++) if (vof[q] === v && !xs[q] && passive[q] !== -1) { xs[q] = 1; added++; } return true; };
  for (let sweep = 0; sweep < 4; sweep++) {
    let changed = false;
    for (let a = 0; a < nact; a++) {
      if (!xs[a]) continue;
      const e = act[a], i = e % nx, j = ((e - i) / nx) % ny, k = (e - i - nx * j) / (nx * ny);
      for (const [di, dj, dk] of [[1, 1, 0], [1, -1, 0], [1, 0, 1], [1, 0, -1], [0, 1, 1], [0, 1, -1]]) {   // edge neighbours (each pair once)
        if (!solid(cell(i + di, j + dj, k + dk))) continue;
        const mids = di && dj ? [cell(i + di, j, k), cell(i, j + dj, k)] : di ? [cell(i + di, j, k), cell(i, j, k + dk)] : [cell(i, j + dj, k), cell(i, j, k + dk)];
        if (!mids.some(solid) && fillOne(mids)) changed = true;
      }
      for (const [di, dj, dk] of [[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1]]) {   // corner neighbours: through a face, then an edge
        if (!solid(cell(i + di, j + dj, k + dk))) continue;
        const faces = [cell(i + di, j, k), cell(i, j + dj, k), cell(i, j, k + dk)], edges = [cell(i + di, j + dj, k), cell(i + di, j, k + dk), cell(i, j + dj, k + dk)];
        if (![...faces, ...edges].some(solid) && fillOne(faces)) changed = true;
      }
    }
    if (!changed) break;
  }
  for (let pass = 0; pass < 8; pass++) {
    // components of the solid elements; the bosses (passive solids) tell which matter
    const comp = new Int32Array(nact).fill(-1), boss = []; let nc = 0;
    for (let a = 0; a < nact; a++) if (xs[a] && comp[a] < 0) {
      let nb = 0, size = 0; const st = [a]; comp[a] = nc;
      while (st.length) { const b = st.pop(); size++; if (passive[b] === 1) nb++; nbr(b, (c) => { if (c >= 0 && xs[c] && comp[c] < 0) { comp[c] = nc; st.push(c); } }); }
      boss.push({ nb, size }); nc++;
    }
    const withBoss = boss.map((b, c) => [b, c]).filter(([b]) => b.nb > 0);
    if (withBoss.length < 2) break;
    const main = withBoss.reduce((p, q) => (q[0].size > p[0].size ? q : p))[1], from = withBoss.find(([, c]) => c !== main)[1];
    // Dijkstra from the cut-off component to the main one (binary heap)
    const dist = new Float64Array(nact).fill(Infinity), prev = new Int32Array(nact).fill(-1), heap = [];
    const push = (d, a) => { heap.push([d, a]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { const a = 2 * i + 1, b = a + 1; let s = i; if (a < heap.length && heap[a][0] < heap[s][0]) s = a; if (b < heap.length && heap[b][0] < heap[s][0]) s = b; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } } return t; };
    for (let a = 0; a < nact; a++) if (comp[a] === from) { dist[a] = 0; push(0, a); }
    let hit = -1;
    while (heap.length) {
      const [d, a] = pop(); if (d > dist[a]) continue;
      if (comp[a] === main) { hit = a; break; }
      nbr(a, (c) => { if (c < 0 || passive[c] === -1) return; const nd = d + (comp[c] === main ? 0 : 1.02 - Math.min(1, xPhys[c])); if (nd < dist[c]) { dist[c] = nd; prev[c] = a; push(nd, c); } });
    }
    if (hit < 0) break;
    // the path, widened by one element each way, solid through the plate
    const path = new Set(); for (let a = hit; a >= 0 && comp[a] !== from; a = prev[a]) path.add(a);
    const wide = new Set(path); for (const a of path) nbr(a, (c) => { if (c >= 0 && passive[c] !== -1) { wide.add(c); nbr(c, (d) => { if (d >= 0 && passive[d] !== -1 && xPhys[d] > 0.15) wide.add(d); }); } });
    const vars = new Set([...wide].map((a) => vof[a]));
    for (let a = 0; a < nact; a++) if (!xs[a] && passive[a] !== -1 && vars.has(vof[a])) { xs[a] = 1; added++; }
  }
  return { xs, added };
}
