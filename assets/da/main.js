/* Data Analysis (data.html): the team's logged runs, RaceStudio-style, and the real car against the lap simulation.

   Sessions & laps (left): every imported run, its laps (beacon, lap-number channel or a GPS gate), the reference lap
   (best by default) and the laps overlaid on it. Channels (left): click to add to the active graph pane.
   Views: Graphs (stacked panes on distance or time, time delta to the reference, shared cursor), Track map, Scatter
   (G-G and any X-Y), Histogram, Frequency (FFT), Report (lap table, sectors, theoretical best), Processing (math
   channels, filters, derivative / integral, scale, channel roles, lap splitting, export), Sim vs real (the lap sim on
   the logged course, or against a competition event; where the time goes; the model calibrated to the car), and
   Optimize the car (the lap sim's sensitivity and optimizer on the calibrated car, on the logged course or for
   points). The heavy parts run the lap sim's Python in this page (assets/js/worker.js, Pyodide). */
import { Engine } from "../ws/core/engine.js";
import { loadCar, getJSON } from "../ws/core/data.js";
import { el, $, fmt } from "../ws/ui/dom.js";
import * as LG from "./log.js";

const CARS = { ic: "CT-17 IC", ev: "CT-17 EV" };
const EVN = { acceleration: "Acceleration", skidpad: "Skidpad", autocross: "Autocross", endurance: "Endurance" };
const pref = { get(k, d) { try { const v = localStorage.getItem("da." + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, put(k, v) { try { localStorage.setItem("da." + k, JSON.stringify(v)); } catch { /* private */ } } };

const D = {
  sessions: [], ref: null, shown: new Set(), panes: pref.get("panes", [["role:speed"], ["role:ax", "role:ay"], ["role:throttle", "role:brake"], ["role:rpm"]]), pane: 0,
  x: pref.get("x", "s"), delta: pref.get("delta", true), tab: pref.get("tab", "graphs"), cursor: null, car: pref.get("car", "ic"), bundles: {}, meta: {},
  car_ov: pref.get("carov", { ic: {}, ev: {} }), simcmp: {}, opt: {}, mapColor: "role:speed", scatter: pref.get("scatter", { x: "role:ay", y: "role:ax", c: "role:speed" }),
  hist: { ch: "role:throttle", bins: 30 }, freq: { ch: "role:speed" }, report: pref.get("report", ["role:rpm", "role:throttle"]),
};
const status = (t, s = "") => { $("#ws-status").textContent = t; $("#ws-dot").className = "dot " + s; };
const engine = new Engine((t, s) => status(t, s));
const L0 = (k) => (k.startsWith("role:") ? LG.ROLE_NAMES[k.slice(5)] || k.slice(5) : k);

// ------------------------------------------------------------------ channels across sessions
/* A pane entry is a channel name or "role:<role>"; each session plots its own channel for it. */
function chOf(S, key) {
  if (key.startsWith("role:")) return S.roles[key.slice(5)] || null;
  if (S.ch[key]) return key;
  for (const T of D.sessions) { const r = Object.entries(T.roles).find(([, n]) => n === key); if (r && S.roles[r[0]]) return S.roles[r[0]]; }
  return null;
}
const unitOf = (key) => { for (const S of D.sessions) { const n = chOf(S, key); if (n) return S.ch[n].unit || ""; } return ""; };
const labelOf = (key) => { const u = unitOf(key); if (key.startsWith("role:")) { const S = D.sessions.find((s) => chOf(s, key)); return `${S ? chOf(S, key) : L0(key)}${u ? ` [${u}]` : ""}`; } return `${key}${u ? ` [${u}]` : ""}`; };
const lapKey = (S, L) => `${S.id}:${L.n}`;
function shownLaps() {
  const out = [];
  for (const S of D.sessions) for (const L of S.laps) if (D.shown.has(lapKey(S, L))) out.push({ S, L });
  if (D.ref && !out.some((x) => x.S === D.ref.S && x.L === D.ref.L)) out.unshift(D.ref);
  return out.sort((a, b) => (a.S === D.ref?.S && a.L === D.ref?.L ? -1 : b.S === D.ref?.S && b.L === D.ref?.L ? 1 : 0));
}
const LAPCOL = ["#2a78d6", "#eb6834", "#1baf7a", "#a855f7", "#eda100", "#e34948", "#0ea5b7", "#6250d6", "#8a9099", "#008300"];
const colorOf = (S, L) => { const all = shownLaps(); const i = all.findIndex((x) => x.S === S && x.L === L); return LAPCOL[(i < 0 ? 0 : i) % LAPCOL.length]; };
const lapName = (S, L) => `${D.sessions.length > 1 ? S.name + " · " : ""}${L.label} ${L.time ? fmt(L.time, 5) + " s" : ""}`;

// ------------------------------------------------------------------ import
async function addSession(text, name) {
  const S = LG.parseLog(text, name);
  S.text = text;
  D.sessions.push(S);
  const b = LG.bestLap(S);
  if (!D.ref) D.ref = { S, L: b };
  D.shown.add(lapKey(S, b));
  status(`${name}: ${Object.keys(S.ch).length} channels, ${S.t.length.toLocaleString()} samples at ${fmt(LG.sampleRate(S), 3)} Hz, ${LG.timedLaps(S).length} lap(s) by ${S.lapSource}`, "ok");
  drawLeft(); draw();
}
function importFiles() {
  const i = el("input", { type: "file", accept: ".csv,.txt,.tsv", multiple: true });
  i.onchange = async () => { for (const f of i.files) { try { await addSession(await f.text(), f.name); } catch (e) { status(`${f.name}: ${e.message}`, "err"); } } };
  i.click();
}

// ------------------------------------------------------------------ left: sessions, laps, channels
function drawLeft() {
  const box = $("#da-sessions");
  if (!D.sessions.length) { box.replaceChildren(el("div", { class: "muted small" }, "No runs yet. Import a RaceStudio or MoTeC CSV export (or any CSV with a Time column), or open the sample run.")); }
  else box.replaceChildren(...D.sessions.map((S) => {
    const best = LG.bestLap(S);
    return el("div", { class: "da-sess" },
      el("div", { class: "da-sess-h" }, el("i", { style: { background: S.color } }), el("b", { title: S.file }, S.name),
        el("button", { class: "mini", title: "Close this run", onclick: () => { D.sessions = D.sessions.filter((x) => x !== S); if (D.ref?.S === S) D.ref = D.sessions[0] ? { S: D.sessions[0], L: LG.bestLap(D.sessions[0]) } : null; drawLeft(); draw(); } }, "✕")),
      S.meta && Object.keys(S.meta).length ? el("div", { class: "small muted da-meta" }, Object.entries(S.meta).filter(([k]) => /vehicle|racer|driver|track|date|session|comment/i.test(k)).map(([k, v]) => `${k}: ${v}`).join(" · ")) : null,
      el("table", { class: "da-laps" }, el("tbody", {}, S.laps.map((L) => {
        const isRef = D.ref?.S === S && D.ref?.L === L, on = D.shown.has(lapKey(S, L)) || isRef;
        return el("tr", { class: (isRef ? "ref " : "") + (L === best && L.kind === "lap" ? "best" : "") },
          el("td", {}, el("input", { type: "checkbox", checked: on || null, disabled: isRef || null, title: "Overlay this lap", onchange: (e) => { if (e.target.checked) D.shown.add(lapKey(S, L)); else D.shown.delete(lapKey(S, L)); drawLeft(); draw(); } })),
          el("td", {}, el("i", { class: "sw", style: { background: on ? colorOf(S, L) : "transparent" } }), L.label),
          el("td", { class: "num" }, fmt(L.time, 5)),
          el("td", { class: "num muted" }, L.kind === "lap" && L !== best ? `+${(L.time - best.time).toFixed(2)}` : L === best && L.kind === "lap" ? "best" : ""),
          el("td", {}, el("button", { class: "mini" + (isRef ? " on" : ""), title: "Reference lap: everything is compared with it", onclick: () => { D.ref = { S, L }; D.shown.add(lapKey(S, L)); drawLeft(); draw(); } }, "ref")));
      }))),
      el("div", { class: "small muted" }, `${LG.timedLaps(S).length} lap(s) by ${S.lapSource}`));
  }));
  drawChannels();
}
function drawChannels() {
  const q = $("#da-chfind").value.trim().toLowerCase(), box = $("#da-channels");
  const names = new Map();
  for (const S of D.sessions) for (const [n, c] of Object.entries(S.ch)) if (!names.has(n)) names.set(n, { c, role: Object.entries(S.roles).find(([, v]) => v === n)?.[0] });
  const rows = [...names.entries()].filter(([n, x]) => !q || n.toLowerCase().includes(q) || (x.role && LG.ROLE_NAMES[x.role]?.toLowerCase().includes(q)));
  const inPane = new Set(D.panes[D.pane] || []);
  box.replaceChildren(...rows.map(([n, x]) => el("button", { class: "da-ch" + (inPane.has(n) || (x.role && inPane.has("role:" + x.role)) ? " on" : "") + " k-" + x.c.kind,
    title: `${n}${x.c.unit ? " [" + x.c.unit + "]" : ""}${x.role ? " · " + LG.ROLE_NAMES[x.role] : ""}${x.c.expr ? " = " + x.c.expr : ""}\nClick: add to the active pane · Shift-click: a new pane`,
    onclick: (e) => addToPane(x.role ? "role:" + x.role : n, e.shiftKey) }, el("span", {}, n), x.c.unit ? el("small", {}, x.c.unit) : null)));
  if (!rows.length) box.append(el("div", { class: "muted small" }, D.sessions.length ? "No channel matches." : "Channels appear when a run is imported."));
}
function addToPane(key, fresh) {
  if (fresh || !D.panes.length) { D.panes.push([key]); D.pane = D.panes.length - 1; }
  else { const p = D.panes[D.pane]; const i = p.indexOf(key); if (i >= 0) p.splice(i, 1); else p.push(key); if (!p.length) { D.panes.splice(D.pane, 1); D.pane = Math.max(0, D.pane - 1); } }
  pref.put("panes", D.panes); if (D.tab !== "graphs") setTab("graphs"); else draw(); drawChannels();
}

// ------------------------------------------------------------------ tabs
const TABS = [["graphs", "Graphs"], ["map", "Track map"], ["scatter", "Scatter"], ["hist", "Histogram"], ["freq", "Frequency"], ["report", "Report"], ["proc", "Processing"], ["sim", "Sim vs real"], ["opt", "Optimize the car"]];
function setTab(t) { D.tab = t; pref.put("tab", t); drawTabs(); draw(); }
function drawTabs() { $("#da-tabs").replaceChildren(...TABS.map(([id, l]) => el("button", { role: "tab", class: "da-tab" + (D.tab === id ? " on" : ""), "aria-selected": D.tab === id, onclick: () => setTab(id) }, l))); }
const VIEWS = {};
function draw() {
  const v = $("#da-view");
  v.querySelectorAll(".js-plotly-plot").forEach((p) => Plotly.purge(p));
  if (!D.sessions.length && !["sim", "opt"].includes(D.tab)) {
    v.replaceChildren(el("div", { class: "da-empty" }, el("h2", {}, "Bring in a logged run"),
      el("p", {}, "RaceStudio 3: open the run, File → Export → CSV, all channels, one time base (20 Hz or more). MoTeC i2: File → Export → CSV. Any CSV with a Time column also works; GPS speed, latitude / longitude and the accelerometers are found by name."),
      el("div", {}, el("button", { class: "btn primary", onclick: importFiles }, "Import runs…"), el("button", { class: "btn", onclick: loadSample }, "Open the sample run")),
      el("p", { class: "muted small" }, "Then: overlay laps, add math channels and filters, read the track map, sectors and the theoretical best, set the real car against the lap simulation, and optimize the real car with the simulation's own tools.")));
    return;
  }
  const fail = (e) => { console.error(e); v.replaceChildren(el("div", { class: "da-empty err" }, "This view failed: " + e.message)); };
  try { Promise.resolve((VIEWS[D.tab] || VIEWS.graphs)(v)).catch(fail); } catch (e) { fail(e); }
}
const plotEl = (h) => el("div", { class: "da-plot", style: { height: h } });
const layoutBase = (extra = {}) => Object.assign({ margin: { l: 56, r: 16, t: 10, b: 36 }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
  font: { family: getComputedStyle(document.body).fontFamily, size: 11, color: getComputedStyle(document.body).getPropertyValue("--text-2") || "#47526a" }, showlegend: false }, extra);
const axis = (a = {}) => Object.assign({ gridcolor: "rgba(127,140,160,.18)", zerolinecolor: "rgba(127,140,160,.35)", linecolor: "rgba(127,140,160,.35)", automargin: true }, a);
const PCONF = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"] };
/* An axis title that fits along px pixels: broken onto up to three lines (at " / " first, then spaces), the last one ended
   with … when there is still too much, so a title never runs past its pane into the next one. */
const fitTitle = (text, px, fs = 10) => {
  const max = Math.max(6, Math.floor(px / (fs * 0.6))), words = String(text).split(/(?<= \/) | (?=\/)|\s+/).filter(Boolean), lines = [];
  let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (t.length <= max || !cur) cur = t; else { lines.push(cur); cur = w; } }
  if (cur) lines.push(cur);
  const out = lines.slice(0, 3).map((l) => (l.length > max ? l.slice(0, max - 1) + "…" : l));
  if (lines.length > 3) out[2] = (out[2].length >= max ? out[2].slice(0, max - 1) : out[2]) + "…";
  return out.join("<br>");
};

// ---- Graphs: stacked panes, the reference lap and the overlaid laps, time delta on top
VIEWS.graphs = (v) => {
  const laps = shownLaps(), ref = D.ref;
  const tools = el("div", { class: "da-tools" },
    el("div", { class: "seg" }, ...[["s", "Distance"], ["t", "Time"]].map(([k, l]) => el("button", { class: D.x === k ? "on" : "", onclick: () => { D.x = k; pref.put("x", k); draw(); } }, l))),
    el("label", {}, el("input", { type: "checkbox", checked: D.delta || null, onchange: (e) => { D.delta = e.target.checked; pref.put("delta", D.delta); draw(); } }), " Time delta to the reference lap"),
    el("span", { class: "muted small" }, "Click a channel on the left to add it to the active pane (shift-click: a new pane). Click the graph to place the cursor."),
    el("span", { class: "spacer" }),
    el("button", { class: "btn small", onclick: () => { D.panes.push([]); D.pane = D.panes.length - 1; pref.put("panes", D.panes); draw(); drawChannels(); } }, "Add pane"),
    el("button", { class: "btn small", onclick: () => { D.panes = [["role:speed"], ["role:ax", "role:ay"], ["role:throttle", "role:brake"], ["role:rpm"]]; D.pane = 0; pref.put("panes", D.panes); draw(); drawChannels(); } }, "Default layout"));
  const paneBar = el("div", { class: "da-panes" }, ...D.panes.map((p, i) => el("span", { class: "da-pane" + (i === D.pane ? " on" : ""), onclick: () => { D.pane = i; drawChannels(); paneBar.querySelectorAll(".da-pane").forEach((x, j) => x.classList.toggle("on", j === i)); } },
    `${i + 1}: ${p.length ? p.map(L0).map((s) => s.replace(/ acceleration/, " acc")).join(", ") : "empty"}`, el("button", { class: "mini", title: "Remove this pane", onclick: (e) => { e.stopPropagation(); D.panes.splice(i, 1); D.pane = Math.min(D.pane, D.panes.length - 1); pref.put("panes", D.panes); draw(); drawChannels(); } }, "✕"))));
  const panes = D.panes.filter((p) => p.length);
  const useDelta = D.delta && ref && laps.length > 1 && D.x === "s" && ref.S.roles.distance;
  const rows = panes.length + (useDelta ? 1 : 0);
  const H = Math.max(320, 70 + rows * 150), p = plotEl(H + "px"), cur = el("div", { class: "da-cursor" });
  v.replaceChildren(tools, paneBar, p, cur);
  if (!rows) return;
  const traces = [], layout = layoutBase({ hovermode: "x unified", xaxis: axis({ title: { text: D.x === "s" ? "distance into the lap [m]" : "time into the lap [s]" }, showspikes: true, spikemode: "across", spikethickness: 1, spikecolor: "#888" }), shapes: [] });
  const gap = 0.035, h = (1 - gap * (rows - 1)) / rows, paneH = (H - 70) * h;          // a pane's height in pixels, for its title
  layout.xaxis.anchor = rows > 1 ? "y" + rows : "y";                                       // the distance or time scale under the bottom pane, not between the first two
  let row = 0;
  const yax = (r) => (r === 0 ? "y" : "y" + (r + 1)), ykey = (r) => (r === 0 ? "yaxis" : "yaxis" + (r + 1));
  const dom = (r) => { const top = 1 - r * (h + gap); return [Math.max(0, top - h), top]; };
  if (useDelta) {
    const grid = []; for (let s = 0; s <= ref.L.len; s += Math.max(1, ref.L.len / 800)) grid.push(s);
    const tr = LG.timeAtDistance(ref.S, ref.L, grid, ref.L.len);
    for (const { S, L } of laps) { if (S === ref.S && L === ref.L) continue; const tc = LG.timeAtDistance(S, L, grid, ref.L.len); if (!tc) continue;
      traces.push({ x: grid, y: tc.map((t, i) => t - tr[i]), name: "Δt " + lapName(S, L), yaxis: yax(row), mode: "lines", line: { width: 1.6, color: colorOf(S, L) }, hovertemplate: "%{y:+.3f} s" }); }
    layout[ykey(row)] = axis({ domain: dom(row), title: { text: fitTitle("Δt [s]", paneH) }, zeroline: true });
    row++;
  }
  for (const pane of panes) {
    for (const key of pane) for (const { S, L } of laps) {
      const n = chOf(S, key); if (!n) continue;
      const se = LG.lapSeries(S, L, n, D.x);
      const dash = pane.length > 1 ? ["solid", "dot", "dash", "dashdot"][pane.indexOf(key) % 4] : "solid";
      traces.push({ x: se.x, y: se.y, name: `${n} · ${lapName(S, L)}`, yaxis: yax(row), mode: "lines", line: { width: S === ref?.S && L === ref?.L ? 1.8 : 1.3, color: colorOf(S, L), dash }, hovertemplate: `%{y:.4~g}` });
    }
    layout[ykey(row)] = axis({ domain: dom(row), title: { text: fitTitle(pane.length === 1 ? labelOf(pane[0]) : pane.map(L0).join(" / "), paneH), font: { size: 10 } } });
    row++;
  }
  if (D.cursor != null) layout.shapes.push({ type: "line", xref: "x", yref: "paper", x0: D.cursor, x1: D.cursor, y0: 0, y1: 1, line: { color: "#e34948", width: 1 } });
  Plotly.newPlot(p, traces, layout, PCONF);
  const showCursor = (x) => cursorTable(cur, x, panes, laps);
  p.on("plotly_click", (e) => { D.cursor = e.points[0].x; Plotly.relayout(p, { shapes: [{ type: "line", xref: "x", yref: "paper", x0: D.cursor, x1: D.cursor, y0: 0, y1: 1, line: { color: "#e34948", width: 1 } }] }); showCursor(D.cursor); });
  let pend = null; p.on("plotly_hover", (e) => { cancelAnimationFrame(pend); const x = e.points[0].x; pend = requestAnimationFrame(() => showCursor(x)); });
  showCursor(D.cursor ?? 0);
};
function cursorTable(box, x, panes, laps) {
  const keys = [...new Set(panes.flat())];
  const at = (S, L, n) => { const se = LG.lapSeries(S, L, n, D.x); return LG.interp(se.x, se.y, x); };
  box.replaceChildren(el("table", { class: "da-ct" }, el("thead", {}, el("tr", {}, el("th", {}, `${D.x === "s" ? "at " + fmt(x, 4) + " m" : "at " + fmt(x, 4) + " s"}`), ...laps.map(({ S, L }) => el("th", {}, el("i", { class: "sw", style: { background: colorOf(S, L) } }), lapName(S, L))))),
    el("tbody", {}, keys.map((k) => el("tr", {}, el("td", {}, labelOf(k)), ...laps.map(({ S, L }) => { const n = chOf(S, k); return el("td", { class: "num" }, n ? fmt(at(S, L, n), 4) : "–"); }))))));
}

// ---- Track map
VIEWS.map = (v) => {
  const laps = shownLaps(), ref = D.ref;
  const keys = channelKeys();
  const sel = el("select", { onchange: (e) => { D.mapColor = e.target.value; draw(); } }, keys.map((k) => el("option", { value: k, selected: k === D.mapColor || null }, labelOf(k))));
  const p = plotEl("calc(100vh - 210px)");
  v.replaceChildren(el("div", { class: "da-tools" }, el("span", {}, "Color the reference lap by "), sel, el("span", { class: "muted small" }, "Other shown laps are drawn as lines. The red dot is the graphs' cursor.")), p);
  if (!ref || !ref.S.roles.x) { p.replaceWith(el("div", { class: "da-empty" }, "This run has no GPS latitude / longitude, so there is no track map. Check the channel roles under Processing.")); return; }
  const X = ref.S.ch[ref.S.roles.x].data, Y = ref.S.ch[ref.S.roles.y].data, n = chOf(ref.S, D.mapColor), c = n ? ref.S.ch[n].data : null;
  const xs = [], ys = [], cs = [];
  for (let i = ref.L.i0; i <= ref.L.i1; i++) { xs.push(X[i]); ys.push(Y[i]); cs.push(c ? c[i] : 0); }
  const traces = laps.filter((x) => !(x.S === ref.S && x.L === ref.L) && x.S.roles.x).map(({ S, L }) => { const a = S.ch[S.roles.x].data, b = S.ch[S.roles.y].data, xx = [], yy = []; for (let i = L.i0; i <= L.i1; i++) { xx.push(a[i]); yy.push(b[i]); } return { x: xx, y: yy, mode: "lines", line: { color: colorOf(S, L), width: 1 }, hoverinfo: "skip", opacity: 0.6 }; });
  traces.push({ x: xs, y: ys, mode: "markers", marker: { size: 4, color: cs, colorscale: "Turbo", colorbar: { thickness: 10, title: { text: n ? labelOf(D.mapColor) : "", side: "right" } } }, text: cs.map((q) => fmt(q, 4)), hovertemplate: "%{text}<extra></extra>" });
  if (D.cursor != null) { const se = LG.lapSeries(ref.S, ref.L, ref.S.roles.x, D.x), sy = LG.lapSeries(ref.S, ref.L, ref.S.roles.y, D.x); traces.push({ x: [LG.interp(se.x, se.y, D.cursor)], y: [LG.interp(sy.x, sy.y, D.cursor)], mode: "markers", marker: { size: 12, color: "#e34948", line: { color: "#fff", width: 2 } }, hoverinfo: "skip" }); }
  Plotly.newPlot(p, traces, layoutBase({ hovermode: "closest", xaxis: axis({ visible: false }), yaxis: axis({ visible: false, scaleanchor: "x" }), margin: { l: 10, r: 10, t: 10, b: 10 } }), PCONF);
};
function channelKeys() {
  const roles = new Set(), names = new Set();
  for (const S of D.sessions) { for (const r of Object.keys(S.roles)) if (LG.ROLE_NAMES[r]) roles.add("role:" + r); for (const n of Object.keys(S.ch)) if (!Object.values(S.roles).includes(n)) names.add(n); }
  return [...roles, ...names];
}

// ---- Scatter (G-G and any X-Y)
VIEWS.scatter = (v) => {
  const keys = channelKeys(), sc = D.scatter, put = () => { pref.put("scatter", sc); draw(); };
  const pick = (k) => el("select", { onchange: (e) => { sc[k] = e.target.value; put(); } }, (k === "c" ? [["", "lap color"]] : []).concat(keys.map((x) => [x, labelOf(x)])).map(([x, l]) => el("option", { value: x, selected: sc[k] === x || null }, l)));
  const pre = (l, x, y, c) => el("button", { class: "btn small", onclick: () => { Object.assign(sc, { x, y, c }); put(); } }, l);
  const p = plotEl("calc(100vh - 220px)");
  v.replaceChildren(el("div", { class: "da-tools" }, "X ", pick("x"), " Y ", pick("y"), " color ", pick("c"), el("span", { class: "spacer" }),
    pre("G-G diagram", "role:ay", "role:ax", "role:speed"), pre("Gearing (rpm against speed)", "role:speed", "role:rpm", ""), pre("Throttle against speed", "role:speed", "role:throttle", "")), p);
  const traces = [];
  for (const { S, L } of shownLaps()) {
    const nx = chOf(S, sc.x), ny = chOf(S, sc.y), nc = sc.c ? chOf(S, sc.c) : null; if (!nx || !ny) continue;
    const xs = [], ys = [], cs = []; for (let i = L.i0; i <= L.i1; i++) { xs.push(S.ch[nx].data[i]); ys.push(S.ch[ny].data[i]); if (nc) cs.push(S.ch[nc].data[i]); }
    traces.push({ x: xs, y: ys, mode: "markers", type: "scattergl", name: lapName(S, L), marker: { size: 3, color: nc ? cs : colorOf(S, L), colorscale: nc ? "Turbo" : undefined, showscale: !!nc && !traces.length, colorbar: nc ? { thickness: 10, title: { text: labelOf(sc.c), side: "right" } } : undefined, opacity: 0.7 } });
  }
  const gg = sc.x === "role:ay" && sc.y === "role:ax";
  if (gg) for (const r of [0.5, 1, 1.5, 2]) { const k = unitOf("role:ay").toLowerCase() === "g" ? r : r * 9.80665; traces.push({ x: Array.from({ length: 73 }, (_, i) => k * Math.cos(i * Math.PI / 36)), y: Array.from({ length: 73 }, (_, i) => k * Math.sin(i * Math.PI / 36)), mode: "lines", line: { color: "rgba(127,140,160,.35)", width: 1, dash: "dot" }, hoverinfo: "skip", showlegend: false }); }
  Plotly.newPlot(p, traces, layoutBase({ hovermode: "closest", showlegend: traces.length > 1, legend: { orientation: "h", y: 1.05 }, xaxis: axis({ title: { text: labelOf(sc.x) } }), yaxis: axis({ title: { text: labelOf(sc.y) }, scaleanchor: gg ? "x" : undefined }) }), PCONF);
};

// ---- Histogram
VIEWS.hist = (v) => {
  const keys = channelKeys(), H = D.hist;
  const p = plotEl("calc(100vh - 230px)");
  v.replaceChildren(el("div", { class: "da-tools" }, "Channel ", el("select", { onchange: (e) => { H.ch = e.target.value; draw(); } }, keys.map((k) => el("option", { value: k, selected: H.ch === k || null }, labelOf(k)))),
    " bins ", el("input", { type: "number", value: H.bins, min: 5, max: 200, style: { width: "64px" }, onchange: (e) => { H.bins = +e.target.value; draw(); } }),
    el("span", { class: "muted small" }, "Share of the lap's time in each bin: throttle and brake use, damper velocity, rpm in each gear…")), p);
  const traces = [];
  for (const { S, L } of shownLaps()) { const n = chOf(S, H.ch); if (!n) continue; const y = Array.from(S.ch[n].data.subarray(L.i0, L.i1 + 1)); traces.push({ x: y, type: "histogram", nbinsx: H.bins, histnorm: "percent", name: lapName(S, L), marker: { color: colorOf(S, L) }, opacity: 0.6 }); }
  Plotly.newPlot(p, traces, layoutBase({ barmode: "overlay", showlegend: traces.length > 1, legend: { orientation: "h", y: 1.05 }, xaxis: axis({ title: { text: labelOf(H.ch) } }), yaxis: axis({ title: { text: "% of the lap's samples" } }) }), PCONF);
};

// ---- Frequency
VIEWS.freq = (v) => {
  const keys = channelKeys(), F = D.freq;
  const p = plotEl("calc(100vh - 230px)");
  v.replaceChildren(el("div", { class: "da-tools" }, "Channel ", el("select", { onchange: (e) => { F.ch = e.target.value; draw(); } }, keys.map((k) => el("option", { value: k, selected: F.ch === k || null }, labelOf(k)))),
    el("span", { class: "muted small" }, "Amplitude spectrum (Hann window) of each shown lap: ride and pitch frequencies from damper or accelerometer channels, vibration, filter cut-offs.")), p);
  const traces = [];
  for (const { S, L } of shownLaps()) { const n = chOf(S, F.ch); if (!n) continue; const sp = LG.spectrum(S.ch[n].data.subarray(L.i0, L.i1 + 1), LG.sampleRate(S)); traces.push({ x: sp.f, y: sp.a, mode: "lines", name: lapName(S, L), line: { color: colorOf(S, L), width: 1.4 } }); }
  Plotly.newPlot(p, traces, layoutBase({ hovermode: "x unified", showlegend: traces.length > 1, legend: { orientation: "h", y: 1.05 }, xaxis: axis({ title: { text: "frequency [Hz]" }, type: "log" }), yaxis: axis({ title: { text: `amplitude${unitOf(F.ch) ? " [" + unitOf(F.ch) + "]" : ""}` }, type: "log" }) }), PCONF);
};

// ---- Report: laps, sectors, theoretical best
VIEWS.report = (v) => {
  const ref = D.ref, out = [];
  const keys = channelKeys(), extra = D.report;
  const add = el("select", { onchange: (e) => { if (e.target.value && !extra.includes(e.target.value)) { extra.push(e.target.value); pref.put("report", extra); draw(); } } }, el("option", { value: "" }, "Add a channel to the table…"), keys.map((k) => el("option", { value: k }, labelOf(k))));
  const nsec = el("input", { type: "number", value: pref.get("nsec", 6), min: 2, max: 30, style: { width: "56px" }, onchange: (e) => { pref.put("nsec", +e.target.value); draw(); } });
  out.push(el("div", { class: "da-tools" }, add, el("span", {}, "Sectors "), nsec, el("span", { class: "spacer" }), el("button", { class: "btn small", onclick: () => downloadReport() }, "Download CSV")));
  for (const S of D.sessions) {
    const best = LG.bestLap(S), v0 = LG.si(S, "speed"), ax = LG.si(S, "ax"), ay = LG.si(S, "ay");
    const cols = ["lap", "time [s]", "Δ best [s]", "v max [km/h]", "v min [km/h]", "v avg [km/h]", "lat max [g]", "brake max [g]", "drive max [g]", ...extra.flatMap((k) => [`${labelOf(k)} min`, "max", "avg"])];
    const rows = S.laps.map((L) => {
      const seg = (a) => (a ? a.subarray(L.i0, L.i1 + 1) : null), st = (a) => (a ? LG.stats(a) : { min: NaN, max: NaN, avg: NaN });
      const sv = st(seg(v0)), sax = st(seg(ax)), say = st(seg(ay)?.map(Math.abs));
      return [L.label, L.time, L.kind === "lap" ? L.time - best.time : NaN, sv.max * 3.6, sv.min * 3.6, sv.avg * 3.6, say.max / 9.80665, -sax.min / 9.80665, sax.max / 9.80665,
        ...extra.flatMap((k) => { const n = chOf(S, k); const s = n ? LG.stats(S.ch[n].data.subarray(L.i0, L.i1 + 1)) : { min: NaN, max: NaN, avg: NaN }; return [s.min, s.max, s.avg]; })];
    });
    out.push(el("h3", {}, S.name), table(cols, rows, (r) => (S.laps[rows.indexOf(r)] === best ? "best" : "")));
    if (extra.length) out.push(el("div", { class: "small" }, ...extra.map((k) => el("span", { class: "chip-x" }, labelOf(k), el("button", { class: "mini", onclick: () => { extra.splice(extra.indexOf(k), 1); pref.put("report", extra); draw(); } }, "✕")))));
    if (S.roles.distance && LG.timedLaps(S).length) {
      const sec = LG.sectors(S, ref && ref.S === S ? ref.L : best, +nsec.value || 6);
      out.push(el("h4", {}, "Sectors (equal distance on the reference lap)"),
        table(["lap", ...sec.best.map((_, k) => `S${k + 1} [s]`), "total [s]"], sec.rows.map((r) => [r.lap.label, ...r.sec, r.sec.reduce((a, b) => a + b, 0)]), null, (ci, val) => (ci > 0 && ci <= sec.best.length && Math.abs(val - sec.best[ci - 1]) < 1e-9 ? "best" : "")),
        el("p", {}, el("b", {}, `Theoretical best ${fmt(sec.theoretical, 5)} s`), ` (the best of every sector), against the best lap's ${fmt(best.time, 5)} s: ${fmt(best.time - sec.theoretical, 3)} s on the table.`));
    }
  }
  v.replaceChildren(el("div", { class: "da-scroll" }, ...out));
};
function table(cols, rows, rowCls, cellCls) {
  return el("div", { class: "da-tw" }, el("table", { class: "da-t" }, el("thead", {}, el("tr", {}, cols.map((c) => el("th", {}, c)))),
    el("tbody", {}, rows.map((r) => el("tr", { class: rowCls ? rowCls(r) : "" }, r.map((x, i) => el("td", { class: (typeof x === "number" ? "num " : "") + (cellCls ? cellCls(i, x) : "") }, typeof x === "number" ? (isNaN(x) ? "–" : fmt(x, 5)) : x)))))));
}
function downloadReport() {
  const lines = [];
  for (const S of D.sessions) { lines.push(`"${S.name}"`, "lap,time_s,kind"); for (const L of S.laps) lines.push(`${L.label},${L.time.toFixed(3)},${L.kind}`); lines.push(""); }
  save("laps.csv", lines.join("\n"), "text/csv");
}
const save = (name, text, type = "text/plain") => { const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); };

// ---- Processing: math, filters, roles, laps, export
VIEWS.proc = (v) => {
  const S = D.ref?.S || D.sessions[0], all = Object.keys(S.ch);
  const chSel = (id) => el("select", { id }, all.map((n) => el("option", { value: n }, n + (S.ch[n].unit ? ` [${S.ch[n].unit}]` : ""))));
  const inp = (id, ph, w = "150px", val = "") => el("input", { id, placeholder: ph, value: val, style: { width: w } });
  const apply = (fn) => { try { const msg = fn(); status(msg, "ok"); drawLeft(); draw(); } catch (e) { status(e.message, "err"); } };
  const each = (fn) => { let k = 0; for (const T of D.sessions) { try { fn(T); k++; } catch (e) { /* that run lacks a channel */ } } return k; };
  const card = (title, note, ...kids) => el("section", { class: "da-card" }, el("h3", {}, title), note ? el("p", { class: "muted small" }, note) : null, ...kids);
  const math = card("Math channel", `Any expression of this run's channels (spaces and symbols in names become _), and t for time. Functions: sqrt abs sin cos tan atan2 min max pow exp log hypot. Applied to every open run that has the channels.`,
    el("div", { class: "da-row" }, inp("m-name", "name, e.g. Combined_g"), inp("m-unit", "unit", "70px"), inp("m-expr", "e.g. sqrt(InlineAcc**2 + LateralAcc**2)", "380px"),
      el("button", { class: "btn small primary", onclick: () => apply(() => { const name = $("#m-name").value.trim(), ex = $("#m-expr").value.trim(); if (!name || !ex) throw new Error("give the channel a name and an expression"); const k = each((T) => LG.mathChannel(T, name, ex, $("#m-unit").value.trim())); if (!k) throw new Error("no open run has every channel that expression uses"); return `${name} = ${ex} added to ${k} run(s)`; }) }, "Add")),
    el("details", {}, el("summary", { class: "small" }, "Channel names to use"), el("div", { class: "small mono" }, all.map(LG.safeName).join("  "))));
  const filt = card("Filter", "Moving average over N samples, or a 2nd-order Butterworth low-pass run forward and back (no phase lag).",
    el("div", { class: "da-row" }, chSel("f-ch"), el("select", { id: "f-kind" }, el("option", { value: "lp" }, "Low-pass [Hz]"), el("option", { value: "ma" }, "Moving average [samples]")), inp("f-k", "value", "80px", "5"),
      el("button", { class: "btn small primary", onclick: () => apply(() => { const n = $("#f-ch").value, kind = $("#f-kind").value, k = +$("#f-k").value; const name = `${n} ${kind === "lp" ? k + " Hz" : "avg " + k}`;
        const c = each((T) => { const m = chOf(T, n); if (!m) throw 0; const d = T.ch[m]; T.ch[name] = { unit: d.unit, data: kind === "lp" ? LG.lowpass(d.data, k, LG.sampleRate(T)) : LG.smooth(d.data, k), kind: "math", expr: `${kind === "lp" ? "lowpass" : "average"}(${n}, ${k})` }; }); return `${name} added to ${c} run(s)`; }) }, "Add")));
  const calc = card("Derivative, integral, scale", "Rate of change against time, the time integral, or a × channel + b (unit conversions, offsets, sensor calibration).",
    el("div", { class: "da-row" }, chSel("c-ch"), el("select", { id: "c-op" }, el("option", { value: "d" }, "derivative d/dt"), el("option", { value: "i" }, "integral ∫dt"), el("option", { value: "s" }, "scale a·x + b")), inp("c-a", "a", "70px", "1"), inp("c-b", "b", "70px", "0"), inp("c-unit", "unit", "70px"),
      el("button", { class: "btn small primary", onclick: () => apply(() => { const n = $("#c-ch").value, op = $("#c-op").value, a = +$("#c-a").value, b = +$("#c-b").value, u = $("#c-unit").value.trim();
        const name = op === "d" ? `d ${n}/dt` : op === "i" ? `∫ ${n} dt` : `${n} scaled`;
        const c = each((T) => { const m = chOf(T, n); if (!m) throw 0; const d = T.ch[m]; T.ch[name] = { unit: u || (op === "d" ? (d.unit ? d.unit + "/s" : "/s") : op === "i" ? (d.unit ? d.unit + "·s" : "s") : d.unit), data: op === "d" ? LG.deriv(T.t, d.data) : op === "i" ? LG.integral(T.t, d.data) : d.data.map((x) => a * x + b), kind: "math", expr: name }; });
        return `${name} added to ${c} run(s)`; }) }, "Add")));
  const roles = card("Channel roles", "Which of this run's channels the analysis uses for speed, distance, position, accelerations… Found by name when the run is read; change them here if a logger names them differently.",
    el("table", { class: "da-t" }, el("tbody", {}, Object.entries(LG.ROLE_NAMES).map(([r, l]) => el("tr", {}, el("td", {}, l), el("td", {}, el("select", { onchange: (e) => { if (e.target.value) S.roles[r] = e.target.value; else delete S.roles[r]; if (["speed", "lat", "lon"].includes(r)) { for (const k of Object.keys(S.ch)) if (S.ch[k].kind === "derived") { if (S.roles.distance === k) delete S.roles.distance; if (S.roles.x === k) delete S.roles.x; if (S.roles.y === k) delete S.roles.y; delete S.ch[k]; } LG.derive(S); LG.findLaps(S); } drawLeft(); draw(); } },
      el("option", { value: "" }, "— none —"), Object.keys(S.ch).map((n) => el("option", { value: n, selected: S.roles[r] === n || null }, n)))))))));
  const laps = card("Laps", `Now split by ${S.lapSource}. Beacon: the lap-marker channel. Lap number: a channel that counts laps. GPS gate: where the car crosses a line at the start / finish (the graphs' cursor on the reference lap, or where the car is halfway through its running time).`,
    el("div", { class: "da-row" }, ...[["auto", "Automatic"], ["beacon", "Beacon"], ["lap", "Lap number"], ["gps", "GPS gate"], ["none", "Whole session"]].map(([m, l]) => el("button", { class: "btn small", onclick: () => apply(() => {
      if (m === "gps" && D.cursor != null && D.ref?.S === S && S.roles.x) { const sx = LG.lapSeries(S, D.ref.L, S.roles.x, D.x), sy = LG.lapSeries(S, D.ref.L, S.roles.y, D.x); S.gate = { x: LG.interp(sx.x, sx.y, D.cursor), y: LG.interp(sy.x, sy.y, D.cursor) }; }
      LG.findLaps(S, m === "none" ? "none" : m); D.ref = { S, L: LG.bestLap(S) }; for (const k of [...D.shown]) if (k.startsWith(S.id + ":")) D.shown.delete(k); D.shown.add(lapKey(S, D.ref.L)); return `${S.name}: ${LG.timedLaps(S).length} lap(s) by ${S.lapSource}`; }) }, l))));
  const exp = card("Export", "The reference lap's (or the whole run's) channels as a CSV: for RaceStudio, a spreadsheet, or the lap sim's notebooks.",
    el("div", { class: "da-row" }, el("button", { class: "btn small", onclick: () => save(`${S.name}_${D.ref.L.label.replace(/\s+/g, "")}.csv`, LG.toCSV(S, all, D.ref.L), "text/csv") }, "Reference lap"), el("button", { class: "btn small", onclick: () => save(`${S.name}_all.csv`, LG.toCSV(S, all, null), "text/csv") }, "Whole run")));
  const made = Object.entries(S.ch).filter(([, c]) => c.kind === "math");
  const list = made.length ? card("Channels made here", null, el("table", { class: "da-t" }, el("tbody", {}, made.map(([n, c]) => el("tr", {}, el("td", {}, n), el("td", { class: "mono small" }, c.expr || ""), el("td", {}, c.unit), el("td", {}, el("button", { class: "mini", onclick: () => { for (const T of D.sessions) delete T.ch[n]; drawLeft(); draw(); } }, "Remove"))))))) : null;
  v.replaceChildren(el("div", { class: "da-scroll da-proc" }, el("p", { class: "muted" }, `Working on ${S.name} (the reference lap's run). Math and filters go to every open run that has the channels.`), math, filt, calc, laps, roles, exp, list));
};

// ------------------------------------------------------------------ the real car against the lap sim
async function bundle(car) { if (!D.bundles[car]) D.bundles[car] = await loadCar(car, D.meta); return D.bundles[car]; }
const carOv = () => (D.car_ov[D.car] = D.car_ov[D.car] || {});
const saveOv = () => pref.put("carov", D.car_ov);
function carChanges(title = "The real car (what the logs say)") {
  const ov = carOv(), keys = Object.keys(ov), b = D.bundles[D.car]?.bundle;
  const inp = (k) => b?.schema.inputs.find((i) => i.key === k);
  return el("section", { class: "da-card" }, el("h3", {}, title),
    keys.length ? el("table", { class: "da-t" }, el("thead", {}, el("tr", {}, el("th", {}, "input"), el("th", {}, "baseline"), el("th", {}, "the real car"), el("th", {}, ""))),
      el("tbody", {}, keys.map((k) => el("tr", {}, el("td", { class: "mono small" }, k.split(":")[1]), el("td", { class: "num" }, fmt(inp(k)?.value, 5)), el("td", { class: "num" }, el("b", {}, fmt(ov[k], 5))),
        el("td", {}, el("button", { class: "mini", onclick: () => { delete ov[k]; saveOv(); draw(); } }, "Undo"))))))
      : el("p", { class: "muted small" }, "Nothing yet: this is the baseline car. Calibrate it to a logged run (Sim vs real) and put the optimizer's values in (Optimize the car)."),
    keys.length ? el("div", { class: "da-row" },
      el("button", { class: "btn small primary", title: "Open the full-car simulation with these inputs", onclick: () => { localStorage.setItem("lapsim.handoff", JSON.stringify({ car: D.car, overrides: ov, from: "data analysis" })); location.href = `index.html#${D.car}/overview`; } }, "Run it in the full-car simulation"),
      el("button", { class: "btn small", onclick: () => { D.car_ov[D.car] = {}; saveOv(); draw(); } }, "Back to the baseline")) : null);
}
VIEWS.sim = async (v) => {
  const S = D.ref?.S, c = (D.simcmp[D.car] = D.simcmp[D.car] || {});
  const src = pref.get("simsrc", "course");
  const head = el("div", { class: "da-tools" }, el("div", { class: "seg" }, ...[["course", "The lap sim on this logged course"], ["event", "A competition event of the lap sim"]].map(([k, l]) => el("button", { class: src === k ? "on" : "", onclick: () => { pref.put("simsrc", k); draw(); } }, l))),
    el("span", { class: "muted small" }, `Car: ${CARS[D.car]}${Object.keys(carOv()).length ? ` with ${Object.keys(carOv()).length} change(s) from the logs` : " (baseline)"}. Change the car at the top right.`));
  if (!S) { v.replaceChildren(head, el("div", { class: "da-empty" }, "Import a logged run first."), carChanges()); return; }
  const body = el("div", { class: "da-scroll" });
  v.replaceChildren(head, body);
  if (src === "event") return simEvent(body, S);
  const key = `${S.id}|${JSON.stringify(carOv())}`, res = c[key];
  const go = el("button", { class: "btn primary", onclick: async () => {
    go.disabled = true; status("Simulating the car on the logged course (the first run starts the Python engine, about 20 s)…", "busy");
    try { c[key] = await engine.call("log_import", [D.car, S.text, carOv()]); status("The lap sim drove the logged course.", "ok"); } catch (e) { status("The comparison failed: " + e.message, "err"); }
    draw(); } }, res ? "Simulate again" : "Simulate this car on the logged course");
  body.append(el("p", {}, "The lap sim rebuilds the course from the run's GPS (the curvature of every good lap), drives the car on it from the same start, and sets it against the best lap. It also fits the car's grip to the run's cornering and, where the car coasts, its drag and rolling resistance."), go);
  if (!res) { body.append(carChanges()); return; }
  const M = res.measured, P = res.predicted;
  if (P.error) { body.append(el("div", { class: "note warn" }, P.error)); }
  body.append(el("div", { class: "da-kpis" },
    kpi("Measured (best lap)", `${fmt(M.time_s, 5)} s`, `lap ${M.lap} of ${res.laps.length || 1}`),
    !P.error ? kpi("Lap sim on this course", `${fmt(P.time_s, 5)} s`, `${P.start} start, ${fmt(P.track_length_m, 4)} m`) : null,
    !P.error ? kpi("Model against the car", `${P.delta_s > 0 ? "+" : ""}${fmt(P.delta_s, 3)} s`, `${fmt(P.delta_pct, 3)} % ${P.delta_s < 0 ? "faster than the car: the car has more to give, or the model is optimistic" : "slower than the car"}`) : null));
  if (!P.error && M.s && P.s) {
    const p1 = plotEl("300px"), p2 = plotEl("180px");
    body.append(el("h3", {}, "Speed on the course"), p1, el("h3", {}, "Where the time goes (cumulative: above zero the car is behind the model)"), p2);
    const grid = []; const len = Math.min(M.s[M.s.length - 1], P.s[P.s.length - 1]); for (let s = 0; s <= len; s += len / 600) grid.push(s);
    const tm = cumTime(M.s, M.v, grid), tp = cumTime(P.s, P.v, grid);
    Plotly.newPlot(p1, [{ x: M.s, y: M.v.map((x) => x * 3.6), name: "measured", mode: "lines", line: { color: "#47526a", width: 1.6 } }, { x: P.s, y: P.v.map((x) => x * 3.6), name: "lap sim", mode: "lines", line: { color: "#2a78d6", width: 1.8 } }],
      layoutBase({ hovermode: "x unified", showlegend: true, legend: { orientation: "h", y: 1.1 }, xaxis: axis({ title: { text: "distance [m]" } }), yaxis: axis({ title: { text: "speed [km/h]" } }) }), PCONF);
    Plotly.newPlot(p2, [{ x: grid, y: tm.map((t, i) => t - tp[i]), mode: "lines", fill: "tozeroy", line: { color: "#eb6834", width: 1.5 }, hovertemplate: "%{y:+.2f} s<extra></extra>" }],
      layoutBase({ hovermode: "x unified", xaxis: axis({ title: { text: "distance [m]" } }), yaxis: axis({ title: { text: "car − model [s]" } }) }), PCONF);
    body.append(el("h3", {}, "Corners: minimum speed"), cornerTable(M, P));
    const secs = 8, edges = Array.from({ length: secs + 1 }, (_, k) => len * k / secs), te = cumTime(M.s, M.v, edges), tpe = cumTime(P.s, P.v, edges);
    body.append(el("h3", {}, "Sectors"), table(["sector", "from [m]", "to [m]", "car [s]", "model [s]", "car − model [s]"], edges.slice(1).map((e, k) => [`S${k + 1}`, edges[k], e, te[k + 1] - te[k], tpe[k + 1] - tpe[k], (te[k + 1] - te[k]) - (tpe[k + 1] - tpe[k])]), null, (ci, val) => (ci === 5 && val > 0.15 ? "warn" : "")));
  }
  if (res.gg) {
    const g = D.bundles[D.car]?.bundle?.result?.subsystems?.ggv, p = plotEl("380px"), t = [{ x: res.gg.ay, y: res.gg.ax, mode: "markers", type: "scattergl", name: "the car", marker: { size: 3, color: "#8a9099" } }];
    if (g?.speeds) [1, Math.floor(g.speeds.length / 2), g.speeds.length - 1].forEach((k, i) => { const s = g.speeds[k]; t.push({ x: [...s.ay.map((a) => -a).reverse(), ...s.ay, ...s.ay.slice().reverse(), ...s.ay.map((a) => -a)], y: [...s.ax_acc.slice().reverse(), ...s.ax_acc, ...s.ax_brk.slice().reverse().map((a) => -a), ...s.ax_brk.map((a) => -a)], mode: "lines", name: `model ${(s.v * 3.6).toFixed(0)} km/h`, line: { width: 2, color: ["#9cc0ee", "#2a78d6", "#0B2152"][i] } }); });
    body.append(el("h3", {}, "Grip: the car's G-G against the model's envelope"), p);
    Plotly.newPlot(p, t, layoutBase({ hovermode: "closest", showlegend: true, legend: { orientation: "h", y: 1.08 }, xaxis: axis({ title: { text: "lateral [g]" } }), yaxis: axis({ title: { text: "longitudinal [g]" }, scaleanchor: "x" }) }), PCONF);
  }
  const cal = res.calibration || {}, sug = [];
  if (cal.grip?.lambda_mu_suggested != null) sug.push(["vehicle:tires.lambda_mu", cal.grip.lambda_mu_suggested, `grip scale ${fmt(cal.grip.lambda_mu_now, 4)} → ${fmt(cal.grip.lambda_mu_suggested, 4)}: the car corners at ${(100 * cal.grip.ratio).toFixed(1)} % of the model's limit (${cal.grip.samples} samples)`]);
  if (cal.grip?.skipped) sug.push([null, null, cal.grip.skipped]);
  if (cal.coastdown?.CdA != null) sug.push(["vehicle:aero.calib_CdA", cal.coastdown.CdA, `drag area ${fmt(cal.coastdown.CdA, 4)} m² ± ${fmt(cal.coastdown.CdA_sd, 2)} (coast-down, ${cal.coastdown.n} samples)`], ["vehicle:tires.rolling_resistance", cal.coastdown.Crr, `rolling resistance ${fmt(cal.coastdown.Crr, 3)} (coast-down)`]);
  body.append(el("section", { class: "da-card" }, el("h3", {}, "Calibrate the model to the car"),
    sug.length ? el("table", { class: "da-t" }, el("tbody", {}, sug.map(([k, val, why]) => el("tr", {}, el("td", {}, why), el("td", {}, k ? el("button", { class: "btn small", onclick: () => { carOv()[k] = +(+val).toPrecision(6); saveOv(); status(`${k.split(":")[1]} = ${fmt(val, 5)} is in the real car. Simulate again to see the model with it.`, "ok"); draw(); } }, carOv()[k] === +(+val).toPrecision(6) ? "In the car ✓" : "Use in the real car") : ""))))) : el("p", { class: "muted" }, "This run gives nothing to calibrate."),
    el("p", { class: "muted small" }, "These go into the real car below, which Optimize the car starts from.")), carChanges());
  if (res.qc) body.append(el("details", { class: "da-card" }, el("summary", {}, `What the lap sim's cleaning did to each channel (${res.channels.length} channels read)`), table(res.qc.columns, res.qc.rows)));
};
const kpi = (k, v, d) => el("div", { class: "tp-kpi" }, el("span", {}, k), el("b", {}, v), d ? el("small", {}, d) : null);
function cumTime(s, v, grid) { const t = [0]; for (let i = 1; i < s.length; i++) t.push(t[i - 1] + (s[i] - s[i - 1]) / Math.max(0.5, 0.5 * (v[i] + v[i - 1]))); return grid.map((g) => LG.interp(s, t, g)); }
function cornerTable(M, P) {
  const mins = []; const v = P.v, s = P.s, w = 15;
  for (let i = w; i < v.length - w; i++) { let isMin = true; for (let j = i - w; j <= i + w; j++) if (v[j] < v[i]) { isMin = false; break; } if (isMin && (!mins.length || s[i] - mins[mins.length - 1].s > 20)) mins.push({ s: s[i], vp: v[i] }); }
  const rows = mins.map((m, k) => { let vm = Infinity; for (let i = 0; i < M.s.length; i++) if (Math.abs(M.s[i] - m.s) < 15) vm = Math.min(vm, M.v[i]); return [`C${k + 1}`, m.s, vm * 3.6, m.vp * 3.6, (vm - m.vp) * 3.6]; });
  return table(["corner", "at [m]", "car min [km/h]", "model min [km/h]", "car − model [km/h]"], rows, null, (ci, val) => (ci === 4 && val < -3 ? "warn" : ""));
}
async function simEvent(body, S) {
  const b = (await bundle(D.car)).bundle, ev = pref.get("simev", "endurance"), lap = b.result.laps[ev], ref = D.ref;
  body.append(el("div", { class: "da-tools" }, "Event ", el("select", { onchange: (e) => { pref.put("simev", e.target.value); draw(); } }, Object.keys(EVN).map((k) => el("option", { value: k, selected: k === ev || null }, EVN[k]))),
    el("span", { class: "muted small" }, "The reference lap against the lap sim's baseline lap of the event, on distance scaled to the same length. Meaningful when the run was driven on that event's course; otherwise use the logged course.")));
  if (!lap?.channels) { body.append(el("div", { class: "da-empty" }, "No such lap in the lap sim's results.")); return; }
  const c = lap.channels, len = c.s[c.s.length - 1], k = ref.L.len ? len / ref.L.len : 1, v = LG.si(S, "speed");
  const ms = [], mv = []; const sd = S.ch[S.roles.distance].data; for (let i = ref.L.i0; i <= ref.L.i1; i++) { ms.push((sd[i] - ref.L.s0) * k); mv.push(v[i]); }
  const p = plotEl("320px"), p2 = plotEl("180px"), grid = []; for (let s = 0; s <= len; s += len / 600) grid.push(s);
  body.append(el("div", { class: "da-kpis" }, kpi("Reference lap", `${fmt(ref.L.time, 5)} s`, `${fmt(ref.L.len, 4)} m`), kpi(`Lap sim ${EVN[ev]}`, `${fmt(c.t[c.t.length - 1], 5)} s`, `${fmt(len, 4)} m`)), p, el("h3", {}, "Cumulative time: car − model"), p2);
  Plotly.newPlot(p, [{ x: ms, y: mv.map((x) => x * 3.6), name: "the car", mode: "lines", line: { color: "#47526a", width: 1.5 } }, { x: c.s, y: c.v.map((x) => x * 3.6), name: "lap sim", mode: "lines", line: { color: "#2a78d6", width: 1.8 } }],
    layoutBase({ hovermode: "x unified", showlegend: true, legend: { orientation: "h", y: 1.1 }, xaxis: axis({ title: { text: "distance [m]" } }), yaxis: axis({ title: { text: "speed [km/h]" } }) }), PCONF);
  const tm = cumTime(ms, mv, grid), tp = cumTime(c.s, c.v, grid);
  Plotly.newPlot(p2, [{ x: grid, y: tm.map((t, i) => t - tp[i]), mode: "lines", fill: "tozeroy", line: { color: "#eb6834", width: 1.5 } }], layoutBase({ xaxis: axis({ title: { text: "distance [m]" } }), yaxis: axis({ title: { text: "[s]" } }) }), PCONF);
  body.append(carChanges());
}

// ------------------------------------------------------------------ optimize the real car
const OPT_DEFAULT = ["vehicle:front.spring_rate", "vehicle:rear.spring_rate", "vehicle:brakes.front_bias", "vehicle:front.static_camber_deg", "vehicle:rear.static_camber_deg", "vehicle:aero.calib_ClA"];
VIEWS.opt = async (v) => {
  const S = D.ref?.S, b = (await bundle(D.car)).bundle, O = (D.opt[D.car] = D.opt[D.car] || { picks: OPT_DEFAULT.filter((k) => b.schema.inputs.some((i) => i.key === k)), objective: "course", calibrate: true, span: 15, effort: "3,3" });
  const inputs = b.schema.inputs.filter((i) => i.key.startsWith("vehicle:") && i.kind === "number" && i.value != null && i.value !== 0 && !/\.components\.|adjustab|^vehicle:(sim|events)\./.test(i.key) && !["unused", "estimator"].includes(i.effect));
  const filt = el("input", { type: "search", placeholder: `Filter ${inputs.length} inputs…` }), chips = el("div", { class: "da-chips" });
  const drawChips = () => chips.replaceChildren(...inputs.filter((i) => !filt.value.trim() || i.key.includes(filt.value.trim()) || O.picks.includes(i.key)).slice(0, 120).map((i) => el("button", { class: "da-chipb" + (O.picks.includes(i.key) ? " on" : ""), title: i.note || "", onclick: () => { const k = O.picks.indexOf(i.key); if (k >= 0) O.picks.splice(k, 1); else if (O.picks.length < 8) O.picks.push(i.key); drawChips(); } }, i.key.split(":")[1])));
  filt.oninput = drawChips; drawChips();
  const out = el("div");
  const need = () => { if (!S && O.objective === "course") throw new Error("import a logged run first: the logged course is the objective"); if (!O.picks.length) throw new Error("pick at least one input"); };
  const sens = el("button", { class: "btn", onclick: async () => { try { need(); } catch (e) { return status(e.message, "err"); } sens.disabled = true; status(`Sensitivity on the logged course: ${1 + 2 * O.picks.length} simulations…`, "busy");
    try { O.sens = await engine.call("log_sensitivity", [D.car, S.text, O.picks, carOv(), O.calibrate]); status("Sensitivity done.", "ok"); } catch (e) { status("Sensitivity failed: " + e.message, "err"); } sens.disabled = false; draw(); } }, "Which inputs matter (on the logged course)");
  const go = el("button", { class: "btn primary", onclick: async () => { try { need(); } catch (e) { return status(e.message, "err"); }
    const [it, pop] = O.effort.split(",").map(Number), n = pop * O.picks.length * (it + 1) + 10;
    if (!confirm(`About ${n} lap simulations in your browser${O.objective === "events" ? " (all three events each: slow)" : " on the logged course"}. Several minutes; the page stays usable. Start?`)) return;
    go.disabled = true; status("Optimizing the real car…", "busy"); const t0 = performance.now();
    try { O.res = await engine.call("log_optimize", [D.car, S?.text || "", O.picks, carOv(), O.calibrate, O.objective, ["acceleration", "skidpad", "autocross"], O.span / 100, it, pop, false]); status(`Optimization finished in ${((performance.now() - t0) / 60000).toFixed(1)} min.`, "ok"); }
    catch (e) { status("Optimization failed: " + e.message, "err"); } go.disabled = false; draw(); } }, "Search for a better set-up");
  v.replaceChildren(el("div", { class: "da-scroll" },
    el("p", {}, "The lap sim's own optimizer, on the real car: the model is first calibrated to the logged run (grip from its cornering, drag and rolling resistance from its coasting), and then searched for the set-up that is fastest ", el("b", {}, "on the course the car was actually driven"), ", or that scores the most points at the competition."),
    el("section", { class: "da-card" }, el("h3", {}, "Inputs to change (up to 8)"), filt, chips,
      el("div", { class: "da-row" },
        el("label", {}, "Objective ", el("select", { onchange: (e) => { O.objective = e.target.value; } }, el("option", { value: "course", selected: O.objective === "course" || null }, "Fastest lap on the logged course"), el("option", { value: "events", selected: O.objective === "events" || null }, "Most points: acceleration, skidpad, autocross"))),
        el("label", {}, el("input", { type: "checkbox", checked: O.calibrate || null, onchange: (e) => { O.calibrate = e.target.checked; } }), " Calibrate to the run first"),
        el("label", {}, "Range ± ", el("input", { type: "number", value: O.span, min: 2, max: 40, style: { width: "56px" }, onchange: (e) => { O.span = +e.target.value; } }), " %"),
        el("select", { onchange: (e) => { O.effort = e.target.value; } }, [["3,3", "Quick look"], ["5,4", "Normal"], ["9,5", "Thorough (slow)"]].map(([k, l]) => el("option", { value: k, selected: O.effort === k || null }, l)))),
      el("div", { class: "da-row" }, sens, go, el("span", { class: "muted small" }, S ? `Run: ${S.name}, best lap ${fmt(LG.bestLap(S).time, 5)} s` : "No run imported: only the points objective works"))),
    out, carChanges()));
  if (O.sens) {
    const r = O.sens, t = r.table, c = (n) => t.columns.indexOf(n), rows = t.rows.slice().sort((a, x) => Math.abs(x[c("d_score_per_step")]) - Math.abs(a[c("d_score_per_step")])), dtc = t.columns.find((x) => x.startsWith("dt_")), p = plotEl(Math.max(200, 60 + 28 * rows.length) + "px");
    out.append(el("section", { class: "da-card" }, el("h3", {}, "Which inputs matter on the logged course"),
      el("p", { class: "muted small" }, `${r.simulations} simulations on ${fmt(r.course.length_m, 4)} m. Bars: lap-time change for a +5 % step (blue: faster).` + (Object.keys(r.calibration.overrides).length ? ` Calibrated: ${Object.entries(r.calibration.overrides).map(([k, x]) => `${k.split(":")[1]} ${fmt(x, 4)}`).join(", ")}.` : "")), p));
    Plotly.newPlot(p, [{ type: "bar", orientation: "h", y: rows.map((x) => x[c("param")]), x: rows.map((x) => x[c(dtc)]), marker: { color: rows.map((x) => (x[c(dtc)] <= 0 ? "#2a78d6" : "#eb6834")) }, hovertemplate: "%{y}: %{x:+.3f} s<extra></extra>" }],
      layoutBase({ hovermode: "closest", margin: { l: 190, r: 16, t: 6, b: 36 }, xaxis: axis({ title: { text: "lap time change for +5 % [s]" } }), yaxis: axis({ autorange: "reversed" }) }), PCONF);
  }
  if (O.res) {
    const r = O.res, p = plotEl("200px");
    out.append(el("section", { class: "da-card" }, el("h3", {}, "Better set-up"),
      r.course ? el("div", { class: "da-kpis" }, kpi("The car (measured)", `${fmt(r.course.measured_time_s, 5)} s`, "best lap of the run"), kpi("Model, calibrated", `${fmt(r.course.model_time_s, 5)} s`, "on the logged course"), kpi("Model, optimized", `${fmt(r.course.best_time_s, 5)} s`, `${fmt(r.course.gain_s, 3)} s faster`)) : null,
      ...r.verdict.map((x) => el("div", { class: "note" + (/DO NOT/.test(x) ? " warn" : "") }, x)),
      el("div", { class: "da-grid2" }, el("div", {}, el("h4", {}, "Recommended values (SI)"), table(r.parameters.columns, r.parameters.rows)), el("div", {}, el("h4", {}, r.course ? "Course" : "Events"), (r.events.columns.includes("event") ? table(r.events.columns, r.events.rows) : table(["event", ...r.events.columns], r.events.rows.map((x, i) => [r.events.index?.[i] ?? "", ...x]))))),
      el("h4", {}, "Best score found, by simulation"), p,
      el("div", { class: "da-row" }, el("button", { class: "btn primary", onclick: () => { Object.assign(carOv(), r.calibration.overrides, r.best); saveOv(); status("The calibration and the recommended values are in the real car below.", "ok"); draw(); } }, "Put these into the real car"))));
    Plotly.newPlot(p, [{ x: r.history.map((_, i) => i + 1), y: r.history, mode: "lines", line: { color: "#2a78d6", width: 2 } }], layoutBase({ xaxis: axis({ title: { text: "simulation" } }), yaxis: axis({ title: { text: r.score.kind } }) }), PCONF);
  }
};

// ------------------------------------------------------------------ boot
async function loadSample() {
  try { status("Opening the sample run…", "busy"); const r = await fetch("assets/data/samples/ct17_ic_endurance_sample.csv"); if (!r.ok) throw new Error("the sample is missing"); await addSession(await r.text(), "ct17_ic_endurance_sample.csv"); }
  catch (e) { status(e.message, "err"); }
}
window.addEventListener("DOMContentLoaded", async () => {
  drawTabs(); drawLeft(); draw();
  $("#da-import").onclick = importFiles; $("#da-sample").onclick = loadSample;
  $("#da-chfind").oninput = drawChannels;
  const carSel = $("#da-car"); carSel.value = D.car; carSel.onchange = () => { D.car = carSel.value; pref.put("car", D.car); bundle(D.car).catch(() => {}); draw(); };
  // drop files anywhere
  document.addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("drop"); });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("drop"); });
  document.addEventListener("drop", async (e) => { e.preventDefault(); document.body.classList.remove("drop"); for (const f of e.dataTransfer.files) { try { await addSession(await f.text(), f.name); } catch (err) { status(`${f.name}: ${err.message}`, "err"); } } });
  try { D.meta = await getJSON("assets/data/meta.json"); } catch { D.meta = {}; }
  bundle(D.car).then(() => status(`${CARS[D.car]} ready. Import a logged run, or open the sample.`, "ok")).catch((e) => status("The car could not be loaded: " + e.message, "err"));
  window.da = D;
});
