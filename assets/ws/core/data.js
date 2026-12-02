/* Data sources. The workspace never reads files directly: everything comes through here, so the
   back end (today the pre-built site bundle + the Pyodide engine; later a team server or the HPC)
   can change in one place.

   A Run is one set of lap results that can be plotted and compared:
     {id, label, source: "baseline" | "sim" | "log" | "multibody", car, events: {ev: {channels, x?, y?, summary?}}}
   A logged run (CSV from RaceStudio, or any CSV with a time column) becomes a Run whose single
   "event" is the log itself, with distance integrated from speed when it has no distance channel. */

const ver = (meta) => encodeURIComponent(meta?.built || "");

export async function getJSON(path, meta) {
  let r;
  try { r = await fetch(`${path}?v=${ver(meta)}`); } catch (e) { throw new Error(`${path} could not be loaded (${e.message}). Serve the site: python .github/build.py --serve`); }
  if (!r.ok) throw new Error(`${path} is missing (HTTP ${r.status})`);
  return r.json();
}

/* What each input does to the simulation (fsae_lapsim/web/export_input_effects.py): sets inp.effect / inp.why.
   No tag = it changes lap times; "unused" / "estimator" ones are hidden unless asked for. */
export const EFFECT = {
  unused: { label: "not used", hide: true },
  estimator: { label: "BMS estimator", hide: true },
  display: { label: "no lap-time effect" },
  transient: { label: "transient check only" },
};
let effects;
async function loadEffects(meta) {
  if (effects === undefined) { try { effects = await getJSON("assets/data/input_effects.json", meta); } catch { effects = null; } }
  return effects;
}

export async function loadCar(car, meta) {
  const d = await getJSON(`assets/data/${car}.json`, meta);
  const t = (await loadEffects(meta))?.cars?.[car] || {};
  for (const i of d.schema.inputs) { i.effect = t[i.key]?.effect || null; i.why = t[i.key]?.why || ""; }
  return { bundle: d, baseline: runFromResult(d.result, car, "baseline", "Baseline (pre-computed)") };
}

export async function loadMultibody(car, meta) {
  try { return await getJSON(`assets/data/mb/${car}.json`, meta); } catch { return null; }
}

export function runFromResult(result, car, source, label) {
  const events = {};
  for (const [ev, lap] of Object.entries(result.laps || {})) {
    if (!lap || lap.error || !lap.channels) continue;
    events[ev] = { channels: lap.channels, x: lap.x, y: lap.y, summary: lap.summary, time: lap.time };
  }
  return { id: source + ":" + Date.now().toString(36), label, source, car, events, result };
}

/* ---------------------------------------------------------------- logged data (CSV) */
const UNIT_SCALE = { kph: 1 / 3.6, "km/h": 1 / 3.6, mph: 0.44704, g: 9.80665 };
const ALIASES = {           // AiM / RaceStudio defaults -> lap-sim channel names
  t: ["time", "time [s]", "t"], v: ["gps speed", "speed", "v", "gps_speed"],
  ax: ["inlineacc", "gps longacc", "longacc", "ax"], ay: ["lateralacc", "gps latacc", "latacc", "ay"],
  s: ["distance", "dist", "gps distance", "s"], rpm: ["rpm", "engine rpm"], throttle: ["tps", "throttle", "pps"],
  yaw_rate: ["yawrate", "yaw rate", "gyro z"], steer: ["steering", "steer", "steering angle"],
};

export function parseCSV(text, name) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  // RaceStudio exports start with a metadata block; the header is the first row whose first cell is a time label
  let h = lines.findIndex((l) => /^"?time"?\s*[,;\t]/i.test(l));
  if (h < 0) h = 0;
  const sep = [",", ";", "\t"].sort((a, b) => lines[h].split(b).length - lines[h].split(a).length)[0];
  const cells = (l) => l.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
  const head = cells(lines[h]);
  let unitsRow = null, start = h + 1;
  if (lines[start] && cells(lines[start]).every((c) => isNaN(parseFloat(c)))) { unitsRow = cells(lines[start]); start++; }
  const cols = head.map(() => []);
  for (let i = start; i < lines.length; i++) {
    const c = cells(lines[i]);
    if (c.length < head.length * 0.5) continue;
    head.forEach((_, j) => cols[j].push(parseFloat(c[j])));
  }
  const channels = {}, rename = {};
  head.forEach((nm, j) => {
    const low = nm.toLowerCase();
    const std = Object.keys(ALIASES).find((k) => ALIASES[k].includes(low)) || nm;
    if (channels[std]) return;
    const unit = (unitsRow?.[j] || (nm.match(/\[(.*)\]/) || [])[1] || "").toLowerCase();
    const k = UNIT_SCALE[unit] || 1;
    channels[std] = k === 1 ? cols[j] : cols[j].map((v) => v * k);
    rename[nm] = std;
  });
  if (!channels.t) throw new Error(`${name}: no time column (expected a column named Time)`);
  if (!channels.s && channels.v) {
    const s = [0];
    for (let i = 1; i < channels.t.length; i++) s.push(s[i - 1] + 0.5 * (channels.v[i] + channels.v[i - 1]) * (channels.t[i] - channels.t[i - 1]));
    channels.s = s;
  }
  return { id: "log:" + name + ":" + Date.now().toString(36), label: name.replace(/\.[^.]+$/, ""), source: "log", car: null,
    events: { log: { channels } }, rename };
}
