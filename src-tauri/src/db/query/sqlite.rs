//! Running statements on a SQLite file. SQLite is synchronous, so each runs on a blocking thread
//! and is stopped through its interrupt handle.

use rusqlite::{params_from_iter, types::ValueRef};
use serde_json::Value;
use tokio::sync::Notify;

use super::{Collected, Outcome, Request, failed, guarded};
use crate::{
    db::{Canceller, Conn, Session, sqlite_error, values},
    error::AppError,
};

pub(super) fn sqlite_failed(e: rusqlite::Error) -> AppError {
    let kind = match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::OperationInterrupted) => "cancelled",
        _ => "failed",
    };
    failed(kind, e.to_string().chars().take(500).collect::<String>(), None)
}

fn cell(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(v) => values::integer(v),
        ValueRef::Real(v) => values::float(&v.to_string()),
        ValueRef::Text(bytes) => values::text(&String::from_utf8_lossy(bytes)),
        ValueRef::Blob(bytes) => values::binary(bytes),
    }
}

struct Job {
    sql: String,
    params: Vec<String>,
    max_rows: usize,
    read_only: bool,
    keyword: String,
}

fn collect(conn: &rusqlite::Connection, job: &Job) -> Result<Collected, AppError> {
    // Only one statement can be prepared: a second one is an error, not silently run.
    let mut statement = conn.prepare(&job.sql).map_err(sqlite_failed)?;
    // What was taken for reading was not confirmed, so SQLite itself has the last word.
    if job.read_only && job.keyword != "EXPLAIN" && !statement.readonly() {
        return Err(failed("failed", "This statement changes data, but did not look like it. It was not run.", None));
    }
    let writes = !statement.readonly();
    let mut out = Collected { columns: statement.column_names().map(str::to_owned).collect(), ..Default::default() };
    if out.columns.is_empty() {
        let changed = statement.execute(params_from_iter(&job.params)).map_err(sqlite_failed)?;
        // For other statements SQLite reports the count of an earlier one.
        if ["INSERT", "UPDATE", "DELETE", "REPLACE", "WITH"].contains(&job.keyword.as_str()) {
            out.affected = Some(changed as u64);
        }
        return Ok(out);
    }
    let count = out.columns.len();
    let mut rows = statement.query(params_from_iter(&job.params)).map_err(sqlite_failed)?;
    let mut full = false;
    while let Some(row) = rows.next().map_err(sqlite_failed)? {
        // A write with RETURNING is stepped to its end even when no more rows are kept.
        if full {
            continue;
        }
        let values = (0..count).map(|i| row.get_ref(i).map(cell)).collect::<Result<Vec<_>, _>>().map_err(sqlite_failed)?;
        if !out.push(values, job.max_rows) {
            if !writes {
                break;
            }
            full = true;
        }
    }
    Ok(out)
}

pub(super) async fn run(session: &mut Session, request: &Request<'_>, canceller: &Canceller, stop: &Notify) -> Outcome {
    let Conn::Sqlite { conn, .. } = &session.conn else { return Err(AppError::invalid("Wrong session.")) };
    let conn = conn.clone();
    let job = Job {
        sql: request.sql.to_owned(),
        params: request.params.clone(),
        max_rows: request.max_rows,
        read_only: request.statement.read_only,
        keyword: request.statement.keyword.clone(),
    };
    let task = tauri::async_runtime::spawn_blocking(move || collect(&conn.lock().unwrap_or_else(|e| e.into_inner()), &job));
    let (outcome, stopped) = guarded(task, canceller, stop, request.timeout).await;
    let outcome = outcome.map_err(|e| {
        log::error!("sqlite task: {e}");
        sqlite_error(rusqlite::Error::InvalidQuery)
    })?;
    Ok((outcome, stopped))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::json;
    use tokio::sync::Notify;

    use crate::{
        db::{self, Session, meta},
        sql::{self, edit},
        store::{Engine, SslMode, Target},
    };

    struct File(PathBuf);

    impl Drop for File {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    fn file() -> File {
        let path = std::env::temp_dir().join(format!("queryfox-test-{}.db", uuid::Uuid::new_v4()));
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT);
             CREATE TABLE pets (id INTEGER PRIMARY KEY, owner INTEGER REFERENCES people);
             INSERT INTO people (name) VALUES ('Ani'), ('Budi');",
        )
        .unwrap();
        File(path)
    }

    async fn open(file: &File, read_only: bool) -> Session {
        let target = Target {
            engine: Engine::Sqlite,
            host: String::new(),
            port: 0,
            database: file.0.display().to_string(),
            username: String::new(),
            ssl_mode: SslMode::Disable,
            read_only,
        };
        db::connect(&target, "", None).await.unwrap()
    }

    async fn execute(session: &mut Session, text: &str) -> Result<super::super::QueryResult, crate::error::AppError> {
        let statement = sql::classify(text, Engine::Sqlite);
        let request = super::super::Request {
            sql: text,
            statement: &statement,
            schema: None,
            max_rows: 10,
            timeout: std::time::Duration::from_secs(5),
            params: Vec::new(),
        };
        super::super::execute(session, request, &Notify::new()).await
    }

    #[test]
    fn reads_writes_and_describes_a_file() {
        let file = file();
        tauri::async_runtime::block_on(async {
            let mut session = open(&file, false).await;
            let found = execute(&mut session, "SELECT id, name FROM people ORDER BY id").await.unwrap();
            assert_eq!(found.columns, ["id", "name"]);
            assert_eq!(found.rows, [[json!(1), json!("Ani")], [json!(2), json!("Budi")]]);
            let written = execute(&mut session, "UPDATE people SET name = 'Cici' WHERE id = 1").await.unwrap();
            assert_eq!(written.affected_rows, Some(1));

            assert_eq!(meta::schemas(&mut session).await.unwrap(), ["main"]);
            assert_eq!(meta::tables(&mut session, "main").await.unwrap().len(), 2);
            let pets = meta::describe_objects(&mut session, "main", "pets").await.unwrap();
            assert_eq!(pets["constraints"][1]["references"], json!({ "schema": "main", "table": "people", "columns": ["id"] }));
            assert!(meta::table_ddl(&mut session, "main", "people").await.unwrap().unwrap().starts_with("CREATE TABLE people"));
        });
    }

    #[test]
    fn a_read_only_file_cannot_be_changed_or_left() {
        let file = file();
        let copy = File(file.0.with_extension("copy"));
        tauri::async_runtime::block_on(async {
            let mut session = open(&file, true).await;
            assert!(execute(&mut session, "DELETE FROM people").await.is_err());
            assert!(execute(&mut session, &format!("VACUUM INTO '{}'", copy.0.display())).await.is_err());
            assert!(!copy.0.exists());
            assert_eq!(execute(&mut session, "SELECT * FROM people").await.unwrap().rows.len(), 2);
        });
    }

    #[test]
    fn the_grid_can_filter_and_save() {
        let file = file();
        tauri::async_runtime::block_on(async {
            let mut session = open(&file, false).await;
            let columns = [
                edit::Column { name: "id".into(), kind: "INTEGER".into(), primary_key: true },
                edit::Column { name: "name".into(), kind: "TEXT".into(), primary_key: false },
            ];
            let filters: Vec<edit::Filter> =
                serde_json::from_value(json!([{ "column": "name", "op": "contains", "value": "ud" }])).unwrap();
            let browse = edit::Browse { filters: &filters, condition: "", sort: None, descending: false, limit: 10, offset: 0 };
            let plan = edit::plan_browse(Engine::Sqlite, "main", "people", &columns, &browse).unwrap();
            let statement = sql::classify(&plan.sql, Engine::Sqlite);
            let request = super::super::Request {
                sql: &plan.sql,
                statement: &statement,
                schema: None,
                max_rows: 11,
                timeout: std::time::Duration::from_secs(5),
                params: plan.params,
            };
            let found = super::super::execute(&mut session, request, &Notify::new()).await.unwrap();
            assert_eq!(found.rows, [[json!(2), json!("Budi")]]);

            let changes: Vec<edit::Change> =
                serde_json::from_value(json!([{ "op": "update", "key": { "id": 2 }, "set": { "name": "Dedi" } }])).unwrap();
            let planned = edit::plan_changes(Engine::Sqlite, "main", "people", &columns, &changes).unwrap();
            super::super::apply(&mut session, &planned, std::time::Duration::from_secs(5)).await.unwrap();
            assert_eq!(execute(&mut session, "SELECT name FROM people WHERE id = 2").await.unwrap().rows, [[json!("Dedi")]]);
        });
    }

    #[test]
    fn a_transaction_is_kept_until_it_is_committed_or_rolled_back() {
        use super::super::{TxAction, apply, transaction};
        let file = file();
        tauri::async_runtime::block_on(async {
            let mut session = open(&file, false).await;
            let mut other = open(&file, false).await;
            let count = |rows: Vec<Vec<serde_json::Value>>| rows.len();

            assert!(transaction(&mut session, TxAction::Commit).await.is_err(), "nothing to commit");
            transaction(&mut session, TxAction::Begin).await.unwrap();
            execute(&mut session, "DELETE FROM people WHERE id = 1").await.unwrap();
            assert_eq!(count(execute(&mut other, "SELECT * FROM people").await.unwrap().rows), 2);
            assert!(apply(&mut session, &[], std::time::Duration::from_secs(5)).await.is_err(), "grid saves wait");
            transaction(&mut session, TxAction::Rollback).await.unwrap();
            assert_eq!(count(execute(&mut session, "SELECT * FROM people").await.unwrap().rows), 2);

            transaction(&mut session, TxAction::Begin).await.unwrap();
            execute(&mut session, "DELETE FROM people WHERE id = 1").await.unwrap();
            // A failed statement leaves the earlier work pending.
            assert!(execute(&mut session, "SELECT * FROM missing").await.is_err());
            transaction(&mut session, TxAction::Commit).await.unwrap();
            assert_eq!(count(execute(&mut other, "SELECT * FROM people").await.unwrap().rows), 1);
            assert!(!session.in_tx);

            let mut reading = open(&file, true).await;
            assert!(transaction(&mut reading, TxAction::Begin).await.is_err());
        });
    }

    #[test]
    fn a_second_statement_is_not_run() {
        let file = file();
        tauri::async_runtime::block_on(async {
            let mut session = open(&file, false).await;
            assert!(execute(&mut session, "SELECT 1; DELETE FROM people").await.is_err());
            assert_eq!(execute(&mut session, "SELECT * FROM people").await.unwrap().rows.len(), 2);
        });
    }

    #[test]
    fn a_missing_file_is_not_created() {
        let path = std::env::temp_dir().join(format!("queryfox-none-{}.db", uuid::Uuid::new_v4()));
        let target = Target {
            engine: Engine::Sqlite,
            host: String::new(),
            port: 0,
            database: path.display().to_string(),
            username: String::new(),
            ssl_mode: SslMode::Disable,
            read_only: false,
        };
        assert!(tauri::async_runtime::block_on(db::connect(&target, "", None)).is_err());
        assert!(!path.exists());
    }
}
