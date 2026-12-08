/* One worker of the topology pool: holds the finite-element model and solves its share of the load cases for each
   design the coordinator (run.js) sends. Module worker: new Worker(url, {type: "module"}). */
import { setup, solveCases, stress, evaluate } from "./simp3d.js";

let m = null;
self.onmessage = (e) => {
  const d = e.data;
  try {
    if (d.type === "init") { m = setup(d.spec); self.postMessage({ type: "ready", nact: m.nact }); return; }
    if (d.type === "solve") {
      m.xPhys.set(d.xPhys);
      const r = solveCases(m, m.loads.map((_, k) => k), d.tol);
      self.postMessage({ type: "solved", ces: r.map((x) => x.ce), cg: m.cgIters }, r.map((x) => x.ce.buffer));
      return;
    }
    if (d.type === "stress") { const s = stress(m); self.postMessage({ type: "stress", s }, s.map((x) => x.buffer)); return; }
    // a given design (the 0/1 part): compliance and stresses of each of this worker's cases, tightly solved
    if (d.type === "evaluate") { const r = evaluate(m, d.xs); self.postMessage({ type: "evaluated", c: r.compliance, s: r.stress }, r.stress.map((x) => x.buffer)); }
  } catch (err) { self.postMessage({ type: "error", error: String(err && err.message || err) }); }
};
