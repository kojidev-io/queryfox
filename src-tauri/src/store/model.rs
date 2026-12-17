//! A saved connection and what may go into it.

use std::net::IpAddr;

use serde::{Deserialize, Serialize, de::IgnoredAny};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Postgres,
    Mysql,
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

/// A saved connection as the UI sees it: it never carries the password.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedConnection {
    pub id: String,
    pub name: String,
    pub environment: String,
    #[serde(flatten)]
    pub target: Target,
    pub ssh: Option<()>,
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
    pub ssh: Option<IgnoredAny>,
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
    pub ssh: Option<IgnoredAny>,
}

pub fn reject_ssh(ssh: &Option<IgnoredAny>) -> Result<(), AppError> {
    match ssh {
        Some(_) => Err(AppError::invalid("SSH tunnels are not available in the desktop app yet.")),
        None => Ok(()),
    }
}

pub fn check_target(t: &Target, password: Option<&str>) -> Result<(), AppError> {
    let plain_name = t.host.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && t.host.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    if t.host.len() > 253 || !(plain_name || t.host.parse::<IpAddr>().is_ok()) {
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
