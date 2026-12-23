//! Writing an export to a file the user picks. The UI never supplies a path.

use std::path::Path;

use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::error::AppError;

/// Asks where to save, then writes there. False when the user closes the dialog.
#[tauri::command]
pub async fn save_file(app: AppHandle, window: WebviewWindow, name: String, content: String) -> Result<bool, AppError> {
    let mut dialog = app.dialog().file().set_parent(&window).set_file_name(&name);
    if let Some(extension) = Path::new(&name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(extension.to_uppercase(), &[extension]);
    }
    let failed = |e: String| AppError::new(500, "save_failed", format!("Could not save the file: {e}"));
    // The dialog blocks its thread until it is closed.
    let task = tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = dialog.blocking_save_file() else { return Ok(false) };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        std::fs::write(path, content).map(|()| true).map_err(|e| e.to_string())
    });
    task.await.map_err(|e| failed(e.to_string()))?.map_err(failed)
}

/// Asks for a SQLite file. None when the user closes the dialog.
#[tauri::command]
pub async fn pick_database_file(app: AppHandle, window: WebviewWindow) -> Result<Option<String>, AppError> {
    let dialog =
        app.dialog().file().set_parent(&window).add_filter("SQLite", &["db", "sqlite", "sqlite3", "db3"]).add_filter("All files", &["*"]);
    let task = tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_file());
    let chosen = task.await.map_err(|e| AppError::new(500, "open_failed", format!("Could not open the file dialog: {e}")))?;
    Ok(chosen.and_then(|f| f.into_path().ok()).map(|p| p.display().to_string()))
}
