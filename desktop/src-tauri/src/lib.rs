//! The desktop shell around the browser version (the same page, bundled from desktop/dist). It adds what a browser
//! can't do: a quick-entry popup on a global hotkey (⌥Space), a menu-bar icon, and native save/open panels.
//! The page never gets a path to write to: each command shows the panel itself and writes only where you pointed it.

mod panel;

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MAIN: &str = "main";
const CAPTURE: &str = "capture";

/// Whether the board had focus when the popup opened: closing the popup returns there, or else to the app you were in.
struct ReturnToBoard(Mutex<bool>);

/// The folder Obsidian sync writes into (a vault you picked), kept in the app's config folder across launches.
/// The page never sees or sends a path: it only asks to pick one, and to write notes into it.
struct SyncFolder(Mutex<Option<PathBuf>>);

#[derive(Deserialize)]
struct TextFile {
    name: String,
    text: String,
}

/// A bare file name only: no folders, no "..", nothing hidden.
fn safe_name(name: &str) -> Result<&str, String> {
    let is_safe = !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\', '\0', ':']);
    if is_safe { Ok(name) } else { Err(format!("unsafe file name: {name}")) }
}

/// Shows a save panel for `name`; writes `contents` there. False when cancelled.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, contents: String, filter_name: String, extensions: Vec<String>) -> Result<bool, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let picked = app.dialog().file().set_file_name(safe_name(&name)?).add_filter(filter_name, &extensions).blocking_save_file();
    let Some(path) = picked else { return Ok(false) };
    fs::write(path.into_path().map_err(|e| e.to_string())?, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Shows an open panel and returns the chosen file's text, or nothing when cancelled.
#[tauri::command]
async fn open_file(app: AppHandle, extensions: Vec<String>) -> Result<Option<String>, String> {
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let picked = app.dialog().file().add_filter("Loose Threads backup", &extensions).blocking_pick_file();
    let Some(path) = picked else { return Ok(None) };
    fs::read_to_string(path.into_path().map_err(|e| e.to_string())?).map(Some).map_err(|e| e.to_string())
}

fn sync_config(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("obsidian-sync.txt"))
}

fn folder_name(path: &PathBuf) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// Shows a folder panel for the vault and remembers the choice. Returns the folder's name, or nothing when cancelled.
#[tauri::command]
async fn sync_choose_folder(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().set_title("Choose your Obsidian vault to sync thoughts into").blocking_pick_folder();
    let Some(path) = picked else { return Ok(None) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let config = sync_config(&app)?;
    fs::create_dir_all(config.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&config, path.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    let name = folder_name(&path);
    *app.state::<SyncFolder>().0.lock().unwrap() = Some(path);
    Ok(Some(name))
}

/// The synced vault's name, if sync is on.
#[tauri::command]
fn sync_status(app: AppHandle) -> Option<String> {
    app.state::<SyncFolder>().0.lock().unwrap().as_ref().map(folder_name)
}

/// Writes `files` into `folder` inside the synced vault and deletes `remove` (notes this app wrote before whose thoughts
/// are gone). Only bare .md names, only inside that folder.
#[tauri::command]
async fn sync_write(app: AppHandle, folder: String, files: Vec<TextFile>, remove: Vec<String>) -> Result<(), String> {
    let Some(vault) = app.state::<SyncFolder>().0.lock().unwrap().clone() else { return Err("Obsidian sync is off".into()) };
    if !vault.is_dir() {
        return Err(format!("the vault folder {} is gone", vault.display()));
    }
    let dir = vault.join(safe_name(&folder)?);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for file in &files {
        fs::write(dir.join(safe_name(&file.name)?), &file.text).map_err(|e| e.to_string())?;
    }
    for name in &remove {
        if safe_name(name)?.ends_with(".md") {
            let _ = fs::remove_file(dir.join(name));
        }
    }
    Ok(())
}

/// Turns sync off. Notes already written stay in the vault.
#[tauri::command]
fn sync_stop(app: AppHandle) -> Result<(), String> {
    *app.state::<SyncFolder>().0.lock().unwrap() = None;
    let _ = fs::remove_file(sync_config(&app)?);
    Ok(())
}

/// The popup's Enter: hands the thought to the board (main.js postCaptured), then closes the popup.
#[tauri::command]
fn submit_capture(app: AppHandle, text: String) -> Result<(), String> {
    app.emit_to(MAIN, "capture", text).map_err(|e| e.to_string())?;
    close_capture(&app, true);
    Ok(())
}

/// The popup's Esc.
#[tauri::command]
fn hide_capture(app: AppHandle) {
    close_capture(&app, true);
}

/// Hides the popup. With `give_back_focus`, the board gets focus back if it had it when the popup opened; otherwise the
/// app you were in never lost it (see panel.rs). Clicking away passes false: focus is already wherever you clicked.
fn close_capture(app: &AppHandle, give_back_focus: bool) {
    let Some(popup) = app.get_webview_window(CAPTURE) else { return };
    if !popup.is_visible().unwrap_or(false) {
        return;
    }
    panel::hide(&popup);
    if give_back_focus && *app.state::<ReturnToBoard>().0.lock().unwrap() {
        show_board(app);
    }
}

fn toggle_capture(app: &AppHandle) {
    let Some(popup) = app.get_webview_window(CAPTURE) else { return };
    if popup.is_visible().unwrap_or(false) {
        return close_capture(app, true);
    }
    let board_has_focus = app.get_webview_window(MAIN).is_some_and(|w| w.is_focused().unwrap_or(false));
    *app.state::<ReturnToBoard>().0.lock().unwrap() = board_has_focus;
    panel::show(&popup);
}

fn show_board(app: &AppHandle) {
    let Some(board) = app.get_webview_window(MAIN) else { return };
    let _ = board.show();
    let _ = board.unminimize();
    let _ = board.set_focus();
}

pub fn run() {
    let hotkey = Shortcut::new(Some(Modifiers::ALT), Code::Space);
    tauri::Builder::default()
        .manage(ReturnToBoard(Mutex::new(false)))
        .manage(SyncFolder(Mutex::new(None)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &hotkey && event.state() == ShortcutState::Pressed {
                        toggle_capture(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![save_file, open_file, submit_capture, hide_capture, sync_choose_folder, sync_status, sync_write, sync_stop])
        .setup(move |app| {
            app.global_shortcut().register(hotkey)?;
            if let Ok(saved) = fs::read_to_string(sync_config(app.handle())?) {
                let vault = PathBuf::from(saved.trim());
                if vault.is_dir() {
                    *app.state::<SyncFolder>().0.lock().unwrap() = Some(vault);
                }
            }
            if let Some(popup) = app.get_webview_window(CAPTURE) {
                panel::make_panel(&popup);
            }
            let new = MenuItem::with_id(app, "new", "New thought   ⌥Space", true, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "Open board", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Loose Threads", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&new, &open, &PredefinedMenuItem::separator(app)?, &quit])?;
            TrayIconBuilder::with_id("tray")
                .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .icon_as_template(true)
                .tooltip("Loose Threads")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "new" => toggle_capture(app),
                    "open" => show_board(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Closing the board only hides it, so the hotkey and the menu-bar icon keep working; Quit ends the app.
            WindowEvent::CloseRequested { api, .. } if window.label() == MAIN => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(false) if window.label() == CAPTURE => close_capture(window.app_handle(), false),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("couldn't start Loose Threads")
        .run(|app, event| {
            // Clicking the Dock icon brings the board back after it was closed.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_board(app);
            }
            let _ = (app, event);
        });
}
