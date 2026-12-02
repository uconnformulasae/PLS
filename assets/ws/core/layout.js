/* Docking shell: title bar, ribbon, four dock regions around a document area, status bar.

   A workspace declares where its panels go and which ribbon tabs it shows:
     workspaces.register({id, label, ribbon: [{tab, groups: [{label, commands: [ids]}]}],
                          regions: {left: [panelIds], center: [...], right: [...], bottom: [...]}})
   A panel is registered once and can appear in any workspace:
     panels.register({id, title, mount(host, app) -> {update(keys)?, resize()?, dispose()?}})
   Regions with several panels get a tab strip. Region sizes are dragged with splitters and kept
   per workspace in this browser only. */
import { el, $, $$ } from "../ui/dom.js";
import { commands } from "./commands.js";
import { prefs } from "./store.js";

const PANELS = new Map();
const WORKSPACES = new Map();
export const panels = { register: (...ps) => ps.forEach((p) => PANELS.set(p.id, p)), get: (id) => PANELS.get(id) };
export const workspaces = { register: (...ws) => ws.forEach((w) => WORKSPACES.set(w.id, w)), get: (id) => WORKSPACES.get(id), all: () => [...WORKSPACES.values()] };

const DEFAULT_SIZES = { left: 300, right: 300, bottom: 170 };

export class Shell {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.mounted = [];            // {id, inst, host}
    this.ribbonTab = null;
  }

  activate(wsId) {
    const ws = WORKSPACES.get(wsId) || workspaces.all()[0];
    this.ws = ws;
    for (const m of this.mounted) m.inst?.dispose?.();
    this.mounted = [];
    this.sizes = Object.assign({}, DEFAULT_SIZES, ws.sizes, prefs.get("sizes." + ws.id, {}));
    this.ribbonTab = ws.ribbon?.[0]?.tab;
    const body = $(".ws-body", this.root);
    body.replaceChildren();
    body.className = "ws-body";
    const R = ws.regions;
    const region = (name) => {
      const ids = (R[name] || []).filter((id) => PANELS.has(id));
      if (!ids.length) return null;
      const tabs = el("div", { class: "dock-tabs", role: "tablist" });
      const host = el("div", { class: "dock-body" });
      const dock = el("section", { class: `dock dock-${name}`, "data-region": name }, ids.length > 1 || name !== "center" ? tabs : null, host);
      const show = (id) => {
        prefs.put(`tab.${ws.id}.${name}`, id);
        $$(".dock-tab", tabs).forEach((t) => t.classList.toggle("on", t.dataset.id === id));
        $$(".panel", host).forEach((p) => { p.hidden = p.dataset.id !== id; });
        this.mounted.filter((m) => m.id === id).forEach((m) => m.inst?.resize?.());
      };
      for (const id of ids) {
        const p = PANELS.get(id);
        tabs.append(el("button", { class: "dock-tab", role: "tab", "data-id": id, onclick: () => show(id) }, p.title));
        const ph = el("div", { class: "panel", "data-id": id });
        host.append(ph);
        let inst = null;
        try { inst = p.mount(ph, this.app) || {}; } catch (e) { console.error(e); ph.append(el("div", { class: "empty" }, `Panel "${p.title}" failed: ${e.message}`)); }
        this.mounted.push({ id, inst, host: ph });
      }
      const want = prefs.get(`tab.${ws.id}.${name}`, ids[0]);
      show(ids.includes(want) ? want : ids[0]);
      return dock;
    };
    const L = region("left"), C = region("center"), Rt = region("right"), B = region("bottom");
    const mid = el("div", { class: "ws-mid" }, C, B ? this.splitter("bottom", "y") : null, B);
    body.append(...[L, L ? this.splitter("left", "x") : null, mid, Rt ? this.splitter("right", "x") : null, Rt].filter(Boolean));
    this.applySizes();
    this.drawRibbon();
    $$(".ws-switch button", this.root).forEach((b) => b.classList.toggle("on", b.dataset.ws === ws.id));
    prefs.put("workspace", ws.id);
    this.app.store.set({ workspace: ws.id });
  }

  applySizes() {
    const b = $(".ws-body", this.root);
    b.style.setProperty("--left", this.sizes.left + "px");
    b.style.setProperty("--right", this.sizes.right + "px");
    b.style.setProperty("--bottom", this.sizes.bottom + "px");
  }

  splitter(which, axis) {
    const s = el("div", { class: `split split-${axis}`, role: "separator", "aria-orientation": axis === "x" ? "vertical" : "horizontal", tabindex: "0" });
    s.addEventListener("pointerdown", (e) => {
      s.setPointerCapture(e.pointerId);
      const start = axis === "x" ? e.clientX : e.clientY, size0 = this.sizes[which];
      const move = (ev) => {
        const d = (axis === "x" ? ev.clientX : ev.clientY) - start;
        const sign = which === "left" ? 1 : -1;
        this.sizes[which] = Math.max(140, Math.min(window.innerWidth * 0.6, size0 + sign * d));
        this.applySizes(); this.resizeAll();
      };
      const up = () => { s.removeEventListener("pointermove", move); prefs.put("sizes." + this.ws.id, this.sizes); };
      s.addEventListener("pointermove", move);
      s.addEventListener("pointerup", up, { once: true });
    });
    return s;
  }

  resizeAll() { cancelAnimationFrame(this._raf); this._raf = requestAnimationFrame(() => this.mounted.forEach((m) => m.inst?.resize?.())); }
  update(keys) { for (const m of this.mounted) { try { m.inst?.update?.(keys); } catch (e) { console.error(m.id, e); } } this.refreshRibbon(); }

  drawRibbon() {
    const rb = $(".ribbon", this.root);
    const tabs = el("div", { class: "rb-tabs", role: "tablist" });
    const groups = el("div", { class: "rb-groups" });
    for (const t of this.ws.ribbon || []) {
      tabs.append(el("button", { class: "rb-tab" + (t.tab === this.ribbonTab ? " on" : ""), role: "tab",
        onclick: () => { this.ribbonTab = t.tab; this.drawRibbon(); } }, t.tab));
    }
    const tab = (this.ws.ribbon || []).find((t) => t.tab === this.ribbonTab);
    for (const g of tab?.groups || []) {
      const btns = g.commands.map((id) => {
        const c = commands.get(id); if (!c) return null;
        return el("button", { class: "rb-btn", "data-cmd": id, title: c.label + (c.key ? `  (${commands.keyLabel(c.key)})` : ""),
          onclick: () => commands.run(id) }, el("span", { class: "rb-ico", "aria-hidden": "true", html: c.icon || "•" }), el("span", { class: "rb-lbl" }, c.short || c.label));
      });
      groups.append(el("div", { class: "rb-group" }, el("div", { class: "rb-row" }, btns), el("div", { class: "rb-glabel" }, g.label)));
    }
    rb.replaceChildren(tabs, groups);
    this.refreshRibbon();
  }

  refreshRibbon() {
    $$(".rb-btn", this.root).forEach((b) => {
      b.disabled = !commands.enabled(b.dataset.cmd);
      b.classList.toggle("on", commands.active(b.dataset.cmd));
    });
  }
}
