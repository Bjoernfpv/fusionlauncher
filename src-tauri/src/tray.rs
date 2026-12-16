//! Symbol im Infobereich (nur wenn in den Einstellungen eingeschaltet).

use crate::{show_main, AppState};
use fl_core::lang::t;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const ID: &str = "main";

pub fn enabled(app: &AppHandle) -> bool {
    app.state::<AppState>().store.read().extra.get("tray").and_then(|v| v.as_bool()).unwrap_or(false)
}

pub fn refresh(app: &AppHandle) {
    let _ = app.remove_tray_by_id(ID);
    if !enabled(app) {
        return;
    }
    let build = || -> tauri::Result<()> {
        let open = MenuItem::with_id(app, "open", t("Fusion Launcher öffnen", "Open Fusion Launcher"), true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", t("Beenden", "Quit"), true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &quit])?;
        let mut b = TrayIconBuilder::with_id(ID)
            .tooltip("Fusion Launcher")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, e| match e.id().as_ref() {
                "open" => show_main(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, e| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                    show_main(tray.app_handle());
                }
            });
        if let Some(i) = app.default_window_icon() {
            b = b.icon(i.clone());
        }
        b.build(app).map(|_| ())
    };
    if let Err(e) = build() {
        crate::logfile::write(&format!("Infobereich: {e}"));
    }
}
