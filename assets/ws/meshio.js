/* CAD files -> triangle meshes, shared by the Build workspace (build.js), Topology (topology3d.js) and the Drawings
   page (assets/dw/). STEP / IGES through OpenCascade compiled to WebAssembly (occt-import-js, loaded on first use),
   STL, OBJ, GLB / glTF (three.js loaders: the page needs the "three" import map), SolidWorks .SLDPRT / .SLDASM (the
   display mesh saved in the file, sldprt.js).

   readMeshes(name, arrayBuffer) -> [{positions: Float32Array, index: Uint32Array|null, color?, name?}] in the file's
   own units; a SolidWorks list also carries .material and .dimensions. */
import { readSolidWorks } from "./sldprt.js";

export const MESH_FILES = ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf";

let occt = null;
function loadOcct() {
  if (occt) return occt;
  occt = new Promise((res, rej) => {
    const base = "https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/";
    const s = document.createElement("script"); s.src = base + "occt-import-js.js";
    s.onload = () => window.occtimportjs({ locateFile: (f) => base + f }).then(res, rej);
    s.onerror = () => { occt = null; rej(new Error("the STEP reader could not be loaded (offline?)")); };
    document.head.append(s);
  });
  return occt;
}
/* File -> list of {positions: Float32Array, index: Uint32Array|null, color} in the file's own units. */
export async function readMeshes(name, buf) {
  const ext = name.toLowerCase().split(".").pop();
  if (["step", "stp", "iges", "igs"].includes(ext)) {
    const o = await loadOcct(), r = (ext.startsWith("ig") ? o.ReadIgesFile : o.ReadStepFile)(new Uint8Array(buf), null);
    if (!r.success) throw new Error("the file could not be read as " + ext.toUpperCase());
    return r.meshes.map((m) => ({ positions: new Float32Array(m.attributes.position.array), index: m.index ? new Uint32Array(m.index.array) : null, color: m.color, name: m.name }));
  }
  if (ext === "stl") { const { STLLoader } = await import("three/addons/loaders/STLLoader.js"); const g = new STLLoader().parse(buf); return [{ positions: g.attributes.position.array, index: null }]; }
  if (ext === "obj") { const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js"); return meshesOf(new OBJLoader().parse(new TextDecoder().decode(buf))); }
  if (ext === "glb" || ext === "gltf") { const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"); const g = await new Promise((res, rej) => new GLTFLoader().parse(buf, "", res, rej)); return meshesOf(g.scene); }
  if (ext === "sldprt" || ext === "sldasm") {   // the display mesh SolidWorks saves in the file (sldprt.js), metres
    const r = await readSolidWorks(buf, name), out = r.meshes.map((m) => ({ ...m, color: null }));
    out.material = r.material; out.dimensions = r.dimensions; return out;
  }
  if (["prt", "ipt", "catpart", "x_t", "f3d"].includes(ext)) throw new Error(`.${ext} is a native CAD file a browser cannot open: export STEP AP214 (.step) from the CAD program and import that`);
  throw new Error(`.${ext} is not a 3-D format this page reads (STEP, IGES, SolidWorks, STL, OBJ, GLB, glTF)`);
}
function meshesOf(root) {
  const out = []; root.updateMatrixWorld(true);
  root.traverse((o) => { if (!o.isMesh) return; const g = o.geometry.clone().applyMatrix4(o.matrixWorld); out.push({ positions: new Float32Array(g.attributes.position.array), index: g.index ? new Uint32Array(g.index.array) : null }); });
  return out;
}
