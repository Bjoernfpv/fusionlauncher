# Fusion Launcher 2 (Rust / Tauri)

Lokale Bibliothek für Autodesk-Fusion-Designs: Vorschau, Öffnen in Fusion per Klick,
STL-Export pro Körper, Projekte mit `f3d`- und `stl`-Ordnern.

**Download und Infos: [fusionlauncher.volarix.ch](https://fusionlauncher.volarix.ch)**
Den Installer gibt es auch unter [Releases](../../releases/latest).

Voraussetzungen: Windows 10 oder 11 und ein installiertes Autodesk Fusion.

## Bedienung

- Rechtsklick auf Designs, STL-Dateien, Projekte und «In Arbeit» öffnet ein eigenes Menü
- Löschen verschiebt immer in den Windows-Papierkorb. Dateien, die in Fusion offen sind,
  lassen sich nicht löschen oder umbenennen
- Kopierte Dateien und Projekte lassen sich auch im Windows-Explorer einfügen und umgekehrt

| Taste | Befehl |
| --- | --- |
| Enter | Öffnen |
| Delete / F2 | Löschen / Umbenennen |
| Ctrl+C / Ctrl+V / Ctrl+D | Kopieren / Einfügen / Duplizieren |
| Ctrl+Shift+C | Pfad kopieren |
| Ctrl+E | Körper als STL exportieren |
| Ctrl+N / Ctrl+Shift+N | Neues Design / Neues Projekt |
| Ctrl+F / F5 / Ctrl+, | Suchen / Aktualisieren / Einstellungen |

Version 2 ersetzt die Electron-Version 1.x. Die Programmlogik ist jetzt Rust. Setup ca. 5 MB statt 150 MB, deutlich weniger
Arbeitsspeicher, schnellerer Start.

## Aufbau

```
core/            Rust-Kern ohne Oberfläche – testbar mit `cargo test -p fl-core`
  settings.rs      Einstellungen (%APPDATA%\FusionLauncher\launcher-settings.json)
  library.rs       Arbeitsordner scannen, Projekte, STL-Ordner, Vorschau-Status
  ops.rs           Löschen, Umbenennen, Kopieren, Einfügen, STL-Namen
  bridge.rs        HTTP-Verbindung zum Fusion-Add-in (127.0.0.1:47890, Token)
  fusion.rs        Fusion finden (Einstellung, Verknüpfung, webdeploy)
src-tauri/       Die App
  main.rs          Start, Fenster, nur eine Instanz
  commands.rs      Befehle für die Oberfläche (window.fl.*)
  platform.rs      Windows-API: .lnk lesen, Fusion nach vorne holen, Explorer,
                   Papierkorb, Zwischenablage
  watch.rs         Ordner beobachten -> Oberfläche neu laden
frontend/        Oberfläche (HTML/CSS/JS, three.js für den 3D-Viewer)
  renderer.js      Bibliothek, Detailbereich, Befehle
  shell.js         App-Rahmen: Titelleiste, Menüs, Dialoge, Tastatur
  fl-api.js        Brücke window.fl -> Rust (Tauri invoke)
addin/           Fusion-Add-in "FusionLauncherBridge" (Python – Fusion erlaubt nur Python/C++)
installer/       NSIS-Installer
build-windows.sh Baut die Windows-Version samt Installer
```

## Bauen

Unter Linux (Ubuntu 24.04) für Windows:

```
sudo apt install gcc-mingw-w64-x86-64-posix g++-mingw-w64-x86-64-posix nsis
rustup target add x86_64-pc-windows-gnu
./build-windows.sh
```

Ergebnis in `dist/`:
- `Fusion-Launcher-Setup-<Version>.exe` – Installer
- `portable/Fusion Launcher.exe` – läuft auch ohne Installation (das Add-in muss
  dann von Hand in Fusion hinzugefügt werden)

Direkt unter Windows geht es auch: Rust (MSVC) installieren, dann
`cargo build --release -p fusion-launcher`.

## Was der Installer macht

- Installiert pro Benutzer nach `%LOCALAPPDATA%\Programs\Fusion Launcher` (keine Adminrechte)
- Startmenü- und Desktop-Verknüpfung
- Fusion-Add-in nach `%APPDATA%\Autodesk\Autodesk Fusion 360\API\AddIns\FusionLauncherBridge`
- Prüft die WebView2-Laufzeit von Microsoft und installiert sie bei Bedarf
- Ersetzt eine vorhandene Version 1.x; Einstellungen und Designs bleiben erhalten
- Deinstallation über „Einstellungen › Apps“

## Daten

- Einstellungen, Token, Log: `%APPDATA%\FusionLauncher`
- Vorschauen und ältere Versionen: versteckte Ordner `.fusionlauncher` neben den Designs
- STL-Exporte: `<Projekt>\stl\<Modell>\<Projekt>.stl`, bei mehreren Körpern `<Projekt>_<Körper>.stl`

## Rechtliches

© Fusion Launcher. Alle Rechte vorbehalten. Der Quellcode ist einsehbar, steht aber unter
keiner Open-Source-Lizenz. `frontend/vendor/three` ist three.js und steht unter der MIT-Lizenz
(siehe `frontend/vendor/three/LICENSE`).

Autodesk und Fusion sind Marken von Autodesk, Inc. Dieses Projekt steht in keiner Verbindung zu Autodesk.
