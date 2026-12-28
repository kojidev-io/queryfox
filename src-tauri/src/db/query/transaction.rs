//! Transactions the user opens and ends by hand.

use mysql_async::prelude::Queryable;
use serde::Deserialize;
use tokio::sync::Notify;

use super::{failed, mysql::mysql_failed, postgres::postgres_failed, sqlite::sqlite_failed};
use crate::{
    db::{Conn, Session},
    error::AppError,
};

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum TxAction {
    Begin,
    Commit,
    Rollback,
}

/// The transaction the user thinks is open is not: say so instead of running anything.
pub fn lost() -> AppError {
    AppError::new(409, "transaction_lost", "The transaction is no longer open (the connection was reset). Nothing from it was saved.")
}

pub async fn transaction(session: &mut Session, action: TxAction) -> Result<(), AppError> {
    if action == TxAction::Begin {
        if session.read_only {
            return Err(AppError::new(403, "read_only_connection", "This connection is read-only, so there is nothing to commit."));
        }
        if session.in_tx {
            return Ok(());
        }
    } else if !session.in_tx {
        return Err(lost());
    }
    let sql = match action {
        TxAction::Begin if matches!(session.conn, Conn::Mysql { .. }) => "START TRANSACTION",
        TxAction::Begin => "BEGIN",
        TxAction::Commit => "COMMIT",
        TxAction::Rollback => "ROLLBACK",
    };
    let result = run(session, sql).await;
    match (&result, action) {
        (Ok(()), TxAction::Begin) => session.in_tx = true,
        (Ok(()), _) => session.in_tx = false,
        (Err(e), _) => {
            // A failed COMMIT must not leave a half-known state: undo, and start over if even that fails.
            if action != TxAction::Begin && run(session, "ROLLBACK").await.is_err() {
                session.broken = true;
            }
            if e.status == 502 {
                session.broken = true;
            }
            session.in_tx = false;
        }
    }
    result
}

/// The database refused because the statement tried to change something while only reading was allowed.
pub fn tried_to_write(error: &AppError) -> bool {
    error.details.contains_key("writes")
}

/// Runs something that is meant only to read, keeping nothing it changes: a function in a SELECT
/// or in a typed WHERE condition could otherwise write without anyone being asked.
pub async fn execute_without_effect(
    session: &mut Session,
    request: super::Request<'_>,
    stop: &Notify,
) -> Result<super::QueryResult, AppError> {
    if !session.in_tx {
        // PostgreSQL and MySQL run read-only sessions inside a read-only transaction that is rolled back.
        let own = session.read_only;
        session.read_only = true;
        let result = super::execute(session, request, stop).await;
        session.read_only = own;
        return result;
    }
    // Inside the user's transaction, undo only this statement.
    run(session, "SAVEPOINT queryfox_filter").await?;
    let result = super::execute(session, request, stop).await;
    if session.in_tx
        && (run(session, "ROLLBACK TO SAVEPOINT queryfox_filter").await.is_err()
            || run(session, "RELEASE SAVEPOINT queryfox_filter").await.is_err())
    {
        session.broken = true;
        session.in_tx = false;
        return Err(lost());
    }
    result
}

async fn run(session: &mut Session, sql: &str) -> Result<(), AppError> {
    match &mut session.conn {
        Conn::Postgres { client, .. } => client.batch_execute(sql).await.map_err(postgres_failed),
        Conn::Mysql { conn, .. } => conn.query_drop(sql).await.map_err(mysql_failed),
        Conn::Sqlite { conn, .. } => conn.lock().unwrap_or_else(|e| e.into_inner()).execute_batch(sql).map_err(sqlite_failed),
    }
}

/// Some databases end a transaction on their own after an error. Then the user must be told.
pub(super) fn ended_by_database(session: &mut Session, error: Option<&AppError>) -> Option<AppError> {
    if !session.in_tx {
        return None;
    }
    let ended = match &session.conn {
        Conn::Sqlite { conn, .. } => conn.lock().unwrap_or_else(|e| e.into_inner()).is_autocommit(),
        Conn::Mysql { .. } => error.is_some_and(|e| e.message.starts_with("Deadlock found")),
        Conn::Postgres { .. } => false,
    };
    if !ended {
        return None;
    }
    session.in_tx = false;
    let cause = error.map(|e| e.message.as_str()).unwrap_or("The statement was stopped.");
    Some(failed("failed", format!("{cause}\nThe database rolled the whole transaction back. Nothing from it was saved."), None))
}

/// Against real servers, so skipped by default:
/// `QF_TEST_PG=55432 QF_TEST_MYSQL=53306 cargo test -- --ignored` with password "qftest".
#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::sync::Notify;

    use super::*;
    use crate::{
        db, sql,
        store::{Engine, SslMode, Target},
    };

    async fn open(engine: Engine) -> Session {
        let (variable, username, database) = match engine {
            Engine::Postgres => ("QF_TEST_PG", "postgres", "postgres"),
            _ => ("QF_TEST_MYSQL", "root", "qf"),
        };
        let target = Target {
            engine,
            host: "127.0.0.1".into(),
            port: std::env::var(variable).expect(variable).parse().unwrap(),
            database: database.into(),
            username: username.into(),
            ssl_mode: SslMode::Disable,
            read_only: false,
        };
        db::connect(&target, "qftest", None).await.unwrap()
    }

    async fn run(session: &mut Session, engine: Engine, text: &str) -> Result<usize, AppError> {
        let statement = sql::classify(text, engine);
        let request = super::super::Request {
            sql: text,
            statement: &statement,
            schema: None,
            max_rows: 10,
            timeout: Duration::from_secs(5),
            params: Vec::new(),
        };
        super::super::execute(session, request, &Notify::new()).await.map(|r| r.rows.len())
    }

    async fn scenario(engine: Engine) {
        let mut mine = open(engine).await;
        let mut other = open(engine).await;
        run(&mut mine, engine, "DROP TABLE IF EXISTS qf_tx").await.unwrap();
        run(&mut mine, engine, "CREATE TABLE qf_tx (id INT PRIMARY KEY)").await.unwrap();
        let all = "SELECT id FROM qf_tx";

        transaction(&mut mine, TxAction::Begin).await.unwrap();
        run(&mut mine, engine, "INSERT INTO qf_tx VALUES (1)").await.unwrap();
        assert_eq!(run(&mut other, engine, all).await.unwrap(), 0, "not visible before commit");
        transaction(&mut mine, TxAction::Rollback).await.unwrap();
        assert_eq!(run(&mut mine, engine, all).await.unwrap(), 0);

        transaction(&mut mine, TxAction::Begin).await.unwrap();
        run(&mut mine, engine, "INSERT INTO qf_tx VALUES (2)").await.unwrap();
        // A statement that fails must not take the earlier work with it.
        assert!(run(&mut mine, engine, "INSERT INTO qf_tx VALUES (2)").await.is_err());
        assert!(run(&mut mine, engine, "SELECT * FROM qf_missing").await.is_err());
        run(&mut mine, engine, "INSERT INTO qf_tx VALUES (3)").await.unwrap();
        assert!(mine.in_tx && !mine.broken);
        transaction(&mut mine, TxAction::Commit).await.unwrap();
        assert_eq!(run(&mut other, engine, all).await.unwrap(), 2);
        run(&mut mine, engine, "DROP TABLE qf_tx").await.unwrap();
    }

    async fn typed_reads_keep_nothing(engine: Engine) {
        let mut mine = open(engine).await;
        let mut other = open(engine).await;
        let setup: &[&str] = match engine {
            Engine::Postgres => &[
                "DROP TABLE IF EXISTS qf_w",
                "CREATE TABLE qf_w (id INT)",
                "INSERT INTO qf_w VALUES (1)",
                "CREATE OR REPLACE FUNCTION qf_write() RETURNS int LANGUAGE sql AS 'INSERT INTO qf_w VALUES (9) RETURNING 1'",
            ],
            _ => &[
                "DROP TABLE IF EXISTS qf_w",
                "CREATE TABLE qf_w (id INT)",
                "INSERT INTO qf_w VALUES (1)",
                "DROP FUNCTION IF EXISTS qf_write",
                "CREATE FUNCTION qf_write() RETURNS INT DETERMINISTIC MODIFIES SQL DATA BEGIN INSERT INTO qf_w VALUES (9); RETURN 1; END",
            ],
        };
        for sql in setup {
            super::run(&mut mine, sql).await.unwrap();
        }
        let text = "SELECT id FROM qf_w WHERE (qf_write() = 1)";
        let statement = sql::classify(text, engine);
        let request = || super::super::Request {
            sql: text,
            statement: &statement,
            schema: None,
            max_rows: 10,
            timeout: Duration::from_secs(5),
            params: Vec::new(),
        };
        let refused = execute_without_effect(&mut mine, request(), &Notify::new()).await.expect_err("refused");
        assert!(tried_to_write(&refused), "the editor relies on this to ask first: {}", refused.message);
        assert!(!mine.read_only && !mine.broken);
        assert_eq!(run(&mut other, engine, "SELECT id FROM qf_w").await.unwrap(), 1, "nothing was written");

        transaction(&mut mine, TxAction::Begin).await.unwrap();
        run(&mut mine, engine, "INSERT INTO qf_w VALUES (2)").await.unwrap();
        let _ = execute_without_effect(&mut mine, request(), &Notify::new()).await;
        assert!(mine.in_tx && !mine.broken);
        transaction(&mut mine, TxAction::Commit).await.unwrap();
        assert_eq!(run(&mut other, engine, "SELECT id FROM qf_w").await.unwrap(), 2, "only the user's own row");
    }

    /// What the interface asks for when a connection and one of its tables are opened.
    async fn browsing_works(engine: Engine) {
        use crate::{
            db::meta,
            sql::edit::{self, Browse, Column},
        };
        let mut s = open(engine).await;
        let schema = if engine == Engine::Postgres { "public" } else { "qf" };
        for sql in [
            "DROP TABLE IF EXISTS qf_child",
            "DROP TABLE IF EXISTS qf_parent",
            "CREATE TABLE qf_parent (id INT PRIMARY KEY, name VARCHAR(40) NOT NULL DEFAULT 'x')",
            "CREATE TABLE qf_child (id INT PRIMARY KEY, parent INT, CONSTRAINT qf_fk FOREIGN KEY (parent) REFERENCES qf_parent (id))",
            "INSERT INTO qf_parent VALUES (1, 'Ani'), (2, 'Budi')",
        ] {
            super::run(&mut s, sql).await.unwrap();
        }
        s.ping().await.expect("version");
        assert!(meta::schemas(&mut s).await.expect("schemas").iter().any(|n| n == schema));
        meta::tables(&mut s, schema).await.expect("tables");
        meta::routines(&mut s, schema).await.expect("routines");
        meta::completion(&mut s, None).await.expect("completion");
        meta::schema_model(&mut s, schema).await.expect("diagram");
        meta::table_ddl(&mut s, schema, "qf_child").await.expect("ddl");
        meta::describe_objects(&mut s, schema, "qf_child").await.expect("constraints");
        let described = meta::describe_table(&mut s, schema, "qf_parent").await.expect("describe");
        let columns: Vec<Column> = described["columns"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| Column {
                name: c["name"].as_str().unwrap().into(),
                kind: c["type"].as_str().unwrap().into(),
                primary_key: c["primaryKey"] == true,
            })
            .collect();
        let browse = Browse { filters: &[], condition: "id > 1", sort: None, descending: false, limit: 10, offset: 0 };
        for plan in [
            edit::plan_browse(engine, schema, "qf_parent", &columns, &browse).unwrap(),
            edit::plan_count(engine, schema, "qf_parent", &columns, &[], "name LIKE 'B%'").unwrap(),
        ] {
            let statement = sql::classify(&plan.sql, engine);
            let request = super::super::Request {
                sql: &plan.sql,
                statement: &statement,
                schema: None,
                max_rows: 10,
                timeout: Duration::from_secs(5),
                params: plan.params,
            };
            assert_eq!(execute_without_effect(&mut s, request, &Notify::new()).await.expect("filtered read").rows.len(), 1);
        }
        for sql in ["DROP TABLE qf_child", "DROP TABLE qf_parent"] {
            super::run(&mut s, sql).await.unwrap();
        }
    }

    #[test]
    #[ignore = "needs a PostgreSQL server"]
    fn postgres_browsing() {
        tauri::async_runtime::block_on(browsing_works(Engine::Postgres));
    }

    #[test]
    #[ignore = "needs a MySQL server"]
    fn mysql_browsing() {
        tauri::async_runtime::block_on(browsing_works(Engine::Mysql));
    }

    #[test]
    #[ignore = "needs a PostgreSQL server"]
    fn postgres_filters_cannot_write() {
        tauri::async_runtime::block_on(typed_reads_keep_nothing(Engine::Postgres));
    }

    #[test]
    #[ignore = "needs a MySQL server"]
    fn mysql_filters_cannot_write() {
        tauri::async_runtime::block_on(typed_reads_keep_nothing(Engine::Mysql));
    }

    #[test]
    #[ignore = "needs a PostgreSQL server"]
    fn postgres_keeps_a_transaction() {
        tauri::async_runtime::block_on(scenario(Engine::Postgres));
    }

    #[test]
    #[ignore = "needs a MySQL server"]
    fn mysql_keeps_a_transaction() {
        tauri::async_runtime::block_on(scenario(Engine::Mysql));
    }
}
