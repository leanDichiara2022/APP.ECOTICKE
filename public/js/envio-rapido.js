/* =====================================================================
   EcoTicke · Envío rápido ("Vista previa lista para enviar")
   ---------------------------------------------------------------------
   Un único modal para TODOS los flujos:
     - impresión capturada por el Conector de Windows (source: "spool")
     - remito / factura generados en el panel     (source: "generado")
     - archivo subido a mano                       (source: "manual")
     - "Probar sin impresora"                      (source: "demo")

   Pensado para NO usar papel: funciona igual si no hay ninguna impresora.
   "Imprimir en papel" solo aparece si el conector detecta una impresora física.

   Velocidad:
     - la vista previa se muestra al instante con el archivo local (blob:)
     - la subida a la nube arranca en segundo plano apenas se abre el modal
     - el link de WhatsApp se arma en el navegador y se abre en el mismo clic
       (así el navegador no bloquea la ventana); el historial se guarda en paralelo
   ===================================================================== */
(function () {
  "use strict";

  var CONNECTOR = "http://localhost:3005";
  var state = null; // envío en curso
  var connector = { online: false, supported: false, physicalPrinters: [], version: null, checkedAt: 0 };

  /* ---------------- utilidades ---------------- */
  function $(id) { return document.getElementById(id); }
  function token() { try { return localStorage.getItem("authToken") || ""; } catch (e) { return ""; } }
  function authHeaders(extra) {
    var h = extra || {};
    var t = token();
    if (t) h.Authorization = "Bearer " + t;
    return h;
  }
  function isMobile() {
    var ua = navigator.userAgent || "";
    var isIpadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || isIpadOS;
  }
  function isWindows() {
    if (isMobile()) return false;
    var plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    var ua = navigator.userAgent || "";
    return /Win/i.test(plat) || /Windows/i.test(ua);
  }
  function isStandalonePwa() {
    return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  }
  connector.supported = isWindows();
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toast(msg, type) {
    var t = document.createElement("div");
    t.className = "eco-toast " + (type === "error" ? "eco-toast-error" : "eco-toast-ok");
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.style.opacity = "0"; setTimeout(function () { t.remove(); }, 400); }, 3200);
  }
  function fetchTimeout(url, opts, ms) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var id = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || 2000);
    var o = opts || {};
    if (ctrl) o.signal = ctrl.signal;
    return fetch(url, o).finally(function () { clearTimeout(id); });
  }
  function mimeFromName(name) {
    var ext = String(name || "").split(".").pop().toLowerCase();
    if (ext === "png") return "image/png";
    if (ext === "jpg" || ext === "jpeg" || ext === "jfif") return "image/jpeg";
    if (ext === "webp") return "image/webp";
    if (ext === "gif") return "image/gif";
    if (ext === "bmp") return "image/bmp";
    if (ext === "avif") return "image/avif";
    if (ext === "heic") return "image/heic";
    if (ext === "heif") return "image/heif";
    if (ext === "doc") return "application/msword";
    if (ext === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    return "application/pdf";
  }

  function compressImageIfNeeded(file) {
    var MAX_BYTES = 2.5 * 1024 * 1024;
    var type = (file && (file.type || mimeFromName(file.name))) || "";
    if (!file || !/^image\/(jpeg|jpg|png|webp)$/i.test(type) || file.size <= MAX_BYTES) {
      return Promise.resolve(file);
    }
    return new Promise(function (resolve) {
      var done = false;
      var tmpUrl = "";
      var timer = setTimeout(function () { finish(file); }, 8000);
      function finish(result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (tmpUrl) { try { URL.revokeObjectURL(tmpUrl); } catch (e) {} }
        resolve(result || file);
      }
      try {
        tmpUrl = URL.createObjectURL(file);
        var img = new Image();
        img.onerror = function () { finish(file); };
        img.onload = function () {
          try {
            var w = img.naturalWidth || img.width || 0;
            var h = img.naturalHeight || img.height || 0;
            if (!w || !h) return finish(file);
            var maxSide = 1600;
            if (w > maxSide || h > maxSide) {
              var ratio = Math.min(maxSide / w, maxSide / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            var canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            var ctx = canvas.getContext("2d");
            if (!ctx || !canvas.toBlob) return finish(file);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            var baseName = String(file.name || "imagen").replace(/\.[^.]+$/, "") || "imagen";
            function toJpg(quality, retry) {
              canvas.toBlob(function (blob) {
                if (!blob || !blob.size) return finish(file);
                if (retry && blob.size > 3.5 * 1024 * 1024) {
                  return toJpg(0.65, false);
                }
                if (blob.size < file.size) {
                  return finish(new File([blob], baseName + ".jpg", { type: "image/jpeg" }));
                }
                finish(file);
              }, "image/jpeg", quality);
            }
            toJpg(0.82, true);
          } catch (err) {
            finish(file);
          }
        };
        img.src = tmpUrl;
      } catch (e) {
        finish(file);
      }
    });
  }

  /* ------- número de WhatsApp (misma regla que el servidor) ------- */
  function normalizarNumero(raw, countryCode) {
    var cc = String(countryCode || "+54").replace(/\D/g, "") || "54";
    var num = String(raw || "").replace(/\D/g, "").replace(/^0+/, "");
    if (!num) throw new Error("Ingresá el celular del cliente");
    if (cc === "54") {
      if (num.indexOf("549") === 0 && num.length === 13) return num;
      if (num.indexOf("54") === 0 && num.length === 12) num = num.slice(2);
      if (num.length === 12) {
        for (var len = 2; len <= 4; len++) {
          if (num.substr(len, 2) === "15") { num = num.slice(0, len) + num.slice(len + 2); break; }
        }
      }
      if (num.length !== 10) throw new Error("El celular debe tener 10 dígitos: código de área sin 0 + número sin 15 (ej: 2392538059)");
      return "549" + num;
    }
    if (num.indexOf(cc) === 0) return num;
    var f = cc + num;
    if (f.length < 10 || f.length > 15) throw new Error("Número inválido");
    return f;
  }

  /* ---------------- conector local ---------------- */
  function checkConnector(force) {
    if (!isWindows()) {
      connector.online = false;
      connector.supported = false;
      connector.status = "unsupported_os";
      connector.printerInstalled = false;
      connector.driverMissing = false;
      connector.isDefaultPrinter = false;
      connector.lastError = null;
      connector.physicalPrinters = [];
      connector.checkedAt = Date.now();
      document.dispatchEvent(new CustomEvent("eco-connector", { detail: connector }));
      return Promise.resolve(connector);
    }
    connector.supported = true;
    if (!force && Date.now() - connector.checkedAt < 10000) return Promise.resolve(connector);
    var qs = "?origin=" + encodeURIComponent(location.origin) + (force ? "&refresh=1" : "");
    return fetchTimeout(CONNECTOR + "/api/printer/status" + qs, {}, 3500)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        connector.online = !!(d && d.success);
        connector.status = (d && d.status) || (d && d.printerInstalled ? "ready" : "printer_missing");
        connector.printerInstalled = !!(d && d.printerInstalled);
        connector.driverMissing = !!(d && d.driverMissing);
        connector.isDefaultPrinter = !!(d && d.isDefaultPrinter);
        connector.lastError = (d && d.lastError) || null;
        connector.installLogPath = (d && d.installLogPath) || "C:\\ProgramData\\TickECO\\install.log";
        connector.physicalPrinters = (d && d.physicalPrinters) || [];
        connector.version = (d && d.version) || null;
        connector.checkedAt = Date.now();
        return connector;
      })
      .catch(function () {
        connector.online = false;
        connector.status = "offline";
        connector.printerInstalled = false;
        connector.driverMissing = false;
        connector.isDefaultPrinter = false;
        connector.lastError = null;
        connector.physicalPrinters = [];
        connector.checkedAt = Date.now();
        return connector;
      })
      .then(function (c) {
        document.dispatchEvent(new CustomEvent("eco-connector", { detail: c }));
        return c;
      });
  }

  function repairPrinter() {
    return fetchTimeout(CONNECTOR + "/api/printer/repair", { method: "POST" }, 180000)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        checkConnector(true);
        return d;
      });
  }

  function setDefaultPrinter() {
    return fetchTimeout(CONNECTOR + "/api/printer/set-default", { method: "POST" }, 15000)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        checkConnector(true);
        return d;
      });
  }

  /* ---------------- estilos + modal ---------------- */
  function ensureModal() {
    if ($("ecoEnvioModal")) return;
    var css = document.createElement("style");
    css.textContent =
      ".eco-overlay{position:fixed;inset:0;background:rgba(15,23,42,.86);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;z-index:9998;padding:12px}" +
      ".eco-overlay.eco-hidden{display:none}" +
      ".eco-modal{background:#fff;border-radius:14px;width:100%;max-width:980px;max-height:96vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.35);font-family:Inter,Segoe UI,Arial,sans-serif;color:#1f2937}" +
      ".eco-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:16px 20px;border-bottom:1px solid #e5e7eb}" +
      ".eco-head h3{margin:0;color:#139b2d;font-size:1.25rem}.eco-head p{margin:4px 0 0;color:#64748b;font-size:.9rem}" +
      ".eco-x{background:none;border:none;font-size:1.6rem;line-height:1;cursor:pointer;color:#64748b}" +
      ".eco-body{display:grid;grid-template-columns:1.15fr 1fr;gap:18px;padding:16px 20px}" +
      "@media(max-width:820px){.eco-body{grid-template-columns:1fr}}" +
      ".eco-preview{border:1px solid #e5e7eb;border-radius:10px;background:#f8fafc;height:460px;overflow:hidden;display:flex;align-items:center;justify-content:center}" +
      "@media(max-width:820px){.eco-preview{height:340px}}" +
      ".eco-preview iframe,.eco-preview object,.eco-preview img{width:100%;height:100%;border:0;object-fit:contain;background:#fff}" +
      ".eco-preview .eco-nopreview{text-align:center;color:#475569;padding:20px}" +
      ".eco-status{font-size:.85rem;margin:8px 0 0;color:#475569;min-height:1.2em;display:flex;align-items:center;flex-wrap:wrap;gap:8px}" +
      ".eco-open-link{color:#0284c7;font-weight:700;text-decoration:underline}" +
      ".eco-field{margin-bottom:10px;position:relative}.eco-field label{display:block;font-weight:600;font-size:.9rem;margin-bottom:4px;color:#334155}" +
      ".eco-field input,.eco-field select,.eco-field textarea{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:1rem;font-family:inherit}" +
      ".eco-field textarea{font-size:.93rem;resize:vertical}" +
      ".eco-field input:focus,.eco-field textarea:focus{outline:2px solid #139b2d;border-color:#139b2d}" +
      ".eco-suggest{position:absolute;left:0;right:0;top:100%;background:#fff;border:1px solid #cbd5e1;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15);max-height:170px;overflow-y:auto;z-index:20;margin-top:2px;display:none}" +
      ".eco-suggest-item{padding:8px 10px;cursor:pointer;border-bottom:1px solid #f1f5f9;font-size:.88rem;line-height:1.3}" +
      ".eco-suggest-item:last-child{border-bottom:none}" +
      ".eco-suggest-item:hover{background:#f0fdf4}" +
      ".eco-phone{display:flex;gap:6px}.eco-phone select{width:auto;flex:0 0 auto}" +
      ".eco-check{display:flex;align-items:center;gap:8px;font-size:.92rem;margin:4px 0 12px;cursor:pointer}" +
      ".eco-btns{display:grid;grid-template-columns:1fr 1fr;gap:8px}" +
      ".eco-btn{border:none;border-radius:9px;padding:12px 10px;font-weight:700;font-size:.98rem;cursor:pointer;color:#fff;display:flex;align-items:center;justify-content:center;gap:6px;text-decoration:none}" +
      ".eco-btn:disabled{opacity:.6;cursor:wait}" +
      ".eco-wa{background:#25D366}.eco-wa:hover{background:#1ebe5d}" +
      ".eco-mail{background:#0284c7}.eco-mail:hover{background:#0369a1}" +
      ".eco-dl{background:#475569}.eco-share{background:#7c3aed}.eco-print{background:#111827}.eco-close{background:#e5e7eb;color:#111827}" +
      ".eco-wide{grid-column:1/-1}" +
      ".eco-note{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;border-radius:8px;padding:10px 12px;font-size:.88rem;margin-bottom:12px}" +
      ".eco-fallback{margin-top:10px;padding:10px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;font-size:.9rem}" +
      ".eco-fallback a{font-weight:700;color:#c2410c}" +
      ".eco-hidden-el{display:none!important}" +
      ".eco-toast{position:fixed;top:18px;left:50%;transform:translateX(-50%);padding:12px 22px;border-radius:8px;color:#fff;font-weight:700;z-index:10000;box-shadow:0 6px 18px rgba(0,0,0,.25);transition:opacity .4s;font-family:Inter,Segoe UI,Arial,sans-serif}" +
      ".eco-toast-ok{background:#16a34a}.eco-toast-error{background:#dc2626}";
    document.head.appendChild(css);

    var wrap = document.createElement("div");
    wrap.id = "ecoEnvioModal";
    wrap.className = "eco-overlay eco-hidden";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "ecoTitle");
    wrap.innerHTML =
      '<div class="eco-modal">' +
      '  <div class="eco-head"><div><h3 id="ecoTitle">✅ Vista previa lista para enviar</h3><p id="ecoSubtitle"></p></div>' +
      '  <button type="button" class="eco-x" id="ecoX" aria-label="Cerrar">×</button></div>' +
      '  <div class="eco-body">' +
      '    <div><div class="eco-preview" id="ecoPreview"></div><div class="eco-status"><span id="ecoStatus" aria-live="polite"></span><a id="ecoOpenLink" class="eco-open-link eco-hidden-el" target="_blank" rel="noopener">Abrir archivo</a></div></div>' +
      '    <div>' +
      '      <div class="eco-note" id="ecoNoPrinter">🌱 <b>No hace falta impresora.</b> Mandá el comprobante por WhatsApp o Email y ahorrá papel.</div>' +
      '      <div class="eco-field"><label for="ecoName">👤 Nombre del cliente (opcional)</label><input id="ecoName" type="text" autocomplete="off" placeholder="Ej: Juan Pérez"><div class="eco-suggest" id="ecoSuggestName"></div></div>' +
      '      <div class="eco-field"><label for="ecoPhone">📱 WhatsApp del cliente</label><div class="eco-phone">' +
      '        <select id="ecoCountry" aria-label="Código de país"><option value="+54">+54 9 (AR)</option><option value="+55">+55 (BR)</option><option value="+598">+598 (UY)</option><option value="+56">+56 (CL)</option><option value="+1">+1 (US)</option></select>' +
      '        <input id="ecoPhone" type="tel" inputmode="numeric" autocomplete="off" placeholder="Área sin 0 + número sin 15 (ej: 2392538059)"></div><div class="eco-suggest" id="ecoSuggestPhone"></div></div>' +
      '      <div class="eco-field"><label for="ecoEmail">✉️ Email (si no tiene WhatsApp)</label><input id="ecoEmail" type="email" autocomplete="off" placeholder="cliente@correo.com"><div class="eco-suggest" id="ecoSuggestEmail"></div></div>' +
      '      <div class="eco-field"><label for="ecoExtra">📝 Detalles extra (opcional)</label><textarea id="ecoExtra" rows="2" placeholder="Ej: Garantía 30 días, gracias por tu compra..."></textarea></div>' +
      '      <label class="eco-check"><input type="checkbox" id="ecoSave" checked> ¿Desea guardar este contacto?</label>' +
      '      <div class="eco-btns">' +
      '        <button type="button" class="eco-btn eco-wa eco-wide" id="ecoWa">💬 Enviar por WhatsApp</button>' +
      '        <button type="button" class="eco-btn eco-mail eco-wide" id="ecoMail">✉️ Enviar por Email</button>' +
      '        <button type="button" class="eco-btn eco-dl" id="ecoDl">⬇️ Descargar</button>' +
      '        <button type="button" class="eco-btn eco-share" id="ecoShare">📤 Compartir</button>' +
      '        <button type="button" class="eco-btn eco-print eco-wide eco-hidden-el" id="ecoPrint">🖨️ Imprimir en papel</button>' +
      '        <button type="button" class="eco-btn eco-close eco-wide" id="ecoClose">Cerrar</button>' +
      '      </div>' +
      '      <div id="ecoFallback"></div>' +
      '    </div>' +
      '  </div>' +
      "</div>";
    document.body.appendChild(wrap);

    $("ecoX").onclick = close;
    $("ecoClose").onclick = close;
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && state) close(); });
    $("ecoWa").onclick = sendWhatsapp;
    $("ecoMail").onclick = sendEmail;
    $("ecoDl").onclick = download;
    $("ecoShare").onclick = shareFile;
    $("ecoPrint").onclick = printPaper;
    $("ecoPhone").addEventListener("keydown", function (e) { if (e.key === "Enter") sendWhatsapp(); });
    $("ecoEmail").addEventListener("keydown", function (e) { if (e.key === "Enter") sendEmail(); });

    // Autocompletado de contactos dentro del modal
    function hideSuggests() {
      ["ecoSuggestName", "ecoSuggestPhone", "ecoSuggestEmail"].forEach(function (id) {
        var box = $(id);
        if (box) { box.style.display = "none"; box.innerHTML = ""; }
      });
    }
    var searchTimer = null;
    function bindSuggest(inputId, boxId) {
      var inp = $(inputId), box = $(boxId);
      if (!inp || !box) return;
      inp.addEventListener("input", function () {
        var q = inp.value.trim();
        clearTimeout(searchTimer);
        if (q.length < 2) { box.style.display = "none"; return; }
        searchTimer = setTimeout(function () {
          fetch("/api/contacts/search?query=" + encodeURIComponent(q), {
            credentials: "include",
            headers: authHeaders(),
          })
            .then(function (r) { return r.ok ? r.json() : { contacts: [] }; })
            .then(function (d) {
              var list = Array.isArray(d && d.contacts) ? d.contacts : (d && (d._id || d.phone || d.email || d.name) ? [d] : []);
              if (!list.length) { box.style.display = "none"; return; }
              box.innerHTML = "";
              list.slice(0, 6).forEach(function (c) {
                var item = document.createElement("div");
                item.className = "eco-suggest-item";
                item.textContent = (c.name || "Cliente") + (c.phone ? " · " + c.phone : "") + (c.email ? " · " + c.email : "");
                item.addEventListener("click", function () {
                  if (c.name) $("ecoName").value = c.name;
                  if (c.phone) {
                    var ph = String(c.phone).replace(/\D/g, "");
                    if (ph.indexOf("549") === 0 && ph.length === 13) ph = ph.slice(3);
                    $("ecoPhone").value = ph;
                  }
                  if (c.email) $("ecoEmail").value = c.email;
                  hideSuggests();
                });
                box.appendChild(item);
              });
              box.style.display = "block";
            })
            .catch(function () { box.style.display = "none"; });
        }, 200);
      });
    }
    bindSuggest("ecoName", "ecoSuggestName");
    bindSuggest("ecoPhone", "ecoSuggestPhone");
    bindSuggest("ecoEmail", "ecoSuggestEmail");
    wrap.addEventListener("click", function (e) {
      if (!e.target.closest || !e.target.closest(".eco-field")) hideSuggests();
    });
  }

  function setStatus(msg, color) {
    var s = $("ecoStatus");
    if (!s) return;
    s.textContent = msg || "";
    s.style.color = color || "#475569";
  }
  function setOpenLink(url) {
    var a = $("ecoOpenLink");
    if (!a) return;
    if (url) {
      a.href = url;
      a.classList.remove("eco-hidden-el");
    } else {
      a.removeAttribute("href");
      a.classList.add("eco-hidden-el");
    }
  }
  function setFallback(html) { var f = $("ecoFallback"); if (f) f.innerHTML = html || ""; }

  function renderPreview(src, mime) {
    var box = $("ecoPreview");
    box.innerHTML = "";
    if (!src) { box.innerHTML = '<div class="eco-nopreview">Cargando vista previa…</div>'; return; }
    if ((mime || "").indexOf("image/") === 0) {
      var img = document.createElement("img");
      img.src = src; img.alt = "Vista previa del comprobante";
      box.appendChild(img);
    } else if ((mime || "") === "application/pdf") {
      if (isMobile()) {
        // Los navegadores móviles no muestran PDF embebido: botón para abrirlo
        box.innerHTML = '<div class="eco-nopreview"><div style="font-size:3rem">📄</div><p>Comprobante listo.</p>' +
          '<p><a class="eco-btn eco-dl" style="display:inline-flex;padding:10px 18px" target="_blank" rel="noopener" href="' + esc(src) + '">👁️ Ver comprobante</a></p></div>';
      } else {
        var fr = document.createElement("iframe");
        fr.title = "Vista previa del comprobante";
        fr.src = src + (src.indexOf("#") === -1 ? "#toolbar=0&navpanes=0&view=FitH" : "");
        box.appendChild(fr);
      }
    } else {
      box.innerHTML = '<div class="eco-nopreview"><div style="font-size:3rem">📎</div><p>' + esc(state && state.fileName) + "</p><p>Este tipo de archivo no tiene vista previa, pero se puede enviar igual.</p></div>";
    }
  }

  /* ---------------- subida en segundo plano ---------------- */
  function startUpload() {
    if (!state || state.uploaded || state.uploadPromise || !state.file) return;
    var my = state;
    var isBigImg = /^image\/(jpeg|jpg|png|webp)$/i.test(my.file.type || mimeFromName(my.fileName)) && my.file.size > 2.5 * 1024 * 1024;
    setStatus(isBigImg ? "🗜️ Optimizando imagen para envío rápido…" : "☁️ Preparando el link para enviar…");
    my.uploadPromise = compressImageIfNeeded(my.file).then(function (uploadFile) {
      if (state === my && isBigImg) setStatus("☁️ Preparando el link para enviar…");
      var fd = new FormData();
      fd.append("archivo", uploadFile, uploadFile.name || my.fileName);
      fd.append("origen", my.source === "spool" ? "conector" : my.source);
      return fetch("/api/pdf/upload", { method: "POST", body: fd, headers: authHeaders(), credentials: "include" });
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || !d.fileName) throw new Error(d.error || (r.status === 413 ? "El archivo es demasiado grande (máx. 4 MB)" : "No se pudo subir el archivo"));
          return d;
        });
      })
      .then(function (d) {
        var isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(location.hostname);
        var abs = (isLocalHost || !d.absoluteUrl) ? (location.origin + d.pdfUrl) : d.absoluteUrl;
        my.uploaded = {
          fileName: d.fileName,
          relativeUrl: d.pdfUrl,
          absoluteUrl: abs,
        };
        if (state === my) {
          setStatus("✅ Link listo para enviar", "#15803d");
          setOpenLink(my.uploaded.absoluteUrl);
        }
        return my.uploaded;
      })
      .catch(function (e) {
        my.uploadPromise = null;
        if (state === my) {
          setStatus("❌ " + e.message + ". Tocá WhatsApp o Email para reintentar.", "#b91c1c");
        }
        throw e;
      });
    my.uploadPromise.catch(function () {});
  }

  function ensureUploaded() {
    if (!state) return Promise.reject(new Error("No hay comprobante"));
    if (state.uploaded) return Promise.resolve(state.uploaded);
    if (!state.uploadPromise) startUpload();
    return state.uploadPromise;
  }

  // Si el comprobante ya está en la nube (remito/factura) se baja en segundo plano
  // para poder compartirlo como archivo desde el celular.
  function ensureFile() {
    if (!state) return Promise.reject(new Error("No hay comprobante"));
    if (state.file) return Promise.resolve(state.file);
    var my = state;
    return fetch(my.uploaded.relativeUrl).then(function (r) { return r.blob(); }).then(function (b) {
      my.file = new File([b], my.fileName, { type: my.mime });
      return my.file;
    });
  }

  /* ---------------- abrir / cerrar ---------------- */
  function open(opts) {
    opts = opts || {};
    ensureModal();
    if (state && state.blobUrl) { try { URL.revokeObjectURL(state.blobUrl); } catch (e) {} }

    var file = opts.file || null;
    var fileName = opts.fileName || (file && file.name) || (opts.uploaded && opts.uploaded.fileName) || "comprobante.pdf";
    var mime = opts.mime || (file && file.type) || mimeFromName(fileName);
    if (file && !(file instanceof File)) file = new File([file], fileName, { type: mime });

    state = {
      file: file,
      fileName: fileName,
      mime: mime,
      source: opts.source || "manual",
      localPath: opts.localPath || null,
      uploaded: opts.uploaded || null,
      uploadPromise: null,
      blobUrl: file ? URL.createObjectURL(file) : null,
      docNombre: opts.docNombre || "comprobante",
      mensaje: opts.mensaje || "",
      extra: opts.extra || "",
      onSent: opts.onSent || null,
      sent: false,
    };

    var subtitles = {
      spool: "🖨️ Capturado de tu sistema de facturación. Revisalo y envialo sin imprimir.",
      generado: "🧾 Comprobante generado. Revisalo y envialo a tu cliente.",
      manual: "📂 Archivo cargado. Revisalo y envialo a tu cliente.",
      demo: "🧪 Prueba sin impresora: así lo recibe tu cliente. Podés enviártelo a vos mismo.",
    };
    $("ecoSubtitle").textContent = subtitles[state.source] || subtitles.manual;

    var p = opts.prefill || {};
    $("ecoName").value = p.name || "";
    $("ecoEmail").value = p.email || "";
    if ($("ecoExtra")) $("ecoExtra").value = opts.extra || "";
    var phone = String(p.phone || "").replace(/\D/g, "");
    if (phone.indexOf("549") === 0 && phone.length === 13) phone = phone.slice(3);
    $("ecoPhone").value = phone;
    if (p.countryCode) $("ecoCountry").value = p.countryCode;
    $("ecoSave").checked = p.saveContact !== false;
    ["ecoSuggestName", "ecoSuggestPhone", "ecoSuggestEmail"].forEach(function (id) {
      var b = $(id); if (b) { b.style.display = "none"; b.innerHTML = ""; }
    });
    setFallback("");
    setStatus(state.uploaded ? "✅ Link listo para enviar" : "", state.uploaded ? "#15803d" : null);
    setOpenLink(state.uploaded ? (state.uploaded.absoluteUrl || (location.origin + state.uploaded.relativeUrl)) : "");

    // botones según capacidades
    var canShare = isMobile() && (!!navigator.canShare || !!navigator.share);
    $("ecoShare").classList.toggle("eco-hidden-el", !canShare);
    $("ecoDl").classList.toggle("eco-wide", !canShare);
    ["ecoWa", "ecoMail", "ecoDl", "ecoShare", "ecoPrint"].forEach(function (id) { $(id).disabled = false; });
    $("ecoWa").textContent = "💬 Enviar por WhatsApp";
    $("ecoMail").textContent = "✉️ Enviar por Email";
    $("ecoPrint").textContent = "🖨️ Imprimir en papel";
    updatePrinterUi();

    renderPreview(state.blobUrl || (state.uploaded && state.uploaded.relativeUrl), mime);
    $("ecoEnvioModal").classList.remove("eco-hidden");
    document.body.style.overflow = "hidden";

    // arrancar subida en segundo plano (velocidad)
    startUpload();
    // estado de impresora física (no bloquea)
    checkConnector().then(updatePrinterUi);

    setTimeout(function () {
      var target = opts.focus === "email" ? $("ecoEmail") : (!$("ecoPhone").value ? $("ecoPhone") : $("ecoWa"));
      if (target && !isMobile()) target.focus();
    }, 50);
  }

  function updatePrinterUi() {
    if (!state || !$("ecoPrint")) return;
    var hasPhysical = connector.online && connector.physicalPrinters.length > 0;
    var canPrint = hasPhysical && (state.localPath || state.file);
    $("ecoPrint").classList.toggle("eco-hidden-el", !canPrint);
    $("ecoNoPrinter").classList.toggle("eco-hidden-el", hasPhysical);
  }

  function close() {
    if (!state) return;
    var my = state;
    $("ecoEnvioModal").classList.add("eco-hidden");
    document.body.style.overflow = "";
    $("ecoPreview").innerHTML = "";
    // limpiar el archivo temporal del spool (la copia en la nube queda para el link)
    if (my.localPath && isWindows()) {
      fetch(CONNECTOR + "/api/printer/delete-spool", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filePath: my.localPath }),
      }).catch(function () {});
    }
    setTimeout(function () { if (my.blobUrl) { try { URL.revokeObjectURL(my.blobUrl); } catch (e) {} } }, 2000);
    state = null;
  }

  function markSent(method) {
    if (!state) return;
    state.sent = true;
    if (typeof state.onSent === "function") { try { state.onSent(method); } catch (e) {} }
  }

  /* ---------------- acciones ---------------- */
  function buildMessage(up) {
    var name = $("ecoName").value.trim();
    var extraVal = ($("ecoExtra") ? $("ecoExtra").value.trim() : "") || state.extra || "";
    if (state.mensaje) {
      var msg = String(state.mensaje).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|\uFFFD/g, "").replace(/ +,/g, ",").replace(/ {2,}/g, " ").trim();
      if (name) {
        if (/^Hola\b/i.test(msg)) {
          msg = msg.replace(/^Hola\b/i, "Hola " + name);
        } else {
          msg = "Hola " + name + ", " + msg;
        }
      }
      if (extraVal && msg.indexOf(extraVal) === -1) {
        msg += "\n\n" + extraVal;
      }
      return msg;
    }
    return ("Hola" + (name ? " " + name : "") + ", acá tenés tu " + state.docNombre + ":\n\n" + up.absoluteUrl + (extraVal ? "\n\n" + extraVal : "") + "\n\nComprobante digital sin papel - EcoTicke").replace(/\uFFFD/g, "");
  }

  function sendWhatsapp() {
    if (!state) return;
    var my = state;
    var numero;
    try { numero = normalizarNumero($("ecoPhone").value, $("ecoCountry").value); }
    catch (e) { setStatus("⚠️ " + e.message, "#b45309"); $("ecoPhone").focus(); return; }
    setFallback("");

    function sendWaHistory(up) {
      fetch("/api/send/whatsapp", {
        method: "POST",
        keepalive: true,
        credentials: "include",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          filename: up.fileName, phone: numero, countryCode: $("ecoCountry").value,
          fullName: $("ecoName").value.trim(), saveContact: $("ecoSave").checked, docNombre: my.docNombre,
          extra: ($("ecoExtra") ? $("ecoExtra").value.trim() : "") || my.extra || "",
        }),
      }).catch(function () {});
    }

    var mobileOrPwa = isMobile() || isStandalonePwa();
    var btn = $("ecoWa");
    btn.disabled = true;
    btn.textContent = my.uploaded ? "⏳ Abriendo WhatsApp…" : "⏳ Preparando comprobante…";

    // Si el link ya está listo (lo normal: se subió en segundo plano), se abre en el mismo clic.
    if (my.uploaded) {
      var directLink = "https://wa.me/" + numero + "?text=" + encodeURIComponent(buildMessage(my.uploaded));
      var directOpened = false;
      if (isMobile() && isStandalonePwa()) {
        window.location.href = directLink;
        directOpened = true;
      } else {
        var directWin = window.open(directLink, "_blank");
        directOpened = !!directWin;
      }
      sendWaHistory(my.uploaded);
      markSent("whatsapp");
      if (directOpened) {
        setStatus("✅ WhatsApp abierto con el comprobante. Solo tocá Enviar.", "#15803d");
        toast("✅ WhatsApp abierto con el comprobante", "ok");
        setTimeout(function () { if (state === my) close(); }, 350);
      } else {
        setStatus("✅ Link listo. Tocá el botón de abajo para abrir WhatsApp.", "#15803d");
        setFallback('La ventana fue bloqueada por el navegador. <a class="eco-btn eco-wa" style="margin-top:6px" href="' + esc(directLink) + '" target="_blank" rel="noopener">👉 Tocá acá para abrir WhatsApp</a>');
      }
      btn.disabled = false;
      btn.textContent = "💬 Enviar por WhatsApp";
      return;
    }

    // Si todavía se está subiendo:
    // - En móvil/tablet/PWA NO abrimos about:blank (evita pestañas trabadas en iOS Safari/PWA)
    // - En PC preabrimos la pestaña en el mismo clic para evitar bloqueo de popups
    var win = null;
    if (!mobileOrPwa) {
      win = window.open("", "_blank");
      if (win) { try { win.document.write('<p style="font-family:sans-serif;padding:20px">Abriendo WhatsApp…</p>'); } catch (e) {} }
    }

    ensureUploaded().then(function (up) {
      var link = "https://wa.me/" + numero + "?text=" + encodeURIComponent(buildMessage(up));
      sendWaHistory(up);
      markSent("whatsapp");
      if (!mobileOrPwa && win && !win.closed) {
        win.location.href = link;
        setStatus("✅ WhatsApp abierto con el comprobante. Solo tocá Enviar.", "#15803d");
        toast("✅ WhatsApp abierto con el comprobante", "ok");
        setTimeout(function () { if (state === my) close(); }, 350);
      } else {
        setStatus("✅ Link listo. Tocá el botón de abajo para abrir WhatsApp.", "#15803d");
        setFallback('<a class="eco-btn eco-wa" style="margin-top:6px" href="' + esc(link) + '" target="_blank" rel="noopener">👉 Tocá acá para abrir WhatsApp</a>');
      }
    }).catch(function (e) {
      if (win && !win.closed) win.close();
      setStatus("❌ " + e.message, "#b91c1c");
    }).finally(function () {
      btn.disabled = false;
      btn.textContent = "💬 Enviar por WhatsApp";
    });
  }

  function sendEmail() {
    if (!state) return;
    var my = state;
    var email = $("ecoEmail").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setStatus("⚠️ Ingresá un email válido (ej: cliente@correo.com)", "#b45309");
      $("ecoEmail").focus();
      return;
    }
    setFallback("");
    var btn = $("ecoMail");
    btn.disabled = true;
    btn.textContent = "⏳ Enviando email…";

    var upRef = null;
    ensureUploaded().then(function (up) {
      upRef = up;
      return fetch("/api/send/email", {
        method: "POST",
        credentials: "include",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          filename: up.fileName, email: email, fullName: $("ecoName").value.trim(),
          saveContact: $("ecoSave").checked, docNombre: my.docNombre,
          extra: ($("ecoExtra") ? $("ecoExtra").value.trim() : "") || my.extra || "",
        }),
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); });
    }).then(function (res) {
      if (!res.ok || !res.d.success) throw Object.assign(new Error(res.d.error || "No se pudo enviar el email"), { mailFallback: true });
      setStatus("✅ Email enviado a " + email + (res.d.adjunto ? " (con el archivo adjunto)" : ""), "#15803d");
      toast("✅ Email enviado", "ok");
      markSent("email");
      setTimeout(function () { if (state === my) close(); }, 500);
    }).catch(function (e) {
      setStatus("❌ " + e.message, "#b91c1c");
      if (upRef) {
        var subject = "Tu " + my.docNombre;
        var body = buildMessage(upRef);
        var mailto = "mailto:" + encodeURIComponent(email) + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
        setFallback('¿No salió? <a href="' + esc(mailto) + '">✉️ Abrilo con tu propio programa de correo</a> (el link al comprobante ya va escrito).');
      }
    }).finally(function () {
      btn.disabled = false;
      btn.textContent = "✉️ Enviar por Email";
    });
  }

  function download() {
    if (!state) return;
    var href = state.blobUrl || (state.uploaded && state.uploaded.relativeUrl);
    if (!href) return;
    var a = document.createElement("a");
    a.href = href;
    a.download = state.fileName;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function shareFile() {
    if (!state) return;
    var my = state;
    ensureFile().then(function (file) {
      var data = { files: [file], title: "Comprobante", text: "Tu " + my.docNombre };
      if (navigator.canShare && navigator.canShare({ files: [file] })) return navigator.share(data);
      return ensureUploaded().then(function (up) { return navigator.share({ title: "Comprobante", text: buildMessage(up) }); });
    }).then(function () { markSent("share"); }).catch(function (e) {
      if (e && e.name !== "AbortError") setStatus("No se pudo compartir: " + e.message, "#b91c1c");
    });
  }

  function printPaper() {
    if (!state) return;
    var my = state;
    var btn = $("ecoPrint");
    btn.disabled = true;
    btn.textContent = "⏳ Imprimiendo…";
    var req;
    if (my.localPath) {
      req = fetch(CONNECTOR + "/api/printer/bypass-print", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filePath: my.localPath }),
      });
    } else {
      req = ensureFile().then(function (file) {
        return fetch(CONNECTOR + "/api/printer/print-file?name=" + encodeURIComponent(my.fileName), { method: "POST", body: file });
      });
    }
    req.then(function (r) { return r.json(); }).then(function (d) {
      if (!d.success) throw new Error(d.error || "No se pudo imprimir");
      my.localPath = null; // el conector ya lo limpió
      btn.textContent = "✅ Enviado a la impresora";
      toast("🖨️ Enviado a la impresora", "ok");
    }).catch(function (e) {
      btn.disabled = false;
      btn.textContent = "🖨️ Imprimir en papel";
      setStatus("❌ " + (e.message || "Error de impresión") + ". No hace falta imprimir: podés mandarlo por WhatsApp o Email.", "#b91c1c");
    });
  }

  /* ---------------- prueba sin impresora ---------------- */
  function demo() {
    var t0 = Date.now();
    return fetch("/api/pdf/demo", { headers: authHeaders(), credentials: "include" })
      .then(function (r) { if (!r.ok) throw new Error("No se pudo generar el ticket de prueba"); return r.blob(); })
      .then(function (b) {
        open({ file: new File([b], "ticket-de-prueba.pdf", { type: "application/pdf" }), source: "demo", docNombre: "ticket de prueba" });
        console.log("Vista previa de prueba en " + (Date.now() - t0) + " ms");
      })
      .catch(function (e) { toast("❌ " + e.message, "error"); });
  }

  /* ---------------- escuchar el conector (impresiones capturadas) ---------------- */
  var es = null, retry = 1000, processing = {}, focusBound = false;
  function bindFocusReconnect() {
    if (focusBound) return;
    focusBound = true;
    function onBack() {
      if (!connector.online) { retry = 1000; listenConnector(); }
    }
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) onBack(); });
  }
  function openFromSpool(filePath, fileName) {
    if (!filePath || processing[filePath]) return;
    processing[filePath] = true;
    var t0 = Date.now();
    fetch(CONNECTOR + "/api/printer/download-spool?path=" + encodeURIComponent(filePath))
      .then(function (r) { if (!r.ok) throw new Error("El archivo capturado ya no está disponible"); return r.blob(); })
      .then(function (blob) {
        var name = fileName || String(filePath).split(/[\\/]/).pop() || "ticket.pdf";
        if (!/\.\w{2,4}$/.test(name) || /_parsed\.pdf$/.test(name)) name = "ticket-" + Date.now() + ".pdf";
        var mime = blob.type && blob.type !== "application/octet-stream" ? blob.type : mimeFromName(name);
        open({ file: new File([blob], name, { type: mime }), source: "spool", localPath: filePath });
        toast("🖨️ ¡Nueva impresión capturada!", "ok");
        console.log("Vista previa abierta en " + (Date.now() - t0) + " ms");
      })
      .catch(function (e) { toast("❌ " + e.message, "error"); })
      .finally(function () { setTimeout(function () { delete processing[filePath]; }, 5000); });
  }

  function listenConnector() {
    if (!isWindows() || typeof EventSource === "undefined") {
      connector.supported = isWindows();
      connector.online = false;
      connector.status = "unsupported_os";
      document.dispatchEvent(new CustomEvent("eco-connector", { detail: connector }));
      return;
    }
    connector.supported = true;
    bindFocusReconnect();
    try { if (es) es.close(); } catch (e) {}
    es = new EventSource(CONNECTOR + "/api/printer/events?origin=" + encodeURIComponent(location.origin));
    es.onopen = function () { retry = 1000; checkConnector(true); };
    es.onmessage = function (e) {
      try {
        var d = JSON.parse(e.data);
        if (d && d.filePath) openFromSpool(d.filePath, d.fileName);
      } catch (err) { console.warn("Evento del conector inválido", err); }
    };
    es.onerror = function () {
      // Sin conector instalado o cerrado: no pasa nada, la web funciona igual.
      try { es.close(); } catch (e) {}
      connector.online = false;
      document.dispatchEvent(new CustomEvent("eco-connector", { detail: connector }));
      setTimeout(listenConnector, retry);
      retry = Math.min(retry + 1000, 4000);
    };
  }

  // ?spool=... (el conector abre el navegador cuando no había ningún panel abierto)
  function handleSpoolParam() {
    var params = new URLSearchParams(location.search);
    var sp = params.get("spool");
    if (sp) {
      params.delete("spool");
      var clean = location.pathname + (params.toString() ? "?" + params.toString() : "") + location.hash;
      try { history.replaceState(null, "", clean); } catch (e) {}
      openFromSpool(sp);
      return;
    }
    try {
      var pending = sessionStorage.getItem("pendingSpool");
      if (pending) {
        sessionStorage.removeItem("pendingSpool");
        openFromSpool(pending);
      }
    } catch (e) {}
  }

  window.EcoEnvio = {
    open: open,
    close: close,
    demo: demo,
    listenConnector: listenConnector,
    reconnect: function () { retry = 1000; listenConnector(); return checkConnector(true); },
    repairPrinter: repairPrinter,
    setDefaultPrinter: setDefaultPrinter,
    handleSpoolParam: handleSpoolParam,
    checkConnector: checkConnector,
    connector: connector,
    isWindows: isWindows,
    isMobile: isMobile,
    normalizarNumero: normalizarNumero,
    toast: toast,
  };
})();
