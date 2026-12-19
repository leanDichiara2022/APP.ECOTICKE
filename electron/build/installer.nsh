!macro customInstall
  DetailPrint "Configurando Impresora TickECO y carpeta de spool..."
  ${if} ${FileExists} "$WINDIR\SysNative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $R9 "$WINDIR\SysNative\WindowsPowerShell\v1.0\powershell.exe"
  ${else}
    StrCpy $R9 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${endif}
  nsExec::ExecToLog '"$R9" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\setup-printer.ps1"'
  Pop $R0
  DetailPrint "setup-printer.ps1 exit code: $R0"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DetailPrint "Eliminando Impresora TickECO y puerto de spool..."
    ${if} ${FileExists} "$WINDIR\SysNative\WindowsPowerShell\v1.0\powershell.exe"
      StrCpy $R9 "$WINDIR\SysNative\WindowsPowerShell\v1.0\powershell.exe"
    ${else}
      StrCpy $R9 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
    ${endif}
    nsExec::ExecToLog '"$R9" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\uninstall-printer.ps1"'
    Pop $R0
    DetailPrint "uninstall-printer.ps1 exit code: $R0"
  ${endif}
!macroend
