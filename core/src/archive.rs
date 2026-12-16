//! Projekte als ZIP weitergeben und wieder einlesen.

use crate::lang::t;
use crate::library::{clean_name, is_hidden, is_stl_dir, mtime_ms};
use crate::ops::{check_project, free_name};
use crate::SIDECAR;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

type R<T> = Result<T, String>;

const INFO: &str = "fusion-launcher.json";
/// Schutz gegen ZIP-Dateien, die sich beim Entpacken riesig aufblasen
const MAX_TOTAL: u64 = 50 * 1024 * 1024 * 1024;
const MAX_FILES: usize = 200_000;

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Head {
    name: String,
    /// Änderungszeiten (ms). ZIP selbst speichert sie zu ungenau.
    mtimes: BTreeMap<String, f64>,
}

fn e(x: impl std::fmt::Display) -> String {
    x.to_string()
}

fn walk(dir: &Path, rel: &str, versions: bool, out: &mut Vec<(PathBuf, String)>) -> io::Result<()> {
    for x in fs::read_dir(dir)? {
        let x = x?;
        let name = x.file_name().to_string_lossy().into_owned();
        let r = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        let ft = x.file_type()?;
        if ft.is_dir() {
            if name.starts_with(crate::export::TEMP_PREFIX) || (!versions && name == "history" && r.contains(SIDECAR)) {
                continue;
            }
            walk(&x.path(), &r, versions, out)?;
        } else if ft.is_file() && !name.starts_with(".~") {
            out.push((x.path(), r));
        }
    }
    Ok(())
}

/// Packt ein Projekt. Vorschau, Tags und Druckprotokoll sind immer dabei,
/// ältere Versionen nur auf Wunsch.
pub fn export_project(dir: &Path, to: &Path, versions: bool, folders: &[String]) -> R<()> {
    check_project(dir, folders)?;
    if to.starts_with(dir) {
        return Err(t("Bitte einen Ort ausserhalb des Projekts wählen.", "Please choose a location outside the project.").into());
    }
    let name = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let mut files = vec![];
    walk(dir, "", versions, &mut files).map_err(e)?;
    let tmp = to.with_extension("zip.tmp");
    let res = (|| -> R<()> {
        let mut z = ZipWriter::new(BufWriter::new(File::create(&tmp).map_err(e)?));
        let mut head = Head { name, ..Default::default() };
        for (p, rel) in &files {
            let md = fs::metadata(p).map_err(e)?;
            head.mtimes.insert(rel.clone(), mtime_ms(&md));
            // .f3d, Bilder und ZIP sind schon komprimiert
            let packed = p.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
            let method = if ["f3d", "f3z", "png", "jpg", "jpeg", "webp", "zip", "3mf", "pdf"].contains(&packed.as_str()) {
                CompressionMethod::Stored
            } else {
                CompressionMethod::Deflated
            };
            let o = SimpleFileOptions::default().compression_method(method).large_file(md.len() > u32::MAX as u64 - 1024);
            z.start_file(rel.as_str(), o).map_err(e)?;
            io::copy(&mut BufReader::new(File::open(p).map_err(e)?), &mut z).map_err(e)?;
        }
        z.start_file(INFO, SimpleFileOptions::default()).map_err(e)?;
        z.write_all(&serde_json::to_vec_pretty(&head).map_err(e)?).map_err(e)?;
        z.finish().map_err(e)?.flush().map_err(e)
    })();
    let res = res.and_then(|_| fs::rename(&tmp, to).map_err(e));
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res
}

/// Nur gewöhnliche Pfade innerhalb des Projekts, keine Laufwerke, kein `..`.
fn safe_rel(name: &str) -> Option<PathBuf> {
    if name.contains(['\\', ':', '\0']) || name.is_empty() {
        return None;
    }
    let p = PathBuf::from(name);
    p.components().all(|c| matches!(c, Component::Normal(_))).then_some(p)
}

/// Dateitypen, die in einem Projekt nichts verloren haben
fn is_program(p: &Path) -> bool {
    let x = p.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
    ["exe", "bat", "cmd", "com", "scr", "ps1", "vbs", "js", "jse", "wsf", "msi", "lnk", "url", "hta", "dll", "reg", "pif", "cpl"]
        .contains(&x.as_str())
}

/// Entpackt ein Projekt in einen neuen Ordner im Arbeitsordner und liefert diesen.
pub fn import_project(zip: &Path, root: &str, folders: &[String]) -> R<PathBuf> {
    if !folders.iter().any(|f| f == root) {
        return Err(t("Kein Arbeitsordner des Launchers.", "Not one of the launcher's work folders.").into());
    }
    let bad = || t("Das ist kein gültiges Projekt-ZIP.", "This is not a valid project ZIP.").to_string();
    let mut a = ZipArchive::new(BufReader::new(File::open(zip).map_err(e)?)).map_err(|_| bad())?;
    let mut head: Head = match a.by_name(INFO) {
        Ok(f) => {
            let mut s = String::new();
            f.take(64 * 1024 * 1024).read_to_string(&mut s).map_err(e)?;
            serde_json::from_str(&s).map_err(|_| bad())?
        }
        Err(_) => Head::default(),
    };
    let names: Vec<String> = a.file_names().map(String::from).collect();
    if names.len() > MAX_FILES || names.iter().any(|n| safe_rel(n.trim_end_matches('/')).is_none()) {
        return Err(bad());
    }
    if !names.iter().any(|n| n.to_lowercase().ends_with(".f3d") || n.to_lowercase().ends_with(".stl")) {
        return Err(t("In diesem ZIP sind keine Designs.", "This ZIP contains no designs.").into());
    }
    // ZIP von Hand gepackt: ein einzelner Hauptordner ist das Projekt
    let top = names[0].split('/').next().unwrap_or("").to_string();
    let single = head.name.is_empty() && names.iter().all(|n| n.starts_with(&format!("{top}/")));
    if head.name.is_empty() {
        head.name = if single { top.clone() } else { zip.file_stem().unwrap_or_default().to_string_lossy().into_owned() };
    }
    let mut name = clean_name(&head.name);
    if name.is_empty() || is_hidden(&name) || is_stl_dir(&name) {
        name = t("Importiertes Projekt", "Imported project").into();
    }
    let rootp = Path::new(root);
    let to = free_name(rootp, &name, "");
    let tmp = rootp.join(format!(".fl-import-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let res = (|| -> R<()> {
        fs::create_dir_all(&tmp).map_err(e)?;
        let mut total = 0u64;
        for i in 0..a.len() {
            let f = a.by_index(i).map_err(e)?;
            let full = f.name().to_string();
            let rel = if single { full.strip_prefix(&format!("{top}/")).unwrap_or("").to_string() } else { full };
            if f.is_dir() || rel.is_empty() || rel == INFO || f.is_symlink() {
                continue;
            }
            let Some(r) = safe_rel(&rel) else { return Err(bad()) };
            if is_program(&r) {
                continue;
            }
            let out = tmp.join(&r);
            if let Some(d) = out.parent() {
                fs::create_dir_all(d).map_err(e)?;
            }
            let mut w = File::create(&out).map_err(e)?;
            total += io::copy(&mut f.take(MAX_TOTAL - total), &mut w).map_err(e)?;
            if total >= MAX_TOTAL {
                return Err(bad());
            }
            if let Some(ms) = head.mtimes.get(&rel).filter(|m| m.is_finite() && **m >= 0.0 && **m < 1e14) {
                let _ = w.set_modified(UNIX_EPOCH + Duration::from_micros((ms * 1000.0) as u64));
            }
        }
        fs::rename(&tmp, &to).map_err(e)
    })();
    if res.is_err() {
        let _ = fs::remove_dir_all(&tmp);
    }
    res.map(|_| to)
}

/// Beliebige Texte/Dateien als ZIP (Fehlerbericht).
pub fn write_bundle(to: &Path, parts: &[(String, Vec<u8>)]) -> R<()> {
    let mut z = ZipWriter::new(File::create(to).map_err(e)?);
    for (n, b) in parts {
        z.start_file(n.as_str(), SimpleFileOptions::default()).map_err(e)?;
        z.write_all(b).map_err(e)?;
    }
    z.finish().map(|_| ()).map_err(e)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(p: &Path, s: &str) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, s).unwrap();
    }

    #[test]
    fn roundtrip() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path().join("lib");
        let p = r.join("Grösse");
        put(&p.join("f3d/Teil.f3d"), "design");
        put(&p.join("f3d/.fusionlauncher/Teil/info.json"), "{}");
        put(&p.join("f3d/.fusionlauncher/Teil/history/Teil_20260101-000000.f3d"), "alt");
        put(&p.join("stl/Teil/a.stl"), "netz");
        let t = UNIX_EPOCH + Duration::from_millis(1_700_000_000_123);
        File::options().write(true).open(p.join("f3d/Teil.f3d")).unwrap().set_modified(t).unwrap();
        let f = vec![r.to_string_lossy().into_owned()];
        let z = d.path().join("x.zip");
        export_project(&p, &z, false, &f).unwrap();
        let out = import_project(&z, &f[0], &f).unwrap();
        assert_eq!(out, r.join("Grösse - Kopie"));
        assert_eq!(fs::metadata(out.join("f3d/Teil.f3d")).unwrap().modified().unwrap(), t);
        assert!(out.join("stl/Teil/a.stl").is_file() && out.join("f3d/.fusionlauncher/Teil/info.json").is_file());
        assert!(!out.join("f3d/.fusionlauncher/Teil/history").exists() && !out.join(INFO).exists());
        export_project(&p, &z, true, &f).unwrap();
        assert!(import_project(&z, &f[0], &f).unwrap().join("f3d/.fusionlauncher/Teil/history/Teil_20260101-000000.f3d").is_file());
        assert!(export_project(&p, &p.join("x.zip"), true, &f).is_err());
        assert!(fs::read_dir(&r).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with('.')));
    }

    #[test]
    fn rejects_bad_zips() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path().join("lib");
        fs::create_dir_all(&r).unwrap();
        let f = vec![r.to_string_lossy().into_owned()];
        let z = d.path().join("boese.zip");
        for n in ["../aussen.f3d", "/abs.f3d", "a\\..\\..\\b.f3d", "C:/x.f3d", "x/../../y.f3d"] {
            write_bundle(&z, &[(n.into(), b"x".to_vec())]).unwrap();
            assert!(import_project(&z, &f[0], &f).is_err(), "{n}");
        }
        write_bundle(&z, &[("liesmich.txt".into(), b"x".to_vec())]).unwrap();
        assert!(import_project(&z, &f[0], &f).is_err());
        fs::write(&z, "kein zip").unwrap();
        assert!(import_project(&z, &f[0], &f).is_err());
        // von Hand gepackt, mit Programm darin
        write_bundle(&z, &[("Neu/a.f3d".into(), b"x".to_vec()), ("Neu/virus.exe".into(), b"x".to_vec())]).unwrap();
        let p = import_project(&z, &f[0], &f).unwrap();
        assert_eq!(p, r.join("Neu"));
        assert!(p.join("a.f3d").is_file() && !p.join("virus.exe").exists());
        assert_eq!(fs::read_dir(&r).unwrap().count(), 1);
        assert!(!d.path().join("aussen.f3d").exists());
    }
}
