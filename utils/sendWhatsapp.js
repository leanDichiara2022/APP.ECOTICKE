// utils/sendWhatsapp.js
// Arma el link oficial wa.me (abre WhatsApp Web, Escritorio o la app del celular).
// Argentina (+54): código de área sin 0 + número sin 15 (10 dígitos) -> 549XXXXXXXXXX
function normalizarNumero(celular, countryCode = "+54") {
  if (!celular) throw new Error("El número de celular es requerido");
  const cc = String(countryCode || "+54").replace(/\D/g, "") || "54";
  let num = String(celular).replace(/\D/g, "").replace(/^0+/, "");

  if (cc === "54") {
    if (num.startsWith("549")) return num;
    if (num.startsWith("54")) num = num.slice(2);
    // quitar el 15 si lo escribieron después del código de área (ej: 2392 15 538059)
    if (num.length === 12 && /^\d{2,4}15/.test(num)) {
      for (const len of [2, 3, 4]) {
        if (num.substr(len, 2) === "15" && num.length - 2 === 10) { num = num.slice(0, len) + num.slice(len + 2); break; }
      }
    }
    const final = "549" + num;
    if (final.length !== 13) throw new Error("Número inválido: usá código de área sin 0 y número sin 15 (10 dígitos, ej: 2392538059)");
    return final;
  }

  if (num.startsWith(cc)) return num;
  const final = cc + num;
  if (final.length < 10 || final.length > 15) throw new Error("Número inválido");
  return final;
}

const generarWhatsappLink = (celular, text, countryCode) => {
  const numeroFinal = normalizarNumero(celular, countryCode);
  const cleanText = String(text || "").replace(/\uFFFD/g, "");
  return `https://wa.me/${numeroFinal}?text=${encodeURIComponent(cleanText)}`;
};

module.exports = generarWhatsappLink;
module.exports.normalizarNumero = normalizarNumero;
