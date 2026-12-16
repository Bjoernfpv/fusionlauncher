//! Befehle, die die Oberfläche aufruft (window.fl.* in frontend/fl-api.js).

use crate::{platform, watch, AppState};
use fl_core::{bridge, library, ops, settings::Settings, SIDECAR};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{ipc::Response, AppHandle, State, WebviewWindow};

type R<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ------------------------------------------------------------------ Einstellungen
#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Settings {
    state.store.read()
}

#[tauri::command]
pub fn set_settings(app: AppHandle, state: State<AppState>, patch: Value) -> R<Settings> {
    let s = state.store.patch(&patch).map_err(err)?;
    watch::refresh(&app);
    Ok(s)
}

#[tauri::command]
pub async fn add_folder(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) -> R<Settings> {
    let pick = rfd::AsyncFileDialog::new()
        .set_title("Arbeitsordner wählen")
        .set_parent(&window)
        .pick_folder()
        .await;
    let Some(dir) = pick else { return Ok(state.store.read()) };
    let s = state.store.add_folder(&dir.path().to_string_lossy()).map_err(err)?;
    watch::refresh(&app);
    Ok(s)
}

#[tauri::command]
pub fn remove_folder(app: AppHandle, state: State<AppState>, folder: String) -> R<Settings> {
    let s = state.store.remove_folder(&folder).map_err(err)?;
    watch::refresh(&app);
    Ok(s)
}

#[tauri::command]
pub async fn pick_fusion_exe(window: WebviewWindow, state: State<'_, AppState>) -> R<Settings> {
    let pick = rfd::AsyncFileDialog::new()
        .set_title("Fusion-Programm wählen")
        .add_filter("Programm oder Verknüpfung", &["exe", "lnk"])
        .set_parent(&window)
        .pick_file()
        .await;
    let Some(p) = pick else { return Ok(state.store.read()) };
    state.store.patch(&json!({ "fusionPath": p.path().to_string_lossy() })).map_err(err)
}

// ------------------------------------------------------------------ Bibliothek
#[tauri::command]
pub async fn scan_library(state: State<'_, AppState>) -> R<library::Library> {
    let folders = state.store.read().folders;
    tauri::async_runtime::spawn_blocking(move || library::scan(&folders)).await.map_err(err)
}

/// Liefert eine STL-Datei roh an den 3D-Viewer (ArrayBuffer, kein JSON).
#[tauri::command]
pub fn read_preview(file: String) -> R<Response> {
    let p = Path::new(&file);
    let is_stl = p.extension().map(|e| e.eq_ignore_ascii_case("stl")).unwrap_or(false);
    if !is_stl {
        return Err("Nur STL-Dateien".into());
    }
    std::fs::read(p).map(Response::new).map_err(err)
}

#[tauri::command]
pub fn stl_dir(state: State<AppState>, file: String) -> String {
    library::stl_dir_for(Path::new(&file), &state.store.read().folders).to_string_lossy().into_owned()
}

#[tauri::command]
pub fn create_project(root: String, name: String) -> Value {
    match library::create_project(Path::new(&root), &name) {
        Ok((name, dir)) => json!({ "ok": true, "name": name, "path": dir.to_string_lossy() }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

// ------------------------------------------------------------------ Dateiaktionen
#[cfg(windows)]
fn owner(w: &WebviewWindow) -> isize {
    w.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}
#[cfg(not(windows))]
fn owner(_: &WebviewWindow) -> isize {
    0
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

/// Design oder STL-Datei in den Papierkorb verschieben.
#[tauri::command]
pub async fn delete_file(window: WebviewWindow, state: State<'_, AppState>, file: String, with_stl: bool) -> R<()> {
    let folders = state.store.read().folders;
    let hwnd = owner(&window);
    blocking(move || {
        let f = Path::new(&file);
        let plan = ops::plan_delete_file(f, with_stl, &folders)?;
        platform::trash(hwnd, &plan)?;
        ops::tidy_after_delete(f);
        Ok(())
    })
    .await
}

/// Ganzes Projekt (Ordner mit f3d und stl) in den Papierkorb verschieben.
#[tauri::command]
pub async fn delete_project(window: WebviewWindow, state: State<'_, AppState>, dir: String) -> R<()> {
    let folders = state.store.read().folders;
    let hwnd = owner(&window);
    blocking(move || platform::trash(hwnd, &ops::plan_delete_project(Path::new(&dir), &folders)?)).await
}

#[tauri::command]
pub fn rename_file(state: State<AppState>, file: String, name: String) -> R<PathBuf> {
    ops::rename_file(Path::new(&file), &name, &state.store.read().folders)
}

#[tauri::command]
pub fn rename_project(state: State<AppState>, dir: String, name: String) -> R<PathBuf> {
    ops::rename_project(Path::new(&dir), &name, &state.store.read().folders)
}

#[tauri::command]
pub async fn duplicate_file(state: State<'_, AppState>, file: String) -> R<PathBuf> {
    let folders = state.store.read().folders;
    blocking(move || ops::duplicate_file(Path::new(&file), &folders)).await
}

#[tauri::command]
pub fn clip_copy_files(files: Vec<PathBuf>) -> R<()> {
    platform::copy_files(&files)
}

#[tauri::command]
pub async fn clip_paste_files(state: State<'_, AppState>, root: String, project: String) -> R<Vec<PathBuf>> {
    let folders = state.store.read().folders;
    blocking(move || ops::paste(&platform::clipboard_files(), &root, &project, &folders)).await
}

#[tauri::command]
pub fn clip_write_text(text: String) -> R<()> {
    platform::copy_text(&text)
}

#[tauri::command]
pub fn clip_read_text() -> String {
    platform::clipboard_text()
}

// ------------------------------------------------------------------ Fusion
/// Exportierte STL-Dateien tragen den Namen des Projekts. Das passiert hier und
/// nicht im Add-in, damit es auch mit einem noch nicht neu geladenen Add-in stimmt.
fn name_exports(res: &mut Value, payload: &Value, folders: &[String]) {
    let Some(design) = payload["path"].as_str() else { return };
    let files: Vec<PathBuf> =
        res["files"].as_array().into_iter().flatten().filter_map(|f| f.as_str()).map(PathBuf::from).collect();
    res["files"] = json!(ops::strings(&ops::name_exports(Path::new(design), &files, folders)));
}

#[tauri::command]
pub async fn bridge_call(state: State<'_, AppState>, route: String, payload: Option<Value>) -> R<Value> {
    let url = state.bridge_url.clone();
    let token = state.store.token();
    let payload = payload.unwrap_or_else(|| json!({}));
    let r2 = route.clone();
    let folders = state.store.read().folders;
    let res = tauri::async_runtime::spawn_blocking(move || {
        let mut res = bridge::call(&url, &token, &r2, &payload);
        if r2 == "export-stl" && res["ok"] == true {
            name_exports(&mut res, &payload, &folders);
        }
        res
    })
    .await
    .map_err(err)?;
    // Nach "In Fusion öffnen" bzw. "Neues Design" direkt zu Fusion wechseln
    if res["ok"] == true && (route == "open" || route == "new") {
        platform::focus_fusion();
    }
    Ok(res)
}

#[tauri::command]
pub fn launch_fusion(app: AppHandle, state: State<AppState>) -> Value {
    let s = state.store.read();
    match platform::find_fusion(&app, &s.fusion_path) {
        None => json!({ "ok": false, "error": "Fusion wurde nicht gefunden. Pfad in den Einstellungen angeben." }),
        Some(t) => match platform::spawn_detached(&t.exe, &t.args) {
            Ok(()) => json!({ "ok": true, "exe": t.exe.to_string_lossy() }),
            Err(e) => json!({ "ok": false, "error": format!("Fusion konnte nicht gestartet werden: {e}") }),
        },
    }
}

// ------------------------------------------------------------------ Dialoge
#[tauri::command]
pub async fn new_file_dialog(app: AppHandle, window: WebviewWindow, folder: Option<String>) -> Option<String> {
    use tauri::Manager;
    let dir = folder
        .filter(|f| !f.is_empty())
        .map(PathBuf::from)
        .or_else(|| app.path().document_dir().ok())
        .unwrap_or_default();
    rfd::AsyncFileDialog::new()
        .set_title("Neues Design anlegen")
        .set_directory(dir)
        .set_file_name("Neues Design.f3d")
        .add_filter("Fusion-Design", &["f3d"])
        .set_parent(&window)
        .save_file()
        .await
        .map(|h| h.path().to_string_lossy().into_owned())
}

// ------------------------------------------------------------------ Explorer
#[tauri::command]
pub fn show_in_folder(file: String) -> R<()> {
    platform::reveal(Path::new(&file)).map_err(err)
}

/// Ordner im Explorer öffnen (wird bei Bedarf angelegt, z.B. noch leerer stl-Ordner).
#[tauri::command]
pub fn open_dir(dir: String) -> R<()> {
    let p = Path::new(&dir);
    std::fs::create_dir_all(p).map_err(err)?;
    platform::open_folder(p).map_err(err)
}

#[tauri::command]
pub fn open_history(file: String) -> R<()> {
    let dir = library::sidecar_for(Path::new(&file)).join("history");
    if !dir.is_dir() {
        return Err("Noch keine älteren Versionen vorhanden.".into());
    }
    debug_assert!(dir.to_string_lossy().contains(SIDECAR));
    platform::open_folder(&dir).map_err(err)
}

#[tauri::command]
pub fn open_stl_folder(state: State<AppState>, file: String) -> R<()> {
    let d = library::stl_dir_for(Path::new(&file), &state.store.read().folders);
    std::fs::create_dir_all(&d).map_err(err)?;
    platform::open_folder(&d).map_err(err)
}

/// Öffnet ein Modell mit dem Standardprogramm (z.B. STL im Slicer).
/// Bewusst nur Modell-Dateien – keine Programme.
#[tauri::command]
pub fn open_file(file: String) -> R<()> {
    let p = Path::new(&file);
    let ok = p
        .extension()
        .map(|e| ["stl", "f3d", "3mf", "obj", "step", "stp"].iter().any(|x| e.eq_ignore_ascii_case(x)))
        .unwrap_or(false);
    if !ok || !p.is_file() {
        return Err("Diese Datei kann nicht geöffnet werden.".into());
    }
    platform::open_with_default(p).map_err(err)
}
