/* Every panel the workspaces can dock. Register a new one here (id, title, mount) and list its id in a
   workspace's regions (workspaces.js). mount(host, app) returns {update(keys), resize(), dispose()}. */
import { panels } from "./core/layout.js";
import { el, fmt, pretty, SERIES } from "./ui/dom.js";
import { setInput } from "./core/store.js";
import { cornerId, allCorners, pointEdit, cornersCmd, targetsText } from "./geomedit.js";
import { Viewport3D } from "./views/viewport3d.js";
import { ChannelGraphs, TrackMap, CursorValues } from "./views/charts.js";
import { Schematic, cellById } from "./views/schematic.js";
import { EFFECT } from "./core/data.js";

const hidden = (i) => !!(i.effect && EFFECT[i.effect]?.hide);
const effectTag = (i) => (i.effect && EFFECT[i.effect] ? el("span", { class: "etag e-" + i.effect, title: i.why || "" }, EFFECT[i.effect].label) : null);

const GROUP_ORDER = ["chassis", "suspension", "tires", "aero", "brakes", "powertrain", "accumulator", "cooling", "events"];
const GROUP_NAMES = { chassis: "Chassis & mass", suspension: "Suspension", tires: "Tires", aero: "Aerodynamics", brakes: "Brakes", powertrain: "Powertrain", accumulator: "Accumulator", cooling: "Cooling", events: "Events & scoring" };

/* ------------------------------------------------------------ feature tree (FeatureManager) */
panels.register({
  id: "tree", title: "Model",
  mount(host, app) {
    const q = el("input", { class: "tree-filter", type: "search", placeholder: "Filter inputs…", "aria-label": "Filter the model tree" });
    const tree = el("div", { class: "tree", role: "tree" });
    const showIg = el("input", { type: "checkbox", checked: app.prefs.get("tree.showIgnored", false), onchange: () => { app.prefs.put("tree.showIgnored", showIg.checked); draw(); app.store.set({ selection: app.store.s.selection }); } });
    const igLabel = el("label", { class: "tree-opt", title: "Inputs the lap simulation does not read, and battery-estimator settings" }, showIg, el("span", {}, "Show inputs the simulation ignores"));
    host.append(el("div", { class: "panel-tools" }, q, igLabel), tree);
    const open = new Set(app.prefs.get("tree.open", ["suspension", "suspension/front"]));
    const draw = () => {
      const s = app.store.s, B = app.bundle(); if (!B) return;
      const ov = s.overrides[s.car], f = q.value.trim().toLowerCase();
      const byGroup = {};
      for (const inp of B.schema.inputs) {
        if (f && !(inp.key + " " + inp.note).toLowerCase().includes(f)) continue;
        if (!showIg.checked && hidden(inp) && !(inp.key in ov)) continue;
        ((byGroup[inp.group] ||= {})[inp.section] ||= []).push(inp);
      }
      const node = (id, label, kids, { leaf, sel, changed, onclick } = {}) => {
        const isOpen = f || open.has(id);
        const row = el("div", { class: "tn" + (sel ? " on" : "") + (changed ? " changed" : ""), role: "treeitem", "aria-expanded": leaf ? null : String(isOpen),
          onclick: (e) => { e.stopPropagation(); if (onclick) onclick(); if (!leaf) { isOpen ? open.delete(id) : open.add(id); app.prefs.put("tree.open", [...open]); draw(); } } },
          el("span", { class: "tw" }, leaf ? "" : isOpen ? "▾" : "▸"), el("span", { class: "tl" }, label), changed ? el("span", { class: "dot-ch", title: "changed" }) : null);
        return el("div", {}, row, !leaf && isOpen ? el("div", { class: "tc", role: "group" }, kids()) : null);
      };
      const sel = s.selection;
      const top = node("car", B.result?.name || s.car.toUpperCase(), () => [
        ...GROUP_ORDER.filter((g) => byGroup[g]).map((g) => node(g, GROUP_NAMES[g] || g, () => [
          ...Object.entries(byGroup[g]).map(([sec, ins]) => {
            const ch = ins.some((i) => i.key in ov);
            return node(`${g}/${sec}`, `${pretty(sec)} (${ins.length})`, () => [], {
              leaf: true, changed: ch, sel: sel?.kind === "section" && sel.group === g && sel.section === sec,
              onclick: () => app.store.set({ selection: { kind: "section", group: g, section: sec } }) });
          }),
          ...(g === "suspension" && B.geometry?.hardpoints ? ["front", "rear"].map((a) => node(`hp/${a}`, `Hard points, ${a}`, () =>
            Object.keys(B.geometry.hardpoints[a].points).filter((nm) => !f || nm.toLowerCase().includes(f)).map((nm) => node(`hp/${a}/${nm}`, B.geometry.hardpoints.names[nm] || nm, null, {
              leaf: true, sel: sel?.kind === "hardpoint" && sel.axle === a && sel.name === nm, changed: !!ov["geom:hardpoints"]?.[a]?.[nm],
              onclick: () => app.store.set({ selection: { kind: "hardpoint", axle: a, name: nm, side: 1 } }) })))) : []),
        ])),
      ]);
      tree.replaceChildren(top);
    };
    open.add("car");
    q.addEventListener("input", draw);
    draw();
    return { update: (k) => { if (k.some((x) => ["overrides", "selection", "car", "bundle"].includes(x))) draw(); } };
  },
});

/* ------------------------------------------------------------ property manager */
panels.register({
  id: "props", title: "Properties",
  mount(host, app) {
    const body = el("div", { class: "props" });
    host.append(body);
    const editor = (inp) => {
      const s = app.store.s, car = s.car, ov = s.overrides[car];
      const cur = inp.key in ov ? ov[inp.key] : inp.value, changed = inp.key in ov;
      let ctl;
      if (inp.kind === "number") {
        ctl = el("input", { type: "number", step: "any", value: cur ?? "", "aria-label": pretty(inp.key),
          onchange: (e) => { const v = e.target.value === "" ? null : +e.target.value; app.store.exec(setInput(car, inp.key, v === inp.value ? undefined : v, `Set ${pretty(inp.key)}`)); } });
      } else if (inp.kind === "bool") {
        ctl = el("input", { type: "checkbox", checked: !!cur, "aria-label": pretty(inp.key),
          onchange: (e) => app.store.exec(setInput(car, inp.key, e.target.checked === inp.value ? undefined : e.target.checked)) });
      } else if (inp.kind === "text") {
        ctl = el("input", { type: "text", value: cur ?? "", onchange: (e) => app.store.exec(setInput(car, inp.key, e.target.value === inp.value ? undefined : e.target.value)) });
      } else ctl = el("code", { class: "small" }, JSON.stringify(cur).slice(0, 80));
      return el("div", { class: "prop" + (changed ? " changed" : "") + (inp.effect ? " eff" : "") },
        el("label", { title: [inp.note, inp.why].filter(Boolean).join(" · ") }, pretty(inp.key), effectTag(inp)),
        el("div", { class: "prop-ctl" }, ctl, el("span", { class: "unit" }, inp.unit || ""),
          changed ? el("button", { class: "mini", title: `Back to ${fmt(inp.value)}`, onclick: () => app.store.exec(setInput(car, inp.key, undefined, `Reset ${pretty(inp.key)}`)) }, "↺") : null),
        el("div", { class: "prop-note" }, inp.note || "", inp.source ? el("span", { class: "src" }, inp.source) : null));
    };
    const draw = () => {
      const s = app.store.s, B = app.bundle(), sel = s.selection;
      if (!B || !sel) { body.replaceChildren(el("div", { class: "empty" }, "Select an item in the model tree, the 3-D view or the schematic.")); return; }
      if (sel.kind === "section") {
        const showAll = app.prefs.get("tree.showIgnored", false), ov = s.overrides[s.car];
        const ins = B.schema.inputs.filter((i) => i.group === sel.group && i.section === sel.section && (showAll || !hidden(i) || i.key in ov));
        body.replaceChildren(el("h3", {}, `${GROUP_NAMES[sel.group] || sel.group} › ${pretty(sel.section)}`), ...ins.map(editor));
      } else if (sel.kind === "hardpoint") {
        const H = B.geometry.hardpoints[sel.axle], base = H.points[sel.name], side = sel.side || 1, cid = cornerId(sel.axle, side), Call = allCorners(B.geometry, s.overrides[s.car]);
        const cur = Call[cid][sel.name];
        const put = (i, mm) => {          // as on the left (y outboard); the corners in "Apply to" (Geometry panel) follow
          const p = cur.slice(); p[i] = (i === 1 ? side : 1) * mm / 1000; const ch = pointEdit(Call, cid, sel.name, p, undefined, "off");
          app.store.exec(cornersCmd(app, ch, `Move ${sel.name} · ${Object.keys(ch).join(", ")}`));
        };
        body.replaceChildren(el("h3", {}, B.geometry.hardpoints.names[sel.name] || sel.name),
          el("div", { class: "muted small" }, `${sel.axle} axle · ${sel.name} · ${side > 0 ? "left" : "right"} side · applies to ${targetsText(cid)} (set in the Geometry panel)`),
          ...["x", "y", "z"].map((ax, i) => el("div", { class: "prop" + (Math.abs(cur[i] - base[i]) > 1e-9 ? " changed" : "") },
            el("label", {}, ax), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "0.1", value: ((i === 1 ? side : 1) * cur[i] * 1000).toFixed(2), onchange: (e) => put(i, +e.target.value) }), el("span", { class: "unit" }, "mm")),
            el("div", { class: "prop-note" }, `CAD ${((i === 1 ? side : 1) * base[i] * 1000).toFixed(2)} mm`))),
          el("p", { class: "muted small" }, "Coordinates: x forward, y left, z up; front points from the front axle, rear points in car coordinates. Moved points are orange in the 3-D view and go into the next run."));
      } else if (sel.kind === "cell") {
        const c = cellById(app, sel.id); if (!c) return;
        body.replaceChildren(el("h3", {}, `${c.sys.id}${sel.id.slice(1)} · ${c.cell.name}`), el("div", { class: "prop" }, el("label", {}, "System"), el("div", {}, c.sys.title)),
          el("div", { class: "prop" }, el("label", {}, "Status"), el("div", {}, c.status.label)), el("p", {}, c.cell.info),
          c.cell.run ? el("button", { class: "btn primary", onclick: () => app.run(c.cell.run) }, "Update") : null,
          c.cell.open ? el("button", { class: "btn", onclick: c.cell.open }, "Open") : null);
      } else body.replaceChildren();
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["selection", "overrides", "car", "bundle", "runs"].includes(x))) draw(); } };
  },
});

/* ------------------------------------------------------------ 3-D viewport */
panels.register({ id: "viewport", title: "Graphics", mount(host, app) { const v = new Viewport3D(host, app); app.viewport = v; return v; } });

/* ------------------------------------------------------------ data analysis */
panels.register({ id: "graphs", title: "Graphs", mount: (host, app) => new ChannelGraphs(host, app) });
panels.register({ id: "trackmap", title: "Track map", mount: (host, app) => new TrackMap(host, app) });
panels.register({ id: "cursor", title: "Values at cursor", mount: (host, app) => new CursorValues(host, app) });

panels.register({
  id: "channels", title: "Channels",
  mount(host, app) {
    const q = el("input", { class: "tree-filter", type: "search", placeholder: "Filter channels…", "aria-label": "Filter channels" });
    const list = el("div", { class: "chlist" });
    host.append(el("div", { class: "panel-tools" }, q), el("p", { class: "muted small" }, "Click to add to the active graph, Shift-click for a new graph, Alt-click to remove."), list);
    const draw = () => {
      const s = app.store.s, f = q.value.toLowerCase();
      const names = new Set();
      for (const r of s.runs) { const e = r.events[s.event] || r.events.log; if (e) for (const [k, v] of Object.entries(e.channels)) if (Array.isArray(v) && typeof v[0] === "number") names.add(k); }
      const used = new Set(s.graphs.flat());
      list.replaceChildren(...[...names].filter((n) => n.toLowerCase().includes(f)).sort().map((n) => el("button", { class: "ch" + (used.has(n) ? " on" : ""),
        onclick: (e) => {
          const g = s.graphs.map((x) => x.slice());
          if (e.altKey) { g.forEach((x, i) => (g[i] = x.filter((c) => c !== n))); }
          else if (e.shiftKey || !g.length) g.push([n]);
          else if (!g[g.length - 1].includes(n)) g[g.length - 1].push(n);
          app.store.set({ graphs: g.filter((x) => x.length) });
        } }, n)));
    };
    q.addEventListener("input", draw); draw();
    return { update: (k) => { if (k.some((x) => ["runs", "graphs", "event", "car"].includes(x))) draw(); } };
  },
});

panels.register({
  id: "runs", title: "Runs",
  mount(host, app) {
    const body = el("div", { class: "runs" });
    host.append(body);
    const draw = () => {
      const s = app.store.s;
      body.replaceChildren(...s.runs.filter((r) => r.car === s.car || r.source === "log").map((r, i) => el("label", { class: "run" },
        el("input", { type: "checkbox", checked: r.visible !== false, onchange: (e) => { r.visible = e.target.checked; app.store.set({ runs: s.runs }); } }),
        el("span", { class: "sw", style: { background: SERIES[i % SERIES.length] } }), el("span", { class: "run-l" }, r.label), el("span", { class: "tag" }, r.source))),
        el("div", { class: "panel-tools" }, el("button", { class: "btn small", onclick: () => app.run("data.import") }, "Import log (.csv)…")));
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["runs", "car"].includes(x))) draw(); } };
  },
});

panels.register({
  id: "summary", title: "Results",
  mount(host, app) {
    const body = el("div", {});
    host.append(body);
    const draw = () => {
      const s = app.store.s, runs = s.runs.filter((r) => r.car === s.car && r.result);
      if (!runs.length) { body.replaceChildren(el("div", { class: "empty" }, "No simulated runs.")); return; }
      const evs = Object.keys(runs[0].result.events || {});
      const base = runs[0].result.events;
      body.replaceChildren(el("table", { class: "grid-table" },
        el("thead", {}, el("tr", {}, el("th", {}, "event"), ...runs.map((r) => el("th", {}, r.label)))),
        el("tbody", {}, ...evs.map((ev) => el("tr", {}, el("th", {}, ev), ...runs.map((r, i) => {
          const e = r.result.events[ev] || {}, d = i && e.time_s != null && base[ev]?.time_s != null ? e.time_s - base[ev].time_s : null;
          return el("td", {}, e.time_s != null ? `${fmt(e.time_s)} s` : "", e.points != null ? el("div", { class: "muted small" }, `${fmt(e.points, 3)} pts`) : null,
            d ? el("div", { class: d < 0 ? "good small" : "bad small" }, `${d > 0 ? "+" : ""}${fmt(d, 3)} s`) : null);
        }))))));
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["runs", "car"].includes(x))) draw(); } };
  },
});

/* ------------------------------------------------------------ project (Workbench) */
panels.register({ id: "schematic", title: "Project Schematic", mount: (host, app) => new Schematic(host, app) });
panels.register({
  id: "toolbox", title: "Toolbox",
  mount(host, app) {
    // [name, page it runs on (index.html, in the Subsystems workspace) | command id | null = not available yet]
    const items = [["Analysis systems", [["Quasi-steady lap", "overview"], ["Multibody lap (OCP)", "multibody"], ["Transient manoeuvre", "multibody"], ["Setup optimisation", "optimise"], ["Sensitivity", "optimise"], ["Sweep one input", "studies"]]],
      ["Component systems", [["Tire model (MF 6.1)", "tires"], ["Suspension kinematics", "suspension"], ["Frame stiffness (beam)", "chassis"], ["Topology (suspension parts)", "topology"], ["Wing design / 2-D tunnel / CFD replay", "aero"], ["Brake thermal", "brakes"]]],
      ["Data", [["Logged run vs prediction (.csv)", "optimise"], ["AiM log into Data graphs (.csv)", "cmd:data.import"], ["Damper dyno", null], ["Engine dyno", null]]]];
    const open = (to) => (to.startsWith("cmd:") ? app.run(to.slice(4)) : app.openPage(to));
    host.append(...items.map(([h, xs]) => el("details", { open: true, class: "tb" }, el("summary", {}, h),
      ...xs.map(([x, to]) => (to ? el("button", { class: "tb-item tb-go", title: "Open where it runs", onclick: () => open(to) }, x) : el("div", { class: "tb-item tb-off", title: "Not available yet" }, x))))));
    return {};
  },
});

/* ------------------------------------------------------------ the site's pages (index.html, embedded)
   Every page of the main site (subsystem plots, editors, aero tools, multibody, topology, studies, optimisation,
   team, import / export) inside the workspace. It shares the workspace's inputs, undo, runs and engine (main.js,
   window.lapsimHost). The model tree picks the page: a group opens its subsystem page. */
const GROUP_PAGE = { chassis: "chassis", suspension: "suspension", tires: "tires", aero: "aero", brakes: "brakes", powertrain: "powertrain", accumulator: "energy", cooling: "energy", events: "overview" };
panels.register({
  id: "pages", title: "Subsystems",
  mount(host, app) {
    const frame = el("iframe", { class: "page-frame", title: "Subsystem pages", src: `index.html?embed=1#${app.store.s.car}/${app.prefs.get("page", "overview")}` });
    host.classList.add("pages-host");
    host.append(frame);
    return {
      update(keys) {
        if (!keys.includes("selection")) return;
        const sel = app.store.s.selection;
        if (sel?.kind === "section" && GROUP_PAGE[sel.group]) app.frame?.show(GROUP_PAGE[sel.group]);
        else if (sel?.kind === "hardpoint") app.frame?.show("suspension");
      },
      resize() { app.frame?.resize(); },
      dispose() { app.frame = null; },
    };
  },
});

/* ------------------------------------------------------------ messages (output log) */
panels.register({
  id: "messages", title: "Messages",
  mount(host, app) {
    const list = el("div", { class: "msgs", role: "log", "aria-live": "polite" });
    host.append(list);
    const draw = () => list.replaceChildren(...app.messages.slice(-200).map((m) => el("div", { class: "msg msg-" + m.level }, el("time", {}, m.t), el("span", {}, m.text))));
    draw();
    return { update: (k) => { if (k.includes("messages")) { draw(); list.scrollTop = list.scrollHeight; } } };
  },
});
