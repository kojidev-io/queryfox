//! The saved connections: listing, creating, editing and deleting them.

use rusqlite::{OptionalExtension, Row, params};

use super::{
    Engine, NewConnection, Patch, SavedConnection, SshInput, Store, Target, check_ssh, check_target, from_text,
    model::{SshAuth, SshView, check_labels},
    now, secret_required, to_text,
};
use crate::error::AppError;

const COLUMNS: &str = "id, name, environment, engine, host, port, database, username, ssl_mode, read_only, created_at, updated_at, ssh_host, ssh_port, ssh_username, ssh_auth";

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

impl Store {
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
        if input.target.engine == Engine::Sqlite && input.ssh.is_some() {
            return Err(AppError::invalid("A database file cannot be opened through SSH."));
        }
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
        if next.engine == Engine::Sqlite && ssh.is_some() {
            return Err(AppError::invalid("A database file cannot be opened through SSH."));
        }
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
