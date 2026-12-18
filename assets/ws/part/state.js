/* Part Design: the open part, its regeneration, selection and edit mode, shared by the view, the panels and the
   commands. Every change to the part goes through commit(), one undoable step on the workspace's Undo / Redo. */
import * as S from "./sketch.js";
import * as M from "./model.js";
import { kernel } from "./kernel.js";
import * as LIB from "./library.js";
import { prefs } from "../core/store.js";

export const P = {
  app: null, K: null, doc: M.newPart(), libId: prefs.get("part.open", null),
  R: null,                 // the last regeneration (no kernel objects): mesh, planes, sketches, holes, errors, warn, volume…
  sel: [],                 // [{kind: "feat"|"plane"|"face"|"pt"|"ent"|"con", id, ...}]
  edit: null,              // {kind: "sketch", fid, isNew, before, holeNext?} | {kind: "feature", f, isNew, before, at} | {kind: "send"} | {kind: "pickplane", then}
  tool: "select", draft: null, pending: null, view: null, opts: prefs.get("part.opts", { sides: 6, fillet: 3, autoRel: true, relations: true }),
  display: prefs.get("part.display", { edges: true, planes: true, sketches: true, section: null, style: "shaded" }),
  bus: new EventTarget(), saved: true, loading: null,
};
export const emit = (what) => P.bus.dispatchEvent(new CustomEvent("c", { detail: what }));
export const on = (fn) => { const h = (e) => fn(e.detail); P.bus.addEventListener("c", h); return () => P.bus.removeEventListener("c", h); };
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const U = () => M.UNIT_MM[P.doc.units] || 1;
export const fmtL = (mm, d) => { const v = mm / U(); return (+v.toFixed(d ?? (P.doc.units === "in" ? 4 : 2))).toString(); };
export const unitLabel = () => P.doc.units;

/* A car input's value, for equations: car("vehicle:geometry.track_front"). */
export function carValue(key) {
  const app = P.app, s = app?.store.s; if (!s) return NaN;
  const ov = s.overrides[s.car] || {}; if (key in ov) return +ov[key];
  const inp = app.bundle()?.schema.inputs.find((i) => i.key === key); return inp ? +inp.value : NaN;
}
export const evaluator = () => M.evaluator(P.doc, carValue);

// ------------------------------------------------------------------ regeneration
export const feat = (id) => P.doc.features.find((f) => f.id === id);
export const editingSketch = () => (P.edit?.kind === "sketch" ? feat(P.edit.fid) : null);
export async function ready() {
  if (P.K) return P.K;
  P.app?.status("Loading the solid kernel…", "busy");
  P.K = await kernel();
  return P.K;
}
let rebuildT = 0;
/* Rebuild the solid. While a sketch is edited, the features after it are rolled back (as SolidWorks does); while a
   feature is edited, its working copy is previewed in its place. */
export function rebuild(now = false) {
  clearTimeout(rebuildT);
  if (!now) { rebuildT = setTimeout(() => rebuild(true), 30); return; }
  if (!P.K) { ready().then(() => rebuild(true)).catch((e) => { P.app?.log("Part Design: " + e.message, "err"); P.app?.status(e.message, "err"); }); return; }
  const doc = P.doc, opts = { carValue };
  let d = doc;
  const E = P.edit;
  if (E?.kind === "sketch") { const i = doc.features.findIndex((f) => f.id === E.fid); d = { ...doc, rollback: i + 1 }; }
  if (E?.kind === "feature") {
    if (E.isNew) { opts.extra = E.f; opts.extraAt = E.at; } else opts.override = { [E.f.id]: E.f };
  }
  let R;
  try { R = M.regen(d, P.K, opts); }
  catch (e) { P.app?.log("Part Design: rebuild failed: " + e.message, "err"); return; }
  const keep = { mesh: R.mesh, planes: R.planes, sketches: R.sketches, holes: R.holes, errors: R.errors, warn: R.warn, volume: R.volume, area: R.area, bbox: R.bbox, order: R.order,
    tools: {} };
  // the edited feature's own solid, for the yellow preview
  if (E?.kind === "feature" && R.tools[E.f.id]) keep.tools[E.f.id] = R.tools[E.f.id].map((t) => ({ mode: t.mode, mesh: M.meshOf(t.m) }));
  R.dispose();
  P.R = keep;
  const errs = Object.entries(keep.errors).filter(([id]) => id !== "_body");
  if (errs.length) P.app?.status(`Rebuild: ${errs.map(([id, m]) => `${(feat(id) || E?.f)?.name || id}: ${m}`).join("; ")}`, "err");
  else if (!E) P.app?.status(`${doc.name}: ${keep.volume ? `${(keep.volume / 1000).toFixed(2)} cm³, ${massG().toFixed(1)} g of ${M.MATERIALS[doc.material]?.name || "?"}` : "no solid yet"}`, "ok");
  emit("regen");
}
export const massG = () => (P.R?.volume || 0) * 1e-9 * (M.MATERIALS[P.doc.material]?.rho || 2700) * 1000;

// ------------------------------------------------------------------ undoable changes
/* Change the part: fn(doc) edits it in place; one step on Undo / Redo. */
export function commit(label, fn) {
  const before = JSON.stringify(P.doc);
  fn(P.doc);
  commitFrom(before, label);
}
export function commitFrom(before, label) {
  const after = JSON.stringify(P.doc);
  if (before === after) return false;
  const apply = (json) => { P.doc = JSON.parse(json); afterChange(); };
  P.app.store.exec({ label: "Part: " + label, keys: ["part"], do: () => apply(after), undo: () => apply(before) });
  return true;
}
function afterChange() {
  if (P.edit?.kind === "sketch" && !feat(P.edit.fid)) P.edit = null;            // undone past the sketch's creation
  if (P.edit?.kind === "feature" && !P.edit.isNew && !feat(P.edit.f.id)) P.edit = null;
  P.sel = P.sel.filter((s) => (s.kind === "feat" ? feat(s.id) : true));
  P.saved = false; scheduleSave();
  rebuild(); emit("doc");
}
/* Change the open sketch: solve it after. */
export function skCommit(label, fn) {
  const f = editingSketch(); if (!f) return;
  const before = JSON.stringify(P.doc);
  fn(f.sk);
  M.applyDimExprs(f.sk, evaluator()); S.solve(f.sk);
  return commitFrom(before, label);
}

// ------------------------------------------------------------------ the library (autosave)
let saveT = 0;
export function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(saveNow, 800); }
export async function saveNow(extra = {}) {
  clearTimeout(saveT);
  if (!P.doc.features.length && !P.libId) return;
  const rec = { id: P.libId, name: P.doc.name, number: P.doc.number, doc: P.doc, material: P.doc.material, mass_g: +massG().toFixed(2), holes: P.R?.holes || [], ...extra };
  if (P.R?.mesh) { const { stlBinary } = M; rec.mesh = { stl: stlBinary(P.R.mesh, P.doc.name) }; }
  try { P.libId = await LIB.savePart(rec); prefs.put("part.open", P.libId); P.saved = true; emit("lib"); }
  catch (e) { P.app?.log("Part Design: could not save the part in this browser: " + e.message, "err"); }
}
/* Undo / Redo steps of the part that is closing must not land on the next one. */
const dropHistory = () => { const st = P.app?.store; if (!st) return; const keep = (c) => !String(c.label).startsWith("Part: "); st.past = st.past.filter(keep); st.future = st.future.filter(keep); };
export async function openPart(id) {
  const r = await LIB.getPart(id); if (!r) return false;
  await saveNow(); dropHistory();
  P.doc = r.doc; P.libId = r.id; prefs.put("part.open", r.id); P.edit = null; P.sel = []; P.tool = "select"; P.saved = true;
  rebuild(); emit("doc"); emit("lib");
  return true;
}
export async function newDoc(doc) {
  await saveNow(); dropHistory();
  P.doc = doc; P.libId = null; P.edit = null; P.sel = []; P.tool = "select";
  await saveNow(); rebuild(); emit("doc"); emit("lib");
}
