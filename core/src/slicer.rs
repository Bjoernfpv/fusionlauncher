//! Installierte Slicer finden.

use crate::library::{has_ext, s};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Slicer {
    pub name: String,
    pub path: String,
}

/// (Anzeigename, Ordnername beginnt mit, Programmdateien)
const KNOWN: &[(&str, &str, &[&str])] = &[
    ("Bambu Studio", "Bambu Studio", &["bambu-studio.exe"]),
    ("OrcaSlicer", "OrcaSlicer", &["orca-slicer.exe"]),
    ("PrusaSlicer", "PrusaSlicer", &["prusa-slicer.exe"]),
    ("Cura", "UltiMaker Cura", &["UltiMaker-Cura.exe", "Ultimaker-Cura.exe", "Cura.exe"]),
    ("Creality Print", "Creality Print", &["CrealityPrint.exe"]),
    ("ElegooSlicer", "ElegooSlicer", &["elegoo-slicer.exe"]),
    ("SuperSlicer", "SuperSlicer", &["superslicer.exe"]),
];

/// `bases`: Program Files und %LOCALAPPDATA%\Programs. Hersteller legen den
/// Slicer teils direkt dort ab, teils eine Ebene tiefer (Prusa3D, Creality).
pub fn find(bases: &[PathBuf]) -> Vec<Slicer> {
    let mut dirs: Vec<PathBuf> = vec![];
    for b in bases {
        for e in fs::read_dir(b).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if n == "prusa3d" || n == "creality" {
                dirs.extend(fs::read_dir(e.path()).into_iter().flatten().flatten().map(|x| x.path()));
            }
            dirs.push(e.path());
        }
    }
    // neuste Version zuerst: "UltiMaker Cura 5.10.0" vor "5.9.0"
    let ver = |p: &Path| -> Vec<u64> {
        let n = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        n.split(|c: char| !c.is_ascii_digit()).filter_map(|x| x.parse().ok()).collect()
    };
    dirs.sort_by_key(|d| std::cmp::Reverse(ver(d)));
    KNOWN
        .iter()
        .filter_map(|(name, start, exes)| {
            dirs.iter()
                .filter(|d| d.file_name().unwrap_or_default().to_string_lossy().to_lowercase().starts_with(&start.to_lowercase()))
                .flat_map(|d| exes.iter().map(move |x| d.join(x)))
                .find(|p| p.is_file())
                .map(|p| Slicer { name: name.to_string(), path: s(&p) })
        })
        .collect()
}

pub fn is_program(p: &Path) -> bool {
    p.is_absolute() && has_ext(p, "exe") && p.is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_newest() {
        let d = tempfile::tempdir().unwrap();
        for f in [
            "Bambu Studio/bambu-studio.exe", "Prusa3D/PrusaSlicer/prusa-slicer.exe",
            "UltiMaker Cura 5.9.0/UltiMaker-Cura.exe", "UltiMaker Cura 5.10.1/UltiMaker-Cura.exe", "OrcaSlicer/leer.txt",
        ] {
            let p = d.path().join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, "x").unwrap();
        }
        let v = find(&[d.path().to_path_buf(), d.path().join("fehlt")]);
        assert_eq!(v.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Bambu Studio", "PrusaSlicer", "Cura"]);
        assert!(v[2].path.contains("5.10.1"));
    }
}
