// routes/send.js
const express = require("express");
const path = require("path");
const fs = require("fs");
const sendEmail = require("../utils/sendEmail");
const generarWhatsappLink = require("../utils/sendWhatsapp");

const router = express.Router();

// ===============================
// 📧 Enviar por Email (LINK)
// ===============================
router.post("/correo", async (req, res) => {
  try {
    const { email, fileName } = req.body;

    if (!email || !fileName) {
      return res.status(400).json({ ok: false, error: "Faltan datos" });
    }

    const baseUrl = process.env.BASE_URL || "https://ecoticke.com";
    const fileUrl = `${baseUrl}/tickets/${fileName}`;


    await sendEmail({
      to: email,
      subject: "Tu ticket digital",
      html: `
        <p>Hola 👋</p>
        <p>Podés ver o descargar tu ticket desde el siguiente enlace:</p>
        <p><a href="${fileUrl}" target="_blank">${fileUrl}</a></p>
        <p>Gracias por usar EcoTicke 🌱</p>
      `,
    });

    res.json({
      ok: true,
      message: "Correo enviado correctamente",
      url: fileUrl,
    });
  } catch (error) {
    console.error("❌ Error enviando email:", error);
    res.status(500).json({ ok: false, error: "Error enviando correo" });
  }
});

// ===============================
// 📱 Enviar por WhatsApp (LINK)
// ===============================
router.post("/whatsapp", async (req, res) => {
  try {
    const { phoneNumber, fileName, details } = req.body;

    if (!phoneNumber || !fileName) {
      return res.status(400).json({ ok: false, error: "Faltan datos" });
    }

    const baseUrl = process.env.BASE_URL || "https://ecoticke.com";
    const fileUrl = `${baseUrl}/generated_pdfs/${fileName}`;

    const whatsappLink = generarWhatsappLink(
      phoneNumber,
      fileUrl,
      details || ""
    );

    res.json({
      ok: true,
      whatsappLink,
      url: fileUrl,
    });
  } catch (error) {
    console.error("❌ Error WhatsApp:", error);
    res.status(500).json({ ok: false, error: "Error generando WhatsApp" });
  }
});

// ===============================
// 🛠️ Soporte (Videos App)
// ===============================
router.post("/support", async (req, res) => {
  try {
    const { localidad, email, celular, problema } = req.body;
    if (!localidad || !email || !celular || !problema) {
      return res.status(400).json({ ok: false, error: "Faltan completar campos." });
    }

    // 1. Enviar Email al desarrollador
    await sendEmail({
      to: process.env.SUPPORT_EMAIL || "ldsoftware2026@gmail.com",
      subject: "NUEVA CONSULTA DE SOPORTE - ECOTICKE",
      html: `
        <h2>Nueva Consulta de Usuario</h2>
        <p><strong>Email del Cliente:</strong> ${email}</p>
        <p><strong>Celular:</strong> ${celular}</p>
        <p><strong>Localidad:</strong> ${localidad}</p>
        <br/>
        <h3>Mensaje/Consulta:</h3>
        <p>${problema.replace(/\n/g, '<br/>')}</p>
      `
    });

    // Nota: El usuario pidió que también se envíe un WhatsApp "silencioso", 
    // pero como el backend no puede disparar mensajes de WA sin la API oficial paga 
    // y sin interacción del usuario (y solo pidió "mensaje de éxito para el usuario final"), 
    // el envío de email cumple con la notificación. 
    // La respuesta JSON manejará el éxito visual silencioso.
    
    res.json({
      ok: true,
      message: "Consulta enviada con éxito."
    });

  } catch (error) {
    console.error("❌ Error Soporte:", error);
    res.status(500).json({ ok: false, error: "Error enviando correo de soporte" });
  }
});

module.exports = router;
