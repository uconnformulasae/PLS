/* Data-analysis views (RaceStudio-style): stacked channel graphs on one distance / time axis with a
   cursor shared by every graph and the track map, every visible run overlaid in its own colour.
   Plotly is loaded by workspace.html. */
import { el, fmt, cssVar, SERIES } from "../ui/dom.js";

const Plotly = () => window.Plotly;
/* Plotly rejects resizing a plot that is not displayed (a background tab): skip those. */
const safeResize = (d) => { if (d?.data && d.offsetParent) Plotly().Plots.resize(d).catch(() => {}); };
const UNITS = { v: "m/s", ax: "m/s²", ay: "m/s²", s: "m", t: "s", rpm: "rpm", roll_deg: "deg", pitch_deg: "deg", throttle: "-", gear: "-" };

function theme() {
  return {
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { family: cssVar("--font") || "system-ui", size: 11, color: cssVar("--text-2") || "#555" },
    grid: cssVar("--grid") || "#e5e7eb", cursor: cssVar("--accent") || "#e34948",
  };
}

/* The channel arrays of one run for the chosen event, with the x axis picked. */
export function series(run, ev, xKey) {
  const e = run.events[ev] || run.events.log;
  if (!e) return null;
  const ch = e.channels, x = ch[xKey] || (xKey === "t" ? ch.t : ch.s);
  return x ? { x, ch, xy: e.x && e.y ? [e.x, e.y] : null } : null;
}

export class ChannelGraphs {
  constructor(host, app) {
    this.app = app;
    this.host = el("div", { class: "graphs" });
    host.append(this.host);
    this.draw();
  }
  runs() { const s = this.app.store.s; return s.runs.filter((r) => r.visible !== false && (r.car === s.car || r.source === "log")); }

  draw() {
    const s = this.app.store.s, P = Plotly();
    if (!P) { this.host.replaceChildren(el("div", { class: "empty" }, "Loading the plotting library…")); setTimeout(() => this.draw(), 300); return; }
    const groups = s.graphs;                    // [[channel, ...], ...] one entry per stacked graph
    const runs = this.runs();
    this.host.replaceChildren();
    this.divs = [];
    if (!runs.length) { this.host.append(el("div", { class: "empty" }, "No runs to show.")); return; }
    const T = theme();
    groups.forEach((chs, gi) => {
      const d = el("div", { class: "graph" });
      this.host.append(d); this.divs.push(d);
      const traces = [];
      runs.forEach((run, ri) => {
        const S = series(run, s.event, s.xKey); if (!S) return;
        chs.forEach((c, ci) => {
          const y = S.ch[c]; if (!y) return;
          traces.push({ x: S.x, y, name: `${c} · ${run.label}`, mode: "lines", type: "scattergl",
            line: { width: 1.6, color: SERIES[(ci * 3 + ri) % SERIES.length], dash: ri ? ["solid", "dot", "dash", "longdash"][ri % 4] : "solid" },
            hovertemplate: `%{y:.4~g} ${UNITS[c] || ""}<extra>${c} · ${run.label}</extra>` });
        });
      });
      const last = gi === groups.length - 1;
      P.newPlot(d, traces, {
        margin: { l: 52, r: 8, t: 6, b: last ? 30 : 6 }, height: Math.max(120, (this.host.clientHeight || 600) / groups.length - 6),
        paper_bgcolor: T.paper_bgcolor, plot_bgcolor: T.plot_bgcolor, font: T.font, showlegend: false, hovermode: "x",
        xaxis: { showticklabels: last, title: last ? { text: s.xKey === "t" ? "time [s]" : "distance [m]" } : undefined, gridcolor: T.grid, zeroline: false },
        yaxis: { title: { text: chs.join(", "), font: { size: 10 } }, gridcolor: T.grid, zeroline: false },
        shapes: this.cursorShape(),
      }, { displaylogo: false, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"] });
      d.on("plotly_hover", (ev) => { const x = ev.points?.[0]?.x; if (x != null) this.app.store.set({ cursor: x }); });
      d.on("plotly_relayout", (ev) => this.syncZoom(d, ev));
    });
  }

  cursorShape() {
    const c = this.app.store.s.cursor;
    return c == null ? [] : [{ type: "line", xref: "x", yref: "paper", x0: c, x1: c, y0: 0, y1: 1, line: { color: theme().cursor, width: 1 } }];
  }
  syncZoom(src, ev) {
    if (this._syncing) return;
    const r = ev["xaxis.range[0]"] != null ? [ev["xaxis.range[0]"], ev["xaxis.range[1]"]] : ev["xaxis.autorange"] ? null : undefined;
    if (r === undefined) return;
    this._syncing = true;
    for (const d of this.divs) if (d !== src) Plotly().relayout(d, r ? { "xaxis.range": r } : { "xaxis.autorange": true });
    this._syncing = false;
  }
  moveCursor() { for (const d of this.divs || []) Plotly().relayout(d, { shapes: this.cursorShape() }); }
  resize() { for (const d of this.divs || []) safeResize(d); }
  update(keys) {
    if (keys.some((k) => ["runs", "graphs", "event", "xKey", "car"].includes(k))) this.draw();
    else if (keys.includes("cursor")) this.moveCursor();
  }
}

/* Track map coloured by a channel, with the cursor position. */
export class TrackMap {
  constructor(host, app) {
    this.app = app;
    this.sel = el("select", { class: "tm-sel", "aria-label": "Colour by", onchange: () => this.draw() });
    this.div = el("div", { class: "tm" });
    host.append(el("div", { class: "panel-tools" }, el("label", {}, "Colour ", this.sel)), this.div);
    this.draw();
  }
  run() { const s = this.app.store.s; return s.runs.find((r) => r.visible !== false && r.car === s.car && r.events[s.event]?.x); }
  draw() {
    const P = Plotly(), s = this.app.store.s, run = this.run();
    if (!P || !run) { this.div.replaceChildren(el("div", { class: "empty" }, run ? "Loading…" : "This event has no track map.")); return; }
    const e = run.events[s.event], ch = e.channels;
    const keys = Object.keys(ch).filter((k) => Array.isArray(ch[k]) && ch[k].length === ch.s.length && typeof ch[k][0] === "number");
    if (this.sel.options.length !== keys.length) this.sel.replaceChildren(...keys.map((k) => el("option", { value: k, selected: k === "v" }, k)));
    const c = this.sel.value || "v";
    const T = theme();
    P.react(this.div, [
      { x: e.x, y: e.y, mode: "markers", type: "scattergl", marker: { size: 4, color: ch[c], colorscale: "Viridis", showscale: true, colorbar: { thickness: 8, len: 0.8, title: { text: c, side: "right" } } },
        hovertemplate: `${c} %{marker.color:.4~g}<extra></extra>` },
      this.cursorTrace(e),
    ], { margin: { l: 4, r: 4, t: 4, b: 4 }, paper_bgcolor: T.paper_bgcolor, plot_bgcolor: T.plot_bgcolor, font: T.font, showlegend: false,
      xaxis: { visible: false, scaleanchor: "y" }, yaxis: { visible: false } }, { displaylogo: false });
  }
  cursorTrace(e) {
    const s = this.app.store.s, xs = e.channels[s.xKey] || e.channels.s;
    let i = 0;
    if (s.cursor != null) { let best = Infinity; xs.forEach((v, k) => { const d = Math.abs(v - s.cursor); if (d < best) { best = d; i = k; } }); }
    return { x: [e.x[i]], y: [e.y[i]], mode: "markers", marker: { size: 12, color: theme().cursor, line: { color: "#fff", width: 2 } }, hoverinfo: "skip" };
  }
  resize() { safeResize(this.div); }
  update(keys) {
    if (keys.some((k) => ["runs", "event", "car"].includes(k))) this.draw();
    else if (keys.includes("cursor") && this.div.data) { const run = this.run(); if (run) Plotly().restyle(this.div, (() => { const t = this.cursorTrace(run.events[this.app.store.s.event]); return { x: [t.x], y: [t.y] }; })(), [1]); }
  }
}

/* Values of every channel at the cursor, per run (RaceStudio's "measures" table). */
export class CursorValues {
  constructor(host, app) { this.app = app; this.host = el("div", { class: "cv" }); host.append(this.host); this.draw(); }
  draw() {
    const s = this.app.store.s;
    const runs = s.runs.filter((r) => r.visible !== false && (r.car === s.car || r.source === "log"));
    const chs = [...new Set(s.graphs.flat())];
    const rows = chs.map((c) => el("tr", {}, el("th", {}, c), ...runs.map((r) => {
      const S = series(r, s.event, s.xKey); if (!S || !S.ch[c] || s.cursor == null) return el("td", {}, "–");
      let i = 0, best = Infinity; S.x.forEach((v, k) => { const d = Math.abs(v - s.cursor); if (d < best) { best = d; i = k; } });
      return el("td", {}, fmt(S.ch[c][i]));
    })));
    this.host.replaceChildren(el("div", { class: "muted small" }, s.cursor == null ? "Hover a graph to place the cursor." : `${s.xKey === "t" ? "t" : "s"} = ${fmt(s.cursor)} ${s.xKey === "t" ? "s" : "m"}`),
      el("table", { class: "grid-table" }, el("thead", {}, el("tr", {}, el("th", {}, "channel"), ...runs.map((r) => el("th", {}, r.label)))), el("tbody", {}, rows)));
  }
  update(keys) { if (keys.some((k) => ["cursor", "runs", "graphs", "event", "xKey", "car"].includes(k))) this.draw(); }
}
