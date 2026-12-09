/* =====================================================================
   EcoTicke · UI de diálogos y notificaciones con identidad visual propia
   ---------------------------------------------------------------------
   Reemplaza alert() / confirm() nativos del navegador (que muestran
   "localhost:3000 dice" o el dominio) por modales estilizados "EcoTicke".
   ===================================================================== */
(function () {
  "use strict";

  if (window.EcoUI) return;

  var STYLE_ID = "eco-ui-styles";
  var QUEUE = [];
  var ACTIVE = null;

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      ".eco-ui-backdrop{position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.55);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;animation:ecoFadeIn .18s ease-out;}",
      ".eco-ui-dialog{width:100%;max-width:430px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,.26);border:1px solid #e2e8f0;font-family:'Inter',system-ui,-apple-system,sans-serif;animation:ecoPopIn .2s ease-out;}",
      ".eco-ui-head{display:flex;align-items:center;gap:10px;padding:14px 18px;background:linear-gradient(135deg,#139b2d 0%,#15803d 100%);color:#ffffff;}",
      ".eco-ui-head.eco-ui-violet{background:linear-gradient(135deg,#8b5cf6 0%,#6d28d9 100%);}",
      ".eco-ui-head.eco-ui-danger{background:linear-gradient(135deg,#dc2626 0%,#b91c1c 100%);}",
      ".eco-ui-head.eco-ui-warn{background:linear-gradient(135deg,#d97706 0%,#b45309 100%);}",
      ".eco-ui-logo{width:28px;height:28px;border-radius:8px;background:rgba(255,255,255,.16);padding:3px;object-fit:contain;flex-shrink:0;}",
      ".eco-ui-title{font-weight:800;font-size:1.05rem;letter-spacing:.01em;margin:0;flex:1;color:#ffffff;}",
      ".eco-ui-x{background:rgba(255,255,255,.18);border:none;color:#ffffff;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:1.1rem;line-height:1;font-weight:700;}",
      ".eco-ui-x:hover{background:rgba(255,255,255,.3);}",
      ".eco-ui-body{padding:20px 20px 14px;display:flex;align-items:flex-start;gap:12px;color:#0f172a;font-size:1rem;line-height:1.5;}",
      ".eco-ui-badge{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:1.25rem;flex-shrink:0;background:#dcfce7;color:#15803d;}",
      ".eco-ui-badge.error{background:#fee2e2;color:#b91c1c;}",
      ".eco-ui-badge.warning{background:#fef3c7;color:#b45309;}",
      ".eco-ui-badge.violet{background:#ede9fe;color:#6d28d9;}",
      ".eco-ui-msg{margin:0;white-space:pre-line;word-break:break-word;flex:1;}",
      ".eco-ui-foot{padding:12px 20px 18px;display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;}",
      ".eco-ui-btn{border:none;border-radius:10px;padding:10px 18px;font-weight:700;font-size:.95rem;cursor:pointer;font-family:inherit;transition:transform .12s,filter .15s;}",
      ".eco-ui-btn:hover{filter:brightness(.95);}",
      ".eco-ui-btn:active{transform:scale(.98);}",
      ".eco-ui-btn-cancel{background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;}",
      ".eco-ui-btn-ok{background:#139b2d;color:#ffffff;}",
      ".eco-ui-btn-ok.violet{background:#7c3aed;}",
      ".eco-ui-btn-ok.danger{background:#dc2626;}",
      ".eco-ui-toast-wrap{position:fixed;top:18px;right:18px;z-index:100000;display:flex;flex-direction:column;gap:10px;max-width:360px;pointer-events:none;}",
      ".eco-ui-toast{pointer-events:auto;background:#ffffff;color:#0f172a;border-left:5px solid #139b2d;border-radius:12px;padding:12px 16px;box-shadow:0 12px 28px rgba(15,23,42,.18);font-family:'Inter',system-ui,sans-serif;font-weight:600;font-size:.95rem;display:flex;align-items:center;gap:10px;animation:ecoPopIn .18s ease-out;transition:opacity .25s,transform .25s;}",
      ".eco-ui-toast.error{border-left-color:#dc2626;background:#fef2f2;color:#991b1b;}",
      ".eco-ui-toast.warning{border-left-color:#d97706;background:#fffbeb;color:#92400e;}",
      ".eco-ui-toast.violet{border-left-color:#7c3aed;background:#f5f3ff;color:#4c1d95;}",
      "@keyframes ecoFadeIn{from{opacity:0}to{opacity:1}}",
      "@keyframes ecoPopIn{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}",
    ].join("\n");
    var st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function nextModal() {
    if (ACTIVE || !QUEUE.length) return;
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", nextModal, { once: true });
      return;
    }
    ensureStyles();
    var item = QUEUE.shift();
    ACTIVE = item;

    var opts = item.opts || {};
    var type = opts.type || (opts.danger ? "error" : "info");
    var isConfirm = item.kind === "confirm";
    var headClass = opts.danger ? "eco-ui-danger" : (opts.violet ? "eco-ui-violet" : (type === "error" ? "eco-ui-danger" : (type === "warning" ? "eco-ui-warn" : "")));
    var badgeClass = opts.danger || type === "error" ? "error" : (type === "warning" ? "warning" : (opts.violet ? "violet" : ""));
    var iconMap = { success: "✅", error: "⚠️", warning: "⚠️", info: opts.violet ? "🎁" : "🌱" };
    var okBtnClass = opts.danger ? "danger" : (opts.violet ? "violet" : "");

    var backdrop = document.createElement("div");
    backdrop.className = "eco-ui-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.innerHTML =
      '<div class="eco-ui-dialog">' +
      '  <div class="eco-ui-head ' + headClass + '">' +
      '    <img class="eco-ui-logo" src="/images/TickECO-icon-white.png" alt="EcoTicke" onerror="this.style.display=\'none\'">' +
      '    <h3 class="eco-ui-title">' + esc(opts.title || "EcoTicke") + '</h3>' +
      '    <button type="button" class="eco-ui-x" aria-label="Cerrar">×</button>' +
      '  </div>' +
      '  <div class="eco-ui-body">' +
      '    <div class="eco-ui-badge ' + badgeClass + '">' + (opts.icon || iconMap[type] || "🌱") + '</div>' +
      '    <p class="eco-ui-msg">' + esc(item.message) + '</p>' +
      '  </div>' +
      '  <div class="eco-ui-foot">' +
      (isConfirm ? '    <button type="button" class="eco-ui-btn eco-ui-btn-cancel" data-eco-cancel>' + esc(opts.cancelText || "Cancelar") + "</button>" : "") +
      '    <button type="button" class="eco-ui-btn eco-ui-btn-ok ' + okBtnClass + '" data-eco-ok>' + esc(opts.confirmText || opts.buttonText || "Aceptar") + "</button>" +
      "  </div>" +
      "</div>";

    document.body.appendChild(backdrop);

    var okBtn = backdrop.querySelector("[data-eco-ok]");
    var cancelBtn = backdrop.querySelector("[data-eco-cancel]");
    var xBtn = backdrop.querySelector(".eco-ui-x");

    function finish(val) {
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
      ACTIVE = null;
      item.resolve(val);
      nextModal();
    }

    function onKey(e) {
      if (e.key === "Escape") finish(isConfirm ? false : undefined);
      else if (e.key === "Enter" && !isConfirm) finish(undefined);
    }

    document.addEventListener("keydown", onKey);
    okBtn.addEventListener("click", function () { finish(isConfirm ? true : undefined); });
    if (cancelBtn) cancelBtn.addEventListener("click", function () { finish(false); });
    xBtn.addEventListener("click", function () { finish(isConfirm ? false : undefined); });
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) finish(isConfirm ? false : undefined);
    });

    setTimeout(function () { try { okBtn.focus(); } catch (e) {} }, 10);
  }

  function alertBox(message, opts) {
    return new Promise(function (resolve) {
      QUEUE.push({ kind: "alert", message: String(message == null ? "" : message), opts: opts || {}, resolve: resolve });
      nextModal();
    });
  }

  function confirmBox(message, opts) {
    return new Promise(function (resolve) {
      QUEUE.push({ kind: "confirm", message: String(message == null ? "" : message), opts: opts || {}, resolve: resolve });
      nextModal();
    });
  }

  function toast(message, type) {
    if (!document.body) return;
    ensureStyles();
    var wrap = document.getElementById("ecoUiToastWrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "ecoUiToastWrap";
      wrap.className = "eco-ui-toast-wrap";
      document.body.appendChild(wrap);
    }
    var t = document.createElement("div");
    var kind = type === "error" ? "error" : (type === "warning" ? "warning" : (type === "violet" ? "violet" : "success"));
    t.className = "eco-ui-toast " + kind;
    var icon = kind === "error" ? "⚠️" : (kind === "warning" ? "⚠️" : (kind === "violet" ? "🎁" : "✅"));
    t.innerHTML = '<span>' + icon + '</span><span>' + esc(message) + "</span>";
    wrap.appendChild(t);
    setTimeout(function () {
      t.style.opacity = "0";
      t.style.transform = "translateY(-6px)";
      setTimeout(function () { t.remove(); }, 260);
    }, 3200);
  }

  window.EcoUI = {
    alert: alertBox,
    confirm: confirmBox,
    toast: toast,
  };
})();
