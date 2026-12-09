// utils/mongo.js
// Conexión única y cacheada a MongoDB. Sirve tanto para un servidor clásico
// (npm start) como para funciones serverless de Vercel, donde la misma
// instancia se reutiliza entre invocaciones.
const mongoose = require("mongoose");

let cached = global.__ecotickeMongo;
if (!cached) cached = global.__ecotickeMongo = { promise: null };

function connectMongo() {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (cached.promise) return cached.promise;

  const uri = process.env.MONGO_URI;
  if (!uri) {
    const err = new Error("MONGO_URI no está configurada");
    console.error("❌", err.message);
    return Promise.reject(err);
  }

  cached.promise = mongoose
    .connect(uri, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
    })
    .then((m) => {
      console.log("MongoDB conectado correctamente");
      return m;
    })
    .catch((err) => {
      console.error("Error al conectar MongoDB:", err.message);
      cached.promise = null; // permitir reintento en la próxima petición
      throw err;
    });

  return cached.promise;
}

module.exports = { connectMongo, mongoose };
