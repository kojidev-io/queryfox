use std::{borrow::Cow, time::Duration};

use mysql_async::{
    Params, Value as Cell,
    consts::ColumnType,
    prelude::{Protocol, Queryable},
};
use serde_json::Value;
use tokio::sync::Notify;

use super::{Collected, Outcome, Request, failed, guarded};
use crate::{
    db::{Canceller, Conn, Session, mysql_error, quote_mysql, values},
    error::AppError,
    sql,
    store::Engine,
};

pub(super) fn mysql_failed(e: mysql_async::Error) -> AppError {
    let mysql_async::Error::Server(server) = &e else { return mysql_error(e) };
    let kind = match server.code {
        3024 | 1969 => "timeout",
        1317 => "cancelled",
        _ => "failed",
    };
    let error = failed(kind, server.message.chars().take(500).collect::<String>(), None);
    // 1792: a write was attempted inside a read-only transaction.
    if server.code == 1792 { error.with("writes", serde_json::json!(true)) } else { error }
}

fn mysql_cell(cell: Cell, column: &mysql_async::Column) -> Value {
    use ColumnType::*;
    let kind = column.column_type();
    match cell {
        Cell::NULL => Value::Null,
        Cell::Int(v) => values::integer(v),
        Cell::UInt(v) => values::unsigned(v),
        // Through the text form, so a FLOAT does not grow digits it never had.
        Cell::Float(v) => values::float(&v.to_string()),
        Cell::Double(v) => values::float(&v.to_string()),
        Cell::Date(y, mo, d, h, mi, s, us) => {
            let date = format!("{y:04}-{mo:02}-{d:02}");
            if kind == MYSQL_TYPE_DATE {
                return date.into();
            }
            let fraction = if us > 0 { format!(".{us:06}") } else { String::new() };
            format!("{date} {h:02}:{mi:02}:{s:02}{fraction}").into()
        }
        Cell::Time(negative, days, h, mi, s, us) => {
            let sign = if negative { "-" } else { "" };
            let fraction = if us > 0 { format!(".{us:06}") } else { String::new() };
            format!("{sign}{:02}:{mi:02}:{s:02}{fraction}", days * 24 + u32::from(h)).into()
        }
        Cell::Bytes(bytes) => {
            let text = || String::from_utf8_lossy(&bytes);
            // Character set 63 is "binary": real bytes, but numbers and dates carry it too.
            let raw = column.character_set() == 63
                && matches!(
                    kind,
                    MYSQL_TYPE_BLOB
                        | MYSQL_TYPE_TINY_BLOB
                        | MYSQL_TYPE_MEDIUM_BLOB
                        | MYSQL_TYPE_LONG_BLOB
                        | MYSQL_TYPE_STRING
                        | MYSQL_TYPE_VAR_STRING
                        | MYSQL_TYPE_VARCHAR
                );
            match kind {
                MYSQL_TYPE_JSON => values::json(&text()),
                MYSQL_TYPE_BIT | MYSQL_TYPE_GEOMETRY => values::binary(&bytes),
                _ if raw => values::binary(&bytes),
                // Only the unpreparable statements come back as text for numbers.
                MYSQL_TYPE_TINY | MYSQL_TYPE_SHORT | MYSQL_TYPE_INT24 | MYSQL_TYPE_LONG => {
                    text().parse::<i64>().map_or_else(|_| values::text(&text()), values::integer)
                }
                _ => values::text(&text()),
            }
        }
    }
}

async fn collect<P: Protocol>(
    mut result: mysql_async::QueryResult<'_, '_, P>,
    request: &Request<'_>,
    canceller: &Canceller,
) -> Result<Collected, AppError> {
    let columns = result.columns();
    let columns = columns.as_deref().unwrap_or_default();
    let mut out = Collected { columns: columns.iter().map(|c| c.name_str().into_owned()).collect(), ..Collected::default() };
    loop {
        let row = match result.next().await {
            Ok(Some(row)) => row,
            Ok(None) => break,
            Err(_) if out.truncated => return Ok(out), // our own cancel
            Err(e) => return Err(mysql_failed(e)),
        };
        if out.truncated {
            continue; // the rest is read and dropped, so the connection stays usable
        }
        let cells = row.unwrap().into_iter().zip(columns).map(|(cell, column)| mysql_cell(cell, column)).collect();
        if !out.push(cells, request.max_rows) && request.statement.read_only {
            canceller.cancel().await;
        }
    }
    if out.columns.is_empty() {
        out.affected = Some(result.affected_rows());
    }
    // Further result sets (stored procedures) are discarded.
    if let Err(e) = result.drop_result().await
        && !out.truncated
    {
        return Err(mysql_failed(e));
    }
    Ok(out)
}

pub(super) async fn run(session: &mut Session, request: &Request<'_>, canceller: &Canceller, stop: &Notify) -> Outcome {
    let read_only = session.read_only;
    let home = if session.database.is_empty() { "information_schema".to_owned() } else { session.database.clone() };
    let Conn::Mysql { conn, .. } = &mut session.conn else { return Err(AppError::invalid("Wrong session.")) };
    if let Some(schema) = request.schema {
        conn.query_drop(format!("USE {}", quote_mysql(schema))).await.map_err(mysql_failed)?;
    }
    // MariaDB does not know this setting; our own timer still applies there.
    let _ = conn.query_drop(format!("SET SESSION MAX_EXECUTION_TIME = {}", (request.timeout + Duration::from_secs(2)).as_millis())).await;
    if read_only {
        conn.query_drop("START TRANSACTION READ ONLY").await.map_err(mysql_failed)?;
    }

    // The plan button asks for MySQL's tree format, which MariaDB does not have.
    let mut sql = Cow::Borrowed(request.sql);
    if let Some(rest) = request.sql.strip_prefix("EXPLAIN FORMAT=TREE ") {
        let version: Option<String> = conn.query_first("SELECT VERSION()").await.map_err(mysql_failed)?;
        if version.is_some_and(|v| v.contains("MariaDB")) {
            sql = Cow::Owned(format!("EXPLAIN {rest}"));
        }
    }

    let run = async {
        // A prepared statement can only hold one statement, whereas this client's text protocol
        // would happily run several.
        match conn.prep(sql.as_ref()).await {
            Ok(prepared) => {
                collect(conn.exec_iter(&prepared, positional(&request.params)).await.map_err(mysql_failed)?, request, canceller).await
            }
            // Some statements cannot be prepared. Those go as text, after checking there is only one.
            Err(mysql_async::Error::Server(e)) if e.code == 1295 => {
                if sql::has_second_statement(sql.as_ref(), Engine::Mysql) {
                    return Err(failed("failed", "Run one statement at a time.", None));
                }
                collect(conn.query_iter(sql.as_ref()).await.map_err(mysql_failed)?, request, canceller).await
            }
            Err(e) => Err(mysql_failed(e)),
        }
    };
    let outcome = guarded(run, canceller, stop, request.timeout).await;

    if read_only {
        let _ = conn.query_drop("ROLLBACK").await;
    }
    // MySQL cannot "unselect" a database, and the session is shared with the other editors.
    if request.schema.is_some() && conn.query_drop(format!("USE {}", quote_mysql(&home))).await.is_err() {
        session.broken = true;
    }
    Ok(outcome)
}

pub(super) fn positional(values: &[String]) -> Params {
    if values.is_empty() { Params::Empty } else { Params::Positional(values.iter().map(Into::into).collect()) }
}
