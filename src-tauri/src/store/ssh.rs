//! The SSH tunnel of a connection: its secret in the credential store, its host key in the data file.

use super::{SshParams, SshSecret, Store};
use crate::error::AppError;

/// Windows Credential Manager holds about 1,200 characters per entry; private keys are longer.
pub(super) const SECRET_CHUNK: usize = 1_000;

impl Store {
    /// Stored as numbered pieces, with their count under the key itself.
    pub(super) fn set_ssh_secret(&self, id: &str, secret: &SshSecret) -> Result<(), AppError> {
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

    pub(super) fn delete_ssh_secret(&self, id: &str) -> Result<(), AppError> {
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
}
