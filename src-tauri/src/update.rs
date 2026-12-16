//! Updates vom eigenen Server laden. Geladen wird nur von der festen Adresse
//! in `fl_core::update`, und gestartet nur, was zur Prüfsumme passt.

use fl_core::lang::t;
use fl_core::storage::sha256_hex;
use fl_core::update::{self, Latest};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn agent(total: u64) -> Result<ureq::Agent, String> {
    let b = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(total))
        .redirects(0)
        .user_agent(concat!("FusionLauncher/", env!("CARGO_PKG_VERSION")));
    #[cfg(windows)]
    let b = b.tls_connector(std::sync::Arc::new(native_tls::TlsConnector::new().map_err(|e| e.to_string())?));
    Ok(b.build())
}

fn get(url: &str, secs: u64) -> Result<ureq::Response, String> {
    let r = agent(secs)?.get(url).call().map_err(|e| {
        crate::logfile::write(&format!("Update: {e}"));
        t("Der Update-Server ist nicht erreichbar.", "The update server cannot be reached.").to_string()
    })?;
    if r.status() != 200 {
        return Err(t("Der Update-Server ist nicht erreichbar.", "The update server cannot be reached.").into());
    }
    Ok(r)
}

/// Neuste Version auf dem Server. `stamp` umgeht Zwischenspeicher.
pub fn check(url: &str, stamp: u64) -> Result<Latest, String> {
    let mut s = String::new();
    get(&format!("{url}?t={stamp}"), 20)?.into_reader().take(256 * 1024).read_to_string(&mut s).map_err(|e| e.to_string())?;
    update::parse(&s)
}

/// Lädt die Setup-Datei nach `dir` und prüft Grösse und Prüfsumme.
pub fn download(url: &str, l: &Latest, dir: &Path, progress: &dyn Fn(u64)) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let to = dir.join(&l.file);
    if verify(&to, l).is_ok() {
        return Ok(to);
    }
    let part = dir.join(format!("{}.part", l.file));
    let mut r = get(url, 1800)?.into_reader().take(l.size + 1);
    let mut f = File::create(&part).map_err(|e| e.to_string())?;
    let (mut buf, mut sum) = (vec![0u8; 1 << 16], 0u64);
    loop {
        let n = r.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        f.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        sum += n as u64;
        progress(sum);
    }
    drop(f);
    if let Err(e) = verify(&part, l) {
        let _ = fs::remove_file(&part);
        return Err(e);
    }
    fs::rename(&part, &to).map_err(|e| e.to_string())?;
    Ok(to)
}

pub fn verify(file: &Path, l: &Latest) -> Result<(), String> {
    let size = fs::metadata(file).map_err(|e| e.to_string())?.len();
    if size == l.size && sha256_hex(file).map_err(|e| e.to_string())?.eq_ignore_ascii_case(&l.sha256) {
        return Ok(());
    }
    Err(t(
        "Die geladene Datei stimmt nicht mit der Prüfsumme überein und wurde verworfen.",
        "The downloaded file does not match its checksum and was discarded.",
    )
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn serve(body: Vec<u8>, n: usize) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let a = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for _ in 0..n {
                let (mut c, _) = l.accept().unwrap();
                let _ = c.read(&mut [0u8; 4096]);
                let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = c.write_all(&body);
            }
        });
        a
    }

    #[test]
    fn download_checks_hash() {
        let d = tempfile::tempdir().unwrap();
        let data = vec![7u8; 100_000];
        fs::write(d.path().join("x"), &data).unwrap();
        let mut l = Latest {
            version: "9.0.0".into(), file: "Setup.exe".into(), size: data.len() as u64,
            sha256: sha256_hex(&d.path().join("x")).unwrap(), notes: Default::default(),
        };
        let m = serve(serde_json::to_vec(&l).unwrap(), 1);
        assert_eq!(check(&m, 1).unwrap().version, "9.0.0");
        let p = download(&serve(data.clone(), 1), &l, &d.path().join("u"), &|_| {}).unwrap();
        assert_eq!(fs::read(&p).unwrap(), data);
        // manipulierte Datei auf der Platte fällt beim Start auf
        fs::write(&p, vec![8u8; 100_000]).unwrap();
        assert!(verify(&p, &l).is_err());
        l.sha256 = "0".repeat(64);
        assert!(download(&serve(data, 1), &l, &d.path().join("v"), &|_| {}).is_err());
        assert_eq!(fs::read_dir(d.path().join("v")).unwrap().count(), 0);
        assert!(check("http://127.0.0.1:9", 1).is_err());
    }
}
