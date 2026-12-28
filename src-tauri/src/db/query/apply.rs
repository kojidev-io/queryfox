//! Saving grid edits.

use std::time::Duration;

use mysql_async::prelude::Queryable;
use tokio_postgres::SimpleQueryMessage;

use super::{
    failed,
    mysql::{mysql_failed, positional},
    postgres::postgres_failed,
    sqlite::sqlite_failed,
};
use crate::{
    db::{Conn, Session},
    error::AppError,
    sql::edit::Planned,
};

/// Runs generated writes in ONE transaction: all of them take effect, or none. Each must touch
/// exactly one row. On a read-only session the database itself rejects them.
pub async fn apply(session: &mut Session, statements: &[Planned], timeout: Duration) -> Result<(), AppError> {
    let conflict = || {
        failed("failed", "A row was changed or deleted by someone else since it was loaded. Nothing was saved. Reload and try again.", None)
    };
    // These writes have their own COMMIT, which would also commit whatever the user has pending.
    if session.in_tx {
        return Err(failed("failed", "A transaction is open on this connection. Commit or roll it back before saving grid edits.", None));
    }
    let read_only = session.read_only;
    match &mut session.conn {
        Conn::Postgres { client, .. } => {
            client.batch_execute(&format!("SET statement_timeout = {}", timeout.as_millis())).await.map_err(postgres_failed)?;
            client.batch_execute("BEGIN").await.map_err(postgres_failed)?;
            let run = async {
                for statement in statements {
                    let messages = client.simple_query(&statement.sql).await.map_err(postgres_failed)?;
                    let touched = messages.iter().find_map(|m| match m {
                        SimpleQueryMessage::CommandComplete(n) => Some(*n),
                        _ => None,
                    });
                    if touched != Some(1) {
                        return Err(conflict());
                    }
                }
                client.batch_execute("COMMIT").await.map_err(postgres_failed)
            };
            let outcome = run.await;
            if outcome.is_err() {
                let _ = client.batch_execute("ROLLBACK").await;
            }
            outcome
        }
        Conn::Sqlite { conn, .. } => {
            let conn = conn.lock().unwrap_or_else(|e| e.into_inner());
            // Rolled back when dropped without a commit.
            let tx = conn.unchecked_transaction().map_err(sqlite_failed)?;
            for statement in statements {
                if tx.execute(&statement.sql, rusqlite::params_from_iter(&statement.params)).map_err(sqlite_failed)? != 1 {
                    return Err(conflict());
                }
            }
            tx.commit().map_err(sqlite_failed)
        }
        Conn::Mysql { conn, .. } => {
            let begin = if read_only { "START TRANSACTION READ ONLY" } else { "START TRANSACTION" };
            conn.query_drop(begin).await.map_err(mysql_failed)?;
            let run = async {
                for statement in statements {
                    let params = positional(&statement.params);
                    conn.exec_drop(statement.sql.as_str(), params).await.map_err(mysql_failed)?;
                    if conn.affected_rows() != 1 {
                        return Err(conflict());
                    }
                }
                conn.query_drop("COMMIT").await.map_err(mysql_failed)
            };
            let outcome = run.await;
            if outcome.is_err() {
                let _ = conn.query_drop("ROLLBACK").await;
            }
            outcome
        }
    }
}
