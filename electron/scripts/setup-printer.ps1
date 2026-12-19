param(
  [switch]$SkipDefault
)

$ErrorActionPreference = "Stop"

$BaseDir = "C:\ProgramData\TickECO"
$SpoolDir = Join-Path $BaseDir "spool"
$CaptureDir = Join-Path $SpoolDir "capturas"
$LogPath = Join-Path $BaseDir "install.log"
$PortName = Join-Path $SpoolDir "ticket.pdf"
$PrinterName = "Impresora TickECO"
$DriverName = "Microsoft Print to PDF"

function Write-Log {
  param(
    [string]$Level,
    [string]$Message
  )
  try {
    if (-not (Test-Path $BaseDir)) {
      New-Item -ItemType Directory -Force -Path $BaseDir | Out-Null
    }
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Add-Content -Path $LogPath -Value "[$ts] [$Level] $Message" -Encoding UTF8
  } catch {
    # Fallback a stdout si aun no hay permisos sobre el log
  }
  Write-Output "[$Level] $Message"
}

Write-Log "INFO" "=== Inicio setup-printer.ps1 (SkipDefault=$SkipDefault) ==="
Write-Log "INFO" "Usuario: $([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) | PSVersion: $($PSVersionTable.PSVersion)"

try {
  # 1) Crear carpetas en ProgramData (escribibles con permisos explicitos)
  foreach ($dir in @($BaseDir, $SpoolDir, $CaptureDir)) {
    if (-not (Test-Path $dir)) {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
      Write-Log "INFO" "Carpeta creada: $dir"
    } else {
      Write-Log "INFO" "Carpeta existente: $dir"
    }
  }

  # SIDs universales: SYSTEM (S-1-5-18), Administrators (S-1-5-32-544), Users (S-1-5-32-545)
  $icaclsArgs = @(
    $BaseDir,
    "/grant", "*S-1-5-18:(OI)(CI)F",
    "/grant", "*S-1-5-32-544:(OI)(CI)F",
    "/grant", "*S-1-5-32-545:(OI)(CI)M",
    "/T", "/C"
  )
  $icaclsOut = & icacls.exe @icaclsArgs 2>&1
  $icaclsCode = $LASTEXITCODE
  Write-Log "INFO" "icacls exit=$icaclsCode | $($icaclsOut -join ' ')"
  if ($icaclsCode -ne 0) {
    Write-Log "WARN" "icacls devolvio codigo $icaclsCode; continuando verificacion."
  }

  # 2) Asegurar servicio Spooler activo
  try {
    $svc = Get-Service -Name "Spooler" -ErrorAction Stop
    if ($svc.StartType -eq "Disabled") {
      Set-Service -Name "Spooler" -StartupType Automatic
      Write-Log "INFO" "Servicio Spooler configurado en Automatic."
    }
    if ($svc.Status -ne "Running") {
      Start-Service -Name "Spooler"
      Start-Sleep -Seconds 2
      Write-Log "INFO" "Servicio Spooler iniciado."
    } else {
      Write-Log "INFO" "Servicio Spooler activo."
    }
  } catch {
    Write-Log "WARN" "No se pudo verificar/iniciar Spooler: $($_.Exception.Message)"
  }

  # 3) Verificar o activar Microsoft Print to PDF
  $driver = Get-PrinterDriver -Name $DriverName -ErrorAction SilentlyContinue
  if (-not $driver) {
    Write-Log "WARN" "Driver '$DriverName' no encontrado. Intentando activar Printing-PrintToPDFServices-Features..."
    $enabled = $false
    try {
      Enable-WindowsOptionalFeature -Online -FeatureName "Printing-PrintToPDFServices-Features" -NoRestart -ErrorAction Stop | Out-Null
      $enabled = $true
      Write-Log "INFO" "Enable-WindowsOptionalFeature completado."
    } catch {
      Write-Log "WARN" "Enable-WindowsOptionalFeature fallo: $($_.Exception.Message). Probando DISM..."
      $dismOut = & dism.exe /Online /Enable-Feature /FeatureName:Printing-PrintToPDFServices-Features /All /NoRestart 2>&1
      $dismCode = $LASTEXITCODE
      Write-Log "INFO" "DISM exit=$dismCode | $($dismOut -join ' ')"
      if ($dismCode -eq 0 -or $dismCode -eq 3010) {
        $enabled = $true
      }
    }

    if ($enabled) {
      Start-Sleep -Seconds 3
    }
    $driver = Get-PrinterDriver -Name $DriverName -ErrorAction SilentlyContinue
  }

  if (-not $driver) {
    Write-Log "ERROR" "El driver '$DriverName' sigue ausente despues del intento de activacion."
    Write-Output "RESULT=NO_DRIVER"
    exit 2
  }
  Write-Log "INFO" "Driver verificado: $($driver.Name)"

  # 4) Crear puerto local en C:\ProgramData\TickECO\spool\ticket.pdf
  $port = Get-PrinterPort -Name $PortName -ErrorAction SilentlyContinue
  if (-not $port) {
    Add-PrinterPort -Name $PortName -ErrorAction Stop
    Write-Log "INFO" "Puerto creado: $PortName"
  } else {
    Write-Log "INFO" "Puerto existente: $PortName"
  }

  # 5) Crear o corregir la impresora virtual
  $printer = Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue
  if (-not $printer) {
    Add-Printer -Name $PrinterName -PortName $PortName -DriverName $DriverName -ErrorAction Stop
    Write-Log "INFO" "Impresora creada: $PrinterName -> $PortName ($DriverName)"
  } elseif ($printer.PortName -ne $PortName -or $printer.DriverName -ne $DriverName) {
    Set-Printer -Name $PrinterName -PortName $PortName -DriverName $DriverName -ErrorAction Stop
    Write-Log "INFO" "Impresora actualizada: $PrinterName -> $PortName ($DriverName)"
  } else {
    Write-Log "INFO" "Impresora ya configurada correctamente: $PrinterName -> $PortName"
  }

  # 6) Fijar como impresora predeterminada (opcional si no se pasa -SkipDefault)
  if (-not $SkipDefault) {
    try {
      $winKey = "HKCU:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Windows"
      if (Test-Path $winKey) {
        Set-ItemProperty -Path $winKey -Name "LegacyDefaultPrinterMode" -Value 1 -Type DWord -ErrorAction Stop
      }
      $net = New-Object -ComObject WScript.Network
      $net.SetDefaultPrinter($PrinterName)
      Write-Log "INFO" "Impresora predeterminada configurada: $PrinterName"
    } catch {
      Write-Log "WARN" "No se pudo fijar como predeterminada (no fatal): $($_.Exception.Message)"
    }
  }

  # 7) Verificacion final real
  $verified = Get-Printer -Name $PrinterName -ErrorAction Stop
  Write-Log "INFO" "Verificacion Get-Printer -> Name='$($verified.Name)' PortName='$($verified.PortName)' DriverName='$($verified.DriverName)'"
  if ($verified.PortName -ne $PortName -or $verified.DriverName -ne $DriverName) {
    throw "Verificacion fallida: PortName='$($verified.PortName)' DriverName='$($verified.DriverName)'"
  }

  Write-Log "INFO" "=== setup-printer.ps1 finalizado OK ==="
  Write-Output "RESULT=OK"
  exit 0
} catch {
  Write-Log "ERROR" "Excepcion en setup-printer.ps1: $($_.Exception.Message)"
  Write-Log "ERROR" "Detalle: $($_.ScriptStackTrace)"
  Write-Output "RESULT=FAIL"
  exit 1
}
