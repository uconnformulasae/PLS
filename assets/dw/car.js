/* Drawings of a whole car: a full-car assembly (A0-17EV Full Car Model.SLDASM: 1,665 part instances, 17.5 million
   triangles) or any CAD file the size of a car.

   A machining drawing (assets/ws/topo/drawing.js prepare / sheets) welds the whole part into one mesh and looks for
   its holes: right for a bracket, far too much for a car (the tab runs out of memory). A car is drawn part by part
   instead, and only what the drawing needs is kept:
     1. every instance is placed in the car's axes (X forward, Y to the car's left, Z up from the ground), the nose
        found from the part names ("Front Upright", "Rear Wing", "Diff"...);
     2. its triangles go into a depth buffer of each view (side from the right with the nose to the right, top, front:
        the team's own three-view drawings, e.g. CT-15 IC 3 View Drawing Final.pdf);
     3. each part's edges are drawn where they show: its outline as seen in that view (silhouette), its sharp edges
        (over 40 degrees between faces) and its open edges, each kept only where the depth buffer says nothing is in
        front of it (hidden lines removed);
     4. the lines are joined into polylines and thinned to well under the line width at the drawing's scale;
     5. the car is measured: overall length, width and height, and from the tires wheelbase, front and rear track,
        tire size, ground clearance.
   The parts' triangles are dropped afterwards: the drawing keeps the lines and the measurements (a few MB).

   buildCar(asm, opt) -> car (see the end of the file), for drawing.js carSheets(). */

const TIRE = /hoosier|tire|tyre/i;
const RIM = /\bwheels?\b|\brims?\b|braid|keizer/i, NOT_RIM = /steer|speed|sensor|\bnut|stud|\bhub|spacer|bearing|tether|weight|cover|guard|chock|stand/i;
const FRONT = /front|nose|\bfw\b|steer|pedal|attenuator|bulkhead/i;
const REAR = /rear|\brw\b|\bdiff|sprocket|exhaust|muffler|engine|emrax|motor|accumulator|inverter/i;
/* Aerodynamic parts are often hidden in a full-car model (CT-15 IC: the rear wing); a complete drawing shows them.
   Jigs and fixtures stay hidden. */
const AERO = /wing|endplate|end plate|gurney|\bflap|airfoil|aerofoil|\belement|undertray|diffuser|sidepod|nosecone|nose cone/i, NOT_AERO = /jig|fixture|mou?ld|template|tool|test|plug|buck/i;
const CREASE = Math.cos((40 * Math.PI) / 180);
/* The views, as car axes [axis, sign] for u (right on the sheet), v (up) and w (toward the viewer). */
export const CAR_VIEWS = {
  side: { label: "SIDE (RIGHT)", uvw: [[0, 1], [2, 1], [1, -1]] },
  top: { label: "TOP", uvw: [[0, 1], [1, 1], [2, 1]] },
  front: { label: "FRONT", uvw: [[1, 1], [2, 1], [0, 1]] },
};
const tick = () => new Promise((r) => setTimeout(r, 0));

/* A list of meshes (STEP, STL, OBJ, glTF: [{positions, index, name}] in the file's units) as an assembly for buildCar. */
export function meshesAsAssembly(meshes) {
  const parts = new Map(), instances = [], EYE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  meshes.forEach((m, i) => {
    const P = m.positions, I = m.index, name = `${m.name || "body"} #${i + 1}`;
    let t = P;
    if (I) { t = new Float32Array(3 * I.length); for (let k = 0; k < I.length; k++) { t[3 * k] = P[3 * I[k]]; t[3 * k + 1] = P[3 * I[k] + 1]; t[3 * k + 2] = P[3 * I[k] + 2]; } }
    parts.set(name, t); instances.push({ name, file: "", M: EYE, hidden: false, suppressed: false });
  });
  return { parts, instances, assembly: false };
}

/* Is this assembly a car (rather than a part or a small assembly a machining drawing suits)? Its placed size, from
   each part's box: over 1.2 m, or over 2 million triangles. */
export function looksLikeCar(asm, mmPerUnit = 1000) {
  let tris = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], pb = new Map();
  for (const c of asm.instances) {
    if (c.hidden || c.suppressed || !asm.parts.has(c.name)) continue;
    const T = asm.parts.get(c.name); tris += T.length / 9;
    const b = pb.get(c.name) || pb.set(c.name, box(T)).get(c.name);
    for (const p of corners(b)) { const q = place3(p, c.M); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
  }
  return tris > 2e6 || Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * mmPerUnit > 1200;
}
function box(T) { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { const v = T[i + k]; if (v < b[k]) b[k] = v; if (v > b[3 + k]) b[3 + k] = v; } return b; }
const corners = (b) => { const o = []; for (let i = 0; i < 8; i++) o.push([b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]); return o; };
const place3 = (p, M) => [p[0] * M[0] + p[1] * M[4] + p[2] * M[8] + M[12], p[0] * M[1] + p[1] * M[5] + p[2] * M[9] + M[13], p[0] * M[2] + p[1] * M[6] + p[2] * M[10] + M[14]];

/* asm: {parts: Map(name -> Float32Array xyz triangles), instances: [{name, file, M, hidden, suppressed}]}.
   opt: mmPerUnit (1000: SolidWorks meters), up (model axis that points up: 1 for SolidWorks; default the smallest
   extent), nose (+1 / -1 along the length axis; default from the part names), res (depth-buffer pixels across the
   longest side, default 3000: about 1 mm on a car), onProgress(text). */
export async function buildCar(asm, opt = {}) {
  const k = opt.mmPerUnit ?? 1000, say = opt.onProgress || (() => {}), RES = opt.res || 3000, t0 = performance.now();
  const all = asm.instances.filter((c) => asm.parts.has(c.name) && !c.suppressed);
  if (!all.length) throw new Error("no part of the model has a mesh");
  // ---- car axes, from each part's box (cheap)
  const pbox = new Map(); for (const c of all) if (!pbox.has(c.name)) pbox.set(c.name, box(asm.parts.get(c.name)));
  const ab = all.map((c) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const p of corners(pbox.get(c.name))) { const q = place3(p, c.M); for (let j = 0; j < 3; j++) { b[j] = Math.min(b[j], q[j]); b[3 + j] = Math.max(b[3 + j], q[j]); } } return b; });
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  all.forEach((c, i) => { if (!c.hidden) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], ab[i][j]); hi[j] = Math.max(hi[j], ab[i][3 + j]); } });
  const ext = [0, 1, 2].map((j) => hi[j] - lo[j]);
  const up = opt.up ?? [0, 1, 2].reduce((a, b) => (ext[b] < ext[a] ? b : a));
  const [a1, a2] = [0, 1, 2].filter((j) => j !== up), la = ext[a1] >= ext[a2] ? a1 : a2;
  let nose = opt.nose, noseFrom = "set";
  if (!nose) {   // the mean position of the parts named front, against those named rear
    let fs = 0, fn = 0, rs = 0, rn = 0;
    all.forEach((c, i) => { if (c.hidden) return; const nm = `${c.name} ${String(c.file).split(/[\\/]/).pop()}`, x = (ab[i][la] + ab[i][3 + la]) / 2, f = FRONT.test(nm), r = REAR.test(nm); if (f && !r) { fs += x; fn++; } else if (r && !f) { rs += x; rn++; } });
    const mid = (lo[la] + hi[la]) / 2, fm = fn ? fs / fn : null, rm = rn ? rs / rn : null;
    nose = fm != null && rm != null ? (fm >= rm ? 1 : -1) : fm != null ? (fm >= mid ? 1 : -1) : rm != null ? (rm <= mid ? 1 : -1) : 1;
    noseFrom = fn + rn ? `the part names (${fn} front, ${rn} rear)` : "a guess (no part is named front or rear)";
  }
  // R: rows are the car's X (forward), Y (left), Z (up) in model axes
  const ex = [0, 0, 0], ez = [0, 0, 0]; ex[la] = nose; ez[up] = 1;
  const ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]], R = [ex, ey, ez];
  const affine = (M, off = [0, 0, 0]) => {   // part coords (file units) -> car mm: car_i = sum_j A[i][j] p_j + A[i][3]
    const A = [];
    for (let i = 0; i < 3; i++) { const r = []; for (let j = 0; j < 3; j++) r.push(k * (R[i][0] * M[4 * j] + R[i][1] * M[4 * j + 1] + R[i][2] * M[4 * j + 2])); r.push(k * (R[i][0] * M[12] + R[i][1] * M[13] + R[i][2] * M[14]) - off[i]); A.push(r); }
    return A;
  };
  let maxN = 0; for (const T of asm.parts.values()) maxN = Math.max(maxN, T.length);
  const S = new Float32Array(maxN);   // one instance's triangles in car mm
  const toCar = (T, A) => { const n = T.length; for (let v = 0; v < n; v += 3) { const x = T[v], y = T[v + 1], z = T[v + 2]; S[v] = A[0][0] * x + A[0][1] * y + A[0][2] * z + A[0][3]; S[v + 1] = A[1][0] * x + A[1][1] * y + A[1][2] * z + A[1][3]; S[v + 2] = A[2][0] * x + A[2][1] * y + A[2][2] * z + A[2][3]; } return n; };
  // ---- exact boxes in car axes (every instance, hidden too: a hidden tire still says where the wheel is)
  say("placing the parts"); await tick();
  const cb = [];
  for (let i = 0; i < all.length; i++) {
    const n = toCar(asm.parts.get(all[i].name), affine(all[i].M)), b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let v = 0; v < n; v += 3) for (let j = 0; j < 3; j++) { const q = S[v + j]; if (q < b[j]) b[j] = q; if (q > b[3 + j]) b[3 + j] = q; }
    cb.push(b); if (i % 200 === 199) await tick();
  }
  const ctr = (b, j) => (b[j] + b[3 + j]) / 2;
  const vis0 = all.map((c, i) => i).filter((i) => !all[i].hidden);
  const span = (ids, j) => [Math.min(...ids.map((i) => cb[i][j])), Math.max(...ids.map((i) => cb[i][3 + j]))];
  const X = span(vis0, 0), Y = span(vis0, 1), Ymid = (Y[0] + Y[1]) / 2;
  // ---- wheels: the tires (else the rims) in four corners
  const nm = (i) => `${all[i].name} ${String(all[i].file).split(/[\\/]/).pop()}`;
  let wheel = all.map((c, i) => i).filter((i) => TIRE.test(nm(i)));
  let wheelBy = "tires", wheelsFrom = "names";
  if (!wheel.length) { wheel = all.map((c, i) => i).filter((i) => RIM.test(nm(i)) && !NOT_RIM.test(nm(i))); wheelBy = "wheels"; }
  const corner = { FL: [], FR: [], RL: [], RR: [] }, KEYS = Object.keys(corner);
  if (wheel.length) {
    const wx = span(wheel, 0), xm = (wx[0] + wx[1]) / 2;
    for (const i of wheel) corner[(ctr(cb[i], 0) >= xm ? "F" : "R") + (ctr(cb[i], 1) >= Ymid ? "L" : "R")].push(i);
  }
  // every corner has a named tire (shown, or hidden: then drawn anyway, CT-15 EV's rear wheel) - else the tires are
  // not all separate, named parts (CT-17 EV: three are inside "15FCM Suspension") and are found from below, later
  const named = KEYS.every((key) => corner[key].length);
  const drawn = new Set(vis0), shown = [];
  let found = {};
  if (named) for (const key of KEYS) {
    const v = corner[key].filter((i) => !all[i].hidden);
    if (v.length) { found[key] = unite(v.map((i) => cb[i])); continue; }
    const b = unite(corner[key].map((i) => cb[i]));
    all.forEach((c, i) => { if (c.hidden && (TIRE.test(nm(i)) || (RIM.test(nm(i)) && !NOT_RIM.test(nm(i)))) && inside(cb[i], b, 30)) drawn.add(i); });
    found[key] = b; shown.push(key);
  }
  const aero = [];
  all.forEach((c, i) => { if (c.hidden && !drawn.has(i) && AERO.test(nm(i)) && !NOT_AERO.test(nm(i))) { drawn.add(i); aero.push(c.name); } });
  const Zlow = named ? Math.min(...KEYS.map((key) => found[key][2])) : Math.min(...[...drawn].map((i) => cb[i][2]));
  // parts entirely under the ground (a stray copy left in the model) are left out
  const under = named ? [...drawn].filter((i) => cb[i][5] < Zlow - 5) : [];
  for (const i of under) drawn.delete(i);
  const ids = [...drawn], O = [X[0], Ymid, Zlow];
  for (const i of ids) for (let j = 0; j < 3; j++) { cb[i][j] -= O[j]; cb[i][3 + j] -= O[j]; }
  for (const b of Object.values(found)) for (let j = 0; j < 3; j++) { b[j] -= O[j]; b[3 + j] -= O[j]; }
  const B = unite(ids.map((i) => cb[i]));
  // ---- depth buffers
  const ps = Math.max(B[3] - B[0], B[4] - B[1], B[5] - B[2]) / RES, PAD = 3, eps = 2 * ps;
  const V = {};
  for (const [name, def] of Object.entries(CAR_VIEWS)) {
    const [[au, su], [av, sv]] = def.uvw, uu = su > 0 ? [B[au], B[3 + au]] : [-B[3 + au], -B[au]], vv = sv > 0 ? [B[av], B[3 + av]] : [-B[3 + av], -B[av]];
    const W = Math.ceil((uu[1] - uu[0]) / ps) + 2 * PAD, H = Math.ceil((vv[1] - vv[0]) / ps) + 2 * PAD;
    V[name] = { ...def, ps, u0: uu[0] - PAD * ps, v0: vv[0] - PAD * ps, W, H, depth: new Float32Array(W * H).fill(-Infinity), seg: new Seg(), box: [uu[0], vv[0], uu[1], vv[1]] };
  }
  const views = Object.values(V);
  {   // the car from below (u = X, v = -Y, depth -Z), to find the tires on: not drawn
    const W = Math.ceil((B[3] - B[0]) / ps) + 2 * PAD, H = Math.ceil((B[4] - B[1]) / ps) + 2 * PAD;
    V.bottom = { uvw: [[0, 1], [1, -1], [2, -1]], ps, u0: B[0] - PAD * ps, v0: -B[4] - PAD * ps, W, H, depth: new Float32Array(W * H).fill(-Infinity) };
  }
  const uvw = (vw, x, y, z) => { const c = [x, y, z], [[a, sa], [b, sb], [w, sw]] = vw.uvw; return [sa * c[a], sb * c[b], sw * c[w]]; };
  let done = 0; const total = ids.reduce((s, i) => s + asm.parts.get(all[i].name).length / 9, 0);
  for (const i of ids) {
    const n = toCar(asm.parts.get(all[i].name), affine(all[i].M, O));
    for (const vw of views) raster(vw, S, n);
    raster(V.bottom, S, n);
    done += n / 9;
    if (done > (raster.next || 0)) { raster.next = done + 400000; say(`drawing the views: ${Math.round((100 * done) / total)}% of ${(total / 1e6).toFixed(1)} M triangles`); await tick(); }
  }
  raster.next = 0;
  if (!named) {
    say("finding the wheels"); await tick();
    const g = tiresFromBelow(V.bottom, B);
    if (Object.keys(g).length) { found = g; wheelsFrom = "shape"; }
  }
  const wb = Object.fromEntries(KEYS.map((key) => [key, found[key] || null])), tires = Object.values(wb).filter(Boolean);
  // the ground: under the tires (a model can have stands or blocks lower than its tires: CT-17 EV)
  const G = named || !tires.length ? 0 : Math.min(...tires.map((b) => b[2]));
  // ground clearance: the lowest point of the car that is not in a wheel (tire, rim, upright, brake: inside a wheel's
  // box, widened 40 mm), from the triangles themselves (a part's box can reach the ground). Anything standing on the
  // ground (within 3 mm of it, or below it: CT-15 IC's spaceframe file has two support blocks under the main hoop) and
  // 60 mm around it is not the car's clearance: those places are marked on a 10 mm grid, from the view from below.
  const inWheel = (x, y, z) => tires.some((t) => x > t[0] - 40 && x < t[3] + 40 && y > t[1] - 40 && y < t[4] + 40 && z < t[5] + 40);
  const grounded = new Set(), cell = (x, y) => Math.floor(x / 10) * 100000 + Math.floor(y / 10);
  { const bv = V.bottom; for (let j = 0; j < bv.H; j++) for (let i = 0; i < bv.W; i++) { const d = bv.depth[i + bv.W * j]; if (d === -Infinity || -d > G + 3) continue; const x = bv.u0 + (i + 0.5) * ps, y = -(bv.v0 + (j + 0.5) * ps); if (!inWheel(x, y, -d)) grounded.add(cell(x, y)); } }
  delete V.bottom;
  const nearGround = (x, y) => { const i = Math.floor(x / 10), j = Math.floor(y / 10); for (let a = i - 6; a <= i + 6; a++) for (let b = j - 6; b <= j + 6; b++) if (grounded.has(a * 100000 + b)) return true; return false; };
  let low = { z: Infinity, x: null, part: "" }, stands = new Set();
  // ---- edges, part by part (each part's edges found once, then drawn for each of its instances)
  const byPart = new Map(); for (const i of ids) { const p = all[i].name; (byPart.get(p) || byPart.set(p, []).get(p)).push(i); }
  let pi = 0, last = performance.now();
  for (const [p, inst] of byPart) {
    const T = asm.parts.get(p), E = edgesOf(T);
    for (const i of inst) {
      const A = affine(all[i].M, O), n = toCar(T, A);
      for (let v = 0; v < n; v += 3) {
        const z = S[v + 2]; if (z >= low.z || inWheel(S[v], S[v + 1], z)) continue;
        if (z < G + 3) { stands.add(all[i].name); continue; }
        if (!(grounded.size && nearGround(S[v], S[v + 1]))) low = { z, x: S[v], part: all[i].name };
      }
      for (const vw of views) {
        const [w, sw] = vw.uvw[2], d = [A[w][0] * sw, A[w][1] * sw, A[w][2] * sw];   // the view direction in the part's axes
        edgeLines(vw, E, S, d, ps, eps);
      }
    }
    pi++;
    if (performance.now() - last > 120) { last = performance.now(); say(`finding the visible edges: part ${pi} of ${byPart.size}`); await tick(); }
  }
  // ---- polylines
  const out = {};
  for (const [name, vw] of Object.entries(V)) {
    say(`joining the lines of the ${name} view`); await tick();
    out[name] = { label: vw.label, box: vw.box, ...polylines(vw.seg, Math.max(0.15, 0.3 * ps)) };
    vw.depth = null; vw.seg = null;
  }
  // ---- heights from the ground under the tires
  if (G) {
    for (const v of ["side", "front"]) { const P = out[v].pts; for (let q = 1; q < P.length; q += 2) P[q] -= G; out[v].box[1] -= G; out[v].box[3] -= G; }
    B[2] -= G; B[5] -= G; for (const b of tires) { b[2] -= G; b[5] -= G; }
    if (low.z < Infinity) low.z -= G;
  }
  // ---- measurements (car axes, mm, from the ground; X from the rear-most point, Y from the center)
  const cw = (key, j) => (wb[key] ? ctr(wb[key], j) : null), avg = (a, b) => (a != null && b != null ? (a + b) / 2 : a ?? b);
  const xF = avg(cw("FL", 0), cw("FR", 0)), xR = avg(cw("RL", 0), cw("RR", 0));
  const trF = cw("FL", 1) != null && cw("FR", 1) != null ? cw("FL", 1) - cw("FR", 1) : null, trR = cw("RL", 1) != null && cw("RR", 1) != null ? cw("RL", 1) - cw("RR", 1) : null;
  const tireD = tires.length ? Math.max(...tires.map((b) => b[5] - b[2])) : null;
  const clear = low.z < Infinity ? low.z : null, lowPart = low.part, clearanceX = low.x, onGround = [...stands];
  const dims = { length: B[3] - B[0], width: B[4] - B[1], height: B[5], below: B[2] < -1 ? -B[2] : 0, wheelbase: xF != null && xR != null && xF > xR ? xF - xR : null, trackF: trF, trackR: trR, tireD, clearance: clear, clearanceX, lowPart, onGround,
    axleF: xF, axleR: xR, wheels: wb, wheelBy, wheelsFrom };
  return {
    version: 1, made: new Date().toISOString(), units: "mm", box: B, views: out, dims,
    parts: byPart.size, instances: ids.length, triangles: Math.round(total), hiddenWheels: shown, hiddenAero: aero, under: under.map((i) => all[i].name),
    nose: { axis: "xyz"[la], sign: nose, up: "xyz"[up], from: noseFrom }, seconds: (performance.now() - t0) / 1000,
  };
}

/* The tires, from the car seen from below (bv: its depth buffer, depth = -height): a tire's bottom rises away from its
   lowest line like a circle, (d^2 + rise^2) / 2 rise = its radius at 40, 80 and 120 mm either way along the car; a
   flat stand, a tube or a body panel does not. In each quarter of the car the lowest place that does is the tire;
   the places beside it that do too give its tread width. -> {FL: box, ...} (car mm), {} when not all four are found. */
function tiresFromBelow(bv, B) {
  const { W, H, depth, u0, v0, ps } = bv, zAt = (i, j) => (i >= 0 && i < W && depth[i + W * j] > -Infinity ? -depth[i + W * j] : null);
  let zb = Infinity; for (let q = 0; q < depth.length; q++) if (depth[q] > -Infinity && -depth[q] < zb) zb = -depth[q];
  const ds = [40, 80, 120].map((d) => Math.max(1, Math.round(d / ps))), xm = (B[0] + B[3]) / 2, cand = { FL: [], FR: [], RL: [], RR: [] };
  for (let j = 0; j < H; j += 2) for (let i = 0; i < W; i += 2) {
    const z0 = zAt(i, j); if (z0 == null || z0 > zb + 150) continue;
    const rs = []; let ok = true;
    for (const d of ds) for (const s of [-1, 1]) { const z = zAt(i + s * d, j), rise = z == null ? 0 : z - z0; if (rise < 0.3) { ok = false; break; } const dd = d * ps; rs.push((dd * dd + rise * rise) / (2 * rise)); }
    if (!ok) continue;
    rs.sort((a, b) => a - b); const r = (rs[2] + rs[3]) / 2;
    if (r < 150 || r > 420 || rs[0] < 0.75 * r || rs[5] > 1.25 * r) continue;
    const x = u0 + (i + 0.5) * ps, y = -(v0 + (j + 0.5) * ps);
    cand[(x >= xm ? "F" : "R") + (y >= 0 ? "L" : "R")].push({ x, y, z: z0, r });
  }
  const out = {};
  for (const [key, c] of Object.entries(cand)) {
    if (!c.length) return {};
    const best = c.reduce((a, b) => (b.z < a.z ? b : a)), same = c.filter((q) => Math.abs(q.x - best.x) < 15 && q.z < best.z + 3);
    const ys = same.map((q) => q.y), rr = same.map((q) => q.r).sort((a, b) => a - b), r = rr[rr.length >> 1];
    // the tread is crowned and the tire cambered: its full width is the run across the car, at the axle, where the
    // underside stays within 30 mm of the tire's lowest point (the rim and upright are higher than that)
    const i = Math.round((best.x - u0) / ps - 0.5), jOf = (y) => Math.round((-y - v0) / ps - 0.5);
    let j0 = jOf(Math.max(...ys)), j1 = jOf(Math.min(...ys));
    const low = (j) => { const z = j >= 0 && j < H ? zAt(i, j) : null; return z != null && z < best.z + 30; };
    while (low(j0 - 1)) j0--; while (low(j1 + 1)) j1++;
    const yHi = -(v0 + j0 * ps), yLo = -(v0 + (j1 + 1) * ps);
    out[key] = [best.x - r, yLo, best.z, best.x + r, yHi, best.z + 2 * r];
  }
  return out;
}

const unite = (bs) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const q of bs) for (let j = 0; j < 3; j++) { b[j] = Math.min(b[j], q[j]); b[3 + j] = Math.max(b[3 + j], q[3 + j]); } return b; };
const inside = (b, o, m) => { for (let j = 0; j < 3; j++) { const c = (b[j] + b[3 + j]) / 2; if (c < o[j] - m || c > o[3 + j] + m) return false; } return true; };

/* Rasterize n/3 points (car mm, triangles) into a view's depth buffer (larger w: nearer the viewer). */
function raster(vw, P, n) {
  const { W, H, depth, u0, v0 } = vw, [[a, sa], [b, sb], [c, sc]] = vw.uvw, k = 1 / vw.ps;
  for (let t = 0; t < n; t += 9) {
    const ax = (sa * P[t + a] - u0) * k, ay = (sb * P[t + b] - v0) * k, az = sc * P[t + c];
    const bx = (sa * P[t + 3 + a] - u0) * k, by = (sb * P[t + 3 + b] - v0) * k, bz = sc * P[t + 3 + c];
    const cx = (sa * P[t + 6 + a] - u0) * k, cy = (sb * P[t + 6 + b] - v0) * k, cz = sc * P[t + 6 + c];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (det === 0) continue;
    let i0 = Math.ceil(Math.min(ax, bx, cx) - 0.5), i1 = Math.floor(Math.max(ax, bx, cx) - 0.5), j0 = Math.ceil(Math.min(ay, by, cy) - 0.5), j1 = Math.floor(Math.max(ay, by, cy) - 0.5);
    if (i0 < 0) i0 = 0; if (j0 < 0) j0 = 0; if (i1 > W - 1) i1 = W - 1; if (j1 > H - 1) j1 = H - 1;
    if (i0 > i1 || j0 > j1) continue;
    const id = 1 / det;
    for (let j = j0; j <= j1; j++) {
      const py = j + 0.5;
      for (let i = i0; i <= i1; i++) {
        const px = i + 0.5, l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * id, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * id, l3 = 1 - l1 - l2;
        if (l1 < -1e-7 || l2 < -1e-7 || l3 < -1e-7) continue;
        const z = l1 * az + l2 * bz + l3 * cz, q = i + W * j;
        if (z > depth[q]) depth[q] = z;
      }
    }
  }
}

/* A part's edges: [a, b, f1, f2] (corners of its triangle list; f2 -1: open) and its faces' normals. Corners closer
   than 0.05 mm are one vertex. Sharp (over 40 degrees), open and non-manifold edges are always drawn; the smooth ones
   only where they are the part's outline in a view. */
function edgesOf(T) {
  const nv = T.length / 3, nf = nv / 3, b = box(T), size = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
  const q = Math.max(5e-5 * (size > 50 ? 1000 : 1), size / 60000);   // 0.05 mm (a file in m or mm); 16 bits an axis
  const wid = new Int32Array(nv), keys = new Map(); let nw = 0;
  for (let v = 0; v < nv; v++) {
    const key = Math.round((T[3 * v] - b[0]) / q) * 4294967296 + Math.round((T[3 * v + 1] - b[1]) / q) * 65536 + Math.round((T[3 * v + 2] - b[2]) / q);
    let w = keys.get(key); if (w === undefined) { w = nw++; keys.set(key, w); } wid[v] = w;
  }
  keys.clear();
  const N = new Float32Array(3 * nf);
  for (let f = 0; f < nf; f++) {
    const o = 9 * f, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    N[3 * f] = nx / l; N[3 * f + 1] = ny / l; N[3 * f + 2] = nz / l;
  }
  const open = new Map(), sharp = new I32(), smooth = new I32();
  for (let f = 0; f < nf; f++) for (let e = 0; e < 3; e++) {
    const a = 3 * f + e, c = 3 * f + ((e + 1) % 3), wa = wid[a], wc = wid[c]; if (wa === wc) continue;
    const key = wa < wc ? wa * nw + wc : wc * nw + wa, g = open.get(key);
    if (g === undefined) { open.set(key, a); continue; }
    open.delete(key);
    const f1 = (g / 3) | 0, dot = N[3 * f1] * N[3 * f] + N[3 * f1 + 1] * N[3 * f + 1] + N[3 * f1 + 2] * N[3 * f + 2];
    (dot < CREASE ? sharp : smooth).push(g, g - (g % 3) + ((g % 3) + 1) % 3, f1, f);
  }
  for (const a of open.values()) sharp.push(a, a - (a % 3) + ((a % 3) + 1) % 3, (a / 3) | 0, -1);
  return { N, sharp: sharp.done(), smooth: smooth.done() };
}

/* The visible pieces of a part's edges in one view, added to vw.seg. P: the instance's triangles (car mm);
   d: the direction toward the viewer in the part's own axes (a smooth edge is an outline where its two faces turn
   to and from it). */
function edgeLines(vw, E, P, d, ps, eps) {
  const { W, H, depth, u0, v0 } = vw, [[a, sa], [b, sb], [c, sc]] = vw.uvw, N = E.N, k = 1 / vw.ps;
  const vis = (x, y, z) => {   // pixel coords; nearest surface in the 3 x 3 pixels around
    const i = Math.floor(x), j = Math.floor(y); let m = Infinity;
    for (let jj = j - 1; jj <= j + 1; jj++) { if (jj < 0 || jj >= H) continue; for (let ii = i - 1; ii <= i + 1; ii++) { if (ii < 0 || ii >= W) continue; const v = depth[ii + W * jj]; if (v > -Infinity && v < m) m = v; } }
    return m === Infinity || z + eps >= m;
  };
  const one = (L, test) => {
    for (let e = 0; e < L.length; e += 4) {
      if (test) { const f1 = L[e + 2], f2 = L[e + 3], s1 = N[3 * f1] * d[0] + N[3 * f1 + 1] * d[1] + N[3 * f1 + 2] * d[2], s2 = N[3 * f2] * d[0] + N[3 * f2 + 1] * d[1] + N[3 * f2 + 2] * d[2]; if ((s1 > 0) === (s2 > 0)) continue; }
      const p = 3 * L[e], q = 3 * L[e + 1];
      const ax = (sa * P[p + a] - u0) * k, ay = (sb * P[p + b] - v0) * k, az = sc * P[p + c], bx = (sa * P[q + a] - u0) * k, by = (sb * P[q + b] - v0) * k, bz = sc * P[q + c];
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len * 1.5));
      let start = -1, px = 0, py = 0;
      for (let t = 0; t <= n; t++) {
        const u = t / n, x = ax + u * (bx - ax), y = ay + u * (by - ay), on = vis(x, y, az + u * (bz - az));
        if (on && start < 0) { start = t; vw.seg.push(u0 + x / k, v0 + y / k, 0, 0); }
        if (!on && start >= 0) { vw.seg.end(u0 + px / k, v0 + py / k); start = -1; }
        px = x; py = y;
      }
      if (start >= 0) vw.seg.end(u0 + px / k, v0 + py / k);
    }
  };
  one(E.sharp, false); one(E.smooth, true);
}

class I32 { constructor() { this.a = new Int32Array(4096); this.n = 0; } push(p, q, r, s) { if (this.n + 4 > this.a.length) { const b = new Int32Array(2 * this.a.length); b.set(this.a); this.a = b; } this.a[this.n++] = p; this.a[this.n++] = q; this.a[this.n++] = r; this.a[this.n++] = s; } done() { return this.a.slice(0, this.n); } }
/* Segments u1 v1 u2 v2 (mm, view axes); push() starts one, end() closes it. */
class Seg {
  constructor() { this.a = new Float32Array(1 << 18); this.n = 0; }
  push(x1, y1, x2, y2) { if (this.n + 4 > this.a.length) { const b = new Float32Array(2 * this.a.length); b.set(this.a); this.a = b; } this.a[this.n++] = x1; this.a[this.n++] = y1; this.a[this.n++] = x2; this.a[this.n++] = y2; }
  end(x, y) { this.a[this.n - 2] = x; this.a[this.n - 1] = y; }
}

/* Segments -> polylines (joined where their ends meet, to 0.01 mm), thinned (Douglas-Peucker, tol mm); a piece
   shorter than 0.3 mm in all is dropped. -> {pts: Float32Array u v ..., starts: Uint32Array (point index of each
   line, then the end)}. */
function polylines(seg, tol) {
  const A = seg.a, ns = seg.n / 4, g = 0.01;
  const key = (x, y) => Math.round(x / g + 4e5) * 4194304 + Math.round(y / g + 2e6);
  const head = new Map(), next = new Int32Array(2 * ns).fill(-1), used = new Uint8Array(ns);
  for (let s = 0; s < ns; s++) for (let e = 0; e < 2; e++) { const kk = key(A[4 * s + 2 * e], A[4 * s + 2 * e + 1]), h = head.get(kk); next[2 * s + e] = h === undefined ? -1 : h; head.set(kk, 2 * s + e); }
  const pts = [], starts = [];
  const grow = (line) => {   // line: [x, y, ...]; extends from its last point
    for (;;) {
      const x = line[line.length - 2], y = line[line.length - 1]; let h = head.get(key(x, y)), found = -1;
      while (h !== undefined && h >= 0) { if (!used[h >> 1]) { found = h; break; } h = next[h]; }
      if (found < 0) return;
      const s = found >> 1, o = (found & 1) ^ 1; used[s] = 1; line.push(A[4 * s + 2 * o], A[4 * s + 2 * o + 1]);
    }
  };
  for (let s = 0; s < ns; s++) {
    if (used[s]) continue; used[s] = 1;
    let line = [A[4 * s], A[4 * s + 1], A[4 * s + 2], A[4 * s + 3]]; grow(line);
    const r = []; for (let i = line.length - 2; i >= 0; i -= 2) r.push(line[i], line[i + 1]); line = r; grow(line);
    let L = 0; for (let i = 2; i < line.length; i += 2) L += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    if (L < 0.3) continue;
    const keep = dp(line, tol); starts.push(pts.length / 2); for (const i of keep) pts.push(line[2 * i], line[2 * i + 1]);
  }
  starts.push(pts.length / 2);
  return { pts: Float32Array.from(pts), starts: Uint32Array.from(starts), lines: starts.length - 1 };
}
/* Douglas-Peucker on a flat [x, y, ...] list, without recursion; returns the kept point indices in order. */
function dp(p, tol) {
  const n = p.length / 2; if (n <= 2) return n === 2 ? [0, 1] : [0];
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const st = [[0, n - 1]];
  while (st.length) {
    const [i, j] = st.pop(), ax = p[2 * i], ay = p[2 * i + 1], dx = p[2 * j] - ax, dy = p[2 * j + 1] - ay, l = Math.hypot(dx, dy);
    let m = -1, im = -1;
    for (let q = i + 1; q < j; q++) { const d = l < 1e-9 ? Math.hypot(p[2 * q] - ax, p[2 * q + 1] - ay) : Math.abs(dy * (p[2 * q] - ax) - dx * (p[2 * q + 1] - ay)) / l; if (d > m) { m = d; im = q; } }
    if (m > tol) { keep[im] = 1; st.push([i, im], [im, j]); }
  }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(i); return out;
}
