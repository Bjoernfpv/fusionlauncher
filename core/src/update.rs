//! Updates vom eigenen Server. Die Download-Website meldet unter `api/info` selbst,
//! welche Setup-Datei im Ordner `downloads` liegt (Version, Grösse, Prüfsumme).
//! Das Herunterladen selbst macht die App.

use crate::lang::t;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const BASE: &str = "https://fusionlauncher.volarix.ch/";
pub const MANIFEST: &str = "https://fusionlauncher.volarix.ch/api/info";
pub const MAX_SIZE: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Latest {
    pub version: String,
    /// Dateiname der Setup-Datei im Ordner `downloads` des Servers
    pub file: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub notes: HashMap<String, String>,
}

fn parts(v: &str) -> Option<Vec<u64>> {
    let p: Option<Vec<u64>> = v.trim().split('.').map(|x| x.parse().ok()).collect();
    p.filter(|p| (1..=4).contains(&p.len()))
}

pub fn is_newer(new: &str, cur: &str) -> bool {
    match (parts(new), parts(cur)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

/// Prüft die Angaben, bevor irgendetwas geladen wird. Die Adresse wird immer
/// aus dem festen Servernamen gebildet, die Antwort kann sie nicht ändern.
pub fn parse(text: &str) -> Result<Latest, String> {
    let bad = || t("Auf dem Update-Server liegt keine gültige Version.", "The update server has no valid version.").to_string();
    let l: Latest = serde_json::from_str(text).map_err(|_| bad())?;
    let name_ok = l.file.ends_with(".exe")
        && l.file.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        && !l.file.starts_with('.')
        && !l.file.contains("..");
    let hash_ok = l.sha256.len() == 64 && l.sha256.chars().all(|c| c.is_ascii_hexdigit());
    if !name_ok || !hash_ok || parts(&l.version).is_none() || l.size == 0 || l.size > MAX_SIZE {
        return Err(bad());
    }
    Ok(l)
}

pub fn url(l: &Latest) -> String {
    format!("{BASE}downloads/{}", l.file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert!(is_newer("2.2.0", "2.1.0") && is_newer("2.10.0", "2.9.9") && is_newer("3.0", "2.99.1"));
        assert!(!is_newer("2.2.0", "2.2.0") && !is_newer("2.1.9", "2.2.0") && !is_newer("neu", "2.2.0"));
    }

    #[test]
    fn manifest_checks() {
        let mk = |file: &str, sha: &str| format!(r#"{{"version":"2.3.0","file":"{file}","size":5,"sha256":"{sha}"}}"#);
        let ok = "a".repeat(64);
        // so antwortet die Website wirklich
        let site = format!(r#"{{"available":true,"date":"2026-12-15","downloads":3,"file":"Fusion-Launcher-Setup-2.1.0.exe","sha256":"{ok}","size":3833442,"url":"downloads/x.exe","version":"2.1.0"}}"#);
        assert_eq!(parse(&site).unwrap().version, "2.1.0");
        assert!(parse(r#"{"available":false,"downloads":3}"#).is_err());
        let l = parse(&mk("Fusion-Launcher-Setup-2.3.0.exe", &ok)).unwrap();
        assert_eq!(url(&l), "https://fusionlauncher.volarix.ch/downloads/Fusion-Launcher-Setup-2.3.0.exe");
        for (f, h) in [("../x.exe", &ok), ("//boese.ch/x.exe", &ok), ("x.bat", &ok), ("x.exe", &"zz".to_string())] {
            assert!(parse(&mk(f, h)).is_err());
        }
        assert!(parse("<html>").is_err());
    }
}
