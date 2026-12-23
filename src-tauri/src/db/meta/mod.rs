//! Read-only metadata: what is in the database.

mod catalog;
mod definitions;
mod model;
mod sqlite;

use mysql_async::{Params, Row, prelude::Queryable};
use tokio_postgres::types::ToSql;

pub use catalog::{describe_objects, describe_table, routines, schemas, tables};
pub use definitions::{routine_definition, table_ddl};
pub use model::{completion, schema_model};

use super::{Conn, Session, mysql_error, postgres_error};
use crate::error::AppError;

/// Upper bound for autocomplete metadata, so a huge database cannot flood the window.
const MAX_COMPLETION_COLUMNS: i64 = 20_000;

const MYSQL_SYSTEM: &str = "('information_schema','mysql','performance_schema','sys')";

async fn pg(session: &Session, sql: &str, params: &[&(dyn ToSql + Sync)]) -> Result<Vec<tokio_postgres::Row>, AppError> {
    let Conn::Postgres { client, .. } = &session.conn else { return Err(AppError::invalid("Wrong session.")) };
    client.query(sql, params).await.map_err(postgres_error)
}

async fn my(session: &mut Session, sql: &str, params: Vec<&str>) -> Result<Vec<Row>, AppError> {
    let Conn::Mysql { conn, .. } = &mut session.conn else { return Err(AppError::invalid("Wrong session.")) };
    let params = if params.is_empty() { Params::Empty } else { Params::Positional(params.into_iter().map(Into::into).collect()) };
    conn.exec(sql, params).await.map_err(mysql_error)
}

fn text(row: &Row, i: usize) -> Option<String> {
    row.get_opt::<Option<String>, _>(i).and_then(Result::ok).flatten()
}

fn number(row: &Row, i: usize) -> Option<i64> {
    row.get_opt::<Option<i64>, _>(i).and_then(Result::ok).flatten()
}

fn list(joined: Option<String>) -> Vec<String> {
    joined.map(|s| s.split(',').map(str::to_owned).collect()).unwrap_or_default()
}

fn is_sqlite(session: &Session) -> bool {
    matches!(session.conn, Conn::Sqlite { .. })
}

fn is_mysql(session: &Session) -> bool {
    matches!(session.conn, Conn::Mysql { .. })
}
