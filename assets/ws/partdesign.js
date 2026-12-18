/* Part Design workspace (workspace.html#part): design a part in the browser the way SolidWorks and FreeCAD do it,
   then send it on: to Topology (as the design space), to Drawings (a machining drawing with its holes), and into the
   car (the Build workspace's parts; its mass goes into the lap sim's mass) for a full lap simulation.

   Layout (SolidWorks): CommandManager ribbon (Features, Sketch, Evaluate, Send & Export, View); FeatureManager design
   tree on the left with the PropertyManager over it while a feature or a sketch is edited, a rollback bar, and the
   part library; the graphics area with the heads-up view toolbar and the confirmation corner (✓ / ✕); on the right
   the property editor (FreeCAD's Data tab: every parameter of what is selected, equations allowed), the Equations
   (global variables, which may read the car's inputs) and the Mass properties.

   Modeling: parametric history (sketch → Extruded Boss / Cut, Revolve, Hole Wizard, linear / circular pattern,
   mirror, reference planes), fully constrained sketches (relations and Smart Dimension, under / fully / over defined
   colors, degrees of freedom), equations driving dimensions, suppress, roll back, edit any feature later.
   Kernel: manifold-3d (part/kernel.js). Files: STEP (planar faces as true faces), STL, OBJ, DXF of a sketch, the part
   file (.fsaepart.json); everything is kept in this browser (part/library.js). */
import { panels, workspaces } from "./core/layout.js";
import { commands } from "./core/commands.js";
import { prefs } from "./core/store.js";
import { el, fmt } from "./ui/dom.js";
import * as S from "./part/sketch.js";
import * as M from "./part/model.js";
import * as LIB from "./part/library.js";
import { P, emit, on, commit, commitFrom, skCommit, rebuild, feat, editingSketch, fmtL, U, evaluator, saveNow, openPart, newDoc, massG, clone, carValue } from "./part/state.js";
import { PartView } from "./part/view.js";
import { useDesignSpace } from "./topology3d.js";
import { addDesignedPart } from "./build.js";
import { fromMeshes } from "./topo/drawing.js";

// ------------------------------------------------------------------ icons (20 x 20, currentColor)
const ic = (d, extra = "") => `<svg viewBox="0 0 20 20"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>${extra}</svg>`;
const I = {
  sketch: ic("M3 17l2-6 9-9 4 4-9 9-6 2zM12 4l4 4"), exit: ic("M4 4h8v12H4zM12 10h6M15 7l3 3-3 3"),
  extrude: ic("M4 14l6 3 6-3V7l-6-3-6 3zM4 7l6 3 6-3M10 10v7", '<path d="M10 1v5M8 3l2-2 2 2" stroke="#f2a51f" stroke-width="1.6" fill="none"/>'),
  cut: ic("M4 14l6 3 6-3V7l-6-3-6 3zM4 7l6 3 6-3", '<path d="M8 9h4v5H8z" fill="#e0533d" opacity=".8"/>'),
  revolve: ic("M10 3v14M6 5c-3 2-3 8 0 10M14 5c3 2 3 8 0 10", '<path d="M13 3l2 2-2 2" stroke="#f2a51f" stroke-width="1.5" fill="none"/>'),
  revcut: ic("M10 3v14M6 5c-3 2-3 8 0 10M14 5c3 2 3 8 0 10", '<circle cx="14" cy="10" r="2" fill="#e0533d"/>'),
  hole: ic("M3 7l7-4 7 4v6l-7 4-7-4z", '<ellipse cx="10" cy="9" rx="2.6" ry="1.5" fill="currentColor"/><path d="M7.4 9v4M12.6 9v4" stroke="currentColor" stroke-width="1.2"/>'),
  lpat: ic("M2 12h4v4H2zM8 12h4v4H8zM14 12h4v4h-4zM2 9h16", '<path d="M15 7l3 2-3 2" stroke="currentColor" fill="none"/>'),
  cpat: ic("M10 10m-7 0a7 7 0 1014 0 7 7 0 10-14 0", '<circle cx="10" cy="3" r="1.8" fill="currentColor"/><circle cx="17" cy="10" r="1.8" fill="currentColor"/><circle cx="10" cy="17" r="1.8" fill="currentColor"/><circle cx="3" cy="10" r="1.8" fill="currentColor"/>'),
  mirror: ic("M10 2v16M8 5L3 8v6l5 3zM12 5l5 3v6l-5 3z"), plane: ic("M2 14l5-8h11l-5 8z"),
  line: ic("M4 16L16 4", '<circle cx="4" cy="16" r="1.6" fill="currentColor"/><circle cx="16" cy="4" r="1.6" fill="currentColor"/>'),
  cline: '<svg viewBox="0 0 20 20"><path d="M3 17L17 3" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 2 1 2"/></svg>',
  rect: ic("M3 5h14v10H3z"), crect: ic("M3 5h14v10H3zM3 5l14 10M17 5L3 15"), circle: ic("M10 10m-6.5 0a6.5 6.5 0 1013 0 6.5 6.5 0 10-13 0", '<circle cx="10" cy="10" r="1.3" fill="currentColor"/>'),
  arc: ic("M4 15a8 8 0 0112-11", '<circle cx="12" cy="15" r="1.3" fill="currentColor"/>'), slot: ic("M6 6h8a4 4 0 010 8H6a4 4 0 010-8z"),
  poly: ic("M10 2l7 4v8l-7 4-7-4V6z"), point: ic("M6 10h8M10 6v8", '<circle cx="10" cy="10" r="1.6" fill="currentColor"/>'), fillet: ic("M3 17V9a6 6 0 016-6h8"),
  dim: ic("M3 6v8M17 6v8M3 10h14M5 8l-2 2 2 2M15 8l2 2-2 2"), cons: '<svg viewBox="0 0 20 20"><path d="M3 17L17 3" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2"/><path d="M3 9h6" stroke="currentColor" stroke-width="1.5"/></svg>',
  del: ic("M5 6h10l-1 11H6zM3 6h14M8 6V3h4v3"), select: ic("M5 3l10 7-5 1 3 6-2 1-3-6-3 4z"),
  measure: ic("M3 14L14 3l3 3L6 17zM6 11l2 2M9 8l2 2M12 5l2 2"), mass: ic("M6 6h8l3 11H3zM8 6a2 2 0 014 0"), section: ic("M10 2l7 4v8l-7 4-7-4V6z", '<path d="M10 2v16" stroke="#f08a24" stroke-width="2"/>'),
  eq: ic("M4 7h12M4 13h12", '<text x="14" y="19" font-size="7" fill="currentColor">Σ</text>'),
  topo: ic("M3 16c3-1 3-6 7-6s4 5 7 6M5 6h10", '<circle cx="5" cy="6" r="1.5" fill="currentColor"/><circle cx="15" cy="6" r="1.5" fill="currentColor"/>'),
  drawing: ic("M4 2h9l3 3v13H4zM7 8h6M7 11h6M7 14h3"), car: ic("M2 13h16M4 13l2-5h8l2 5", '<circle cx="6" cy="14.5" r="2" fill="currentColor"/><circle cx="14" cy="14.5" r="2" fill="currentColor"/>'),
  run: '<svg viewBox="0 0 20 20"><path d="M6 4l10 6-10 6z" fill="currentColor"/></svg>',
  step: ic("M4 2h9l3 3v13H4z", '<text x="5" y="15" font-size="6" font-weight="700" fill="currentColor">STEP</text>'), stl: ic("M4 2h9l3 3v13H4z", '<text x="5.5" y="15" font-size="6" font-weight="700" fill="currentColor">STL</text>'),
  obj: ic("M4 2h9l3 3v13H4z", '<text x="5.5" y="15" font-size="6" font-weight="700" fill="currentColor">OBJ</text>'), dxf: ic("M4 2h9l3 3v13H4z", '<text x="5.5" y="15" font-size="6" font-weight="700" fill="currentColor">DXF</text>'),
  file: ic("M4 2h9l3 3v13H4zM13 2v3h3"), open: ic("M2 6h6l2 2h8v9H2z"), save: ic("M3 3h11l3 3v11H3zM6 3v5h7V3M6 17v-5h8v5"), newp: ic("M4 2h9l3 3v13H4zM10 8v6M7 11h6"),
  undo: ic("M7 5L3 9l4 4M3 9h9a5 5 0 010 10H9"), redo: ic("M13 5l4 4-4 4M17 9H8a5 5 0 000 10h3"),
  fit: ic("M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"), normal: ic("M4 15h12M10 15V4M7 7l3-3 3 3"), cube: ic("M10 2l7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8"),
  front: ic("M4 4h12v12H4z"), top: ic("M3 7l7-4 7 4-7 4z"), right: ic("M6 3l8 4v10l-8-4z"),
  rel: (g) => `<svg viewBox="0 0 20 20"><rect x="2.5" y="2.5" width="15" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.3"/><text x="10" y="14.5" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">${g}</text></svg>`,
  rels: ic("M3 3h6v6H3zM11 11h6v6h-6zM9 6h4v5"),
};
const TYPE_ICON = { sketch: "sketch", extrude: "extrude", cut: "cut", revolve: "revolve", revcut: "revcut", hole: "hole", lpattern: "lpat", cpattern: "cpat", mirror: "mirror", plane: "plane" };
const iconOf = (f) => I[TYPE_ICON[f.type === "extrude" && f.mode === "cut" ? "cut" : f.type === "revolve" && f.mode === "cut" ? "revcut" : f.type]] || I.file;
const download = (name, data, type = "application/octet-stream") => { const a = el("a", { href: URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const safe = (s) => String(s || "part").replace(/[^\w.-]+/g, "_");

// ------------------------------------------------------------------ edit modes
const inPart = () => P.app?.store.s.workspace === "part";
const sketches = (upTo = null) => { const fs = P.doc.features; const n = upTo == null ? fs.length : upTo; return fs.slice(0, n).filter((f) => f.type === "sketch"); };
const insertAt = () => P.doc.rollback ?? P.doc.features.length;
const selFeat = () => { const s = P.sel.find((x) => x.kind === "feat"); return s ? feat(s.id) : null; };
const busy = () => !!P.edit;

function setTool(t) {
  if (!editingSketch() && t !== "measure" && t !== "select") return P.app.status("Open a sketch first: select a plane or a flat face, then Sketch", "err");
  P.tool = t; P.draft = null; if (t !== "measure") P.view?.clearMeasure?.();
  emit("tool"); P.app.commandsChanged(); P.view?.drawOverlay();
}
/* Sketch: on the selected plane / face, edit the selected sketch, or ask for a plane. */
function sketchCmd(pending = null) {
  if (editingSketch()) return exitSketch();
  if (P.edit) return;
  const f = selFeat();
  if (f?.type === "sketch" && !pending) return editSketch(f.id);
  const s = P.sel[0];
  const ref = s?.kind === "plane" ? s.id : s?.kind === "face" ? clone(s.plane) : f?.type === "plane" ? f.id : null;
  P.pending = pending;
  if (ref) return newSketch(ref);
  P.edit = { kind: "pickplane", then: (pick) => { const r = pick.kind === "plane" ? pick.id : pick.kind === "face" ? clone(pick.plane) : null; if (r) newSketch(r); else { P.edit = null; emit("edit"); } } };
  P.app.status("Select a plane (Front, Top, Right) or a flat face of the part to sketch on", "");
  emit("edit"); emit("sel"); P.app.commandsChanged();
}
function newSketch(ref) {
  const before = JSON.stringify(P.doc), f = { id: M.fid(), type: "sketch", name: M.nextName(P.doc, "Sketch"), plane: ref, sk: S.newSketch() };
  const at = insertAt();
  commit("Sketch on " + (typeof ref === "string" ? (P.R?.planes[ref]?.name || ref) : "a face"), (d) => { d.features.splice(at, 0, f); if (d.rollback != null) d.rollback++; });
  P.edit = { kind: "sketch", fid: f.id, isNew: true, before };
  P.sel = []; P.tool = P.pending === "hole" ? "point" : "line"; P.draft = null;
  rebuild(); emit("edit"); P.app.commandsChanged();
}
function editSketch(id) {
  P.edit = { kind: "sketch", fid: id, isNew: false, before: JSON.stringify(P.doc) };
  P.sel = []; P.tool = "select"; P.draft = null; rebuild(); emit("edit"); P.app.commandsChanged();
}
function exitSketch(discard = false) {
  const E = P.edit; if (E?.kind !== "sketch") return;
  if (discard) { const cur = JSON.stringify(P.doc); P.edit = null; P.doc = JSON.parse(E.before); commitFrom(cur, "Discard sketch changes"); }
  P.edit = null; P.tool = "select"; P.draft = null; P.sel = discard ? [] : [{ kind: "feat", id: E.fid }];
  rebuild(); emit("edit"); emit("sel"); P.app.commandsChanged();
  const pend = P.pending; P.pending = null;
  if (!discard && pend && feat(E.fid)) startFeature(pend, E.fid);
}
/* Start a feature's PropertyManager with a working copy; the preview follows every change. */
function startFeature(type, sketchId = null) {
  if (editingSketch()) { const id = P.edit.fid; exitSketch(); return startFeature(type, id); }
  if (P.edit) return;
  const sel = selFeat(), sks = sketches(insertAt()), unused = sks.filter((s) => !P.doc.features.some((g) => g.sketch === s.id));
  let sid = sketchId || (sel?.type === "sketch" ? sel.id : null);
  const needs = /^(extrude|cut|revolve|revcut|hole)$/.test(type);
  if (needs && !sid) {
    const pts = type === "hole" ? unused.filter((s) => Object.values(s.sk.ents).some((e) => e.t === "point")) : unused.filter((s) => (P.R?.sketches[s.id]?.loops || []).length);
    sid = pts[pts.length - 1]?.id;
    if (!sid) { P.app.status(type === "hole" ? "Hole Wizard: select the face for the holes, then click the hole centers; ✓ to place them" : "Select a plane or a face to sketch the profile on; ✓ when the sketch is done", ""); return sketchCmd(type); }
  }
  const nm = (b) => M.nextName(P.doc, b);
  const feats = P.sel.filter((s) => s.kind === "feat").map((s) => feat(s.id)).filter((f) => f && /^(extrude|revolve|hole)$/.test(f.type)).map((f) => f.id);
  const lastSolid = [...P.doc.features.slice(0, insertAt())].reverse().find((f) => /^(extrude|revolve|hole)$/.test(f.type));
  const F = {
    extrude: { type: "extrude", name: nm("Boss-Extrude"), sketch: sid, mode: "add", end: "blind", d1: P.doc.units === "in" ? "0.25" : "10", d2: P.doc.units === "in" ? "0.25" : "10", flip: false },
    cut: { type: "extrude", name: nm("Cut-Extrude"), sketch: sid, mode: "cut", end: "through", both: true, d1: P.doc.units === "in" ? "0.125" : "5", flip: false },
    revolve: { type: "revolve", name: nm("Revolve"), sketch: sid, mode: "add", axis: null, angle: "360", flip: false },
    revcut: { type: "revolve", name: nm("Cut-Revolve"), sketch: sid, mode: "cut", axis: null, angle: "360", flip: false },
    hole: { type: "hole", name: nm("Hole"), sketch: sid, std: P.doc.units === "in" ? "inch" : "metric", size: P.doc.units === "in" ? "1/4" : "M6", kind: "simple", fit: "normal", end: "through", depth: P.doc.units === "in" ? "0.5" : "12", flip: false, d: "6", cbD: "11", cbDepth: "6.5", csD: "12" },
    lpattern: { type: "lpattern", name: nm("LPattern"), feats: feats.length ? feats : lastSolid ? [lastSolid.id] : [], dir: "x", flip: false, n: "3", step: P.doc.units === "in" ? "1" : "25" },
    cpattern: { type: "cpattern", name: nm("CirPattern"), feats: feats.length ? feats : lastSolid ? [lastSolid.id] : [], axis: "z", at: [0, 0, 0], n: "6", angle: "360" },
    mirror: { type: "mirror", name: nm("Mirror"), feats: feats.length ? feats : lastSolid ? [lastSolid.id] : [], plane: "right" },
    plane: { type: "plane", name: nm("Plane"), ref: P.sel.find((s) => s.kind === "plane")?.id || (P.sel[0]?.kind === "face" ? clone(P.sel[0].plane) : "front"), offset: P.doc.units === "in" ? "1" : "25", flip: false },
  }[type];
  if (!F) return;
  if (type === "revolve" || type === "revcut") { const sk = feat(sid)?.sk; const cl = sk && Object.entries(sk.ents).find(([, e]) => e.t === "line" && e.cons); F.axis = cl ? cl[0] : "V"; }
  F.id = M.fid();
  P.edit = { kind: "feature", f: F, isNew: true, at: insertAt() };
  rebuild(); emit("edit"); P.app.commandsChanged();
}
function editFeature(id) {
  const f = feat(id); if (!f || P.edit) return;
  if (f.type === "sketch") return editSketch(id);
  P.edit = { kind: "feature", f: clone(f), isNew: false };
  rebuild(); emit("edit"); P.app.commandsChanged();
}
function pmOk() {
  const E = P.edit; if (!E) return;
  if (E.kind === "send") return E.ok?.();
  if (E.kind !== "feature") return;
  const err = P.R?.errors?.[E.f.id]; if (err) { P.app.status(`${E.f.name}: ${err}`, "err"); return; }
  P.edit = null;
  if (E.isNew) commit(E.f.name, (d) => { d.features.splice(E.at, 0, E.f); if (d.rollback != null) d.rollback++; });
  else commit("Edit " + E.f.name, (d) => { const i = d.features.findIndex((g) => g.id === E.f.id); if (i >= 0) d.features[i] = E.f; });
  P.sel = [{ kind: "feat", id: E.f.id }]; rebuild(); emit("edit"); emit("sel"); P.app.commandsChanged();
}
function pmCancel() { if (!P.edit) return; if (P.edit.kind === "sketch") return exitSketch(); P.edit = null; rebuild(); emit("edit"); P.app.commandsChanged(); }
function escape() {
  if (P.draft) { P.draft = null; P.view?.drawOverlay(); return; }
  if (editingSketch() && P.tool !== "select") return setTool("select");
  if (P.edit?.kind === "pickplane") { P.edit = null; P.pending = null; emit("edit"); emit("sel"); P.app.commandsChanged(); return; }
  if (P.tool === "measure") return setTool("select");
  if (P.sel.length) { P.sel = []; emit("sel"); }
}
function deleteSel() {
  const ed = editingSketch();
  if (ed) {
    if (!P.sel.length) return;
    const sel = P.sel.slice(); P.sel = [];
    skCommit("Delete", (sk) => {
      for (const s of sel) {
        if (s.kind === "con") sk.cons = sk.cons.filter((c) => c.id !== s.id);
        else if (s.kind === "ent") S.removeEnt(sk, s.id);
        else if (s.kind === "pt") { if (sk.fillets?.[s.id]) delete sk.fillets[s.id]; else S.removePoint(sk, s.id); }
      }
    });
    emit("sel"); return;
  }
  const f = selFeat(); if (!f || P.edit) return;
  const users = P.doc.features.filter((g) => g.sketch === f.id || (g.feats || []).includes(f.id) || g.ref === f.id || g.plane === f.id);
  const also = f.sketch && P.doc.features.filter((g) => g.sketch === f.sketch).length === 1 ? feat(f.sketch) : null;
  if (!confirm(`Delete ${f.name}${also ? ` and its absorbed ${also.name}` : ""}${users.length ? `? ${users.map((u) => u.name).join(", ")} use${users.length === 1 ? "s" : ""} it and will fail until edited` : "?"} (Undo brings it back.)`)) return;
  commit("Delete " + f.name, (d) => { d.features = d.features.filter((g) => g.id !== f.id && g.id !== also?.id); if (d.rollback != null) d.rollback = Math.min(d.rollback, d.features.length); });
  P.sel = []; emit("sel");
}
function toggleConstruction() {
  const ids = P.sel.filter((s) => s.kind === "ent").map((s) => s.id); if (!ids.length) return;
  skCommit("For construction", (sk) => { for (const id of ids) { const e = sk.ents[id]; if (!e || e.t === "point") continue; if (e.cons) delete e.cons; else e.cons = true; } });
}
function addRelation(kind) {
  const ed = editingSketch(); if (!ed) return;
  const list = S.makeRelation(ed.sk, kind, P.sel); if (!list.length) return;
  const before = JSON.stringify(P.doc), r = S.tryAdd(ed.sk, list);
  if (!r.ok) { P.app.status(`${S.REL_LABEL[kind]}: it would over-define the sketch or cannot be met`, "err"); return; }
  const st = S.status(ed.sk);
  if (st.redundant > 0 && st.state !== "under") P.app.status(`${S.REL_LABEL[kind]} added; the sketch now has redundant relations`, "");
  commitFrom(before, S.REL_LABEL[kind]);
}
const relValid = (kind) => { const ed = editingSketch(); return !!ed && P.sel.length > 0 && S.relationsFor(P.sel, ed.sk).includes(kind); };

// ------------------------------------------------------------------ send and export
const needMesh = () => { if (!P.R?.mesh) { P.app.status("There is no solid yet: sketch a profile and extrude or revolve it", "err"); return false; } return true; };
const matName = () => M.MATERIALS[P.doc.material]?.name || "";
function sendTopology() {
  if (!needMesh()) return;
  if (P.edit) pmCancel();
  saveNow();
  useDesignSpace(P.app, `${P.doc.name} (Part Design)`, [{ positions: P.R.mesh.positions, index: P.R.mesh.index }], "mm");
  P.app.log(`Part Design → Topology: ${P.doc.name} is the design space. Pick the part it is (its pickups and load cases) on the Topology ribbon; its round holes are fitted onto the pickups.`, "ok");
  P.app.workspace("topology");
}
async function sendDrawing() {
  if (!needMesh()) return;
  const w = window.open("", "_blank");
  try {
    const DL = await import("../dw/library.js");
    const wiz = (P.R.holes || []).map((h) => ({ c: h.c, a: h.a, d: h.d, len: h.len }));
    const src = fromMeshes([{ positions: P.R.mesh.positions, index: P.R.mesh.index }], 1, { material: matName(), mass_g: +massG().toFixed(1), part: P.doc.name }, wiz);
    // round holes cut from sketch circles are found on the mesh; a Hole Wizard hole keeps its exact size
    const { findHoles } = await import("./topo/holes.js"), { trianglesMM } = await import("./topo/drawing.js");
    let found = []; try { found = findHoles(trianglesMM(src)).filter((h) => h.d > 0.5); } catch (e) { console.warn("hole finder", e); }
    const near = (h, g) => {   // same axis line and diameter within 5 %
      const dot = h.a[0] * g.a[0] + h.a[1] * g.a[1] + h.a[2] * g.a[2], d = [0, 1, 2].map((k) => h.c[k] - g.c[k]), t = d[0] * g.a[0] + d[1] * g.a[1] + d[2] * g.a[2];
      return Math.abs(Math.abs(dot) - 1) < 1e-3 && Math.hypot(d[0] - t * g.a[0], d[1] - t * g.a[1], d[2] - t * g.a[2]) < 0.05 * g.d && Math.abs(h.d - g.d) < 0.05 * g.d;
    };
    const holes3 = [...wiz, ...found.filter((h) => !wiz.some((g) => near(h, g)))]; src.holes3 = holes3;
    const car = P.app.store.s.car === "ev" ? "CT-17EV" : "CT-17IC";
    const meta = { part: P.doc.name, number: P.doc.number || "", material: matName(), carRev: car, source: "Part Design" };
    let id = P.doc.links?.drawing, old = id ? await DL.getDoc(id).catch(() => null) : null;
    id = await DL.saveDoc(old ? { ...old, src, meta: { ...old.meta, ...meta } } : { name: [P.doc.number, P.doc.name].filter(Boolean).join(" ") || "Part", source: "Part Design", src, meta, edits: {} });
    P.doc.links = { ...(P.doc.links || {}), drawing: id }; saveNow();
    const url = new URL("../../drawings.html", import.meta.url); url.hash = "doc=" + id;
    if (w) w.location.href = url.href; else window.open(url.href, "_blank");
    P.app.log(`Part Design → Drawings: ${P.doc.name}${old ? " (updated; your edits to the drawing are kept)" : ""}, ${holes3.length} round hole${holes3.length === 1 ? "" : "s"} dimensioned (${wiz.length} from the Hole Wizard, exact).`, "ok");
  } catch (e) { w?.close(); P.app.log("Drawing: " + e.message, "err"); P.app.status("Drawing: " + e.message, "err"); }
}
const STEPS = [["frame", "Frame"], ["suspension", "Suspension"], ["powertrain", "Powertrain"], ["aero", "Aero"], ["full", "Full car"]];
function sendCarPM() {
  if (!needMesh()) return;
  if (P.edit) pmCancel();
  const L = prefs.get("part.send." + (P.libId || "x"), { step: "suspension", pos: [0, 0, 300], rot: [0, 0, 0], useMass: true, replaces: 0, up: "y" });
  P.edit = { kind: "send", o: L, ok: () => sendCar(false) };
  emit("edit"); P.app.commandsChanged();
}
async function sendCar(run) {
  const E = P.edit; if (E?.kind !== "send" || !needMesh()) return;
  const o = E.o, s = P.app.store.s;
  prefs.put("part.send." + (P.libId || "x"), o);
  await saveNow();
  const tf = o.up === "z" ? (p) => p : (p) => [p[0], -p[2], p[1]];   // part Y up -> car Z up
  const src = P.R.mesh, pos = new Float32Array(src.positions.length);
  for (let i = 0; i < pos.length; i += 3) { const q = tf([src.positions[i], src.positions[i + 1], src.positions[i + 2]]); pos[i] = q[0]; pos[i + 1] = q[1]; pos[i + 2] = q[2]; }
  const mesh = { positions: pos, index: src.index }, mp = M.massProps(mesh, M.MATERIALS[P.doc.material]?.rho || 2700);
  const rec = { id: P.doc.links?.build || "p" + Date.now().toString(36), name: P.doc.name, file: safe(P.doc.name) + ".stl", step: o.step, car: s.car, units: "mm", buf: M.stlBinary(mesh, P.doc.name),
    density: M.MATERIALS[P.doc.material]?.rho || 2700, material: matName(), volume: mp.volume * 1e-9, centroid: mp.cg.map((x) => x / 1000), native: mp.cg.map((x) => x / 1000),
    pos: o.pos.map((x) => +(x / 1000).toFixed(5)), rot: o.rot.slice(), useMass: !!o.useMass, replaces: +o.replaces || 0, fromPart: P.libId };
  try {
    const id = await addDesignedPart(P.app, rec, [mesh]);
    P.doc.links = { ...(P.doc.links || {}), build: id }; saveNow();
    P.edit = null; emit("edit"); P.app.commandsChanged();
    P.app.log(`Part Design → car (${s.car.toUpperCase()}, ${o.step}): ${P.doc.name}, ${(mp.mass * 1000).toFixed(1)} g${o.useMass ? `, counted in the car's mass (replacing ${(+o.replaces || 0).toFixed(3)} kg)` : ""}. It is in the Build workspace's parts.`, "ok");
    if (run) { P.app.log("Running the lap simulation with the new mass…"); await P.app.runSim(); }
    else P.app.workspace("build");
  } catch (e) { P.app.log("Send to car: " + e.message, "err"); P.app.status("Send to car: " + e.message, "err"); }
}
function exportAs(kind) {
  if (kind === "part") return download(safe(P.doc.name) + ".fsaepart.json", JSON.stringify(P.doc, null, 1), "application/json");
  if (kind === "dxf") {
    const f = editingSketch() || (selFeat()?.type === "sketch" ? selFeat() : null) || feat(P.doc.features.find((g) => g.type === "extrude")?.sketch);
    const s = f && P.R?.sketches[f.id]; if (!s) return P.app.status("DXF: select a sketch (or the extrude whose profile you want)", "err");
    return download(safe(P.doc.name + "_" + f.name) + ".dxf", M.sketchDXF(s.sk), "application/dxf");
  }
  if (!needMesh()) return;
  if (kind === "step") { download(safe(P.doc.name) + ".step", M.stepText(P.R.mesh, P.doc.name), "application/step"); P.app.log(`Exported ${P.doc.name}.step (AP214, mm): flat faces exact, round faces faceted. In SolidWorks: File → Open, then Import Diagnostics if asked.`, "ok"); return; }
  if (kind === "stl") return download(safe(P.doc.name) + ".stl", M.stlBinary(P.R.mesh, P.doc.name), "model/stl");
  if (kind === "obj") return download(safe(P.doc.name) + ".obj", M.objText(P.R.mesh, P.doc.name), "text/plain");
}
function importPartFile() {
  const i = el("input", { type: "file", accept: ".json,.fsaepart" });
  i.onchange = async () => { const f = i.files[0]; if (!f) return; try { const d = JSON.parse(await f.text()); if (d.kind !== "lapsim-part" || !Array.isArray(d.features)) throw new Error("not a Part Design file"); await newDoc(d); P.app.log(`Opened ${f.name}`, "ok"); } catch (e) { P.app.status(`${f.name}: ${e.message}`, "err"); } };
  i.click();
}
function chooseTemplate() {
  const veil = el("div", { class: "pal-veil" }), close = () => veil.remove();
  const box = el("div", { class: "pal pd-new", role: "dialog" }, el("h3", {}, "New part"),
    el("div", { class: "pd-tpls" }, ...Object.entries(M.TEMPLATES).map(([k, T]) => el("button", { class: "pd-tpl", onclick: async () => { close(); await newDoc(T.make()); P.app.log(`New part from the template: ${T.label}`, "ok"); setTimeout(() => P.view?.setView("fit"), 50); } },
      el("b", {}, T.label), el("span", {}, T.note)))),
    el("div", { class: "muted small" }, "Templates are ordinary parts: every dimension is in a sketch or the Equations, so change them to suit."));
  veil.append(box); veil.addEventListener("mousedown", (e) => { if (e.target === veil) close(); }); document.body.append(veil);
}

// ------------------------------------------------------------------ PropertyManager forms
const lenUnit = () => P.doc.units;
function fld(label, ctl, note) { return el("label", { class: "pd-f" }, el("span", { class: "pd-fl" }, label), ctl, note ? el("span", { class: "pd-fn" }, note) : null); }
function exprIn(get, set, o = {}) {
  const v = get(), ev = evaluator(), val = ev(v, o.ang ? "ang" : o.n ? "n" : "len"), shown = Number.isFinite(val) ? (o.ang || o.n ? +val.toFixed(3) : fmtL(val)) : "?";
  const inp = el("input", { class: "pd-in" + (Number.isFinite(val) ? "" : " bad"), value: v ?? "", spellcheck: "false", title: "A number, a unit (0.25in, 6mm) or an equation (=t*2)", onchange: (e) => set(e.target.value.trim()) });
  inp.addEventListener("keydown", (e) => e.stopPropagation());
  return el("div", { class: "pd-pair" }, inp, el("span", { class: "pd-u" }, o.ang ? "°" : o.n ? "" : lenUnit()), /[A-Za-z=]/.test(String(v)) ? el("span", { class: "pd-val" }, "= " + shown) : null);
}
const selIn = (value, opts, set) => el("select", { class: "pd-in", onchange: (e) => set(e.target.value) }, ...opts.map(([v, t]) => el("option", { value: v, selected: String(v) === String(value) || null }, t)));
const chkIn = (value, set, label) => el("label", { class: "pd-chk" }, el("input", { type: "checkbox", checked: !!value || null, onchange: (e) => set(e.target.checked) }), " " + label);
const planeOpts = (upTo) => [["front", "Front Plane"], ["top", "Top Plane"], ["right", "Right Plane"], ...P.doc.features.slice(0, upTo ?? P.doc.features.length).filter((f) => f.type === "plane").map((f) => [f.id, f.name])];
function featFields(f, set, at) {
  const sks = sketches(at).map((s) => [s.id, s.name + ((P.R?.sketches[s.id]?.loops || []).length ? "" : " (no closed region)")]);
  const solids = P.doc.features.slice(0, at).filter((g) => /^(extrude|revolve|hole)$/.test(g.type));
  const featPick = () => el("div", { class: "pd-list" }, solids.length ? solids.map((g) => chkIn((f.feats || []).includes(g.id), (on) => set("feats", on ? [...(f.feats || []), g.id] : (f.feats || []).filter((x) => x !== g.id)), g.name)) : el("span", { class: "muted" }, "No features to repeat yet."));
  const box = [];
  switch (f.type) {
    case "extrude": {
      box.push(fld("Sketch (profile)", selIn(f.sketch, sks, (v) => set("sketch", v))));
      const ends = f.mode === "cut" ? [["blind", "Blind"], ["through", "Through All"], ["mid", "Mid Plane"], ["two", "Two directions"]] : [["blind", "Blind"], ["mid", "Mid Plane"], ["two", "Two directions"]];
      box.push(el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Direction 1"),
        fld("End condition", selIn(f.end, ends, (v) => set("end", v))),
        f.end !== "through" ? fld(f.end === "mid" ? "Total depth" : "Depth", exprIn(() => f.d1, (v) => set("d1", v))) : chkIn(f.both, (v) => set("both", v), "Both sides of the sketch plane"),
        f.end !== "mid" ? chkIn(f.flip, (v) => set("flip", v), "Reverse direction") : null),
        f.end === "two" ? el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Direction 2"), fld("Depth", exprIn(() => f.d2, (v) => set("d2", v)))) : null,
        fld("Result", selIn(f.mode, [["add", "Boss (add material)"], ["cut", "Cut (remove material)"]], (v) => set("mode", v))));
      break;
    }
    case "revolve": {
      const sk = feat(f.sketch)?.sk, axes = [["V", "Sketch vertical axis (through its origin)"], ["H", "Sketch horizontal axis"], ...Object.entries(sk?.ents || {}).filter(([, e]) => e.t === "line").map(([id, e], i) => [id, (e.cons ? "Centerline " : "Line ") + (i + 1)])];
      box.push(fld("Sketch (profile)", selIn(f.sketch, sks, (v) => set("sketch", v))), fld("Axis of revolution", selIn(f.axis || "V", axes, (v) => set("axis", v))),
        fld("Angle", exprIn(() => f.angle, (v) => set("angle", v), { ang: true })), chkIn(f.flip, (v) => set("flip", v), "Reverse direction"),
        fld("Result", selIn(f.mode, [["add", "Boss (add material)"], ["cut", "Cut (remove material)"]], (v) => set("mode", v))));
      break;
    }
    case "hole": {
      const sizes = f.std === "custom" ? [] : Object.keys(M.HOLES[f.std] || {});
      const hs = M.holeSize(f, (x) => evaluator()(x));
      box.push(fld("Positions (sketch points)", selIn(f.sketch, sketches(at).map((s) => [s.id, `${s.name} (${Object.values(s.sk.ents).filter((e) => e.t === "point").length} points)`]), (v) => set("sketch", v))),
        el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Hole type"),
          el("div", { class: "pd-seg" }, ...[["simple", "Hole"], ["cbore", "Counterbore"], ["csk", "Countersink"], ["tap", "Tap drill"]].map(([k, l]) => el("button", { class: f.kind === k ? "on" : null, onclick: () => set("kind", k) }, l))),
          fld("Standard", selIn(f.std, [["inch", "ANSI Inch"], ["metric", "ANSI Metric"]], (v) => { set("std", v); set("size", Object.keys(M.HOLES[v])[2]); })),
          fld("Size", selIn(f.size, [...sizes.map((s) => [s, f.std === "inch" ? s + (s.startsWith("#") ? " screw" : " in") : s]), ["custom", "Custom diameter…"]], (v) => set("size", v))),
          f.size === "custom" ? fld("Diameter", exprIn(() => f.d, (v) => set("d", v))) : f.kind !== "tap" ? fld("Fit", selIn(f.fit || "normal", [["close", "Close"], ["normal", "Normal"], ["loose", "Loose"]], (v) => set("fit", v))) : null,
          f.size === "custom" && f.kind === "cbore" ? [fld("C'bore diameter", exprIn(() => f.cbD, (v) => set("cbD", v))), fld("C'bore depth", exprIn(() => f.cbDepth, (v) => set("cbDepth", v)))] : null,
          f.size === "custom" && f.kind === "csk" ? fld("C'sink diameter", exprIn(() => f.csD, (v) => set("csD", v))) : null,
          el("div", { class: "pd-note" }, `${hs.label}: ⌀${fmtL(hs.d)} ${lenUnit()}` + (hs.cb ? `, c'bore ⌀${fmtL(hs.cb[0])} × ${fmtL(hs.cb[1])} deep` : "") + (hs.cs ? `, c'sink ⌀${fmtL(hs.cs)} × 82°` : ""))),
        el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "End condition"),
          fld("End", selIn(f.end, [["through", "Through All"], ["blind", "Blind"]], (v) => set("end", v))), f.end === "blind" ? fld("Depth", exprIn(() => f.depth, (v) => set("depth", v))) : null,
          chkIn(f.flip, (v) => set("flip", v), "Reverse direction")));
      break;
    }
    case "lpattern":
      box.push(el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Features to pattern"), featPick()),
        el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Direction 1"), fld("Along", selIn(f.dir, [["x", "X axis"], ["y", "Y axis"], ["z", "Z axis"]], (v) => set("dir", v))), chkIn(f.flip, (v) => set("flip", v), "Reverse"),
          fld("Spacing", exprIn(() => f.step, (v) => set("step", v))), fld("Instances", exprIn(() => f.n, (v) => set("n", v), { n: true }))),
        el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Direction 2"), fld("Along", selIn(f.dir2 || "", [["", "None"], ["x", "X axis"], ["y", "Y axis"], ["z", "Z axis"]], (v) => set("dir2", v || null))),
          f.dir2 ? [chkIn(f.flip2, (v) => set("flip2", v), "Reverse"), fld("Spacing", exprIn(() => f.step2 ?? "10", (v) => set("step2", v))), fld("Instances", exprIn(() => f.n2 ?? "2", (v) => set("n2", v), { n: true }))] : null));
      break;
    case "cpattern":
      box.push(el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Features to pattern"), featPick()),
        fld("Axis", selIn(f.axis, [["x", "X axis"], ["y", "Y axis"], ["z", "Z axis"]], (v) => set("axis", v))),
        fld("Through the point", el("div", { class: "pd-pair" }, ...[0, 1, 2].map((i) => el("input", { class: "pd-in sm", value: f.at?.[i] ?? 0, onchange: (e) => { const a = (f.at || [0, 0, 0]).slice(); a[i] = e.target.value; set("at", a); } })), el("span", { class: "pd-u" }, lenUnit()))),
        fld("Instances", exprIn(() => f.n, (v) => set("n", v), { n: true })), fld("Total angle", exprIn(() => f.angle, (v) => set("angle", v), { ang: true }), "360° spaces them equally"));
      break;
    case "mirror":
      box.push(fld("Mirror plane", selIn(f.plane, planeOpts(at), (v) => set("plane", v))), el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, "Features to mirror"), featPick()));
      break;
    case "plane":
      box.push(fld("Offset from", selIn(typeof f.ref === "string" ? f.ref : "face", [...planeOpts(at), ...(typeof f.ref === "object" ? [["face", "The selected face"]] : [])], (v) => v !== "face" && set("ref", v))),
        fld("Distance", exprIn(() => f.offset, (v) => set("offset", v))), chkIn(f.flip, (v) => set("flip", v), "Flip side"));
      break;
  }
  return box.filter((x) => x != null);
}
function pmView() {
  const E = P.edit, box = el("div", { class: "pd-pm" });
  const head = (title, icon, note) => el("div", { class: "pd-pmh" }, el("span", { class: "rb-ico", html: icon }), el("b", {}, title),
    el("span", { class: "spacer" }), el("button", { class: "pd-okb", title: "OK", onclick: pmOk }, "✓"), el("button", { class: "pd-xb", title: "Cancel", onclick: pmCancel }, "✕"), note ? el("div", { class: "pd-pmnote" }, note) : null);
  if (E.kind === "feature") {
    const f = E.f, err = P.R?.errors?.[f.id];
    const set = (k, v) => { f[k] = v; rebuild(); emit("pm"); };
    box.append(head(f.name, iconOf(f)), el("label", { class: "pd-f" }, el("span", { class: "pd-fl" }, "Name"), el("input", { class: "pd-in", value: f.name, onchange: (e) => { f.name = e.target.value || f.name; } })),
      ...featFields(f, set, E.isNew ? E.at : P.doc.features.findIndex((g) => g.id === f.id)), err ? el("div", { class: "pd-err" }, "⚠ " + err) : el("div", { class: "pd-note" }, "The preview shows the result. ✓ (or Enter) to keep it."));
  } else if (E.kind === "sketch") {
    const f = editingSketch(), st = S.status(f.sk);
    box.append(el("div", { class: "pd-pmh" }, el("span", { class: "rb-ico", html: I.sketch }), el("b", {}, f.name), el("span", { class: "spacer" }),
      el("button", { class: "pd-okb", title: "Exit the sketch", onclick: () => exitSketch() }, "✓"), el("button", { class: "pd-xb", title: "Exit and discard its changes", onclick: () => exitSketch(true) }, "✕")));
    box.append(el("div", { class: "pd-state " + (st.state === "full" ? "good" : st.state === "over" ? "bad" : st.state === "redundant" ? "warn" : "under") }, S.STATE_LABEL[st.state] + (st.state === "under" ? ` · ${st.dof} DOF` : "")));
    const t = P.tool;
    if (t === "polygon") box.append(fld("Sides", el("input", { class: "pd-in", type: "number", min: 3, max: 64, value: P.opts.sides, onchange: (e) => { P.opts.sides = +e.target.value || 6; prefs.put("part.opts", P.opts); } })));
    if (t === "fillet") box.append(fld("Fillet radius", el("div", { class: "pd-pair" }, el("input", { class: "pd-in", type: "number", step: "any", value: P.opts.fillet, onchange: (e) => { P.opts.fillet = +e.target.value || 1; prefs.put("part.opts", P.opts); } }), el("span", { class: "pd-u" }, lenUnit()))));
    box.append(chkIn(P.opts.autoRel, (v) => { P.opts.autoRel = v; prefs.put("part.opts", P.opts); }, "Automatic relations (horizontal, vertical, on curve)"),
      chkIn(P.opts.relations, (v) => { P.opts.relations = v; prefs.put("part.opts", P.opts); P.view?.drawOverlay(); }, "Show relations"));
    // selection: properties, Add Relations, existing relations
    const sk = f.sk, g = S.geo(sk);
    if (P.sel.length) {
      const grp = el("div", { class: "pd-grp" }, el("div", { class: "pd-gh" }, `Selected (${P.sel.length})`));
      for (const s of P.sel.slice(0, 6)) {
        if (s.kind === "pt" && sk.pts[s.id]) { const p = sk.pts[s.id]; grp.append(el("div", { class: "pd-row" }, el("span", {}, s.id === "O" ? "Origin" : "Point"), ...["x", "y"].map((k) => el("input", { class: "pd-in sm", value: fmtL(p[k]), disabled: p.fixed || null, onchange: (e) => { const v = evaluator()(e.target.value); if (!Number.isFinite(v)) return; skCommit("Move point", (sk2) => { sk2.pts[s.id][k] = v; S.solve(sk2, { hold: new Set([s.id]) }); }); } })), el("span", { class: "pd-u" }, lenUnit()))); }
        if (s.kind === "ent" && sk.ents[s.id]) { const e = sk.ents[s.id]; grp.append(el("div", { class: "pd-row" }, el("span", {}, (e.cons ? "Construction " : "") + e.t), e.t === "line" ? el("span", { class: "muted" }, "L " + fmtL(hyp2(g.P(e.a), g.P(e.b)))) : e.t === "circle" ? el("span", { class: "muted" }, "⌀ " + fmtL(2 * e.r)) : e.t === "arc" ? el("span", { class: "muted" }, "R " + fmtL(g.radius(s.id))) : null)); }
        if (s.kind === "con") { const c = sk.cons.find((x) => x.id === s.id); if (c) grp.append(el("div", { class: "pd-row" }, el("span", {}, S.REL_LABEL[c.t] || "Dimension " + c.t), S.DIMS.has(c.t) ? chkIn(c.driven, (v) => skCommit(v ? "Driven dimension" : "Driving dimension", (sk2) => { const x = sk2.cons.find((y) => y.id === c.id); if (v) x.driven = true; else delete x.driven; }), "Driven") : null)); }
      }
      const rels = S.relationsFor(P.sel, sk);
      if (rels.length) grp.append(el("div", { class: "pd-gh" }, "Add Relations"), el("div", { class: "pd-rels" }, ...rels.map((k) => el("button", { class: "pd-relb", onclick: () => addRelation(k), title: S.REL_LABEL[k] }, el("span", { html: I.rel(S.REL_GLYPH[k]) }), S.REL_LABEL[k]))));
      const ids = new Set(P.sel.map((s) => s.id)), mine = sk.cons.filter((c) => !S.DIMS.has(c.t) && [c.e, c.f, c.a, c.b, c.p].some((x) => ids.has(x)));
      if (mine.length) grp.append(el("div", { class: "pd-gh" }, "Existing relations"), ...mine.map((c) => el("div", { class: "pd-row" }, el("span", { html: I.rel(S.REL_GLYPH[c.t] || "?") }), el("span", {}, S.REL_LABEL[c.t] || c.t), el("span", { class: "spacer" }),
        el("button", { class: "pd-x", title: "Delete the relation", onclick: () => skCommit("Delete relation", (sk2) => { sk2.cons = sk2.cons.filter((x) => x.id !== c.id); }) }, "✕"))));
      grp.append(el("div", { class: "pd-acts" }, P.sel.some((s) => s.kind === "ent") ? el("button", { class: "btn small", onclick: toggleConstruction }, "For construction") : null, el("button", { class: "btn small", onclick: deleteSel }, "Delete")));
      box.append(grp);
    } else box.append(el("div", { class: "pd-note" }, "Draw with the Sketch tools (ribbon), then fix the shape with relations (select entities: the applicable relations appear here) and Smart Dimension. Black geometry is fully defined, blue can still move. ✓ in the corner exits."));
  } else if (E.kind === "send") {
    const o = E.o, set = (k, v) => { o[k] = v; emit("pm"); };
    const tri = (k, unit) => el("div", { class: "pd-pair" }, ...[0, 1, 2].map((i) => el("input", { class: "pd-in sm", type: "number", step: "any", value: o[k][i], onchange: (e) => { o[k][i] = +e.target.value || 0; } })), el("span", { class: "pd-u" }, unit));
    const mp = M.massProps(P.R.mesh, M.MATERIALS[P.doc.material]?.rho || 2700);
    box.append(el("div", { class: "pd-pmh" }, el("span", { class: "rb-ico", html: I.car }), el("b", {}, "Send to car"), el("span", { class: "spacer" }), el("button", { class: "pd-xb", title: "Cancel", onclick: pmCancel }, "✕")),
      el("div", { class: "pd-note" }, `${P.doc.name}: ${(mp.mass * 1000).toFixed(1)} g of ${matName()}. It goes into the ${P.app.store.s.car.toUpperCase()} car's Build workspace as a part${P.doc.links?.build ? " (it was sent before: that part is updated)" : ""}.`),
      fld("Subsystem (Build step)", selIn(o.step, STEPS, (v) => set("step", v))),
      fld("Part's up axis", selIn(o.up, [["y", "Y (SolidWorks part: Front plane faces forward)"], ["z", "Z (already in car axes)"]], (v) => set("up", v))),
      fld("Position in the car x / y / z", tri("pos", "mm"), "car axes: x forward from the front axle, y left, z up from the ground"), fld("Rotation about x / y / z", tri("rot", "°")),
      chkIn(o.useMass, (v) => set("useMass", v), "Count its mass in the car (mass_no_driver)"),
      o.useMass ? fld("Mass of the part it replaces", el("div", { class: "pd-pair" }, el("input", { class: "pd-in", type: "number", step: "any", value: o.replaces, onchange: (e) => { o.replaces = +e.target.value || 0; } }), el("span", { class: "pd-u" }, "kg")), "already in the car's configured mass (0 if it is new)") : null,
      el("div", { class: "pd-acts" }, el("button", { class: "btn primary", onclick: () => sendCar(false) }, "Send to the car"), el("button", { class: "btn", onclick: () => sendCar(true), title: "Send, then run the full lap simulation with the new mass" }, "Send and run the lap sim")));
  }
  return box;
}
const hyp2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ------------------------------------------------------------------ FeatureManager design tree
function treeView(app) {
  const box = el("div", { class: "pd-tree", role: "tree" });
  const R = P.R, live = P.doc.rollback ?? P.doc.features.length, selIds = new Set(P.sel.filter((s) => s.kind === "feat" || s.kind === "plane").map((s) => s.id));
  const row = (o) => {
    const r = el("div", { class: "pd-tn" + (selIds.has(o.id) ? " on" : "") + (o.off ? " off" : "") + (o.err ? " err" : "") + (o.depth ? " d" + o.depth : ""), role: "treeitem", title: o.title || "", "data-i": o.index ?? "",
      onclick: (e) => { if (o.kind === "plane" || o.kind === "feat") { const s = { kind: o.kind, id: o.id }; P.sel = e.shiftKey || e.ctrlKey || e.metaKey ? [...P.sel.filter((x) => x.id !== o.id), s] : [s]; emit("sel"); } o.click?.(); },
      ondblclick: () => o.kind === "feat" && editFeature(o.id),
      oncontextmenu: (e) => { e.preventDefault(); if (o.menu) menu(e, o.menu()); } },
      o.kids ? el("span", { class: "tw", onclick: (e) => { e.stopPropagation(); const k = "pd.open." + o.id; prefs.put(k, !prefs.get(k, false)); emit("doc"); } }, prefs.get("pd.open." + o.id, false) ? "▾" : "▸") : el("span", { class: "tw" }),
      el("span", { class: "pd-ti", html: o.icon || "" }), el("span", { class: "pd-tl" }, o.label), o.badge ? el("span", { class: "pd-badge " + (o.badgeCls || "") }, o.badge) : null);
    return r;
  };
  box.append(row({ id: "part", label: P.doc.name + (P.saved ? "" : " *"), icon: I.cube, click: () => { P.sel = []; emit("sel"); }, title: "The part: its properties are on the right with nothing selected" }));
  box.append(row({ id: "mat", label: "Material <" + (matName() || "not specified") + ">", icon: I.mass, depth: 1, click: () => { P.sel = []; emit("sel"); } }));
  box.append(row({ id: "origin", label: "Origin", icon: I.point, depth: 1 }));
  for (const [id, nm] of [["front", "Front Plane"], ["top", "Top Plane"], ["right", "Right Plane"]]) box.append(row({ id, kind: "plane", label: nm, icon: I.plane, depth: 1, menu: () => [["Sketch", () => { P.sel = [{ kind: "plane", id }]; sketchCmd(); }], ["Normal To", () => { P.sel = [{ kind: "plane", id }]; P.view?.setView("normal"); }], ["Offset plane…", () => { P.sel = [{ kind: "plane", id }]; startFeature("plane"); }]] }));
  const absorbed = new Set(P.doc.features.filter((f) => f.type === "sketch" && P.doc.features.filter((g) => g.sketch === f.id).length === 1).map((f) => f.id));   // a sketch used by one feature shows under it
  const fRow = (f, i, depth = 1) => {
    const st = R?.sketches[f.id]?.st?.state, pre = f.type === "sketch" ? (st === "under" ? "(-) " : st === "over" ? "(+) " : "") : "";
    const err = R?.errors?.[f.id], warn = R?.warn?.[f.id], off = i >= live || f.suppressed;
    const kids = f.sketch && absorbed.has(f.sketch) ? feat(f.sketch) : null;
    const items = [row({ id: f.id, kind: "feat", index: i, label: pre + f.name, icon: iconOf(f), depth, off, err: !!err, kids: !!kids,
      badge: err ? "⚠" : warn ? "!" : f.suppressed ? "suppressed" : null, badgeCls: err ? "bad" : warn ? "warn" : "", title: err || (warn || []).join("; ") || "",
      menu: () => [["Edit Feature", () => editFeature(f.id)], f.sketch ? ["Edit Sketch", () => editSketch(f.sketch)] : null, f.type === "sketch" ? ["Normal To", () => { P.sel = [{ kind: "feat", id: f.id }]; P.view?.setView("normal"); }] : null,
        f.type === "sketch" ? [f.shown ? "Hide" : "Show", () => commit((f.shown ? "Hide " : "Show ") + f.name, (d) => { const g = d.features.find((x) => x.id === f.id); g.shown = !g.shown; })] : null,
        [f.suppressed ? "Unsuppress" : "Suppress", () => commit((f.suppressed ? "Unsuppress " : "Suppress ") + f.name, (d) => { const g = d.features.find((x) => x.id === f.id); g.suppressed = !g.suppressed; })],
        ["Rename", () => { const n = prompt("Name:", f.name); if (n) commit("Rename " + f.name, (d) => { d.features.find((x) => x.id === f.id).name = n; }); }],
        ["Roll Back to here", () => commit("Roll back", (d) => { d.rollback = i; })], f.type === "sketch" ? ["Export DXF", () => { P.sel = [{ kind: "feat", id: f.id }]; exportAs("dxf"); }] : null,
        ["Delete", () => { P.sel = [{ kind: "feat", id: f.id }]; deleteSel(); }]].filter(Boolean) })];
    if (kids && prefs.get("pd.open." + f.id, false)) items.push(fRow(kids, P.doc.features.indexOf(kids), depth + 1));
    return items;
  };
  P.doc.features.forEach((f, i) => {
    if (i === live) box.append(rollbar(i));
    if (f.type === "sketch" && absorbed.has(f.id)) return;
    box.append(...fRow(f, i).flat());
  });
  if (live >= P.doc.features.length) box.append(rollbar(P.doc.features.length));
  if (!P.doc.features.length) box.append(el("div", { class: "pd-start" },
    el("b", {}, "Start a part"),
    el("ol", {}, el("li", {}, "Select Front, Top or Right Plane (here or in the view)"), el("li", {}, "Sketch (ribbon, Sketch tab): draw the profile, dimension it"), el("li", {}, "Extruded Boss / Revolve (Features tab)"), el("li", {}, "Cuts, Hole Wizard, patterns, mirror"), el("li", {}, "Send & Export: Topology, Drawing, the car")),
    el("button", { class: "btn small primary", onclick: chooseTemplate }, "Or start from an FSAE template…")));
  return box;
}
function rollbar(i) {
  const bar = el("div", { class: "pd-rollbar", title: "Rollback bar: drag it up to see (and insert features at) an earlier state of the part" });
  bar.addEventListener("pointerdown", (e) => {
    bar.setPointerCapture(e.pointerId); bar.classList.add("drag");
    const tree = bar.parentElement; let to = i;
    const mv = (ev) => { const rows = [...tree.querySelectorAll(".pd-tn[data-i]")].filter((r) => r.dataset.i !== ""); to = P.doc.features.length; for (const r of rows) { const b = r.getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { to = +r.dataset.i; break; } } bar.style.transform = `translateY(${ev.clientY - e.clientY}px)`; };
    bar.addEventListener("pointermove", mv);
    bar.addEventListener("pointerup", () => { bar.removeEventListener("pointermove", mv); bar.classList.remove("drag"); bar.style.transform = ""; if (to !== i) commit("Roll back", (d) => { d.rollback = to >= d.features.length ? null : to; }); else emit("doc"); }, { once: true });
  });
  return bar;
}
function menu(e, items) {
  document.querySelector(".pd-menu")?.remove();
  const m = el("div", { class: "pd-menu", style: { left: e.clientX + "px", top: e.clientY + "px" } }, ...items.map(([l, fn]) => el("button", { onclick: () => { m.remove(); fn(); } }, l)));
  document.body.append(m);
  setTimeout(() => document.addEventListener("pointerdown", (ev) => { if (!m.contains(ev.target)) m.remove(); }, { once: true }), 0);
}

// ------------------------------------------------------------------ right-hand panels
function propsView() {
  const box = el("div", { class: "pd-props" }), f = selFeat(), s = P.sel[0];
  if (P.edit?.kind === "feature") { box.append(el("div", { class: "pd-note" }, "Editing " + P.edit.f.name + " in the PropertyManager (left).")); return box; }
  if (f && f.type !== "sketch") {
    const i = P.doc.features.indexOf(f), w = clone(f);
    const set = (k, v) => { commit(`${f.name}: ${k}`, (d) => { d.features[i][k] = v; }); };
    box.append(el("h3", {}, el("span", { class: "rb-ico", html: iconOf(f) }), " " + f.name), ...featFields(w, set, i),
      el("div", { class: "pd-acts" }, el("button", { class: "btn small", onclick: () => editFeature(f.id) }, "Edit Feature…"), f.sketch ? el("button", { class: "btn small", onclick: () => editSketch(f.sketch) }, "Edit Sketch") : null));
    if (P.R?.errors?.[f.id]) box.append(el("div", { class: "pd-err" }, "⚠ " + P.R.errors[f.id]));
    const sk = f.sketch && feat(f.sketch); if (sk) box.append(dimTable(sk));
    return box;
  }
  if (f?.type === "sketch") {
    const st = P.R?.sketches[f.id]?.st;
    box.append(el("h3", {}, el("span", { class: "rb-ico", html: I.sketch }), " " + f.name),
      el("div", { class: "pd-row" }, el("span", {}, "Plane"), el("span", { class: "muted" }, typeof f.plane === "string" ? (P.R?.planes[f.plane]?.name || f.plane) : "a face of the part")),
      st ? el("div", { class: "pd-state " + (st.state === "full" ? "good" : st.state === "over" ? "bad" : "under") }, S.STATE_LABEL[st.state] + (st.state === "under" ? ` · ${st.dof} DOF` : "")) : null,
      dimTable(f), el("div", { class: "pd-acts" }, el("button", { class: "btn small primary", onclick: () => editSketch(f.id) }, "Edit Sketch"), el("button", { class: "btn small", onclick: () => exportAs("dxf") }, "DXF")));
    return box;
  }
  if (s?.kind === "face") {
    const p = s.plane;
    box.append(el("h3", {}, "Face"), el("div", { class: "pd-row" }, el("span", {}, "Normal"), el("span", { class: "muted" }, p.n.map((x) => (+x.toFixed(3)).toString()).join(", "))),
      el("div", { class: "pd-acts" }, el("button", { class: "btn small primary", onclick: () => sketchCmd() }, "Sketch on it"), el("button", { class: "btn small", onclick: () => P.view?.setView("normal") }, "Normal To"), el("button", { class: "btn small", onclick: () => startFeature("plane") }, "Offset plane")));
    return box;
  }
  if (s?.kind === "plane") {
    box.append(el("h3", {}, P.R?.planes[s.id]?.name || s.id), el("div", { class: "pd-acts" }, el("button", { class: "btn small primary", onclick: () => sketchCmd() }, "Sketch"), el("button", { class: "btn small", onclick: () => P.view?.setView("normal") }, "Normal To"), el("button", { class: "btn small", onclick: () => startFeature("plane") }, "Offset plane")));
    return box;
  }
  // the part
  const D = P.doc, set = (k, v, lbl) => commit(lbl || "Part " + k, (d) => { d[k] = v; });
  box.append(el("h3", {}, "Part"),
    fld("Name", el("input", { class: "pd-in", value: D.name, onchange: (e) => set("name", e.target.value || "Part") })),
    fld("Part number", el("input", { class: "pd-in", value: D.number || "", placeholder: "e.g. CT18-SUS-104", onchange: (e) => set("number", e.target.value) })),
    fld("Units", selIn(D.units, [["mm", "MMGS (millimeter)"], ["in", "IPS (inch)"]], (v) => set("units", v, "Units " + v)), "Typed numbers are read in these units; 0.25in or 6mm always works"),
    fld("Material", selIn(D.material, Object.entries(M.MATERIALS).map(([k, m]) => [k, m.name]), (v) => set("material", v, "Material"))),
    fld("Color", el("input", { type: "color", value: D.color || M.MATERIALS[D.material]?.color || "#c9cfd8", onchange: (e) => set("color", e.target.value) })),
    fld("Description", el("textarea", { class: "pd-in", rows: 3, onchange: (e) => set("desc", e.target.value) }, D.desc || "")),
    el("div", { class: "pd-note" }, "Sent to: " + ([D.links?.build && "the car (Build)", D.links?.drawing && "Drawings"].filter(Boolean).join(", ") || "nowhere yet")));
  return box;
}
/* The sketch's dimensions as named values (D1@Sketch1), editable like SolidWorks' dimension list. */
function dimTable(f) {
  const dims = f.sk.cons.filter((c) => S.DIMS.has(c.t)); if (!dims.length) return el("div", { class: "pd-note" }, f.name + " has no dimensions.");
  const t = el("table", { class: "pd-dims" }, el("tr", {}, el("th", {}, "Dimension"), el("th", {}, "Value"), el("th", {}, "")));
  dims.forEach((c, k) => {
    const ang = c.t === "angle", inp = el("input", { class: "pd-in sm", value: c.expr || (ang ? (+c.v).toFixed(2) : fmtL(c.v)), disabled: c.driven || null, onchange: (e) => {
      const txt = e.target.value.trim(), ev = evaluator(), v = ev(txt, ang ? "ang" : "len"); if (!Number.isFinite(v)) return P.app.status(`"${txt}" is not a value`, "err");
      const before = JSON.stringify(P.doc), g = feat(f.id), x = g.sk.cons.find((y) => y.id === c.id); x.v = Math.abs(v); if (/[A-Za-z_=(]/.test(txt.replace(/(mm|in)$/, ""))) x.expr = txt.startsWith("=") ? txt : "=" + txt; else delete x.expr;
      M.applyDimExprs(g.sk, ev); const st = S.solve(g.sk); if (!st.ok) { P.doc = JSON.parse(before); P.app.status("The sketch cannot be solved with that value", "err"); emit("doc"); return; }
      commitFrom(before, `D${k + 1}@${f.name} = ${txt}`);
    } });
    inp.addEventListener("keydown", (e) => e.stopPropagation());
    t.append(el("tr", {}, el("td", {}, `D${k + 1}@${f.name}`, el("small", { class: "muted" }, " " + ({ distance: "distance", hdistance: "horizontal", vdistance: "vertical", length: "length", radius: "radius", diameter: "diameter", angle: "angle", pldist: "to line" }[c.t]))),
      el("td", {}, inp), el("td", { class: "muted" }, ang ? "°" : P.doc.units)));
  });
  return t;
}
function eqView() {
  const box = el("div", { class: "pd-eq" }), ev = evaluator();
  box.append(el("div", { class: "pd-note" }, "Global variables. Use them in any dimension or feature value with =name (e.g. =t*2). car('key') reads the car's current input (SI units, so ×1000 for mm)."));
  const t = el("table", { class: "pd-dims" }, el("tr", {}, el("th", {}, "Name"), el("th", {}, "Expression"), el("th", {}, "Value"), el("th", {}, "")));
  (P.doc.vars || []).forEach((v, i) => {
    const stop = (n) => { n.addEventListener("keydown", (e) => e.stopPropagation()); return n; };
    t.append(el("tr", {}, el("td", {}, stop(el("input", { class: "pd-in sm", value: v.name, onchange: (e) => commit("Equation name", (d) => { d.vars[i].name = e.target.value.trim(); }) }))),
      el("td", {}, stop(el("input", { class: "pd-in", value: v.expr, onchange: (e) => commit(`${v.name} = ${e.target.value}`, (d) => { d.vars[i].expr = e.target.value.trim(); }) }))),
      el("td", { class: Number.isFinite(ev.vars[v.name]) ? "" : "bad" }, Number.isFinite(ev.vars[v.name]) ? fmtL(ev.vars[v.name]) + " " + P.doc.units : "?"),
      el("td", {}, el("button", { class: "pd-x", title: "Delete", onclick: () => commit("Delete " + v.name, (d) => { d.vars.splice(i, 1); }) }, "✕"))));
  });
  box.append(t, el("div", { class: "pd-acts" }, el("button", { class: "btn small", onclick: () => commit("Add equation", (d) => { (d.vars ||= []).push({ name: "v" + ((d.vars?.length || 0) + 1), expr: "10" }); }) }, "+ Variable")));
  const inputs = (P.app.bundle()?.schema.inputs || []).filter((i) => typeof i.value === "number");
  if (inputs.length) {
    const s = el("select", { class: "pd-in" }, el("option", { value: "" }, "Link a car input…"), ...inputs.slice(0, 600).map((i) => el("option", { value: i.key }, `${i.key.replace(/^vehicle:/, "")} = ${fmt(i.value)} ${i.unit || ""}`)));
    s.onchange = () => { const k = s.value; if (!k) return; const nm = k.split(/[.:]/).pop().replace(/\W/g, "_"); commit("Link " + k, (d) => { (d.vars ||= []).push({ name: nm, expr: `car('${k}')${/(_m|track|wheelbase|height)$/.test(k) ? "*1000/" + (P.doc.units === "in" ? 25.4 : 1) : ""}` }); }); s.value = ""; };
    box.append(fld("Car inputs", s, `live: ${carValue("vehicle:geometry.wheelbase") ? "wheelbase " + fmt(carValue("vehicle:geometry.wheelbase")) + " m" : "the current car's values"}`));
  }
  return box;
}
function massView() {
  const box = el("div", { class: "pd-mass" });
  const R = P.R; if (!R?.mesh) { box.append(el("div", { class: "pd-note" }, "No solid yet.")); return box; }
  const m = M.MATERIALS[P.doc.material], mp = M.massProps(R.mesh, m?.rho || 2700), u = P.doc.units, L = (x) => fmtL(x), V3 = (a) => a.map(L).join(", ");
  const kg2 = u === "in" ? 1 / (25.4 * 25.4) : 1, Iu = u === "in" ? "kg·in²" : "kg·mm²";
  const rows = [["Material", m?.name], ["Density", `${m?.rho} kg/m³`], ["Mass", `${(mp.mass * 1000).toFixed(2)} g  (${(mp.mass * 2.20462).toFixed(4)} lb)`], ["Volume", `${fmt(R.volume / U() ** 3)} ${u}³`], ["Surface area", `${fmt(R.area / U() ** 2)} ${u}²`],
    ["Center of mass", `${V3(mp.cg)} ${u}`], ["Bounding box", `${R.bbox.map(V3).join("  →  ")} ${u}`], ["Size", `${R.bbox[1].map((x, i) => L(x - R.bbox[0][i])).join(" × ")} ${u}`],
    ["Ixx, Iyy, Izz (at CoM)", `${[mp.I.Ixx, mp.I.Iyy, mp.I.Izz].map((x) => fmt(x * kg2)).join(", ")} ${Iu}`], ["Ixy, Iyz, Izx", `${[mp.I.Ixy, mp.I.Iyz, mp.I.Izx].map((x) => fmt(x * kg2)).join(", ")} ${Iu}`],
    ["Yield / E", `${m?.yield_MPa} MPa / ${m?.E_GPa} GPa`]];
  box.append(el("table", { class: "pd-dims" }, ...rows.map(([k, v]) => el("tr", {}, el("th", {}, k), el("td", {}, v ?? "–")))));
  return box;
}
async function libView(host) {
  const list = await LIB.listParts().catch(() => []);
  host.replaceChildren(el("div", { class: "pd-acts" }, el("button", { class: "btn small primary", onclick: chooseTemplate }, "New…"), el("button", { class: "btn small", onclick: importPartFile }, "Import file"), el("button", { class: "btn small", onclick: () => exportAs("part") }, "Export file")),
    el("div", { class: "pd-note" }, "Parts kept in this browser. The Drawings page lists them too."),
    ...list.map((r) => el("div", { class: "pd-lib" + (r.id === P.libId ? " on" : ""), onclick: () => r.id !== P.libId && openPart(r.id) },
      el("b", {}, r.name || "Part"), el("small", {}, [r.number, M.MATERIALS[r.material]?.name, r.mass_g ? r.mass_g.toFixed(1) + " g" : null, new Date(r.updated).toLocaleDateString()].filter(Boolean).join(" · ")),
      el("span", { class: "pd-libacts" },
        el("button", { class: "pd-x", title: "Duplicate", onclick: async (e) => { e.stopPropagation(); const full = await LIB.getPart(r.id); const d = { ...full.doc, name: full.doc.name + " (copy)", links: {} }; await newDoc(d); } }, "⧉"),
        el("button", { class: "pd-x", title: "Delete from this browser", onclick: async (e) => { e.stopPropagation(); if (!confirm(`Delete the part “${r.name}” from this browser? This cannot be undone (Export file first to keep a copy).`)) return; await LIB.deletePart(r.id); if (r.id === P.libId) { P.libId = null; } emit("lib"); } }, "✕")))));
}

// ------------------------------------------------------------------ registration
export function registerPartDesign(app) {
  P.app = app;
  const inSk = () => inPart() && !!editingSketch();
  const solidOK = () => inPart() && !(P.edit && P.edit.kind !== "sketch" && P.edit.kind !== "pickplane");
  const tool = (id, label, icon, key, t) => ({ id: "sk." + id, label: "Sketch: " + label, short: label, group: "Sketch", icon, key, run: () => setTool(t), active: () => inSk() && P.tool === t, enabled: inSk });
  commands.register(
    { id: "pd.new", label: "Part: new (blank or an FSAE template)", short: "New", group: "Part", icon: I.newp, run: chooseTemplate, enabled: inPart },
    { id: "pd.save", label: "Part: save in this browser", short: "Save", group: "Part", icon: I.save, key: "Mod+S", run: async () => { await saveNow(); P.app.status(`${P.doc.name} saved in this browser`, "ok"); emit("doc"); }, enabled: inPart },
    { id: "pd.import", label: "Part: open a part file (.fsaepart.json)", short: "Open file", group: "Part", icon: I.open, run: importPartFile, enabled: inPart },
    { id: "pd.sketch", label: "Sketch (on the selected plane or face; edit the selected sketch; exit the sketch)", short: "Sketch", group: "Sketch", icon: I.sketch, run: () => sketchCmd(), active: inSk, enabled: () => inPart() && (!P.edit || P.edit.kind === "sketch") },
    { id: "pd.sketch.exit", label: "Exit sketch", short: "Exit Sketch", group: "Sketch", icon: I.exit, run: () => exitSketch(), enabled: inSk },
    { id: "pd.sketch.discard", label: "Exit sketch and discard its changes", group: "Sketch", run: () => exitSketch(true), enabled: inSk, palette: false },
    { id: "pd.extrude", label: "Extruded Boss/Base", short: "Extruded Boss", group: "Features", icon: I.extrude, run: () => startFeature("extrude"), enabled: solidOK },
    { id: "pd.revolve", label: "Revolved Boss/Base", short: "Revolved Boss", group: "Features", icon: I.revolve, run: () => startFeature("revolve"), enabled: solidOK },
    { id: "pd.cut", label: "Extruded Cut", short: "Extruded Cut", group: "Features", icon: I.cut, run: () => startFeature("cut"), enabled: solidOK },
    { id: "pd.revcut", label: "Revolved Cut", short: "Revolved Cut", group: "Features", icon: I.revcut, run: () => startFeature("revcut"), enabled: solidOK },
    { id: "pd.hole", label: "Hole Wizard (clearance, tap drill, counterbore, countersink; inch and metric)", short: "Hole Wizard", group: "Features", icon: I.hole, run: () => startFeature("hole"), enabled: solidOK },
    { id: "pd.lpattern", label: "Linear Pattern", short: "Linear Pattern", group: "Features", icon: I.lpat, run: () => startFeature("lpattern"), enabled: () => solidOK() && !editingSketch() },
    { id: "pd.cpattern", label: "Circular Pattern", short: "Circular Pattern", group: "Features", icon: I.cpat, run: () => startFeature("cpattern"), enabled: () => solidOK() && !editingSketch() },
    { id: "pd.mirror", label: "Mirror", short: "Mirror", group: "Features", icon: I.mirror, run: () => startFeature("mirror"), enabled: () => solidOK() && !editingSketch() },
    { id: "pd.plane", label: "Reference plane (offset from a plane or face)", short: "Plane", group: "Features", icon: I.plane, run: () => startFeature("plane"), enabled: () => solidOK() && !editingSketch() },
    { id: "pd.pm.ok", label: "OK (PropertyManager)", group: "Part", run: pmOk, enabled: () => inPart() && (P.edit?.kind === "feature" || P.edit?.kind === "send"), key: "Enter", palette: false },
    { id: "pd.pm.cancel", label: "Cancel (PropertyManager)", group: "Part", run: pmCancel, enabled: () => inPart() && !!P.edit && P.edit.kind !== "sketch", palette: false },
    { id: "pd.escape", label: "Escape", group: "Part", run: escape, enabled: inPart, key: "Escape", palette: false },
    { id: "pd.delete", label: "Delete the selection", short: "Delete", group: "Edit", icon: I.del, run: deleteSel, enabled: () => inPart() && P.sel.length > 0, key: "Delete" },
    { id: "pd.delete2", label: "Delete the selection", group: "Edit", run: deleteSel, enabled: () => inPart() && P.sel.length > 0, key: "Backspace", palette: false },
    tool("select", "Select", I.select, null, "select"), tool("line", "Line", I.line, "L", "line"), tool("centerline", "Centerline", I.cline, null, "centerline"),
    tool("rect", "Corner Rectangle", I.rect, "R", "rect"), tool("crect", "Center Rectangle", I.crect, null, "crect"), tool("circle", "Circle", I.circle, "C", "circle"),
    tool("arc", "Centerpoint Arc", I.arc, "A", "arc"), tool("slot", "Straight Slot", I.slot, null, "slot"), tool("polygon", "Polygon", I.poly, null, "polygon"), tool("point", "Point", I.point, "P", "point"),
    tool("fillet", "Sketch Fillet", I.fillet, null, "fillet"), tool("dim", "Smart Dimension", I.dim, "D", "dim"),
    { id: "sk.construction", label: "Sketch: for construction (toggle)", short: "Construction", group: "Sketch", icon: I.cons, run: toggleConstruction, enabled: () => inSk() && P.sel.some((s) => s.kind === "ent") },
    ...Object.keys(S.REL_LABEL).map((k) => ({ id: "sk.rel." + k, label: "Add relation: " + S.REL_LABEL[k], short: S.REL_LABEL[k], group: "Relations", icon: I.rel(S.REL_GLYPH[k]), run: () => addRelation(k), enabled: () => relValid(k) })),
    { id: "pd.measure", label: "Measure (two points on the part)", short: "Measure", group: "Evaluate", icon: I.measure, run: () => setTool(P.tool === "measure" ? "select" : "measure"), active: () => inPart() && P.tool === "measure", enabled: () => inPart() && !editingSketch() },
    { id: "pd.massprops", label: "Mass Properties", short: "Mass Properties", group: "Evaluate", icon: I.mass, run: () => { const R = P.R; if (!R?.mesh) return; const mp = M.massProps(R.mesh, M.MATERIALS[P.doc.material]?.rho || 2700); P.app.log(`Mass properties of ${P.doc.name}: ${(mp.mass * 1000).toFixed(2)} g, volume ${fmt(R.volume / U() ** 3)} ${P.doc.units}³, center of mass ${mp.cg.map((x) => fmtL(x)).join(", ")} ${P.doc.units}`, "ok"); }, enabled: inPart },
    { id: "pd.section", label: "Section view (toggle; plane through the part's middle)", short: "Section View", group: "Evaluate", icon: I.section, run: () => { const b = P.R?.bbox; P.display.section = P.display.section ? null : { axis: "z", at: b ? (b[0][2] + b[1][2]) / 2 : 0 }; emit("display"); P.app.commandsChanged(); }, active: () => !!P.display.section, enabled: inPart },
    { id: "pd.equations", label: "Equations (global variables)", short: "Equations", group: "Evaluate", icon: I.eq, run: () => document.querySelector('.dock-tab[data-id="pdeq"]')?.click(), enabled: inPart },
    { id: "pd.toTopology", label: "Send to Topology (the part becomes the design space)", short: "To Topology", group: "Send", icon: I.topo, run: sendTopology, enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.toDrawing", label: "Send to Drawings (machining drawing with the Hole Wizard holes)", short: "To Drawing", group: "Send", icon: I.drawing, run: sendDrawing, enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.toCar", label: "Send to the car (Build workspace part; its mass in the lap sim)", short: "To Car", group: "Send", icon: I.car, run: sendCarPM, enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.exportSTEP", label: "Export STEP (AP214, mm)", short: "STEP", group: "Export", icon: I.step, run: () => exportAs("step"), enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.exportSTL", label: "Export STL (mm)", short: "STL", group: "Export", icon: I.stl, run: () => exportAs("stl"), enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.exportOBJ", label: "Export OBJ (mm)", short: "OBJ", group: "Export", icon: I.obj, run: () => exportAs("obj"), enabled: () => inPart() && !!P.R?.mesh },
    { id: "pd.exportDXF", label: "Export the selected sketch as DXF (water-jet, laser, SolidWorks)", short: "Sketch DXF", group: "Export", icon: I.dxf, run: () => exportAs("dxf"), enabled: inPart },
    { id: "pd.exportPart", label: "Export the part file (.fsaepart.json: features, sketches, equations)", short: "Part file", group: "Export", icon: I.file, run: () => exportAs("part"), enabled: inPart },
    ...[["front", "Front", "Mod+1", I.front], ["back", "Back", "Mod+2", I.front], ["left", "Left", "Mod+3", I.right], ["right", "Right", "Mod+4", I.right], ["top", "Top", "Mod+5", I.top], ["bottom", "Bottom", "Mod+6", I.top], ["iso", "Isometric", "Mod+7", I.cube]]
      .map(([v, l, k, icn]) => ({ id: "pd.view." + v, label: `Part view: ${l}`, short: l, group: "View", icon: icn, key: k, run: () => P.view?.setView(v), enabled: () => inPart() && !!P.view })),
    { id: "pd.view.normal", label: "Part view: Normal To", short: "Normal To", group: "View", icon: I.normal, key: "Mod+8", run: () => P.view?.setView("normal"), enabled: () => inPart() && !!P.view },
    { id: "pd.view.fit", label: "Part view: Zoom to fit", short: "Fit", group: "View", icon: I.fit, key: "F", run: () => P.view?.setView("fit"), enabled: () => inPart() && !!P.view },
    { id: "pd.show.planes", label: "Show / hide planes", short: "Planes", group: "View", icon: I.plane, run: () => { P.display.planes = !P.display.planes; prefs.put("part.display", { ...P.display, section: null }); emit("display"); P.app.commandsChanged(); }, active: () => P.display.planes, enabled: inPart },
    { id: "pd.show.sketches", label: "Show / hide sketches", short: "Sketches", group: "View", icon: I.sketch, run: () => { P.display.sketches = !P.display.sketches; prefs.put("part.display", { ...P.display, section: null }); emit("display"); P.app.commandsChanged(); }, active: () => P.display.sketches, enabled: inPart },
  );
  on((w) => { if (w === "edit" || w === "regen" || w === "doc") app.commandsChanged(); });
  on((w) => { if (w === "editfeat") { const f = selFeat(); if (f) editFeature(f.id); } });
  // the last part opened (or a blank one)
  (async () => { if (P.libId && await openPart(P.libId).catch(() => false)) return; P.libId = null; rebuild(); })();
  window.addEventListener("beforeunload", () => { saveNow(); });
}

panels.register(
  { id: "pdtree", title: "FeatureManager", mount(host, app) {
    const draw = () => { host.replaceChildren(el("div", { class: "pd-left" }, P.edit && P.edit.kind !== "pickplane" ? pmView() : null, treeView(app))); };
    const off = on((w) => { if (w !== "tool" || editingSketch()) draw(); });
    draw();
    return { update: (keys) => { if (keys.includes("car") || keys.includes("bundle")) draw(); }, dispose: off };
  } },
  { id: "pdview", title: "Graphics", mount(host, app) { const v = (P.view = new PartView(host, app)); return { resize: () => v.resize(), dispose: () => { v.dispose(); if (P.view === v) P.view = null; } }; } },
  { id: "pdprops", title: "Properties", mount(host) { const draw = () => host.replaceChildren(propsView()); const off = on((w) => w !== "tool" && draw()); draw(); return { dispose: off }; } },
  { id: "pdeq", title: "Equations", mount(host, app) { const draw = () => host.replaceChildren(eqView()); const off = on((w) => (w === "doc" || w === "regen") && draw()); draw(); return { update: (k) => (k.includes("overrides") || k.includes("bundle")) && draw(), dispose: off }; } },
  { id: "pdmass", title: "Mass", mount(host) { const draw = () => host.replaceChildren(massView()); const off = on((w) => w === "regen" && draw()); draw(); return { dispose: off }; } },
  { id: "pdlib", title: "Parts", mount(host) { const draw = () => libView(host); const off = on((w) => (w === "lib" || w === "doc") && draw()); draw(); return { dispose: off }; } },
);

workspaces.register({
  id: "part", label: "Part Design",
  ribbon: [
    { tab: "Features", groups: [
      { label: "Part", commands: ["pd.new", "pd.save", "pd.import"] },
      { label: "Sketch", commands: ["pd.sketch"] },
      { label: "Boss / Base", commands: ["pd.extrude", "pd.revolve"] },
      { label: "Cut", commands: ["pd.cut", "pd.revcut", "pd.hole"] },
      { label: "Pattern", commands: ["pd.lpattern", "pd.cpattern", "pd.mirror"] },
      { label: "Reference", commands: ["pd.plane"] },
      { label: "Edit", commands: ["edit.undo", "edit.redo"] }] },
    { tab: "Sketch", groups: [
      { label: "Sketch", commands: ["pd.sketch", "sk.select"] },
      { label: "Draw", commands: ["sk.line", "sk.centerline", "sk.rect", "sk.crect", "sk.circle", "sk.arc", "sk.slot", "sk.polygon", "sk.point", "sk.fillet"] },
      { label: "Dimension", commands: ["sk.dim"] },
      { label: "Relations", commands: ["sk.rel.horizontal", "sk.rel.vertical", "sk.rel.coincident", "sk.rel.parallel", "sk.rel.perpendicular", "sk.rel.equal", "sk.rel.tangent", "sk.rel.concentric", "sk.rel.midpoint", "sk.rel.fix"] },
      { label: "Edit", commands: ["sk.construction", "pd.delete", "edit.undo", "edit.redo"] }] },
    { tab: "Evaluate", groups: [{ label: "Evaluate", commands: ["pd.measure", "pd.massprops", "pd.section", "pd.equations"] }] },
    { tab: "Send & Export", groups: [
      { label: "Send to the lap sim", commands: ["pd.toTopology", "pd.toDrawing", "pd.toCar", "sim.run"] },
      { label: "Export", commands: ["pd.exportSTEP", "pd.exportSTL", "pd.exportOBJ", "pd.exportDXF", "pd.exportPart"] }] },
    { tab: "View", groups: [
      { label: "Orientation", commands: ["pd.view.front", "pd.view.top", "pd.view.right", "pd.view.iso", "pd.view.normal", "pd.view.fit"] },
      { label: "Display", commands: ["pd.show.planes", "pd.show.sketches", "pd.section"] }] },
  ],
  regions: { left: ["pdtree", "pdlib"], center: ["pdview"], right: ["pdprops", "pdeq", "pdmass"], bottom: ["messages"] },
  sizes: { left: 300, right: 310, bottom: 110 },
});
