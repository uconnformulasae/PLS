/* The solid kernel: manifold-3d (WebAssembly; robust booleans, extrude and revolve, used by OpenSCAD), loaded on
   first use from the CDN. kernel() -> {Manifold, CrossSection, ...}. In Node (tests) pass the module's own loader. */
let K = null;
export const MANIFOLD_URL = "https://cdn.jsdelivr.net/npm/manifold-3d@4.0.0/manifold.js";
export function kernel(loader) {
  if (K) return K;
  K = (async () => {
    const mod = loader ? await loader() : await import(/* @vite-ignore */ MANIFOLD_URL);
    const wasm = await (mod.default || mod)();
    wasm.setup();
    return wasm;
  })().catch((e) => { K = null; throw new Error("the solid kernel could not be loaded (offline?): " + (e.message || e)); });
  return K;
}
