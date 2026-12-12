/* Composite layups: the team's carbon fabrics and cores, and the resin and process they are laid up with. Shared by the
   site (wing skins, endplates, topology studio; index.html exposes it as window.COMPOSITE) and the workspace (part
   densities, topology). The resin choice is kept in this browser (localStorage "lapsim.resin") and applies everywhere.

   A laminate's fibre volume follows from its resin content by weight; stiffness and the strength allowable scale with
   fibre volume from reference values at 50 % fibre volume in a laminating epoxy, then by the resin's factor. Typical
   figures for planning: put in your coupon or supplier values before you build. No dependencies, no DOM. */

export const FIBRE_RHO = 1780;   // kg/m³, standard-modulus carbon (T300 / AS4 class)
export const REF_VF = 0.5;

export const RESINS = {
  "iso-polyester": { name: "Isophthalic polyester tooling resin (Composite Envisions) + MEKP", short: "iso polyester", rho: 1200, kE: 0.95, kS: 0.75,
    note: "Catalysed with MEKP (DDM-9 or an equivalent MEKP hardener), typically 1 to 2 % by weight: follow the can for your shop temperature. Sold as a tooling (mould) resin; it bonds to carbon less well than epoxy, hence the lower strength factor." },
  "epoxy": { name: "Laminating epoxy (reference)", short: "epoxy", rho: 1150, kE: 1.0, kS: 1.0,
    note: "The reference the laminate values are given for." },
};
/* Epocast 1638-1 A/B (part B is its hardener) is a syntactic edge filler and insert potting compound for honeycomb, not
   a laminating resin, so it is not a choice here: it adds mass at inserts and closed-out edges only. */
export const POTTING = { name: "Huntsman Epocast 1638-1 A/B (mix 100 : 13 by weight)", use: "edge close-out and insert potting in honeycomb panels" };

export const PROCESSES = {
  hand: { name: "Hand layup, no bag (about 55 % resin by weight)", w: 0.55 },
  bag: { name: "Vacuum bagged wet layup (about 45 % resin)", w: 0.45 },
  infusion: { name: "Resin infusion (about 38 % resin)", w: 0.38 },
};
export const DEFAULT_RESIN = { resin: "iso-polyester", process: "bag" };

/* Fabrics: dry areal weight [g/m²] and, as a quasi-isotropic laminate at REF_VF in epoxy, in-plane modulus [GPa] and
   design allowable [MPa]. topo is the topology library's key. */
export const FABRICS = {
  primetex: { name: "Hexcel Primetex 48192 spread-tow plain weave 12K", short: "Primetex 48192 spread-tow 12K", gsm: 192, E: 45, S: 330, topo: "cf-primetex-qi", from: "Composite Envisions" },
  "8hs": { name: "Carbon 8-harness satin 3K 370 g/m²", short: "8-harness satin 3K", gsm: 370, E: 46, S: 340, topo: "cf-8hs-qi", from: "Composite Envisions" },
  twill: { name: "Carbon 3K 2x2 twill, 50 in", short: "Soller 3K 2x2 twill", gsm: 193, E: 44, S: 320, topo: "cf-twill-qi", from: "Soller Composites" },
  triax: { name: "Carbon 3K 0/+60/-60 triaxial twill", short: "Soller 3K 0/+60/-60 triaxial", gsm: 272, E: 41, S: 300, topo: "cf-triax", from: "Soller Composites",
    check: "areal weight assumed (272 g/m², a comparable triaxial): put in Soller's figure" },
};
/* Cores: kg/m² as laid in, and thickness [mm]. Soric XF takes up its own resin (Lantor datasheet: 3 mm, 180 g/m² dry
   + 1.4 kg/m² resin); Nomex honeycomb 1/4" at 3 lb/ft³ (48 kg/m³). */
export const CORES = {
  nomex: { name: "Nomex honeycomb 1/4\" (Composite Envisions)", short: "Nomex 1/4\"", kg: 0.048 * 6.35, mm: 6.35 },
  soric: { name: "Lantor Soric XF 3 mm (Fibreglast)", short: "Soric XF 3 mm", kg: 0.18 + 1.4, mm: 3.0 },
};

const KEY = "lapsim.resin";
const store = () => { try { return globalThis.localStorage || null; } catch (e) { return null; } };
export function getResin() {
  let r = null; try { r = JSON.parse(store()?.getItem(KEY) || "null"); } catch (e) { r = null; }
  r = Object.assign({}, DEFAULT_RESIN, r || {});
  if (!RESINS[r.resin]) r.resin = DEFAULT_RESIN.resin;
  if (!PROCESSES[r.process]) r.process = DEFAULT_RESIN.process;
  return r;
}
export function setResin(patch) {
  const r = Object.assign(getResin(), patch); store()?.setItem(KEY, JSON.stringify(r));
  try { globalThis.dispatchEvent?.(new CustomEvent("lapsim:resin", { detail: r })); } catch (e) { /* no DOM */ }
  return r;
}

/* The laminate for a resin choice: resin weight fraction, fibre volume, density, and the property factors. */
export function laminate(sel = getResin()) {
  const res = RESINS[sel.resin], w = PROCESSES[sel.process].w, vf_ = (1 - w) / FIBRE_RHO, vr = w / res.rho;
  const Vf = vf_ / (vf_ + vr), rho = 1 / ((1 - w) / FIBRE_RHO + w / res.rho);
  return { resin: res, process: PROCESSES[sel.process], w, Vf, rho: Math.round(rho), kE: res.kE * Vf / REF_VF, kS: res.kS * Vf / REF_VF,
    label: `${res.short}, ${Math.round(100 * w)} % resin` };
}
/* kg/m² of one cured ply of a fabric. */
export const plyKg = (fabric, lam = laminate()) => FABRICS[fabric].gsm / 1000 / (1 - lam.w);

/* Wing skins: id -> {name, plies: [[fabric, n]], core, kg (fixed, not resin dependent)}. "base" is the car as built. */
const SKIN_DEFS = {
  base: { name: "Car as built", kg: 1.0 },
  "primetex-3": { plies: [["primetex", 3]] },
  "primetex-2-nomex": { plies: [["primetex", 2]], core: "nomex" },
  "8hs-2": { plies: [["8hs", 2]] },
  "8hs-2-nomex": { plies: [["8hs", 2]], core: "nomex" },
  "twill-3": { plies: [["twill", 3]] },
  "twill-2-nomex": { plies: [["twill", 2]], core: "nomex" },
  "twill-2-soric": { plies: [["twill", 2]], core: "soric" },
  "triax-2": { plies: [["triax", 2]] },
  "glass-3": { name: "Fibreglass, 3 plies", kg: 1.9 },
  "al-0.8": { name: "Aluminium sheet 0.8 mm", kg: 2.2 },
};
export function skins(lam = laminate()) {
  const out = {};
  for (const [id, d] of Object.entries(SKIN_DEFS)) {
    if (d.kg != null) { out[id] = { name: d.name, kg: d.kg }; continue; }
    const kg = d.plies.reduce((t, [f, n]) => t + n * plyKg(f, lam), 0) + (d.core ? CORES[d.core].kg : 0);
    const name = d.plies.map(([f, n]) => `${FABRICS[f].short} ${FABRICS[f].gsm} g/m², ${n} plies`).join(" + ") + (d.core ? ` on ${CORES[d.core].short}` : "");
    out[id] = { name, kg: +kg.toFixed(2), check: d.plies.map(([f]) => FABRICS[f].check).find(Boolean) };
  }
  return out;
}
/* A wing element's skin [kg/m²] from its saved design: a skin id (follows the resin), else an old fixed number. */
export function skinKg(d, lam = laminate()) {
  if (d && d.skinId) { const s = skins(lam)[d.skinId]; if (s) return s.kg; }
  return d && typeof d.skin === "number" ? d.skin : 1.0;
}

/* Plate materials [kg/m³]. "Carbon plate" is the CAD baseline and stays fixed; the laminates follow the resin; a
   sandwich's density is for 2 plies of 193 g/m² each side of the core (change the plate density if yours differ). */
const sandwich = (core, lam) => { const skin = 2 * 2 * 0.193 / (1 - lam.w), t = CORES[core].mm + 4 * 0.193 / (1 - lam.w) / lam.rho * 1000; return Math.round((skin + CORES[core].kg) / (t / 1000)); };
export function plateMats(lam = laminate()) {
  const m = { "Carbon plate": 1550 };
  for (const f of Object.values(FABRICS)) m[`${f.short} laminate`] = lam.rho;
  m[`Carbon on ${CORES.nomex.short} honeycomb`] = sandwich("nomex", lam);
  m[`Carbon on ${CORES.soric.short}`] = sandwich("soric", lam);
  return Object.assign(m, { "Aluminium": 2700, "Plywood": 650, "ABS / printed": 1050 });
}
/* A plate's density: its own number if one was typed, else its material's (following the resin). */
export const plateDensity = (e, lam = laminate()) => e.density ?? plateMats(lam)[e.material || "Carbon plate"] ?? 1550;

/* The topology library with the team's carbon laminates set for the resin choice (keys from FABRICS[].topo). */
export function resinMats(mats, lam = laminate()) {
  if (!mats) return mats;
  const out = Object.assign({}, mats);
  for (const f of Object.values(FABRICS)) {
    if (!out[f.topo]) continue;
    out[f.topo] = Object.assign({}, out[f.topo], { name: `${f.name} (${f.from}), ${lam.label}, quasi-isotropic`, E_GPa: +(f.E * lam.kE).toFixed(1),
      rho: lam.rho, yield_MPa: Math.round(f.S * lam.kS), resin: lam.label });
  }
  return out;
}
