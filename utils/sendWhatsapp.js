const generarWhatsappLink = (celular, text) => {
  if (!celular) throw new Error("El número de celular es requerido");

  let num = String(celular).replace(/\D/g, "");
  num = num.replace(/^0+/, "");

  let numeroFinal = num;
  if (num.startsWith("549")) {
    numeroFinal = num;
  } else if (num.startsWith("54")) {
    numeroFinal = "549" + num.slice(2);
  } else if (num.length === 10) {
    numeroFinal = "549" + num;
  } else {
    // Fallback if not 10 digits
    numeroFinal = "549" + num;
  }

  console.log("Número final a WhatsApp:", numeroFinal);

  if (numeroFinal.length < 13) {
    throw new Error("Número inválido");
  }

  // Usar wa.me oficial que redirige a Desktop/Web automáticamente
  return `https://wa.me/${numeroFinal}?text=${encodeURIComponent(text)}`;
};

module.exports = generarWhatsappLink;
