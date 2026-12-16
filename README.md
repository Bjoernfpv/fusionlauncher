# Fusion Launcher 2 (Rust / Tauri)

Local library for Autodesk Fusion designs: previews, one-click opening in Fusion,
STL export per body, and projects with `f3d` and `stl` folders.

**Download and info: [fusionlauncher.volarix.ch](https://fusionlauncher.volarix.ch)**
The installer is also available under [Releases](../../releases/latest).

Requirements: Windows 10 or 11 (64-bit) and Autodesk Fusion installed.

The app and the installer are available in English and German. The website is in German.

## Usage

- Right-clicking designs, files, projects and "In progress" opens a custom menu
- Deleting always moves items to the Windows Recycle Bin. Files that are open in Fusion
  cannot be deleted or renamed
- Copied files and projects can be pasted in Windows Explorer, and vice versa
- Drag files into the window, or drag designs onto a project to move them (Ctrl copies)
- Search looks in names, projects, tags and notes. `tag:arm` and `status:done` search specifically

| Key | Command |
| --- | --- |
| Enter | Open |
| Delete / F2 | Delete / Rename |
| Ctrl+C / Ctrl+V / Ctrl+D | Copy / Paste / Duplicate |
| Ctrl+Shift+C | Copy path |
| Ctrl+E / Ctrl+P | Export bodies as STL / Open in slicer |
| Ctrl+A, Ctrl+click, Shift+click | Select several files |
| F11 | 3D view in full screen (0 to 6: standard views) |
| Ctrl+N / Ctrl+Shift+N | New design / New project |
| Ctrl+F / F5 / Ctrl+, | Search / Refresh / Settings |

Version 2 replaces the Electron version 1.x. The program logic is now written in Rust. The
installer is about 4 MB instead of 150 MB, and the app uses much less memory and starts faster.

## Structure

```
core/            Rust core without UI, testable with `cargo test -p fl-core`
  settings.rs      Settings (%APPDATA%\FusionLauncher\launcher-settings.json)
  library.rs       Scan working folders, projects, STL folders, preview status
  ops.rs           Delete, rename, copy, paste, move
  export.rs        Place STL exports without overwriting foreign files
  versions.rs      Older versions: list, name, restore
  info.rs          Favorites, status, tags, notes, print log
  archive.rs       Projects as ZIP
  templates.rs     Project templates
  storage.rs       Disk usage and duplicates
  slicer.rs        Find installed slicers
  update.rs        Version check against the download website
  bridge.rs        HTTP connection to the Fusion add-in (127.0.0.1:47890, token)
  fusion.rs        Locate Fusion (setting, shortcut, webdeploy)
src-tauri/       The app
  main.rs          Startup, window, single instance
  commands.rs      Commands for the UI (window.fl.*)
  platform.rs      Windows API: read .lnk, bring Fusion to the front, Explorer,
                   Recycle Bin, clipboard
  watch.rs         Watch folders -> reload the UI
  update.rs        Download and verify updates
  tray.rs          Notification area icon
  logfile.rs       Log file and error report
frontend/        UI (HTML/CSS/JS, three.js for the 3D viewer)
  renderer.js      Library, detail pane, commands
  app.js           Shared state and helpers
  viewer.js        3D viewer (views, wireframe, measuring, section, comparison)
  topology.js      Finds corners, edges, faces and holes for measuring
  viewpane.js      Controls of the 3D viewer
  versions.js, exports.js, settings.js, dnd.js
  i18n.js, lang-en.js  German source texts and their English version
  shell.js         App frame: title bar, menus, dialogs, keyboard
  fl-api.js        Bridge window.fl -> Rust (Tauri invoke)
addin/           Fusion add-in "FusionLauncherBridge" (Python, as Fusion only allows Python/C++)
installer/       NSIS installer
tests/           Checks for the add-in and the translations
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
- Registers for "Open with" on .f3d files (the default program is not changed)
- Uninstall via "Settings > Apps"

## Data

- Settings, token, log: `%APPDATA%\FusionLauncher`
- Templates: `%APPDATA%\FusionLauncher\templates`
- Previews, older versions, tags, notes and print log: hidden `.fusionlauncher` folders next to the designs
- Versions kept: the latest 10, plus one per day (30 days) and one per week (1 year); named versions forever
- Plans, pictures, G-code: `<project>\files`
- STL exports (file name is configurable): `<project>\stl\<model>\<project>.stl`, or `<project>_<body>.stl` for multiple bodies

## Legal

© Fusion Launcher. All rights reserved. The source code is publicly viewable but is not
released under an open-source license. `frontend/vendor/three` is three.js, licensed under the
MIT License (see `frontend/vendor/three/LICENSE`).

Autodesk and Fusion are trademarks of Autodesk, Inc. This project is not affiliated with Autodesk.
