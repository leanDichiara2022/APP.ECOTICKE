const express = require("express");
const multer = require("multer");
const jwt = require("jsonwebtoken");
const Contact = require("../models/contact");
const History = require("../models/history");

const sendEmail = require("../utils/sendEmail");
const generarWhatsappLink = require("../utils/sendWhatsapp");

const router = express.Router();

// aceptar multipart/form-data
const upload = multer();

function buildPublicUrl(req, fileName) {
  if (process.env.BASE_URL) {
    return `${process.env.BASE_URL}/generated_pdfs/${fileName}`;
  }
  return `${req.protocol}://${req.get("host")}/generated_pdfs/${fileName}`;
}

// ======================================
// Normaliza nombres (filename / fileName / pdfName…)
// ======================================
function normalizeBody(body) {
  return {
    email:
      body.email ||
      body.correo ||
      body.mail ||
      null,

    phone:
      body.phone ||
      body.phoneNumber ||
      body.telefono ||
      null,

    countryCode: body.countryCode || "+54",

    filename:
      body.filename ||
      body.fileName ||
      body.pdfName ||
      body.name ||
      null,

    fullName:
      body.fullName ||
      body.nombre ||
      body.clientName ||
      "Cliente Generado",

    extra:
      body.extra ||
      body.details ||
      body.mensaje ||
      "",
    
    saveContact: body.saveContact === true || body.saveContact === "true"
  };
}

// Helper opcional para extraer user ID del token
function getUserIdFromReq(req) {
  let token = req.cookies?.token || req.headers["authorization"]?.split(" ")[1];
  if (!token) return null;
  try {
    const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";
    const decoded = jwt.verify(token, secret);
    return decoded.id;
  } catch (err) {
    return null;
  }
}

/* -------------------------------------
    EMAIL – RUTA NUEVA y VIEJA
------------------------------------- */

// nueva
router.post("/email", upload.none(), async (req, res) => {
  return handleEmail(req, res);
});

// compatibilidad con frontend viejo
router.post("/correo", upload.none(), async (req, res) => {
  return handleEmail(req, res);
});

/* -------------------------------------
    WHATSAPP – RUTA NUEVA y VIEJA
------------------------------------- */

// nueva
router.post("/whatsapp", upload.none(), async (req, res) => {
  return handleWhatsapp(req, res);
});

// compatibilidad con frontend viejo
router.post("/whatsapp", upload.none(), async (req, res) => {
  return handleWhatsapp(req, res);
});

/* -------------------------------------
    IMPLEMENTACIÓN REAL
------------------------------------- */

async function handleEmail(req, res) {
  try {
    const data = normalizeBody(req.body);

    if (!data.email || !data.filename) {
      return res.status(400).json({
        success: false,
        error: "Faltan datos para enviar email",
      });
    }

    let finalFileName = data.filename;
    let absoluteUrl = buildPublicUrl(req, finalFileName);
    
    const host = req.get("host") || "";
    if (host.includes("localhost") || host.includes("127.0.0.1")) {
      try {
        const FormData = require("form-data");
        const axios = require("axios");
        const fs = require("fs");
        const path = require("path");
        
        const filePath = path.join(__dirname, "../public/generated_pdfs", finalFileName);
        if (fs.existsSync(filePath)) {
          const form = new FormData();
          form.append("archivo", fs.createReadStream(filePath));
          
          const response = await axios.post("https://ecoticke.com/api/pdf/upload", form, {
            headers: form.getHeaders()
          });
          
          if (response.data && response.data.fileName) {
            finalFileName = response.data.fileName;
            absoluteUrl = `https://ecoticke.com/generated_pdfs/${finalFileName}`;
          }
        }
      } catch (uploadErr) {
        console.error("Error subiendo a produccion desde localhost:", uploadErr.message);
      }
    }

    const relativeUrl = `/generated_pdfs/${finalFileName}`;

    const userId = getUserIdFromReq(req);
    if (data.saveContact && data.email && userId) {
      try {
        const existing = await Contact.findOne({ usuario: userId, email: data.email });
        if (!existing) {
          const newContact = new Contact({
            name: "Cliente Generado",
            email: data.email,
            phone: "",
            usuario: userId
          });
          await newContact.save();
        }
      } catch (err) {
        console.error("Error guardando contacto email:", err);
      }
    }

    await sendEmail({
      to: data.email,
      subject: "Tu archivo",
      html: `
        <p>Hola 👋</p>
        <p>Podés ver tu archivo acá:</p>
        <p><a href="${absoluteUrl}">${absoluteUrl}</a></p>
      `,
    });

    return res.json({
      success: true,
      pdfUrl: relativeUrl,
      absoluteUrl
    });
  } catch (e) {
    console.error("EMAIL ERROR", e);
    return res.status(500).json({ success: false });
  }
}

async function handleWhatsapp(req, res) {
  try {
    const data = normalizeBody(req.body);

    if (!data.phone || !data.filename) {
      return res.status(400).json({
        success: false,
        error: "Faltan datos para WhatsApp",
      });
    }

    const cleanPhone = data.phone.replace(/\D/g, "");

    let finalFileName = data.filename;
    let absoluteUrl = buildPublicUrl(req, finalFileName);
    
    const host = req.get("host") || "";
    if (host.includes("localhost") || host.includes("127.0.0.1")) {
      try {
        const FormData = require("form-data");
        const axios = require("axios");
        const fs = require("fs");
        const path = require("path");
        
        const filePath = path.join(__dirname, "../public/generated_pdfs", finalFileName);
        if (fs.existsSync(filePath)) {
          const form = new FormData();
          form.append("archivo", fs.createReadStream(filePath));
          
          const response = await axios.post("https://ecoticke.com/api/pdf/upload", form, {
            headers: form.getHeaders()
          });
          
          if (response.data && response.data.fileName) {
            finalFileName = response.data.fileName;
            absoluteUrl = `https://ecoticke.com/generated_pdfs/${finalFileName}`;
          }
        }
      } catch (uploadErr) {
        console.error("Error subiendo a produccion desde localhost:", uploadErr.message);
      }
    }

    const relativeUrl = `/generated_pdfs/${finalFileName}`;

    const text = `${absoluteUrl}\n\n${data.extra || ""}`;

    const userId = getUserIdFromReq(req);
    if (data.saveContact && cleanPhone && userId) {
      try {
        let existing = await Contact.findOne({ usuario: userId, phone: cleanPhone });
        if (!existing) {
          const newContact = new Contact({
            name: data.fullName,
            email: "",
            phone: cleanPhone,
            usuario: userId
          });
          await newContact.save();
        } else if (data.fullName && data.fullName !== "Cliente Generado" && existing.name !== data.fullName) {
          existing.name = data.fullName;
          await existing.save();
        }
      } catch (err) {
        console.error("Error guardando contacto WA:", err);
      }
    }

    const whatsappLink = generarWhatsappLink(cleanPhone, text);

    try {
      const historyEntry = await History.findOne({ fileUrl: relativeUrl });
      if (historyEntry) {
         historyEntry.cliente = data.fullName || "Cliente Generado";
         historyEntry.estado = "Enviado a WhatsApp";
         if (cleanPhone) historyEntry.celular = cleanPhone;
         await historyEntry.save();
      } else {
         const newHistory = new History({
            ticketId: Date.now().toString().slice(-6),
            cliente: data.fullName || "Cliente Generado",
            estado: "Enviado a WhatsApp",
            celular: cleanPhone,
            fecha: new Date(),
            fileUrl: relativeUrl,
            usuario: userId
         });
         await newHistory.save();
      }
    } catch(err) {
       console.error("Error guardando en historial WA:", err);
    }

    return res.json({
      success: true,
      whatsappLink,
      pdfUrl: relativeUrl,
      absoluteUrl
    });
  } catch (e) {
    console.error("WHATSAPP ERROR", e);
    return res.status(500).json({ success: false });
  }
}

// Ruta para el formulario de soporte
router.post("/support", upload.none(), async (req, res) => {
  try {
    const { localidad, email, celular, problema } = req.body;
    
    // Número del desarrollador (o el configurado en .env)
    const adminPhone = process.env.SUPPORT_PHONE || "5491100000000";
    
    const texto = `Hola, necesito ayuda/soporte.\n\nLocalidad: ${localidad}\nEmail: ${email}\nCelular: ${celular}\n\nProblema: ${problema}`;
    
    const whatsappLink = `https://wa.me/${adminPhone}?text=${encodeURIComponent(texto)}`;

    return res.json({ success: true, whatsappLink });
  } catch (e) {
    console.error("SUPPORT ERROR", e);
    return res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
