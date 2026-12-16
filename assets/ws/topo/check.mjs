/* Accuracy check of the topology solver's finite elements against answers known exactly. Not loaded by the site.
     node --experimental-default-type=module assets/ws/topo/check.mjs
   1. A cantilever (100 x 10 x 10 mm, aluminium, 1 kN at the tip) 1, 2, 4 and 8 elements deep: tip deflection against
      Timoshenko beam theory, peak stress against M c / I at the root (the clamp is a stress singularity, so a fine mesh
      reads above it there).
   2. A plate with a central hole (width 4 x the hole) in tension: peak stress against the stress concentration factor
      (Peterson, net section, d / W = 0.25: Kt = 2.43). The hole is made of cubes, a staircase, as every optimized part is.
   Prints this element (incompatible modes) and the plain trilinear brick side by side; exits non-zero when this
   element misses the beam (2 to 4 deep) by more than 5 % in deflection or 8 % in stress. */
import { setup, evaluate, modes } from "./simp3d.js";

const E = 71.7e9, nu = 0.33;
const grid = (nx, ny, nz) => ({ NN: (nx + 1) * (ny + 1) * (nz + 1), node: (i, j, k) => i + (nx + 1) * (j + (ny + 1) * k) });
function solveSolid(nx, ny, nz, h, mask, fixed, f, compatible) {
  const ne = nx * ny * nz, m = setup({ nx, ny, nz, h, mask, passive: new Int8Array(ne), fixed, loads: [f], E, nu, volfrac: 1, rmin: 1.1, project: false, compatible });
  const r = evaluate(m, new Float64Array(m.nact).fill(1));
  return { c: r.compliance[0], s: r.stress[0], m };
}

let fail = false;
console.log("Cantilever 100 x 10 x 10 mm, 1 kN: deflection and peak stress as % of exact (this element | plain brick)");
const L = 0.1, b = 0.01, F = 1000, I = b ** 4 / 12, G = E / 2 / (1 + nu);
const dExact = F * L ** 3 / (3 * E * I) + F * L / (5 / 6 * G * b * b), sExact = F * L * (b / 2) / I;
for (const n of [1, 2, 4, 8]) {
  const nx = 10 * n, ny = n, nz = n, h = b / n, { NN, node } = grid(nx, ny, nz), fixed = new Uint8Array(3 * NN), f = new Float64Array(3 * NN);
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) { fixed.fill(1, 3 * node(0, j, k), 3 * node(0, j, k) + 3); f[3 * node(nx, j, k) + 2] = -F / ((ny + 1) * (nz + 1)); }
  const mask = new Uint8Array(nx * ny * nz).fill(1);
  const [a, p] = [false, true].map((c) => solveSolid(nx, ny, nz, h, mask, fixed, f, c));
  const pct = (r) => [100 * r.c / F / dExact, 100 * Math.max(...r.s) / sExact];
  const [da, sa] = pct(a), [dp, sp] = pct(p);
  console.log(`  ${n} deep: deflection ${da.toFixed(1)} % | ${dp.toFixed(1)} %   peak stress ${sa.toFixed(0)} % | ${sp.toFixed(0)} %`);
  const tol = n === 1 ? 15 : 8;   // one element deep: the clamp's element is the whole depth (the optimizer's filter keeps members thicker)
  if (n <= 4 && (Math.abs(da - 100) > 5 || Math.abs(sa - 100) > tol)) fail = true;
}

console.log("Plate with a hole in tension (d / W = 0.25, Kt = 2.43 on the net section): peak stress / exact (this element | plain brick)");
for (const n of [8, 16, 32]) {   // elements across the hole
  const W = 4 * n, Lx = 2 * W, nx = Lx, ny = W, nz = 1, h = 0.001, { NN, node } = grid(nx, ny, nz);
  const mask = new Uint8Array(nx * ny * nz), cx = nx / 2, cy = ny / 2, R = n / 2;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) mask[i + nx * j] = (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 > R * R ? 1 : 0;
  const fixed = new Uint8Array(3 * NN), f = new Float64Array(3 * NN), P = 1000;
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) { fixed[3 * node(0, j, k)] = 1; f[3 * node(nx, j, k)] = P / ((ny + 1) * (nz + 1)) * (j === 0 || j === ny ? 0.5 : 1) * (ny + 1) / ny; }
  fixed[3 * node(0, 0, 0) + 1] = 1; fixed[3 * node(0, 0, 0) + 2] = 1; fixed[3 * node(0, ny, 0) + 2] = 1; fixed[3 * node(0, 0, 1) + 1] = 1;
  const sNet = P / ((W - n) * h * h * nz), exact = 2.43 * sNet;
  const [a, p] = [false, true].map((c) => solveSolid(nx, ny, nz, h, mask, fixed, f, c));
  console.log(`  ${n} elements across the hole: ${(100 * Math.max(...a.s) / exact).toFixed(0)} % | ${(100 * Math.max(...p.s) / exact).toFixed(0)} %`);
}
console.log("The same cantilever's first natural frequency (lumped mass) as % of Euler-Bernoulli, 1.875^2/2pi sqrt(EI / rho A L^4)");
const rho = 2810, fExact = 1.8751 ** 2 / (2 * Math.PI) * Math.sqrt(E * I / (rho * b * b * L ** 4));
for (const n of [1, 2, 4]) {
  const nx = 10 * n, h = b / n, { NN, node } = grid(nx, n, n), fixed = new Uint8Array(3 * NN);
  for (let k = 0; k <= n; k++) for (let j = 0; j <= n; j++) fixed.fill(1, 3 * node(0, j, k), 3 * node(0, j, k) + 3);
  const { m } = solveSolid(nx, n, n, h, new Uint8Array(nx * n * n).fill(1), fixed, new Float64Array(3 * NN), false);
  const r = modes(m, new Float64Array(m.nact).fill(1), rho), pc = 100 * r.f1 / fExact;
  console.log(`  ${n} deep: ${r.f1.toFixed(0)} Hz against ${fExact.toFixed(0)} Hz, ${pc.toFixed(1)} % (${r.its} iterations)`);
  if (n >= 2 && Math.abs(pc - 100) > 6) fail = true;
}
if (fail) { console.error("FAIL: the element misses the beam"); process.exit(1); }
console.log("ok");
