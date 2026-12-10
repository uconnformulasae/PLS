/* The holes of a CAD body, and the body fitted to the part's pickups by them.

   findHoles(tris)        the round bores of a triangle mesh (9 numbers per triangle, any units): every patch of
                          triangles that bends smoothly round one axis, faces it from outside (a hole, not a boss)
                          and goes most of the way round; coaxial bores of one size (a clevis's two ears) are one
                          hole, its centre between them. -> [{c, a, d, len, n, parts}] (centre, unit axis, diameter,
                          length, triangles, the centres of the bores it is made of), largest first.
   fitHoles(pickups, holes, w)
                          the rotation R (3x3 rows, may be a mirror) and offset t that put the holes on the pickups:
                          every way three (or two) pickups' spacing matches three (two) holes' is tried, the one that
                          lands most pickups on a hole of the pickup's size, closest, wins, then all the matched pairs
                          refine it. w: the part's pin axis (car axes), which the holes' axis is turned to when two
                          points leave the turn about their line open. -> {R, t, pairs: {pickup: hole index}, rms, mirror}
                          or null. */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const apply = (R, t, p) => [dot(R[0], p) + t[0], dot(R[1], p) + t[1], dot(R[2], p) + t[2]];
export const turn = (R, v) => [dot(R[0], v), dot(R[1], v), dot(R[2], v)];
const det3 = (R) => dot(R[0], cross(R[1], R[2]));

/* Eigenvalues (ascending) and eigenvectors (columns as rows of V) of a symmetric matrix, by Jacobi rotations. */
export function eigSym(A0) {
  const n = A0.length, A = A0.map((r) => r.slice()), V = A.map((_, i) => A.map((_, j) => +(i === j)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-300) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  const idx = A.map((_, i) => i).sort((a, b) => A[a][a] - A[b][b]);
  return { val: idx.map((i) => A[i][i]), vec: idx.map((i) => V.map((r) => r[i])) };
}

export function findHoles(tris) {
  const nt = tris.length / 9; if (!nt) return [];
  // weld the vertices (a body's faces are tessellated apart; a bore is one face, so its triangles share vertices)
  let ext = 0; for (let i = 0; i < tris.length; i++) ext = Math.max(ext, Math.abs(tris[i]));
  const eps = Math.max(1e-9, ext * 2e-6), key = new Map(), V = [], T = new Int32Array(3 * nt);
  for (let v = 0; v < 3 * nt; v++) {
    const x = tris[3 * v], y = tris[3 * v + 1], z = tris[3 * v + 2], k = `${Math.round(x / eps)},${Math.round(y / eps)},${Math.round(z / eps)}`;
    let id = key.get(k); if (id === undefined) { id = V.length; key.set(k, id); V.push([x, y, z]); }
    T[v] = id;
  }
  // normals, turned outward if the body is inside out (negative volume)
  const N = [], A = new Float64Array(nt), C = [];
  let vol = 0;
  for (let t = 0; t < nt; t++) {
    const a = V[T[3 * t]], b = V[T[3 * t + 1]], c = V[T[3 * t + 2]], n = cross(sub(b, a), sub(c, a));
    vol += dot(a, cross(b, c)); A[t] = len(n) / 2; N.push(A[t] > 0 ? mul(n, 0.5 / A[t]) : [0, 0, 0]); C.push(mul(add(add(a, b), c), 1 / 3));
  }
  if (vol < 0) for (const n of N) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
  // neighbours across shared edges
  const edges = new Map();
  for (let t = 0; t < nt; t++) for (let e = 0; e < 3; e++) {
    const i = T[3 * t + e], j = T[3 * t + (e + 1) % 3], k = i < j ? `${i}_${j}` : `${j}_${i}`;
    (edges.get(k) || edges.set(k, []).get(k)).push(t);
  }
  const nb = Array.from({ length: nt }, () => []);
  for (const ts of edges.values()) if (ts.length === 2) { nb[ts[0]].push(ts[1]); nb[ts[1]].push(ts[0]); }
  // patches that bend smoothly (a coarse bore's facets are up to ~45 degrees apart; a face meeting it is 90)
  const seen = new Uint8Array(nt), out = [];
  for (let s = 0; s < nt; s++) {
    if (seen[s] || !A[s]) continue;
    const patch = [s]; seen[s] = 1;
    for (let q = 0; q < patch.length; q++) for (const u of nb[patch[q]]) if (!seen[u] && A[u] && dot(N[patch[q]], N[u]) > 0.6) { seen[u] = 1; patch.push(u); }
    if (patch.length < 6) continue;
    const h = cylinder(patch, N, A, C, V, T);
    if (h) out.push(h);
  }
  // coaxial bores of one size are one hole (a clevis, a bore split by a groove)
  const holes = [];
  for (const h of out.sort((a, b) => b.d - a.d)) {
    const m = holes.find((g) => Math.abs(dot(g.a, h.a)) > 0.98 && Math.abs(g.d - h.d) < 0.06 * g.d + 1e-9 && len(cross(sub(h.c, g.c), g.a)) < 0.1 * g.d);
    if (!m) { h.parts = [h.c.slice()]; holes.push(h); continue; }
    m.parts.push(h.c.slice());
    const s = dot(sub(h.c, m.c), m.a), lo = Math.min(-m.len / 2, s - h.len / 2), hi = Math.max(m.len / 2, s + h.len / 2);
    m.c = add(m.c, mul(m.a, (lo + hi) / 2)); m.len = hi - lo; m.n += h.n;
  }
  return holes;
}

/* One smooth patch as a bore: axis (the direction its normals are all square to), circle, faces the axis, goes round. */
function cylinder(patch, N, A, C, V, T) {
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const t of patch) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += A[t] * N[t][i] * N[t][j];
  const e = eigSym(S), tr = e.val[0] + e.val[1] + e.val[2];
  if (!(tr > 0) || e.val[0] / tr > 0.03 || e.val[1] / tr < 0.2) return null;   // normals square to one axis, and spread round it
  const a = unit(e.vec[0]), u = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])), v = cross(a, u);
  // the circle through the patch's vertices, square to the axis (algebraic fit)
  const vs = [...new Set(patch.flatMap((t) => [T[3 * t], T[3 * t + 1], T[3 * t + 2]]))].map((i) => V[i]);
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const p of vs) { const x = dot(p, u), y = dot(p, v), r = [x, y, 1], z = -(x * x + y * y); for (let i = 0; i < 3; i++) { b[i] += r[i] * z; for (let j = 0; j < 3; j++) M[i][j] += r[i] * r[j]; } }
  const s = solve3(M, b); if (!s) return null;
  const cx = -s[0] / 2, cy = -s[1] / 2, r = Math.sqrt(Math.max(0, cx * cx + cy * cy - s[2]));
  if (!(r > 0)) return null;
  let err = 0; const ang = [], ax = [];
  for (const p of vs) { const x = dot(p, u) - cx, y = dot(p, v) - cy; err += (Math.hypot(x, y) - r) ** 2; ang.push(Math.atan2(y, x)); ax.push(dot(p, a)); }
  if (Math.sqrt(err / vs.length) > 0.04 * r) return null;
  // goes most of the way round (no gap over 100 degrees between its vertices)
  ang.sort((p, q) => p - q); let gap = 2 * Math.PI - (ang[ang.length - 1] - ang[0]);
  for (let i = 1; i < ang.length; i++) gap = Math.max(gap, ang[i] - ang[i - 1]);
  if (gap > (100 * Math.PI) / 180) return null;
  // a hole: its faces look in toward the axis (a boss's look out)
  let inward = 0, tot = 0;
  for (const t of patch) { const x = dot(C[t], u) - cx, y = dot(C[t], v) - cy, rv = add(mul(u, x), mul(v, y)); tot += A[t]; if (dot(N[t], rv) < 0) inward += A[t]; }
  if (inward < 0.8 * tot) return null;
  // the exact cylinder: a CAD tessellation's vertices lie on the true surface, so a least-squares fit of the axis
  // (point and tilt) and radius to them recovers the model's bore (an upright's 1.5 degree bearing axis, a press-fit
  // size), where the normals' axis is off by a degree or two on a coarse mesh
  const f = refine(vs.map((p) => [dot(p, u), dot(p, v), dot(p, a)]), [cx, cy, 0, 0, r]);
  let ax3 = a, O = add(mul(u, cx), mul(v, cy)), R = r;
  if (f) { const l = Math.hypot(f[2], f[3], 1); ax3 = unit(add(add(mul(u, f[2] / l), mul(v, f[3] / l)), mul(a, 1 / l))); O = add(mul(u, f[0]), mul(v, f[1])); R = f[4]; }
  const ts = vs.map((p) => dot(sub(p, O), ax3)), lo = Math.min(...ts), hi = Math.max(...ts);
  return { c: add(O, mul(ax3, (lo + hi) / 2)), a: ax3, d: 2 * R, len: hi - lo, n: patch.length };
}
/* Gauss-Newton on [x0, y0, tx, ty, r]: the axis through (x0, y0, 0) along (tx, ty, 1), radius r, to points q (local
   frame); the worst points (a fillet's, a chamfer's) are dropped and the fit repeated. null if it does not settle. */
function refine(q, P0) {
  const res = (P, p) => { const l = Math.hypot(P[2], P[3], 1), d = [P[2] / l, P[3] / l, 1 / l], w = [p[0] - P[0], p[1] - P[1], p[2]], t = w[0] * d[0] + w[1] * d[1] + w[2] * d[2]; return Math.hypot(w[0] - t * d[0], w[1] - t * d[1], w[2] - t * d[2]) - P[4]; };
  let P = P0.slice(), pts = q;
  for (let pass = 0; pass < 3; pass++) {
    if (pts.length < 8) return null;
    for (let it = 0; it < 15; it++) {
      const A = [0, 1, 2, 3, 4].map(() => [0, 0, 0, 0, 0, 0]);
      for (const p of pts) { const r0 = res(P, p), J = P.map((_, k) => { const Q = P.slice(); Q[k] += 1e-6; return (res(Q, p) - r0) / 1e-6; }); for (let i = 0; i < 5; i++) { A[i][5] -= J[i] * r0; for (let j = 0; j < 5; j++) A[i][j] += J[i] * J[j]; } }
      for (let c = 0; c < 5; c++) { let pv = c; for (let k = c + 1; k < 5; k++) if (Math.abs(A[k][c]) > Math.abs(A[pv][c])) pv = k; [A[c], A[pv]] = [A[pv], A[c]]; if (Math.abs(A[c][c]) < 1e-14) return null; for (let k = 0; k < 5; k++) if (k !== c) { const m = A[k][c] / A[c][c]; for (let j = c; j < 6; j++) A[k][j] -= m * A[c][j]; } }
      const dx = A.map((row, i) => row[5] / row[i]); P = P.map((v, i) => v + dx[i]);
      if (!P.every(Number.isFinite)) return null;
      if (Math.max(...dx.map(Math.abs)) < 1e-9) break;
    }
    const rs = pts.map((p) => Math.abs(res(P, p))), med = [...rs].sort((x, y) => x - y)[rs.length >> 1], keep = pts.filter((_, i) => rs[i] <= 4 * med + 2e-4 * P0[4]);
    if (keep.length === pts.length) break; pts = keep;
  }
  if (Math.hypot(P[2], P[3]) > 0.2 || Math.abs(P[4] - P0[4]) > 0.05 * P0[4]) return null;
  return P;
}

function solve3(A, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A); if (!Number.isFinite(D) || Math.abs(D) < 1e-300) return null;
  return [0, 1, 2].map((c) => det(A.map((row, i) => row.map((x, j) => (j === c ? b[i] : x)))) / D);
}

/* The best rotation (Horn's quaternion method) and offset taking points X onto Y; mirror: X reflected first. */
function rigid(X, Y, mirror) {
  const F = mirror ? [[1, 0, 0], [0, -1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const Xm = X.map((p) => turn(F, p)), cx = mul(Xm.reduce(add, [0, 0, 0]), 1 / X.length), cy = mul(Y.reduce(add, [0, 0, 0]), 1 / Y.length);
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  Xm.forEach((p, i) => { const a = sub(p, cx), b = sub(Y[i], cy); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += a[r] * b[c]; });
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const Nm = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
  const [w, x, y, z] = eigSym(Nm).vec[3];
  const Rq = [[w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z]];
  const R = Rq.map((row) => [0, 1, 2].map((c) => row[0] * F[0][c] + row[1] * F[1][c] + row[2] * F[2][c]));
  return { R, t: sub(cy, turn(R, mul(X.reduce(add, [0, 0, 0]), 1 / X.length))) };
}

/* Rotation taking the frame (e1 along p, e2 the part of q square to it) onto (f1 along P, f2 the part of Q square). */
function frameTurn(p, q, P, Q, mirror) {
  const e1 = unit(p), e2 = unit(sub(q, mul(e1, dot(q, e1)))), e3 = cross(e1, e2);
  const f1 = unit(P), f2 = unit(sub(Q, mul(f1, dot(Q, f1)))), f3 = mul(cross(f1, f2), mirror ? -1 : 1);
  if (!len(e2) || !len(f2) || !Number.isFinite(e2[0] + f2[0])) return null;
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => f1[r] * e1[c] + f2[r] * e2[c] + f3[r] * e3[c]));
}

export function fitHoles(pickups, holes, w = [0, 0, 1]) {
  if (!holes.length || !pickups.length) return null;
  const bored = pickups.filter((p) => (p.hole_mm || 0) > 0), P = bored.length >= 2 ? bored : pickups;
  const H = holes.slice(0, 16), X = P.map((p) => p.p_mm), span = Math.max(1, ...X.flatMap((a) => X.map((b) => len(sub(a, b)))));
  const tolOf = (dist) => Math.max(2, 0.08 * dist), near = Math.max(3, 0.06 * span);
  const sizeOff = (p, h) => (p.hole_mm > 0 ? Math.abs(h.d - p.hole_mm) / Math.max(p.hole_mm, h.d) : 0);
  // a pose's score: pickups on a hole (each hole used once, nearest first), then how close, then the sizes
  const score = (R, t, mirror) => {
    const at = H.map((h) => apply(R, t, h.c)), cand = [];
    P.forEach((p, i) => at.forEach((c, j) => { const d = len(sub(c, p.p_mm)); if (d < near) cand.push([d, i, j]); }));
    cand.sort((a, b) => a[0] - b[0]);
    const pi = new Set(), hj = new Set(), pairs = {}; let ss = 0, so = 0;
    for (const [d, i, j] of cand) { if (pi.has(i) || hj.has(j)) continue; pi.add(i); hj.add(j); pairs[P[i].name] = j; ss += d * d; so += sizeOff(P[i], H[j]); }
    const m = pi.size, rms = m ? Math.sqrt(ss / m) : Infinity;
    return { R, t, pairs, m, rms, mirror, s: 1000 * m - rms / near - 3 * so - (mirror ? 0.5 : 0) };
  };
  let best = null; const keep = (c) => { if (c && (!best || c.s > best.s)) best = c; };
  const ok = (a, b) => Math.abs(a - b) < tolOf(Math.max(a, b));
  const seed = (Xs, Ys) => { for (const mirror of [false, true]) { const f = rigid(Xs, Ys, mirror); keep(score(f.R, f.t, mirror)); } };
  // three pickups that span a plane, against every three holes spaced alike
  const trip = [];
  for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) for (let c = b + 1; c < P.length; c++)
    if (len(cross(sub(X[b], X[a]), sub(X[c], X[a]))) > 0.05 * span * span) trip.push([a, b, c]);
  for (const [a, b, c] of trip.slice(0, 10)) {
    const dab = len(sub(X[a], X[b])), dbc = len(sub(X[b], X[c])), dac = len(sub(X[a], X[c]));
    for (let i = 0; i < H.length; i++) for (let j = 0; j < H.length; j++) {
      if (j === i || !ok(len(sub(H[i].c, H[j].c)), dab)) continue;
      for (let k = 0; k < H.length; k++) if (k !== i && k !== j && ok(len(sub(H[j].c, H[k].c)), dbc) && ok(len(sub(H[i].c, H[k].c)), dac)) seed([H[i].c, H[j].c, H[k].c], [X[a], X[b], X[c]]);
    }
  }
  // two pickups (or all in a line): their line, and the holes' axis turned to the pin axis
  if (!best || best.m < Math.min(3, P.length)) {
    for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) {
      const dab = len(sub(X[a], X[b]));
      for (let i = 0; i < H.length; i++) for (let j = 0; j < H.length; j++) {
        if (j === i || !ok(len(sub(H[i].c, H[j].c)), dab)) continue;
        for (const mirror of [false, true]) for (const sgn of [1, -1]) {
          const R = frameTurn(sub(H[j].c, H[i].c), H[i].a, sub(X[b], X[a]), mul(w, sgn), mirror); if (!R) continue;
          const mid = mul(add(H[i].c, H[j].c), 0.5), t = sub(mul(add(X[a], X[b]), 0.5), turn(R, mid));
          keep(score(R, t, mirror));
        }
      }
    }
  }
  // one pickup: the hole of its size, axis to the pin axis
  if (!best) {
    const p = P[0], j = H.map((h, k) => [sizeOff(p, h), k]).sort((x, y) => x[0] - y[0])[0][1];
    const R = frameTurn(H[j].a, Math.abs(H[j].a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], w, Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], false);
    if (R) keep(score(R, sub(p.p_mm, turn(R, H[j].c)), false));
  }
  if (!best || !best.m) return null;
  // refine on every matched pair (three or more that span a plane)
  const names = Object.keys(best.pairs);
  if (names.length >= 3) {
    const Xs = names.map((n) => H[best.pairs[n]].c), Ys = names.map((n) => P.find((p) => p.name === n).p_mm);
    const f = rigid(Xs, Ys, best.mirror), c = score(f.R, f.t, best.mirror);
    if (c.m >= best.m && c.rms <= best.rms + 1e-9) best = c;
  }
  return { R: best.R, t: best.t, pairs: best.pairs, rms: best.rms, matched: best.m, of: P.length, mirror: det3(best.R) < 0 };
}
