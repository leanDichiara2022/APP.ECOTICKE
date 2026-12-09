// utils/sendEmail.js
// Envío de emails con dos proveedores y respaldo automático:
//   1) Resend (API HTTP: rápido e ideal para Vercel/serverless)
//   2) SMTP con Nodemailer (por ejemplo envialosimple de DonWeb, Gmail, etc.)
//
// Variables:
//   RESEND_API_KEY, EMAIL_FROM (ej: "EcoTicke <tickets@ecoticke.com>", dominio verificado en Resend)
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
//   EMAIL_PROVIDER = "resend" | "smtp" (opcional, fuerza el proveedor principal)

const nodemailer = require("nodemailer");

let smtpTransporter = null; // se reutiliza entre envíos (más rápido)
let resendClient = null;

function hasResend() {
  return !!process.env.RESEND_API_KEY;
}
function hasSmtp() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}
function resendFrom() {
  return process.env.EMAIL_FROM || process.env.RESEND_FROM || "EcoTicke <onboarding@resend.dev>";
}
function smtpFrom() {
  return process.env.SMTP_FROM || process.env.EMAIL_FROM || `"EcoTicke" <${process.env.SMTP_USER}>`;
}

function providerOrder() {
  const forced = (process.env.EMAIL_PROVIDER || "").toLowerCase();
  const resendReady = hasResend() && (process.env.EMAIL_FROM || process.env.RESEND_FROM);
  let order;
  if (forced === "smtp") order = ["smtp", "resend"];
  else if (forced === "resend") order = ["resend", "smtp"];
  // Resend con dominio propio verificado es lo más rápido; si no, SMTP primero
  else if (resendReady) order = ["resend", "smtp"];
  else order = ["smtp", "resend"];
  return order.filter((p) => (p === "resend" ? hasResend() : hasSmtp()));
}

async function sendWithResend({ to, subject, html, text, attachments, replyTo }) {
  if (!resendClient) {
    const { Resend } = require("resend");
    resendClient = new Resend(process.env.RESEND_API_KEY);
  }
  const { data, error } = await resendClient.emails.send({
    from: resendFrom(),
    to: Array.isArray(to) ? to : [to],
    subject,
    html,
    text,
    reply_to: replyTo,
    attachments: (attachments || []).map((a) => ({ filename: a.filename, content: a.content })),
  });
  if (error) {
    const err = new Error(error.message || "Resend rechazó el envío");
    err.provider = "resend";
    throw err;
  }
  return { provider: "resend", id: data && data.id };
}

async function sendWithSmtp({ to, subject, html, text, attachments, replyTo }) {
  if (!smtpTransporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    smtpTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  const info = await smtpTransporter.sendMail({
    from: smtpFrom(),
    to,
    subject,
    html,
    text,
    replyTo,
    attachments: (attachments || []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
  });
  return { provider: "smtp", id: info.messageId };
}

/**
 * Envía un email. Prueba el proveedor principal y, si falla, el de respaldo.
 * @returns {Promise<{provider:string,id:string}>}
 */
async function sendEmail(opts) {
  const order = providerOrder();
  if (!order.length) {
    throw new Error("No hay proveedor de email configurado (falta RESEND_API_KEY o SMTP_HOST/SMTP_USER/SMTP_PASS).");
  }
  let lastError;
  for (const p of order) {
    try {
      const r = p === "resend" ? await sendWithResend(opts) : await sendWithSmtp(opts);
      console.log(`✅ Email enviado con ${r.provider}:`, r.id);
      return r;
    } catch (err) {
      lastError = err;
      console.error(`❌ Falló el envío con ${p}:`, err.message);
      if (p === "smtp") smtpTransporter = null; // forzar reconexión la próxima vez
    }
  }
  throw lastError;
}

/** Estado de configuración (sin exponer claves). */
function emailStatus() {
  return {
    providers: providerOrder(),
    resend: { configured: hasResend(), from: hasResend() ? resendFrom() : null, dominioPropio: !!(process.env.EMAIL_FROM || process.env.RESEND_FROM) },
    smtp: { configured: hasSmtp(), host: hasSmtp() ? process.env.SMTP_HOST : null },
  };
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Plantilla HTML del email del comprobante. */
function comprobanteEmailHtml({ negocio, nombreCliente, url, docNombre, extra }) {
  const titulo = docNombre || "comprobante";
  return `<!doctype html><html lang="es"><head><meta charset="UTF-8"></head><body style="margin:0;background:#f4f7f6;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7f6;padding:24px 0"><tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb">
      <tr><td style="background:#139b2d;color:#ffffff;padding:18px 24px;font-size:20px;font-weight:bold">${escapeHtml(negocio || "EcoTicke")}</td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 12px;font-size:16px">Hola${nombreCliente ? " " + escapeHtml(nombreCliente) : ""}</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.5">Te enviamos tu ${escapeHtml(titulo)} en formato digital. También lo encontrás adjunto en este correo.</p>
        <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(url)}" style="background:#139b2d;color:#ffffff;text-decoration:none;padding:12px 26px;border-radius:8px;font-weight:bold;display:inline-block">Ver comprobante</a></p>
        ${extra ? `<p style="margin:0 0 14px;font-size:14px;color:#374151;white-space:pre-line">${escapeHtml(extra)}</p>` : ""}
        <p style="margin:0;font-size:12px;color:#6b7280;word-break:break-all">Si el botón no abre, copiá este link: ${escapeHtml(url)}</p>
      </td></tr>
      <tr><td style="background:#f9fafb;padding:14px 24px;font-size:12px;color:#6b7280">Comprobante digital sin papel enviado con EcoTicke · ecoticke.com</td></tr>
    </table>
  </td></tr></table></body></html>`;
}

module.exports = sendEmail;
module.exports.sendEmail = sendEmail;
module.exports.emailStatus = emailStatus;
module.exports.comprobanteEmailHtml = comprobanteEmailHtml;
