/* Studios: every subsystem studio on a page of its own, laid out like an interactive lesson
   (a list of studios on the left, the visual in the middle, Overview / Steps / Controls on the right).

   Loaded after every studio file and before shell.js. It takes the studio cards out of the subsystem pages (each
   leaves a small "Open the studio" card in its place) and adds one page, "studios", whose address names the studio:
     #ic/studios/enginestudio            the engine studio
     #ic/studios/enginestudio/eng_torque  one of the Powertrain page's graphs, from the left sidebar's "Graphs & data"
   Only the studios of parts the chosen car has are listed (no engine on the EV, no motor on the IC).
   The studios themselves are unchanged: their own frame (head, step bar, canvas, settings) is drawn as before, then
   the step bar and the settings are moved into the right-hand panel. */
"use strict";
(() => {   // own scope: helper names here must not clash with the other scripts

// [group, id, label, what it is on the car]
const STUDIO_LIST = [
  ["Powertrain", "enginestudio", "Engine", "Yamaha R6, restricted"],
  ["Powertrain", "gearstudio", "Gearbox", "Six-speed, chain drive"],
  ["Powertrain", "diffstudio", "Differential", "Drexler FSAE limited-slip"],
  ["Powertrain", "edrivestudio", "E-drive", "Motor, inverter, reduction"],
  ["Energy", "coolstudio", "Cooling & fuel", "Radiator, fan, fuel over endurance"],
  ["Energy", "packstudio", "Accumulator", "Cells, SOC, heat over endurance"],
  ["Vehicle dynamics", "tirestudio", "Tires", "Grip, slip and load"],
  ["Vehicle dynamics", "suspstudio", "Suspension", "Wishbones, pull rods, dampers"],
  ["Vehicle dynamics", "brakestudio", "Brakes", "Balance, rotors, calipers"],
  ["Aerodynamics", "wingstudio", "Wings", "Front and rear wing elements"],
  ["Aerodynamics", "aerostudio", "Aero map", "Downforce, drag and balance"],
  ["Aerodynamics", "cfd3d", "3-D flow replay", "Saved CFD runs of the car"],
  ["Aerodynamics", "aero_vectors", "Force vectors", "CFD load on every part"],
  ["Chassis", "chassisstudio", "Chassis", "Spaceframe, mass, stiffness"],
  ["Whole car", "carstudio", "Full car", "Every part, by subsystem"],        // carstudio.js: last, it gathers the others
];

// ------------------------------------------------------------------ take the studios off the subsystem pages
const POOL = {};                                           // id -> the studio's original visual
for (const [, id] of STUDIO_LIST) {
  const i = VISUALS.findIndex((v) => v.id === id);
  if (i < 0) continue;
  const v = VISUALS[i]; POOL[id] = v;
  VISUALS.splice(i, 1, { page: v.page, id: id + "_open", car: v.car, first: v.first, title: v.title, sub: v.sub, cls: "sx-launch-card",
    draw: (b) => b.append(el("div", { class: "sx-launch" },
      el("p", {}, "This studio has its own page: the visual in the middle, the steps and the settings beside it, and this page's graphs one click away."),
      el("a", { class: "btn primary", href: `#${S.car}/studios/${id}` }, `Open the ${v.title.replace(/ studio$/i, "").toLowerCase()} studio →`))) });
}

PAGES.splice(PAGES.findIndex((p) => p.id === "about") + 1, 0,
  { id: "studios", label: "Studios", intro: "Each part of the car in its own interactive studio: watch it work, step through it, change it and put it into the car." });

// ------------------------------------------------------------------ state
const SX = (() => { let s = {}; try { s = JSON.parse(localStorage.getItem("lapsim.studios")) || {}; } catch (e) { s = {}; } return Object.assign({ tab: "overview", last: {}, view: "3d", s3: {} }, s); })();
const keep = () => { try { localStorage.setItem("lapsim.studios", JSON.stringify({ tab: SX.tab, last: SX.last, view: SX.view, s3: SX.s3 })); } catch (e) { /* private mode */ } };
/* the 3-D models (studio3d.js, three.js from the CDN): loaded the first time a studio page opens, with studios.js's ?v= */
const NATIVE_3D = new Set(["cfd3d", "aero_vectors"]);          // already 3-D, with their own part switches
let S3P = null;
const s3load = () => S3P || (S3P = (() => { const t = document.querySelector('script[src*="assets/js/studios.js"]'), m = t && t.src.match(/\?v=\w+/); return import(`./studio3d.js${m ? m[0] : ""}`); })());
const s3state = (id) => (SX.s3[id] = Object.assign({ labels: true, context: true, hidden: [], unlabeled: [], speed: 0.25 }, SX.s3[id] || {}));
const forCar = (v) => v && (!v.car || v.car === S.car);
const available = () => STUDIO_LIST.filter(([, id]) => forCar(POOL[id])).map(([group, id, label, what]) => ({ group, id, label, what, v: POOL[id] }));
const pageOf = (pid) => PAGES.find((p) => p.id === pid);
/* the graphs of a studio's subsystem page: every other card there for this car (the studio launchers left out) */
const graphsOf = (s) => VISUALS.filter((v) => v.page === s.v.page && forCar(v) && !/_open$/.test(v.id));
const route = () => { const [c, p, sid, gid] = location.hash.slice(1).split("/"); return p === "studios" && (c === S.car || !c) ? { sid, gid } : {}; };
const href = (sid, gid) => `#${S.car}/studios/${sid}${gid ? "/" + gid : ""}`;
let shown = null;                                           // the "sid/gid" on screen: a hash that names it again needs no redraw

// ------------------------------------------------------------------ the page
function studiosPage() {
  if (!S.data[S.car]) return el("div", { class: "muted" }, "Loading…");
  const list = available();
  if (!list.length) return el("div", { class: "card wide muted" }, "No studio is built for this car yet.");
  const r = route();
  const cur = list.find((s) => s.id === r.sid) || list.find((s) => s.id === SX.last[S.car]) || list[0];
  const graphs = graphsOf(cur), graph = r.gid && r.sid === cur.id ? graphs.find((g) => g.id === r.gid) : null;
  SX.last[S.car] = cur.id; keep();
  const want = href(cur.id, graph && graph.id);
  if (location.hash !== want) history.replaceState(null, "", want);
  shown = cur.id + "/" + (graph ? graph.id : "");

  const n = list.length, idx = list.indexOf(cur);
  const head = el("div", { class: "page-head sx-head" }, el("div", {},
    el("nav", { class: "sx-crumbs", "aria-label": "Breadcrumb" }, el("a", { href: `#${S.car}/about` }, "Home"), el("i"), el("a", { href: href(list[0].id) }, "Studios"), el("i"),
      el("span", {}, cur.group), graph ? [el("i"), el("a", { href: href(cur.id) }, cur.label), el("i"), el("span", {}, graph.title)] : null),
    el("h1", {}, graph ? graph.title : cur.v.title),
    el("p", {}, graph ? (graph.sub || `${cur.label}: ${graph.title}`) : `${cur.what}. ${firstSentence(cur.v.sub)}`)),
    el("div", { class: "sx-pager" }, el("span", { class: "mono" }, `${String(idx + 1).padStart(2, "0")} / ${String(n).padStart(2, "0")}`),
      el("a", { class: "btn small ghost" + (idx ? "" : " off"), href: idx ? href(list[idx - 1].id) : null, "aria-label": "Previous studio" }, "←"),
      el("a", { class: "btn small ghost" + (idx < n - 1 ? "" : " off"), href: idx < n - 1 ? href(list[idx + 1].id) : null, "aria-label": "Next studio" }, "→")));

  const nav = sideNav(list, cur, graphs, graph);
  if (graph) return el("div", { class: "sx sx-graph" }, head, el("div", { class: "sx-grid two" }, nav, graphView(cur, graph)));
  const [stage, panel] = studioView(cur, graphs);
  return el("div", { class: "sx" }, head, el("div", { class: "sx-grid" }, nav, stage, panel));
}
const firstSentence = (t) => { t = String(t || ""); const i = t.indexOf(". "); return i > 0 ? t.slice(0, i + 1) : t; };

/* left: the studios of this car by group (numbered like a course index), and under the open one its graphs */
function sideNav(list, cur, graphs, graph) {
  const groups = [...new Set(list.map((s) => s.group))];
  /* on a phone or a portrait tablet the list folds to the studio you are on; the button opens all of them */
  const fold = el("button", { type: "button", class: "sx-navtoggle", "aria-expanded": "false",
    onclick: (e) => { const nav = e.currentTarget.closest(".sx-nav"), o = nav.classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", o); e.currentTarget.firstChild.textContent = o ? "Fold the list" : `All ${list.length} studios`; } },
    `All ${list.length} studios`);
  const kids = [el("div", { class: "sx-navhead" }, el("div", {}, el("span", { class: "kicker" }, `${S.car === "ev" ? "CT-17 EV" : "CT-17 IC"} · Studios`),
    el("small", {}, `${list.length} studios for the parts on this car`)), fold)];
  for (const g of groups) {
    kids.push(el("h5", {}, g));
    for (const s of list.filter((x) => x.group === g)) {
      const on = s.id === cur.id;
      kids.push(el("a", { class: "sx-link" + (on ? " on" : ""), href: href(s.id), "aria-current": on && !graph ? "page" : null },
        el("em", {}, String(list.indexOf(s) + 1).padStart(2, "0")), el("span", {}, s.label), el("small", {}, s.what)));
      if (on) kids.push(el("div", { class: "sx-sub" },
        el("a", { class: graph ? "" : "on", href: href(s.id) }, el("b", { class: "sx-ico vis" }), "Studio visual"),
        graphs.length ? el("h6", {}, "Graphs & data") : null,
        ...graphs.map((v) => el("a", { class: graph && graph.id === v.id ? "on" : "", href: href(s.id, v.id), title: v.sub || v.title }, el("b", { class: "sx-ico plot" }), v.title))));
    }
  }
  return el("aside", { class: "sx-nav", "aria-label": "Studios" }, ...kids);
}

/* middle + right: the studio's own frame, with its step bar and settings moved into the tabbed panel */
function studioView(cur, graphs) {
  const host = el("div"), stage = el("section", { class: "sx-stage" }, host);
  const ctx = { card: stage };
  if (typeof CARDS !== "undefined") { CARDS.clear(); CARDS.set("sx:" + cur.id, { v: cur.v, body: host, ctx }); }
  try { cur.v.draw(host, ctx); } catch (e) { host.replaceChildren(el("div", { class: "err" }, "Not available: " + (e.message || e))); }
  const root = host.querySelector(".stu"), steps = root && root.querySelector(".stu-steps"), side = root && root.querySelector(".stu-side");

  /* the studio's own classes (stu, eng, sus…) go with its step bar and settings, so their theme.css styles still apply */
  const own = root ? [...root.classList].filter((c) => c !== "panel" && c !== "bp").join(" ") : "stu";
  const panes = { overview: overviewPane(cur, graphs), parts: el("div", { class: "sx-pane sx-parts" }), steps: stepsPane(steps, own), controls: el("div", { class: "sx-pane sx-ctl " + own }, side || el("p", { class: "stu-note" }, "This studio has no settings.")) };
  if (side) side.style.maxHeight = "";
  const viewer = threeD(cur, root, panes.parts, panes.controls);
  const tabs = el("div", { class: "sx-tabs", role: "tablist" });
  const body = el("div", { class: "sx-panebody" });
  const show = (k) => { SX.tab = k; keep();
    tabs.querySelectorAll("button").forEach((b) => { const on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    body.replaceChildren(panes[k]); };
  for (const [k, t] of [["overview", "Overview"], ["parts", "Parts"], ["steps", "Steps"], ["controls", "Controls"]])
    tabs.append(el("button", { role: "tab", "data-k": k, onclick: () => show(k) }, t));
  show(panes[SX.tab] ? SX.tab : "overview");
  const panel = el("aside", { class: "sx-panel", "aria-label": "Studio panel" }, tabs, body);
  /* a studio that redraws its step bar (a click on a step, Next) keeps it in the panel: the bar node is the same.
     A Plotly scene (the 3-D CFD studios) sized itself before the stage was on the page: fit it to the stage. */
  const fit = () => { if (typeof Plotly !== "undefined") stage.querySelectorAll(".js-plotly-plot").forEach((n) => { if (n.isConnected && n.clientWidth) Plotly.Plots.resize(n); }); };
  new ResizeObserver(fit).observe(stage); setTimeout(fit, 80);
  return [stage, panel];
}

/* a studio that is 3-D already (the CFD replays): its parts are the groups its Controls → Show chips switch, listed in
   the Parts tab with the same switches (a click there presses the chip, so both stay in step) */
function nativeParts(partsPane, ctlPane) {
  const draw = () => {
    const chips = [...ctlPane.querySelectorAll(".stu-chips button")];
    if (!chips.length) { partsPane.replaceChildren(el("p", { class: "stu-note" }, "Loading the CFD run's parts…")); return; }
    partsPane.replaceChildren(el("p", { class: "sx-lede small" }, "The parts of the CFD model. The eye shows or hides a part in the 3-D view (the same switches as Controls → Show)."),
      el("div", { class: "sx-partbtns" }, el("button", { class: "btn small ghost-light", onclick: () => { chips.filter((c) => !c.classList.contains("on")).forEach((c) => c.click()); } }, "Show all")),
      el("ul", { class: "sx-partlist" }, chips.map((c) => { const on = c.classList.contains("on");
        return el("li", { class: on ? "" : "off", style: `--c:${c.style.getPropertyValue("--c") || "#fff"}` },
          el("button", { class: "sx-pname", onclick: () => c.click() }, el("i"), el("span", {}, c.textContent), el("small", {}, on ? "shown" : "hidden")),
          el("button", { class: "sx-picon eye" + (on ? " on" : ""), title: on ? "Hide this part" : "Show this part", "aria-label": (on ? "Hide " : "Show ") + c.textContent, onclick: () => c.click() })); })));
  };
  new MutationObserver(() => draw()).observe(ctlPane, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  draw();
}

/* the 3-D model on the stage, with the studio's own diagram one click away; its parts list goes in the Parts tab */
function threeD(cur, root, partsPane, ctlPane) {
  const body = root && root.querySelector(".stu-body"), stg = root && root.querySelector(".stu-stage");
  if (NATIVE_3D.has(cur.id)) { nativeParts(partsPane, ctlPane); return null; }
  if (!body || !stg) {
    partsPane.append(el("p", { class: "stu-note" }, "This studio is a diagram, with no 3-D model yet, so it has no parts list. Its steps and settings are under Steps and Controls."));
    return null;
  }
  const box3 = el("div", { class: "sx-3d" }), st = s3state(cur.id);
  body.prepend(box3);
  let viewer = null, failed = null;
  const seg = el("div", { class: "sx-viewseg", role: "group", "aria-label": "View" });
  const set = (v) => { SX.view = v; keep(); box3.hidden = v !== "3d"; stg.hidden = v === "3d";
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    if (v === "3d" && !viewer && !failed) load(); };
  for (const [v, t] of [["3d", "3-D model"], ["2d", "Diagram"]]) seg.append(el("button", { "data-v": v, onclick: () => set(v) }, t));
  root.insertBefore(seg, body);
  let loading = false;
  /* a studio setting that changes what the model is made of (the e-drive's layout): build it again */
  const rebuild = (e) => {
    if (!box3.isConnected) { document.removeEventListener("studio:rebuild3d", rebuild); return; }
    if (e.detail !== cur.id) return;
    if (viewer) { try { viewer.dispose(); } catch (err) { /* already gone */ } viewer = null; }
    failed = null; loading = false; box3.replaceChildren();
    if (SX.view === "3d") load(); else drawParts();
  };
  document.addEventListener("studio:rebuild3d", rebuild);
  /* the studio's own settings first (its solved values), then the car's inputs */
  const curOf = (k) => { const sv = typeof STUDIOS !== "undefined" && STUDIOS[cur.id] && STUDIOS[cur.id].vals; return sv && sv[k] != null ? sv[k] : window.cur(k); };
  /* the lap the model replays: the studio's own lap when it has driven one with exactly its present settings, else the car's */
  const Rof = () => {
    const st = typeof STUDIOS !== "undefined" && STUDIOS[cur.id], L = st && st.lap && (st.lap[S.event] || st.lap.autocross);
    try { if (L && L.r && L.r.laps && st.key && JSON.stringify(JSON.parse(L.key)[1]) === JSON.stringify(JSON.parse(st.key)[1])) return L.r; } catch (e) { /* the car's run */ }
    return R();
  };
  function load() {
    if (loading) return; loading = true;
    box3.replaceChildren(el("div", { class: "sx-3dmsg" }, "Building the 3-D model…"));
    s3load().then((M) => {
      if (!box3.isConnected) return;
      box3.replaceChildren();
      viewer = M.mount(box3, { id: cur.id, car: S.car, geo: GEO(), cur: curOf, R: Rof(), ev: S.event,
        wingEls: typeof wdWingEls === "function" ? (w) => { try { return wdWingEls(w); } catch (e) { return []; } } : null,
        wingPlates: typeof wdPlates === "function" ? (w) => { try { return wdPlates(w); } catch (e) { return null; } } : null,
        plateOutline: typeof wdPlateOutline === "function" ? wdPlateOutline : null, plateBend: typeof wdPlateBend === "function" ? wdPlateBend : null,
        state: st, save: keep, changed: drawParts, studios: available().map((x) => x.id) });
      if (!viewer) { failed = "no model"; box3.append(el("div", { class: "sx-3dmsg" }, "No 3-D model for this studio yet.")); }
      drawParts();
    }).catch((e) => { failed = e; box3.replaceChildren(el("div", { class: "sx-3dmsg err" }, "The 3-D model could not be built: " + (e.message || e) + ". The diagram is still here: press Diagram.")); drawParts(); });
  }
  function drawParts() {
    if (!viewer) { partsPane.replaceChildren(el("p", { class: "stu-note" }, failed ? `The 3-D model could not be built (${failed.message || failed}), so there is no parts list. The diagram still works.` : "Building the 3-D model and its parts list…")); return; }
    const hid = new Set(st.hidden), unl = new Set(st.unlabeled);
    const row = (p) => el("li", { class: (hid.has(p.id) ? "off " : "") + (viewer.focused === p.id ? "on" : ""), style: `--c:${p.color}` },
      el("button", { class: "sx-pname", title: "Pick it out", onclick: () => viewer.focus(p.id) }, el("i"), el("span", {}, p.label), el("small", {}, p.desc)),
      el("button", { class: "sx-picon eye" + (hid.has(p.id) ? "" : " on"), title: hid.has(p.id) ? "Show this part" : "Hide this part", "aria-label": (hid.has(p.id) ? "Show " : "Hide ") + p.label, onclick: () => viewer.setPart(p.id, hid.has(p.id)) }),
      el("button", { class: "sx-picon tag" + (unl.has(p.id) || !st.labels ? "" : " on"), title: unl.has(p.id) ? "Show its label" : "Remove its label", "aria-label": (unl.has(p.id) ? "Show the label of " : "Remove the label of ") + p.label, onclick: () => viewer.setLabel(p.id, unl.has(p.id)) }));
    if (viewer.groups) {   // the Full car studio: its subsystems, each lighting up in the car; the one lit up lists its parts
      const byId = new Map(viewer.parts.map((p) => [p.id, p])), cur = viewer.group;
      partsPane.replaceChildren(
        el("p", { class: "sx-lede small" }, "Pick a subsystem: it lights up in the car and the rest fades. Its parts are listed under it: click one to pick it out, the eye hides it."),
        el("ul", { class: "sx-sublist" }, el("li", { class: cur ? "" : "on" }, el("button", { onclick: () => viewer.highlight(null) }, el("i", { style: "--c:#fff" }), el("span", {}, "Whole car"), el("small", {}, `${viewer.parts.length} parts`))),
          viewer.groups.map((g) => el("li", { class: g.id === cur ? "on" : "", style: `--c:${g.color}` },
            el("button", { onclick: () => viewer.highlight(g.id === cur ? null : g.id) }, el("i"), el("span", {}, g.label), el("small", {}, [g.model ? `${g.model} model` : "", g.cad ? `${g.cad} CAD` : ""].filter(Boolean).join(" · "))),
            g.id === cur ? el("ul", { class: "sx-partlist" }, g.parts().map((id) => byId.get(id)).filter(Boolean).map(row)) : null))));
      return;
    }
    partsPane.replaceChildren(
      el("p", { class: "sx-lede small" }, "Every labeled part of the 3-D model. Click a name to pick it out, the eye to hide the part, the tag to remove its label."),
      el("div", { class: "sx-partbtns" },
        el("button", { class: "btn small ghost-light" + (st.labels ? " on" : ""), onclick: () => viewer.setLabels(!st.labels) }, st.labels ? "Hide all labels" : "Show labels"),
        el("button", { class: "btn small ghost-light" + (st.context ? " on" : ""), onclick: () => viewer.setContext(!st.context) }, st.context ? "Hide the rest of the car" : "Show the rest of the car"),
        el("button", { class: "btn small ghost-light", onclick: () => viewer.resetParts() }, "Restore all")),
      el("ul", { class: "sx-partlist" }, viewer.parts.map((p) => el("li", { class: (hid.has(p.id) ? "off " : "") + (viewer.focused === p.id ? "on" : ""), style: `--c:${p.color}` },
        el("button", { class: "sx-pname", title: "Pick it out", onclick: () => viewer.focus(p.id) }, el("i"), el("span", {}, p.label), el("small", {}, p.desc)),
        el("button", { class: "sx-picon eye" + (hid.has(p.id) ? "" : " on"), title: hid.has(p.id) ? "Show this part" : "Hide this part", "aria-label": (hid.has(p.id) ? "Show " : "Hide ") + p.label, onclick: () => viewer.setPart(p.id, hid.has(p.id)) }),
        el("button", { class: "sx-picon tag" + (unl.has(p.id) || !st.labels ? "" : " on"), title: unl.has(p.id) ? "Show its label" : "Remove its label", "aria-label": (unl.has(p.id) ? "Show the label of " : "Remove the label of ") + p.label, onclick: () => viewer.setLabel(p.id, unl.has(p.id)) })))));
  }
  set(SX.view === "2d" ? "2d" : "3d");
  if (!viewer && !failed) load();                                     // built behind the diagram too, so the Parts tab lists its parts
  return { get viewer() { return viewer; } };
}

function overviewPane(cur, graphs) {
  const how = [
    ["3-D model", "the part on the car, moving as it does through the simulated lap. Drag to turn it, scroll to zoom; the labels can be removed (×) or switched off."],
    ["Parts", "every labeled part: pick one out, hide it, or remove its label."],
    ["Steps", "walk through the diagram a stage at a time (switch to Diagram above the visual)."],
    ["Controls", "change the setup. It is solved again in your browser and the visual, the headline and the numbers follow."],
    ["Put into the car", "(in Controls, where a studio has it) makes your settings the car's inputs for the full car simulation."],
    ["Graphs & data", "in the left sidebar: the lap simulation's plots for this part of the car."],
  ];
  return el("div", { class: "sx-pane" },
    el("p", { class: "sx-lede" }, cur.v.sub || cur.v.title),
    el("h4", {}, "On the car"), el("p", { class: "sx-what" }, `${S.car === "ev" ? "CT-17 EV" : "CT-17 IC"} · ${cur.what}`),
    el("h4", {}, "How to use it"),
    el("ul", { class: "sx-how" }, how.map(([k, t]) => el("li", {}, el("b", {}, k), " ", t))),
    graphs.length ? [el("h4", {}, `Graphs & data · ${graphs.length}`),
      el("div", { class: "sx-chiplist" }, graphs.map((v) => el("a", { href: href(cur.id, v.id) }, v.title)))] : null);
}

function stepsPane(steps, own = "stu") {
  if (!steps || !steps.children.length) return el("div", { class: "sx-pane" }, el("p", { class: "stu-note" }, "This studio is one view: use Controls to change it."));
  const at = () => [...steps.children].findIndex((b) => b.classList.contains("on"));
  const move = (d) => { const i = at(), b = steps.children[i + d]; if (b) b.click(); };
  steps.classList.add("sx-steplist");
  return el("div", { class: "sx-pane sx-stepspane " + own }, steps,
    el("div", { class: "sx-stepnav" }, el("button", { class: "btn small ghost-light", onclick: () => move(-1) }, "← Back"),
      el("button", { class: "btn small primary", onclick: () => move(1) }, "Next step →")),
    el("p", { class: "stu-note" }, "The steps belong to the diagram (Diagram, above the visual); the headline explains the step you are on."));
}

/* one of the subsystem page's graphs, full width, with the event picker the page itself has */
function graphView(cur, v) {
  const page = pageOf(v.page), bits = [];
  if (page && page.lap && typeof R === "function") {
    const evs = Object.keys(R().laps || {}).filter((e) => !R().laps[e].error);
    if (evs.length) {
      if (!evs.includes(S.event)) S.event = evs.includes("autocross") ? "autocross" : evs[0];
      const sel = el("select", { "aria-label": "Event", onchange: () => { S.event = sel.value; render(); } }, evs.map((e) => el("option", { value: e }, EVENT_NAMES[e])));
      sel.value = S.event; bits.push(el("div", { class: "chips" }, el("span", { class: "lbl" }, "Event"), sel));
    }
  }
  const body = el("div"), card = el("section", { class: "card wide sx-card" }, el("h3", {}, v.title), v.sub ? el("div", { class: "sub" }, v.sub) : null, body);
  const ctx = { card };
  if (typeof CARDS !== "undefined") { CARDS.clear(); CARDS.set(v.id, { v, body, ctx }); }
  try { v.draw(body, ctx); } catch (e) { body.replaceChildren(el("div", { class: "err" }, "Not available: " + (e.message || e))); }
  const back = el("a", { class: "btn small ghost sx-back", href: href(cur.id) }, `← Back to the ${cur.label.toLowerCase()} studio`);
  return el("div", { class: "sx-main" }, back, ...bits, card);
}

// ------------------------------------------------------------------ routing
/* app.js redraws when the car or the page changes; a new studio or graph on the same page is ours to draw */
window.addEventListener("hashchange", () => {
  const [c, p, sid, gid] = location.hash.slice(1).split("/");
  if (p !== "studios" || S.page !== "studios" || (c && c !== S.car)) return;
  if (`${sid}/${gid || ""}` === shown) return;
  render(); window.scrollTo(0, 0);
});

window.STUDIOS_PAGE = studiosPage;
})();
