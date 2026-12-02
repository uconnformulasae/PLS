/* The simulation engine: the same Pyodide worker and bundle as the main page (assets/js/worker.js,
   assets/py/lapsim.zip), so a run here gives exactly the result a run there gives.
   engine.call(fn, args) -> Promise; status updates arrive through onStatus. */
export class Engine {
  constructor(onStatus) { this.onStatus = onStatus; this.worker = null; this.starting = null; this.seq = 0; this.waiting = new Map(); }

  start() {
    return (this.starting = this.starting || (async () => {
      const w = new Worker("assets/js/worker.js");
      w.onmessage = (e) => {
        const m = e.data;
        if (m.status) return this.onStatus(m.status === "ready" ? "Engine ready" : m.status, "busy");
        if (m.fatal) return this.fail(m.fatal);
        const p = this.waiting.get(m.id); if (!p) return;
        this.waiting.delete(m.id);
        m.ok ? p.resolve(JSON.parse(m.result)) : p.reject(new Error(String(m.error).split("\n").filter(Boolean).pop()));
      };
      w.onerror = (e) => this.fail(e.message || "the worker could not be loaded");
      const r = await fetch("assets/py/lapsim.zip");
      if (!r.ok) throw new Error("assets/py/lapsim.zip is missing");
      const zip = await r.arrayBuffer();
      w.postMessage({ zip }, [zip]);
      return (this.worker = w);
    })());
  }

  fail(why) {
    const offline = navigator.onLine ? "" : " (offline: the first run downloads the Python runtime)";
    this.onStatus("Engine could not start: " + why + offline, "err");
    for (const p of this.waiting.values()) p.reject(new Error(why));
    this.waiting.clear();
    this.worker?.terminate(); this.worker = null; this.starting = null;
  }

  call(fn, args) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.waiting.set(id, { resolve, reject });
      this.start().then((w) => w.postMessage({ id, fn, args }), (e) => { this.waiting.delete(id); this.starting = null; reject(e); });
    });
  }
}
