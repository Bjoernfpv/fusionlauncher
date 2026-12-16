//! Windows-Spezialitäten: Fusion finden/starten/nach vorne holen, Explorer öffnen.
//! Direkt über die Windows-API, ohne PowerShell oder Konsolenfenster.

use fl_core::fusion::{self, Places, Target};
use fl_core::lang::t;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn find_fusion(app: &AppHandle, configured: &str) -> Option<Target> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from).unwrap_or_default();
    let places = Places {
        roaming_appdata: env("APPDATA"),
        program_data: std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData")),
        local_appdata: env("LOCALAPPDATA"),
        desktop: app.path().desktop_dir().ok(),
    };
    fusion::find(configured, &places, &resolve_lnk)
}

// ================================================================== Windows
#[cfg(windows)]
mod imp {
    use super::t;
    use std::ffi::OsStr;
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::time::Duration;
    use windows::core::{Interface, BOOL, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        STGM_READ,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VK_MENU};
    use windows::Win32::UI::Shell::{
        IShellLinkW, SHFileOperationW, ShellExecuteW, ShellLink, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI,
        FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowPlacement, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsWindowVisible, SetForegroundWindow, ShowWindow, GW_OWNER, SW_MAXIMIZE, SW_SHOWNORMAL, WINDOWPLACEMENT,
    };

    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

    fn wide(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn from_wide(buf: &[u16]) -> String {
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..n])
    }

    /// Ziel und Argumente einer .lnk-Verknüpfung (eigener Thread wegen COM).
    pub fn resolve_lnk(p: &Path) -> Option<(PathBuf, String)> {
        let p = p.to_path_buf();
        std::thread::spawn(move || unsafe {
            let inited = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let res = (|| {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
                let pf: IPersistFile = link.cast().ok()?;
                let w = wide(p.as_os_str());
                pf.Load(PCWSTR(w.as_ptr()), STGM_READ).ok()?;
                let mut target = vec![0u16; 4096];
                link.GetPath(&mut target, std::ptr::null_mut(), 0).ok()?;
                let mut args = vec![0u16; 4096];
                let _ = link.GetArguments(&mut args);
                let t = from_wide(&target);
                (!t.is_empty()).then(|| (PathBuf::from(t), from_wide(&args)))
            })();
            if inited {
                CoUninitialize();
            }
            res
        })
        .join()
        .ok()
        .flatten()
    }

    fn fusion_pids() -> Vec<u32> {
        let mut pids = vec![];
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return pids };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    let name = from_wide(&e.szExeFile).to_lowercase();
                    if name == "fusion360.exe" || name == "fusion.exe" {
                        pids.push(e.th32ProcessID);
                    }
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        pids
    }

    struct Search {
        pids: Vec<u32>,
        best: Option<(HWND, i64)>,
    }

    unsafe extern "system" fn each_window(hwnd: HWND, lp: LPARAM) -> BOOL {
        let s = &mut *(lp.0 as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let has_owner = GetWindow(hwnd, GW_OWNER).map(|h| !h.is_invalid()).unwrap_or(false);
        if s.pids.contains(&pid) && IsWindowVisible(hwnd).as_bool() && !has_owner && GetWindowTextLengthW(hwnd) > 0 {
            // Grösse der "normalen" Fensterposition – funktioniert auch bei minimierten Fenstern
            let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            if GetWindowPlacement(hwnd, &mut wp).is_ok() {
                let RECT { left, top, right, bottom } = wp.rcNormalPosition;
                let area = (right - left) as i64 * (bottom - top) as i64;
                if s.best.map(|(_, a)| area > a).unwrap_or(true) {
                    s.best = Some((hwnd, area));
                }
            }
        }
        BOOL(1)
    }

    fn fusion_window() -> Option<HWND> {
        let mut s = Search { pids: fusion_pids(), best: None };
        if s.pids.is_empty() {
            return None;
        }
        unsafe {
            let _ = EnumWindows(Some(each_window), LPARAM(&mut s as *mut Search as isize));
        }
        s.best.map(|(h, _)| h)
    }

    fn bring_to_front(h: HWND) {
        unsafe {
            let _ = ShowWindow(h, SW_MAXIMIZE); // maximiert, holt es auch aus der Taskleiste zurück
            // kurzer Alt-Tastendruck: so erlaubt Windows den Fokuswechsel
            keybd_event(VK_MENU.0 as u8, 0, KEYBD_EVENT_FLAGS(0), 0);
            let _ = SetForegroundWindow(h);
            keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
        }
    }

    /// Fusion-Fenster in den Vordergrund holen. Fusion schaltet nach dem Öffnen
    /// manchmal nochmals um – darum nach kurzer Zeit ein zweiter Versuch.
    pub fn focus_fusion() {
        std::thread::spawn(|| {
            if let Some(h) = fusion_window() {
                bring_to_front(h);
            }
            std::thread::sleep(Duration::from_millis(1500));
            if let Some(h) = fusion_window() {
                if unsafe { GetForegroundWindow() } != h {
                    bring_to_front(h);
                }
            }
        });
    }

    pub fn spawn_detached(exe: &Path, args: &[String]) -> io::Result<()> {
        let mut c = Command::new(exe);
        c.args(args).creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
        if let Some(dir) = exe.parent() {
            c.current_dir(dir);
        }
        c.spawn().map(|_| ())
    }

    pub fn open_folder(dir: &Path) -> io::Result<()> {
        Command::new("explorer.exe").arg(dir).spawn().map(|_| ())
    }

    /// Explorer öffnen und die Datei markieren.
    pub fn reveal(file: &Path) -> io::Result<()> {
        if !file.exists() {
            return open_folder(file.parent().unwrap_or(file));
        }
        Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", file.display())).spawn().map(|_| ())
    }

    pub fn open_with_default(file: &Path) -> io::Result<()> {
        let w = wide(file.as_os_str());
        let verb = wide(OsStr::new("open"));
        let r = unsafe { ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(w.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
        if r.0 as isize > 32 {
            Ok(())
        } else {
            Err(io::Error::other(t("Kein Programm für diesen Dateityp gefunden.", "No program found for this file type.")))
        }
    }

    /// Verschiebt alle Pfade gemeinsam in den Papierkorb (im Explorer mit einem
    /// Ctrl+Z wiederherstellbar). Gibt es für das Laufwerk keinen Papierkorb,
    /// fragt Windows vor dem endgültigen Löschen selbst nach.
    pub fn trash(owner: isize, paths: &[PathBuf]) -> Result<(), String> {
        if paths.is_empty() || paths.iter().any(|p| !p.exists()) {
            return Err(t("Die Datei oder den Ordner gibt es nicht mehr.", "The file or folder no longer exists.").into());
        }
        let mut from: Vec<u16> = vec![];
        for p in paths {
            // SHFileOperation versteht nur Backslashes; Liste endet mit doppelter Null
            from.extend(p.to_string_lossy().replace('/', "\\").encode_utf16());
            from.push(0);
        }
        from.push(0);
        let (code, aborted) = std::thread::spawn(move || unsafe {
            let inited = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let flags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_SILENT | FOF_NOERRORUI;
            let mut op = SHFILEOPSTRUCTW {
                hwnd: HWND(owner as *mut _),
                wFunc: FO_DELETE,
                pFrom: PCWSTR(from.as_ptr()),
                fFlags: flags.0 as u16,
                ..Default::default()
            };
            let code = SHFileOperationW(&mut op);
            let aborted = op.fAnyOperationsAborted.as_bool();
            if inited {
                CoUninitialize();
            }
            (code, aborted)
        })
        .join()
        .map_err(|_| t("Löschen fehlgeschlagen.", "Deletion failed.").to_string())?;
        if aborted || code == 1223 {
            return Err(t("Löschen abgebrochen.", "Deletion cancelled.").into());
        }
        match code {
            0 => Ok(()),
            // Zugriff verweigert / wird von einem anderen Prozess benutzt
            5 | 32 | 0x78 => Err(t("Löschen nicht möglich. Die Datei oder der Ordner ist noch in einem anderen Programm geöffnet.", "Cannot delete. The file or folder is still open in another program.").into()),
            c => Err(format!("{} {c}).", t("Löschen fehlgeschlagen (Windows-Fehler", "Deletion failed (Windows error"))),
        }
    }

    // ---------------------------------------------------------------- Zwischenablage
    fn clip_err(e: impl std::fmt::Display) -> String {
        format!("{}: {e}", t("Zwischenablage nicht verfügbar", "Clipboard not available"))
    }

    /// Dateien so ablegen, dass man sie auch im Explorer einfügen kann.
    pub fn copy_files(paths: &[PathBuf]) -> Result<(), String> {
        let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().replace('/', "\\")).collect();
        let _clip = clipboard_win::Clipboard::new_attempts(10).map_err(clip_err)?;
        // DoClear: alten Inhalt ersetzen, sonst bleibt z.B. früher kopierter Text daneben liegen
        clipboard_win::raw::set_file_list_with(&list, clipboard_win::options::DoClear).map_err(clip_err)
    }

    pub fn clipboard_files() -> Vec<PathBuf> {
        clipboard_win::get_clipboard::<Vec<String>, _>(clipboard_win::formats::FileList)
            .unwrap_or_default()
            .into_iter()
            .map(PathBuf::from)
            .collect()
    }

    pub fn copy_text(text: &str) -> Result<(), String> {
        clipboard_win::set_clipboard(clipboard_win::formats::Unicode, text).map_err(clip_err)
    }

    pub fn clipboard_text() -> String {
        clipboard_win::get_clipboard(clipboard_win::formats::Unicode).unwrap_or_default()
    }

    // ---------------------------------------------------------------- Registrierung
    use windows::Win32::System::Registry::{
        RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_SZ,
        RRF_RT_REG_SZ,
    };
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    fn reg_get(hive: HKEY, key: &str, name: &str) -> Option<String> {
        let (k, n) = (wide(OsStr::new(key)), wide(OsStr::new(name)));
        let mut buf = vec![0u16; 2048];
        let mut len = (buf.len() * 2) as u32;
        let r = unsafe {
            RegGetValueW(hive, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len))
        };
        r.is_ok().then(|| from_wide(&buf))
    }

    fn reg_set(key: &str, name: &str, value: &str) -> Result<(), String> {
        let (k, n, v) = (wide(OsStr::new(key)), wide(OsStr::new(name)), wide(OsStr::new(value)));
        unsafe {
            RegSetKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr()), REG_SZ.0, Some(v.as_ptr().cast()), (v.len() * 2) as u32)
        }
        .ok()
        .map_err(|e| e.to_string())
    }

    fn reg_del(key: &str, name: &str) {
        let (k, n) = (wide(OsStr::new(key)), wide(OsStr::new(name)));
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(n.as_ptr())) };
    }

    fn exe() -> Result<String, String> {
        std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
    }

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const RUN_NAME: &str = "FusionLauncher";

    pub fn autostart() -> bool {
        reg_get(HKEY_CURRENT_USER, RUN, RUN_NAME).is_some()
    }
    pub fn set_autostart(on: bool) -> Result<(), String> {
        if on {
            return reg_set(RUN, RUN_NAME, &format!("\"{}\" --hidden", exe()?));
        }
        reg_del(RUN, RUN_NAME);
        Ok(())
    }

    const PROGID: &str = "FusionLauncher.f3d";
    const EXT: &str = r"Software\Classes\.f3d";
    const PREVIOUS: &str = "FusionLauncher.previous";

    /// (Launcher ist eingetragen, der Benutzer hat in Windows ein anderes Programm festgelegt)
    pub fn f3d_default() -> (bool, bool) {
        let choice = reg_get(
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.f3d\UserChoice",
            "ProgId",
        );
        let ours = reg_get(HKEY_CURRENT_USER, EXT, "").as_deref() == Some(PROGID);
        match choice {
            Some(c) if c == PROGID => (true, false),
            Some(_) => (false, true),
            None => (ours, false),
        }
    }

    /// Doppelklick auf .f3d öffnet den Launcher. Nur für diesen Benutzer; der
    /// vorherige Eintrag wird gemerkt und beim Ausschalten wiederhergestellt.
    pub fn set_f3d_default(on: bool) -> Result<(), String> {
        let before = reg_get(HKEY_CURRENT_USER, EXT, "").filter(|x| !x.is_empty());
        if on {
            let x = exe()?;
            let cls = format!(r"Software\Classes\{PROGID}");
            reg_set(&cls, "", "Fusion Design")?;
            reg_set(&format!(r"{cls}\DefaultIcon"), "", &format!("\"{x}\",0"))?;
            reg_set(&format!(r"{cls}\shell\open\command"), "", &format!("\"{x}\" \"%1\""))?;
            reg_set(&format!(r"{EXT}\OpenWithProgids"), PROGID, "")?;
            if let Some(b) = before.filter(|b| b != PROGID) {
                reg_set(EXT, PREVIOUS, &b)?;
            }
            reg_set(EXT, "", PROGID)?;
        } else if before.as_deref() == Some(PROGID) {
            match reg_get(HKEY_CURRENT_USER, EXT, PREVIOUS) {
                Some(p) => reg_set(EXT, "", &p)?,
                None => reg_del(EXT, ""),
            }
            reg_del(EXT, PREVIOUS);
        }
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
        Ok(())
    }

    /// Windows-Einstellungen, Seite «Standard-Apps»
    pub fn open_default_apps() -> io::Result<()> {
        open_with_default(Path::new("ms-settings:defaultapps"))
    }

    pub fn os_version() -> String {
        let k = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
        let g = |n: &str| reg_get(HKEY_LOCAL_MACHINE, k, n).unwrap_or_default();
        format!("{} {} (Build {})", g("ProductName"), g("DisplayVersion"), g("CurrentBuild"))
    }

    pub fn program_dirs() -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            v.push(PathBuf::from(l).join("Programs"));
        }
        v.dedup();
        v
    }
}

// ================================================================== andere Systeme (nur Entwicklung)
#[cfg(not(windows))]
mod imp {
    use std::io;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    pub fn resolve_lnk(_: &Path) -> Option<(PathBuf, String)> {
        None
    }
    pub fn focus_fusion() {}
    pub fn spawn_detached(exe: &Path, args: &[String]) -> io::Result<()> {
        Command::new(exe).args(args).spawn().map(|_| ())
    }
    fn opener() -> &'static str {
        if cfg!(target_os = "macos") { "open" } else { "xdg-open" }
    }
    pub fn open_folder(dir: &Path) -> io::Result<()> {
        Command::new(opener()).arg(dir).spawn().map(|_| ())
    }
    pub fn reveal(file: &Path) -> io::Result<()> {
        open_folder(file.parent().unwrap_or(file))
    }
    pub fn open_with_default(file: &Path) -> io::Result<()> {
        Command::new(opener()).arg(file).spawn().map(|_| ())
    }

    // Papierkorb und Zwischenablage nur so weit, wie es zum Entwickeln nötig ist
    pub fn trash(_owner: isize, paths: &[PathBuf]) -> Result<(), String> {
        let st = Command::new("gio").arg("trash").args(paths).status().map_err(|e| e.to_string())?;
        st.success().then_some(()).ok_or_else(|| "Löschen fehlgeschlagen.".into())
    }
    static FILES: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(vec![]);
    static TEXT: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
    pub fn copy_files(paths: &[PathBuf]) -> Result<(), String> {
        *FILES.lock().unwrap() = paths.to_vec();
        Ok(())
    }
    pub fn clipboard_files() -> Vec<PathBuf> {
        FILES.lock().unwrap().clone()
    }
    pub fn copy_text(text: &str) -> Result<(), String> {
        *TEXT.lock().unwrap() = text.into();
        Ok(())
    }
    pub fn clipboard_text() -> String {
        TEXT.lock().unwrap().clone()
    }
    pub fn autostart() -> bool {
        false
    }
    pub fn set_autostart(_: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn f3d_default() -> (bool, bool) {
        (false, false)
    }
    pub fn set_f3d_default(_: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn open_default_apps() -> io::Result<()> {
        Ok(())
    }
    pub fn os_version() -> String {
        std::env::consts::OS.into()
    }
    pub fn program_dirs() -> Vec<PathBuf> {
        vec![]
    }
}

pub use imp::{
    autostart, clipboard_files, clipboard_text, copy_files, copy_text, f3d_default, focus_fusion, open_default_apps, open_folder,
    open_with_default, os_version, program_dirs, resolve_lnk, reveal, set_autostart, set_f3d_default, spawn_detached, trash,
};

// Greift auf Papierkorb und Zwischenablage zu, darum nur auf Wunsch:
// cargo test -p fusion-launcher -- --ignored
#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn trash_and_clipboard() {
        let d = std::env::temp_dir().join("fl-test ä");
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Projekt/stl")).unwrap();
        std::fs::write(d.join("Teil.f3d"), b"x").unwrap();
        std::fs::write(d.join("bleibt.f3d"), b"x").unwrap();
        std::fs::write(d.join("Projekt/stl/a.stl"), b"x").unwrap();

        copy_text("vorher").unwrap();
        copy_files(&[d.join("Teil.f3d"), d.join("Projekt")]).unwrap();
        assert_eq!(clipboard_files(), vec![d.join("Teil.f3d"), d.join("Projekt")]);
        assert_eq!(clipboard_text(), "");
        copy_text("C:\\Grösse «x»").unwrap();
        assert_eq!(clipboard_text(), "C:\\Grösse «x»");
        assert!(clipboard_files().is_empty());

        trash(0, &[d.join("Teil.f3d"), d.join("Projekt")]).unwrap();
        assert!(!d.join("Teil.f3d").exists() && !d.join("Projekt").exists() && d.join("bleibt.f3d").exists());
        assert!(trash(0, &[d.join("gibt-es-nicht.f3d")]).is_err());
    }
}
