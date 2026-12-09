// app.js
// Aplicación Express de EcoTicke SIN app.listen() y SIN tareas de disco al arrancar.
// - En Vercel la usa api/index.js (función serverless).
// - En la PC o en un hosting Node clásico la usa server.js (npm start).
// La vigilancia de la carpeta de impresión (C:\TickECO\spool) vive SOLO en el
// conector de Windows (carpeta electron/), nunca en el servidor web.

require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const { connectMongo } = require("./utils/mongo");
const storage = require("./utils/storage");

const app = express();

/* ===============================
   BASE URL GLOBAL
=============================== */
global.BASE_URL = (process.env.BASE_URL || process.env.APP_URL || "https://ecoticke.com").replace(/\/+$/, "");

/* ===============================
   CONFIG GENERAL
=============================== */
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Vercel limita el cuerpo de las peticiones a ~4.5 MB
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(cookieParser());

const allowedOrigins = [
  "https://ecoticke.com",
  "https://www.ecoticke.com",
  ...(process.env.CORS_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean),
];
app.use(
  cors({
    origin(origin, cb) {
      // Mismo origen, apps nativas, previews de Vercel y localhost
      if (!origin || allowedOrigins.includes(origin) || /\.vercel\.app$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
  })
);

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: false }));
app.use(morgan(process.env.VERCEL ? "tiny" : "combined"));
app.use("/api/", rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false }));

/* ===============================
   PÁGINAS HTML (rutas limpias)
   En Vercel las sirve la CDN directamente (cleanUrls en vercel.json);
   estas rutas sirven para correr el proyecto en la PC con `npm start`.
=============================== */
const publicPath = path.join(__dirname, "public");
const html = (file) => path.join(publicPath, file);

const pages = {
  "/": "index.html",
  "/login": "login.html",
  "/register": "register.html",
  "/main": "main.html",
  "/tickets": "tickets.html",
  "/configuracion": "configuracion.html",
  "/sorteos": "sorteos.html",
  "/videos": "videos.html",
  "/vistaprevia": "vistaprevia.html",
  "/como-funciona": "como-funciona.html",
  "/guias": "guias.html",
  "/faq": "faq.html",
  "/contacto": "contacto.html",
  "/politica-de-privacidad": "politica-de-privacidad.html",
  "/terminos-y-condiciones": "terminos-y-condiciones.html",
  "/cookies": "cookies.html",
  "/sobre-nosotros": "sobre-nosotros.html",
  "/novedades": "novedades.html",
};
Object.entries(pages).forEach(([route, file]) => {
  app.get(route, (_, res) => res.sendFile(html(file)));
});

// Páginas a medio armar o de pruebas: no se borran, se redirigen (la app es 100% gratuita)
["/planes", "/planes.html", "/paypal_test.html", "/PayPal.html", "/mercadopago.html", "/subscription.html",
 "/suscripciones.html", "/mis-suscripciones.html", "/generar_pdf.html", "/contacts.html", "/gracias.html"]
  .forEach((route) => app.get(route, (_, res) => res.redirect(301, "/")));

// SEO técnico con MIME correcto
app.get("/sitemap.xml", (_, res) => res.type("application/xml").sendFile(html("sitemap.xml")));
app.get("/robots.txt", (_, res) => res.type("text/plain").sendFile(html("robots.txt")));
app.get("/ads.txt", (_, res) => res.type("text/plain").sendFile(html("ads.txt")));

// version.json nunca se cachea (detección de versión nueva)
app.get("/version.json", (_, res) => {
  res.setHeader("Cache-Control", "no-store");
  const file = html("version.json");
  if (fs.existsSync(file)) return res.type("application/json").sendFile(file);
  return res.json({ version: "dev", builtAt: null });
});

/* ===============================
   INSTALADOR DEL CONECTOR DE WINDOWS
   En local entrega el .exe recién compilado en electron/dist (antes que express.static
   para no servir el instalador viejo de public/downloads sin borrarlo).
   En Vercel redirige a GitHub Releases / INSTALLER_URL.
=============================== */
const INSTALLER_URL =
  process.env.INSTALLER_URL ||
  "https://github.com/leanDichiara2022/APP.ECOTICKE/releases/latest/download/EcoTicke-Setup.exe";
const LOCAL_INSTALLER = path.join(__dirname, "electron", "dist", "EcoTicke-Setup.exe");
app.get(["/downloads/EcoTicke-Setup.exe", "/descargar-conector"], (_, res) => {
  if (!process.env.VERCEL && fs.existsSync(LOCAL_INSTALLER)) {
    res.setHeader("Cache-Control", "no-store");
    return res.download(LOCAL_INSTALLER, "EcoTicke-Setup.exe");
  }
  return res.redirect(302, INSTALLER_URL);
});

// Archivos estáticos (con /ruta -> ruta.html para las guías nuevas)
app.use(express.static(publicPath, {
  extensions: ["html"],
  redirect: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith(".js")) res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    else if (filePath.endsWith(".css")) res.setHeader("Content-Type", "text/css; charset=utf-8");
  },
}));

/* ===============================
   ARCHIVOS GENERADOS (disco -> Vercel Blob -> GridFS)
   Los links viejos de WhatsApp siguen funcionando.
=============================== */
app.get("/generated_pdfs/:name", storage.serve("generated_pdfs"));
app.get("/uploads/:name", storage.serve("uploads"));

/* ===============================
   API
=============================== */
// Conexión a Mongo garantizada antes de cualquier endpoint de API
// (salvo los que no usan la base: así responden al instante)
const SIN_BASE = /^\/(version|health|pdf\/demo|pdf\/preview\/[^/]+|send\/email\/estado)$/;
app.use("/api", async (req, res, next) => {
  if (SIN_BASE.test(req.path)) return next();
  try {
    await connectMongo();
    next();
  } catch (e) {
    res.status(503).json({ error: "Base de datos no disponible. Probá de nuevo en unos segundos." });
  }
});

app.get("/api/version", (_, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ version: process.env.VERCEL_GIT_COMMIT_SHA || process.env.APP_VERSION || "dev" });
});

app.use("/api/send", require("./routes/enviarPDF"));
app.use("/api/usuarios", require("./routes/usuarios"));
app.use("/api/tickets", require("./routes/tickets"));
app.use("/api/contacts", require("./routes/contacts"));
app.use("/api/pdf", require("./routes/pdfRoutes"));
app.use("/api/upload-send", require("./routes/uploadAndSend"));
app.use("/api", require("./routes/mensajeria"));
app.use("/api/configuracion", require("./routes/configuracion"));
app.use("/api/afip", require("./routes/afip"));
app.use("/api/sorteos", require("./routes/sorteos"));
app.use("/api/videos", require("./routes/videos"));

/* ===============================
   HEALTHCHECK
=============================== */
app.get(["/health", "/api/health"], (req, res) =>
  res.json({ ok: true, base: global.BASE_URL, storage: storage.mode(), vercel: !!process.env.VERCEL })
);

/* ===============================
   404 – SIEMPRE AL FINAL
=============================== */
app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Ruta no encontrada" });
  res.status(404).sendFile(html("404.html"), (err) => {
    if (err && !res.headersSent) res.status(404).send("404 - Página no encontrada");
  });
});

// Manejador de errores (por ejemplo, archivos demasiado grandes)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("Error no controlado:", err.message);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "El archivo es demasiado grande (máximo 4 MB)." });
  }
  res.status(err.status || 500).json({ error: err.message || "Error interno" });
});

module.exports = app;
