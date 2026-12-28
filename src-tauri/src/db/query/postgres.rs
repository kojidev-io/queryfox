use std::{pin::pin, time::Duration};

use futures_util::TryStreamExt;
use serde_json::Value;
use tokio::sync::Notify;
use tokio_postgres::{SimpleQueryMessage, error::ErrorPosition};

use super::{Collected, Outcome, Request, failed, guarded};
use crate::{
    db::{Canceller, Conn, Session, postgres_error, quote_pg, values},
    error::AppError,
};

/// The database's answer to the user's own SQL is shown to them; a lost connection is not.
pub(super) fn postgres_failed(e: tokio_postgres::Error) -> AppError {
    let Some(db) = e.as_db_error() else { return postgres_error(e) };
    let position = match db.position() {
        Some(ErrorPosition::Original(p)) => Some(*p as usize),
        _ => None,
    };
    let kind = match db.code().code() {
        "57014" if db.message().contains("timeout") => "timeout",
        "57014" => "cancelled",
        _ => "failed",
    };
    let error = failed(kind, db.message().chars().take(500).collect::<String>(), position);
    // 25006: a write was attempted where only reading is allowed.
    if db.code().code() == "25006" { error.with("writes", serde_json::json!(true)) } else { error }
}

pub(super) async fn run(session: &mut Session, request: &Request<'_>, canceller: &Canceller, stop: &Notify) -> Outcome {
    let read_only = session.read_only;
    let Conn::Postgres { client, .. } = &session.conn else { return Err(AppError::invalid("Wrong session.")) };
    let in_tx = session.in_tx;
    // In the user's transaction, one failed statement must not spoil the rest of it.
    if in_tx {
        client.batch_execute("SAVEPOINT queryfox_statement").await.map_err(postgres_failed)?;
    }
    // `public` stays on the path: extension types and operators (citext, ...) live there.
    if let Some(schema) = request.schema {
        client.batch_execute(&format!("SET search_path TO {}, public", quote_pg(schema))).await.map_err(postgres_failed)?;
    }
    // Backstop in case our own cancel fails.
    client
        .batch_execute(&format!("SET statement_timeout = {}", (request.timeout + Duration::from_secs(2)).as_millis()))
        .await
        .map_err(postgres_failed)?;
    // Only single statements run, so BEGIN/COMMIT cannot be used to leave this transaction.
    if read_only {
        client.batch_execute("BEGIN READ ONLY").await.map_err(postgres_failed)?;
    }

    let run = async {
        // Preparing makes the server itself refuse more than one statement; it also tells the types.
        let prepared = client.prepare(request.sql).await.map_err(postgres_failed)?;
        let types: Vec<&str> = prepared.columns().iter().map(|c| c.type_().name()).collect();
        let mut out = Collected { columns: prepared.columns().iter().map(|c| c.name().to_owned()).collect(), ..Collected::default() };
        // The text protocol gives every type the way the database itself writes it.
        let mut stream = pin!(client.simple_query_raw(request.sql).await.map_err(postgres_failed)?);
        loop {
            let message = match stream.try_next().await {
                Ok(Some(message)) => message,
                Ok(None) => break,
                Err(_) if out.truncated => break, // our own cancel
                Err(e) => return Err(postgres_failed(e)),
            };
            match message {
                SimpleQueryMessage::Row(row) if !out.truncated => {
                    let cells = (0..row.len())
                        .map(|i| {
                            let Some(text) = row.get(i) else { return Value::Null };
                            match types.get(i).copied().unwrap_or_default() {
                                "bool" => Value::Bool(text == "t"),
                                "int2" | "int4" | "oid" => text.parse::<i64>().map_or_else(|_| text.into(), values::integer),
                                "float4" | "float8" => values::float(text),
                                "json" | "jsonb" => values::json(text),
                                "bytea" => values::bytea_text(text),
                                _ => values::text(text),
                            }
                        })
                        .collect();
                    // Cancelling a write would undo it, so only a read is stopped early.
                    if !out.push(cells, request.max_rows) && request.statement.read_only {
                        canceller.cancel().await;
                    }
                }
                SimpleQueryMessage::CommandComplete(count) if out.columns.is_empty() => out.affected = Some(count),
                _ => {}
            }
        }
        Ok(out)
    };
    let outcome = guarded(run, canceller, stop, request.timeout).await;

    if read_only {
        let _ = client.batch_execute("ROLLBACK").await;
    }
    let mut spoiled = false;
    if in_tx {
        let end = if outcome.0.is_err() {
            "ROLLBACK TO SAVEPOINT queryfox_statement; RELEASE SAVEPOINT queryfox_statement"
        } else {
            "RELEASE SAVEPOINT queryfox_statement"
        };
        spoiled = client.batch_execute(end).await.is_err();
    }
    // The session is shared with the other editors of this connection.
    if request.schema.is_some() {
        let _ = client.batch_execute("RESET search_path").await;
    }
    if spoiled {
        session.broken = true;
    }
    Ok(outcome)
}
