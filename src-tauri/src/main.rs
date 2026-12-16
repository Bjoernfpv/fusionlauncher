// Fusion Launcher – Tauri-App (Rust)
// Kein Konsolenfenster unter Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod platform;
mod watch;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    pub store: fl_core::settings::Store,
    pub bridge_url: String,
    pub watchers: Mutex<Vec<notify::RecommendedWatcher>>,
}

/// %APPDATA%\FusionLauncher – derselbe Ordner wie im Fusion-Add-in.
fn shared_dir(app: &tauri::App) -> PathBuf {
    #[cfg(windows)]
    if let Some(a) = std::env::var_os("APPDATA") {
        return PathBuf::from(a).join("FusionLauncher");
    }
    app.path().config_dir().unwrap_or_else(|_| PathBuf::from(".")).join("FusionLauncher")
}

fn main() {
    tauri::Builder::default()
        // Nur eine Instanz: ein zweiter Start holt das bestehende Fenster nach vorne
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .setup(|app| {
            let store = fl_core::settings::Store::new(shared_dir(app));
            // Erster Start auf einem neuen PC: Arbeitsordner "Dokumente\Fusion Launcher"
            let docs = app.path().document_dir().unwrap_or_else(|_| PathBuf::from("."));
            let _ = store.ensure_first_run(&docs.join("Fusion Launcher"));
            app.manage(AppState {
                store,
                bridge_url: std::env::var("FL_BRIDGE_URL").unwrap_or_else(|_| fl_core::bridge::DEFAULT_URL.into()),
                watchers: Mutex::new(vec![]),
            });
            watch::refresh(app.handle());

            if let Some(w) = app.get_webview_window("main") {
                let _ = w.maximize();
                let _ = w.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_settings,
            commands::add_folder,
            commands::remove_folder,
            commands::scan_library,
            commands::read_preview,
            commands::bridge_call,
            commands::launch_fusion,
            commands::pick_fusion_exe,
            commands::new_file_dialog,
            commands::show_in_folder,
            commands::open_history,
            commands::stl_dir,
            commands::open_stl_folder,
            commands::create_project,
            commands::open_dir,
            commands::open_file,
            commands::delete_file,
            commands::delete_project,
            commands::rename_file,
            commands::rename_project,
            commands::duplicate_file,
            commands::clip_copy_files,
            commands::clip_paste_files,
            commands::clip_write_text,
            commands::clip_read_text,
        ])
        .run(tauri::generate_context!())
        .expect("Fusion Launcher konnte nicht gestartet werden");
}
