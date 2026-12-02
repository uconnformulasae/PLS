/* Document store: one state object, change events, and undo / redo through commands.

   Everything the user can undo goes through store.exec({label, do(s), undo(s)}); view state
   (selection, cursor, camera) uses store.set() and is not recorded. Panels subscribe with
   store.on("change", (keys) => ...) and re-read what they need. */

export class Bus {
  constructor() { this.h = new Map(); }
  on(ev, fn) { (this.h.get(ev) || this.h.set(ev, new Set()).get(ev)).add(fn); return () => this.h.get(ev).delete(fn); }
  emit(ev, ...a) { for (const fn of [...(this.h.get(ev) || [])]) { try { fn(...a); } catch (e) { console.error(ev, e); } } }
}

export class Store extends Bus {
  constructor(initial) {
    super();
    this.state = initial;
    this.past = []; this.future = [];
  }
  get s() { return this.state; }
  set(patch) {
    Object.assign(this.state, patch);
    this.emit("change", Object.keys(patch));
  }
  /* cmd: {label, do(state), undo(state), keys?: [changed state keys]} */
  exec(cmd) {
    cmd.do(this.state);
    this.past.push(cmd); this.future.length = 0;
    if (this.past.length > 200) this.past.shift();
    this.emit("history", cmd.label);
    this.emit("change", cmd.keys || ["doc"]);
  }
  undo() {
    const c = this.past.pop(); if (!c) return;
    c.undo(this.state); this.future.push(c);
    this.emit("history", "Undo " + c.label); this.emit("change", c.keys || ["doc"]);
  }
  redo() {
    const c = this.future.pop(); if (!c) return;
    c.do(this.state); this.past.push(c);
    this.emit("history", "Redo " + c.label); this.emit("change", c.keys || ["doc"]);
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}

/* Commands that change the car's inputs (the "document"). */
export const setInput = (car, key, value, label) => ({
  label: label || `Set ${key.split(/[:.]/).pop()}`,
  keys: ["overrides"],
  do(s) { this.prev = s.overrides[car][key]; if (value === undefined) delete s.overrides[car][key]; else s.overrides[car][key] = value; },
  undo(s) { if (this.prev === undefined) delete s.overrides[car][key]; else s.overrides[car][key] = this.prev; },
});

export const resetInputs = (car) => ({
  label: "Reset all inputs", keys: ["overrides"],
  do(s) { this.prev = s.overrides[car]; s.overrides[car] = {}; },
  undo(s) { s.overrides[car] = this.prev; },
});

/* Per-viewer conveniences (panel sizes, last workspace). Never required: wrapped in try/catch. */
export const prefs = {
  get(k, d) { try { const v = localStorage.getItem("ws." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  put(k, v) { try { localStorage.setItem("ws." + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
