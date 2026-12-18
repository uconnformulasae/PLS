/* Drawings (drawings.html): machining drawings of the parts designed in the lap sim (Topology optimization, the Build
   workspace) or imported from CAD, as their own area next to the Workspace and Data.

   Left    the drawings kept in this browser, the lap sim's parts (Build workspace imports; Topology's Drawing
           button sends its part here) and the drawing tree (every element, hide / show).
   Middle  the sheet. Click an element to select it, drag to move it (views, dimensions, hole callouts, notes, tables;
           a hole dragged moves the hole), arrow keys nudge, Delete hides (or removes what you added), Ctrl/⌘ Z / Y.
           Add: notes, leaders, linear and angle dimensions (ends snap to holes), GD&T frames, datums, balloons,
           surface finish, center lines, holes.
   Right   the selection's properties: values (a hole-position dimension drives the hole), tolerances (symmetric,
           deviation, limits, basic, reference), text, prefix / suffix, decimals, offsets, sizes, angles; with
           nothing selected, the drawing: title block, units, scale, paper, orientation (face, turn, datum),
           default tolerances, holes.
   Export  PDF (vector, every sheet, A4 / A3 / A2 / Letter / Tabloid / ANSI C), print, DXF per sheet (layered, for
           SolidWorks / AutoCAD / DraftSight), DXF profile (CAM, water-jet), SVG, PNG (300 dpi), STL of the part and
           the drawing itself (.json: part + edits, to re-open or share).
   The drawing is made by assets/ws/topo/drawing.js; drawings are stored by ./library.js. */
import * as DR from "../ws/topo/drawing.js";
import { findHoles } from "../ws/topo/holes.js";
import { stl } from "../ws/topo/mesh.js";
import { el, $ } from "../ws/ui/dom.js";
import * as LIB from "./library.js";

const UNIT_MM = { mm: 1, in: 25.4, m: 1000 };
const KEEP = ["by", "checked", "units", "tolUp", "tolLo", "gdt", "paper", "company", "dec", "countStyle"];   // remembered for the next drawing
const pref = { get(k, d) { try { const v = localStorage.getItem("dw." + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, put(k, v) { try { localStorage.setItem("dw." + k, JSON.stringify(v)); } catch { /* private */ } } };
const st = { doc: null, M: null, Mkey: "", cur: null, sheet: 0, sel: null, zoom: 1, undo: [], redo: [], logo: null, placing: null, pend: null, meshes: new Map(), saveT: 0 };
const status = (t, s = "") => { $("#ws-status").textContent = t; $("#ws-dot").className = "dot " + s; };
const clone = (o) => JSON.parse(JSON.stringify(o));
const download = (name, data, type) => { const a = el("a", { href: URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };

// ------------------------------------------------------------------ the open drawing
const E = () => st.doc.edits;
function info() {
  const d = st.doc, saved = pref.get("meta", {}), i = Object.assign({}, DR.DRAWING_DEFAULTS, saved);
  for (const [k, v] of Object.entries(d.meta || {})) if (v != null && v !== "") i[k] = v;
  Object.assign(i, E().info || {});
  i.source = d.source === "import" ? "imported CAD" : d.source || "Drawings";
  i.date = new Date(d.updated || Date.now()).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" });
  return i;
}
const U = () => (info().units === "mm" ? 1 : 25.4);
const dec = () => { const i = info(); return i.dec !== "auto" && i.dec !== "" ? +i.dec : i.units === "mm" ? 2 : 3; };
const toU = (mm) => +(mm / U()).toFixed(Math.max(4, dec() + 1));
const unitTxt = () => info().units;

/* Change the edits (undoable), save, redraw. */
function edit(fn, opts = {}) {
  st.undo.push(clone(E())); if (st.undo.length > 200) st.undo.shift(); st.redo = [];
  fn(E());
  if (opts.keep) { const i = E().info || {}; const m = pref.get("meta", {}); for (const k of KEEP) if (k in i) m[k] = i[k]; pref.put("meta", m); }
  save(); render();
}
function undo() { if (!st.undo.length) return; st.redo.push(clone(E())); st.doc.edits = st.undo.pop(); save(); render(); status("Undone", "ok"); }
function redo() { if (!st.redo.length) return; st.undo.push(clone(E())); st.doc.edits = st.redo.pop(); save(); render(); status("Redone", "ok"); }
function save() { clearTimeout(st.saveT); const d = st.doc; d.updated = new Date().toISOString(); st.saveT = setTimeout(() => LIB.saveDoc(d).then(drawLib).catch((e) => status("Could not save: " + e.message, "err")), 350); }
const item = (id) => (E().items = E().items || {})[id] || (E().items[id] = {});
const holeEd = (id) => (E().holes = E().holes || {})[id] || (E().holes[id] = {});
const annoOf = (id) => (E().annos || []).find((a) => a.id === id);

async function openDoc(id) {
  const d = await LIB.getDoc(id);
  if (!d) { status("That drawing is not in this browser any more.", "err"); return; }
  d.edits = Object.assign({ info: {}, orient: {}, holes: {}, items: {}, annos: [] }, d.edits || {});
  st.doc = d; st.Mkey = ""; st.sel = null; st.sheet = 0; st.undo = []; st.redo = []; st.placing = null;
  history.replaceState(null, "", "#doc=" + id);
  $("#dw-export button").disabled = false;
  pref.put("opening", id);   // cleared once it has drawn: still set at the next load means this drawing hung or crashed the page
  try { render(); } finally { pref.put("opening", null); }
  if (st.bad === id) st.bad = null;
  drawLib();
  if (d.kind === "car") { const D = d.car.dims; status(`${d.name}: full-car drawing, ${d.car.parts} parts (${d.car.instances} placed). ${D.wheelbase ? `Wheelbase ${toU(D.wheelbase).toFixed(1)} ${unitTxt()}, ` : ""}length ${toU(D.length).toFixed(1)} ${unitTxt()}. Sheet 1 has the three views; 2-4 one each.`, "ok"); return; }
  if (!st.M) return;
  status(`${d.name}: ${st.M.holes.length} hole(s) facing the front view${st.M.side.length ? `, ${st.M.side.length} on other faces (turn the part to dimension them)` : ""}. ${COARSE ? "Tap an element to edit it; tap it again and drag to move it." : "Click an element to edit it, drag to move it."}`, "ok");
}

// ------------------------------------------------------------------ drawing the sheet
function render() {
  const d = st.doc, paper = $("#dw-paper");
  if (!d) { paper.style.display = "none"; drawEmpty(); drawTools(); drawTree(); drawProps(); return; }
  paper.style.display = ""; $(".dw-empty")?.remove();
  const key = d.id + "|" + (d.srcRev || 0) + "|" + JSON.stringify(E().orient || {});
  try {
    if (d.kind === "car") { st.M = null; st.Mkey = ""; st.cur = DR.carSheets(d.car, info(), { edits: E(), logo: st.logo }); }
    else {
      if (key !== st.Mkey) { st.M = DR.prepare(d.src, E().orient || {}); st.Mkey = key; }
      st.cur = DR.sheets(st.M, info(), { edits: E(), logo: st.logo });
    }
  } catch (e) { console.error(e); status("Drawing failed: " + (e.message || e), "err"); return; }
  st.sheet = Math.min(st.sheet, st.cur.svgs.length - 1);
  paper.innerHTML = st.cur.svgs[st.sheet];
  const svg = paper.firstChild; svg.setAttribute("width", "100%"); svg.setAttribute("height", "100%");
  paper.classList.toggle("placing", !!st.placing);
  if (st.sel && !st.cur.reg.some((r) => r.id === st.sel)) st.sel = null;
  mark(); sizePaper(); drawTools(); drawTree(); drawProps();
}
function mark() { const svg = $("#dw-paper svg"); if (!svg) return; svg.querySelectorAll("g.sel").forEach((g) => g.classList.remove("sel")); if (st.sel) svg.querySelectorAll(`g[data-id="${CSS.escape(st.sel)}"]`).forEach((g) => g.classList.add("sel")); }
function sizePaper() {
  const c = $("#dw-canvas"), p = $("#dw-paper"); if (!c || !p) return;
  const fit = Math.max(200, Math.min(c.clientWidth - 40, (c.clientHeight - 40) * 297 / 210));
  p.style.width = Math.round(fit * st.zoom) + "px";
}
function drawEmpty() {
  if ($(".dw-empty")) return;
  $("#dw-canvas").append(el("div", { class: "dw-empty" },
    el("h2", {}, "Machining drawings"),
    el("p", {}, `Open a part designed in the lap sim (${matchMedia("(max-width: 820px)").matches ? "below" : "left"}: the Build workspace's parts; Topology's Drawing button sends its optimized part here), or import a CAD file: STEP, IGES, SolidWorks .SLDPRT / .SLDASM, STL, OBJ, glTF.${COARSE ? "" : " Drop a file anywhere on the page."}`),
    el("p", {}, "Every view, dimension, tolerance, hole, note and the title block can be changed on the sheet; export PDF, DXF, SVG, PNG or the drawing file."),
    el("p", {}, "A full-car model (a SolidWorks .SLDASM of the whole car, or a STEP / STL of it) becomes the car's three-view drawing: top, side and front, with its length, width, height, wheelbase and tracks."),
    el("button", { class: "btn primary", onclick: () => $("#dw-file").click() }, "Import a part…"),
    el("a", { class: "btn", href: "workspace.html#topology", style: "text-decoration:none" }, "Design a part with topology optimization ↗")));
}

// ------------------------------------------------------------------ toolbar: sheets, zoom, add, undo
const ADD = [["note", "Note"], ["leader", "Leader"], ["dim", "Dimension"], ["angle", "Angle"], ["gdt", "GD&T"], ["datum", "Datum"], ["balloon", "Balloon"], ["finish", "Finish"], ["centerline", "Center line"]];
const CLICKS = { dim: 2, leader: 2, balloon: 2, centerline: 2 };
const COARSE = matchMedia("(pointer: coarse)").matches;          // a touch screen: "tap", and no Esc key to cancel with
const HELP0 = { note: "Click where the note goes.", leader: "Click the feature (a hole snaps), then where the text goes.", dim: "Click the first end (a hole snaps), then the second.", angle: "Click the vertex of the angle.",
  gdt: "Click where the frame goes.", datum: "Click the feature the datum is on.", balloon: "Click the feature (a hole snaps), then where the balloon goes.", finish: "Click the surface.", centerline: "Click both ends." };
const HELP = Object.fromEntries(Object.entries(HELP0).map(([k, t]) => [k, COARSE ? t.replace(/\bClick\b/g, "Tap").replace(/\bclick\b/g, "tap") : t]));
const CANCEL_HINT = COARSE ? " (Cancel stops)" : " (Esc cancels)";
function cancelPlace() { st.placing = null; st.pend = null; render(); status("Canceled", ""); }
function drawTools() {
  const T = $("#dw-tools"); T.replaceChildren();
  const d = !!st.doc, b = (t, on, o = {}) => el("button", { onclick: on, disabled: !d || o.disabled, class: o.on ? "on" : null, title: o.title || null }, t);
  const r = st.sel && regOf(st.sel), narrow = matchMedia("(max-width: 820px)").matches;
  const addMenu = () => { const m = el("div", { class: "dw-menu" }), pop = el("div", { class: "dw-pop" },
      ...ADD.map(([k, t]) => el("button", { onclick: () => { m.classList.remove("open"); startPlace(k); } }, t, el("small", {}, HELP[k]))),
      st.doc?.kind === "car" ? null : el("button", { onclick: () => { m.classList.remove("open"); addHole(); } }, "Hole", el("small", {}, "A new hole in the front view (then drag it, or type its position)")));
    m.append(el("button", { disabled: !d, class: st.placing ? "on" : null, onclick: (e) => { e.stopPropagation(); m.classList.toggle("open"); } }, st.placing ? `Adding: ${(ADD.find((a) => a[0] === st.placing) || [, ""])[1]}` : "Add ▾"), pop); return m; };
  T.append(...[
    st.placing ? el("div", { class: "grp" }, b("✕ Cancel", cancelPlace, { title: "Stop adding (Esc)" }))
      : r && r.kind !== "fixed" ? el("div", { class: "grp" }, el("button", { class: "warn", onclick: removeSel, title: "Delete or Backspace" }, r.kind.startsWith("anno:") || (r.kind === "hole" && E().holes?.[st.sel.slice(5)]?.added) ? "Remove" : "Hide")) : null,
    el("div", { class: "grp" }, ...(st.cur ? st.cur.svgs : [0, 0]).map((_, i) => b(`Sheet ${i + 1}`, () => { st.sheet = i; st.sel = null; render(); }, { on: d && st.sheet === i }))),
    el("div", { class: "grp" }, narrow ? null : el("span", { class: "lbl" }, "Zoom"), b("−", () => zoomBy(1 / 1.25)), b("Fit", () => { st.zoom = 1; sizePaper(); }), b("+", () => zoomBy(1.25)), narrow ? null : b("1:1 mm", () => { const p = $("#dw-paper"); st.zoom = (297 * 96 / 25.4) / (p.clientWidth / st.zoom); sizePaper(); }, { title: "The sheet at its printed size on a 96 dpi screen" })),
    el("div", { class: "grp" }, b(narrow ? "↶" : "↶ Undo", undo, { disabled: !st.undo.length, title: "Undo (Ctrl/⌘ Z)" }), b(narrow ? "↷" : "↷ Redo", redo, { disabled: !st.redo.length, title: "Redo (Ctrl/⌘ Y or Shift Z)" })),
    narrow ? el("div", { class: "grp" }, addMenu()) : el("div", { class: "grp" }, el("span", { class: "lbl" }, "Add"), ...ADD.map(([k, t]) => b(t, () => startPlace(k), { on: st.placing === k, title: HELP[k] })),
      b("Hole", addHole, { title: "A new hole in the front view (then drag it, or type its position)" }))].filter(Boolean));
}
function zoomBy(k) { st.zoom = Math.max(0.3, Math.min(8, st.zoom * k)); sizePaper(); }
function startPlace(type) {
  if (st.placing === type) { cancelPlace(); return; }
  st.placing = type; st.pend = null; st.sel = null; render(); status(HELP[type] + CANCEL_HINT, "busy");
}
function addHole() {
  const M = st.M, n = Math.max(0, ...Object.keys(E().holes || {}).filter((k) => /^n\d+$/.test(k)).map((k) => +k.slice(1))) + 1, id = "n" + n;
  const q = M.fromDraw((M.lo[0] + M.hi[0]) / 2, (M.lo[1] + M.hi[1]) / 2);
  edit((e) => { e.holes[id] = { added: true, name: "H" + n, x: +q[0].toFixed(4), y: +q[1].toFixed(4), d: info().units === "mm" ? 6 : 6.35 }; });
  st.sheet = 0; select("hole:" + id); status("Hole added in the middle of the part: drag it, or type its position.", "ok");
}

// ------------------------------------------------------------------ touch: drag the selection, pinch to zoom
function touchGestures() {
  const canvas = $("#dw-canvas"), paper = $("#dw-paper");
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  paper.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1 || !st.doc || !st.sel || st.placing || !$("#dw-paper svg")) return;
    const t = e.touches[0]; touchNow = true;
    if (hit({ target: e.target }, svgPt(t)) === st.sel && dragOK(st.sel)) e.preventDefault();   // the page stays put: the finger moves the element
  }, { passive: false });
  canvas.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2 || !st.doc) return;
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    pinch = { d0: dist(e.touches), z0: st.zoom, w0: paper.offsetWidth, fx: (canvas.scrollLeft + cx - paper.offsetLeft) / paper.offsetWidth, fy: (canvas.scrollTop + cy - paper.offsetTop) / paper.offsetHeight, cx, cy };
  }, { passive: false });
  canvas.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const z = Math.max(0.3, Math.min(8, pinch.z0 * dist(e.touches) / pinch.d0)); if (Math.abs(z - st.zoom) < 0.01) return;
    st.zoom = z; sizePaper();
    canvas.scrollLeft = paper.offsetLeft + pinch.fx * paper.offsetWidth - pinch.cx;      // the point between the fingers stays under them
    canvas.scrollTop = paper.offsetTop + pinch.fy * paper.offsetHeight - pinch.cy;
  }, { passive: false });
  const end = (e) => { if (e.touches.length < 2) pinch = null; };
  canvas.addEventListener("touchend", end); canvas.addEventListener("touchcancel", end);
}

// ------------------------------------------------------------------ pointer: select, drag, place
const svgPt = (ev) => { const svg = $("#dw-paper svg"), m = svg.getScreenCTM().inverse(), p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m); return [p.x, p.y]; };
const regOf = (id) => st.cur?.reg.find((r) => r.id === id);
/* A tolerance in sheet mm: mm for a mouse, at least px screen pixels for a finger (a fitted A4 sheet on a phone is about
   1.2 px per mm, so 1.2 mm would be a 1-pixel target). */
let touchNow = false;
const tol = (mm, px) => { if (!touchNow) return mm; const k = $("#dw-paper svg")?.getScreenCTM()?.a || 1; return Math.max(mm, px / k); };
const dragOK = (id) => { const r = id && regOf(id); return !!r && DRAG.test(r.kind); };
const DRAG = /^(view|hole|dimH|dimV|ordH|ordV|callout|leader|balloon|text|lines|table|gdt|datum|secline|logo|anno:.*)$/;
/* The element under the pointer: the one hit, else the smallest whose box (plus 1 mm) holds the point (thin lines and
   the gaps between letters are hard to hit). */
function hit(ev, p) {
  const g = ev.target.closest?.("g[data-id]"); if (g && g.getAttribute("data-id") !== "border") return g.getAttribute("data-id");
  let best = null, area = Infinity;
  for (const q of $("#dw-paper svg").querySelectorAll("g[data-id]")) {
    const id = q.getAttribute("data-id"); if (id === "border") continue;
    const b = q.getBBox(), pad = tol(1.2, 12); if (!b.width && !b.height) continue;
    if (p[0] < b.x - pad || p[0] > b.x + b.width + pad || p[1] < b.y - pad || p[1] > b.y + b.height + pad) continue;
    const a = (b.width + 2 * pad) * (b.height + 2 * pad); if (a < area) { area = a; best = id; }
  }
  return best;
}
function onDown(ev) {
  if (!st.doc || ev.button > 0) return;
  touchNow = ev.pointerType === "touch" || ev.pointerType === "pen";
  const p = svgPt(ev), id = hit(ev, p);
  if (touchNow && (st.placing || id !== st.sel || !dragOK(id))) {     // a tap, not a scroll: select, or place a point
    const x0 = ev.clientX, y0 = ev.clientY, t0 = Date.now();
    const done = () => { removeEventListener("pointerup", up); removeEventListener("pointercancel", done); };
    const up = (e) => { done(); if (Math.hypot(e.clientX - x0, e.clientY - y0) > 10 || Date.now() - t0 > 800) return;
      const q = svgPt(e), hid = hit(e, q); if (st.placing) place(snapPt(q), hid); else select(hid); };
    addEventListener("pointerup", up); addEventListener("pointercancel", done);
    return;
  }
  if (st.placing) { place(snapPt(p), id); ev.preventDefault(); return; }
  if (!id) { select(null); return; }
  select(id);
  const r = regOf(id); if (!r || !DRAG.test(r.kind)) return;
  const groups = [...$("#dw-paper svg").querySelectorAll(`g[data-id="${CSS.escape(id)}"]`)];
  const drag = { id, r, p0: p, moved: false, groups };
  const move = (e) => { const q = svgPt(e), dx = q[0] - p[0], dy = q[1] - p[1]; if (!drag.moved && Math.hypot(dx, dy) < 0.4) return; drag.moved = true; drag.d = [dx, dy];
    for (const g of groups) { g.setAttribute("transform", `translate(${dx} ${dy})`); g.classList.add("dragging"); } };
  const off = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", cancel); };
  const up = () => { off(); if (drag.moved) moveBy(id, drag.d[0], drag.d[1]); };
  const cancel = () => { off(); for (const g of groups) { g.removeAttribute("transform"); g.classList.remove("dragging"); } };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", cancel);
  ev.preventDefault();
}
/* Move a hole by (dx, dy) mm in the drawing's axes; the edit is kept in the part's own plane. */
function moveHole(hid, dx, dy) {
  const h = holeEd(hid), [u, v] = st.M.vecToPart(dx, dy);
  if (h.added) { h.x = +((+h.x || 0) + u).toFixed(4); h.y = +((+h.y || 0) + v).toFixed(4); } else { h.dx = +((+h.dx || 0) + u).toFixed(4); h.dy = +((+h.dy || 0) + v).toFixed(4); }
}
/* Move an element by (dx, dy) sheet mm, in the way its kind moves. */
function moveBy(id, dx, dy) {
  const r = regOf(id); if (!r) return;
  const s = st.cur.s, k = r.kind;
  edit((e) => {
    if (k === "hole") moveHole(id.slice(5), dx / s, -dy / s);
    else if (k === "ordH") { const o = item(id); o.off = +((+o.off || 0) + dy).toFixed(2); o.tx = +((+o.tx || 0) + dx).toFixed(2); }
    else if (k === "ordV") { const o = item(id); o.off = +((+o.off || 0) + dx).toFixed(2); o.tx = +((+o.tx || 0) + dy).toFixed(2); }
    else if (k === "dimH") { const o = item(id); o.off = +((+o.off || 0) + dy).toFixed(2); o.tx = +((+o.tx || 0) + dx).toFixed(2); }
    else if (k === "dimV") { const o = item(id); o.off = +((+o.off || 0) + dx).toFixed(2); o.tx = +((+o.tx || 0) + dy).toFixed(2); }
    else if (k === "secline") { const o = item(id), at = o.at != null && o.at !== "" ? +o.at : r.base.at, s2 = st.cur.s2 || s; o.at = +(r.base.dir === "v" ? at + dx / s2 : at - dy / s2).toFixed(4); if (!o.dir) o.dir = r.base.dir; }
    else if (k.startsWith("anno:")) { const a = annoOf(id); if (!a) return;
      if (a.type === "dim" && a.a?.hole && a.b?.hole) { a.off = +((+a.off || 8) + (a.dir === "v" ? -dx : dy)).toFixed(2); }
      else { for (const [x, y] of [["x", "y"], ["x1", "y1"], ["x2", "y2"], ["ax", "ay"]]) if (a[x] != null && a[x] !== "") { a[x] = +(+a[x] + dx).toFixed(2); a[y] = +(+a[y] + dy).toFixed(2); } } }
    else { const o = item(id); o.dx = +((+o.dx || 0) + dx).toFixed(2); o.dy = +((+o.dy || 0) + dy).toFixed(2); }
  });
}
/* A point being placed (a dimension's end, a leader's tip) lands on the nearest corner or end of a view line, or a
   hole's center, within 1.5 mm of sheet: a dimension then measures the part, not where the click fell. */
function snapPt(p) {
  const pts = st.cur?.snaps?.[st.sheet] || []; let best = null, bd = tol(1.5, 14);
  for (const q of pts) { const d = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]); if (d < bd) { bd = d; best = q; } }
  return best ? [best[0], best[1]] : p;
}
function place(p, id) {
  const type = st.placing, holeRef = id && id.startsWith("hole:") ? { hole: id.slice(5) } : null;
  const pt = holeRef ? null : p.map((v) => +v.toFixed(2));
  const need = CLICKS[type] || 1;
  if (need === 2 && !st.pend) { st.pend = { ref: holeRef, p: pt || p }; status((type === "dim" ? "Now the second end" : type === "centerline" ? "Now the other end" : "Now where the text goes") + CANCEL_HINT, "busy"); return; }
  const n = (E().annos || []).length ? Math.max(...E().annos.map((a) => +String(a.id).replace(/\D/g, "") || 0)) + 1 : 1, a = { id: "a" + n, type, sheet: st.sheet + 1 };
  const P1 = st.pend;
  if (type === "note") Object.assign(a, { x: pt[0], y: pt[1], text: "NOTE", size: 3 });
  else if (type === "angle") Object.assign(a, { x: p[0], y: p[1], r: 15, a0: 0, a1: 45 });
  else if (type === "gdt") Object.assign(a, { x: p[0], y: p[1], sym: "position", val: info().units === "mm" ? "⌀0.1" : "⌀.005", datums: "A B" });
  else if (type === "datum") Object.assign(a, { x: p[0], y: p[1], text: nextDatum(), dir: 1 });
  else if (type === "finish") Object.assign(a, { x: p[0], y: p[1], text: info().units === "mm" ? "Ra 1.6" : "Ra 63", size: 3 });
  else if (type === "dim") { Object.assign(a, { dir: "aligned", off: 8 }); if (P1.ref) a.a = P1.ref; else { a.x1 = +P1.p[0].toFixed(2); a.y1 = +P1.p[1].toFixed(2); } if (holeRef) a.b = holeRef; else { a.x2 = pt[0]; a.y2 = pt[1]; }
    const q1 = P1.ref ? null : P1.p, q2 = pt; if (q1 && q2) a.dir = Math.abs(q2[0] - q1[0]) > 3 * Math.abs(q2[1] - q1[1]) ? "h" : Math.abs(q2[1] - q1[1]) > 3 * Math.abs(q2[0] - q1[0]) ? "v" : "aligned"; }
  else if (type === "leader" || type === "balloon") { Object.assign(a, { x: p[0], y: p[1], text: type === "balloon" ? String(n) : "NOTE" }); if (P1.ref) a.at = P1.ref; else { a.ax = +P1.p[0].toFixed(2); a.ay = +P1.p[1].toFixed(2); } }
  else if (type === "centerline") Object.assign(a, { x1: +P1.p[0].toFixed(2), y1: +P1.p[1].toFixed(2), x2: p[0], y2: p[1] });
  st.placing = null; st.pend = null;
  edit((e) => { e.annos = e.annos || []; e.annos.push(a); });
  select(a.id); status(`${DR.ANNOS[type]} added: edit it ${matchMedia("(max-width: 820px)").matches ? "below the sheet" : "on the right"}, drag it to move it.`, "ok");
}
const nextDatum = () => { const used = new Set((E().annos || []).filter((a) => a.type === "datum").map((a) => a.text)); used.add("A"); for (const c of "BCDEFGHJKLMNPR") if (!used.has(c)) return c; return "X"; };
function select(id) {
  st.sel = id;
  const r = id && regOf(id); if (r && r.sheet - 1 !== st.sheet) { st.sheet = r.sheet - 1; render(); return; }
  mark(); drawTree(); drawProps(); drawTools();
}
function onKey(ev) {
  if (!st.doc || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && ev.key.toLowerCase() === "z") { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if (mod && ev.key.toLowerCase() === "y") { ev.preventDefault(); redo(); return; }
  if (ev.key === "Escape") { if (st.placing) cancelPlace(); else select(null); return; }
  if (!st.sel) return;
  const r = regOf(st.sel);
  if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); removeSel(); return; }
  const step = ev.shiftKey ? 5 : 0.5, dv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
  if (dv && r && DRAG.test(r.kind)) { ev.preventDefault(); moveBy(st.sel, dv[0], dv[1]); }
}
function removeSel() {
  const id = st.sel, r = regOf(id); if (!r) return;
  if (r.kind.startsWith("anno:")) edit((e) => { e.annos = e.annos.filter((a) => a.id !== id); });
  else if (r.kind === "hole") { const hid = id.slice(5); edit((e) => { if (e.holes[hid]?.added) delete e.holes[hid]; else holeEd(hid).hidden = true; }); }
  else if (r.kind === "fixed") return;
  else edit(() => { item(id).hidden = true; });
  st.sel = null; drawProps(); drawTools(); status(`${r.label} ${r.kind.startsWith("anno:") || r.kind === "hole" ? "removed" : "hidden (show it again in the drawing tree)"}. Ctrl/⌘ Z undoes.`, "ok");
}

// ------------------------------------------------------------------ left: library, lap-sim parts, tree
async function drawLib() {
  const list = await LIB.listDocs().catch(() => []), box = $("#dw-lib"); box.replaceChildren();
  if (!list.length) box.append(el("div", { class: "dw-note" }, "None yet."));
  for (const d of list) box.append(el("div", { class: "dw-item" + (st.doc?.id === d.id ? " on" : "") + (st.bad === d.id ? " bad" : ""), onclick: () => openDoc(d.id), title: `${d.name} · from ${d.source || "?"} · ${new Date(d.updated).toLocaleString()}` },
    el("span", { class: "nm" }, d.name), el("small", {}, d.kind === "car" ? "car" : d.source === "import" ? "CAD" : d.source === "topology optimization" ? "topo" : d.source === "Build workspace" ? "build" : ""),
    el("button", { class: "x", title: "Rename", onclick: async (e) => { e.stopPropagation(); const n = prompt("Name of the drawing:", d.name); if (!n) return; const doc = await LIB.getDoc(d.id); doc.name = n; await LIB.saveDoc(doc); if (st.doc?.id === d.id) st.doc.name = n; drawLib(); } }, "✎"),
    el("button", { class: "x", title: "Duplicate", onclick: async (e) => { e.stopPropagation(); const doc = await LIB.getDoc(d.id); const id = await LIB.saveDoc({ ...doc, id: null, name: doc.name + " (copy)", created: null }); openDoc(id); } }, "⧉"),
    el("button", { class: "x", title: "Delete", onclick: async (e) => { e.stopPropagation(); if (!confirm(`Delete the drawing “${d.name}” from this browser? This cannot be undone (export the drawing file first to keep it).`)) return; await LIB.deleteDoc(d.id); if (st.doc?.id === d.id) { st.doc = null; st.cur = null; history.replaceState(null, "", location.pathname); render(); } drawLib(); } }, "✕")));
}
async function drawSim() {
  const box = $("#dw-sim"), parts = await LIB.buildParts();
  box.replaceChildren(
    el("div", { class: "dw-note" }, "Topology: optimize a part in the ", el("a", { href: "workspace.html#topology" }, "Workspace"), " or on the ", el("a", { href: "index.html#ic/topology" }, "site"), ", then press Drawing: it opens here."),
    el("div", { class: "dw-note" }, parts.length ? "Parts imported in the Build workspace:" : el("span", {}, "Parts you import in the ", el("a", { href: "workspace.html#build" }, "Build workspace"), " show up here.")));
  for (const p of parts) box.append(el("div", { class: "dw-item", title: `${p.file} · ${p.car === "ev" ? "CT-17 EV" : "CT-17 IC"} · ${p.step}`, onclick: () => fromBuild(p) },
    el("span", { class: "nm" }, "⬡ " + p.name), el("small", {}, p.car === "ev" ? "EV" : "IC")));
}
const TREE = [["view", "Views"], ["hole|shole", "Holes"], ["dimH|dimV|ordH|ordV", "Dimensions"], ["callout|leader", "Callouts"], ["gdt|datum", "GD&T"], ["secline", "Section"], ["anno:", "Added"], ["table|lines|text|title|logo|balloon", "Tables, notes, title block"]];
function drawTree() {
  const box = $("#dw-tree"); box.replaceChildren(); if (!st.cur) return;
  const reg = st.cur.reg.filter((r) => r.sheet - 1 === st.sheet && r.kind !== "fixed"), seen = new Set();
  for (const [re, title] of TREE) {
    const rows = reg.filter((r) => !seen.has(r.id) && new RegExp("^(" + re + ")").test(r.kind)); if (!rows.length) continue;
    box.append(el("div", { class: "dw-tree-g" }, title));
    for (const r of rows) { seen.add(r.id); box.append(el("div", { class: "dw-item" + (st.sel === r.id ? " on" : "") + (r.hidden ? " hid" : "") + (r.edited ? " ed" : ""), onclick: () => { select(r.id); if (matchMedia("(max-width: 820px)").matches) $(".dw-main").scrollIntoView({ behavior: "smooth", block: "start" }); }, title: r.id },   // a phone: back up to the sheet, its settings under it
      el("span", { class: "nm" }, r.label),
      r.kind.startsWith("anno:") ? null : el("button", { class: "x", title: r.hidden ? "Show" : "Hide", onclick: (e) => { e.stopPropagation(); toggleHidden(r); } }, r.hidden ? "◌" : "◉"))); }
  }
}
function toggleHidden(r) {
  if (r.kind === "hole") { const hid = r.id.slice(5); edit(() => { holeEd(hid).hidden = !holeEd(hid).hidden; }); }
  else edit(() => { const o = item(r.id); if (o.hidden) delete o.hidden; else o.hidden = true; });
}

// ------------------------------------------------------------------ right: properties
function field(label, ctl, o = {}) { return el(o.div ? "div" : "label", { class: "dw-f" + (o.wide ? " wide" : ""), title: o.title || null }, el("span", {}, label), ctl); }
const inp = (value, on, o = {}) => el("input", { type: o.type || "text", value: value ?? "", step: o.step || "any", placeholder: o.ph ?? null, class: o.changed ? "changed" : null, onchange: (e) => on(o.type === "number" ? (e.target.value === "" ? "" : +e.target.value) : e.target.value) });
const sel = (value, opts, on, o = {}) => el("select", { class: o.changed ? "changed" : null, onchange: (e) => on(e.target.value) }, ...opts.map(([v, t]) => el("option", { value: v, selected: String(v) === String(value) || null }, t)));
const chk = (value, on) => el("input", { type: "checkbox", checked: !!value && value !== "false" || null, onchange: (e) => on(e.target.checked) });
const area = (value, on, rows = 5) => el("textarea", { rows, onchange: (e) => on(e.target.value) }, value ?? "");
const fs = (legend, ...kids) => el("fieldset", { class: "dw-fs" }, el("legend", {}, legend), ...kids);
const num = (mm, on, o = {}) => el("div", { class: "pair" }, inp(mm === "" || mm == null ? "" : toU(mm), (v) => on(v === "" ? "" : v * U()), { type: "number", changed: o.changed, ph: o.ph }), el("span", { class: "u" }, o.unit || unitTxt()));
const plain = (v, on, unit, o = {}) => el("div", { class: "pair" }, inp(v, on, { type: "number", changed: o.changed, ph: o.ph }), el("span", { class: "u" }, unit));
/* An element's own edit: set (or clear with "") one key. */
const setItem = (id, k, v) => edit(() => { const o = item(id); if (v === "" || v == null) delete o[k]; else o[k] = v; });
const ov = (id) => (E().items || {})[id] || {};
const moveFields = (id, r) => fs("Position", field("Move right / down", el("div", { class: "pair" }, inp(ov(id).dx ?? 0, (v) => setItem(id, "dx", v || ""), { type: "number" }), inp(ov(id).dy ?? 0, (v) => setItem(id, "dy", v || ""), { type: "number" }), el("span", { class: "u" }, "sheet mm"))),
  el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => edit(() => { item(id).hidden = !ov(id).hidden; }) }, ov(id).hidden ? "Show" : "Hide"), el("button", { class: "btn small", onclick: () => edit((e) => { delete e.items[id]; }), disabled: !r.edited && !r.hidden || null }, "Reset to automatic")));

function drawProps() {
  const P = $("#dw-props"); P.replaceChildren();
  if (!st.doc) { P.append(el("div", { class: "dw-note" }, "Nothing open.")); return; }
  const r = st.sel && regOf(st.sel);
  if (!r) return P.append(...docProps());
  const id = r.id, e = { ...r.base, ...ov(id) }, k = r.kind;
  P.append(el("h3", {}, r.label), el("div", { class: "sub" }, `Sheet ${r.sheet} · ${k.replace("anno:", "added ")}${r.edited ? " · edited" : ""}`));
  if (k === "hole") return P.append(...holeProps(id.slice(5)));
  if (k === "shole") return P.append(el("div", { class: "dw-note" }, "A hole a side view looks into. Its callout (size, tolerance, THRU / depth, count) and its position dimensions are their own elements: click them to edit."),
    el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => edit(() => { const o = item(id); if (o.hidden) delete o.hidden; else o.hidden = true; }) }, ov(id).hidden ? "Show" : "Hide")));
  if (/^(dim|ord)[HV]$/.test(k)) return P.append(...dimProps(id, r, e));
  if (k === "callout") return P.append(...calloutProps(id, r, e));
  if (k.startsWith("anno:")) return P.append(...annoProps(annoOf(id)));
  if (k === "title") { P.append(el("div", { class: "dw-note" }, "The title block shows the drawing's fields below.")); return P.append(...docProps().slice(2, 3)); }
  if (k === "view") {
    const iso = id === "view:iso" || id === "view:iso3", sec = id === "view:section";
    P.append(el("div", { class: "dw-note" }, iso ? "The isometric picture; its size" + (id === "view:iso" ? " and shading:" : ":") : sec ? "Section on sheet 2: drag the section line on the front view beside it to cut elsewhere, or click the line to turn or flip it." : "Drag the view to move it with its dimensions. Which views show, the front face and the turn: nothing selected (Sheet, Orientation)."));
    if (iso) P.append(fs("View", field("Size ×", inp(e.zoom ?? 1, (v) => setItem(id, "zoom", v), { type: "number" })), id === "view:iso" ? field("Shaded", chk(e.shade !== false && e.shade !== "false", (v) => setItem(id, "shade", v ? "" : false))) : null));
    return P.append(moveFields(id, r));
  }
  if (k === "secline") return P.append(fs("Section line",
      field("Cut", sel(e.dir, [["v", "vertical (section beside the view)"], ["h", "horizontal (section below)"]], (v) => edit(() => { const o = item(id); o.dir = v; delete o.at; }))),
      field(e.dir === "v" ? "At X from datum" : "At Y from datum", num(e.at, (v) => edit(() => { const o = item(id); if (v === "") delete o.at; else { o.at = +(+v).toFixed(4); o.dir = e.dir; } })), { title: "Empty: through the main bore (or the largest hole)" }),
      field("Look the other way", chk(e.flip === true || e.flip === "true", (v) => edit(() => { const o = item(id); if (v) o.flip = true; else delete o.flip; o.dir = e.dir; })), { title: "Keep the other half of the part in the section" }),
      field("Letter", inp(e.letter, (v) => setItem(id, "letter", v)))),
    el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => edit(() => { item(id).hidden = !ov(id).hidden; }) }, ov(id).hidden ? "Show" : "Hide"), el("button", { class: "btn small", onclick: () => edit((x) => { delete x.items[id]; }) }, "Reset")));
  if (k === "gdt") return P.append(fs("Feature control frame", field("Characteristic", sel(e.sym, Object.entries(DR.GDT), (v) => setItem(id, "sym", v))), field("Tolerance", inp(e.val, (v) => setItem(id, "val", v)), { title: "e.g. 0.005, ⌀0.010 (M)" }), field("Datums", inp(e.datums, (v) => setItem(id, "datums", v), { ph: "A B C" }))), moveFields(id, r));
  if (k === "datum") return P.append(fs("Datum", field("Letter", inp(e.letter, (v) => setItem(id, "letter", v))), field("Box", sel(e.dir, [[1, "below"], [-1, "above"]], (v) => setItem(id, "dir", +v)))), moveFields(id, r));
  if (k === "lines") return P.append(fs(r.label, e.title != null ? field("Heading", inp(e.title, (v) => setItem(id, "title", v))) : null, field("One per line", area(e.lines, (v) => setItem(id, "lines", v === r.base.lines ? "" : v), 8), { wide: true }),
    field("Text height", plain(e.size, (v) => setItem(id, "size", v), "mm")), e.wrap != null ? field("Wrap at", plain(e.wrap, (v) => setItem(id, "wrap", v), "chars")) : null), moveFields(id, r));
  if (k === "table") return P.append(fs("Table", field("Heading", inp(e.title, (v) => setItem(id, "title", v))), el("div", { class: "dw-note" }, "Rows come from the holes: edit a hole (click it on sheet 1) to change its row.")), moveFields(id, r));
  if (k === "logo") return P.append(fs("Logo", field("Text instead of the logo", inp(ov(id).text ?? "", (v) => setItem(id, "text", v), { ph: "(the team logo)" }))), moveFields(id, r));
  if (k === "text" || k === "balloon") return P.append(fs("Text", field("Text", inp(e.text, (v) => setItem(id, "text", v))), e.size != null ? field("Height", plain(e.size, (v) => setItem(id, "size", v), "mm")) : null), moveFields(id, r));
  if (k === "leader") return P.append(fs("Callout", field("Text", inp(e.text, (v) => setItem(id, "text", v))), field("Suffix", inp(e.suffix, (v) => setItem(id, "suffix", v))), ...tolFields(id, e)), moveFields(id, r));
  P.append(el("div", { class: "dw-note" }, "This element has nothing to edit."));
}
function tolFields(id, e, set = (k, v) => setItem(id, k, v)) {
  return [field("Tolerance", sel(e.tol || "none", Object.entries(DR.TOLS), (v) => set("tol", v))),
    e.tol && e.tol !== "none" && e.tol !== "basic" && e.tol !== "ref" ? field(e.tol === "sym" ? "±" : "Upper / lower", el("div", { class: "pair" }, inp(e.up, (v) => set("up", v), { ph: "+0.005" }), e.tol === "sym" ? null : inp(e.lo, (v) => set("lo", v), { ph: "0.000" }))) : null];
}
function dimProps(id, r, e) {
  const drives = r.base.drives, H = drives && st.cur.holes.find((h) => h.id === r.base.hole);
  const out = [];
  if (H) out.push(fs("Value (drives the hole)", field(drives === "x" ? "X from datum" : "Y from datum", num(Math.abs(H.at[drives === "x" ? 0 : 1]), (v) => driveHole(H, drives, v)), { title: "Moves the hole (and every hole on the same line) to this distance from the datum" })));
  out.push(fs("Text", field("Value shown", inp(ov(id).text ?? "", (v) => setItem(id, "text", v), { ph: r.base.text, changed: !!ov(id).text }), { title: "Leave empty for the measured value. A typed value is underlined (not to scale) when it differs." }),
    ov(id).text ? field("Underline (not to scale)", chk(ov(id).nts !== false && ov(id).nts !== "false", (v) => setItem(id, "nts", v ? "" : false)), { title: "A typed value that differs from the part is underlined. Untick it for a value that is meant to differ (a press-fit size)." }) : null,
    field("Decimals", sel(ov(id).dec ?? "", [["", "drawing default"], [0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], (v) => setItem(id, "dec", v === "" ? "" : +v))),
    field("Prefix / suffix", el("div", { class: "pair" }, inp(e.prefix, (v) => setItem(id, "prefix", v), { ph: "2X" }), inp(e.suffix, (v) => setItem(id, "suffix", v), { ph: "TYP" })))),
  fs("Tolerance", ...tolFields(id, e)),
  fs("Placement", field("Line offset", plain(e.off ?? 0, (v) => setItem(id, "off", v), "mm")), field("Text slide", plain(e.tx ?? 0, (v) => setItem(id, "tx", v), "mm"))),
  el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => edit(() => { item(id).hidden = !ov(id).hidden; }) }, ov(id).hidden ? "Show" : "Hide"), el("button", { class: "btn small", onclick: () => edit((x) => { delete x.items[id]; }) }, "Reset to automatic")));
  return out;
}
function driveHole(H, axis, v) {
  if (v === "") return; const i = axis === "x" ? 0 : 1, old = H.at[i], nw = Math.sign(old || 1) * Math.abs(+v), d = nw - old;
  edit(() => { for (const h of st.cur.holes) if (Math.abs(h.at[i] - old) < 0.01) moveHole(h.id, i ? 0 : d, i ? d : 0); });
}
function calloutProps(id, r, e) {
  const ids = r.base.holes || [], H = st.cur.holes.filter((h) => ids.includes(h.id)), h0 = H[0] || {};
  const setHoles = (k, v) => edit(() => { for (const h of H) { const x = holeEd(h.id); if (v === "" || v == null) delete x[k]; else x[k] = v; } });
  return [el("div", { class: "dw-note" }, `${H.length} hole(s): ${H.map((h) => h.name).join(", ")}. Size, tolerance, thread and depth apply to all of them.`),
    fs("Holes", field("Diameter", num(h0.d, (v) => setHoles("d", v === "" ? "" : +(+v).toFixed(4)))), field("Thread / spec", inp(h0.spec, (v) => setHoles("spec", v), { ph: "1/4-28 UNF-2B" }), { title: "Replaces the diameter in the callout, e.g. 1/4-28 UNF-2B, M6x1.0 - 6H, ⌀.250 ⌴⌀.438 ↧.25" }),
      field("Depth", inp(h0.depth, (v) => setHoles("depth", v), { ph: "THRU" }))),
    fs("Tolerance", field("Type", sel(ov(id).tol ?? (h0.spec ? "none" : "dev"), Object.entries(DR.TOLS), (v) => setItem(id, "tol", v))),
      field("Upper / lower", el("div", { class: "pair" }, inp(h0.tolUp, (v) => setHoles("tolUp", v)), inp(h0.tolLo, (v) => setHoles("tolLo", v))))),
    fs("Text", field("Callout text", inp(ov(id).text ?? "", (v) => setItem(id, "text", v), { ph: r.base.text })), field("Count / suffix", el("div", { class: "pair" }, inp(e.prefix, (v) => setItem(id, "prefix", v)), inp(e.suffix, (v) => setItem(id, "suffix", v))))),
    moveFields(id, r)];
}
function holeProps(hid) {
  const H = st.cur.holes.find((h) => h.id === hid), x = (E().holes || {})[hid] || {};
  if (!H) return [el("div", { class: "dw-note" }, "This hole is hidden."), el("button", { class: "btn small", onclick: () => edit(() => { delete holeEd(hid).hidden; }) }, "Show it")];
  const set = (k, v) => edit(() => { const o = holeEd(hid); if (v === "" || v == null) delete o[k]; else o[k] = v; });
  const setPos = (i, v) => { if (v === "") return; const d = +v - H.at[i]; edit(() => moveHole(hid, i ? 0 : d, i ? d : 0)); };
  return [fs("Hole", field("Name", inp(H.name, (v) => set("name", v))),
      field("X / Y from datum", el("div", { class: "pair" }, inp(toU(H.at[0]), (v) => setPos(0, v === "" ? "" : v * U()), { type: "number" }), inp(toU(H.at[1]), (v) => setPos(1, v === "" ? "" : v * U()), { type: "number" }), el("span", { class: "u" }, unitTxt()))),
      field("Diameter", num(H.d, (v) => set("d", v === "" ? "" : +(+v).toFixed(4)), { changed: x.d != null })),
      field("Tolerance + / −", el("div", { class: "pair" }, inp(x.tolUp ?? "", (v) => set("tolUp", v), { ph: info().tolUp }), inp(x.tolLo ?? "", (v) => set("tolLo", v), { ph: info().tolLo }))),
      field("Thread / spec", inp(H.spec, (v) => set("spec", v), { ph: "e.g. M6x1.0 - 6H" })), field("Depth", inp(H.depth, (v) => set("depth", v), { ph: "THRU" }))),
    el("div", { class: "dw-acts" },
      H.added ? null : el("button", { class: "btn small", title: "Dimension every hole from this one", onclick: () => edit((e) => { e.orient = { ...e.orient, datum: hid }; }) }, "Make it datum A"),
      el("button", { class: "btn small", onclick: () => edit((e) => { if (x.added) delete e.holes[hid]; else holeEd(hid).hidden = true; }) }, x.added ? "Delete hole" : "Hide hole"),
      !x.added && Object.keys(x).length ? el("button", { class: "btn small", onclick: () => edit((e) => { delete e.holes[hid]; }) }, "Reset hole") : null),
    el("div", { class: "dw-note" }, "Drag the hole on the sheet to move it. Its dimensions, callout, the hole table and the DXF profile follow.")];
}
function annoProps(a) {
  if (!a) return [];
  const set = (k, v) => edit(() => { const b = annoOf(a.id); if (v === "" || v == null) delete b[k]; else b[k] = v; });
  const xy = (lx, ly, label) => field(label, el("div", { class: "pair" }, inp(a[lx] ?? "", (v) => set(lx, v), { type: "number" }), inp(a[ly] ?? "", (v) => set(ly, v), { type: "number" }), el("span", { class: "u" }, "sheet mm")));
  const holeOpts = [["", "a point (x, y below)"], ...st.cur.holes.map((h) => [h.id, `hole ${h.name}`])];
  const end = (k, lx, ly, label) => [field(label, sel(a[k]?.hole || "", holeOpts, (v) => set(k, v ? { hole: v } : ""))), a[k]?.hole ? null : xy(lx, ly, "  x / y")];
  const out = [];
  const t = a.type;
  if (t === "note") out.push(fs("Note", field("Text", area(a.text, (v) => set("text", v), 4), { wide: true }), field("Height", plain(a.size ?? 3, (v) => set("size", v), "mm")), field("Angle", plain(a.rot ?? 0, (v) => set("rot", v), "°")),
    field("Align", sel(a.anchor || "start", [["start", "left"], ["middle", "center"], ["end", "right"]], (v) => set("anchor", v))), field("Bold", chk(a.bold, (v) => set("bold", v || ""))), field("Box", chk(a.box, (v) => set("box", v || ""))), xy("x", "y", "Position")));
  if (t === "leader" || t === "balloon") out.push(fs(t === "leader" ? "Leader" : "Balloon", field("Text", inp(a.text, (v) => set("text", v))), t === "leader" ? field("Height", plain(a.size ?? 3, (v) => set("size", v), "mm")) : field("Radius", plain(a.r ?? 3, (v) => set("r", v), "mm")),
    ...end("at", "ax", "ay", "Arrow on"), xy("x", "y", "Text at")));
  if (t === "dim") out.push(fs("Dimension", ...end("a", "x1", "y1", "From"), ...end("b", "x2", "y2", "To"), field("Measure", sel(a.dir || "aligned", [["aligned", "aligned (true distance)"], ["h", "horizontal"], ["v", "vertical"]], (v) => set("dir", v))),
    a.a?.hole && a.b?.hole ? null : field("View scale", plain(a.viewScale ?? "", (v) => set("viewScale", v), "×", { ph: String(+st.cur.s.toFixed(4)) }), { title: "The scale of the view it measures (sheet mm per part mm); empty: the drawing's scale" })),
    fs("Text", field("Value shown", inp(a.text ?? "", (v) => set("text", v), { ph: "measured" })), field("Prefix / suffix", el("div", { class: "pair" }, inp(a.prefix, (v) => set("prefix", v)), inp(a.suffix, (v) => set("suffix", v))))),
    fs("Tolerance", ...tolFields(a.id, a, set)), fs("Placement", field("Line offset", plain(a.off ?? 8, (v) => set("off", v), "mm")), field("Text slide", plain(a.tx ?? 0, (v) => set("tx", v), "mm"))));
  if (t === "angle") out.push(fs("Angle", xy("x", "y", "Vertex"), field("From / to", el("div", { class: "pair" }, inp(a.a0 ?? 0, (v) => set("a0", v), { type: "number" }), inp(a.a1 ?? 45, (v) => set("a1", v), { type: "number" }), el("span", { class: "u" }, "°"))), field("Arc radius", plain(a.r ?? 15, (v) => set("r", v), "mm")),
    field("Value shown", inp(a.text ?? "", (v) => set("text", v), { ph: `${Math.abs((+a.a1 || 0) - (+a.a0 || 0))}°` })), field("Decimals", plain(a.dec ?? 1, (v) => set("dec", v), ""))), fs("Tolerance", ...tolFields(a.id, a, set)));
  if (t === "gdt") out.push(fs("Feature control frame", field("Characteristic", sel(a.sym, Object.entries(DR.GDT), (v) => set("sym", v))), field("Tolerance", inp(a.val, (v) => set("val", v))), field("Datums", inp(a.datums, (v) => set("datums", v), { ph: "A B C" })), xy("x", "y", "Position"), xy("ax", "ay", "Leader to (optional)")));
  if (t === "datum") out.push(fs("Datum", field("Letter", inp(a.text, (v) => set("text", v))), field("Box", sel(a.dir || 1, [[1, "below"], [-1, "above"]], (v) => set("dir", +v))), xy("x", "y", "On")));
  if (t === "finish") out.push(fs("Surface finish", field("Roughness", inp(a.text, (v) => set("text", v), { ph: "Ra 1.6" })), field("Size", plain(a.size ?? 3, (v) => set("size", v), "")), xy("x", "y", "Position")));
  if (t === "centerline") out.push(fs("Center line", xy("x1", "y1", "From"), xy("x2", "y2", "To")));
  out.push(fs("Sheet", field("On sheet", sel(a.sheet || 1, st.cur.svgs.map((_, i) => [i + 1, `Sheet ${i + 1}`]), (v) => { set("sheet", +v); st.sheet = +v - 1; }))),
    el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => { const n = Math.max(...E().annos.map((b) => +String(b.id).replace(/\D/g, "") || 0)) + 1, c = { ...clone(a), id: "a" + n }; for (const k of ["x", "x1", "x2"]) if (c[k] != null) c[k] = +c[k] + 6; for (const k of ["y", "y1", "y2"]) if (c[k] != null) c[k] = +c[k] + 6; edit((e) => e.annos.push(c)); select(c.id); } }, "Duplicate"),
      el("button", { class: "btn small", onclick: () => { st.sel = a.id; removeSel(); } }, "Delete")));
  return out;
}
/* A full-car drawing's settings and what was measured on the model. */
function carProps(i, setI) {
  const c = st.doc.car, D = c.dims, v = (mm) => (mm == null ? "—" : `${toU(mm).toFixed(Math.max(1, dec()))} ${unitTxt()}`);
  const row = (k, val) => el("tr", {}, el("td", {}, k), el("td", { class: "num" }, val));
  return [
    fs("Sheet",
      field("Units", sel(i.units, [["in", "inch"], ["mm", "millimeter"]], (x) => setI("units", x))),
      field("Decimals", sel(i.dec, [["auto", "automatic"], [0, "0"], [1, "1"], [2, "2"], [3, "3"]], (x) => setI("dec", x))),
      field("Scale (sheets 2-4)", sel(i.carScale || "auto", [["auto", "automatic (largest that fits)"], ...DR.CAR_SCALES], (x) => setI("carScale", x === "auto" ? "" : x)), { title: "Sheet 1 (the three views together) always takes the largest scale that fits" }),
      field("Paper (PDF, print)", sel(i.paper, Object.keys(DR.PAPERS).map((p) => [p, `${p} (${DR.PAPERS[p].join(" × ")} mm)`]), (x) => setI("paper", x)))),
    fs("Measured on the model",
      el("table", { class: "dw-holes" }, el("tbody", {}, row("Overall length", v(D.length)), row("Overall width", v(D.width)), row("Overall height", v(D.height)), row("Wheelbase", v(D.wheelbase)),
        row("Front track", v(D.trackF)), row("Rear track", v(D.trackR)), row("Tire diameter", v(D.tireD)), row("Ground clearance", v(D.clearance)))),
      el("div", { class: "dw-note" }, `Wheelbase and tracks at the ${D.wheelBy || "tires"}' center planes; heights from the ground under the tires. Lowest part off the wheels: ${D.lowPart || "—"}.${D.onGround?.length ? ` Not counted in the clearance: geometry standing on the ground in ${D.onGround.join(", ")}.` : ""}`)),
    fs("The model", el("div", { class: "dw-note" }, `${st.doc.meta?.file || st.doc.name}: ${c.parts} parts, ${c.instances} placed, ${(c.triangles / 1e6).toFixed(1)} M triangles, drawn in ${Math.round(c.seconds)} s. `
      + `The nose points along ${c.nose.sign > 0 ? "+" : "−"}${c.nose.axis} of the model (found from ${c.nose.from}).`
      + (c.hiddenWheels?.length ? ` Wheels hidden in the model, drawn anyway: ${c.hiddenWheels.join(", ")}.` : "") + (c.hiddenAero?.length ? ` Aero parts hidden in the model, drawn anyway: ${[...new Set(c.hiddenAero)].join(", ")}.` : "") + (c.under?.length ? ` Left out, below the ground: ${c.under.join(", ")}.` : ""))),
  ];
}
function docProps() {
  const i = info(), ed = E().info || {}, setI = (k, v) => edit((e) => { e.info = e.info || {}; if (v === "" || v == null) delete e.info[k]; else e.info[k] = v; }, { keep: KEEP.includes(k) });
  const t = (label, k, ph) => field(label, inp(ed[k] ?? "", (v) => setI(k, v), { ph: ph ?? (i[k] || ""), changed: ed[k] != null }));
  const O = E().orient || {}, setO = (k, v) => edit((e) => { e.orient = { ...e.orient }; if (v === "" || v == null) delete e.orient[k]; else e.orient[k] = v; });
  const out = [el("h3", {}, st.doc.name), el("div", { class: "sub" }, `From ${st.doc.source || "?"} · nothing selected: the drawing's settings`),
    fs("Title block", t("Part", "part"), t("Part number", "number"), t("Parent assembly", "parent"), t("Drawn by", "by"), t("Checked by", "checked"), t("Material", "material"), t("Finish / treatment", "finish", "e.g. Type II anodize, black"), t("Revision", "rev"), t("Car", "carRev"), t("Team line", "company"),
      field("Footer line", chk(i.footer !== false && i.footer !== "false", (v) => setI("footer", v ? "" : false))))];
  if (st.doc.kind === "car") out.push(...carProps(i, setI));
  else {
  out.push(fs("Sheet",
    field("Units", sel(i.units, [["in", "inch"], ["mm", "millimeter"]], (v) => setI("units", v))),
    field("Decimals", sel(i.dec, [["auto", "automatic"], [0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], (v) => setI("dec", v))),
    field("Scale", sel(i.scale, [["auto", "automatic (largest that fits)"], ...DR.SCALES.map(([v, l]) => [v, l])], (v) => setI("scale", v))),
    field("Views", el("div", { class: "pair wrap" }, ...Object.entries(DR.VIEW_SETS).map(([k, l]) => el("label", { class: "chk" }, chk(st.cur.views.includes(k), (v) => { const set = new Set(st.cur.views); if (v) set.add(k); else set.delete(k); setI("views", ["top", "bottom", "left", "right"].filter((x) => set.has(x)).join(",") || "none"); }), " " + l)),
      ed.views ? el("button", { class: "btn small", onclick: () => setI("views", "") }, "Automatic") : null), { div: true, title: "The views around the front view (third-angle). Automatic: left, right and bottom for a CAD part, top and right for a plate." }),
    field("Hole positions", sel(i.holeDims || "auto", Object.entries(DR.HOLE_DIMS), (v) => setI("holeDims", v === "auto" ? "" : v))),
    field("Hole count", sel(i.countStyle || "suffix", Object.entries(DR.COUNT_STYLES), (v) => setI("countStyle", v))),
    field("Paper (PDF, print)", sel(i.paper, Object.keys(DR.PAPERS).map((p) => [p, `${p} (${DR.PAPERS[p].join(" × ")} mm)`]), (v) => setI("paper", v))),
    field("GD&T on the faces", chk(i.gdt, (v) => setI("gdt", v ? "" : false)), { title: "Flatness and parallelism of a plate's faces, datum A" })));
  out.push(fs("Default hole tolerance", field("Upper / lower", el("div", { class: "pair" }, inp(ed.tolUp ?? "", (v) => setI("tolUp", v), { ph: i.tolUp }), inp(ed.tolLo ?? "", (v) => setI("tolLo", v), { ph: i.tolLo }))),
    field("General tolerances", el("span", { class: "muted small" }, "click the block on sheet 1 to edit its lines"))));
  const holes = st.M.holes, datumOpts = [["auto", "automatic"], ["corner", "lower-left corner"], ...holes.map((h) => [h.id, `hole ${h.name}`])];
  out.push(fs("Orientation",
    field("Front view", sel(O.face || "auto", Object.entries(DR.FACES), (v) => setO("face", v === "auto" ? "" : v)), { title: "Which side of the part you look at in the front view; the top and right views follow (third-angle)" }),
    field("Turn", el("div", { class: "pair" }, inp(O.spin ?? 0, (v) => setO("spin", v || ""), { type: "number" }), el("span", { class: "u" }, "°"), el("button", { class: "btn small", onclick: () => setO("spin", (((+O.spin || 0) + 90) % 360) || "") }, "⟲ 90"), el("button", { class: "btn small", onclick: () => setO("spin", (((+O.spin || 0) - 90 + 360) % 360) || "") }, "⟳ 90"))),
    field("Level the hole line", chk(O.align === true || (O.align !== false && !st.M.isCad), (v) => setO("align", v)), { title: "Turn the line through the two holes farthest apart horizontal (then Turn adds to it). Off: the part's model axes." }),
    st.M.isCad ? field("Square to the bores", chk(O.square !== false, (v) => setO("square", v ? "" : false)), { title: st.M.squared ? `The bores are ${st.M.squared.toFixed(2)}° off the model's axes: the views look straight down them` : "Turn the part so its bores look straight at the front view" }) : null,
    field("Datum", sel(O.datum || "auto", datumOpts, (v) => setO("datum", v === "auto" ? "" : v)))));
  if (st.doc.file) out.push(fs("Imported file", el("div", { class: "dw-note" }, st.doc.file.name),
    field("Units of the file", sel(st.doc.file.units, Object.keys(UNIT_MM).map((u) => [u, u]), (v) => reunit(v)), { title: "If the part comes out 25.4 or 1000 times too big or small, the file's units were read wrong" })));
  out.push(fs(`Holes (${st.cur.holes.length})`, st.cur.holes.length ? el("table", { class: "dw-holes" }, el("thead", {}, el("tr", {}, el("th", {}, "Name"), el("th", { class: "num" }, "X"), el("th", { class: "num" }, "Y"), el("th", { class: "num" }, "Size"))),
      el("tbody", {}, ...st.cur.holes.map((h) => el("tr", { onclick: () => select("hole:" + h.id) }, el("td", {}, h.name), el("td", { class: "num" }, toU(h.at[0]).toFixed(dec())), el("td", { class: "num" }, toU(h.at[1]).toFixed(dec())), el("td", { class: "num" }, h.spec || "⌀" + toU(h.d).toFixed(dec())))))) : el("div", { class: "dw-note" }, "No holes face the front view."),
    el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: addHole }, "Add hole"), Object.values(E().holes || {}).some((h) => h.hidden) ? el("button", { class: "btn small", onclick: () => edit((e) => { for (const h of Object.values(e.holes)) delete h.hidden; }) }, "Show hidden holes") : null)));
  }
  out.push(el("div", { class: "dw-acts" }, el("button", { class: "btn small", onclick: () => { if (confirm("Undo every change to this drawing (back to the automatic drawing)? Ctrl/⌘ Z brings them back.")) edit((e) => { for (const k of ["info", "orient", "holes", "items"]) e[k] = {}; e.annos = []; }); } }, "Reset all edits")));
  return out;
}

// ------------------------------------------------------------------ sources: import, Build parts, units
const guessUnits = (meshes) => { let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const m of meshes) for (let i = 0; i < m.positions.length; i++) { const k = i % 3, v = m.positions[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; } const span = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); return span > 20 ? "mm" : span > 3 ? "in" : "m"; };
function volumeMM3(src) { const P = src.positions, I = src.index; let V = 0; for (let t = 0; t < I.length; t += 3) { const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2]; V += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6; } return Math.abs(V); }
const DENS = [[/alumin|7075|6061|2024/i, 2.7], [/titan/i, 4.43], [/steel|41[34]0|10[0-9]{2}|chromoly|stainless/i, 7.85], [/carbon|cfrp/i, 1.55], [/nylon|pa ?12/i, 1.01], [/\babs\b/i, 1.05]];
function srcFrom(meshes, units, extra = {}) {
  const src = DR.fromMeshes(meshes, UNIT_MM[units], extra);
  try { src.holes3 = findHoles(DR.trianglesMM(src)).filter((h) => h.d > 0.5); } catch (e) { console.warn("hole finder", e); src.holes3 = []; }
  const V = volumeMM3(src), rho = extra.density_gcc || DENS.find(([re]) => re.test(extra.material || ""))?.[1];
  if (rho && V > 0) src.stats.mass_g = V * rho / 1000;
  return src;
}
async function readFile(name, buf) { const { readMeshes } = await import("../ws/meshio.js"); const m = await readMeshes(name, buf); if (!m.length) throw new Error("no solid geometry in the file"); return m; }
async function importFile(file) {
  try {
    status(`Reading ${file.name}…`, "busy");
    const buf = await file.arrayBuffer();
    if (/\.json$/i.test(file.name)) return importProject(JSON.parse(new TextDecoder().decode(buf)));
    // a full-car assembly: drawn part by part (car.js), never welded into one part
    if (/\.sldasm$/i.test(file.name)) {
      const { readAssembly } = await import("../ws/sldprt.js"), CB = await import("./car.js");
      const asm = await readAssembly(buf, file.name, (t) => status(`${file.name}: ${t}…`, "busy"));
      if (CB.looksLikeCar(asm, 1000)) return await importCar(file, asm, { mmPerUnit: 1000, up: 1 });
    }
    const meshes = await readFile(file.name, buf), units = guessUnits(meshes), name = file.name.replace(/\.[^.]+$/, "");
    {   // any other file the size of a car (STEP, STL... of a whole car)
      const CB = await import("./car.js"), asm = CB.meshesAsAssembly(meshes);
      if (CB.looksLikeCar(asm, UNIT_MM[units])) return await importCar(file, asm, { mmPerUnit: UNIT_MM[units] });
    }
    status(`${file.name}: finding the holes…`, "busy"); await new Promise((r) => setTimeout(r, 20));
    const src = srcFrom(meshes, units, { material: meshes.material || "" });
    const id = await LIB.saveDoc({ name, source: "import", src, meta: { part: name, material: meshes.material || "" }, edits: {}, file: { name: file.name, units, buf } });
    st.meshes.set(id, meshes);
    await openDoc(id);
    status(`${file.name}: ${meshes.length} bod${meshes.length === 1 ? "y" : "ies"}, units read as ${units} (change them with nothing selected if the size is wrong), ${src.holes3.length} round hole(s) found.`, "ok");
  } catch (e) { console.error(e); status(`${file.name}: ${e.message || e}`, "err"); }
}
/* A full-car drawing from an assembly (or meshes) the size of a car: the lines and measurements are kept, not the
   model (hundreds of MB). */
async function importCar(file, asm, o) {
  const CB = await import("./car.js"), t0 = performance.now(), name = file.name.replace(/\.[^.]+$/, "");
  const car = await CB.buildCar(asm, { ...o, onProgress: (t) => status(`${file.name}: ${t}…`, "busy") });
  const m = name.match(/(?:CT[- ]?)?(1\d|2\d)\s*-?\s*(IC|EV)?\b/i), rev = m ? `CT-${m[1]}${m[2] ? " " + m[2].toUpperCase() : ""}` : "";
  const id = await LIB.saveDoc({ name, kind: "car", source: "import", car, meta: { part: `${rev || name} Full Car Drawing`, carRev: rev.replace(" ", "") || undefined, file: file.name }, edits: {} });
  await openDoc(id);
  status(`${file.name}: ${car.parts} parts (${car.instances} placed, ${(car.triangles / 1e6).toFixed(1)} M triangles) drawn in ${Math.round((performance.now() - t0) / 1000)} s. Sheet 1: the three views; sheets 2-4: top, side and front with the car's dimensions.`, "ok");
}
async function reunit(units) {
  const d = st.doc; if (!d.file) return;
  try {
    let m = st.meshes.get(d.id); if (!m) { m = await readFile(d.file.name, d.file.buf); st.meshes.set(d.id, m); }
    d.file.units = units; d.src = srcFrom(m, units, { material: d.meta?.material || m.material || "" }); d.srcRev = (d.srcRev || 0) + 1;
    save(); render(); status(`Units of ${d.file.name}: ${units}`, "ok");
  } catch (e) { status(e.message || String(e), "err"); }
}
async function fromBuild(p) {
  try {
    status(`Reading ${p.file}…`, "busy");
    const meshes = await readFile(p.file, p.buf), car = p.car === "ev" ? "CT-17EV" : "CT-17IC";
    const src = srcFrom(meshes, p.units, { material: p.material || "", density_gcc: p.density ? p.density / 1000 : null });
    const id = await LIB.saveDoc({ name: p.name, source: "Build workspace", src, meta: { part: p.name, parent: `${car} ${p.step ? p.step[0].toUpperCase() + p.step.slice(1) : ""}`.trim(), material: p.material || "", carRev: car }, edits: {}, file: { name: p.file, units: p.units, buf: p.buf } });
    st.meshes.set(id, meshes); await openDoc(id);
  } catch (e) { status(`${p.file}: ${e.message || e}`, "err"); }
}

// ------------------------------------------------------------------ export
const b64 = (ta) => { const u = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
function projectJSON() {
  const d = st.doc;
  if (d.kind === "car") {
    const views = Object.fromEntries(Object.entries(d.car.views).map(([k, v]) => [k, { ...v, pts: b64(v.pts), starts: b64(v.starts) }]));
    return JSON.stringify({ format: "fsae-drawing", version: 1, kind: "car", name: d.name, source: d.source, meta: d.meta, edits: d.edits, car: { ...d.car, views }, saved: new Date().toISOString() });
  }
  const { positions, index, ...rest } = d.src;
  return JSON.stringify({ format: "fsae-drawing", version: 1, name: d.name, source: d.source, meta: d.meta, edits: d.edits, src: { ...rest, positions: b64(Float32Array.from(positions)), index: b64(Uint32Array.from(index)) }, saved: new Date().toISOString() });
}
async function importProject(o) {
  if (o.format !== "fsae-drawing") throw new Error("not a drawing file (expected one exported from this page)");
  if (o.kind === "car") {
    const views = Object.fromEntries(Object.entries(o.car.views).map(([k, v]) => [k, { ...v, pts: unb64(v.pts, Float32Array), starts: unb64(v.starts, Uint32Array) }]));
    const id = await LIB.saveDoc({ name: o.name, kind: "car", source: o.source, car: { ...o.car, views }, meta: o.meta || {}, edits: o.edits || {} });
    await openDoc(id); status(`Opened the drawing ${o.name}`, "ok"); return;
  }
  const src = { ...o.src, positions: unb64(o.src.positions, Float32Array), index: unb64(o.src.index, Uint32Array) };
  const id = await LIB.saveDoc({ name: o.name, source: o.source, src, meta: o.meta || {}, edits: o.edits || {} });
  await openDoc(id); status(`Opened the drawing ${o.name}`, "ok");
}
const fname = () => { const i = info(); return (`${i.number ? i.number + " " : ""}${i.part || st.doc.name || "part"}`).replace(/[^\w.-]+/g, "_"); };
const EXPORTS = [
  ["PDF", "Vector, every sheet, on the paper chosen (Sheet settings)", async () => download(`${fname()}.pdf`, await DR.toPDF(st.cur.pages, info().paper, fname()))],
  ["Print…", "The browser's print dialog (or Save as PDF there)", () => printSheets()],
  null,
  ["DXF drawing", "One per sheet, mm 1:1, layered: SolidWorks (File › Open › DXF › import to a new drawing), AutoCAD, DraftSight", () => st.cur.dxfs.forEach((d, i) => download(`${fname()}_sheet${i + 1}.dxf`, d, "application/dxf"))],
  ["DXF profile", "The part's front outline and holes at full size (mm, from the datum): CAM, laser, water-jet, or sketch-and-extrude in CAD", () => (st.M ? null : (() => { throw new Error("a full-car drawing has no single profile: export the DXF drawing (one per sheet)"); })()) || download(`${fname()}_profile.dxf`, DR.dxf(st.M, st.cur.front, st.cur.holes), "application/dxf")],
  ["SVG", "One per sheet: Illustrator, Inkscape, slides, web", () => st.cur.svgs.forEach((s, i) => download(`${fname()}_sheet${i + 1}.svg`, s, "image/svg+xml"))],
  ["PNG (300 dpi)", "One per sheet: documents, design reports, messages", async () => { for (let i = 0; i < st.cur.svgs.length; i++) download(`${fname()}_sheet${i + 1}.png`, await DR.toPNG(st.cur.svgs[i], 300)); }],
  null,
  ["STL of the part", "The 3-D part (mm) in its source axes", () => download(`${fname()}.stl`, stl({ positions: st.doc.src.positions, index: st.doc.src.index }, info().part || st.doc.name), "model/stl")],
  ["Drawing file (.json)", "The part and every edit: re-open it here (Import) or send it to a teammate", () => download(`${fname()}.drawing.json`, projectJSON(), "application/json")],
];
function drawExport() {
  const pop = $("#dw-export .dw-pop"); pop.replaceChildren(...EXPORTS.map((x) => x ? el("button", { onclick: async () => { $("#dw-export").classList.remove("open"); try { status(`Exporting ${x[0]}…`, "busy"); await x[2](); status(`${x[0]} exported`, "ok"); } catch (e) { console.error(e); status(`${x[0]} failed: ${e.message || e}`, "err"); } } }, x[0], el("small", {}, x[1])) : el("hr")));
}
function printSheets() {
  const w = window.open("", "_blank"); if (!w) { status("Allow pop-ups to print the drawing.", "err"); return; }
  const [PW, PH] = DR.PAPERS[info().paper] || DR.PAPERS.A4;
  w.document.write(`<!doctype html><title>${fname()}</title><style>@page{size:${PW}mm ${PH}mm;margin:0}html,body{margin:0}svg{display:block;width:${PW}mm;height:${PH}mm;page-break-after:always}</style>${st.cur.svgs.map((s) => s.replace(/width="297mm" height="210mm"/, 'width="100%" height="100%" preserveAspectRatio="xMidYMid meet"')).join("")}<script>onload=()=>setTimeout(()=>print(),250)<\/script>`);
  w.document.close();
}

// ------------------------------------------------------------------ start
async function main() {
  drawExport();
  $("#dw-export > button").addEventListener("click", (e) => { e.stopPropagation(); $("#dw-export").classList.toggle("open"); });
  document.addEventListener("click", (e) => { if (!e.target.closest(".dw-menu")) document.querySelectorAll(".dw-menu.open").forEach((m) => m.classList.remove("open")); });
  $("#dw-import").addEventListener("click", () => $("#dw-file").click());
  $("#dw-file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importFile(f); });
  const root = $(".dw"); root.append(el("div", { class: "dw-drop" }, "Drop the part to draw it"));
  addEventListener("dragover", (e) => { e.preventDefault(); root.classList.add("dragover"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) root.classList.remove("dragover"); });
  addEventListener("drop", (e) => { e.preventDefault(); root.classList.remove("dragover"); const f = e.dataTransfer.files[0]; if (f) importFile(f); });
  $("#dw-paper").addEventListener("pointerdown", onDown);
  touchGestures();
  $("#dw-canvas").addEventListener("wheel", (e) => { if (!(e.ctrlKey || e.metaKey) || !st.doc) return; e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });
  addEventListener("keydown", onKey);
  addEventListener("resize", sizePaper);
  matchMedia("(max-width: 820px)").addEventListener("change", () => { if (st.doc) drawTools(); });   // the Add tools fold into a menu, or unfold
  addEventListener("hashchange", () => { const m = location.hash.match(/doc=([\w-]+)/); if (m && m[1] !== st.doc?.id) openDoc(m[1]); });
  window.dw = st;   // for debugging from the console
  st.logo = await DR.logoData().catch(() => null);
  drawSim();
  /* A drawing that hung or crashed the page while it opened (the "opening" mark never cleared) is not opened again on
     its own: otherwise every load reopens it and it cannot be reached to delete. Pressing it in the list still opens it. */
  const bad = pref.get("opening", null);
  if (bad) {
    pref.put("opening", null); st.bad = bad;
    const name = (await LIB.listDocs().catch(() => [])).find((d) => d.id === bad)?.name;
    if (location.hash.includes("doc=")) history.replaceState(null, "", location.pathname);
    await drawLib(); render();
    if (name) status(`“${name}” stopped this page the last time it opened, so it was not opened again. Delete it with ✕ in the list, or press it to try again.`, "err");
    else status(`Import a part, or open one from the lap sim (${matchMedia("(max-width: 820px)").matches ? "below" : "left"}).`, "ok");
    return;
  }
  await drawLib();
  const m = location.hash.match(/doc=([\w-]+)/);
  if (m) await openDoc(m[1]);
  else { const list = await LIB.listDocs().catch(() => []); if (list.length) await openDoc(list[0].id); else { render(); status(`Import a part, or open one from the lap sim (${matchMedia("(max-width: 820px)").matches ? "below" : "left"}).`, "ok"); } }
}
main().catch((e) => { console.error(e); status("Drawings failed to start: " + (e.message || e), "err"); });
