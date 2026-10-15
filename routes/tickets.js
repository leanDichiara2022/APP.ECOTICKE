const express = require("express");
const router = express.Router();
const Ticket = require("../models/Ticket");
const History = require("../models/history");
const path = require("path");
const fs = require("fs");
const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";

function getUserIdFromReq(req) {
  try {
    let token = req.cookies?.token || req.headers["authorization"];
    if (!token) {
      console.error("[getUserIdFromReq] Token no proporcionado.");
      return null;
    }
    if (token.startsWith("Bearer ")) {
      token = token.slice(7).trim();
    }
    if (!token || token === "null") {
      console.error("[getUserIdFromReq] Token inválido (vacío o null).");
      return null;
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.id;
  } catch (err) {
    console.error("[getUserIdFromReq] Error al decodificar token:", err.message);
    return null;
  }
}


// Crear ticket y generar PDF
router.post("/generar", async (req, res) => {
  try {
    const { cliente, detalles, total, plantilla } = req.body;

    if (!cliente || !detalles || !total) {
      return res.status(400).json({ error: "Faltan datos del ticket" });
    }

    const nuevo = new Ticket({
      cliente,
      detalles,
      total,
      plantilla,
      fecha: new Date(),
    });

    const guardado = await nuevo.save();

    return res.json({
      message: "Ticket generado con éxito",
      ticketId: guardado._id,
    });
  } catch (error) {
    console.error("Error generando ticket:", error);
    res.status(500).json({ error: "Error interno generando ticket" });
  }
});

// Listar historial
router.get("/historial", async (req, res) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) {
      console.error("[GET /historial] No se encontró userId. Devolviendo historial vacío.");
      return res.json([]);
    }
    
    const filter = { usuario: userId };
    const historial = await History.find(filter).sort({ fecha: -1 });
    res.json(historial || []);
  } catch (error) {
    console.error("[GET /historial] Error obteniendo historial:", error);
    res.status(500).json({ error: "Error obteniendo historial" });
  }
});

// Eliminar registro del historial
router.delete("/historial/:id", async (req, res) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) return res.status(401).json({ error: "No autorizado" });

    const history = await History.findOne({ _id: req.params.id, usuario: userId });
    if (!history) return res.status(404).json({ error: "Registro no encontrado o sin permisos" });

    await History.findByIdAndDelete(req.params.id);
    res.json({ message: "Registro eliminado" });
  } catch (error) {
    res.status(500).json({ error: "Error eliminando registro" });
  }
});

// Actualizar registro del historial (para agregar celular si no lo tenía)
router.put("/historial/:id", async (req, res) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) return res.status(401).json({ error: "No autorizado" });

    const { celular } = req.body;
    const history = await History.findOne({ _id: req.params.id, usuario: userId });
    if (!history) return res.status(404).json({ error: "Registro no encontrado o sin permisos" });
    
    if (celular) history.celular = celular;
    await history.save();
    
    res.json({ message: "Registro actualizado correctamente" });
  } catch (error) {
    res.status(500).json({ error: "Error actualizando registro" });
  }
});

module.exports = router;
