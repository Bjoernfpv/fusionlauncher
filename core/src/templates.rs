//! Projektvorlagen: ein Ordner je Vorlage in `%APPDATA%\FusionLauncher\templates`.

use crate::lang::t;
use crate::library::{clean_name, create_project, has_ext, is_hidden};
use crate::ops::check_project;
use std::fs;
use std::path::{Path, PathBuf};

type R<T> = Result<T, String>;

pub fn list(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().map(|f| f.is_dir()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !is_hidden(n))
        .collect();
    v.sort_by_key(|n| n.to_lowercase());
    v
}

/// Kopiert ohne versteckte Ordner (Vorschau, Versionen) und ohne Exporte.
fn copy(from: &Path, to: &Path, project: Option<&str>) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let mut name = e.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        if let Some(p) = project {
            name = name.replace("{projekt}", p).replace("{project}", p);
        }
        let ft = e.file_type()?;
        if ft.is_dir() {
            copy(&e.path(), &to.join(name), project)?;
        } else if ft.is_file() && !has_ext(&e.path(), "stl") {
            fs::copy(e.path(), to.join(name))?;
        }
    }
    Ok(())
}

pub fn save(dir: &Path, project: &Path, name: &str, folders: &[String]) -> R<()> {
    check_project(project, folders)?;
    let n = clean_name(name);
    if n.is_empty() || is_hidden(&n) {
        return Err(t("Bitte einen gültigen Namen eingeben.", "Please enter a valid name.").into());
    }
    let to = dir.join(n);
    if to.exists() {
        return Err(t("Eine Vorlage mit diesem Namen gibt es schon.", "A template with this name already exists.").into());
    }
    copy(project, &to, None).map_err(|e| e.to_string())
}

pub fn path(dir: &Path, name: &str) -> R<PathBuf> {
    list(dir)
        .iter()
        .any(|x| x == name)
        .then(|| dir.join(name))
        .ok_or_else(|| t("Diese Vorlage gibt es nicht mehr.", "This template no longer exists.").into())
}

/// Neues Projekt, auf Wunsch aus einer Vorlage. `{projekt}` in Dateinamen wird ersetzt.
pub fn create(dir: &Path, root: &Path, name: &str, template: &str) -> R<(String, PathBuf)> {
    let tpl = if template.is_empty() { None } else { Some(path(dir, template)?) };
    let (n, p) = create_project(root, name)?;
    if let Some(tp) = tpl {
        copy(&tp, &p, Some(&n)).map_err(|e| e.to_string())?;
    }
    Ok((n, p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_and_use() {
        let d = tempfile::tempdir().unwrap();
        let (lib, tp) = (d.path().join("lib"), d.path().join("tpl"));
        for f in ["P/f3d/{projekt}_Gehäuse.f3d", "P/f3d/.fusionlauncher/x/a", "P/stl/x/a.stl", "P/files/plan.pdf"] {
            let f = lib.join(f);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, "x").unwrap();
        }
        let f = vec![lib.to_string_lossy().into_owned()];
        save(&tp, &lib.join("P"), "Gehäuse", &f).unwrap();
        assert!(save(&tp, &lib.join("P"), "Gehäuse", &f).is_err());
        assert_eq!(list(&tp), ["Gehäuse"]);
        let (_, p) = create(&tp, &lib, "Neu", "Gehäuse").unwrap();
        assert!(p.join("f3d/Neu_Gehäuse.f3d").is_file() && p.join("files/plan.pdf").is_file());
        assert!(!p.join("f3d/.fusionlauncher").exists() && !p.join("stl/x/a.stl").exists());
        assert!(create(&tp, &lib, "Neu2", "../lib/P").is_err() && !lib.join("Neu2").exists());
        assert!(create(&tp, &lib, "Leer", "").unwrap().1.is_dir());
    }
}
