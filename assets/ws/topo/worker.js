/* One worker of the topology pool: holds the finite-element model and solves its share of the load cases for each
   design the coordinator (run.js) sends. Module worker: new Worker(url, {type: "module"}).
   spec.gpu: the solves run on the GPU (gpu.js), all load cases in this one worker, sharing one stiffness per design;
   if the GPU cannot be set up the worker answers {type: "nogpu"} and the coordinator falls back to CPU workers. */
import { setup, solveCases, stress, evaluate, buildHierarchy, maxDisp, modes } from "./simp3d.js";
import { GpuSolver } from "./gpu.js";

let m = null, g = null, queue = Promise.resolve();
const sum = (f, u) => { let c = 0; for (let d = 0; d < f.length; d++) c += f[d] * u[d]; return c; };

async function handle(d) {
  if (d.type === "init") {
    m = setup(d.spec);
    if (d.spec.gpu) {
      try { buildHierarchy(m, true); g = await GpuSolver.create(m); }
      catch (err) { g = null; self.postMessage({ type: "nogpu", error: String(err && err.message || err) }); return; }
    }
    self.postMessage({ type: "ready", nact: m.nact, gpu: !!g }); return;
  }
  if (d.type === "solve") {
    m.xPhys.set(d.xPhys);
    if (g) {
      await g.assemble(m.xPhys);
      const ces = [], disp = [], t = performance.now(); let cg = 0;
      for (let k = 0; k < m.loads.length; k++) { cg += await g.solve(k, d.tol); ces.push(await g.energy(k)); if (d.disp) disp.push(maxDisp(m, await g.readU(k), m.xPhys)); }
      self.postMessage({ type: "solved", ces, disp, cg, gpu_ms: performance.now() - t }, ces.map((x) => x.buffer));
      return;
    }
    m.pnorm = d.disp ? 1 : 0;
    const r = solveCases(m, m.loads.map((_, k) => k), d.tol);
    self.postMessage({ type: "solved", ces: r.map((x) => x.ce), disp: r.map((x) => x.d), cg: m.cgIters }, r.map((x) => x.ce.buffer));
    return;
  }
  if (d.type === "stress") {
    if (g) for (let k = 0; k < m.loads.length; k++) m.U[k] = await g.readU(k);
    const s = stress(m); self.postMessage({ type: "stress", s }, s.map((x) => x.buffer)); return;
  }
  // the lowest natural frequency of a design (a CPU worker of its own, started for this)
  if (d.type === "modes") { const r = modes(m, d.xs, d.rho); self.postMessage({ type: "modes", f1: r.f1, its: r.its, mode: r.mode }, [r.mode.buffer]); return; }
  // a given design (the 0/1 part): compliance and stresses of each of this worker's cases, tightly solved
  if (d.type === "evaluate") {
    if (g) {
      const keep = Float64Array.from(m.xPhys);
      m.xPhys.set(d.xs); await g.assemble(m.xPhys);
      const Us = [], its = [], t0 = performance.now();
      for (let k = 0; k < m.loads.length; k++) { its.push(await g.solve(k, 1e-5, 1000)); Us.push(await g.readU(k)); }
      const t1 = performance.now(), c = Us.map((u, k) => sum(m.loads[k], u)), s = stress(m, Us), disp = Us.map((u) => maxDisp(m, u, d.xs));
      m.xPhys.set(keep);
      self.postMessage({ type: "evaluated", c, s, disp, its, solve_ms: t1 - t0, stress_ms: performance.now() - t1 }, s.map((x) => x.buffer)); return;
    }
    const r = evaluate(m, d.xs); self.postMessage({ type: "evaluated", c: r.compliance, s: r.stress, disp: r.disp }, r.stress.map((x) => x.buffer));
  }
}
// messages are handled one at a time (the GPU ones are asynchronous)
self.onmessage = (e) => { queue = queue.then(() => handle(e.data)).catch((err) => self.postMessage({ type: "error", error: String(err && err.message || err) })); };
