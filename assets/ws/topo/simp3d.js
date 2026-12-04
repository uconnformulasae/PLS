/* 3-D topology optimisation on a voxel design space (SIMP), plain JavaScript so it runs in a Web Worker.

   Grid: nx x ny x nz cubic elements of side h [m] along the part's local frame. mask[e] = 1 where the design space is
   (a CAD body or a box around the pickups); only those elements exist in the finite-element model.
   Elements: 8-node hexahedra, linear elastic, isotropic. Element e = i + nx (j + ny k); node (i, j, k) =
   i + (nx+1) (j + (ny+1) k); dofs 3 n, 3 n + 1, 3 n + 2.
   Optimiser: minimum summed compliance of every load case at a volume fraction of the design space; modified SIMP
   (E = Emin + x^p (E0 - Emin)), density filter of radius rmin elements, optimality-criteria update.
   Solver: preconditioned conjugate gradients, matrix-free (element by element), Jacobi preconditioner, warm started
   from the previous design's displacements.

   setup(spec) -> model     spec = {nx, ny, nz, h, mask, passive, fixed (Uint8Array per dof), loads ([Float64Array ndof]),
                                     E, nu, rho, yield, volfrac, penal, rmin, move}
   step(model) -> {compliance, cases, volume, change}   one design iteration
   stress(model) -> per load case von Mises at element centres [Pa] (solid elements) */

// ---------------------------------------------------------------- element matrices
const XI = [-1, 1, 1, -1, -1, 1, 1, -1], ETA = [-1, -1, 1, 1, -1, -1, 1, 1], ZETA = [-1, -1, -1, -1, 1, 1, 1, 1];

function Dmat(nu) {               // isotropic, E = 1; strains [xx, yy, zz, xy, yz, zx] (engineering shear)
  const c = 1 / ((1 + nu) * (1 - 2 * nu)), a = c * (1 - nu), b = c * nu, g = 0.5 / (1 + nu);
  return [[a, b, b, 0, 0, 0], [b, a, b, 0, 0, 0], [b, b, a, 0, 0, 0], [0, 0, 0, g, 0, 0], [0, 0, 0, 0, g, 0], [0, 0, 0, 0, 0, g]];
}
/* Strain-displacement matrix (6 x 24) of a unit cube at natural point (x, y, z) in [-1, 1]^3. */
function Bmat(x, y, z) {
  const B = Array.from({ length: 6 }, () => new Float64Array(24));
  for (let n = 0; n < 8; n++) {
    // dN/dxi * dxi/dX, with X = (xi + 1) / 2 on a unit cube -> factor 2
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
/* Stiffness of a unit-E unit cube (24 x 24, row-major), 2 x 2 x 2 Gauss points. A cube of side h: h * KE. */
export function hexKE(nu) {
  const D = Dmat(nu), g = 1 / Math.sqrt(3), KE = new Float64Array(576), detJ = 1 / 8;
  for (const x of [-g, g]) for (const y of [-g, g]) for (const z of [-g, g]) {
    const B = Bmat(x, y, z), DB = D.map((row) => { const r = new Float64Array(24); for (let q = 0; q < 24; q++) { let s = 0; for (let k = 0; k < 6; k++) s += row[k] * B[k][q]; r[q] = s; } return r; });
    for (let p = 0; p < 24; p++) for (let q = 0; q < 24; q++) { let s = 0; for (let k = 0; k < 6; k++) s += B[k][p] * DB[k][q]; KE[p * 24 + q] += s * detJ; }
  }
  return KE;
}

// ---------------------------------------------------------------- model
export function setup(spec) {
  const { nx, ny, nz, h, mask } = spec;
  const nnx = nx + 1, nny = ny + 1, nn = nnx * nny * (nz + 1), ndof = 3 * nn;
  const act = [];
  for (let e = 0; e < nx * ny * nz; e++) if (mask[e]) act.push(e);
  const nact = act.length;
  if (!nact) throw new Error("the design space is empty");
  const edof = new Int32Array(24 * nact), used = new Uint8Array(ndof);
  const OFF = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  for (let a = 0; a < nact; a++) {
    const e = act[a], i = e % nx, j = Math.floor(e / nx) % ny, k = Math.floor(e / (nx * ny));
    for (let n = 0; n < 8; n++) {
      const node = (i + OFF[n][0]) + nnx * ((j + OFF[n][1]) + nny * (k + OFF[n][2]));
      for (let d = 0; d < 3; d++) { edof[24 * a + 3 * n + d] = 3 * node + d; used[3 * node + d] = 1; }
    }
  }
  // density filter (CSR over active elements): weight rmin - distance
  const rmin = spec.rmin || 1.5, R = Math.ceil(rmin) - 1 + (rmin % 1 ? 1 : 0), slot = new Int32Array(nx * ny * nz).fill(-1);
  for (let a = 0; a < nact; a++) slot[act[a]] = a;
  const offs = [];
  for (let dk = -R; dk <= R; dk++) for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) { const d = Math.hypot(di, dj, dk); if (d < rmin) offs.push([di, dj, dk, rmin - d]); }
  const fptr = new Int32Array(nact + 1), fidx = [], fw = [];
  for (let a = 0; a < nact; a++) {
    const e = act[a], i = e % nx, j = Math.floor(e / nx) % ny, k = Math.floor(e / (nx * ny));
    for (const [di, dj, dk, w] of offs) {
      const ii = i + di, jj = j + dj, kk = k + dk;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
      const b = slot[ii + nx * (jj + ny * kk)]; if (b < 0) continue;
      fidx.push(b); fw.push(w);
    }
    fptr[a + 1] = fidx.length;
  }
  const Hs = new Float64Array(nact);
  for (let a = 0; a < nact; a++) for (let q = fptr[a]; q < fptr[a + 1]; q++) Hs[a] += fw[q];
  const passive = new Int8Array(nact);
  if (spec.passive) for (let a = 0; a < nact; a++) passive[a] = spec.passive[act[a]];
  const nfree = passive.reduce((n, p) => n + (p === 0 ? 1 : 0), 0), nsolid = passive.reduce((n, p) => n + (p === 1 ? 1 : 0), 0);
  // the free elements make up what the volume fraction leaves after the passive solids
  const vf = Math.min(0.95, Math.max(0.02, (spec.volfrac * nact - nsolid) / Math.max(1, nfree)));
  const x = new Float64Array(nact), xPhys = new Float64Array(nact);
  for (let a = 0; a < nact; a++) x[a] = passive[a] === 1 ? 1 : passive[a] === -1 ? 0 : vf;
  const fixed = spec.fixed || new Uint8Array(ndof);
  const m = {
    nx, ny, nz, h, nact, act, edof, ndof, used, fixed, KE: hexKE(spec.nu), fptr, fidx: Int32Array.from(fidx), fw: Float64Array.from(fw), Hs, passive,
    E0: spec.E, Emin: spec.E * 1e-6, live: new Uint8Array(nact), on: new Uint8Array(ndof), nu: spec.nu, penal: spec.penal || 3, move: spec.move || 0.2, volfrac: spec.volfrac, x, xPhys,
    loads: spec.loads, U: spec.loads.map(() => new Float64Array(ndof)), it: 0, cgIters: 0,
    // work arrays
    r: new Float64Array(ndof), z: new Float64Array(ndof), p: new Float64Array(ndof), q: new Float64Array(ndof), diag: new Float64Array(ndof), Ee: new Float64Array(nact),
    ce: new Float64Array(nact), dc: new Float64Array(nact), dv: new Float64Array(nact),
  };
  filter(m, x, xPhys);
  return m;
}

function filter(m, x, out) {
  const { nact, fptr, fidx, fw, Hs, passive } = m;
  for (let a = 0; a < nact; a++) {
    if (passive[a]) { out[a] = passive[a] === 1 ? 1 : 0; continue; }
    let s = 0; for (let q = fptr[a]; q < fptr[a + 1]; q++) s += fw[q] * x[fidx[q]];
    out[a] = s / Hs[a];
  }
}
/* Chain rule of the density filter on a sensitivity: d/dx = H^T (d/dxPhys / Hs). */
function filterT(m, g, out) {
  const { nact, fptr, fidx, fw, Hs } = m;
  out.fill(0);
  for (let a = 0; a < nact; a++) { const v = g[a] / Hs[a]; for (let q = fptr[a]; q < fptr[a + 1]; q++) out[fidx[q]] += fw[q] * v; }
}

// ---------------------------------------------------------------- finite elements
function matvec(m, xv, yv) {
  const { nact, edof, KE, Ee, fixed, ndof, live, on } = m, ue = new Float64Array(24);
  yv.fill(0);
  for (let a = 0; a < nact; a++) {
    if (!live[a]) continue;
    const s = Ee[a]; const o = 24 * a;
    for (let q = 0; q < 24; q++) ue[q] = xv[edof[o + q]];
    for (let r = 0; r < 24; r++) {
      let acc = 0; const kr = 24 * r;
      for (let q = 0; q < 24; q++) acc += KE[kr + q] * ue[q];
      yv[edof[o + r]] += s * acc;
    }
  }
  for (let d = 0; d < ndof; d++) if (fixed[d] || !on[d]) yv[d] = xv[d];
}
function solve(m, f, u, tol = 1e-4, maxit = 4000) {
  const { ndof, r, z, p, q, diag, fixed, on: used } = m;
  matvec(m, u, q);
  let bn = 0;
  for (let d = 0; d < ndof; d++) { const fd = fixed[d] || !used[d] ? 0 : f[d]; r[d] = fd - (fixed[d] ? u[d] : q[d]); if (fixed[d] || !used[d]) { r[d] = 0; u[d] = 0; } bn += fd * fd; }
  bn = Math.sqrt(bn) || 1;
  let rz = 0;
  for (let d = 0; d < ndof; d++) { z[d] = r[d] / diag[d]; p[d] = z[d]; rz += r[d] * z[d]; }
  let it = 0;
  for (; it < maxit; it++) {
    let rn = 0; for (let d = 0; d < ndof; d++) rn += r[d] * r[d];
    if (Math.sqrt(rn) <= tol * bn) break;
    matvec(m, p, q);
    let pq = 0; for (let d = 0; d < ndof; d++) pq += p[d] * q[d];
    if (!(pq > 0)) break;
    const al = rz / pq;
    let rz2 = 0;
    for (let d = 0; d < ndof; d++) { u[d] += al * p[d]; r[d] -= al * q[d]; z[d] = r[d] / diag[d]; rz2 += r[d] * z[d]; }
    const be = rz2 / rz; rz = rz2;
    for (let d = 0; d < ndof; d++) p[d] = z[d] + be * p[d];
  }
  m.cgIters += it;
  return it;
}
function assembleDiag(m) {
  const { nact, edof, KE, Ee, diag, fixed, on: used, ndof, live } = m;
  diag.fill(0);
  for (let a = 0; a < nact; a++) if (live[a]) for (let r = 0; r < 24; r++) diag[edof[24 * a + r]] += Ee[a] * KE[25 * r];
  for (let d = 0; d < ndof; d++) if (fixed[d] || !used[d] || !(diag[d] > 0)) diag[d] = 1;
}
function stiffness(m) {
  /* Elements that are void (density under 1e-3) leave the solve, and so do the nodes only they touch: those are held
     at zero. Most of the design space is void late in the run, so this is most of the speed. */
  const { nact, xPhys, Ee, E0, Emin, penal, h, live, on, edof } = m;
  on.fill(0);
  for (let a = 0; a < nact; a++) {
    Ee[a] = h * (Emin + Math.pow(xPhys[a], penal) * (E0 - Emin));
    live[a] = xPhys[a] > 1e-3 || m.passive[a] === 1 ? 1 : 0;
    if (live[a]) for (let r = 0; r < 24; r++) on[edof[24 * a + r]] = 1;
  }
  assembleDiag(m);
}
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
/* The finite-element half of an iteration, for some of the load cases (a worker of the pool runs its own share):
   per case the compliance and every element's unit-E strain energy. Call after m.xPhys is set. */
export function solveCases(m, ks) {
  stiffness(m);
  return ks.map((k) => { solve(m, m.loads[k], m.U[k]); const ce = new Float64Array(m.nact); strainEnergy(m, m.U[k], ce); return { k, ce, cg: m.cgIters }; });
}
/* The design half: summed compliance and its sensitivity from the cases' strain energies, then the OC update. */
export function design(m, ces) {
  const { nact, x, xPhys, passive, dc, dv, E0, Emin, penal, move } = m;
  const dcp = new Float64Array(nact), cases = [];
  let c = 0;
  for (const ce of ces) {
    let ck = 0;
    for (let a = 0; a < nact; a++) {
      ck += (Emin + Math.pow(xPhys[a], penal) * (E0 - Emin)) * ce[a];
      dcp[a] += -penal * Math.pow(xPhys[a], penal - 1) * (E0 - Emin) * ce[a];
    }
    cases.push(ck); c += ck;
  }
  filterT(m, dcp, dc);
  const ones = new Float64Array(nact).fill(1);
  filterT(m, ones, dv);
  // optimality criteria: bisection on the volume multiplier
  const target = m.volfrac * nact;
  let l1 = 0, l2 = 1e9;
  const xnew = new Float64Array(nact), xp = new Float64Array(nact);
  while ((l2 - l1) / (l1 + l2) > 1e-4) {
    const lm = 0.5 * (l1 + l2);
    for (let a = 0; a < nact; a++) {
      if (passive[a]) { xnew[a] = x[a]; continue; }
      const be = Math.sqrt(Math.max(1e-30, -dc[a] / (lm * dv[a])));
      xnew[a] = Math.max(0, Math.max(x[a] - move, Math.min(1, Math.min(x[a] + move, x[a] * be))));
    }
    filter(m, xnew, xp);
    let vol = 0; for (let a = 0; a < nact; a++) vol += xp[a];
    if (vol > target) l1 = lm; else l2 = lm;
  }
  let change = 0, vol = 0;
  for (let a = 0; a < nact; a++) { change = Math.max(change, Math.abs(xnew[a] - x[a])); x[a] = xnew[a]; xPhys[a] = xp[a]; vol += xp[a]; }
  m.it++;
  return { it: m.it, compliance: c, cases, volume: vol / nact, change };
}
/* Both halves in one thread (tests). */
export function step(m) {
  const r = solveCases(m, m.loads.map((_, k) => k));
  return Object.assign(design(m, r.map((x) => x.ce)), { cg: m.cgIters });
}

/* von Mises at the element centres [Pa] of the design (solid material, E0) for each load case. */
export function stress(m) {
  const D = Dmat(m.nu), B = Bmat(0, 0, 0), ue = new Float64Array(24), eps = new Float64Array(6);
  return m.U.map((u) => {
    const out = new Float32Array(m.nact);
    for (let a = 0; a < m.nact; a++) {
      const o = 24 * a; for (let q = 0; q < 24; q++) ue[q] = u[m.edof[o + q]];
      for (let k = 0; k < 6; k++) { let s = 0; for (let q = 0; q < 24; q++) s += B[k][q] * ue[q]; eps[k] = s / m.h; }
      const sg = D.map((row) => m.E0 * row.reduce((t, v, k) => t + v * eps[k], 0));
      const [sx, sy, sz, txy, tyz, tzx] = sg;
      out[a] = Math.sqrt(0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2) + 3 * (txy * txy + tyz * tyz + tzx * tzx));
    }
    return out;
  });
}
