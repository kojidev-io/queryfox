//! Browsing what is in the database.

use serde_json::Value;
use tauri::State;

use super::{Sessions, open, session};
use crate::{db::meta, error::AppError, store::Store};

#[tauri::command]
pub async fn list_schemas(store: State<'_, Store>, sessions: State<'_, Sessions>, id: String) -> Result<Vec<String>, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::schemas(session(&mut live)?).await
}

#[tauri::command]
pub async fn list_tables(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
) -> Result<Vec<Value>, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::tables(session(&mut live)?, &schema).await
}

#[tauri::command]
pub async fn describe_table(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
    table: String,
) -> Result<Value, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::describe_table(session(&mut live)?, &schema, &table).await
}

#[tauri::command]
pub async fn list_routines(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
) -> Result<Vec<Value>, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::routines(session(&mut live)?, &schema).await
}

#[tauri::command]
pub async fn completion_metadata(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: Option<String>,
) -> Result<Value, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::completion(session(&mut live)?, schema.as_deref()).await
}

#[tauri::command]
pub async fn describe_objects(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
    table: String,
) -> Result<Value, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::describe_objects(session(&mut live)?, &schema, &table).await
}

#[tauri::command]
pub async fn table_ddl(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
    table: String,
) -> Result<Option<String>, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::table_ddl(session(&mut live)?, &schema, &table).await
}

#[tauri::command]
pub async fn routine_definition(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
    name: String,
    kind: String,
    args: String,
) -> Result<Option<String>, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::routine_definition(session(&mut live)?, &schema, &name, &kind, &args).await
}

#[tauri::command]
pub async fn schema_model(store: State<'_, Store>, sessions: State<'_, Sessions>, id: String, schema: String) -> Result<Value, AppError> {
    let mut live = open(&store, &sessions, &id).await?;
    meta::schema_model(session(&mut live)?, &schema).await
}
