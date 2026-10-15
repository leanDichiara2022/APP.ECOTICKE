// Banner de Consentimiento de Cookies compatible con Google AdSense y normativas de privacidad
document.addEventListener("DOMContentLoaded", function () {
  if (localStorage.getItem("ecoticke_cookie_consent")) {
    return; // Ya respondió
  }

  const banner = document.createElement("div");
  banner.id = "cookie-consent-banner";
  banner.innerHTML = `
    <div class="cookie-consent-wrapper">
      <div class="cookie-consent-text">
        <p><strong>Valoramos su privacidad:</strong> En EcoTicke utilizamos cookies propias para el funcionamiento de la plataforma y cookies de terceros (incluyendo <strong>Google AdSense</strong>) para análisis y publicidad que permite mantener este software gratuito para comercios. Puede consultar los detalles en nuestra <a href="/politica-de-privacidad" target="_blank">Política de Privacidad</a> y <a href="/cookies" target="_blank">Política de Cookies</a>.</p>
      </div>
      <div class="cookie-consent-actions">
        <button id="btn-cookie-reject" class="cookie-btn cookie-btn-reject">Solo Necesarias</button>
        <button id="btn-cookie-accept" class="cookie-btn cookie-btn-accept">Aceptar Todas</button>
      </div>
    </div>
  `;

  // Estilos del banner
  const style = document.createElement("style");
  style.textContent = `
    #cookie-consent-banner {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      background: #1e293b;
      color: #f8fafc;
      padding: 16px 24px;
      box-shadow: 0 -4px 20px rgba(0,0,0,0.25);
      z-index: 99999;
      font-family: 'Inter', -apple-system, sans-serif;
      font-size: 0.95rem;
      line-height: 1.5;
      animation: slideUpCookie 0.4s ease-out;
    }
    @keyframes slideUpCookie {
      from { transform: translateY(100%); }
      to { transform: translateY(0); }
    }
    .cookie-consent-wrapper {
      max-width: 1200px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      flex-wrap: wrap;
    }
    .cookie-consent-text {
      flex: 1 1 600px;
    }
    .cookie-consent-text a {
      color: #4ade80;
      text-decoration: underline;
    }
    .cookie-consent-actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }
    .cookie-btn {
      padding: 10px 18px;
      border-radius: 8px;
      font-weight: 600;
      cursor: pointer;
      font-size: 0.9rem;
      border: none;
      transition: all 0.2s;
    }
    .cookie-btn-accept {
      background: #139b2d;
      color: #ffffff;
    }
    .cookie-btn-accept:hover {
      background: #117a24;
    }
    .cookie-btn-reject {
      background: #334155;
      color: #cbd5e1;
      border: 1px solid #475569;
    }
    .cookie-btn-reject:hover {
      background: #475569;
      color: #ffffff;
    }
    @media (max-width: 768px) {
      .cookie-consent-wrapper {
        flex-direction: column;
        align-items: stretch;
      }
      .cookie-consent-actions {
        justify-content: flex-end;
      }
      .cookie-btn {
        flex: 1;
        text-align: center;
      }
    }
  `;

  document.head.appendChild(style);
  document.body.appendChild(banner);

  document.getElementById("btn-cookie-accept").addEventListener("click", function () {
    localStorage.setItem("ecoticke_cookie_consent", "all");
    banner.remove();
  });

  document.getElementById("btn-cookie-reject").addEventListener("click", function () {
    localStorage.setItem("ecoticke_cookie_consent", "necessary");
    banner.remove();
  });
});
