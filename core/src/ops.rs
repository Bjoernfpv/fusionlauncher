//! Dateiaktionen in der Bibliothek: löschen, umbenennen, kopieren, einfügen.
//!
//! Alle Funktionen arbeiten nur innerhalb der eingetragenen Arbeitsordner.
//! Gelöscht wird hier nichts endgültig: `plan_delete_*` liefert die Liste der
//! Pfade, die App verschiebt sie anschliessend in den Papierkorb.

use crate::library::{
    clean_name, has_ext, is_hidden, is_other, is_stl_dir, library_root_of, norm, project_of, rel_parts, s, sidecar_for, stem,
    stl_dir_for,
};
use crate::info;
use crate::lang::t;
use crate::{F3D_DIR, FILES_DIR, SIDECAR, STL_DIR};
use std::fs;
use std::path::{Component, Path, PathBuf};

type R<T> = Result<T, String>;

fn outside() -> String {
    t("Die Datei liegt nicht in einem Arbeitsordner des Launchers.", "The file is not in one of the launcher's work folders.").into()
}

fn io(e: std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => {
            t("Zugriff verweigert. Ist die Datei oder der Ordner noch in einem anderen Programm geöffnet?", "Access denied. Is the file or folder still open in another program?").into()
        }
        _ => e.to_string(),
    }
}

fn no_tricks(p: &Path) -> bool {
    p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir))
}

// ------------------------------------------------------------------ Prüfungen
/// Design oder Netz innerhalb eines Arbeitsordners?
pub(crate) fn check_model<'a>(file: &Path, folders: &'a [String]) -> R<&'a String> {
    if !(has_ext(file, "f3d") || has_ext(file, "stl") || is_other(file)) {
        return Err(t("Dieser Dateityp wird nicht unterstützt.", "This file type is not supported.").into());
    }
    let root = library_root_of(file, folders).filter(|_| no_tricks(file)).ok_or_else(outside)?;
    // versteckte Ordner (Vorschau, Versionen) sind für Dateiaktionen tabu
    let hidden = rel_parts(file, Path::new(root)).unwrap_or_default().iter().any(|x| is_hidden(x));
    if hidden || !file.is_file() {
        return Err(t("Die Datei gibt es nicht mehr.", "The file no longer exists.").into());
    }
    Ok(root)
}

/// Design (.f3d) innerhalb eines Arbeitsordners?
pub fn check_design(file: &Path, folders: &[String]) -> R<()> {
    if !has_ext(file, "f3d") {
        return Err(t("Dieser Dateityp wird nicht unterstützt.", "This file type is not supported.").into());
    }
    check_model(file, folders).map(|_| ())
}

/// Ein Projekt ist immer ein direkter Unterordner eines Arbeitsordners.
pub(crate) fn check_project<'a>(dir: &Path, folders: &'a [String]) -> R<&'a String> {
    let bad = || t("Das ist kein Projektordner des Launchers.", "This is not a project folder of the launcher.").to_string();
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
        return Err(t("In diesem Projekt liegt ein weiterer Arbeitsordner. Diesen zuerst aus dem Launcher entfernen.", "This project contains another work folder. Remove that one from the launcher first.").into());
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
    } else if has_ext(file, "f3d") {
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
        return Err(t("Bitte einen gültigen Namen eingeben.", "Please enter a valid name.").into());
    }
    let ext = file.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let to = file.with_file_name(format!("{clean}.{ext}"));
    if to == file {
        return Ok(to);
    }
    rename_path(file, &to, t("Eine Datei mit diesem Namen gibt es schon.", "A file with this name already exists."))?;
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
        return Err(t("Bitte einen gültigen Namen eingeben.", "Please enter a valid name.").into());
    }
    let to = dir.with_file_name(clean);
    if to != dir {
        rename_path(dir, &to, t("Ein Projekt mit diesem Namen gibt es schon.", "A project with this name already exists."))?;
    }
    Ok(to)
}

// ------------------------------------------------------------------ Kopieren
/// Freier Name wie im Explorer: "Teil", "Teil - Kopie", "Teil - Kopie (2)" …
pub(crate) fn free_name(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let mk = |n: String| dir.join(if ext.is_empty() { n } else { format!("{n}.{ext}") });
    let copy = t("Kopie", "Copy");
    let mut p = mk(base.to_string());
    let mut i = 1;
    while p.exists() {
        p = mk(if i == 1 { format!("{base} - {copy}") } else { format!("{base} - {copy} ({i})") });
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
        for n in ["thumb.png", "preview.stl", "bodies.json", "meta.json"] {
            if a.join(n).is_file() && fs::create_dir_all(&b).is_ok() {
                let _ = fs::copy(a.join(n), b.join(n));
            }
        }
        // Tags, Status und Notiz gelten auch für die Kopie, Favorit und Druckprotokoll nicht
        let old = info::read(src);
        let new = info::Info { status: old.status, tags: old.tags, note: old.note, ..Default::default() };
        if new != info::Info::default() {
            let _ = info::write(&to, &new);
        }
        // gleiche Änderungszeit, sonst gilt die mitkopierte Vorschau als veraltet
        if let Ok(t) = fs::metadata(src).and_then(|m| m.modified()) {
            let _ = fs::File::options().write(true).open(&to).and_then(|f| f.set_modified(t));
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
        return Err(outside());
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
        } else if is_other(src) && src.is_file() {
            out.push(copy_model(src, &base.join(FILES_DIR))?);
        }
    }
    if out.is_empty() {
        return Err(t("Hier lässt sich nichts davon einfügen.", "None of this can be added here.").into());
    }
    Ok(out)
}

// ------------------------------------------------------------------ Verschieben
/// Umbenennen, über Laufwerksgrenzen hinweg kopieren und danach entfernen.
fn move_path(from: &Path, to: &Path) -> R<()> {
    if let Some(d) = to.parent() {
        fs::create_dir_all(d).map_err(io)?;
    }
    let first = match fs::rename(from, to) {
        Ok(()) => return Ok(()),
        Err(e) => e,
    };
    if first.kind() != std::io::ErrorKind::CrossesDevices {
        return Err(io(first));
    }
    if from.is_dir() {
        copy_dir(from, to).map_err(io)?;
        fs::remove_dir_all(from).map_err(io)
    } else {
        let t = fs::metadata(from).and_then(|m| m.modified()).map_err(io)?;
        fs::copy(from, to).map_err(io)?;
        let _ = fs::File::options().write(true).open(to).and_then(|f| f.set_modified(t));
        fs::remove_file(from).map_err(io)
    }
}

/// Verschiebt Dateien in ein anderes Projekt ("" = direkt in den Arbeitsordner).
/// Designs nehmen Vorschau, Versionen, Angaben und ihren STL-Ordner mit.
pub fn move_files(files: &[PathBuf], root: &str, project: &str, folders: &[String]) -> R<Vec<PathBuf>> {
    if !folders.iter().any(|f| f == root) {
        return Err(outside());
    }
    let base = if project.is_empty() { PathBuf::from(root) } else { Path::new(root).join(project) };
    if !project.is_empty() {
        check_project(&base, folders)?;
    }
    for f in files {
        check_model(f, folders)?;
    }
    let mut out = vec![];
    for src in files {
        let own = library_root_of(src, folders).map(|r| (r.clone(), project_of(src, Path::new(r))));
        if own.as_ref().map(|(r, p)| r == root && norm(Path::new(p)) == norm(Path::new(project))).unwrap_or(false) {
            continue; // liegt schon dort
        }
        let ext = src.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
        if has_ext(src, "f3d") {
            let f3d = base.join(F3D_DIR);
            let dir = if f3d.is_dir() { f3d } else { base.clone() };
            // freier Name, zu dem es auch noch keinen Versions- oder STL-Ordner gibt
            let mut to = free_name(&dir, &stem(src), &ext);
            let mut i = 2;
            while to.exists() || sidecar_for(&to).exists() || stl_dir_for(&to, folders).exists() {
                to = dir.join(format!("{} ({i}).{ext}", stem(src)));
                i += 1;
            }
            let pairs = [(sidecar_for(src), sidecar_for(&to)), (stl_dir_for(src, folders), stl_dir_for(&to, folders))];
            move_path(src, &to)?;
            for (a, b) in pairs {
                if a.is_dir() {
                    move_path(&a, &b)?;
                }
            }
            tidy_after_delete(src);
            out.push(to);
        } else {
            let dir = if has_ext(src, "stl") {
                let model = src.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| stem(src));
                base.join(STL_DIR).join(model)
            } else {
                base.join(FILES_DIR)
            };
            let to = free_name(&dir, &stem(src), &ext);
            move_path(src, &to)?;
            tidy_after_delete(src);
            out.push(to);
        }
    }
    Ok(out)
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
    fn move_takes_everything_along() {
        let (d, r, f) = lib();
        let src = r.join("Speedbuild/f3d/Rahmen.f3d");
        touch(&r.join("Speedbuild/files/Plan.pdf"));
        let out = move_files(&[src.clone(), r.join("Speedbuild/files/Plan.pdf")], &f[0], "Alt", &f).unwrap();
        assert_eq!(out, vec![r.join("Alt/Rahmen.f3d"), r.join("Alt/files/Plan.pdf")]);
        assert!(!src.exists() && r.join("Alt/stl/Rahmen/Arm.stl").is_file() && !r.join("Speedbuild/stl/Rahmen").exists());
        assert!(r.join("Alt/.fusionlauncher/Rahmen/history/Rahmen_1.f3d").is_file());
        assert!(move_files(&out, &f[0], "Alt", &f).unwrap().is_empty()); // schon dort
        // gleicher Name am Ziel: nichts überschreiben
        touch(&src);
        let out = move_files(&[src], &f[0], "Alt", &f).unwrap();
        assert!(out[0] != r.join("Alt/Rahmen.f3d") && out[0].is_file());
        assert!(move_files(&[d.path().join("fremd/X.f3d")], &f[0], "Alt", &f).is_err());
        assert!(move_files(&out, &f[0], "fehlt", &f).is_err());
    }

    #[test]
    fn copy_keeps_tags_but_not_print_log() {
        let (_d, r, f) = lib();
        let file = r.join("Speedbuild/f3d/Rahmen.f3d");
        info::patch(&file, &serde_json::json!({"tags":["Arm"],"favorite":true,"prints":[{"id":"1"}]})).unwrap();
        let i = info::read(&duplicate_file(&file, &f).unwrap());
        assert!(i.tags == ["Arm"] && !i.favorite && i.prints.is_empty());
    }
}
