$ErrorActionPreference = "Stop"

$BaseDir = "C:\ProgramData\TickECO"
$LogPath = Join-Path $BaseDir "install.log"
$PortName = Join-Path $BaseDir "spool\ticket.pdf"
$PrinterName = "Impresora TickECO"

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
  } catch {}
  Write-Output "[$Level] $Message"
}

Write-Log "INFO" "=== Inicio uninstall-printer.ps1 ==="

try {
  $printer = Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue
  if ($printer) {
    Remove-Printer -Name $PrinterName -ErrorAction Stop
    Write-Log "INFO" "Impresora eliminada: $PrinterName"
  } else {
    Write-Log "INFO" "Impresora no estaba presente: $PrinterName"
  }

  # Esperar brevemente para que el spooler libere el puerto
  Start-Sleep -Milliseconds 800

  $port = Get-PrinterPort -Name $PortName -ErrorAction SilentlyContinue
  if ($port) {
    Remove-PrinterPort -Name $PortName -ErrorAction Stop
    Write-Log "INFO" "Puerto eliminado: $PortName"
  } else {
    Write-Log "INFO" "Puerto no estaba presente: $PortName"
  }

  # Verificacion final (no se borra C:\TickECO\spool\ticket.pdf)
  $stillPrinter = Get-Printer -Name $PrinterName -ErrorAction SilentlyContinue
  $stillPort = Get-PrinterPort -Name $PortName -ErrorAction SilentlyContinue
  if ($stillPrinter -or $stillPort) {
    Write-Log "WARN" "Quedaron restos -> printer=$([bool]$stillPrinter) port=$([bool]$stillPort)"
    Write-Output "UNINSTALL_WARN"
    exit 1
  }

  Write-Log "INFO" "=== uninstall-printer.ps1 finalizado OK ==="
  Write-Output "UNINSTALL_OK"
  exit 0
} catch {
  Write-Log "ERROR" "Error en uninstall-printer.ps1: $($_.Exception.Message)"
  Write-Output "UNINSTALL_FAIL"
  exit 1
}
