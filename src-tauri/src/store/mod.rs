//! Saved connections, in a SQLite file under the user's application data folder.

mod ai;
mod connections;
mod limits;
mod model;
mod queries;
mod schema;
pub mod secrets;
mod ssh;
#[cfg(test)]
mod tests;

use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection as Sqlite, Row};
use serde::{Deserialize, Serialize};

pub use ai::{AiTarget, AiView};
pub use limits::QueryLimits;
pub use model::{
    Engine, NewConnection, Patch, SavedConnection, SshInput, SshParams, SshSecret, SslMode, Target, check_ssh, check_target,
    secret_required,
};
pub use queries::{HistoryEntry, NewHistory, SavedQuery};
use secrets::Secrets;

use crate::error::AppError;

pub struct Store {
    db: Mutex<Sqlite>,
    secrets: Box<dyn Secrets>,
}

/// The enums are stored under the same names they have in JSON.
fn to_text<T: Serialize>(value: T) -> String {
    serde_json::to_value(value).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default()
}

fn from_text<T: for<'de> Deserialize<'de>>(row: &Row, column: usize) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    serde_json::from_value(text.into())
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(column, rusqlite::types::Type::Text, Box::new(e)))
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or_default()
}

impl Store {
    pub fn open(path: &Path, secrets: Box<dyn Secrets>) -> Result<Self, AppError> {
        Self::init(Sqlite::open(path)?, secrets)
    }

    fn init(db: Sqlite, secrets: Box<dyn Secrets>) -> Result<Self, AppError> {
        schema::migrate(&db)?;
        Ok(Self { db: Mutex::new(db), secrets })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Sqlite> {
        // A panic while holding the lock cannot leave SQLite half-written, so the data is still good.
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn password(&self, id: &str) -> Result<String, AppError> {
        self.secrets.get(id)
    }
}
