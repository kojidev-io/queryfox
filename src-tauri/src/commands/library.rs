//! Query history and saved queries.

use tauri::State;

use crate::{
    error::AppError,
    store::{HistoryEntry, SavedQuery, Store},
};

#[tauri::command]
pub fn list_history(store: State<'_, Store>, id: String) -> Result<Vec<HistoryEntry>, AppError> {
    store.history(&id)
}

#[tauri::command]
pub fn delete_history_entry(store: State<'_, Store>, id: String, entry_id: i64) -> Result<(), AppError> {
    store.delete_history(&id, Some(entry_id))
}

#[tauri::command]
pub fn clear_history(store: State<'_, Store>, id: String) -> Result<(), AppError> {
    store.delete_history(&id, None)
}

#[tauri::command]
pub fn list_saved(store: State<'_, Store>, id: String) -> Result<Vec<SavedQuery>, AppError> {
    store.saved_queries(&id)
}

#[tauri::command]
pub fn create_saved(store: State<'_, Store>, id: String, name: String, sql: String) -> Result<SavedQuery, AppError> {
    store.create_saved(&id, &name, &sql)
}

#[tauri::command]
pub fn delete_saved(store: State<'_, Store>, id: String, saved_id: i64) -> Result<(), AppError> {
    store.delete_saved(&id, saved_id)
}
