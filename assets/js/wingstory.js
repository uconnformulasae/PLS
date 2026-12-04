/* The wing story: a short animated explainer of the CT-17 rear wing, chapter by chapter (the style of a team
   "tech" reel, in the UConn FSAE colours). Everything is drawn on one canvas, headline and chapter bar included,
   so it can be recorded as a video (16:9 for the site, 9:16 for Instagram).

   The air is real model output, not a drawing: the velocity field around the CAD sections of R1-R4 from the
   bridge's 2-D panel method (lapsim_web.wing_flow, pre-computed by build.py into data/wingflow.json). The
   numbers come from the lap model (rear downforce at the mean autocross speed) and from the endplate estimate on
   the Endplates card (Hoerner's effective aspect ratio). Loaded after wings.js. */
"use strict";

const WSTORY = { wing: "rear", flow: null, loading: null, portrait: false, playing: true, scene: 0, t0: 0 };
const WS_C = { navy: "#000e2f", navy2: "#07173d", navy3: "#12285a", orange: "#ee6921", white: "#ffffff", dim: "#93a4c6", blue: "#3b82f6", grid: "rgba(147,164,198,.10)" };
const WS_SPEED = [[0, "#2f5fd0"], [0.5, "#e8edf6"], [1, "#ee6921"]];            // slow (blue) -> car speed (white) -> fast (orange)
const wsLogo = new Image(); wsLogo.src = "assets/img/logo.png";

function wsMix(stops, f) {
  f = Math.max(0, Math.min(1, f));
  let i = 0; while (i < stops.length - 2 && f > stops[i + 1][0]) i++;
  const [fa, a] = stops[i], [fb, b] = stops[i + 1], u = (f - fa) / ((fb - fa) || 1), h = (s) => [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16));
  const A = h(a), B = h(b); return `rgb(${A.map((v, k) => Math.round(v + (B[k] - v) * u)).join(",")})`;
}
const wsSpeedCol = (r) => wsMix(WS_SPEED, (r - 0.55) / 1.1);                        // speed ratio 0.55 .. 1.65

/* ------------------------------------------------------------------ the facts the story quotes */
function wsFacts(F, wing = "rear") {
  const f = { v: 15, rear: null, front: null, b: 1.0, h: 0.3, S: 0.5, AR: 2, ARe: 3, keep: 0.6, plate: true };
  try { const c = R().laps.autocross.channels.v; f.v = c.reduce((a, b) => a + b, 0) / c.length; } catch (e) { /* keep */ }
  try { const a = SUB().aero; f.rear = interp(f.v, a.v, a.downforce_rear_N); f.front = interp(f.v, a.v, a.downforce_front_N); f.share = interp(f.v, a.v, a["front_share_%"]); } catch (e) { /* none */ }
  f.wing = wing; f.lowest = F && F.lowest_mm; f.free = F && F.free_air_N_per_m; f.at = F && F.downforce_N_per_m;
  try { const w = wdFinite(wing + "_wing", true); Object.assign(f, { b: w.span, h: w.h, S: w.area, AR: w.AR, ARe: w.ARe, keep: w.keep }); } catch (e) { f.plate = false; }
  const rho = F ? F.rho : 1.12, q = 0.5 * rho * f.v * f.v, L = (wing === "front" ? f.front : f.rear) || (F ? F.downforce_N_per_m * f.b * (f.v / F.speed) ** 2 * f.keep : 300);
  f.L = L; f.q = q;
  f.Di = (h) => L * L / (q * f.S * Math.PI * f.AR * (1 + 1.9 * h / f.b));         // induced drag with an outer plate h tall [N]
  f.di = f.Di(f.h); f.di0 = f.Di(0);
  f.kJ = (d) => d * 22000 / 1000;                                                // over a 22 km endurance
  // slots between the elements: each element's trailing edge (rearmost point) to the nearest point of the next
  f.slots = [];
  if (F) { const E = F.elements; for (let i = 0; i + 1 < E.length; i++) { const a = E[i], b = E[i + 1]; let k = 0; a.x.forEach((x, j) => { if (x > a.x[k]) k = j; });
    const te = [a.x[k], a.z[k]]; let best = 1e9, p = te; b.x.forEach((x, j) => { const d = Math.hypot(x - te[0], b.z[j] - te[1]); if (d < best) { best = d; p = [x, b.z[j]]; } });
    f.slots.push({ at: [(te[0] + p[0]) / 2, (te[1] + p[1]) / 2], gap: best }); } }
  return f;
}

/* ------------------------------------------------------------------ the chapters */
const fmtN = (x, d = 0) => (x == null || !isFinite(x) ? "–" : x.toFixed(d));
const WS_SCENES = [
  { id: "side", view: "SIDE VIEW", dur: 5200, cam: "fit", air: 0, title: () => "Why does our rear wing look like this?", sub: () => "Four elements, tall endplates. Here is what each one does." },
  { id: "push", view: "SECTION · SIDE VIEW", dur: 5200, cam: "fit", air: 1, title: () => "Our wing pushes down.", sub: () => "An aeroplane wing, upside down." },
  { id: "pressure", view: "SECTION · SIDE VIEW", dur: 6500, cam: "fit", air: 2, title: () => "Slow on top, fast below.", sub: () => "High pressure over low: that difference is downforce." },
  { id: "slots", view: "THE SLOTS", dur: 6500, cam: "zoom", air: 2, title: () => "Each slot feeds the next element.", sub: () => "Fast air from underneath keeps the flow stuck to the wing." },
  { id: "number", view: "WHAT IT IS WORTH", dur: 6000, cam: "fit", air: 2, dimAir: true, title: (f) => `${fmtN(f.rear)} N on the rear axle.`, sub: (f) => `Aero load at ${fmtN(f.v * 3.6)} km/h, our mean autocross speed, from the lap model.` },
  { id: "behind", view: "VIEW FROM BEHIND", dur: 6000, air: 0, title: () => "Air spills round the tip.", sub: () => "From high pressure to low, it spins into a vortex." },
  { id: "drag", view: "VIEW FROM BEHIND", dur: 6500, air: 0, title: () => "That spin is drag.", sub: (f) => `About ${fmtN(f.di, 1)} N at ${fmtN(f.v * 3.6)} km/h: ${fmtN(f.kJ(f.di))} kJ over a 22 km endurance.` },
  { id: "plates", view: "ENDPLATES", dur: 7500, air: 0, title: () => "Endplates fence the air in.", sub: (f) => `Taller plates, weaker vortex: ${fmtN(100 * (1 - f.di / f.di0))} % less induced drag than no plate.` },
  { id: "outro", view: "REAR WING", dur: 6000, cam: "fit", air: 2, title: () => "That's why it looks like this.", sub: () => "Four elements to turn the air, tall plates to keep it." },
  { id: "end", view: "UCONN FORMULA SAE", dur: 4000, air: 0, title: () => "", sub: () => "" },
];

const WS_FRONT = [
  { id: "side", view: "SIDE VIEW", dur: 5200, cam: "fit", air: 0, title: () => "Why does our front wing sit so low?", sub: (f) => `Three elements, the lowest ${fmtN(f.lowest)} mm off the road.` },
  { id: "ground", view: "GROUND EFFECT", dur: 6000, cam: "fit", air: 1, title: () => "The road is part of the wing.", sub: () => "Air squeezed between the wing and the road has to speed up." },
  { id: "pressure", view: "SECTION · SIDE VIEW", dur: 6500, cam: "fit", air: 2, title: () => "Slow on top, fast below.", sub: () => "High pressure over low pulls the wing towards the road." },
  { id: "slots", view: "THE SLOTS", dur: 6000, cam: "zoom", air: 2, title: () => "Each slot feeds the next element.", sub: () => "Fast air from underneath keeps the flow stuck to the flaps." },
  { id: "height", view: "CLOSER TO THE ROAD", dur: 7500, air: 0, title: (f) => `${fmtN(100 * (f.at / f.free - 1))} % more than in free air.`, sub: () => "Downforce per metre of span against the wing's height off the road." },
  { id: "number", view: "AERO BALANCE", dur: 6500, cam: "fit", air: 2, dimAir: true, title: (f) => `${fmtN(f.share)} % of the load on the front.`, sub: (f) => `${fmtN(f.front)} N front, ${fmtN(f.rear)} N rear at ${fmtN(f.v * 3.6)} km/h: the balance the driver feels in a corner.` },
  { id: "behind", view: "VIEW FROM BEHIND", dur: 6000, air: 0, title: () => "Air spills round the tips here too.", sub: (f) => `The outer endplates keep ${fmtN(100 * f.keep)} % of the section's downforce.` },
  { id: "plates", view: "ENDPLATES", dur: 7500, air: 0, title: () => "Endplates fence the air in.", sub: (f) => `Taller plates, weaker vortex: ${fmtN(100 * (1 - f.di / f.di0))} % less induced drag than no plate.` },
  { id: "outro", view: "FRONT WING", dur: 6000, cam: "fit", air: 2, title: () => "That's why it sits so low.", sub: () => "Three elements, close to the road, fenced in by endplates." },
  { id: "end", view: "UCONN FORMULA SAE", dur: 4000, air: 0, title: () => "", sub: () => "" },
];
const SC = () => (WSTORY.wing === "front" ? WS_FRONT : WS_SCENES);

/* ------------------------------------------------------------------ the card */
/* Not on the site for now: open the site with ?wingstory in the address (e.g. …/index.html?wingstory#ic/aero) to show
   the card and record the videos. The helpers above are also used by the wing studio (wingstudio.js). */
const WS_SHOW = /[?&]wingstory\b/.test(location.search);
if (WS_SHOW) V("aero", "wingstory", "The wings, explained", "Short animated stories of the CT-17 rear and front wings. The air is the 2-D panel-method flow around the real CAD sections; the numbers come from the lap model and the endplate estimate. Record one as a video for the team's socials.", (b, ctx) => {
  const cv = el("canvas", { class: "ws-canvas", "aria-label": "Animated story of a wing" });
  const stage = el("div", { class: "ws-stage" }, cv);
  const prev = el("button", { class: "btn small", "aria-label": "Previous chapter" }, "‹"), next = el("button", { class: "btn small", "aria-label": "Next chapter" }, "›");
  const play = el("button", { class: "btn small primary" }, "Pause"), fmtSel = el("div", { class: "rc-seg small ws-fmt" });
  const rec = el("button", { class: "btn small" }, "Record video"), recMsg = el("span", { class: "muted ws-recmsg" });
  const links = el("span", { class: "ws-links" }, el("a", { href: `#${S.car}/aero/wingdesign` }, "Wing designer"), " · ", el("a", { href: `#${S.car}/aero/endplates` }, "Endplates"), " · ", el("a", { href: `#${S.car}/aero/wingstudio` }, "Wing studio"));
  const wingSel = el("div", { class: "rc-seg small ws-fmt" });
  const setWing = () => wingSel.replaceChildren(...[["rear", "Rear wing"], ["front", "Front wing"]].map(([w, t]) => el("button", { class: WSTORY.wing === w ? "on" : "", onclick: () => { if (WSTORY.wing === w) return; WSTORY.wing = w; setWing(); F = null; cam.ok = false; go(0); } }, t)));
  b.append(stage, el("div", { class: "ws-ctl" }, wingSel, prev, play, next, fmtSel, rec, recMsg, links));
  const setFmt = () => fmtSel.replaceChildren(...[[false, "Site 16:9"], [true, "Instagram 9:16"]].map(([p, t]) => el("button", { class: WSTORY.portrait === p ? "on" : "", onclick: () => { WSTORY.portrait = p; setFmt(); size(); } }, t)));

  let ctx2 = cv.getContext("2d"), DW = 1280, DH = 720, raf = 0, last = 0, visible = true, recorder = null, hatch = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function size() {
    DW = WSTORY.portrait ? 720 : 1280; DH = WSTORY.portrait ? 1280 : 720;
    const k = WSTORY.portrait ? 1.5 : 1.25; cv.width = DW * k; cv.height = DH * k;                // 1080x1920 / 1600x900 pixels
    stage.classList.toggle("portrait", WSTORY.portrait);
  }
  size(); setFmt(); setWing();
  if (!WSTORY.flow) WSTORY.loading = WSTORY.loading || getJSON("assets/data/wingflow.json").then((d) => (WSTORY.flow = d)).catch(() => (WSTORY.flow = false));

  // ---------------------------------------------------------------- air particles in the panel-method field
  let F = null, facts = null, P = [], glow = null;
  function setup() {
    F = WSTORY.flow && WSTORY.flow[WSTORY.wing]; facts = wsFacts(F, WSTORY.wing);
    if (!F) return;
    const n = 900; P = [];
    for (let i = 0; i < n; i++) P.push(spawn(true));
    // where the pressure is highest above the stack and lowest beneath it
    const hi = [], lo = [];
    for (let j = 0; j < F.nz; j++) for (let i = 0; i < F.nx; i++) { const k = j * F.nx + i; if (F.inside[k]) continue; const c = F.cp[k], x = F.x0 + (F.x1 - F.x0) * i / (F.nx - 1), z = F.z0 + (F.z1 - F.z0) * j / (F.nz - 1);
      if (c > 0.25) hi.push([x, z, c]); if (c < -1.2) lo.push([x, z, -c]); }
    const cen = (a) => { const w = a.reduce((t, p) => t + p[2], 0) || 1; return [a.reduce((t, p) => t + p[0] * p[2], 0) / w, a.reduce((t, p) => t + p[1] * p[2], 0) / w]; };
    glow = { hi: hi.length ? cen(hi) : null, lo: lo.length ? cen(lo) : null };
  }
  function spawn(anywhere) { return { x: anywhere ? F.x0 + Math.random() * (F.x1 - F.x0) : F.x0 + Math.random() * 0.03, z: F.z0 + Math.random() * (F.z1 - F.z0), age: Math.random() * 3, s: 1 }; }
  function vel(x, z) {
    const fi = (x - F.x0) / (F.x1 - F.x0) * (F.nx - 1), fj = (z - F.z0) / (F.z1 - F.z0) * (F.nz - 1);
    if (fi < 0 || fj < 0 || fi >= F.nx - 1 || fj >= F.nz - 1) return [1, 0];
    const i = fi | 0, j = fj | 0, u = fi - i, v = fj - j, k = j * F.nx + i, ks = [k, k + 1, k + F.nx, k + F.nx + 1];
    if (ks.some((q) => F.inside[q])) return null;
    const w4 = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    return [ks.reduce((t, q, m) => t + F.u[q] * w4[m], 0), ks.reduce((t, q, m) => t + F.w[q] * w4[m], 0)];
  }
  function stepAir(dt) {
    const U = 0.42;                                                              // m of drawing per second at car speed
    for (let n = 0; n < P.length; n++) { const p = P[n], a = vel(p.x, p.z);
      if (!a) { P[n] = spawn(false); continue; }
      p.px = p.x; p.pz = p.z; p.x += a[0] * U * dt; p.z += a[1] * U * dt; p.s = Math.hypot(a[0], a[1]); p.vx = a[0]; p.vz = a[1]; p.age += dt;
      if (p.x > F.x1 || p.z < F.z0 || p.z > F.z1) P[n] = spawn(false); }
  }

  // ---------------------------------------------------------------- camera (side view, metres -> design px)
  const cam = { cx: 0, cz: 0, sc: 100, ok: false };
  function camTarget(sc) {
    const E = F.elements, xs = E.flatMap((e) => e.x), zs = E.flatMap((e) => e.z);
    const bx = [Math.min(...xs), Math.max(...xs)], bz = [WSTORY.wing === "front" ? 0 : Math.min(...zs), Math.max(...zs)];      // the front wing is framed with the road
    const top = WSTORY.portrait ? 360 : 210, bot = WSTORY.portrait ? 170 : 90, H = DH - top - bot, W = DW - 120;
    let s = Math.min(W / ((bx[1] - bx[0]) * 2.0), H / ((bz[1] - bz[0]) * (WSTORY.wing === "front" ? 1.5 : 1.9)));
    if (sc.cam === "zoom") s *= 1.9;
    return { cx: (bx[0] + bx[1]) / 2, cz: (bz[0] + bz[1]) / 2, sc: s, my: top + H / 2 };
  }
  const W2S = (x, z) => [DW / 2 + (x - cam.cx) * cam.sc, cam.my - (z - cam.cz) * cam.sc];

  // ---------------------------------------------------------------- drawing helpers
  const g = () => ctx2;
  function txt(s, x, y, { font = "500 14px 'JetBrains Mono', monospace", col = WS_C.white, align = "left", alpha = 1, base = "alphabetic" } = {}) { const c = g(); c.globalAlpha = alpha; c.font = font; c.fillStyle = col; c.textAlign = align; c.textBaseline = base; c.fillText(s, x, y); c.globalAlpha = 1; }
  function tag(s, x, y, col, alpha = 1) { const c = g(); c.font = "600 15px 'JetBrains Mono', monospace"; const w = c.measureText(s).width + 18; c.globalAlpha = alpha; c.strokeStyle = col; c.lineWidth = 1.5; c.fillStyle = "rgba(0,14,47,.85)"; c.fillRect(x, y - 15, w, 26); c.strokeRect(x, y - 15, w, 26); c.globalAlpha = 1; txt(s, x + 9, y + 3, { font: "600 15px 'JetBrains Mono', monospace", col, alpha }); return w; }
  function arrow(x, y, len, alpha) { const c = g(); c.globalAlpha = alpha; c.fillStyle = WS_C.white; c.fillRect(x - 5, y, 10, len - 18); c.beginPath(); c.moveTo(x - 16, y + len - 20); c.lineTo(x + 16, y + len - 20); c.lineTo(x, y + len); c.closePath(); c.fill(); c.globalAlpha = 1; }
  function ring(x, y, r, alpha, label) { const c = g(); c.globalAlpha = alpha; c.strokeStyle = WS_C.orange; c.lineWidth = 2; c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.stroke(); c.globalAlpha = 1; if (label) { c.globalAlpha = alpha; c.fillStyle = WS_C.navy; c.beginPath(); c.arc(x + r * 0.72, y - r * 0.72, 13, 0, 7); c.fill(); c.stroke(); c.globalAlpha = 1; txt(label, x + r * 0.72, y - r * 0.72 + 1, { font: "600 13px 'JetBrains Mono', monospace", align: "center", base: "middle", alpha }); } }
  function hatchPat() { if (hatch) return hatch; const o = document.createElement("canvas"); o.width = o.height = 10; const c = o.getContext("2d"); c.fillStyle = "#0d2152"; c.fillRect(0, 0, 10, 10); c.strokeStyle = "rgba(201,214,238,.18)"; c.lineWidth = 1; c.beginPath(); c.moveTo(0, 10); c.lineTo(10, 0); c.stroke(); return (hatch = g().createPattern(o, "repeat")); }
  function ease(x) { x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); }

  function ground() {
    const c = g(); c.fillStyle = WS_C.navy; c.fillRect(0, 0, DW, DH);
    c.strokeStyle = WS_C.grid; c.lineWidth = 1; const s = 40;
    for (let x = 0; x <= DW; x += s) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, DH); c.stroke(); }
    for (let y = 0; y <= DH; y += s) { c.beginPath(); c.moveTo(0, y); c.lineTo(DW, y); c.stroke(); }
  }
  function header(sc, i, tin) {
    const c = g(), y = 22, h = 34;
    c.strokeStyle = "rgba(255,255,255,.18)"; c.lineWidth = 1; c.strokeRect(20, y, DW - 40, h);
    const w1 = WSTORY.portrait ? 210 : 230; c.beginPath(); c.moveTo(20 + w1, y); c.lineTo(20 + w1, y + h); c.moveTo(DW - 20 - 150, y); c.lineTo(DW - 20 - 150, y + h); c.stroke();
    txt(`CT-17 ${WSTORY.wing.toUpperCase()} WING`, 34, y + 22, { font: "500 13px 'JetBrains Mono', monospace", col: WS_C.dim });
    txt(sc.view, (20 + w1 + DW - 170) / 2, y + 22, { font: "500 13px 'JetBrains Mono', monospace", col: WS_C.orange, align: "center" });
    if (wsLogo.complete && wsLogo.naturalWidth) { const lh = 24, lw = lh * wsLogo.naturalWidth / wsLogo.naturalHeight; c.drawImage(wsLogo, DW - 20 - 75 - Math.min(lw, 130) / 2, y + 5, Math.min(lw, 130), lh * Math.min(lw, 130) / lw); }
    // chapter bar
    const n = SC().length - 1, gap = 8, bw = (DW - 40 - gap * (n - 1)) / n;
    for (let k = 0; k < n; k++) { const x = 20 + k * (bw + gap); c.fillStyle = "rgba(255,255,255,.16)"; c.fillRect(x, y + h + 10, bw, 4);
      const f = k < i ? 1 : k === i ? Math.min(1, tin / sc.dur) : 0; c.fillStyle = k === i ? WS_C.orange : WS_C.white; c.fillRect(x, y + h + 10, bw * f, 4); }
  }
  function headline(sc, tin) {
    const t = sc.title(facts), s = sc.sub(facts), x = 34, y = WSTORY.portrait ? 136 : 128, n = Math.floor(ease(tin / 900) * t.length);
    const big = WSTORY.portrait ? 44 : 42, c = g(); c.font = `800 ${big}px Archivo, sans-serif`;
    // wrap to the width
    const lines = [], words = t.slice(0, n).split(" "), maxW = DW - 70; let cur = "";
    for (const w of words) { const tr = cur ? cur + " " + w : w; if (c.measureText(tr).width > maxW && cur) { lines.push(cur); cur = w; } else cur = tr; } if (cur) lines.push(cur);
    lines.forEach((l, k) => txt(l, x, y + k * (big + 6), { font: `800 ${big}px Archivo, sans-serif` }));
    const a = ease((tin - 700) / 600), sy = y + Math.max(1, lines.length) * (big + 6) + 2;
    c.font = "400 21px Inter, sans-serif"; const sl = []; cur = ""; for (const w of s.split(" ")) { const tr = cur ? cur + " " + w : w; if (c.measureText(tr).width > maxW && cur) { sl.push(cur); cur = w; } else cur = tr; } if (cur) sl.push(cur);
    sl.forEach((l, k) => txt(l, x, sy + k * 28, { font: "400 21px Inter, sans-serif", col: "#c9d6ee", alpha: a }));
  }
  function legend(alpha) {
    const c = g(), x = 34, y = DH - 70; c.globalAlpha = alpha;
    txt("AIR SPEED", x, y, { font: "600 12px 'JetBrains Mono', monospace", alpha });
    const gr = c.createLinearGradient(x, 0, x + 170, 0); WS_SPEED.forEach(([f, col]) => gr.addColorStop(f, col)); c.globalAlpha = alpha; c.fillStyle = gr; c.fillRect(x, y + 8, 170, 6);
    txt("SLOW", x, y + 30, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, alpha }); txt("FAST", x + 170, y + 30, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, align: "right", alpha });
    txt("2-D PANEL METHOD ON THE CT-17 CAD SECTIONS · INVISCID", x, y + 52, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, alpha });
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- side view scenes
  function wing(drawIn) {
    const c = g();
    F.elements.forEach((e, k) => { const f = ease(drawIn * 1.6 - k * 0.2); if (f <= 0) return;
      c.beginPath(); e.x.forEach((x, j) => { const [a, b] = W2S(x, e.z[j]); j ? c.lineTo(a, b) : c.moveTo(a, b); }); c.closePath();
      c.globalAlpha = f; c.fillStyle = hatchPat(); c.fill(); c.globalAlpha = 1;
      c.save(); c.setLineDash([2000 * f, 4000]); c.strokeStyle = WS_C.white; c.lineWidth = 1.6; c.stroke(); c.restore(); });
  }
  function air(mode, alpha) {
    const c = g(); c.lineCap = "round";
    for (const p of P) { if (p.px == null) continue; const [a, b] = W2S(p.x, p.z), L = 4 + 14 * p.s, n = Math.hypot(p.vx, p.vz) || 1;
      const edge = Math.min(p.x - F.x0, F.x1 - p.x, p.z - F.z0, F.z1 - p.z) / (0.12 * (F.x1 - F.x0));      // fade out at the edge of the solved field
      c.globalAlpha = alpha * Math.min(1, p.age * 2, Math.max(0, edge));
      c.strokeStyle = mode === 1 ? "rgba(201,214,238,.55)" : wsSpeedCol(p.s); c.lineWidth = mode === 1 ? 1.6 : 2.2;
      c.beginPath(); c.moveTo(a - p.vx / n * L, b + p.vz / n * L); c.lineTo(a, b); c.stroke(); }
    c.globalAlpha = 1;
  }
  function glows(alpha) {
    const c = g(); for (const [k, col, lab] of [["hi", "238,105,33", "+ HIGH PRESSURE"], ["lo", "59,130,246", "− LOW PRESSURE"]]) { const p = glow[k]; if (!p) continue;
      const [a, b] = W2S(p[0], p[1] + (k === "hi" ? 0.06 : -0.05)), r = cam.sc * 0.32, gr = c.createRadialGradient(a, b, 0, a, b, r);
      gr.addColorStop(0, `rgba(${col},${0.42 * alpha})`); gr.addColorStop(1, `rgba(${col},0)`); c.fillStyle = gr; c.fillRect(a - r, b - r, 2 * r, 2 * r);
      tag(lab, a - (k === "hi" ? 260 : -60), Math.min(DH - 110, Math.max(WSTORY.portrait ? 330 : 236, b + (k === "hi" ? -60 : 70))), k === "hi" ? WS_C.orange : "#7fadea", alpha); }   // clear of the headline and the legend
  }

  // ---------------------------------------------------------------- view from behind
  function behind(tin, mode) {
    const c = g(), top = WSTORY.portrait ? 420 : 250, cx = DW / 2, span = WSTORY.portrait ? 560 : 640, half = span / 2, sc = span / facts.b;
    const ph = Math.max(60, facts.h * sc * 0.8), wy = top + (WSTORY.portrait ? 260 : 150), ch = 46;
    // high pressure glow above, low below
    const a = ease(tin / 900);
    for (const [y, col] of [[wy - 90, "238,105,33"], [wy + ch + 90, "59,130,246"]]) { const gr = c.createRadialGradient(cx, y, 0, cx, y, half); gr.addColorStop(0, `rgba(${col},${0.3 * a})`); gr.addColorStop(1, `rgba(${col},0)`); c.fillStyle = gr; c.fillRect(cx - half, y - half, span, 2 * half); }
    tag("+ HIGH PRESSURE", WSTORY.wing === "front" ? cx - half + 10 : cx - 95, wy - 110, WS_C.orange, a); tag("− LOW PRESSURE", cx - 90, wy + ch + 110, "#7fadea", a);
    // the wing, end on: four elements, two endplates
    c.fillStyle = hatchPat(); c.fillRect(cx - half, wy, span, ch); c.strokeStyle = WS_C.white; c.lineWidth = 1.5; c.strokeRect(cx - half, wy, span, ch);
    for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(cx - half, wy + k * ch / 4); c.lineTo(cx + half, wy + k * ch / 4); c.strokeStyle = "rgba(255,255,255,.25)"; c.stroke(); }
    if (WSTORY.wing === "front") { const nw = span * 0.16; c.fillStyle = WS_C.navy; c.fillRect(cx - nw / 2, wy - ch * 2.2, nw, ch * 3.4); c.fillStyle = hatchPat(); c.beginPath(); c.roundRect(cx - nw / 2, wy - ch * 2.2, nw, ch * 3.4, 18); c.fill(); c.strokeStyle = WS_C.white; c.stroke();
      txt("NOSE", cx, wy - ch * 2.2 - 12, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, align: "center", alpha: a });
      c.strokeStyle = "rgba(255,255,255,.35)"; c.setLineDash([6, 8]); c.beginPath(); c.moveTo(cx - half - 60, wy + ch + 70); c.lineTo(cx + half + 60, wy + ch + 70); c.stroke(); c.setLineDash([]);
      txt("ROAD", cx - half - 60, wy + ch + 90, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a }); }
    const plateH = mode === "noplate" ? 0 : ph;
    for (const s of [-1, 1]) { if (!plateH) break; const x = cx + s * half; c.fillStyle = "#0d2152"; c.fillRect(x - 5, wy + ch / 2 - plateH / 2, 10, plateH); c.strokeStyle = WS_C.white; c.strokeRect(x - 5, wy + ch / 2 - plateH / 2, 10, plateH); }
    txt("OUTSIDE", cx + half + 26, wy + ch + 70, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
    // tip vortices, spun from the top surface round the plate's top edge and under the wing
    const R0 = (mode === "noplate" ? 1.25 : 1) * 70 * Math.sqrt((mode === "noplate" ? facts.di0 : facts.di) / facts.di), vy = wy + ch / 2 - plateH / 2 + 10;
    for (const s of [-1, 1]) vortex(cx + s * (half + R0 * 0.55), vy, R0, tin, s, a);
    return { wy, ch, cx, half };
  }
  function vortex(x, y, R, tin, dir, alpha) {
    const c = g(), n = 140, t = tin / 1000;
    for (let k = 0; k < n; k++) { const r = R * (0.12 + 0.88 * ((k * 0.6180339) % 1)), w = 2.4 / (0.25 + r / R), a0 = k * 2.39996, ang = a0 + dir * w * t, f = 1 / (0.35 + r / R);
      c.globalAlpha = alpha * 0.9; c.strokeStyle = wsSpeedCol(0.6 + 1.05 * (1 - r / R)); c.lineWidth = 2.2; c.beginPath(); c.arc(x, y, r, ang, ang + dir * 0.35, dir < 0); c.stroke(); }
    c.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- one frame
  function frame(now) {
    if (!cv.isConnected) { cancelAnimationFrame(raf); return; }
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
    if (WSTORY.flow === null) { ground(); txt("Loading the flow around the wing…", DW / 2, DH / 2, { align: "center", col: WS_C.dim }); return; }
    if (!F && WSTORY.flow) setup();
    if (!F) { ground(); txt("The wing flow is not in this build (run .github/build.py).", DW / 2, DH / 2, { align: "center", col: WS_C.dim }); return; }
    if (!visible && !recorder) return;
    if (WSTORY.playing) WSTORY.t += dt * 1000;
    let sc = SC()[WSTORY.scene];
    if (WSTORY.t > sc.dur) { if (WSTORY.scene < SC().length - 1) { WSTORY.scene++; WSTORY.t = 0; sc = SC()[WSTORY.scene]; } else { WSTORY.t = sc.dur; if (recorder) stopRec(); else if (WSTORY.playing) { WSTORY.scene = 0; WSTORY.t = 0; sc = SC()[0]; } } }
    const tin = WSTORY.t, k = cv.width / DW;
    ctx2.setTransform(k, 0, 0, k, 0, 0);
    ground();
    if (sc.cam) { const tg = camTarget(sc); if (!cam.ok) Object.assign(cam, tg, { ok: true }); const e = reduced ? 1 : Math.min(1, dt * 2.2); cam.cx += (tg.cx - cam.cx) * e; cam.cz += (tg.cz - cam.cz) * e; cam.sc += (tg.sc - cam.sc) * e; cam.my = tg.my; }
    if (sc.air || sc.id === "side") stepAir(dt);
    if (sc.id === "end") return endCard(tin);
    if (["side", "push", "ground", "pressure", "slots", "number", "outro"].includes(sc.id)) {
      if (WSTORY.wing === "front") road(tin, sc.id === "ground");
      if (sc.id === "pressure" || sc.id === "outro" || sc.id === "slots") glows(ease(tin / 1200) * (sc.id === "slots" ? 0.5 : 1));
      if (sc.air) air(sc.air, sc.dimAir ? 0.35 : ease(tin / 800));
      wing(sc.id === "side" ? tin / 2600 : 1);
      if (sc.id === "side") { const a = ease((tin - 1800) / 700); F.elements.forEach((e) => { const i = e.x.reduce((m, x, j) => (e.z[j] > e.z[m] ? j : m), 0), [x, y] = W2S(e.x[i], e.z[i]); txt(e.name, x, y - 12, { font: "600 15px 'JetBrains Mono', monospace", col: WS_C.orange, align: "center", alpha: a }); }); }
      if (sc.id === "push" || sc.id === "pressure" || sc.id === "ground") { const tg = camTarget(sc), [x] = W2S(tg.cx + 0.25, 0); const ay = WSTORY.wing === "front" ? tg.my - 150 : tg.my + 40; arrow(Math.min(DW - 80, x + 140), ay, 120, ease((tin - 800) / 600)); txt("DOWNFORCE", Math.min(DW - 80, x + 140) + 22, ay + 110, { font: "600 14px 'JetBrains Mono', monospace", alpha: ease((tin - 1100) / 600) }); }
      if (sc.id === "slots") facts.slots.forEach((s, i) => { const [x, y] = W2S(s.at[0], s.at[1]), a = ease((tin - 600 - i * 500) / 500); ring(x, y, 30, a, String(i + 1)); txt(`${fmtN(s.gap * 1e3)} mm`, x + 40, y + 40, { font: "500 13px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a }); });
      if (sc.id === "number") numberPanel(tin);
      legend(sc.air === 2 ? 1 : 0.0);
    }
    if (sc.id === "behind" || sc.id === "drag") { const g0 = behind(tin, "plate"); legend(1);
      if (sc.id === "drag") { const a = ease((tin - 600) / 600); tag("INDUCED DRAG", g0.cx - g0.half - 70, g0.wy + g0.ch + 40, "#ff8a8a", a); energy(g0.cx - g0.half, g0.wy + g0.ch + 170, facts.di, facts.di0, tin); } }
    if (sc.id === "plates") platesScene(tin);
    if (sc.id === "height") heightChart(tin);
    header(sc, WSTORY.scene, tin); headline(sc, tin);
  }

  function road(tin, strong) {
    const c = g(), [, y] = W2S(0, 0), off = (tin / 1000 * 0.42 * cam.sc) % 40;
    c.fillStyle = "rgba(7,23,61,.9)"; c.fillRect(0, y, DW, DH - y);
    c.strokeStyle = strong ? WS_C.orange : "rgba(255,255,255,.5)"; c.lineWidth = 2; c.beginPath(); c.moveTo(0, y); c.lineTo(DW, y); c.stroke();
    c.strokeStyle = "rgba(255,255,255,.18)"; c.lineWidth = 1; for (let x = -off; x < DW; x += 40) { c.beginPath(); c.moveTo(x, y + 4); c.lineTo(x - 14, y + 18); c.stroke(); }   // the road moves with the air
    txt("ROAD", DW - 40, y + 34, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, align: "right" });
    if (strong && facts.lowest) { const e = F.elements.reduce((m, el) => (Math.min(...el.z) < Math.min(...m.z) ? el : m)), i = e.z.indexOf(Math.min(...e.z)), [x, yy] = W2S(e.x[i], e.z[i]), a = ease((tin - 900) / 600);
      c.globalAlpha = a; c.strokeStyle = WS_C.orange; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, yy + 4); c.lineTo(x, y - 4); c.stroke(); c.globalAlpha = 1;
      txt(`${fmtN(facts.lowest)} mm`, x + 10, (yy + y) / 2 + 5, { font: "600 14px 'JetBrains Mono', monospace", col: WS_C.orange, alpha: a }); }
  }
  function heightChart(tin) {
    const c = g(), port = WSTORY.portrait, sw = F.height_sweep || [], a = ease(tin / 700), b = ease((tin - 500) / 1800);
    if (!sw.length) return;
    const gx = port ? 70 : 140, gy = port ? 380 : 260, gw = DW - (port ? 120 : 280), gh = port ? 560 : 330;
    const hx = Math.max(...sw.map((p) => p.lowest_mm)), ny = Math.max(...sw.map((p) => p.N_per_m)) * 1.08;
    const X = (h) => gx + gw * h / hx, Y = (n) => gy + gh - gh * n / ny;
    c.strokeStyle = "rgba(255,255,255,.35)"; c.lineWidth = 1; c.strokeRect(gx, gy, gw, gh);
    txt("DOWNFORCE PER METRE OF SPAN [N/m] AT 15 m/s", gx, gy - 12, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
    txt("LOWEST POINT OFF THE ROAD [mm] →", gx + gw, gy + gh + 46, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, align: "right", alpha: a });
    for (const h of [0, Math.round(hx / 2 / 50) * 50, Math.round(hx / 50) * 50]) txt(fmtN(h), X(h), gy + gh + 22, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, align: h ? "center" : "left", alpha: a });
    for (const n of [0, Math.round(ny / 2 / 100) * 100]) txt(fmtN(n), gx - 8, Y(n) + 4, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, align: "right", alpha: a });
    if (facts.free) { c.setLineDash([6, 6]); c.strokeStyle = "rgba(127,173,234,.8)"; c.beginPath(); c.moveTo(gx, Y(facts.free)); c.lineTo(gx + gw, Y(facts.free)); c.stroke(); c.setLineDash([]);
      txt(`FREE AIR · ${fmtN(facts.free)} N/m`, gx + gw - 8, Y(facts.free) - 8, { font: "600 12px 'JetBrains Mono', monospace", col: "#7fadea", align: "right", alpha: a }); }
    const pts = sw.map((p) => [X(p.lowest_mm), Y(p.N_per_m)]), n = Math.max(2, Math.ceil(pts.length * b));
    c.strokeStyle = WS_C.orange; c.lineWidth = 3; c.beginPath(); pts.slice(0, n).forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke();
    if (b > 0.9 && facts.lowest) { const p = [X(facts.lowest), Y(facts.at)]; c.fillStyle = WS_C.white; c.beginPath(); c.arc(p[0], p[1], 7, 0, 7); c.fill();
      txt(`CT-17 · ${fmtN(facts.lowest)} mm · ${fmtN(facts.at)} N/m`, p[0] + 14, p[1] - 14, { font: "600 13px 'JetBrains Mono', monospace", alpha: ease((tin - 2300) / 500) }); }
    txt("2-D PANEL METHOD, INVISCID: A REAL WING LOSES DOWNFORCE AGAIN VERY CLOSE TO THE ROAD, WHEN THE FLOW UNDER IT SEPARATES", 34, DH - 30, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
  }
  function numberPanel(tin) {
    const c = g(), x = 34, y = DH - (WSTORY.portrait ? 360 : 250), w = WSTORY.portrait ? DW - 68 : 520, a = ease(tin / 700), f = ease((tin - 300) / 1500);
    c.globalAlpha = a; c.fillStyle = "rgba(0,14,47,.88)"; c.fillRect(x, y, w, 150); c.strokeStyle = "rgba(255,255,255,.18)"; c.strokeRect(x, y, w, 150); c.globalAlpha = 1;
    const mx = Math.max(facts.rear || 0, facts.front || 0) || 1;
    (WSTORY.wing === "front" ? [["FRONT AXLE", facts.front, WS_C.orange], ["REAR AXLE", facts.rear, WS_C.white]] : [["REAR AXLE", facts.rear, WS_C.orange], ["FRONT AXLE", facts.front, WS_C.white]]).forEach(([lab, v, col], k) => { const yy = y + 40 + k * 56;
      txt(lab, x + 16, yy, { font: "500 12px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
      c.fillStyle = col; c.globalAlpha = a; c.fillRect(x + 16, yy + 10, (w - 150) * f * (v || 0) / mx, 14); c.globalAlpha = 1;
      txt(`${fmtN((v || 0) * f)} N`, x + w - 16, yy + 24, { font: "600 18px 'JetBrains Mono', monospace", align: "right", alpha: a }); });
  }
  function energy(x, y, d, d0, tin) {
    const c = g(), a = ease((tin - 1200) / 700), w = 300;
    txt("ENERGY IN THE SPIN, ONE ENDURANCE", x, y, { font: "600 12px 'JetBrains Mono', monospace", alpha: a });
    c.globalAlpha = a; c.fillStyle = "rgba(255,255,255,.12)"; c.fillRect(x, y + 12, w, 16); c.fillStyle = "#ff8a8a"; c.fillRect(x, y + 12, w * ease((tin - 1500) / 1500) * d / d0, 16); c.globalAlpha = 1;
    txt(`${fmtN(facts.kJ(d))} kJ`, x + w + 14, y + 26, { font: "600 16px 'JetBrains Mono', monospace", alpha: a });
  }
  function platesScene(tin) {
    const c = g(), port = WSTORY.portrait, top = port ? 330 : 240, a = ease(tin / 700);
    // two vortices: no plate vs the CT-17's plate
    const cols = port ? [DW * 0.28, DW * 0.72] : [DW * 0.2, DW * 0.46], vy = top + 120;
    [["NO ENDPLATE", facts.di0, "#ff8a8a"], ["CT-17 ENDPLATE", facts.di, WS_C.orange]].forEach(([lab, d, col], k) => {
      txt(lab, cols[k], top, { font: "600 13px 'JetBrains Mono', monospace", col, align: "center", alpha: a });
      c.strokeStyle = "rgba(255,255,255,.12)"; c.beginPath(); c.arc(cols[k], vy, 95, 0, 7); c.stroke();
      vortex(cols[k], vy, 85 * Math.sqrt(d / facts.di0), tin * (0.6 + 0.4 * d / facts.di0), 1, a);
      txt(`${fmtN(d, 1)} N`, cols[k], vy + 130, { font: "600 18px 'JetBrains Mono', monospace", align: "center", alpha: a });
    });
    // induced drag against the outer plate's height
    const gx = port ? 60 : DW * 0.62, gy = port ? top + 330 : top - 10, gw = port ? DW - 120 : DW * 0.33, gh = port ? 260 : 300, hmax = Math.max(0.5, facts.h * 2.2), b = ease((tin - 900) / 1600);
    c.strokeStyle = "rgba(255,255,255,.35)"; c.lineWidth = 1; c.strokeRect(gx, gy, gw, gh);
    txt("INDUCED DRAG [N]", gx, gy - 10, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
    txt("OUTER ENDPLATE HEIGHT [mm] →", gx + gw, gy + gh + 44, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, align: "right", alpha: a });
    const X = (h) => gx + gw * h / hmax, Y = (d) => gy + gh - gh * d / (facts.di0 * 1.08);
    c.strokeStyle = WS_C.orange; c.lineWidth = 2.5; c.beginPath(); for (let i = 0; i <= 60 * b; i++) { const h = hmax * i / 60, p = [X(h), Y(facts.Di(h))]; i ? c.lineTo(...p) : c.moveTo(...p); } c.stroke();
    for (const h of [0, hmax / 2, hmax]) txt(fmtN(h * 1e3), X(h), gy + gh + 22, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, align: h ? "center" : "left", alpha: a });
    if (b > 0.5) { const p = [X(facts.h), Y(facts.di)]; c.setLineDash([4, 5]); c.strokeStyle = "rgba(255,255,255,.5)"; c.beginPath(); c.moveTo(p[0], gy); c.lineTo(p[0], gy + gh); c.stroke(); c.setLineDash([]);
      c.fillStyle = WS_C.white; c.beginPath(); c.arc(p[0], p[1], 6, 0, 7); c.fill(); txt(`CT-17 · ${fmtN(facts.h * 1e3)} mm`, p[0] + 10, p[1] - 12, { font: "600 12px 'JetBrains Mono', monospace", alpha: ease((tin - 2400) / 500) }); }
    txt("ESTIMATE: EFFECTIVE ASPECT RATIO AR(1 + 1.9 h/b), LIFTING-LINE THEORY", 34, DH - 30, { font: "500 11px 'JetBrains Mono', monospace", col: WS_C.dim, alpha: a });
  }
  function endCard(tin) {
    const c = g(), a = ease(tin / 800);
    if (wsLogo.complete && wsLogo.naturalWidth) { const w = Math.min(DW * 0.6, 520), h = w * wsLogo.naturalHeight / wsLogo.naturalWidth; c.globalAlpha = a; c.drawImage(wsLogo, DW / 2 - w / 2, DH / 2 - h - 20, w, h); c.globalAlpha = 1; }
    txt("PREDICTIVE LAP SIMULATION", DW / 2, DH / 2 + 40, { font: "600 18px 'JetBrains Mono', monospace", col: WS_C.orange, align: "center", alpha: a });
    txt("uconnformulasae.com", DW / 2, DH / 2 + 76, { font: "500 20px Inter, sans-serif", col: "#c9d6ee", align: "center", alpha: ease((tin - 500) / 700) });
    header(SC()[SC().length - 1], SC().length - 2, 1e9);
  }

  // ---------------------------------------------------------------- controls
  const go = (i) => { WSTORY.scene = (i + SC().length) % SC().length; WSTORY.t = 0; };
  prev.onclick = () => go(WSTORY.scene - 1); next.onclick = () => go(WSTORY.scene + 1);
  play.onclick = () => { WSTORY.playing = !WSTORY.playing; play.textContent = WSTORY.playing ? "Pause" : "Play"; };
  cv.onclick = (e) => { const r = cv.getBoundingClientRect(); if ((e.clientY - r.top) / r.height < 0.12) { const n = SC().length - 1; go(Math.min(n - 1, Math.floor((e.clientX - r.left) / r.width * n))); } else play.onclick(); };
  function stopRec() { if (recorder && recorder.state !== "inactive") recorder.stop(); }
  rec.onclick = () => {
    if (recorder) return stopRec();
    if (!cv.captureStream || typeof MediaRecorder === "undefined") { recMsg.textContent = "This browser cannot record a canvas."; return; }
    const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const chunks = []; recorder = new MediaRecorder(cv.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => { const blob = new Blob(chunks, { type }), ext = type.startsWith("video/mp4") ? "mp4" : "webm", url = URL.createObjectURL(blob);
      recMsg.replaceChildren(el("a", { href: url, download: `ct17-${WSTORY.wing}-wing-${WSTORY.portrait ? "9x16" : "16x9"}.${ext}` }, `Download the video (${(blob.size / 1e6).toFixed(1)} MB, ${ext})`));
      recorder = null; rec.textContent = "Record video"; };
    go(0); WSTORY.playing = true; play.textContent = "Pause"; recorder.start(500); rec.textContent = "Stop recording"; recMsg.textContent = `Recording the whole story (${Math.round(SC().reduce((t, s) => t + s.dur, 0) / 1000)} s)…`;
  };
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
  if (reduced) { WSTORY.playing = false; play.textContent = "Play"; }
  if (WSTORY.t == null) WSTORY.t = 0;
  (WSTORY.loading || Promise.resolve()).then(() => { raf = requestAnimationFrame(frame); });
}, { wide: true, first: true });
if (WS_SHOW) { const i = VISUALS.findIndex((v) => v.id === "wingstory"), m = VISUALS.splice(i, 1)[0], j = VISUALS.findIndex((v) => v.page === "aero"); VISUALS.splice(j < 0 ? VISUALS.length : j, 0, m); }   // the story opens the Aero page
