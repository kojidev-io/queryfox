//! The tables of the data file, and the changes made to them after the first release.

use rusqlite::Connection as Sqlite;

use crate::error::AppError;

/// Creates what is missing; safe to run on every start.
pub(super) fn migrate(db: &Sqlite) -> Result<(), AppError> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS connections (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL UNIQUE,
               environment TEXT NOT NULL,
               engine TEXT NOT NULL,
               host TEXT NOT NULL,
               port INTEGER NOT NULL,
               database TEXT NOT NULL,
               username TEXT NOT NULL,
               ssl_mode TEXT NOT NULL,
               read_only INTEGER NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS query_history (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               connection_id TEXT NOT NULL,
               sql TEXT NOT NULL,
               command TEXT NOT NULL,
               status TEXT NOT NULL,
               duration_ms INTEGER NOT NULL,
               row_count INTEGER,
               created_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS saved_queries (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               connection_id TEXT NOT NULL,
               name TEXT NOT NULL COLLATE NOCASE,
               sql TEXT NOT NULL,
               updated_at INTEGER NOT NULL,
               UNIQUE (connection_id, name)
             );
             CREATE TABLE IF NOT EXISTS ai_settings (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               provider TEXT NOT NULL,
               base_url TEXT NOT NULL,
               model TEXT NOT NULL,
               has_key INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS query_limits (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               timeout_seconds INTEGER NOT NULL,
               max_rows INTEGER NOT NULL
             );",
    )?;
    // Columns added later; a data file from an earlier build lacks them.
    for column in ["ssh_host TEXT", "ssh_port INTEGER", "ssh_username TEXT", "ssh_auth TEXT", "ssh_fingerprint TEXT"] {
        let name = column.split(' ').next().unwrap_or_default();
        let exists: bool =
            db.query_row("SELECT COUNT(*) > 0 FROM pragma_table_info('connections') WHERE name = ?1", [name], |r| r.get(0))?;
        if !exists {
            db.execute_batch(&format!("ALTER TABLE connections ADD COLUMN {column}"))?;
        }
    }
    Ok(())
}
