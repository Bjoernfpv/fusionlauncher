// Fusion Launcher – Tauri-App (Rust)
// Kein Konsolenfenster unter Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod logfile;
mod platform;
mod tray;
mod update;
mod watch;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

pub struct AppState {
    pub store: fl_core::settings::Store,
    pub bridge_url: String,
    pub watchers: Mutex<Vec<notify::RecommendedWatcher>>,
    /// Zwischenspeicher für STL-Vorschaubilder
    pub thumbs: PathBuf,
    /// Per Doppelklick geöffnete Datei, bis die Oberfläche sie abholt
    pub open_file: Mutex<Option<String>>,
    pub start_hidden: bool,
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Erstes Argument, das eine vorhandene .f3d-Datei ist.
fn f3d_arg(args: &[String]) -> Option<String> {
    args.iter().skip(1).find(|a| a.to_lowercase().ends_with(".f3d") && std::path::Path::new(a).is_file()).cloned()
}

/// %APPDATA%\FusionLauncher – derselbe Ordner wie im Fusion-Add-in.
fn shared_dir(app: &tauri::App) -> PathBuf {
    #[cfg(windows)]
    if let Some(a) = std::env::var_os("APPDATA") {
        return PathBuf::from(a).join("FusionLauncher");
    }
    app.path().config_dir().unwrap_or_else(|_| PathBuf::from(".")).join("FusionLauncher")
}

/// Alte STL-Vorschaubilder entfernen, damit der Zwischenspeicher nicht ewig wächst.
fn tidy_thumbs(dir: PathBuf) {
    std::thread::spawn(move || {
        let mut v: Vec<_> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        v.sort();
        let n = v.len().saturating_sub(3000);
        for (_, p) in v.into_iter().take(n) {
            let _ = std::fs::remove_file(p);
        }
    });
}

fn main() {
    tauri::Builder::default()
        // Nur eine Instanz: ein zweiter Start holt das bestehende Fenster nach vorne
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show_main(app);
            if let Some(f) = f3d_arg(&args) {
                let _ = app.emit("open-file", f);
            }
        }))
        // Mit Symbol im Infobereich läuft der Launcher nach dem Schliessen weiter
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                if tray::enabled(w.app_handle()) {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .setup(|app| {
            let dir = shared_dir(app);
            let _ = std::fs::create_dir_all(&dir);
            logfile::init(&dir);
            let store = fl_core::settings::Store::new(dir);
            // Erster Start auf einem neuen PC: Arbeitsordner "Dokumente\Fusion Launcher"
            let docs = app.path().document_dir().unwrap_or_else(|_| PathBuf::from("."));
            let _ = store.ensure_first_run(&docs.join("Fusion Launcher"));
            let args: Vec<String> = std::env::args().collect();
            let thumbs = app.path().app_local_data_dir().unwrap_or_else(|_| PathBuf::from(".")).join("stl-thumbs");
            let _ = app.asset_protocol_scope().allow_directory(&thumbs, false);
            let tray_on = store.read().extra.get("tray").and_then(|v| v.as_bool()).unwrap_or(false);
            let start_hidden = tray_on && args.iter().any(|a| a == "--hidden");
            tidy_thumbs(thumbs.clone());
            app.manage(AppState {
                store,
                bridge_url: std::env::var("FL_BRIDGE_URL").unwrap_or_else(|_| fl_core::bridge::DEFAULT_URL.into()),
                watchers: Mutex::new(vec![]),
                thumbs,
                open_file: Mutex::new(f3d_arg(&args)),
                start_hidden,
            });
            watch::refresh(app.handle());

            // Gezeigt wird das Fenster, sobald die Oberfläche fertig ist (Befehl `ready`),
            // spätestens aber nach einigen Sekunden, falls dabei etwas schiefgeht.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.maximize();
                if start_hidden {
                    let _ = w.hide();
                }
            }
            if !start_hidden {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if h.get_webview_window("main").is_some_and(|w| !w.is_visible().unwrap_or(true)) {
                        show_main(&h);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_settings,
            commands::add_folder,
            commands::remove_folder,
            commands::pick_fusion_exe,
            commands::scan_library,
            commands::save_stl_thumb,
            commands::read_preview,
            commands::stl_dir,
            commands::create_project,
            commands::delete_files,
            commands::delete_project,
            commands::rename_file,
            commands::rename_project,
            commands::duplicate_file,
            commands::clip_copy_files,
            commands::clip_paste_files,
            commands::clip_write_text,
            commands::clip_read_text,
            commands::export_stl,
            commands::bridge_call,
            commands::launch_fusion,
            commands::new_file_dialog,
            commands::show_in_folder,
            commands::open_dir,
            commands::open_history,
            commands::open_stl_folder,
            commands::open_file,
            commands::move_files,
            commands::add_files,
            commands::set_info,
            commands::pick_print_photo,
            commands::print_photo_path,
            commands::list_versions,
            commands::label_version,
            commands::snapshot_version,
            commands::restore_version,
            commands::delete_version,
            commands::read_bodies,
            commands::export_project_zip,
            commands::import_project_zip,
            commands::list_templates,
            commands::save_template,
            commands::delete_template,
            commands::storage_report,
            commands::list_slicers,
            commands::pick_slicer,
            commands::open_in_slicer,
            commands::set_language,
            commands::system_state,
            commands::set_autostart,
            commands::set_f3d_default,
            commands::apply_tray,
            commands::take_open_file,
            commands::ready,
            commands::quit,
            commands::check_update,
            commands::install_update,
            commands::log_error,
            commands::error_report,
        ])
        .run(tauri::generate_context!())
        .expect("Fusion Launcher konnte nicht gestartet werden");
}
