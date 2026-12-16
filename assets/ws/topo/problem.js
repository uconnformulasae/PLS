/* A part + a design space -> the voxel problem for simp3d.js.

   part   {frame: {origin_mm, axes (3 unit rows u, v, w)}, pickups: [{name, p_mm, boss_mm, role}], cases: [{name, loads: {pickup: {F, M}}}]}
          (assets/data/topology3d_<car>.json, from fsae_vd.topology.parts3d, or a custom part made in the workspace)
   space  {kind: "box", pad_mm, thick_mm}       a box around the pickups, along the part's frame; when the pickups lie in
                                                one plane (a rocker) and thick_mm is set, a plate that thick with the
                                                pins' bores (hole_mm) through it and a boss ring round each
          {kind: "cad", tris: Float32Array}     a closed CAD body (9 numbers per triangle, mm, car axes); a pickup's
                                                boss is the body's material around its pin (a ball is added only
                                                where the body does not reach the pickup); a pickup on one of the
                                                body's holes (axis, hole_mm, len_mm: core.js fitCad) uses that bore
   Pickups: "support" = held (every node inside its boss; on a plate held at two or more bolts, a bolt finer than the
   mesh is a pin on its axis), "load" = carries the case's force and moment (spread over
   the nodes inside its boss so they add up to it exactly), "boss" = kept solid, carries nothing, "off" = ignored.
   Every support and load boss is kept solid (passive) so the optimizer cannot cut a pickup off.
   extrude: one profile through the thickness along the frame's third axis (a part machined from plate; for the rocker
   that is the rocker axis). project: Heaviside projection with continuation (a solid / void result). */

export const local = (fr, p) => { const d = [p[0] - fr.origin_mm[0], p[1] - fr.origin_mm[1], p[2] - fr.origin_mm[2]]; return fr.axes.map((a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2]); };
export const world = (fr, q) => [0, 1, 2].map((k) => fr.origin_mm[k] + fr.axes[0][k] * q[0] + fr.axes[1][k] * q[1] + fr.axes[2][k] * q[2]);
const rot = (fr, v) => fr.axes.map((a) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]);   // car-axes vector -> local
const unit3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/* Which elements of the grid lie inside a closed triangle mesh (local mm): parity of crossings along +w through each
   column centre. Open or overlapping meshes give stripes; the caller reports how much of the grid came out solid. */
function voxelize(tris, g) {
  const { nx, ny, nz, h, lo } = g, cols = Array.from({ length: nx * ny }, () => []);
  for (let t = 0; t < tris.length; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5], cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;                       // edge-on to the ray
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - lo[0]) / h - 0.5)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - lo[0]) / h - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - lo[1]) / h - 0.5)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - lo[1]) / h - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      // tiny offset so a column through a shared edge or vertex is counted once
      const px = lo[0] + (i + 0.5) * h + 1e-7 * h, py = lo[1] + (j + 0.5) * h + 1.3e-7 * h;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      cols[i + nx * j].push(l1 * az + l2 * bz + l3 * cz);
    }
  }
  const mask = new Uint8Array(nx * ny * nz);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const z = cols[i + nx * j].sort((a, b) => a - b);
    for (let q = 0; q + 1 < z.length; q += 2) {
      const k0 = Math.max(0, Math.ceil((z[q] - lo[2]) / h - 0.5)), k1 = Math.min(nz - 1, Math.floor((z[q + 1] - lo[2]) / h - 0.5));
      for (let k = k0; k <= k1; k++) mask[i + nx * (j + ny * k)] = 1;
    }
  }
  return mask;
}

export function buildProblem({ part, space, caseIdx, targetElements = 8000, material, volfrac = 0.3, rmin = 1.5, member_mm = 0, extrude = false, project = true, frozen = [], sym = null, pull = null }) {
  const fr = part.frame, picks = part.pickups.filter((q) => q.role !== "off");
  if (!picks.some((q) => q.role === "support")) throw new Error("hold at least one pickup (role: support), or the part is free to fly away");
  const cases = (caseIdx || part.cases.map((_, i) => i)).map((i) => part.cases[i]).filter(Boolean);
  if (!cases.length) throw new Error("pick at least one load case");
  if (!picks.some((q) => q.role === "load")) throw new Error("no pickup carries a load (role: load)");
  const P = picks.map((q) => ({ ...q, q: local(fr, q.p_mm), r: Math.max(1, q.boss_mm || 8) }));
  /* A box around pickups that all lie in one plane (a rocker) is a plate of the given thickness, with the pins'
     bores through it: the part as it would be machined. */
  // (points of your own, placed on a face of the plate, do not decide whether it is a plate)
  const Pw = P.filter((p) => !p.yours).length ? P.filter((p) => !p.yours) : P;
  const wspan = Math.max(...Pw.map((p) => p.q[2])) - Math.min(...Pw.map((p) => p.q[2]));
  const slab = space.kind === "box" && +space.thick_mm > 0 && wspan < 0.5 * +space.thick_mm ? +space.thick_mm : 0;
  // ---- bounds (local mm)
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (p, r = 0) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - r); hi[k] = Math.max(hi[k], p[k] + r); } };
  let tris = null;
  if (space.kind === "cad") {
    if (!space.tris || !space.tris.length) throw new Error("import a CAD body for the design space first");
    tris = new Float32Array(space.tris.length);
    for (let t = 0; t < space.tris.length; t += 3) { const q = local(fr, [space.tris[t], space.tris[t + 1], space.tris[t + 2]]); tris[t] = q[0]; tris[t + 1] = q[1]; tris[t + 2] = q[2]; grow(q); }
    for (const p of P) grow(p.q, p.r);
  } else {
    const pad = Math.max(0, +space.pad_mm || 0), w = P.map((p) => p.q[2]);
    if (slab) {   // a plate: room around the pickups in its plane, the plate's thickness through it
      for (const p of P) grow([p.q[0], p.q[1], 0], p.r + pad);
      const wl = Pw.map((p) => p.q[2]), c = (Math.min(...wl) + Math.max(...wl)) / 2; lo[2] = c - slab / 2; hi[2] = c + slab / 2;
      // pickups in a line (a pedal, a lever) leave a strip too narrow to bend in: at least 35 % as wide as long
      for (const k of [0, 1]) { const want = 0.35 * (hi[1 - k] - lo[1 - k]); if (hi[k] - lo[k] < want) { const m = (hi[k] + lo[k]) / 2; lo[k] = m - want / 2; hi[k] = m + want / 2; } }
    } else {
      for (const p of P) grow(p.q, p.r + pad);
      const rmax = Math.max(...P.map((p) => p.r));
      for (let k = 0; k < 3; k++) if (hi[k] - lo[k] < 2 * rmax) { const c = (hi[k] + lo[k]) / 2; lo[k] = c - rmax; hi[k] = c + rmax; }   // a flat part still gets a boss's thickness
    }
  }
  const ext = [0, 1, 2].map((k) => hi[k] - lo[k]);
  // ---- grid: element size for about targetElements in the design space (one correction for a CAD body's fill);
  // a plate gets a whole number of elements through its thickness: three, or fewer for a large thin plate
  let h = Math.cbrt(ext[0] * ext[1] * ext[2] / targetElements), g, mask;
  if (slab) {
    const area = ext[0] * ext[1], layers = Math.max(3, Math.ceil(slab / h - 0.25));
    // a large thin plate (a swan neck) at three layers would be far over the mesh size: two, or one, through it
    const n = layers > 3 ? layers : [3, 2, 1].find((k) => area * k ** 3 / slab ** 2 <= 1.5 * targetElements) || 1;
    h = slab / n;
  }
  for (let pass = 0; pass < 2; pass++) {
    const n = ext.map((e, k) => Math.max(slab && k === 2 ? 1 : 2, Math.ceil(e / h - 1e-6)));
    g = { nx: n[0], ny: n[1], nz: n[2], h, lo: lo.map((v, k) => v - (n[k] * h - ext[k]) / 2) };
    mask = tris ? voxelize(tris, g) : new Uint8Array(g.nx * g.ny * g.nz).fill(1);
    if (slab) for (const p of P) {   // the pins' bores, through the plate
      const rh = (p.hole_mm || 0) / 2; if (rh < 0.6 * h) continue;
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
        if (Math.hypot(g.lo[0] + (i + 0.5) * h - p.q[0], g.lo[1] + (j + 0.5) * h - p.q[1]) > rh) continue;
        for (let k = 0; k < g.nz; k++) mask[i + g.nx * (j + g.ny * k)] = 0;
      }
    }
    let cnt = 0; for (const v of mask) cnt += v;
    if (!tris || pass || !cnt) break;
    const fill = cnt / mask.length;
    h = Math.cbrt(ext[0] * ext[1] * ext[2] * fill / targetElements);
  }
  const { nx, ny, nz } = g, ne = nx * ny * nz;
  const cad = tris ? mask.reduce((a, v) => a + v, 0) : null;
  /* ---- passive solids: every pickup's boss.
     Box: a ball of the boss radius around the pickup, added to the design space.
     CAD: the body's own material within the boss radius of the pickup's pin (a cylinder along the frame's third axis,
     2 radii each way), so the body's bores and the gap of a clevis stay empty and the boss is the lug around the pin;
     a ball as for the box only where the body does not reach the pickup. */
  const passive = new Int8Array(ne), ctr = (i, j, k) => [g.lo[0] + (i + 0.5) * h, g.lo[1] + (j + 0.5) * h, g.lo[2] + (k + 0.5) * h];
  const cadMask = tris ? mask.slice() : null, bossEls = {};
  const range = (p, r, rz) => [0, 1, 2].map((d) => { const n = [nx, ny, nz][d], rr = d === 2 ? rz : r; return [Math.max(0, Math.floor((p.q[d] - rr - g.lo[d]) / h)), Math.min(n - 1, Math.floor((p.q[d] + rr - g.lo[d]) / h))]; });
  for (const p of P) {
    let r = p.r; const els = [];
    if (cadMask) {
      /* A pickup on one of the body's own holes (holes.js) has the hole's axis, size and length: the boss is the
         body's material round that bore, its whole length, and the pin bears on the bore's wall (p.ring). */
      const ax = p.axis ? unit3(rot(fr, p.axis)) : [0, 0, 1], rh = p.axis ? (p.hole_mm || 0) / 2 : 0;
      if (rh) r = p.r = Math.max(r, rh + Math.max(2, 0.5 * rh, 1.5 * h));
      const half = p.axis && p.len_mm ? p.len_mm / 2 + 0.75 * h : 2 * r, reach = Math.hypot(r, half), ring = [];
      const [[i0, i1], [j0, j1], [k0, k1]] = range(p, reach, reach);
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const e = i + nx * (j + ny * k); if (!cadMask[e]) continue;
        const c = ctr(i, j, k), d = [c[0] - p.q[0], c[1] - p.q[1], c[2] - p.q[2]], along = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
        const rad = Math.hypot(d[0] - along * ax[0], d[1] - along * ax[1], d[2] - along * ax[2]);
        if (rad <= Math.max(r, 0.75 * h) && Math.abs(along) <= half) { els.push(e); if (rh >= 0.6 * h && rad <= rh + 1.5 * h) ring.push(e); }
      }
      if (ring.length) p.ring = ring;
    }
    if (slab) {
      const rh = (p.hole_mm || 0) / 2 >= 0.6 * h ? (p.hole_mm || 0) / 2 : 0, ring = [];
      for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const c = ctr(i, j, k), d = Math.hypot(c[0] - p.q[0], c[1] - p.q[1]);
        if (d > rh && d <= Math.max(r, rh + 0.75 * h)) { els.push(i + nx * (j + ny * k)); if (d <= rh + 1.01 * h) ring.push(els[els.length - 1]); }
      }
      p.ring = ring.length ? ring : els; p.onCad = els.length > 0;
    } else p.onCad = els.length > 0;
    if (!els.length) {
      const [[i0, i1], [j0, j1], [k0, k1]] = range(p, r, r);
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = ctr(i, j, k);
        if (Math.hypot(c[0] - p.q[0], c[1] - p.q[1], c[2] - p.q[2]) <= Math.max(r, 0.75 * h)) els.push(i + nx * (j + ny * k));
      }
      if (!els.length) { const i = Math.min(nx - 1, Math.max(0, Math.floor((p.q[0] - g.lo[0]) / h))), j = Math.min(ny - 1, Math.max(0, Math.floor((p.q[1] - g.lo[1]) / h))), k = Math.min(nz - 1, Math.max(0, Math.floor((p.q[2] - g.lo[2]) / h))); els.push(i + nx * (j + ny * k)); }
    }
    for (const e of els) { mask[e] = 1; passive[e] = 1; }
    bossEls[p.name] = els;
  }
  // ---- nodes of the design space, and each pickup's nodes
  const nnx = nx + 1, nny = ny + 1, nn = nnx * nny * (nz + 1), onNode = new Uint8Array(nn);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (mask[i + nx * (j + ny * k)])
    for (let c = 0; c < 8; c++) onNode[(i + (c & 1)) + nnx * ((j + ((c >> 1) & 1)) + nny * (k + (c >> 2)))] = 1;
  const nodePos = (n) => [g.lo[0] + (n % nnx) * h, g.lo[1] + (Math.floor(n / nnx) % nny) * h, g.lo[2] + Math.floor(n / (nnx * nny)) * h];
  const nodesOf = (p) => {
    if (p.onCad) {
      const set = new Set();
      for (const e of p.ring || bossEls[p.name]) { const i = e % nx, j = Math.floor(e / nx) % ny, k = Math.floor(e / (nx * ny)); for (let c = 0; c < 8; c++) set.add((i + (c & 1)) + nnx * ((j + ((c >> 1) & 1)) + nny * (k + (c >> 2)))); }
      return [...set];
    }
    const out = [], r = Math.max(p.r, 0.9 * h);
    const i0 = Math.max(0, Math.floor((p.q[0] - r - g.lo[0]) / h)), i1 = Math.min(nx, Math.ceil((p.q[0] + r - g.lo[0]) / h));
    const j0 = Math.max(0, Math.floor((p.q[1] - r - g.lo[1]) / h)), j1 = Math.min(ny, Math.ceil((p.q[1] + r - g.lo[1]) / h));
    const k0 = Math.max(0, Math.floor((p.q[2] - r - g.lo[2]) / h)), k1 = Math.min(nz, Math.ceil((p.q[2] + r - g.lo[2]) / h));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const n = i + nnx * (j + nny * k); if (!onNode[n]) continue;
      const x = nodePos(n); if (Math.hypot(x[0] - p.q[0], x[1] - p.q[1], x[2] - p.q[2]) <= r) out.push(n);
    }
    return out;
  };
  const fixed = new Uint8Array(3 * nn), sets = {};
  for (const p of P) sets[p.name] = nodesOf(p);
  /* A plate held at two or more bolts: a bolt whose bore is finer than the mesh (not cut) is a pin on its axis (the
     node column nearest it, free to turn about it), so the bolts work together. Held over its whole boss instead, one
     bolt could carry every moment by itself and leave the others' bosses as islands (a swan neck's frame mounts). */
  const bolted = P.filter((p) => p.role === "support" && (p.hole_mm || 0) > 0);
  const pins = new Set(slab && bolted.length >= 2 ? bolted.filter((p) => p.hole_mm / 2 < 0.6 * h).map((p) => p.name) : []);
  for (const p of P) if (p.role === "support") {
    let ns = sets[p.name];
    if (pins.has(p.name)) {
      const i = Math.min(nx, Math.max(0, Math.round((p.q[0] - g.lo[0]) / h))), j = Math.min(ny, Math.max(0, Math.round((p.q[1] - g.lo[1]) / h))), col = [];
      for (let k = 0; k <= nz; k++) { const n = i + nnx * (j + nny * k); if (onNode[n]) col.push(n); }
      if (col.length) ns = col; else pins.delete(p.name);
    }
    for (const n of ns) fixed[3 * n] = fixed[3 * n + 1] = fixed[3 * n + 2] = 1;
  }
  // ---- loads: force spread evenly, moment as forces w x r with w = J^-1 M (J the nodes' polar inertia) - exact sums
  const loads = cases.map((c) => {
    const f = new Float64Array(3 * nn);
    for (const p of P) {
      if (p.role !== "load") continue;
      const L = c.loads[p.name]; if (!L) continue;
      const ns = sets[p.name]; if (!ns.length) continue;
      const F = rot(fr, L.F || [0, 0, 0]), M = rot(fr, L.M || [0, 0, 0]);
      const X = ns.map((n) => nodePos(n).map((v) => v / 1e3)), cg = [0, 1, 2].map((k) => X.reduce((s, x) => s + x[k], 0) / X.length);
      const R = X.map((x) => [x[0] - cg[0], x[1] - cg[1], x[2] - cg[2]]);
      let w = [0, 0, 0];
      if (M.some((v) => Math.abs(v) > 1e-9) && R.length > 2) {
        const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (const r of R) { const rr = r[0] * r[0] + r[1] * r[1] + r[2] * r[2]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) J[a][b] += (a === b ? rr : 0) - r[a] * r[b]; }
        w = solve3(J, M);
      }
      ns.forEach((n, t) => {
        const r = R[t], fw = [w[1] * r[2] - w[2] * r[1], w[2] * r[0] - w[0] * r[2], w[0] * r[1] - w[1] * r[0]];
        for (let d = 0; d < 3; d++) f[3 * n + d] += F[d] / ns.length + fw[d];
      });
    }
    return f;
  });
  /* ---- regions placed by hand (manufacturing controls): keep = solid, empty = void (room for a bolt head, a tool, a
     neighbouring part), within the design space. A ball {shape: "ball", c_mm (car axes), r_mm} or a box along the part's
     axes {shape: "box", c_mm, size_mm: [u, v, w]}. The bosses round the pickups stay solid whatever an empty region says. */
  let frozenEls = 0;
  for (const z of frozen || []) {
    if (!z || !z.c_mm) continue;
    const c = local(fr, z.c_mm), r = Math.max(0, +z.r_mm || 0), sz = (z.size_mm || [0, 0, 0]).map((v) => Math.max(0, +v || 0) / 2);
    const inside = z.shape === "box" ? (p) => [0, 1, 2].every((d) => Math.abs(p[d] - c[d]) <= sz[d]) : (p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) <= r;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const e = i + nx * (j + ny * k); if (!mask[e] || !inside(ctr(i, j, k))) continue;
      if (z.kind === "empty") { if (passive[e] !== 1) { passive[e] = -1; frozenEls++; } } else if (passive[e] !== 1) { passive[e] = 1; frozenEls++; }
    }
  }
  let nact = 0, npas = 0; for (let e = 0; e < ne; e++) if (mask[e]) { nact++; if (passive[e] === 1) npas++; }
  // the bosses are kept whatever the volume fraction: too little left for the members leaves them grey and cut off
  const bossFrac = npas / Math.max(1, nact), least = Math.ceil((bossFrac + 0.06) * 100) / 100;
  if (volfrac < least) throw new Error(`the pickups' bosses alone are ${(100 * bossFrac).toFixed(0)} % of this design space: keep at least ${(100 * least).toFixed(0)} % (or make the room around the pickups smaller)`);
  const spec = { nx, ny, nz, h: h / 1e3, mask, passive, fixed, loads, E: material.E_GPa * 1e9, nu: material.nu, volfrac, minVolfrac: least, rmin: member_mm > 0 ? Math.max(1.1, member_mm / (2 * h)) : rmin, penal: 3, move: 0.1,
    extrude: extrude ? 2 : null, project, sym: sym || null, pull: pull && [0, 1, 2].includes(+pull.axis) ? { axis: +pull.axis, dir: +pull.dir || 0 } : null };
  // a symmetry plane where the pickups are not mirror images of each other: the mirrored members have nothing to carry
  const symOff = [0, 1, 2].filter((d) => sym?.[d] && !(extrude && d === 2)).filter((d) => {
    const mid = g.lo[d] + [nx, ny, nz][d] * h / 2;
    return P.some((p) => !P.some((q) => Math.hypot(...[0, 1, 2].map((k) => (k === d ? 2 * mid - p.q[k] : p.q[k]) - q.q[k])) <= Math.max(2 * h, 0.5 * p.r)));
  }).map((d) => "uvw"[d]);
  const meta = { grid: { nx, ny, nz, h_mm: h, lo_mm: g.lo }, frame: fr, elements: nact, frozenEls, sym: sym || null, symOff, pull: spec.pull, rmin: spec.rmin, member_mm: 2 * spec.rmin * h, bossFrac, cadElements: cad, cases: cases.map((c) => c.name),
    extrude: !!extrude, slab: slab ? { lo: g.lo[2], hi: g.lo[2] + nz * h } : null,
    pickups: P.map((p) => ({ name: p.name, role: p.role, q: p.q, r: p.r, hole: slab && (p.hole_mm || 0) > 0 ? p.hole_mm / 2 : 0, pin: pins.has(p.name), nodes: sets[p.name].length, onCad: p.onCad })), rho: material.rho, yield_MPa: material.yield_MPa };
  const lonely = meta.pickups.filter((p) => (p.role === "support" || p.role === "load") && !p.nodes);
  if (lonely.length) throw new Error(`no grid nodes at ${lonely.map((p) => p.name).join(", ")}: make its boss bigger or the grid finer`);
  return { spec, meta };
}

function solve3(A, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A); if (Math.abs(D) < 1e-30) return [0, 0, 0];
  return [0, 1, 2].map((c) => det(A.map((row, i) => row.map((v, j) => (j === c ? b[i] : v)))) / D);
}
