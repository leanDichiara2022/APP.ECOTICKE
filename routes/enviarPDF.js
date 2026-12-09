const express = require("express");
const multer = require("multer");
const jwt = require("jsonwebtoken");
const Contact = require("../models/contact");
const History = require("../models/history");
const ConfiguracionFiscal = require("../models/ConfiguracionFiscal");

const { sendEmail, emailStatus, comprobanteEmailHtml } = require("../utils/sendEmail");
const generarWhatsappLink = require("../utils/sendWhatsapp");
const { normalizarNumero } = require("../utils/sendWhatsapp");
const storage = require("../utils/storage");

const router = express.Router();
const upload = multer(); // acepta multipart/form-data sin archivos

// ======================================
// Normaliza nombres (filename / fileName / pdfName…)
// ======================================
function normalizeBody(body = {}) {
  let filename = body.filename || body.fileName || body.pdfName || body.name || null;
  // aceptar también una URL completa o relativa (/generated_pdfs/xxx.pdf)
  if (filename && /\/generated_pdfs\//.test(filename)) {
    filename = decodeURIComponent(filename.split("/generated_pdfs/").pop().split(/[?#]/)[0]);
  }
  return {
    email: String(body.email || body.correo || body.mail || "").trim() || null,
    phone: String(body.phone || body.phoneNumber || body.telefono || "").trim() || null,
    countryCode: body.countryCode || "+54",
    filename,
    fullName: String(body.fullName || body.nombre || body.clientName || "").trim(),
    extra: body.extra || body.details || body.mensaje || "",
    docNombre: body.docNombre || "comprobante",
    saveContact: body.saveContact === true || body.saveContact === "true",
  };
}

function getUserIdFromReq(req) {
  const token = req.cookies?.token || req.headers["authorization"]?.split(" ")[1];
  if (!token || token === "null") return null;
  try {
    const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";
    return jwt.verify(token, secret).id;
  } catch {
    return null;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function registrarHistorial({ relativeUrl, userId, cliente, fallbackCliente, estado, celular, metodo }) {
  try {
    const entry = await History.findOne({ fileUrl: relativeUrl });
    if (entry) {
      if (cliente && String(cliente).trim()) entry.cliente = String(cliente).trim();
      if (entry.estado && /^(Autorizado|Remito)/i.test(entry.estado) && !entry.estado.includes(estado)) {
        entry.estado = `${entry.estado} · ${estado}`;
      } else {
        entry.estado = estado;
      }
      if (celular) entry.celular = celular;
      if (metodo) entry.metodo = metodo;
      if (!entry.usuario && userId) entry.usuario = userId;
      await entry.save();
    } else {
      await new History({
        ticketId: Date.now().toString().slice(-6),
        cliente: (cliente && String(cliente).trim()) || fallbackCliente || "Cliente",
        estado,
        celular: celular || "",
        metodo,
        fecha: new Date(),
        fileUrl: relativeUrl,
        usuario: userId,
      }).save();
    }
  } catch (err) {
    console.error("Error guardando en historial:", err.message);
  }
}

async function guardarContacto({ userId, name, phone, email }) {
  if (!userId || (!phone && !email)) return;
  try {
    const or = [];
    if (phone) or.push({ phone });
    if (email) or.push({ email });
    const existing = await Contact.findOne({ usuario: userId, $or: or });
    if (!existing) {
      await new Contact({ name: name || "Cliente", email: email || "", phone: phone || "", usuario: userId }).save();
    } else {
      let changed = false;
      if (name && existing.name !== name) { existing.name = name; changed = true; }
      if (phone && !existing.phone) { existing.phone = phone; changed = true; }
      if (email && !existing.email) { existing.email = email; changed = true; }
      if (changed) await existing.save();
    }
  } catch (err) {
    console.error("Error guardando contacto:", err.message);
  }
}

/* -------------------------------------
    EMAIL
------------------------------------- */
router.post("/email", upload.none(), (req, res) => handleEmail(req, res));
router.post("/correo", upload.none(), (req, res) => handleEmail(req, res)); // compatibilidad

// Diagnóstico: qué proveedor de email está activo (no expone claves)
router.get("/email/estado", (req, res) => res.json({ ok: true, ...emailStatus() }));

async function handleEmail(req, res) {
  try {
    const data = normalizeBody(req.body);

    if (!data.email || !EMAIL_RE.test(data.email)) {
      return res.status(400).json({ success: false, error: "Ingresá un email válido (ej: cliente@correo.com)." });
    }
    if (!data.filename) {
      return res.status(400).json({ success: false, error: "No se encontró el comprobante a enviar." });
    }

    const fileName = storage.safeName(data.filename);
    const { relativeUrl, absoluteUrl } = storage.publicUrls("generated_pdfs", fileName, req);
    const userId = getUserIdFromReq(req);

    // Nombre del negocio para el asunto y el encabezado
    let negocio = "EcoTicke";
    if (userId) {
      try {
        const cfg = await ConfiguracionFiscal.findOne({ userId }).lean();
        if (cfg && cfg.razonSocial) negocio = cfg.razonSocial;
      } catch (_) {}
    }

    // Adjuntar el archivo (si está disponible y pesa menos de 8 MB)
    const attachments = [];
    try {
      const buffer = await storage.readFile("generated_pdfs", fileName);
      if (buffer && buffer.length < 8 * 1024 * 1024) {
        attachments.push({ filename: fileName, content: buffer, contentType: storage.guessMime(fileName) });
      }
    } catch (e) {
      console.warn("No se pudo adjuntar el archivo, se envía solo el link:", e.message);
    }

    const result = await sendEmail({
      to: data.email,
      subject: `Tu ${data.docNombre} de ${negocio}`,
      html: comprobanteEmailHtml({ negocio, nombreCliente: data.fullName, url: absoluteUrl, docNombre: data.docNombre, extra: data.extra }),
      text: `Hola${data.fullName ? " " + data.fullName : ""}. Te enviamos tu ${data.docNombre} de ${negocio}: ${absoluteUrl}`,
      attachments,
    });

    // Historial y contacto en paralelo (no demoran la respuesta más de lo necesario)
    await Promise.all([
      registrarHistorial({ relativeUrl, userId, cliente: data.fullName, fallbackCliente: data.email, estado: "Enviado por Email", metodo: "email" }),
      data.saveContact ? guardarContacto({ userId, name: data.fullName, email: data.email }) : null,
    ]);

    return res.json({ success: true, provider: result.provider, pdfUrl: relativeUrl, absoluteUrl, adjunto: attachments.length > 0 });
  } catch (e) {
    console.error("EMAIL ERROR", e);
    return res.status(502).json({
      success: false,
      error: "No se pudo enviar el email desde el servidor. Podés enviarlo con tu propio programa de correo.",
      detalle: e.message,
    });
  }
}

/* -------------------------------------
    WHATSAPP
------------------------------------- */
router.post("/whatsapp", upload.none(), (req, res) => handleWhatsapp(req, res));

async function handleWhatsapp(req, res) {
  try {
    const data = normalizeBody(req.body);

    if (!data.phone || !data.filename) {
      return res.status(400).json({ success: false, error: "Faltan datos para WhatsApp (celular o comprobante)." });
    }

    let numero;
    try {
      numero = normalizarNumero(data.phone, data.countryCode);
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message });
    }

    const fileName = storage.safeName(data.filename);
    const { relativeUrl, absoluteUrl } = storage.publicUrls("generated_pdfs", fileName, req);
    const text = `Hola${data.fullName ? " " + data.fullName : ""}, acá tenés tu ${data.docNombre}:\n\n${absoluteUrl}${data.extra ? "\n\n" + data.extra : ""}\n\nComprobante digital sin papel - EcoTicke`;
    const whatsappLink = generarWhatsappLink(numero, text, data.countryCode);
    const userId = getUserIdFromReq(req);

    await Promise.all([
      registrarHistorial({ relativeUrl, userId, cliente: data.fullName, fallbackCliente: "Cliente", estado: "Enviado a WhatsApp", celular: numero, metodo: "whatsapp" }),
      data.saveContact ? guardarContacto({ userId, name: data.fullName, phone: numero }) : null,
    ]);

    return res.json({ success: true, whatsappLink, pdfUrl: relativeUrl, absoluteUrl });
  } catch (e) {
    console.error("WHATSAPP ERROR", e);
    return res.status(500).json({ success: false, error: "Error generando el link de WhatsApp" });
  }
}

// Ruta para el formulario de soporte
router.post("/support", upload.none(), async (req, res) => {
  try {
    const { localidad = "", email = "", celular = "", problema = "" } = req.body || {};
    const texto = `Hola, necesito ayuda/soporte con EcoTicke.\n\nLocalidad: ${localidad}\nEmail: ${email}\nCelular: ${celular}\n\nConsulta: ${problema}`;
    const adminPhone = (process.env.SUPPORT_PHONE || "541178141796").replace(/\D/g, "");
    if (adminPhone) {
      return res.json({ success: true, whatsappLink: `https://wa.me/${adminPhone}?text=${encodeURIComponent(texto)}` });
    }
    // Sin SUPPORT_PHONE configurado: se abre el correo del desarrollador
    const soporteEmail = process.env.SUPPORT_EMAIL || "ldsoftware2026@gmail.com";
    return res.json({
      success: true,
      whatsappLink: `mailto:${soporteEmail}?subject=${encodeURIComponent("[EcoTicke Soporte] " + localidad)}&body=${encodeURIComponent(texto)}`,
    });
  } catch (e) {
    console.error("SUPPORT ERROR", e);
    return res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
