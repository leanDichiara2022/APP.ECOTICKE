const express = require('express');
const router = express.Router();
const Video = require('../models/Video');
const Usuario = require('../models/usuarios');
const checkAuth = require('../middlewares/auth');

// Middleware para verificar que es javierprueba
const checkAdmin = async (req, res, next) => {
  try {
    const user = await Usuario.findById(req.userId);
    if (!user || user.email !== 'javierprueba@hotmail.com') {
      return res.status(403).json({ error: "Acceso denegado. Solo administrador." });
    }
    next();
  } catch (error) {
    res.status(500).json({ error: "Error del servidor" });
  }
};

// Obtener todos los videos (Público, pero requiere auth para acceder a la plataforma)
router.get('/', checkAuth, async (req, res) => {
  try {
    const videos = await Video.find().sort({ order: 1, createdAt: -1 });
    
    // Verificamos si el usuario actual es admin
    const user = await Usuario.findById(req.userId);
    const isAdmin = user && user.email === 'javierprueba@hotmail.com';
    
    res.json({ videos, isAdmin });
  } catch (error) {
    res.status(500).json({ error: "Error obteniendo videos." });
  }
});

// Crear nuevo video (Solo Admin)
router.post('/', checkAuth, checkAdmin, async (req, res) => {
  try {
    const { title, description, videoUrl, order } = req.body;
    const newVideo = new Video({ title, description, videoUrl, order: order || 0 });
    await newVideo.save();
    res.json({ success: true, video: newVideo });
  } catch (error) {
    res.status(500).json({ error: "Error guardando video." });
  }
});

// Editar video (Solo Admin)
router.put('/:id', checkAuth, checkAdmin, async (req, res) => {
  try {
    const { title, description, videoUrl, order } = req.body;
    const video = await Video.findByIdAndUpdate(req.params.id, { title, description, videoUrl, order }, { new: true });
    if (!video) return res.status(404).json({ error: "Video no encontrado." });
    res.json({ success: true, video });
  } catch (error) {
    res.status(500).json({ error: "Error actualizando video." });
  }
});

// Eliminar video (Solo Admin)
router.delete('/:id', checkAuth, checkAdmin, async (req, res) => {
  try {
    const video = await Video.findByIdAndDelete(req.params.id);
    if (!video) return res.status(404).json({ error: "Video no encontrado." });
    res.json({ success: true, message: "Video eliminado correctamente." });
  } catch (error) {
    res.status(500).json({ error: "Error eliminando video." });
  }
});

module.exports = router;
