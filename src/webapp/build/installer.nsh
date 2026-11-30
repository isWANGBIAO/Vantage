!define VANTAGE_UPGRADE_HELPER "${__FILEDIR__}\..\scripts\stop-vantage-for-upgrade.ps1"

!macro customCheckAppRunning
  InitPluginsDir
  File /oname=$PLUGINSDIR\stop-vantage-for-upgrade.ps1 "${VANTAGE_UPGRADE_HELPER}"
  Push $0
  Push $1
  StrCpy $1 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ; A 32-bit installer needs native PowerShell to inspect 64-bit processes.
  ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $1 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  nsExec::ExecToLog /TIMEOUT=60000 '"$1" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\stop-vantage-for-upgrade.ps1" -InstallDirectory "$INSTDIR"'
  Pop $0
  ${If} $0 != "0"
    DetailPrint "Vantage could not close safely. Setup was stopped."
    MessageBox MB_OK|MB_ICONEXCLAMATION "Vantage could not close safely. Close it from the system tray and run Setup again." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  Pop $1
  Pop $0
!macroend

!macro customInstall
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\cli-bin\vantage-cli-path.ps1" -Action Add -Directory "$INSTDIR\resources\cli-bin"'
  Pop $0
  ${If} $0 != "0"
    DetailPrint "Vantage was installed, but its command could not be added to the user PATH."
    MessageBox MB_OK|MB_ICONEXCLAMATION "Vantage could not update the user PATH. You can still run vantage.cmd from the installed resources\cli-bin folder."
  ${EndIf}
!macroend

!macro customUnInstall
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\cli-bin\vantage-cli-path.ps1" -Action Remove -Directory "$INSTDIR\resources\cli-bin"'
  Pop $0
  ${If} $0 != "0"
    DetailPrint "Could not remove the Vantage command directory from the user PATH."
  ${EndIf}
!macroend
