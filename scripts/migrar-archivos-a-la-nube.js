// scripts/migrar-archivos-a-la-nube.js
// COPIA (no mueve ni borra) los archivos viejos del disco al almacenamiento en la nube,
// para que los links ya enviados por WhatsApp (https://ecoticke.com/generated_pdfs/...)
// sigan abriendo después de pasar a Vercel.
//
// Uso (en el VPS dentro de /root/app, o en tu PC con una copia de las carpetas):
//   BLOB_READ_WRITE_TOKEN=xxxx MONGO_URI="mongodb+srv://..." node scripts/migrar-archivos-a-la-nube.js
//   (en Windows PowerShell:  $env:BLOB_READ_WRITE_TOKEN="xxxx"; node scripts/migrar-archivos-a-la-nube.js)
//
// - Con BLOB_READ_WRITE_TOKEN copia a Vercel Blob.
// - Sin BLOB_READ_WRITE_TOKEN copia a MongoDB GridFS (usa MONGO_URI).
// - Si un archivo ya existe en la nube, lo saltea.
// - Opción --dry-run para ver qué haría sin subir nada.

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { connectMongo, mongoose } = require("../utils/mongo");

const DRY = process.argv.includes("--dry-run");
const ROOT = path.join(__dirname, "..");
const SOURCES = [
  { folder: "generated_pdfs", dir: path.join(ROOT, "public", "generated_pdfs") },
  { folder: "uploads", dir: path.join(ROOT, "public", "uploads") },
];

const useBlob = !!process.env.BLOB_READ_WRITE_TOKEN;

async function existsInCloud(bucket, key) {
  if (useBlob) {
    const { head } = require("@vercel/blob");
    try { await head(key); return true; } catch { return false; }
  }
  const files = await bucket.find({ filename: key }).limit(1).toArray();
  return files.length > 0;
}

async function upload(bucket, key, buffer, contentType) {
  if (useBlob) {
    const { put } = require("@vercel/blob");
    await put(key, buffer, { access: "public", addRandomSuffix: false, allowOverwrite: false, contentType });
    return;
  }
  await new Promise((resolve, reject) => {
    const up = bucket.openUploadStream(key, { metadata: { contentType } });
    up.on("error", reject).on("finish", resolve);
    up.end(buffer);
  });
}

(async () => {
  const { guessMime, safeName } = require("../utils/storage");
  let bucket = null;
  if (!useBlob) {
    await connectMongo();
    bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "archivos" });
  }
  console.log(`Destino: ${useBlob ? "Vercel Blob" : "MongoDB GridFS"}${DRY ? " (simulación)" : ""}`);

  let copied = 0, skipped = 0, failed = 0;
  for (const { folder, dir } of SOURCES) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile() || name.endsWith(".js")) continue;
      let key;
      try { key = `${folder}/${safeName(name)}`; } catch { continue; }
      try {
        if (await existsInCloud(bucket, key)) { skipped++; continue; }
        if (!DRY) await upload(bucket, key, fs.readFileSync(full), guessMime(name));
        copied++;
        console.log("✔", key);
      } catch (e) {
        failed++;
        console.error("✖", key, e.message);
      }
    }
  }
  console.log(`\nListo. Copiados: ${copied} · Ya existían: ${skipped} · Errores: ${failed}`);
  console.log("Los archivos originales del disco NO se tocaron.");
  process.exit(0);
})().catch((e) => {
  console.error("Error:", e.message);
  process.exit(1);
});
