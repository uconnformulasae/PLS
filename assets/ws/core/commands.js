/* Command registry: every action in the ribbon, the menus, the keyboard and the command palette is
   one registered command, so a shortcut, a button and a search hit always do the same thing.

   register({id, label, group, icon, key: "Mod+Z", run(ctx), enabled(ctx)?, active(ctx)?}) */
import { el } from "../ui/dom.js";

const CMDS = new Map();
let CTX = null;
const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);

export const commands = {
  register(...defs) { for (const d of defs) CMDS.set(d.id, d); },
  get: (id) => CMDS.get(id),
  all: () => [...CMDS.values()],
  setContext(ctx) { CTX = ctx; },
  enabled(id) { const c = CMDS.get(id); return !!c && (!c.enabled || c.enabled(CTX)); },
  active(id) { const c = CMDS.get(id); return !!c && !!c.active && c.active(CTX); },
  run(id) {
    const c = CMDS.get(id);
    if (!c) return console.warn("no command", id);
    if (c.enabled && !c.enabled(CTX)) return;
    return c.run(CTX);
  },
  keyLabel(k) { return !k ? "" : k.replace("Mod", isMac ? "⌘" : "Ctrl").replace("Shift", isMac ? "⇧" : "Shift").replace(/\+/g, isMac ? "" : "+"); },
};

function keyOf(e) {
  const parts = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");
  let k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (k === " ") k = "Space";
  parts.push(k);
  return parts.join("+");
}

export function bindKeys() {
  window.addEventListener("keydown", (e) => {
    const t = e.target;
    const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    const k = keyOf(e);
    for (const c of CMDS.values()) {
      if (!c.key || c.key !== k) continue;
      if (typing && !k.startsWith("Mod")) continue;        // plain letters go to the field being edited
      if (!commands.enabled(c.id)) continue;               // the same key may belong to another workspace's command
      e.preventDefault();
      commands.run(c.id);
      return;
    }
  });
}

/* Command palette (like the SolidWorks "S" shortcut / command search). */
export function openPalette() {
  const list = el("ul", { class: "pal-list", role: "listbox" });
  const input = el("input", { class: "pal-input", placeholder: "Search commands…", "aria-label": "Search commands" });
  const box = el("div", { class: "pal", role: "dialog", "aria-modal": "true" }, input, list);
  const veil = el("div", { class: "pal-veil" }, box);
  let items = [], sel = 0;
  const close = () => veil.remove();
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    items = commands.all().filter((c) => c.palette !== false && commands.enabled(c.id) &&
      (c.label + " " + (c.group || "")).toLowerCase().includes(q)).slice(0, 14);
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.replaceChildren(...items.map((c, i) => el("li", {
      class: "pal-item" + (i === sel ? " on" : ""), role: "option",
      onclick: () => { close(); commands.run(c.id); },
    }, el("span", { class: "pal-grp" }, c.group || ""), el("span", {}, c.label), el("kbd", {}, commands.keyLabel(c.key)))));
  };
  input.addEventListener("input", () => { sel = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === "Enter" && items[sel]) { close(); commands.run(items[sel].id); }
  });
  veil.addEventListener("mousedown", (e) => { if (e.target === veil) close(); });
  document.body.append(veil);
  draw(); input.focus();
}
