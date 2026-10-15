const express = require('express');
const router = express.Router();
const ConfiguracionFiscal = require('../models/ConfiguracionFiscal');
const { exec } = require('child_process');

const checkAuth = require('../middlewares/auth');

// Obtener la configuración del usuario actual
router.get('/', checkAuth, async (req, res) => {
  try {
    const config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    if (!config) {
      return res.json({ exists: false });
    }
    return res.json({ exists: true, data: config });
  } catch (error) {
    console.error("Error obteniendo config:", error);
    res.status(500).json({ error: "Error del servidor" });
  }
});

// Guardar o actualizar la configuración
router.post('/', checkAuth, async (req, res) => {
  try {
    const { 
      cuit, razonSocial, condicionIva, puntoVenta, logoUrl, limiteDispositivos,
      direccion, telefonoCelular, horariosAtencion 
    } = req.body;
    
    if (!cuit || cuit.length !== 11 || isNaN(cuit)) {
      return res.status(400).json({ error: "El CUIT debe tener 11 dígitos numéricos." });
    }

    let config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    
    if (config) {
      config.cuit = cuit;
      config.razonSocial = razonSocial;
      config.condicionIva = condicionIva;
      config.puntoVenta = puntoVenta;
      if (logoUrl !== undefined) config.logoUrl = logoUrl;
      if (limiteDispositivos) config.limiteDispositivos = limiteDispositivos;
      if (direccion !== undefined) config.direccion = direccion;
      if (telefonoCelular !== undefined) config.telefonoCelular = telefonoCelular;
      if (horariosAtencion !== undefined) config.horariosAtencion = horariosAtencion;
      await config.save();
    } else {
      config = new ConfiguracionFiscal({
        userId: req.userId,
        cuit,
        razonSocial,
        condicionIva,
        puntoVenta,
        logoUrl,
        limiteDispositivos: limiteDispositivos || 1,
        direccion: direccion || '',
        telefonoCelular: telefonoCelular || '',
        horariosAtencion: horariosAtencion || ''
      });
      await config.save();
    }

    res.json({ success: true, message: "Configuración guardada correctamente." });
  } catch (error) {
    console.error("Error guardando config:", error);
    res.status(500).json({ error: "Error del servidor: " + error.message });
  }
});

// Endpoint para subir logo
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const uploadDir = path.join(__dirname, "../public/uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    cb(null, "logo_" + req.userId + "_" + Date.now() + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

router.post("/upload-logo", checkAuth, upload.single("logo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No se subió imagen" });
    const logoUrl = "/uploads/" + req.file.filename;
    res.json({ success: true, logoUrl });
  } catch (error) {
    res.status(500).json({ error: "Error subiendo logo" });
  }
});

// Endpoint fallback para instalar impresora vía API
router.post('/instalar-impresora', checkAuth, (req, res) => {
  const os = require('os');
  if (os.platform() !== 'win32') {
    return res.status(400).json({ success: false, error: "La instalación de la impresora virtual solo está soportada en la aplicación de escritorio para Windows." });
  }

  const script = `
$portName = "C:\\TickECO\\spool\\ticket.pdf"
$printerName = "Impresora TickECO"
$driverName = "Microsoft Print to PDF"
if (!(Test-Path "C:\\TickECO\\spool")) { New-Item -ItemType Directory -Force -Path "C:\\TickECO\\spool" }
Add-PrinterPort -Name $portName -ErrorAction SilentlyContinue
Add-Printer -Name $printerName -PortName $portName -DriverName $driverName -ErrorAction SilentlyContinue
  `;
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  const elevateCmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell.exe -ArgumentList '-NoProfile -ExecutionPolicy Bypass -EncodedCommand ${b64}' -Verb RunAs -WindowStyle Hidden"`;
  
  exec(elevateCmd, (error) => {
    if (error) {
      return res.status(500).json({ success: false, error: error.message });
    }
    return res.json({ success: true });
  });
});

const pdfToPrinter = require("pdf-to-printer");

router.post('/imprimir-bypass', checkAuth, async (req, res) => {
  const os = require('os');
  if (os.platform() !== 'win32') {
    return res.status(400).json({ success: false, error: "La impresión directa en papel solo está soportada en la aplicación de escritorio para Windows." });
  }

  const { filePath } = req.body;
  if (!filePath) return res.status(400).json({ success: false, error: "No filePath provided" });
  
  try {
    await pdfToPrinter.print(filePath);
    if (fs.existsSync(filePath)) {
       fs.unlinkSync(filePath);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
