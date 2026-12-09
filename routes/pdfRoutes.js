const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const jwt = require("jsonwebtoken");
const storage = require("../utils/storage");
const router = express.Router();

// Archivos en memoria (sin escribir en disco: compatible con Vercel). Máx. 4 MB.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

function getUserId(req) {
  const token = req.cookies?.token || req.headers["authorization"]?.split(" ")[1];
  if (!token || token === "null") return null;
  try {
    const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";
    return jwt.verify(token, secret).id;
  } catch {
    return null;
  }
}

// ✅ Endpoint principal: /api/pdf/upload
router.post("/upload", upload.single("archivo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No se subió ningún archivo." });

    let extension = path.extname(req.file.originalname || "").toLowerCase();
    if (!extension) {
      const mimeToExt = {
        "application/pdf": ".pdf",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "image/bmp": ".bmp",
        "image/avif": ".avif",
        "image/svg+xml": ".svg",
        "image/heic": ".heic",
        "image/heif": ".heif",
      };
      extension = mimeToExt[req.file.mimetype] || "";
    }
    // nombre único y corto (evita colisiones entre cajas que suben al mismo tiempo)
    const fileName = `${Date.now()}${Math.floor(Math.random() * 1000)}${extension}`;

    const saved = await storage.saveFile({
      folder: "generated_pdfs",
      name: fileName,
      buffer: req.file.buffer,
      contentType: req.file.mimetype,
      req,
    });

    // Guardar en Historial (aislado por usuario)
    const userId = getUserId(req);
    try {
      const History = require("../models/history");
      await new History({
        ticketId: Date.now().toString().slice(-6),
        cliente: req.body?.origen === "conector" ? "Impresión capturada" : "Archivo Manual",
        estado: "Generado",
        fecha: new Date(),
        fileUrl: saved.relativeUrl,
        usuario: userId,
      }).save();
    } catch (e) {
      console.error("Historial (upload) no guardado:", e.message);
    }

    res.status(200).json({
      message: "✅ Archivo procesado correctamente.",
      fileName: saved.name,
      pdfUrl: saved.relativeUrl,
      absoluteUrl: saved.absoluteUrl,
    });
  } catch (err) {
    console.error("❌ Error al procesar el archivo:", err);
    res.status(500).json({ error: "Error al procesar el archivo." });
  }
});

// 🧾 Comprobante de ejemplo para "Probar sin impresora".
// Se genera en memoria y NO se guarda en la base de datos.
router.get("/demo", async (req, res) => {
  try {
    const PDFDocument = require("pdfkit");
    let negocio = "Tu Comercio";
    const userId = getUserId(req);
    if (userId) {
      try {
        const ConfiguracionFiscal = require("../models/ConfiguracionFiscal");
        const cfg = await ConfiguracionFiscal.findOne({ userId }).lean();
        if (cfg && cfg.razonSocial) negocio = cfg.razonSocial;
      } catch (_) {}
    }

    const doc = new PDFDocument({ size: [226, 420], margin: 14 }); // 80 mm de ancho
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => {
      const pdf = Buffer.concat(chunks);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="ticket-de-prueba.pdf"');
      res.setHeader("Cache-Control", "no-store");
      res.send(pdf);
    });

    const ahora = new Date().toLocaleString("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires", hour12: false,
      day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
    doc.fontSize(13).fillColor("#139b2d").text(negocio, { align: "center" });
    doc.moveDown(0.2).fontSize(8).fillColor("#555").text("TICKET DE PRUEBA - SIN PAPEL", { align: "center" });
    doc.text(ahora, { align: "center" });
    doc.moveDown(0.6).fillColor("#000").fontSize(9);
    const items = [["Café con leche", 2500], ["Medialunas x3", 1800], ["Agua mineral", 1200]];
    let total = 0;
    items.forEach(([d, p]) => {
      total += p;
      const y = doc.y;
      doc.text(d, 14, y, { width: 130 });
      doc.text(`$ ${p.toLocaleString("es-AR")}`, 140, y, { width: 72, align: "right" });
    });
    doc.moveDown(0.5).moveTo(14, doc.y).lineTo(212, doc.y).stroke("#999");
    doc.moveDown(0.4).fontSize(12).fillColor("#139b2d").text(`TOTAL  $ ${total.toLocaleString("es-AR")}`, 14, doc.y, { width: 198, align: "right" });
    doc.moveDown(1).fontSize(8).fillColor("#555").text(
      "Este comprobante se generó sin impresora. Así se ve lo que tu cliente recibe por WhatsApp o Email. ¡Cero papel!",
      14, doc.y, { width: 198, align: "center" }
    );
    doc.moveDown(0.6).text("ecoticke.com", { align: "center" });
    doc.end();
  } catch (e) {
    console.error("Demo PDF error:", e);
    res.status(500).json({ error: "No se pudo generar el comprobante de prueba" });
  }
});

// 👁️ Endpoint para vista previa de plantillas EJS
const ejs = require("ejs");
router.get("/preview/:template", async (req, res) => {
  try {
    const templateName = path.basename(req.params.template);
    const templatePath = path.join(__dirname, "../templates", templateName + ".ejs");

    if (!fs.existsSync(templatePath)) {
      return res.status(404).send("<h2 style='font-family:sans-serif; text-align:center; padding:20px;'>Plantilla no encontrada</h2>");
    }

    const dummyData = {
      cliente: "Cliente de Prueba S.A.",
      fecha: new Date().toLocaleString(),
      detalles: "Producto o Servicio de prueba (1) - $15000",
      total: 15000,
      empresa: "Tu Empresa",
      cuit: "20123456789",
    };

    ejs.renderFile(templatePath, dummyData, (err, html) => {
      if (err) return res.status(500).send("Error renderizando plantilla");
      res.send(html);
    });
  } catch (e) {
    res.status(500).send("Error del servidor");
  }
});

module.exports = router;
