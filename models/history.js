const mongoose = require('mongoose');

const historySchema = new mongoose.Schema({
    ticketId: { type: String }, // Puede ser String para Facturas AFIP o ID
    status: { type: String, default: 'Enviado' },
    estado: { type: String }, // Para AFIP (Ej: Autorizado)
    cliente: { type: String },
    metodo: { type: String },
    detallesExtra: { type: String },
    fileUrl: { type: String }, // Link al archivo para reenviar
    date: { type: Date, default: Date.now },
    fecha: { type: Date, default: Date.now }
}, {
    timestamps: true,
    strict: false // Permite campos extras dinámicamente
});

// Verifica si ya existe para evitar sobreescrituras en desarrollo
module.exports = mongoose.models.History || mongoose.model('History', historySchema);
