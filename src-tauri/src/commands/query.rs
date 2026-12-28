//! The SQL editor: its safety checks, and cancelling.

use std::{collections::HashMap, sync::Arc, time::Instant};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::State;
use tokio::sync::Notify;

use super::{Sessions, open, session};
use crate::{
    db::{
        Session, meta,
        query::{self, QueryResult},
    },
    error::AppError,
    sql::{self, BindError, Scope},
    store::{Engine, NewHistory, Store},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest {
    sql: String,
    max_rows: Option<usize>,
    /// The user explicitly approved a statement that can change data.
    #[serde(default)]
    confirmed: bool,
    /// Values of the ":name" parameters in the statement.
    #[serde(default)]
    params: HashMap<String, Option<String>>,
    /// Set when the editor is opened on one schema rather than the whole connection.
    schema: Option<String>,
    /// The interface shows a transaction as open on this connection.
    #[serde(default)]
    transaction: bool,
    /// The text to remember in the history, with passwords blanked; `sql` is what runs.
    #[serde(default)]
    record: Option<String>,
}

const MAX_SQL_CHARS: usize = 100_000;

#[tauri::command]
pub async fn run_query(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    query_id: String,
    request: QueryRequest,
) -> Result<QueryResult, AppError> {
    let stop = Arc::new(Notify::new());
    sessions.running().insert(query_id.clone(), stop.clone());
    let result = run(&store, &sessions, &id, request, &stop).await;
    sessions.running().remove(&query_id);
    result
}

/// Begins, commits or rolls back the user's own transaction.
#[tauri::command]
pub async fn transaction(
    store: State<'_, Store>,
    sessions: State<'_, Sessions>,
    id: String,
    action: query::TxAction,
) -> Result<(), AppError> {
    // Only beginning may open a session: a new one has nothing to commit.
    let mut live =
        if action == query::TxAction::Begin { open(&store, &sessions, &id).await? } else { sessions.slot(&id).lock_owned().await };
    let session = live.as_mut().ok_or_else(query::lost)?;
    query::transaction(session, action).await
}

/// Saved connections that have a transaction open, for an interface that was just reloaded.
#[tauri::command]
pub async fn open_transactions(sessions: State<'_, Sessions>) -> Result<Vec<String>, AppError> {
    let slots: Vec<_> = sessions.slots().iter().map(|(id, slot)| (id.clone(), slot.clone())).collect();
    let mut open = Vec::new();
    for (id, slot) in slots {
        if slot.lock().await.as_ref().is_some_and(|s| s.in_tx && !s.broken) {
            open.push(id);
        }
    }
    Ok(open)
}

#[tauri::command]
pub fn cancel_query(sessions: State<'_, Sessions>, query_id: String) {
    if let Some(stop) = sessions.running().get(&query_id) {
        stop.notify_one();
    }
}

async fn run(store: &Store, sessions: &Sessions, id: &str, request: QueryRequest, stop: &Notify) -> Result<QueryResult, AppError> {
    if request.sql.trim().is_empty() || request.sql.chars().count() > MAX_SQL_CHARS {
        return Err(AppError::invalid("The statement is empty or too long."));
    }
    let target = store.get(id)?.target;
    let statement = sql::classify(&request.sql, target.engine);

    // Checked before asking for confirmation, so nobody approves a statement that is then refused.
    // A database file has a single schema, so there is nothing to keep the editor inside.
    if let Some(schema) = &request.schema
        && target.engine != Engine::Sqlite
    {
        let mut live = open(store, sessions, id).await?;
        let scope = scope_of(session(&mut live)?, target.engine, schema).await?;
        if let Some(reason) = sql::scope_violation(&request.sql, target.engine, &scope) {
            return Err(AppError::new(403, "out_of_schema", reason));
        }
    }
    // First layer: a read-only connection only accepts statements that look read-only. The second
    // is the database itself, which runs them in a READ ONLY transaction.
    if target.read_only && !statement.read_only {
        return Err(AppError::new(
            403,
            "read_only_connection",
            "This connection is read-only. Only SELECT, SHOW, DESCRIBE, EXPLAIN and similar statements are allowed.",
        ));
    }
    if request.transaction
        && let Some(reason) = sql::refused_in_transaction(&request.sql, target.engine, &statement)
    {
        return Err(AppError::new(400, "query_error", reason).with("kind", json!("failed")));
    }
    let bound = sql::bind(&request.sql, target.engine, &request.params).map_err(|e| match e {
        BindError::Missing(names) => {
            AppError::new(409, "parameters_required", "Parameter values are required.").with("names", json!(names))
        }
        BindError::TooMany => AppError::invalid("Too many parameters."),
    })?;
    if !statement.read_only && !request.confirmed {
        return Err(AppError::new(409, "confirmation_required", "Confirmation is required.")
            .with("command", json!(statement.keyword))
            .with("risk", json!(if statement.high_risk { "high" } else { "normal" })));
    }

    // Cancelling also works while waiting for an earlier statement on this connection.
    let mut live = tokio::select! {
        biased;
        _ = stop.notified() => return Err(AppError::new(400, "query_error", "Query cancelled.").with("kind", json!("cancelled"))),
        live = open(store, sessions, id) => live?,
    };
    let session = session(&mut live)?;
    // Fails closed both ways: a write never lands outside, or inside, a transaction by surprise.
    if request.transaction && !session.in_tx {
        return Err(query::lost());
    }
    if !request.transaction && session.in_tx {
        return Err(AppError::new(409, "transaction_open", "A transaction is open on this connection. Commit or roll it back first."));
    }
    let limits = store.query_limits()?;
    let cap = limits.max_rows as usize;
    let max_rows = request.max_rows.unwrap_or(cap).clamp(1, cap);
    let run = query::Request {
        sql: &bound.sql,
        statement: &statement,
        schema: request.schema.as_deref(),
        max_rows,
        timeout: limits.timeout(),
        params: Vec::new(),
    };
    let started = Instant::now();
    // On a writable connection a statement that looks like a read is first held to it. If the
    // database says it writes (a function called from a SELECT), the user is asked like for any write.
    let held_to_reading = statement.read_only && !target.read_only && !request.confirmed && !session.in_tx;
    let result =
        if held_to_reading { query::execute_without_effect(session, run, stop).await } else { query::execute(session, run, stop).await };
    if held_to_reading
        && let Err(e) = &result
        && query::tried_to_write(e)
    {
        return Err(AppError::new(409, "confirmation_required", "Confirmation is required.")
            .with("command", json!(statement.keyword))
            .with("risk", json!("normal")));
    }
    if let Err(e) = &result
        && e.status == 502
    {
        session.broken = true;
    }
    let (status, duration_ms, row_count) = match &result {
        Ok(out) => ("ok", out.duration_ms, Some(out.affected_rows.unwrap_or(out.rows.len() as u64))),
        Err(e) if e.details.get("kind").and_then(Value::as_str) == Some("cancelled") => ("cancelled", elapsed(started), None),
        Err(_) => ("error", elapsed(started), None),
    };
    let command = if statement.keyword.is_empty() { "?" } else { &statement.keyword };
    let entry = NewHistory { sql: request.record.as_deref().unwrap_or(&request.sql), command, status, duration_ms, row_count };
    // A failure to remember the statement must not hide its result.
    if let Err(e) = store.add_history(id, entry) {
        log::error!("history: {}", e.message);
    }
    // The database counts from the bound text; the editor needs the position in the user's.
    result.map_err(|mut e| {
        if let Some(position) = e.details.get("position").and_then(Value::as_u64) {
            e.details.insert("position".into(), json!(bound.original_position(position as usize)));
        }
        e
    })
}

fn elapsed(started: Instant) -> u64 {
    started.elapsed().as_millis() as u64
}

async fn scope_of(session: &mut Session, engine: Engine, schema: &str) -> Result<Scope, AppError> {
    let schemas = meta::schemas(session).await?;
    if !schemas.iter().any(|s| s == schema) {
        return Err(AppError::new(403, "out_of_schema", format!("Schema \"{schema}\" no longer exists or is not visible to this user.")));
    }
    // PostgreSQL tables in `public` stay reachable without a prefix.
    let mut outside_tables = Vec::new();
    if engine == Engine::Postgres && schema != "public" && schemas.iter().any(|s| s == "public") {
        let name = |t: &Value| t["name"].as_str().map(str::to_owned);
        let own: Vec<String> = meta::tables(session, schema).await?.iter().filter_map(name).collect();
        outside_tables = meta::tables(session, "public").await?.iter().filter_map(name).filter(|n| !own.contains(n)).collect();
    }
    let other_schemas = schemas.into_iter().filter(|s| s != schema).collect();
    Ok(Scope { schema: schema.to_owned(), other_schemas, outside_tables })
}
