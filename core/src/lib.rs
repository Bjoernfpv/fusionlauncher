//! Fusion Launcher – Kernlogik ohne Oberfläche.
//!
//! Alles, was hier liegt, ist reines Rust und unter jedem Betriebssystem
//! testbar. Die Tauri-App (`src-tauri`) ruft diese Funktionen auf und
//! kümmert sich nur noch um Fenster, Dialoge und Windows-Spezialitäten.

pub mod archive;
pub mod bridge;
pub mod export;
pub mod fusion;
pub mod info;
pub mod lang;
pub mod library;
pub mod ops;
pub mod settings;
pub mod slicer;
pub mod storage;
pub mod templates;
pub mod update;
pub mod versions;

/// Ordner der versteckten Vorschau-/Versionsdaten neben den .f3d-Dateien.
pub const SIDECAR: &str = ".fusionlauncher";
/// Unterordner eines Projekts für Designs.
pub const F3D_DIR: &str = "f3d";
/// Unterordner eines Projekts für exportierte Netze.
pub const STL_DIR: &str = "stl";
/// Unterordner eines Projekts für Pläne, Bilder, G-Code und Ähnliches.
pub const FILES_DIR: &str = "files";
