/* The part library: every part designed in Part Design, kept in this browser (IndexedDB "lapsim-parts"), like a
   small vault. The Drawings page reads it too. Nothing leaves the device.
   A record: {id, name, number, updated, doc (model.js part), mesh?: {stl: ArrayBuffer (mm, Y up)}, material, mass_g, thumb?} */
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open("lapsim-parts", 1); r.onupgradeneeded = () => r.result.createObjectStore("parts"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("parts", mode), q = fn(t.objectStore("parts")); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
export const newId = () => "pd" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export async function savePart(rec) { const r = { ...rec, id: rec.id || newId(), updated: new Date().toISOString() }; await tx("readwrite", (s) => s.put(r, r.id)); return r.id; }
export const getPart = (id) => tx("readonly", (s) => s.get(id));
export const deletePart = (id) => tx("readwrite", (s) => s.delete(id));
export async function listParts() {
  const d = await db();
  return new Promise((res) => {
    const out = [], c = d.transaction("parts").objectStore("parts").openCursor();
    c.onsuccess = () => { const k = c.result; if (k) { const v = k.value; out.push({ id: v.id, name: v.name, number: v.number, updated: v.updated, material: v.material, mass_g: v.mass_g, thumb: v.thumb, hasMesh: !!v.mesh }); k.continue(); } else res(out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))); };
    c.onerror = () => res(out);
  });
}
