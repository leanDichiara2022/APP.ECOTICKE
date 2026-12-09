const express = require('express');
const router = express.Router();
const ConfiguracionFiscal = require('../models/ConfiguracionFiscal');

const checkAuth = require('../middlewares/auth');

// Obtener la configuración del usuario actual
router.get('/', checkAuth, async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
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

// Endpoint para subir logo (en memoria + almacenamiento en la nube / disco)
const multer = require("multer");
const path = require("path");
const storage = require("../utils/storage");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)),
});

router.post("/upload-logo", checkAuth, upload.single("logo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Subí una imagen PNG, JPG o WEBP (máx. 3 MB)." });
    const ext = path.extname(req.file.originalname || "").toLowerCase() || ".png";
    const saved = await storage.saveFile({
      folder: "uploads",
      name: `logo_${req.userId}_${Date.now()}${ext}`,
      buffer: req.file.buffer,
      contentType: req.file.mimetype,
      req,
    });
    res.json({ success: true, logoUrl: saved.relativeUrl });
  } catch (error) {
    console.error("Error subiendo logo:", error);
    res.status(500).json({ error: "Error subiendo logo" });
  }
});

// La instalación de la impresora virtual y la impresión en papel las hace
// el Conector de Windows en la PC del comercio (http://localhost:3005),
// nunca el servidor web. Estos endpoints quedan solo por compatibilidad.
router.post("/instalar-impresora", checkAuth, (req, res) => {
  res.status(410).json({
    success: false,
    error: "La impresora virtual la instala el Conector EcoTicke para Windows. Descargalo desde /downloads/EcoTicke-Setup.exe",
  });
});

router.post("/imprimir-bypass", checkAuth, (req, res) => {
  res.status(410).json({
    success: false,
    error: "La impresión en papel la hace el Conector EcoTicke en tu PC. No hace falta impresora: podés enviar por WhatsApp o Email.",
  });
});

module.exports = router;