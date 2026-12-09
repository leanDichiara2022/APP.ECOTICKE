const express = require("express");
const router = express.Router();
const multer = require("multer");
const PDFHistory = require("../models/pdfHistory");
const { sendEmail } = require("../utils/sendEmail");

// En memoria (compatible con Vercel). Máx. 4 MB.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

// Sube un archivo y lo manda adjunto por email en un solo paso.
router.post("/subir-y-enviar", upload.single("archivo"), async (req, res) => {
  try {
    const file = req.file;
    const { emailDestino } = req.body || {};

    if (!file || !emailDestino) {
      return res.status(400).json({ error: "Archivo y correo requeridos" });
    }

    await sendEmail({
      to: emailDestino,
      subject: "Tu comprobante",
      text: "Te adjuntamos el comprobante solicitado. Enviado sin papel con EcoTicke.",
      html: "<p>Te adjuntamos el comprobante solicitado.</p><p style='color:#6b7280;font-size:12px'>🌱 Enviado sin papel con EcoTicke · ecoticke.com</p>",
      attachments: [{ filename: file.originalname, content: file.buffer, contentType: file.mimetype }],
    });

    try {
      await PDFHistory.create({ filename: file.originalname, status: "enviado" });
    } catch (_) {}

    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Error al enviar" });
  }
});

module.exports = router;
