const express = require("express");
const path = require("path");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const mercadopago = require("mercadopago");
const fs = require("fs");

require("dotenv").config();
require("./db");

const app = express();

/* ===============================
   BASE URL GLOBAL
=============================== */
const BASE_URL =
  process.env.BASE_URL ||
  process.env.APP_URL ||
  "https://ecoticke.com";

global.BASE_URL = BASE_URL;

console.log("BASE_URL usada:", global.BASE_URL);

/* ===============================
   CONFIG GENERAL
=============================== */
app.set("trust proxy", 1);
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

/* ===============================
   MIDDLEWARES
=============================== */
app.use(express.json({ limit: "500mb" }));
app.use(express.urlencoded({ extended: true, limit: "500mb" }));
app.use(cookieParser());

app.use(
  cors({
    origin: [
      "https://ecoticke.com",
      "https://www.ecoticke.com",
    ],
    credentials: true,
  })
);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(morgan("combined"));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
});
app.use(limiter);

/* ===============================
   MONGO
=============================== */
const MONGO_URI =
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/ecoticke";

mongoose
  .connect(MONGO_URI)
  .then(() => console.log("MongoDB conectado correctamente"))
  .catch((e) => console.log("Mongo error:", e.message));

/* ===============================
   RUTAS ESTÁTICAS
=============================== */

// public
const publicPath = path.join(__dirname, "public");
app.use(express.static(publicPath));

// generated_pdfs públicos
const pdfPath = path.join(__dirname, "public", "generated_pdfs");

if (!fs.existsSync(pdfPath)) fs.mkdirSync(pdfPath);

console.log("Carpeta PDFs:", pdfPath);

app.use(
  "/generated_pdfs",
  express.static(pdfPath, {
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-store");
    },
  })
);

// ===============================
// Vistas HTML directas
// ===============================
const html = (file) => path.resolve(__dirname, "public", file);

app.get("/", (_, res) => res.sendFile(html("index.html")));
app.get("/login", (_, res) => res.sendFile(html("login.html")));
app.get("/register", (_, res) => res.sendFile(html("register.html")));
app.get("/main", (_, res) => res.sendFile(html("main.html")));
app.get("/tickets", (_, res) => res.sendFile(html("tickets.html")));
app.get("/planes", (_, res) => res.sendFile(html("planes.html")));
app.get("/configuracion", (_, res) => res.sendFile(html("configuracion.html")));
app.get("/vistaprevia", (_, res) => res.sendFile(html("vistaprevia.html")));

// Páginas editoriales, informativas y legales (Aptas para indexación y AdSense)
app.get("/como-funciona", (_, res) => res.sendFile(html("como-funciona.html")));
app.get("/guias", (_, res) => res.sendFile(html("guias.html")));
app.get("/faq", (_, res) => res.sendFile(html("faq.html")));
app.get("/contacto", (_, res) => res.sendFile(html("contacto.html")));
app.get("/politica-de-privacidad", (_, res) => res.sendFile(html("politica-de-privacidad.html")));
app.get("/terminos-y-condiciones", (_, res) => res.sendFile(html("terminos-y-condiciones.html")));
app.get("/cookies", (_, res) => res.sendFile(html("cookies.html")));

// SEO Técnico: Sitemap y Robots con MIME types correctos
app.get("/sitemap.xml", (_, res) => {
  res.type("application/xml");
  res.sendFile(html("sitemap.xml"));
});
app.get("/robots.txt", (_, res) => {
  res.type("text/plain");
  res.sendFile(html("robots.txt"));
});
app.get("/ads.txt", (_, res) => {
  res.type("text/plain");
  res.sendFile(html("ads.txt"));
});

/* ===============================
   API REAL
=============================== */

// RUTA DE ENVÍO DE PDF / WHATSAPP
const enviarPDFRoutes = require("./routes/enviarPDF");
app.use("/api/send", enviarPDFRoutes);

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
app.get("/health", (req, res) =>
  res.json({ ok: true, base: global.BASE_URL })
);

/* ===============================
   WATCHER Y SSE DE IMPRESORA VIRTUAL
=============================== */
const chokidar = require("chokidar");
let sseClients = [];

const printerFolder = "C:\\TickECO\\spool";
if (!fs.existsSync(printerFolder)) {
  fs.mkdirSync(printerFolder, { recursive: true });
}

const watcher = chokidar.watch(printerFolder, {
  ignored: /(^|[\\/])\\../,
  persistent: true,
});

let lastNotifiedTime = 0;
let lastNotifiedFile = '';

const notifyFrontend = (filePath) => {
  const fileName = require('path').basename(filePath);
  console.log("🔍 [Vigía] Evento bruto recibido para:", fileName);
  
  // Ignorar temporales de Word, Excel y temporales de Windows
  if (fileName.startsWith('~$') || fileName.endsWith('.tmp') || fileName.endsWith('.crdownload')) {
    console.log("🚫 [Vigía] Archivo filtrado por ser temporal:", fileName);
    return;
  }

  const now = Date.now();
  // Debounce de 3 segundos para evitar ráfagas del evento 'change'
  if (filePath === lastNotifiedFile && (now - lastNotifiedTime) < 3000) {
    console.log("⏳ [Vigía] Evento descartado por debounce para:", fileName);
    return;
  }
  lastNotifiedFile = filePath;
  lastNotifiedTime = now;

  // Pequeño delay de 1000ms para asegurar que Windows terminó de escribir el archivo
  setTimeout(() => {
    console.log("📄 [Server] Notificando archivo en Spool:", filePath);
    console.log("Impresión recibida desde la impresora virtual");
    console.log("Evento emitido al frontend");
    sseClients.forEach(res => {
      try {
        res.write(`data: ${JSON.stringify({ filePath })}\n\n`);
      } catch(e) {}
    });
  }, 1000);
};

watcher.on("add", (filePath) => notifyFrontend(filePath));
watcher.on("change", (filePath) => notifyFrontend(filePath));

app.get('/api/printer/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  
  sseClients.push(res);
  req.on('close', () => {
    sseClients = sseClients.filter(c => c !== res);
  });
});

app.get('/api/printer/download-spool', (req, res) => {
  const filePath = req.query.path;
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).send('Not found');
  res.sendFile(filePath);
});

/* ===============================
   404 – SIEMPRE AL FINAL
=============================== */
app.use((req, res) => {
  console.log("404 en:", req.originalUrl);

  res.status(404).sendFile(html("404.html"), (err) => {
    if (err) {
      console.error("No se pudo enviar 404.html:", err.message);
      if (!res.headersSent) res.status(404).send("404");
    }
  });
});

/* ===============================
   START SERVER
=============================== */
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor escuchando en puerto ${PORT}`);
});
