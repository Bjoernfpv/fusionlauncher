//! Eigene Angaben zu einem Design: Favorit, Status, Tags, Notiz, Druckprotokoll.
//! Liegen als `info.json` im versteckten Ordner neben dem Design und wandern
//! darum beim Umbenennen, Verschieben und Exportieren mit.

use crate::lang::t;
use crate::library::{has_ext, sidecar_for};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const INFO_FILE: &str = "info.json";
pub const PRINTS_DIR: &str = "prints";
pub const STATUSES: &[&str] = &["", "draft", "ready", "done"];

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Print {
    pub id: String,
    /// Datum als `JJJJ-MM-TT`
    pub date: String,
    pub material: String,
    pub settings: String,
    /// ok | partial | failed
    pub result: String,
    pub note: String,
    /// Dateiname im Ordner `prints`
    pub photo: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Info {
    pub favorite: bool,
    pub status: String,
    pub tags: Vec<String>,
    pub note: String,
    /// Zeitpunkt des letzten Öffnens (ms seit 1970)
    pub last_opened: f64,
    pub prints: Vec<Print>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Schreibt erst daneben und tauscht dann aus, damit nie eine halbe Datei liegen bleibt.
pub(crate) fn write_atomic(file: &Path, text: &str) -> Result<(), String> {
    let dir = file.parent().ok_or("Pfad")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, text).and_then(|_| fs::rename(&tmp, file)).map_err(|e| e.to_string())
}

pub fn read(design: &Path) -> Info {
    fs::read_to_string(sidecar_for(design).join(INFO_FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn write(design: &Path, info: &Info) -> Result<(), String> {
    write_atomic(&sidecar_for(design).join(INFO_FILE), &serde_json::to_string_pretty(info).unwrap_or_default())
}

/// Übernimmt die Felder aus `patch`. Tags werden bereinigt und ohne Doppelte abgelegt.
pub fn patch(design: &Path, patch: &Value) -> Result<Info, String> {
    if !has_ext(design, "f3d") || !design.is_file() {
        return Err(t("Das Design gibt es nicht mehr.", "The design no longer exists.").into());
    }
    let file = sidecar_for(design).join(INFO_FILE);
    // eine beschädigte Datei nicht stillschweigend mit leeren Angaben überschreiben
    if let Ok(s) = fs::read_to_string(&file) {
        if serde_json::from_str::<Info>(&s).is_err() {
            let _ = fs::rename(&file, file.with_extension("defekt.json"));
        }
    }
    let mut cur = serde_json::to_value(read(design)).unwrap_or_default();
    if let (Value::Object(c), Value::Object(p)) = (&mut cur, patch) {
        for (k, v) in p {
            c.insert(k.clone(), v.clone());
        }
    }
    let mut info: Info = serde_json::from_value(cur).map_err(|e| e.to_string())?;
    if !STATUSES.contains(&info.status.as_str()) {
        info.status.clear();
    }
    let mut seen: Vec<String> = vec![];
    info.tags = info
        .tags
        .iter()
        .map(|x| x.trim().trim_start_matches('#').to_string())
        .filter(|x| !x.is_empty() && !seen.contains(&x.to_lowercase()) && { seen.push(x.to_lowercase()); true })
        .collect();
    write(design, &info)?;
    Ok(info)
}

/// Übernimmt ein Foto ins Druckprotokoll und liefert den Dateinamen.
pub fn add_photo(design: &Path, photo: &Path, id: &str) -> Result<String, String> {
    let ext = photo.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !["jpg", "jpeg", "png", "webp"].contains(&ext.as_str()) || !id.chars().all(|c| c.is_ascii_alphanumeric()) || id.is_empty() {
        return Err(t("Nur Fotos als JPG, PNG oder WebP.", "Only JPG, PNG or WebP photos.").into());
    }
    let dir = sidecar_for(design).join(PRINTS_DIR);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("{id}.{ext}");
    fs::copy(photo, dir.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Pfad eines Fotos, nur wenn es wirklich im Ordner `prints` liegt.
pub fn photo_path(design: &Path, name: &str) -> Option<PathBuf> {
    let bad = name.is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.');
    let p = sidecar_for(design).join(PRINTS_DIR).join(name);
    (!bad && p.is_file()).then_some(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn patch_keeps_rest_and_cleans_tags() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("Teil.f3d");
        assert!(patch(&f, &json!({})).is_err());
        fs::write(&f, "x").unwrap();
        patch(&f, &json!({"note":"M3 Schrauben","zukunft":1})).unwrap();
        let i = patch(&f, &json!({"tags":["#Arm"," arm ","PETG",""],"status":"quatsch"})).unwrap();
        assert_eq!(i.tags, vec!["Arm", "PETG"]);
        assert_eq!((i.note.as_str(), i.status.as_str()), ("M3 Schrauben", ""));
        assert_eq!(read(&f).extra["zukunft"], 1);
        // defekte Datei wird aufgehoben, nicht überschrieben
        let file = sidecar_for(&f).join(INFO_FILE);
        fs::write(&file, "{kaputt").unwrap();
        patch(&f, &json!({"favorite":true})).unwrap();
        assert_eq!(fs::read_to_string(file.with_extension("defekt.json")).unwrap(), "{kaputt");
    }

    #[test]
    fn photos_stay_in_their_folder() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("Teil.f3d");
        let p = d.path().join("IMG.JPG");
        fs::write(&f, "x").unwrap();
        fs::write(&p, "bild").unwrap();
        assert_eq!(add_photo(&f, &p, "a1").unwrap(), "a1.jpg");
        assert!(photo_path(&f, "a1.jpg").is_some());
        assert!(photo_path(&f, "../info.json").is_none() && photo_path(&f, "..\\x").is_none());
        assert!(add_photo(&f, &p, "../x").is_err() && add_photo(&f, &f, "b").is_err());
    }
}
