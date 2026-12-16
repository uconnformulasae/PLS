/* Service worker: makes the site an installable app that keeps working with no signal (a test day at the track).
   Pages, scripts, styles and the car data: from the network when there is one (so a new version shows at once),
   else the last copy kept. three.js, the Python runtime (Pyodide) and the fonts: kept the first time they load and
   served from the device after that. GitHub's API (saving team designs) is never kept. */
const CACHE = "fsae-lapsim-v2", RUNTIME = "fsae-lapsim-cdn-v1";
const CORE = ["./", "./index.html", "./workspace.html", "./data.html", "./drawings.html", "./manifest.webmanifest", "./assets/img/app-192.png", "./assets/img/logo.png", "./assets/img/favicon.png"];
const CDN = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== RUNTIME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin === self.location.origin) {                                // network first, the kept copy offline
    e.respondWith(fetch(r).then((res) => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then((k) => k.put(r, c)); } return res; })
      .catch(() => caches.match(r, { ignoreSearch: r.mode === "navigate" }).then((m) => m || (r.mode === "navigate" ? caches.match("./index.html") : Response.error()))));
  } else if (CDN.includes(u.hostname)) {                                  // kept once, then from the device
    e.respondWith(caches.open(RUNTIME).then((k) => k.match(r).then((m) => m || fetch(r).then((res) => { if (res.ok || res.type === "opaque") k.put(r, res.clone()); return res; }))));
  }
});
self.addEventListener("message", (e) => { if (e.data === "skip-waiting") self.skipWaiting(); });
