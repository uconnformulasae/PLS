// Copies the website (everything Pages serves) into app/www for Capacitor to wrap. Run from app/: node copy-site.mjs
import { cpSync, rmSync, mkdirSync } from "node:fs";
const site = new URL("../", import.meta.url), www = new URL("./www/", import.meta.url);
rmSync(www, { recursive: true, force: true }); mkdirSync(www);
for (const p of ["index.html", "workspace.html", "data.html", "drawings.html", "manifest.webmanifest", "sw.js", "assets"]) cpSync(new URL(p, site), new URL(p, www), { recursive: true });
console.log("Site copied to app/www");
