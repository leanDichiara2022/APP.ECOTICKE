const mongoose = require('mongoose');

// Contacto de un cliente del comercio.
// - "usuario" vincula el contacto con la cuenta del comercio (antes faltaba en el
//   esquema y por eso los contactos guardados desde WhatsApp/Email no quedaban asociados).
// - Teléfono y email son opcionales individualmente (un cliente puede tener solo uno),
//   pero se validan cuando vienen cargados.
const contactSchema = new mongoose.Schema({
    name: {
        type: String,
        trim: true,
        maxlength: 100,
        default: 'Cliente',
    },
    email: {
        type: String,
        trim: true,
        lowercase: true,
        default: '',
        validate: {
            validator: (v) => !v || /^\S+@\S+\.\S+$/.test(v),
            message: 'El email no es válido',
        },
    },
    phone: {
        type: String,
        trim: true,
        default: '',
        validate: {
            validator: (v) => !v || /^\+?[0-9]{7,15}$/.test(v),
            message: 'El teléfono debe tener entre 7 y 15 dígitos',
        },
    },
    usuario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Usuario',
        index: true,
    },
    createdAt: {
        type: Date,
        default: Date.now,
        immutable: true,
    }
}, {
    timestamps: true,
    strict: false, // conserva cualquier campo histórico existente
});

contactSchema.pre('validate', function (next) {
    if (!this.email && !this.phone) {
        return next(new Error('El contacto necesita al menos un teléfono o un email'));
    }
    next();
});

// Indexes para búsquedas rápidas
contactSchema.index({ email: 1, phone: 1 });

module.exports = mongoose.models.Contact || mongoose.model('Contact', contactSchema);
