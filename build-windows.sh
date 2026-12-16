#!/usr/bin/env bash
# =====================================================================
#  Fusion Launcher 2 – Windows-Build von Linux aus (Ubuntu 24.04)
#
#  Voraussetzungen (einmalig):
#    sudo apt install gcc-mingw-w64-x86-64-posix g++-mingw-w64-x86-64-posix nsis
#    rustup target add x86_64-pc-windows-gnu
#
#  Ergebnis: dist/Fusion-Launcher-Setup-<Version>.exe
#            dist/portable/Fusion Launcher.exe  (läuft auch ohne Installation)
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")"

VERSION=$(grep -m1 '^version' Cargo.toml | cut -d'"' -f2)
TARGET=x86_64-pc-windows-gnu

echo "==> Tests der Kernlogik"
cargo test -p fl-core --quiet
python3 tests/test_addin.py
node tests/check_i18n.mjs
node --experimental-default-type=module tests/test_topology.mjs

echo "==> Kompilieren ($TARGET, $VERSION)"
# CARGO_FLAGS: z.B. "-Zbuild-std=std,panic_unwind", wenn rustup das Windows-Ziel nicht laden kann
cargo build --release --target "$TARGET" -p fusion-launcher ${CARGO_FLAGS:-}

STAGE=target/installer-stage
rm -rf "$STAGE" dist/portable
mkdir -p "$STAGE/app" "$STAGE/addin" dist/portable
cp "target/$TARGET/release/fusion-launcher.exe" "$STAGE/app/Fusion Launcher.exe"
# Nur nötig, falls der Build die WebView2-Ladebibliothek dynamisch braucht
for dll in $(find target/$TARGET/release -maxdepth 3 -name WebView2Loader.dll 2>/dev/null | head -1); do
  cp "$dll" "$STAGE/app/"
done
cp addin/FusionLauncherBridge/FusionLauncherBridge.py addin/FusionLauncherBridge/FusionLauncherBridge.manifest "$STAGE/addin/"
cp "$STAGE"/app/* dist/portable/

echo "==> Installer"
makensis -V2 -DVERSION="$VERSION" -DSRC="$(realpath "$STAGE")" -DOUTDIR="$(realpath dist)" installer/FusionLauncher.nsi

ls -la dist
