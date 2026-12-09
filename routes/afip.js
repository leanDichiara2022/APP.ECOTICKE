const express = require('express');
const router = express.Router();
const Afip = require('@afipsdk/afip.js');
const QRCode = require('qrcode');
const ConfiguracionFiscal = require('../models/ConfiguracionFiscal');
const History = require('../models/history');
const path = require('path');
const fs = require('fs');
const checkAuth = require('../middlewares/auth');
const Contact = require('../models/contact');

router.post('/generar', checkAuth, async (req, res) => {
  try {
    const { 
      docType, billType, items, applyIva, discountPct, surchargePct, installments, 
      clientDoc, clientName, phone, countryCode, email, method, extra 
    } = req.body;
    
    const config = await ConfiguracionFiscal.findOne({ userId: req.userId });
    if (!config || !config.cuit) {
      return res.status(400).json({ error: "Configuración fiscal faltante." });
    }

    // Calcular montos
    let subtotal = 0;
    if (items && items.length > 0) {
      items.forEach(i => subtotal += parseFloat(i.price) || 0);
    }
    
    let discP = parseFloat(discountPct) || 0;
    let surcP = parseFloat(surchargePct) || 0;
    
    let discountAmount = subtotal * (discP / 100);
    let surchargeAmount = subtotal * (surcP / 100);
    
    let baseIva = subtotal - discountAmount + surchargeAmount;
    let ivaAmount = applyIva ? (baseIva * 0.21) : 0;
    
    let billTotal = subtotal - discountAmount + surchargeAmount + ivaAmount;

    let cbteTipo = 11; // Factura C por defecto
    let docTipo = 99; // Consumidor Final
    let docNro = 0;
    let comprobanteNuevo = 1;
    let cae = null;
    let vto = null;
    let dateFormatted = new Date(Date.now() - ((new Date()).getTimezoneOffset() * 60000)).toISOString().split('T')[0];
    let puntoVenta = config.puntoVenta || 1;

    // ----- LOGICA AFIP -----
    if (docType === 'afip') {
      if (config.condicionIva === "Responsable Inscripto") {
        cbteTipo = billType === "A" ? 1 : 6; // 1 = Factura A, 6 = Factura B
      }

      if (billType === "A" && clientDoc) {
        docTipo = 80; // CUIT
        docNro = parseInt(clientDoc);
      } else if (clientDoc) {
        docTipo = clientDoc.length === 11 ? 80 : 96; 
        docNro = parseInt(clientDoc);
      }

      const isProduction = process.env.AFIP_ENV === 'production';
      const afipOptions = { production: isProduction };
      
      if (isProduction) {
        afipOptions.CUIT = parseInt(process.env.ECOTICKE_CUIT || config.cuit);
      } else {
        afipOptions.CUIT = 20111111112; 
      }

      const afip = new Afip(afipOptions);
      
      let lastVoucher;
      try {
        lastVoucher = await afip.ElectronicBilling.getLastVoucher(puntoVenta, cbteTipo);
      } catch(e) {
        if (!isProduction) {
          console.warn("⚠️ AFIP Homologación: Falló conexión. Usando comprobante simulado.");
          lastVoucher = Math.floor(Math.random() * 1000) + 100;
        } else {
          return res.status(500).json({ error: "Error conectando con AFIP." });
        }
      }

      comprobanteNuevo = lastVoucher + 1;
      const dateAFIP = parseInt(dateFormatted.replace(/-/g, ''));

      let impNeto = parseFloat(billTotal.toFixed(2));
      let impIVA = 0;
      let arrayIva = null;

      // Si es Factura A y aplicaron IVA, lo desglosamos para AFIP
      if (cbteTipo === 1 && applyIva) {
         impNeto = parseFloat(baseIva.toFixed(2));
         impIVA = parseFloat(ivaAmount.toFixed(2));
         arrayIva = [{
            'Id': 5, // 21%
            'BaseImp': impNeto,
            'Importe': impIVA
         }];
         // Ajustar total exacto
         billTotal = impNeto + impIVA;
      }

      const dataPayload = {
        'CantReg' 	: 1,  
        'PtoVta' 	: puntoVenta,  
        'CbteTipo' 	: cbteTipo, 
        'Concepto' 	: 1, // Productos
        'DocTipo' 	: docTipo,
        'DocNro' 	: docNro,
        'CbteDesde' : comprobanteNuevo,
        'CbteHasta' : comprobanteNuevo,
        'CbteFch' 	: dateAFIP,
        'ImpTotal' 	: parseFloat(billTotal.toFixed(2)),
        'ImpTotConc': 0,
        'ImpNeto' 	: impNeto,
        'ImpOpEx' 	: 0,
        'ImpTrib' 	: 0,
        'ImpIVA' 	: impIVA,
        'FchServDesde': null,
        'FchServHasta': null,
        'FchVtoPago': null,
        'MonId' 	: 'PES',
        'MonCotiz' 	: 1
      };

      if (arrayIva) {
         dataPayload.Iva = arrayIva;
      }

      try {
        const resAfip = await afip.ElectronicBilling.createVoucher(dataPayload);
        cae = resAfip.CAE;
        vto = resAfip.CAEFchVto;
      } catch (e) {
        if (!isProduction) {
          console.warn("⚠️ AFIP Homologación: Generando CAE simulado.");
          cae = "12345678901234";
          vto = "20251231";
        } else {
          throw new Error("AFIP CreateVoucher Error: " + e.message);
        }
      }
    } else {
      // LOGICA REMITO X
      comprobanteNuevo = Math.floor(Date.now() / 1000).toString().slice(-6); // Numero random unico
    }

    // ----- GENERAR PDF (PDFKit) -----
    const PDFDocument = require("pdfkit");
    const storage = require("../utils/storage");
    const doc = new PDFDocument({ margin: 50 });
    
    let docLabel = docType === 'afip' ? `Factura_${cbteTipo}_` : `Remito_`;
    // Sufijo corto para que dos remitos del mismo segundo no se pisen
    const fileName = `${docLabel}${puntoVenta}_${comprobanteNuevo}_${Date.now().toString(36).slice(-4)}.pdf`;

    // El PDF se arma en memoria (compatible con Vercel) y después se guarda
    const pdfChunks = [];
    doc.on('data', (c) => pdfChunks.push(c));
    const pdfReady = new Promise((resolve, reject) => {
      doc.on('end', resolve);
      doc.on('error', reject);
    });

    // DIBUJAR LOGO (disco, Vercel Blob o GridFS)
    let logoDibujado = false;
    if (config.logoUrl) {
       try {
          const logoBuffer = await storage.readByUrl(config.logoUrl);
          if (logoBuffer) {
             doc.image(logoBuffer, 250, 40, { fit: [100, 80], align: 'center' });
             doc.moveDown(5); // Espacio después del logo
             logoDibujado = true;
          }
       } catch (e) {
          console.warn("No se pudo dibujar el logo:", e.message);
       }
    }
    if (!logoDibujado) {
       doc.moveDown(2);
    }

    // HEADER DOCUMENTO
    if (docType === 'afip') {
       doc.fontSize(20).fillColor('#139b2d').text(`Factura Electrónica ${billType === 'A' ? 'A' : (billType === 'B' ? 'B' : 'C')}`, { align: "center" });
       doc.fontSize(10).fillColor('#888').text(`Nº ${puntoVenta.toString().padStart(4, '0')} - ${comprobanteNuevo.toString().padStart(8, '0')}`, { align: "center" });
       doc.moveDown();
       
       doc.fontSize(12).fillColor('#333');
       doc.text(`Emisor: ${config.razonSocial}`, { continued: true }).text(`CUIT: ${config.cuit}`, { align: 'right' });
       doc.text(`Condición IVA: ${config.condicionIva}`);
    } else {
       // ES REMITO X - DISEÑO MEJORADO
       doc.fontSize(22).fillColor('#8b5cf6').text(`REMITO X`, { align: "center" });
       doc.fontSize(10).fillColor('#888').text(`Documento Interno No Válido como Factura`, { align: "center" });
       doc.fontSize(12).fillColor('#555').text(`Nº ${puntoVenta.toString().padStart(4, '0')} - ${comprobanteNuevo.toString().padStart(8, '0')}`, { align: "center" });
       doc.moveDown();
       
       doc.fontSize(12).fillColor('#333');
       doc.text(`Emisor: ${config.razonSocial}`, { continued: true }).text(`CUIT: ${config.cuit}`, { align: 'right' });
       doc.text(`Condición IVA: ${config.condicionIva}`);
       
       if (config.direccion || config.telefonoCelular || config.horariosAtencion) {
          doc.moveDown(0.5);
          doc.fontSize(10).fillColor('#555');
          if (config.direccion) doc.text(`Dirección: ${config.direccion}`);
          if (config.telefonoCelular) doc.text(`Contacto: ${config.telefonoCelular}`);
          if (config.horariosAtencion) doc.text(`Horarios: ${config.horariosAtencion}`);
       }
    }

    doc.moveDown();
    doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown();

    // DATOS DEL CLIENTE
    doc.text(`Cliente: ${clientName || 'Consumidor Final'}`);
    if (clientDoc) doc.text(`Documento: ${clientDoc}`);
    doc.moveDown();
    doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown();

    // LISTA DE PRODUCTOS
    doc.fontSize(14).text("Detalle de Productos", { underline: true });
    doc.moveDown();
    
    doc.fontSize(12);
    if (items && items.length > 0) {
       items.forEach(item => {
          let y = doc.y;
          doc.text(item.detail, 50, y);
          doc.text(`$ ${parseFloat(item.price).toLocaleString('es-AR', {minimumFractionDigits:2})}`, 450, y, { width: 100, align: 'right' });
          doc.moveDown(0.5);
       });
    }
    
    doc.moveDown();
    doc.moveTo(350, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown();

    // SUBTOTALES Y MODIFICADORES
    if (discP > 0 || surcP > 0 || applyIva) {
       doc.fontSize(11).fillColor('#555');
       doc.text(`Subtotal:`, 350, doc.y, { continued: true }).text(`$ ${subtotal.toLocaleString('es-AR', {minimumFractionDigits:2})}`, { align: "right" });
       if (discP > 0) {
          doc.text(`Descuento (-${discP}%):`, 350, doc.y, { continued: true }).text(`-$ ${discountAmount.toLocaleString('es-AR', {minimumFractionDigits:2})}`, { align: "right" });
       }
       if (surcP > 0) {
          doc.text(`Recargo (+${surcP}%):`, 350, doc.y, { continued: true }).text(`+$ ${surchargeAmount.toLocaleString('es-AR', {minimumFractionDigits:2})}`, { align: "right" });
       }
       if (applyIva) {
          doc.text(`IVA (+21%):`, 350, doc.y, { continued: true }).text(`+$ ${ivaAmount.toLocaleString('es-AR', {minimumFractionDigits:2})}`, { align: "right" });
       }
       doc.moveDown();
    }

    doc.fontSize(16).fillColor('#139b2d').text(`Total a Pagar:`, 300, doc.y, { continued: true }).text(`$ ${billTotal.toLocaleString('es-AR', {minimumFractionDigits:2})}`, { align: "right" });
    doc.moveDown(1);
    
    if (installments > 1 && billTotal > 0) {
       let valPerInst = billTotal / installments;
       doc.fontSize(12).fillColor('#8b5cf6').text(`Abonado en ${installments} cuotas de $ ${valPerInst.toLocaleString('es-AR', {minimumFractionDigits:2, maximumFractionDigits:2})}`, 300, doc.y, { align: "right" });
    }
    doc.moveDown(2);

    // QR Y CAE (SOLO AFIP)
    if (docType === 'afip' && cae) {
       try {
          const qrObj = {
             ver: 1,
             fecha: dateFormatted,
             cuit: parseInt(config.cuit),
             ptoVta: puntoVenta,
             tipoCmp: cbteTipo,
             nroCmp: comprobanteNuevo,
             importe: parseFloat(billTotal.toFixed(2)),
             moneda: "PES",
             ctz: 1,
             tipoDocRec: docTipo,
             nroDocRec: docNro,
             tipoCodAut: "E",
             codAut: parseInt(cae)
          };
          
          const qrBase64 = Buffer.from(JSON.stringify(qrObj)).toString('base64');
          const qrUrl = `https://www.afip.gob.ar/fe/qr/?p=${qrBase64}`;
          const qrBuffer = await QRCode.toBuffer(qrUrl, { margin: 1, width: 120 });
          
          let bottomY = doc.y;
          doc.image(qrBuffer, 50, bottomY);
          
          doc.fontSize(10).fillColor('#555');
          doc.text(`CAE: ${cae}`, 180, bottomY + 40);
          
          if (vto) {
             // Formatear VTO YYYYMMDD a DD/MM/YYYY
             const vtoStr = vto.toString();
             const vtoFormat = `${vtoStr.slice(6,8)}/${vtoStr.slice(4,6)}/${vtoStr.slice(0,4)}`;
             doc.text(`Vto. CAE: ${vtoFormat}`, 180, bottomY + 55);
          }
       } catch (err) {
          console.error("Error generando QR:", err);
          doc.fontSize(10).fillColor('#555').text(`CAE: ${cae} | Vto: ${vto}`, 50, doc.y);
       }
    }

    doc.end();
    await pdfReady;

    const saved = await storage.saveFile({
      folder: 'generated_pdfs',
      name: fileName,
      buffer: Buffer.concat(pdfChunks),
      contentType: 'application/pdf',
      req
    });

    const historyEntry = new History({
      ticketId: comprobanteNuevo.toString(),
      cliente: clientName || "Consumidor Final",
      celular: phone ? (countryCode.replace("+", "") + phone.replace(/\D/g, "")) : "",
      total: billTotal,
      metodo: method,
      estado: docType === 'afip' ? `Autorizado (CAE: ${cae})` : "Remito Interno",
      detallesExtra: (items || []).map(i => i.detail).join(', ') || extra,
      fecha: new Date(),
      fileUrl: saved.relativeUrl,
      usuario: req.userId
    });
    await historyEntry.save();

    // GUARDAR CONTACTO
    if (req.body.saveContact && (email || phone)) {
      try {
        const fullPhone = phone ? (countryCode.replace("+", "") + phone.replace(/\D/g, "")) : "";
        const query = { usuario: req.userId, $or: [] };
        if (fullPhone) query.$or.push({ phone: fullPhone });
        if (email) query.$or.push({ email });
        
        if (query.$or.length > 0) {
          const existing = await Contact.findOne(query);
          if (!existing) {
            const newContact = new Contact({
              name: clientName || "Cliente Generado",
              email: email || "",
              phone: fullPhone,
              usuario: req.userId
            });
            await newContact.save();
          }
        }
      } catch (err) {
        console.error("Error guardando contacto AFIP:", err);
      }
    }

    // ENLACE WHATSAPP
    let whatsappLink = null;
    const absoluteUrl = saved.absoluteUrl;
    const relativeUrl = saved.relativeUrl;
    const docNombre = docType === 'afip' ? 'Factura Electrónica' : 'Remito';
    let mensaje = `Hola, acá tenés tu ${docNombre}:\n\n${absoluteUrl}\n\nTotal: $${billTotal.toFixed(2)}`;
    if (cae) mensaje += `\nCAE: ${cae}`;

    if (phone) {
      try {
        const generarWhatsappLink = require('../utils/sendWhatsapp');
        whatsappLink = generarWhatsappLink(phone, mensaje);
      } catch (e) {
        console.warn("Número de WhatsApp inválido, se omite el link:", e.message);
      }
    }

    res.json({
      success: true,
      cae,
      vto,
      numero: comprobanteNuevo,
      fileName: saved.name,
      fileUrl: relativeUrl,
      relativeUrl,
      absoluteUrl,
      mensaje,
      docNombre,
      total: billTotal,
      whatsappLink
    });

  } catch (error) {
    console.error("Generar Error:", error);
    res.status(500).json({ error: error.message || "Error procesando el documento" });
  }
});

module.exports = router;
