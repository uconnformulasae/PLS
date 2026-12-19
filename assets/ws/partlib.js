/* The parts library: every part of every car, by subsystem, in one folder of the site's repository, so the Full car
   studio can show the real car and each design cycle starts from the last car's parts.

   Where the parts live:
     assets/data/parts/index.json                         the manifest: the cars and each one's parts (format below)
     assets/data/parts/<car>/<subsystem>/<part>.bin       the part's display mesh (made here from the CAD, see encode)
     assets/data/parts/<car>/<subsystem>/<CAD file>       the part's own CAD file, when it was published with it
     this browser (IndexedDB "lapsim-parts")              parts added here and not yet published, and new cars

   A part is read from any CAD file the site reads (assets/ws/meshio.js: SolidWorks .SLDPRT / .SLDASM, STEP, IGES,
   STL, OBJ, glTF). A whole-car assembly is split into its parts, placed in the car's axes (x forward, y to the
   car's left, z up, meters, origin on the ground under the front axle center: the lap sim's own) and sorted into
   subsystems from the part names; the nuts, bolts and washers are left out. A single part keeps its own axes until
   it is placed (its position in the car, typed in the studio).

   The design cycle: "Start the next car" makes a new car whose parts are the last car's, marked carried over (they
   point at the same files, nothing is copied). A part added to the new car with the same name or part number (the
   year in it ignored: 232-01-17IC and 232-01-18IC are the same part) replaces the carried one and is marked revised,
   with a link back to the part it came from.

   Manifest (format "lapsim-parts", version 1):
     { cars: [{ id, name, base: "ic"|"ev", year, from (the car it started from), parts: [part] }] }
     part = { id, name, number, subsystem, mesh (path of the .bin under assets/data/parts/), file (path of the CAD file,
              or null), tris, size [x, y, z] mm, volume (cm3, a closed mesh only), material, mass (kg, from the
              material's density), instances: [[16 numbers, column-major 4x4: own axes (m) -> car (m)]] or [] when
              not placed, local (a part of a small assembly: its places in the assembly, same form), place: {x, y, z
              (mm), up: "y"|"z", turn (deg), mirror} (placed by hand, on top of local), status: "new" | "carried" |
              "revised", from ("<car>/<part>"), by, date } */
import { readMeshes, MESH_FILES } from "./meshio.js";
import { readAssembly, isSolidWorks } from "./sldprt.js";

export const PART_FILES = MESH_FILES;
export const BASE = "assets/data/parts/";

// ---------------------------------------------------------------------------------------------- subsystems
/* [id, label, color, test]: the first test that matches a part's name (and its file's name) decides its subsystem. */
export const SUBSYSTEMS = [
  ["aero", "Aero & bodywork", "#7fb0ff", /wing|endplate|end plate|gurney|\bflap|airfoil|aerofoil|\belements?\b|undertray|under tray|diffuser|sidepod|side pod|nose ?cone|\bnood|\bnose\b|bodywork|body ?(panel|work|shell)|\bhood\b|fairing|\bduct|splitter|canard|\bskin\b|side ?panel|\bpanel\b/i],
  ["wheels", "Wheels & tires", "#e5e7eb", /hoosier|\btires?\b|\btyres?\b|\brims?\b|braid|keizer|sturace|wheel ?(center|centre|shell|assy|assembly)|\bwheels?\b(?!.*steer)|lug|wheel ?nut|center ?lock|tone ?ring|wheel ?speed/i],
  ["brakes", "Brakes", "#ef4444", /brake|rotor|caliper|master ?cyl|\bmc\b|\bpads?\b|bias|reservoir|wilwood|\bbrk/i],
  ["electrical", "Electrical & accumulator", "#facc15", /accumulator|battery|\bcells?\b|segment|\bbms\b|\bhv\b|\blv\b|tsal|tsms|wiring|harness ?(loom|wire)|\becu\b|\bpdm\b|\bdash\b|display|sensor|\bloom|connector|kill ?switch|shutdown|\bimd\b|precharge|discharge|fuse|relay|rectifier|regulator|stator|contactor|busbar|bus bar|inverter|\bpcb|\bboard\b|antenna|logger|\baim\b|transponder|light/i],
  ["cooling", "Cooling & fuel", "#2dd4bf", /radiator|\bfan\b|shroud|coolant|water ?pump|\bhose|swirl|expansion|overflow|\bfuel|tank|catch ?can|\boil\b|cooler|\bpump|filler|surge/i],
  ["powertrain", "Powertrain", "#ee6921", /engine|\br6\b|yamaha|crank|cylinder|piston|gearbox|transmission|sprocket|\bchain|\bdiff|drexler|half ?shaft|halfshaft|\bcv\b|tripod|tulip|\baxle|motor|emrax|clutch|shift|intake|plenum|restrictor|throttle|runner|airbox|air ?filter|exhaust|muffler|header|silencer|\bcollector|reduction|planetary|spline|carrier|tensioner/i],
  ["suspension", "Suspension & steering", "#3b82f6", /upright|knuckle|a-?arm|wishbone|control ?arm|\bwb\b|rocker|bell ?crank|push ?rod|pull ?rod|pushrod|pullrod|damper|shock|\bspring|anti-?roll|\barb\b|sway|tie ?rod|toe ?(link|rod)|steer|rack|pinion|column|u-?joint|universal|rod ?end|heim|spherical|ball ?joint|bearing|\bhub|spindle|stub ?axle|camber|clevis|bracket|tab\b|\btabs|torsion ?bar|drop ?link|^_?\d{4,5}_?2r[sz]|\b6\d{3,4}[-_ ]?2r[sz]/i],
  ["driver", "Driver & controls", "#a3e635", /\bseat|headrest|head ?rest|\bbelts?\b|harness|pedal|throttle ?pedal|firewall|mirror|driver|steering ?wheel|quick ?release|cockpit|\bfoot|heel|knee|padding|\bdummy|percy|mannequin/i],
  ["chassis", "Chassis & frame", "#aab3c0", /frame|chassis|tube|spaceframe|monocoque|\btub\b|hoop|bulkhead|attenuator|impact|\bimpact|anti-?intrusion|\baip\b|floor|side ?impact|gusset|node|jacking|jack ?bar|tow|mount/i],
  ["other", "Other", "#8b7cf6", /./],
];
export const SUB = Object.fromEntries(SUBSYSTEMS.map(([id, label, color]) => [id, { id, label, color }]));
/* fasteners and the like: left out of a whole car (the studio shows the parts, not the hardware) */
const HARDWARE = /\b(bolts?|nuts?|nyloc|jam ?nut|washers?|screws?|shcs|bhcs|fhcs|set ?screw|rivets?|cotter|clevis ?pin|dowel|circlip|e-?clip|snap ?ring|helicoil|grommet|zip ?tie|cable ?tie|shims?|spacer ?washer|socket ?head|hex ?head|button ?head|countersunk|locknut|lock ?wire|pop ?rivet|stud)\b|\b(iso|din|ansi|asme)\s?\d|\b\d{4,5}[a-z]\d{2,4}\b|^\d{4,5}[a-z]\d+/i;
const INCH_SPACER = /''|\b(id|i\.d\.)\b.*\b(od|o\.d\.)\b/i;   // "3-16'' - .257'' ID, 7-16'' OD": a spacer or washer by its sizes
export const isHardware = (name) => HARDWARE.test(name) || INCH_SPACER.test(name);
/* a SolidWorks name as the team reads it: "Mirror221-02-15IC Wheel" is the mirrored 221-02-15IC Wheel, "Front Side
   panel^A0-15IC Full Car Model" a part made inside the assembly */
export const cleanName = (n) => { n = String(n).trim(); const m = /^mirror\s*/i.test(n); n = n.replace(/^mirror\s*/i, "").replace(/\^.*$/, "").trim(); return m ? `${n} (mirror)` : n; };
/* The team's part numbers say the subsystem: the first digit of the three-digit group (110 firewall, 221 front corner,
   312 injector, 321 fuel mat, 421 dash, 542 rotor, 611 wing element). The name decides within a group (a wheel in 221
   is Wheels, a fuel fitting in 3xx is Cooling & fuel) and for a part without a number. */
const BY_NUMBER = { 1: "chassis", 2: "suspension", 3: "powertrain", 4: "electrical", 5: "brakes", 6: "aero" };
const nameClass = (s) => { for (const [id, , , rx] of SUBSYSTEMS) if (rx.test(s)) return id; return "other"; };
export function classify(name, file = "") {
  const n = cleanName(name), s = `${n} ${String(file).split(/[\\/]/).pop().replace(/\.[^.]+$/, "")}`, g = n.match(/^A?([1-6])(\d)(\d)\d?-(\d{1,2}|ic|ev)\b/i);
  const byName = nameClass(s);
  if (!g) return byName;
  const d = BY_NUMBER[g[1]];
  if (d === "suspension" && (byName === "wheels" || byName === "driver")) return byName;          // 22x: the wheel, tire, hub of a corner
  if (d === "powertrain" && (g[2] === "2" || byName === "cooling")) return "cooling";               // 32x: fuel; radiators, pumps
  if (d === "brakes" && (byName === "driver" || /steer|column|rack/i.test(s))) return /steer|column|rack/i.test(s) ? "suspension" : "driver";
  return d;
}
/* the part number at the start of a UConn part name ("232-01-17IC Rear Rocker" -> "232-01-17IC") */
export const partNumber = (name) => { const m = cleanName(name).match(/^\s*([A-Z]?\d{1,3}-\d{2}-\d{2}(?:IC|EV)?|A\d{1,3}-\d{2}(?:IC|EV)?)\b/i); return m ? m[1].toUpperCase() : null; };
/* the same part in another year: the year code (17IC, CT-17, -16EV) and punctuation left out */
export const sameKey = (name) => cleanName(name).replace(/ \(mirror\)$/, "").toLowerCase().replace(/\.[a-z0-9]+$/, "")
  .replace(/^(a?\d{1,4}(?:-\d{1,2})?)-1\d(?:ic|ev)?\b/, "$1")          // a team number's year: 110-15 / 221-02-15IC / A0-15IC
  .replace(/(ct)?\s*-?\s*1\d\s*(ic|ev)\b/g, " ").replace(/\bct\s*-?\s*1\d\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
export const slug = (s) => String(s).toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "part";

// ---------------------------------------------------------------------------------------------- meshes
const tick = () => new Promise((r) => setTimeout(r, 0));
function bbox(T) { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { const v = T[i + k]; if (v < b[k]) b[k] = v; if (v > b[3 + k]) b[3 + k] = v; } return b; }
function areaVol(T) {
  let A = 0, V = 0;
  for (let i = 0; i < T.length; i += 9) {
    const ax = T[i], ay = T[i + 1], az = T[i + 2], ux = T[i + 3] - ax, uy = T[i + 4] - ay, uz = T[i + 5] - az, vx = T[i + 6] - ax, vy = T[i + 7] - ay, vz = T[i + 8] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx; A += Math.hypot(cx, cy, cz) / 2;
    V += (ax * (T[i + 4] * T[i + 8] - T[i + 5] * T[i + 7]) - ay * (T[i + 3] * T[i + 8] - T[i + 5] * T[i + 6]) + az * (T[i + 3] * T[i + 7] - T[i + 4] * T[i + 6])) / 6;
  }
  return [A, Math.abs(V)];
}
/* Vertex clustering: the vertices in each cell of a grid become one (their mean), triangles that collapse are dropped.
   T: xyz triangles (m). -> {pos: Float32Array, idx: Uint32Array, tris} */
function cluster(T, cell) {
  const b = bbox(T), inv = 1 / cell, nx = Math.ceil((b[3] - b[0]) * inv) + 1, ny = Math.ceil((b[4] - b[1]) * inv) + 1;
  const key = new Map(), sum = [], cnt = [], idx = [];
  const id = (x, y, z) => { const k = Math.floor((x - b[0]) * inv) + nx * (Math.floor((y - b[1]) * inv) + ny * Math.floor((z - b[2]) * inv)); let i = key.get(k); if (i === undefined) { i = cnt.length; key.set(k, i); cnt.push(0); sum.push(0, 0, 0); } sum[3 * i] += x; sum[3 * i + 1] += y; sum[3 * i + 2] += z; cnt[i]++; return i; };
  for (let v = 0; v < T.length; v += 9) {
    const a = id(T[v], T[v + 1], T[v + 2]), c = id(T[v + 3], T[v + 4], T[v + 5]), d = id(T[v + 6], T[v + 7], T[v + 8]);
    if (a !== c && c !== d && a !== d) idx.push(a, c, d);
  }
  const pos = new Float32Array(sum.length); for (let i = 0; i < cnt.length; i++) for (let k = 0; k < 3; k++) pos[3 * i + k] = sum[3 * i + k] / cnt[i];
  return { pos, idx: Uint32Array.from(idx), tris: idx.length / 3 };
}
/* A part's triangles (m) as an indexed mesh of at most `budget` triangles (fewer for a small part). */
export function simplify(T, budget = 6000) {
  const n = T.length / 9;
  if (n <= Math.min(budget, 400)) return cluster(T, 1e-6);               // small already: only weld the vertices
  const [A] = areaVol(T);
  let cell = Math.max(2e-4, Math.sqrt((2 * A) / budget) * 0.8), m = cluster(T, cell);
  for (let k = 0; k < 6 && m.tris > budget; k++) { cell *= 1.45; m = cluster(T, cell); }
  return m;
}
/* .bin: "LPM1", uint32 header length, JSON header {tris, verts, box [6] m}, positions as int16 over the box, then
   the index (uint16 under 65536 vertices, else uint32). */
export function encode(m) {
  const b = bbox(m.pos), verts = m.pos.length / 3, head = new TextEncoder().encode(JSON.stringify({ tris: m.idx.length / 3, verts, box: b.map((v) => +v.toFixed(6)) }));
  const hl = (head.length + 3) & ~3, big = verts >= 65536, qs = 6 * verts, qp = (qs + 3) & ~3;
  const buf = new ArrayBuffer(8 + hl + qp + m.idx.length * (big ? 4 : 2)), dv = new DataView(buf);
  [76, 80, 77, 49].forEach((c, i) => dv.setUint8(i, c)); dv.setUint32(4, hl, true); new Uint8Array(buf, 8, head.length).set(head); new Uint8Array(buf, 8 + head.length, hl - head.length).fill(32);
  const q = new Int16Array(buf, 8 + hl, 3 * verts);
  for (let i = 0; i < verts; i++) for (let k = 0; k < 3; k++) { const s = b[3 + k] - b[k] || 1; q[3 * i + k] = Math.round(((m.pos[3 * i + k] - b[k]) / s) * 65534 - 32767); }
  (big ? new Uint32Array(buf, 8 + hl + qp, m.idx.length) : new Uint16Array(buf, 8 + hl + qp, m.idx.length)).set(m.idx);
  return buf;
}
export function decode(buf) {
  const dv = new DataView(buf); if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== "LPM1") throw new Error("not a part mesh");
  const hl = dv.getUint32(4, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))), b = h.box, q = new Int16Array(buf, 8 + hl, 3 * h.verts), qp = (6 * h.verts + 3) & ~3;
  const pos = new Float32Array(3 * h.verts); for (let i = 0; i < h.verts; i++) for (let k = 0; k < 3; k++) pos[3 * i + k] = b[k] + ((q[3 * i + k] + 32767) / 65534) * (b[3 + k] - b[k]);
  const idx = h.verts >= 65536 ? new Uint32Array(buf, 8 + hl + qp, 3 * h.tris) : new Uint16Array(buf, 8 + hl + qp, 3 * h.tris);
  return { pos, idx, tris: h.tris, box: b };
}

// ---------------------------------------------------------------------------------------------- reading CAD
const DENSITY = [[/titan/i, 4430], [/magnes/i, 1800], [/alumin|\b[1-7]0\d\d\b|6061|7075|2024/i, 2700], [/stainless|\b30[34]\b|17-4/i, 7900], [/steel|4130|4140|1018|1020|chromoly|iron/i, 7850],
  [/copper/i, 8960], [/brass|bronze/i, 8500], [/carbon|cfrp|composite/i, 1550], [/glass|gfrp|fiberglass/i, 1900], [/abs\b/i, 1050], [/pla\b/i, 1240], [/nylon|pa ?12|pa ?6/i, 1140],
  [/delrin|acetal|pom/i, 1410], [/petg|pet\b/i, 1270], [/rubber|silicone|tpu/i, 1150], [/foam/i, 60], [/balsa|wood/i, 400]];
const density = (m) => { if (!m) return null; for (const [rx, d] of DENSITY) if (rx.test(m)) return d; return null; };
/* car axes from the tires (else the parts named front and rear): -> {R (rows: car x, y, z in model axes), O (m)} */
function carAxes(placed) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of placed) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p.box[k]); hi[k] = Math.max(hi[k], p.box[3 + k]); }
  const ext = [0, 1, 2].map((k) => hi[k] - lo[k]), up = ext.indexOf(Math.min(...ext)), [a1, a2] = [0, 1, 2].filter((k) => k !== up), la = ext[a1] >= ext[a2] ? a1 : a2;
  const ctr = (p, k) => (p.box[k] + p.box[3 + k]) / 2, FRONT = /front|nose|\bfw\b|steer|pedal|attenuator|bulkhead/i, REAR = /rear|\brw\b|\bdiff|sprocket|exhaust|muffler|engine|emrax|motor|accumulator|inverter/i;
  let fs = 0, fn = 0, rs = 0, rn = 0;
  for (const p of placed) { const f = FRONT.test(p.name), r = REAR.test(p.name), x = ctr(p, la); if (f && !r) { fs += x; fn++; } else if (r && !f) { rs += x; rn++; } }
  const mid = (lo[la] + hi[la]) / 2, nose = fn && rn ? (fs / fn >= rs / rn ? 1 : -1) : fn ? (fs / fn >= mid ? 1 : -1) : rn ? (rs / rn <= mid ? 1 : -1) : 1;
  const ex = [0, 0, 0], ez = [0, 0, 0]; ex[la] = nose; ez[up] = 1;
  const ey = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]], R = [ex, ey, ez];
  const tires = placed.filter((p) => /hoosier|\btires?\b|\btyres?\b/i.test(p.name)), wheels = tires.length >= 2 ? tires : placed.filter((p) => /\brims?\b|\bwheels?\b|braid|keizer/i.test(p.name) && !/steer|nut|hub|sensor/i.test(p.name));
  const car = (q) => [0, 1, 2].map((i) => R[i][0] * q[0] + R[i][1] * q[1] + R[i][2] * q[2]);
  let O;
  if (wheels.length >= 2) {
    const c = wheels.map((p) => car([ctr(p, 0), ctr(p, 1), ctr(p, 2)])), bot = wheels.map((p) => Math.min(...[0, 3].flatMap((i) => [0, 3].flatMap((j) => [0, 3].map((k) => car([p.box[i], p.box[1 + j], p.box[2 + k]])[2])))));
    const xs = c.map((q) => q[0]), xm = (Math.min(...xs) + Math.max(...xs)) / 2, fr = c.filter((q) => q[0] >= xm);
    O = [fr.reduce((a, q) => a + q[0], 0) / fr.length, c.reduce((a, q) => a + q[1], 0) / c.length, Math.min(...bot)];
  } else {   // no wheels: the front of the car 0.3 m behind its nose, on its lowest point
    const cs = placed.flatMap((p) => [[p.box[0], p.box[1], p.box[2]], [p.box[3], p.box[4], p.box[5]]].map(car));
    O = [Math.max(...cs.map((q) => q[0])) - 0.3, (Math.min(...cs.map((q) => q[1])) + Math.max(...cs.map((q) => q[1]))) / 2, Math.min(...cs.map((q) => q[2]))];
  }
  return { R, O, from: wheels.length >= 2 ? `the ${wheels.length} ${tires.length >= 2 ? "tires" : "wheels"}` : "the overall size (no wheels found)" };
}
/* SolidWorks instance matrix (row-major, p_asm = p · M, model units) -> column-major 4x4: own axes (m) -> car (m) */
function carMatrix(M, k, ax) {
  const { R, O } = ax, out = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out[4 * j + i] = R[i][0] * M[4 * j] + R[i][1] * M[4 * j + 1] + R[i][2] * M[4 * j + 2];
    out[12 + i] = k * (R[i][0] * M[12] + R[i][1] * M[13] + R[i][2] * M[14]) - O[i];
  }
  out[15] = 1; return out.map((v) => +v.toFixed(7));
}
const EYE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const placeBox = (b, M) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) { const p = [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]], q = [0, 1, 2].map((c) => p[0] * M[c] + p[1] * M[4 + c] + p[2] * M[8 + c] + M[12 + c]); for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); } }
  return [...lo, ...hi]; };

/* A CAD file -> its parts, ready for the library. A whole car (or anything over 1.2 m) is placed in the car's axes;
   a smaller assembly or a single part keeps its own axes (placed later by hand).
   -> {parts: [{name, number, subsystem, mesh (ArrayBuffer), tris, size mm, volume cm3, material, mass, instances}],
       car: bool, skipped: {hardware, small, empty}, placedFrom, triangles} */
export async function readParts(name, buf, { budget = 6000, hidden = true, onProgress = () => {} } = {}) {
  let units = 1, asm;
  if (isSolidWorks(name)) asm = await readAssembly(buf, name, onProgress);
  else {   // STEP, IGES, STL, OBJ, glTF: one part per body, already placed in the file
    const ms = await readMeshes(name, buf), parts = new Map(), instances = [];
    ms.forEach((m, i) => {
      let t = m.positions; const I = m.index;
      if (I) { t = new Float32Array(3 * I.length); for (let k = 0; k < I.length; k++) { t[3 * k] = m.positions[3 * I[k]]; t[3 * k + 1] = m.positions[3 * I[k] + 1]; t[3 * k + 2] = m.positions[3 * I[k] + 2]; } }
      const n = ms.length > 1 ? (m.name || `${name.replace(/\.[^.]+$/, "")} body ${i + 1}`) : name.replace(/\.[^.]+$/, "");
      const key = parts.has(n) ? `${n} #${i + 1}` : n; parts.set(key, t); instances.push({ name: key, file: name, M: EYE, hidden: false, suppressed: false });
    });
    const b = bbox(Float32Array.from([...parts.values()].flatMap((t) => { const q = bbox(t); return q; })));
    units = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]) > 20 ? 0.001 : 1;   // mm (STEP, most STL) or m
    asm = { parts, instances, material: ms.material || null, assembly: ms.length > 1 };
  }
  onProgress("placing the parts");
  const live = asm.instances.filter((c) => asm.parts.has(c.name) && !c.suppressed);
  const pb = new Map(); for (const c of live) if (!pb.has(c.name)) pb.set(c.name, bbox(asm.parts.get(c.name)).map((v) => v * units));
  // every instance's box, placed (hidden ones too: a hidden tire still says where the wheel is)
  const boxOf = new Map(live.map((c) => { const M = c.M.slice(); M[12] *= units; M[13] *= units; M[14] *= units; return [c, { name: `${c.name} ${String(c.file).split(/[\\/]/).pop()}`, box: placeBox(pb.get(c.name), M), hidden: c.hidden }]; }));
  const placed = [...boxOf.values()];
  const all = placed;
  const lo = [0, 1, 2].map((k) => Math.min(...all.map((p) => p.box[k]))), hi = [0, 1, 2].map((k) => Math.max(...all.map((p) => p.box[3 + k])));
  const isCar = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > 1.2 && live.length > 1, ax = isCar ? carAxes(placed) : null;
  /* Designers hide parts to keep SolidWorks quick (CT-15 IC: 1,162 of 1,604): they are the car too, so they are kept,
     but not a hidden copy where a visible version of the same part is (an old "Upright" under the "Upright (NEW)") */
  const base = (n) => sameKey(cleanName(n)).replace(/\b(new|old|original|orig|copy|rev ?[a-z0-9]|v\d+|final|mirror)\b/g, "").replace(/\s+/g, " ").trim();
  const ctr = (b) => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
  const shown = new Map(); for (const c of live) if (!c.hidden) { const k = base(c.name); if (!shown.has(k)) shown.set(k, []); shown.get(k).push(ctr(boxOf.get(c).box)); }
  const covered = (c) => { const q = ctr(boxOf.get(c).box), xs = shown.get(base(c.name)) || []; return xs.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.03); };
  // one library part per distinct part, with every visible instance of it
  const groups = new Map(), skipped = { hardware: 0, small: 0, empty: 0, hidden: 0 };
  for (const c of live) {
    const file = String(c.file).split(/[\\/]/).pop(), label = cleanName(c.name || file.replace(/\.[^.]+$/, ""));
    if (c.hidden && (!hidden || covered(c))) { skipped.hidden++; continue; }
    if (asm.assembly && isHardware(`${label} ${file}`)) { skipped.hardware++; continue; }
    const b = pb.get(c.name), big = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    if (asm.assembly && live.length > 20 && big < 0.012) { skipped.small++; continue; }
    if (!groups.has(c.name)) groups.set(c.name, { name: label, file, inst: [], hiddenAll: true });
    const G = groups.get(c.name); G.inst.push(c.M); if (!c.hidden) G.hiddenAll = false;
  }
  const out = []; let done = 0, triangles = 0;
  for (const [key, g] of groups) {
    if (done++ % 25 === 0) { onProgress(`simplifying the parts' meshes (${done} of ${groups.size})`); await tick(); }
    const T0 = asm.parts.get(key); if (!T0 || !T0.length) { skipped.empty++; continue; }
    const T = units === 1 ? T0 : T0.map((v) => v * units), [, vol] = areaVol(T), b = bbox(T), m = simplify(T, budget), rho = groups.size === 1 ? density(asm.material) : null;
    triangles += m.tris;
    out.push({ name: g.name, number: partNumber(g.name), subsystem: classify(g.name, g.file), mesh: encode(m), tris: m.tris, hidden: g.hiddenAll || false,
      size: [0, 1, 2].map((k) => Math.round((b[3 + k] - b[k]) * 1000)), volume: +(vol * 1e6).toFixed(1), material: groups.size === 1 ? asm.material || null : null,
      mass: rho ? +(vol * rho).toFixed(3) : null,
      instances: ax ? g.inst.map((M) => carMatrix(M, units, ax)) : [],
      local: ax || (groups.size === 1 && g.inst.length === 1) ? null : g.inst.map((M) => carMatrix(M, units, { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], O: [0, 0, 0] })) });
  }
  return { parts: out, car: !!ax, placedFrom: ax ? ax.from : null, skipped, triangles };
}

// ---------------------------------------------------------------------------------------------- storage
let dbp = null;
/* This browser's store. Opened with no version, then raised one version to add any table that is not there: a store
   left without its tables (an older page, a store wiped and re-opened by another tab) mends itself instead of failing. */
const STORES = ["parts", "cars", "files"];
const openDB = (version) => new Promise((res, rej) => {
  const r = version ? indexedDB.open("lapsim-parts", version) : indexedDB.open("lapsim-parts");
  r.onupgradeneeded = () => { for (const n of STORES) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); };
  r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error("the parts store is open in another tab of this site: close it and reload"));
});
const db = () => dbp || (dbp = (async () => {
  let d = await openDB();
  if (STORES.some((n) => !d.objectStoreNames.contains(n))) { const v = d.version + 1; d.close(); d = await openDB(v); }
  return d;
})().catch((e) => { dbp = null; throw e; }));
const tx = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
const all = async (store) => { const d = await db(); return new Promise((res) => { const out = [], c = d.transaction(store).objectStore(store).openCursor(); c.onsuccess = () => { const k = c.result; if (k) { out.push(k.value); k.continue(); } else res(out); }; c.onerror = () => res(out); }); };

let SHARED = null;
async function shared(force) {
  if (SHARED && !force) return SHARED;
  try { const r = await fetch(BASE + "index.json", { cache: "no-store" }); SHARED = r.ok ? await r.json() : null; } catch (e) { SHARED = null; }
  SHARED = Object.assign({ format: "lapsim-parts", version: 1, cars: [] }, SHARED || {});
  return SHARED;
}
/* The library as one list: the shared cars and parts, with this browser's cars and parts over them.
   -> {cars: [{id, name, base, year, from, local, parts: [part + {local, key}]}]} */
export async function library(force) {
  const sh = await shared(force), lc = await all("cars"), lp = await all("parts"), cars = new Map();
  for (const c of sh.cars || []) cars.set(c.id, { ...c, parts: (c.parts || []).map((p) => ({ ...p, key: `${c.id}/${p.id}` })) });
  for (const c of lc) cars.set(c.id, { ...(cars.get(c.id) || { parts: [] }), ...c, parts: (cars.get(c.id) || { parts: [] }).parts, local: !cars.has(c.id) });
  for (const p of lp) {
    const c = cars.get(p.car); if (!c) continue;
    const i = c.parts.findIndex((q) => q.id === p.id), v = { ...p, local: true, key: `${p.car}/${p.id}` };
    if (p.deleted) { if (i >= 0) c.parts.splice(i, 1); continue; }
    if (i >= 0) c.parts[i] = v; else c.parts.push(v);
  }
  return { cars: [...cars.values()].sort((a, b) => (b.year || 0) - (a.year || 0) || a.name.localeCompare(b.name)) };
}
const meshCache = new Map();
/* a part's display mesh, decoded: from this browser, or from the site */
export async function meshOf(p) {
  const k = p.key + (p.local ? ":local" : "") + ":" + (p.date || "");
  if (meshCache.has(k)) return meshCache.get(k);
  const pr = (async () => {
    let buf = null;
    if (p.local && p.meshKey) buf = await tx("files", "readonly", (s) => s.get(p.meshKey));
    if (!buf && p.mesh) {                                                // a few hundred at once: a dropped request is tried again
      let r = null; for (let k = 0; k < 3 && !(r && r.ok); k++) { if (k) await new Promise((t) => setTimeout(t, 400 * k)); r = await fetch(BASE + p.mesh).catch(() => null); if (r && r.status === 404) break; }
      if (!r || !r.ok) throw new Error(`${p.name}: ${p.mesh} is not on the site`); buf = await r.arrayBuffer(); }
    if (!buf) throw new Error(`${p.name} has no mesh`);
    return decode(buf);
  })();
  meshCache.set(k, pr); pr.catch(() => meshCache.delete(k));
  return pr;
}
export const saveCar = (c) => tx("cars", "readwrite", (s) => s.put({ id: c.id, name: c.name, base: c.base, year: c.year, from: c.from || null }, c.id));
const today = () => new Date().toISOString().slice(0, 10);
/* Add what readParts found to a car (in this browser). A part with the same name or number as one already in the
   car (the year ignored) replaces it: revised if it was carried over from the last car, else updated. */
export async function addParts(carId, found, { file = null, by = "" } = {}) {
  const lib = await library(), car = lib.cars.find((c) => c.id === carId); if (!car) throw new Error("no car " + carId);
  const used = new Set(car.parts.map((p) => p.id)), taken = new Set(), out = [];
  let fileKey = null;
  if (file && found.parts.length === 1) { fileKey = `file:${carId}/${Date.now().toString(36)}`; await tx("files", "readwrite", (s) => s.put({ name: file.name, size: file.size, blob: file }, fileKey)); }
  for (const f of found.parts) {
    // the part it revises: same name or number in any year, each old part taken once (a part and its mirror are two)
    const mir = (n) => / \(mirror\)$/.test(cleanName(n)), same = car.parts.filter((p) => !taken.has(p.id) && (sameKey(p.name) === sameKey(f.name) || (f.number && p.number && sameKey(p.number) === sameKey(f.number))));
    const old = same.find((p) => mir(p.name) === mir(f.name)) || same[0]; if (old) taken.add(old.id);
    let id = old ? old.id : slug(f.name); if (!old) { let k = 2; const b = id; while (used.has(id)) id = `${b}-${k++}`; used.add(id); }
    const meshKey = `mesh:${carId}/${id}/${Date.now().toString(36)}`;
    await tx("files", "readwrite", (s) => s.put(f.mesh, meshKey));
    const p = { car: carId, id, name: f.name, number: f.number, subsystem: old && old.subsystem !== classify(old.name) ? old.subsystem : f.subsystem, meshKey, mesh: null, fileKey, file: null,
      fileName: file ? file.name : null, tris: f.tris, size: f.size, volume: f.volume, material: f.material, mass: f.mass,
      instances: f.instances.length ? f.instances : old ? old.instances || [] : [], local: f.local || null, place: !f.instances.length && old ? old.place || null : null,
      status: old ? (old.status === "carried" || old.status === "revised" ? "revised" : old.status || "new") : "new", from: old ? old.from || null : null, by, date: today() };
    await tx("parts", "readwrite", (s) => s.put(p, `${carId}/${id}`)); out.push(p);
  }
  return out;
}
/* change a part's subsystem or its hand placement {x, y, z (mm), up: "y"|"z", turn (deg about z), mirror} */
export async function editPart(p, change) {
  const v = { ...p, ...change, car: p.car || p.key.split("/")[0], date: today() }; delete v.key; delete v.local;
  await tx("parts", "readwrite", (s) => s.put(v, `${v.car}/${v.id}`));
}
export async function removePart(p) {
  const car = p.car || p.key.split("/")[0];
  if (p.mesh) await tx("parts", "readwrite", (s) => s.put({ car, id: p.id, deleted: true }, `${car}/${p.id}`));   // a published part: hidden here until published again
  else await tx("parts", "readwrite", (s) => s.delete(`${car}/${p.id}`));
}
/* the next design cycle: a new car whose parts are this one's, carried over (same files, nothing copied) */
export async function nextCar(fromId, { id, name, year, base }) {
  const lib = await library(), from = lib.cars.find((c) => c.id === fromId); if (!from) throw new Error("no car " + fromId);
  if (lib.cars.some((c) => c.id === id)) throw new Error(`there is already a car ${id}`);
  await saveCar({ id, name, year, base: base || from.base, from: fromId });
  for (const p of from.parts) {
    const v = { ...p, car: id, status: "carried", from: `${fromId}/${p.id}`, date: today() }; delete v.key; delete v.local;
    await tx("parts", "readwrite", (s) => s.put(v, `${id}/${p.id}`));
  }
  return id;
}
/* the instance matrices of a part (column-major, own axes m -> car m), from its own placement or the hand one */
export function placements(p) {
  if (p.instances && p.instances.length) return p.instances;
  if (!p.place) return [];
  const q = p.place, t = ((q.turn || 0) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  // up "y": the part was drawn Y-up (SolidWorks' default): its y becomes the car's z
  const B = q.up === "y" ? [[1, 0, 0], [0, 0, -1], [0, 1, 0]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const Rz = [[c, -s, 0], [s, c, 0], [0, 0, 1]], L = [0, 1, 2].map((i) => [0, 1, 2].map((j) => Rz[i][0] * B[0][j] + Rz[i][1] * B[1][j] + Rz[i][2] * B[2][j]));
  const mk = (sy) => { const o = new Array(16).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[4 * j + i] = (i === 1 ? sy : 1) * L[i][j]; o[12] = (q.x || 0) / 1000; o[13] = sy * (q.y || 0) / 1000; o[14] = (q.z || 0) / 1000; o[15] = 1; return o; };
  const mul = (A, B) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[4 * c + r] = A[r] * B[4 * c] + A[4 + r] * B[4 * c + 1] + A[8 + r] * B[4 * c + 2] + A[12 + r] * B[4 * c + 3]; return o; };
  const sides = q.mirror ? [mk(1), mk(-1)] : [mk(1)];
  return sides.flatMap((P) => (p.local && p.local.length ? p.local.map((L) => mul(P, L)) : [P]));   // a part of a small assembly keeps its place in it
}

// ---------------------------------------------------------------------------------------------- publishing
const b64 = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
export const PUBLISH_FILE_MAX = 45e6;      // a CAD file over this stays in the browser (GitHub refuses files over 100 MB)
/* Write one car's parts to the repository in one commit (git data API, the publisher's own GitHub sign-in, as the
   Team page and the Garage do): each part's mesh, its CAD file (up to PUBLISH_FILE_MAX) and the new manifest.
   withFiles false leaves the CAD files out. onProgress(text). -> {parts, files, commit} */
export async function publishCar(carId, { withFiles = true, onProgress = () => {} } = {}) {
  if (typeof TEAM === "undefined" || !TEAM.token() || !(await TEAM.ready()) || !TEAM.canPush) throw new Error("publishing needs a GitHub sign-in with write access to the repository (Team page)");
  const lib = await library(true), car = lib.cars.find((c) => c.id === carId); if (!car) throw new Error("no car " + carId);
  const repo = `/repos/${TEAM.repo}`, tree = [], mine = [], kept = [];
  const blob = async (path, buf) => { const r = await TEAM.api("POST", `${repo}/git/blobs`, { content: b64(buf), encoding: "base64" }); tree.push({ path: BASE + path, mode: "100644", type: "blob", sha: r.sha }); };
  let n = 0;
  for (const p of car.parts) {
    const v = { ...p }; delete v.key; delete v.local; delete v.car; delete v.meshKey; delete v.fileKey; delete v.fileName;
    if (p.local) {
      onProgress(`uploading ${++n} of ${car.parts.filter((q) => q.local).length}: ${p.name}`);
      const dir = `${carId}/${p.subsystem}/`, mesh = await tx("files", "readonly", (s) => s.get(p.meshKey));
      if (mesh) { v.mesh = dir + p.id + ".bin"; await blob(v.mesh, mesh); }
      if (withFiles && p.fileKey) {
        const f = await tx("files", "readonly", (s) => s.get(p.fileKey));
        if (f && f.size <= PUBLISH_FILE_MAX) { v.file = dir + f.name.replace(/[^\w.\- ]+/g, "_"); await blob(v.file, await f.blob.arrayBuffer()); }
        else if (f) kept.push(f.name);
      }
      mine.push(p);
    } else if (p.mesh && p.subsystem && !p.mesh.startsWith(`${carId}/${p.subsystem}/`) && p.status !== "carried") { /* moved subsystem: the file stays where it is */ }
    car.parts[car.parts.indexOf(p)] = v;
  }
  onProgress("writing the manifest");
  const t = await TEAM.api("GET", `${repo}/contents/${BASE}index.json?ref=${encodeURIComponent(TEAM.branch)}`, null, true);
  const man = Object.assign({ format: "lapsim-parts", version: 1, cars: [] }, t ? JSON.parse(t) : {});
  const entry = { id: car.id, name: car.name, base: car.base, year: car.year, from: car.from || null, parts: car.parts };
  const i = man.cars.findIndex((c) => c.id === car.id); if (i >= 0) man.cars[i] = entry; else man.cars.push(entry);
  await blob("index.json", new TextEncoder().encode(JSON.stringify(man, null, 1)).buffer);
  const ref = await TEAM.api("GET", `${repo}/git/ref/heads/${TEAM.branch}`), head = await TEAM.api("GET", `${repo}/git/commits/${ref.object.sha}`);
  const nt = await TEAM.api("POST", `${repo}/git/trees`, { base_tree: head.tree.sha, tree });
  const cm = await TEAM.api("POST", `${repo}/git/commits`, { message: `Parts: ${car.name}, ${mine.length} part${mine.length === 1 ? "" : "s"}` + (TEAM.user ? ` (${TEAM.user})` : ""), tree: nt.sha, parents: [ref.object.sha] });
  await TEAM.api("PATCH", `${repo}/git/refs/heads/${TEAM.branch}`, { sha: cm.sha });
  // the published parts are the shared ones now: this browser's copies go
  for (const p of mine) await tx("parts", "readwrite", (s) => s.delete(`${carId}/${p.id}`));
  await tx("cars", "readwrite", (s) => s.delete(carId));
  SHARED = man;
  return { parts: mine.length, files: tree.length - 1, commit: cm.sha, kept };
}
/* the car as a file to hand to someone with write access: the manifest entry and every mesh and CAD file, as a zip
   laid out like assets/data/parts/ (unzip it there). Uses the zip writer the Garage loads (JSZip) when present. */
export async function exportCar(carId) {
  const lib = await library(), car = lib.cars.find((c) => c.id === carId); if (!car) throw new Error("no car " + carId);
  if (typeof JSZip === "undefined") await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js"; s.onload = res; s.onerror = () => rej(new Error("the zip writer could not be loaded (offline?)")); document.head.append(s); });
  const z = new JSZip(), parts = [];
  for (const p of car.parts) {
    const v = { ...p }; delete v.key; delete v.local; delete v.car; delete v.meshKey; delete v.fileKey; delete v.fileName;
    if (p.local) {
      const dir = `${carId}/${p.subsystem}/`, mesh = await tx("files", "readonly", (s) => s.get(p.meshKey)); if (mesh) { v.mesh = dir + p.id + ".bin"; z.file(v.mesh, mesh); }
      const f = p.fileKey && await tx("files", "readonly", (s) => s.get(p.fileKey)); if (f) { v.file = dir + f.name; z.file(v.file, f.blob); }
    }
    parts.push(v);
  }
  z.file(`${carId}/car.json`, JSON.stringify({ id: car.id, name: car.name, base: car.base, year: car.year, from: car.from || null, parts }, null, 1));
  return z.generateAsync({ type: "blob" });
}
