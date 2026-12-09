// utils/storage.js
// Almacenamiento de archivos (PDF de comprobantes, logos) independiente del servidor.
//
// Modos (se eligen solos):
//   1) "blob"   -> Vercel Blob, si existe BLOB_READ_WRITE_TOKEN (recomendado en Vercel).
//   2) "gridfs" -> MongoDB GridFS, si corre en Vercel sin Blob (no requiere configurar nada más).
//   3) "disk"   -> Disco local (public/generated_pdfs y public/uploads). Es el comportamiento
//                  de siempre, para la PC o un servidor Node clásico.
//
// En todos los casos la URL pública es estable: /generated_pdfs/<archivo> o /uploads/<archivo>.
// Así los links de WhatsApp viejos y nuevos siguen funcionando.
//
// IMPORTANTE: este módulo NUNCA borra archivos.

const fs = require("fs");
const path = require("path");
const { connectMongo, mongoose } = require("./mongo");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const FOLDERS = {
  generated_pdfs: path.join(PUBLIC_DIR, "generated_pdfs"),
  uploads: path.join(PUBLIC_DIR, "uploads"),
};
// Carpetas viejas donde también pueden existir archivos históricos
const LEGACY_DIRS = {
  generated_pdfs: [path.join(__dirname, "..", "uploads"), path.join(__dirname, "..", "tickets")],
  uploads: [path.join(__dirname, "..", "uploads")],
};

const MIME = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain; charset=utf-8",
};

function guessMime(name) {
  return MIME[path.extname(name || "").toLowerCase()] || "application/octet-stream";
}

function mode() {
  if (process.env.STORAGE_MODE) return process.env.STORAGE_MODE; // forzar: blob | gridfs | disk
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
  if (process.env.VERCEL) return "gridfs";
  return "disk";
}

function assertFolder(folder) {
  if (!FOLDERS[folder]) throw new Error("Carpeta de almacenamiento inválida: " + folder);
}

// Nombre seguro: sin rutas, sin caracteres raros
function safeName(name) {
  const base = path.basename(String(name || "")).replace(/[^\w.\-]+/g, "_");
  if (!base || base === "." || base === "..") throw new Error("Nombre de archivo inválido");
  return base;
}

function baseUrl(req) {
  if (req) {
    const host = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
    if (host) {
      const isLocal = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);
      const isPreview = /\.vercel\.app$/i.test(host);
      if (isLocal || isPreview) {
        const proto = (req.get("x-forwarded-proto") || req.protocol || "http").split(",")[0].trim();
        return `${proto}://${host}`;
      }
    }
  }
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, "");
  if (req) return `${req.protocol}://${req.get("host")}`;
  return "https://ecoticke.com";
}

function publicUrls(folder, name, req) {
  const relativeUrl = `/${folder}/${encodeURIComponent(name)}`;
  return { relativeUrl, absoluteUrl: baseUrl(req) + relativeUrl };
}

/* ---------- GridFS ---------- */
async function bucket() {
  await connectMongo();
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "archivos" });
}

/* ---------- API pública ---------- */

/**
 * Guarda un archivo y devuelve { name, relativeUrl, absoluteUrl, mode }.
 */
async function saveFile({ folder = "generated_pdfs", name, buffer, contentType, req }) {
  assertFolder(folder);
  const fileName = safeName(name);
  const type = contentType || guessMime(fileName);
  const m = mode();

  if (m === "blob") {
    const { put } = require("@vercel/blob");
    await put(`${folder}/${fileName}`, buffer, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: type,
    });
  } else if (m === "gridfs") {
    const b = await bucket();
    await new Promise((resolve, reject) => {
      const up = b.openUploadStream(`${folder}/${fileName}`, { metadata: { contentType: type } });
      up.on("error", reject);
      up.on("finish", resolve);
      up.end(buffer);
    });
  } else {
    const dir = FOLDERS[folder];
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, fileName), buffer);
  }

  return { name: fileName, ...publicUrls(folder, fileName, req), mode: m };
}

function findLocal(folder, fileName) {
  const candidates = [path.join(FOLDERS[folder], fileName), ...(LEGACY_DIRS[folder] || []).map((d) => path.join(d, fileName))];
  return candidates.find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) || null;
}

/**
 * Lee un archivo como Buffer (para adjuntarlo a un email o dibujar un logo en un PDF).
 * Devuelve null si no existe.
 */
async function readFile(folder, name) {
  assertFolder(folder);
  const fileName = safeName(name);

  const local = findLocal(folder, fileName);
  if (local) return fs.promises.readFile(local);

  const m = mode();
  if (m === "blob") {
    try {
      const { head } = require("@vercel/blob");
      const info = await head(`${folder}/${fileName}`);
      const r = await fetch(info.url);
      if (r.ok) return Buffer.from(await r.arrayBuffer());
    } catch (_) { /* no está en blob, probar gridfs */ }
  }
  if (m === "blob" || m === "gridfs" || process.env.MONGO_URI) {
    try {
      const b = await bucket();
      const files = await b.find({ filename: `${folder}/${fileName}` }).sort({ uploadDate: -1 }).limit(1).toArray();
      if (files.length) {
        const chunks = [];
        await new Promise((resolve, reject) => {
          b.openDownloadStream(files[0]._id)
            .on("data", (c) => chunks.push(c))
            .on("error", reject)
            .on("end", resolve);
        });
        return Buffer.concat(chunks);
      }
    } catch (_) { /* sin gridfs */ }
  }
  return null;
}

/**
 * Lee un archivo a partir de su URL pública (/uploads/x.png, https://ecoticke.com/generated_pdfs/y.pdf).
 */
async function readByUrl(url) {
  if (!url) return null;
  const m = String(url).match(/\/(generated_pdfs|uploads)\/([^/?#]+)/);
  if (!m) return null;
  return readFile(m[1], decodeURIComponent(m[2]));
}

/**
 * Middleware Express para servir /generated_pdfs/:name y /uploads/:name
 * desde disco, Vercel Blob o GridFS (en ese orden).
 */
function serve(folder) {
  assertFolder(folder);
  return async (req, res) => {
    try {
      let fileName;
      try { fileName = safeName(decodeURIComponent(req.params.name)); } catch { return res.status(400).send("Nombre inválido"); }

      res.setHeader("X-Robots-Tag", "noindex");
      const type = guessMime(fileName);

      // 1) Disco local (archivos históricos o modo disk)
      const local = findLocal(folder, fileName);
      if (local) {
        res.setHeader("Cache-Control", "public, max-age=3600");
        return res.type(type).sendFile(local, (err) => {
          if (err && !res.headersSent) res.status(404).send("Archivo no encontrado");
        });
      }

      // 2) Vercel Blob -> redirección a la CDN
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        try {
          const { head } = require("@vercel/blob");
          const info = await head(`${folder}/${fileName}`);
          res.setHeader("Cache-Control", "public, max-age=300");
          return res.redirect(302, info.url);
        } catch (_) { /* seguir con gridfs */ }
      }

      // 3) GridFS
      if (process.env.MONGO_URI) {
        try {
          const b = await bucket();
          const files = await b.find({ filename: `${folder}/${fileName}` }).sort({ uploadDate: -1 }).limit(1).toArray();
          if (files.length) {
            const f = files[0];
            res.setHeader("Content-Type", (f.metadata && f.metadata.contentType) || type);
            res.setHeader("Content-Length", f.length);
            res.setHeader("Cache-Control", "public, max-age=86400, immutable");
            return b.openDownloadStream(f._id)
              .on("error", () => {
                if (!res.headersSent) res.status(404).send("Archivo no encontrado");
                else res.end();
              })
              .pipe(res);
          }
        } catch (e) {
          console.error("GridFS serve error:", e.message);
        }
      }

      return res.status(404).send("Archivo no encontrado");
    } catch (e) {
      console.error("Storage serve error:", e.message);
      if (!res.headersSent) return res.status(404).send("Archivo no encontrado");
    }
  };
}

module.exports = { saveFile, readFile, readByUrl, serve, mode, guessMime, safeName, publicUrls, baseUrl };
