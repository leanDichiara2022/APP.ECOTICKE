// public/js/ads-guard.js
// Doble seguridad para cumplir las políticas de Google AdSense:
// "No se publican anuncios en pantallas sin contenido del editor".
//
// El script de AdSense solo está en páginas editoriales con contenido real
// (Inicio, Cómo funciona, Guías, Preguntas frecuentes, Calculadora).
// Además, este guardián PAUSA las solicitudes de anuncios si:
//   - la página no está marcada como editorial (<meta name="ecoticke-ads" content="editorial">),
//   - el contenido visible es escaso,
//   - se abre como app instalada (PWA) o dentro del conector,
//   - la ruta es del panel de trabajo, login, configuración, vista previa, etc.
// Y nunca deja que aparezcan anuncios dentro de modales, avisos o banners.
(function () {
  "use strict";
  var MIN_WORDS = 350;
  var BLOCKED_PATHS = /^\/(main|login|register|configuracion|tickets|sorteos|videos|vistaprevia|contacto|politica-de-privacidad|terminos-y-condiciones|cookies|sobre-nosotros|novedades|404)(\.html)?(\/|$)/i;

  function wordCount() {
    var main = document.querySelector("main") || document.body;
    var text = (main.innerText || main.textContent || "").replace(/\s+/g, " ").trim();
    return text ? text.split(" ").length : 0;
  }

  function shouldPause() {
    var meta = document.querySelector('meta[name="ecoticke-ads"]');
    if (!meta || meta.getAttribute("content") !== "editorial") return "página no editorial";
    if (BLOCKED_PATHS.test(location.pathname)) return "ruta sin anuncios";
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return "modo app";
    if (/Electron/i.test(navigator.userAgent)) return "conector";
    if (wordCount() < MIN_WORDS) return "contenido insuficiente";
    return null;
  }

  // Nunca mostrar anuncios dentro de modales, avisos de cookies o banners de actualización
  var css = document.createElement("style");
  css.textContent =
    "[role=dialog] ins.adsbygoogle,.eco-overlay ins.adsbygoogle,#cookie-consent-banner ins.adsbygoogle," +
    "#pwa-update-banner ins.adsbygoogle,#webModal ins.adsbygoogle{display:none!important}";
  document.head.appendChild(css);

  var reason = shouldPause();
  if (reason) {
    window.adsbygoogle = window.adsbygoogle || [];
    window.adsbygoogle.pauseAdRequests = 1;
    document.querySelectorAll("ins.adsbygoogle").forEach(function (el) { el.remove(); });
    if (window.console) console.info("[EcoTicke] Anuncios pausados: " + reason);
  }
})();
