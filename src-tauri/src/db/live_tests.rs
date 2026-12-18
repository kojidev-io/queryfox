//! Runs QueryFox's own connection, query and save code against real MySQL and PostgreSQL servers.
//!
//! Each test is skipped unless its password variable is set (`QF_TEST_MYSQL_PASSWORD`,
//! `QF_TEST_POSTGRES_PASSWORD`), so CI is unaffected. Only the database `queryfox_test` is touched; it is
//! dropped and created by the test itself. `QF_TEST_<ENGINE>_HOST`, `_PORT` and `_USER` override the
//! defaults (127.0.0.1, 3306 / 5432, root / postgres).

use std::time::{Duration, Instant};

use mysql_async::prelude::Queryable;
use serde_json::json;
use tokio::sync::Notify;

use super::{
    Session, connect,
    query::{self, QueryResult, Request},
};
use crate::{
    error::AppError,
    sql::{classify, edit::Planned},
    store::{Engine, SslMode, Target},
};

const DB: &str = "queryfox_test";

#[derive(Clone)]
struct Server {
    engine: Engine,
    host: String,
    port: u16,
    user: String,
    password: String,
}

/// None (the test is skipped) when no password is given for the engine.
fn server(engine: Engine) -> Option<Server> {
    let (prefix, port, user) = match engine {
        Engine::Mysql => ("QF_TEST_MYSQL", "3306", "root"),
        Engine::Postgres => ("QF_TEST_POSTGRES", "5432", "postgres"),
    };
    let var = |name: &str, default: &str| std::env::var(format!("{prefix}_{name}")).unwrap_or_else(|_| default.to_owned());
    let password = std::env::var(format!("{prefix}_PASSWORD")).ok()?;
    Some(Server { engine, host: var("HOST", "127.0.0.1"), port: var("PORT", port).parse().unwrap(), user: var("USER", user), password })
}

impl Server {
    fn target(&self, read_only: bool) -> Target {
        Target {
            engine: self.engine,
            host: self.host.clone(),
            port: self.port,
            database: DB.into(),
            username: self.user.clone(),
            ssl_mode: SslMode::Disable,
            read_only,
        }
    }

    /// Runs `sql` as the server's administrator, outside QueryFox's code. `database` is where to be.
    async fn admin(&self, database: &str, sql: &str) {
        match self.engine {
            Engine::Mysql => {
                let options: mysql_async::Opts = mysql_async::OptsBuilder::default()
                    .ip_or_hostname(self.host.clone())
                    .tcp_port(self.port)
                    .user(Some(self.user.clone()))
                    .pass(Some(self.password.clone()))
                    .prefer_socket(Some(false))
                    .into();
                let mut conn = mysql_async::Conn::new(options).await.unwrap();
                for statement in sql.split(';').filter(|s| !s.trim().is_empty()) {
                    conn.query_drop(statement).await.unwrap();
                }
            }
            Engine::Postgres => {
                let mut config = tokio_postgres::Config::new();
                config.host(&self.host).port(self.port).user(&self.user).password(&self.password).dbname(database);
                let (client, connection) = config.connect(tokio_postgres::NoTls).await.unwrap();
                tauri::async_runtime::spawn(connection);
                client.batch_execute(sql).await.unwrap();
            }
        }
    }

    async fn create(&self) {
        self.drop_database().await;
        self.admin("postgres", &format!("CREATE DATABASE {DB}")).await;
        let (table, rows) = ("t (id INT PRIMARY KEY, v VARCHAR(20))", "(1,'a'),(2,'b'),(3,'c'),(4,'d'),(5,'e')");
        match self.engine {
            Engine::Mysql => self.admin("", &format!("CREATE TABLE {DB}.{table}; INSERT INTO {DB}.t VALUES {rows}")).await,
            Engine::Postgres => self.admin(DB, &format!("CREATE TABLE {table}; INSERT INTO t VALUES {rows}")).await,
        }
    }

    async fn drop_database(&self) {
        let force = if self.engine == Engine::Postgres { " WITH (FORCE)" } else { "" };
        self.admin("postgres", &format!("DROP DATABASE IF EXISTS {DB}{force}")).await;
    }

    fn sleep(&self) -> &'static str {
        match self.engine {
            Engine::Mysql => "SELECT SLEEP(30)",
            Engine::Postgres => "SELECT pg_sleep(30)",
        }
    }

    /// What the app would plan for "set v of row `id`": MySQL binds values, PostgreSQL writes them in.
    fn set_v(&self, id: u32, v: &str) -> Planned {
        match self.engine {
            Engine::Mysql => Planned { sql: "UPDATE t SET v = ? WHERE id = ?".into(), params: vec![v.into(), id.to_string()] },
            Engine::Postgres => Planned { sql: format!("UPDATE t SET v = '{v}' WHERE id = {id}"), params: vec![] },
        }
    }

    fn version_prefix(&self) -> &'static str {
        match self.engine {
            Engine::Mysql => "MySQL ",
            Engine::Postgres => "PostgreSQL ",
        }
    }
}

async fn run(session: &mut Session, sql: &str, max_rows: usize, timeout: Duration, stop: &Notify) -> Result<QueryResult, AppError> {
    let statement = classify(sql, session.engine());
    query::execute(session, Request { sql, statement: &statement, schema: None, max_rows, timeout, params: vec![] }, stop).await
}

async fn select(session: &mut Session, sql: &str) -> QueryResult {
    run(session, sql, 100, Duration::from_secs(10), &Notify::new()).await.unwrap()
}

async fn scenario(s: Server) {
    s.create().await;

    // A wrong password is reported as such, not as a generic failure.
    let wrong = connect(&s.target(false), "definitely-not-the-password", None).await.err().expect("wrong password must fail");
    assert_eq!(wrong.code, "auth_failed", "wrong password");

    let mut rw = connect(&s.target(false), &s.password, None).await.expect("read-write connect");
    let mut ro = connect(&s.target(true), &s.password, None).await.expect("read-only connect");
    assert!(rw.ping().await.unwrap().starts_with(s.version_prefix()), "ping reports the server version");

    // Row cap: more rows exist than are returned, and the result says so.
    let capped = run(&mut rw, "SELECT id, v FROM t ORDER BY id", 3, Duration::from_secs(10), &Notify::new()).await.unwrap();
    assert_eq!(capped.rows.len(), 3, "row cap");
    assert!(capped.truncated, "capped result is flagged truncated");
    assert_eq!(capped.columns, ["id", "v"]);
    let all = select(&mut rw, "SELECT id, v FROM t ORDER BY id").await;
    assert_eq!((all.rows.len(), all.truncated), (5, false), "uncapped select");

    // A read-only session is refused by the server itself, and stays usable afterwards.
    let denied = run(&mut ro, "INSERT INTO t VALUES (99,'x')", 100, Duration::from_secs(10), &Notify::new()).await;
    assert!(denied.is_err(), "write on a read-only session must fail");
    assert_eq!(select(&mut rw, "SELECT id FROM t").await.rows.len(), 5, "nothing was written");
    assert_eq!(select(&mut ro, "SELECT id FROM t").await.rows.len(), 5, "read-only session still reads");

    // Cancelling stops a long read quickly, and the session stays usable.
    let stop = Notify::new();
    let started = Instant::now();
    let (cancelled, ()) = tokio::join!(run(&mut rw, s.sleep(), 100, Duration::from_secs(60), &stop), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        stop.notify_one();
    });
    let cancelled = cancelled.expect_err("cancelled query must fail");
    assert_eq!(cancelled.details.get("kind"), Some(&json!("cancelled")), "cancel kind");
    assert!(started.elapsed() < Duration::from_secs(10), "cancel took {:?}", started.elapsed());
    assert!(rw.alive().await, "session is usable after a cancel");
    assert_eq!(select(&mut rw, "SELECT 1").await.rows.len(), 1);

    // The time limit does the same.
    let started = Instant::now();
    let slow = run(&mut rw, s.sleep(), 100, Duration::from_millis(500), &Notify::new()).await.expect_err("must time out");
    assert_eq!(slow.details.get("kind"), Some(&json!("timeout")), "timeout kind");
    assert!(started.elapsed() < Duration::from_secs(10), "timeout took {:?}", started.elapsed());
    assert!(rw.alive().await, "session is usable after a timeout");

    // Saving edits: one change lands.
    query::apply(&mut rw, &[s.set_v(1, "new")], Duration::from_secs(10)).await.expect("apply one");
    assert_eq!(select(&mut rw, "SELECT v FROM t WHERE id = 1").await.rows[0][0], json!("new"));

    // ...and a batch with one stale row is rolled back as a whole.
    let batch = [s.set_v(2, "x"), s.set_v(999, "y")];
    assert!(query::apply(&mut rw, &batch, Duration::from_secs(10)).await.is_err(), "stale row must fail the batch");
    assert_eq!(select(&mut rw, "SELECT v FROM t WHERE id = 2").await.rows[0][0], json!("b"), "first change was rolled back");

    // A read-only session cannot save either.
    let refused = query::apply(&mut ro, &[s.set_v(3, "z")], Duration::from_secs(10)).await;
    assert!(refused.is_err(), "apply on a read-only session must fail");
    assert_eq!(select(&mut rw, "SELECT v FROM t WHERE id = 3").await.rows[0][0], json!("c"));
}

fn check(engine: Engine, variable: &str) {
    let Some(server) = server(engine) else {
        eprintln!("skipped: {variable} is not set");
        return;
    };
    tauri::async_runtime::block_on(async {
        let outcome = tauri::async_runtime::spawn(scenario(server.clone())).await;
        // Always remove the test database, pass or fail.
        server.drop_database().await;
        outcome.unwrap();
    });
}

#[test]
fn mysql_end_to_end() {
    check(Engine::Mysql, "QF_TEST_MYSQL_PASSWORD");
}

#[test]
fn postgres_end_to_end() {
    check(Engine::Postgres, "QF_TEST_POSTGRES_PASSWORD");
}
