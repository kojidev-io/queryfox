//! Saved connections, in a SQLite file under the user's application data folder.

mod ai;
mod limits;
mod model;
mod queries;
pub mod secrets;

use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection as Sqlite, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

pub use ai::{AiTarget, AiView};
pub use limits::QueryLimits;
use model::check_labels;
pub use model::{
    Engine, NewConnection, Patch, SavedConnection, SshInput, SshParams, SshSecret, SslMode, Target, check_ssh, check_target,
    secret_required,
};
use model::{SshAuth, SshView};
pub use queries::{HistoryEntry, NewHistory, SavedQuery};
use secrets::Secrets;

use crate::error::AppError;

pub struct Store {
    db: Mutex<Sqlite>,
    secrets: Box<dyn Secrets>,
}

const COLUMNS: &str = "id, name, environment, engine, host, port, database, username, ssl_mode, read_only, created_at, updated_at, ssh_host, ssh_port, ssh_username, ssh_auth";

/// Windows Credential Manager holds about 1,200 characters per entry; private keys are longer.
const SECRET_CHUNK: usize = 1_000;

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
        ssh: match row.get::<_, Option<String>>(12)? {
            Some(host) => Some(SshView { host, port: row.get(13)?, username: row.get(14)?, auth_method: from_text::<SshAuth>(row, 15)? }),
            None => None,
        },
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

    /// Stored as numbered pieces, with their count under the key itself.
    fn set_ssh_secret(&self, id: &str, secret: &SshSecret) -> Result<(), AppError> {
        self.delete_ssh_secret(id)?;
        let json: Vec<char> = serde_json::to_string(secret).unwrap_or_default().chars().collect();
        let pieces = json.chunks(SECRET_CHUNK);
        let count = pieces.len();
        for (i, piece) in pieces.enumerate() {
            self.secrets.set(&format!("{id}:ssh:{i}"), &piece.iter().collect::<String>())?;
        }
        self.secrets.set(&format!("{id}:ssh"), &count.to_string())
    }

    fn ssh_secret(&self, id: &str) -> Result<SshSecret, AppError> {
        let count: usize = self.secrets.get(&format!("{id}:ssh"))?.parse().unwrap_or_default();
        let mut json = String::new();
        for i in 0..count {
            json.push_str(&self.secrets.get(&format!("{id}:ssh:{i}"))?);
        }
        serde_json::from_str(&json)
            .map_err(|_| AppError::new(500, "credentials_unreadable", "Edit the connection and enter the SSH secret again."))
    }

    fn delete_ssh_secret(&self, id: &str) -> Result<(), AppError> {
        // Nothing to read means nothing was stored.
        let count: usize = self.secrets.get(&format!("{id}:ssh")).ok().and_then(|c| c.parse().ok()).unwrap_or_default();
        for i in 0..count {
            self.secrets.delete(&format!("{id}:ssh:{i}"))?;
        }
        self.secrets.delete(&format!("{id}:ssh"))
    }

    /// What is needed to open the connection's tunnel, if it has one.
    pub fn ssh_params(&self, id: &str) -> Result<Option<SshParams>, AppError> {
        let Some(ssh) = self.get(id)?.ssh else { return Ok(None) };
        let fingerprint = self.db().query_row("SELECT ssh_fingerprint FROM connections WHERE id = ?1", [id], |row| row.get(0))?;
        Ok(Some(SshParams { host: ssh.host, port: ssh.port, username: ssh.username, secret: self.ssh_secret(id)?, fingerprint }))
    }

    /// Remembers the SSH server's host key, unless one is already remembered.
    pub fn pin_fingerprint(&self, id: &str, fingerprint: &str) -> Result<(), AppError> {
        self.db().execute("UPDATE connections SET ssh_fingerprint = ?2 WHERE id = ?1 AND ssh_fingerprint IS NULL", [id, fingerprint])?;
        Ok(())
    }

    pub fn create(&self, input: NewConnection) -> Result<SavedConnection, AppError> {
        let secret = match &input.ssh {
            Some(ssh) => {
                check_ssh(ssh)?;
                Some(ssh.secret().ok_or_else(secret_required)?)
            }
            None => None,
        };
        let name = input.name.trim().to_owned();
        check_labels(&name, &input.environment)?;
        check_target(&input.target, Some(&input.password))?;
        let id = uuid::Uuid::new_v4().to_string();
        let t = &input.target;
        {
            let mut db = self.db();
            let tx = db.transaction()?;
            tx.execute(
                &format!("INSERT INTO connections ({COLUMNS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11,?12,?13,?14,?15)"),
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
                    now(),
                    input.ssh.as_ref().map(|s| &s.host),
                    input.ssh.as_ref().map(|s| s.port),
                    input.ssh.as_ref().map(|s| &s.username),
                    input.ssh.as_ref().map(|s| to_text(s.auth_method))
                ],
            )?;
            if let Some(secret) = &secret {
                self.set_ssh_secret(&id, secret)?;
            }
            // Dropping the transaction on failure removes the row again.
            self.secrets.set(&id, &input.password)?;
            tx.commit()?;
        }
        self.get(&id)
    }

    pub fn update(&self, id: &str, patch: Patch) -> Result<SavedConnection, AppError> {
        let old = self.get(id)?;
        let t = &old.target;
        // Changing where the password is sent requires typing it again, so a stored one is never
        // handed to a different server.
        // None keeps the tunnel as it is, Some(None) removes it.
        let mut secret = None;
        let mut ssh_moved = false;
        if let Some(next) = &patch.ssh {
            match (next, &old.ssh) {
                (Some(next), before) => {
                    check_ssh(next)?;
                    ssh_moved = before
                        .as_ref()
                        .is_none_or(|b| !b.host.eq_ignore_ascii_case(&next.host) || b.port != next.port || b.username != next.username);
                    secret = next.secret();
                    if secret.is_none() && (ssh_moved || before.as_ref().is_none_or(|b| b.auth_method != next.auth_method)) {
                        return Err(secret_required());
                    }
                }
                (None, before) => ssh_moved = before.is_some(),
            }
        }
        let ssh = match &patch.ssh {
            Some(next) => next.as_ref().map(SshInput::view),
            None => old.ssh.clone(),
        };
        // Entering the SSH secret again trusts whatever key the server presents next.
        let forget_fingerprint = secret.is_some() || ssh_moved;
        let target_changed = ssh_moved
            || patch.host.as_ref().is_some_and(|h| !h.eq_ignore_ascii_case(&t.host))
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
                   ssl_mode=?9, read_only=?10, updated_at=?11, ssh_host=?12, ssh_port=?13, ssh_username=?14, ssh_auth=?15,
                   ssh_fingerprint=CASE WHEN ?16 THEN NULL ELSE ssh_fingerprint END WHERE id=?1",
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
                    now(),
                    ssh.as_ref().map(|s| &s.host),
                    ssh.as_ref().map(|s| s.port),
                    ssh.as_ref().map(|s| &s.username),
                    ssh.as_ref().map(|s| to_text(s.auth_method)),
                    forget_fingerprint
                ],
            )?;
            match &secret {
                Some(secret) => self.set_ssh_secret(id, secret)?,
                None if ssh.is_none() => self.delete_ssh_secret(id)?,
                None => {}
            }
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
        self.delete_ssh_secret(id)?;
        let mut db = self.db();
        let tx = db.transaction()?;
        tx.execute("DELETE FROM query_history WHERE connection_id = ?1", [id])?;
        tx.execute("DELETE FROM saved_queries WHERE connection_id = ?1", [id])?;
        tx.execute("DELETE FROM connections WHERE id = ?1", [id])?;
        tx.commit()?;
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
    fn keeps_history_and_saved_queries_per_connection() {
        let (store, _) = store();
        let id = store.create(input("Main")).unwrap().id;
        let entry = || NewHistory { sql: "select 1", command: "SELECT", status: "ok", duration_ms: 3, row_count: Some(1) };
        store.add_history(&id, entry()).unwrap();
        store.add_history(&id, entry()).unwrap();
        let newest = store.history(&id).unwrap()[0].id;
        store.delete_history(&id, Some(newest)).unwrap();
        assert_eq!(store.history(&id).unwrap().len(), 1);

        store.create_saved(&id, " Users ", "select 1").unwrap();
        assert_eq!(store.create_saved(&id, "users", "select 2").unwrap_err().code, "name_taken");
        assert_eq!(store.saved_queries(&id).unwrap()[0].name, "Users");

        store.delete(&id).unwrap();
        assert!(store.history(&id).unwrap().is_empty());
        assert!(store.saved_queries(&id).unwrap().is_empty());
        store.add_history(&id, entry()).unwrap();
        assert!(store.history(&id).unwrap().is_empty());
    }

    #[test]
    fn keeps_ssh_secrets_apart_and_pins_the_host_key() {
        let (store, secrets) = store();
        let mut new = input("Main");
        let key = "k".repeat(4_000);
        new.ssh = Some(
            serde_json::from_value(serde_json::json!({
                "host": "bastion", "port": 22, "username": "me", "authMethod": "key", "privateKey": key
            }))
            .unwrap(),
        );
        let saved = store.create(new).unwrap();
        assert!(!serde_json::to_string(&saved).unwrap().contains("kkkk"));
        assert!(secrets.0.lock().unwrap().values().all(|v| v.len() <= SECRET_CHUNK));
        assert_eq!(store.ssh_params(&saved.id).unwrap().unwrap().secret.private_key.unwrap(), key);

        store.pin_fingerprint(&saved.id, "SHA256:a").unwrap();
        store.pin_fingerprint(&saved.id, "SHA256:b").unwrap();
        assert_eq!(store.ssh_params(&saved.id).unwrap().unwrap().fingerprint.as_deref(), Some("SHA256:a"));
        store.update(&saved.id, Patch { name: Some("Other".into()), ..Patch::default() }).unwrap();
        assert!(store.ssh_params(&saved.id).unwrap().unwrap().fingerprint.is_some());

        // Removing the tunnel changes where the password goes.
        let remove: Patch = serde_json::from_str(r#"{"ssh":null}"#).unwrap();
        assert_eq!(store.update(&saved.id, remove).unwrap_err().code, "password_required_when_target_changes");
        let remove: Patch = serde_json::from_str(r#"{"ssh":null,"password":"again"}"#).unwrap();
        assert!(store.update(&saved.id, remove).unwrap().ssh.is_none());
        assert_eq!(secrets.0.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_saved_ai_key_never_moves_to_another_address() {
        let (store, _) = store();
        let target = |url: &str, key: Option<&str>| -> AiTarget {
            serde_json::from_value(serde_json::json!({ "provider": "openai", "baseUrl": url, "apiKey": key })).unwrap()
        };
        store.save_ai(&target("https://a.example/v1/", Some("sk-secret-123456")), "m").unwrap();
        let view = store.ai_view().unwrap().unwrap();
        assert_eq!((view.base_url.as_str(), view.key_hint.as_deref()), ("https://a.example/v1", Some("3456")));
        assert!(!serde_json::to_string(&view).unwrap().contains("secret"));
        assert_eq!(store.ai_target(&target("https://a.example/v1", None)).unwrap().api_key, "sk-secret-123456");
        assert_eq!(store.ai_target(&target("https://b.example/v1", None)).err().unwrap().code, "api_key_required");
        store.delete_ai().unwrap();
        assert!(store.ai_view().unwrap().is_none());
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
