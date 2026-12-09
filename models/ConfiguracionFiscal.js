const mongoose = require('mongoose');

const configuracionFiscalSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Usuario',
    required: true,
    unique: true
  },
  cuit: {
    type: String,
    required: true,
    trim: true,
    length: 11
  },
  razonSocial: {
    type: String,
    required: true
  },
  condicionIva: {
    type: String,
    enum: ['Monotributista', 'Responsable Inscripto'],
    required: true
  },
  puntoVenta: {
    type: Number,
    required: true
  },
  logoUrl: {
    type: String,
    default: ''
  },
  limiteDispositivos: {
    type: Number,
    default: 1
  },
  premioSorteo: {
    type: String,
    default: ''
  },
  sorteoQrUrl: {
    type: String,
    default: ''
  },
  sorteoMostrarQr: {
    type: Boolean,
    default: false
  },
  direccion: {
    type: String,
    default: ''
  },
  telefonoCelular: {
    type: String,
    default: ''
  },
  horariosAtencion: {
    type: String,
    default: ''
  }
});

module.exports = mongoose.model('ConfiguracionFiscal', configuracionFiscalSchema);
