const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const router = express.Router();

// 📂 Carpeta donde se guardan los PDFs generados
const generatedDir = path.join(__dirname, "../public/generated_pdfs");
if (!fs.existsSync(generatedDir)) fs.mkdirSync(generatedDir, { recursive: true });

// 🧩 Configuración de Multer
const storage = multer.diskStorage({
  destination: path.join(__dirname, "../uploads"),
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  },
});
const upload = multer({ storage });

// ✅ Endpoint principal: /api/pdf/upload
router.post("/upload", upload.single("archivo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No se subió ningún archivo." });

    const originalPath = req.file.path;
    const extension = path.extname(req.file.originalname).toLowerCase();
    const fileName = Date.now() + extension;
    const finalPath = path.join(generatedDir, fileName);

    // Mover el archivo subido a la carpeta final conservando su extensión original
    fs.renameSync(originalPath, finalPath);

    const pdfUrl = `/generated_pdfs/${fileName}`;
    
    // Obtener usuario del token para aislar el historial
    const jwt = require("jsonwebtoken");
    let userId = null;
    const token = req.cookies?.token || req.headers["authorization"]?.split(" ")[1];
    if (token) {
      try {
        const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";
        const decoded = jwt.verify(token, secret);
        userId = decoded.id;
      } catch (err) {}
    }

    // Guardar en Historial
    const History = require("../models/history");
    const historyEntry = new History({
      ticketId: Date.now().toString().slice(-6),
      cliente: "Archivo Manual",
      estado: "Generado",
      fecha: new Date(),
      fileUrl: pdfUrl,
      usuario: userId
    });
    await historyEntry.save();

    res.status(200).json({
      message: "✅ Archivo procesado correctamente.",
      fileName,
      pdfUrl,
    });
  } catch (err) {
    console.error("❌ Error al procesar el archivo:", err);
    res.status(500).json({ error: "Error al procesar el archivo." });
  }
});

// 👁️ Endpoint para vista previa de plantillas EJS
const ejs = require('ejs');
router.get("/preview/:template", async (req, res) => {
  try {
    const templateName = req.params.template;
    const templatePath = path.join(__dirname, "../templates", templateName + ".ejs");
    
    if (!fs.existsSync(templatePath)) {
      return res.status(404).send("<h2 style='font-family:sans-serif; text-align:center; padding:20px;'>Plantilla no encontrada</h2>");
    }

    // Datos simulados para la vista previa
    const dummyData = {
      cliente: "Cliente de Prueba S.A.",
      fecha: new Date().toLocaleString(),
      detalles: "Producto o Servicio de prueba (1) - $15000",
      total: 15000,
      empresa: "Tu Empresa",
      cuit: "20123456789"
    };

    ejs.renderFile(templatePath, dummyData, (err, html) => {
      if (err) return res.status(500).send("Error renderizando plantilla");
      res.send(html);
    });
  } catch(e) {
    res.status(500).send("Error del servidor");
  }
});

module.exports = router;
