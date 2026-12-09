const fs = require("fs");
const path = require("path");

// Logs: siempre por consola (Vercel los muestra en "Logs").
// En la PC o en un servidor clásico, además se guardan en /logs.
// En Vercel el disco es de solo lectura, así que no se escribe nada.
const logDir = path.join(__dirname, "../logs");
let fileLogging = !process.env.VERCEL;
if (fileLogging) {
    try {
        if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    } catch (_) {
        fileLogging = false;
    }
}

const log = (level, message, extra) => {
    const timestamp = new Date().toISOString();
    let extraStr = "";
    try { extraStr = extra ? JSON.stringify(extra) : ""; } catch (_) { extraStr = String(extra); }
    const logMessage = `${timestamp} [${level.toUpperCase()}]: ${message} ${extraStr}`;
    (level === "error" ? console.error : console.log)(logMessage);

    if (fileLogging) {
        fs.appendFile(path.join(logDir, `${level}.log`), logMessage + "\n", () => {});
    }
};

module.exports = {
    info: (msg, extra) => log("info", msg, extra),
    warn: (msg, extra) => log("warn", msg, extra),
    error: (msg, extra) => log("error", msg, extra)
};
