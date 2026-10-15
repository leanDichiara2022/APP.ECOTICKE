// /electron/preload.js
const { ipcRenderer } = require("electron");
const fs = require("fs");
const path = require("path");

window.require = function(module) {
  if (module === "electron") return { ipcRenderer };
  if (module === "fs") return fs;
  if (module === "path") return path;
  
  // En lugar de arrojar un error (lo cual rompe el framework web en producción),
  // retornamos undefined para que los bundlers como Webpack/Vite no colapsen.
  console.warn("Módulo " + module + " no está expuesto en preload.js de Electron");
  return undefined;
};

window.addEventListener("DOMContentLoaded", () => {
  console.log("Preload cargado ✔️ - window.require inyectado sin restricciones de error");
});
