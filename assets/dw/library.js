/* The drawing library: every drawing made in this browser (IndexedDB "lapsim-drawings"), so a part sent from the lap
   sim (Topology, Build) or imported on the Drawings page keeps its edits between visits. Nothing leaves the device.

   A drawing: {id, name, source, created, updated, src (the part: drawing.js source, typed arrays), meta (title block
   defaults), edits (drawing.js edits), file?: {name, units, buf} (an imported CAD file, re-read when its units change)} */
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open("lapsim-drawings", 1); r.onupgradeneeded = () => r.result.createObjectStore("docs"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("docs", mode), q = fn(t.objectStore("docs")); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };

export const newId = () => "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export async function saveDoc(doc) {
  const now = new Date().toISOString();
  const d = { created: now, ...doc, id: doc.id || newId(), updated: now };
  await tx("readwrite", (s) => s.put(d, d.id));
  return d.id;
}
export const getDoc = (id) => tx("readonly", (s) => s.get(id));
export const deleteDoc = (id) => tx("readwrite", (s) => s.delete(id));
/* Every drawing without its geometry (for the list), newest first. */
export async function listDocs() {
  const d = await db();
  return new Promise((res) => {
    const out = [], c = d.transaction("docs").objectStore("docs").openCursor();
    c.onsuccess = () => { const k = c.result; if (k) { const v = k.value; out.push({ id: v.id, kind: v.kind, name: v.name, source: v.source, updated: v.updated, created: v.created, part: v.meta?.part }); k.continue(); } else res(out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))); };
    c.onerror = () => res(out);
  });
}
/* The Build workspace's imported parts (IndexedDB "lapsim-builder", assets/ws/build.js), read only. */
export async function buildParts() {
  try {
    const d = await new Promise((res, rej) => { const r = indexedDB.open("lapsim-builder", 1); r.onupgradeneeded = () => r.result.createObjectStore("parts"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return await new Promise((res) => { const out = [], c = d.transaction("parts").objectStore("parts").openCursor(); c.onsuccess = () => { const k = c.result; if (k) { out.push(k.value); k.continue(); } else res(out); }; c.onerror = () => res(out); });
  } catch { return []; }
}
