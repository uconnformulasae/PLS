/* The site as an app: registers the service worker (sw.js: offline copies, quick start) and adds "Install the app"
   to the menu. On Android, Chrome and Edge that is the browser's own install prompt; on an iPhone or iPad (Safari
   has no prompt) it shows how: Share → Add to Home Screen. Installed, the site opens full screen like an app. */
"use strict";
(() => {
  const standalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if ("serviceWorker" in navigator && location.protocol !== "file:") window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  document.documentElement.classList.toggle("is-app", standalone());
  let prompt = null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const link = () => {
    const nav = document.querySelector(".mainnav"); if (!nav || standalone()) return;
    let a = nav.querySelector(".mnav-install");
    if (!prompt && !ios) { if (a) a.remove(); return; }
    if (!a) { a = document.createElement("a"); a.className = "mnav-x mnav-install"; a.href = "#"; a.textContent = "Install the app ⤓"; nav.append(a); }
    a.onclick = async (e) => { e.preventDefault();
      if (prompt) { prompt.prompt(); await prompt.userChoice.catch(() => null); prompt = null; link(); }
      else alert("To install on an iPhone or iPad: open this page in Safari, press Share (the square with the arrow), then Add to Home Screen.\n\nIt then opens full screen like an app and keeps working with no signal once each page has been opened.");
    };
  };
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); prompt = e; link(); });
  window.addEventListener("appinstalled", () => { prompt = null; document.documentElement.classList.add("is-app"); link(); });
  new MutationObserver(() => { if (!prompt && !ios) return; const nav = document.querySelector(".mainnav"); if (nav && !nav.querySelector(".mnav-install")) link(); }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("load", link);
})();
