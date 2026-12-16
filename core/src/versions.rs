//! Ältere Versionen eines Designs (`.fusionlauncher\<Name>\history`).
//!
//! Das Add-in legt sie beim Zurückschreiben an und räumt alte auf. Versionen
//! mit einem Namen (versions.json) räumt es nie auf.

use crate::info::write_atomic;
use crate::lang::t;
use crate::library::{has_ext, s, sidecar_for, stem};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

type R<T> = Result<T, String>;

const LABELS: &str = "versions.json";
const PREVIEW_FILES: &[&str] = &["thumb.png", "preview.stl", "bodies.json"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub path: String,
    pub file: String,
    /// `JJJJMMTT-HHMMSS` aus dem Dateinamen (Ortszeit), sonst leer
    pub stamp: String,
    pub mtime: f64,
    pub size: u64,
    pub label: String,
    pub thumb: Option<String>,
    pub preview: Option<String>,
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}

fn history(design: &Path) -> PathBuf {
    sidecar_for(design).join("history")
}

fn labels(design: &Path) -> Map<String, Value> {
    fs::read_to_string(history(design).join(LABELS))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// Zeitstempel am Ende des Namens: `Rahmen_20261216-083000`
fn stamp_of(name: &str) -> String {
    let b = name.as_bytes();
    if b.len() < 15 || !name.is_char_boundary(b.len() - 15) {
        return String::new();
    }
    let x = &name[b.len() - 15..];
    let ok = x.bytes().enumerate().all(|(i, c)| if i == 8 { c == b'-' } else { c.is_ascii_digit() });
    if ok { x.into() } else { String::new() }
}

pub fn list(design: &Path) -> Vec<Version> {
    let lab = labels(design);
    let mut v: Vec<Version> = fs::read_dir(history(design))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| has_ext(&e.path(), "f3d") && !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| {
            let p = e.path();
            let md = e.metadata().ok()?;
            let file = e.file_name().to_string_lossy().into_owned();
            let sc = sidecar_for(&p);
            let opt = |n: &str| sc.join(n).is_file().then(|| s(&sc.join(n)));
            Some(Version {
                stamp: stamp_of(&stem(&p)),
                mtime: crate::library::mtime_ms(&md),
                size: md.len(),
                label: lab.get(&file).and_then(|x| x["label"].as_str()).unwrap_or("").into(),
                thumb: opt("thumb.png"),
                preview: opt("preview.stl"),
                path: s(&p),
                file,
            })
        })
        .collect();
    v.sort_by(|a, b| b.stamp.cmp(&a.stamp).then_with(|| b.file.cmp(&a.file)));
    v
}

/// Version nur annehmen, wenn sie direkt im Versionsordner dieses Designs liegt.
fn checked(design: &Path, file: &str) -> R<PathBuf> {
    let p = history(design).join(file);
    if file.contains(['/', '\\', ':']) || file.starts_with('.') || !has_ext(&p, "f3d") || !p.is_file() {
        return Err(t("Diese Version gibt es nicht mehr.", "This version no longer exists.").into());
    }
    Ok(p)
}

/// Namen vergeben. Ein leerer Name entfernt ihn wieder.
pub fn set_label(design: &Path, file: &str, label: &str) -> R<()> {
    checked(design, file)?;
    let mut m = labels(design);
    if label.trim().is_empty() {
        m.remove(file);
    } else {
        m.insert(file.into(), json!({ "label": label.trim() }));
    }
    write_atomic(&history(design).join(LABELS), &serde_json::to_string_pretty(&m).unwrap_or_default())
}

/// Aktuellen Stand als Version ablegen. `stamp` = Ortszeit `JJJJMMTT-HHMMSS`.
pub fn snapshot(design: &Path, stamp: &str, label: &str) -> R<String> {
    if stamp_of(stamp) != stamp || stamp.is_empty() {
        return Err("Zeitstempel".into());
    }
    if !has_ext(design, "f3d") || !design.is_file() {
        return Err(t("Das Design gibt es nicht mehr.", "The design no longer exists.").into());
    }
    let dir = history(design);
    fs::create_dir_all(&dir).map_err(io)?;
    let st = stem(design);
    let mut to = dir.join(format!("{st}_{stamp}.f3d"));
    let mut i = 2;
    while to.exists() {
        to = dir.join(format!("{st}_{i}_{stamp}.f3d"));
        i += 1;
    }
    let tmp = to.with_extension("tmp");
    fs::copy(design, &tmp).map_err(io)?;
    fs::rename(&tmp, &to).map_err(io)?;
    copy_preview(&sidecar_for(design), &sidecar_for(&to));
    let name = to.file_name().unwrap_or_default().to_string_lossy().into_owned();
    if !label.trim().is_empty() {
        set_label(design, &name, label)?;
    }
    Ok(name)
}

fn copy_preview(from: &Path, to: &Path) {
    for n in PREVIEW_FILES {
        if from.join(n).is_file() && fs::create_dir_all(to).is_ok() {
            let _ = fs::copy(from.join(n), to.join(n));
        }
    }
}

/// Stellt eine ältere Version wieder her. Der jetzige Stand wird vorher selbst
/// als Version abgelegt, es geht also nichts verloren.
pub fn restore(design: &Path, file: &str, stamp: &str) -> R<()> {
    let src = checked(design, file)?;
    snapshot(design, stamp, "")?;
    let tmp = design.with_file_name(format!(".~{}.flrestore", stem(design)));
    fs::copy(&src, &tmp).map_err(io)?;
    // gilt als neu geändert, damit «STL veraltet» stimmt
    let now = SystemTime::now();
    fs::File::options().write(true).open(&tmp).and_then(|f| f.set_modified(now)).map_err(io)?;
    if let Err(e) = fs::rename(&tmp, design) {
        let _ = fs::remove_file(&tmp);
        return Err(io(e));
    }
    // Vorschau der Version übernehmen, sonst die alte als veraltet stehen lassen
    let (from, to) = (sidecar_for(&src), sidecar_for(design));
    let _ = fs::remove_file(to.join("meta.json"));
    if from.join("preview.stl").is_file() {
        let _ = fs::remove_file(to.join("bodies.json"));
        copy_preview(&from, &to);
        if let Ok(md) = fs::metadata(design) {
            let secs = md.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64());
            let mut meta = json!({ "sourceSize": md.len(), "sourceMtime": secs });
            // Kennzahlen der Version, damit «STL veraltet» stimmt
            let old = fs::read_to_string(from.join("geometry.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
            if let Some(g) = old {
                meta["geometry"] = g;
            }
            let _ = write_atomic(&to.join("meta.json"), &meta.to_string());
        }
    }
    Ok(())
}

/// Was beim Löschen einer Version in den Papierkorb gehört.
pub fn plan_delete(design: &Path, file: &str) -> R<Vec<PathBuf>> {
    let p = checked(design, file)?;
    let sc = sidecar_for(&p);
    let mut v = vec![p];
    if sc.is_dir() {
        v.push(sc);
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_label_restore() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("Grösse.f3d");
        fs::write(&f, "eins").unwrap();
        let sc = sidecar_for(&f);
        fs::create_dir_all(&sc).unwrap();
        fs::write(sc.join("preview.stl"), "v1").unwrap();
        let a = snapshot(&f, "20261215-100000", "gedruckt, passt").unwrap();
        assert_eq!(a, "Grösse_20261215-100000.f3d");

        fs::write(&f, "zwei").unwrap();
        fs::write(sc.join("preview.stl"), "v2").unwrap();
        restore(&f, &a, "20261216-100000").unwrap();
        assert_eq!(fs::read_to_string(&f).unwrap(), "eins");
        assert_eq!(fs::read_to_string(sc.join("preview.stl")).unwrap(), "v1");
        let l = list(&f);
        assert_eq!(l.len(), 2);
        assert_eq!((l[0].stamp.as_str(), l[1].label.as_str()), ("20261216-100000", "gedruckt, passt"));
        assert_eq!(fs::read_to_string(&l[0].path).unwrap(), "zwei");
        assert!(l[0].preview.is_some());
        // Vorschau gilt jetzt als aktuell
        let fi = crate::library::describe_file(&f, &d.path().to_string_lossy(), &[]).unwrap();
        assert!(!fi.preview_stale && fi.history == 2);

        // gleiche Sekunde überschreibt nichts
        assert_ne!(snapshot(&f, "20261215-100000", "").unwrap(), a);
        set_label(&f, &a, "").unwrap();
        assert!(list(&f).iter().all(|v| v.label.is_empty()));
        assert_eq!(plan_delete(&f, &a).unwrap().len(), 2);
        for bad in ["../x.f3d", "..\\x.f3d", "fehlt.f3d", "versions.json"] {
            assert!(restore(&f, bad, "20261216-110000").is_err(), "{bad}");
        }
        assert!(snapshot(&f, "../../x", "").is_err());
    }
}
