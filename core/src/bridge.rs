//! Verbindung zum Fusion-Add-in "FusionLauncherBridge" (HTTP auf 127.0.0.1:47890).
//! Jede Anfrage trägt das Token aus %APPDATA%\FusionLauncher\bridge-token.

use crate::lang::t;
use serde_json::{json, Value};
use std::time::Duration;

pub const DEFAULT_URL: &str = "http://127.0.0.1:47890";

fn offline(msg: &str) -> Value {
    json!({ "ok": false, "offline": true, "error": msg })
}

/// Ruft eine Route des Add-ins auf. Liefert immer ein JSON-Objekt mit `ok`.
pub fn call(base_url: &str, token: &str, route: &str, payload: &Value) -> Value {
    let route = route.trim_matches('/');
    // nur bekannte Routen weiterreichen
    const ROUTES: &[&str] = &["status", "open", "new", "writeback", "export-stl", "previews", "discard", "bodies"];
    if !ROUTES.contains(&route) {
        return json!({ "ok": false, "error": format!("{}: {route}", t("Unbekannte Aktion", "Unknown action")) });
    }
    let is_status = route == "status";
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(3))
        .timeout(if is_status { Duration::from_secs(4) } else { Duration::from_secs(600) })
        .build();
    let url = format!("{}/{}", base_url.trim_end_matches('/'), route);
    let req = if is_status { agent.get(&url) } else { agent.post(&url) }
        .set("X-FL-Token", token)
        .set("Content-Type", "application/json");
    let res = if is_status { req.call() } else { req.send_string(&payload.to_string()) };

    let resp = match res {
        Ok(r) => r,
        Err(ureq::Error::Status(403, _)) => return offline(t("Token stimmt nicht – Add-in neu starten.", "Token mismatch – restart the add-in.")),
        // Add-in aus einer älteren Version, das diese Aktion noch nicht kennt
        Err(ureq::Error::Status(404, _)) => {
            return json!({ "ok": false, "error": t(
                "Das Fusion-Add-in ist noch die alte Version. Bitte Fusion einmal neu starten.",
                "The Fusion add-in is still the old version. Please restart Fusion once.") })
        }
        Err(ureq::Error::Status(_, r)) => r, // das Add-in schickt bei Fehlern JSON mit ok:false
        Err(_) => return offline(t("Fusion bzw. Bridge-Add-in nicht erreichbar.", "Fusion or the bridge add-in cannot be reached.")),
    };
    let status = resp.status();
    match resp.into_string().ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        Some(v) if v.is_object() => v,
        _ => json!({ "ok": false, "error": format!("HTTP {status}") }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    /// Mini-Server, der genau eine Anfrage mit `code` und `body` beantwortet
    /// und die empfangene Anfrage zurückgibt.
    fn serve_once(code: u16, body: &'static str) -> (String, thread::JoinHandle<String>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let h = thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = vec![0u8; 8192];
            let mut got = Vec::new();
            loop {
                let n = c.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
                let txt = String::from_utf8_lossy(&got);
                if let Some(i) = txt.find("\r\n\r\n") {
                    let len = txt
                        .lines()
                        .find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                        .unwrap_or(0);
                    if got.len() >= i + 4 + len {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            let resp = format!(
                "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            c.write_all(resp.as_bytes()).unwrap();
            String::from_utf8_lossy(&got).into_owned()
        });
        (url, h)
    }

    #[test]
    fn status_ok_sends_token() {
        let (url, h) = serve_once(200, r#"{"ok":true,"docs":[]}"#);
        let v = call(&url, "geheim", "status", &json!({}));
        assert_eq!(v["ok"], true);
        let req = h.join().unwrap();
        assert!(req.starts_with("GET /status"));
        assert!(req.to_lowercase().contains("x-fl-token: geheim"));
    }

    #[test]
    fn post_payload_and_error_body() {
        let (url, h) = serve_once(500, r#"{"ok":false,"error":"Datei nicht gefunden"}"#);
        let v = call(&url, "t", "open", &json!({"path":"C:\\a.f3d"}));
        assert_eq!(v["ok"], false);
        assert_eq!(v["error"], "Datei nicht gefunden");
        let req = h.join().unwrap();
        assert!(req.starts_with("POST /open"));
        assert!(req.contains(r#"{"path":"C:\\a.f3d"}"#));
    }

    #[test]
    fn forbidden_and_offline() {
        let (url, h) = serve_once(403, r#"{"ok":false,"error":"forbidden"}"#);
        let v = call(&url, "falsch", "status", &json!({}));
        assert_eq!(v["offline"], true);
        h.join().unwrap();
        let v = call("http://127.0.0.1:9", "t", "status", &json!({}));
        assert_eq!(v["offline"], true);
        let v = call("http://127.0.0.1:9", "t", "rm-rf", &json!({}));
        assert!(v["error"].as_str().unwrap().contains("Unbekannte"));
    }
}
