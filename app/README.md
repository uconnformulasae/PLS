# The lap sim as an app

The website already **is** an app on every device: it is a Progressive Web App (PWA).

| Device | How to install | What you get |
| --- | --- | --- |
| iPhone / iPad | Safari → Share → **Add to Home Screen** (the site's Menu → *Install the app* explains) | Full-screen app with its own icon; works with no signal once each page has been opened |
| Android | Chrome → Menu → *Install the app* (or the browser's install banner) | Same, plus app shortcuts (Studios, Workspace, Data) on a long press |
| Mac / Windows / Linux / Chromebook | Chrome or Edge → install icon in the address bar | A desktop window of its own |

What makes it one:

* `manifest.webmanifest`: the name, icons (`assets/img/app-*.png`), colours, start page and shortcuts.
* `sw.js`: the service worker. Pages and data come from the network when there is one (a new version shows at once)
  and from the last copy kept when there isn't; three.js, the Python runtime (Pyodide, about 10 MB) and the fonts are
  kept on the device after the first load, so the in-browser simulation runs offline at the track.
* `assets/js/pwa.js`: registers the worker, adds *Install the app* to the menu, marks the page `html.is-app` when it
  runs installed (`mobile.css` then keeps the header clear of the iPhone's status bar).

## Next steps: store apps (App Store, Google Play)

This folder is the groundwork for wrapping the same site in native shells with [Capacitor](https://capacitorjs.com),
nothing here is built or published yet:

```bash
cd app
npm install
npm run ios        # copies the site into app/www, syncs, opens Xcode (needs a Mac + Xcode)
npm run android    # same for Android Studio
```

Before shipping to a store:

1. Decide the bundle id (`appId` in `capacitor.config.json`, now `edu.uconn.fsae.lapsim`) and who owns the Apple
   developer and Google Play accounts (a university or team account, not a personal one).
2. Signing in to GitHub to save team designs uses a token in the browser; in a store app that needs an OAuth flow
   (Capacitor Browser plugin + a GitHub OAuth app), not a pasted token.
3. Pyodide in a native shell: either keep it on the CDN (first launch needs signal) or copy it into `www/` (adds
   ~25 MB to the app, fully offline from install).
4. Store review wants app-like behaviour: the menu, studios and offline copy already qualify; add a splash screen
   (`@capacitor/splash-screen`) and the status-bar plugin for colours.
5. Desktop: the PWA install covers it; a Tauri or Electron shell is only worth it for file access (logs, CAD).
