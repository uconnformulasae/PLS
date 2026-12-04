/* One worker of the topology pool: holds the finite-element model and solves its share of the load cases for each
   design the coordinator (run.js) sends. Module worker: new Worker(url, {type: "module"}). */
import { setup, solveCases, stress } from "./simp3d.js";

let m = null;
self.onmessage = (e) => {
  const d = e.data;
  try {
    if (d.type === "init") { m = setup(d.spec); self.postMessage({ type: "ready", nact: m.nact }); return; }
    if (d.type === "solve") {
      m.xPhys.set(d.xPhys);
      const r = solveCases(m, m.loads.map((_, k) => k));
      self.postMessage({ type: "solved", ces: r.map((x) => x.ce), cg: m.cgIters }, r.map((x) => x.ce.buffer));
      return;
    }
    if (d.type === "stress") { const s = stress(m); self.postMessage({ type: "stress", s }, s.map((x) => x.buffer)); }
  } catch (err) { self.postMessage({ type: "error", error: String(err && err.message || err) }); }
};
