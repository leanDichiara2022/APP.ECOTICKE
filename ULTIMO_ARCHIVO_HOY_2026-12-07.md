# Último estado del proyecto EcoTicke (`AppTickEco`) — 07/12/2026

> **INSTRUCCIÓN OBLIGATORIA DE RETOME PARA LA PRÓXIMA CONVERSACIÓN:**
> Al iniciar una nueva conversación en este proyecto (`c:\Users\lean0\OneDrive\Desktop\AppTickEco`), **el agente debe leer primero este archivo (`ULTIMO_ARCHIVO_HOY_2026-12-07.md`) completo** antes de inspeccionar archivos o proponer cambios, para conocer el estado real al 07/12/2026, qué ya se corrigió y probó en local, qué falta probar con el usuario y cuál es el siguiente paso **sin repetir trabajo ya hecho**.
>
> **Reglas estrictas vigentes:**
> - **NO borrar ni limpiar** datos existentes de MongoDB, usuarios, clientes, remitos, sorteos, configuraciones, archivos multimedia/videos, `public/downloads/EcoTicke-Setup.exe` ni `C:\TickECO\spool\ticket.pdf`.
> - **NO pedir al usuario que suba a Vercel ni que cambie DNS de DonWeb todavía** hasta que confirme sus pruebas reales en `http://localhost:3000`.

---

## 1. Estado actual y último trabajo realizado hoy (07/12/2026)

### Qué se corrigió y dejó funcionando
1. **Solución definitiva al `500 Internal Server Error - nginx/1.18.0 (Ubuntu)` en `Impresora TickECO`:**
   - **`app.js`:** se movió la ruta `app.get(["/downloads/EcoTicke-Setup.exe", "/descargar-conector"], ...)` **antes** de `express.static(publicPath)`. En local (`!process.env.VERCEL` y si existe `electron/dist/EcoTicke-Setup.exe`), entrega el instalador v2.1.0 recién compilado con `Cache-Control: no-store` (sin borrar el archivo previo en `public/downloads/EcoTicke-Setup.exe`). En Vercel redirige a `INSTALLER_URL`.
   - **`electron/main.js` (Conector Windows v2.1.0):**
     - Detecta automáticamente si `http://127.0.0.1:3000/health` responde `200 OK` (`resolvePanelUrl()` / `checkLocalServerAlive()`) para apuntar a `http://localhost:3000` en local en lugar de abrir `https://ecoticke.com` (Nginx/Ubuntu).
     - Escucha dual-loopback en el puerto `3005` (`127.0.0.1` y `::1`) con cierre limpio en `before-quit`.
     - Captura trabajos desde `C:\TickECO\spool` (`PDF`, `PNG`, `JPG`, `WEBP` y texto RAW) con reintentos ante bloqueos del spooler (`readStableBuffer`) y deduplicación de `1.5 s`.
     - Envía el evento por SSE al panel abierto y enfoca la ventana (`focusBrowserWindow()`); si no hay pestaña abierta, abre `${panelUrl}/main?spool=<archivo>`.
     - Restringe la eliminación en `/api/printer/delete-spool` y `/api/printer/bypass-print` únicamente a la subcarpeta `C:\TickECO\spool\capturas` (`CAPTURE_DIR`), sincroniza `lastCaptures` y filtra inexistentes en `/api/printer/latest` (registrando también `createTestPrint()`).
   - **`electron/package.json` y `public/conector-version.json`:** versión subida a `2.1.0`, compresión NSIS cambiada de `"maximum"` a `"normal"` para acelerar la instalación, y compilación exitosa de `electron/dist/EcoTicke-Setup.exe` (`108.726.288` bytes).
   - **`public/js/main.js`, `public/js/envio-rapido.js` y `public/main.html`:** preservación de `?spool=` en `sessionStorage.pendingSpool` al pasar por `/login.html`, envío de `?origin=` al conector, reintento SSE rápido (máx. `4 s`), reconexión automática al enfocar la pestaña (`bindFocusReconnect()`, `EcoEnvio.reconnect()`), y botones **🖨️ Probar captura de impresora** / **🔄 Reconectar**.

2. **Mejoras previas del flujo sin papel ya integradas y verificadas en local:**
   - **Mensaje de WhatsApp y enlaces de comprobantes:** texto UTF-8 limpio (sin ``), enlaces generados en local con `http://localhost:3000/generated_pdfs/...` respondiendo `200 OK` y manejo controlado en `utils/storage.js` (`baseUrl(req)` y `serve()`) para no devolver `500`.
   - **Vista previa unificada y sin impresora física:** un único modal centralizado (`#ecoEnvioModal` en `public/js/envio-rapido.js`) para captura de impresora, subida manual, remito/factura y **Probar sin impresora**, con envío por WhatsApp o Email (Resend + SMTP de respaldo).
   - **Datos de contacto actualizados:** `ldsoftware2026@gmail.com` y `+54 11 7814-1796`.
   - **Preparación Vercel / AdSense documentada:** desacoplamiento de Express (`app.js` + `api/index.js` + `server.js`), MongoDB cacheado (`utils/mongo.js`), storage híbrido (`utils/storage.js`), `vercel.json` y contenido/rutas editoriales en `PLAN_ECOTICKE_VERCEL_ADSENSE.md`.

### Verificaciones reales ejecutadas hoy (07/12/2026)
- `node --check electron/main.js` → código de salida `0`.
- `npx electron-builder --win --x64` → código de salida `0` (`electron/dist/EcoTicke-Setup.exe`, `108.726.288` bytes).
- `curl.exe -sI http://localhost:3000/downloads/EcoTicke-Setup.exe` → `HTTP/1.1 200 OK`, `Cache-Control: no-store`, `Content-Length: 108726288`.
- `curl.exe -s http://localhost:3000/health` → `{"ok":true,"base":"https://ecoticke.com","storage":"disk","vercel":false}`.
- **Prueba E2E completa con Conector v2.1.0 + Chrome headless + `C:\TickECO\spool` (6/6 pasos OK, `Errores JS reales en consola: 0 []`):**
  1. `GET http://localhost:3005/api/printer/status` → `version: "2.1.0"`, `printerInstalled: true`, `panelUrl: "http://localhost:3000"`.
  2. `/main.html` mostró `✅ Conector activo en esta PC (v2.1.0)`.
  3. PDF en `C:\TickECO\spool` → abrió `#ecoEnvioModal` solo por SSE; `#ecoOpenLink` respondió `200 OK` (`application/pdf`, `1755` bytes) y mensaje WhatsApp UTF-8 limpio.
  4. PNG en `C:\TickECO\spool` → abrió `#ecoEnvioModal` solo por SSE; `#ecoOpenLink` respondió `200 OK` (`image/png`, `20548` bytes), mensaje limpio y `/api/printer/latest` pasó a `null` tras cerrar el modal.
  5. Apertura directa `/main?spool=...` → `download-spool` respondió `200` (`image/png`), `/main?spool=...` respondió `200`, abrió el modal con la imagen cargada y el archivo respondió `200` (`image/png`).
  6. Redirección sin sesión `/main?spool=...` → conservó `sessionStorage.pendingSpool` en `/login.html`.
- `git diff --stat --diff-filter=D` → `0` archivos eliminados; `C:\TickECO\spool\ticket.pdf` (`123.083` bytes) intacto.

### Qué quedó pendiente / listo para el usuario
1. **Prueba manual del usuario en su PC en local (`http://localhost:3000`):** cerrar/desinstalar el conector viejo (`apptickeco`), instalar `EcoTicke-Setup.exe` v2.1.0, refrescar `http://localhost:3000/main` con `Ctrl + F5` y probar una impresión real desde cualquier imagen o PDF usando `Impresora TickECO` + envío por WhatsApp/Email.
2. **Despliegue a Vercel y retiro de DonWeb VPS / Nginx / PM2 (etapa siguiente, cuando el usuario dé el OK de local):** seguir `PLAN_ECOTICKE_VERCEL_ADSENSE.md` (cargar variables de entorno en Vercel, configurar Blob/MongoDB/Resend, publicar el instalador v2.1.0 en `INSTALLER_URL` y apuntar dominio/DNS sin depender de `/root/app`).
3. **Git commit / push:** todos los cambios locales están en el working tree sin commitear hasta que el usuario indique subirlos.

---

## 2. Cómo probarlo cuando volvamos

### Arranque y URLs en local
- **Comando de arranque del servidor web:** en `c:\Users\lean0\OneDrive\Desktop\AppTickEco`, ejecutar `npm start` (si no quedó corriendo en `http://localhost:3000`).
- **URLs clave en local:**
  - `http://localhost:3000` — inicio / landing
  - `http://localhost:3000/main` (o `/main.html`) — panel principal de envío sin papel
  - `http://localhost:3000/health` — verificación rápida del servidor (`ok: true`)
  - `http://localhost:3000/downloads/EcoTicke-Setup.exe` — descarga directa del instalador Conector v2.1.0 local
  - `http://localhost:3005/api/printer/status` — estado del Conector de Windows local

### Pasos exactos para probar en PC Windows
1. **Desinstalar o cerrar el conector viejo (`apptickeco`):** en **Configuración de Windows → Aplicaciones → Aplicaciones instaladas**, desinstalar `apptickeco` (`C:\Users\lean0\AppData\Local\Programs\apptickeco\EcoTicke.exe`) si sigue instalado, para evitar que arranque en segundo plano apuntando al viejo servidor Ubuntu con error `500`.
2. **Instalar el nuevo Conector EcoTicke v2.1.0:** descargar desde `http://localhost:3000/downloads/EcoTicke-Setup.exe` o ejecutar directo `electron\dist\EcoTicke-Setup.exe`, y comprobar que aparezca el ícono de EcoTicke en la bandeja del sistema (junto al reloj).
3. **Verificar conexión panel ↔ conector:** abrir `http://localhost:3000/main`, presionar `Ctrl + F5` y confirmar que muestre `✅ Conector activo en esta PC (v2.1.0)`. Opcionalmente tocar **🖨️ Probar captura de impresora**.
4. **Probar impresión real sin papel:** abrir cualquier imagen o PDF en la PC → **Imprimir** → elegir **`Impresora TickECO`**. Debe abrirse automáticamente el modal **Vista previa lista para enviar** con el archivo ya cargado, el enlace **Abrir archivo** devolviendo `200 OK` y el texto de WhatsApp/Email listo para enviar.

### Archivos, rutas, puertos y notas técnicas clave
- **Puertos locales:** `3000` (servidor Express `server.js` / `app.js`) y `3005` (micro-servidor loopback `127.0.0.1` + `::1` del conector `electron/main.js`).
- **Carpetas de spool en Windows:** `C:\TickECO\spool` (entrada de la impresora virtual) y `C:\TickECO\spool\capturas` (copias normalizadas listas para el panel).
- **Archivos principales tocados en el último ciclo:** `app.js`, `electron/main.js`, `electron/package.json`, `electron/dist/EcoTicke-Setup.exe`, `public/conector-version.json`, `public/main.html`, `public/js/main.js`, `public/js/envio-rapido.js`, `utils/storage.js`.
- **Documentos de plan y registro completos:**
  - `PLAN_IMPRESORA_TICKECO_Y_FLUJO_DIRECTO.md` (diagnóstico y pruebas E2E del conector e impresora virtual)
  - `PLAN_ECOTICKE_VERCEL_ADSENSE.md` (arquitectura sin papel, Email/Resend, AdSense y guía de migración a Vercel)
- **Nota técnica para pruebas/compilación Electron desde terminal del agente:** la shell puede tener `ELECTRON_RUN_AS_NODE=1`; limpiar esa variable (`Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`) antes de ejecutar `EcoTicke.exe` o `npx electron-builder --win --x64`.
