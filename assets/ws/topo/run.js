/* Runs a topology problem (problem.js) on a pool of workers, one or more load cases each, so the finite-element
   solves of different load cases go in parallel. The design update (filter, optimality criteria) runs here.

   const run = new TopoRun(spec, {maxit, tol}, onIter);  await run.start();  run.stop();
   onIter({it, compliance, cases, volume, change, xPhys, seconds}) after every iteration; start() resolves with the
   final {xPhys, stress (per case, Pa), history, converged, stopped}. */
import { setup, design } from "./simp3d.js";

export class TopoRun {
  constructor(spec, opt = {}, onIter = () => {}) {
    this.spec = spec; this.maxit = opt.maxit || 60; this.tol = opt.tol || 0.01; this.goal = opt.goal || null; this.onIter = onIter; this.stopped = false;
    const nc = spec.loads.length, cores = Math.max(1, (navigator.hardwareConcurrency || 4) - 1);
    this.nw = Math.max(1, Math.min(nc, cores, 8));
    this.share = Array.from({ length: this.nw }, (_, w) => spec.loads.map((_, k) => k).filter((k) => k % this.nw === w));
  }
  post(w, msg, tr) { return new Promise((res, rej) => { w.onmessage = (e) => (e.data.type === "error" ? rej(new Error(e.data.error)) : res(e.data)); w.onerror = (e) => rej(new Error(e.message || "worker failed")); w.postMessage(msg, tr || []); }); }
  async start() {
    const t0 = performance.now(), spec = this.spec;
    this.m = setup(Object.assign({}, spec, { loads: [] }));
    this.workers = this.share.map(() => new Worker(new URL("./worker.js", import.meta.url), { type: "module" }));
    try {
      await Promise.all(this.workers.map((w, i) => this.post(w, { type: "init", spec: Object.assign({}, spec, { loads: this.share[i].map((k) => spec.loads[k]) }) })));
      const history = [], goal = this.goal;
      let converged = false, stage = 0, best = null, note = "";
      const plateau = () => { const n = history.length; if (n < 8) return false; const a = history[n - 6].compliance, b = history[n - 1].compliance; return Math.abs(a - b) / Math.abs(b) < 2e-3; };
      for (let it = 0; it < this.maxit && !this.stopped; it++) {
        const ces = await this.solveAll();
        if (this.stopped) break;
        const r = design(this.m, ces);
        r.seconds = (performance.now() - t0) / 1000;
        history.push({ it: r.it, compliance: r.compliance, volume: r.volume, change: r.change, cases: r.cases });
        this.onIter(Object.assign({ xPhys: this.m.xPhys, volfrac: this.m.volfrac }, r));
        stage++;
        const settled = stage > 10 && (r.change < this.tol || plateau());
        if (!settled) continue;
        if (!goal) { converged = true; break; }
        // lightest at a safety factor: check the stress, keep this design if it passes and take material away again
        const sf = await this.safety();
        if (sf >= goal.sf) {
          best = { x: Float64Array.from(this.m.x), xPhys: Float64Array.from(this.m.xPhys), volfrac: this.m.volfrac, sf };
          const next = Math.max(0.02, this.m.volfrac * Math.min(0.9, Math.max(0.55, Math.sqrt(goal.sf / sf))));
          if (next >= this.m.volfrac - 1e-4) { converged = true; note = "the smallest volume fraction tried still meets the safety factor"; break; }
          this.m.volfrac = next; stage = 0;
          this.onIter(Object.assign({ xPhys: this.m.xPhys, volfrac: next, note: `safety factor ${sf.toFixed(2)}: taking more material away (volume fraction ${next.toFixed(3)})` }, r));
        } else {
          if (best) { this.m.x.set(best.x); this.m.xPhys.set(best.xPhys); this.m.volfrac = best.volfrac; converged = true; note = `lightest design that keeps a safety factor of ${goal.sf}`; }
          else { note = `even the first design (volume fraction ${this.m.volfrac.toFixed(3)}) has a safety factor of ${sf.toFixed(2)}, under ${goal.sf}: start with more material`; }
          break;
        }
      }
      // the final design's displacements and stresses
      const ces = await this.solveAll(), cases = this.caseCompliance(ces);
      const parts = await Promise.all(this.workers.map((w) => this.post(w, { type: "stress" })));
      const stress = []; this.share.forEach((ks, i) => ks.forEach((k, j) => { stress[k] = parts[i].s[j]; }));
      return { xPhys: Float32Array.from(this.m.xPhys), act: this.m.act, stress, cases, history, converged, stopped: this.stopped, note, volfrac: this.m.volfrac, seconds: (performance.now() - t0) / 1000 };
    } finally { this.workers.forEach((w) => w.terminate()); }
  }
  /* Yield safety factor of the current design: 99th-percentile von Mises of its solid elements, worst load case. */
  async safety() {
    await this.solveAll();
    const parts = await Promise.all(this.workers.map((w) => this.post(w, { type: "stress" })));
    const x = this.m.xPhys; let worst = 0;
    for (const p of parts) for (const s of p.s) { const a = []; for (let i = 0; i < s.length; i++) if (x[i] > 0.5) a.push(s[i]); a.sort((u, v) => u - v); if (a.length) worst = Math.max(worst, a[Math.floor(0.99 * (a.length - 1))]); }
    return this.goal.yield_MPa / Math.max(1e-9, worst / 1e6);
  }
  async solveAll() {
    const x = this.m.xPhys, got = await Promise.all(this.workers.map((w) => this.post(w, { type: "solve", xPhys: x })));
    const ces = []; this.share.forEach((ks, i) => ks.forEach((k, j) => { ces[k] = got[i].ces[j]; }));
    return ces;
  }
  caseCompliance(ces) {
    const { xPhys, E0, Emin, penal, nact } = this.m;
    return ces.map((ce) => { let c = 0; for (let a = 0; a < nact; a++) c += (Emin + Math.pow(xPhys[a], penal) * (E0 - Emin)) * ce[a]; return c; });
  }
  stop() { this.stopped = true; }
}
