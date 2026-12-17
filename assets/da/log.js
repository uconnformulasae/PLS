/* Logged data for the Data analysis area (data.html): reading, the derived channels, laps, processing.

   A Session is one logged run:
     {id, name, meta, t: Float64Array (s), ch: {name: {unit, data: Float64Array, kind: "raw" | "derived" | "math", role?}},
      roles: {role: channel name}, laps: [{n, i0, i1, t0, t1, time, s0, len, kind: "lap" | "out" | "in" | "session"}], color}
   Every channel shares the session's time base (the files this reads are exported on one time base; gaps are held).
   Roles tie a logger's own channel names to what the analysis needs: speed, distance, lat, lon, ax, ay, rpm, throttle,
   brake, steer, gear, beacon, lap.

   Reads RaceStudio (AiM) CSV exports, MoTeC i2 CSV exports and any CSV / TSV with a time column. */

const ROLE_RX = {
  time: /^(time|t|time\s*\[s\]|session\s*time|elapsed\s*time)$/i,
  speed: /^(gps[ _]?speed|speed|vehicle[ _]?speed|ground[ _]?speed|v|velocity|corr(ected)?[ _]?speed)$/i,
  distance: /^(distance|dist|gps[ _]?distance|lap[ _]?distance|odometer|s)$/i,
  lat: /^(gps[ _]?lat(itude)?|lat(itude)?)$/i,
  lon: /^(gps[ _]?lon(g|gitude)?|lon(g|gitude)?)$/i,
  ax: /^(inline[ _]?acc|g[ _]?force[ _]?long|long(itudinal)?[ _]?(acc(el)?|g)|acc[ _]?x|ax|gps[ _]?long[ _]?acc)$/i,
  ay: /^(lateral[ _]?acc|g[ _]?force[ _]?lat|lat(eral)?[ _]?(acc(el)?|g)|acc[ _]?y|ay|gps[ _]?lat[ _]?acc)$/i,
  rpm: /^(rpm|engine[ _]?(speed|rpm)|motor[ _]?(speed|rpm))$/i,
  throttle: /^(tps|throttle([ _]?pos(ition)?)?|pps|apps|pedal[ _]?pos(ition)?|accel(erator)?[ _]?pedal)$/i,
  brake: /^(brake[ _]?(press(ure)?)?[ _]?(f|front)?|front[ _]?brake[ _]?press(ure)?|f[ _]?brake[ _]?press(ure)?([ _]?corr)?|brake)$/i,
  steer: /^(steer(ing)?([ _]?(angle|pos(ition)?))?)$/i,
  gear: /^(gear|gear[ _]?pos(ition)?)$/i,
  beacon: /^(beacon|lap[ _]?marker|lap[ _]?beacon)$/i,
  lap: /^(lap|lap[ _]?number|lap[ _]?#)$/i,
  yaw: /^(yaw[ _]?rate|gyro[ _]?z)$/i,
};
export const ROLE_NAMES = { speed: "Speed", distance: "Distance", lat: "Latitude", lon: "Longitude", ax: "Longitudinal acceleration", ay: "Lateral acceleration", rpm: "Engine / motor speed",
  throttle: "Throttle", brake: "Brake pressure", steer: "Steering", gear: "Gear", beacon: "Lap beacon", lap: "Lap number", yaw: "Yaw rate" };
/* Factor to SI for the roles the analysis computes with. */
const TO_SI = { "km/h": 1 / 3.6, kph: 1 / 3.6, kmh: 1 / 3.6, mph: 0.44704, "m/s": 1, g: 9.80665, "m/s2": 1, "m/s^2": 1, "m/s²": 1, ft: 0.3048, km: 1000, m: 1, mi: 1609.344 };

const COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#a855f7", "#eda100", "#e34948", "#0ea5b7", "#8a9099", "#6250d6", "#008300"];
let nextColor = 0;

// ------------------------------------------------------------------ reading
export function parseLog(text, name) {
  const lines = text.split(/\r?\n/);
  const sepOf = (l) => [",", ";", "\t"].map((s) => [s, l.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const isNum = (c) => c !== "" && !isNaN(+c);
  // the header: the first row with 2+ non-numeric cells that is followed (maybe after a units row) by numeric rows
  let h = -1, sep = ",";
  for (let i = 0; i < Math.min(lines.length - 2, 400); i++) {
    const l = lines[i]; if (!l.trim()) continue;
    const s = sepOf(l), c = cells(l, s);
    if (c.length < 2 || c.filter((x) => x && !isNum(x)).length < 2) continue;
    for (const j of [i + 1, i + 2, i + 3]) {
      const d = lines[j] && cells(lines[j], s);
      // as wide as the data under it: RaceStudio's metadata has a "Time","13:22:37" row over a mostly numeric
      // "Beacon Markers" row, which is not the channel header
      if (d && d.length >= c.length * 0.8 && c.length >= d.length * 0.8 && d.filter(isNum).length >= c.length * 0.6) { h = i; sep = s; break; }
    }
    if (h >= 0) break;
  }
  if (h < 0) throw new Error(`${name}: no header row followed by numbers was found`);
  const meta = {};
  for (let i = 0; i < h; i++) { const c = cells(lines[i], sepOf(lines[i])); if (c.length >= 2 && c[0] && c[1]) meta[c[0].replace(/:$/, "")] = c.slice(1).filter(Boolean).join(" "); }
  const head = cells(lines[h], sep).map((x, k) => x || `col ${k + 1}`);
  let start = h + 1, units = head.map(() => "");
  const u = cells(lines[start] || "", sep);
  if (u.length && u.filter(isNum).length === 0) { units = head.map((_, k) => (u[k] || "").replace(/^\[|\]$/g, "")); start++; }
  head.forEach((nm, k) => { const m = nm.match(/^(.*?)\s*[\[(]([^\])]+)[\])]\s*$/); if (m) { head[k] = m[1].trim(); if (!units[k]) units[k] = m[2]; } });
  const cols = head.map(() => []);
  for (let i = start; i < lines.length; i++) {
    const l = lines[i]; if (!l.trim()) continue;
    const c = cells(l, sep); if (c.length < head.length * 0.5) continue;
    for (let k = 0; k < head.length; k++) { const v = c[k]; cols[k].push(v === undefined || v === "" ? NaN : +v); }
  }
  let ti = head.findIndex((x) => ROLE_RX.time.test(x));
  if (ti < 0) ti = 0;
  const t = Float64Array.from(cols[ti]);
  if (!t.length) throw new Error(`${name}: no data rows`);
  // time in ms?
  if (/^ms$/i.test(units[ti]) || (t.length > 10 && t[t.length - 1] - t[0] > 1e5)) for (let i = 0; i < t.length; i++) t[i] /= 1000;
  const ch = {}, used = new Set();
  head.forEach((nm, k) => {
    if (k === ti) return;
    let key = nm, n = 2; while (used.has(key)) key = `${nm} (${n++})`; used.add(key);
    const d = Float64Array.from(cols[k]);
    let last = NaN, first = NaN; for (const v of d) if (!isNaN(v)) { first = v; break; }
    for (let i = 0; i < d.length; i++) { if (isNaN(d[i])) d[i] = isNaN(last) ? first : last; else last = d[i]; }   // hold gaps
    if (d.every((v) => isNaN(v))) return;
    ch[key] = { unit: units[k] || "", data: d, kind: "raw" };
  });
  const S = { id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name.replace(/\.[^.]+$/, ""), file: name, meta, t, ch, roles: {}, laps: [], color: COLORS[nextColor++ % COLORS.length] };
  guessRoles(S);
  derive(S);
  findLaps(S, "auto");
  return S;
}
function cells(l, sep) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === sep && !q) { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}
export function guessRoles(S) {
  for (const [role, rx] of Object.entries(ROLE_RX)) {
    if (role === "time" || S.roles[role]) continue;
    // also without an ECU prefix and channel index: "S8_RPM" -> RPM, "S8_tps1" -> tps, "S8_gear" -> gear
    const bare = (n) => n.replace(/\s*\(.*\)$/, "").replace(/^[A-Za-z]\d?_/, "").replace(/([A-Za-z])1$/, "$1");
    const hit = Object.keys(S.ch).find((n) => rx.test(n) || rx.test(n.replace(/\s*\(.*\)$/, ""))) || Object.keys(S.ch).find((n) => rx.test(bare(n)));
    if (hit) S.roles[role] = hit;
  }
  if (!S.roles.speed) { const w = Object.keys(S.ch).filter((n) => /wheel.*speed|speed.*(fl|fr|rl|rr)|^ws[ _]/i.test(n)); if (w.length) S.roles.speed = w[0]; }
}
/* SI value of a role's channel, or null. */
export function si(S, role) {
  const n = S.roles[role]; if (!n || !S.ch[n]) return null;
  const c = S.ch[n], u = (c.unit || "").toLowerCase().trim();
  let k = TO_SI[u];
  if (k === undefined) {
    if (role === "speed") k = median(c.data) > 60 ? 1 / 3.6 : 1;          // unlabelled: km/h if it looks like it
    else if (role === "ax" || role === "ay") k = maxAbs(c.data) < 4 ? 9.80665 : 1;   // in g if it looks like it
    else k = 1;
  }
  return k === 1 ? c.data : c.data.map((v) => v * k);
}
const median = (a) => { const b = Float64Array.from(a).sort(); return b[b.length >> 1] || 0; };
const maxAbs = (a) => { let m = 0; for (const v of a) if (Math.abs(v) > m) m = Math.abs(v); return m; };

/* Distance (from speed if the log has none), GPS position in metres, and accelerations from GPS if the log has none. */
export function derive(S) {
  const t = S.t, n = t.length, put = (name, unit, data, role) => { S.ch[name] = { unit, data, kind: "derived", role }; if (role) S.roles[role] = name; };
  const v = si(S, "speed");
  const la = S.roles.lat && S.ch[S.roles.lat].data, lo = S.roles.lon && S.ch[S.roles.lon].data;
  if (la && lo) {
    // no-fix samples: loggers write 0 or a far-off value (AiM: lat 0 / lon -89.997) when the fix drops, and the
    // position then jumps; hold the last good fix instead (a car is never > ~5 km from its median position, nor
    // moves faster than 100 m/s between samples)
    const med = (a) => { const b = Array.from(a).filter((x) => Math.abs(x) > 1).sort((p, q) => p - q); return b.length ? b[b.length >> 1] : 0; };
    const latM = med(la), lonM = med(lo), kx = 111320 * Math.cos(latM * Math.PI / 180), ky = 110574;
    const X = new Float64Array(n), Y = new Float64Array(n), good = new Uint8Array(n);
    let gx = NaN, gy = NaN, gt = -Infinity;
    for (let i = 0; i < n; i++) {
      let ok = Math.abs(la[i] - latM) < 0.05 && Math.abs(lo[i] - lonM) < 0.05;
      const x = (lo[i] - lonM) * kx, y = (la[i] - latM) * ky;
      if (ok && isFinite(gx) && Math.hypot(x - gx, y - gy) > 100 * Math.max(t[i] - gt, 0.05)) ok = false;
      if (ok) { gx = x; gy = y; gt = t[i]; good[i] = 1; }
      X[i] = gx; Y[i] = gy;
    }
    const first = good.indexOf(1);
    if (first >= 0) {
      for (let i = 0; i < first; i++) { X[i] = X[first]; Y[i] = Y[first]; }
      const x0 = X[first], y0 = Y[first]; for (let i = 0; i < n; i++) { X[i] -= x0; Y[i] -= y0; }
      put("GPS X", "m", X, "x"); put("GPS Y", "m", Y, "y");
      const nb = n - good.reduce((a, b) => a + b, 0);
      if (nb) { put("GPS fix good", "", Float64Array.from(good)); S.gpsBad = nb / n; }
    }
  }
  if (!S.roles.distance && v) {
    // GPS speed without a fix is noise (a parked car read 44 m/s): hold the last speed read with a good fix
    const fx = /gps/i.test(S.roles.speed || "") && S.ch["GPS fix good"]?.data, s = new Float64Array(n);
    let vh = 0; const vv = Float64Array.from(v, (x, i) => (fx && !fx[i] ? vh : (vh = x)));
    for (let i = 1; i < n; i++) s[i] = s[i - 1] + 0.5 * (vv[i] + vv[i - 1]) * Math.max(0, t[i] - t[i - 1]);
    put("Distance (from speed)", "m", s, "distance");
  }
  if (v && !S.roles.ax) put("Long acc (from speed)", "g", smooth(deriv(t, v), 5).map((a) => a / 9.80665), "ax");
  if (v && !S.roles.ay && S.roles.x) {
    const X = S.ch[S.roles.x].data, Y = S.ch[S.roles.y].data, hd = new Float64Array(n);
    for (let i = 1; i < n - 1; i++) hd[i] = Math.atan2(Y[i + 1] - Y[i - 1], X[i + 1] - X[i - 1]);
    hd[0] = hd[1]; hd[n - 1] = hd[n - 2];
    for (let i = 1; i < n; i++) { while (hd[i] - hd[i - 1] > Math.PI) hd[i] -= 2 * Math.PI; while (hd[i] - hd[i - 1] < -Math.PI) hd[i] += 2 * Math.PI; }
    const yr = deriv(t, smooth(hd, 7));
    put("Lat acc (from GPS)", "g", smooth(yr.map((w, i) => w * v[i] / 9.80665), 5), "ay");
  }
  if (S.roles.ax && S.roles.ay) { const ax = si(S, "ax"), ay = si(S, "ay"); put("Combined g", "g", ax.map((a, i) => Math.hypot(a, ay[i]) / 9.80665)); }
}

// ------------------------------------------------------------------ laps
/* mode: "auto" | "beacon" | "lap" | "gps" | "none"; gps uses S.gate {x, y} (default: where the car is at the middle of its moving time). */
export function findLaps(S, mode = "auto") {
  const t = S.t, n = t.length, s = S.roles.distance ? (S.ch[S.roles.distance].data) : null;
  let marks = null, used = "none";
  const tryBeacon = () => { const b = S.roles.beacon && S.ch[S.roles.beacon].data; if (!b) return null; const m = []; for (let i = 1; i < n; i++) if (b[i] > 0.5 && b[i - 1] <= 0.5) m.push(i); return m.length ? m : null; };
  const tryLap = () => { const L = S.roles.lap && S.ch[S.roles.lap].data; if (!L) return null; const m = []; for (let i = 1; i < n; i++) if (L[i] !== L[i - 1]) m.push(i); return m.length ? m : null; };
  const tryGps = () => {
    if (!S.roles.x) return null;
    const X = S.ch[S.roles.x].data, Y = S.ch[S.roles.y].data, v = si(S, "speed");
    let g = S.gate;
    if (!g) {
      // the gate: where the car is at the middle of its moving time (on the lap, past the pit exit of an endurance
      // stint); a car with under 3 s above 5 m/s (a single GPS spike) never got going and has no laps
      const mov = []; for (let i = 1; i < n; i++) if (v ? v[i] >= 5 : true) mov.push(i);
      let tm = 0; for (const i of mov) tm += Math.min(t[i] - t[i - 1], 0.5);
      if (tm < 3) return null;
      const i = mov[mov.length >> 1]; g = { x: X[i], y: Y[i], i };
    }
    // a lap counts only once the car has been > 50 m from the gate (creeping about the pits is not a lap)
    const m = []; let last = -Infinity, near = false, best = -1, bd = Infinity, away = true;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(X[i] - g.x, Y[i] - g.y);
      if (d > 50) away = true;
      if (d < 12) { near = true; if (d < bd) { bd = d; best = i; } }
      else if (near) { if (t[best] - last > 15 && away) { m.push(best); last = t[best]; away = false; } near = false; bd = Infinity; }
    }
    return m.length > 1 ? m : null;
  };
  if (mode === "beacon" || mode === "auto") { marks = tryBeacon(); if (marks) used = "beacon"; }
  if (!marks && (mode === "lap" || mode === "auto")) { marks = tryLap(); if (marks) used = "lap number"; }
  if (!marks && (mode === "gps" || mode === "auto")) { marks = tryGps(); if (marks) used = "GPS gate"; }
  const laps = [], mk = (i0, i1, kind) => laps.push({ n: laps.length, i0, i1, t0: t[i0], t1: t[i1], time: t[i1] - t[i0], s0: s ? s[i0] : 0, len: s ? s[i1] - s[i0] : 0, kind });
  if (!marks) mk(0, n - 1, "session");
  else {
    if (t[marks[0]] - t[0] > 2) mk(0, marks[0], "out");                // a fragment under 2 s is not an out lap
    for (let k = 0; k + 1 < marks.length; k++) mk(marks[k], marks[k + 1], "lap");
    if (t[n - 1] - t[marks[marks.length - 1]] > 2) mk(marks[marks.length - 1], n - 1, "in");
  }
  laps.forEach((L, k) => { L.n = k; L.label = L.kind === "lap" ? `Lap ${laps.filter((x, j) => j <= k && x.kind === "lap").length}` : L.kind === "out" ? "Out lap" : L.kind === "in" ? "In lap" : "Whole session"; });
  S.laps = laps; S.lapSource = used;
  return laps;
}
export const timedLaps = (S) => S.laps.filter((L) => L.kind === "lap" || L.kind === "session");
export const bestLap = (S) => { const L = timedLaps(S); return L.length ? L.reduce((a, b) => (b.time < a.time ? b : a)) : S.laps[0]; };

/* A lap's channel against lap distance (or lap time). */
export function lapSeries(S, L, name, x = "s") {
  const c = S.ch[name]; if (!c) return null;
  const xs = [], ys = [], sd = S.roles.distance ? S.ch[S.roles.distance].data : null;
  for (let i = L.i0; i <= L.i1; i++) { xs.push(x === "s" && sd ? sd[i] - L.s0 : S.t[i] - L.t0); ys.push(c.data[i]); }
  return { x: xs, y: ys };
}
/* Time into the lap at each distance of grid (for deltas and sectors). The compared lap's distance is scaled to the
   reference lap's length, so GPS or wheel-speed drift does not pile up. */
export function timeAtDistance(S, L, grid, refLen) {
  const sd = S.ch[S.roles.distance]?.data; if (!sd) return null;
  const k = refLen && L.len ? refLen / L.len : 1, xs = [], ts = [];
  let lastS = -Infinity;
  for (let i = L.i0; i <= L.i1; i++) { const x = (sd[i] - L.s0) * k; if (x > lastS) { xs.push(x); ts.push(S.t[i] - L.t0); lastS = x; } }
  return grid.map((g) => interp(xs, ts, g));
}
export function interp(xs, ys, x) {
  if (!xs.length) return NaN;
  if (x <= xs[0]) return ys[0]; if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1); return ys[lo] + f * (ys[hi] - ys[lo]);
}
/* Sector times of every timed lap over n equal-distance sectors of the reference lap; the theoretical best lap. */
export function sectors(S, ref, n = 6) {
  const laps = timedLaps(S), len = ref.len, edges = Array.from({ length: n + 1 }, (_, k) => (len * k) / n);
  const rows = laps.map((L) => { const tt = timeAtDistance(S, L, edges, len); return { lap: L, sec: tt ? tt.slice(1).map((v, k) => v - tt[k]) : [] }; });
  const best = Array.from({ length: n }, (_, k) => Math.min(...rows.map((r) => r.sec[k] ?? Infinity)));
  return { edges, rows, best, theoretical: best.reduce((a, b) => a + b, 0) };
}

// ------------------------------------------------------------------ processing
export function deriv(t, y) { const n = y.length, d = new Float64Array(n); for (let i = 1; i < n - 1; i++) d[i] = (y[i + 1] - y[i - 1]) / ((t[i + 1] - t[i - 1]) || 1e-9); d[0] = d[1]; d[n - 1] = d[n - 2]; return d; }
export function integral(t, y) { const n = y.length, o = new Float64Array(n); for (let i = 1; i < n; i++) o[i] = o[i - 1] + 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return o; }
export function smooth(y, w) { w = Math.max(1, Math.round(w)); if (w < 2) return Float64Array.from(y); const n = y.length, o = new Float64Array(n), h = w >> 1; let s = 0, c = 0; for (let i = 0; i < Math.min(n, h); i++) { s += y[i]; c++; } for (let i = 0; i < n; i++) { if (i + h < n) { s += y[i + h]; c++; } if (i - h - 1 >= 0) { s -= y[i - h - 1]; c--; } o[i] = s / c; } return o; }
/* Second-order Butterworth low-pass, run forward and back (no phase lag). fc in Hz, fs the sample rate. */
export function lowpass(y, fc, fs) {
  if (!(fc > 0) || !(fs > 0) || fc >= fs / 2) return Float64Array.from(y);
  const K = Math.tan(Math.PI * fc / fs), q = Math.SQRT2, nrm = 1 / (1 + K * q + K * K);
  const b0 = K * K * nrm, b1 = 2 * b0, b2 = b0, a1 = 2 * (K * K - 1) * nrm, a2 = (1 - K * q + K * K) * nrm;
  const pass = (x) => { const o = new Float64Array(x.length); let x1 = x[0], x2 = x[0], y1 = x[0], y2 = x[0]; for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; o[i] = v; } return o; };
  return pass(pass(y).reverse()).reverse();
}
export const sampleRate = (S) => { const t = S.t; return t.length > 1 ? (t.length - 1) / ((t[t.length - 1] - t[0]) || 1) : 1; };
export const safeName = (n) => n.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
/* A math channel from an expression over the session's channels (names with anything but letters, digits and _
   become _), e.g. "Lat_acc * 9.81", "sqrt(InlineAcc**2 + LateralAcc**2)", "RPM / (GPS_Speed / 3.6)". */
export function mathChannel(S, name, expr, unit = "") {
  const names = Object.keys(S.ch), ids = names.map(safeName);
  let f;
  try { f = new Function(...ids, "t", `const {sqrt,abs,sin,cos,tan,asin,acos,atan,atan2,min,max,PI,pow,sign,exp,log,log10,round,floor,ceil,hypot}=Math; return (${expr});`); }
  catch (e) { throw new Error("the expression does not read: " + e.message); }
  const used = names.filter((_, k) => new RegExp(`\\b${ids[k]}\\b`).test(expr));
  const n = S.t.length, out = new Float64Array(n), cols = names.map((nm) => (used.includes(nm) ? S.ch[nm].data : null));
  const args = new Array(ids.length + 1);
  for (let i = 0; i < n; i++) { for (let k = 0; k < ids.length; k++) args[k] = cols[k] ? cols[k][i] : 0; args[ids.length] = S.t[i]; const v = f(...args); out[i] = typeof v === "number" ? v : +v; }
  if (out.every((v) => isNaN(v))) throw new Error("the expression gives no numbers");
  S.ch[name] = { unit, data: out, kind: "math", expr };
  return S.ch[name];
}
export function stats(arr) {
  let mn = Infinity, mx = -Infinity, s = 0, n = 0;
  for (const v of arr) { if (isNaN(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; s += v; n++; }
  return { min: mn, max: mx, avg: n ? s / n : NaN };
}
/* Magnitude spectrum (FFT of a power-of-two window, Hann) of y sampled at fs: {f, a}. */
export function spectrum(y, fs) {
  let N = 1; while (N * 2 <= y.length && N < 65536) N *= 2;
  if (N < 16) return { f: [], a: [] };
  const re = new Float64Array(N), im = new Float64Array(N), off = Math.floor((y.length - N) / 2);
  let mean = 0; for (let i = 0; i < N; i++) mean += y[off + i]; mean /= N;
  for (let i = 0; i < N; i++) re[i] = (y[off + i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) { const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr; re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai; re[i + k] += ar; im[i + k] += ai; const t2 = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t2; } } }
  const f = [], a = []; for (let k = 1; k < N / 2; k++) { f.push(k * fs / N); a.push(2 * Math.hypot(re[k], im[k]) / N * 2); }
  return { f, a };
}
/* A CSV of the chosen channels of one lap (or the whole session), for RaceStudio, Excel or the lap sim. */
export function toCSV(S, names, L) {
  const i0 = L ? L.i0 : 0, i1 = L ? L.i1 : S.t.length - 1;
  const head = ["Time", ...names].map((n) => `"${n}"`).join(","), units = ["s", ...names.map((n) => S.ch[n].unit || "")].map((u) => `"${u}"`).join(",");
  const rows = [];
  for (let i = i0; i <= i1; i++) rows.push([(S.t[i] - (L ? L.t0 : 0)).toFixed(3), ...names.map((n) => +S.ch[n].data[i].toPrecision(7))].join(","));
  return [`"Format","UConn FSAE lap sim data analysis export"`, `"Session","${S.name}"`, "", head, units, ...rows].join("\n") + "\n";
}
