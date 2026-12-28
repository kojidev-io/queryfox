//! Running statements, with a row cap, a time limit and cancellation.

mod apply;
mod mysql;
mod postgres;
mod sqlite;
mod transaction;

use std::{
    future::Future,
    pin::pin,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::Notify;

pub use apply::apply;
pub use transaction::{TxAction, execute_without_effect, lost, transaction, tried_to_write};

use super::{Canceller, Session, values};
use crate::{error::AppError, sql::Statement, store::Engine};

/// Most rows of one grid page; the editor's cap is a setting.
pub const MAX_ROWS: usize = 1_000;

const MAX_RESULT_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub truncated: bool,
    pub command: String,
    pub affected_rows: Option<u64>,
    pub duration_ms: u64,
}

#[derive(Default)]
struct Collected {
    columns: Vec<String>,
    rows: Vec<Vec<Value>>,
    bytes: usize,
    truncated: bool,
    affected: Option<u64>,
}

impl Collected {
    /// False once the row is beyond the cap. The first row is always kept.
    fn push(&mut self, row: Vec<Value>, max_rows: usize) -> bool {
        self.bytes += values::row_bytes(&row);
        if self.rows.len() >= max_rows || (!self.rows.is_empty() && self.bytes > MAX_RESULT_BYTES) {
            self.truncated = true;
            return false;
        }
        self.rows.push(row);
        true
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Stopped {
    Cancelled,
    TimedOut,
}

/// Waits for `run`, asking the server to stop it when the user cancels or it takes too long.
async fn guarded<T>(run: impl Future<Output = T>, canceller: &Canceller, stop: &Notify, timeout: Duration) -> (T, Option<Stopped>) {
    let mut run = pin!(run);
    let mut deadline = pin!(tokio::time::sleep(timeout));
    let mut stopped = None;
    loop {
        tokio::select! {
            biased;
            out = &mut run => return (out, stopped),
            _ = stop.notified(), if stopped.is_none() => stopped = Some(Stopped::Cancelled),
            _ = &mut deadline, if stopped.is_none() => stopped = Some(Stopped::TimedOut),
            // Repeated: a cancel that arrives before the statement has started is ignored by the server.
            _ = tokio::time::sleep(Duration::from_millis(500)), if stopped.is_some() => {}
        }
        if stopped.is_some() {
            canceller.cancel().await;
        }
    }
}

pub struct Request<'a> {
    pub sql: &'a str,
    pub statement: &'a Statement,
    pub schema: Option<&'a str>,
    pub max_rows: usize,
    pub timeout: Duration,
    /// Values of "?" markers, MySQL only.
    pub params: Vec<String>,
}

pub async fn execute(session: &mut Session, request: Request<'_>, stop: &Notify) -> Result<QueryResult, AppError> {
    let started = Instant::now();
    let canceller = session.canceller();
    let (outcome, stopped) = match session.engine() {
        Engine::Postgres => postgres::run(session, &request, &canceller, stop).await?,
        Engine::Mysql => mysql::run(session, &request, &canceller, stop).await?,
        Engine::Sqlite => sqlite::run(session, &request, &canceller, stop).await?,
    };
    if let Some(error) = transaction::ended_by_database(session, outcome.as_ref().err()) {
        return Err(error);
    }
    // A write that finished despite the cancel did happen, and must not be reported as cancelled.
    if let Some(why) = stopped
        && (request.statement.read_only || outcome.is_err())
    {
        return Err(match why {
            Stopped::Cancelled => failed("cancelled", "Query cancelled.", None),
            Stopped::TimedOut => failed("timeout", "Query exceeded the time limit and was cancelled.", None),
        });
    }
    let out = outcome?;
    Ok(QueryResult {
        columns: out.columns,
        rows: out.rows,
        truncated: out.truncated,
        command: if request.statement.keyword.is_empty() { "OK".into() } else { request.statement.keyword.clone() },
        affected_rows: out.affected,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

type Outcome = Result<(Result<Collected, AppError>, Option<Stopped>), AppError>;

fn failed(kind: &str, message: impl Into<String>, position: Option<usize>) -> AppError {
    AppError::new(400, "query_error", message).with("kind", json!(kind)).with("position", json!(position))
}
