/* Runs a topology problem (problem.js) on a pool of workers, one or more load cases each, so the finite-element
   solves of different load cases go in parallel. The design update (filter, projection, optimality criteria) runs here.

   const run = new TopoRun(spec, {maxit, tol}, onIter);  await run.start();  run.stop();
   opt.gpu: false keeps the solves on the CPU; otherwise they run on the GPU (WebGPU, gpu.js) when the browser has one.
   onIter({it, compliance, cases, volume, change, beta, grey, xPhys, seconds, note, solver}) after every iteration; start()
   resolves with the final {xPhys, stress (per case, Pa), cases (compliance per case, J), history, converged, stopped}.
   The final stresses and compliances are those of the 0/1 part (x > 0.5, every boss joined to it: solid01 in
   simp3d.js), the shape that gets machined. */
import { setup, design, settled, cgTol, solid01 } from "./simp3d.js";

export class TopoRun {
  constructor(spec, opt = {}, onIter = () => {}) {
    this.spec = spec; this.maxit = opt.maxit || 200; this.tol = opt.tol || 0.01; this.goal = opt.goal || null; this.onIter = onIter; this.stopped = false;
    this.wantGpu = opt.gpu !== false && !!globalThis.navigator?.gpu;
    this.cpuPool();
  }
  /* CPU: the load cases dealt round a pool of workers (one core left free). */
  cpuPool() {
    const nc = this.spec.loads.length, cores = Math.max(1, (navigator.hardwareConcurrency || 4) - 1);
    this.nw = Math.max(1, Math.min(nc, cores, 8));
    this.share = Array.from({ length: this.nw }, (_, w) => this.spec.loads.map((_, k) => k).filter((k) => k % this.nw === w));
  }
  /* The workers, initialised: one on the GPU with every load case if it can, else the CPU pool. */
  async startWorkers(spec) {
    const make = () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    if (this.wantGpu) {
      const w = make(), r = await this.post(w, { type: "init", spec: Object.assign({}, spec, { gpu: true }) }).catch((e) => ({ type: "nogpu", error: e.message }));
      if (r.type === "ready" && r.gpu) { this.nw = 1; this.share = [spec.loads.map((_, k) => k)]; this.workers = [w]; this.gpu = true; return; }
      w.terminate(); this.gpuNote = r.error || "the GPU could not be used";
    }
    this.cpuPool(); this.gpu = false;
    this.workers = this.share.map(() => make());
    await Promise.all(this.workers.map((w, i) => this.post(w, { type: "init", spec: Object.assign({}, spec, { loads: this.share[i].map((k) => spec.loads[k]) }) })));
  }
  post(w, msg, tr) { return new Promise((res, rej) => { w.onmessage = (e) => (e.data.type === "error" ? rej(new Error(e.data.error)) : res(e.data)); w.onerror = (e) => rej(new Error(e.message || "worker failed")); w.postMessage(msg, tr || []); }); }
  async start() {
    const t0 = performance.now(), spec = this.spec;
    this.m = setup(Object.assign({}, spec, { loads: [], tol: this.tol }));
    if (spec.pnorm) this.m.pnorm = spec.pnorm;
    this.workers = [];
    try {
      await this.startWorkers(spec);
      const history = [], goal = this.goal;
      let converged = false, best = null, note = "";
      for (let it = 0; it < this.maxit && !this.stopped; it++) {
        const { ces, disp } = await this.solveAll();
        if (this.stopped) break;
        const r = design(this.m, ces, disp);
        r.seconds = (performance.now() - t0) / 1000;
        history.push({ it: r.it, compliance: r.compliance, volume: r.volume, change: r.change, cases: r.cases, beta: r.beta, grey: r.grey });
        this.onIter(Object.assign({ xPhys: this.m.xPhys, volfrac: this.m.volfrac, solver: this.gpu ? "GPU" : "CPU" }, r));
        if (!settled(this.m, history)) continue;
        if (!goal) { converged = true; break; }
        /* lightest that meets the limits (a safety factor on yield, and a largest displacement if one is set): check them,
           keep this design if it passes and take material away again */
        const { sf, dmax } = await this.safety(), dOk = !(goal.umax > 0) || dmax <= goal.umax;
        if (sf >= goal.sf && dOk) {
          best = { x: Float64Array.from(this.m.x), xPhys: Float64Array.from(this.m.xPhys), volfrac: this.m.volfrac, sf };
          const room = Math.min(sf / goal.sf, goal.umax > 0 ? goal.umax / Math.max(1e-12, dmax) : Infinity);
          const next = Math.max(this.spec.minVolfrac || 0.02, this.m.volfrac * Math.min(0.9, Math.max(0.55, Math.sqrt(1 / room))));
          if (next >= this.m.volfrac - 1e-4) { converged = true; note = "the smallest volume fraction tried still meets the safety factor"; break; }
          this.m.volfrac = next; this.m.stage = 0; this.m.mv.fill(this.m.move);
          this.onIter(Object.assign({ xPhys: this.m.xPhys, volfrac: next, note: `safety factor ${sf.toFixed(2)}${goal.umax > 0 ? `, largest displacement ${(dmax * 1e3).toFixed(3)} mm` : ""}: taking more material away (volume fraction ${next.toFixed(3)})` }, r));
        } else {
          if (best) { this.m.x.set(best.x); this.m.xPhys.set(best.xPhys); this.m.volfrac = best.volfrac; converged = true; note = `lightest design that keeps a safety factor of ${goal.sf}${goal.umax > 0 ? ` and a largest displacement under ${(goal.umax * 1e3).toFixed(3)} mm` : ""}`; }
          else { note = `even the first design (volume fraction ${this.m.volfrac.toFixed(3)}) ${sf < goal.sf ? `has a safety factor of ${sf.toFixed(2)}, under ${goal.sf}` : `moves ${(dmax * 1e3).toFixed(3)} mm, over ${(goal.umax * 1e3).toFixed(3)} mm`}: start with more material`; }
          break;
        }
      }
      // the final 0/1 design's compliances and stresses
      const { cases, stress, disp, xs, added } = await this.evaluateAll();
      if (added) { for (let a = 0; a < xs.length; a++) if (xs[a]) this.m.xPhys[a] = Math.max(this.m.xPhys[a], 1); note = (note ? note + "; " : "") + `${added} element(s) added to join a boss the threshold had cut off, or members touching only at an edge (a hinge)`; }
      return { xPhys: Float32Array.from(this.m.xPhys), act: this.m.act, stress, cases, disp, history, converged, stopped: this.stopped, note, volfrac: this.m.volfrac, seconds: (performance.now() - t0) / 1000, solver: this.gpu ? "GPU" : "CPU", gpuNote: this.gpuNote || "" };
    } finally { (this.workers || []).forEach((w) => w.terminate()); }
  }
  /* Verification (Export & verify): no optimization; the design space itself (a rebuilt CAD body) is the part, every
     element solid but those kept empty, solved tightly under every load case for its stresses and displacements. */
  async verify() {
    const t0 = performance.now(), spec = this.spec;
    this.m = setup(Object.assign({}, spec, { loads: [], tol: this.tol }));
    try {
      await this.startWorkers(spec);
      const xs = Float64Array.from(this.m.passive, (p) => (p === -1 ? 0 : 1));
      const got = await Promise.all(this.workers.map((w) => this.post(w, { type: "evaluate", xs })));
      const cases = [], stress = [], disp = []; this.share.forEach((ks, i) => ks.forEach((k, j) => { cases[k] = got[i].c[j]; stress[k] = got[i].s[j]; disp[k] = got[i].disp?.[j] ?? NaN; }));
      return { xPhys: Float32Array.from(xs), act: this.m.act, stress, cases, disp, history: [], converged: true, stopped: false, note: "verification of the body as it is", volfrac: 1, seconds: (performance.now() - t0) / 1000, solver: this.gpu ? "GPU" : "CPU", gpuNote: this.gpuNote || "", verify: true };
    } finally { (this.workers || []).forEach((w) => w.terminate()); }
  }
  /* The 0/1 part of the current design (x > 0.5), solved by every worker for its cases. */
  async evaluateAll() {
    const { xs, added } = solid01(this.m);
    const got = await Promise.all(this.workers.map((w) => this.post(w, { type: "evaluate", xs })));
    const cases = [], stress = [], disp = []; this.share.forEach((ks, i) => ks.forEach((k, j) => { cases[k] = got[i].c[j]; stress[k] = got[i].s[j]; disp[k] = got[i].disp?.[j] ?? NaN; }));
    return { cases, stress, disp, xs, added };
  }
  /* Yield safety factor of the current design (99th-percentile von Mises of its 0/1 part, worst load case) and its
     largest displacement [m] over the cases. */
  async safety() {
    const { stress, disp, xs } = await this.evaluateAll();
    let worst = 0;
    for (const s of stress) { const a = []; for (let i = 0; i < s.length; i++) if (xs[i] > 0.5) a.push(s[i]); a.sort((u, v) => u - v); if (a.length) worst = Math.max(worst, a[Math.floor(0.99 * (a.length - 1))]); }
    return { sf: this.goal.yield_MPa / Math.max(1e-9, worst / 1e6), dmax: Math.max(0, ...disp.filter(Number.isFinite)) };
  }
  async solveAll() {
    const x = this.m.xPhys, tol = cgTol(this.m), got = await Promise.all(this.workers.map((w) => this.post(w, { type: "solve", xPhys: x, tol, disp: !!this.m.pnorm })));
    const ces = [], disp = []; this.share.forEach((ks, i) => ks.forEach((k, j) => { ces[k] = got[i].ces[j]; disp[k] = got[i].disp?.[j] || 0; }));
    return { ces, disp: this.m.pnorm ? disp : null };
  }
  stop() { this.stopped = true; }
}
