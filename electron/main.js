// =====================================================================
// Conector EcoTicke para Windows (v2.2.0)
// ---------------------------------------------------------------------
// Objetivo: que el comercio NO use papel. Crea la impresora virtual
// "Impresora TickECO" (con permisos elevados en el instalador NSIS);
// cuando el sistema de facturación imprime ahí, el archivo se captura
// al instante y el panel web abre la vista previa lista para mandar por
// WhatsApp o Email.
//
// - Spool principal en C:\ProgramData\TickECO\spool (escribible por
//   SYSTEM y Users en cualquier PC Windows), manteniendo vigilancia
//   sobre C:\TickECO\spool si ya existe (sin borrar ticket.pdf).
// - Log real sin silenciar errores en C:\ProgramData\TickECO\install.log.
// - Reporta estado real de impresora, driver y predeterminada al panel.
// - Detecta automáticamente localhost:3000 o https://ecoticke.com.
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

const BASE_DATA_DIR = path.join("C:\\", "ProgramData", "TickECO");
const SPOOL_DIR = path.join(BASE_DATA_DIR, "spool");
const CAPTURE_DIR = path.join(SPOOL_DIR, "capturas");
const INSTALL_LOG = path.join(BASE_DATA_DIR, "install.log");
const LEGACY_SPOOL_DIR = path.join("C:\\", "TickECO", "spool");

const PRINTER_NAME = "Impresora TickECO";
const DRIVER_NAME = "Microsoft Print to PDF";
const PRINTER_PORT = path.join(SPOOL_DIR, "ticket.pdf");

const ALLOWED_ORIGINS = [
  /^https:\/\/(www\.)?ecoticke\.com$/,
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];

let tray = null;
let sseClients = [];
let httpServers = [];
let printerStatus = {
  checked: false,
  checkedAt: 0,
  installed: false,
  driverMissing: false,
  portName: null,
  driverName: null,
  portOk: false,
  isDefault: false,
  lastError: null,
};
let physicalCache = { at: 0, list: [], defaultName: null };
let updateInfo = null;
let lastCaptures = [];
let lastPanelOrigin = null;

function logInstall(level, message) {
  const line = `[${new Date().toISOString()}] [CONECTOR-${level}] ${message}\n`;
  try {
    fs.mkdirSync(BASE_DATA_DIR, { recursive: true });
    fs.appendFileSync(INSTALL_LOG, line, "utf8");
  } catch (_) {}
  if (level === "ERROR") console.error(line.trim());
  else console.log(line.trim());
}

process.on("uncaughtException", (err) => {
  logInstall("ERROR", `uncaughtException: ${(err && err.stack) || err}`);
});
process.on("unhandledRejection", (err) => {
  logInstall("ERROR", `unhandledRejection: ${(err && err.stack) || err}`);
});

function getPowerShellPath() {
  const winDir = process.env.WINDIR || "C:\\Windows";
  const sysNative = path.join(winDir, "SysNative", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (fs.existsSync(sysNative)) return sysNative;
  const sys32 = path.join(winDir, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (fs.existsSync(sys32)) return sys32;
  return "powershell.exe";
}

function getSetupScriptPath() {
  const packagedPath = path.join(process.resourcesPath || "", "scripts", "setup-printer.ps1");
  if (process.resourcesPath && fs.existsSync(packagedPath)) return packagedPath;
  return path.join(__dirname, "scripts", "setup-printer.ps1");
}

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
  logInstall("WARN", "Otra instancia de EcoTicke ya está en ejecución; esta instancia sale.");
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

  app.whenReady().then(async () => {
    logInstall("INFO", `app.whenReady iniciado (v${app.getVersion()}, packaged=${app.isPackaged}, args=${JSON.stringify(process.argv.slice(1))})`);
    if (process.platform === "win32") app.setAppUserModelId("com.ecoticke.app");
    try {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
    } catch (e) {
      logInstall("ERROR", `No se pudo crear carpeta spool '${CAPTURE_DIR}': ${e.message}`);
    }

    // 1. Levantar primero el micro-servidor :3005 para respuesta inmediata
    startLocalServer();

    // 2. Arrancar con Windows (solo en la versión instalada; ECOTICKE_NO_AUTOSTART=1 lo desactiva para pruebas)
    if (app.isPackaged && !process.env.ECOTICKE_NO_AUTOSTART) {
      try {
        app.setLoginItemSettings({ openAtLogin: true, args: ["--oculto"] });
      } catch (e) {
        logInstall("WARN", `No se pudo configurar inicio automático: ${e.message}`);
      }
    }

    // 3. Bandeja del sistema (no debe impedir que el conector funcione si falla en sesión sin explorer)
    try {
      createTray();
    } catch (e) {
      logInstall("WARN", `No se pudo crear el ícono de bandeja: ${e.message}`);
    }

    // 4. Vigilancia de spool
    try {
      startPrinterWatcher();
    } catch (e) {
      logInstall("ERROR", `No se pudo iniciar el watcher de impresión: ${e.message}`);
    }

    // 5. Verificar / instalar impresora virtual y buscar actualizaciones
    await installPrinterAuto(false);
    checkForUpdate(false);
    setInterval(() => checkForUpdate(false), 6 * 60 * 60 * 1000);

    if (!process.argv.includes("--oculto") && printerStatus.installed) {
      notify("EcoTicke Conector activo", "Imprimí a 'Impresora TickECO' y se abre la vista previa para mandar por WhatsApp o Email. No hace falta impresora.");
    }
  }).catch((e) => {
    logInstall("ERROR", `Fallo en app.whenReady: ${(e && e.stack) || e}`);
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

function getPrinterStatusLabel() {
  if (!printerStatus.checked) return "⏳ Verificando impresora…";
  if (printerStatus.installed) {
    return printerStatus.isDefault
      ? `✅ ${PRINTER_NAME} lista (predeterminada)`
      : `✅ ${PRINTER_NAME} lista`;
  }
  if (printerStatus.driverMissing) return "⚠️ Falta 'Microsoft Print to PDF'";
  return `⚠️ ${PRINTER_NAME} no instalada`;
}

function refreshTrayMenu() {
  if (!tray) return;
  try {
    const items = [
      { label: `EcoTicke Conector v${app.getVersion()}`, enabled: false },
      { label: getPrinterStatusLabel(), enabled: false },
      { label: sseClients.length ? `🟢 Panel conectado (${sseClients.length})` : "⚪ Panel no abierto (se abre solo al imprimir)", enabled: false },
      { type: "separator" },
      { label: "Abrir panel EcoTicke", click: () => openPanel("/main") },
      { label: "Imprimir prueba (sin papel)", click: () => createTestPrint().catch((e) => notify("No se pudo crear la prueba", e.message)) },
      {
        label: "⭐ Fijar como impresora predeterminada",
        enabled: printerStatus.installed,
        click: async () => {
          const ok = await setEcoTickeAsDefaultPrinter(false);
          if (ok) notify("Impresora predeterminada", `'${PRINTER_NAME}' quedó fijada como predeterminada en Windows.`);
          else notify("No se pudo fijar", "Probá reparando la impresora virtual desde este mismo menú.");
        },
      },
      { label: "Ver carpeta de capturas", click: () => shell.openPath(CAPTURE_DIR) },
      { label: "🔧 Reparar / Reinstalar impresora virtual", click: () => installPrinterAuto(true) },
      { label: "📄 Ver log de instalación", click: () => shell.openPath(INSTALL_LOG) },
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
  } catch (e) {
    logInstall("WARN", `refreshTrayMenu falló: ${e.message}`);
  }
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body, icon: iconPath("icon.png"), silent: true }).show();
  } catch (_) {}
}

function runPowerShell(script, timeout = 25000) {
  return new Promise((resolve) => {
    const b64 = Buffer.from(script, "utf16le").toString("base64");
    execFile(
      getPowerShellPath(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-EncodedCommand", b64],
      { windowsHide: true, timeout },
      (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") })
    );
  });
}

function runPowerShellFile(scriptPath, args = [], timeout = 90000) {
  return new Promise((resolve) => {
    execFile(
      getPowerShellPath(),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath, ...args],
      { windowsHide: true, timeout },
      (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") })
    );
  });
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

/* ---------------- impresora virtual y estado real ---------------- */
function getPublicPrinterStatusPayload() {
  const statusStr = printerStatus.installed
    ? "ready"
    : (printerStatus.driverMissing ? "driver_missing" : "printer_missing");
  return {
    status: statusStr,
    connectorRunning: true,
    printerInstalled: printerStatus.installed,
    driverMissing: printerStatus.driverMissing,
    portName: printerStatus.portName,
    driverName: printerStatus.driverName,
    portOk: printerStatus.portOk,
    isDefaultPrinter: printerStatus.isDefault,
    lastError: printerStatus.lastError,
    installLogPath: INSTALL_LOG,
  };
}

async function verifyPrinterState() {
  const script = `
$ErrorActionPreference = 'Stop'
$printerName = '${PRINTER_NAME}'
$driverName = '${DRIVER_NAME}'
$expectedPort = '${PRINTER_PORT}'
$legacyPort = 'C:\\TickECO\\spool\\ticket.pdf'
$res = [ordered]@{
  driverPresent = $false
  printerExists = $false
  portName = $null
  driverName = $null
  portOk = $false
  isDefault = $false
  printers = @()
  defaultPrinter = $null
  error = $null
}
try {
  $drv = Get-PrinterDriver -Name $driverName -ErrorAction SilentlyContinue
  $res.driverPresent = [bool]$drv
  $allPrn = @(Get-Printer -ErrorAction SilentlyContinue)
  $res.printers = @($allPrn | ForEach-Object { [string]$_.Name })
  $prn = $allPrn | Where-Object { $_.Name -eq $printerName } | Select-Object -First 1
  if ($prn) {
    $res.printerExists = $true
    $res.portName = [string]$prn.PortName
    $res.driverName = [string]$prn.DriverName
    $res.portOk = ($prn.PortName -eq $expectedPort -or $prn.PortName -eq $legacyPort) -and ($prn.DriverName -eq $driverName)
  }
  $def = Get-CimInstance -ClassName Win32_Printer -Filter "Default = TRUE" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($def) {
    $res.defaultPrinter = [string]$def.Name
    if ($def.Name -eq $printerName) {
      $res.isDefault = $true
    }
  }
} catch {
  $res.error = $_.Exception.Message
}
$res | ConvertTo-Json -Compress -Depth 3
`;
  const r = await runPowerShell(script, 15000);
  const raw = r.stdout.trim();
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    const errMsg = (r.stderr || r.error?.message || raw || "Respuesta inválida al verificar impresora").trim();
    logInstall("ERROR", `verifyPrinterState falló: ${errMsg}`);
    printerStatus = {
      checked: true,
      checkedAt: Date.now(),
      installed: false,
      driverMissing: false,
      portName: null,
      driverName: null,
      portOk: false,
      isDefault: false,
      lastError: errMsg,
    };
    refreshTrayMenu();
    return printerStatus;
  }

  const allNames = Array.isArray(parsed.printers) ? parsed.printers : (parsed.printers ? [String(parsed.printers)] : []);
  const physical = allNames.filter((n) => n && !VIRTUAL_RE.test(n));
  const defPhys = parsed.defaultPrinter && !VIRTUAL_RE.test(parsed.defaultPrinter) ? parsed.defaultPrinter : null;
  physicalCache = { at: Date.now(), list: physical, defaultName: defPhys };

  const installed = !!(parsed.printerExists && parsed.portOk);
  let lastError = parsed.error || null;
  if (!lastError && !installed) {
    if (!parsed.driverPresent) lastError = `Falta el componente '${DRIVER_NAME}' en Windows.`;
    else if (!parsed.printerExists) lastError = `La impresora '${PRINTER_NAME}' no está instalada.`;
    else if (!parsed.portOk) lastError = `Puerto o controlador incorrecto (puerto='${parsed.portName}', driver='${parsed.driverName}').`;
  }

  printerStatus = {
    checked: true,
    checkedAt: Date.now(),
    installed,
    driverMissing: !parsed.driverPresent,
    portName: parsed.portName || null,
    driverName: parsed.driverName || null,
    portOk: !!parsed.portOk,
    isDefault: !!parsed.isDefault,
    lastError,
  };
  refreshTrayMenu();
  return printerStatus;
}

async function setEcoTickeAsDefaultPrinter(onlyFirstTime) {
  const flagPath = path.join(app.getPath("userData"), "default-printer-initialized.flag");
  if (onlyFirstTime && fs.existsSync(flagPath)) {
    return printerStatus.isDefault;
  }
  const script = `
$ErrorActionPreference = 'Stop'
$winKey = 'HKCU:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Windows'
if (Test-Path $winKey) {
  Set-ItemProperty -Path $winKey -Name 'LegacyDefaultPrinterMode' -Value 1 -Type DWord
}
$net = New-Object -ComObject WScript.Network
$net.SetDefaultPrinter('${PRINTER_NAME}')
Write-Output 'DEFAULT_OK'
`;
  const r = await runPowerShell(script, 10000);
  if (r.stdout.includes("DEFAULT_OK")) {
    logInstall("INFO", `Impresora predeterminada fijada: '${PRINTER_NAME}'`);
    try { fs.writeFileSync(flagPath, new Date().toISOString(), "utf8"); } catch (_) {}
    await verifyPrinterState();
    return printerStatus.isDefault;
  }
  logInstall("WARN", `No se pudo fijar impresora predeterminada: ${(r.stderr || r.error?.message || r.stdout).trim()}`);
  return false;
}

async function repairPrinterElevated() {
  const scriptPath = getSetupScriptPath();
  if (!fs.existsSync(scriptPath)) {
    const msg = `No se encontró setup-printer.ps1 en: ${scriptPath}`;
    logInstall("ERROR", msg);
    printerStatus.lastError = msg;
    return printerStatus;
  }
  logInstall("INFO", `Ejecutando reparación elevada: ${scriptPath}`);
  const escaped = scriptPath.replace(/'/g, "''");
  const launcher = `Start-Process -FilePath '${getPowerShellPath().replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File','${escaped}')`;
  const r = await runPowerShell(launcher, 180000);
  if (r.error || r.stderr.trim()) {
    logInstall("WARN", `repairPrinterElevated aviso/error: ${(r.stderr || r.error?.message || "").trim()}`);
  }
  await verifyPrinterState();
  if (printerStatus.installed) {
    await setEcoTickeAsDefaultPrinter(false);
    notify("Impresora lista", `'${PRINTER_NAME}' quedó instalada y lista para capturar comprobantes.`);
  }
  return printerStatus;
}

async function installPrinterAuto(manual) {
  await verifyPrinterState();
  if (printerStatus.installed) {
    logInstall("INFO", `Impresora '${PRINTER_NAME}' verificada OK (puerto='${printerStatus.portName}', default=${printerStatus.isDefault}).`);
    if (!manual) await setEcoTickeAsDefaultPrinter(true);
    else notify("Impresora lista", `'${PRINTER_NAME}' está instalada y operativa.`);
    return printerStatus;
  }

  // Intentar instalar usando setup-printer.ps1 (si el usuario ya tiene privilegios o faltaba solo crearla)
  const scriptPath = getSetupScriptPath();
  if (fs.existsSync(scriptPath)) {
    const r = await runPowerShellFile(scriptPath, [], 90000);
    if (r.error || r.stderr.trim()) {
      logInstall("WARN", `Intento setup-printer.ps1 sin elevación extra: ${(r.stderr || r.error?.message || r.stdout).trim()}`);
    }
    await verifyPrinterState();
  }

  if (printerStatus.installed) {
    logInstall("INFO", `Impresora '${PRINTER_NAME}' creada/reparada automáticamente.`);
    await setEcoTickeAsDefaultPrinter(!manual);
    if (manual) notify("Impresora lista", `'${PRINTER_NAME}' quedó instalada correctamente.`);
    return printerStatus;
  }

  logInstall("ERROR", `Impresora no disponible tras verificación inicial: ${printerStatus.lastError || "error desconocido"}`);
  if (printerStatus.driverMissing) {
    notify("Falta 'Microsoft Print to PDF'", "Windows requiere activar 'Microsoft Print to PDF'. Abrí el menú de la bandeja o el panel para repararla.");
  } else {
    notify("Impresora TickECO no instalada", "Hacé clic en el ícono de EcoTicke o en 'Reparar impresora' en el panel para instalarla como administrador.");
  }

  // Mostrar diálogo de reparación elevada tanto en modo manual como al arrancar (salvo en pruebas automáticas)
  if (process.env.ECOTICKE_NO_PROMPT !== "1") {
    try {
      const res = await dialog.showMessageBox({
        type: "warning",
        buttons: ["Reparar como administrador", "Ver log", "Ahora no"],
        defaultId: 0,
        cancelId: 2,
        title: "EcoTicke · Impresora virtual",
        message: printerStatus.driverMissing
          ? "Falta activar 'Microsoft Print to PDF' en Windows"
          : `No se encontró '${PRINTER_NAME}' instalada en esta PC`,
        detail: `${printerStatus.lastError || ""}\n\n¿Querés repararla automáticamente ahora como administrador? (EcoTicke web funciona igual sin impresora.)`,
      });
      if (res.response === 0) {
        await repairPrinterElevated();
      } else if (res.response === 1) {
        shell.openPath(INSTALL_LOG);
      }
    } catch (e) {
      logInstall("WARN", `No se pudo mostrar diálogo de reparación: ${e.message}`);
    }
  }
  return printerStatus;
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
  try { chokidar = require("chokidar"); } catch (e) { logInstall("ERROR", `chokidar no disponible: ${e.message}`); return; }

  const watchDirs = [SPOOL_DIR];
  if (fs.existsSync(LEGACY_SPOOL_DIR)) {
    watchDirs.push(LEGACY_SPOOL_DIR);
  }

  const watcher = chokidar.watch(watchDirs, {
    depth: 0,
    ignoreInitial: true,
    ignored: (p) => p === CAPTURE_DIR || p.startsWith(CAPTURE_DIR + path.sep) || /(^|[\\/])(~\$|\.)/.test(path.basename(p)) || /\.(tmp|crdownload|part)$/i.test(p),
    awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 30 },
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
    captureFile(filePath).catch((e) => logInstall("ERROR", `Error capturando impresión '${filePath}': ${e.message}`));
  };
  watcher.on("add", onFile);
  watcher.on("change", onFile);
  watcher.on("error", (e) => logInstall("ERROR", `Watcher: ${e.message}`));
  logInstall("INFO", `Watcher activo en: ${watchDirs.join(", ")}`);
}

async function readStableBuffer(filePath) {
  for (let i = 0; i < 12; i++) {
    try {
      const buf = await fs.promises.readFile(filePath);
      if (buf && buf.length > 0) return buf;
    } catch (e) {
      if (!["EBUSY", "EACCES", "EPERM"].includes(e.code) && i === 11) throw e;
    }
    await new Promise((r) => setTimeout(r, 120));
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
    if (process.env.ECOTICKE_NO_PROMPT !== "1") {
      shell.openExternal(`${base}/main?spool=${encodeURIComponent(filePath)}`);
    } else {
      logInstall("INFO", `Modo prueba sin navegador: captura lista en '${filePath}'`);
    }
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
        const allowedPath = p && (isInside(SPOOL_DIR, p) || isInside(LEGACY_SPOOL_DIR, p));
        if (!allowedPath || !fs.existsSync(p)) return json(res, 404, { success: false, error: "No encontrado" });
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
        const allowedPath = data.filePath && (isInside(SPOOL_DIR, data.filePath) || isInside(LEGACY_SPOOL_DIR, data.filePath));
        if (!allowedPath || !fs.existsSync(data.filePath)) return json(res, 404, { success: false, error: "Archivo no encontrado" });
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
        const force = url.searchParams.get("refresh") === "1";
        if (force || !printerStatus.checked || Date.now() - printerStatus.checkedAt > 10000) {
          await verifyPrinterState();
        }
        return json(res, 200, {
          success: true,
          ...getPublicPrinterStatusPayload(),
          version: app.getVersion(),
          physicalPrinters: physicalCache.list || [],
          panelesConectados: sseClients.length,
          panelUrl: await resolvePanelUrl(),
          lastPanelOrigin,
          spoolDir: SPOOL_DIR,
          update: updateInfo ? updateInfo.version : null,
        });
      }

      case "/api/printer/repair": {
        if (req.method !== "POST") return json(res, 405, { success: false, error: "Usá POST" });
        await repairPrinterElevated();
        return json(res, 200, {
          success: printerStatus.installed,
          ...getPublicPrinterStatusPayload(),
          version: app.getVersion(),
        });
      }

      case "/api/printer/set-default": {
        if (req.method !== "POST") return json(res, 405, { success: false, error: "Usá POST" });
        if (!printerStatus.installed) await verifyPrinterState();
        if (!printerStatus.installed) {
          return json(res, 400, { success: false, error: `Primero instalá '${PRINTER_NAME}'.`, ...getPublicPrinterStatusPayload() });
        }
        const ok = await setEcoTickeAsDefaultPrinter(false);
        return json(res, ok ? 200 : 500, {
          success: ok,
          ...getPublicPrinterStatusPayload(),
          version: app.getVersion(),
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
    logInstall("ERROR", `Error en servidor local IPv4 :${PORT}: ${e.code || ""} ${e.message}`);
    if (e.code === "EADDRINUSE") {
      notify("EcoTicke Conector", "El puerto 3005 está ocupado (¿hay otra versión abierta?). Cerrala desde el ícono de la bandeja y volvé a abrir EcoTicke.");
      setTimeout(() => { try { serverV4.listen(PORT, "127.0.0.1"); } catch (_) {} }, 15000);
    }
  });

  serverV4.listen(PORT, "127.0.0.1", () => {
    logInstall("INFO", `Servidor local escuchando en http://127.0.0.1:${PORT}`);
  });

  // Loopback IPv6 opcional (::1) por si algún cliente resuelve localhost como ::1
  const serverV6 = http.createServer(handleRequest);
  httpServers.push(serverV6);
  serverV6.on("error", (e) => {
    logInstall("WARN", `Servidor local IPv6 [::1]:${PORT} no disponible: ${e.code || e.message}`);
  });
  try {
    serverV6.listen(PORT, "::1", () => {
      logInstall("INFO", `Servidor local escuchando también en http://[::1]:${PORT}`);
    });
  } catch (_) {}
}
