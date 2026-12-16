//! Logdatei `%APPDATA%\FusionLauncher\launcher.log` und Fehlerbericht.

use fl_core::archive;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static FILE: OnceLock<PathBuf> = OnceLock::new();
const MAX: u64 = 1024 * 1024;

pub fn init(dir: &Path) {
    let _ = FILE.set(dir.join("launcher.log"));
    let old = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |i| {
        write(&format!("PANIC {i}"));
        old(i);
    }));
    write(&format!("Start {}", env!("CARGO_PKG_VERSION")));
}

pub fn write(msg: &str) {
    let Some(f) = FILE.get() else { return };
    if fs::metadata(f).map(|m| m.len() > MAX).unwrap_or(false) {
        let _ = fs::rename(f, f.with_extension("old.log"));
    }
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut h) = fs::OpenOptions::new().create(true).append(true).open(f) {
        let _ = writeln!(h, "{}  {}", utc(secs), msg.replace('\n', "\n    "));
    }
}

/// Sekunden seit 1970 als `JJJJ-MM-TT HH:MM:SSZ`
fn utc(secs: u64) -> String {
    let (d, s) = ((secs / 86400) as i64, secs % 86400);
    let z = d + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{:02} {:02}:{:02}:{:02}Z", doy - (153 * mp + 2) / 5 + 1, s / 3600, s / 60 % 60, s % 60)
}

fn tail(p: &Path) -> String {
    let Ok(mut f) = fs::File::open(p) else { return String::new() };
    let n = f.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = f.seek(SeekFrom::Start(n.saturating_sub(300_000)));
    let mut b = vec![];
    let _ = f.read_to_end(&mut b);
    String::from_utf8_lossy(&b).into_owned()
}

/// Packt Logs und Einstellungen in ein ZIP. Das Token fehlt bewusst, der
/// Benutzername in Pfaden wird ersetzt. Gesendet wird nichts.
pub fn report(dir: &Path, to: &Path, info: &str) -> Result<(), String> {
    let home = ["USERPROFILE", "HOME"].iter().find_map(std::env::var_os).map(|h| h.to_string_lossy().into_owned()).unwrap_or_default();
    let clean = |s: String| -> Vec<u8> {
        if home.len() < 4 {
            return s.into_bytes();
        }
        s.replace(&home.replace('\\', "\\\\"), "%USERPROFILE%").replace(&home, "%USERPROFILE%").into_bytes()
    };
    archive::write_bundle(
        to,
        &[
            ("info.txt".into(), clean(info.into())),
            ("launcher.log".into(), clean(tail(&dir.join("launcher.log")))),
            ("bridge.log".into(), clean(tail(&dir.join("bridge.log")))),
            ("launcher-settings.json".into(), clean(tail(&dir.join(fl_core::settings::SETTINGS_FILE)))),
        ],
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn dates() {
        assert_eq!(super::utc(0), "1970-01-01 00:00:00Z");
        assert_eq!(super::utc(1_797_404_136), "2026-12-16 06:55:36Z");
        assert_eq!(super::utc(1_709_210_096), "2024-02-29 12:34:56Z");
    }
}
