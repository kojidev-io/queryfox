//! A saved connection and what may go into it.

use std::net::IpAddr;

use serde::{Deserialize, Deserializer, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Postgres,
    Mysql,
    Sqlite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SslMode {
    Disable,
    Require,
    VerifyFull,
}

/// Where and how to connect. Everything except the password.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub engine: Engine,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub database: String,
    pub username: String,
    pub ssl_mode: SslMode,
    pub read_only: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SshAuth {
    Password,
    Key,
}

/// The SSH server in front of a database. Everything except the secret.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshView {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: SshAuth,
}

/// What signs in to the SSH server; lives in the credential store.
#[derive(Default, Serialize, Deserialize)]
pub struct SshSecret {
    pub password: Option<String>,
    pub private_key: Option<String>,
    pub passphrase: Option<String>,
}

/// SSH settings as typed. Secrets may be left out on update to keep the stored ones.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshInput {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: SshAuth,
    pub password: Option<String>,
    pub private_key: Option<String>,
    pub passphrase: Option<String>,
}

impl SshInput {
    /// The secret matching the sign-in method; None when it was not supplied.
    pub fn secret(&self) -> Option<SshSecret> {
        let filled = |v: &Option<String>| v.clone().filter(|v| !v.is_empty());
        match self.auth_method {
            SshAuth::Password => filled(&self.password).map(|p| SshSecret { password: Some(p), ..Default::default() }),
            SshAuth::Key => {
                filled(&self.private_key).map(|k| SshSecret { private_key: Some(k), passphrase: filled(&self.passphrase), password: None })
            }
        }
    }

    pub fn view(&self) -> SshView {
        SshView { host: self.host.clone(), port: self.port, username: self.username.clone(), auth_method: self.auth_method }
    }
}

/// Everything needed to open a tunnel.
pub struct SshParams {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub secret: SshSecret,
    /// The host key seen before; None until the first connection.
    pub fingerprint: Option<String>,
}

pub fn secret_required() -> AppError {
    AppError::new(400, "ssh_secret_required", "Enter the SSH password or private key.")
}

/// A saved connection as the UI sees it: it never carries the password.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedConnection {
    pub id: String,
    pub name: String,
    pub environment: String,
    #[serde(flatten)]
    pub target: Target,
    pub ssh: Option<SshView>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize)]
pub struct NewConnection {
    pub name: String,
    #[serde(default)]
    pub environment: String,
    #[serde(flatten)]
    pub target: Target,
    pub password: String,
    pub ssh: Option<SshInput>,
}

/// Tells "ssh": null (remove the tunnel) apart from a missing field (keep it).
fn present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<SshInput>>, D::Error> {
    Option::deserialize(d).map(Some)
}

/// Fields left out keep their stored value.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    pub name: Option<String>,
    pub environment: Option<String>,
    pub engine: Option<Engine>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    pub ssl_mode: Option<SslMode>,
    pub read_only: Option<bool>,
    pub password: Option<String>,
    #[serde(default, deserialize_with = "present")]
    pub ssh: Option<Option<SshInput>>,
}

fn valid_host(host: &str) -> bool {
    let plain_name = host.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    host.len() <= 253 && (plain_name || host.parse::<IpAddr>().is_ok())
}

pub fn check_ssh(ssh: &SshInput) -> Result<(), AppError> {
    if !valid_host(&ssh.host) {
        return Err(AppError::invalid("Invalid SSH host."));
    }
    if ssh.port == 0 {
        return Err(AppError::invalid("SSH port must be between 1 and 65535."));
    }
    if ssh.username.is_empty() || ssh.username.chars().count() > 128 {
        return Err(AppError::invalid("SSH username must be 1 to 128 characters."));
    }
    let longer = |v: &Option<String>, max| v.as_ref().is_some_and(|v| v.chars().count() > max);
    if longer(&ssh.password, 512) || longer(&ssh.passphrase, 512) || longer(&ssh.private_key, 16_384) {
        return Err(AppError::invalid("The SSH password or key is too long."));
    }
    Ok(())
}

pub fn check_target(t: &Target, password: Option<&str>) -> Result<(), AppError> {
    // A SQLite database is a file on this computer: `database` is its path and nothing else applies.
    if t.engine == Engine::Sqlite {
        if t.database.chars().count() > 1024 || !std::path::Path::new(&t.database).is_absolute() {
            return Err(AppError::invalid("Choose a database file."));
        }
        return Ok(());
    }
    if !valid_host(&t.host) {
        return Err(AppError::invalid("Invalid host."));
    }
    if t.port == 0 {
        return Err(AppError::invalid("Port must be between 1 and 65535."));
    }
    if t.username.is_empty() || t.username.chars().count() > 128 {
        return Err(AppError::invalid("Username must be 1 to 128 characters."));
    }
    if t.database.chars().count() > 128 {
        return Err(AppError::invalid("Database name is too long."));
    }
    if password.is_some_and(|p| p.chars().count() > 512) {
        return Err(AppError::invalid("Password is too long."));
    }
    Ok(())
}

pub(super) fn check_labels(name: &str, environment: &str) -> Result<(), AppError> {
    if name.is_empty() || name.chars().count() > 64 {
        return Err(AppError::invalid("Name must be 1 to 64 characters."));
    }
    if !["", "development", "staging", "production"].contains(&environment) {
        return Err(AppError::invalid("Unknown environment."));
    }
    Ok(())
}
