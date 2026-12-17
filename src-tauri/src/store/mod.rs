//! Saved connections, in a SQLite file under the user's application data folder.

mod model;
pub mod secrets;

use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection as Sqlite, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use model::check_labels;
pub use model::{Engine, NewConnection, Patch, SavedConnection, SslMode, Target, check_target, reject_ssh};
use secrets::Secrets;

use crate::error::AppError;

pub struct Store {
    db: Mutex<Sqlite>,
    secrets: Box<dyn Secrets>,
}

const COLUMNS: &str = "id, name, environment, engine, host, port, database, username, ssl_mode, read_only, created_at, updated_at";

/// The enums are stored under the same names they have in JSON.
fn to_text<T: Serialize>(value: T) -> String {
    serde_json::to_value(value).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default()
}

fn from_text<T: for<'de> Deserialize<'de>>(row: &Row, column: usize) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    serde_json::from_value(text.into())
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(column, rusqlite::types::Type::Text, Box::new(e)))
}

fn from_row(row: &Row) -> rusqlite::Result<SavedConnection> {
    Ok(SavedConnection {
        id: row.get(0)?,
        name: row.get(1)?,
        environment: row.get(2)?,
        target: Target {
            engine: from_text(row, 3)?,
            host: row.get(4)?,
            port: row.get(5)?,
            database: row.get(6)?,
            username: row.get(7)?,
            ssl_mode: from_text(row, 8)?,
            read_only: row.get(9)?,
        },
        ssh: None,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or_default()
}

impl Store {
    pub fn open(path: &Path, secrets: Box<dyn Secrets>) -> Result<Self, AppError> {
        Self::init(Sqlite::open(path)?, secrets)
    }

    fn init(db: Sqlite, secrets: Box<dyn Secrets>) -> Result<Self, AppError> {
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
             )",
        )?;
        Ok(Self { db: Mutex::new(db), secrets })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Sqlite> {
        // A panic while holding the lock cannot leave SQLite half-written, so the data is still good.
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list(&self) -> Result<Vec<SavedConnection>, AppError> {
        let db = self.db();
        let mut statement = db.prepare(&format!("SELECT {COLUMNS} FROM connections ORDER BY name"))?;
        let rows = statement.query_map([], from_row)?.collect::<Result<_, _>>()?;
        Ok(rows)
    }

    pub fn get(&self, id: &str) -> Result<SavedConnection, AppError> {
        self.db()
            .query_row(&format!("SELECT {COLUMNS} FROM connections WHERE id = ?1"), [id], from_row)
            .optional()?
            .ok_or_else(AppError::not_found)
    }

    pub fn password(&self, id: &str) -> Result<String, AppError> {
        self.secrets.get(id)
    }

    pub fn create(&self, input: NewConnection) -> Result<SavedConnection, AppError> {
        reject_ssh(&input.ssh)?;
        let name = input.name.trim().to_owned();
        check_labels(&name, &input.environment)?;
        check_target(&input.target, Some(&input.password))?;
        let id = uuid::Uuid::new_v4().to_string();
        let t = &input.target;
        {
            let mut db = self.db();
            let tx = db.transaction()?;
            tx.execute(
                &format!("INSERT INTO connections ({COLUMNS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)"),
                params![
                    id,
                    name,
                    input.environment,
                    to_text(t.engine),
                    t.host,
                    t.port,
                    t.database,
                    t.username,
                    to_text(t.ssl_mode),
                    t.read_only,
                    now()
                ],
            )?;
            // Dropping the transaction on failure removes the row again.
            self.secrets.set(&id, &input.password)?;
            tx.commit()?;
        }
        self.get(&id)
    }

    pub fn update(&self, id: &str, patch: Patch) -> Result<SavedConnection, AppError> {
        reject_ssh(&patch.ssh)?;
        let old = self.get(id)?;
        let t = &old.target;
        // Changing where the password is sent requires typing it again, so a stored one is never
        // handed to a different server.
        let target_changed = patch.host.as_ref().is_some_and(|h| !h.eq_ignore_ascii_case(&t.host))
            || patch.port.is_some_and(|p| p != t.port)
            || patch.username.as_ref().is_some_and(|u| *u != t.username)
            || patch.engine.is_some_and(|e| e != t.engine);
        if target_changed && patch.password.is_none() {
            return Err(AppError::new(400, "password_required_when_target_changes", "Re-enter the password."));
        }
        let name = patch.name.as_deref().map(str::trim).unwrap_or(&old.name).to_owned();
        let environment = patch.environment.unwrap_or_else(|| old.environment.clone());
        let next = Target {
            engine: patch.engine.unwrap_or(t.engine),
            host: patch.host.unwrap_or_else(|| t.host.clone()),
            port: patch.port.unwrap_or(t.port),
            database: patch.database.unwrap_or_else(|| t.database.clone()),
            username: patch.username.unwrap_or_else(|| t.username.clone()),
            ssl_mode: patch.ssl_mode.unwrap_or(t.ssl_mode),
            read_only: patch.read_only.unwrap_or(t.read_only),
        };
        check_labels(&name, &environment)?;
        check_target(&next, patch.password.as_deref())?;
        {
            let mut db = self.db();
            let tx = db.transaction()?;
            tx.execute(
                "UPDATE connections SET name=?2, environment=?3, engine=?4, host=?5, port=?6, database=?7, username=?8,
                   ssl_mode=?9, read_only=?10, updated_at=?11 WHERE id=?1",
                params![
                    id,
                    name,
                    environment,
                    to_text(next.engine),
                    next.host,
                    next.port,
                    next.database,
                    next.username,
                    to_text(next.ssl_mode),
                    next.read_only,
                    now()
                ],
            )?;
            if let Some(password) = &patch.password {
                self.secrets.set(id, password)?;
            }
            tx.commit()?;
        }
        self.get(id)
    }

    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        self.get(id)?;
        self.secrets.delete(id)?;
        self.db().execute("DELETE FROM connections WHERE id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::{collections::HashMap, sync::Arc};

    use super::*;

    #[derive(Clone, Default)]
    struct MemorySecrets(Arc<Mutex<HashMap<String, String>>>);

    impl Secrets for MemorySecrets {
        fn set(&self, id: &str, password: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().insert(id.into(), password.into());
            Ok(())
        }
        fn get(&self, id: &str) -> Result<String, AppError> {
            self.0.lock().unwrap().get(id).cloned().ok_or_else(AppError::not_found)
        }
        fn delete(&self, id: &str) -> Result<(), AppError> {
            self.0.lock().unwrap().remove(id);
            Ok(())
        }
    }

    fn store() -> (Store, MemorySecrets) {
        let secrets = MemorySecrets::default();
        (Store::init(Sqlite::open_in_memory().unwrap(), Box::new(secrets.clone())).unwrap(), secrets)
    }

    fn input(name: &str) -> NewConnection {
        serde_json::from_value(serde_json::json!({
            "name": name, "engine": "postgres", "host": "db.example.com", "port": 5432, "database": "app",
            "username": "me", "sslMode": "verify-full", "readOnly": true, "password": "s3cret-pw", "ssh": null
        }))
        .unwrap()
    }

    #[test]
    fn saves_without_exposing_the_password() {
        let (store, _) = store();
        let saved = store.create(input("Main")).unwrap();
        let json = serde_json::to_string(&store.list().unwrap()).unwrap();
        assert!(!json.contains("s3cret-pw"));
        assert!(json.contains("\"sslMode\":\"verify-full\""));
        assert_eq!(store.password(&saved.id).unwrap(), "s3cret-pw");
    }

    #[test]
    fn rejects_a_duplicate_name_and_keeps_no_secret_for_it() {
        let (store, secrets) = store();
        store.create(input("Main")).unwrap();
        assert_eq!(store.create(input("Main")).unwrap_err().code, "name_taken");
        assert_eq!(secrets.0.lock().unwrap().len(), 1);
    }

    #[test]
    fn changing_the_target_requires_the_password_again() {
        let (store, _) = store();
        let id = store.create(input("Main")).unwrap().id;
        let moved = Patch { host: Some("other.example.com".into()), ..Patch::default() };
        assert_eq!(store.update(&id, moved).unwrap_err().code, "password_required_when_target_changes");
        let renamed = store.update(&id, Patch { name: Some("Renamed".into()), ..Patch::default() }).unwrap();
        assert_eq!(renamed.name, "Renamed");
        assert_eq!(renamed.target.host, "db.example.com");
    }

    #[test]
    fn rejects_bad_hosts() {
        let (store, _) = store();
        for host in ["", "http://db", "db:5432", "a b", "-x"] {
            let mut bad = input("Main");
            bad.target.host = host.into();
            assert_eq!(store.create(bad).unwrap_err().code, "invalid_input", "{host}");
        }
    }

    #[test]
    fn delete_removes_the_secret() {
        let (store, secrets) = store();
        let id = store.create(input("Main")).unwrap().id;
        store.delete(&id).unwrap();
        assert!(store.list().unwrap().is_empty());
        assert!(secrets.0.lock().unwrap().is_empty());
    }
}
