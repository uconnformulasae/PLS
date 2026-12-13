/* The topology solver's finite-element solves on the GPU (WebGPU compute shaders), the same method as simp3d.js:
   stiffness assembled per node as 3 x 3 blocks of a 27-node stencil, Galerkin coarse operators P^T A P down the
   multigrid hierarchy (simp3d.js buildHierarchy: the same levels and transfers), a Chebyshev smoother over
   [rho / 30, rho] of D^-1 A with rho from power iteration, a W-cycle, the coarsest level inverted densely, and
   multigrid-preconditioned conjugate gradients. Everything stays on the GPU between design iterations; only the
   densities go up and the element strain energies (and, for the final part, the displacements) come back.
   Single precision on the GPU: the fine level's K u is formed from displacement differences (rows of K sum to zero),
   so a solve agrees with the CPU's to about 3e-5 in the displacements, well inside the mesh's own error.

   const g = await GpuSolver.create(m)     m: simp3d.js setup(spec, ...) with buildHierarchy(m, true) done
   await g.assemble(xPhys)                 stiffness of a design (Float64Array per active element)
   await g.solve(k, tol, maxit)            load case k (m.loads[k]); warm started from its last solution
   await g.energy(k)                       unit-E strain energy per active element (as simp3d.js strainEnergy)
   await g.readU(k)                        displacements of case k (Float64Array, compact dofs)
   g.destroy()
   gpuOK(): whether this browser can run it. */
import { mgSettings } from "./simp3d.js";

const WG = 64;
export async function gpuOK() {
  try { return !!(globalThis.navigator?.gpu && await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })); } catch (e) { return false; }
}

// ------------------------------------------------------------------ shaders
const HEAD = /* wgsl */`
struct P { n: u32, stride: u32, a: u32, b: u32, c: u32, d: u32, f0: f32, f1: f32 };
@group(0) @binding(0) var<uniform> p: P;
fn gi(g: vec3<u32>) -> u32 { return g.x + g.y * p.stride; }
`;
// the unit element stiffness (24 x 24) for the kernels that build stiffness from the elements
const KEU = `@group(1) @binding(0) var<uniform> keu: array<vec4<f32>, 144>;
fn KE(i: u32) -> f32 { return keu[i >> 2u][i & 3u]; }
const OX = array<i32, 8>(0, 1, 1, 0, 0, 1, 1, 0); const OY = array<i32, 8>(0, 0, 1, 1, 0, 0, 1, 1); const OZ = array<i32, 8>(0, 0, 0, 0, 1, 1, 1, 1);
const QI = array<u32, 8>(0u, 1u, 3u, 2u, 4u, 5u, 7u, 6u);   // corner of (x, y, z) in {0, 1}^3
`;
const USES_KE = new Set(["mvf", "dfine", "gal0", "sed"]);
const K = {
  // per active element: E scale h (Emin + x^p (E0 - Emin)), 0 when the element is out (x <= 1e-3 and not a boss)
  escale: `@group(0) @binding(1) var<storage, read> x: array<f32>;
    @group(0) @binding(2) var<storage, read> pas: array<i32>;
    @group(0) @binding(3) var<storage, read_write> s: array<f32>;
    @group(0) @binding(4) var<storage, read> c: array<f32>;   // h, Emin, E0, penal
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let a = gi(g); if (a >= p.n) { return; }
      let xa = x[a];
      if (xa > 1e-3 || pas[a] == 1) { s[a] = c[0] * (c[1] + pow(max(xa, 0.0), c[3]) * (c[2] - c[1])); } else { s[a] = 0.0; } }`,
  // fine level: which dofs are free (a node touching an element in the model, not held)
  ffree: `@group(0) @binding(1) var<storage, read> ne: array<i32>;
    @group(0) @binding(2) var<storage, read> s: array<f32>;
    @group(0) @binding(3) var<storage, read> fixd: array<u32>;
    @group(0) @binding(4) var<storage, read_write> fr: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let n = gi(g); if (n >= p.n) { return; }
      var on = false;
      for (var q = 0u; q < 8u; q++) { let a = ne[q * p.n + n]; if (a >= 0 && s[a] > 0.0) { on = true; } }
      for (var r = 0u; r < 3u; r++) { fr[3u * n + r] = select(0.0, 1.0, on && fixd[3u * n + r] == 0u); } }`,
  // fine level, matrix-free: y = F K F x + (I - F) x, K from the elements (scale s) and the unit KE, F = free dofs
  mvf: `@group(0) @binding(1) var<storage, read> ne: array<i32>;
    @group(0) @binding(2) var<storage, read> s: array<f32>;
    @group(0) @binding(3) var<storage, read> nb: array<i32>;
    @group(0) @binding(4) var<storage, read> fr: array<f32>;
    @group(0) @binding(5) var<storage, read> x: array<f32>;
    @group(0) @binding(6) var<storage, read_write> y: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let n = gi(g); if (n >= p.n) { return; }
      // relative to this node's own (masked) value: every row of K sums to zero (a rigid translation stores no energy),
      // so K x = sum K_ij (x_j - x_i), and the small differences keep single precision where a smooth displacement
      // field would otherwise cancel (about 2e-3 relative error in K u without this, 3e-5 with it)
      let d0 = 3u * n; let c0 = x[d0] * fr[d0]; let c1 = x[d0 + 1u] * fr[d0 + 1u]; let c2 = x[d0 + 2u] * fr[d0 + 2u];
      var y0 = 0.0; var y1 = 0.0; var y2 = 0.0;
      for (var pp = 0u; pp < 8u; pp++) {
        let a = ne[pp * p.n + n]; if (a < 0) { continue; }
        let sa = s[a]; if (sa == 0.0) { continue; }
        var z0 = 0.0; var z1 = 0.0; var z2 = 0.0;
        for (var q = 0u; q < 8u; q++) {
          let o = u32((OX[q] - OX[pp] + 1) + 3 * (OY[q] - OY[pp] + 1) + 9 * (OZ[q] - OZ[pp] + 1));
          let ju = 3u * u32(nb[o * p.n + n]);    // in an element, so it exists
          let x0 = x[ju] * fr[ju] - c0; let x1 = x[ju + 1u] * fr[ju + 1u] - c1; let x2 = x[ju + 2u] * fr[ju + 2u] - c2;
          let kr = 72u * pp + 3u * q;
          z0 += KE(kr) * x0 + KE(kr + 1u) * x1 + KE(kr + 2u) * x2;
          z1 += KE(kr + 24u) * x0 + KE(kr + 25u) * x1 + KE(kr + 26u) * x2;
          z2 += KE(kr + 48u) * x0 + KE(kr + 49u) * x1 + KE(kr + 50u) * x2;
        }
        y0 += sa * z0; y1 += sa * z1; y2 += sa * z2;
      }
      let d = 3u * n;
      y[d] = select(x[d], y0, fr[d] > 0.0); y[d + 1u] = select(x[d + 1u], y1, fr[d + 1u] > 0.0); y[d + 2u] = select(x[d + 2u], y2, fr[d + 2u] > 0.0); }`,
  // fine level Jacobi diagonal from the elements (a held dof's row is the identity)
  dfine: `@group(0) @binding(1) var<storage, read> ne: array<i32>;
    @group(0) @binding(2) var<storage, read> s: array<f32>;
    @group(0) @binding(3) var<storage, read> fr: array<f32>;
    @group(0) @binding(4) var<storage, read_write> iD: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let d = gi(g); if (d >= p.n) { return; }
      let n = d / 3u; let r = d % 3u; var v = 0.0;
      for (var pp = 0u; pp < 8u; pp++) { let a = ne[pp * p.b + n]; if (a >= 0) { v += s[a] * KE((3u * pp + r) * 25u); } }
      iD[d] = select(1.0, 1.0 / v, fr[d] > 0.0 && v > 0.0); }`,
  // Galerkin from the fine level without its matrix. One workgroup per coarse node c; thread o (< 27) owns the coarse
  // operator's block toward the neighbour in slot o. For each child i of c, the 27 blocks between i and its fine
  // neighbours are first summed from the elements they share, once, into workgroup memory (thread oo builds block oo);
  // then every thread adds the ones whose fine node interpolates from its coarse neighbour. Held rows and columns drop
  // out through the free weights.
  gal0: `@group(0) @binding(1) var<storage, read> ne: array<i32>;
    @group(0) @binding(2) var<storage, read> s: array<f32>;
    @group(0) @binding(3) var<storage, read> nbF: array<i32>;
    @group(0) @binding(4) var<storage, read> ppw: array<u32>;
    @group(0) @binding(5) var<storage, read> frF: array<f32>;
    @group(0) @binding(6) var<storage, read> chw: array<u32>;     // [pointers (p.c of them)] [child, weight bits]...
    @group(0) @binding(7) var<storage, read> nbC: array<i32>;
    @group(0) @binding(8) var<storage, read_write> AC: array<f32>;
    var<workgroup> blk: array<f32, 243>;
    var<workgroup> wj: array<f32, 81>;      // the fine neighbour's free weights, w * free (per component)
    var<workgroup> jn: array<i32, 27>;
    var<workgroup> e0: u32; var<workgroup> e1: u32;
    @compute @workgroup_size(32) fn main(@builtin(local_invocation_id) l: vec3<u32>, @builtin(workgroup_id) w: vec3<u32>) {
      let c = w.x + w.y * 65535u; if (c >= p.n) { return; }
      let o = l.x; let c2 = select(-1, nbC[27u * c + min(o, 26u)], o < 27u);
      if (o == 0u) { e0 = chw[c]; e1 = chw[c + 1u]; }
      let ea = workgroupUniformLoad(&e0); let eb = workgroupUniformLoad(&e1);   // the loop must be uniform for its barriers
      var acc = array<f32, 9>(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
      for (var e = ea; e < eb; e++) {
        let i = chw[p.c + 2u * e]; let wi = bitcast<f32>(chw[p.c + 2u * e + 1u]);
        // thread oo builds the block between i and its neighbour oo
        if (o < 27u) {
          let j = nbF[o * p.d + i]; jn[o] = j;
          var A = array<f32, 9>(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
          if (j >= 0) {
            let dx = i32(o % 3u) - 1; let dy = i32((o / 3u) % 3u) - 1; let dz = i32(o / 9u) - 1;
            for (var pp = 0u; pp < 8u; pp++) {
              let a = ne[pp * p.d + i]; if (a < 0) { continue; }
              let sa = s[a]; if (sa == 0.0) { continue; }
              let qx = OX[pp] + dx; let qy = OY[pp] + dy; let qz = OZ[pp] + dz;
              if (qx < 0 || qx > 1 || qy < 0 || qy > 1 || qz < 0 || qz > 1) { continue; }
              let kr = 72u * pp + 3u * QI[u32(qx + 2 * qy + 4 * qz)];
              for (var r = 0u; r < 3u; r++) { for (var cc = 0u; cc < 3u; cc++) { A[3u * r + cc] += sa * KE(kr + 24u * r + cc); } }
            }
            let ju = 3u * u32(j); wj[3u * o] = frF[ju]; wj[3u * o + 1u] = frF[ju + 1u]; wj[3u * o + 2u] = frF[ju + 2u];
          }
          for (var k = 0u; k < 9u; k++) { blk[9u * o + k] = A[k]; }
        }
        workgroupBarrier();
        if (c2 >= 0) {
          let f0 = wi * frF[3u * i]; let f1 = wi * frF[3u * i + 1u]; let f2 = wi * frF[3u * i + 2u];
          for (var oo = 0u; oo < 27u; oo++) {
            let j = jn[oo]; if (j < 0) { continue; }
            let ju = u32(j); var w2 = 0.0;
            for (var q = 0u; q < 8u; q++) { let pj = bitcast<i32>(ppw[16u * ju + q]); if (pj < 0) { break; } if (pj == c2) { w2 = bitcast<f32>(ppw[16u * ju + 8u + q]); } }
            if (w2 == 0.0) { continue; }
            let w0 = w2 * wj[3u * oo]; let w1 = w2 * wj[3u * oo + 1u]; let w3 = w2 * wj[3u * oo + 2u]; let b = 9u * oo;
            acc[0] += f0 * blk[b] * w0; acc[1] += f0 * blk[b + 1u] * w1; acc[2] += f0 * blk[b + 2u] * w3;
            acc[3] += f1 * blk[b + 3u] * w0; acc[4] += f1 * blk[b + 4u] * w1; acc[5] += f1 * blk[b + 5u] * w3;
            acc[6] += f2 * blk[b + 6u] * w0; acc[7] += f2 * blk[b + 7u] * w1; acc[8] += f2 * blk[b + 8u] * w3;
          }
        }
        workgroupBarrier();
      }
      if (o < 27u) {
        if (o == 13u) { for (var r = 0u; r < 3u; r++) { if (!(acc[4u * r] > 0.0)) { acc[4u * r] = 1.0; } } }
        let out = 9u * (27u * c + o);
        for (var k = 0u; k < 9u; k++) { AC[out + k] = acc[k]; }
      } }`,
  // Galerkin between coarse levels (their matrices assembled): one thread per coarse node and stencil slot
  gal: `@group(0) @binding(1) var<storage, read> AF: array<f32>;
    @group(0) @binding(2) var<storage, read> nbF: array<i32>;
    @group(0) @binding(3) var<storage, read> ppw: array<u32>;     // per fine node: 8 parents (i32), 8 weights (f32 bits)
    @group(0) @binding(4) var<storage, read> frF: array<f32>;
    @group(0) @binding(5) var<storage, read> chw: array<u32>;     // [pointers (p.c of them)] [child, weight bits]...
    @group(0) @binding(6) var<storage, read> nbC: array<i32>;
    @group(0) @binding(7) var<storage, read_write> AC: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let t = gi(g); if (t >= p.n) { return; }
      let c = t / 27u; let o = t % 27u; let out = 9u * t;
      let c2 = nbC[t];
      var acc = array<f32, 9>(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
      if (c2 >= 0) {
        for (var e = chw[c]; e < chw[c + 1u]; e++) {
          let i = chw[p.c + 2u * e]; let wi = bitcast<f32>(chw[p.c + 2u * e + 1u]);
          let f0 = wi * frF[3u * i]; let f1 = wi * frF[3u * i + 1u]; let f2 = wi * frF[3u * i + 2u];
          for (var oo = 0u; oo < 27u; oo++) {
            let j = nbF[27u * i + oo]; if (j < 0) { continue; }
            let b = 9u * (27u * i + oo);
            let a0 = AF[b]; let a1 = AF[b + 1u]; let a2 = AF[b + 2u]; let a3 = AF[b + 3u]; let a4 = AF[b + 4u]; let a5 = AF[b + 5u]; let a6 = AF[b + 6u]; let a7 = AF[b + 7u]; let a8 = AF[b + 8u];
            if (a0 == 0.0 && a4 == 0.0 && a8 == 0.0 && a1 == 0.0 && a2 == 0.0 && a3 == 0.0) { continue; }
            let ju = u32(j);
            for (var q = 0u; q < 8u; q++) {
              let pj = bitcast<i32>(ppw[16u * ju + q]); if (pj < 0) { break; }
              if (pj != c2) { continue; }
              let w = bitcast<f32>(ppw[16u * ju + 8u + q]);
              let w0 = w * frF[3u * ju]; let w1 = w * frF[3u * ju + 1u]; let w2 = w * frF[3u * ju + 2u];
              acc[0] += f0 * a0 * w0; acc[1] += f0 * a1 * w1; acc[2] += f0 * a2 * w2;
              acc[3] += f1 * a3 * w0; acc[4] += f1 * a4 * w1; acc[5] += f1 * a5 * w2;
              acc[6] += f2 * a6 * w0; acc[7] += f2 * a7 * w1; acc[8] += f2 * a8 * w2;
            }
          }
        }
        if (o == 13u) { for (var r = 0u; r < 3u; r++) { if (!(acc[4u * r] > 0.0)) { acc[4u * r] = 1.0; } } }
      }
      for (var k = 0u; k < 9u; k++) { AC[out + k] = acc[k]; } }`,
  invd: `@group(0) @binding(1) var<storage, read> A: array<f32>;
    @group(0) @binding(2) var<storage, read_write> iD: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let d = gi(g); if (d >= p.n) { return; }
      let n = d / 3u; let r = d % 3u; let v = A[9u * (27u * n + 13u) + 4u * r];
      iD[d] = select(1.0, 1.0 / v, v > 0.0); }`,
  // y = A x (p.n nodes)
  mv: `@group(0) @binding(1) var<storage, read> A: array<f32>;
    @group(0) @binding(2) var<storage, read> nb: array<i32>;
    @group(0) @binding(3) var<storage, read> x: array<f32>;
    @group(0) @binding(4) var<storage, read_write> y: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let n = gi(g); if (n >= p.n) { return; }
      var y0 = 0.0; var y1 = 0.0; var y2 = 0.0;
      for (var o = 0u; o < 27u; o++) {
        let j = nb[27u * n + o]; if (j < 0) { continue; }
        let b = 9u * (27u * n + o); let ju = 3u * u32(j);
        let x0 = x[ju]; let x1 = x[ju + 1u]; let x2 = x[ju + 2u];
        y0 += A[b] * x0 + A[b + 1u] * x1 + A[b + 2u] * x2;
        y1 += A[b + 3u] * x0 + A[b + 4u] * x1 + A[b + 5u] * x2;
        y2 += A[b + 6u] * x0 + A[b + 7u] * x1 + A[b + 8u] * x2;
      }
      y[3u * n] = y0; y[3u * n + 1u] = y1; y[3u * n + 2u] = y2; }`,
  // Chebyshev smoother steps; sc[p.a] = rho of the level, p.b = step k (0: first), p.c = 1: x starts at zero
  cheb: `@group(0) @binding(1) var<storage, read> iD: array<f32>;
    @group(0) @binding(2) var<storage, read> b: array<f32>;
    @group(0) @binding(3) var<storage, read> t: array<f32>;
    @group(0) @binding(4) var<storage, read_write> x: array<f32>;
    @group(0) @binding(5) var<storage, read_write> dl: array<f32>;
    @group(0) @binding(6) var<storage, read> sc: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let d = gi(g); if (d >= p.n) { return; }
      let hi = sc[p.a]; let lo = hi / p.f0; let th = 0.5 * (hi + lo); let de = 0.5 * (hi - lo); let sg = th / de;
      if (p.b == 0u) {
        let tt = select(t[d], 0.0, p.c == 1u);
        let v = iD[d] * (b[d] - tt) / th; dl[d] = v; x[d] = select(x[d], 0.0, p.c == 1u) + v; return;
      }
      var rho = 1.0 / sg; var rn = 0.0;
      for (var k = 1u; k <= p.b; k++) { rn = 1.0 / (2.0 * sg - rho); if (k < p.b) { rho = rn; } }
      let v = rn * rho * dl[d] + 2.0 * rn / de * iD[d] * (b[d] - t[d]); dl[d] = v; x[d] += v; }`,
  // restriction (gather): rc[c] = sum over the children of w (b - t) free
  rest: `@group(0) @binding(1) var<storage, read> chw: array<u32>;
    @group(0) @binding(2) var<storage, read> b: array<f32>;
    @group(0) @binding(3) var<storage, read> t: array<f32>;
    @group(0) @binding(4) var<storage, read> fr: array<f32>;
    @group(0) @binding(5) var<storage, read_write> rc: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let c = gi(g); if (c >= p.n) { return; }
      var r0 = 0.0; var r1 = 0.0; var r2 = 0.0;
      for (var e = chw[c]; e < chw[c + 1u]; e++) {
        let i = 3u * chw[p.c + 2u * e]; let w = bitcast<f32>(chw[p.c + 2u * e + 1u]);
        r0 += w * (b[i] - t[i]) * fr[i]; r1 += w * (b[i + 1u] - t[i + 1u]) * fr[i + 1u]; r2 += w * (b[i + 2u] - t[i + 2u]) * fr[i + 2u];
      }
      rc[3u * c] = r0; rc[3u * c + 1u] = r1; rc[3u * c + 2u] = r2; }`,
  // prolongation, added: x[i] += sum over the parents of w xc[parent], free
  prol: `@group(0) @binding(1) var<storage, read> ppw: array<u32>;
    @group(0) @binding(2) var<storage, read> xc: array<f32>;
    @group(0) @binding(3) var<storage, read> fr: array<f32>;
    @group(0) @binding(4) var<storage, read_write> x: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let i = gi(g); if (i >= p.n) { return; }
      var a0 = 0.0; var a1 = 0.0; var a2 = 0.0;
      for (var q = 0u; q < 8u; q++) {
        let c = bitcast<i32>(ppw[16u * i + q]); if (c < 0) { break; }
        let w = bitcast<f32>(ppw[16u * i + 8u + q]); let cu = 3u * u32(c);
        a0 += w * xc[cu]; a1 += w * xc[cu + 1u]; a2 += w * xc[cu + 2u];
      }
      x[3u * i] += a0 * fr[3u * i]; x[3u * i + 1u] += a1 * fr[3u * i + 1u]; x[3u * i + 2u] += a2 * fr[3u * i + 2u]; }`,
  // coarsest level: x = Minv b (dense, row per thread)
  dense: `@group(0) @binding(1) var<storage, read> M: array<f32>;
    @group(0) @binding(2) var<storage, read> b: array<f32>;
    @group(0) @binding(3) var<storage, read_write> x: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let i = gi(g); if (i >= p.n) { return; }
      var s = 0.0; for (var j = 0u; j < p.n; j++) { s += M[i * p.n + j] * b[j]; } x[i] = s; }`,
  // elementwise, p.a = op: 0 y = x; 1 y = x - z; 2 y = x + z; 3 y = y sc[p.b]; 4 y = x y; 5 y = x z; 6 y = x z - y;
  // 7 y = x + sc[p.b] y; 8 y += x. A buffer written (y) is never also bound as x or z.
  vec: `@group(0) @binding(1) var<storage, read> x: array<f32>;
    @group(0) @binding(2) var<storage, read> z: array<f32>;
    @group(0) @binding(3) var<storage, read_write> y: array<f32>;
    @group(0) @binding(4) var<storage, read> sc: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let d = gi(g); if (d >= p.n) { return; }
      switch p.a {
        case 0u: { y[d] = x[d]; }
        case 1u: { y[d] = x[d] - z[d]; }
        case 2u: { y[d] = x[d] + z[d]; }
        case 3u: { y[d] = y[d] * sc[p.b]; }
        case 4u: { y[d] = x[d] * y[d]; }
        case 5u: { y[d] = x[d] * z[d]; }
        case 6u: { y[d] = x[d] * z[d] - y[d]; }
        case 7u: { y[d] = x[d] + sc[p.b] * y[d]; }
        case 8u: { y[d] = y[d] + x[d]; }
        default: { y[d] = 0.0; }
      } }`,
  // CG update: u += alpha p, r -= alpha q (alpha = sc[p.b])
  cgu: `@group(0) @binding(1) var<storage, read> pp: array<f32>;
    @group(0) @binding(2) var<storage, read> qq: array<f32>;
    @group(0) @binding(3) var<storage, read_write> u: array<f32>;
    @group(0) @binding(4) var<storage, read_write> r: array<f32>;
    @group(0) @binding(5) var<storage, read> sc: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let d = gi(g); if (d >= p.n) { return; }
      let al = sc[p.b]; u[d] += al * pp[d]; r[d] -= al * qq[d]; }`,
  // dot product, stage 1: 256 workgroups x 256, grid-stride; stage 2 (fin): one workgroup sums them into sc[p.a]
  dot: `@group(0) @binding(1) var<storage, read> x: array<f32>;
    @group(0) @binding(2) var<storage, read> z: array<f32>;
    @group(0) @binding(3) var<storage, read_write> part: array<f32>;
    var<workgroup> sh: array<f32, 256>;
    @compute @workgroup_size(256) fn main(@builtin(local_invocation_id) l: vec3<u32>, @builtin(workgroup_id) w: vec3<u32>) {
      var s = 0.0; var i = w.x * 256u + l.x;
      loop { if (i >= p.n) { break; } s += x[i] * z[i]; i += 65536u; }
      sh[l.x] = s; workgroupBarrier();
      for (var k = 128u; k > 0u; k = k >> 1u) { if (l.x < k) { sh[l.x] += sh[l.x + k]; } workgroupBarrier(); }
      if (l.x == 0u) { part[w.x] = sh[0]; } }`,
  fin: `@group(0) @binding(1) var<storage, read> part: array<f32>;
    @group(0) @binding(2) var<storage, read_write> sc: array<f32>;
    var<workgroup> sh: array<f32, 256>;
    @compute @workgroup_size(256) fn main(@builtin(local_invocation_id) l: vec3<u32>) {
      sh[l.x] = part[l.x]; workgroupBarrier();
      for (var k = 128u; k > 0u; k = k >> 1u) { if (l.x < k) { sh[l.x] += sh[l.x + k]; } workgroupBarrier(); }
      if (l.x == 0u) { sc[p.a] = sh[0]; } }`,
  // scalar steps (one thread). p.a: 0 alpha = rz / pq (0 when pq <= 0), 1 beta = rz2 / rz and rz = rz2,
  // 2 sc[p.b] = 1 / sqrt(sc[p.b]) (power iteration), 3 sc[p.c] = 1.1 max(sc[p.b], 1) (rho of a level)
  scal: `@group(0) @binding(1) var<storage, read_write> sc: array<f32>;
    @compute @workgroup_size(1) fn main() {
      switch p.a {
        case 0u: { let pq = sc[3]; sc[4] = select(0.0, sc[2] / pq, pq > 0.0); sc[7] = select(1.0, 0.0, pq > 0.0); }
        case 1u: { sc[5] = select(0.0, sc[6] / sc[2], sc[2] > 0.0); sc[2] = sc[6]; }
        case 2u: { sc[p.b] = 1.0 / sqrt(max(sc[p.b], 1e-30)); }
        default: { sc[p.c] = 1.1 * max(sc[p.b], 1.0); }
      } }`,
  // unit-E strain energy per element: h u_e^T KE u_e
  sed: `@group(0) @binding(1) var<storage, read> en: array<u32>;
    @group(0) @binding(2) var<storage, read> u: array<f32>;
    @group(0) @binding(3) var<storage, read_write> ce: array<f32>;
    @compute @workgroup_size(${WG}) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
      let a = gi(g); if (a >= p.n) { return; }
      var ue: array<f32, 24>;
      for (var c = 0u; c < 8u; c++) { let n = 3u * en[8u * a + c]; ue[3u * c] = u[n]; ue[3u * c + 1u] = u[n + 1u]; ue[3u * c + 2u] = u[n + 2u]; }
      var s = 0.0;
      for (var r = 0u; r < 24u; r++) { var acc = 0.0; for (var q = 0u; q < 24u; q++) { acc += KE(24u * r + q) * ue[q]; } s += ue[r] * acc; }
      ce[a] = p.f0 * s; }`,
};

// ------------------------------------------------------------------ the solver
export class GpuSolver {
  static async create(m) {
    const ad = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!ad) throw new Error("no WebGPU adapter");
    if (m.mg.length < 2) throw new Error("too small for the GPU solver");   // the fine level has no matrix of its own to invert
    const lim = ad.limits, dev = await ad.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize, maxBufferSize: lim.maxBufferSize, maxStorageBuffersPerShaderStage: Math.min(10, lim.maxStorageBuffersPerShaderStage) } });
    const g = new GpuSolver(m, dev); g.init(); return g;
  }
  constructor(m, dev) { this.wLevels = 99; this.batch = 1; this.m = m; this.dev = dev; this.bufs = []; this.ug = new Map(); this.bg = new Map(); this.id = 0; this.lost = false; dev.lost.then(() => { this.lost = true; }); }
  buf(data, usage = 0, label = "") {
    const size = Math.max(16, Math.ceil((data.byteLength ?? data) / 4) * 4);
    const b = this.dev.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | usage, label });
    b._id = ++this.id; this.bufs.push(b);
    if (typeof data !== "number") this.dev.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength);
    return b;
  }
  init() {
    const m = this.m, dev = this.dev, S = mgSettings();
    this.S = S;
    this.pipe = Object.fromEntries(Object.entries(K).map(([k, src]) => [k, dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: HEAD + (USES_KE.has(k) ? KEU : "") + src, label: k }), entryPoint: "main" } })]));
    this.keu = dev.createBuffer({ size: 576 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); dev.queue.writeBuffer(this.keu, 0, Float32Array.from(m.KE));
    this.keg = {};   // bind group 1 per pipeline
    const f32 = (a) => Float32Array.from(a), lv = m.mg;
    // element -> stiffness scale, node -> its elements (one per corner position)
    const ne = new Int32Array(8 * m.nN).fill(-1);
    for (let a = 0; a < m.nact; a++) for (let c = 0; c < 8; c++) ne[c * m.nN + m.enode[8 * a + c]] = a;   // slot-major: threads read side by side
    this.B = {
      ne: this.buf(ne), en: this.buf(Uint32Array.from(m.enode)), x: this.buf(4 * m.nact), s: this.buf(4 * m.nact),
      pas: this.buf(Int32Array.from(m.passive)), fixd: this.buf(Uint32Array.from(m.fixed)), c: this.buf(new Float32Array([m.h, m.Emin, m.E0, m.penal])),
      sc: this.buf(new Float32Array(64)), part: this.buf(4 * 256), ce: this.buf(4 * m.nact),
    };
    this.L = lv.map((L, l) => {
      const n = 3 * L.nN, o = { nN: L.nN, ndof: n, A: l === 0 ? null : this.buf(4 * 243 * L.nN), nb: this.buf(l === 0 ? slotMajor(L.nb, 27, L.nN) : Int32Array.from(L.nb)), fr: this.buf(l === 0 ? 4 * n : new Float32Array(n).fill(1)), iD: this.buf(4 * n),
        r: this.buf(4 * n), x: this.buf(4 * n), t: this.buf(4 * n), dl: this.buf(4 * n), e: this.buf(4 * n), bc: this.buf(4 * n), v0: null, v: this.buf(4 * n), w: this.buf(4 * n) };
      let s = 12345; const v0 = new Float32Array(n); for (let d = 0; d < n; d++) { s = (s * 16807) % 2147483647; v0[d] = s / 2147483647 - 0.5; }
      o.v0 = this.buf(v0);
      if (L.par) {
        const ppw = new Uint32Array(16 * L.nN), fv = new Float32Array(ppw.buffer), iv = new Int32Array(ppw.buffer);
        for (let i = 0; i < L.nN; i++) for (let q = 0; q < 8; q++) { iv[16 * i + q] = L.par[8 * i + q]; fv[16 * i + 8 + q] = L.pw[8 * i + q]; }
        const nC = lv[l + 1].nN, cnt = new Uint32Array(nC + 1);
        for (let i = 0; i < L.nN; i++) for (let q = 0; q < 8; q++) { const c = L.par[8 * i + q]; if (c < 0) break; cnt[c + 1]++; }
        for (let c = 0; c < nC; c++) cnt[c + 1] += cnt[c];
        const off = nC + 1, chw = new Uint32Array(off + 2 * cnt[nC]), cf = new Float32Array(chw.buffer), fill = cnt.slice(0, nC);
        chw.set(cnt);
        for (let i = 0; i < L.nN; i++) for (let q = 0; q < 8; q++) { const c = L.par[8 * i + q]; if (c < 0) break; const e = fill[c]++; chw[off + 2 * e] = i; cf[off + 2 * e + 1] = L.pw[8 * i + q]; }
        o.ppw = this.buf(ppw); o.chw = this.buf(chw); o.off = off;
      }
      return o;
    });
    const C = this.L[this.L.length - 1]; C.M = this.buf(4 * C.ndof * C.ndof);
    this.U = m.loads.map(() => this.buf(4 * m.ndof));
    this.F = m.loads.map((f) => this.buf(Float32Array.from(f)));
    this.W = { r: this.buf(4 * m.ndof), z: this.buf(4 * m.ndof), p: this.buf(4 * m.ndof), q: this.buf(4 * m.ndof) };
    this.read = new Map();
  }
  /* Work is recorded into one compute pass per submission (dispatches in a pass run in order, each seeing the
     previous one's writes): begin() -> {enc, pass}, submit(ctx). */
  begin() { const enc = this.dev.createCommandEncoder(); return { enc, pass: enc.beginComputePass() }; }
  submit(ctx) { ctx.pass.end(); this.dev.queue.submit([ctx.enc.finish()]); }
  // a dispatch: pipeline k, buffers for bindings 1.., params [n, a, b, c, d, f0, f1], threads
  run(enc, k, bufs, prm, threads) {
    const [n, a = 0, b = 0, c = 0, d = 0, f0 = 0, f1 = 0] = prm;
    const groups = k === "dot" ? 256 : k === "fin" || k === "scal" ? 1 : k === "gal0" ? threads : Math.ceil(threads / WG);
    const gx = Math.min(groups, 65535), gy = Math.ceil(groups / gx), stride = gx * WG;
    const key = `${k}|${n}|${stride}|${a}|${b}|${c}|${d}|${f0}|${f1}`;
    let u = this.ug.get(key);
    if (!u) { const ab = new ArrayBuffer(32), dv = new DataView(ab); [n, stride, a, b, c, d].forEach((v, i) => dv.setUint32(4 * i, v, true)); dv.setFloat32(24, f0, true); dv.setFloat32(28, f1, true);
      u = this.dev.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); this.dev.queue.writeBuffer(u, 0, ab); u._id = ++this.id; this.ug.set(key, u); }
    const bkey = key + "|" + bufs.map((x) => x._id).join(",");
    let bg = this.bg.get(bkey);
    if (!bg) { bg = this.dev.createBindGroup({ layout: this.pipe[k].getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u } }, ...bufs.map((x, i) => ({ binding: i + 1, resource: { buffer: x } }))] }); this.bg.set(bkey, bg); }
    const pass = enc.pass; pass.setPipeline(this.pipe[k]); pass.setBindGroup(0, bg);
    if (USES_KE.has(k)) pass.setBindGroup(1, this.keg[k] || (this.keg[k] = this.dev.createBindGroup({ layout: this.pipe[k].getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: this.keu } }] })));
    pass.dispatchWorkgroups(gx, gy);
  }
  dot(enc, x, z, n, slot) { this.run(enc, "dot", [x, z, this.B.part], [n], 0); this.run(enc, "fin", [this.B.part, this.B.sc], [256, slot], 0); }
  vec(enc, op, x, z, y, n, slot = 0) { this.run(enc, "vec", [x, z, y, this.B.sc], [n, op, slot], n); }
  mv(enc, L, x, y) {
    if (L === this.L[0]) this.run(enc, "mvf", [this.B.ne, this.B.s, L.nb, L.fr, x, y], [L.nN], L.nN);   // fine level: matrix-free
    else this.run(enc, "mv", [L.A, L.nb, x, y], [L.nN], L.nN);
  }
  async readF32(src, n) {
    let st = this.read.get(n);
    if (!st) { st = this.dev.createBuffer({ size: Math.max(16, 4 * n), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); this.read.set(n, st); }
    const enc = this.dev.createCommandEncoder(); enc.copyBufferToBuffer(src, 0, st, 0, 4 * n); this.dev.queue.submit([enc.finish()]);
    await st.mapAsync(GPUMapMode.READ); const out = new Float32Array(st.getMappedRange().slice(0)); st.unmap();
    if (this.lost) throw new Error("the GPU device was lost");
    return out;
  }

  /* Stiffness of a design: fine assembly, Galerkin coarse operators, Jacobi diagonals, Chebyshev bounds, coarsest inverse. */
  async assemble(xPhys) {
    const m = this.m, B = this.B, L0 = this.L[0], enc = this.begin();
    this.dev.queue.writeBuffer(B.x, 0, Float32Array.from(xPhys));
    this.run(enc, "escale", [B.x, B.pas, B.s, B.c], [m.nact], m.nact);
    this.run(enc, "ffree", [B.ne, B.s, B.fixd, L0.fr], [m.nN], m.nN);
    for (let l = 0; l + 1 < this.L.length; l++) {
      const F = this.L[l], Cn = this.L[l + 1];
      if (l === 0) this.run(enc, "gal0", [B.ne, B.s, F.nb, F.ppw, F.fr, F.chw, Cn.nb, Cn.A], [Cn.nN, 0, 0, F.off, F.nN], Cn.nN);
      else this.run(enc, "gal", [F.A, F.nb, F.ppw, F.fr, F.chw, Cn.nb, Cn.A], [27 * Cn.nN, 0, 0, F.off], 27 * Cn.nN);
    }
    this.L.forEach((L, l) => {
      if (l === 0) this.run(enc, "dfine", [B.ne, B.s, L.fr, L.iD], [L.ndof, 0, L.nN], L.ndof);
      else this.run(enc, "invd", [L.A, L.iD], [L.ndof], L.ndof);
      // power iteration for the largest eigenvalue of D^-1 A (12 steps, as the CPU)
      this.vec(enc, 0, L.v0, L.v0, L.v, L.ndof);
      for (let k = 0; k < 12; k++) {
        this.dot(enc, L.v, L.v, L.ndof, 8); this.run(enc, "scal", [B.sc], [1, 2, 8], 0); this.vec(enc, 3, B.part, B.part, L.v, L.ndof, 8);
        this.mv(enc, L, L.v, L.w); this.vec(enc, 4, L.iD, L.iD, L.w, L.ndof);
        this.dot(enc, L.w, L.v, L.ndof, 9); this.vec(enc, 0, L.w, L.w, L.v, L.ndof);
      }
      this.run(enc, "scal", [B.sc], [1, 3, 9, 16 + l], 0);
    });
    this.submit(enc);
    // the coarsest level, inverted on the CPU (it is small)
    const C = this.L[this.L.length - 1], lv = this.m.mg[this.m.mg.length - 1], A = await this.readF32(C.A, 243 * C.nN);
    C.M && this.dev.queue.writeBuffer(C.M, 0, invertStencil(A, lv.nb, C.nN));
  }
  /* One W-cycle on level l: x ~ A^-1 b. */
  vcycle(enc, l, b, x) {
    const L = this.L[l], S = this.S;
    if (l === this.L.length - 1) { this.run(enc, "dense", [L.M, b, x], [L.ndof], L.ndof); return; }
    this.smooth(enc, l, b, x, true);
    this.mv(enc, L, x, L.t);
    const Cn = this.L[l + 1];
    this.run(enc, "rest", [L.chw, b, L.t, L.fr, Cn.r], [Cn.nN, 0, 0, L.off], Cn.nN);
    this.vcycle(enc, l + 1, Cn.r, Cn.x);
    if (S.GAMMA > 1 && l + 2 < this.L.length && l < this.wLevels) {
      // second coarse correction (W-cycle): on the residual left by the first, into its own buffers
      this.mv(enc, Cn, Cn.x, Cn.t); this.vec(enc, 1, Cn.r, Cn.t, Cn.bc, Cn.ndof);
      this.vcycle(enc, l + 1, Cn.bc, Cn.e);
      this.vec(enc, 8, Cn.e, Cn.e, Cn.x, Cn.ndof);
    }
    this.run(enc, "prol", [L.ppw, Cn.x, L.fr, x], [L.nN], L.nN);
    this.smooth(enc, l, b, x, false);
  }
  smooth(enc, l, b, x, zero) {
    const L = this.L[l], S = this.S, k = (step, z) => this.run(enc, "cheb", [L.iD, b, L.t, x, L.dl, this.B.sc], [L.ndof, 16 + l, step, z ? 1 : 0, 0, S.CHEB_LO], L.ndof);
    if (!zero) this.mv(enc, L, x, L.t);
    k(0, zero);
    for (let s = 1; s < S.CHEB; s++) { this.mv(enc, L, x, L.t); k(s, false); }
  }
  /* Multigrid-preconditioned CG for load case k, warm started from its last solution; returns the iterations.
     sc: 0 |f|^2, 1 |r|^2, 2 rz, 3 pq, 4 alpha, 5 beta, 6 rz2, 7 breakdown. Takes the same iterations as the CPU at the
     same tolerance; single precision puts a floor of about 3e-5 on the displacements' relative error, so tolerances
     below 1e-5 gain nothing. */
  async solve(k, tol = 1e-5, maxit = 400) {
    tol = Math.max(tol, 1e-5);
    const L = this.L[0], n = L.ndof, { r, z, p, q } = this.W, u = this.U[k], f = this.F[k], B = this.B;
    let enc = this.begin();
    this.vec(enc, 4, L.fr, L.fr, u, n);                    // held dofs to zero
    this.mv(enc, L, u, q);
    this.vec(enc, 6, f, L.fr, q, n); this.vec(enc, 0, q, q, r, n);   // r = f free - A u
    this.vec(enc, 5, f, L.fr, z, n); this.dot(enc, z, z, n, 0); this.dot(enc, r, r, n, 1);
    this.submit(enc);
    const s0 = await this.readF32(B.sc, 8), bn = Math.sqrt(s0[0]) || 1;
    if (Math.sqrt(s0[1]) <= tol * bn) return 0;
    enc = this.begin();
    this.vcycle(enc, 0, r, z); this.vec(enc, 0, z, z, p, n); this.dot(enc, r, z, n, 2);
    this.submit(enc);
    let it = 0;
    while (it < maxit) {
      // a few iterations per submission, then one look at the residual (each look stalls the GPU for a round trip);
      // an iteration past convergence only refines the answer
      const nb = Math.min(this.batch, maxit - it);
      enc = this.begin();
      for (let b = 0; b < nb; b++) {
        this.mv(enc, L, p, q); this.dot(enc, p, q, n, 3); this.run(enc, "scal", [B.sc], [1, 0], 0);
        this.run(enc, "cgu", [p, q, u, r, B.sc], [n, 0, 4], n);
        this.dot(enc, r, r, n, 1);
        this.vcycle(enc, 0, r, z); this.dot(enc, r, z, n, 6); this.run(enc, "scal", [B.sc], [1, 1], 0);
        this.vec(enc, 7, z, z, p, n, 5);                   // p = z + beta p
      }
      this.submit(enc);
      it += nb;
      const s = await this.readF32(B.sc, 8);
      if (s[7] > 0 || Math.sqrt(s[1]) <= tol * bn) break;
    }
    return it;
  }
  async energy(k) {
    const m = this.m, enc = this.begin();
    this.run(enc, "sed", [this.B.en, this.U[k], this.B.ce], [m.nact, 0, 0, 0, 0, m.h], m.nact);
    this.submit(enc);
    return Float64Array.from(await this.readF32(this.B.ce, m.nact));
  }
  async readU(k) { return Float64Array.from(await this.readF32(this.U[k], this.m.ndof)); }
  destroy() { for (const b of this.bufs) b.destroy(); for (const u of this.ug.values()) u.destroy(); this.dev.destroy(); }
}

/* rows x k table (row-major) -> k x rows (slot-major), so that GPU threads on consecutive rows read consecutive words. */
const slotMajor = (a, k, rows) => { const o = new Int32Array(a.length); for (let i = 0; i < rows; i++) for (let s = 0; s < k; s++) o[s * rows + i] = a[k * i + s]; return o; };
/* The coarsest level's matrix (27-node stencil blocks) as a dense inverse, by Cholesky in double precision, with the
   same tiny-pivot guard as simp3d.js factorCoarse. */
function invertStencil(A, nb, nN) {
  const n = 3 * nN, M = new Float64Array(n * n);
  let dmax = 0;
  for (let i = 0; i < nN; i++) for (let o = 0; o < 27; o++) {
    const j = nb[27 * i + o]; if (j < 0) continue;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const v = A[9 * (27 * i + o) + 3 * r + c]; M[(3 * i + r) * n + 3 * j + c] = v; if (3 * i + r === 3 * j + c) dmax = Math.max(dmax, v); }
  }
  const eps = 1e-12 * dmax;
  for (let j = 0; j < n; j++) {               // L (lower) in place
    let d = M[j * n + j]; for (let k = 0; k < j; k++) d -= M[j * n + k] ** 2;
    d = Math.sqrt(d > eps ? d : Math.max(eps, 1e-300)); M[j * n + j] = d;
    for (let i = j + 1; i < n; i++) { let s = M[i * n + j]; for (let k = 0; k < j; k++) s -= M[i * n + k] * M[j * n + k]; M[i * n + j] = s / d; }
  }
  const out = new Float32Array(n * n), y = new Float64Array(n);
  for (let c = 0; c < n; c++) {               // column c of the inverse: L L^T x = e_c
    for (let i = 0; i < n; i++) { let s = i === c ? 1 : 0; for (let k = 0; k < i; k++) s -= M[i * n + k] * y[k]; y[i] = s / M[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= M[k * n + i] * y[k]; y[i] = s / M[i * n + i]; }
    for (let i = 0; i < n; i++) out[i * n + c] = y[i];
  }
  return out;
}
