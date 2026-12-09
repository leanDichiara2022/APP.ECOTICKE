# Plan de implementación: EcoTicke en Vercel, uso sin impresora, Email y AdSense

> Proyecto: `AppTickEco` (EcoTicke, https://ecoticke.com)
> Fecha: 04/12/2026
> Estado: **COMPLETADO Y VERIFICADO (04/12/2026).** Falta solo lo que tenés que hacer vos en Vercel, DonWeb, GitHub y Resend (sección 4 y 5).

---

## 0. Reglas de seguridad (obligatorias)

| Regla | Cómo se cumple |
|---|---|
| **No borrar datos** (usuarios, clientes, remitos, sorteos, configuraciones, videos, archivos) | No se ejecuta ningún `deleteMany`, `drop`, `rm` ni limpieza de carpetas. La base de datos (MongoDB Atlas) **no se toca**: Vercel se conecta a la misma base. Las carpetas `public/generated_pdfs`, `public/uploads`, `uploads/` y `tickets/` **se conservan**. |
| **Archivos viejos siguen andando** | Los links viejos (`https://ecoticke.com/generated_pdfs/...` y `/uploads/...`) siguen respondiendo: primero se buscan en el disco local, después en el almacenamiento en la nube. Hay un script **opcional** que *copia* (no mueve ni borra) los archivos viejos a la nube. |
| **Páginas viejas** | Las páginas a medio armar (planes, PayPal, pruebas) **no se borran**: solo se redirigen a páginas útiles y quedan fuera de Google con `noindex` y `robots.txt`. |

---

## 1. Diagnóstico inicial (lo que se encontró)

1. **Dependencia del VPS**: `server.js` hace `app.listen`, crea carpetas en disco al arrancar y vigila `C:\TickECO\spool` con `chokidar`. En un servidor Linux o en Vercel eso no sirve (o tira error), y obliga a usar PM2, Nginx y `/root/app`.
2. **Archivos en disco local**: los PDF y logos se guardan en `public/generated_pdfs` y `public/uploads`. En Vercel el disco es de solo lectura y no persiste, así que hace falta **almacenamiento en la nube**.
3. **Conexión a Mongo**: había 3 conexiones duplicadas (`server.js`, `db.js`, `config/db.js`) y `process.exit(1)` si fallaba. En serverless eso tira abajo la función.
4. **Email**: `utils/sendEmail.js` solo usaba SMTP (envialosimple). La clave de Resend existía pero no se usaba en el flujo principal. `/api/correo` (mensajeria.js) **simulaba** el envío. El email no adjuntaba el PDF.
5. **Flujo sin impresora**: el modal de vista previa existía, pero:
   - el botón WhatsApp subía el archivo **después** del clic y recién ahí abría `window.open`, así que el navegador **bloqueaba la ventana emergente** (falla real);
   - si no había una pestaña del panel abierta, la impresión capturada **se perdía**;
   - el botón "Imprimir en papel" aparecía aunque **no hubiera impresora física**;
   - desde el modal no se podía mandar por **Email**;
   - el Service Worker interceptaba el canal SSE del conector (`localhost:3005`), lo que lo hacía más lento.
6. **Conector Windows**: el instalador pesaba **185 MB** porque metía todas las dependencias del servidor. No tenía ícono en la bandeja, no arrancaba con Windows, mataba procesos con `taskkill` y **permitía leer cualquier archivo de la PC** desde cualquier web (`download-spool?path=...` con CORS `*`).
7. **Actualizaciones**: el aviso de nueva versión dependía de cambiar a mano `CACHE_NAME` en `sw.js`, así que en la práctica nunca aparecía.
8. **AdSense**: el script se cargaba también en Contacto (formulario), Cookies, Privacidad y Términos (pantallas legales o de comportamiento). Varias páginas tenían afirmaciones dudosas ("número verificado", porcentajes sin fuente). Faltaban guías individuales con valor propio, una herramienta útil, una página "Sobre nosotros" y un registro de novedades.

---

## 2. Fases de implementación

### Fase 1: Backend listo para Vercel ✅
- [x] `app.js`: la app Express **sin** `listen` y **sin** vigilar la carpeta de spool (eso ahora es solo del conector).
- [x] `server.js`: solo para uso local (`npm start`) o un hosting Node clásico, sin PM2 ni Nginx.
- [x] `api/index.js`: punto de entrada serverless para Vercel.
- [x] `utils/mongo.js`: conexión única y cacheada (reutilizada entre invocaciones, sin `process.exit`).
- [x] `utils/storage.js`: almacenamiento con 3 modos automáticos:
  1. **Vercel Blob** si existe `BLOB_READ_WRITE_TOKEN` (recomendado);
  2. **MongoDB GridFS** si se corre en Vercel sin Blob (funciona sin configurar nada más);
  3. **Disco local** en tu PC o en un servidor clásico (el comportamiento de antes).
- [x] Ruta `/generated_pdfs/:archivo` y `/uploads/:archivo`: disco, después nube. Los links viejos siguen andando.
- [x] Multer pasa a memoria (`memoryStorage`), sin escribir en disco.
- [x] `vercel.json`: rutas limpias (`/como-funciona`), rewrites a la API, headers de caché, redirecciones de páginas viejas y del instalador.
- [x] `.vercelignore`: no sube PDFs, uploads, logs ni el `.exe`.
- [x] `package.json`: se quitan dependencias pesadas que no se usan (puppeteer, html-pdf, libreoffice, cloudconvert, twilio, mammoth, electron) para que el build en Vercel sea rápido.
- [x] `.env.example` completo.
- [x] `scripts/migrar-archivos-a-la-nube.js` (opcional): **copia** los archivos viejos a Blob o GridFS sin borrar nada.

### Fase 2: Email (Resend + SMTP de respaldo) ✅
- [x] `utils/sendEmail.js`: **Resend** por API HTTP (rápido, ideal para serverless). Si falla o no está configurado, usa **SMTP** (envialosimple u otro). El transporte se reutiliza.
- [x] El email lleva un diseño claro, un botón "Ver comprobante" y **el PDF adjunto**.
- [x] `/api/send/email` mejorado: valida el email, guarda contacto e historial y devuelve errores claros.
- [x] `/api/correo` (mensajeria.js) deja de simular: usa el mismo envío real.
- [x] `/api/send/email/estado`: diagnóstico (qué proveedor está activo) sin mostrar claves.
- [x] Respaldo en el navegador: si el servidor no puede enviar, se ofrece "Abrir en mi programa de correo" (`mailto:` con el link).

### Fase 3: Funcionamiento SIN impresora + vista previa rápida para WhatsApp ✅
- [x] `public/js/envio-rapido.js`: un modal único de **"Vista previa lista para enviar"** que se usa en todos los flujos:
  - captura del conector (impresión desde el sistema de facturación);
  - remito o factura generados en el panel;
  - archivo subido a mano;
  - **"Probar sin impresora"** (comprobante de ejemplo).
- [x] **Velocidad**: la vista previa abre al instante con el archivo local (`blob:`) y la subida a la nube arranca **en segundo plano** apenas se abre el modal. Al tocar WhatsApp, el link ya está listo.
- [x] **Ventana emergente segura**: la pestaña de WhatsApp se abre en el mismo clic, así el navegador no la bloquea. Si igual se bloquea, aparece un botón "Abrir WhatsApp".
- [x] Botones: WhatsApp, Email, Descargar, Compartir archivo (en celular) y "Imprimir en papel" **solo si el conector detecta una impresora física**.
- [x] Sin impresora física: se muestra el aviso "No hace falta impresora: mandalo por WhatsApp o Email".
- [x] Remito/Factura: se genera y **siempre** abre la vista previa (antes, con Email, se enviaba sin mostrarla).
- [x] `/api/pdf/demo`: genera un comprobante de ejemplo sin guardar nada en la base.
- [x] `sw.js` deja de interceptar `localhost:3005`, `/api/` y `/generated_pdfs/`.

### Fase 4: Conector de Windows (instalador) liviano y seguro ✅
- [x] El conector pasa a ser un proyecto propio en `electron/`, con su propio `package.json` y solo las dependencias que necesita (chokidar, pdfkit, pdf-to-printer). El instalador queda mucho más chico.
- [x] Una sola instancia (`requestSingleInstanceLock`), sin `taskkill`.
- [x] **Arranca solo con Windows** (`openAtLogin`).
- [x] **Ícono en la bandeja** con menú: Abrir panel, Imprimir prueba, Ver carpeta, Buscar actualización, Salir.
- [x] Si llega una impresión y no hay ningún panel abierto, **abre el navegador** en `ecoticke.com/main.html?spool=...` y la vista previa aparece sola.
- [x] Detección más rápida: se quita el retraso fijo de 1 segundo y se usa `awaitWriteFinish`.
- [x] `/api/printer/status` informa si hay **impresoras físicas** (para mostrar u ocultar "Imprimir en papel").
- [x] `/api/printer/test-print`: simula una impresión completa.
- [x] **Seguridad**: solo atiende pedidos de `ecoticke.com`, `*.vercel.app` y localhost; solo lee y borra archivos **dentro** de `C:\TickECO\spool`; header `Access-Control-Allow-Private-Network` para Chrome.
- [x] Aviso de nueva versión del conector (consulta `https://ecoticke.com/conector-version.json`).
- [x] El instalador se publica en **GitHub Releases** y `/downloads/EcoTicke-Setup.exe` redirige ahí. El `.exe` de 185 MB ya no pasa por git ni por Vercel.

### Fase 5: Aviso de nueva versión sin apretar F5 ✅
- [x] `scripts/build-version.js` genera `public/version.json` en cada deploy (usa el commit de Vercel).
- [x] `public/js/pwa-update.js`: revisa la versión cada 60 segundos y al volver a la pestaña. Si cambió, muestra el botón visible **"Actualizar ahora"**, que limpia la caché y recarga.

### Fase 6: AdSense, cumplimiento estricto ✅
- [x] **Anuncios solo en pantallas con contenido editorial real**: Inicio, Cómo funciona, Guías (índice y cada guía), Preguntas frecuentes y la Calculadora de ahorro.
- [x] **Sin script de AdSense** en: Contacto (formulario), Privacidad, Términos, Cookies, Sobre nosotros, Novedades, login, registro, panel, configuración, historial, sorteos, videos, vista previa, 404 ni en ningún modal.
- [x] `public/js/ads-guard.js`: si una página con anuncios termina sin contenido suficiente, o se abre dentro del conector o del modo app instalada, **no se cargan anuncios**. Nunca se crean bloques de anuncio en modales.
- [x] Contenido nuevo, original y útil:
  - `/guias/ticket-digital-sin-papel`
  - `/guias/usar-ecoticke-sin-impresora`
  - `/guias/instalar-conector-windows`
  - `/guias/enviar-comprobantes-por-whatsapp-y-email`
  - `/guias/remito-x-vs-factura-electronica`
  - `/guias/sorteos-y-fidelizacion-de-clientes`
  - `/herramientas/calculadora-ahorro-papel` (herramienta interactiva real)
  - `/sobre-nosotros` y `/novedades` (mantenimiento visible)
- [x] Navegación y pie unificados, `sitemap.xml` y `robots.txt` actualizados, redirección de páginas a medio armar.
- [x] Se corrigieron afirmaciones dudosas ("número verificado", porcentajes sin fuente).
- [x] `ads.txt` verificado: `google.com, pub-4140844845318731, DIRECT, f08c47fec0942fa0`.

### Fase 7: Verificación ✅
- [x] `node --check` de todos los archivos JS modificados.
- [x] Servidor local levantado y rutas probadas (páginas, `ads.txt`, `version.json`, `/api/pdf/demo`, `/generated_pdfs/...` viejos).
- [x] Auditoría automática: qué páginas cargan AdSense y cuántas palabras de contenido tienen.

---

## 2.b Resultados de la verificación (04/12/2026)

| Prueba | Resultado |
|---|---|
| Sintaxis de todos los JS del servidor, del conector y del navegador (`node --check`) | ✅ OK |
| Scripts inline y JSON-LD de **todas** las páginas HTML | ✅ OK |
| Servidor local: 17 páginas públicas, `ads.txt`, `robots.txt`, `sitemap.xml`, `version.json` | ✅ 200 |
| PDF viejo `/generated_pdfs/Remito_1_183631.pdf` y logo viejo `/uploads/...png` | ✅ se siguen viendo |
| Validaciones de envío (email inválido, celular inválido) | ✅ mensajes claros |
| Prueba E2E en navegador: "Probar sin impresora" → vista previa | ✅ abre en **~0,6 s**, sin errores de JavaScript |
| Sin impresora física: "Imprimir en papel" oculto y aviso "No hace falta impresora" | ✅ |
| Almacenamiento (guardar, leer, leer por URL, nombres peligrosos bloqueados) | ✅ |
| Normalización de WhatsApp (`02392 15 538059`, `+54 9 2392 538059`, etc.) | ✅ todos dan `5492392538059` |
| Instalador del conector (`electron-builder`) | ✅ `electron\dist\EcoTicke-Setup.exe` (**109 MB**, antes 185 MB) |
| Conector en ejecución: estado, impresora detectada, bloqueo de otros sitios (403), bloqueo de archivos fuera de spool (404), permiso de red local de Chrome | ✅ |
| Auditoría AdSense: solo 11 páginas editoriales con script (todas con más de 450 palabras), ninguna con bloques en modales | ✅ |
| Datos: ningún archivo de datos borrado (`git status` sin eliminaciones), la base no se tocó | ✅ |

## 2.c Notas importantes

> [!WARNING]
> **Plan de Vercel:** el plan gratuito *Hobby* es solo para uso **no comercial**. Como el sitio muestra anuncios de AdSense, Vercel lo considera uso comercial y corresponde el plan **Pro** (unos USD 20 por mes). Igual podés empezar a probar con Hobby.

- **Tamaño de archivos:** en Vercel cada subida puede pesar hasta unos **4 MB**. Un ticket o remito pesa entre 2 y 300 KB, así que alcanza de sobra. Los PDF escaneados muy pesados conviene comprimirlos.
- **Facturación ARCA (ex AFIP):** el SDK `@afipsdk/afip.js` funciona por internet. Si en producción ARCA pide certificados o un *access token* de afipsdk, cargalos como variables de entorno. Es lo mismo que necesitaba el VPS.
- **Chrome/Edge y el conector:** la primera vez que el panel habla con el conector, el navegador puede preguntar *"ecoticke.com quiere acceder a dispositivos de tu red local"*. Hay que tocar **Permitir**.
- **Windows SmartScreen:** como el instalador no tiene firma digital paga, Windows puede mostrar "Windows protegió su PC". Tocá **Más información → Ejecutar de todas formas**. Está explicado en `/guias/instalar-conector-windows`.

---
## 3. Variables de entorno (Vercel → Settings → Environment Variables)

| Variable | Obligatoria | Ejemplo / nota |
|---|---|---|
| `MONGO_URI` | **Sí** | La misma de hoy (MongoDB Atlas). |
| `SESSION_SECRET` | **Sí** | La misma de hoy (si cambia, se cierran todas las sesiones). |
| `JWT_SECRET` | Recomendado | La misma de hoy. |
| `BASE_URL` | **Sí** | `https://ecoticke.com` |
| `BLOB_READ_WRITE_TOKEN` | Recomendado | Se crea solo al conectar **Vercel Blob** (Storage → Blob). Si no está, se usa MongoDB GridFS. |
| `RESEND_API_KEY` | Para email | Clave de https://resend.com |
| `EMAIL_FROM` | Para email | `EcoTicke <tickets@ecoticke.com>` (dominio verificado en Resend). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Respaldo | Los de envialosimple que ya usás. |
| `SUPPORT_PHONE` | Opcional | WhatsApp de soporte, ej. `541178141796`. |
| `INSTALLER_URL` | Opcional | Si no se define, se usa GitHub Releases (ver `vercel.json`). |
| `AFIP_ENV`, `ECOTICKE_CUIT` | Si facturás | Igual que hoy. |
| `MP_ACCESS_TOKEN`, `PAYPAL_*` | Opcional | Igual que hoy (no hacen falta: la app es gratuita). |

---

## 4. Pasos para el usuario (resumen; el detalle está en la sección 5)

1. Subir los cambios a GitHub (`git add . && git commit && git push`).
2. Importar el repo en Vercel (Framework: **Other**; Vercel lee `vercel.json` solo).
3. Cargar las variables de entorno.
4. Crear **Vercel Blob** (Storage → Create → Blob → Connect).
5. Hacer el deploy y probar en la URL `*.vercel.app`.
6. Conectar el dominio `ecoticke.com` en Vercel y cambiar los DNS en DonWeb.
7. Publicar el instalador en GitHub Releases.
8. Verificar el dominio en Resend.
9. En AdSense, pedir revisión cuando el sitio ya esté sirviendo desde Vercel.
10. Recién cuando todo ande, apagar PM2/Nginx en el VPS (**sin borrar** `/root/app` hasta haber copiado los archivos).

---

## 5. Guía paso a paso detallada

### 5.1 Subir el código a GitHub
```powershell
cd C:\Users\lean0\OneDrive\Desktop\AppTickEco
git add .
git commit -m "EcoTicke: Vercel, uso sin impresora, email Resend y AdSense"
git push origin main
```
> El `.env` **no** se sube (está en `.gitignore`). Las claves se cargan en Vercel.

### 5.2 Crear el proyecto en Vercel
1. Entrá a https://vercel.com, iniciá sesión con GitHub y elegí **Add New → Project**.
2. Elegí el repo `APP.ECOTICKE` y tocá **Import**.
3. **Framework Preset**: `Other`. No cambies Build ni Output (los toma de `vercel.json`).
4. Abrí **Environment Variables** y pegá las variables de la sección 3 (copiá los valores de tu `.env`).
5. Tocá **Deploy**.

### 5.3 Almacenamiento de archivos (Vercel Blob)
1. En el proyecto: **Storage → Create Database → Blob → Continue**.
2. Ponele de nombre `ecoticke-archivos` y tocá **Connect to project** (marcá Production, Preview y Development).
3. Vercel agrega `BLOB_READ_WRITE_TOKEN` solo. Hacé **Redeploy**.

### 5.4 Copiar los archivos viejos del VPS (opcional, recomendado)
Así los links de WhatsApp viejos siguen abriendo:
```bash
# En el VPS (o en tu PC con una copia de las carpetas)
cd /root/app
BLOB_READ_WRITE_TOKEN=xxxx MONGO_URI="..." node scripts/migrar-archivos-a-la-nube.js
```
El script **solo copia**: no borra nada del disco.

### 5.5 Conectar el dominio ecoticke.com
1. Vercel → proyecto → **Settings → Domains → Add** → `ecoticke.com` y después `www.ecoticke.com`.
2. Vercel te muestra los registros DNS. En **DonWeb → Dominios → ecoticke.com → Zona DNS**:
   - Registro **A** `@` → `76.76.21.21`
   - Registro **CNAME** `www` → `cname.vercel-dns.com`
   - Borrá **solo** el registro A viejo que apuntaba a la IP del VPS (no toques los registros MX ni TXT del correo).
3. Esperá entre 5 minutos y 2 horas. Vercel genera el HTTPS solo.

### 5.6 Publicar el instalador (conector Windows)
> El instalador **ya quedó compilado** en `electron\dist\EcoTicke-Setup.exe`. Podés saltear la compilación e ir directo al punto 2.

Para volver a compilarlo en el futuro:
```powershell
cd C:\Users\lean0\OneDrive\Desktop\AppTickEco\electron
npm install
npm run dist
```
1. Se genera `electron\dist\EcoTicke-Setup.exe`.
2. En GitHub: repo → **Releases → Draft a new release** → tag `conector-v2.0.0` → arrastrá `EcoTicke-Setup.exe` → **Publish**.
3. El botón de descarga del sitio (`/downloads/EcoTicke-Setup.exe`) ya apunta a `releases/latest/download/EcoTicke-Setup.exe`.
4. Para avisar a las PCs que hay versión nueva, actualizá `public/conector-version.json` y hacé push.

> Si el repositorio es **privado**, GitHub Releases no permite la descarga pública. En ese caso subí el `.exe` a Google Drive, Dropbox o a una release de un repo público, y cargá esa URL en `INSTALLER_URL`.

### 5.7 Email con Resend
1. https://resend.com → **Domains → Add Domain** → `ecoticke.com`.
2. Copiá los registros (TXT/MX de DKIM y SPF) en la Zona DNS de DonWeb.
3. Cuando diga **Verified**, cargá en Vercel `EMAIL_FROM=EcoTicke <tickets@ecoticke.com>`.
4. Probalo en `https://ecoticke.com/api/send/email/estado` (muestra el proveedor activo, sin claves).
> Mientras el dominio no esté verificado, Resend solo deja enviar a tu propio email. Por eso queda el SMTP de envialosimple como respaldo automático.

### 5.8 AdSense
1. Entrá a `https://ecoticke.com/ads.txt` y confirmá que se ve la línea de `pub-4140844845318731`.
2. AdSense → **Sitios → ecoticke.com → Solicitar revisión**.
3. Para los anuncios automáticos: AdSense → **Anuncios → Por sitio → ecoticke.com → Editar** → activá "Anuncios automáticos" y en **Exclusiones de página** agregá: `ecoticke.com/main*`, `/login*`, `/register*`, `/configuracion*`, `/tickets*`, `/sorteos*`, `/videos*`, `/contacto`, `/politica-de-privacidad`, `/terminos-y-condiciones`, `/cookies`. Es una doble seguridad, porque esas páginas ya no tienen el script.

### 5.9 Apagar el VPS (solo al final)
Cuando ecoticke.com ya abra desde Vercel y los PDF viejos se vean:
```bash
pm2 stop app-tickeco      # detiene el proceso, no borra nada
pm2 save
```
Guardá una copia de `/root/app/public/generated_pdfs` y `/root/app/public/uploads` antes de dar de baja el VPS.

---

## 6. Cómo trabajar de acá en adelante
- **Cambios en la web**: editás, haces `git push` y Vercel publica solo en unos 30 a 60 segundos. Los usuarios ven el botón **"Actualizar ahora"**.
- **Cambios en el conector**: `cd electron && npm run dist`, subís la nueva release y subís el número en `public/conector-version.json`.
- **Probar en tu PC**: `npm install` y después `npm start` (abre http://localhost:3000).
