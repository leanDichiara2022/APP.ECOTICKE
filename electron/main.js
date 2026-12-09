// =====================================================================
// Conector EcoTicke para Windows (v2.1.0)
// ---------------------------------------------------------------------
// Objetivo: que el comercio NO use papel. Crea la impresora virtual
// "Impresora TickECO"; cuando el sistema de facturación imprime ahí, el
// archivo se captura y el panel web abre automáticamente la vista previa
// lista para mandar por WhatsApp o Email.
//
// - Detecta automáticamente si corre el servidor local (http://localhost:3000)
//   o el sitio en la nube (https://ecoticke.com), evitando errores 500 remotos.
// - Funciona aunque no haya ninguna impresora física.
// - "Imprimir en papel" es opcional y solo si hay impresora física.
// - Si no hay ningún panel abierto, abre el navegador con la vista previa.
// - Escucha dual-loopback en puerto 3005 (127.0.0.1 y ::1).
// =====================================================================
const { app, Tray, Menu, Notification, shell, nativeImage, dialog } = require("electron");
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const DEFAULT_REMOTE_URL = (process.env.ECOTICKE_URL || "https://ecoticke.com").replace(/\/+$/, "");
const VERSION_URL = DEFAULT_REMOTE_URL + "/conector-version.json";
const PORT = 3005;
const SPOOL_DIR = path.join("C:\\", "TickECO", "spool");
const CAPTURE_DIR = path.join(SPOOL_DIR, "capturas");
const PRINTER_NAME = "Impresora TickECO";

const ALLOWED_ORIGINS = [
  /^https:\/\/(www\.)?ecoticke\.com$/,
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];

let tray = null;
let sseClients = [];
let httpServers = [];
let printerStatus = { installed: false, driverMissing: false };
let physicalCache = { at: 0, list: [], defaultName: null };
let updateInfo = null;
let lastCaptures = [];
let lastPanelOrigin = null;

function isAllowedOrigin(origin) {
  return !!(origin && ALLOWED_ORIGINS.some((re) => re.test(origin)));
}

function checkLocalServerAlive(urlStr = "http://127.0.0.1:3000/health") {
  return new Promise((resolve) => {
    try {
      const req = http.get(urlStr, { timeout: 500 }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on("timeout", () => { try { req.destroy(); } catch (_) {} resolve(false); });
      req.on("error", () => resolve(false));
    } catch (_) {
      resolve(false);
    }
  });
}

async function resolvePanelUrl() {
  if (process.env.ECOTICKE_URL) return process.env.ECOTICKE_URL.replace(/\/+$/, "");
  if (await checkLocalServerAlive()) return "http://localhost:3000";
  if (lastPanelOrigin && !/^http:\/\/(localhost|127\.0\.0\.1):3000$/i.test(lastPanelOrigin)) {
    return lastPanelOrigin;
  }
  return DEFAULT_REMOTE_URL;
}

async function openPanel(route = "/main") {
  const base = await resolvePanelUrl();
  shell.openExternal(base + route);
}

/* ---------------- una sola instancia ---------------- */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    openPanel("/main");
  });

  app.on("window-all-closed", (e) => e.preventDefault());

  app.on("before-quit", () => {
    sseClients.forEach((c) => { try { c.end(); } catch (_) {} });
    sseClients = [];
    httpServers.forEach((s) => { try { s.close(); } catch (_) {} });
    httpServers = [];
  });

  app.whenReady().then(() => {
    if (process.platform === "win32") app.setAppUserModelId("com.ecoticke.app");
    try { fs.mkdirSync(CAPTURE_DIR, { recursive: true }); } catch (e) { console.error("No se pudo crear la carpeta spool:", e); }

    // Arrancar con Windows (solo en la versión instalada; ECOTICKE_NO_AUTOSTART=1 lo desactiva para pruebas)
    if (app.isPackaged && !process.env.ECOTICKE_NO_AUTOSTART) {
      app.setLoginItemSettings({ openAtLogin: true, args: ["--oculto"] });
    }

    createTray();
    startLocalServer();
    startPrinterWatcher();
    installPrinterAuto();
    checkForUpdate(false);
    setInterval(() => checkForUpdate(false), 6 * 60 * 60 * 1000);

    if (!process.argv.includes("--oculto")) {
      notify("EcoTicke Conector activo", "Imprimí a 'Impresora TickECO' y se abre la vista previa para mandar por WhatsApp o Email. No hace falta impresora.");
    }
  });
}

/* ---------------- bandeja del sistema ---------------- */
function iconPath(name) {
  return path.join(__dirname, "assets", name);
}

function createTray() {
  let img = nativeImage.createFromPath(iconPath("tray.png"));
  if (img.isEmpty()) img = nativeImage.createFromPath(iconPath("icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip("EcoTicke Conector · sin papel");
  tray.on("click", () => openPanel("/main"));
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const items = [
    { label: `EcoTicke Conector v${app.getVersion()}`, enabled: false },
    { label: printerStatus.installed ? `✅ ${PRINTER_NAME} lista` : (printerStatus.driverMissing ? "⚠️ Falta 'Microsoft Print to PDF'" : "⏳ Preparando impresora…"), enabled: false },
    { label: sseClients.length ? `🟢 Panel conectado (${sseClients.length})` : "⚪ Panel no abierto (se abre solo al imprimir)", enabled: false },
    { type: "separator" },
    { label: "Abrir panel EcoTicke", click: () => openPanel("/main") },
    { label: "Imprimir prueba (sin papel)", click: () => createTestPrint().catch((e) => notify("No se pudo crear la prueba", e.message)) },
    { label: "Ver carpeta de capturas", click: () => shell.openPath(CAPTURE_DIR) },
    { label: "Reinstalar impresora virtual", click: () => installPrinterAuto(true) },
    { label: "Guía de instalación", click: () => openPanel("/guias/instalar-conector-windows") },
    { type: "separator" },
    updateInfo
      ? { label: `⬆️ Descargar versión ${updateInfo.version}`, click: async () => shell.openExternal(updateInfo.url || (await resolvePanelUrl()) + "/downloads/EcoTicke-Setup.exe") }
      : { label: "Buscar actualización", click: () => checkForUpdate(true) },
    {
      label: "Iniciar con Windows",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      enabled: app.isPackaged,
      click: (mi) => app.setLoginItemSettings({ openAtLogin: mi.checked, args: ["--oculto"] }),
    },
    { type: "separator" },
    { label: "Salir", click: () => { app.exit(0); } },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body, icon: iconPath("icon.png"), silent: true }).show();
  } catch (_) {}
}

function focusBrowserWindow() {
  const script = `
$ws = New-Object -ComObject WScript.Shell
if (-not $ws.AppActivate('Panel de Tickets')) {
  $null = $ws.AppActivate('EcoTicke')
}
`;
  runPowerShell(script, 2500).catch(() => {});
}

/* ---------------- impresora virtual ---------------- */
function runPowerShell(script, timeout = 20000) {
  return new Promise((resolve) => {
    const b64 = Buffer.from(script, "utf16le").toString("base64");
    execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", b64],
      { windowsHide: true, timeout }, (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") }));
  });
}

async function installPrinterAuto(manual) {
  const port = path.join(SPOOL_DIR, "ticket.pdf");
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$portName = '${port}'
$printerName = '${PRINTER_NAME}'
$driverName = 'Microsoft Print to PDF'
New-Item -ItemType Directory -Force -Path '${SPOOL_DIR}' | Out-Null
if (-not (Get-PrinterDriver -Name $driverName)) { Write-Output 'NO_DRIVER'; exit }
if (-not (Get-PrinterPort -Name $portName)) { Add-PrinterPort -Name $portName }
if (-not (Get-Printer -Name $printerName)) { Add-Printer -Name $printerName -PortName $portName -DriverName $driverName }
if (Get-Printer -Name $printerName) { Write-Output 'OK' } else { Write-Output 'FAIL' }
`;
  const r = await runPowerShell(script);
  const out = r.stdout.trim();
  printerStatus.installed = out.includes("OK");
  printerStatus.driverMissing = out.includes("NO_DRIVER");
  refreshTrayMenu();

  if (printerStatus.installed) {
    console.log("Impresora TickECO instalada/verificada.");
    if (manual) notify("Impresora lista", `'${PRINTER_NAME}' está instalada.`);
  } else if (printerStatus.driverMissing) {
    notify("Falta un componente de Windows", "Activá 'Microsoft Print to PDF' en 'Activar o desactivar características de Windows'. EcoTicke funciona igual desde el panel web.");
  } else {
    console.error("No se pudo instalar la impresora sin elevación:", r.stderr || out);
    if (manual) {
      const res = await dialog.showMessageBox({
        type: "question",
        buttons: ["Intentar como administrador", "Cancelar"],
        message: "No se pudo crear la impresora virtual",
        detail: "Windows pidió permisos. ¿Querés intentarlo como administrador? (EcoTicke funciona igual desde el panel web aunque no tengas impresora.)",
      });
      if (res.response === 0) {
        const b64 = Buffer.from(script, "utf16le").toString("base64");
        await runPowerShell(`Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -EncodedCommand ${b64}'`, 120000);
        setTimeout(() => installPrinterAuto(false), 1500);
      }
    }
  }
}

/* ---------------- impresoras físicas (para "Imprimir en papel") ---------------- */
const VIRTUAL_RE = /TickECO|PDF|XPS|OneNote|Fax|Send ?To|Enviar a|AnyDesk|TeamViewer|Adobe|CutePDF|Foxit|doPDF|Nitro|Snagit|Bullzip|PDFCreator/i;

async function getPhysicalPrinters(force) {
  if (!force && Date.now() - physicalCache.at < 60000) return physicalCache;
  try {
    const ptp = require("pdf-to-printer");
    const list = await ptp.getPrinters();
    let def = null;
    try { def = await ptp.getDefaultPrinter(); } catch (_) {}
    const physical = (list || []).map((p) => p.name || p.deviceId).filter((n) => n && !VIRTUAL_RE.test(n));
    physicalCache = { at: Date.now(), list: physical, defaultName: def && def.name && !VIRTUAL_RE.test(def.name) ? def.name : null };
  } catch (e) {
    physicalCache = { at: Date.now(), list: [], defaultName: null };
  }
  return physicalCache;
}

async function printOnPaper(filePath) {
  const info = await getPhysicalPrinters(true);
  const printer = info.defaultName || info.list[0];
  if (!printer) throw new Error("No hay impresora física conectada. No hace falta: mandalo por WhatsApp o Email.");
  const ptp = require("pdf-to-printer");
  await ptp.print(filePath, { printer });
  return printer;
}

/* ---------------- captura de impresiones ---------------- */
function isInside(dir, p) {
  const rel = path.relative(dir, path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function startPrinterWatcher() {
  let chokidar;
  try { chokidar = require("chokidar"); } catch (e) { console.error("chokidar no disponible", e); return; }

  const watcher = chokidar.watch(SPOOL_DIR, {
    depth: 0,
    ignoreInitial: true,
    ignored: (p) => p === CAPTURE_DIR || p.startsWith(CAPTURE_DIR + path.sep) || /(^|[\\/])(~\$|\.)/.test(path.basename(p)) || /\.(tmp|crdownload|part)$/i.test(p),
    awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 50 },
  });

  const recent = new Map();
  const onFile = (filePath) => {
    const stamp = (() => { try { const s = fs.statSync(filePath); return `${s.size}-${s.mtimeMs}`; } catch { return ""; } })();
    if (!stamp) return;
    const key = `${filePath}|${stamp}`;
    const prevAt = recent.get(key);
    const now = Date.now();
    if (prevAt && (now - prevAt) < 1500) return; // ráfaga duplicada dentro de 1.5 s
    recent.set(key, now);
    if (recent.size > 50) {
      for (const [k, t] of recent.entries()) {
        if (now - t > 10000) recent.delete(k);
      }
    }
    captureFile(filePath).catch((e) => console.error("Error capturando impresión:", e));
  };
  watcher.on("add", onFile);
  watcher.on("change", onFile);
  watcher.on("error", (e) => console.error("Watcher:", e));
}

async function readStableBuffer(filePath) {
  for (let i = 0; i < 6; i++) {
    try {
      const buf = await fs.promises.readFile(filePath);
      if (buf && buf.length > 0) return buf;
    } catch (e) {
      if (!["EBUSY", "EACCES", "EPERM"].includes(e.code) && i === 5) throw e;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return Buffer.alloc(0);
}

async function captureFile(filePath) {
  const buffer = await readStableBuffer(filePath);
  if (!buffer.length) return;

  const isPDF = buffer.length >= 4 && buffer.toString("utf8", 0, 4) === "%PDF";
  const isPNG = buffer.length >= 8 && buffer.toString("hex", 0, 8) === "89504e470d0a1a0a";
  const isJPG = buffer.length >= 2 && buffer.toString("hex", 0, 2) === "ffd8";
  const isWEBP = buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const ext = isPDF ? ".pdf" : isPNG ? ".png" : isJPG ? ".jpg" : isWEBP ? ".webp" : ".pdf";
  const target = path.join(CAPTURE_DIR, `ticket-${stamp}-${Math.floor(Math.random() * 1000)}${ext}`);

  if (isPDF || isPNG || isJPG || isWEBP) {
    await fs.promises.writeFile(target, buffer);
  } else {
    const clean = buffer.toString("latin1").replace(/\x1b[@-~]|\x1d.|[^\r\n\x20-\x7E\xA0-\xFF]/g, "").trim();
    if (!clean) return;
    await textToPdf(clean, target);
  }

  lastCaptures.unshift(target);
  lastCaptures = lastCaptures.slice(0, 5);
  await deliver(target);
}

function textToPdf(text, out) {
  return new Promise((resolve, reject) => {
    const PDFDocument = require("pdfkit");
    const lines = text.split(/\r?\n/).length;
    const doc = new PDFDocument({ margin: 12, size: [226, Math.max(300, 40 + lines * 12)] });
    const stream = fs.createWriteStream(out);
    doc.pipe(stream);
    doc.fontSize(9).font("Courier").text(text, { width: 202 });
    doc.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
}

async function deliver(filePath) {
  sseClients = sseClients.filter((c) => !c.writableEnded && !c.destroyed);
  const payload = JSON.stringify({ filePath, fileName: path.basename(filePath), at: Date.now() });
  if (sseClients.length) {
    sseClients.forEach((res) => { try { res.write(`data: ${payload}\n\n`); } catch (_) {} });
    focusBrowserWindow();
    notify("Impresión capturada", "Se abrió la vista previa lista para enviar por WhatsApp o Email.");
    console.log("Impresión enviada al panel:", filePath);
  } else {
    const base = await resolvePanelUrl();
    console.log("Sin panel abierto: abriendo navegador en", base);
    shell.openExternal(`${base}/main?spool=${encodeURIComponent(filePath)}`);
  }
}

async function createTestPrint() {
  const PDFDocument = require("pdfkit");
  const out = path.join(CAPTURE_DIR, `prueba-${Date.now()}.pdf`);
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [226, 360], margin: 14 });
    const stream = fs.createWriteStream(out);
    doc.pipe(stream);
    doc.fontSize(13).fillColor("#139b2d").text("EcoTicke", { align: "center" });
    doc.fontSize(8).fillColor("#555").text("IMPRESIÓN DE PRUEBA DEL CONECTOR", { align: "center" });
    doc.text(new Date().toLocaleString("es-AR"), { align: "center" });
    doc.moveDown().fillColor("#000").fontSize(9).text("Producto de prueba ........ $ 1.000");
    doc.text("Otro producto ............. $ 2.500");
    doc.moveDown().fontSize(12).fillColor("#139b2d").text("TOTAL $ 3.500", { align: "right" });
    doc.moveDown().fontSize(8).fillColor("#555").text("Si ves esta vista previa, el conector funciona. No se usó papel.", { align: "center" });
    doc.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
  lastCaptures.unshift(out);
  lastCaptures = lastCaptures.slice(0, 5);
  await deliver(out);
}

/* ---------------- actualizaciones del conector ---------------- */
function newer(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return true; if ((pa[i] || 0) < (pb[i] || 0)) return false; }
  return false;
}

function checkForUpdate(manual) {
  https.get(VERSION_URL + "?t=" + Date.now(), { timeout: 8000 }, (res) => {
    let body = "";
    res.on("data", (c) => (body += c));
    res.on("end", () => {
      try {
        const info = JSON.parse(body);
        if (info.version && newer(info.version, app.getVersion())) {
          updateInfo = info;
          refreshTrayMenu();
          notify("Nueva versión del conector", `Versión ${info.version} disponible. Hacé clic en el ícono de EcoTicke para descargarla.`);
        } else if (manual) {
          notify("EcoTicke Conector", "Ya tenés la última versión.");
        }
      } catch (_) {
        if (manual) notify("EcoTicke Conector", "No se pudo verificar la versión.");
      }
    });
  }).on("error", () => { if (manual) notify("EcoTicke Conector", "Sin conexión para buscar actualizaciones."); });
}

/* ---------------- micro-servidor local (puerto 3005) ---------------- */
function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("Archivo demasiado grande")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

async function handleRequest(req, res) {
  const origin = req.headers.origin;
  const allowed = !origin || isAllowedOrigin(origin);
  if (origin && allowed) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length");
  }
  if (!allowed) return json(res, 403, { success: false, error: "Origen no permitido" });
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const originParam = url.searchParams.get("origin");
  if (isAllowedOrigin(origin)) lastPanelOrigin = origin.replace(/\/+$/, "");
  else if (isAllowedOrigin(originParam)) lastPanelOrigin = originParam.replace(/\/+$/, "");

  try {
    switch (url.pathname) {
      case "/api/printer/events": {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write("retry: 2000\n\n");
        sseClients.push(res);
        refreshTrayMenu();
        const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch (_) {} }, 25000);
        req.on("close", () => {
          clearInterval(ping);
          sseClients = sseClients.filter((c) => c !== res);
          refreshTrayMenu();
        });
        return;
      }

      case "/api/printer/download-spool": {
        const p = url.searchParams.get("path");
        if (!p || !isInside(SPOOL_DIR, p) || !fs.existsSync(p)) return json(res, 404, { success: false, error: "No encontrado" });
        const stat = fs.statSync(p);
        const ext = path.extname(p).toLowerCase();
        const type = ext === ".png" ? "image/png"
          : (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg"
          : ext === ".webp" ? "image/webp"
          : "application/pdf";
        res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Cache-Control": "no-store" });
        return fs.createReadStream(p).pipe(res);
      }

      case "/api/printer/bypass-print": {
        const data = JSON.parse((await readBody(req)).toString() || "{}");
        if (!data.filePath || !isInside(SPOOL_DIR, data.filePath) || !fs.existsSync(data.filePath)) return json(res, 404, { success: false, error: "Archivo no encontrado" });
        const printer = await printOnPaper(data.filePath);
        if (isInside(CAPTURE_DIR, data.filePath)) fs.promises.unlink(data.filePath).catch(() => {});
        lastCaptures = lastCaptures.filter((f) => f !== data.filePath);
        return json(res, 200, { success: true, printer });
      }

      case "/api/printer/print-file": {
        if (req.method !== "POST") return json(res, 405, { success: false });
        const buf = await readBody(req);
        if (buf.toString("utf8", 0, 4) !== "%PDF") return json(res, 400, { success: false, error: "Solo se pueden imprimir PDF" });
        const tmp = path.join(CAPTURE_DIR, `imprimir-${Date.now()}.pdf`);
        await fs.promises.writeFile(tmp, buf);
        try {
          const printer = await printOnPaper(tmp);
          return json(res, 200, { success: true, printer });
        } finally {
          setTimeout(() => fs.promises.unlink(tmp).catch(() => {}), 30000);
        }
      }

      case "/api/printer/delete-spool": {
        const data = JSON.parse((await readBody(req)).toString() || "{}");
        if (data.filePath && isInside(CAPTURE_DIR, data.filePath)) await fs.promises.unlink(data.filePath).catch(() => {});
        if (data.filePath) lastCaptures = lastCaptures.filter((f) => f !== data.filePath);
        return json(res, 200, { success: true });
      }

      case "/api/printer/status": {
        const phys = await getPhysicalPrinters(false);
        return json(res, 200, {
          success: true,
          status: "installed",
          version: app.getVersion(),
          printerInstalled: printerStatus.installed,
          driverMissing: printerStatus.driverMissing,
          physicalPrinters: phys.list,
          panelesConectados: sseClients.length,
          panelUrl: await resolvePanelUrl(),
          lastPanelOrigin,
          spoolDir: SPOOL_DIR,
          update: updateInfo ? updateInfo.version : null,
        });
      }

      case "/api/printer/latest": {
        lastCaptures = lastCaptures.filter((f) => fs.existsSync(f));
        return json(res, 200, { success: true, latest: lastCaptures[0] || null });
      }

      case "/api/printer/test-print": {
        await createTestPrint();
        return json(res, 200, { success: true });
      }

      default:
        return json(res, 404, { success: false });
    }
  } catch (e) {
    console.error("Conector:", e);
    return json(res, 500, { success: false, error: e.message });
  }
}

function startLocalServer() {
  const serverV4 = http.createServer(handleRequest);
  httpServers.push(serverV4);

  serverV4.on("error", (e) => {
    if (e.code === "EADDRINUSE") {
      notify("EcoTicke Conector", "El puerto 3005 está ocupado (¿hay otra versión abierta?). Cerrala desde el ícono de la bandeja y volvé a abrir EcoTicke.");
      setTimeout(() => { try { serverV4.listen(PORT, "127.0.0.1"); } catch (_) {} }, 15000);
    } else {
      console.error("Error en servidor local IPv4:", e);
    }
  });

  serverV4.listen(PORT, "127.0.0.1", () => {
    console.log(`Conector EcoTicke escuchando en http://127.0.0.1:${PORT}`);
  });

  // Loopback IPv6 opcional (::1) por si algún cliente resuelve localhost como ::1
  const serverV6 = http.createServer(handleRequest);
  httpServers.push(serverV6);
  serverV6.on("error", () => {});
  try {
    serverV6.listen(PORT, "::1", () => {
      console.log(`Conector EcoTicke escuchando también en http://[::1]:${PORT}`);
    });
  } catch (_) {}
}
