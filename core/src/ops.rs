//! Dateiaktionen in der Bibliothek: löschen, umbenennen, kopieren, einfügen.
//!
//! Alle Funktionen arbeiten nur innerhalb der eingetragenen Arbeitsordner.
//! Gelöscht wird hier nichts endgültig: `plan_delete_*` liefert die Liste der
//! Pfade, die App verschiebt sie anschliessend in den Papierkorb.

use crate::library::{
    clean_name, has_ext, is_hidden, is_stl_dir, library_root_of, norm, project_of, rel_parts, s, sidecar_for, stem,
    stl_dir_for,
};
use crate::{F3D_DIR, SIDECAR, STL_DIR};
use std::fs;
use std::path::{Component, Path, PathBuf};

type R<T> = Result<T, String>;

const OUTSIDE: &str = "Die Datei liegt nicht in einem Arbeitsordner des Launchers.";

fn io(e: std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => {
            "Zugriff verweigert. Ist die Datei oder der Ordner noch in einem anderen Programm geöffnet?".into()
        }
        _ => e.to_string(),
    }
}

fn no_tricks(p: &Path) -> bool {
    p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir))
}

// ------------------------------------------------------------------ Prüfungen
/// Design oder Netz innerhalb eines Arbeitsordners?
fn check_model<'a>(file: &Path, folders: &'a [String]) -> R<&'a String> {
    if !(has_ext(file, "f3d") || has_ext(file, "stl")) {
        return Err("Nur .f3d- und .stl-Dateien.".into());
    }
    let root = library_root_of(file, folders).filter(|_| no_tricks(file)).ok_or(OUTSIDE)?;
    if !file.is_file() {
        return Err("Die Datei gibt es nicht mehr.".into());
    }
    Ok(root)
}

/// Ein Projekt ist immer ein direkter Unterordner eines Arbeitsordners.
fn check_project<'a>(dir: &Path, folders: &'a [String]) -> R<&'a String> {
    let bad = || "Das ist kein Projektordner des Launchers.".to_string();
    if !no_tricks(dir) {
        return Err(bad());
    }
    let root = folders
        .iter()
        .find(|r| rel_parts(dir, Path::new(r)).map(|p| p.len() == 1).unwrap_or(false))
        .ok_or_else(bad)?;
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if is_hidden(&name) || is_stl_dir(&name) || !dir.is_dir() {
        return Err(bad());
    }
    Ok(root)
}

/// Ein Projekt, in dem ein anderer Arbeitsordner steckt, nicht löschen oder umbenennen.
fn no_nested_root(dir: &Path, folders: &[String]) -> R<()> {
    if folders.iter().any(|r| norm(Path::new(r)) == norm(dir) || rel_parts(Path::new(r), dir).is_some()) {
        return Err("In diesem Projekt liegt ein weiterer Arbeitsordner. Diesen zuerst aus dem Launcher entfernen.".into());
    }
    Ok(())
}

// ------------------------------------------------------------------ Löschen
/// Alles, was zu einer Datei gehört. Bei Designs auch Vorschau und ältere
/// Versionen, auf Wunsch zusätzlich der STL-Ordner des Modells.
pub fn plan_delete_file(file: &Path, with_stl: bool, folders: &[String]) -> R<Vec<PathBuf>> {
    check_model(file, folders)?;
    let mut v = vec![file.to_path_buf()];
    if has_ext(file, "f3d") {
        let sc = sidecar_for(file);
        if sc.is_dir() {
            v.push(sc);
        }
        let stl = stl_dir_for(file, folders);
        if with_stl && stl.is_dir() {
            v.push(stl);
        }
    }
    Ok(v)
}

pub fn plan_delete_project(dir: &Path, folders: &[String]) -> R<Vec<PathBuf>> {
    check_project(dir, folders)?;
    no_nested_root(dir, folders)?;
    Ok(vec![dir.to_path_buf()])
}

/// Entfernt leere Überreste (Modellordner unter stl, .fusionlauncher).
/// `remove_dir` löscht nur leere Ordner, es kann also nichts verloren gehen.
pub fn tidy_after_delete(file: &Path) {
    let Some(dir) = file.parent() else { return };
    if has_ext(file, "stl") {
        let in_stl = dir.parent().and_then(|p| p.file_name()).map(|n| is_stl_dir(&n.to_string_lossy())).unwrap_or(false);
        if in_stl {
            let _ = fs::remove_dir(dir);
        }
    } else {
        let _ = fs::remove_dir(dir.join(SIDECAR));
    }
}

// ------------------------------------------------------------------ Umbenennen
fn rename_path(from: &Path, to: &Path, exists_msg: &str) -> R<()> {
    // nur Gross-/Kleinschreibung geändert: unter Windows "existiert" das Ziel dann schon
    if to.exists() && norm(from) != norm(to) {
        return Err(exists_msg.into());
    }
    fs::rename(from, to).map_err(io)
}

/// Benennt ein Design (samt Vorschau, Versionen, STL-Ordner) oder eine STL-Datei um.
pub fn rename_file(file: &Path, name: &str, folders: &[String]) -> R<PathBuf> {
    check_model(file, folders)?;
    let clean = clean_name(name);
    if clean.is_empty() || is_hidden(&clean) {
        return Err("Bitte einen gültigen Namen eingeben.".into());
    }
    let ext = file.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let to = file.with_file_name(format!("{clean}.{ext}"));
    if to == file {
        return Ok(to);
    }
    rename_path(file, &to, "Eine Datei mit diesem Namen gibt es schon.")?;
    if has_ext(file, "f3d") {
        for (a, b) in [(sidecar_for(file), sidecar_for(&to)), (stl_dir_for(file, folders), stl_dir_for(&to, folders))] {
            if a.is_dir() {
                let _ = rename_path(&a, &b, "");
            }
        }
    }
    Ok(to)
}

pub fn rename_project(dir: &Path, name: &str, folders: &[String]) -> R<PathBuf> {
    check_project(dir, folders)?;
    no_nested_root(dir, folders)?;
    let clean = clean_name(name);
    if clean.is_empty() || is_hidden(&clean) || is_stl_dir(&clean) {
        return Err("Bitte einen gültigen Namen eingeben.".into());
    }
    let to = dir.with_file_name(clean);
    if to != dir {
        rename_path(dir, &to, "Ein Projekt mit diesem Namen gibt es schon.")?;
    }
    Ok(to)
}

// ------------------------------------------------------------------ Kopieren
/// Freier Name wie im Explorer: "Teil", "Teil - Kopie", "Teil - Kopie (2)" …
fn free_name(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let mk = |n: String| dir.join(if ext.is_empty() { n } else { format!("{n}.{ext}") });
    let mut p = mk(base.to_string());
    let mut i = 1;
    while p.exists() {
        p = mk(if i == 1 { format!("{base} - Kopie") } else { format!("{base} - Kopie ({i})") });
        i += 1;
    }
    p
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let ft = e.file_type()?;
        let t = to.join(e.file_name());
        if ft.is_dir() {
            copy_dir(&e.path(), &t)?;
        } else if ft.is_file() {
            fs::copy(e.path(), t)?;
        }
    }
    Ok(())
}

fn copy_model(src: &Path, dir: &Path) -> R<PathBuf> {
    fs::create_dir_all(dir).map_err(io)?;
    let ext = src.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let to = free_name(dir, &stem(src), &ext);
    fs::copy(src, &to).map_err(io)?;
    if has_ext(src, "f3d") {
        // Vorschau mitnehmen, ältere Versionen gehören zum Original
        let (a, b) = (sidecar_for(src), sidecar_for(&to));
        for n in ["thumb.png", "preview.stl", "meta.json"] {
            if a.join(n).is_file() && fs::create_dir_all(&b).is_ok() {
                let _ = fs::copy(a.join(n), b.join(n));
            }
        }
    }
    Ok(to)
}

pub fn duplicate_file(file: &Path, folders: &[String]) -> R<PathBuf> {
    check_model(file, folders)?;
    copy_model(file, file.parent().unwrap_or(Path::new("")))
}

/// Fügt Dateien oder ganze Projekte ein.
/// `project` = Zielprojekt ("" = direkt im Arbeitsordner). Ordner werden nur
/// angenommen, wenn sie selbst Projekte des Launchers sind.
pub fn paste(sources: &[PathBuf], root: &str, project: &str, folders: &[String]) -> R<Vec<PathBuf>> {
    if !folders.iter().any(|f| f == root) {
        return Err(OUTSIDE.into());
    }
    let rootp = Path::new(root);
    let base = if project.is_empty() { rootp.to_path_buf() } else { rootp.join(project) };
    if !project.is_empty() {
        check_project(&base, folders)?;
    }
    let mut out = vec![];
    for src in sources {
        if src.is_dir() {
            if check_project(src, folders).is_err() || no_nested_root(src, folders).is_err() {
                continue;
            }
            let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let to = free_name(rootp, &name, "");
            copy_dir(src, &to).map_err(io)?;
            out.push(to);
        } else if has_ext(src, "f3d") && src.is_file() {
            let f3d = base.join(F3D_DIR);
            out.push(copy_model(src, if f3d.is_dir() { &f3d } else { &base })?);
        } else if has_ext(src, "stl") && src.is_file() {
            // Modellordner beibehalten, wenn die Datei aus <Projekt>\stl\<Modell> kommt
            let parent = src.parent().unwrap_or(Path::new(""));
            let from_stl = parent.parent().and_then(|p| p.file_name()).map(|n| is_stl_dir(&n.to_string_lossy())).unwrap_or(false);
            let model = match parent.file_name() {
                Some(n) if from_stl => n.to_string_lossy().into_owned(),
                _ => stem(src),
            };
            out.push(copy_model(src, &base.join(STL_DIR).join(model))?);
        }
    }
    if out.is_empty() {
        return Err("In der Zwischenablage sind keine Designs oder STL-Dateien.".into());
    }
    Ok(out)
}

// ------------------------------------------------------------------ STL-Namen
/// Benennt frisch exportierte STL-Dateien nach dem Projekt:
/// ein Körper -> `<Projekt>.stl`, mehrere -> `<Projekt>_<Körper>.stl`.
/// Designs ohne Projekt bekommen den Namen des Designs.
pub fn name_exports(design: &Path, files: &[PathBuf], folders: &[String]) -> Vec<PathBuf> {
    let project = library_root_of(design, folders).map(|r| project_of(design, Path::new(r))).unwrap_or_default();
    let base = if project.is_empty() { stem(design) } else { project };
    files
        .iter()
        .map(|f| {
            let want = if files.len() == 1 { base.clone() } else { format!("{base}_{}", stem(f)) };
            let mut to = f.with_file_name(format!("{want}.stl"));
            let mut i = 2;
            while to.exists() && norm(&to) != norm(f) {
                to = f.with_file_name(format!("{want}_{i}.stl"));
                i += 1;
            }
            // klappt das Umbenennen nicht, bleibt der Export unter dem alten Namen gültig
            if fs::rename(f, &to).is_ok() { to } else { f.clone() }
        })
        .collect()
}

pub fn strings(v: &[PathBuf]) -> Vec<String> {
    v.iter().map(|p| s(p)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(p: &Path) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, p.to_string_lossy().as_bytes()).unwrap();
    }

    fn lib() -> (tempfile::TempDir, PathBuf, Vec<String>) {
        let d = tempfile::tempdir().unwrap();
        let r = d.path().join("lib");
        for f in [
            "Speedbuild/f3d/Rahmen.f3d",
            "Speedbuild/f3d/.fusionlauncher/Rahmen/thumb.png",
            "Speedbuild/f3d/.fusionlauncher/Rahmen/history/Rahmen_1.f3d",
            "Speedbuild/stl/Rahmen/Arm.stl",
            "Speedbuild/stl/Rahmen/Platte.stl",
            "Alt/Teil.f3d",
            "Lose.f3d",
            "stl/Lose/Body.stl",
        ] {
            touch(&r.join(f));
        }
        touch(&d.path().join("fremd/X.f3d"));
        let folders = vec![r.to_string_lossy().into_owned()];
        (d, r, folders)
    }

    #[test]
    fn delete_plans_and_guards() {
        let (d, r, f) = lib();
        let file = r.join("Speedbuild/f3d/Rahmen.f3d");
        assert_eq!(plan_delete_file(&file, false, &f).unwrap(), vec![file.clone(), r.join("Speedbuild/f3d/.fusionlauncher/Rahmen")]);
        assert_eq!(plan_delete_file(&file, true, &f).unwrap().last().unwrap(), &r.join("Speedbuild/stl/Rahmen"));
        assert!(plan_delete_file(&d.path().join("fremd/X.f3d"), false, &f).is_err());
        assert!(plan_delete_file(&r.join("../fremd/X.f3d"), false, &f).is_err());
        assert!(plan_delete_file(&r.join("Speedbuild/f3d/.fusionlauncher/Rahmen/thumb.png"), false, &f).is_err());
        assert!(plan_delete_file(Path::new("Rahmen.f3d"), false, &f).is_err());

        assert_eq!(plan_delete_project(&r.join("Speedbuild"), &f).unwrap(), vec![r.join("Speedbuild")]);
        for bad in [r.clone(), r.join("stl"), r.join("Speedbuild/f3d"), r.join("fehlt"), d.path().join("fremd"), r.join("../fremd")] {
            assert!(plan_delete_project(&bad, &f).is_err(), "{bad:?}");
        }
        // Arbeitsordner im Projekt -> nicht löschen
        let mut f2 = f.clone();
        f2.push(r.join("Speedbuild/f3d").to_string_lossy().into_owned());
        assert!(plan_delete_project(&r.join("Speedbuild"), &f2).is_err());
    }

    #[test]
    fn tidy_removes_only_empty_dirs() {
        let (_d, r, _) = lib();
        let arm = r.join("Speedbuild/stl/Rahmen/Arm.stl");
        fs::remove_file(&arm).unwrap();
        tidy_after_delete(&arm);
        assert!(r.join("Speedbuild/stl/Rahmen/Platte.stl").exists());
        let pl = r.join("Speedbuild/stl/Rahmen/Platte.stl");
        fs::remove_file(&pl).unwrap();
        tidy_after_delete(&pl);
        assert!(!r.join("Speedbuild/stl/Rahmen").exists() && r.join("Speedbuild/stl").exists());
    }

    #[test]
    fn rename_takes_everything_along() {
        let (_d, r, f) = lib();
        let to = rename_file(&r.join("Speedbuild/f3d/Rahmen.f3d"), "Frame: V2", &f).unwrap();
        assert_eq!(to, r.join("Speedbuild/f3d/Frame V2.f3d"));
        assert!(to.is_file());
        assert!(r.join("Speedbuild/f3d/.fusionlauncher/Frame V2/thumb.png").is_file());
        assert!(r.join("Speedbuild/stl/Frame V2/Arm.stl").is_file());
        assert!(rename_file(&to, "??", &f).is_err());
        touch(&r.join("Speedbuild/f3d/Da.f3d"));
        assert!(rename_file(&to, "Da", &f).is_err());

        assert!(rename_project(&r.join("Speedbuild"), "Alt", &f).is_err());
        assert!(rename_project(&r.join("Speedbuild"), "stl", &f).is_err());
        assert_eq!(rename_project(&r.join("Speedbuild"), "Neu", &f).unwrap(), r.join("Neu"));
        assert!(r.join("Neu/stl/Frame V2/Arm.stl").is_file());
    }

    #[test]
    fn duplicate_and_paste() {
        let (d, r, f) = lib();
        let file = r.join("Speedbuild/f3d/Rahmen.f3d");
        let a = duplicate_file(&file, &f).unwrap();
        assert_eq!(a.file_name().unwrap(), "Rahmen - Kopie.f3d");
        assert_eq!(duplicate_file(&file, &f).unwrap().file_name().unwrap(), "Rahmen - Kopie (2).f3d");
        assert!(sidecar_for(&a).join("thumb.png").is_file() && !sidecar_for(&a).join("history").exists());

        let src = vec![file, r.join("Speedbuild/stl/Rahmen/Arm.stl"), d.path().join("fremd/X.f3d"), d.path().join("fremd")];
        let out = paste(&src, &f[0], "Alt", &f).unwrap();
        assert_eq!(out, vec![r.join("Alt/Rahmen.f3d"), r.join("Alt/stl/Rahmen/Arm.stl"), r.join("Alt/X.f3d")]);
        assert_eq!(paste(&[r.join("Alt")], &f[0], "", &f).unwrap(), vec![r.join("Alt - Kopie")]);
        assert!(r.join("Alt - Kopie/stl/Rahmen/Arm.stl").is_file());
        assert!(paste(&[d.path().join("fremd")], &f[0], "Alt", &f).is_err());
        assert!(paste(&src, "/woanders", "Alt", &f).is_err());
    }

    #[test]
    fn exports_are_named_after_project() {
        let (_d, r, f) = lib();
        let design = r.join("Speedbuild/f3d/Rahmen.f3d");
        let dir = r.join("Speedbuild/stl/Rahmen");
        let out = name_exports(&design, &[dir.join("Arm.stl"), dir.join("Platte.stl")], &f);
        assert_eq!(out, vec![dir.join("Speedbuild_Arm.stl"), dir.join("Speedbuild_Platte.stl")]);
        assert!(out.iter().all(|p| p.is_file()) && !dir.join("Arm.stl").exists());
        fs::remove_file(&out[1]).unwrap();
        assert_eq!(name_exports(&design, &out[..1], &f), vec![dir.join("Speedbuild.stl")]);
        // ohne Projekt: Name des Designs
        let body = r.join("stl/Lose/Body.stl");
        assert_eq!(name_exports(&r.join("Lose.f3d"), &[body], &f), vec![r.join("stl/Lose/Lose.stl")]);
        // nichts überschreiben
        let (a, b) = (dir.join("A.stl"), dir.join("Speedbuild_A.stl"));
        touch(&a);
        touch(&b);
        let out = name_exports(&design, &[a, b], &f);
        assert!(out[0] != out[1] && out.iter().all(|p| p.is_file()));
    }
}
