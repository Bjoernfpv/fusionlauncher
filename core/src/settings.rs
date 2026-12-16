//! Einstellungen in `%APPDATA%\FusionLauncher\launcher-settings.json`.
//! Gleiches Format wie die frühere Electron-Version – bestehende
//! Einstellungen werden übernommen.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const SETTINGS_FILE: &str = "launcher-settings.json";
pub const TOKEN_FILE: &str = "bridge-token";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub folders: Vec<String>,
    #[serde(default = "default_quality")]
    pub stl_quality: String,
    #[serde(default)]
    pub fusion_path: String,
    /// Unbekannte Felder bleiben beim Speichern erhalten.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn default_quality() -> String {
    "medium".into()
}

impl Default for Settings {
    fn default() -> Self {
        Self { folders: vec![], stl_quality: default_quality(), fusion_path: String::new(), extra: Map::new() }
    }
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(shared_dir: impl Into<PathBuf>) -> Self {
        Self { dir: shared_dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn file(&self) -> PathBuf {
        self.dir.join(SETTINGS_FILE)
    }

    pub fn exists(&self) -> bool {
        self.file().exists()
    }

    pub fn read(&self) -> Settings {
        fs::read_to_string(self.file())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn write(&self, s: &Settings) -> std::io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let tmp = self.dir.join(format!("{SETTINGS_FILE}.tmp"));
        fs::write(&tmp, serde_json::to_string_pretty(s).unwrap_or_default())?;
        fs::rename(tmp, self.file())
    }

    /// Übernimmt die Felder aus `patch` (wie `{...alt, ...patch}` in JS).
    pub fn patch(&self, patch: &Value) -> std::io::Result<Settings> {
        let mut cur = serde_json::to_value(self.read()).unwrap_or(Value::Object(Map::new()));
        if let (Value::Object(c), Value::Object(p)) = (&mut cur, patch) {
            for (k, v) in p {
                c.insert(k.clone(), v.clone());
            }
        }
        let s: Settings = serde_json::from_value(cur).unwrap_or_default();
        self.write(&s)?;
        Ok(s)
    }

    pub fn add_folder(&self, folder: &str) -> std::io::Result<Settings> {
        let mut s = self.read();
        if !s.folders.iter().any(|f| f == folder) {
            s.folders.push(folder.to_string());
        }
        self.write(&s)?;
        Ok(s)
    }

    pub fn remove_folder(&self, folder: &str) -> std::io::Result<Settings> {
        let mut s = self.read();
        s.folders.retain(|f| f != folder);
        self.write(&s)?;
        Ok(s)
    }

    /// Erster Start: Arbeitsordner anlegen und als einzige Bibliothek eintragen.
    pub fn ensure_first_run(&self, default_work_dir: &Path) -> std::io::Result<()> {
        if self.exists() {
            return Ok(());
        }
        let _ = fs::create_dir_all(default_work_dir);
        let mut s = Settings::default();
        if default_work_dir.is_dir() {
            s.folders.push(default_work_dir.to_string_lossy().into_owned());
        }
        self.write(&s)
    }

    pub fn token(&self) -> String {
        fs::read_to_string(self.dir.join(TOKEN_FILE)).map(|t| t.trim().to_string()).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn roundtrip_keeps_unknown_fields_and_patches() {
        let d = tempfile::tempdir().unwrap();
        fs::write(
            d.path().join(SETTINGS_FILE),
            r#"{"folders":["C:\\A"],"stlQuality":"high","fusionPath":"","zukunft":42}"#,
        )
        .unwrap();
        let st = Store::new(d.path());
        let s = st.read();
        assert_eq!(s.folders, vec!["C:\\A"]);
        assert_eq!(s.stl_quality, "high");
        let s = st.patch(&json!({"stlQuality":"low"})).unwrap();
        assert_eq!(s.stl_quality, "low");
        let raw: Value = serde_json::from_str(&fs::read_to_string(d.path().join(SETTINGS_FILE)).unwrap()).unwrap();
        assert_eq!(raw["zukunft"], 42);
        assert_eq!(raw["folders"][0], "C:\\A");
    }

    #[test]
    fn folders_add_remove_and_first_run() {
        let d = tempfile::tempdir().unwrap();
        let st = Store::new(d.path().join("cfg"));
        let work = d.path().join("Dokumente").join("Fusion Launcher");
        st.ensure_first_run(&work).unwrap();
        assert!(work.is_dir());
        assert_eq!(st.read().folders.len(), 1);
        st.ensure_first_run(&d.path().join("anders")).unwrap(); // zweiter Start ändert nichts
        assert_eq!(st.read().folders.len(), 1);
        st.add_folder("X").unwrap();
        st.add_folder("X").unwrap();
        assert_eq!(st.read().folders.len(), 2);
        st.remove_folder("X").unwrap();
        assert_eq!(st.read().folders.len(), 1);
        assert_eq!(st.read().stl_quality, "medium");
    }
}
