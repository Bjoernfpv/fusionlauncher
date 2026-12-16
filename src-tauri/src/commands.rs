//! Befehle, die die Oberfläche aufruft (window.fl.* in frontend/fl-api.js).

use crate::{logfile, platform, update, watch, AppState};
use fl_core::lang::{self, t};
use fl_core::{
    archive, bridge, export, info, library, ops, settings::Settings, slicer, storage, templates, versions, SIDECAR,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State, WebviewWindow};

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
        .set_title(t("Arbeitsordner wählen", "Choose work folder"))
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
        .set_title(t("Fusion-Programm wählen", "Choose Fusion program"))
        .add_filter(t("Programm oder Verknüpfung", "Program or shortcut"), &["exe", "lnk"])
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
    let cache = state.thumbs.clone();
    blocking(move || {
        let mut lib = library::scan(&folders);
        for x in &mut lib.stls {
            let t = thumb_file(&cache, &x.path, x.size, x.mtime);
            x.thumb = t.is_file().then(|| t.to_string_lossy().into_owned());
        }
        Ok(lib)
    })
    .await
}

/// Zwischenspeicher für STL-Vorschaubilder. Der Name hängt an Pfad, Grösse und
/// Datum, ein neuer Export bekommt also automatisch ein neues Bild.
fn thumb_file(cache: &Path, path: &str, size: u64, mtime: f64) -> PathBuf {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in format!("{}|{size}|{}", path.to_lowercase(), mtime.round()).bytes() {
        h = (h ^ b as u64).wrapping_mul(0x0100_0000_01b3);
    }
    cache.join(format!("{h:016x}.png"))
}

#[tauri::command]
pub fn save_stl_thumb(state: State<AppState>, path: String, size: u64, mtime: f64, png: Vec<u8>) -> R<String> {
    if png.len() > 2_000_000 || !png.starts_with(b"\x89PNG") {
        return Err("PNG".into());
    }
    std::fs::create_dir_all(&state.thumbs).map_err(err)?;
    let f = thumb_file(&state.thumbs, &path, size, mtime);
    std::fs::write(&f, png).map_err(err)?;
    Ok(f.to_string_lossy().into_owned())
}

/// Liefert eine STL-Datei roh an den 3D-Viewer (ArrayBuffer, kein JSON).
#[tauri::command]
pub fn read_preview(file: String) -> R<Response> {
    let p = Path::new(&file);
    let is_stl = p.extension().map(|e| e.eq_ignore_ascii_case("stl")).unwrap_or(false);
    if !is_stl {
        return Err(t("Nur STL-Dateien", "STL files only").into());
    }
    std::fs::read(p).map(Response::new).map_err(err)
}

#[tauri::command]
pub fn stl_dir(state: State<AppState>, file: String) -> String {
    library::stl_dir_for(Path::new(&file), &state.store.read().folders).to_string_lossy().into_owned()
}

#[tauri::command]
pub fn create_project(state: State<AppState>, root: String, name: String, template: Option<String>) -> Value {
    match templates::create(&templates_dir(&state), Path::new(&root), &name, &template.unwrap_or_default()) {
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

/// Designs oder andere Dateien in den Papierkorb verschieben.
#[tauri::command]
pub async fn delete_files(window: WebviewWindow, state: State<'_, AppState>, files: Vec<PathBuf>, with_stl: bool) -> R<()> {
    let folders = state.store.read().folders;
    let hwnd = owner(&window);
    blocking(move || {
        let mut plan: Vec<PathBuf> = vec![];
        for f in &files {
            for p in ops::plan_delete_file(f, with_stl, &folders)? {
                // STL-Dateien nicht doppelt, wenn schon ihr ganzer Ordner dabei ist
                if !plan.iter().any(|x| p.starts_with(x)) {
                    plan.retain(|x| !x.starts_with(&p));
                    plan.push(p);
                }
            }
        }
        platform::trash(hwnd, &plan)?;
        files.iter().for_each(|f| ops::tidy_after_delete(f));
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
/// Körper als STL exportieren. Fusion schreibt in einen leeren Zwischenordner,
/// erst danach kommen die Dateien an ihren Platz (siehe fl_core::export).
#[tauri::command]
pub async fn export_stl(
    window: WebviewWindow, state: State<'_, AppState>, file: String, bodies: Option<Vec<String>>, quality: String, pattern: String,
    date: String,
) -> R<Value> {
    let (url, token, folders) = (state.bridge_url.clone(), state.store.token(), state.store.read().folders);
    let hwnd = owner(&window);
    blocking(move || {
        let design = Path::new(&file);
        let id = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let tmp = export::temp_dir(design, &folders, &id.to_string());
        std::fs::create_dir_all(&tmp).map_err(err)?;
        let payload = json!({ "path": file, "outDir": tmp.to_string_lossy(), "quality": quality, "bodies": bodies });
        let mut res = bridge::call(&url, &token, "export-stl", &payload);
        if res["ok"] == true {
            // ein altes, noch nicht neu geladenes Add-in kennt die Auswahl nicht und liefert alle Körper
            let files: Vec<PathBuf> = res["files"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|f| f.as_str())
                .map(PathBuf::from)
                .filter(|f| f.starts_with(&tmp))
                .filter(|f| bodies.as_ref().is_none_or(|b| b.iter().any(|n| f.file_stem().is_some_and(|s| *s == **n))))
                .collect();
            let opts = export::Options {
                pattern, date, partial: bodies.is_some() || res["failed"].as_array().is_some_and(|f| !f.is_empty()),
                total: res["total"].as_u64().unwrap_or(0) as usize,
                geometry: serde_json::from_value(res["geometry"].clone()).ok(),
            };
            match export::finish(design, &files, &opts, &folders, &|p| platform::trash(hwnd, p)) {
                Ok(v) => res["files"] = json!(ops::strings(&v)),
                Err(e) => res = json!({ "ok": false, "error": e }),
            }
        }
        // nur den eigenen, soeben angelegten Zwischenordner entfernen
        let _ = std::fs::remove_dir_all(&tmp);
        let _ = tmp.parent().map(std::fs::remove_dir); // leer geblieben (Export fehlgeschlagen)
        if res["ok"] != true {
            logfile::write(&format!("STL-Export: {}", res["error"]));
        }
        Ok(res)
    })
    .await
}

#[tauri::command]
pub async fn bridge_call(state: State<'_, AppState>, route: String, payload: Option<Value>) -> R<Value> {
    let url = state.bridge_url.clone();
    let token = state.store.token();
    let payload = payload.unwrap_or_else(|| json!({}));
    if route == "export-stl" {
        return Err("export_stl".into()); // hat einen eigenen Befehl
    }
    let r2 = route.clone();
    let res = tauri::async_runtime::spawn_blocking(move || bridge::call(&url, &token, &r2, &payload)).await.map_err(err)?;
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
        None => json!({ "ok": false, "error": t("Fusion wurde nicht gefunden. Pfad in den Einstellungen angeben.", "Fusion was not found. Set the path in the settings.") }),
        Some(f) => match platform::spawn_detached(&f.exe, &f.args) {
            Ok(()) => json!({ "ok": true, "exe": f.exe.to_string_lossy() }),
            Err(e) => json!({ "ok": false, "error": format!("{}: {e}", t("Fusion konnte nicht gestartet werden", "Fusion could not be started")) }),
        },
    }
}

// ------------------------------------------------------------------ Dialoge
#[tauri::command]
pub async fn new_file_dialog(app: AppHandle, window: WebviewWindow, folder: Option<String>) -> Option<String> {
    let dir = folder
        .filter(|f| !f.is_empty())
        .map(PathBuf::from)
        .or_else(|| app.path().document_dir().ok())
        .unwrap_or_default();
    rfd::AsyncFileDialog::new()
        .set_title(t("Neues Design anlegen", "Create new design"))
        .set_directory(dir)
        .set_file_name(t("Neues Design.f3d", "New design.f3d"))
        .add_filter(t("Fusion-Design", "Fusion design"), &["f3d"])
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
        return Err(t("Noch keine älteren Versionen vorhanden.", "No older versions yet.").into());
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
        .map(|e| e.eq_ignore_ascii_case("stl") || e.eq_ignore_ascii_case("f3d"))
        .unwrap_or(false)
        || library::is_other(p);
    if !ok || !p.is_file() {
        return Err(t("Diese Datei kann nicht geöffnet werden.", "This file cannot be opened.").into());
    }
    platform::open_with_default(p).map_err(err)
}

// ------------------------------------------------------------------ Verschieben, Ablegen
#[tauri::command]
pub async fn move_files(state: State<'_, AppState>, files: Vec<PathBuf>, root: String, project: String) -> R<Vec<PathBuf>> {
    let folders = state.store.read().folders;
    blocking(move || ops::move_files(&files, &root, &project, &folders)).await
}

/// Von aussen hineingezogene oder innerhalb kopierte Dateien.
#[tauri::command]
pub async fn add_files(state: State<'_, AppState>, files: Vec<PathBuf>, root: String, project: String) -> R<Vec<PathBuf>> {
    let folders = state.store.read().folders;
    blocking(move || ops::paste(&files, &root, &project, &folders)).await
}

// ------------------------------------------------------------------ Angaben und Druckprotokoll
/// Gehört das Design zu einem Arbeitsordner? Schützt alle Befehle, die daneben schreiben.
fn in_library(state: &AppState, file: &str) -> R<PathBuf> {
    ops::check_design(Path::new(file), &state.store.read().folders)?;
    Ok(PathBuf::from(file))
}

#[tauri::command]
pub fn set_info(state: State<AppState>, file: String, patch: Value) -> R<info::Info> {
    info::patch(&in_library(&state, &file)?, &patch)
}

#[tauri::command]
pub async fn pick_print_photo(window: WebviewWindow, state: State<'_, AppState>, file: String, id: String) -> R<Option<String>> {
    let f = in_library(&state, &file)?;
    let pick = rfd::AsyncFileDialog::new()
        .set_title(t("Foto wählen", "Choose photo"))
        .add_filter(t("Fotos", "Photos"), &["jpg", "jpeg", "png", "webp"])
        .set_parent(&window)
        .pick_file()
        .await;
    pick.map(|p| info::add_photo(&f, p.path(), &id)).transpose()
}

#[tauri::command]
pub fn print_photo_path(file: String, name: String) -> Option<PathBuf> {
    info::photo_path(Path::new(&file), &name)
}

// ------------------------------------------------------------------ Versionen
#[tauri::command]
pub async fn list_versions(file: String) -> R<Vec<versions::Version>> {
    blocking(move || Ok(versions::list(Path::new(&file)))).await
}

#[tauri::command]
pub fn label_version(state: State<AppState>, file: String, version: String, label: String) -> R<()> {
    versions::set_label(&in_library(&state, &file)?, &version, &label)
}

#[tauri::command]
pub async fn snapshot_version(state: State<'_, AppState>, file: String, stamp: String, label: String) -> R<String> {
    let f = in_library(&state, &file)?;
    blocking(move || versions::snapshot(&f, &stamp, &label)).await
}

#[tauri::command]
pub async fn restore_version(state: State<'_, AppState>, file: String, version: String, stamp: String) -> R<()> {
    let f = in_library(&state, &file)?;
    blocking(move || versions::restore(&f, &version, &stamp)).await
}

#[tauri::command]
pub async fn delete_version(window: WebviewWindow, state: State<'_, AppState>, file: String, version: String) -> R<()> {
    let f = in_library(&state, &file)?;
    let hwnd = owner(&window);
    blocking(move || {
        let _ = versions::set_label(&f, &version, "");
        platform::trash(hwnd, &versions::plan_delete(&f, &version)?)
    })
    .await
}

/// Welche Dreiecke der Vorschau zu welchem Körper gehören (schreibt das Add-in).
#[tauri::command]
pub fn read_bodies(file: String) -> Option<Value> {
    let p = library::sidecar_for(Path::new(&file)).join("bodies.json");
    serde_json::from_str(&std::fs::read_to_string(p).ok()?).ok()
}

// ------------------------------------------------------------------ ZIP und Vorlagen
#[tauri::command]
pub async fn export_project_zip(window: WebviewWindow, state: State<'_, AppState>, dir: String, with_versions: bool) -> R<Option<PathBuf>> {
    let name = Path::new(&dir).file_name().unwrap_or_default().to_string_lossy().into_owned();
    let pick = rfd::AsyncFileDialog::new()
        .set_title(t("Projekt als ZIP speichern", "Save project as ZIP"))
        .set_file_name(format!("{name}.zip"))
        .add_filter("ZIP", &["zip"])
        .set_parent(&window)
        .save_file()
        .await;
    let Some(p) = pick else { return Ok(None) };
    let (to, folders) = (p.path().to_path_buf(), state.store.read().folders);
    blocking(move || archive::export_project(Path::new(&dir), &to, with_versions, &folders).map(|_| Some(to))).await
}

/// `zip` fehlt: Datei auswählen lassen.
#[tauri::command]
pub async fn import_project_zip(window: WebviewWindow, state: State<'_, AppState>, root: String, zip: Option<PathBuf>) -> R<Option<PathBuf>> {
    let file = match zip {
        Some(z) => z,
        None => {
            let pick = rfd::AsyncFileDialog::new()
                .set_title(t("Projekt-ZIP wählen", "Choose project ZIP"))
                .add_filter("ZIP", &["zip"])
                .set_parent(&window)
                .pick_file()
                .await;
            let Some(p) = pick else { return Ok(None) };
            p.path().to_path_buf()
        }
    };
    let folders = state.store.read().folders;
    blocking(move || archive::import_project(&file, &root, &folders).map(Some)).await
}

fn templates_dir(state: &AppState) -> PathBuf {
    state.store.dir().join("templates")
}

#[tauri::command]
pub fn list_templates(state: State<AppState>) -> Vec<String> {
    templates::list(&templates_dir(&state))
}

#[tauri::command]
pub async fn save_template(state: State<'_, AppState>, dir: String, name: String) -> R<()> {
    let (tp, folders) = (templates_dir(&state), state.store.read().folders);
    blocking(move || templates::save(&tp, Path::new(&dir), &name, &folders)).await
}

#[tauri::command]
pub async fn delete_template(window: WebviewWindow, state: State<'_, AppState>, name: String) -> R<()> {
    let p = templates::path(&templates_dir(&state), &name)?;
    let hwnd = owner(&window);
    blocking(move || platform::trash(hwnd, &[p])).await
}

#[tauri::command]
pub async fn storage_report(state: State<'_, AppState>) -> R<storage::Report> {
    let folders = state.store.read().folders;
    blocking(move || Ok(storage::report(&folders))).await
}

// ------------------------------------------------------------------ Slicer
#[tauri::command]
pub async fn list_slicers() -> R<Vec<slicer::Slicer>> {
    blocking(|| Ok(slicer::find(&platform::program_dirs()))).await
}

#[tauri::command]
pub async fn pick_slicer(window: WebviewWindow) -> Option<String> {
    rfd::AsyncFileDialog::new()
        .set_title(t("Slicer wählen", "Choose slicer"))
        .add_filter(t("Programm", "Program"), &["exe"])
        .set_parent(&window)
        .pick_file()
        .await
        .map(|p| p.path().to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_in_slicer(state: State<AppState>, files: Vec<String>) -> R<()> {
    let s = state.store.read();
    let exe = PathBuf::from(s.extra.get("slicerPath").and_then(|v| v.as_str()).unwrap_or_default());
    if !slicer::is_program(&exe) {
        return Err(t("Der eingestellte Slicer wurde nicht gefunden.", "The selected slicer was not found.").into());
    }
    if files.is_empty() || files.iter().any(|f| !f.to_lowercase().ends_with(".stl") || !Path::new(f).is_file()) {
        return Err(t("Die STL-Datei gibt es nicht mehr.", "The STL file no longer exists.").into());
    }
    platform::spawn_detached(&exe, &files).map_err(err)
}

// ------------------------------------------------------------------ App: Sprache, System, Updates
#[tauri::command]
pub fn set_language(app: AppHandle, state: State<AppState>, language: String) -> R<()> {
    lang::set(&language);
    // auch das Fusion-Add-in liest die Sprache aus den Einstellungen
    if state.store.read().extra.get("uiLanguage").and_then(|v| v.as_str()) != Some(language.as_str()) {
        state.store.patch(&json!({ "uiLanguage": language })).map_err(err)?;
    }
    crate::tray::refresh(&app);
    Ok(())
}

#[tauri::command]
pub fn system_state(state: State<AppState>) -> Value {
    let (f3d, f3d_blocked) = platform::f3d_default();
    json!({
        "version": env!("CARGO_PKG_VERSION"), "autostart": platform::autostart(), "f3dDefault": f3d, "f3dBlocked": f3d_blocked,
        "dataDir": state.store.dir(),
    })
}

#[tauri::command]
pub fn set_autostart(on: bool) -> R<()> {
    platform::set_autostart(on)
}

#[tauri::command]
pub fn set_f3d_default(on: bool) -> R<Value> {
    platform::set_f3d_default(on)?;
    let (is, blocked) = platform::f3d_default();
    if on && blocked {
        let _ = platform::open_default_apps();
    }
    Ok(json!({ "on": is, "blocked": blocked }))
}

#[tauri::command]
pub fn apply_tray(app: AppHandle) {
    crate::tray::refresh(&app);
}

/// Datei, mit der der Launcher gestartet wurde (Doppelklick auf .f3d).
#[tauri::command]
pub fn take_open_file(state: State<AppState>) -> Option<String> {
    state.open_file.lock().unwrap().take()
}

/// Die Oberfläche ist gezeichnet: Fenster jetzt zeigen, ausser beim stillen Autostart.
#[tauri::command]
pub fn ready(app: AppHandle, state: State<AppState>) {
    if !state.start_hidden {
        crate::show_main(&app);
    }
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn check_update() -> R<Value> {
    blocking(|| {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let l = update::check(fl_core::update::MANIFEST, now)?;
        Ok(json!({ "newer": fl_core::update::is_newer(&l.version, env!("CARGO_PKG_VERSION")), "latest": l }))
    })
    .await
}

/// Lädt die Setup-Datei, prüft sie, startet sie still und beendet den Launcher.
/// Das Setup startet ihn danach neu.
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> R<()> {
    let a = app.clone();
    blocking(move || {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let l = update::check(fl_core::update::MANIFEST, now)?;
        if l.version != version || !fl_core::update::is_newer(&l.version, env!("CARGO_PKG_VERSION")) {
            return Err(t("Auf dem Server liegt inzwischen eine andere Version. Bitte nochmals prüfen.", "The server now has a different version. Please check again.").into());
        }
        let dir = a.path().app_local_data_dir().map_err(err)?.join("updates");
        let size = l.size;
        let last = std::cell::Cell::new(101u64);
        let exe = update::download(&fl_core::update::url(&l), &l, &dir, &|n| {
            let pct = n * 100 / size;
            if pct != last.replace(pct) {
                let _ = a.emit("update-progress", pct);
            }
        })?;
        update::verify(&exe, &l)?;
        logfile::write(&format!("Update auf {}", l.version));
        platform::spawn_detached(&exe, &["/S".into(), "/RELAUNCH".into()]).map_err(err)
    })
    .await?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn log_error(msg: String) {
    logfile::write(&format!("UI {}", msg.chars().take(4000).collect::<String>()));
}

#[tauri::command]
pub async fn error_report(window: WebviewWindow, state: State<'_, AppState>, info: String, stamp: String) -> R<bool> {
    let pick = rfd::AsyncFileDialog::new()
        .set_title(t("Fehlerbericht speichern", "Save error report"))
        .set_file_name(format!("Fusion-Launcher-Report-{stamp}.zip"))
        .add_filter("ZIP", &["zip"])
        .set_parent(&window)
        .save_file()
        .await;
    let Some(p) = pick else { return Ok(false) };
    let head = format!("Fusion Launcher {}\n{}\n{info}\n", env!("CARGO_PKG_VERSION"), platform::os_version());
    logfile::report(state.store.dir(), p.path(), &head)?;
    platform::reveal(p.path()).map_err(err)?;
    Ok(true)
}
