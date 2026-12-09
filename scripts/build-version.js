// scripts/build-version.js
// Genera public/version.json en cada deploy. El panel lo consulta cada 60 segundos
// y, si cambió, muestra el botón "Actualizar ahora" (sin tener que apretar F5).
const fs = require("fs");
const path = require("path");

const sha = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || "";
const version = sha ? sha.slice(0, 12) : `local-${Date.now().toString(36)}`;

const data = {
  version,
  builtAt: new Date().toISOString(),
  message: (process.env.VERCEL_GIT_COMMIT_MESSAGE || "").split("\n")[0].slice(0, 120),
};

const out = path.join(__dirname, "..", "public", "version.json");
fs.writeFileSync(out, JSON.stringify(data, null, 2));
console.log("version.json generado:", data.version);
