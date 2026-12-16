; ===================================================================
;  Fusion Launcher 2 (Rust/Tauri) – Windows-Installer
;  Installiert pro Benutzer (keine Administratorrechte nötig) nach
;  %LOCALAPPDATA%\Programs\Fusion Launcher, legt Startmenü- und
;  Desktop-Verknüpfung an, installiert das Fusion-Add-in, prüft die
;  WebView2-Laufzeit und trägt das Programm unter "Apps" ein.
;  Ersetzt eine vorhandene 1.x-Version (Electron) sauber.
;
;  Bauen:  makensis -DVERSION=2.2.0 -DSRC=<Stage-Ordner> -DOUTDIR=<Zielordner> FusionLauncher.nsi
;  (siehe build-windows.sh)
; ===================================================================
Unicode true
SetCompressor /SOLID lzma

!ifndef VERSION
  !define VERSION "2.2.0"
!endif
!define APPNAME   "Fusion Launcher"
!define EXENAME   "Fusion Launcher.exe"
!define PUBLISHER "Fusion Launcher"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FusionLauncher"
!define ADDINDIR  "$APPDATA\Autodesk\Autodesk Fusion 360\API\AddIns\FusionLauncherBridge"
!define WV2GUID   "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Name "${APPNAME}"
!ifndef OUTDIR
  !define OUTDIR "."
!endif
OutFile "${OUTDIR}\Fusion-Launcher-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
RequestExecutionLevel user
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1031 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1031 "FileDescription" "${APPNAME} Setup"
VIAddVersionKey /LANG=1031 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1031 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1031 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1031 "LegalCopyright" "${PUBLISHER}"
VIAddVersionKey /LANG=1033 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APPNAME} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "${PUBLISHER}"

!define MUI_ICON   "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "$(T_Welcome)"
!define MUI_WELCOMEPAGE_TEXT "$(T_WelcomeText)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "$(T_Done)"
!define MUI_FINISHPAGE_TEXT "$(T_DoneText)"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "$(T_Run)"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

; Windows auf Deutsch -> Deutsch, sonst Englisch (die erste Sprache ist der Ersatz)
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "German"

LangString T_Welcome ${LANG_GERMAN} "Willkommen beim ${APPNAME}"
LangString T_Welcome ${LANG_ENGLISH} "Welcome to ${APPNAME}"
LangString T_WelcomeText ${LANG_GERMAN} "Der ${APPNAME} ist eine lokale Bibliothek für deine Fusion-Designs: Vorschau, Öffnen in Fusion, Versionen und STL-Export pro Körper.$\r$\n$\r$\nDas Setup installiert die App und das Fusion-Add-in «FusionLauncherBridge». Administratorrechte sind nicht nötig.$\r$\n$\r$\nVoraussetzung: Autodesk Fusion ist installiert.$\r$\n$\r$\nKlicke auf Installieren, um fortzufahren."
LangString T_WelcomeText ${LANG_ENGLISH} "${APPNAME} is a local library for your Fusion designs: previews, opening in Fusion, versions and STL export per body.$\r$\n$\r$\nSetup installs the app and the Fusion add-in $\"FusionLauncherBridge$\". No administrator rights are needed.$\r$\n$\r$\nRequirement: Autodesk Fusion is installed.$\r$\n$\r$\nClick Install to continue."
LangString T_Done ${LANG_GERMAN} "${APPNAME} ist installiert"
LangString T_Done ${LANG_ENGLISH} "${APPNAME} is installed"
LangString T_DoneText ${LANG_GERMAN} "Die App findest du im Startmenü und auf dem Desktop.$\r$\n$\r$\nFalls Fusion gerade läuft: bitte Fusion einmal neu starten, damit das Add-in geladen wird."
LangString T_DoneText ${LANG_ENGLISH} "You can find the app in the Start menu and on the desktop.$\r$\n$\r$\nIf Fusion is running, please restart it once so that the add-in gets loaded."
LangString T_Run ${LANG_GERMAN} "${APPNAME} jetzt starten"
LangString T_Run ${LANG_ENGLISH} "Start ${APPNAME} now"
LangString T_WvOk ${LANG_GERMAN} "WebView2 vorhanden"
LangString T_WvOk ${LANG_ENGLISH} "WebView2 found"
LangString T_WvGet ${LANG_GERMAN} "WebView2 wird installiert (Download von Microsoft) …"
LangString T_WvGet ${LANG_ENGLISH} "Installing WebView2 (download from Microsoft) …"
LangString T_WvFail ${LANG_GERMAN} "Die WebView2-Laufzeit von Microsoft konnte nicht installiert werden (keine Internetverbindung?).$\r$\n$\r$\nBitte später von https://go.microsoft.com/fwlink/p/?LinkId=2124703 installieren – sonst startet der Fusion Launcher nicht."
LangString T_WvFail ${LANG_ENGLISH} "The Microsoft WebView2 runtime could not be installed (no internet connection?).$\r$\n$\r$\nPlease install it later from https://go.microsoft.com/fwlink/p/?LinkId=2124703 – otherwise Fusion Launcher will not start."
LangString T_Old ${LANG_GERMAN} "Ältere Version 1.x wird ersetzt …"
LangString T_Old ${LANG_ENGLISH} "Replacing older version 1.x …"

; laufende App beenden, damit Dateien ersetzt werden können
!macro CloseApp
  nsExec::Exec 'taskkill /F /IM "${EXENAME}"'
  Pop $0
  Sleep 500
!macroend

; ------------------------------------------------------------------- WebView2
; Windows 11 hat WebView2 immer, Windows 10 fast immer (über Edge).
; Fehlt es, wird der offizielle Microsoft-Installer geladen und ausgeführt.
Function EnsureWebView2
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WV2GUID}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WV2GUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\${WV2GUID}" "pv"
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    DetailPrint "$(T_WvOk) ($0)"
    Return
  ${EndIf}

  DetailPrint "$(T_WvGet)"
  nsExec::ExecToLog `powershell -NoProfile -ExecutionPolicy Bypass -Command "$$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $$f=Join-Path $$env:TEMP 'MicrosoftEdgeWebview2Setup.exe'; Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $$f; Start-Process -Wait -FilePath $$f -ArgumentList '/silent','/install'; Remove-Item $$f -ErrorAction SilentlyContinue"`
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(T_WvFail)" /SD IDOK
  ${EndIf}
FunctionEnd

Section "Install"
  SetShellVarContext current
  !insertmacro CloseApp

  ; Reste der Electron-Version 1.x entfernen (Benutzerdaten bleiben unberührt)
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
    DetailPrint "$(T_Old)"
    RMDir /r "$INSTDIR\resources"
    RMDir /r "$INSTDIR\locales"
    Delete "$INSTDIR\*.pak"
    Delete "$INSTDIR\*.dll"
    Delete "$INSTDIR\*.bin"
    Delete "$INSTDIR\*.dat"
    Delete "$INSTDIR\LICENSE*"
    Delete "$INSTDIR\vk_swiftshader_icd.json"
    Delete "$INSTDIR\version"
  ${EndIf}

  SetOutPath "$INSTDIR"
  File /r "${SRC}\app\*.*"

  ; Fusion-Add-in
  RMDir /r "${ADDINDIR}\__pycache__"
  CreateDirectory "${ADDINDIR}"
  SetOutPath "${ADDINDIR}"
  File "${SRC}\addin\FusionLauncherBridge.py"
  File "${SRC}\addin\FusionLauncherBridge.manifest"
  SetOutPath "$INSTDIR"

  Call EnsureWebView2

  ; Verknüpfungen
  CreateShortCut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0

  ; Deinstallation / Eintrag unter "Apps"
  WriteUninstaller "$INSTDIR\Uninstall ${APPNAME}.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXENAME},0"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" "$0"

  ; Für «Öffnen mit» anmelden. Das Standardprogramm für .f3d ändert nur der
  ; Benutzer selbst (Einstellungen im Launcher).
  WriteRegStr HKCU "Software\Classes\FusionLauncher.f3d" "" "Fusion Design"
  WriteRegStr HKCU "Software\Classes\FusionLauncher.f3d\DefaultIcon" "" '"$INSTDIR\${EXENAME}",0'
  WriteRegStr HKCU "Software\Classes\FusionLauncher.f3d\shell\open\command" "" '"$INSTDIR\${EXENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\.f3d\OpenWithProgids" "FusionLauncher.f3d" ""

  ; Update aus dem Launcher heraus (/S /RELAUNCH): danach wieder starten
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/RELAUNCH" $1
  ${IfNot} ${Errors}
    Exec '"$INSTDIR\${EXENAME}"'
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  !insertmacro CloseApp
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "${ADDINDIR}"
  ; nur löschen, wenn es wirklich unser Programmordner ist
  ${If} ${FileExists} "$INSTDIR\${EXENAME}"
    RMDir /r "$INSTDIR"
  ${EndIf}
  ; Zwischenspeicher der Oberfläche
  RMDir /r "$LOCALAPPDATA\ch.fusionlauncher.app"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "FusionLauncher"
  ; .f3d: nur zurückstellen, wenn der Launcher eingetragen ist
  ReadRegStr $0 HKCU "Software\Classes\.f3d" ""
  ${If} $0 == "FusionLauncher.f3d"
    ReadRegStr $1 HKCU "Software\Classes\.f3d" "FusionLauncher.previous"
    ${If} $1 == ""
      DeleteRegValue HKCU "Software\Classes\.f3d" ""
    ${Else}
      WriteRegStr HKCU "Software\Classes\.f3d" "" "$1"
    ${EndIf}
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\.f3d" "FusionLauncher.previous"
  DeleteRegValue HKCU "Software\Classes\.f3d\OpenWithProgids" "FusionLauncher.f3d"
  DeleteRegKey HKCU "Software\Classes\FusionLauncher.f3d"
  ; Bewusst NICHT gelöscht: Einstellungen (%APPDATA%\FusionLauncher)
  ; und der Arbeitsordner mit deinen Designs.
SectionEnd
