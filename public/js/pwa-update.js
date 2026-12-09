// public/js/pwa-update.js
// Detecta automáticamente cuando se publica una versión nueva (cada deploy en Vercel
// genera /version.json) y muestra un botón visible "Actualizar ahora".
// No hace falta apretar F5 ni borrar la caché a mano.
(function () {
  "use strict";
  var CHECK_EVERY_MS = 60 * 1000;
  var currentVersion = null;
  var swReg = null;
  var shown = false;

  function showUpdateBanner(info) {
    if (shown || document.getElementById("pwa-update-banner")) return;
    shown = true;
    var banner = document.createElement("div");
    banner.id = "pwa-update-banner";
    banner.setAttribute("role", "status");
    banner.innerHTML =
      '<div style="position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;padding:14px 22px;border-radius:30px;box-shadow:0 10px 40px rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;gap:14px;font-family:Inter,Segoe UI,Arial,sans-serif;max-width:94vw;flex-wrap:wrap;justify-content:center">' +
      '<span style="font-size:1rem">🚀 Hay una versión nueva de EcoTicke' + (info && info.message ? ": <i>" + String(info.message).replace(/[<>&]/g, "") + "</i>" : "") + "</span>" +
      '<button id="pwa-update-btn" type="button" style="background:#139b2d;color:#fff;border:none;padding:10px 20px;border-radius:20px;cursor:pointer;font-weight:bold;font-size:.95rem">Actualizar ahora</button>' +
      '<button id="pwa-update-later" type="button" aria-label="Más tarde" style="background:transparent;color:#cbd5e1;border:none;cursor:pointer;font-size:1.2rem">×</button>' +
      "</div>";
    document.body.appendChild(banner);
    document.getElementById("pwa-update-btn").addEventListener("click", applyUpdate);
    document.getElementById("pwa-update-later").addEventListener("click", function () {
      banner.remove();
      shown = false;
      setTimeout(function () { if (!document.getElementById("pwa-update-banner")) showUpdateBanner(info); }, 10 * 60 * 1000);
    });
  }

  function applyUpdate() {
    var btn = document.getElementById("pwa-update-btn");
    if (btn) btn.textContent = "Actualizando…";
    var tasks = [];
    if (swReg) {
      tasks.push(swReg.update().catch(function () {}));
      if (swReg.waiting) swReg.waiting.postMessage({ type: "SKIP_WAITING" });
    }
    if (window.caches && caches.keys) {
      tasks.push(caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); }).catch(function () {}));
    }
    Promise.all(tasks).finally(function () {
      var url = new URL(location.href);
      url.searchParams.set("v", Date.now().toString(36));
      location.replace(url.toString());
    });
  }

  function checkVersion() {
    fetch("/version.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.version) return;
        if (currentVersion === null) { currentVersion = d.version; return; }
        if (d.version !== currentVersion) showUpdateBanner(d);
      })
      .catch(function () { /* sin conexión: se reintenta en el próximo ciclo */ });
  }

  // Limpia el ?v= que agrega applyUpdate
  try {
    var u = new URL(location.href);
    if (u.searchParams.has("v")) { u.searchParams.delete("v"); history.replaceState(null, "", u.pathname + (u.search || "") + u.hash); }
  } catch (e) {}

  checkVersion();
  setInterval(checkVersion, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) checkVersion(); });
  window.addEventListener("focus", checkVersion);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").then(function (reg) {
        swReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner();
        reg.addEventListener("updatefound", function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener("statechange", function () {
            if (nw.state === "installed" && navigator.serviceWorker.controller) showUpdateBanner();
          });
        });
      }).catch(function (err) { console.warn("Service Worker:", err); });
    });
  }
})();
