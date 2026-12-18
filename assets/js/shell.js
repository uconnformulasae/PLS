/* Site shell (Phase 1 of the redesign): main navigation, Home hero, Garage, Build and Race sections.
   Loaded last; uses app.js's globals (S, PAGES, R, el, $, val, render, loadCar, EVENT_NAMES).
   The subsystem pages themselves are unchanged: this file adds the navigation around them and three new pages.
   Navigation: Home · Garage · Build · Analyze (by subsystem) · Full-car sim · Optimize · Race. */
"use strict";
(() => {   // own scope: helper names here must not clash with the other scripts

// ------------------------------------------------------------------ new pages
PAGES.splice(PAGES.findIndex((p) => p.id === "about") + 1, 0,
  { id: "garage", label: "Garage", intro: "Every car in the catalog. Pick one to analyze, build from or race against." },
  { id: "build", label: "Build", intro: "Build the car subsystem by subsystem. Skip any step and it keeps the most recent car's configuration." },
  { id: "race", label: "Race", intro: "Your build against the baseline, lap by lap." });

/* The Analyze menu, grouped by subsystem. A page added later that is not listed here lands in "More". */
const NAV_GROUPS = [
  ["Vehicle Dynamics", ["tires", "suspension", "multibody", "lap"]],
  ["Powertrain", ["powertrain", "energy"]],
  ["Aerodynamics", ["aero"]],
  ["Chassis & Frame", ["chassis", "topology"]],
  ["Brakes", ["brakes"]],
  ["Driver", ["drivers"]],
  ["Studies & Data", ["studies", "inputs", "data", "team"]],
];
const NAV_TOP = ["about", "garage", "build", "studios", "@analyze", "overview", "optimize", "race"];
const NAV_LABEL = { about: "Home", overview: "Full Car Simulation", optimize: "Optimize" };
const SHELL_PAGES = { garage: () => (typeof CATALOG !== "undefined" ? CATALOG.page() : garagePage()), build: buildPage, race: racePage,
  studios: () => (typeof STUDIOS_PAGE === "function" ? STUDIOS_PAGE() : el("div", { class: "muted" }, "Loading…")) };   // studios.js
const short = (t) => { t = String(val(t) || ""); const i = t.indexOf(". "); t = i > 0 ? t.slice(0, i) : t.replace(/\.$/, ""); return t.length > 72 ? t.slice(0, 70) + "…" : t; };
const goPage = (id) => { location.hash = `${S.car}/${id}`; };

// ------------------------------------------------------------------ navigation
function analyzeIds() {
  const listed = new Set(NAV_GROUPS.flatMap(([, ids]) => ids)), top = new Set(NAV_TOP);
  const more = PAGES.map((p) => p.id).filter((id) => !listed.has(id) && !top.has(id));
  return NAV_GROUPS.concat(more.length ? [["More", more]] : [])
    .map(([g, ids]) => [g, ids.map((id) => PAGES.find((p) => p.id === id)).filter(Boolean)]).filter(([, ps]) => ps.length);
}
/* Every analysis card of a page, for the menu (cards drawn for the other car only are left out). */
const cardsOf = (pid) => (typeof VISUALS === "undefined" ? [] : VISUALS.filter((v) => v.page === pid && (!v.car || v.car === S.car)));
let menuQuery = "";
function analyzePanel(groups) {
  const q = el("input", { type: "search", class: "ddsearch", placeholder: "Find an analysis: e.g. camber, rotor, link loads, SOC", value: menuQuery, "aria-label": "Find an analysis",
    onclick: (e) => e.stopPropagation(), oninput: () => { menuQuery = q.value; filter(); } });
  const close = () => { closeMenus(); $("header.top").classList.remove("navopen"); };
  const total = groups.reduce((n, [, ps]) => n + ps.reduce((m, p) => m + cardsOf(p.id).length, 0), 0);
  const body = el("div", { class: "ddcols" }, groups.map(([g, ps]) => el("div", { class: "ddgroup" }, el("h4", {}, g),
    ps.map((p) => { const cards = cardsOf(p.id);
      return el("div", { class: "ddpage" },
        el("a", { href: `#${S.car}/${p.id}`, role: "menuitem", class: p.id === S.page ? "on" : "", onclick: close }, val(p.label), cards.length ? el("em", {}, String(cards.length)) : null, p.intro ? el("small", {}, short(p.intro)) : null),
        cards.length ? el("ul", { class: "ddcards" }, cards.map((v) => el("li", { "data-q": (v.title + " " + (v.sub || "") + " " + val(p.label) + " " + g).toLowerCase() },
          el("a", { href: `#${S.car}/${p.id}/${v.id}`, role: "menuitem", title: v.sub || v.title, onclick: (e) => { close(); if (location.hash === `#${S.car}/${p.id}/${v.id}`) { e.preventDefault(); showCard(v.id); } } }, v.title)))) : null); }))));
  const none = el("div", { class: "ddnone", hidden: true }, "No analysis matches.");
  function filter() {
    const t = menuQuery.trim().toLowerCase(), words = t.split(/\s+/).filter(Boolean);
    body.classList.toggle("filtering", !!t);
    let any = 0;
    body.querySelectorAll(".ddcards li").forEach((li) => { const hit = words.every((w) => li.dataset.q.includes(w)); li.hidden = t && !hit; any += hit ? 1 : 0; });
    body.querySelectorAll(".ddpage").forEach((d) => { d.hidden = t && !d.querySelector("li:not([hidden])") && !words.every((w) => d.firstChild.textContent.toLowerCase().includes(w)); });
    body.querySelectorAll(".ddgroup").forEach((d) => { d.hidden = t && !d.querySelector(".ddpage:not([hidden])"); });
    none.hidden = !t || !!body.querySelector(".ddpage:not([hidden])");
  }
  setTimeout(filter, 0);
  return el("div", { class: "ddpanel mega", role: "menu" },
    el("div", { class: "ddhead" }, q, el("span", {}, `${total} analyses for the ${S.car === "ev" ? "EV" : "IC"} car, by subsystem`)), body, none);
}

/* #car/page/card: open the page, switch the card on if it was hidden, scroll to it and flash it. */
let wantCard = null, handledHash = null;
function showCard(id) {
  const c = typeof CARDS !== "undefined" && CARDS.get(id);
  if (!c) {
    if (S.hidden && S.hidden[id]) { S.hidden[id] = false; localStorage.setItem("lapsim.hidden", JSON.stringify(S.hidden)); wantCard = id; render(); }
    return;
  }
  const card = c.ctx.card; card.id = "card-" + id;
  setTimeout(() => { card.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash"); }, 80);
}
window.addEventListener("hashchange", () => {
  const [, p, id] = location.hash.slice(1).split("/");
  if (id && p === S.page && S.data[S.car]) { wantCard = null; handledHash = location.hash; showCard(id); }
});
const cardFromHash = () => { const [, p, id] = location.hash.slice(1).split("/"); return id && p === S.page ? id : null; };

let TOPNAV_FIT = null;   // drawNav's fit: re-checked when the menus change
function closeMenus() { document.querySelectorAll(".mainnav .dd.open").forEach((d) => d.classList.remove("open")); }
function drawNav() {
  let nav = $(".mainnav");
  if (!nav) {
    nav = el("nav", { class: "mainnav", "aria-label": "Sections" });
    const top = $("header.top");
    top.insertBefore(nav, $(".top-controls"));
    top.insertBefore(el("button", { class: "btn ghost-light small navtoggle", "aria-label": "Menu", "aria-haspopup": "true", onclick: (e) => { const o = top.classList.toggle("navopen"); e.currentTarget.setAttribute("aria-expanded", o); } }, "Menu ", el("i", { class: "caret" })), nav);
    // the other pages: their own group in the middle of the header (the car and Run simulation stay on the right, by Menu)
    const wsl = el("div", { class: "wslinks" }, el("a", { class: "wslink", href: "workspace.html", title: "The engineering workspace (model tree, 3-D, topology)" }, "Workspace"),
      el("a", { class: "wslink", href: "data.html", title: "Data analysis: logged runs against the lap sim" }, "Data"),
      el("a", { class: "wslink", href: "drawings.html", title: "Machining drawings of the parts you design or import" }, "Drawings"));
    top.insertBefore(wsl, $(".top-controls"));
    document.addEventListener("click", (e) => { if (!e.target.closest(".mainnav .dd")) closeMenus();
      if (!e.target.closest(".mainnav, .navtoggle")) top.classList.remove("navopen"); });          // the Menu dropdown closes on a click outside it
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeMenus(); top.classList.remove("navopen"); } });
    /* The menus fold into the Menu button whenever they do not fit beside the logo and the controls, whatever the
       window's width (more sections, a larger font), so no item ever runs under another. */
    const compact = () => {
      top.classList.remove("compact");
      const c = $(".top-controls"), over = nav.scrollWidth > nav.clientWidth + 1 || (c && c.getBoundingClientRect().right > top.getBoundingClientRect().right + 1);
      top.classList.toggle("compact", over);
      // the page links at the header's true center, unless that would bring them within 16 px of the logo or the
      // controls: then they center in the room between the two
      top.classList.add("wsl-center");
      const b = $(".brand")?.getBoundingClientRect(), w = wsl.getBoundingClientRect(), k = c?.getBoundingClientRect();
      if (!over || !w.width || (b && w.left < b.right + 16) || (k && w.right > k.left - 16)) top.classList.remove("wsl-center");
      if (!over && window.innerWidth > 900) top.classList.remove("navopen");   // a phone keeps its menu open through redraws and toolbar resizes
    };
    const fit = () => { compact(); document.documentElement.style.setProperty("--hdr-h", top.offsetHeight + "px"); };
    window.addEventListener("resize", fit); setTimeout(fit, 0); document.fonts?.ready.then(fit);
    TOPNAV_FIT = fit;
  }
  const groups = analyzeIds(), inAnalyze = groups.some(([, ps]) => ps.some((p) => p.id === S.page));
  const wasOpen = !!$(".mainnav .dd.open");
  const link = (id) => { const p = PAGES.find((x) => x.id === id); if (!p) return null;
    return el("a", { href: `#${S.car}/${id}`, class: id === S.page ? "on" : "", onclick: () => $("header.top").classList.remove("navopen") }, NAV_LABEL[id] || val(p.label)); };
  const dd = el("div", { class: "dd" + (inAnalyze ? " on" : "") + (wasOpen ? " open" : "") },
    el("button", { "aria-haspopup": "true", "aria-expanded": wasOpen, onclick: (e) => { e.stopPropagation(); const d = e.currentTarget.parentNode; const o = !d.classList.contains("open"); closeMenus(); d.classList.toggle("open", o); e.currentTarget.setAttribute("aria-expanded", o); } },
      "Analyze", el("i", { class: "caret" })),
    analyzePanel(groups));
  /* the other pages, in the Menu on phones (the header links to them are hidden there) */
  const extra = [["workspace.html", "Workspace"], ["data.html", "Data"], ["drawings.html", "Drawings"]].map(([h, t], i) => el("a", { class: "mnav-x" + (i ? "" : " first"), href: h }, t + " ↗"));
  nav.replaceChildren(...NAV_TOP.map((id) => (id === "@analyze" ? dd : link(id))).filter(Boolean), ...extra);
  if (TOPNAV_FIT) requestAnimationFrame(TOPNAV_FIT);
}

// ------------------------------------------------------------------ a build handed over from the 3-D builder (workspace.html)
window.addEventListener("DOMContentLoaded", () => {
  let h = null; try { h = JSON.parse(localStorage.getItem("lapsim.handoff")); localStorage.removeItem("lapsim.handoff"); } catch (e) { h = null; }
  if (!h || !S.overrides[h.car]) return;
  S.overrides[h.car] = h.overrides || {};
  const done = () => { if (!S.data[h.car]) return setTimeout(done, 200); render(); pending(); setStatus(`The build from the ${h.from || "workspace"} is in the car (${Object.keys(S.overrides[h.car]).length} changes). Press Run simulation.`, "ok"); };
  done();
});

// ------------------------------------------------------------------ render hook
const baseRender = render;
let lastShown = null;
render = function () {
  const main = $("#main"), changed = lastShown !== `${S.car}/${S.page}`;
  lastShown = `${S.car}/${S.page}`;
  if (SHELL_PAGES[S.page]) {
    document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.car === S.car));
    if (typeof HOST !== "undefined" && HOST) HOST.pageShown(S.page);
    main.replaceChildren(...[].concat(SHELL_PAGES[S.page]()));
  } else {
    baseRender();
    if (S.page === "about" && S.data[S.car]) { const h = main.querySelector(".page-head"); if (h) h.replaceWith(hero()); }
  }
  drawNav();
  if (typeof CARDS !== "undefined") for (const [id, c] of CARDS) c.ctx.card.id = "card-" + id;
  if (S.data[S.car]) {                                    // a #car/page/card link: once per link, after the page has its data
    const fromHash = location.hash !== handledHash ? cardFromHash() : null, want = wantCard || fromHash;
    wantCard = null; if (fromHash) handledHash = location.hash;
    if (want) showCard(want);
  }
  if (S.page === "inputs" && S.inputsFilter && S.data[S.car]) { const k = S.inputsFilter; S.inputsFilter = null;
    setTimeout(() => { const i = document.querySelector(`#main input[aria-label="${CSS.escape(k)}"]`); if (i) { i.scrollIntoView({ block: "center" }); i.focus(); const r = i.closest("div,tr"); if (r) { r.classList.remove("flash"); void r.offsetWidth; r.classList.add("flash"); } } }, 60); }
  if (changed) { main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter"); clearTimeout(render._t); render._t = setTimeout(() => main.classList.remove("enter"), 1200); }
};

// ------------------------------------------------------------------ shared bits
const frame = (...kids) => [el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }), ...kids];
const totalPoints = (res) => Object.values(res.events || {}).reduce((a, e) => a + (e.points || 0), 0);
const carName = (c) => runCarName(c);   // the car in the slot: opened in the Garage (e.g. CT-18 IC), else the baseline (app.js)
/* What the results on screen are: the site's CT-17 run (nothing run yet), the chosen baseline's run, or a run with
   changes. -> [car name, what it is] */
const resultsOf = (c) => { const a = (S.applied && S.applied[c]) || {}, ct = c === "ev" ? "CT-17 EV" : "CT-17 IC";
  if (!Object.keys(a).length) return [ct, "Michigan 2026 baseline"];
  if (S.baseName && S.baseName[c] && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(S.baseOv[c] || {}).sort())) return [S.baseName[c], "your baseline"];
  return [carName(c), "your last run"]; };
const SPEED = ["#6d5cf6", "#3b82f6", "#2dd4bf", "#a3e635", "#facc15", "#f97316", "#ef4444"];
function speedColor(f) {                                     // 0..1 -> the legend's gradient
  f = Math.max(0, Math.min(1, f)) * (SPEED.length - 1); const i = Math.min(SPEED.length - 2, Math.floor(f)), t = f - i;
  const h = (s) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16)), a = h(SPEED[i]), b = h(SPEED[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(",")})`;
}
const SVGNS = "http://www.w3.org/2000/svg";
const sv = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

/* Top view of an FSAE car (generic outline, not any team's CAD), drawn as a single stroke for the cards. */
const CAR_PATH = "M18 35 C18 27 40 24 70 24 L110 20 C140 17 175 19 200 24 L246 27 C262 29 272 32 272 35 C272 38 262 41 246 43 L200 46 C175 51 140 53 110 50 L70 46 C40 46 18 43 18 35 Z " +
  "M8 28 L8 42 M8 35 L40 35 M282 22 L282 48 M272 35 L282 35 M150 28 C162 28 168 31 168 35 C168 39 162 42 150 42 C138 42 132 39 132 35 C132 31 138 28 150 28 Z " +
  "M60 10 h22 v8 h-22 Z M60 52 h22 v8 h-22 Z M214 8 h26 v10 h-26 Z M214 52 h26 v10 h-26 Z";
const carSvg = () => { const s = sv("svg", { viewBox: "0 0 290 70", "aria-hidden": "true" }); s.append(sv("path", { d: CAR_PATH })); return s; };

// ------------------------------------------------------------------ Home hero
/* The track on the right shows one event at a time; swipe it (or use the arrows, the dots or a time tile) to change
   event. Only the track moves: the copy and the tiles stay put. */
const HERO_EVENTS = ["acceleration", "skidpad", "autocross", "endurance"];
const HERO_NAME = { acceleration: "Acceleration", skidpad: "Skidpad", autocross: "Autocross", endurance: "Endurance" };
const V_TOP = 100;                                           // km/h at the red end of the legend
let heroEv = "autocross";
function hero() {
  const res = R(), ev = res.events || {}, car = S.car;
  const t = (e) => (ev[e] && ev[e].time_s != null ? (e === "endurance" ? mmss(ev[e].time_s) : ev[e].time_s.toFixed(2) + " s") : "—");
  const tile = (e) => el("button", { class: "stat ev-" + e, title: `Show the ${HERO_NAME[e].toLowerCase()} track`, onclick: () => show(e) },
    el("b", {}, t(e)), el("span", {}, HERO_NAME[e]));
  const copy = el("div", { class: "copy" },
    el("span", { class: "kicker" }, resultsOf(car).join(" · ")),
    el("h1", { html: "Design.<br>Simulate.<br><em>Go faster.</em>" }),
    el("p", {}, "UConn Formula SAE's predictive lap simulation. Build the car subsystem by subsystem, run all four dynamic events and see the points at Michigan, all in your browser."),
    el("div", { class: "ctas" },
      el("button", { class: "btn primary", onclick: () => goPage("build") }, "Build Your Car"),
      el("button", { class: "btn ghost-light", onclick: () => goPage("overview") }, "Full Car Simulation"),
      el("button", { class: "btn ghost-light", onclick: () => goPage("garage") }, "Garage")),
    el("div", { class: "stats" }, ...HERO_EVENTS.map(tile),
      el("div", { class: "pts" }, el("b", {}, totalPoints(res).toFixed(0)), el("span", {}, "Dynamic Points"))));
  const viz = el("div", { class: "viz", tabindex: "0", "aria-label": "Track animation: swipe or use the arrow keys to change event" });
  const mid = el("span", { class: "mid" });
  const dots = el("div", { class: "segbar evdots", style: "grid-column:1/-1" }, ...HERO_EVENTS.map((e) =>
    el("button", { title: HERO_NAME[e], "aria-label": `Show ${HERO_NAME[e]}`, onclick: () => show(e) })));
  const box = el("section", { class: "hero bp" }, ...frame(), el("div", { class: "hdrrow", style: "grid-column:1/-1" },
    el("span", {}, "Predictive lap sim"), mid, el("span", {}, resultsOf(car)[0])), dots, copy, viz);
  let dir = 0;
  function show(e) {
    const k = HERO_EVENTS.indexOf(e); if (k < 0) return;
    dir = Math.sign(k - HERO_EVENTS.indexOf(heroEv)); heroEv = e;
    mid.textContent = `${HERO_NAME[e]} · speed trace`;
    dots.querySelectorAll("button").forEach((d, i) => { d.className = i === k ? "on" : ""; });
    copy.querySelectorAll(".stat").forEach((s) => s.classList.toggle("on", s.classList.contains("ev-" + e)));
    viz.replaceChildren();
    const L = res.laps && res.laps[e];
    if (!L || L.error || !L.x) viz.append(el("div", { class: "trkmsg" }, `No ${HERO_NAME[e].toLowerCase()} lap in this run.`));
    else try { trackViz(viz, L, HERO_NAME[e], e === "endurance" || !ev[e] || ev[e].time_s == null ? null : ev[e].time_s); } catch (err) { viz.append(el("div", { class: "trkmsg" }, "The track could not be drawn.")); }
    viz.append(el("button", { class: "trknav prev", "aria-label": "Previous event", onclick: () => step(-1) }, "‹"),
      el("button", { class: "trknav next", "aria-label": "Next event", onclick: () => step(1) }, "›"));
    if (dir) { viz.classList.remove("in-l", "in-r"); void viz.offsetWidth; viz.classList.add(dir > 0 ? "in-r" : "in-l"); }
  }
  const step = (d) => show(HERO_EVENTS[(HERO_EVENTS.indexOf(heroEv) + d + HERO_EVENTS.length) % HERO_EVENTS.length]);
  // swipe: a mostly-horizontal drag over the track only; vertical drags still scroll the page (touch-action: pan-y)
  let x0 = null, y0 = 0;
  viz.addEventListener("pointerdown", (e) => { if (e.target.closest(".trknav")) return; x0 = e.clientX; y0 = e.clientY; });
  viz.addEventListener("pointerup", (e) => { if (x0 == null) return; const dx = e.clientX - x0, dy = e.clientY - y0; x0 = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1); });
  viz.addEventListener("pointercancel", () => { x0 = null; });
  viz.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); } });
  show(heroEv);
  return box;
}

function trackViz(host, lap, name = "Autocross", tShown = null) {
  const xs = lap.x, ys = lap.y, v = lap.channels.v, tt = lap.channels.t, n = Math.min(xs.length, ys.length, v.length);
  if (!n) return;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); y0 = Math.min(y0, ys[i]); y1 = Math.max(y1, ys[i]); }
  const W = 1000, H = 640, pad = 40, sc = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * pad) / (y1 - y0 || 1));
  const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
  const P = (i) => [ox + (xs[i] - x0) * sc, H - (oy + (ys[i] - y0) * sc)];
  let vmin = Infinity, vmax = -Infinity, imin = 0, imax = 0;
  for (let i = 0; i < n; i++) { if (v[i] < vmin) { vmin = v[i]; imin = i; } if (v[i] > vmax) { vmax = v[i]; imax = i; } }
  const svg = sv("svg", { class: "trk", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "img", "aria-label": `${name} lap colored by speed` });
  const all = []; for (let i = 0; i < n; i++) all.push(P(i).map((q) => q.toFixed(1)).join(","));
  svg.append(sv("polyline", { class: "shadow", points: all.join(" ") }));
  const CH = 90, step = Math.ceil(n / CH);
  for (let k = 0, j = 0; k < n - 1; k += step, j++) {
    const e = Math.min(n - 1, k + step), pts = [], vm = [];
    let len = 0; for (let i = k; i <= e; i++) { const p = P(i); if (pts.length) { const q = pts[pts.length - 1]; len += Math.hypot(p[0] - q[0], p[1] - q[1]); } pts.push(p); vm.push(v[i]); }
    const f = (vm.reduce((a, b) => a + b, 0) / vm.length) * 3.6 / V_TOP;       // fixed scale: 0 to 100 km/h, same colors on every event
    svg.append(sv("polyline", { class: "seg draw", points: pts.map((p) => p.map((q) => q.toFixed(1)).join(",")).join(" "), stroke: speedColor(f),
      style: `--len:${len.toFixed(1)};animation-delay:${(j / CH * 1.8).toFixed(3)}s;animation-duration:.35s` }));
  }
  const kmh = (x) => (x * 3.6).toFixed(0) + " km/h";
  const callout = (i, label, dx, dy) => {
    const [px, py] = P(i), g = sv("g", { class: "fade" });
    g.append(sv("circle", { class: "ring", cx: px, cy: py, r: 22 }), sv("circle", { class: "ring pulse", cx: px, cy: py, r: 22 }),
      sv("polyline", { class: "lead", points: `${px + Math.sign(dx) * 22},${py} ${px + dx},${py + dy} ${px + dx + Math.sign(dx) * 70},${py + dy}` }));
    const tx = sv("text", { x: px + dx + (dx < 0 ? -74 : 6), y: py + dy - 6 }); tx.textContent = label; g.append(tx); svg.append(g);
  };
  const side = (i) => (P(i)[0] > W / 2 ? -60 : 60);
  callout(imax, "V max " + kmh(vmax), side(imax), -40);
  callout(imin, "Slowest " + kmh(vmin), side(imin), 40);
  const dot = sv("circle", { class: "car", r: 7, cx: P(0)[0], cy: P(0)[1] }); svg.append(dot);
  host.append(svg, el("div", { class: "legend" }, el("span", { class: "kicker" }, "Speed"), el("div", { class: "bar" }),
    el("div", { class: "ends" }, el("span", {}, "0 km/h"), el("span", {}, V_TOP + " km/h")), el("div", { class: "note" }, `${name}${tShown == null ? " lap" : ""} ${(tShown == null ? tt[n - 1] : tShown).toFixed(2)} s · shown 4× speed`)));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const T = tt[n - 1], t0 = performance.now() + 2000; let i = 0;
  const tick = (now) => {
    if (!svg.isConnected) return;
    const tl = Math.max(0, ((now - t0) / 1000) * 4) % T;
    if (tl < tt[i]) i = 0; while (i < n - 2 && tt[i + 1] < tl) i++;
    const f = (tl - tt[i]) / ((tt[i + 1] - tt[i]) || 1), a = P(i), b = P(i + 1);
    dot.setAttribute("cx", a[0] + (b[0] - a[0]) * f); dot.setAttribute("cy", a[1] + (b[1] - a[1]) * f);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ Garage
function garagePage() {
  const card = (c) => {
    const d = S.data[c];
    if (!d) { loadCar(c).then(() => { if (S.page === "garage") render(); }).catch(() => {}); }
    const r = d && d.result, ev = (r && r.events) || {}, f = (e) => (ev[e] && ev[e].time_s != null ? ev[e].time_s.toFixed(2) + " s" : "…");
    return el("button", { class: "carcard" + (c === S.car ? " cur" : ""), onclick: () => { location.hash = `${c}/overview`; } },
      el("span", { class: "tag " + c }, c === "ev" ? "Electric" : "Combustion"),
      el("h3", {}, resultsOf(c)[0]), carSvg(),
      el("dl", {}, el("div", {}, el("dt", {}, "Autocross"), el("dd", {}, f("autocross"))), el("div", {}, el("dt", {}, "Acceleration"), el("dd", {}, f("acceleration"))),
        el("div", {}, el("dt", {}, "Mass"), el("dd", {}, r && r.mass_kg ? r.mass_kg.toFixed(0) + " kg" : "…")),
        el("div", {}, el("dt", {}, "Dynamic Points"), el("dd", {}, r ? totalPoints(r).toFixed(0) : "…"))));
  };
  const empty = (title, text) => el("div", { class: "carcard empty" }, el("span", { class: "soon" }, "Phase 2"), el("b", {}, title), el("span", {}, text));
  return el("section", { class: "panel bp" }, ...frame(),
    el("span", { class: "kicker" }, "Garage · Catalog"), el("h2", {}, "The Cars"),
    el("p", {}, "Every car in the catalog with its baseline results. Open one to analyze it; the Build and Optimize sections start from the car picked here."),
    el("div", { class: "showroom" }, card("ic"), card("ev"),
      empty("Older UConn Cars", "CT-14 to CT-16 join the catalog once their specs are in."),
      empty("Your Team", "Import a team pack (car file, hard points, dyno, tire fit, CAD) and keep your own catalog.")));
}

// ------------------------------------------------------------------ Build
const BUILD_STEPS = [
  ["frame", "Frame", "Spaceframe joints, tube sizes and materials: mass, CG and torsional stiffness.", ["chassis", "topology"]],
  ["suspension", "Suspension", "Hard points, rockers, springs and anti-roll bars, re-solved against the frame.", ["suspension", "tires"]],
  ["powertrain", "Powertrain", (c) => (c === "ev" ? "Motor, inverter, reduction and accumulator." : "Restricted engine, gearbox, chain, cooling and fuel."), ["powertrain", "energy"]],
  ["aero", "Aero", "Wings, endplates and undertray: downforce, drag and balance.", ["aero"]],
  ["car", "Full Car", "Driver in, then all four events and the points at Michigan.", ["drivers", "overview"]],
];
const buildKey = () => `lapsim.build.${S.car}`;
const buildState = () => { try { return JSON.parse(localStorage.getItem(buildKey())) || {}; } catch (e) { return {}; } };
function setBuild(id, v) { const s = buildState(); s[id] = v; try { localStorage.setItem(buildKey(), JSON.stringify(s)); } catch (e) { /* private window */ } render(); }
function buildPage() {
  const st = buildState(), done = BUILD_STEPS.filter(([id]) => st[id]).length;
  const label = (id) => { const p = PAGES.find((x) => x.id === id); return p ? val(p.label) : id; };
  return el("section", { class: "panel bp" }, ...frame(),
    el("span", { class: "kicker" }, `Build · ${carName(S.car)} as the starting point`),
    el("h2", {}, "Build Your Car"),
    el("p", {}, "Work through the car from the frame out in the 3-D builder: a SolidWorks-style workspace with the step tree, PropertyManager, the whole car in 3-D, drag-to-move hard points and CAD import (STEP, IGES, STL, OBJ, GLB). Skip a step and it keeps the most recent car's configuration. Or use each subsystem's page below."),
    el("div", { style: "display:flex;gap:10px;flex-wrap:wrap;margin:0 0 16px;position:relative;z-index:1" },
      el("a", { class: "btn primary", href: "workspace.html#build", style: "text-decoration:none" }, "Open the 3-D Builder"),
      el("a", { class: "btn ghost-light", href: "workspace.html#design", style: "text-decoration:none" }, "Design Workspace")),
    el("div", { class: "segbar", style: "margin:0 0 16px" }, ...BUILD_STEPS.map(([id], i) => el("i", { class: st[id] ? "done" : i === done ? "on" : "" }))),
    el("div", { class: "steps" }, BUILD_STEPS.map(([id, name, text, pages]) => el("div", { class: "step" },
      el("h3", {}, name), el("p", {}, val(text)),
      st[id] ? el("span", { class: "soon" }, st[id] === "skip" ? "Kept: CT-17 default" : "Edited") : null,
      el("div", { class: "row" }, pages.filter((p) => PAGES.some((x) => x.id === p)).map((p, k) => el("button", { class: "btn " + (k ? "ghost-light" : "primary"), onclick: () => { setBuild(id, "edit"); goPage(p); } }, label(p))),
        st[id] ? el("button", { class: "btn ghost-light", onclick: () => setBuild(id, null) }, "Reset") : el("button", { class: "btn ghost-light", onclick: () => setBuild(id, "skip") }, "Skip"))))));
}

// ------------------------------------------------------------------ Race
function racePage() {
  if (typeof RACE !== "undefined") return RACE.page();
  return el("section", { class: "panel bp" }, ...frame(), el("h2", {}, "Race Your Build"), el("p", {}, "The race page did not load. Reload the site."));
}
})();
