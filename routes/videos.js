const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const Video = require('../models/Video');
const Usuario = require('../models/usuarios');
const checkAuth = require('../middlewares/auth');

const ADMIN_EMAIL = 'javierprueba@hotmail.com';
const JWT_SECRET = process.env.SESSION_SECRET || process.env.JWT_SECRET || 'clave_super_segura';
const MAX_HOME_VIDEOS = 5;

function isAdminUser(user) {
  return !!(user && String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL);
}

async function getOptionalUser(req) {
  try {
    let token =
      (req.cookies && req.cookies.token) ||
      req.header('x-auth-token') ||
      req.header('authorization') ||
      null;
    if (!token || token === 'null') return null;
    if (typeof token === 'string' && token.startsWith('Bearer ')) {
      token = token.slice(7).trim();
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    return await Usuario.findById(decoded.id);
  } catch {
    return null;
  }
}

// Middleware para verificar que es la cuenta programador única
const checkAdmin = async (req, res, next) => {
  try {
    const user = await Usuario.findById(req.userId);
    if (!isAdminUser(user)) {
      return res.status(403).json({ error: "Acceso denegado. Solo cuenta programador." });
    }
    next();
  } catch (error) {
    res.status(500).json({ error: "Error del servidor" });
  }
};

// Obtener los videos marcados para la Home pública (1 a 5 máximo)
router.get('/home', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const videos = await Video.find({ showOnHome: true }).sort({ order: 1, createdAt: 1 }).limit(MAX_HOME_VIDEOS).lean();
    const user = await getOptionalUser(req);
    res.json({ videos, isAdmin: isAdminUser(user), maxHomeVideos: MAX_HOME_VIDEOS });
  } catch (error) {
    res.status(500).json({ error: "Error obteniendo videos para la Home." });
  }
});

// Obtener todos los videos (requiere sesión iniciada)
router.get('/', checkAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const videos = await Video.find().sort({ order: 1, createdAt: -1 }).lean();
    const user = await Usuario.findById(req.userId);
    const isAdmin = isAdminUser(user);
    const homeCount = videos.filter((v) => v.showOnHome).length;
    res.json({ videos, isAdmin, homeCount, maxHomeVideos: MAX_HOME_VIDEOS });
  } catch (error) {
    res.status(500).json({ error: "Error obteniendo videos." });
  }
});

// Crear nuevo video (Solo cuenta programador)
router.post('/', checkAuth, checkAdmin, async (req, res) => {
  try {
    const { title, description, videoUrl, order, showOnHome } = req.body;
    const forHome = !!showOnHome;
    if (forHome) {
      const currentHome = await Video.countDocuments({ showOnHome: true });
      if (currentHome >= MAX_HOME_VIDEOS) {
        return res.status(400).json({
          error: `Ya hay ${MAX_HOME_VIDEOS} videos activos para la Home. Desmarcá o eliminá uno antes de agregar otro.`
        });
      }
    }
    const newVideo = new Video({
      title,
      description,
      videoUrl,
      order: Number(order) || 0,
      showOnHome: forHome
    });
    await newVideo.save();
    res.json({ success: true, video: newVideo });
  } catch (error) {
    res.status(500).json({ error: "Error guardando video." });
  }
});

// Editar video (Solo cuenta programador)
router.put('/:id', checkAuth, checkAdmin, async (req, res) => {
  try {
    const { title, description, videoUrl, order, showOnHome } = req.body;
    const forHome = !!showOnHome;
    if (forHome) {
      const otherHome = await Video.countDocuments({ showOnHome: true, _id: { $ne: req.params.id } });
      if (otherHome >= MAX_HOME_VIDEOS) {
        return res.status(400).json({
          error: `Ya hay ${MAX_HOME_VIDEOS} videos activos para la Home. Desmarcá o eliminá uno antes de editar este.`
        });
      }
    }
    const video = await Video.findByIdAndUpdate(
      req.params.id,
      { title, description, videoUrl, order: Number(order) || 0, showOnHome: forHome },
      { new: true }
    );
    if (!video) return res.status(404).json({ error: "Video no encontrado." });
    res.json({ success: true, video });
  } catch (error) {
    res.status(500).json({ error: "Error actualizando video." });
  }
});

// Eliminar video (Solo cuenta programador)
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
