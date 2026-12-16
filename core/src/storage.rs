//! Speicherplatz je Projekt und doppelte Dateien.

use crate::library::{has_ext, is_hidden, project_of, s};
use crate::SIDECAR;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub library: String,
    pub project: String,
    pub designs: u64,
    pub stl: u64,
    pub versions: u64,
    pub previews: u64,
    pub other: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Same {
    pub size: u64,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Report {
    pub projects: Vec<Usage>,
    pub duplicates: Vec<Same>,
}

pub fn sha256_hex(file: &Path) -> io::Result<String> {
    let mut f = File::open(file)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn walk(dir: &Path, in_side: bool, in_hist: bool, f: &mut dyn FnMut(PathBuf, u64, bool, bool)) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let Ok(ft) = e.file_type() else { continue };
        let name = e.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            walk(&e.path(), in_side || name == SIDECAR, in_hist || (in_side && name == "history"), f);
        } else if ft.is_file() {
            f(e.path(), e.metadata().map(|m| m.len()).unwrap_or(0), in_side, in_hist);
        }
    }
}

pub fn report(folders: &[String]) -> Report {
    let mut use_: BTreeMap<(String, String), Usage> = BTreeMap::new();
    let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
    for root in folders {
        walk(Path::new(root), false, false, &mut |p, size, side, hist| {
            let project = project_of(&p, Path::new(root));
            // Designs direkt im Arbeitsordner: deren Nebenordner gehören zu «ohne Projekt»
            let project = if is_hidden(&project) || project.eq_ignore_ascii_case(crate::STL_DIR) { String::new() } else { project };
            let u = use_.entry((root.clone(), project.clone())).or_insert_with(|| Usage {
                library: root.clone(), project, ..Default::default()
            });
            let slot = match () {
                _ if hist => &mut u.versions,
                _ if side => &mut u.previews,
                _ if has_ext(&p, "f3d") => &mut u.designs,
                _ if has_ext(&p, "stl") => &mut u.stl,
                _ => &mut u.other,
            };
            *slot += size;
            u.total += size;
            if !side && size > 0 && !p.file_name().map(|n| is_hidden(&n.to_string_lossy())).unwrap_or(true) {
                by_size.entry(size).or_default().push(p);
            }
        });
    }
    let mut duplicates = vec![];
    for (size, files) in by_size.into_iter().filter(|(_, v)| v.len() > 1) {
        let mut by_hash: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for p in files {
            if let Ok(h) = sha256_hex(&p) {
                by_hash.entry(h).or_default().push(s(&p));
            }
        }
        for (_, mut v) in by_hash.into_iter().filter(|(_, v)| v.len() > 1) {
            v.sort();
            v.dedup(); // überlappende Arbeitsordner
            if v.len() > 1 {
                duplicates.push(Same { size, files: v });
            }
        }
    }
    duplicates.sort_by_key(|d| std::cmp::Reverse(d.size * (d.files.len() as u64 - 1)));
    let mut projects: Vec<Usage> = use_.into_values().collect();
    projects.sort_by_key(|u| std::cmp::Reverse(u.total));
    Report { projects, duplicates }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_and_finds_duplicates() {
        let d = tempfile::tempdir().unwrap();
        for (p, c) in [
            ("A/f3d/x.f3d", "gleich"), ("B/f3d/y.f3d", "gleich"), ("B/f3d/z.f3d", "andere"),
            ("A/f3d/.fusionlauncher/x/history/x_1.f3d", "gleich"), ("A/f3d/.fusionlauncher/x/thumb.png", "1234"),
            ("A/stl/x/a.stl", "12"), ("A/files/plan.pdf", "123"),
        ] {
            let p = d.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, c).unwrap();
        }
        let r = report(&[d.path().to_string_lossy().into_owned()]);
        let a = r.projects.iter().find(|u| u.project == "A").unwrap();
        assert_eq!((a.designs, a.versions, a.previews, a.stl, a.other, a.total), (6, 6, 4, 2, 3, 21));
        assert_eq!(r.duplicates.len(), 1);
        assert_eq!(r.duplicates[0].files.len(), 2);
    }
}
