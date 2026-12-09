# Plan de trabajo y verificación: Impresora TickECO y flujo directo sin papel

> Proyecto: `AppTickEco` (EcoTicke)
> Fecha: 04/12/2026
> Estado: **COMPLETADO Y VERIFICADO EN LOCAL (04/12/2026)**

---

## 1. Diagnóstico exacto de los fallos reportados

Al inspeccionar los procesos en ejecución, puertos locales, carpeta de instalación y el código fuente, se confirmaron 3 causas concretas:

1. **Instalador viejo servido por `express.static` antes que la ruta nueva (`500 Internal Server Error` de Nginx/Ubuntu):**
   - En `app.js`, `app.use(express.static(publicPath, ...))` estaba montado **antes** que `app.get(["/downloads/EcoTicke-Setup.exe", "/descargar-conector"], ...)`.
   - Por eso, al descargar el instalador desde `http://localhost:3000/downloads/EcoTicke-Setup.exe`, Express entregaba el instalador viejo `public/downloads/EcoTicke-Setup.exe` (184.725.229 bytes, fecha `16/06/2026`), que instala la versión antigua en `C:\Users\lean0\AppData\Local\Programs\apptickeco\EcoTicke.exe`.
   - Esa versión antigua abre una ventana embebida apuntando directo al servidor remoto `https://ecoticke.com` (Nginx 1.18.0 / Ubuntu), donde las rutas de prueba/spool devuelven `500 Internal Server Error`, y **no** levanta el micro-servidor local en el puerto `3005`.
   - Además, `electron/main.js` (v2.0.0) tenía `PANEL_URL` fijado a `https://ecoticke.com`, por lo que al abrir el navegador sin pestaña conectada apuntaría al servidor remoto en vez de `http://localhost:3000`.

2. **Demora en `Instalando, espera un momento...`:**
   - El instalador viejo pesaba 185 MB (incluía todas las dependencias del servidor) y `electron/package.json` usaba `"compression": "maximum"`, lo que hace mucho más lenta la descompresión NSIS en Windows.

3. **Reconexión lenta en el navegador y pérdida de `?spool=` sin sesión:**
   - `public/js/envio-rapido.js` escalaba el intervalo de reintento SSE hasta `60000` ms (60 s) cuando el conector arrancaba después de abrir la página.
   - Si el usuario imprimía a `Impresora TickECO` sin haber iniciado sesión en `/main.html`, `public/js/main.js` redirigía a `/login.html` descartando el parámetro `?spool=...`.

---

## 2. Cambios planificados por archivo

- **`app.js`:**
  - Mover `app.get(["/downloads/EcoTicke-Setup.exe", "/descargar-conector"], ...)` **antes** de `express.static(publicPath)`.
  - Cuando corre en local (`!process.env.VERCEL` y existe `electron/dist/EcoTicke-Setup.exe`), entregar directamente el instalador nuevo compilado (con `Cache-Control: no-store`). En Vercel sigue redirigiendo a `INSTALLER_URL`.
  - No se elimina `public/downloads/EcoTicke-Setup.exe` ni ningún archivo previo.
- **`electron/main.js` (Conector v2.1.0):**
  - Detectar automáticamente si `http://127.0.0.1:3000/health` responde `200 OK` para usar `http://localhost:3000` como panel por defecto (y recordar `lastPanelOrigin` si el usuario navega desde otro origen permitido).
  - Enviar eventos SSE al instante a las pestañas conectadas, enfocar la ventana del navegador (`focusBrowserWindow`) y mostrar notificación; si no hay pestañas conectadas, abrir `${panelUrl}/main?spool=<archivo>`.
  - Reintentar la lectura en `C:\TickECO\spool` ante bloqueos temporales del spooler de Windows (`EBUSY`/`EACCES`/`EPERM`), deduplicar ráfagas dentro de 1.5 s y soportar PDF, PNG, JPG, WEBP y texto RAW.
  - Escuchar dual-loopback en el puerto `3005` (`127.0.0.1` y `::1`) y cerrar limpiamente en `before-quit`.
  - Agregar `GET /api/printer/latest` y devolver `panelUrl` / `spoolDir` en `/api/printer/status`.
  - Restringir `/api/printer/delete-spool` y `/api/printer/bypass-print` a la subcarpeta `capturas/` (sin tocar archivos previos de `C:\TickECO\spool`) y sincronizar `lastCaptures` en `/api/printer/latest` (filtrando archivos inexistentes y registrando también `createTestPrint()`).
- **`electron/package.json` y `public/conector-version.json`:**
  - Actualizar versión a `2.1.0` y cambiar compresión NSIS a `"normal"` para instalación rápida.
  - Recompilar `electron\dist\EcoTicke-Setup.exe`.
- **`public/js/main.js`, `public/js/envio-rapido.js` y `public/main.html`:**
  - Preservar `?spool=` en `sessionStorage.pendingSpool` si hace falta pasar por `/login.html`.
  - Pasar `?origin=` al conector, bajar el tope de reintento SSE a 4 s, reconectar al enfocar la pestaña y exponer `EcoEnvio.reconnect()`.
  - Mostrar botón `Probar captura de impresora` cuando el conector está activo y botón `Reconectar` cuando está desconectado.

---

## 3. Registro de pruebas reales (ejecutadas y aprobadas)

- **Sintaxis e integridad de datos:**
  - `node --check electron/main.js` → código de salida `0`.
  - `git diff --stat --diff-filter=D` → `0` archivos eliminados.
  - Archivo preexistente `C:\TickECO\spool\ticket.pdf` (`123.083` bytes) intacto.
- **Compilación y descarga del instalador v2.1.0:**
  - `npx electron-builder --win --x64` → código de salida `0`, generando `electron\dist\EcoTicke-Setup.exe` (`108.726.288` bytes).
  - `curl.exe -sI http://localhost:3000/downloads/EcoTicke-Setup.exe` → `HTTP/1.1 200 OK`, `Cache-Control: no-store`, `Content-Length: 108726288`.
  - `curl.exe -s http://localhost:3000/health` → `{"ok":true,"base":"https://ecoticke.com","storage":"disk","vercel":false}`.
- **Batería E2E real con Conector v2.1.0 + navegador Chrome headless + spool real (`C:\TickECO\spool`):**
  1. **Micro-servidor `:3005` (`GET /api/printer/status`):** `success: true`, `version: "2.1.0"`, `printerInstalled: true`, `panelUrl: "http://localhost:3000"`, `spoolDir: "C:\\TickECO\\spool"`.
  2. **Detección en `/main.html`:** mostró `✅ Conector activo en esta PC (v2.1.0). Las impresiones a 'Impresora TickECO' se abren solas acá. Sin impresora física: no hace falta.` y el botón `🖨️ Probar captura de impresora`.
  3. **Captura automática de PDF en `C:\TickECO\spool`:** abrió `#ecoEnvioModal` automáticamente por SSE; el link generado (`http://localhost:3000/generated_pdfs/...pdf`) respondió `200 OK` (`application/pdf`, `1755` bytes) y el mensaje de WhatsApp salió limpio en UTF-8 sin caracteres ``.
  4. **Captura automática de imagen PNG en `C:\TickECO\spool`:** abrió `#ecoEnvioModal` automáticamente por SSE; `#ecoOpenLink` respondió `200 OK` (`image/png`, `20548` bytes), mensaje de WhatsApp limpio en UTF-8 y `delete-spool` limpió `latest` (`null` al cerrar).
  5. **Apertura directa por URL `/main?spool=...` (caso sin pestaña previa):** `GET /api/printer/download-spool?path=...` respondió `200` (`image/png`), `GET /main?spool=...` respondió `200`, abrió `#ecoEnvioModal` con imagen previsualizada (`imgSrc` + `#ecoOpenLink` listo) y el archivo respondió `200 OK` (`image/png`).
  6. **Preservación tras redirección a login:** navegar sin sesión a `/main?spool=C:\TickECO\spool\capturas\prueba-login.pdf` redirigió a `/login.html` conservando `sessionStorage.pendingSpool`.
  - **Consola JS:** `Errores JS reales en consola: 0 []` — `TODAS LAS PRUEBAS DEL CONECTOR PASARON OK.`

---

## 4. Pasos para probar en tu PC en local (`http://localhost:3000`)

> El servidor local ya quedó corriendo en `http://localhost:3000`. Todavía no subas cambios a Vercel ni toques DNS de DonWeb.

1. **Cerrar/desinstalar la versión vieja del conector (`apptickeco`):**
   - Abrí **Configuración de Windows → Aplicaciones → Aplicaciones instaladas** y desinstalá la versión anterior (**apptickeco** / `C:\Users\lean0\AppData\Local\Programs\apptickeco\EcoTicke.exe`) si aparece, o cerrala desde el Administrador de tareas si estuviera abierta, para evitar que arranque en segundo plano con la URL vieja.
2. **Instalar el nuevo Conector EcoTicke v2.1.0:**
   - Descargalo directo desde `http://localhost:3000/downloads/EcoTicke-Setup.exe` (o ejecutá `electron\dist\EcoTicke-Setup.exe` en el proyecto) y completá la instalación.
   - Verificá que quede el ícono de EcoTicke en la bandeja del sistema (abajo a la derecha, junto al reloj).
3. **Abrir y refrescar el panel web en local:**
   - Entrá a `http://localhost:3000/main` (o `http://localhost:3000/main.html`) y apretá `Ctrl + F5` para refrescar la caché.
   - Confirmá que el cartel del panel muestre `✅ Conector activo en esta PC (v2.1.0)`. Si querés probar rápido antes de imprimir un archivo real, podés tocar **🖨️ Probar captura de impresora**.
4. **Probar una impresión real desde tu PC sin gastar papel:**
   - Abrí cualquier imagen o PDF en tu PC, tocá **Imprimir**, elegí **`Impresora TickECO`** y mandalo a imprimir.
   - Se debe abrir automáticamente el modal **Vista previa lista para enviar** en `http://localhost:3000/main` con el archivo ya cargado (sin `500 Internal Server Error` de Nginx/Ubuntu), el botón **Abrir archivo** respondiendo `200 OK` y el texto de WhatsApp/Email limpio para enviar al cliente.
