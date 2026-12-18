/* SolidWorks .SLDPRT / .SLDASM in the browser, without SolidWorks: the JavaScript twin of IC/tools/sw_read.py on main.

   A SolidWorks 2015+ file is a list of named, deflate-compressed streams. This reads
     - the display tessellation SolidWorks saves with the file (Contents/DisplayLists in a part, FaceTessellations
       in an assembly): one triangle mesh per part, meters, in the part's axes; an assembly's parts are placed with
       each instance's transform (swXmlContents/COMPINSTANCETREE),
     - the material and the driving dimensions (swXmlContents/KeyWords).
   The tessellation is the mesh SolidWorks draws on screen (chord error about 0.01-0.1 mm): fine for mass, packaging,
   a topology design space and drawings; export STEP where exact surfaces matter. A file saved without its display
   data (or older than SolidWorks 2015) has no mesh: open it in SolidWorks, rebuild, save, or export STEP / STL.

   readSolidWorks(arrayBuffer, name) -> {meshes: [{name, positions: Float32Array (m), index: null}], material,
     dimensions, assembly, parts} */

const MARK = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const F3 = [12, 0, 0, 0, 100, 0, 0, 0, 2, 0, 0, 0];   // header of a float32 xyz array (then its count)

const find = (d, pat, from = 0, to = d.length) => {
  const n = pat.length, a = pat[0];
  for (let i = d.indexOf(a, from); i >= 0 && i + n <= to; i = d.indexOf(a, i + 1)) {
    let k = 1; while (k < n && d[i + k] === pat[k]) k++;
    if (k === n) return i;
  }
  return -1;
};

async function inflateRaw(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/* {stream name: compressed bytes (a view into the file)}, nothing inflated yet: a full car is ~600 MB of streams
   inflated, so a big assembly inflates them one at a time (indexStreams + inflateRaw) instead of all at once.
   The last copy of a stream in the file wins (older copies are stale). */
export function indexStreams(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(d.buffer, d.byteOffset, d.byteLength), out = {};
  for (let i = find(d, MARK); i >= 0; i = find(d, MARK, i + 1)) {
    if (i + 26 > d.length) break;
    const csz = dv.getUint32(i + 14, true), nlen = dv.getUint32(i + 22, true);
    if (!(nlen > 0 && nlen <= 300 && i + 26 + nlen + csz <= d.length)) continue;
    let name = "";
    for (let k = 0; k < nlen; k++) { const b = d[i + 26 + k]; name += String.fromCharCode(((b << 4) & 0xf0) | (b >> 4)); }   // nibble-swapped
    if (!/^[\x20-\x7e\xa0-\xff]+$/.test(name)) continue;
    (out[name] || (out[name] = [])).push(d.subarray(i + 26 + nlen, i + 26 + nlen + csz));   // every copy: a false hit does not inflate
  }
  if (!Object.keys(out).length) throw new Error("no SolidWorks streams found (needs a file saved by SolidWorks 2015 or newer)");
  return out;
}
/* A stream from indexStreams, inflated: the last copy that inflates (null when none does). */
export async function inflateStream(copies) {
  for (let k = copies.length - 1; k >= 0; k--) { try { return await inflateRaw(copies[k]); } catch { /* a false hit, or damaged */ } }
  return null;
}
/* {stream name: Uint8Array}, every stream inflated (a part, or the small streams of an assembly). */
export async function readStreams(buf) {
  const z = indexStreams(buf), out = {};
  for (const [name, c] of Object.entries(z)) { const v = await inflateStream(c); if (v) out[name] = v; }
  if (!Object.keys(out).length) throw new Error("no SolidWorks streams found (needs a file saved by SolidWorks 2015 or newer)");
  return out;
}

/* A growing Float32Array (a big part is millions of triangles: a plain array of numbers would be 8 bytes each). */
class F32 {
  constructor(n = 1 << 16) { this.a = new Float32Array(n); this.n = 0; }
  push(...v) { if (this.n + v.length > this.a.length) { const b = new Float32Array(Math.max(2 * this.a.length, this.n + v.length)); b.set(this.a.subarray(0, this.n)); this.a = b; } for (const x of v) this.a[this.n++] = x; }
  get length() { return this.n; }
  done() { return this.a.slice(0, this.n); }
}
/* Triangle strips (lengths L over points P) -> triangles, wound to agree with the vertex normals N. */
function stripsToTris(L, P, N, out) {
  let o = 0;
  for (const l of L) {
    for (let t = 0; t + 2 < l; t++) {
      const a = o + t, b = a + 1, c = a + 2;
      const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
      const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.hypot(nx, ny, nz) === 0) continue;
      const flip = nx * (N[3 * a] + N[3 * b] + N[3 * c]) + ny * (N[3 * a + 1] + N[3 * b + 1] + N[3 * c + 1]) + nz * (N[3 * a + 2] + N[3 * b + 2] + N[3 * c + 2]) < 0;
      for (const v of flip ? [c, b, a] : [a, b, c]) out.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]);
    }
    o += l;
  }
}

/* The CAD faces between byte offsets: each is [strip lengths][points][normals]. Returns flat xyz triangles (m),
   a Float32Array. */
function faces(buf, lo, hi) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), out = new F32();
  const same = (j) => { for (let k = 0; k < 12; k++) if (buf[j + k] !== F3[k]) return false; return true; };
  let i = lo;
  for (;;) {
    i = find(buf, F3, i, hi); if (i < 0) break;
    const n = dv.getUint32(i + 12, true), j = i + 16 + 12 * n;
    if (n === 0 || j + 16 + 12 * n > hi || !same(j) || dv.getUint32(j + 12, true) !== n) { i++; continue; }
    const P = new Float64Array(3 * n), N = new Float64Array(3 * n);
    for (let k = 0; k < 3 * n; k++) { P[k] = dv.getFloat32(i + 16 + 4 * k, true); N[k] = dv.getFloat32(j + 16 + 4 * k, true); }
    let L = null;
    for (let k = 1; k < Math.floor(n / 3) + 2; k++) {   // the strip-length array sits just before the points
      const h = i - 16 - 4 * k; if (h < lo) break;
      if (dv.getUint32(h, true) === 4 && dv.getUint32(h + 4, true) === 8 && dv.getUint32(h + 8, true) === 2 && dv.getUint32(h + 12, true) === k) {
        const v = []; let s = 0; for (let q = 0; q < k; q++) { v.push(dv.getUint32(h + 16 + 4 * q, true)); s += v[q]; }
        if (s === n) { L = v; break; }
      }
    }
    if (L) stripsToTris(L, P, N, out);
    i = j + 16 + 12 * n;
  }
  return out.done();
}

const text = (b) => new TextDecoder("utf-8").decode(b).trim().replace(/^﻿/, "");
const xml = (streams, name) => { const b = streams[name]; if (!b || typeof DOMParser === "undefined") return null; const d = new DOMParser().parseFromString(text(b), "application/xml"); return d.querySelector("parsererror") ? null : d.documentElement; };

function material(streams) {
  const r = xml(streams, "swXmlContents/KeyWords"); if (!r) return null;
  for (const e of r.children) if (e.tagName === "Configuration" && e.getAttribute("Material")) { const m = e.getAttribute("Material"); return /not specified/i.test(m) ? null : m; }
  return null;
}
function dimensions(streams) {
  const r = xml(streams, "swXmlContents/KeyWords"), out = {}; if (!r) return out;
  for (const e of r.children) { const d = [...e.getElementsByTagName("Dimension")]; if (d.length) out[e.getAttribute("Name")] = Object.fromEntries(d.map((x) => [x.getAttribute("Name"), x.textContent || ""])); }
  return out;
}
function components(streams) {
  const r = xml(streams, "swXmlContents/COMPINSTANCETREE"); if (!r) return [];
  const all = (tag) => [...r.getElementsByTagNameNS("*", tag)];
  const files = Object.fromEntries(all("swFile").map((f) => [f.getAttribute("id"), f.getAttribute("swPath")]));
  const model = Object.fromEntries(all("swModel").map((m) => [m.getAttribute("id"), files[m.getAttribute("swFileRef")]]));
  return all("swReference").map((e) => ({ name: e.getAttribute("swComponentName"), file: model[e.getAttribute("swModelRef")] || "",
    M: e.getAttribute("swTransform").trim().split(/\s+/).map(Number), suppressed: e.getAttribute("swSuppressed") === "YES", hidden: e.getAttribute("swHidden") === "YES" }));
}
/* 4x4 row-major product (row vectors: p · A · B places by A, then B). */
const mul4 = (A, B) => { const o = new Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[4 * r + c] = A[4 * r] * B[c] + A[4 * r + 1] * B[4 + c] + A[4 * r + 2] * B[8 + c] + A[4 * r + 3] * B[12 + c]; return o; };
const EYE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/* Every part instance placed in the top assembly's axes, sub-assemblies walked through (IC/tools/sw_read.py
   instances()): COMPINSTANCETREE lists each model once with its own references in its own axes; the top assembly is
   the configuration's model. A part in a sub-assembly is placed by its matrix times the sub-assembly's, and is hidden
   or suppressed when anything above it is. A file without that structure falls back to the flat list. */
function instances(streams) {
  const r = xml(streams, "swXmlContents/COMPINSTANCETREE"); if (!r) return [];
  const kids = (e, tag) => [...e.children].filter((c) => c.localName === tag);
  const ml = kids(r, "swModelList")[0], cl = kids(r, "swConfigurationList")[0], top = cl && cl.children[0]?.getAttribute("swModelRef");
  if (!ml || !top) return components(streams);
  const all = (tag) => [...r.getElementsByTagNameNS("*", tag)];
  const files = Object.fromEntries(all("swFile").map((f) => [f.getAttribute("id"), f.getAttribute("swPath")]));
  const models = Object.fromEntries([...ml.children].map((m) => [m.getAttribute("id"), m]));
  const out = [];
  const walk = (mid, W, hidden, suppressed, depth) => {
    if (depth > 32 || !models[mid]) return;
    for (const e of kids(models[mid], "swReference")) {
      const M = mul4(e.getAttribute("swTransform").trim().split(/\s+/).map(Number), W);
      const h = hidden || e.getAttribute("swHidden") === "YES", sp = suppressed || e.getAttribute("swSuppressed") === "YES", sub = e.getAttribute("swModelRef"), sm = models[sub];
      if (sm && kids(sm, "swReference").length) walk(sub, M, h, sp, depth + 1);
      else out.push({ name: e.getAttribute("swComponentName") || sm?.getAttribute("swName") || "", file: files[(sm || e).getAttribute("swFileRef")] || "", M, hidden: h, suppressed: sp });
    }
  };
  walk(top, EYE, false, false, 0);
  return out;
}
/* {part name: 8-byte block id} from FaceTessellations/Directory (first instance of each part). */
function tessDirectory(streams) {
  const d = streams["FaceTessellations/Directory"] || new Uint8Array(0), ents = [], key = [0xff, 0xfe, 0xff];
  for (let i = find(d, key); i >= 0 && i + 4 <= d.length;) {
    let n = d[i + 3], o = i + 4;
    if (n === 0xff) { n = d[i + 4] | (d[i + 5] << 8); o = i + 6; }   // a name over 254 characters: 2-byte length
    const name = new TextDecoder("utf-16le").decode(d.subarray(o, o + 2 * n)), j = find(d, key, o + 2 * n);
    ents.push([name, d.subarray(o + 2 * n, j >= 0 ? j : d.length)]);
    if (j < 0) break;
    i = j;
  }
  const out = {};
  for (let k = 0; k + 1 < ents.length; k++) {
    const [name, rec] = ents[k], [nxt, nrec] = ents[k + 1];
    if (name.includes("@") && rec.length >= 28 && nxt && nrec.length >= 4 && !(nrec[0] === 255 && nrec[1] === 255 && nrec[2] === 255 && nrec[3] === 255)) {
      // "<part>-<n>@<asm>", or for a part inside a sub-assembly "<sub>-1@<asm>/<part>-<n>@<sub>"
      const part = name.split("/").pop().split("@")[0].replace(/-\d+$/, "");
      if (!(part in out)) out[part] = Array.from(rec.subarray(20, 28));
    }
  }
  return out;
}
/* p_asm = p_part · M[:3,:3] + M[3,:3] (row vectors), winding flipped for a mirrored instance. */
function place(tris, M) {
  const out = new Float32Array(tris.length), det = M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8]);
  for (let v = 0; v < tris.length / 3; v++) {
    const x = tris[3 * v], y = tris[3 * v + 1], z = tris[3 * v + 2], w = det < 0 ? v - (v % 3) + [0, 2, 1][v % 3] : v;
    out[3 * w] = x * M[0] + y * M[4] + z * M[8] + M[12]; out[3 * w + 1] = x * M[1] + y * M[5] + z * M[9] + M[13]; out[3 * w + 2] = x * M[2] + y * M[6] + z * M[10] + M[14];
  }
  return out;
}

/* An assembly as its parts (each once, in its own axes) and its instances, without placing every triangle: a full
   car is ~17 million placed triangles, too many to hold as one mesh in a browser tab. The FaceTessellations streams
   are inflated one at a time. onProgress(text) is called as it goes.
   -> {material, dimensions, assembly, parts: Map(name -> Float32Array xyz triangles, m), instances: [{name, file,
   M (4x4 row-major, p · M), hidden, suppressed}]} */
export async function readAssembly(buf, fileName = "part", onProgress = () => {}) {
  const z = indexStreams(buf), small = {};
  for (const k of ["swXmlContents/COMPINSTANCETREE", "swXmlContents/KeyWords", "FaceTessellations/Directory", "Contents/DisplayLists"]) if (z[k]) { const v = await inflateStream(z[k]); if (v) small[k] = v; }
  const stem = fileName.replace(/\.[^.]+$/, ""), isAsm = "swXmlContents/COMPINSTANCETREE" in small;
  const tess = Object.keys(z).filter((k) => k.startsWith("FaceTessellations/") && !k.endsWith("Directory")).sort();
  const info = { material: material(small), dimensions: dimensions(small), assembly: isAsm };
  if (!isAsm || !tess.length) {
    const b = small["Contents/DisplayLists"] || new Uint8Array(0), t = faces(b, 0, b.length);
    if (!t.length) throw new Error(`${fileName}: no display mesh saved in the file (open it in SolidWorks, rebuild and save, or export STEP / STL)`);
    return { ...info, parts: new Map([[stem, t]]), instances: [{ name: stem, file: fileName, M: EYE, hidden: false, suppressed: false }] };
  }
  // big assemblies spread the parts over several streams: look in all of them
  const ids = tessDirectory(small), parts = new Map();
  for (let si = 0; si < tess.length; si++) {
    onProgress(`reading the parts' meshes (stream ${si + 1} of ${tess.length}, ${parts.size} parts so far)`);
    await new Promise((r) => setTimeout(r, 0));
    const b = await inflateStream(z[tess[si]]); if (!b) continue;
    let starts = Object.entries(ids).filter(([name]) => !parts.has(name)).map(([name, key]) => [find(b, key), name]).filter(([at]) => at >= 0).sort((x, y) => x[0] - y[0]);
    // a block id can also turn up inside the header of the block before it: keep the first of two hits that close
    starts = starts.filter((q, i) => i === 0 || q[0] - starts[i - 1][0] >= 32);
    for (let k = 0; k < starts.length; k++) {
      const t = faces(b, starts[k][0], k + 1 < starts.length ? starts[k + 1][0] : b.length); if (t.length) parts.set(starts[k][1], t);
      if (k % 40 === 39) await new Promise((r) => setTimeout(r, 0));
    }
  }
  const inst = instances(small);
  if (!inst.some((c) => parts.has(c.name))) throw new Error(`${fileName}: no part of the assembly has a saved display mesh (export STEP / STL from SolidWorks)`);
  return { ...info, parts, instances: inst };
}
export async function readSolidWorks(buf, fileName = "part") {
  const a = await readAssembly(buf, fileName), meshes = [];
  for (const c of a.instances) if (a.parts.has(c.name) && !c.suppressed && !c.hidden) meshes.push({ name: c.name, positions: place(a.parts.get(c.name), c.M), index: null });
  if (!meshes.length) throw new Error(`${fileName}: every part of the assembly is hidden or has no saved display mesh`);
  return { material: a.material, dimensions: a.dimensions, assembly: a.assembly, parts: a.parts.size, meshes };
}
export const isSolidWorks = (name) => /\.(sldprt|sldasm)$/i.test(name);
