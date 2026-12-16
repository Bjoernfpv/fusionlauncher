//! Bibliothek einlesen: Projekte, Designs (.f3d) und exportierte Netze (.stl).
//!
//! Ordnerstruktur im Arbeitsordner:
//!   <Arbeitsordner>\<Projekt>\f3d\Teil.f3d
//!   <Arbeitsordner>\<Projekt>\stl\Teil\<Körper>.stl
//! Ältere Projekte ohne f3d-Unterordner funktionieren weiterhin.

use crate::export::{self, Age};
use crate::info::{self, Info};
use crate::lang::t;
use crate::{F3D_DIR, SIDECAR, STL_DIR};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_DEPTH: usize = 8;

/// Weitere Dateien, die in einem Projekt angezeigt werden. Bewusst eine feste
/// Liste ohne Programme und Skripte, denn ein Doppelklick öffnet sie.
pub const OTHER_EXT: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "txt", "md", "csv", "xlsx", "xls", "ods", "docx", "doc", "odt",
    "step", "stp", "iges", "igs", "3mf", "obj", "amf", "dxf", "dwg", "f3z", "gcode", "gco", "bgcode", "zip", "mp4", "mov",
];

pub fn is_other(p: &Path) -> bool {
    OTHER_EXT.iter().any(|e| has_ext(p, e))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub library: String,
    pub project: String,
    pub size: u64,
    pub mtime: f64,
    /// Absoluter Pfad des Vorschaubilds (die Oberfläche macht daraus eine URL)
    pub thumb: Option<String>,
    pub thumb_mtime: f64,
    pub preview: Option<String>,
    pub preview_mtime: f64,
    pub preview_stale: bool,
    pub history: usize,
    pub stl_count: usize,
    /// Design ist neuer als der letzte Export
    pub stl_stale: bool,
    /// Design neuer gespeichert als der Export, Änderung aber nicht belegt
    pub stl_unsure: bool,
    pub info: Info,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StlInfo {
    pub is_stl: bool,
    pub path: String,
    pub name: String,
    pub model: String,
    /// Vorschaubild aus dem Zwischenspeicher (setzt die App)
    pub thumb: Option<String>,
    pub folder: String,
    pub library: String,
    pub project: String,
    pub size: u64,
    pub mtime: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherInfo {
    pub is_other: bool,
    pub path: String,
    pub name: String,
    pub ext: String,
    pub folder: String,
    pub library: String,
    pub project: String,
    pub size: u64,
    pub mtime: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub name: String,
    pub path: String,
    pub f3d_dir: String,
    pub stl_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    pub path: String,
    pub name: String,
    pub stl_dir: String,
    pub projects: Vec<Project>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Library {
    pub files: Vec<FileInfo>,
    pub stls: Vec<StlInfo>,
    pub others: Vec<OtherInfo>,
    pub roots: Vec<Root>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    geometry: Option<Vec<crate::export::Body>>,
    source_size: Option<u64>,
    source_mtime: Option<f64>,
}

// ------------------------------------------------------------------ Hilfen
pub(crate) fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

pub(crate) fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

pub(crate) fn is_stl_dir(name: &str) -> bool {
    name.eq_ignore_ascii_case(STL_DIR)
}

pub(crate) fn has_ext(p: &Path, ext: &str) -> bool {
    p.extension().map(|e| e.to_string_lossy().eq_ignore_ascii_case(ext)).unwrap_or(false)
}

pub(crate) fn stem(p: &Path) -> String {
    p.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default()
}

pub(crate) fn mtime_ms(m: &fs::Metadata) -> f64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Pfadvergleich wie unter Windows: Gross-/Kleinschreibung egal, / und \ gleich.
pub(crate) fn norm(p: &Path) -> Vec<String> {
    p.components()
        .filter(|c| !matches!(c, Component::CurDir))
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

/// Liefert den Pfad von `file` relativ zu `root`, falls `file` darin liegt.
pub(crate) fn rel_parts(file: &Path, root: &Path) -> Option<Vec<String>> {
    let f: Vec<_> = file.components().collect();
    let r = norm(root);
    if f.len() <= r.len() {
        return None;
    }
    let head: Vec<String> = f[..r.len()].iter().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
    if head != r {
        return None;
    }
    Some(f[r.len()..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect())
}

/// Projekt = erster Unterordner unterhalb des Arbeitsordners ("" = direkt im Arbeitsordner).
pub fn project_of(file: &Path, root: &Path) -> String {
    match rel_parts(file, root) {
        Some(parts) if parts.len() > 1 => parts[0].clone(),
        _ => String::new(),
    }
}

pub(crate) fn library_root_of<'a>(file: &Path, folders: &'a [String]) -> Option<&'a String> {
    folders.iter().find(|r| rel_parts(file, Path::new(r)).is_some())
}

/// STL-Ordner eines Modells: <Projekt>\stl\<Modell>
/// (Datei direkt im Arbeitsordner: <Arbeitsordner>\stl\<Modell>)
pub fn stl_dir_for(file: &Path, folders: &[String]) -> PathBuf {
    let st = stem(file);
    match library_root_of(file, folders) {
        None => file.parent().unwrap_or(Path::new("")).join(STL_DIR).join(st),
        Some(root) => {
            let root = Path::new(root);
            let project = project_of(file, root);
            let base = if project.is_empty() { root.to_path_buf() } else { root.join(project) };
            base.join(STL_DIR).join(st)
        }
    }
}

/// Sidecar-Ordner eines Designs: <Ordner>\.fusionlauncher\<Name>
pub fn sidecar_for(file: &Path) -> PathBuf {
    file.parent().unwrap_or(Path::new("")).join(SIDECAR).join(stem(file))
}

fn count_ext(dir: &Path, ext: &str) -> usize {
    fs::read_dir(dir)
        .map(|rd| rd.flatten().filter(|e| has_ext(&e.path(), ext)).count())
        .unwrap_or(0)
}

// ------------------------------------------------------------------ Scannen
fn scan_f3d(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue; // .fusionlauncher, temporäre Exportdateien
        }
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_dir() {
            if !is_stl_dir(&name) && depth < MAX_DEPTH {
                scan_f3d(&p, out, depth + 1);
            }
        } else if ft.is_file() && has_ext(&p, "f3d") {
            out.push(p);
        }
    }
}

fn scan_stl(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if is_hidden(&name) {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_dir() {
            if depth < MAX_DEPTH {
                scan_stl(&p, out, depth + 1);
            }
        } else if ft.is_file() && has_ext(&p, "stl") {
            out.push(p);
        }
    }
}

fn scan_other(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        if is_hidden(&e.file_name().to_string_lossy()) {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_dir() && depth < MAX_DEPTH {
            scan_other(&p, out, depth + 1);
        } else if ft.is_file() && is_other(&p) {
            out.push(p);
        }
    }
}

fn describe_other(file: &Path, root: &str) -> Option<OtherInfo> {
    let md = fs::metadata(file).ok()?;
    let rootp = Path::new(root);
    Some(OtherInfo {
        is_other: true,
        path: s(file),
        name: file.file_name()?.to_string_lossy().into_owned(),
        ext: file.extension()?.to_string_lossy().to_lowercase(),
        folder: rel_folder(file.parent().unwrap_or(Path::new("")), rootp),
        library: root.to_string(),
        project: project_of(file, rootp),
        size: md.len(),
        mtime: mtime_ms(&md),
    })
}

fn rel_folder(dir: &Path, root: &Path) -> String {
    match rel_parts(dir, root) {
        Some(parts) => parts.join(std::path::MAIN_SEPARATOR_STR),
        None => String::new(),
    }
}

pub fn describe_file(file: &Path, root: &str, folders: &[String]) -> Option<FileInfo> {
    let md = fs::metadata(file).ok()?;
    let rootp = Path::new(root);
    let dir = file.parent().unwrap_or(Path::new(""));
    let sc = sidecar_for(file);
    let thumb = sc.join("thumb.png");
    let preview = sc.join("preview.stl");
    let meta: Option<Meta> = fs::read_to_string(sc.join("meta.json")).ok().and_then(|t| serde_json::from_str(&t).ok());
    let thumb_md = fs::metadata(&thumb).ok();
    let has_preview = preview.is_file();
    let mtime = mtime_ms(&md);
    let stl = stl_dir_for(file, folders);
    // veraltet, wenn die Datei seit der letzten Vorschau verändert wurde
    let stale = match &meta {
        Some(m) => {
            m.source_size != Some(md.len())
                || m.source_mtime.map(|t| (t * 1000.0 - mtime).abs() > 2000.0).unwrap_or(true)
        }
        None => true,
    };
    // Kennzahlen gelten nur, wenn sie zum jetzigen Stand der Datei gehören
    let geometry = meta.as_ref().filter(|_| !stale).and_then(|m| m.geometry.as_deref());
    let age = export::age(file, mtime, &stl, geometry);
    Some(FileInfo {
        path: s(file),
        name: stem(file),
        folder: rel_folder(dir, rootp),
        library: root.to_string(),
        project: project_of(file, rootp),
        size: md.len(),
        mtime,
        thumb: thumb_md.as_ref().map(|_| s(&thumb)),
        thumb_mtime: thumb_md.as_ref().map(mtime_ms).unwrap_or(0.0).round(),
        preview: has_preview.then(|| s(&preview)),
        preview_mtime: fs::metadata(&preview).map(|m| mtime_ms(&m)).unwrap_or(0.0).round(),
        preview_stale: (thumb_md.is_some() || has_preview) && stale,
        history: count_ext(&sc.join("history"), "f3d"),
        stl_count: count_ext(&stl, "stl"),
        stl_stale: age == Age::Stale,
        stl_unsure: age == Age::Unsure,
        info: info::read(file),
    })
}

fn describe_stl(file: &Path, root: &str) -> Option<StlInfo> {
    let md = fs::metadata(file).ok()?;
    let rootp = Path::new(root);
    let dir = file.parent().unwrap_or(Path::new(""));
    Some(StlInfo {
        is_stl: true,
        path: s(file),
        name: stem(file),
        thumb: None,
        model: dir.file_name().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default(),
        folder: rel_folder(dir, rootp),
        library: root.to_string(),
        project: project_of(file, rootp),
        size: md.len(),
        mtime: mtime_ms(&md),
    })
}

fn cmp_de(a: &str, b: &str) -> Ordering {
    // einfache Sortierung "wie im Explorer": ohne Gross-/Kleinschreibung, Umlaute wie Grundbuchstaben
    fn key(x: &str) -> String {
        x.to_lowercase().replace('ä', "a").replace('ö', "o").replace('ü', "u").replace('ß', "ss")
    }
    key(a).cmp(&key(b)).then_with(|| a.cmp(b))
}

pub fn list_projects(root: &Path) -> Vec<Project> {
    let Ok(rd) = fs::read_dir(root) else { return vec![] };
    let mut v: Vec<Project> = rd
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if is_hidden(&name) || is_stl_dir(&name) {
                return None;
            }
            let dir = e.path();
            let f3d = dir.join(F3D_DIR);
            Some(Project {
                name,
                path: s(&dir),
                f3d_dir: if f3d.is_dir() { s(&f3d) } else { s(&dir) },
                stl_dir: s(&dir.join(STL_DIR)),
            })
        })
        .collect();
    v.sort_by(|a, b| cmp_de(&a.name, &b.name));
    v
}

pub fn scan(folders: &[String]) -> Library {
    let mut lib = Library::default();
    for root in folders {
        let rootp = Path::new(root);
        let mut list = vec![];
        scan_f3d(rootp, &mut list, 0);
        lib.files.extend(list.iter().filter_map(|f| describe_file(f, root, folders)));
        let mut sl = vec![];
        scan_stl(rootp, &mut sl, 0);
        lib.stls.extend(sl.iter().filter_map(|f| describe_stl(f, root)));
        let mut ol = vec![];
        scan_other(rootp, &mut ol, 0);
        lib.others.extend(ol.iter().filter_map(|f| describe_other(f, root)));
        lib.roots.push(Root {
            path: root.clone(),
            name: rootp.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.clone()),
            stl_dir: s(&rootp.join(STL_DIR)),
            projects: list_projects(rootp),
        });
    }
    lib.files.sort_by(|a, b| b.mtime.partial_cmp(&a.mtime).unwrap_or(Ordering::Equal));
    lib.others.sort_by(|a, b| cmp_de(&a.project, &b.project).then_with(|| cmp_de(&a.name, &b.name)));
    lib.stls.sort_by(|a, b| {
        cmp_de(&a.project, &b.project).then_with(|| cmp_de(&a.model, &b.model)).then_with(|| cmp_de(&a.name, &b.name))
    });
    lib
}

// ------------------------------------------------------------------ Projekte anlegen
/// Bereinigt einen Projektnamen so, dass er als Windows-Ordnername gültig ist.
pub fn clean_name(name: &str) -> String {
    let mut out = String::new();
    let mut last_space = false;
    for ch in name.chars() {
        let bad = matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (ch as u32) < 0x20;
        let c = if bad || ch.is_whitespace() { ' ' } else { ch };
        if c == ' ' {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(c);
            last_space = false;
        }
    }
    out.trim().trim_end_matches(['.', ' ']).to_string()
}

/// Neues Projekt: <Arbeitsordner>\<Name>\f3d und \stl
pub fn create_project(root: &Path, name: &str) -> Result<(String, PathBuf), String> {
    let clean = clean_name(name);
    if clean.is_empty() {
        return Err(t("Bitte einen gültigen Namen eingeben.", "Please enter a valid name.").into());
    }
    let dir = root.join(&clean);
    if dir.exists() {
        return Err(t("Ein Projekt mit diesem Namen gibt es schon.", "A project with this name already exists.").into());
    }
    fs::create_dir_all(dir.join(F3D_DIR)).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join(STL_DIR)).map_err(|e| e.to_string())?;
    Ok((clean, dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(p: &Path, bytes: usize) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, vec![0u8; bytes]).unwrap();
    }

    #[test]
    fn scans_projects_files_and_stls() {
        let d = tempfile::tempdir().unwrap();
        let lib = d.path().join("lib");
        touch(&lib.join("Speedbuild/f3d/Rahmen.f3d"), 10);
        touch(&lib.join("Speedbuild/stl/Rahmen/Arm.stl"), 84);
        touch(&lib.join("Speedbuild/stl/Rahmen/Platte.stl"), 84);
        touch(&lib.join("Testteil/Test.f3d"), 20);
        touch(&lib.join("Testteil/stl/Test/Body1.stl"), 84);
        touch(&lib.join("Testteil/STL-alt/Body9.f3d"), 5); // Ordner, der nur ähnlich heisst, wird gescannt
        touch(&lib.join("Testteil/.fusionlauncher/Test/thumb.png"), 5);
        touch(&lib.join("Testteil/.fusionlauncher/Test/history/Test_1.f3d"), 5);
        touch(&lib.join("Lose.f3d"), 5);
        touch(&lib.join(".versteckt/X.f3d"), 5);
        let root = lib.to_string_lossy().into_owned();
        let folders = vec![root.clone()];
        let l = scan(&folders);

        let mut names: Vec<_> = l.files.iter().map(|f| (f.name.as_str(), f.project.as_str(), f.stl_count)).collect();
        names.sort();
        assert_eq!(names, vec![("Body9", "Testteil", 0), ("Lose", "", 0), ("Rahmen", "Speedbuild", 2), ("Test", "Testteil", 1)]);
        let t = l.files.iter().find(|f| f.name == "Test").unwrap();
        assert!(t.thumb.as_ref().unwrap().ends_with("thumb.png"));
        assert!(t.preview_stale, "ohne meta.json gilt die Vorschau als veraltet");
        assert_eq!(t.history, 1);
        assert_eq!(t.folder, "Testteil");

        let stls: Vec<_> = l.stls.iter().map(|f| (f.project.as_str(), f.model.as_str(), f.name.as_str())).collect();
        assert_eq!(stls, vec![("Speedbuild", "Rahmen", "Arm"), ("Speedbuild", "Rahmen", "Platte"), ("Testteil", "Test", "Body1")]);

        let p: Vec<_> = l.roots[0].projects.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(p, vec!["Speedbuild", "Testteil"]);
        assert!(l.roots[0].projects[0].f3d_dir.ends_with("f3d"));
        assert!(!l.roots[0].projects[1].f3d_dir.ends_with("f3d"));
    }

    #[test]
    fn fresh_meta_is_not_stale() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("P/A.f3d");
        touch(&f, 123);
        let md = fs::metadata(&f).unwrap();
        let secs = md.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_secs_f64();
        touch(&d.path().join("P/.fusionlauncher/A/preview.stl"), 84);
        fs::write(
            d.path().join("P/.fusionlauncher/A/meta.json"),
            format!(r#"{{"sourceSize":123,"sourceMtime":{secs}}}"#),
        )
        .unwrap();
        let root = d.path().to_string_lossy().into_owned();
        let i = describe_file(&f, &root, &[root.clone()]).unwrap();
        assert!(!i.preview_stale);
        assert!(i.preview.is_some());
        assert!(i.thumb.is_none());
    }

    #[test]
    fn stl_dir_and_projects() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_string_lossy().into_owned();
        let folders = vec![root.clone()];
        assert_eq!(stl_dir_for(&d.path().join("Proj/f3d/Teil.f3d"), &folders), d.path().join("Proj/stl/Teil"));
        assert_eq!(stl_dir_for(&d.path().join("Lose.f3d"), &folders), d.path().join("stl/Lose"));
        assert_eq!(stl_dir_for(Path::new("/anders/X.f3d"), &folders), Path::new("/anders/stl/X"));

        assert_eq!(clean_name("  Neu:  Proj?. "), "Neu Proj");
        assert_eq!(clean_name("..."), "");
        let (n, dir) = create_project(d.path(), "Neu: Proj?").unwrap();
        assert_eq!(n, "Neu Proj");
        assert!(dir.join("f3d").is_dir() && dir.join("stl").is_dir());
        assert!(create_project(d.path(), "Neu Proj").is_err());
        assert!(create_project(d.path(), "???").is_err());
    }

    #[test]
    fn case_insensitive_root_matching() {
        let parts = rel_parts(Path::new("/Daten/LIB/Proj/a.f3d"), Path::new("/daten/lib")).unwrap();
        assert_eq!(parts, vec!["Proj", "a.f3d"]);
        assert!(rel_parts(Path::new("/daten/library/a.f3d"), Path::new("/daten/lib")).is_none());
    }
}
