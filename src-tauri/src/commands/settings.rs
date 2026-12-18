//! Preferences that apply to every connection.

use tauri::State;

use crate::{
    error::AppError,
    store::{QueryLimits, Store},
};

#[tauri::command]
pub fn get_query_limits(store: State<'_, Store>) -> Result<QueryLimits, AppError> {
    store.query_limits()
}

#[tauri::command]
pub fn save_query_limits(store: State<'_, Store>, limits: QueryLimits) -> Result<(), AppError> {
    store.save_query_limits(limits)
}
