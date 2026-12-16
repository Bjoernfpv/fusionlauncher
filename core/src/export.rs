//! STL-Export sauber ablegen.
//!
//! Fusion exportiert in einen leeren Zwischenordner. Erst wenn das geklappt hat,
//! kommen die Dateien in den stl-Ordner des Modells. Ersetzt wird nur, was der
//! Launcher selbst dort abgelegt hat (Liste in `exports.json`); alles andere
//! mit gleichem Namen wandert vorher in den Papierkorb.

use crate::info::write_atomic;
use crate::library::{clean_name, library_root_of, mtime_ms, norm, project_of, sidecar_for, stem, stl_dir_for};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const FILE: &str = "exports.json";
/// Vorsilbe der Zwischenordner (versteckt, wird beim Einlesen übergangen)
pub const TEMP_PREFIX: &str = ".fl-export-";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub body: String,
    /// Änderungszeit des Designs beim Export (ms)
    pub source_mtime: f64,
    /// Zustand der abgelegten Datei, um fremde Änderungen zu erkennen
    pub size: u64,
    pub mtime: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Manifest {
    /// Zähler für `{version}`
    pub count: u32,
    pub files: BTreeMap<String, Entry>,
    /// Fingerabdruck der Körper beim letzten Export (vom Add-in)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub geometry: Option<Vec<Body>>,
}

/// Kennzahlen eines Körpers. Damit erkennt der Launcher, ob sich das Modell
/// wirklich geändert hat. Das Dateidatum allein taugt dafür nicht: Fusion
/// schreibt die Datei auch beim Schliessen ohne Änderung neu.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Body {
    pub name: String,
    pub faces: u32,
    /// Volumen, Oberfläche, Schwerpunkt, Trägheitsmomente durch Masse, Flächeninhalte
    pub v: Vec<f64>,
}

pub fn same_geometry(a: &[Body], b: &[Body]) -> bool {
    // Rechenrauschen nach erneutem Import zulassen, echte Änderungen nicht
    let close = |x: f64, y: f64| (x - y).abs() <= 1e-4 * x.abs().max(y.abs()) + 1e-4;
    a.len() == b.len()
        && a.iter().all(|x| {
            b.iter().any(|y| {
                x.name == y.name && x.faces == y.faces && x.v.len() == y.v.len() && x.v.iter().zip(&y.v).all(|(p, q)| close(*p, *q))
            })
        })
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Age {
    Current,
    Stale,
    /// Datei neuer als der Export, aber ohne Kennzahlen nicht zu beurteilen
    Unsure,
}

pub fn read(design: &Path) -> Manifest {
    fs::read_to_string(sidecar_for(design).join(FILE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn owned(file: &Path, e: Option<&Entry>) -> bool {
    match (e, fs::metadata(file)) {
        (Some(e), Ok(md)) => e.size == md.len() && (e.mtime - mtime_ms(&md)).abs() < 2000.0,
        _ => false,
    }
}

/// Passt der neuste Export noch zum Design? `now` = Kennzahlen des jetzigen Stands.
pub fn age(design: &Path, design_mtime: f64, stl_dir: &Path, now: Option<&[Body]>) -> Age {
    let m = read(design);
    let (mut newest, mut any) = (0f64, false);
    for e in fs::read_dir(stl_dir).into_iter().flatten().flatten() {
        let p = e.path();
        if !crate::library::has_ext(&p, "stl") {
            continue;
        }
        any = true;
        let name = e.file_name().to_string_lossy().into_owned();
        if let Some(x) = m.files.get(&name).filter(|x| owned(&p, Some(x))) {
            // Dateiname mit Datum/Version: ältere Stände sind dort Absicht, es zählt der neueste
            newest = newest.max(x.source_mtime);
        } else if let Ok(md) = e.metadata() {
            newest = newest.max(mtime_ms(&md));
        }
    }
    if !any || newest + 2000.0 >= design_mtime {
        return Age::Current;
    }
    match (&m.geometry, now) {
        (Some(a), Some(b)) if same_geometry(a, b) => Age::Current,
        (Some(_), Some(_)) => Age::Stale,
        _ => Age::Unsure,
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// Muster für den Dateinamen, leer = Projektname (bei mehreren Körpern mit Körper)
    pub pattern: String,
    /// `JJJJ-MM-TT`
    pub date: String,
    /// Nur ausgewählte Körper: die übrigen Exporte bleiben liegen
    pub partial: bool,
    /// Anzahl Körper im Design (auch wenn nur einer exportiert wurde)
    pub total: usize,
    /// Kennzahlen des exportierten Stands
    pub geometry: Option<Vec<Body>>,
}

const BODY: [&str; 2] = ["{koerper}", "{body}"];
const KEEPS: [&str; 4] = ["{datum}", "{date}", "{version}", "{nr}"];

fn file_name(o: &Options, project: &str, design: &str, body: &str, count: u32, many: bool) -> String {
    let mut pat = if o.pattern.trim().is_empty() { "{projekt}".to_string() } else { o.pattern.trim().to_string() };
    if many && !BODY.iter().any(|b| pat.contains(b)) {
        pat.push_str("_{koerper}");
    }
    let nr = count.to_string();
    for (k, v) in [
        ("{projekt}", project), ("{project}", project), ("{design}", design), ("{modell}", design), ("{model}", design),
        ("{koerper}", body), ("{body}", body), ("{datum}", o.date.as_str()), ("{date}", o.date.as_str()),
        ("{version}", nr.as_str()), ("{nr}", nr.as_str()),
    ] {
        pat = pat.replace(k, v);
    }
    let n = clean_name(&pat);
    if n.is_empty() { design.to_string() } else { n }
}

/// Neuer, noch nicht vorhandener Zwischenordner im stl-Ordner des Modells.
pub fn temp_dir(design: &Path, folders: &[String], id: &str) -> PathBuf {
    stl_dir_for(design, folders).join(format!("{TEMP_PREFIX}{id}"))
}

/// Legt die fertigen Dateien ab. `trash` verschiebt Pfade in den Papierkorb.
pub fn finish(
    design: &Path, files: &[PathBuf], o: &Options, folders: &[String], trash: &dyn Fn(&[PathBuf]) -> Result<(), String>,
) -> Result<Vec<PathBuf>, String> {
    let dir = stl_dir_for(design, folders);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = stem(design);
    let project = library_root_of(design, folders)
        .map(|r| project_of(design, Path::new(r)))
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| name.clone());
    let mut m = read(design);
    m.count += 1;
    m.geometry = o.geometry.clone();
    let source_mtime = fs::metadata(design).map(|md| mtime_ms(&md)).unwrap_or(0.0);
    let many = o.total.max(files.len()) > 1;
    let mut out: Vec<PathBuf> = vec![];
    for f in files {
        let body = stem(f);
        let want = file_name(o, &project, &name, &body, m.count, many);
        let mut to = dir.join(format!("{want}.stl"));
        let mut i = 2;
        while out.iter().any(|x| norm(x) == norm(&to)) {
            to = dir.join(format!("{want}_{i}.stl"));
            i += 1;
        }
        let key = |p: &Path| p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if to.exists() && !owned(&to, m.files.get(&key(&to))) && trash(std::slice::from_ref(&to)).is_err() {
            // lässt sich die fremde Datei nicht wegräumen, bleibt sie stehen
            while to.exists() || out.contains(&to) {
                to = dir.join(format!("{want}_{i}.stl"));
                i += 1;
            }
        }
        fs::rename(f, &to).map_err(|e| e.to_string())?;
        if let Ok(md) = fs::metadata(&to) {
            m.files.insert(key(&to), Entry { body, source_mtime, size: md.len(), mtime: mtime_ms(&md) });
        }
        out.push(to);
    }
    // eigene Exporte von Körpern, die es nicht mehr gibt: in den Papierkorb
    if !o.partial && !KEEPS.iter().any(|k| o.pattern.contains(k)) {
        let old: Vec<PathBuf> = m
            .files
            .iter()
            .map(|(n, e)| (dir.join(n), e))
            .filter(|(p, e)| p.exists() && !out.iter().any(|x| norm(x) == norm(p)) && owned(p, Some(e)))
            .map(|(p, _)| p)
            .collect();
        if !old.is_empty() {
            let _ = trash(&old);
        }
    }
    m.files.retain(|n, _| dir.join(n).exists());
    write_atomic(&sidecar_for(design).join(FILE), &serde_json::to_string_pretty(&m).unwrap_or_default())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct Env {
        _d: tempfile::TempDir,
        design: PathBuf,
        folders: Vec<String>,
        trashed: RefCell<Vec<String>>,
        n: RefCell<u32>,
    }
    impl Env {
        fn new() -> Self {
            let d = tempfile::tempdir().unwrap();
            let r = d.path().join("lib");
            let design = r.join("Speedbuild/f3d/Rahmen.f3d");
            fs::create_dir_all(design.parent().unwrap()).unwrap();
            fs::write(&design, "x").unwrap();
            let folders = vec![r.to_string_lossy().into_owned()];
            Env { _d: d, design, folders, trashed: RefCell::default(), n: RefCell::new(0) }
        }
        fn export(&self, bodies: &[&str], o: Options) -> Vec<String> {
            *self.n.borrow_mut() += 1;
            let t = temp_dir(&self.design, &self.folders, &self.n.borrow().to_string());
            fs::create_dir_all(&t).unwrap();
            let files: Vec<PathBuf> = bodies.iter().map(|b| t.join(format!("{b}.stl"))).collect();
            for f in &files {
                fs::write(f, format!("{}{}", f.display(), self.n.borrow())).unwrap();
            }
            let del = |p: &[PathBuf]| {
                for x in p {
                    self.trashed.borrow_mut().push(x.file_name().unwrap().to_string_lossy().into_owned());
                    fs::remove_file(x).unwrap();
                }
                Ok(())
            };
            let v = finish(&self.design, &files, &o, &self.folders, &del).unwrap();
            assert!(v.iter().all(|p| p.is_file()));
            v.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect()
        }
        fn dir(&self) -> PathBuf {
            stl_dir_for(&self.design, &self.folders)
        }
    }

    #[test]
    fn foreign_files_survive() {
        let e = Env::new();
        fs::create_dir_all(e.dir()).unwrap();
        fs::write(e.dir().join("von Hand repariert.stl"), "wertvoll").unwrap();
        fs::write(e.dir().join("Speedbuild.stl"), "auch von Hand").unwrap();
        assert_eq!(e.export(&["Koerper1"], Options::default()), ["Speedbuild.stl"]);
        assert_eq!(*e.trashed.borrow(), ["Speedbuild.stl"]); // fremd: Papierkorb
        assert_eq!(e.export(&["Koerper1"], Options::default()), ["Speedbuild.stl"]);
        assert_eq!(e.trashed.borrow().len(), 1); // eigene Datei: einfach ersetzt
        // von Hand überschrieben -> gilt wieder als fremd
        fs::write(e.dir().join("Speedbuild.stl"), "nochmals von Hand geändert").unwrap();
        e.export(&["Koerper1"], Options::default());
        assert_eq!(e.trashed.borrow().len(), 2);
        assert_eq!(fs::read_to_string(e.dir().join("von Hand repariert.stl")).unwrap(), "wertvoll");
    }

    #[test]
    fn obsolete_bodies_and_partial() {
        let e = Env::new();
        assert_eq!(e.export(&["Arm", "Platte"], Options::default()), ["Speedbuild_Arm.stl", "Speedbuild_Platte.stl"]);
        assert_eq!(e.export(&["Arm"], Options { partial: true, total: 2, ..Default::default() }), ["Speedbuild_Arm.stl"]);
        assert!(e.dir().join("Speedbuild_Platte.stl").exists() && e.trashed.borrow().is_empty());
        assert_eq!(e.export(&["Arm", "Deckel"], Options::default()), ["Speedbuild_Arm.stl", "Speedbuild_Deckel.stl"]);
        assert_eq!(*e.trashed.borrow(), ["Speedbuild_Platte.stl"]);
    }

    #[test]
    fn patterns() {
        let e = Env::new();
        let o = |p: &str| Options { pattern: p.into(), date: "2026-12-16".into(), ..Default::default() };
        assert_eq!(e.export(&["Arm"], o("{design}_{datum}_v{version}")), ["Rahmen_2026-12-16_v1.stl"]);
        assert_eq!(e.export(&["Arm"], o("{design}_{date}_v{version}")), ["Rahmen_2026-12-16_v2.stl"]);
        assert!(e.trashed.borrow().is_empty()); // datierte Exporte bleiben alle
        assert_eq!(e.export(&["A", "B"], o("{project}")), ["Speedbuild_A.stl", "Speedbuild_B.stl"]);
        assert_eq!(e.export(&["A", "B"], o("fest {koerper}/..\\x")).len(), 2);
        assert!(fs::read_dir(e.dir()).unwrap().count() > 0);
    }

    #[test]
    fn stale() {
        let e = Env::new();
        let mt = mtime_ms(&fs::metadata(&e.design).unwrap());
        let (dir, later) = (e.dir(), mt + 60_000.0);
        let g = |v: f64| vec![Body { name: "A".into(), faces: 6, v: vec![v, 2.0] }];
        assert_eq!(age(&e.design, mt, &dir, None), Age::Current); // noch kein Export
        e.export(&["A"], Options { geometry: Some(g(1.0)), ..Default::default() });
        assert_eq!(age(&e.design, mt, &dir, None), Age::Current);
        // Datei neu geschrieben, Modell gleich (auch mit Rechenrauschen)
        assert_eq!(age(&e.design, later, &dir, Some(&g(1.000_000_1))), Age::Current);
        assert_eq!(age(&e.design, later, &dir, Some(&g(1.01))), Age::Stale);
        assert_eq!(age(&e.design, later, &dir, None), Age::Unsure);
        // Exporte von Version 2.1 haben keine Kennzahlen: nie «veraltet» behaupten
        fs::remove_file(sidecar_for(&e.design).join(FILE)).unwrap();
        assert_eq!(age(&e.design, later, &dir, Some(&g(1.0))), Age::Unsure);
        assert_eq!(age(&e.design, mt, &dir, None), Age::Current);
    }
}
