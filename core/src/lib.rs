//! Fusion Launcher – Kernlogik ohne Oberfläche.
//!
//! Alles, was hier liegt, ist reines Rust und unter jedem Betriebssystem
//! testbar. Die Tauri-App (`src-tauri`) ruft diese Funktionen auf und
//! kümmert sich nur noch um Fenster, Dialoge und Windows-Spezialitäten.

pub mod bridge;
pub mod fusion;
pub mod library;
pub mod ops;
pub mod settings;

/// Ordner der versteckten Vorschau-/Versionsdaten neben den .f3d-Dateien.
pub const SIDECAR: &str = ".fusionlauncher";
/// Unterordner eines Projekts für Designs.
pub const F3D_DIR: &str = "f3d";
/// Unterordner eines Projekts für exportierte Netze.
pub const STL_DIR: &str = "stl";
