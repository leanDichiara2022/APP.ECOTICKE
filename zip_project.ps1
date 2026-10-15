$source = "c:\Users\lean0\OneDrive\Desktop\AppTickEco"
$temp = "c:\Users\lean0\OneDrive\Desktop\temp_AppTickEco"
$zipPath = "c:\Users\lean0\OneDrive\Desktop\AppTickEco_Update.zip"

Write-Host "Iniciando compresión..."

If (Test-Path $temp) { Remove-Item -Recurse -Force $temp }
If (Test-Path $zipPath) { Remove-Item -Force $zipPath }

New-Item -ItemType Directory -Path $temp | Out-Null

Write-Host "Copiando archivos..."
Get-ChildItem -Path $source | Where-Object { $_.Name -notin @("node_modules", ".git", "dist", "temp_AppTickEco", "AppTickEco_Update.zip") } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $temp -Recurse -Force
}

# Borrar el exe del temporal para que no engorde el ZIP si es que el Update es para la web
If (Test-Path "$temp\public\downloads\EcoTicke-Setup.exe") {
    Remove-Item -Force "$temp\public\downloads\EcoTicke-Setup.exe"
}

Write-Host "Comprimiendo..."
Compress-Archive -Path "$temp\*" -DestinationPath $zipPath -Force

Write-Host "Limpiando..."
Remove-Item -Recurse -Force $temp

Write-Host "¡Listo!"
