// public/js/pwa-update.js
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(reg => {
      
      // Si hay un SW esperando para activarse desde antes
      if (reg.waiting) {
        showUpdateBanner(reg.waiting);
        return;
      }

      // Si se encuentra una actualización mientras el usuario navega
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        newWorker.addEventListener('statechange', () => {
          // Ha terminado de instalarse y está esperando para activarse
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(newWorker);
          }
        });
      });

    }).catch(err => console.error('Service Worker Error:', err));

    let refreshing;
    // Escuchar cuando el nuevo SW tome el control y recargar la página para limpiar caché
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  });
}

function showUpdateBanner(newWorker) {
  // Prevenir mostrar más de un banner
  if (document.getElementById('pwa-update-banner')) return;

  const banner = document.createElement('div');
  banner.id = 'pwa-update-banner';
  banner.innerHTML = `
    <div style="position:fixed; bottom:20px; left:50%; transform:translateX(-50%); background:#1a1a1a; color:#fff; padding:15px 25px; border-radius:30px; box-shadow:0 10px 40px rgba(0,0,0,0.6); z-index:99999; display:flex; align-items:center; gap:15px; font-family:'Inter', sans-serif; animation: slideUp 0.5s ease-out;">
      <span style="font-size: 1rem;">🚀 Nueva versión disponible.</span>
      <button id="pwa-update-btn" style="background:#139b2d; color:#fff; border:none; padding:10px 20px; border-radius:20px; cursor:pointer; font-weight:bold; transition: background 0.3s; font-size:0.95rem;">Actualizar ahora</button>
    </div>
    <style>
      @keyframes slideUp {
        from { bottom: -100px; opacity: 0; }
        to { bottom: 20px; opacity: 1; }
      }
      #pwa-update-btn:hover { background: #117a24 !important; }
    </style>
  `;
  document.body.appendChild(banner);

  document.getElementById('pwa-update-btn').addEventListener('click', () => {
    // Cambiar texto a "Actualizando..."
    document.getElementById('pwa-update-btn').textContent = "Actualizando...";
    // Enviar señal al Service Worker para que llame a skipWaiting()
    newWorker.postMessage({ type: 'SKIP_WAITING' });
  });
}
