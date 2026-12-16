# Fusion Launcher 2 (Rust / Tauri)

Local library for Autodesk Fusion designs: previews, one-click opening in Fusion,
STL export per body, and projects with `f3d` and `stl` folders.

**Download and info: [fusionlauncher.volarix.ch](https://fusionlauncher.volarix.ch)**
The installer is also available under [Releases](../../releases/latest).

Requirements: Windows 10 or 11 (64-bit) and Autodesk Fusion installed.

The app, the installer and the website are currently in German.

## Usage

- Right-clicking designs, STL files, projects and «In Arbeit» (in progress) opens a custom menu
- Deleting always moves items to the Windows Recycle Bin. Files that are open in Fusion
  cannot be deleted or renamed
- Copied files and projects can be pasted in Windows Explorer, and vice versa

| Key | Command |
| --- | --- |
| Enter | Open |
| Delete / F2 | Delete / Rename |
| Ctrl+C / Ctrl+V / Ctrl+D | Copy / Paste / Duplicate |
| Ctrl+Shift+C | Copy path |
| Ctrl+E | Export bodies as STL |
| Ctrl+N / Ctrl+Shift+N | New design / New project |
| Ctrl+F / F5 / Ctrl+, | Search / Refresh / Settings |

Version 2 replaces the Electron version 1.x. The program logic is now written in Rust. The
installer is about 4 MB instead of 150 MB, and the app uses much less memory and starts faster.

## Structure

```
core/            Rust core without UI, testable with `cargo test -p fl-core`
  settings.rs      Settings (%APPDATA%\FusionLauncher\launcher-settings.json)
  library.rs       Scan working folders, projects, STL folders, preview status
  ops.rs           Delete, rename, copy, paste, STL names
  bridge.rs        HTTP connection to the Fusion add-in (127.0.0.1:47890, token)
  fusion.rs        Locate Fusion (setting, shortcut, webdeploy)
src-tauri/       The app
  main.rs          Startup, window, single instance
  commands.rs      Commands for the UI (window.fl.*)
  platform.rs      Windows API: read .lnk, bring Fusion to the front, Explorer,
                   Recycle Bin, clipboard
  watch.rs         Watch folders -> reload the UI
frontend/        UI (HTML/CSS/JS, three.js for the 3D viewer)
  renderer.js      Library, detail pane, commands
  shell.js         App frame: title bar, menus, dialogs, keyboard
  fl-api.js        Bridge window.fl -> Rust (Tauri invoke)
addin/           Fusion add-in "FusionLauncherBridge" (Python, as Fusion only allows Python/C++)
installer/       NSIS installer
build-windows.sh Builds the Windows version including the installer
```

## Building

On Linux (Ubuntu 24.04), targeting Windows:

```
sudo apt install gcc-mingw-w64-x86-64-posix g++-mingw-w64-x86-64-posix nsis
rustup target add x86_64-pc-windows-gnu
./build-windows.sh
```

Output in `dist/`:
- `Fusion-Launcher-Setup-<version>.exe`: installer
- `portable/Fusion Launcher.exe`: runs without installation (the add-in then has to be
  added to Fusion manually)

Building directly on Windows also works: install Rust (MSVC), then run
`cargo build --release -p fusion-launcher`.

## What the installer does

- Installs per user to `%LOCALAPPDATA%\Programs\Fusion Launcher` (no admin rights needed)
- Creates Start menu and desktop shortcuts
- Installs the Fusion add-in to `%APPDATA%\Autodesk\Autodesk Fusion 360\API\AddIns\FusionLauncherBridge`
- Checks for the Microsoft WebView2 runtime and installs it if needed
- Replaces an existing version 1.x; settings and designs are kept
- Uninstall via "Settings > Apps"

## Data

- Settings, token, log: `%APPDATA%\FusionLauncher`
- Previews and older versions: hidden `.fusionlauncher` folders next to the designs
- STL exports: `<project>\stl\<model>\<project>.stl`, or `<project>_<body>.stl` for multiple bodies

## Legal

© Fusion Launcher. All rights reserved. The source code is publicly viewable but is not
released under an open-source license. `frontend/vendor/three` is three.js, licensed under the
MIT License (see `frontend/vendor/three/LICENSE`).

Autodesk and Fusion are trademarks of Autodesk, Inc. This project is not affiliated with Autodesk.
