const express = require("express");
const enviarPDF = require("./enviarPDF");

const router = express.Router();

// Rutas viejas (/api/whatsapp y /api/correo) que usan algunos scripts antiguos.
// Ahora delegan en el envío REAL de routes/enviarPDF.js (antes /api/correo solo simulaba).
router.post("/whatsapp", (req, res, next) => {
  req.url = "/whatsapp";
  enviarPDF(req, res, next);
});

router.post("/correo", (req, res, next) => {
  req.url = "/email";
  enviarPDF(req, res, next);
});

module.exports = router;
