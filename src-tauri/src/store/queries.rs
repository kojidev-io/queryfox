//! Query history and saved queries, kept per connection.

use rusqlite::params;
use serde::Serialize;

use super::{Store, now};
use crate::error::AppError;

/// Newest entries kept; older ones are dropped on every insert.
const HISTORY_KEEP: usize = 500;
const HISTORY_LIST: usize = 50;
/// Longer statements are stored cut off: history is for recall, not for archiving data dumps.
const MAX_HISTORY_SQL: usize = 20_000;
const SAVED_LIMIT: usize = 200;
const MAX_SAVED_SQL: usize = 100_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: i64,
    pub sql: String,
    pub command: String,
    pub status: String,
    pub duration_ms: i64,
    pub row_count: Option<i64>,
    pub at: i64,
}

pub struct NewHistory<'a> {
    pub sql: &'a str,
    pub command: &'a str,
    /// "ok", "error" or "cancelled".
    pub status: &'a str,
    pub duration_ms: u64,
    pub row_count: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub id: i64,
    pub name: String,
    pub sql: String,
    pub updated_at: i64,
}

impl Store {
    pub fn add_history(&self, connection: &str, entry: NewHistory) -> Result<(), AppError> {
        let sql: String = entry.sql.chars().take(MAX_HISTORY_SQL).collect();
        let db = self.db();
        // Selected from the connection so nothing is stored for one deleted while its query ran.
        db.execute(
            "INSERT INTO query_history (connection_id, sql, command, status, duration_ms, row_count, created_at)
             SELECT id, ?2, ?3, ?4, ?5, ?6, ?7 FROM connections WHERE id = ?1",
            params![connection, sql, entry.command, entry.status, entry.duration_ms as i64, entry.row_count.map(|n| n as i64), now()],
        )?;
        db.execute(
            "DELETE FROM query_history WHERE id NOT IN (SELECT id FROM query_history ORDER BY id DESC LIMIT ?1)",
            [HISTORY_KEEP as i64],
        )?;
        Ok(())
    }

    pub fn history(&self, connection: &str) -> Result<Vec<HistoryEntry>, AppError> {
        let db = self.db();
        let mut statement = db.prepare(
            "SELECT id, sql, command, status, duration_ms, row_count, created_at FROM query_history
             WHERE connection_id = ?1 ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = statement
            .query_map(params![connection, HISTORY_LIST as i64], |row| {
                Ok(HistoryEntry {
                    id: row.get(0)?,
                    sql: row.get(1)?,
                    command: row.get(2)?,
                    status: row.get(3)?,
                    duration_ms: row.get(4)?,
                    row_count: row.get(5)?,
                    at: row.get(6)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        Ok(rows)
    }

    /// One entry, or all of the connection's when `entry` is None.
    pub fn delete_history(&self, connection: &str, entry: Option<i64>) -> Result<(), AppError> {
        self.db().execute("DELETE FROM query_history WHERE connection_id = ?1 AND (?2 IS NULL OR id = ?2)", params![connection, entry])?;
        Ok(())
    }

    pub fn saved_queries(&self, connection: &str) -> Result<Vec<SavedQuery>, AppError> {
        let db = self.db();
        let mut statement = db.prepare("SELECT id, name, sql, updated_at FROM saved_queries WHERE connection_id = ?1 ORDER BY name")?;
        let rows = statement
            .query_map([connection], |row| {
                Ok(SavedQuery { id: row.get(0)?, name: row.get(1)?, sql: row.get(2)?, updated_at: row.get(3)? })
            })?
            .collect::<Result<_, _>>()?;
        Ok(rows)
    }

    pub fn create_saved(&self, connection: &str, name: &str, sql: &str) -> Result<SavedQuery, AppError> {
        self.get(connection)?;
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return Err(AppError::invalid("Name must be 1 to 100 characters."));
        }
        if sql.trim().is_empty() || sql.chars().count() > MAX_SAVED_SQL {
            return Err(AppError::invalid("The statement is empty or too long."));
        }
        let db = self.db();
        let count: i64 = db.query_row("SELECT COUNT(*) FROM saved_queries", [], |row| row.get(0))?;
        if count >= SAVED_LIMIT as i64 {
            return Err(AppError::new(409, "limit_reached", format!("You can keep at most {SAVED_LIMIT} saved queries.")));
        }
        let at = now();
        db.execute(
            "INSERT INTO saved_queries (connection_id, name, sql, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![connection, name, sql, at],
        )
        .map_err(|e| match AppError::from(e) {
            e if e.code == "name_taken" => AppError::new(409, "name_taken", "A saved query with this name already exists."),
            e => e,
        })?;
        Ok(SavedQuery { id: db.last_insert_rowid(), name: name.to_owned(), sql: sql.to_owned(), updated_at: at })
    }

    pub fn delete_saved(&self, connection: &str, id: i64) -> Result<(), AppError> {
        self.db().execute("DELETE FROM saved_queries WHERE connection_id = ?1 AND id = ?2", params![connection, id])?;
        Ok(())
    }
}
