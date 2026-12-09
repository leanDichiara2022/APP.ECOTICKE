// server.js
// Arranque LOCAL (npm start) o en un hosting Node clásico.
// En Vercel NO se usa: el punto de entrada es api/index.js.
// Ya no hace falta PM2 ni Nginx: `npm start` alcanza para probar en tu PC.

const app = require("./app");
const { connectMongo } = require("./utils/mongo");

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

connectMongo().catch(() => {
  /* el error ya se registró; las rutas /api responderán 503 hasta que conecte */
});

app.listen(PORT, () => {
  console.log(`EcoTicke escuchando en http://localhost:${PORT}  (BASE_URL: ${global.BASE_URL})`);
  // Precarga del generador de PDF: el primer comprobante sale al instante
  setTimeout(() => { try { require("pdfkit"); } catch (_) {} }, 0);
});
