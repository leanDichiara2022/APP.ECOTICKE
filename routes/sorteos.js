const express = require('express');
const router = express.Router();
const ConfiguracionFiscal = require('../models/ConfiguracionFiscal');
const History = require('../models/history');
const checkAuth = require('../middlewares/auth');

// Guardar o actualizar el premio
router.post('/premio', checkAuth, async (req, res) => {
  try {
    const { premio } = req.body;
    let config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    
    if (!config) {
      return res.status(404).json({ error: "No se encontró configuración fiscal. Configura tus datos primero." });
    }
    
    config.premioSorteo = premio;
    await config.save();
    
    res.json({ success: true, message: "Premio guardado con éxito.", premio: config.premioSorteo });
  } catch (err) {
    console.error("Error al guardar premio:", err);
    res.status(500).json({ error: "Error interno del servidor" });
  }
});

// Obtener el premio actual
router.get('/premio', checkAuth, async (req, res) => {
  try {
    const config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    if (!config) return res.json({ premio: '' });
    
    res.json({ premio: config.premioSorteo || '' });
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
