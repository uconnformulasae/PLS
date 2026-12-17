/* Penalties: cone / off-course seconds, DNF and points deductions, applied to event times before scoring.
   Same table and rules as the lap sim's IC/fsae_vd/penalties.py (PLS main): change both together.
   Used only by the Garage (catalog.js): penalties are part of a car's final competition results, never of a
   simulated run. Loaded before catalog.js. */
"use strict";

const PEN = (() => {
  const EVENTS = ["acceleration", "skidpad", "autocross", "endurance"];
  // FSAE scoring (IC/fsae_vd/scoring.py): event -> [variable points, minimum points, Tmax/Tmin, exponent]
  const SC = { acceleration: [95.5, 4.5, 1.5, 1], skidpad: [71.5, 3.5, 1.25, 2], autocross: [118.5, 6.5, 1.45, 1], endurance: [250, 25, 1.45, 1] };
  const points = (e, t, tmin) => { const [A, B, k, p] = SC[e], tmax = k * tmin; if (t >= tmax) return B; t = Math.max(t, tmin); return A * ((tmax / t) ** p - 1) / (k ** p - 1) + B; };
  // kind -> [label, default seconds per count by event (null: not a time penalty)]
  const KINDS = {
    cone: ["Cone down or out (DOC)", { acceleration: 2, skidpad: 0.25, autocross: 2, endurance: 2 }],
    off_course: ["Off course (OC)", { autocross: 20, endurance: 20 }],
    missed_slalom: ["Missed slalom (= OC)", { autocross: 20, endurance: 20 }],
    time: ["Other time penalty", {}],
    points: ["Points deduction", null],
    dnf: ["DNF (did not finish)", null],
    dna: ["DNA (did not attempt, 0 pts)", null],
  };
  /* A DNF keeps what the car did before it stopped: laps done of laps total, the time for those laps and the points
     the officials still gave (e.g. endurance 6/10 laps in 799.9 s, 15 pts). With points given they are the event's
     score; without, it scores 0. A DNA scores 0. */
  const dnfNote = (p) => [p.laps_done != null && p.laps_done !== "" ? `${p.laps_done}${p.laps_total ? "/" + p.laps_total : ""} laps` : null,
    p.time_s != null && p.time_s !== "" ? `${(+p.time_s).toFixed(3)} s` : null, p.points != null && p.points !== "" ? `${p.points} pts` : null].filter(Boolean).join(", ");
  const isTime = (k) => KINDS[k] && KINDS[k][1] !== null;
  const defSeconds = (kind, ev) => (isTime(kind) && ev in KINDS[kind][1] ? KINDS[kind][1][ev] : null);
  const seconds = (p) => { if (!isTime(p.kind)) return 0; const per = p.seconds != null && p.seconds !== "" ? +p.seconds : defSeconds(p.kind, p.event); return (per || 0) * (p.count == null || p.count === "" ? 1 : +p.count); };

  /* times: raw time per event; tmin: best time per event; other: points not recomputed (efficiency, statics).
     Events without a Tmin keep the points in `given` (a team's typed points), minus their penalties' deductions. */
  function apply(times, list, tmin, other = {}, given = {}) {
    const added = {}, ded = {}, dnf = new Set(), kept = {};
    for (const p of list || []) {
      if (p.kind === "dnf" || p.kind === "dna") { dnf.add(p.event); if (p.kind === "dnf" && p.points != null && p.points !== "") kept[p.event] = +p.points; }
      else if (p.kind === "points") ded[p.event] = (ded[p.event] || 0) + (+p.points || 0) * (p.count == null || p.count === "" ? 1 : +p.count);
      else if (p.event in SC) added[p.event] = (added[p.event] || 0) + seconds(p);
    }
    const outT = {}, pts = Object.assign({}, other);
    for (const e of EVENTS) {
      const t = times[e];
      if (t == null && given[e] == null && !dnf.has(e)) continue;
      outT[e] = dnf.has(e) || t == null ? null : t + (added[e] || 0);
      if (dnf.has(e)) pts[e] = 0;
      else if (t != null && tmin && tmin[e]) pts[e] = points(e, outT[e], tmin[e]);
      else if (given[e] != null) pts[e] = given[e];
    }
    if (dnf.has("endurance") && !("endurance" in kept)) pts.efficiency = 0;   // officials' points given: their efficiency stands too
    for (const e of dnf) pts[e] = kept[e] ?? 0;
    for (const [e, d] of Object.entries(ded)) if (e !== "overall") pts[e] = (pts[e] || 0) - d;
    const total = Object.values(pts).reduce((a, b) => a + (b || 0), 0) - (ded.overall || 0);
    return { times: outT, points: pts, added, deducted: ded, dnf: [...dnf], kept, total };
  }

  /* An editable list of penalties. list: array (changed in place); onChange(): called after every edit.
     events: which events may be picked (plus "overall" for points deductions). */
  function editor(list, onChange, events = EVENTS) {
    const box = el("div", { class: "pen-ed" });
    const evName = (e) => (e === "overall" ? "Overall score" : (typeof EVENT_NAMES !== "undefined" && EVENT_NAMES[e]) || e);
    const draw = () => {
      const rows = list.map((p, i) => {
        const set = (k, v) => { p[k] = v; onChange(); draw(); };
        const evs = p.kind === "points" ? events.concat("efficiency", "overall") : events;
        const def = defSeconds(p.kind, p.event);
        return el("div", { class: "pen-row" },
          el("select", { "aria-label": "Event", onchange: (e) => set("event", e.target.value) }, evs.map((e) => el("option", { value: e, selected: e === p.event }, evName(e)))),
          el("select", { "aria-label": "Penalty", onchange: (e) => { p.seconds = null; set("kind", e.target.value); } }, Object.entries(KINDS).map(([k, [l]]) => el("option", { value: k, selected: k === p.kind }, l))),
          p.kind === "dnf" ? el("span", { class: "pen-dnf" },
              el("label", { class: "pen-n" }, el("input", { type: "number", min: 0, step: 1, value: p.laps_done ?? "", placeholder: "laps", "aria-label": "Laps completed", onchange: (e) => set("laps_done", e.target.value === "" ? null : +e.target.value) }), "/",
                el("input", { type: "number", min: 0, step: 1, value: p.laps_total ?? "", placeholder: "of", "aria-label": "Laps in the event", onchange: (e) => set("laps_total", e.target.value === "" ? null : +e.target.value) }), "laps"),
              el("label", { class: "pen-n" }, el("input", { type: "number", min: 0, step: "any", value: p.time_s ?? "", placeholder: "time", "aria-label": "Time for the completed laps", onchange: (e) => set("time_s", e.target.value === "" ? null : +e.target.value) }), "s"),
              el("label", { class: "pen-n" }, el("input", { type: "number", min: 0, step: "any", value: p.points ?? "", placeholder: "0", "aria-label": "Points awarded", onchange: (e) => set("points", e.target.value === "" ? null : +e.target.value) }), "pts given"))
            : p.kind === "dna" ? el("span", { class: "muted small" }, "0 pts")
            : el("label", { class: "pen-n" }, "×", el("input", { type: "number", min: 0, step: 1, value: p.count ?? 1, "aria-label": "How many", onchange: (e) => set("count", +e.target.value) })),
          isTime(p.kind) ? el("label", { class: "pen-n" }, el("input", { type: "number", min: 0, step: "any", value: p.seconds ?? "", placeholder: def != null ? String(def) : "s", "aria-label": "Seconds each", title: def != null ? `Rules default: ${def} s each. Type another value if the officials gave a different one.` : "Seconds each", onchange: (e) => set("seconds", e.target.value === "" ? null : +e.target.value) }), "s each")
            : p.kind === "points" ? el("label", { class: "pen-n" }, el("input", { type: "number", min: 0, step: "any", value: p.points ?? "", placeholder: "pts", "aria-label": "Points each", onchange: (e) => set("points", +e.target.value) }), "pts each") : el("span", { class: "muted small" }, "scores 0"),
          el("input", { class: "pen-why", placeholder: "Why (e.g. cone in the slalom, lap 7)", value: p.reason || "", "aria-label": "Reason", onchange: (e) => { p.reason = e.target.value; onChange(); } }),
          el("button", { class: "btn ghost-light small", type: "button", "aria-label": "Remove penalty", onclick: () => { list.splice(i, 1); onChange(); draw(); } }, "×"));
      });
      box.replaceChildren(...rows, el("button", { class: "btn ghost-light small", type: "button", onclick: () => { list.push({ event: "autocross", kind: "cone", count: 1, seconds: null, reason: "" }); onChange(); draw(); } }, "+ Add a penalty"),
        el("div", { class: "muted small" }, "Defaults follow the FSAE dynamic-event penalties (cone 2 s, skidpad cone 0.25 s, off course / missed slalom 20 s). An off course in acceleration or skidpad voids the run: use DNF. A DNF keeps the laps done, their time and the points given; a DNA scores 0. Type your own seconds or points if the officials gave something else."));
    };
    draw();
    return box;
  }

  const summary = (list) => (list || []).map((p) => `${(KINDS[p.kind] || ["?"])[0]}${p.count > 1 && !/^dn[fa]$/.test(p.kind) ? " ×" + p.count : ""} (${p.event})` +
    (p.kind === "dnf" && dnfNote(p) ? ` ${dnfNote(p)}` : "") + (p.reason ? ": " + p.reason : ""));
  return { EVENTS, KINDS, SC, points, seconds, apply, editor, summary, defSeconds, dnfNote };
})();
