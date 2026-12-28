//! The data grid: one page of a table, and saving edits.

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::State;
use tokio::sync::Notify;

use super::{Sessions, open, session};
use crate::{
    db::{Session, meta, query},
    error::AppError,
    sql::{
        self,
        edit::{self, Browse, Change, Column, Filter},
    },
    store::Store,
};

/// A typed condition must not turn reading a table into something else (locks, SELECT INTO, ...).
fn reading_only(statement: &sql::Statement) -> Result<(), AppError> {
    if statement.read_only {
        return Ok(());
    }
    Err(AppError::new(400, "query_error", "A WHERE condition can only read.").with("kind", json!("failed")))
}

/// Reads rows in a way that keeps nothing a typed condition or a view's function might change.
async fn fetch(session: &mut Session, run: query::Request<'_>) -> Result<query::QueryResult, AppError> {
    query::execute_without_effect(session, run, &Notify::new()).await
}

/// The table's real columns; an unknown table is an error.
async fn columns_of(session: &mut Session, schema: &str, table: &str) -> Result<Vec<Column>, AppError> {
    let description = meta::describe_table(session, schema, table).await?;
    let columns: Vec<Column> = description["columns"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| Column {
            name: c["name"].as_str().unwrap_or_default().to_owned(),
            kind: c["type"].as_str().unwrap_or_default().to_owned(),
            primary_key: c["primaryKey"] == true,
        })
        .collect();
    if columns.is_empty() {
        return Err(AppError::new(404, "not_found", "Table not found."));
    }
    Ok(columns)
}

#[derive(Deserialize)]
pub struct BrowseRequest {
    schema: String,
    table: String,
    offset: usize,
    limit: usize,
    #[serde(default)]
    filters: Vec<Filter>,
    sort: Option<String>,
    dir: Option<String>,
    #[serde(default)]
    condition: String,
}

#[tauri::command]
pub async fn browse_rows(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    request: BrowseRequest,
) -> Result<Value, AppError> {
    let target = store.get(&id)?.target;
    let mut live = open(&store, &sessions, &id).await?;
    let session = session(&mut live)?;
    let columns = columns_of(session, &request.schema, &request.table).await?;
    let limit = request.limit.clamp(1, query::MAX_ROWS);
    let browse = Browse {
        filters: &request.filters,
        condition: &request.condition,
        sort: request.sort.as_deref(),
        descending: request.dir.as_deref() == Some("desc"),
        limit,
        offset: request.offset.min(10_000_000),
    };
    let plan = edit::plan_browse(target.engine, &request.schema, &request.table, &columns, &browse)?;
    let statement = sql::classify(&plan.sql, target.engine);
    reading_only(&statement)?;
    let run = query::Request {
        sql: &plan.sql,
        statement: &statement,
        schema: None,
        max_rows: limit + 1,
        timeout: store.query_limits()?.timeout(),
        params: plan.params,
    };
    let mut result = fetch(session, run).await?;
    let has_more = result.truncated || result.rows.len() > limit;
    result.rows.truncate(limit);

    let objects = meta::describe_objects(session, &request.schema, &request.table).await?;
    let foreign_keys: Vec<Value> = objects["constraints"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["references"].is_object())
        .map(|c| json!({ "columns": c["columns"], "schema": c["references"]["schema"], "table": c["references"]["table"], "refColumns": c["references"]["columns"] }))
        .collect();
    let primary_key: Vec<&str> = columns.iter().filter(|c| c.primary_key).map(|c| c.name.as_str()).collect();
    Ok(json!({
        "columns": result.columns,
        "rows": result.rows,
        "hasMore": has_more,
        "primaryKey": primary_key,
        "foreignKeys": foreign_keys,
        "editable": !target.read_only && !primary_key.is_empty(),
        "readOnly": target.read_only,
        "durationMs": result.duration_ms,
    }))
}

#[derive(Deserialize)]
pub struct CountRequest {
    schema: String,
    table: String,
    #[serde(default)]
    filters: Vec<Filter>,
    #[serde(default)]
    condition: String,
}

/// Rows passing the filters, counted when the user asks, within the query time limit.
#[tauri::command]
pub async fn count_rows(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    request: CountRequest,
) -> Result<Value, AppError> {
    let target = store.get(&id)?.target;
    let mut live = open(&store, &sessions, &id).await?;
    let session = session(&mut live)?;
    let columns = columns_of(session, &request.schema, &request.table).await?;
    let plan = edit::plan_count(target.engine, &request.schema, &request.table, &columns, &request.filters, &request.condition)?;
    let statement = sql::classify(&plan.sql, target.engine);
    reading_only(&statement)?;
    let run = query::Request {
        sql: &plan.sql,
        statement: &statement,
        schema: None,
        max_rows: 1,
        timeout: store.query_limits()?.timeout(),
        params: plan.params,
    };
    let result = fetch(session, run).await?;
    let total = result.rows.first().and_then(|row| row.first()).cloned().unwrap_or(Value::Null);
    Ok(json!({ "total": total }))
}

#[tauri::command]
pub async fn apply_changes(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    schema: String,
    table: String,
    changes: Vec<Change>,
) -> Result<Value, AppError> {
    let target = store.get(&id)?.target;
    // First layer; the second is the READ ONLY transaction the database enforces.
    if target.read_only {
        return Err(AppError::new(403, "read_only_connection", "This connection is read-only. Editing rows is not allowed."));
    }
    let mut live = open(&store, &sessions, &id).await?;
    let session = session(&mut live)?;
    let columns = columns_of(session, &schema, &table).await?;
    let plan = edit::plan_changes(target.engine, &schema, &table, &columns, &changes)?;
    let result = query::apply(session, &plan, store.query_limits()?.timeout()).await;
    if result.as_ref().is_err_and(|e| e.status == 502) {
        session.broken = true;
    }
    result?;
    Ok(json!({ "ok": true, "applied": changes.len() }))
}
