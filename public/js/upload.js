document.getElementById("btnSubir").addEventListener("click", async () => {
    const archivoInput = document.getElementById("archivo");
    const archivo = archivoInput.files[0];

    if (!archivo) {
        if (window.EcoUI) EcoUI.alert("Por favor, selecciona un archivo", { type: "warning" });
        return;
    }

    const formData = new FormData();
    formData.append("archivo", archivo);

    try {
        const response = await fetch("/api/upload", {
            method: "POST",
            body: formData
        });

        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Error al subir");

        console.log("✅ Archivo subido:", data);
        if (window.EcoUI) EcoUI.alert("Archivo subido correctamente: " + data.nombre, { type: "success" });
    } catch (error) {
        console.error("❌ Error al subir:", error);
        if (window.EcoUI) EcoUI.alert("Error al subir el archivo", { type: "error" });
    }
});
