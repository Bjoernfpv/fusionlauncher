//! Fusion finden. Reihenfolge:
//! 1) Pfad aus den Einstellungen (auch .lnk)
//! 2) offizielle Fusion-Verknüpfung (Startmenü / Desktop)
//! 3) FusionLauncher.exe, neben der FusionLauncher.exe.ini liegt
//!    (nur der echte Starter hat die .ini – die gleichnamigen Dateien in den
//!    Versionsordnern lösen "Configuration file … missing" aus)
//! 4) neueste Fusion360.exe als Notlösung
//!
//! Das Auflösen von .lnk-Verknüpfungen braucht Windows-COM und wird deshalb
//! von der App als Funktion hereingereicht.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub exe: PathBuf,
    pub args: Vec<String>,
}

/// Teilt eine Argumentzeile aus einer Verknüpfung auf (Anführungszeichen beachten).
pub fn split_args(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quoted = false;
    let mut any = false;
    for ch in s.chars() {
        match ch {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            c => {
                cur.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(cur);
    }
    out
}

pub struct Places {
    pub roaming_appdata: PathBuf,
    pub program_data: PathBuf,
    pub local_appdata: PathBuf,
    pub desktop: Option<PathBuf>,
}

fn newest(cands: impl Iterator<Item = (PathBuf, SystemTime)>) -> Option<PathBuf> {
    cands.max_by_key(|(_, t)| *t).map(|(p, _)| p)
}

/// `resolve_lnk` liefert für eine .lnk-Datei (Ziel, Argumentzeile).
pub fn find(
    configured: &str,
    places: &Places,
    resolve_lnk: &dyn Fn(&Path) -> Option<(PathBuf, String)>,
) -> Option<Target> {
    let from_lnk = |lnk: &Path| -> Option<Target> {
        let (t, a) = resolve_lnk(lnk)?;
        t.exists().then(|| Target { exe: t, args: split_args(&a) })
    };

    if !configured.is_empty() {
        let p = Path::new(configured);
        if p.exists() {
            let is_lnk = p.extension().map(|e| e.eq_ignore_ascii_case("lnk")).unwrap_or(false);
            if is_lnk {
                if let Some(t) = from_lnk(p) {
                    return Some(t);
                }
            }
            return Some(Target { exe: p.to_path_buf(), args: vec![] });
        }
    }

    let menus = [
        Some(places.roaming_appdata.join(r"Microsoft\Windows\Start Menu\Programs")),
        Some(places.program_data.join(r"Microsoft\Windows\Start Menu\Programs")),
        places.desktop.clone(),
    ];
    let names = ["Autodesk Fusion.lnk", "Autodesk Fusion 360.lnk", "Fusion 360.lnk"];
    for dir in menus.iter().flatten() {
        for sub in ["Autodesk", ""] {
            for n in names {
                let lnk = if sub.is_empty() { dir.join(n) } else { dir.join(sub).join(n) };
                if lnk.exists() {
                    if let Some(t) = from_lnk(&lnk) {
                        return Some(t);
                    }
                }
            }
        }
    }

    let base = places.local_appdata.join(r"Autodesk\webdeploy\production");
    let dirs: Vec<PathBuf> = fs::read_dir(&base).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    let mtime = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();

    let launcher = newest(dirs.iter().filter_map(|d| {
        let l = d.join("FusionLauncher.exe");
        let ini = d.join("FusionLauncher.exe.ini");
        (l.exists() && ini.exists()).then(|| (l, mtime(&ini).unwrap_or(SystemTime::UNIX_EPOCH)))
    }));
    if let Some(l) = launcher {
        return Some(Target { exe: l, args: vec![] });
    }
    newest(dirs.iter().filter_map(|d| {
        let f = d.join("Fusion360.exe");
        f.exists().then(|| (f.clone(), mtime(&f).unwrap_or(SystemTime::UNIX_EPOCH)))
    }))
    .map(|exe| Target { exe, args: vec![] })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args() {
        assert_eq!(split_args(r#"-a "C:\Pro gram\x" b"#), vec!["-a", r"C:\Pro gram\x", "b"]);
        assert_eq!(split_args(""), Vec::<String>::new());
        assert_eq!(split_args(r#""""#), vec![""]);
    }

    #[test]
    fn prefers_launcher_with_ini() {
        let d = tempfile::tempdir().unwrap();
        let base = d.path().join("local").join(r"Autodesk\webdeploy\production");
        // unter Linux sind Backslashes Teil des Namens – für den Test reicht das
        let mk = |sub: &str, f: &str| {
            let p = base.join(sub).join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, b"x").unwrap();
            p
        };
        mk("aaa", "FusionLauncher.exe"); // ohne .ini -> darf nicht gewählt werden
        let f = mk("aaa", "Fusion360.exe");
        let places = Places {
            roaming_appdata: d.path().join("roam"),
            program_data: d.path().join("pd"),
            local_appdata: d.path().join("local"),
            desktop: None,
        };
        let none = |_: &Path| None;
        assert_eq!(find("", &places, &none).unwrap().exe, f);
        let good = mk("bbb", "FusionLauncher.exe");
        mk("bbb", "FusionLauncher.exe.ini");
        assert_eq!(find("", &places, &none).unwrap().exe, good);
        // Einstellung hat Vorrang
        assert_eq!(find(f.to_str().unwrap(), &places, &none).unwrap().exe, f);
        // Verknüpfung im Startmenü kommt vor webdeploy
        let lnk = places.roaming_appdata.join(r"Microsoft\Windows\Start Menu\Programs").join("Autodesk").join("Autodesk Fusion.lnk");
        fs::create_dir_all(lnk.parent().unwrap()).unwrap();
        fs::write(&lnk, b"lnk").unwrap();
        let ff = f.clone();
        let res = move |_: &Path| Some((ff.clone(), "-x \"a b\"".to_string()));
        let t = find("", &places, &res).unwrap();
        assert_eq!(t.exe, f);
        assert_eq!(t.args, vec!["-x", "a b"]);
    }
}
