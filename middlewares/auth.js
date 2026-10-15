// middlewares/auth.js
const jwt = require("jsonwebtoken");
const Usuario = require("../models/usuarios");
const JWT_SECRET = process.env.SESSION_SECRET || process.env.JWT_SECRET || "clave_super_segura";

module.exports = async function (req, res, next) {
  let token =
    (req.cookies && req.cookies.token) ||
    req.header("x-auth-token") ||
    req.header("authorization") ||
    (req.query && req.query.token) ||
    null;

  if (!token) return res.status(401).json({ error: "No autorizado" });

  if (typeof token === "string" && token.startsWith("Bearer ")) {
    token = token.slice(7).trim();
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const usuario = await Usuario.findById(decoded.id);
    
    if (!usuario) {
       return res.status(401).json({ error: "Usuario no encontrado." });
    }
    
    req.user = decoded;
    req.userId = decoded.id; // compatibilidad
    return next();
  } catch (err) {
    return res.status(401).json({ error: "Token inválido o expirado" });
  }
};
