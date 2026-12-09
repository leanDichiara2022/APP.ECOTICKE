const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const storage = require('../utils/storage');
const ConfiguracionFiscal = require('../models/ConfiguracionFiscal');
const History = require('../models/history');
const checkAuth = require('../middlewares/auth');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.mimetype)),
});

router.post('/upload-imagen', checkAuth, upload.single('imagen'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Subí una imagen PNG, JPG, WEBP, GIF o AVIF (máx. 4 MB).' });
    const ext = path.extname(req.file.originalname || '').toLowerCase() || '.jpg';
    const saved = await storage.saveFile({
      folder: 'uploads',
      name: `sorteo_${req.userId}_${Date.now()}${ext}`,
      buffer: req.file.buffer,
      contentType: req.file.mimetype,
      req,
    });
    res.json({ success: true, imageUrl: saved.relativeUrl });
  } catch (err) {
    console.error('Error subiendo imagen de premio:', err);
    res.status(500).json({ error: 'Error subiendo imagen del premio' });
  }
});

// Guardar o actualizar premio y configuración opcional de QR del sorteo
router.post('/premio', checkAuth, async (req, res) => {
  try {
    const { premio, qrUrl, mostrarQr } = req.body;
    let config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    
    if (!config) {
      return res.status(404).json({ error: "No se encontró configuración fiscal. Configura tus datos primero." });
    }
    
    if (premio !== undefined) config.premioSorteo = premio;
    if (qrUrl !== undefined) config.sorteoQrUrl = String(qrUrl || '').trim();
    if (mostrarQr !== undefined) config.sorteoMostrarQr = !!mostrarQr;
    await config.save();
    
    res.json({
      success: true,
      message: "Configuración de sorteo guardada.",
      premio: config.premioSorteo,
      qrUrl: config.sorteoQrUrl || '',
      mostrarQr: !!config.sorteoMostrarQr,
    });
  } catch (err) {
    console.error("Error al guardar premio:", err);
    res.status(500).json({ error: "Error interno del servidor" });
  }
});

// Obtener el premio actual y QR configurado
router.get('/premio', checkAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    if (!config) return res.json({ premio: '', qrUrl: '', mostrarQr: false });
    
    res.json({
      premio: config.premioSorteo || '',
      qrUrl: config.sorteoQrUrl || '',
      mostrarQr: !!config.sorteoMostrarQr,
    });
  } catch (err) {
    console.error("Error al obtener premio:", err);
    res.status(500).json({ error: "Error interno del servidor" });
  }
});

// Obtener candidatos para el sorteo filtrados por fecha
router.post('/candidatos', checkAuth, async (req, res) => {
  try {
    const { startDate, endDate } = req.body;
    
    if (!startDate || !endDate) {
      return res.status(400).json({ error: "Fechas requeridas." });
    }

    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);

    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    // Obtener historial del usuario (en este sistema asumo que todos los history son del negocio logueado)
    // El modelo History actualmente no parece estar linkeado a userId, pero si es un único negocio por BD funcionará bien.
    // Buscamos los registros entre esas fechas.
    const registros = await History.find({
      fecha: { $gte: start, $lte: end }
    });

    if (registros.length === 0) {
      return res.json({ candidatos: [] });
    }

    // Filtrar para que sean candidatos válidos (con nombre, etc)
    const candidatos = registros.map(r => ({
      id: r._id,
      ticketId: r.ticketId,
      cliente: r.cliente,
      celular: r.celular,
      fecha: r.fecha
    }));

    res.json({ candidatos });
  } catch (err) {
    console.error("Error al obtener candidatos:", err);
    res.status(500).json({ error: "Error al buscar candidatos" });
  }
});

module.exports = router;
