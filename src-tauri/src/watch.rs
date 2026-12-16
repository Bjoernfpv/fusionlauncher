//! Arbeitsordner beobachten und die Oberfläche bei Änderungen benachrichtigen.
//! Mehrere Änderungen kurz hintereinander werden zu einem Ereignis zusammengefasst.

use crate::AppState;
use notify::{RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub fn refresh(app: &AppHandle) {
    let state = app.state::<AppState>();
    let folders = state.store.read().folders;

    // Vorschaubilder aus den Arbeitsordnern dürfen angezeigt werden
    let scope = app.asset_protocol_scope();
    for f in &folders {
        let _ = scope.allow_directory(f, true);
    }

    let mut list = state.watchers.lock().unwrap();
    list.clear(); // alte Beobachter beenden (ihr Kanal schliesst sich)

    let (tx, rx) = mpsc::channel::<()>();
    for f in &folders {
        let tx = tx.clone();
        let w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if res.is_ok() {
                let _ = tx.send(());
            }
        });
        if let Ok(mut w) = w {
            if w.watch(Path::new(f), RecursiveMode::Recursive).is_ok() {
                list.push(w);
            }
        }
    }
    drop(tx);

    let app = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            // warten, bis 600 ms lang Ruhe ist
            loop {
                match rx.recv_timeout(Duration::from_millis(600)) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            let _ = app.emit("library-changed", ());
        }
    });
}
