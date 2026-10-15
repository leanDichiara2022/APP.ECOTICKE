const { app, BrowserWindow, ipcMain } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const chokidar = require('chokidar');
const pdfToPrinter = require('pdf-to-printer');
const url = require('url');

let sseClients = [];

// Forzar a que Electron no muestre NINGUNA interfaz gráfica en la barra de tareas ni abra ventanas
// Y que no se cierre si no hay ventanas.
if (app) {
    if (app.dock) {
        app.dock.hide();
    }
    
    app.on('window-all-closed', (e) => {
        e.preventDefault();
    });

    app.whenReady().then(() => {
        console.log("Driver EcoTicke iniciado en segundo plano de forma 100% invisible.");
        
        // 1. Autoinstalar la impresora TickECO
        installPrinterAuto();

        // 2. Iniciar el vigilante de la carpeta spool
        startPrinterWatcher();
        
        // 3. Levantar el micro-servidor local para comunicarse con la Web
        startLocalServer();
    });
}

// Manejador IPC para generar el PDF plano en segundo plano
ipcMain.handle('generate-pdf-worker', async (event, data) => {
    return await generatePdfWithWorker(data);
});

// Función para obtener la ruta correcta del HTML tanto en Dev como en Producción (.asar)
function getTemplatePath() {
    if (app.isPackaged) {
        return path.join(process.resourcesPath, 'app.asar', 'public', 'PlanillaPdfRemito.html');
    } else {
        return path.join(__dirname, '..', 'public', 'PlanillaPdfRemito.html');
    }
}

// Función encargada de renderizar el ticket y generar el PDF
async function generatePdfWithWorker(data) {
    return new Promise((resolve, reject) => {
        // Ventana worker completamente invisible
        let workerWindow = new BrowserWindow({
            show: false,
            webPreferences: {
                nodeIntegration: true,
                contextIsolation: false
            }
        });

        const templatePath = getTemplatePath();
        
        workerWindow.loadFile(templatePath).catch(err => {
            workerWindow.close();
            reject(err);
        });

        workerWindow.webContents.once('did-finish-load', async () => {
            try {
                // Procesar el HTML con los datos
                await workerWindow.webContents.executeJavaScript(`
                    window.ticketData = ${JSON.stringify(data)};
                    if (typeof renderTicket === 'function') {
                        renderTicket(window.ticketData);
                    } else {
                        const evt = new CustomEvent('render-data', { detail: window.ticketData });
                        window.dispatchEvent(evt);
                    }
                `);

                // Esperamos un momento para asegurar el renderizado
                await new Promise(r => setTimeout(r, 500));

                // Generamos el PDF con ancho de 80mm y márgenes en 0
                const pdfBuffer = await workerWindow.webContents.printToPDF({
                    printBackground: true,
                    pageSize: { width: 80000, height: 297000 }, // 80mm = 80000 micras
                    margins: { marginType: 'none' }
                });

                // Liberar memoria destruyendo la ventana inmediatamente
                workerWindow.close();
                workerWindow = null;
                resolve(pdfBuffer);
            } catch (err) {
                if (workerWindow) workerWindow.close();
                reject(err);
            }
        });
    });
}

function installPrinterAuto() {
  try {
    const script = `
$portName = "C:\\TickECO\\spool\\ticket.pdf"
$printerName = "Impresora TickECO"
$driverName = "Microsoft Print to PDF"
if (!(Test-Path "C:\\TickECO\\spool")) { New-Item -ItemType Directory -Force -Path "C:\\TickECO\\spool" }
Add-PrinterPort -Name $portName -ErrorAction SilentlyContinue
Add-Printer -Name $printerName -PortName $portName -DriverName $driverName -ErrorAction SilentlyContinue
    `;
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    const safeCmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${b64}`;
    
    exec(safeCmd, { env: { ...process.env }, timeout: 10000 }, (error) => {
      if (error) console.error("Error instalando impresora TickECO (sin elevación):", error);
      else console.log("Impresora TickECO instalada/verificada automáticamente.");
    });
  } catch (e) {
    console.error("Error crítico contenido en installPrinterAuto:", e);
  }
}

function startPrinterWatcher() {
  try {
    const printerFolder = path.join("C:", "TickECO", "spool");
    if (!fs.existsSync(printerFolder)) {
      fs.mkdirSync(printerFolder, { recursive: true });
    }

    const watcher = chokidar.watch(printerFolder, {
      ignored: /(^|[\/\\])\../,
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100
      }
    });

    let lastNotifiedTime = 0;
    let lastNotifiedFile = '';

    const notifyFrontend = (filePath) => {
      const fileName = path.basename(filePath);
      if (fileName.startsWith('~$') || fileName.endsWith('.tmp') || fileName.endsWith('.crdownload') || fileName.endsWith('_parsed.pdf')) return;

      const now = Date.now();
      if (filePath === lastNotifiedFile && (now - lastNotifiedTime) < 3000) return;
      lastNotifiedFile = filePath;
      lastNotifiedTime = now;

      setTimeout(async () => {
        let finalPath = filePath;
        
        try {
            const buffer = fs.readFileSync(filePath);
            const isPDF = buffer.length > 4 && buffer.toString('utf8', 0, 4) === '%PDF';
            const isPNG = buffer.length > 8 && buffer.toString('hex', 0, 8) === '89504e470d0a1a0a';
            const isJPG = buffer.length > 2 && buffer.toString('hex', 0, 2) === 'ffd8';
            const isPS = buffer.length > 2 && buffer.toString('utf8', 0, 2) === '%!';

            if (!isPDF && !isPNG && !isJPG && !isPS) {
                console.log("Archivo RAW/Texto detectado. Parseando y generando PDF limpio...");
                const rawText = buffer.toString('latin1');
                // Extraer solo texto imprimible y saltos de línea (limpiando secuencias ESC/POS y nulos)
                const cleanText = rawText.replace(/[^\r\n\x20-\x7E\xA0-\xFF]/g, '').trim();
                
                if (cleanText.length > 0) {
                    const PDFDocument = require('pdfkit');
                    finalPath = filePath + '_parsed.pdf';
                    
                    await new Promise((resolve, reject) => {
                        const doc = new PDFDocument({ margin: 15, size: [226, 800] }); // 80mm
                        const stream = fs.createWriteStream(finalPath);
                        doc.pipe(stream);
                        doc.fontSize(10).font('Courier').text(cleanText);
                        doc.end();
                        stream.on('finish', resolve);
                        stream.on('error', reject);
                    });
                }
            }
        } catch (e) {
            console.error("Error en parser de texto:", e);
        }

        console.log("📄 Archivo de impresión detectado en Spool:", finalPath);
        console.log("Impresión recibida desde la impresora virtual");
        console.log("Evento emitido al frontend");
        sseClients.forEach(res => {
          try {
            res.write(`data: ${JSON.stringify({ filePath: finalPath })}\n\n`);
          } catch(e) {}
        });
      }, 1000);
    };

    watcher.on("add", (filePath) => notifyFrontend(filePath));
    watcher.on("change", (filePath) => notifyFrontend(filePath));
  } catch (error) {
    console.error("Error al iniciar watcher de la impresora:", error);
  }
}

function startLocalServer() {
    const server = http.createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }

        const parsedUrl = url.parse(req.url, true);

        // 1. SSE - Eventos de impresión en vivo
        if (parsedUrl.pathname === '/api/printer/events') {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive'
            });
            sseClients.push(res);
            req.on('close', () => {
                sseClients = sseClients.filter(c => c !== res);
            });
        } 
        // 2. Descargar el PDF del spool local
        else if (parsedUrl.pathname === '/api/printer/download-spool') {
            const filePath = parsedUrl.query.path;
            if (!filePath || !fs.existsSync(filePath)) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const stat = fs.statSync(filePath);
            res.writeHead(200, {
                'Content-Type': 'application/pdf',
                'Content-Length': stat.size,
                'Access-Control-Expose-Headers': 'Content-Length'
            });
            const readStream = fs.createReadStream(filePath);
            readStream.pipe(res);
        }
        // 3. Bypass - Mandar a la impresora de papel física
        else if (parsedUrl.pathname === '/api/printer/bypass-print') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', async () => {
                try {
                    const data = JSON.parse(body);
                    if (data.filePath && fs.existsSync(data.filePath)) {
                        await pdfToPrinter.print(data.filePath);
                        fs.unlinkSync(data.filePath);
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ success: true }));
                    } else {
                        throw new Error("File not found");
                    }
                } catch(e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
            });
        }
        // 4. Borrar el archivo residual de spool
        else if (parsedUrl.pathname === '/api/printer/delete-spool') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                try {
                    const data = JSON.parse(body);
                    if (data.filePath && fs.existsSync(data.filePath)) {
                        fs.unlinkSync(data.filePath);
                    }
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ success: true }));
                } catch(e) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
            });
        }
        // 5. Status
        else if (parsedUrl.pathname === '/api/printer/status') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, status: 'installed' }));
        }
        // 6. Nuevo Endpoint para Generar PDF internamente (Worker)
        else if (parsedUrl.pathname === '/api/printer/generate-pdf') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', async () => {
                try {
                    const data = body ? JSON.parse(body) : {};
                    const pdfBuffer = await generatePdfWithWorker(data);
                    
                    res.writeHead(200, {
                        'Content-Type': 'application/pdf',
                        'Content-Length': pdfBuffer.length,
                        'Access-Control-Expose-Headers': 'Content-Length'
                    });
                    res.end(pdfBuffer);
                } catch(e) {
                    console.error("Error generating PDF with worker:", e);
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ success: false, error: e.message }));
                }
            });
        }
        else {
            res.writeHead(404);
            res.end();
        }
    });

    server.on('error', (e) => {
        if (e.code === 'EADDRINUSE') {
            console.log("Puerto 3005 en uso. Ejecutando lógica de liberación de puerto segura...");
            const { exec } = require('child_process');
            exec('netstat -ano | findstr :3005', (err, stdout) => {
                let killed = false;
                if (!err && stdout) {
                    const lines = stdout.split('\n');
                    for (let line of lines) {
                        const parts = line.trim().split(/\s+/);
                        if (parts.length >= 5 && parts[1].includes(':3005') && parts[3] === 'LISTENING') {
                            const pid = parts[4];
                            if (pid && parseInt(pid) !== process.pid) {
                                console.log(`Matando instancia previa detectada en PID ${pid}...`);
                                exec(`taskkill /F /PID ${pid}`, () => {
                                    setTimeout(() => {
                                        server.close();
                                        server.listen(3005, 'localhost');
                                    }, 1000);
                                });
                                killed = true;
                                break;
                            }
                        }
                    }
                }
                if (!killed) {
                    // Si no se puede liberar o ya somos el proceso activo, salimos limpiamente
                    app.quit();
                }
            });
        } else {
            console.error("Error en servidor local:", e);
        }
    });

    server.listen(3005, 'localhost', () => {
        console.log("Micro-servidor local (Driver TickECO) escuchando en puerto 3005 sin interfaz gráfica.");
    });
}
