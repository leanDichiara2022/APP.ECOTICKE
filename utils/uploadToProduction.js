const fs = require("fs");
const path = require("path");
const FormData = require("form-data");
const axios = require("axios");

module.exports = async function uploadToProduction(req, filePath, fileName) {
  let finalFileName = fileName;
  const host = req.get("host") || "";
  
  if (host.includes("localhost") || host.includes("127.0.0.1")) {
    try {
      if (fs.existsSync(filePath)) {
        const form = new FormData();
        form.append("archivo", fs.createReadStream(filePath));
        
        const response = await axios.post("https://ecoticke.com/api/pdf/upload", form, {
          headers: form.getHeaders()
        });
        
        if (response.data && response.data.fileName) {
          finalFileName = response.data.fileName;
        }
      }
    } catch (uploadErr) {
      console.error("Error subiendo a produccion desde localhost:", uploadErr.message);
    }
  }
  
  return finalFileName;
};
