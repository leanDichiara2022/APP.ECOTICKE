// public/js/main.js
(function () {
  // --- 0. Detectar token en la URL y guardarlo (si vino por algún proxy/redirect)
  function getQueryParam(name) {
    const params = new URLSearchParams(window.location.search);
    return params.get(name);
  }

  const urlToken = getQueryParam("token");
  if (urlToken) {
    try {
      localStorage.setItem("authToken", urlToken);
    } catch (e) {
      console.warn("No se pudo guardar authToken en localStorage:", e);
    }
    // Borrar token de la URL sin recargar la página
    const cleanUrl = window.location.origin + window.location.pathname;
    window.history.replaceState({}, document.title, cleanUrl);
  }

  // --- 1. Autenticación mínima: si no hay token ni en localStorage, volver a login
  const token = localStorage.getItem("authToken");
  if (!token) {
    const sp = getQueryParam("spool");
    if (sp) {
      try { sessionStorage.setItem("pendingSpool", sp); } catch (e) {}
    }
    // no token -> redirect
    window.location.href = "/login.html";
    return;
  }

  // --- 2. Iniciar lógica principal cuando el DOM esté listo
  document.addEventListener("DOMContentLoaded", () => {

    const sendWhatsappBtn = document.getElementById("sendWhatsappBtn");
    const sendEmailBtn = document.getElementById("sendEmailBtn");
    const searchClientBtn = document.getElementById("searchClient");
    const phoneInput = document.getElementById("phoneNumber");
    const emailInput = document.getElementById("email");
    const detailsInput = document.getElementById("extraDetails");
    const fileInput = document.getElementById("archivo");
    const pdfMessage = document.getElementById("pdfMessage");
    const previewContainer = document.createElement("div");
    previewContainer.id = "pdfPreviewContainer";
    previewContainer.className = "preview-box hidden";

    const uploadSection = document.querySelector(".upload-section");
    if (uploadSection) uploadSection.appendChild(previewContainer);

    // =====================================================
    // 👁️ Lógica de Vista Previa de Plantilla
    // =====================================================
    const previewTemplateBtn = document.getElementById("previewTemplateBtn");
    const templateSelect = document.getElementById("templateSelect");
    const templatePreviewContainer = document.getElementById("templatePreview");
    const templatePreviewInner = document.getElementById("templatePreviewInner");

    if (previewTemplateBtn && templateSelect && templatePreviewContainer) {
      previewTemplateBtn.addEventListener("click", () => {
        const val = templateSelect.value;
        if (!val) {
          return showToast("⚠️ Selecciona una plantilla primero", "error");
        }
        templatePreviewInner.innerHTML = `<iframe src="/api/pdf/preview/${val}" style="width:100%; height:500px; border:none; border-radius:8px;"></iframe>`;
        templatePreviewContainer.classList.remove("hidden");
      });
    }

    // =====================================================
    // 🏛️ AFIP Facturación Electrónica Lógica
    // =====================================================
    let userFiscalConfig = null;

    async function loadFiscalConfig() {
      try {
        const res = await fetch("/api/configuracion", { credentials: "include" });
        if (res.ok) {
          const result = await res.json();
          if (result.exists) userFiscalConfig = result.data;
        }
      } catch (e) {}
    }
    loadFiscalConfig();

    const enableBilling = document.getElementById("enableBilling");
    const billingControls = document.getElementById("billingControls");
    const billType = document.getElementById("billType");
    const clientDoc = document.getElementById("clientDoc");
    const clientName = document.getElementById("clientName");

    if (enableBilling) {
      enableBilling.addEventListener("change", (e) => {
        if (e.target.checked) {
          if (!userFiscalConfig || !userFiscalConfig.cuit) {
            e.target.checked = false;
            showToast("Debes configurar tus datos fiscales primero en 'Configuración'", "error");
            return;
          }
          billingControls.classList.remove("hidden");
          
          // Llenar selector
          billType.innerHTML = "";
          if (userFiscalConfig.condicionIva === "Monotributista") {
            billType.innerHTML = '<option value="C">Factura C</option>';
          } else {
            billType.innerHTML = '<option value="B">Factura B (Consumidor Final)</option><option value="A">Factura A (Responsable Inscripto)</option>';
          }
        } else {
          billingControls.classList.add("hidden");
        }
      });
    }

    if (billType) {
      billType.addEventListener("change", (e) => {
        const clientRS = document.getElementById("clientRazonSocial");
        if (e.target.value === "A") {
          if (clientDoc) clientDoc.placeholder = "Obligatorio (11 dígitos)";
          if (clientRS) clientRS.placeholder = "Obligatorio";
        } else {
          if (clientDoc) clientDoc.placeholder = "Opcional (Consumidor Final)";
          if (clientRS) clientRS.placeholder = "Obligatorio si usas CUIT";
        }
      });
    }

    // =====================================================
    // 📑 Subida y vista previa automática
    // =====================================================
    // La subida del archivo ahora la hace la vista previa (envio-rapido.js) en segundo plano,
    // así no se sube dos veces ni se duplica el historial.

    function showPDFPreview(url) {
      previewContainer.innerHTML = `
        <iframe src="${url}" style="width:100%;height:500px;border:none;border-radius:8px;"></iframe>
      `;
      previewContainer.classList.remove("hidden");
    }

    // =====================================================
    // 📱 Enviar por WhatsApp
    // =====================================================
    // Eliminados los event listeners duplicados de sendWhatsappBtn y sendEmailBtn
    // Ahora toda la lógica se maneja centralizadamente en main.html

    // =====================================================
    // 🔎 Buscar Cliente (autocomplete)
    // =====================================================
    const searchResultsContainer = document.createElement("div");
    searchResultsContainer.id = "searchResultsContainer";
    Object.assign(searchResultsContainer.style, {
      position: "absolute",
      background: "#fff",
      border: "1px solid #ccc",
      borderRadius: "4px",
      maxHeight: "200px",
      overflowY: "auto",
      width: "250px",
      display: "none",
      zIndex: "1000",
    });
    document.body.appendChild(searchResultsContainer);

    async function searchClients(query) {
      try {
        const authTok = localStorage.getItem("authToken");
        const res = await fetch(`/api/contacts/search?query=${encodeURIComponent(query)}`, {
          credentials: "include",
          headers: authTok ? { Authorization: "Bearer " + authTok } : {}
        });
        const data = await res.json();
        return data.contacts || [];
      } catch (error) {
        console.error("Error buscando cliente:", error);
        return [];
      }
    }

    function positionResultsContainer(input) {
      if (!input) return;
      const rect = input.getBoundingClientRect();
      searchResultsContainer.style.top = rect.bottom + window.scrollY + "px";
      searchResultsContainer.style.left = rect.left + window.scrollX + "px";
      searchResultsContainer.style.width = rect.width + "px";
    }

    function showResults(contacts, input) {
      if (!contacts.length) {
        searchResultsContainer.style.display = "none";
        return;
      }

      searchResultsContainer.innerHTML = "";
      contacts.forEach((contact) => {
        const item = document.createElement("div");
        Object.assign(item.style, {
          padding: "8px",
          cursor: "pointer",
          borderBottom: "1px solid #eee",
        });
        item.innerText = `${contact.name || "Sin Nombre"} - ${contact.phone || "-"} - ${contact.email || "-"}`;
        item.addEventListener("click", () => {
          if (phoneInput) phoneInput.value = contact.phone || "";
          if (emailInput) emailInput.value = contact.email || "";
          if (detailsInput) detailsInput.value = contact.extraDetails || "";
          searchResultsContainer.style.display = "none";
          showToast(`✅ Contacto seleccionado`, "success");
        });
        searchResultsContainer.appendChild(item);
      });

      positionResultsContainer(input);
      searchResultsContainer.style.display = "block";
    }

    [phoneInput, emailInput].forEach((input) => {
      if (!input) return;
      input.addEventListener("input", async () => {
        const query = input.value.trim();
        if (!query) {
          searchResultsContainer.style.display = "none";
          return;
        }
        const contacts = await searchClients(query);
        showResults(contacts, input);
      });
    });

    if (searchClientBtn) {
      searchClientBtn.addEventListener("click", async (e) => {
        e.preventDefault();
        const query = (phoneInput && phoneInput.value.trim()) || (emailInput && emailInput.value.trim());
        if (!query) {
          showToast("⚠️ Ingresa un teléfono o correo para buscar.", "error");
          return;
        }
        const contacts = await searchClients(query);
        showResults(contacts, phoneInput);
      });
    }

    document.addEventListener("click", (e) => {
      if (!searchResultsContainer.contains(e.target)) {
        searchResultsContainer.style.display = "none";
      }
    });

    // =====================================================
    // 🔒 Logout
    // =====================================================
    const logoutBtn = document.getElementById("logoutBtn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        // opcional: llamar a /api/usuarios/logout si quieres limpiar server-side
        localStorage.clear();
        showToast("👋 Sesión cerrada correctamente", "success");
        setTimeout(() => (window.location.href = "/login.html"), 800);
      });
    }
  });

  // small helper toast (si no lo tenés, es inofensivo)
  function showToast(msg, type) {
    // intenta usar una función existente; si no existe, alerta simple
    if (typeof window.showToast === "function") {
      window.showToast(msg, type);
      return;
    }
    console.log(`[TOAST ${type}] ${msg}`);
  }
})();
